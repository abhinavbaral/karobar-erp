begin;
-- Phase 2 · 0029 · The books send everything, and the owner's home screen reads it.
--   · Every voucher typed in the books goes to the cloud as it's saved (0022 did receipts and payments only), with each
--     line's cost centre. The books send their older vouchers once too. So the cloud holds the whole books.
--   · owner_dashboard(): the owner app's home screen in one call — cash flow, cash and bank, receivables and payables,
--     sales and purchase accounts, opening and closing stock, the top customers, suppliers and parts, outstanding and
--     overdue, parts not moving, and cost centres.
-- Safe to run again.

alter table public.entries add column if not exists cost_centre text not null default '';

create or replace function public.books_voucher_post(c uuid, ref text, v jsonb, allow_negative boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  vid uuid; vno text; e jsonb; en jsonb := '[]'; lid uuid; party uuid; b jsonb; pend bigint; amt bigint; ids jsonb := '{}';
  m jsonb; mv jsonb := '[]'; iid uuid; gid uuid; trade boolean; rl text; base text := v->>'base';
begin
  if base not in ('sales', 'purchase', 'receipt', 'payment', 'contra', 'journal', 'credit_note', 'debit_note',
                  'delivery_note', 'receipt_note', 'stock_journal', 'rejections_in', 'rejections_out', 'material_in', 'material_out') then
    raise exception 'A % voucher doesn''t go to the cloud', base;
  end if;
  trade := base in ('sales', 'purchase', 'credit_note', 'debit_note');
  if coalesce(v->>'party', '') <> '' then select id into party from public.ledgers where company_id = c and lower(name) = lower(trim(v->>'party')); end if;

  -- ledgers by name (the books' ledgers reach the cloud on their own, a moment after they're made)
  for e in select * from jsonb_array_elements(coalesce(v->'entries', '[]')) loop
    select id into lid from public.ledgers where company_id = c and lower(name) = lower(trim(e->>'name'));
    if lid is null then raise exception 'Ledger "%" isn''t in the cloud yet — it goes up a moment after it''s made; this voucher will be sent again', e->>'name'; end if;
    ids := ids || jsonb_build_object(lower(trim(e->>'name')), lid);
    rl := case when lid = party then 'party' when e->>'role' = 'vat' then 'vat' when trade and coalesce(e->>'role', 'line') = 'line' then 'items' else 'line' end;
    en := en || jsonb_build_array(jsonb_build_object('ledger_id', lid, 'amount', (e->>'amount')::bigint, 'role', rl));
  end loop;

  -- stock lines: items by part no., else by name; godowns by name (made when missing), '' = the main one
  for m in select * from jsonb_array_elements(coalesce(v->'moves', '[]')) loop
    iid := null;
    if coalesce(trim(m->>'part_no'), '') <> '' then select id into iid from public.stock_items where company_id = c and lower(part_no) = lower(trim(m->>'part_no')) limit 1; end if;
    if iid is null then select id into iid from public.stock_items where company_id = c and lower(description) = lower(trim(m->>'description')) order by (part_no = '') desc limit 1; end if;
    if iid is null then raise exception 'Item "%" isn''t in the cloud yet — it goes up a moment after it''s made; this voucher will be sent again', coalesce(nullif(m->>'part_no', ''), m->>'description'); end if;
    if coalesce(trim(m->>'godown'), '') = '' then
      select id into gid from public.godowns where company_id = c and is_main;
    else
      insert into public.godowns (company_id, name) values (c, trim(m->>'godown')) on conflict (company_id, name) do nothing;
      select id into gid from public.godowns where company_id = c and name = trim(m->>'godown');
    end if;
    mv := mv || jsonb_build_array(jsonb_build_object('item_id', iid, 'godown_id', gid, 'qty', (m->>'qty')::bigint,
                                                     'rate', coalesce((m->>'rate')::bigint, 0), 'amount', coalesce((m->>'amount')::bigint, 0)));
  end loop;

  vid := public.post_voucher_internal(jsonb_build_object('company', c, 'base', base, 'date', v->>'date', 'party_ledger_id', party,
    'narration', coalesce(v->>'narration', ''), 'ref', coalesce(v->>'no', ''), 'source', 'books', 'entries', en, 'moves', mv,
    'allow_negative', allow_negative));
  update public.vouchers set meta = jsonb_build_object('books_ref', ref, 'books_no', v->>'no'), tag = 'books' where id = vid returning no into vno;
  -- each line's cost centre (the entries keep the order they were sent in)
  update public.entries en set cost_centre = coalesce(x.je->>'costCentre', '')
  from (select t.je, (t.ord - 1)::smallint as k from jsonb_array_elements(coalesce(v->'entries', '[]')) with ordinality as t(je, ord)) x
  where en.voucher_id = vid and en.line = x.k and coalesce(x.je->>'costCentre', '') <> '';

  -- the books' bill-wise choices. A bill the cloud doesn't have open goes On Account.
  -- Ledgers with no choices are left to the cloud's own rule (oldest bills first), at the end of the save.
  for b in select * from jsonb_array_elements(coalesce(v->'bills', '[]')) loop
    lid := (ids->>lower(trim(b->>'name')))::uuid;
    amt := coalesce((b->>'amount')::bigint, 0);
    continue when lid is null or amt = 0;
    if b->>'kind' = 'agst' then
      select pending into pend from public.bill_outstanding where ledger_id = lid and bill = b->>'bill';
      if pend is null or sign(pend) <> -sign(amt) or abs(pend) < abs(amt) then
        if pend is not null and sign(pend) = -sign(amt) and abs(pend) > 0 then -- part of it fits the bill, the rest On Account
          insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (c, vid, lid, 'agst', b->>'bill', -pend);
          amt := amt + pend;
        end if;
        insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (c, vid, lid, 'onacc', '', amt);
        continue;
      end if;
      insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (c, vid, lid, 'agst', b->>'bill', amt);
    elsif b->>'kind' in ('new', 'adv') then
      insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount, due)
      values (c, vid, lid, b->>'kind', public.free_bill_name(lid, coalesce(nullif(b->>'bill', ''), vno), vno), amt, case when b->>'kind' = 'new' then nullif(b->>'due', '')::date end);
    else
      insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (c, vid, lid, 'onacc', '', amt);
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'no', vno);
end $$;
revoke execute on function public.books_voucher_post(uuid, text, jsonb, boolean) from public, anon, authenticated;

