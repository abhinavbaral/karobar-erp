begin;
-- Phase 2 · 0018 · Say exactly what is short. "Not enough stock for 4332252350" becomes
-- "Not enough stock in Main — 4332252350 (Brake shoe) needs 5, has 2". Safe to run again.

-- each short line of a sales document: part (name) needs X, has Y — or null when everything is there
create or replace function public.stock_short(d uuid) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(format('%s%s needs %s, has %s',
           coalesce(nullif(i.part_no, ''), i.description),
           case when coalesce(i.part_no, '') <> '' and coalesce(i.description, '') <> '' then ' (' || i.description || ')' else '' end,
           trim(trailing '.' from trim(trailing '0' from (x.need / 1000.0)::text)),
           trim(trailing '.' from trim(trailing '0' from (greatest(x.have, 0) / 1000.0)::text))), '; ' order by i.part_no)
  from (
    select l.item_id, sum(l.qty) as need,
           coalesce((select sum(s.qty) from public.stock_on_hand s where s.item_id = l.item_id and s.godown_id = sd.godown_id), 0) as have
    from public.sales_lines l join public.sales_docs sd on sd.id = l.doc_id
    where l.doc_id = d group by l.item_id, sd.godown_id
  ) x join public.stock_items i on i.id = x.item_id
  where x.have < x.need;
$$;
revoke execute on function public.stock_short(uuid) from public, anon, authenticated;

create or replace function public.check_pack(d uuid, role text, lines jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare doc public.sales_docs; why text[]; short text;
begin
  select * into doc from public.sales_docs where id = d;
  why := public.needs_owner(d);
  if cardinality(why) > 0 and role <> 'Owner' and not exists (select 1 from jsonb_array_elements(doc.trail) a where a->>'step' = 'Owner' and a->>'action' = 'Approved') then
    raise exception '% — the owner has to approve this order before it is packed', why[1];
  end if;
  short := public.stock_short(d);
  if short is not null then
    raise exception 'Not enough stock in % — %. Lower the quantity, or ask the owner to move stock in', (select name from public.godowns where id = doc.godown_id), short;
  end if;
end $$;

create or replace function public.sales_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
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
    short := public.stock_short(d);
    if short is not null then raise exception 'Not enough stock in % — %. Lower the quantity', (select name from public.godowns where id = doc.godown_id), short; end if;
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
commit;
