begin;
-- Phase 2 · 0005 · Masters: the lists everything else points at, one set per company.
--   units, godowns, stock groups, stock items (part no. unique, the description may repeat across part numbers),
--   account groups, ledgers (customers, vendors, banks, cash, taxes: like Tally, a party is a ledger), salesmen, routes,
--   and company settings (VAT, INR rate, order route).
-- Money is integer paisa. Quantities are integer thousandths (1.5 pcs = 1500). Every table has company_id and row security.
-- A new company gets its default units, main godown, account groups and system ledgers; existing companies get them too.

-- who may change what: a member's role, checked by every write policy
create function public.has_role(c uuid, roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role(c) = any(roles), false);
$$;
revoke execute on function public.has_role(uuid, text[]) from public, anon;
grant execute on function public.has_role(uuid, text[]) to authenticated;

-- ---------- company settings ----------
create table public.company_settings (
  company_id      uuid primary key references public.companies(id) on delete cascade,
  vat_rate        numeric(5,2) not null default 13,
  inr_rate        numeric(10,4) not null default 1.6,       -- NPR per INR
  discount_limit  numeric(5,2) not null default 10,         -- above this the owner approves
  books_from      date not null default date '2026-07-17',  -- 1 Shrawan 2083
  order_route     jsonb not null default '[
    {"id":"r1","kind":"review","role":"supervisor","when":"always"},
    {"id":"r2","kind":"review","role":"owner","when":"always"},
    {"id":"r3","kind":"pack","role":"store","when":"always"},
    {"id":"r5","kind":"bill","role":"billing","when":"always"}]'::jsonb,
  updated_at      timestamptz not null default now()
);

-- ---------- inventory masters ----------
create table public.units (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  symbol      text not null check (length(trim(symbol)) > 0),
  name        text not null default '',
  decimals    smallint not null default 0 check (decimals between 0 and 3),
  unique (company_id, symbol)
);

create table public.godowns (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  is_main     boolean not null default false,
  unique (company_id, name)
);
create unique index godowns_one_main on public.godowns (company_id) where is_main;

create table public.stock_groups (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  alias       text not null default '',
  parent_id   uuid references public.stock_groups(id) on delete restrict,
  add_qty     boolean not null default true,
  unique (company_id, name)
);

create table public.stock_items (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies(id) on delete cascade,
  part_no            text not null default '',
  description        text not null check (length(trim(description)) > 0),
  group_id           uuid references public.stock_groups(id) on delete set null,
  unit_id            uuid not null references public.units(id) on delete restrict,
  brand              text not null default '',
  hsn                text not null default '',
  fits               text not null default '',              -- vehicles it fits
  vat_rate           numeric(5,2),                          -- null = the company's rate, 0 = exempt
  inr_rate           bigint not null default 0 check (inr_rate >= 0),       -- vendor price, Indian paise
  landing_rate       bigint not null default 0 check (landing_rate >= 0),   -- paisa after duty, freight, clearing
  selling_rate       bigint not null default 0 check (selling_rate >= 0),   -- fills the rate on sales lines
  mrp                bigint not null default 0 check (mrp >= 0),
  reorder_qty        bigint not null default 0 check (reorder_qty >= 0),
  opening_qty        bigint not null default 0 check (opening_qty >= 0),
  opening_value      bigint not null default 0 check (opening_value >= 0), -- paisa, in NPR
  opening_godown_id  uuid references public.godowns(id) on delete set null,
  opening_cur        text not null default 'NPR' check (opening_cur in ('NPR', 'INR', 'USD')),
  opening_fx         numeric(12,4) not null default 1 check (opening_fx > 0),
  opening_frate      bigint not null default 0,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (mrp = 0 or selling_rate <= mrp)
);
-- the part no. is unique; an item without one needs a description nobody else has
create unique index stock_items_part_no on public.stock_items (company_id, lower(part_no)) where part_no <> '';
create unique index stock_items_desc_without_part on public.stock_items (company_id, lower(description)) where part_no = '';
create index stock_items_desc on public.stock_items (company_id, lower(description));

-- ---------- accounts ----------
create table public.account_groups (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  parent_id   uuid references public.account_groups(id) on delete restrict,
  nature      text not null check (nature in ('asset', 'liability', 'income', 'expense')),
  system      boolean not null default false,
  unique (company_id, name)
);

create table public.ledgers (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  group_id      uuid not null references public.account_groups(id) on delete restrict,
  kind          text not null default 'other' check (kind in ('customer', 'vendor', 'bank', 'cash', 'tax', 'other')),
  system_key    text,                                   -- cash, sales, purchase, vat, round_off, discount
  opening       bigint not null default 0,              -- paisa, Dr + / Cr −
  pan           text not null default '',
  phone         text not null default '',
  email         text not null default '',
  address       text not null default '',
  town          text not null default '',
  country       text not null default 'Nepal',
  currency      text not null default 'NPR',
  credit_limit  bigint not null default 0 check (credit_limit >= 0),
  credit_days   integer not null default 0 check (credit_days >= 0),
  details       jsonb not null default '{}'::jsonb,     -- customer: route, salesman, shop type, deals in, map pin…
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (company_id, name)
);
create unique index ledgers_system_key on public.ledgers (company_id, system_key) where system_key is not null;
create index ledgers_kind on public.ledgers (company_id, kind);

-- ---------- field team ----------
create table public.salesmen (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  phone       text not null default '',
  user_id     uuid references auth.users(id) on delete set null,   -- their login, when they have one
  active      boolean not null default true,
  unique (company_id, name)
);

