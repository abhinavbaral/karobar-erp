-- The owner's Reports tab: group summary (and the trial balance as its first level), balance sheet, ratios,
-- FSN analysis, the four IRD registers (Nepal Fatbari) and the Annex 13 party schedule. All from the cloud's
-- copy of the books.
begin;

-- each ledger over a period: opening (everything before it), debit and credit in it, closing
create or replace function public.ledger_period(c uuid, d1 date, d2 date)
returns table (id uuid, name text, group_id uuid, opening bigint, dr bigint, cr bigint, closing bigint)
language sql stable set search_path = '' as $$
  select l.id, l.name, l.group_id,
    (l.opening + coalesce(sum(e.amount) filter (where v.date < d1), 0))::bigint,
    coalesce(sum(e.amount) filter (where v.date between d1 and d2 and e.amount > 0), 0)::bigint,
    coalesce(-sum(e.amount) filter (where v.date between d1 and d2 and e.amount < 0), 0)::bigint,
    (l.opening + coalesce(sum(e.amount) filter (where v.date <= d2), 0))::bigint
  from public.ledgers l
  left join public.entries e on e.ledger_id = l.id
  left join public.vouchers v on v.id = e.voucher_id and not v.cancelled
  where l.company_id = c
  group by l.id
$$;
revoke execute on function public.ledger_period(uuid, date, date) from public, anon, authenticated;

-- one group: its sub-groups (with everything under them) and its own ledgers. p: { group (a name; none = the
-- primary groups, i.e. the trial balance), from, to }
create or replace function public.owner_group_summary(c uuid, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare d1 date := (p->>'from')::date; d2 date := (p->>'to')::date; g public.account_groups; r jsonb;
begin
  perform public.office_check(c);
  if coalesce(p->>'group', '') <> '' then
    select * into g from public.account_groups where company_id = c and name = p->>'group';
    if g.id is null then raise exception 'No group called %', p->>'group'; end if;
  end if;
  with lp as (select * from public.ledger_period(c, d1, d2)),
  kids as (select a.id, a.name, a.nature from public.account_groups a where a.company_id = c and a.parent_id is not distinct from g.id),
  lines as (
    select 'group' as kind, k.name, null::uuid as ledger, k.nature,
      coalesce(sum(lp.opening), 0)::bigint as opening, coalesce(sum(lp.dr), 0)::bigint as dr, coalesce(sum(lp.cr), 0)::bigint as cr, coalesce(sum(lp.closing), 0)::bigint as closing
    from kids k left join lp on lp.group_id in (select public.groups_under(c, k.name)) group by k.id, k.name, k.nature
    union all
    select 'ledger', lp.name, lp.id, g.nature, lp.opening, lp.dr, lp.cr, lp.closing from lp where g.id is not null and lp.group_id = g.id)
  select jsonb_build_object('group', g.name, 'parent', (select name from public.account_groups where id = g.parent_id), 'from', d1, 'to', d2,
    'lines', coalesce((select jsonb_agg(to_jsonb(x) order by x.kind desc, abs(x.closing) desc) from lines x where x.opening <> 0 or x.dr <> 0 or x.cr <> 0 or x.closing <> 0), '[]'),
    'totals', (select jsonb_build_object('opening', coalesce(sum(opening), 0), 'dr', coalesce(sum(dr), 0), 'cr', coalesce(sum(cr), 0), 'closing', coalesce(sum(closing), 0)) from lines))
  into r;
  return r;
end $$;
revoke execute on function public.owner_group_summary(uuid, jsonb) from public, anon;
grant execute on function public.owner_group_summary(uuid, jsonb) to authenticated;

-- the balance sheet as on a date: liabilities and assets by primary group, the profit so far, the closing stock,
-- and (as Tally shows it) any difference in the opening balances, so that the two sides always meet
create or replace function public.owner_balance_sheet(c uuid, d_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare r jsonb; pl bigint; stk bigint; os bigint; od bigint; bf date;
begin
  perform public.office_check(c);
  select books_from into bf from public.company_settings where company_id = c;
  -- the parts' opening value is the opening stock, unless a Stock-in-Hand ledger carries it already
  os := case when exists (select 1 from public.ledgers where company_id = c and opening <> 0 and group_id in (select public.groups_under(c, 'Stock-in-Hand'))) then 0
             else public.stock_value_on(c, coalesce(bf, d_to) - 1) end;
  -- profit so far: incomes and expenses (Cr is profit), plus the stock held now, less the stock there was at the start
  select coalesce(sum(lp.closing), 0) into pl from public.ledger_period(c, d_to, d_to) lp
    join public.account_groups a on a.id = lp.group_id where a.nature in ('income', 'expense');
  stk := public.stock_value_on(c, d_to);
  select coalesce(sum(opening), 0) + os into od from public.ledgers where company_id = c;
  with lp as (select * from public.ledger_period(c, d_to, d_to) where group_id not in (select public.groups_under(c, 'Stock-in-Hand'))),
  prim as (select a.id, a.name, a.nature from public.account_groups a where a.company_id = c and a.nature in ('asset', 'liability')
           and (a.parent_id is null or (select p2.nature from public.account_groups p2 where p2.id = a.parent_id) not in ('asset', 'liability'))),
  sums as (select p.name, p.nature, coalesce((select sum(lp.closing) from lp where lp.group_id in (select public.groups_under(c, p.name))), 0)::bigint as amount from prim p)
  select jsonb_build_object('to', d_to, 'profit', -pl + stk - os, 'closing_stock', stk, 'opening_stock', os, 'opening_difference', -od,
    'liabilities', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'amount', -amount) order by -amount desc) from sums where nature = 'liability' and amount <> 0), '[]'),
    'assets', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'amount', amount) order by amount desc) from sums where nature = 'asset' and amount <> 0), '[]'),
    'liabilities_total', (select coalesce(-sum(amount), 0) from sums where nature = 'liability') - pl + stk - os + greatest(od, 0),
    'assets_total', (select coalesce(sum(amount), 0) from sums where nature = 'asset') + stk + greatest(-od, 0))
  into r;
  return r;
