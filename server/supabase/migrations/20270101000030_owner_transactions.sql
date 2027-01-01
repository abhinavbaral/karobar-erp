-- The owner's Transactions page on the phone: orders and quotations in the same list as the vouchers, where each
-- one came from, a fuller voucher (balances, bill dates and days), and making journals, contras, ledgers and groups
-- from the phone. What the phone posts is a cloud voucher (source 'phone'); the books show it like any other cloud voucher.
begin;

alter table public.vouchers drop constraint if exists vouchers_source_check;
alter table public.vouchers add constraint vouchers_source_check check (source in ('books', 'sales', 'purchase', 'field', 'import', 'phone'));

create or replace function public.ledger_balance(lid uuid) returns bigint
language sql stable set search_path = '' as $$
  select (l.opening + coalesce((select sum(e.amount) from public.entries e join public.vouchers v on v.id = e.voucher_id where e.ledger_id = l.id and not v.cancelled), 0))::bigint
  from public.ledgers l where l.id = lid
$$;
revoke execute on function public.ledger_balance(uuid) from public, anon, authenticated;

-- the day book, with sales orders, quotations and purchase orders as their own kinds (they post nothing, so they
-- are only listed when asked for). p: { from, to, base: '' | a voucher base | order | quotation | purchase_order, q, limit, offset }
create or replace function public.day_book(c uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare d1 date := (p->>'from')::date; d2 date := (p->>'to')::date; lim int := least(coalesce((p->>'limit')::int, 100), 500); off int := coalesce((p->>'offset')::int, 0);
  q text := lower(trim(coalesce(p->>'q', ''))); b text := nullif(p->>'base', ''); r jsonb;
begin
  perform public.office_check(c);
  with vx as (
    select v.id, v.date, v.base, v.no, coalesce(nullif(v.meta->>'books_no', ''), v.ref, '') as ref, v.narration, v.source, '' as status, false as doc,
      coalesce((select name from public.ledgers where id = v.party_ledger_id),
               (select l.name from public.entries o join public.ledgers l on l.id = o.ledger_id where o.voucher_id = v.id order by abs(o.amount) desc limit 1), '') as party,
      coalesce((select sum(e.amount) from public.entries e where e.voucher_id = v.id and e.amount > 0), 0)::bigint as amount
    from public.vouchers v
    where v.company_id = c and not v.cancelled and v.date between d1 and d2 and v.base not in ('sales_order', 'purchase_order')
    union all
    select d.id, d.date, case d.kind when 'QT' then 'quotation' else 'order' end, d.no, '', d.note, 'sales', d.status, true,
      coalesce((select name from public.ledgers where id = d.party_ledger_id), ''), d.total
    from public.sales_docs d where d.company_id = c and d.kind in ('QT', 'SO') and d.date between d1 and d2
    union all
    select d.id, d.date, 'purchase_order', d.no, '', '', 'purchase', d.status, true, coalesce((select name from public.ledgers where id = d.vendor_ledger_id), ''), d.total
    from public.purchase_docs d where d.company_id = c and d.kind = 'PO' and d.date between d1 and d2),
  pick as (select * from vx where (b is null and not doc) or base = b)
  select jsonb_build_object('count', (select count(*) from pick), 'total', (select coalesce(sum(amount), 0) from pick),
    'by_base', coalesce((select jsonb_object_agg(base, n) from (select base, count(*) n from vx group by base) z), '{}'),
    'rows', coalesce((select jsonb_agg(row_to_json(t)::jsonb order by t.date desc, t.no desc) from (
      select * from pick where q = '' or lower(party) like '%' || q || '%' or lower(no) like '%' || q || '%' or lower(ref) like '%' || q || '%' or lower(narration) like '%' || q || '%'
      order by date desc, no desc limit lim offset off) t), '[]'))
  into r;
  return r;
end $$;
revoke execute on function public.day_book(uuid, jsonb) from public, anon;
grant execute on function public.day_book(uuid, jsonb) to authenticated;

-- one voucher, the way a Tally voucher reads: each account with its balance now, the party, goods, and each bill
-- with its own date and how many days it had been open
create or replace function public.voucher_detail(c uuid, vid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
begin
  perform public.office_check(c);
  if not exists (select 1 from public.vouchers where id = vid and company_id = c) then
    -- a purchase order: its lines
    if exists (select 1 from public.purchase_docs where id = vid and company_id = c) then
      return (select jsonb_build_object('id', d.id, 'base', 'purchase_order', 'no', d.no, 'ref', d.vendor_ref, 'date', d.date, 'narration', d.note,
          'source', 'purchase', 'status', d.status, 'doc', true, 'total', d.total,
          'party', (select name from public.ledgers where id = d.vendor_ledger_id), 'party_balance', public.ledger_balance(d.vendor_ledger_id),
          'items', coalesce((select jsonb_agg(jsonb_build_object('item', trim(i.part_no || ' ' || i.description), 'unit', (select symbol from public.units u where u.id = i.unit_id),
              'qty', l.qty, 'rate', l.rate, 'amount', l.amount, 'got', l.got_qty) order by l.line)
            from public.purchase_lines l join public.stock_items i on i.id = l.item_id where l.doc_id = d.id), '[]'),
          'entries', '[]'::jsonb, 'bills', '[]'::jsonb)
        from public.purchase_docs d where d.id = vid);
    end if;
    -- an order or quotation: its lines
    return (select jsonb_build_object('id', d.id, 'base', case d.kind when 'QT' then 'quotation' else 'order' end, 'no', d.no, 'ref', '', 'date', d.date, 'narration', d.note,
        'source', 'sales', 'status', d.status, 'doc', true, 'total', d.total,
        'party', (select name from public.ledgers where id = d.party_ledger_id), 'party_balance', public.ledger_balance(d.party_ledger_id),
        'items', coalesce((select jsonb_agg(jsonb_build_object('item', trim(i.part_no || ' ' || i.description), 'unit', (select symbol from public.units u where u.id = i.unit_id),
            'qty', l.qty, 'rate', l.rate, 'disc', l.discount_pct, 'amount', l.amount) order by l.line)
          from public.sales_lines l join public.stock_items i on i.id = l.item_id where l.doc_id = d.id), '[]'),
        'entries', '[]'::jsonb, 'bills', '[]'::jsonb)
      from public.sales_docs d where d.id = vid and d.company_id = c);
  end if;
  return (select jsonb_build_object('id', v.id, 'base', v.base, 'no', v.no, 'ref', coalesce(nullif(v.meta->>'books_no', ''), v.ref, ''), 'date', v.date, 'narration', v.narration,
      'source', v.source, 'cancelled', v.cancelled,
      'party', (select name from public.ledgers where id = v.party_ledger_id), 'party_balance', public.ledger_balance(v.party_ledger_id),
      'total', coalesce((select sum(e.amount) from public.entries e where e.voucher_id = v.id and e.amount > 0), 0),
      'entries', coalesce((select jsonb_agg(jsonb_build_object('ledger', l.name, 'ledger_id', l.id, 'amount', e.amount, 'role', e.role, 'cost_centre', e.cost_centre,
          'balance', public.ledger_balance(l.id), 'kind', l.kind) order by e.line) from public.entries e join public.ledgers l on l.id = e.ledger_id where e.voucher_id = v.id), '[]'),
      'items', coalesce((select jsonb_agg(jsonb_build_object('item', trim(i.part_no || ' ' || i.description), 'unit', (select symbol from public.units u where u.id = i.unit_id), 'godown', g.name, 'qty', m.qty, 'rate', m.rate, 'amount', m.amount) order by m.line)
        from public.stock_moves m join public.stock_items i on i.id = m.item_id join public.godowns g on g.id = m.godown_id where m.voucher_id = v.id), '[]'),
      'bills', coalesce((select jsonb_agg(jsonb_build_object('ledger', l.name, 'kind', b.kind, 'bill', b.bill, 'amount', b.amount, 'due', b.due,
          'bill_date', bd.d, 'days', case when bd.d is not null then v.date - bd.d end))
        from public.bill_allocs b join public.ledgers l on l.id = b.ledger_id
        left join lateral (select min(v2.date) as d from public.bill_allocs b2 join public.vouchers v2 on v2.id = b2.voucher_id
          where b2.ledger_id = b.ledger_id and b2.bill = b.bill and b2.kind in ('new', 'adv') and not v2.cancelled) bd on true
        where b.voucher_id = v.id), '[]'))
    from public.vouchers v where v.id = vid and v.company_id = c);
end $$;
revoke execute on function public.voucher_detail(uuid, uuid) from public, anon;
grant execute on function public.voucher_detail(uuid, uuid) to authenticated;

-- what the phone's forms pick from: groups, and every ledger with its group and balance
create or replace function public.owner_masters(c uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.office_check(c);
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'nature', g.nature, 'parent', (select name from public.account_groups p where p.id = g.parent_id)) order by g.name)
      from public.account_groups g where g.company_id = c), '[]'),
    'ledgers', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'kind', l.kind, 'group', g.name, 'balance', public.ledger_balance(l.id), 'phone', l.phone) order by l.name)
      from public.ledgers l join public.account_groups g on g.id = l.group_id where l.company_id = c and l.active), '[]'));