create or replace function public.books_money_sync(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; ref text := p->>'ref'; v jsonb := p->'voucher'; old uuid;
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor}') then raise exception 'Your role can''t post receipts or payments'; end if;
  if v is not null and jsonb_typeof(v) <> 'null' and v->>'base' not in ('receipt', 'payment') and not public.has_role(c, '{owner,accountant,billing}') then
    raise exception 'Your role can''t send these vouchers to the cloud';
  end if;
  if coalesce(ref, '') = '' then raise exception 'The voucher has no key'; end if;
  -- the copy posted before: cancelled (an alteration posts it again below)
  for old in select id from public.vouchers where company_id = c and source = 'books' and meta->>'books_ref' = ref and not cancelled loop
    update public.vouchers set cancelled = true, cancel_note = case when v is null or jsonb_typeof(v) = 'null' then 'Cancelled or deleted in the books' else 'Altered in the books' end where id = old;
  end loop;
  if v is null or jsonb_typeof(v) = 'null' then return jsonb_build_object('ok', true); end if;
  return public.books_voucher_post(c, ref, v, true);
end $$;
revoke execute on function public.books_money_sync(jsonb) from public, anon;
grant execute on function public.books_money_sync(jsonb) to authenticated;

-- the groups under a group, itself included
create or replace function public.groups_under(c uuid, root text) returns setof uuid
language sql stable set search_path = '' as $$
  with recursive g as (
    select id from public.account_groups where company_id = c and lower(name) = lower(root)
    union all
    select a.id from public.account_groups a join g on a.parent_id = g.id
  ) select id from g
$$;
revoke execute on function public.groups_under(uuid, text) from public, anon, authenticated;

-- stock value on a day, at weighted average cost (what came in, with its cost, over what came in)
create or replace function public.stock_value_on(c uuid, d date) returns bigint
language sql stable set search_path = '' as $$
  with mv as (
    select m.item_id, sum(m.qty) as qty, sum(m.qty) filter (where m.qty > 0) as in_qty, sum(abs(m.amount)) filter (where m.qty > 0) as in_amt
    from public.stock_moves m join public.vouchers v on v.id = m.voucher_id
    where v.company_id = c and not v.cancelled and v.date <= d
    group by m.item_id
  )
  select coalesce(sum(case when i.opening_qty + coalesce(mv.qty, 0) > 0 and (i.opening_qty + coalesce(mv.in_qty, 0)) > 0
    then round((i.opening_qty + coalesce(mv.qty, 0))::numeric * (i.opening_value + coalesce(mv.in_amt, 0)) / (i.opening_qty + coalesce(mv.in_qty, 0))) else 0 end), 0)::bigint
  from public.stock_items i left join mv on mv.item_id = i.id
  where i.company_id = c
$$;
revoke execute on function public.stock_value_on(uuid, date) from public, anon, authenticated;