end $$;
revoke execute on function public.owner_balance_sheet(uuid, date) from public, anon;
grant execute on function public.owner_balance_sheet(uuid, date) to authenticated;

-- the health of the business in ratios, over a period (balances as on its last day)
create or replace function public.owner_ratios(c uuid, d_from date, d_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare ca bigint; cl bigint; stk bigint; stk0 bigint; deb bigint; cred bigint; sal bigint; pur bigint; dirx bigint; indx bigint; inc bigint; days int := greatest(1, d_to - d_from + 1);
  gp bigint; np bigint; cash bigint;
  bal_of text := 'select coalesce(sum(closing), 0) from public.ledger_period($1, $2, $3) where group_id in (select public.groups_under($1, $4))';
  mv_of text := 'select coalesce(sum(cr) - sum(dr), 0) from public.ledger_period($1, $2, $3) where group_id in (select public.groups_under($1, $4))';
begin
  perform public.office_check(c);
  execute bal_of into ca using c, d_to, d_to, 'Current Assets';
  execute bal_of into cl using c, d_to, d_to, 'Current Liabilities';
  execute bal_of into deb using c, d_to, d_to, 'Sundry Debtors';
  execute bal_of into cred using c, d_to, d_to, 'Sundry Creditors';
  execute bal_of into cash using c, d_to, d_to, 'Cash-in-Hand';
  cash := cash + coalesce((select sum(lp.closing) from public.ledger_period(c, d_to, d_to) lp where lp.group_id in (select public.groups_under(c, 'Bank Accounts'))), 0);
  execute mv_of into sal using c, d_from, d_to, 'Sales Accounts';
  execute mv_of into pur using c, d_from, d_to, 'Purchase Accounts'; pur := -pur;
  execute mv_of into dirx using c, d_from, d_to, 'Direct Expenses'; dirx := -dirx;
  execute mv_of into indx using c, d_from, d_to, 'Indirect Expenses'; indx := -indx;
  execute mv_of into inc using c, d_from, d_to, 'Indirect Incomes';
  stk := public.stock_value_on(c, d_to); stk0 := public.stock_value_on(c, d_from - 1);
  gp := sal - pur - dirx + stk - stk0; np := gp - indx + inc;
  ca := ca + stk; cl := -cl; cred := -cred;
  return jsonb_build_object('from', d_from, 'to', d_to, 'current_assets', ca, 'current_liabilities', cl, 'stock', stk, 'debtors', deb, 'creditors', cred, 'cash_bank', cash,
    'sales', sal, 'purchase', pur, 'gross_profit', gp, 'net_profit', np,
    'current_ratio', case when cl > 0 then round(ca::numeric / cl, 2) end,
    'quick_ratio', case when cl > 0 then round((ca - stk)::numeric / cl, 2) end,
    'gross_margin', case when sal <> 0 then round(gp * 100.0 / sal, 1) end,
    'net_margin', case when sal <> 0 then round(np * 100.0 / sal, 1) end,
    'debtor_days', case when sal > 0 then round(deb * days::numeric / sal) end,
    'creditor_days', case when pur > 0 then round(cred * days::numeric / pur) end,
    'stock_days', case when (sal - gp) > 0 then round(((stk + stk0) / 2.0) * days / (sal - gp)) end,
    'stock_turnover', case when (stk + stk0) > 0 then round((sal - gp) * 2.0 / (stk + stk0), 2) end);
end $$;
revoke execute on function public.owner_ratios(uuid, date, date) from public, anon;
grant execute on function public.owner_ratios(uuid, date, date) to authenticated;

-- FSN: parts that sold, ranked by what went out; the first 70% of it is Fast, the rest Slow; in stock and unsold: Non-moving
create or replace function public.owner_fsn(c uuid, d_from date, d_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare r jsonb;
begin
  perform public.office_check(c);
  with it as (
    select i.id, i.part_no, i.description, (select symbol from public.units u where u.id = i.unit_id) as unit,
      coalesce((select sum(-m.qty) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.base = 'sales' and v.date between d_from and d_to), 0)::bigint as sold_qty,
      coalesce((select sum(m.amount) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.base = 'sales' and v.date between d_from and d_to), 0)::bigint as sold_value,
      (coalesce(i.opening_qty, 0) + coalesce((select sum(m.qty) from public.stock_moves m join public.vouchers v on v.id = m.voucher_id where m.item_id = i.id and not v.cancelled and v.date <= d_to), 0))::bigint as stock
    from public.stock_items i where i.company_id = c),
  ranked as (select *, sum(sold_value) over (order by sold_value desc, id rows between unbounded preceding and 1 preceding) as before,
      sum(sold_value) over () as total from it where sold_qty > 0),
  cls as (
    select id, part_no, description, unit, sold_qty, sold_value, stock, case when coalesce(before, 0) < total * 0.7 then 'F' else 'S' end as cls from ranked
    union all select id, part_no, description, unit, sold_qty, sold_value, stock, 'N' from it where sold_qty <= 0 and stock > 0)
  select jsonb_build_object('from', d_from, 'to', d_to,
    'summary', (select jsonb_object_agg(k, (select count(*) from cls where cls.cls = k)) from unnest(array['F', 'S', 'N']) k),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', trim(part_no || ' ' || description), 'unit', unit, 'sold_qty', sold_qty, 'sold_value', sold_value, 'stock', stock, 'cls', cls)
      order by array_position(array['F', 'S', 'N'], cls), sold_value desc, stock desc) from cls), '[]'))
  into r;
  return r;