end $$;
revoke execute on function public.owner_masters(uuid) from public, anon;
grant execute on function public.owner_masters(uuid) to authenticated;

-- a journal or contra typed on the phone. p: { company, base: journal | contra, date, narration, client_id,
-- lines: [{ ledger_id, amount }] with Dr + and Cr −, at least two, adding to nothing }
create or replace function public.owner_voucher_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; b text := p->>'base'; e jsonb := '[]'; x jsonb; k int := 0; vid uuid;
begin
  if not public.has_role(c, '{owner,accountant}') then raise exception 'Only the owner or the accountant can post this'; end if;
  if b not in ('journal', 'contra') then raise exception 'The phone makes journals and contras here'; end if;
  if jsonb_array_length(coalesce(p->'lines', '[]')) < 2 then raise exception 'A voucher needs a debit and a credit'; end if;
  for x in select * from jsonb_array_elements(p->'lines') loop
    if coalesce((x->>'amount')::bigint, 0) = 0 then raise exception 'Every line needs an amount'; end if;
    if not exists (select 1 from public.ledgers where id = (x->>'ledger_id')::uuid and company_id = c) then raise exception 'Pick the ledgers from this company'; end if;
    if b = 'contra' and (select kind from public.ledgers where id = (x->>'ledger_id')::uuid) not in ('cash', 'bank') then
      raise exception 'A contra moves money between cash and bank only — use a journal for %', (select name from public.ledgers where id = (x->>'ledger_id')::uuid);
    end if;
    e := e || jsonb_build_array(jsonb_build_object('ledger_id', x->>'ledger_id', 'amount', (x->>'amount')::bigint, 'role', 'line'));
    k := k + 1;
  end loop;
  vid := public.post_voucher_internal(jsonb_build_object('company', c, 'base', b, 'date', coalesce(nullif(p->>'date', ''), current_date::text),
    'narration', coalesce(p->>'narration', ''), 'source', 'phone', 'client_id', p->>'client_id', 'entries', e));
  return jsonb_build_object('id', vid, 'no', (select no from public.vouchers where id = vid));
