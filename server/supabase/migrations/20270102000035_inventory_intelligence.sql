-- Inventory Intelligence: the facts the report is built from, for one company, in one call (owner and supervisor
-- only), the three things a person has to enter (VED class and order multiple on a part, the lead time a vendor
-- promises), and the vendor ordering schedules, kept per company so they load on every device.
-- The report itself is worked out in the app (shared/inventory/compute.js) from what this returns.
begin;

alter table public.stock_items add column if not exists ved text not null default '' check (ved in ('', 'V', 'E', 'D'));
alter table public.stock_items add column if not exists pack integer not null default 1 check (pack >= 1);
alter table public.ledgers add column if not exists promised_lead_days integer check (promised_lead_days is null or promised_lead_days between 1 and 365);

create table if not exists public.inventory_schedules (
  company_id uuid primary key references public.companies(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,       -- { vendorLedgerId: { mode, cycle, next, off } }
  updated_by uuid default auth.uid() references auth.users(id),
  updated_at timestamptz not null default now()
);
alter table public.inventory_schedules enable row level security;
drop policy if exists inventory_schedules_read on public.inventory_schedules;
create policy inventory_schedules_read on public.inventory_schedules for select using (public.has_role(company_id, '{owner,supervisor}'));

create or replace function public.save_inventory_schedules(c uuid, s jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role(c, '{owner,supervisor}') then raise exception 'Only the owner or the supervisor sets ordering schedules'; end if;
  if jsonb_typeof(s) <> 'object' then raise exception 'Send the schedules as an object'; end if;
  insert into public.inventory_schedules (company_id, data) values (c, s)
  on conflict (company_id) do update set data = excluded.data, updated_by = auth.uid(), updated_at = now();
end $$;
revoke execute on function public.save_inventory_schedules(uuid, jsonb) from public, anon;
grant execute on function public.save_inventory_schedules(uuid, jsonb) to authenticated;

-- the owner tags a part's VED class and order multiple, and a vendor's promised lead time, from the report
create or replace function public.save_inventory_tags(c uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare x jsonb;
begin
  if not public.has_role(c, '{owner,supervisor}') then raise exception 'Only the owner or the supervisor tags parts'; end if;
  for x in select * from jsonb_array_elements(coalesce(p->'items', '[]')) loop
    update public.stock_items set ved = coalesce(nullif(x->>'ved', ''), ved), pack = coalesce((x->>'pack')::int, pack), updated_at = now()
    where id = (x->>'id')::uuid and company_id = c;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p->'vendors', '[]')) loop
    update public.ledgers set promised_lead_days = (x->>'days')::int where id = (x->>'id')::uuid and company_id = c;
  end loop;
end $$;
revoke execute on function public.save_inventory_tags(uuid, jsonb) from public, anon;
grant execute on function public.save_inventory_tags(uuid, jsonb) to authenticated;

-- Everything the report needs, as facts. Quantities in thousandths and money in paisa, as stored; the app turns
-- them into the report's units. Months are 'YYYY-MM' for the 24 full months before today and this month.
create or replace function public.inventory_intelligence_raw(c uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare d0 date := (date_trunc('month', current_date) - interval '24 months')::date; r jsonb;
begin
  if not public.has_role(c, '{owner,supervisor}') then raise exception 'Only the owner or the supervisor sees Inventory Intelligence'; end if;
  with mv as (   -- every stock move that counts, with its voucher
    select m.item_id, m.qty, m.rate, v.date, v.base, v.party_ledger_id
    from public.stock_moves m join public.vouchers v on v.id = m.voucher_id
    where v.company_id = c and not v.cancelled),
  buys as (      -- purchase receipts, newest first: lots, usual order quantity, vendor, cost
    select item_id, date, qty, rate, party_ledger_id, row_number() over (partition by item_id order by date desc) as k
    from mv where base = 'purchase' and qty > 0),
  it as (
    select i.id, i.part_no, i.description, i.landing_rate, i.selling_rate, i.ved, i.pack, i.opening_qty, i.opening_value,
      coalesce(g.name, 'Other') as cat,
      (select b.party_ledger_id from buys b where b.item_id = i.id and b.k = 1) as vendor
    from public.stock_items i left join public.stock_groups g on g.id = i.group_id
    where i.company_id = c and i.active)
  select jsonb_build_object(
    'today', current_date, 'from', d0,
    'books_from', (select books_from from public.company_settings where company_id = c),
    'inr', (select inr_rate from public.company_settings where company_id = c),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', it.id, 'sku', coalesce(nullif(it.part_no, ''), left(it.id::text, 8)), 'name', it.description, 'cat', it.cat,
        'landing', it.landing_rate, 'price', it.selling_rate, 'ved', it.ved, 'pack', it.pack, 'vendor', it.vendor,
        'opening_qty', it.opening_qty, 'opening_value', it.opening_value,
        -- net movement per month (everything), and units sold per month (sales less returns), from 24 months back
        'before', (select coalesce(sum(qty), 0) from mv where mv.item_id = it.id and mv.date < d0),
        'net', (select coalesce(jsonb_object_agg(ym, q), '{}') from (select to_char(date, 'YYYY-MM') ym, sum(qty) q from mv where mv.item_id = it.id and mv.date >= d0 group by 1) z),
        'sold', (select coalesce(jsonb_object_agg(ym, q), '{}') from (select to_char(date, 'YYYY-MM') ym, -sum(qty) q from mv where mv.item_id = it.id and mv.date >= d0 and mv.base in ('sales', 'credit_note') group by 1) z),
        'last_sale', (select max(date) from mv where mv.item_id = it.id and mv.base = 'sales'),
        'buys', coalesce((select jsonb_agg(jsonb_build_object('d', b.date, 'q', b.qty, 'r', b.rate) order by b.date desc) from buys b where b.item_id = it.id and b.k <= 60), '[]')
      ) order by it.part_no) from it), '[]'),
    'vendors', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'city', l.town, 'promised', l.promised_lead_days,
        -- goods received against a purchase order in the last 12 months: days from the order to the goods
        'leads', coalesce((select jsonb_agg(g.date - po.date order by g.date) from public.purchase_docs g join public.purchase_docs po on po.id = g.from_doc_id
          where g.company_id = c and g.kind = 'GRN' and po.kind = 'PO' and po.vendor_ledger_id = l.id and g.date >= current_date - 365 and g.date >= po.date), '[]'))
      order by l.name) from public.ledgers l where l.company_id = c and (l.kind = 'vendor' or l.id in (select vendor from it))), '[]'),
    'open_pos', coalesce((select jsonb_agg(jsonb_build_object('po', d.no, 'item', pl.item_id, 'qty', pl.qty - pl.got_qty, 'date', d.date, 'vendor', d.vendor_ledger_id))
      from public.purchase_docs d join public.purchase_lines pl on pl.doc_id = d.id
      where d.company_id = c and d.kind = 'PO' and d.status in ('open', 'part_received') and pl.qty > pl.got_qty), '[]'),
    'schedules', (select data from public.inventory_schedules where company_id = c))
  into r;
  return r;
end $$;
revoke execute on function public.inventory_intelligence_raw(uuid) from public, anon;
grant execute on function public.inventory_intelligence_raw(uuid) to authenticated;

commit;
