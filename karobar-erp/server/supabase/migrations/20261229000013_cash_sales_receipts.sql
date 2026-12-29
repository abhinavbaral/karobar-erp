begin;
-- Phase 2 · 0013 · Cash or credit sales, and receipts / payments from the business screens into the cloud books.
--   · every order and counter sale is marked credit (default) or cash
--   · a cash sale is not checked against the credit limit; when it is invoiced, a Receipt voucher (Dr Cash, Cr customer)
--     is posted with the invoice, so the customer owes nothing on it
--   · ensure_bank_ledger: the bank a receipt goes into (or a payment comes from), made under Bank Accounts if missing
-- Run after 0012. It changes four 0012 functions (needs_owner, sales_save, do_pack, do_invoice) and adds two.

alter table public.sales_docs add column if not exists pay_mode text not null default 'credit' check (pay_mode in ('credit', 'cash'));

-- the receipt for a cash invoice
create or replace function public.cash_sale_receipt(inv uuid) returns void
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare i public.sales_docs; v uuid;
begin
  select * into i from public.sales_docs where id = inv;
  if i.pay_mode <> 'cash' or i.kind <> 'INV' or i.total <= 0 then return; end if;
  v := public.post_voucher_internal(jsonb_build_object(
    'company', i.company_id, 'base', 'receipt', 'date', i.date, 'party_ledger_id', i.party_ledger_id,
    'narration', 'Cash sale ' || i.no, 'ref', i.no, 'source', 'sales', 'source_id', i.id,
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', public.system_ledger(i.company_id, 'cash'), 'amount', i.total, 'role', 'line'),
      jsonb_build_object('ledger_id', i.party_ledger_id, 'amount', -i.total, 'role', 'party'))));
  update public.sales_docs set paid = total where id = inv;
end $$;
revoke execute on function public.cash_sale_receipt(uuid) from public, anon, authenticated;

create or replace function public.needs_owner(d uuid) returns text[]
language plpgsql stable security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; lim numeric; maxd numeric; bal bigint; cl bigint; out text[] := '{}';
begin
  select * into doc from public.sales_docs where id = d;
  select discount_limit into lim from public.company_settings where company_id = doc.company_id;
  select coalesce(max(discount_pct), 0) into maxd from public.sales_lines where doc_id = d;
  if maxd > lim then out := out || format('Discount %s%% is above the %s%% limit', trim(trailing '.' from trim(trailing '0' from maxd::text)), trim(trailing '.' from trim(trailing '0' from lim::text))); end if;
  select credit_limit into cl from public.ledgers where id = doc.party_ledger_id;
  if cl > 0 and doc.pay_mode <> 'cash' then -- a cash sale is paid when it's invoiced
    select coalesce(balance, 0) into bal from public.ledger_balances where ledger_id = doc.party_ledger_id;
    if coalesce(bal, 0) + doc.total > cl then
      out := out || format('Credit limit crossed: balance after order %sk vs limit %sk', round((coalesce(bal, 0) + doc.total) / 100000.0), round(cl / 100000.0));
    end if;
  end if;
  return out;
end $$;

create or replace function public.sales_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare
  c uuid := (p->>'company')::uuid; k text := coalesce(p->>'kind', 'SO'); d uuid := (p->>'id')::uuid;
  doc public.sales_docs; l jsonb; n int := 0; it public.stock_items; dvat numeric; me text; why text[]; short text; v uuid; msg text;
