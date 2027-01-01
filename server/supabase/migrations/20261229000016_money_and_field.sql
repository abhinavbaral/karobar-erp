begin;
-- Phase 2 · 0016 · Money and the field team in the database: receipts and payments, salesmen's collections (cash and
-- cheques), cheque deposits / clearing / bounces, field expenses and their approval, cash handed over to the office, and
-- shop visits. One row per record, saved with a version number; each step that moves money posts its voucher in the
-- cloud books in the same save (the lines the board's journal shows: Cash with salesmen, Cheques in hand, the bank…).
-- Rules kept here:
--   · numbers RC- / PV- / FE- / HO- are given here
--   · a salesman enters only his own collections, expenses and visits, and can't change them afterwards
--   · payments out: owner or accountant · expenses decided by the owner or supervisor, once
--   · cash handed over: office (owner, supervisor, billing, accountant), never more than the salesman holds
--   · a cheque moves only In hand → Deposited → Cleared / Bounced, by the office
-- This replaces how 0013 posted receipts and payments (record_receipt / record_payment stay for other callers).

create table if not exists public.money_records (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  kind        text not null check (kind in ('payment', 'expense', 'handover', 'visit')),
  no          text not null,
  salesman_id uuid references public.salesmen(id),
  data        jsonb not null,
  vouchers    uuid[] not null default '{}',
  version     integer not null default 1,
  created_by  uuid default auth.uid() references auth.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (company_id, kind, no)
);
create index if not exists money_records_salesman on public.money_records (company_id, salesman_id);
alter table public.money_records enable row level security;
drop policy if exists "own or office read" on public.money_records;
create policy "own or office read" on public.money_records for select to authenticated
  using ((select public.has_role(company_id, '{owner,supervisor,accountant,billing,store}'))
         or ((select public.has_role(company_id, '{salesman}')) and salesman_id in (select id from public.salesmen where user_id = (select auth.uid()))));
do $$ begin begin alter publication supabase_realtime add table public.money_records; exception when others then null; end; end $$;

-- a salesman's login ↔ his row in the field team (the owner sets it when he makes the login)
create or replace function public.link_salesman(c uuid, sname text, login_email text, phone text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare s uuid; u uuid;
begin
  if public.role_title(c) <> 'Owner' then raise exception 'Only the owner links a salesman to a login'; end if;
  select id into u from auth.users where lower(email) = lower(trim(login_email));
  if u is null then raise exception 'No login %', login_email; end if;
  s := public.ensure_salesman(c, sname, phone);
  update public.salesmen set user_id = u where id = s;
  return s;
end $$;

-- the board's journal names: party lines go to the customer / vendor, cash and banks to theirs
create or replace function public.post_named_journal(c uuid, vendor uuid, base text, jdate date, narration text, ref text, tag text, meta jsonb,
                                                     lines jsonb, moves jsonb default '[]', src uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare l jsonb; e jsonb := '[]'::jsonb; lid uuid; amt bigint; nm text; v uuid;
begin
  for l in select * from jsonb_array_elements(coalesce(lines, '[]')) loop
    amt := coalesce((l->>'dr')::bigint, 0) - coalesce((l->>'cr')::bigint, 0);
    continue when amt = 0;
    nm := l->>'name';
    lid := case
      when nm = 'Inventory' then public.system_ledger(c, 'purchase')
      when nm in ('VAT Receivable (Input)', 'VAT Payable (Output)') then public.system_ledger(c, 'vat')
      when nm in ('Sundry Creditors (Import)', 'Sundry Creditors', 'Sundry Debtors') and vendor is not null then vendor
      when nm in ('Cash', 'Cash in Hand') then public.system_ledger(c, 'cash')
      when nm like 'Bank — %' then public.ensure_bank_ledger(c, substr(nm, 8))
      else public.ledger_by_name(c, nm, amt > 0) end;
    e := e || jsonb_build_array(jsonb_build_object('ledger_id', lid, 'amount', amt, 'role', case when lid = vendor then 'party' else 'line' end));
  end loop;
  v := public.post_voucher_internal(jsonb_build_object('company', c, 'base', base, 'date', jdate, 'party_ledger_id', vendor,
    'narration', coalesce(narration, ''), 'ref', coalesce(ref, ''), 'source', case when tag in ('field', 'money') then 'field' else 'purchase' end,
    'source_id', src, 'entries', e, 'moves', coalesce(moves, '[]'::jsonb)));
  update public.vouchers set tag = coalesce(post_named_journal.tag, ''), meta = post_named_journal.meta where id = v;
  return v;
end $$;

-- cash a salesman holds: cash collected − cash handed over − approved expenses (paisa)
create or replace function public.salesman_holding(c uuid, sm uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case
      when kind = 'payment' and data->>'mode' = 'Cash' and data->>'kind' = 'in' then round((data->>'amount')::numeric * 100)
      when kind = 'handover' then -round((data->>'amount')::numeric * 100)
      when kind = 'expense' and data->>'status' = 'Approved' then -round((data->>'amount')::numeric * 100)
      else 0 end), 0)::bigint
  from public.money_records where company_id = c and salesman_id = sm;
$$;

-- save one record. p: { company, kind, id?, version?, data, posts?: [{ base, date, narration, ref, lines: [{ name, dr, cr }] }],
--                      party_ledger_id? } → { id, no, version }
-- data uses cloud ids: partnerId = the customer's / vendor's ledger, salesmanId = the field team row
create or replace function public.money_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  c uuid := (p->>'company')::uuid; k text := p->>'kind'; d jsonb := p->'data'; me text; mine uuid; sm uuid; row public.money_records; old jsonb;
  pre text; n int; no text; x jsonb; v uuid; vs uuid[] := '{}'; office boolean; party uuid := nullif(p->>'party_ledger_id', '')::uuid; hold bigint;
begin
  me := public.role_title(c);
  if me is null then raise exception 'Not your company'; end if;
  office := me in ('Owner', 'Supervisor', 'Billing', 'Accountant');
  mine := (select id from public.salesmen where company_id = c and user_id = auth.uid());
  sm := nullif(d->>'salesmanId', '')::uuid;
  if k not in ('payment', 'expense', 'handover', 'visit') then raise exception 'Unknown record'; end if;
  if party is not null and not exists (select 1 from public.ledgers where id = party and company_id = c) then raise exception 'Pick the customer'; end if;

  if coalesce(p->>'id', '') <> '' then
    select * into row from public.money_records where id = (p->>'id')::uuid and company_id = c for update;
    if row.id is null then raise exception 'Not found'; end if;
    if p ? 'version' and (p->>'version')::int <> row.version then raise exception '% was changed a moment ago — it has been reloaded, do it again', row.no; end if;
    old := row.data;
    if me = 'Salesman' and k <> 'visit' then raise exception '% can''t be changed from the field', row.no; end if;
    if me = 'Salesman' and row.salesman_id is distinct from mine then raise exception 'That isn''t yours'; end if;
    if k = 'payment' then
      if not office then raise exception 'Only the office updates cheques'; end if;
      if (d - 'cheque') is distinct from (old - 'cheque') then raise exception '% is posted — only its cheque can move on', row.no; end if;
      if (d->'cheque'->>'status') is distinct from (old->'cheque'->>'status') and not (
           (old->'cheque'->>'status' = 'In hand' and d->'cheque'->>'status' = 'Deposited') or
           (old->'cheque'->>'status' = 'Deposited' and d->'cheque'->>'status' in ('Cleared', 'Bounced'))) then
        raise exception 'A cheque that is % can''t be marked %', lower(old->'cheque'->>'status'), lower(d->'cheque'->>'status');
      end if;
    elsif k = 'expense' then
      if me not in ('Owner', 'Supervisor') then raise exception 'Only the supervisor or the owner approves field expenses'; end if;
      if old->>'status' <> 'Pending' then raise exception '% is already %', row.no, lower(old->>'status'); end if;
      if (d - 'status' - 'decidedBy' - 'decidedAt' - 'reason') is distinct from (old - 'status' - 'decidedBy' - 'decidedAt' - 'reason') then raise exception 'Only the decision can change'; end if;
    elsif k = 'handover' then raise exception '% is final', row.no;
    end if;
    d := jsonb_set(jsonb_set(d, '{no}', to_jsonb(row.no)), '{id}', to_jsonb(row.id::text));
  else
    if me = 'Salesman' then
      if mine is null then raise exception 'This login isn''t linked to a salesman yet — the owner links it under People'; end if;
      if k in ('payment', 'expense', 'visit') and sm is distinct from mine then raise exception 'A salesman enters only his own'; end if;
      if k = 'handover' then raise exception 'Only the office takes cash in'; end if;
      if k = 'payment' and d->>'kind' = 'out' then raise exception 'Only the owner or accountant pays out'; end if;
    end if;
    if k = 'payment' and d->>'kind' = 'out' and me not in ('Owner', 'Accountant') then raise exception 'Only the owner or accountant pays out'; end if;
    if k = 'handover' then
      if not office then raise exception 'Only the office takes cash in'; end if;
      hold := public.salesman_holding(c, sm);
      if round((d->>'amount')::numeric * 100) > hold + 50 then raise exception 'The salesman holds only %', public.fmt_rs(hold); end if;
    end if;
    if k = 'expense' and coalesce(d->>'status', 'Pending') <> 'Pending' then raise exception 'A new expense waits for approval'; end if;
    pre := case k when 'payment' then case when d->>'kind' = 'out' then 'PV' else 'RC' end when 'expense' then 'FE' when 'handover' then 'HO' else 'V' end;
    perform pg_advisory_xact_lock(hashtext(c::text || ':money:' || pre));
    select coalesce(max(nullif(regexp_replace(mr.no, '\D', '', 'g'), '')::int), 0) + 1 into n from public.money_records mr where mr.company_id = c and mr.no like pre || '-%';
    no := pre || '-' || lpad(n::text, 4, '0');
    insert into public.money_records (company_id, kind, no, salesman_id, data) values (c, k, no, sm, d) returning * into row;
    d := jsonb_set(jsonb_set(d, '{no}', to_jsonb(no)), '{id}', to_jsonb(row.id::text));
  end if;

  for x in select * from jsonb_array_elements(coalesce(p->'posts', '[]')) loop -- the money this step moves
    v := public.post_named_journal(c, party, coalesce(x->>'base', 'journal'), coalesce((x->>'date')::date, current_date), x->>'narration',
           replace(coalesce(x->>'ref', ''), coalesce(p->'data'->>'no', '#'), row.no), 'money', jsonb_build_object('record', row.id), x->'lines', '[]', row.id);
    vs := vs || v;
  end loop;
  update public.money_records set data = d, salesman_id = sm, vouchers = vouchers || vs, version = version + 1, updated_at = now()
  where id = row.id returning * into row;
  return jsonb_build_object('id', row.id, 'no', row.no, 'version', row.version);
end $$;

revoke execute on function public.link_salesman(uuid, text, text, text) from public, anon;
revoke execute on function public.money_save(jsonb) from public, anon;
revoke execute on function public.salesman_holding(uuid, uuid) from public, anon;
grant execute on function public.link_salesman(uuid, text, text, text) to authenticated;
grant execute on function public.money_save(jsonb) to authenticated;
grant execute on function public.salesman_holding(uuid, uuid) to authenticated;
commit;