create table public.routes (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  name         text not null check (length(trim(name)) > 0),
  salesman_id  uuid references public.salesmen(id) on delete set null,
  weekday      smallint check (weekday between 0 and 6),
  customer_ids uuid[] not null default '{}',
  unique (company_id, name)
);

-- ---------- row security ----------
do $$
declare t text; writers text;
begin
  for t, writers in values
    ('company_settings', '{owner}'),
    ('units', '{owner,supervisor,accountant,store}'),
    ('godowns', '{owner,supervisor}'),
    ('stock_groups', '{owner,supervisor,accountant,store}'),
    ('stock_items', '{owner,supervisor,accountant,store}'),
    ('account_groups', '{owner,accountant}'),
    ('ledgers', '{owner,supervisor,accountant,billing}'),
    ('salesmen', '{owner,supervisor}'),
    ('routes', '{owner,supervisor}')
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "members read" on public.%I for select to authenticated using ((select public.is_member(company_id)))', t);
    execute format('create policy "editors add" on public.%I for insert to authenticated with check ((select public.has_role(company_id, %L)))', t, writers);
    execute format('create policy "editors change" on public.%I for update to authenticated using ((select public.has_role(company_id, %L))) with check ((select public.has_role(company_id, %L)))', t, writers, writers);
    execute format('create policy "editors remove" on public.%I for delete to authenticated using ((select public.has_role(company_id, %L)))', t, writers);
  end loop;
end $$;

-- the description, rates and opening of an item keep their updated_at
create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger stock_items_touch before update on public.stock_items for each row execute function public.touch_updated_at();

-- ---------- defaults for a company ----------
create function public.seed_company_masters(c uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare g record; gid uuid;
begin
  insert into public.company_settings (company_id) values (c) on conflict do nothing;
  insert into public.units (company_id, symbol, name, decimals) values
    (c, 'pcs', 'Pieces', 0), (c, 'set', 'Set', 0), (c, 'pair', 'Pair', 0), (c, 'box', 'Box', 0),
    (c, 'ltr', 'Litre', 2), (c, 'kg', 'Kilogram', 3), (c, 'mtr', 'Metre', 2)
  on conflict do nothing;
  insert into public.godowns (company_id, name, is_main) values (c, 'Main godown', true) on conflict do nothing;

  -- Tally's primary groups, then the ones under them
  for g in select * from (values
    ('Capital Account', null, 'liability'), ('Loans (Liability)', null, 'liability'), ('Current Liabilities', null, 'liability'),
    ('Fixed Assets', null, 'asset'), ('Investments', null, 'asset'), ('Current Assets', null, 'asset'),
    ('Sales Accounts', null, 'income'), ('Direct Incomes', null, 'income'), ('Indirect Incomes', null, 'income'),
    ('Purchase Accounts', null, 'expense'), ('Direct Expenses', null, 'expense'), ('Indirect Expenses', null, 'expense'),
    ('Reserves & Surplus', 'Capital Account', 'liability'), ('Bank OD A/c', 'Loans (Liability)', 'liability'),
    ('Secured Loans', 'Loans (Liability)', 'liability'), ('Unsecured Loans', 'Loans (Liability)', 'liability'),
    ('Duties & Taxes', 'Current Liabilities', 'liability'), ('Provisions', 'Current Liabilities', 'liability'),
    ('Sundry Creditors', 'Current Liabilities', 'liability'),
    ('Bank Accounts', 'Current Assets', 'asset'), ('Cash-in-Hand', 'Current Assets', 'asset'),
    ('Deposits (Asset)', 'Current Assets', 'asset'), ('Loans & Advances (Asset)', 'Current Assets', 'asset'),
    ('Stock-in-Hand', 'Current Assets', 'asset'), ('Sundry Debtors', 'Current Assets', 'asset')
  ) as v(name, parent, nature) loop
    insert into public.account_groups (company_id, name, parent_id, nature, system)
    values (c, g.name, (select id from public.account_groups where company_id = c and name = g.parent), g.nature, true)
    on conflict do nothing;
  end loop;

  for g in select * from (values
    ('Cash', 'Cash-in-Hand', 'cash', 'cash'), ('Sales', 'Sales Accounts', 'other', 'sales'),
    ('Purchase', 'Purchase Accounts', 'other', 'purchase'), ('VAT', 'Duties & Taxes', 'tax', 'vat'),
    ('Round Off', 'Indirect Expenses', 'other', 'round_off'), ('Discount Allowed', 'Indirect Expenses', 'other', 'discount')
  ) as v(name, grp, kind, key) loop
    select id into gid from public.account_groups where company_id = c and name = g.grp;
    insert into public.ledgers (company_id, name, group_id, kind, system_key) values (c, g.name, gid, g.kind, g.key)
    on conflict do nothing;
  end loop;
end $$;
revoke execute on function public.seed_company_masters(uuid) from public, anon, authenticated;

create function public.seed_new_company() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.seed_company_masters(new.id); return new; end $$;
revoke execute on function public.seed_new_company() from public, anon, authenticated;
create trigger companies_seed_masters after insert on public.companies for each row execute function public.seed_new_company();

-- companies made before this file
select public.seed_company_masters(id) from public.companies;

-- the ledger kept for a purpose (cash, sales, purchase, vat…)
create function public.system_ledger(c uuid, key text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.ledgers where company_id = c and system_key = key;
$$;
grant execute on function public.system_ledger(uuid, text) to authenticated;
commit;
