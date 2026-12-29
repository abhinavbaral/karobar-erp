begin;
-- Phase 2 · 0007 · Sales: quotations, orders, packing, invoices, returns and receipts, all posting into the books (0006).
-- Flow:  QT (quote) → SO (order) → review steps from company_settings.order_route → To pick → packed by the store
--        (Delivery Note: stock leaves the godown) → invoice by billing (Sales voucher: Dr party, Cr Sales, Cr VAT)
--        → receipts against it (Receipt voucher). A return (SR) posts a Credit Note and brings the stock back.
-- So the stock and the ledgers are the same numbers on every screen: there is no second copy to keep in step.
-- The owner's own order skips the review steps (he is the one who'd approve them); a supervisor's skips the supervisor steps.
-- Money is paisa, quantities thousandths, discounts percent.

create table public.sales_docs (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  kind             text not null check (kind in ('QT', 'SO', 'INV', 'SR')),
  no               text not null,
  date             date not null default current_date,
  party_ledger_id  uuid not null references public.ledgers(id) on delete restrict,
  salesman_id      uuid references public.salesmen(id) on delete set null,
  godown_id        uuid references public.godowns(id) on delete set null,
  status           text not null default 'draft'
                   check (status in ('draft', 'review', 'to_pick', 'packed', 'invoiced', 'returned', 'converted', 'rejected', 'cancelled', 'done')),
  from_doc_id      uuid references public.sales_docs(id) on delete set null,   -- QT → SO → INV → SR
  subtotal         bigint not null default 0,
  discount         bigint not null default 0,
  vat              bigint not null default 0,
  round_off        bigint not null default 0,
  total            bigint not null default 0,
  paid             bigint not null default 0,
  note             text not null default '',
  dn_voucher_id    uuid references public.vouchers(id),   -- delivery note posted at packing
  voucher_id       uuid references public.vouchers(id),   -- the sales voucher (INV) or credit note (SR)
  client_id        uuid,
  created_by       uuid default auth.uid() references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (company_id, kind, no),
  unique (company_id, client_id)
);
create index sales_docs_party on public.sales_docs (company_id, party_ledger_id);
create index sales_docs_status on public.sales_docs (company_id, kind, status);
create trigger sales_docs_touch before update on public.sales_docs for each row execute function public.touch_updated_at();

create table public.sales_lines (
  id            bigint generated always as identity primary key,
  doc_id        uuid not null references public.sales_docs(id) on delete cascade,
  company_id    uuid not null references public.companies(id) on delete cascade,
  line          smallint not null,
  item_id       uuid not null references public.stock_items(id) on delete restrict,
  qty           bigint not null check (qty > 0),
  packed_qty    bigint not null default 0 check (packed_qty >= 0),
  rate          bigint not null check (rate >= 0),
  discount_pct  numeric(5,2) not null default 0 check (discount_pct between 0 and 100),
  vat_rate      numeric(5,2) not null default 13,
  amount        bigint not null default 0,      -- after discount, before VAT
  unique (doc_id, line)
);

create table public.doc_approvals (
  id          bigint generated always as identity primary key,
  doc_id      uuid not null references public.sales_docs(id) on delete cascade,
  company_id  uuid not null references public.companies(id) on delete cascade,
  seq         smallint not null,
  step_id     text not null,
  role        text not null,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'skipped')),
  note        text not null default '',
  by_user     uuid references auth.users(id),
  at          timestamptz,
  unique (doc_id, step_id)
);

alter table public.sales_docs enable row level security;
alter table public.sales_lines enable row level security;
alter table public.doc_approvals enable row level security;
-- a salesman sees his own; everyone else in the company sees all. Writes only through the functions below.
create policy "members read" on public.sales_docs for select to authenticated
  using ((select public.is_member(company_id)) and (not (select public.has_role(company_id, '{salesman}')) or created_by = (select auth.uid())));
create policy "members read" on public.sales_lines for select to authenticated
  using (exists (select 1 from public.sales_docs d where d.id = doc_id));