end $$;
revoke execute on function public.owner_voucher_save(jsonb) from public, anon;
grant execute on function public.owner_voucher_save(jsonb) to authenticated;

-- a new ledger from the phone: its kind follows its group (debtors are customers, creditors suppliers…)
create or replace function public.owner_ledger_save(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; gid uuid := (p->>'group_id')::uuid; nm text := trim(coalesce(p->>'name', '')); k text := 'other'; lid uuid;
begin
  if not public.has_role(c, '{owner,accountant}') then raise exception 'Only the owner or the accountant can add ledgers'; end if;
  if nm = '' then raise exception 'Give the ledger a name'; end if;
  if not exists (select 1 from public.account_groups where id = gid and company_id = c) then raise exception 'Pick its group'; end if;
  if exists (select 1 from public.ledgers where company_id = c and lower(name) = lower(nm)) then raise exception 'A ledger called % is already there', nm; end if;
  if gid in (select public.groups_under(c, 'Sundry Debtors')) then k := 'customer';
  elsif gid in (select public.groups_under(c, 'Sundry Creditors')) then k := 'vendor';
  elsif gid in (select public.groups_under(c, 'Bank Accounts')) then k := 'bank';
  elsif gid in (select public.groups_under(c, 'Cash-in-Hand')) then k := 'cash'; end if;
  insert into public.ledgers (company_id, name, group_id, kind, opening, phone, pan, address, town, credit_days)
  values (c, nm, gid, k, coalesce((p->>'opening')::bigint, 0), coalesce(p->>'phone', ''), coalesce(p->>'pan', ''), coalesce(p->>'address', ''),
          coalesce(p->>'town', ''), coalesce((p->>'credit_days')::int, 0))
  returning id into lid;
  return lid;
end $$;
revoke execute on function public.owner_ledger_save(jsonb) from public, anon;
grant execute on function public.owner_ledger_save(jsonb) to authenticated;

-- a new group under another one (it takes its parent's nature)
create or replace function public.owner_group_save(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; par public.account_groups; nm text := trim(coalesce(p->>'name', '')); gid uuid;
begin
  if not public.has_role(c, '{owner,accountant}') then raise exception 'Only the owner or the accountant can add groups'; end if;
  if nm = '' then raise exception 'Give the group a name'; end if;
  select * into par from public.account_groups where id = (p->>'parent_id')::uuid and company_id = c;
  if par.id is null then raise exception 'Pick the group it goes under'; end if;
  if exists (select 1 from public.account_groups where company_id = c and lower(name) = lower(nm)) then raise exception 'A group called % is already there', nm; end if;
  insert into public.account_groups (company_id, name, parent_id, nature) values (c, nm, par.id, par.nature) returning id into gid;
  return gid;
end $$;
revoke execute on function public.owner_group_save(jsonb) from public, anon;
grant execute on function public.owner_group_save(jsonb) to authenticated;

commit;
