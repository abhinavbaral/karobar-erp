begin;
-- Phase 2 · 0009 · Field sales: shop visits (check in / out with GPS), money collected in the field, field expenses,
-- and handing the collected cash to the office. Orders from the field are ordinary sales orders (0007, save_sales_doc).
-- Money a salesman collects is not in the books until the office takes it: the handover posts the Receipt vouchers.
-- A salesman sees and writes only his own rows; owner, supervisor and accountant see the whole team.

create function public.my_salesman(c uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.salesmen where company_id = c and user_id = auth.uid() and active;
$$;
revoke execute on function public.my_salesman(uuid) from public, anon;
grant execute on function public.my_salesman(uuid) to authenticated;

create function public.sees_salesman(c uuid, s uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_role(c, '{owner,supervisor,accountant}') or (s is not null and s = public.my_salesman(c));
$$;
revoke execute on function public.sees_salesman(uuid, uuid) from public, anon;
grant execute on function public.sees_salesman(uuid, uuid) to authenticated;

create table public.visits (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  salesman_id      uuid not null references public.salesmen(id) on delete cascade,
  party_ledger_id  uuid not null references public.ledgers(id) on delete restrict,
  in_at            timestamptz not null default now(),
  out_at           timestamptz,
  in_lat           numeric(9,6), in_lng numeric(9,6), in_accuracy integer,
  outcome          text not null default '' check (outcome in ('', 'order', 'collection', 'both', 'no_order', 'closed')),
  note             text not null default '',
  client_id        uuid,
  unique (company_id, client_id)
);
-- one open visit per salesman at a time
create unique index visits_one_open on public.visits (salesman_id) where out_at is null;
create index visits_day on public.visits (company_id, in_at);

create table public.collections (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  no               text not null,
  salesman_id      uuid not null references public.salesmen(id) on delete restrict,
  party_ledger_id  uuid not null references public.ledgers(id) on delete restrict,
  visit_id         uuid references public.visits(id) on delete set null,
  invoice_id       uuid references public.sales_docs(id) on delete set null,
  amount           bigint not null check (amount > 0),
  mode             text not null default 'cash' check (mode in ('cash', 'cheque', 'qr', 'bank')),
  cheque_no        text not null default '',
  at               timestamptz not null default now(),
  handover_id      uuid,
  voucher_id       uuid references public.vouchers(id),
  client_id        uuid,
  unique (company_id, no),
  unique (company_id, client_id)
);

create table public.field_expenses (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  no           text not null,
  salesman_id  uuid not null references public.salesmen(id) on delete restrict,
  kind         text not null default 'fuel' check (kind in ('fuel', 'food', 'stay', 'transport', 'repair', 'other')),
  amount       bigint not null check (amount > 0),
  note         text not null default '',
  photo_path   text not null default '',
  date         date not null default current_date,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by   uuid references auth.users(id),
  handover_id  uuid,
  client_id    uuid,
  unique (company_id, no),
  unique (company_id, client_id)
);

create table public.handovers (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  no            text not null,
  salesman_id   uuid not null references public.salesmen(id) on delete restrict,
  collected     bigint not null default 0,
  expenses      bigint not null default 0,
  handed        bigint not null default 0,          -- cash actually counted at the office
  short         bigint generated always as (collected - expenses - handed) stored,
  into_ledger_id uuid references public.ledgers(id),
  taken_by      uuid default auth.uid() references auth.users(id),
  at            timestamptz not null default now(),
  note          text not null default '',
  unique (company_id, no)
);
alter table public.collections add foreign key (handover_id) references public.handovers(id) on delete set null;
alter table public.field_expenses add foreign key (handover_id) references public.handovers(id) on delete set null;

do $$
declare t text;
begin
  foreach t in array array['visits', 'collections', 'field_expenses', 'handovers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own or team read" on public.%I for select to authenticated using ((select public.sees_salesman(company_id, salesman_id)))', t);
  end loop;
end $$;
-- writes only through the functions below

create function public.next_field_no(c uuid, k text, tbl text) returns text
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(c::text || ':field:' || k));
  execute format('select coalesce(max(nullif(regexp_replace(no, ''\D'', '''', ''g''), '''')::int), 0) + 1 from public.%I where company_id = $1', tbl) into n using c;
  return k || '-' || lpad(n::text, 4, '0');
end $$;
revoke execute on function public.next_field_no(uuid, text, text) from public, anon, authenticated;

-- ---------- check in / check out ----------
-- checking in at a shop closes any visit left open (the app can't always check out: no signal, phone off)
create function public.check_in(c uuid, party uuid, lat numeric default null, lng numeric default null, accuracy integer default null, client uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare sm uuid := public.my_salesman(c); v uuid;
begin
  if sm is null then raise exception 'This login isn''t a salesman in this company'; end if;
  if client is not null then select id into v from public.visits where company_id = c and client_id = client; if v is not null then return v; end if; end if;
  if not exists (select 1 from public.ledgers where id = party and company_id = c) then raise exception 'Pick a shop from this company'; end if;
  update public.visits set out_at = now(), note = case when note = '' then 'Closed at the next check-in' else note end where salesman_id = sm and out_at is null;
  insert into public.visits (company_id, salesman_id, party_ledger_id, in_lat, in_lng, in_accuracy, client_id)
  values (c, sm, party, lat, lng, accuracy, client) returning id into v;
  return v;
end $$;

create function public.check_out(v uuid, outcome text default '', note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare r public.visits;
begin
  select * into r from public.visits where id = v for update;
  if r.id is null or r.salesman_id is distinct from public.my_salesman(r.company_id) then raise exception 'That isn''t your visit'; end if;
  if r.out_at is not null then return; end if;
  update public.visits set out_at = now(), outcome = coalesce(check_out.outcome, ''), note = coalesce(check_out.note, '') where id = v;
end $$;

-- ---------- money collected in the field ----------
-- p: { company, party_ledger_id, amount, mode?, cheque_no?, visit_id?, invoice_id?, client_id? }
create function public.collect_money(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := (p->>'company')::uuid; sm uuid := public.my_salesman(c); id uuid;
begin
  if sm is null then raise exception 'This login isn''t a salesman in this company'; end if;
  if p ? 'client_id' then select x.id into id from public.collections x where company_id = c and client_id = (p->>'client_id')::uuid; if id is not null then return id; end if; end if;
  if not exists (select 1 from public.ledgers where ledgers.id = (p->>'party_ledger_id')::uuid and company_id = c) then raise exception 'Pick a shop from this company'; end if;
  insert into public.collections (company_id, no, salesman_id, party_ledger_id, visit_id, invoice_id, amount, mode, cheque_no, client_id)
  values (c, public.next_field_no(c, 'RC', 'collections'), sm, (p->>'party_ledger_id')::uuid, (p->>'visit_id')::uuid, (p->>'invoice_id')::uuid,
          (p->>'amount')::bigint, coalesce(p->>'mode', 'cash'), coalesce(p->>'cheque_no', ''), (p->>'client_id')::uuid)
  returning collections.id into id;
  return id;
end $$;

-- p: { company, kind, amount, note?, photo_path?, date?, client_id? }
create function public.add_field_expense(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := (p->>'company')::uuid; sm uuid := public.my_salesman(c); id uuid;
begin
  if sm is null then raise exception 'This login isn''t a salesman in this company'; end if;
  if p ? 'client_id' then select x.id into id from public.field_expenses x where company_id = c and client_id = (p->>'client_id')::uuid; if id is not null then return id; end if; end if;
  insert into public.field_expenses (company_id, no, salesman_id, kind, amount, note, photo_path, date, client_id)
  values (c, public.next_field_no(c, 'FE', 'field_expenses'), sm, coalesce(p->>'kind', 'other'), (p->>'amount')::bigint, coalesce(p->>'note', ''),
          coalesce(p->>'photo_path', ''), coalesce((p->>'date')::date, current_date), (p->>'client_id')::uuid)
  returning field_expenses.id into id;
  return id;
end $$;

create function public.decide_field_expense(e uuid, ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.field_expenses;
begin
  select * into r from public.field_expenses where id = e for update;
  if r.id is null then raise exception 'Expense not found'; end if;
  if not public.has_role(r.company_id, '{owner,supervisor}') then raise exception 'Only the owner or supervisor approves expenses'; end if;
  if r.handover_id is not null then raise exception '% is already settled', r.no; end if;
  update public.field_expenses set status = case when ok then 'approved' else 'rejected' end, decided_by = auth.uid() where id = e;
end $$;

-- ---------- the office takes the money: Receipt vouchers for every collection, a Payment for approved expenses ----------
-- collected money goes into into_ledger (the office cash or a bank); any shortfall stays on the salesman's side to follow up
create function public.take_handover(c uuid, salesman uuid, handed bigint, into_ledger uuid default null, note text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare h uuid; col bigint; exp bigint; r record; into_l uuid; exp_l uuid; v uuid;
begin
  if not public.has_role(c, '{owner,supervisor,accountant}') then raise exception 'Only the office takes handovers'; end if;
  into_l := coalesce(into_ledger, public.system_ledger(c, 'cash'));
  if not exists (select 1 from public.ledgers where id = into_l and company_id = c and kind in ('cash', 'bank')) then raise exception 'Money has to go into a cash or bank ledger'; end if;
  select coalesce(sum(amount), 0) into col from public.collections where company_id = c and salesman_id = salesman and handover_id is null;
  select coalesce(sum(amount), 0) into exp from public.field_expenses where company_id = c and salesman_id = salesman and handover_id is null and status = 'approved';
  if col = 0 and exp = 0 then raise exception 'Nothing to hand over'; end if;
  insert into public.handovers (company_id, no, salesman_id, collected, expenses, handed, into_ledger_id, note)
  values (c, public.next_field_no(c, 'HO', 'handovers'), salesman, col, exp, coalesce(handed, 0), into_l, coalesce(note, ''))
  returning id into h;
  for r in select * from public.collections where company_id = c and salesman_id = salesman and handover_id is null order by at loop
    v := public.post_voucher(jsonb_build_object(
      'company', c, 'base', 'receipt', 'date', (r.at at time zone 'Asia/Kathmandu')::date, 'party_ledger_id', r.party_ledger_id,
      'narration', 'Field collection ' || r.no || ' (' || r.mode || case when r.cheque_no <> '' then ' ' || r.cheque_no else '' end || ')',
      'ref', r.no, 'source', 'field', 'source_id', r.id,
      'entries', jsonb_build_array(jsonb_build_object('ledger_id', into_l, 'amount', r.amount),
                                   jsonb_build_object('ledger_id', r.party_ledger_id, 'amount', -r.amount, 'role', 'party'))));
    update public.collections set handover_id = h, voucher_id = v where id = r.id;
    if r.invoice_id is not null then
      update public.sales_docs set paid = least(total, paid + r.amount), status = case when paid + r.amount >= total then 'done' else status end where id = r.invoice_id;
    end if;
  end loop;
  if exp > 0 then
    select id into exp_l from public.ledgers where company_id = c and name = 'Field Expenses';
    if exp_l is null then
      insert into public.ledgers (company_id, name, group_id, kind)
      values (c, 'Field Expenses', (select id from public.account_groups where company_id = c and name = 'Indirect Expenses'), 'other') returning id into exp_l;
    end if;
    perform public.post_voucher(jsonb_build_object(
      'company', c, 'base', 'payment', 'date', current_date, 'narration', 'Field expenses settled in handover',
      'source', 'field', 'source_id', h,
      'entries', jsonb_build_array(jsonb_build_object('ledger_id', exp_l, 'amount', exp), jsonb_build_object('ledger_id', into_l, 'amount', -exp))));
    update public.field_expenses set handover_id = h where company_id = c and salesman_id = salesman and handover_id is null and status = 'approved';
  end if;
  return h;
end $$;

do $$
declare f text;
begin
  foreach f in array array['check_in(uuid, uuid, numeric, numeric, integer, uuid)', 'check_out(uuid, text, text)', 'collect_money(jsonb)',
                           'add_field_expense(jsonb)', 'decide_field_expense(uuid, boolean)', 'take_handover(uuid, uuid, bigint, uuid, text)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
commit;
