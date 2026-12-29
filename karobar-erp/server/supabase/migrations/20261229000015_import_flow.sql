begin;
-- Phase 2 · 0015 · The whole purchase (import) flow in the database, like Sales.
-- Purchase requests, RFQs and every import (PO → proforma → L/C → tracking → custom sheet → purchase entry → returns)
-- are cloud rows. Each import is one row, saved one import at a time with a version number, so two people can work on
-- different imports at once, and two saves of the same import never silently overwrite each other.
-- The database keeps the rules that protect money and stock:
--   · the numbers (IMP-, PRQ-, RFQ-) are given here
--   · once the purchase entry is posted, the lines, costs, INR rate and cost basis are locked; once the PO is sent, its copy is
--   · L/C posts (margin, commission, insurance, loan, repayment, amendments…) are real journal vouchers in the cloud books;
--     which ones an import has is recorded here, never by a form save
--   · the purchase entry brings the stock in at landed rates and posts the entry; a return takes stock back and posts a debit note
--   · only the owner or the supervisor takes stock in; only the owner decides purchase requests
-- Read by staff (not salesmen). Money in paisa, quantities in thousandths where they touch stock.

create table if not exists public.imports (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies(id) on delete cascade,
  no                 text not null,
  supplier_ledger_id uuid references public.ledgers(id),
  stage              text not null default 'PO sent',
  data               jsonb not null,             -- the import as the board keeps it (cloud ids for parts, vendor, godown)
  version            integer not null default 1,
  updated_by         text not null default '',
  created_by         uuid default auth.uid() references auth.users(id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (company_id, no)
);
create table if not exists public.purchase_requests (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check (kind in ('PRQ', 'RFQ')), no text not null, status text not null default '', data jsonb not null,
  version integer not null default 1, updated_at timestamptz not null default now(), unique (company_id, kind, no)
);
alter table public.vouchers add column if not exists tag text not null default '';      -- an L/C post's kind (margin, commission…)
alter table public.vouchers add column if not exists meta jsonb;                         -- the lines as the board wrote them

alter table public.imports enable row level security;
alter table public.purchase_requests enable row level security;
drop policy if exists "staff read" on public.imports;
create policy "staff read" on public.imports for select to authenticated using ((select public.has_role(company_id, '{owner,supervisor,accountant,store,billing}')));
drop policy if exists "staff read" on public.purchase_requests;
create policy "staff read" on public.purchase_requests for select to authenticated using ((select public.has_role(company_id, '{owner,supervisor,accountant,store,billing}')));
do $$ begin
  begin alter publication supabase_realtime add table public.imports; exception when others then null; end;
  begin alter publication supabase_realtime add table public.purchase_requests; exception when others then null; end;
end $$;

-- the stage, from what has happened (the board's stageOf)
create or replace function public.import_stage(d jsonb) returns text language sql immutable as $$
  select case
    when d->>'stage' = 'Received' then 'Received'
    when coalesce(d->'tracking'->'events'->>'cleared', '') <> '' then 'Cleared'
    when coalesce(d->'tracking'->'events'->>'border', '') <> '' or coalesce(d->'tracking'->'events'->>'customs', '') <> '' then 'At customs'
    when coalesce(d->'tracking'->'events'->>'dispatched', '') <> '' or coalesce(d->'tracking'->'events'->>'transit', '') <> '' then 'Dispatched'
    when d->'lc'->>'status' in ('Opened', 'Amended') or coalesce(d->'lc'->>'ttPaidOn', '') <> '' then 'LC opened'
    when coalesce((d->'pi'->>'accepted')::boolean, false) or coalesce(d->'pi'->>'no', '') <> '' then 'Proforma'
    else 'PO sent' end;
$$;

create or replace function public.next_import_no(c uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(c::text || ':imports'));
  select coalesce(max(nullif(regexp_replace(no, '\D', '', 'g'), '')::int), 0) + 1 into n from public.imports where company_id = c;
  return 'IMP-' || lpad(n::text, 3, '0');
end $$;
revoke execute on function public.next_import_no(uuid) from public, anon, authenticated;

-- a journal from the board's lines ([name, dr, cr] in paisa): the vendor's line goes to his ledger, VAT to VAT; others by name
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
      when nm in ('Sundry Creditors (Import)', 'Sundry Creditors') and vendor is not null then vendor
      when nm = 'Cash' then public.system_ledger(c, 'cash')
      when nm like 'Bank — %' then public.ensure_bank_ledger(c, substr(nm, 8))
      else public.ledger_by_name(c, nm, amt > 0) end;
    e := e || jsonb_build_array(jsonb_build_object('ledger_id', lid, 'amount', amt, 'role', case when lid = vendor then 'party' else 'line' end));
  end loop;
  v := public.post_voucher_internal(jsonb_build_object('company', c, 'base', base, 'date', jdate, 'party_ledger_id', vendor,
    'narration', coalesce(narration, ''), 'ref', coalesce(ref, ''), 'source', 'purchase', 'source_id', src, 'entries', e, 'moves', coalesce(moves, '[]'::jsonb)));
  update public.vouchers set tag = coalesce(post_named_journal.tag, ''), meta = post_named_journal.meta where id = v;
  return v;
end $$;
revoke execute on function public.post_named_journal(uuid, uuid, text, date, text, text, text, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;

-- save one import. p: { company, id?, version?, data,
--   journal?:   { kind, date, text, lines: [{ name, dr, cr }] }      an L/C post for this import
--   unjournal?: 'JV-0007'                                             reverse one of its posts
--   entry?:     { ref, date, narration, lines, moves }               the purchase entry (stock in)
--   ret?:       { ref, narration, lines, moves }                     a purchase return / shortage claim }
-- → { id, no, version, message, journal_no? }
create or replace function public.import_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  c uuid := (p->>'company')::uuid; d jsonb := p->'data'; row public.imports; me text; old jsonb; v uuid; jno text; posts jsonb; k text; vendor uuid; vr public.vouchers;
begin
  me := public.role_title(c);
  if me is null or me not in ('Owner', 'Supervisor', 'Accountant', 'Store') then raise exception 'Your role can''t change purchase orders'; end if;
  if d is null then raise exception 'Nothing to save'; end if;
  vendor := nullif(d->>'supplierId', '')::uuid;
  if vendor is not null and not exists (select 1 from public.ledgers where id = vendor and company_id = c) then raise exception 'Choose a vendor'; end if;

  if coalesce(p->>'id', '') = '' then -- a new import
    if vendor is null then raise exception 'Choose a vendor'; end if;
    d := jsonb_set(d, '{no}', to_jsonb(public.next_import_no(c)));
    d := jsonb_set(d, '{lc,posts}', '{}'::jsonb, true);
    insert into public.imports (company_id, no, supplier_ledger_id, stage, data, updated_by)
    values (c, d->>'no', vendor, public.import_stage(d), d, public.me_name()) returning * into row;
    update public.imports set data = jsonb_set(data, '{id}', to_jsonb(row.id::text)) where id = row.id returning * into row;
    return jsonb_build_object('id', row.id, 'no', row.no, 'version', row.version, 'message', row.no || ' created as a draft purchase order');
  end if;

  select * into row from public.imports where id = (p->>'id')::uuid and company_id = c for update;
  if row.id is null then raise exception 'Purchase order not found'; end if;
  if p ? 'version' and (p->>'version')::int <> row.version then
    raise exception '% was changed by % a moment ago — it has been reloaded, do it again', row.no, nullif(row.updated_by, '');
  end if;
  old := row.data;
  -- what nobody may change by a form save
  if old->>'stage' = 'Received' then
    foreach k in array array['lines', 'expenses', 'inrRate', 'costBasis'] loop
      if (d->k) is distinct from (old->k) then raise exception 'Purchase entry is posted — these figures are locked'; end if;
    end loop;
    if not (p ? 'ret') and (d->'entry') is distinct from (old->'entry') then raise exception 'Purchase entry is already posted'; end if;
  end if;
  if old->'po'->>'status' = 'Sent' and (d->'poLines') is distinct from (old->'poLines') then raise exception 'The purchase order is sent — changes go on the proforma invoice'; end if;
  d := jsonb_set(d, '{no}', to_jsonb(row.no));
  d := jsonb_set(d, '{id}', to_jsonb(row.id::text));
  posts := coalesce(old->'lc'->'posts', '{}'::jsonb);

  if p ? 'journal' then -- an L/C post
    k := p->'journal'->>'kind';
    if k is not null and posts ? k then raise exception 'Already posted as %', posts->>k; end if;
    v := public.post_named_journal(c, vendor, 'journal', (p->'journal'->>'date')::date, p->'journal'->>'text', row.no, k,
           jsonb_build_object('lines', p->'journal'->'shown', 'kind', k, 'importId', row.id, 'text', p->'journal'->>'text'), p->'journal'->'lines', '[]', row.id);
    select no into jno from public.vouchers where id = v;
    if k is not null then posts := posts || jsonb_build_object(k, jno); end if;
  end if;
  if p ? 'unjournal' then -- reverse one of this import's posts
    select * into vr from public.vouchers where company_id = c and source_id = row.id and no = p->>'unjournal' and not cancelled;
    if vr.id is null then raise exception 'Journal not found'; end if;
    if old->'lc'->>'status' = 'Retired' then raise exception 'The L/C is closed — this entry is locked'; end if;
    if vr.tag = 'margin' and posts ? 'release' then raise exception 'Reverse the margin release first'; end if;
    if vr.tag = 'loan' and posts ? 'repay' then raise exception 'Reverse the loan repayment first'; end if;
    update public.vouchers set cancelled = true, cancel_note = 'Reversed from ' || row.no where id = vr.id;
    if vr.tag <> '' then posts := posts - vr.tag; end if;
  end if;
  if p ? 'entry' then -- the purchase entry: stock in at landed rates
    if me not in ('Owner', 'Supervisor') then raise exception 'Only the owner or the supervisor can take stock in'; end if;
    if old->>'stage' = 'Received' then raise exception 'Purchase entry is already posted'; end if;
    if not coalesce((old->>'costLocked')::boolean, false) then raise exception 'Lock the custom sheet first (step 5)'; end if;
    perform public.post_named_journal(c, vendor, 'purchase', (p->'entry'->>'date')::date, p->'entry'->>'narration', 'GRN ' || row.no, 'entry',
      jsonb_build_object('lines', p->'entry'->'shown', 'importId', row.id), p->'entry'->'lines', p->'entry'->'moves', row.id);
    d := jsonb_set(d, '{stage}', '"Received"');
  end if;
  if p ? 'ret' then -- a purchase return or shortage claim
    if old->>'stage' <> 'Received' then raise exception 'Post the purchase entry before a return'; end if;
    perform public.post_named_journal(c, vendor, 'debit_note', current_date, p->'ret'->>'narration', p->'ret'->>'ref', 'return',
      jsonb_build_object('lines', p->'ret'->'shown', 'importId', row.id), p->'ret'->'lines', p->'ret'->'moves', row.id);
  end if;

  d := jsonb_set(d, '{lc,posts}', posts, true);
  d := jsonb_set(d, '{stage}', to_jsonb(public.import_stage(d)));
  update public.imports set data = d, stage = d->>'stage', supplier_ledger_id = vendor, version = version + 1, updated_at = now(), updated_by = public.me_name()
  where id = row.id returning * into row;
  return jsonb_build_object('id', row.id, 'no', row.no, 'version', row.version, 'journal_no', jno, 'message', 'Saved ' || row.no);
end $$;

-- a purchase request or RFQ. p: { company, kind: PRQ|RFQ, id?, version?, data } → { id, no, version }
create or replace function public.purchase_request_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; k text := p->>'kind'; d jsonb := p->'data'; row public.purchase_requests; me text; n int; no text;
begin
  me := public.role_title(c);
  if me is null or me = 'Salesman' then raise exception 'Your role can''t make purchase requests'; end if;
  if k not in ('PRQ', 'RFQ') then raise exception 'Only purchase requests and RFQs are saved here'; end if;
  if coalesce(p->>'id', '') = '' then
    perform pg_advisory_xact_lock(hashtext(c::text || ':' || k));
    select coalesce(max(nullif(regexp_replace(pr.no, '\D', '', 'g'), '')::int), 0) + 1 into n from public.purchase_requests pr where company_id = c and kind = k;
    no := k || '-' || lpad(n::text, 4, '0');
    if k = 'PRQ' and coalesce(d->>'status', 'Pending') not in ('Pending') then raise exception 'A new request starts as pending'; end if;
    d := jsonb_set(d, '{no}', to_jsonb(no));
    insert into public.purchase_requests (company_id, kind, no, status, data) values (c, k, no, coalesce(d->>'status', ''), d) returning * into row;
    update public.purchase_requests set data = jsonb_set(data, '{id}', to_jsonb(row.id::text)) where id = row.id returning * into row;
    return jsonb_build_object('id', row.id, 'no', row.no, 'version', row.version);
  end if;
  select * into row from public.purchase_requests where id = (p->>'id')::uuid and company_id = c for update;
  if row.id is null then raise exception 'Not found'; end if;
  if p ? 'version' and (p->>'version')::int <> row.version then raise exception '% was changed a moment ago — it has been reloaded, do it again', row.no; end if;
  if k = 'PRQ' and (d->>'status') is distinct from (row.data->>'status') and d->>'status' in ('Approved', 'Rejected') and me <> 'Owner' then
    raise exception 'Only the owner approves purchase requests';
  end if;
  d := jsonb_set(jsonb_set(d, '{no}', to_jsonb(row.no)), '{id}', to_jsonb(row.id::text));
  update public.purchase_requests set data = d, status = coalesce(d->>'status', ''), version = version + 1, updated_at = now() where id = row.id returning * into row;
  return jsonb_build_object('id', row.id, 'no', row.no, 'version', row.version);
end $$;

revoke execute on function public.import_save(jsonb) from public, anon;
revoke execute on function public.purchase_request_save(jsonb) from public, anon;
grant execute on function public.import_save(jsonb) to authenticated;
grant execute on function public.purchase_request_save(jsonb) to authenticated;
grant execute on function public.import_stage(jsonb) to authenticated;
commit;
