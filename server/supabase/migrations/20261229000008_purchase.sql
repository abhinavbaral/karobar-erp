begin;
-- Phase 2 · 0008 · Purchase: orders to vendors, goods received, purchase bills, returns and payments, posting into the books.
-- Flow:  PO (order to the vendor, in INR/NPR/USD) → GRN (goods received: Receipt Note, stock comes in at the landing rate)
--        → PI (purchase bill: Dr Purchase + Dr VAT, Cr vendor; no stock again, it came in with the GRN)
--        → payments to the vendor (Payment voucher). A return (PR) posts a Debit Note and takes the stock back out.
-- The L/C, customs and clearing costs stay in the business side for now; the landing rate they give is what the GRN uses.

create table public.purchase_docs (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  kind             text not null check (kind in ('PO', 'GRN', 'PI', 'PR')),
  no               text not null,
  date             date not null default current_date,
  vendor_ledger_id uuid not null references public.ledgers(id) on delete restrict,
  godown_id        uuid references public.godowns(id) on delete set null,
  currency         text not null default 'NPR' check (currency in ('NPR', 'INR', 'USD')),
  fx               numeric(12,4) not null default 1 check (fx > 0),      -- NPR per unit of currency
  vendor_ref       text not null default '',                           -- their bill or proforma no.
  status           text not null default 'open' check (status in ('open', 'part_received', 'received', 'billed', 'returned', 'cancelled', 'done')),
  from_doc_id      uuid references public.purchase_docs(id) on delete set null,
  subtotal         bigint not null default 0,      -- paisa, NPR
  vat              bigint not null default 0,
  total            bigint not null default 0,
  paid             bigint not null default 0,
  note             text not null default '',
  voucher_id       uuid references public.vouchers(id),
  client_id        uuid,
  created_by       uuid default auth.uid() references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (company_id, kind, no),
  unique (company_id, client_id)
);
create index purchase_docs_vendor on public.purchase_docs (company_id, vendor_ledger_id);
create trigger purchase_docs_touch before update on public.purchase_docs for each row execute function public.touch_updated_at();

create table public.purchase_lines (
  id          bigint generated always as identity primary key,
  doc_id      uuid not null references public.purchase_docs(id) on delete cascade,
  company_id  uuid not null references public.companies(id) on delete cascade,
  line        smallint not null,
  item_id     uuid not null references public.stock_items(id) on delete restrict,
  qty         bigint not null check (qty > 0),
  got_qty     bigint not null default 0 check (got_qty >= 0),   -- on a PO: received so far
  frate       bigint not null default 0,                       -- rate in the doc's currency (paise / cents)
  rate        bigint not null check (rate >= 0),               -- NPR paisa per unit (landing rate on a GRN)
  vat_rate    numeric(5,2) not null default 13,
  amount      bigint not null default 0,
  unique (doc_id, line)
);

alter table public.purchase_docs enable row level security;
alter table public.purchase_lines enable row level security;
create policy "staff read" on public.purchase_docs for select to authenticated
  using ((select public.has_role(company_id, '{owner,supervisor,accountant,store}')));
create policy "staff read" on public.purchase_lines for select to authenticated
  using (exists (select 1 from public.purchase_docs d where d.id = doc_id));

create function public.next_purchase_no(c uuid, k text) returns text
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(c::text || ':purchase:' || k));
  select coalesce(max(nullif(regexp_replace(no, '\D', '', 'g'), '')::int), 0) + 1 into n from public.purchase_docs where company_id = c and kind = k;
  return k || '-' || lpad(n::text, 4, '0');
end $$;
revoke execute on function public.next_purchase_no(uuid, text) from public, anon, authenticated;

