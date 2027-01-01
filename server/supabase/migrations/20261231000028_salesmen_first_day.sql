begin;
-- Phase 2 · 0028 · Salesmen, before the first day in the field.
--   · A salesman can't raise an invoice himself (the phone never offered it, but the database let it through).
--   · A salesman can bring goods back from his own customers' invoices; like the store keeper's, it waits for the
--     supervisor, and the credit note is made when it's approved.
--   · Money paid online (Fonepay, eSewa, Khalti, bank transfer) is taken like a cheque: it waits until the office sees it
--     in the account ("Cleared"), and counts on the customer's balance only then.
--   · The phone app hears when the office changes something it shows (routes, shops, prices, salesmen, the books'
--     vouchers), so it pulls the new copy at once instead of on its next start.
--   · A salesman can add a new shop. It is his straight away, and the owner and supervisor are told, to check it and put
--     it on a route.
-- Safe to run again.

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
  if k = 'INV' and me = 'Salesman' then raise exception 'A salesman takes orders — the office raises the invoice'; end if;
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

create or replace function public.sales_return_goods(r jsonb) returns text
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare inv public.sales_docs; me text; qno text;
begin
  inv := public.check_return(r);
  me := public.role_title(inv.company_id);
  if me is null then raise exception 'Your role can''t take returns'; end if;
  -- a salesman brings goods back from his own customers: it waits for the supervisor, like the store keeper's
  if me = 'Salesman' and inv.salesman_id is distinct from (select id from public.salesmen where company_id = inv.company_id and user_id = auth.uid()) then
    raise exception '% isn''t one of your invoices', inv.no;
  end if;
  if me not in ('Owner', 'Supervisor') then -- store keeper, billing, accounts: goods come back only once the supervisor approves
    qno := public.sales_no(inv.company_id, 'SA');
    insert into public.stock_requests (company_id, no, kind, invoice_id, party_ledger_id, godown_id, lines, reason, by_name, by_role)
    values (inv.company_id, qno, 'back', inv.id, inv.party_ledger_id, inv.godown_id,
            (select jsonb_agg(jsonb_build_object('item_id', x->>'item_id', 'qty', (x->>'qty')::bigint, 'restock', coalesce((x->>'restock')::boolean, false)))
             from jsonb_array_elements(r->'lines') x where (x->>'qty')::bigint > 0),
            coalesce(r->>'reason', ''), public.me_name(), me);
    perform public.notify(inv.company_id, public.users_with_role(inv.company_id, 'Supervisor'), 'step',
      format('%s: %s entered goods back from %s on %s — approve the return', qno, public.me_name(), public.party_name(inv.party_ledger_id), inv.no));
    return qno || ' sent to the supervisor — the credit note is made when it''s approved';
  end if;
  return public.do_return(r);
end $$;

create or replace function public.is_pdc(d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(d->>'kind', '') = 'in' and coalesce(d->>'mode', '') in ('Cheque', 'Online')
     and coalesce(d->'cheque'->>'status', 'In hand') in ('In hand', 'Deposited')
$$;

-- p: { company, name, phone, pan, town, address, lat, lng, note } → { id, name }
create or replace function public.salesman_new_shop(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; me text; sm public.salesmen; nm text := trim(coalesce(p->>'name', '')); gid uuid; lid uuid;
begin
  me := public.role_title(c);
  if me is null then raise exception 'Not your company'; end if;
  if me not in ('Owner', 'Supervisor', 'Billing', 'Accountant', 'Salesman') then raise exception 'Your role can''t add customers'; end if;
  if length(nm) < 2 then raise exception 'Give the shop its name'; end if;
  if coalesce(trim(p->>'phone'), '') = '' then raise exception 'Give the shop''s phone number'; end if;
  if exists (select 1 from public.ledgers where company_id = c and lower(name) = lower(nm)) then
    raise exception 'There is already a customer called % — ask the office if it''s the same shop', nm;
  end if;
  if coalesce(trim(p->>'pan'), '') <> '' and exists (select 1 from public.ledgers where company_id = c and pan = trim(p->>'pan')) then
    raise exception 'PAN % is already on another customer', trim(p->>'pan');
  end if;
  select * into sm from public.salesmen where company_id = c and user_id = auth.uid();
  if me = 'Salesman' and sm.id is null then raise exception 'This login isn''t linked to a salesman yet — the owner links it under People'; end if;
  gid := public.group_for_chain(c, '[["Current Assets","A"],["Sundry Debtors","A"]]'::jsonb);
  insert into public.ledgers (company_id, name, group_id, kind, phone, pan, town, address, details)
  values (c, nm, gid, 'customer', trim(p->>'phone'), coalesce(trim(p->>'pan'), ''), coalesce(trim(p->>'town'), ''), coalesce(trim(p->>'address'), ''),
          jsonb_strip_nulls(jsonb_build_object('salesman', sm.name, 'newShop', true, 'addedBy', public.me_name(), 'addedOn', current_date,
            'lat', nullif(p->>'lat', '')::numeric, 'lng', nullif(p->>'lng', '')::numeric, 'note', nullif(trim(coalesce(p->>'note', '')), ''))))
  returning id into lid;
  perform public.notify(c, public.users_with_role(c, 'Owner') || public.users_with_role(c, 'Supervisor'), 'step',
    format('New shop: %s added %s (%s, %s) — check it and put it on a route', public.me_name(), nm, coalesce(nullif(trim(p->>'town'), ''), 'no town'), trim(p->>'phone')));
  return jsonb_build_object('id', lid, 'name', nm);
end $$;
revoke execute on function public.salesman_new_shop(jsonb) from public, anon;
grant execute on function public.salesman_new_shop(jsonb) to authenticated;

-- what the phone listens to (company_data already is: its og_version moves on every save of the business screens)
do $$ begin
  begin alter publication supabase_realtime add table public.ledgers; exception when others then null; end;
  begin alter publication supabase_realtime add table public.stock_items; exception when others then null; end;
  begin alter publication supabase_realtime add table public.vouchers; exception when others then null; end;
  begin alter publication supabase_realtime add table public.salesmen; exception when others then null; end;
  begin alter publication supabase_realtime add table public.company_data; exception when others then null; end;
end $$;

commit;