begin
  me := public.role_title(c);
  if me is null then raise exception 'Not your company'; end if;
  if k not in ('QT', 'SO', 'INV') then raise exception 'Only quotes, orders and counter sales are saved here'; end if;
  if me not in ('Owner', 'Supervisor', 'Billing', 'Salesman', 'Accountant') then raise exception 'Your role can''t make sales documents'; end if;
  if coalesce(p->>'party_ledger_id', '') = '' then raise exception 'Pick a customer first'; end if;
  if not exists (select 1 from public.ledgers where id = (p->>'party_ledger_id')::uuid and company_id = c) then raise exception 'Pick a customer from this company'; end if;
  if jsonb_array_length(coalesce(p->'lines', '[]')) = 0 then raise exception 'Add at least one item'; end if;
  if p ? 'client_id' and d is null then
    select * into doc from public.sales_docs where company_id = c and client_id = (p->>'client_id')::uuid;
    if doc.id is not null then return jsonb_build_object('id', doc.id, 'no', doc.no, 'message', doc.no || ' was already saved'); end if;
  end if;
  select vat_rate into dvat from public.company_settings where company_id = c;

  if d is not null then -- an edit: lines and header only, the order stays where it is on its route
    select * into doc from public.sales_docs where id = d and company_id = c for update;
    if doc.id is null then raise exception 'Not found'; end if;
    if doc.kind = 'SO' and exists (select 1 from public.sales_docs where so_id = d and kind = 'DC') then raise exception '% is already packed — it can''t be changed', doc.no; end if;
    if doc.kind not in ('QT', 'SO') or doc.status in ('Converted', 'Invoiced', 'Rejected') then raise exception '% can''t be changed now', doc.no; end if;
    if me = 'Salesman' and doc.created_by is distinct from auth.uid() then raise exception 'That isn''t your order'; end if;
    update public.sales_docs set party_ledger_id = (p->>'party_ledger_id')::uuid, salesman_id = (p->>'salesman_id')::uuid,
      pay_mode = case when p->>'pay_mode' = 'cash' then 'cash' else 'credit' end,
      godown_id = coalesce((p->>'godown_id')::uuid, godown_id), note = coalesce(p->>'note', note), valid_till = (p->>'valid_till')::date
    where id = d;
    delete from public.sales_lines where doc_id = d;
  else
    insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, note, valid_till, client_id, entered_by, status, pay_mode)
    values (c, k, 'NEW', current_date, (p->>'party_ledger_id')::uuid, (p->>'salesman_id')::uuid,
            coalesce((p->>'godown_id')::uuid, (select id from public.godowns where company_id = c and is_main)), coalesce(p->>'note', ''),
            (p->>'valid_till')::date, (p->>'client_id')::uuid,
            coalesce((select name from public.salesmen where id = (p->>'salesman_id')::uuid), public.me_name()),
            case k when 'QT' then 'Open' when 'INV' then 'Invoiced' else 'Draft' end,
            case when k <> 'QT' and p->>'pay_mode' = 'cash' then 'cash' else 'credit' end)
    returning id into d;
  end if;

  for l in select * from jsonb_array_elements(p->'lines') loop
    select * into it from public.stock_items where id = (l->>'item_id')::uuid and company_id = c;
    if it.id is null then raise exception 'An item on this document isn''t in this company'; end if;
    if coalesce((l->>'qty')::bigint, 0) <= 0 then raise exception 'Give a quantity for %', coalesce(nullif(it.part_no, ''), it.description); end if;
    if l->>'rate' is null or (l->>'rate')::bigint < 0 then raise exception 'Give a rate for % (it has no selling price yet)', coalesce(nullif(it.part_no, ''), it.description); end if;
    n := n + 1;
    insert into public.sales_lines (doc_id, company_id, line, item_id, qty, rate, discount_pct, vat_rate)
    values (d, c, n, it.id, (l->>'qty')::bigint, (l->>'rate')::bigint, coalesce((l->>'discount_pct')::numeric, 0), coalesce((l->>'vat_rate')::numeric, it.vat_rate, dvat));
  end loop;
  perform public.sales_doc_totals(d);
  select * into doc from public.sales_docs where id = d;
  if doc.no <> 'NEW' then return jsonb_build_object('id', d, 'no', doc.no, 'message', 'Updated ' || doc.no); end if;

  update public.sales_docs set no = public.sales_no(c, k) where id = d;
  select * into doc from public.sales_docs where id = d;

  if k = 'INV' then -- counter sale: stock leaves now, limits still apply
    why := public.needs_owner(d);
    if cardinality(why) > 0 and me <> 'Owner' then raise exception '% — make a sales order so the owner can approve it', why[1]; end if;
    select string_agg(coalesce(nullif(i.part_no, ''), i.description), ', ') into short from public.sales_lines l join public.stock_items i on i.id = l.item_id
      where l.doc_id = d and coalesce((select sum(qty) from public.stock_on_hand s where s.item_id = l.item_id and s.godown_id = doc.godown_id), 0) < l.qty;
    if short is not null then raise exception 'Not enough stock in % for %', (select name from public.godowns where id = doc.godown_id), short; end if;
    update public.sales_docs set direct = true where id = d;
    v := public.post_voucher_internal(jsonb_build_object(
      'company', c, 'base', 'sales', 'date', doc.date, 'party_ledger_id', doc.party_ledger_id, 'narration', 'Counter sale ' || doc.no,
      'ref', doc.no, 'source', 'sales', 'source_id', d,
      'entries', jsonb_build_array(
        jsonb_build_object('ledger_id', doc.party_ledger_id, 'amount', doc.total, 'role', 'party'),
        jsonb_build_object('ledger_id', public.system_ledger(c, 'sales'), 'amount', -(doc.subtotal - doc.discount), 'role', 'items'),
        jsonb_build_object('ledger_id', public.system_ledger(c, 'vat'), 'amount', -doc.vat, 'role', 'vat')),
      'moves', (select jsonb_agg(jsonb_build_object('item_id', item_id, 'godown_id', doc.godown_id, 'qty', -qty, 'rate', rate, 'amount', round(qty * rate / 1000.0)) order by line)
                from public.sales_lines where doc_id = d)));
    update public.sales_docs set voucher_id = v where id = d;
    perform public.cash_sale_receipt(d);
    return jsonb_build_object('id', d, 'no', doc.no, 'message', format('Sales invoice %s raised; stock issued from %s%s', doc.no, (select name from public.godowns where id = doc.godown_id),
      case when doc.pay_mode = 'cash' then ' — cash received' else '' end));
  end if;

  if k = 'QT' then return jsonb_build_object('id', d, 'no', doc.no, 'message', 'Quotation ' || doc.no || ' created'); end if;

  update public.sales_docs set route = (select order_route from public.company_settings where company_id = c) where id = d;
  perform public.go_step(d, 0);
  perform public.pass_own_approvals(d);
  select * into doc from public.sales_docs where id = d;
  msg := case when jsonb_array_length(doc.trail) > 0 then format('Sales order %s created and approved; now: %s', doc.no, doc.status) else 'Sales order ' || doc.no || ' created' end;
  return jsonb_build_object('id', d, 'no', doc.no, 'message', msg);