-- the owner app's home screen. Money in paisa (Dr + / Cr −), quantities in thousandths.
create or replace function public.owner_dashboard(c uuid, d_from date, d_to date, lim int default 5) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare r jsonb := '{}'; today date := (now() at time zone 'Asia/Kathmandu')::date;
begin
  if not public.has_role(c, '{owner,supervisor,accountant,billing}') then raise exception 'Only the office sees the company''s figures'; end if;

  -- money in and out of cash and bank, day by day (contras between them left out)
  r := r || jsonb_build_object('cashflow', coalesce((
    select jsonb_agg(jsonb_build_object('date', d, 'in', i, 'out', o) order by d) from (
      select v.date as d, sum(e.amount) filter (where e.amount > 0)::bigint as i, (-sum(e.amount) filter (where e.amount < 0))::bigint as o
      from public.entries e join public.vouchers v on v.id = e.voucher_id join public.ledgers l on l.id = e.ledger_id
      where v.company_id = c and not v.cancelled and v.base <> 'contra' and l.kind in ('cash', 'bank') and v.date between d_from and d_to
      group by v.date) t), '[]'));

  -- balances on the last day
  r := r || (select jsonb_build_object(
      'cash', coalesce(sum(bal) filter (where kind = 'cash'), 0),
      'bank', coalesce(sum(bal) filter (where kind = 'bank'), 0),
      'receivable', coalesce(sum(bal) filter (where kind = 'customer' and bal > 0), 0),
      'payable', coalesce(sum(bal) filter (where kind = 'vendor' and bal < 0), 0))
    from (select l.kind, l.opening + coalesce((select sum(e.amount) from public.entries e join public.vouchers v on v.id = e.voucher_id
            where e.ledger_id = l.id and not v.cancelled and v.date <= d_to), 0) as bal
          from public.ledgers l where l.company_id = c and l.kind in ('cash', 'bank', 'customer', 'vendor')) b);
  -- as the bill list has it
  r := r || (select jsonb_build_object(
      'receivable_bills', coalesce(sum(pending) filter (where party_kind = 'customer'), 0),
      'payable_bills', coalesce(sum(pending) filter (where party_kind = 'vendor'), 0),
      'overdue_receivable', coalesce(sum(pending) filter (where party_kind = 'customer' and due < today and pending > 0), 0),
      'remind_count', count(distinct ledger_id) filter (where party_kind = 'customer' and due < today and pending > 0),
      'remind_amount', coalesce(sum(pending) filter (where party_kind = 'customer' and due < today and pending > 0), 0))
    from public.bill_outstanding where company_id = c);

  -- sales and purchase accounts over the period; stock at both ends
  r := r || jsonb_build_object(
    'sales_accounts', coalesce((select sum(e.amount) from public.entries e join public.vouchers v on v.id = e.voucher_id join public.ledgers l on l.id = e.ledger_id
      where v.company_id = c and not v.cancelled and v.date between d_from and d_to and l.group_id in (select public.groups_under(c, 'Sales Accounts'))), 0),
    'purchase_accounts', coalesce((select sum(e.amount) from public.entries e join public.vouchers v on v.id = e.voucher_id join public.ledgers l on l.id = e.ledger_id
      where v.company_id = c and not v.cancelled and v.date between d_from and d_to and l.group_id in (select public.groups_under(c, 'Purchase Accounts'))), 0),
    'opening_stock', public.stock_value_on(c, d_from - 1),
    'closing_stock', public.stock_value_on(c, d_to),
    'sales_orders', coalesce((select sum(total) from public.sales_docs where company_id = c and kind = 'SO' and status in ('review', 'to_pick', 'packed')), 0),
    'purchase_orders', coalesce((select sum(total) from public.purchase_docs where company_id = c and kind = 'PO' and status in ('open', 'part_received')), 0));

  -- who and what, over the period
  r := r || jsonb_build_object(
    'top_customers', coalesce((select jsonb_agg(x order by (x->>'amount')::bigint desc) from (
      select jsonb_build_object('id', l.id, 'name', l.name, 'amount', sum(e.amount)) x
      from public.entries e join public.vouchers v on v.id = e.voucher_id join public.ledgers l on l.id = e.ledger_id
      where v.company_id = c and not v.cancelled and v.base = 'sales' and l.kind = 'customer' and v.date between d_from and d_to
      group by l.id, l.name order by sum(e.amount) desc limit lim) t), '[]'),
    'top_suppliers', coalesce((select jsonb_agg(x order by (x->>'amount')::bigint) from (
      select jsonb_build_object('id', l.id, 'name', l.name, 'amount', sum(e.amount)) x
      from public.entries e join public.vouchers v on v.id = e.voucher_id join public.ledgers l on l.id = e.ledger_id
      where v.company_id = c and not v.cancelled and v.base = 'purchase' and l.kind = 'vendor' and v.date between d_from and d_to
      group by l.id, l.name order by sum(e.amount) limit lim) t), '[]'));
  r := r || (with mv as (
      select v.base, m.item_id, sum(abs(m.qty)) as qty, sum(abs(m.amount)) as amt
      from public.stock_moves m join public.vouchers v on v.id = m.voucher_id
      where v.company_id = c and not v.cancelled and v.base in ('sales', 'purchase') and v.date between d_from and d_to
      group by v.base, m.item_id)
    select jsonb_build_object(
      'sold_qty', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', trim(i.part_no || ' ' || i.description), 'unit', (select symbol from public.units u where u.id = i.unit_id), 'qty', mv.qty) order by mv.qty desc) from (select * from mv where base = 'sales' order by qty desc limit lim) mv join public.stock_items i on i.id = mv.item_id), '[]'),
      'sold_value', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', trim(i.part_no || ' ' || i.description), 'amount', mv.amt) order by mv.amt desc) from (select * from mv where base = 'sales' order by amt desc limit lim) mv join public.stock_items i on i.id = mv.item_id), '[]'),
      'bought_qty', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', trim(i.part_no || ' ' || i.description), 'unit', (select symbol from public.units u where u.id = i.unit_id), 'qty', mv.qty) order by mv.qty desc) from (select * from mv where base = 'purchase' order by qty desc limit lim) mv join public.stock_items i on i.id = mv.item_id), '[]'),
      'bought_value', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', trim(i.part_no || ' ' || i.description), 'amount', mv.amt) order by mv.amt desc) from (select * from mv where base = 'purchase' order by amt desc limit lim) mv join public.stock_items i on i.id = mv.item_id), '[]')));

  -- outstanding and overdue, by party (bill by bill, as the bill list has it)
  r := r || (with o as (
      select ledger_id, ledger, party_kind, sum(pending) as pending, coalesce(sum(pending) filter (where due < today), 0) as overdue
      from public.bill_outstanding where company_id = c group by ledger_id, ledger, party_kind)
    select jsonb_build_object(
      'os_customers', coalesce((select jsonb_agg(jsonb_build_object('id', ledger_id, 'name', ledger, 'amount', pending) order by pending desc) from (select * from o where party_kind = 'customer' and pending > 0 order by pending desc limit lim) t), '[]'),
      'os_suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', ledger_id, 'name', ledger, 'amount', pending) order by pending) from (select * from o where party_kind = 'vendor' and pending < 0 order by pending limit lim) t), '[]'),
      'overdue_customers', coalesce((select jsonb_agg(jsonb_build_object('id', ledger_id, 'name', ledger, 'amount', overdue) order by overdue desc) from (select * from o where party_kind = 'customer' and overdue > 0 order by overdue desc limit greatest(lim - 2, 3)) t), '[]'),
      'overdue_suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', ledger_id, 'name', ledger, 'amount', overdue) order by overdue) from (select * from o where party_kind = 'vendor' and overdue < 0 order by overdue limit greatest(lim - 2, 3)) t), '[]')));

  -- parts in stock that didn't sell in the period (most money tied up first), and those that sold least for what's held
  r := r || (with st as (
      select i.id, trim(i.part_no || ' ' || i.description) as name, (select symbol from public.units u where u.id = i.unit_id) as unit,
             i.opening_qty + coalesce((select sum(m.qty) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.date <= d_to), 0) as qty,
             coalesce((select sum(-m.qty) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.base = 'sales' and v.date between d_from and d_to), 0) as sold,
             greatest(i.opening_value, 0) as val
      from public.stock_items i where i.company_id = c and i.active)
    select jsonb_build_object(
      'non_moving', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'unit', unit, 'qty', qty) order by val desc, qty desc) from (select * from st where qty > 0 and sold = 0 order by val desc, qty desc limit lim) t), '[]'),
      'slow_moving', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'unit', unit, 'qty', qty, 'sold', sold) order by sold::numeric / qty) from (select * from st where qty > 0 and sold > 0 order by sold::numeric / qty limit lim) t), '[]')));

  -- cost centres: spent and earned over the period
  r := r || (with cc as (
      select e.cost_centre as name, g.nature, sum(e.amount) as amount
      from public.entries e join public.vouchers v on v.id = e.voucher_id join public.ledgers l on l.id = e.ledger_id join public.account_groups g on g.id = l.group_id
      where v.company_id = c and not v.cancelled and e.cost_centre <> '' and v.date between d_from and d_to
      group by e.cost_centre, g.nature)
    select jsonb_build_object(
      'cc_expense', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'amount', amount) order by amount desc) from (select name, sum(amount) as amount from cc where nature in ('expense', 'asset') group by name having sum(amount) > 0 order by 2 desc limit lim) t), '[]'),
      'cc_income', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'amount', amount) order by amount) from (select name, sum(amount) as amount from cc where nature in ('income', 'liability') group by name having sum(amount) < 0 order by 2 limit lim) t), '[]')));

  return r || jsonb_build_object('from', d_from, 'to', d_to, 'at', now());