create policy "members read" on public.doc_approvals for select to authenticated
  using (exists (select 1 from public.sales_docs d where d.id = doc_id));

-- ---------- helpers ----------
create function public.next_doc_no(c uuid, k text) returns text
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(c::text || ':sales:' || k));
  select coalesce(max(nullif(regexp_replace(no, '\D', '', 'g'), '')::int), 0) + 1 into n
    from public.sales_docs where company_id = c and kind = k;
  return k || '-' || lpad(n::text, 4, '0');
end $$;
revoke execute on function public.next_doc_no(uuid, text) from public, anon, authenticated;

-- works the totals out again from the lines: the device's numbers are never trusted
create function public.sales_doc_totals(d uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s bigint; disc bigint; v bigint; raw numeric;
begin
  update public.sales_lines set amount = round(qty * rate / 1000.0 * (1 - discount_pct / 100)) where doc_id = d;
  select coalesce(sum(round(qty * rate / 1000.0)), 0), coalesce(sum(amount), 0), coalesce(sum(round(amount * vat_rate / 100)), 0)
    into s, disc, v from public.sales_lines where doc_id = d;
  raw := disc + v;
  update public.sales_docs set subtotal = s, discount = s - disc, vat = v,
    round_off = (round(raw / 100) * 100) - raw, total = round(raw / 100) * 100
  where id = d;
end $$;
revoke execute on function public.sales_doc_totals(uuid) from public, anon, authenticated;

-- the review steps for an order: route steps of kind review, the discount ones only when a line is over the limit
create function public.build_review_steps(d uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare doc public.sales_docs; st jsonb; n int := 0; over boolean; mine text; at_start boolean := true;
begin
  select * into doc from public.sales_docs where id = d;
  select exists (select 1 from public.sales_lines l, public.company_settings s
                 where l.doc_id = d and s.company_id = doc.company_id and l.discount_pct > s.discount_limit) into over;
  mine := public.my_role(doc.company_id);
  delete from public.doc_approvals where doc_id = d;
  for st in select * from jsonb_array_elements((select order_route from public.company_settings where company_id = doc.company_id)) loop
    continue when st->>'kind' <> 'review';
    continue when st->>'when' = 'discount' and not over;
    n := n + 1;
    -- the person's own leading steps are already approved: the owner approves everything, a supervisor his own steps
    if at_start and (mine = 'owner' or mine = st->>'role') then
      insert into public.doc_approvals (doc_id, company_id, seq, step_id, role, status, note, by_user, at)
      values (d, doc.company_id, n, st->>'id', st->>'role', 'approved', 'Approved when ' || mine || ' saved it', auth.uid(), now());
    else
      at_start := false;
      insert into public.doc_approvals (doc_id, company_id, seq, step_id, role) values (d, doc.company_id, n, st->>'id', st->>'role');
    end if;
  end loop;
  -- the owner approves later steps too, as soon as an owner step is reached
  update public.sales_docs set status = case
      when exists (select 1 from public.doc_approvals where doc_id = d and status = 'pending') then 'review' else 'to_pick' end
  where id = d;
end $$;
revoke execute on function public.build_review_steps(uuid) from public, anon, authenticated;

-- ---------- save a quote or an order ----------
-- p: { company, kind: 'QT'|'SO', id?, date?, party_ledger_id, salesman_id?, godown_id?, note?, client_id?, submit?: bool,
--      lines: [{ item_id, qty, rate?, discount_pct? }] }    (rate left out = the item's selling rate)
create function public.save_sales_doc(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c uuid := (p->>'company')::uuid; k text := coalesce(p->>'kind', 'SO'); d uuid := (p->>'id')::uuid;
  doc public.sales_docs; l jsonb; n int := 0; it public.stock_items; vr numeric; dr numeric;
begin
  if k not in ('QT', 'SO') then raise exception 'Only quotes and orders are saved here'; end if;
  if not public.has_role(c, '{owner,supervisor,billing,salesman,accountant}') then raise exception 'Your role can''t make sales orders'; end if;
  if p ? 'client_id' and d is null then
    select id into d from public.sales_docs where company_id = c and client_id = (p->>'client_id')::uuid;
    if d is not null then return d; end if;
  end if;
  if not exists (select 1 from public.ledgers where id = (p->>'party_ledger_id')::uuid and company_id = c) then
    raise exception 'Pick a customer from this company';
  end if;
  if jsonb_array_length(coalesce(p->'lines', '[]')) = 0 then raise exception 'Add at least one item'; end if;
  select vat_rate into dr from public.company_settings where company_id = c;

  if d is null then
    insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, note, client_id)
    values (c, k, public.next_doc_no(c, k), coalesce((p->>'date')::date, current_date), (p->>'party_ledger_id')::uuid,
            (p->>'salesman_id')::uuid, coalesce((p->>'godown_id')::uuid, (select id from public.godowns where company_id = c and is_main)),
            coalesce(p->>'note', ''), (p->>'client_id')::uuid)
    returning id into d;
  else
    select * into doc from public.sales_docs where id = d and company_id = c for update;
    if doc.id is null then raise exception 'Order not found'; end if;
    if doc.status not in ('draft', 'review', 'rejected') then raise exception '% is past review and can''t be changed', doc.no; end if;
    if public.has_role(c, '{salesman}') and doc.created_by is distinct from auth.uid() then raise exception 'That isn''t your order'; end if;
    update public.sales_docs set date = coalesce((p->>'date')::date, date), party_ledger_id = (p->>'party_ledger_id')::uuid,
      salesman_id = (p->>'salesman_id')::uuid, godown_id = coalesce((p->>'godown_id')::uuid, godown_id),
      note = coalesce(p->>'note', note), status = 'draft'
    where id = d;
    delete from public.sales_lines where doc_id = d;
  end if;

  for l in select * from jsonb_array_elements(p->'lines') loop
    select * into it from public.stock_items where id = (l->>'item_id')::uuid and company_id = c;
    if it.id is null then raise exception 'An item on this order isn''t in this company'; end if;
    n := n + 1;
    vr := coalesce(it.vat_rate, dr);
    insert into public.sales_lines (doc_id, company_id, line, item_id, qty, rate, discount_pct, vat_rate)
    values (d, c, n, it.id, (l->>'qty')::bigint, coalesce((l->>'rate')::bigint, it.selling_rate),
            coalesce((l->>'discount_pct')::numeric, 0), vr);
  end loop;
  perform public.sales_doc_totals(d);
  if k = 'SO' and coalesce((p->>'submit')::boolean, true) then perform public.build_review_steps(d); end if;
  return d;
end $$;

-- ---------- quote → order ----------
create function public.quote_to_order(qt uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare q public.sales_docs; so uuid;
begin
  select * into q from public.sales_docs where id = qt and kind = 'QT' for update;
  if q.id is null then raise exception 'Quote not found'; end if;
  if not public.has_role(q.company_id, '{owner,supervisor,billing,salesman,accountant}') then raise exception 'Your role can''t make orders'; end if;
  if q.status = 'converted' then raise exception '% is already an order', q.no; end if;
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, note, from_doc_id)
  values (q.company_id, 'SO', public.next_doc_no(q.company_id, 'SO'), current_date, q.party_ledger_id, q.salesman_id, q.godown_id, q.note, q.id)
  returning id into so;
  insert into public.sales_lines (doc_id, company_id, line, item_id, qty, rate, discount_pct, vat_rate)
    select so, company_id, line, item_id, qty, rate, discount_pct, vat_rate from public.sales_lines where doc_id = qt;
  update public.sales_docs set status = 'converted' where id = qt;
  perform public.sales_doc_totals(so);
  perform public.build_review_steps(so);
  return so;
end $$;

-- ---------- approve or reject a review step ----------
create function public.review_sales_doc(d uuid, ok boolean, note text default '') returns text
language plpgsql security definer set search_path = '' as $$
declare doc public.sales_docs; st public.doc_approvals; mine text;
begin
  select * into doc from public.sales_docs where id = d for update;
  if doc.id is null then raise exception 'Order not found'; end if;
  if doc.status <> 'review' then raise exception '% isn''t waiting for review', doc.no; end if;
  mine := public.my_role(doc.company_id);
  select * into st from public.doc_approvals where doc_id = d and status = 'pending' order by seq limit 1;
  if mine <> 'owner' and mine is distinct from st.role then raise exception 'This step is for the %', st.role; end if;
  update public.doc_approvals set status = case when ok then 'approved' else 'rejected' end,
    note = coalesce(review_sales_doc.note, ''), by_user = auth.uid(), at = now() where id = st.id;
  if not ok then update public.sales_docs set status = 'rejected' where id = d; return 'rejected'; end if;
  -- once the owner has approved, later owner steps are already done
  if mine = 'owner' then
    update public.doc_approvals set status = 'skipped', note = 'Already approved by the owner', at = now()
    where doc_id = d and status = 'pending' and role = 'owner';
  end if;
  if not exists (select 1 from public.doc_approvals where doc_id = d and status = 'pending') then
    update public.sales_docs set status = 'to_pick' where id = d; return 'to_pick';
  end if;
  return 'review';
end $$;

-- ---------- the store packs: stock leaves the godown (Delivery Note) ----------
-- lines: [{ line, qty }] packed per line; left out = all of it. Packing less than ordered is fine; the invoice bills what was packed.
create function public.pack_sales_order(d uuid, lines jsonb default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare doc public.sales_docs; v uuid; l jsonb;
begin
  select * into doc from public.sales_docs where id = d and kind = 'SO' for update;
  if doc.id is null then raise exception 'Order not found'; end if;
  if not public.has_role(doc.company_id, '{owner,supervisor,store}') then raise exception 'Only the store packs orders'; end if;
  if doc.status <> 'to_pick' then raise exception '% isn''t ready to pack', doc.no; end if;
  update public.sales_lines set packed_qty = qty where doc_id = d;
  if lines is not null then
    for l in select * from jsonb_array_elements(lines) loop
      update public.sales_lines set packed_qty = least(qty, greatest(0, (l->>'qty')::bigint)) where doc_id = d and line = (l->>'line')::int;
    end loop;
  end if;
  if not exists (select 1 from public.sales_lines where doc_id = d and packed_qty > 0) then raise exception 'Nothing was packed'; end if;
  v := public.post_voucher(jsonb_build_object(
    'company', doc.company_id, 'base', 'delivery_note', 'date', current_date, 'party_ledger_id', doc.party_ledger_id,
    'narration', 'Packed for ' || doc.no, 'ref', doc.no, 'source', 'sales', 'source_id', d,
    'moves', (select jsonb_agg(jsonb_build_object('item_id', item_id, 'godown_id', doc.godown_id, 'qty', -packed_qty, 'rate', rate,
                                                  'amount', round(packed_qty * rate / 1000.0)) order by line)
              from public.sales_lines where doc_id = d and packed_qty > 0)));
  update public.sales_docs set status = 'packed', dn_voucher_id = v where id = d;
  return v;
end $$;

-- ---------- billing raises the invoice (Sales voucher) ----------
create function public.raise_invoice(so uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare o public.sales_docs; inv uuid; i public.sales_docs; v uuid; sales_l uuid; vat_l uuid; ro_l uuid;
begin
  select * into o from public.sales_docs where id = so and kind = 'SO' for update;
  if o.id is null then raise exception 'Order not found'; end if;
  if not public.has_role(o.company_id, '{owner,billing,accountant}') then raise exception 'Only billing raises invoices'; end if;
  if o.status <> 'packed' then raise exception '% has to be packed before it''s billed', o.no; end if;
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, note, from_doc_id, dn_voucher_id, status)
  values (o.company_id, 'INV', public.next_doc_no(o.company_id, 'INV'), current_date, o.party_ledger_id, o.salesman_id, o.godown_id,
          o.note, o.id, o.dn_voucher_id, 'invoiced')
  returning id into inv;
  insert into public.sales_lines (doc_id, company_id, line, item_id, qty, packed_qty, rate, discount_pct, vat_rate)
    select inv, company_id, line, item_id, packed_qty, packed_qty, rate, discount_pct, vat_rate
    from public.sales_lines where doc_id = so and packed_qty > 0;
  perform public.sales_doc_totals(inv);
  select * into i from public.sales_docs where id = inv;
  sales_l := public.system_ledger(o.company_id, 'sales'); vat_l := public.system_ledger(o.company_id, 'vat'); ro_l := public.system_ledger(o.company_id, 'round_off');
  -- the stock already left with the delivery note, so the invoice posts ledgers only (as Tally does after a delivery note)
  v := public.post_voucher(jsonb_build_object(
    'company', o.company_id, 'base', 'sales', 'date', i.date, 'party_ledger_id', i.party_ledger_id,
    'narration', 'Invoice ' || i.no || ' for ' || o.no, 'ref', i.no, 'source', 'sales', 'source_id', inv,
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', i.party_ledger_id, 'amount', i.total, 'role', 'party'),
      jsonb_build_object('ledger_id', sales_l, 'amount', -(i.subtotal - i.discount), 'role', 'items'),
      jsonb_build_object('ledger_id', vat_l, 'amount', -i.vat, 'role', 'vat'),
      jsonb_build_object('ledger_id', ro_l, 'amount', -i.round_off, 'role', 'round_off'))));
  update public.sales_docs set voucher_id = v where id = inv;
  update public.sales_docs set status = 'invoiced' where id = so;
  return inv;
end $$;

-- ---------- a return against an invoice (Credit Note, stock comes back) ----------
-- lines: [{ line, qty }] from the invoice
create function public.sales_return(inv uuid, lines jsonb, reason text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare i public.sales_docs; sr uuid; r public.sales_docs; l jsonb; src public.sales_lines; n int := 0; v uuid; back bigint;
begin
  select * into i from public.sales_docs where id = inv and kind = 'INV' for update;
  if i.id is null then raise exception 'Invoice not found'; end if;
  if not public.has_role(i.company_id, '{owner,billing,accountant,supervisor}') then raise exception 'Your role can''t take returns'; end if;
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, note, from_doc_id, status)
  values (i.company_id, 'SR', public.next_doc_no(i.company_id, 'SR'), current_date, i.party_ledger_id, i.salesman_id, i.godown_id,
          coalesce(reason, ''), inv, 'returned')
  returning id into sr;
  for l in select * from jsonb_array_elements(coalesce(lines, '[]')) loop
    select * into src from public.sales_lines where doc_id = inv and line = (l->>'line')::int;
    if src.id is null then raise exception 'Line % isn''t on %', l->>'line', i.no; end if;
    select coalesce(sum(rl.qty), 0) into back from public.sales_lines rl join public.sales_docs rd on rd.id = rl.doc_id
      where rd.from_doc_id = inv and rd.kind = 'SR' and rl.item_id = src.item_id and rd.id <> sr;
    if (l->>'qty')::bigint <= 0 or (l->>'qty')::bigint + back > src.qty then
      raise exception 'Can''t return more than was billed on line %', src.line;
    end if;
    n := n + 1;
    insert into public.sales_lines (doc_id, company_id, line, item_id, qty, packed_qty, rate, discount_pct, vat_rate)
    values (sr, i.company_id, n, src.item_id, (l->>'qty')::bigint, (l->>'qty')::bigint, src.rate, src.discount_pct, src.vat_rate);
  end loop;
  if n = 0 then raise exception 'Pick what is coming back'; end if;
  perform public.sales_doc_totals(sr);
  select * into r from public.sales_docs where id = sr;
  v := public.post_voucher(jsonb_build_object(
    'company', r.company_id, 'base', 'credit_note', 'date', r.date, 'party_ledger_id', r.party_ledger_id,
    'narration', 'Return ' || r.no || ' against ' || i.no || case when r.note <> '' then ': ' || r.note else '' end,
    'ref', r.no, 'source', 'sales', 'source_id', sr,
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', r.party_ledger_id, 'amount', -r.total, 'role', 'party'),
      jsonb_build_object('ledger_id', public.system_ledger(r.company_id, 'sales'), 'amount', r.subtotal - r.discount, 'role', 'items'),
      jsonb_build_object('ledger_id', public.system_ledger(r.company_id, 'vat'), 'amount', r.vat, 'role', 'vat'),
      jsonb_build_object('ledger_id', public.system_ledger(r.company_id, 'round_off'), 'amount', r.round_off, 'role', 'round_off')),
    'moves', (select jsonb_agg(jsonb_build_object('item_id', item_id, 'godown_id', r.godown_id, 'qty', qty, 'rate', rate,
                                                  'amount', round(qty * rate / 1000.0)) order by line)
              from public.sales_lines where doc_id = sr)));
  update public.sales_docs set voucher_id = v where id = sr;
  return sr;
end $$;

-- ---------- money in from a customer (Receipt voucher), optionally against an invoice ----------
-- p: { company, party_ledger_id, amount, into_ledger_id (cash or bank; default Cash), date?, invoice_id?, narration?, client_id? }
create function public.record_receipt(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := (p->>'company')::uuid; amt bigint := (p->>'amount')::bigint; inv public.sales_docs; into_l uuid; v uuid;
begin
  if amt is null or amt <= 0 then raise exception 'Enter how much was received'; end if;
  into_l := coalesce((p->>'into_ledger_id')::uuid, public.system_ledger(c, 'cash'));
  if not exists (select 1 from public.ledgers where id = into_l and company_id = c and kind in ('cash', 'bank')) then
    raise exception 'Money has to go into a cash or bank ledger';
  end if;
  if p ? 'invoice_id' then
    select * into inv from public.sales_docs where id = (p->>'invoice_id')::uuid and company_id = c and kind = 'INV' for update;
    if inv.id is null then raise exception 'Invoice not found'; end if;
    if inv.party_ledger_id <> (p->>'party_ledger_id')::uuid then raise exception 'That invoice is for another customer'; end if;
    if amt > inv.total - inv.paid then raise exception 'Only Rs % is left on %', round((inv.total - inv.paid) / 100.0, 2), inv.no; end if;
  end if;
  v := public.post_voucher(jsonb_build_object(
    'company', c, 'base', 'receipt', 'date', coalesce(p->>'date', current_date::text), 'party_ledger_id', p->>'party_ledger_id',
    'narration', coalesce(p->>'narration', case when inv.id is not null then 'Received against ' || inv.no else 'Received' end),
    'ref', coalesce(inv.no, ''), 'source', 'sales', 'source_id', inv.id, 'client_id', p->>'client_id',
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', into_l, 'amount', amt, 'role', 'line'),
      jsonb_build_object('ledger_id', p->>'party_ledger_id', 'amount', -amt, 'role', 'party'))));
  -- a resend returns the first voucher; count the money once
  if inv.id is not null and exists (select 1 from public.vouchers where id = v and created_at = now()) then
    update public.sales_docs set paid = paid + amt, status = case when paid + amt >= total then 'done' else status end where id = inv.id;
  end if;
  return v;
end $$;

-- the bills a customer still owes on, oldest first
create view public.open_invoices with (security_invoker = true) as
  select d.company_id, d.id, d.no, d.date, d.party_ledger_id, d.total, d.paid,
         d.total - d.paid - coalesce((select sum(r.total) from public.sales_docs r where r.from_doc_id = d.id and r.kind = 'SR'), 0) as due
  from public.sales_docs d where d.kind = 'INV' and d.status <> 'cancelled';

do $$
declare f text;
begin
  foreach f in array array['save_sales_doc(jsonb)', 'quote_to_order(uuid)', 'review_sales_doc(uuid, boolean, text)',
                           'pack_sales_order(uuid, jsonb)', 'raise_invoice(uuid)', 'sales_return(uuid, jsonb, text)', 'record_receipt(jsonb)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
commit;