end $$;

create or replace function public.do_pack(d uuid, extra jsonb default '{}') returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; dc uuid; no text; v uuid;
begin
  select * into doc from public.sales_docs where id = d;
  no := public.sales_no(doc.company_id, 'DC');
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, status, from_doc_id, so_id, note, vehicle, driver, entered_by, created_by, pay_mode)
  values (doc.company_id, 'DC', no, current_date, doc.party_ledger_id, doc.salesman_id, doc.godown_id, 'Not invoiced', d, d, '',
          coalesce(extra->>'vehicle', ''), coalesce(extra->>'driver', ''), doc.entered_by, doc.created_by, doc.pay_mode)
  returning id into dc;
  insert into public.sales_lines (doc_id, company_id, line, item_id, qty, packed_qty, rate, discount_pct, vat_rate)
    select dc, company_id, line, item_id, qty, qty, rate, discount_pct, vat_rate from public.sales_lines where doc_id = d;
  perform public.sales_doc_totals(dc);
  v := public.post_voucher_internal(jsonb_build_object(
    'company', doc.company_id, 'base', 'delivery_note', 'date', current_date, 'party_ledger_id', doc.party_ledger_id,
    'narration', 'Challan ' || no || ' for ' || doc.no, 'ref', no, 'source', 'sales', 'source_id', dc,
    'moves', (select jsonb_agg(jsonb_build_object('item_id', item_id, 'godown_id', doc.godown_id, 'qty', -qty, 'rate', rate, 'amount', round(qty * rate / 1000.0)) order by line)
              from public.sales_lines where doc_id = dc)));
  update public.sales_docs set dn_voucher_id = v where id = dc;
  update public.sales_lines set packed_qty = qty where doc_id = d;
  return no;
end $$;

create or replace function public.do_invoice(dc uuid) returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare c public.sales_docs; inv uuid; i public.sales_docs; no text; v uuid;
begin
  select * into c from public.sales_docs where id = dc for update;
  no := public.sales_no(c.company_id, 'INV');
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, status, from_doc_id, so_id, note, entered_by, created_by, pay_mode)
  values (c.company_id, 'INV', no, current_date, c.party_ledger_id, c.salesman_id, c.godown_id, 'Invoiced', dc, c.so_id, '', c.entered_by, c.created_by, c.pay_mode)
  returning id into inv;
  insert into public.sales_lines (doc_id, company_id, line, item_id, qty, packed_qty, rate, discount_pct, vat_rate)
    select inv, company_id, line, item_id, qty, qty, rate, discount_pct, vat_rate from public.sales_lines where doc_id = dc;
  perform public.sales_doc_totals(inv);
  select * into i from public.sales_docs where id = inv;
  v := public.post_voucher_internal(jsonb_build_object(
    'company', i.company_id, 'base', 'sales', 'date', i.date, 'party_ledger_id', i.party_ledger_id,
    'narration', 'Invoice ' || i.no || ' from challan ' || c.no, 'ref', i.no, 'source', 'sales', 'source_id', inv,
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', i.party_ledger_id, 'amount', i.total, 'role', 'party'),
      jsonb_build_object('ledger_id', public.system_ledger(i.company_id, 'sales'), 'amount', -(i.subtotal - i.discount), 'role', 'items'),
      jsonb_build_object('ledger_id', public.system_ledger(i.company_id, 'vat'), 'amount', -i.vat, 'role', 'vat'))));
  update public.sales_docs set voucher_id = v where id = inv;
  update public.sales_docs set status = 'Invoiced' where id = dc;
  perform public.cash_sale_receipt(inv);
  return no;
end $$;

-- the bank ledger by name, made under Bank Accounts when the books haven't got it yet
create or replace function public.ensure_bank_ledger(c uuid, bname text) returns uuid
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare l uuid;
begin
  if not public.is_member(c) then raise exception 'Not your company'; end if;
  if coalesce(trim(bname), '') = '' then return public.system_ledger(c, 'cash'); end if;
  select id into l from public.ledgers where company_id = c and lower(name) = lower(trim(bname));
  if l is null then
    insert into public.ledgers (company_id, name, group_id, kind)
    values (c, trim(bname), (select id from public.account_groups where company_id = c and name = 'Bank Accounts'), 'bank') returning id into l;
  end if;
  return l;
end $$;
revoke execute on function public.ensure_bank_ledger(uuid, text) from public, anon;
grant execute on function public.ensure_bank_ledger(uuid, text) to authenticated;
commit;