end $$;
revoke execute on function public.owner_dashboard(uuid, date, date, int) from public, anon;
grant execute on function public.owner_dashboard(uuid, date, date, int) to authenticated;

-- ---------- the owner app's deeper screens ----------
create or replace function public.office_check(c uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role(c, '{owner,supervisor,accountant,billing}') then raise exception 'Only the office sees the company''s figures'; end if;
end $$;
revoke execute on function public.office_check(uuid) from public, anon, authenticated;

-- which ledgers: p.ledgers (ids), p.group (a group's name, and the groups under it) or p.kinds (cash, bank, customer, vendor…)
create or replace function public.ledger_set(c uuid, p jsonb) returns setof uuid
language sql stable set search_path = '' as $$
  select l.id from public.ledgers l
  where l.company_id = c and (
    (p ? 'ledgers' and l.id in (select (jsonb_array_elements_text(p->'ledgers'))::uuid))
    or (p ? 'group' and l.group_id in (select public.groups_under(c, p->>'group')))
    or (p ? 'kinds' and l.kind in (select jsonb_array_elements_text(p->'kinds'))))
$$;
revoke execute on function public.ledger_set(uuid, jsonb) from public, anon, authenticated;

-- the ledgers of a group (Cash Summary, Bank Summary, Sales Accounts): each one's balance on a day
-- p: { group | kinds | ledgers, to }
create or replace function public.ledger_balances_of(c uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare d date := coalesce(nullif(p->>'to', '')::date, (now() at time zone 'Asia/Kathmandu')::date); r jsonb;
begin
  perform public.office_check(c);
  select jsonb_build_object('ledgers', coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'group', grp, 'balance', bal) order by abs(bal) desc, name), '[]'),
    'dr', coalesce(sum(bal) filter (where bal > 0), 0), 'cr', coalesce(sum(bal) filter (where bal < 0), 0), 'net', coalesce(sum(bal), 0))
  into r
  from (select l.id, l.name, g.name as grp, (l.opening + coalesce((select sum(e.amount) from public.entries e join public.vouchers v on v.id = e.voucher_id
          where e.ledger_id = l.id and not v.cancelled and v.date <= d), 0))::bigint as bal
        from public.ledgers l left join public.account_groups g on g.id = l.group_id
        where l.id in (select public.ledger_set(c, p)) and l.active) x;
  return r;