end $$;
revoke execute on function public.owner_fsn(uuid, date, date) from public, anon;
grant execute on function public.owner_fsn(uuid, date, date) to authenticated;

-- one of the four IRD registers. kind: sales | sales_return | purchase | purchase_return
create or replace function public.owner_fatbari(c uuid, kind text, d_from date, d_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare b text := case kind when 'sales' then 'sales' when 'sales_return' then 'credit_note' when 'purchase' then 'purchase' when 'purchase_return' then 'debit_note' end; r jsonb;
begin
  perform public.office_check(c);
  if b is null then raise exception 'Which register: sales, sales_return, purchase or purchase_return'; end if;
  with bills as (
    select v.id, v.date, coalesce(nullif(v.meta->>'books_no', ''), v.no) as no, v.ref, l.name as party, l.pan,
      abs(coalesce((select sum(e.amount) from public.entries e where e.voucher_id = v.id and e.ledger_id = v.party_ledger_id),
                   (select sum(e.amount) from public.entries e where e.voucher_id = v.id and e.amount > 0)))::bigint as total,
      abs(coalesce((select sum(e.amount) from public.entries e join public.ledgers vl on vl.id = e.ledger_id where e.voucher_id = v.id and (vl.system_key = 'vat' or e.role = 'vat')), 0))::bigint as vat
    from public.vouchers v left join public.ledgers l on l.id = v.party_ledger_id
    where v.company_id = c and v.base = b and not v.cancelled and v.date between d_from and d_to),
  x as (select *, case when vat > 0 then total - vat else 0 end as taxable, case when vat > 0 then 0 else total end as non_taxable from bills)
  select jsonb_build_object('kind', kind, 'from', d_from, 'to', d_to,
    'bills', coalesce((select jsonb_agg(to_jsonb(x) order by date, no) from x), '[]'),
    'totals', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0), 'taxable', coalesce(sum(taxable), 0), 'non_taxable', coalesce(sum(non_taxable), 0), 'vat', coalesce(sum(vat), 0)) from x))
  into r;
  return r;
