-- Buying from the owner's phone: a purchase order (the office's purchase order, as on the website), and a purchase
-- bill or a debit note with goods, posted straight to the cloud (source 'phone') with its stock and bills. A credit
-- note (goods back from a shop) goes the same way, so it works against bills typed in the books too.
begin;

-- what the purchase forms pick from: parts with their stock and rates, the godowns, the company's VAT rate
create or replace function public.owner_items(c uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.office_check(c);
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'part_no', i.part_no, 'name', i.description, 'unit', (select symbol from public.units u where u.id = i.unit_id),
        'landing_rate', i.landing_rate, 'selling_rate', i.selling_rate, 'stock', coalesce((select sum(qty) from public.stock_on_hand s where s.item_id = i.id), 0)) order by i.part_no)
      from public.stock_items i where i.company_id = c and i.active), '[]'),
    'godowns', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'main', g.is_main) order by not g.is_main, g.name) from public.godowns g where g.company_id = c), '[]'),
    'vat_rate', coalesce((select vat_rate from public.company_settings where company_id = c), 13));
end $$;
revoke execute on function public.owner_items(uuid) from public, anon;
grant execute on function public.owner_items(uuid) to authenticated;

-- an open purchase order's lines, still to come in, for a purchase bill against it
create or replace function public.owner_po_lines(c uuid, po uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.office_check(c);
  return jsonb_build_object('id', d.id, 'no', d.no, 'vendor_ledger_id', d.vendor_ledger_id, 'godown_id', d.godown_id,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('item_id', l.item_id, 'qty', l.qty - l.got_qty, 'rate', l.rate) order by l.line)
      from public.purchase_lines l where l.doc_id = d.id and l.qty > l.got_qty), '[]'))
  from public.purchase_docs d where d.id = po and d.company_id = c and d.kind = 'PO';
end $$;
revoke execute on function public.owner_po_lines(uuid, uuid) from public, anon;
grant execute on function public.owner_po_lines(uuid, uuid) to authenticated;

-- a purchase bill (goods in), a debit note (goods back to the supplier) or a credit note (goods back from a shop).
-- p: { company, kind: PI | DN | CN, date, vendor_ledger_id (the shop, for a credit note),
-- godown_id, vendor_ref, narration, vat (true/false), po_id (a purchase bill against an order), client_id,
-- lines: [{ item_id, qty (thousandths), rate (paisa per unit) }] }
create or replace function public.owner_purchase_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; k text := p->>'kind'; vend uuid := (p->>'vendor_ledger_id')::uuid; gd uuid := (p->>'godown_id')::uuid;
  x jsonb; mv jsonb := '[]'; sub bigint := 0; amt bigint; vat bigint := 0; rate_v numeric; sg int; vid uuid; po public.purchase_docs; left_qty bigint;
begin
  if not public.has_role(c, '{owner,accountant}') then raise exception 'Only the owner or the accountant can post this'; end if;
  if k not in ('PI', 'DN', 'CN') then raise exception 'A purchase bill, a debit note or a credit note'; end if;
  if p ? 'client_id' then
    select id into vid from public.vouchers where company_id = c and client_id = (p->>'client_id')::uuid;
    if vid is not null then return jsonb_build_object('id', vid, 'no', (select no from public.vouchers where id = vid)); end if;
  end if;
  if not exists (select 1 from public.ledgers where id = vend and company_id = c) then raise exception 'Pick the %', case when k = 'CN' then 'shop' else 'supplier' end; end if;
  if gd is null then select id into gd from public.godowns where company_id = c and is_main; end if;
  if not exists (select 1 from public.godowns where id = gd and company_id = c) then raise exception 'Pick the godown'; end if;
  if jsonb_array_length(coalesce(p->'lines', '[]')) = 0 then raise exception 'Add at least one part'; end if;
  sg := case when k in ('PI', 'CN') then 1 else -1 end; -- goods in: a bill, or a shop's goods back
  for x in select * from jsonb_array_elements(p->'lines') loop
    if coalesce((x->>'qty')::bigint, 0) <= 0 then raise exception 'Give every part a quantity'; end if;
    if coalesce((x->>'rate')::bigint, -1) < 0 then raise exception 'Give every part a rate'; end if;
    amt := round((x->>'qty')::bigint * (x->>'rate')::bigint / 1000.0);
    sub := sub + amt;
    mv := mv || jsonb_build_array(jsonb_build_object('item_id', x->>'item_id', 'godown_id', gd, 'qty', sg * (x->>'qty')::bigint, 'rate', (x->>'rate')::bigint, 'amount', amt));
  end loop;
  if coalesce((p->>'vat')::boolean, true) then
    select vat_rate into rate_v from public.company_settings where company_id = c;
    vat := round(sub * coalesce(rate_v, 13) / 100.0);
  end if;
  vid := public.post_voucher_internal(jsonb_build_object('company', c, 'base', case k when 'PI' then 'purchase' when 'DN' then 'debit_note' else 'credit_note' end,
    'date', coalesce(nullif(p->>'date', ''), current_date::text), 'party_ledger_id', vend, 'ref', coalesce(p->>'vendor_ref', ''),
    'narration', coalesce(p->>'narration', ''), 'source', 'phone', 'client_id', p->>'client_id',
    -- goods coming in can only raise the stock, even where the books have let it go below zero
    'allow_negative', k in ('PI', 'CN'),
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', vend, 'amount', -sg * (sub + vat), 'role', 'party'),
      jsonb_build_object('ledger_id', public.system_ledger(c, case when k = 'CN' then 'sales' else 'purchase' end), 'amount', sg * sub, 'role', 'items'),
      jsonb_build_object('ledger_id', public.system_ledger(c, 'vat'), 'amount', sg * vat, 'role', 'vat')),
    'moves', mv));
  -- against a purchase order: what came in is ticked off on it
  if k = 'PI' and coalesce(p->>'po_id', '') <> '' then
    select * into po from public.purchase_docs where id = (p->>'po_id')::uuid and company_id = c and kind = 'PO' for update;
    if po.id is null then raise exception 'That purchase order isn''t here'; end if;
    for x in select * from jsonb_array_elements(p->'lines') loop
      update public.purchase_lines set got_qty = least(qty, got_qty + (x->>'qty')::bigint) where doc_id = po.id and item_id = (x->>'item_id')::uuid;
    end loop;
    select coalesce(sum(qty - got_qty), 0) into left_qty from public.purchase_lines where doc_id = po.id;
    update public.purchase_docs set status = case when left_qty = 0 then 'received' else 'part_received' end where id = po.id;
  end if;
  return jsonb_build_object('id', vid, 'no', (select no from public.vouchers where id = vid), 'total', sub + vat);
end $$;
revoke execute on function public.owner_purchase_save(jsonb) from public, anon;
grant execute on function public.owner_purchase_save(jsonb) to authenticated;

commit;