end $$;
revoke execute on function public.ledger_balances_of(uuid, jsonb) from public, anon;
grant execute on function public.ledger_balances_of(uuid, jsonb) to authenticated;

-- a statement: the entries of one ledger or of a set, over a period, newest first, with what stood on the other side
-- p: { group | kinds | ledgers, from, to, limit, offset }
create or replace function public.ledger_statement(c uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare d1 date := (p->>'from')::date; d2 date := (p->>'to')::date; lim int := least(coalesce((p->>'limit')::int, 100), 1000); off int := coalesce((p->>'offset')::int, 0);
  ids uuid[]; opening bigint; dr bigint; cr bigint; n int; rows jsonb;
begin
  perform public.office_check(c);
  -- a cost centre: its lines on every ledger, from nothing at the start
  if p ? 'cost_centre' then ids := array(select id from public.ledgers where company_id = c); else ids := array(select public.ledger_set(c, p)); end if;
  if p ? 'cost_centre' then opening := 0; else
  select coalesce(sum(l.opening), 0) + coalesce((select sum(e.amount) from public.entries e join public.vouchers v on v.id = e.voucher_id
      where e.ledger_id = any(ids) and not v.cancelled and v.date < d1), 0) into opening from public.ledgers l where l.id = any(ids);
  end if;
  -- one line per voucher: what it did to these ledgers
  with vx as (
    select v.id, v.date, v.base, v.no, coalesce(nullif(v.meta->>'books_no', ''), v.ref, '') as ref, v.narration, v.party_ledger_id, sum(e.amount)::bigint as amount
    from public.entries e join public.vouchers v on v.id = e.voucher_id
    where e.ledger_id = any(ids) and not v.cancelled and v.date between d1 and d2 and (not (p ? 'cost_centre') or e.cost_centre = p->>'cost_centre')
    group by v.id having sum(e.amount) <> 0)
  select coalesce(sum(amount) filter (where amount > 0), 0), coalesce(-sum(amount) filter (where amount < 0), 0), count(*),
    coalesce((select jsonb_agg(row_to_json(t)::jsonb order by t.date desc, t.no desc) from (
      select vx.id, vx.date, vx.base, vx.no, vx.ref, vx.narration, vx.amount,
        coalesce((select l.name from public.entries o join public.ledgers l on l.id = o.ledger_id
                  where o.voucher_id = vx.id and (p ? 'cost_centre' or not (o.ledger_id = any(ids))) order by (o.ledger_id = vx.party_ledger_id) desc, abs(o.amount) desc limit 1), vx.narration, '') as particulars
      from vx order by vx.date desc, vx.no desc limit lim offset off) t), '[]')
  into dr, cr, n, rows from vx;
  return jsonb_build_object('opening', opening, 'debit', dr, 'credit', cr, 'closing', opening + dr - cr, 'count', n, 'rows', rows, 'from', d1, 'to', d2);
end $$;
revoke execute on function public.ledger_statement(uuid, jsonb) from public, anon;
grant execute on function public.ledger_statement(uuid, jsonb) to authenticated;

-- one voucher in full
create or replace function public.voucher_detail(c uuid, vid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
begin
  perform public.office_check(c);
  return (select jsonb_build_object('id', v.id, 'base', v.base, 'no', v.no, 'ref', coalesce(nullif(v.meta->>'books_no', ''), v.ref, ''), 'date', v.date, 'narration', v.narration,
      'source', v.source, 'cancelled', v.cancelled,
      'party', (select name from public.ledgers where id = v.party_ledger_id),
      'entries', coalesce((select jsonb_agg(jsonb_build_object('ledger', l.name, 'amount', e.amount, 'role', e.role, 'cost_centre', e.cost_centre) order by e.line) from public.entries e join public.ledgers l on l.id = e.ledger_id where e.voucher_id = v.id), '[]'),
      'items', coalesce((select jsonb_agg(jsonb_build_object('item', trim(i.part_no || ' ' || i.description), 'unit', (select symbol from public.units u where u.id = i.unit_id), 'godown', g.name, 'qty', m.qty, 'rate', m.rate, 'amount', m.amount) order by m.line)
        from public.stock_moves m join public.stock_items i on i.id = m.item_id join public.godowns g on g.id = m.godown_id where m.voucher_id = v.id), '[]'),
      'bills', coalesce((select jsonb_agg(jsonb_build_object('ledger', l.name, 'kind', b.kind, 'bill', b.bill, 'amount', b.amount, 'due', b.due)) from public.bill_allocs b join public.ledgers l on l.id = b.ledger_id where b.voucher_id = v.id), '[]'))
    from public.vouchers v where v.id = vid and v.company_id = c);
end $$;
revoke execute on function public.voucher_detail(uuid, uuid) from public, anon;
grant execute on function public.voucher_detail(uuid, uuid) to authenticated;

-- the day book: every voucher over a period, newest first. p: { from, to, base (optional), limit, offset, q (search) }
create or replace function public.day_book(c uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare d1 date := (p->>'from')::date; d2 date := (p->>'to')::date; lim int := least(coalesce((p->>'limit')::int, 100), 500); off int := coalesce((p->>'offset')::int, 0);
  q text := lower(trim(coalesce(p->>'q', ''))); b text := nullif(p->>'base', ''); r jsonb;
begin
  perform public.office_check(c);
  with vx as (
    select v.id, v.date, v.base, v.no, coalesce(nullif(v.meta->>'books_no', ''), v.ref, '') as ref, v.narration,
      coalesce((select name from public.ledgers where id = v.party_ledger_id),
               (select l.name from public.entries o join public.ledgers l on l.id = o.ledger_id where o.voucher_id = v.id order by abs(o.amount) desc limit 1), '') as party,
      coalesce((select sum(e.amount) from public.entries e where e.voucher_id = v.id and e.amount > 0), 0)::bigint as amount
    from public.vouchers v
    where v.company_id = c and not v.cancelled and v.date between d1 and d2 and (b is null or v.base = b))
  select jsonb_build_object('count', count(*), 'total', coalesce(sum(amount), 0),
    'by_base', coalesce((select jsonb_object_agg(base, n) from (select base, count(*) n from vx group by base) z), '{}'),
    'rows', coalesce((select jsonb_agg(row_to_json(t)::jsonb order by t.date desc, t.no desc) from (
      select * from vx where q = '' or lower(party) like '%' || q || '%' or lower(no) like '%' || q || '%' or lower(ref) like '%' || q || '%' or lower(narration) like '%' || q || '%'
      order by date desc, no desc limit lim offset off) t), '[]'))
  into r from vx;
  return r;
end $$;
revoke execute on function public.day_book(uuid, jsonb) from public, anon;
grant execute on function public.day_book(uuid, jsonb) to authenticated;

-- profit and loss over a period, the way Tally lays it out: the Trading Account (sales, purchases, direct
-- incomes and expenses, stock) and then the Profit & Loss Account (indirect ones). Each primary group with its lines.
create or replace function public.profit_loss(c uuid, d_from date, d_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare r jsonb := '[]'; g record; lines jsonb; tot bigint;
begin
  perform public.office_check(c);
  for g in select a.id, a.name, a.nature from public.account_groups a
           where a.company_id = c and a.nature in ('income', 'expense') and (a.parent_id is null or (select p.nature from public.account_groups p where p.id = a.parent_id) not in ('income', 'expense'))
           order by a.name loop
    -- its direct lines: ledgers in it, and each sub-group as one line
    with amt as (
      select l.id as lid, l.name, l.group_id, coalesce(sum(e.amount), 0)::bigint as amount
      from public.ledgers l left join public.entries e on e.ledger_id = l.id
        and exists (select 1 from public.vouchers v where v.id = e.voucher_id and not v.cancelled and v.date between d_from and d_to)
      where l.company_id = c and l.group_id in (select public.groups_under(c, g.name))
      group by l.id, l.name, l.group_id)
    select coalesce(sum(amount), 0),
      coalesce((select jsonb_agg(x order by abs((x->>'amount')::bigint) desc) from (
        select jsonb_build_object('name', name, 'amount', amount, 'ledger', lid) x from amt where group_id = g.id and amount <> 0
        union all
        select jsonb_build_object('name', s.name, 'amount', (select coalesce(sum(a2.amount), 0) from amt a2 where a2.group_id in (select public.groups_under(c, s.name))), 'group', s.name)
        from public.account_groups s where s.parent_id = g.id
          and (select coalesce(sum(a2.amount), 0) from amt a2 where a2.group_id in (select public.groups_under(c, s.name))) <> 0) q), '[]')
    into tot, lines from amt;
    r := r || jsonb_build_array(jsonb_build_object('name', g.name, 'nature', g.nature, 'amount', tot, 'lines', lines));
  end loop;
  return jsonb_build_object('groups', r, 'opening_stock', public.stock_value_on(c, d_from - 1), 'closing_stock', public.stock_value_on(c, d_to), 'from', d_from, 'to', d_to);
end $$;
revoke execute on function public.profit_loss(uuid, date, date) from public, anon;
grant execute on function public.profit_loss(uuid, date, date) to authenticated;

-- outstanding, bill by bill, for customers or suppliers, plus parties with a balance but no bills (their open bills
-- estimated: the payments are taken to clear the oldest bills first). p: { kind: customer | vendor }
create or replace function public.outstanding(c uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare k text := coalesce(p->>'kind', 'customer'); sg int := case when coalesce(p->>'kind', 'customer') = 'customer' then 1 else -1 end; r jsonb;
begin
  perform public.office_check(c);
  with bills as (
      select b.ledger_id, b.bill, b.bill_date, b.due, b.pending from public.bill_outstanding b where b.company_id = c and b.party_kind = k),
    bal as (
      select l.id, l.name, l.phone, l.credit_days, g.name as grp, (l.opening + coalesce((select sum(e.amount) from public.entries e join public.vouchers v on v.id = e.voucher_id where e.ledger_id = l.id and not v.cancelled), 0))::bigint as balance
      from public.ledgers l left join public.account_groups g on g.id = l.group_id where l.company_id = c and l.kind = k),
    -- no bills: the debits (customer) or credits (supplier) that the balance still covers, newest first
    est as (
      select x.ledger_id, x.date as bill_date, x.date + coalesce(x.credit_days, 0) as due, x.left_amt as pending from (
        select bl.id as ledger_id, bl.credit_days, m.date, m.amt,
          least(m.amt, greatest(0, bl.balance * sg - coalesce(sum(m.amt) over (partition by bl.id order by m.date desc, m.vid desc rows between unbounded preceding and 1 preceding), 0))) * sg as left_amt
        from bal bl join lateral (
          select v.date, v.id as vid, (e.amount * sg)::bigint as amt from public.entries e join public.vouchers v on v.id = e.voucher_id
          where e.ledger_id = bl.id and not v.cancelled and e.amount * sg > 0
          union all select date '2000-01-01', null, (select opening * sg from public.ledgers where id = bl.id) where (select opening * sg from public.ledgers where id = bl.id) > 0) m on true
        where bl.balance * sg > 0 and not exists (select 1 from bills b where b.ledger_id = bl.id)) x
      where x.left_amt <> 0)
  select jsonb_build_object(
    'parties', coalesce((select jsonb_agg(jsonb_build_object('id', bl.id, 'name', bl.name, 'phone', bl.phone, 'group', bl.grp, 'credit_days', bl.credit_days, 'balance', bl.balance,
        'estimated', not exists (select 1 from bills b where b.ledger_id = bl.id),
        'bills', coalesce((select jsonb_agg(jsonb_build_object('bill', b.bill, 'date', b.bill_date, 'due', b.due, 'pending', b.pending) order by b.bill_date) from bills b where b.ledger_id = bl.id),
                          (select jsonb_agg(jsonb_build_object('bill', '', 'date', e.bill_date, 'due', e.due, 'pending', e.pending, 'estimated', true) order by e.bill_date) from est e where e.ledger_id = bl.id), '[]'))
      order by bl.balance * sg desc)
      from bal bl where bl.balance <> 0 or exists (select 1 from bills b where b.ledger_id = bl.id)), '[]'),
    'on_account', coalesce((select sum(amount) from public.bill_on_account where company_id = c and party_kind = k), 0))
  into r;
  return r;
end $$;
revoke execute on function public.outstanding(uuid, jsonb) from public, anon;
grant execute on function public.outstanding(uuid, jsonb) to authenticated;

-- one party: last paid, last bought or sold, how long they take to pay
create or replace function public.party_card(c uuid, lid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare l public.ledgers; sg int;
begin
  perform public.office_check(c);
  select * into l from public.ledgers where id = lid and company_id = c;
  if l.id is null then raise exception 'Not found'; end if;
  sg := case when l.kind = 'vendor' then -1 else 1 end;
  return jsonb_build_object('id', l.id, 'name', l.name, 'kind', l.kind, 'phone', l.phone, 'pan', l.pan, 'town', l.town, 'credit_days', l.credit_days,
    'last_paid', (select jsonb_build_object('date', v.date, 'amount', abs(e.amount), 'no', v.no) from public.entries e join public.vouchers v on v.id = e.voucher_id
       where e.ledger_id = lid and not v.cancelled and v.base in ('receipt', 'payment') and e.amount * sg < 0 order by v.date desc limit 1),
    'last_bill', (select jsonb_build_object('date', v.date, 'amount', abs(e.amount), 'no', v.no) from public.entries e join public.vouchers v on v.id = e.voucher_id
       where e.ledger_id = lid and not v.cancelled and v.base in ('sales', 'purchase') and e.amount * sg > 0 order by v.date desc limit 1),
    -- days from a bill to its settling, on average, over the bills settled in the last year
    'takes_days', (select round(avg(s.settled - s.bill_date)) from (
       select b.bill, min(v.date) filter (where b.kind in ('new', 'adv')) as bill_date, max(v.date) as settled
       from public.bill_allocs b join public.vouchers v on v.id = b.voucher_id where b.ledger_id = lid and not v.cancelled and b.kind in ('new', 'agst')
       group by b.bill having sum(b.amount) = 0 and max(v.date) > (now() - interval '1 year')::date) s where s.bill_date is not null));
end $$;
revoke execute on function public.party_card(uuid, uuid) from public, anon;
grant execute on function public.party_card(uuid, uuid) to authenticated;

-- one part: stock in each godown, what sold and came in over the period, the latest movements
create or replace function public.item_card(c uuid, iid uuid, d_from date, d_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
begin
  perform public.office_check(c);
  return (select jsonb_build_object('id', i.id, 'name', trim(i.part_no || ' ' || i.description), 'part_no', i.part_no, 'description', i.description, 'brand', i.brand, 'fits', i.fits,
      'unit', (select symbol from public.units u where u.id = i.unit_id), 'selling_rate', i.selling_rate, 'mrp', i.mrp, 'landing_rate', i.landing_rate,
      'godowns', coalesce((select jsonb_agg(jsonb_build_object('godown', g.name, 'qty', s.qty) order by g.name) from public.stock_on_hand s join public.godowns g on g.id = s.godown_id where s.item_id = i.id and s.qty <> 0), '[]'),
      'stock', coalesce((select sum(qty) from public.stock_on_hand s where s.item_id = i.id), 0),
      'sold_qty', coalesce((select sum(-m.qty) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.base = 'sales' and v.date between d_from and d_to), 0),
      'sold_value', coalesce((select sum(m.amount) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.base = 'sales' and v.date between d_from and d_to), 0),
      'bought_qty', coalesce((select sum(m.qty) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.base = 'purchase' and v.date between d_from and d_to), 0),
      'bought_value', coalesce((select sum(m.amount) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.base = 'purchase' and v.date between d_from and d_to), 0),
      'moves', coalesce((select jsonb_agg(x order by (x->>'date') desc) from (
        select jsonb_build_object('voucher', v.id, 'date', v.date, 'base', v.base, 'no', coalesce(nullif(v.meta->>'books_no', ''), v.no), 'party', (select name from public.ledgers where id = v.party_ledger_id),
          'godown', g.name, 'qty', m.qty, 'rate', m.rate, 'amount', m.amount) x
        from public.stock_moves m join public.vouchers v on v.id = m.voucher_id join public.godowns g on g.id = m.godown_id
        where m.item_id = i.id and not v.cancelled and v.date between d_from and d_to order by v.date desc limit 60) t), '[]'))
    from public.stock_items i where i.id = iid and i.company_id = c);
end $$;
revoke execute on function public.item_card(uuid, uuid, date, date) from public, anon;
grant execute on function public.item_card(uuid, uuid, date, date) to authenticated;

-- open purchase orders, for the owner's home
create or replace function public.open_purchase_orders(c uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.office_check(c);
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'no', d.no, 'date', d.date, 'status', d.status, 'total', d.total,
      'vendor', (select name from public.ledgers where id = d.vendor_ledger_id)) order by d.date desc)
    from public.purchase_docs d where d.company_id = c and d.kind = 'PO' and d.status in ('open', 'part_received')), '[]');
end $$;
revoke execute on function public.open_purchase_orders(uuid) from public, anon;
grant execute on function public.open_purchase_orders(uuid) to authenticated;

commit;