end $$;
revoke execute on function public.owner_fatbari(uuid, text, date, date) from public, anon;
grant execute on function public.owner_fatbari(uuid, text, date, date) to authenticated;

-- Annex 13: parties bought from or sold to above a limit (paisa) in the period, with PAN, taxable and
-- non-taxable amounts, returns taken off
create or replace function public.owner_annex13(c uuid, d_from date, d_to date, lim bigint default 10000000) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare r jsonb;
begin
  perform public.office_check(c);
  with v as (
    select v.party_ledger_id as lid, case when v.base in ('sales', 'credit_note') then 's' else 'p' end as side, case when v.base in ('credit_note', 'debit_note') then -1 else 1 end as sg,
      abs(coalesce((select sum(e.amount) from public.entries e where e.voucher_id = v.id and e.ledger_id = v.party_ledger_id), 0))::bigint as total,
      abs(coalesce((select sum(e.amount) from public.entries e join public.ledgers vl on vl.id = e.ledger_id where e.voucher_id = v.id and (vl.system_key = 'vat' or e.role = 'vat')), 0))::bigint as vat
    from public.vouchers v where v.company_id = c and v.base in ('sales', 'credit_note', 'purchase', 'debit_note') and not v.cancelled and v.date between d_from and d_to and v.party_ledger_id is not null),
  per as (
    select lid,
      sum(sg * case when side = 's' and vat > 0 then total - vat else 0 end)::bigint as s_taxable, sum(sg * case when side = 's' and vat = 0 then total else 0 end)::bigint as s_non,
      sum(sg * case when side = 'p' and vat > 0 then total - vat else 0 end)::bigint as p_taxable, sum(sg * case when side = 'p' and vat = 0 then total else 0 end)::bigint as p_non
    from v group by lid)
  select jsonb_build_object('from', d_from, 'to', d_to, 'min', lim,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'party', l.name, 'pan', l.pan, 's_taxable', s_taxable, 's_non', s_non, 'p_taxable', p_taxable, 'p_non', p_non)
      order by greatest(s_taxable + s_non, p_taxable + p_non) desc)
      from per join public.ledgers l on l.id = per.lid where s_taxable + s_non >= lim or p_taxable + p_non >= lim), '[]'))
  into r;
  return r;
end $$;
revoke execute on function public.owner_annex13(uuid, date, date, bigint) from public, anon;
grant execute on function public.owner_annex13(uuid, date, date, bigint) to authenticated;

commit;