create function public.purchase_doc_totals(d uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.purchase_lines set amount = round(qty * rate / 1000.0) where doc_id = d;
  update public.purchase_docs p set
    subtotal = t.s, vat = t.v, total = t.s + t.v
  from (select coalesce(sum(amount), 0) s, coalesce(sum(round(amount * vat_rate / 100)), 0) v from public.purchase_lines where doc_id = d) t
  where p.id = d;
end $$;
revoke execute on function public.purchase_doc_totals(uuid) from public, anon, authenticated;

-- ---------- purchase order ----------
-- p: { company, id?, date?, vendor_ledger_id, godown_id?, currency?, fx?, vendor_ref?, note?, client_id?,
--      lines: [{ item_id, qty, frate }] }      rate in NPR = frate × fx (an INR order uses the company's INR rate when fx is left out)
create function public.save_purchase_order(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := (p->>'company')::uuid; d uuid := (p->>'id')::uuid; cur text := coalesce(p->>'currency', 'INR'); rate_fx numeric; l jsonb; n int := 0; dr numeric; it public.stock_items;
begin
  if not public.has_role(c, '{owner,supervisor,accountant}') then raise exception 'Your role can''t make purchase orders'; end if;
  if p ? 'client_id' and d is null then
    select id into d from public.purchase_docs where company_id = c and client_id = (p->>'client_id')::uuid;
    if d is not null then return d; end if;
  end if;
  if not exists (select 1 from public.ledgers where id = (p->>'vendor_ledger_id')::uuid and company_id = c) then raise exception 'Pick a vendor from this company'; end if;
  if jsonb_array_length(coalesce(p->'lines', '[]')) = 0 then raise exception 'Add at least one item'; end if;
  select vat_rate, case cur when 'INR' then inr_rate else 1 end into dr, rate_fx from public.company_settings where company_id = c;
  rate_fx := coalesce((p->>'fx')::numeric, rate_fx);
  if d is null then
    insert into public.purchase_docs (company_id, kind, no, date, vendor_ledger_id, godown_id, currency, fx, vendor_ref, note, client_id)
    values (c, 'PO', public.next_purchase_no(c, 'PO'), coalesce((p->>'date')::date, current_date), (p->>'vendor_ledger_id')::uuid,
            coalesce((p->>'godown_id')::uuid, (select id from public.godowns where company_id = c and is_main)), cur, rate_fx,
            coalesce(p->>'vendor_ref', ''), coalesce(p->>'note', ''), (p->>'client_id')::uuid)
    returning id into d;
  else
    if exists (select 1 from public.purchase_lines where doc_id = d and got_qty > 0) then raise exception 'Goods have come in against this order; it can''t be changed'; end if;
    update public.purchase_docs set vendor_ledger_id = (p->>'vendor_ledger_id')::uuid, currency = cur, fx = rate_fx,
      vendor_ref = coalesce(p->>'vendor_ref', vendor_ref), note = coalesce(p->>'note', note)
    where id = d and company_id = c and kind = 'PO';
    if not found then raise exception 'Purchase order not found'; end if;
    delete from public.purchase_lines where doc_id = d;
  end if;
  for l in select * from jsonb_array_elements(p->'lines') loop
    select * into it from public.stock_items where id = (l->>'item_id')::uuid and company_id = c;
    if it.id is null then raise exception 'An item on this order isn''t in this company'; end if;
    n := n + 1;
    insert into public.purchase_lines (doc_id, company_id, line, item_id, qty, frate, rate, vat_rate)
    values (d, c, n, it.id, (l->>'qty')::bigint, coalesce((l->>'frate')::bigint, it.inr_rate), round(coalesce((l->>'frate')::bigint, it.inr_rate) * rate_fx), coalesce(it.vat_rate, dr));
  end loop;
  perform public.purchase_doc_totals(d);
  return d;
end $$;

-- ---------- goods received (Receipt Note: stock in) ----------
-- lines: [{ line, qty, rate? }]  rate = landing rate in NPR paisa (left out = the item's landing rate, else the PO rate)
create function public.receive_goods(po uuid, lines jsonb, vendor_ref text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare o public.purchase_docs; g uuid; l jsonb; src public.purchase_lines; n int := 0; v uuid; landing bigint;
begin
  select * into o from public.purchase_docs where id = po and kind = 'PO' for update;
  if o.id is null then raise exception 'Purchase order not found'; end if;
  if not public.has_role(o.company_id, '{owner,supervisor,store}') then raise exception 'Only the store receives goods'; end if;
  insert into public.purchase_docs (company_id, kind, no, vendor_ledger_id, godown_id, currency, fx, vendor_ref, from_doc_id, status)
  values (o.company_id, 'GRN', public.next_purchase_no(o.company_id, 'GRN'), o.vendor_ledger_id, o.godown_id, o.currency, o.fx,
          coalesce(nullif(vendor_ref, ''), o.vendor_ref), po, 'received')
  returning id into g;
  for l in select * from jsonb_array_elements(coalesce(lines, '[]')) loop
    select * into src from public.purchase_lines where doc_id = po and line = (l->>'line')::int for update;
    if src.id is null then raise exception 'Line % isn''t on %', l->>'line', o.no; end if;
    continue when coalesce((l->>'qty')::bigint, 0) <= 0;
    select nullif(landing_rate, 0) into landing from public.stock_items where id = src.item_id;
    n := n + 1;
    insert into public.purchase_lines (doc_id, company_id, line, item_id, qty, frate, rate, vat_rate)
    values (g, o.company_id, n, src.item_id, (l->>'qty')::bigint, src.frate, coalesce((l->>'rate')::bigint, landing, src.rate), src.vat_rate);
    update public.purchase_lines set got_qty = got_qty + (l->>'qty')::bigint where id = src.id;
  end loop;
  if n = 0 then raise exception 'Enter what came in'; end if;
  perform public.purchase_doc_totals(g);
  v := public.post_voucher(jsonb_build_object(
    'company', o.company_id, 'base', 'receipt_note', 'date', current_date, 'party_ledger_id', o.vendor_ledger_id,
    'narration', 'Received against ' || o.no, 'ref', o.no, 'source', 'purchase', 'source_id', g,
    'moves', (select jsonb_agg(jsonb_build_object('item_id', item_id, 'godown_id', o.godown_id, 'qty', qty, 'rate', rate, 'amount', amount) order by line)
              from public.purchase_lines where doc_id = g)));
  update public.purchase_docs set voucher_id = v where id = g;
  update public.purchase_docs set status = case when exists (select 1 from public.purchase_lines where doc_id = po and got_qty < qty) then 'part_received' else 'received' end where id = po;
  return g;
end $$;

-- ---------- the vendor's bill (Purchase voucher) against goods received ----------
create function public.book_purchase_bill(grn uuid, vendor_ref text default '', bill_date date default current_date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g public.purchase_docs; pi uuid; b public.purchase_docs; v uuid;
begin
  select * into g from public.purchase_docs where id = grn and kind = 'GRN' for update;
  if g.id is null then raise exception 'Goods received note not found'; end if;
  if not public.has_role(g.company_id, '{owner,accountant}') then raise exception 'Only the owner or accountant books purchase bills'; end if;
  if g.status = 'billed' then raise exception '% is already billed', g.no; end if;
  insert into public.purchase_docs (company_id, kind, no, date, vendor_ledger_id, godown_id, currency, fx, vendor_ref, from_doc_id, status)
  values (g.company_id, 'PI', public.next_purchase_no(g.company_id, 'PI'), bill_date, g.vendor_ledger_id, g.godown_id, g.currency, g.fx,
          coalesce(nullif(vendor_ref, ''), g.vendor_ref), grn, 'billed')
  returning id into pi;
  insert into public.purchase_lines (doc_id, company_id, line, item_id, qty, frate, rate, vat_rate)
    select pi, company_id, line, item_id, qty, frate, rate, vat_rate from public.purchase_lines where doc_id = grn;
  perform public.purchase_doc_totals(pi);
  select * into b from public.purchase_docs where id = pi;
  v := public.post_voucher(jsonb_build_object(
    'company', b.company_id, 'base', 'purchase', 'date', b.date, 'party_ledger_id', b.vendor_ledger_id,
    'narration', 'Bill ' || b.vendor_ref || ' for ' || g.no, 'ref', b.no, 'source', 'purchase', 'source_id', pi,
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', public.system_ledger(b.company_id, 'purchase'), 'amount', b.subtotal, 'role', 'items'),
      jsonb_build_object('ledger_id', public.system_ledger(b.company_id, 'vat'), 'amount', b.vat, 'role', 'vat'),
      jsonb_build_object('ledger_id', b.vendor_ledger_id, 'amount', -b.total, 'role', 'party'))));
  update public.purchase_docs set voucher_id = v where id = pi;
  update public.purchase_docs set status = 'billed' where id = grn;
  return pi;
end $$;

-- ---------- a return to the vendor (Debit Note, stock goes out) ----------
create function public.purchase_return(pi uuid, lines jsonb, reason text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare b public.purchase_docs; pr uuid; r public.purchase_docs; l jsonb; src public.purchase_lines; n int := 0; v uuid; back bigint;
begin
  select * into b from public.purchase_docs where id = pi and kind = 'PI' for update;
  if b.id is null then raise exception 'Purchase bill not found'; end if;
  if not public.has_role(b.company_id, '{owner,accountant,supervisor}') then raise exception 'Your role can''t make purchase returns'; end if;
  insert into public.purchase_docs (company_id, kind, no, vendor_ledger_id, godown_id, currency, fx, from_doc_id, status, note)
  values (b.company_id, 'PR', public.next_purchase_no(b.company_id, 'PR'), b.vendor_ledger_id, b.godown_id, b.currency, b.fx, pi, 'returned', coalesce(reason, ''))
  returning id into pr;
  for l in select * from jsonb_array_elements(coalesce(lines, '[]')) loop
    select * into src from public.purchase_lines where doc_id = pi and line = (l->>'line')::int;
    if src.id is null then raise exception 'Line % isn''t on %', l->>'line', b.no; end if;
    select coalesce(sum(rl.qty), 0) into back from public.purchase_lines rl join public.purchase_docs rd on rd.id = rl.doc_id
      where rd.from_doc_id = pi and rd.kind = 'PR' and rd.id <> pr and rl.item_id = src.item_id;
    if (l->>'qty')::bigint <= 0 or (l->>'qty')::bigint + back > src.qty then raise exception 'Can''t return more than was bought on line %', src.line; end if;
    n := n + 1;
    insert into public.purchase_lines (doc_id, company_id, line, item_id, qty, frate, rate, vat_rate)
    values (pr, b.company_id, n, src.item_id, (l->>'qty')::bigint, src.frate, src.rate, src.vat_rate);
  end loop;
  if n = 0 then raise exception 'Pick what is going back'; end if;
  perform public.purchase_doc_totals(pr);
  select * into r from public.purchase_docs where id = pr;
  v := public.post_voucher(jsonb_build_object(
    'company', r.company_id, 'base', 'debit_note', 'date', r.date, 'party_ledger_id', r.vendor_ledger_id,
    'narration', 'Return ' || r.no || ' against ' || b.no || case when r.note <> '' then ': ' || r.note else '' end,
    'ref', r.no, 'source', 'purchase', 'source_id', pr,
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', r.vendor_ledger_id, 'amount', r.total, 'role', 'party'),
      jsonb_build_object('ledger_id', public.system_ledger(r.company_id, 'purchase'), 'amount', -r.subtotal, 'role', 'items'),
      jsonb_build_object('ledger_id', public.system_ledger(r.company_id, 'vat'), 'amount', -r.vat, 'role', 'vat')),
    'moves', (select jsonb_agg(jsonb_build_object('item_id', item_id, 'godown_id', r.godown_id, 'qty', -qty, 'rate', rate, 'amount', amount) order by line)
              from public.purchase_lines where doc_id = pr)));
  update public.purchase_docs set voucher_id = v where id = pr;
  return pr;
end $$;

-- ---------- money out to a vendor or for an expense (Payment voucher) ----------
-- p: { company, to_ledger_id, amount, from_ledger_id (cash or bank; default Cash), date?, bill_id?, narration?, client_id? }
create function public.record_payment(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := (p->>'company')::uuid; amt bigint := (p->>'amount')::bigint; b public.purchase_docs; from_l uuid; v uuid;
begin
  if not public.has_role(c, '{owner,accountant}') then raise exception 'Only the owner or accountant pays out'; end if;
  if amt is null or amt <= 0 then raise exception 'Enter how much was paid'; end if;
  from_l := coalesce((p->>'from_ledger_id')::uuid, public.system_ledger(c, 'cash'));
  if not exists (select 1 from public.ledgers where id = from_l and company_id = c and kind in ('cash', 'bank')) then raise exception 'Pay from a cash or bank ledger'; end if;
  if not exists (select 1 from public.ledgers where id = (p->>'to_ledger_id')::uuid and company_id = c) then raise exception 'Pick who is paid from this company'; end if;
  if p ? 'bill_id' then
    select * into b from public.purchase_docs where id = (p->>'bill_id')::uuid and company_id = c and kind = 'PI' for update;
    if b.id is null then raise exception 'Purchase bill not found'; end if;
    if amt > b.total - b.paid then raise exception 'Only Rs % is left on %', round((b.total - b.paid) / 100.0, 2), b.no; end if;
  end if;
  v := public.post_voucher(jsonb_build_object(
    'company', c, 'base', 'payment', 'date', coalesce(p->>'date', current_date::text), 'party_ledger_id', p->>'to_ledger_id',
    'narration', coalesce(p->>'narration', case when b.id is not null then 'Paid against ' || b.no else 'Paid' end),
    'ref', coalesce(b.no, ''), 'source', 'purchase', 'source_id', b.id, 'client_id', p->>'client_id',
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', p->>'to_ledger_id', 'amount', amt, 'role', 'party'),
      jsonb_build_object('ledger_id', from_l, 'amount', -amt, 'role', 'line'))));
  if b.id is not null and exists (select 1 from public.vouchers where id = v and created_at = now()) then
    update public.purchase_docs set paid = paid + amt, status = case when paid + amt >= total then 'done' else status end where id = b.id;
  end if;
  return v;
end $$;

do $$
declare f text;
begin
  foreach f in array array['save_purchase_order(jsonb)', 'receive_goods(uuid, jsonb, text)', 'book_purchase_bill(uuid, text, date)',
                           'purchase_return(uuid, jsonb, text)', 'record_payment(jsonb)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
commit;
