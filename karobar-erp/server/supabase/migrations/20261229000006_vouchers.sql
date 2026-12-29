begin;
-- Phase 2 · 0006 · The books: vouchers, their Dr/Cr entries and stock moves, posted only through post_voucher().
-- One posting function for every kind of voucher, so the rules live in one place:
--   Dr = Cr, the ledgers and items belong to the company, the person's role may post it, numbering without gaps or
--   repeats, a resend from a phone (same client_id) never saves twice, and stock never goes below zero unless allowed.
-- Balances and stock on hand are views over these tables, so they're always what the vouchers say.

create table public.voucher_types (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  base        text not null check (base in ('sales', 'purchase', 'receipt', 'payment', 'contra', 'journal', 'credit_note', 'debit_note',
                                            'delivery_note', 'receipt_note', 'stock_journal', 'physical_stock', 'sales_order', 'purchase_order')),
  name        text not null,
  prefix      text not null,
  next_no     integer not null default 1 check (next_no > 0),
  system      boolean not null default false,
  unique (company_id, name),
  unique (company_id, prefix)
);
create unique index voucher_types_system_base on public.voucher_types (company_id, base) where system;

create table public.vouchers (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id) on delete cascade,
  vtype_id         uuid not null references public.voucher_types(id) on delete restrict,
  base             text not null,
  no               text not null,
  date             date not null,
  party_ledger_id  uuid references public.ledgers(id) on delete restrict,
  narration        text not null default '',
  ref              text not null default '',
  cancelled        boolean not null default false,
  cancel_note      text not null default '',
  source           text not null default 'books' check (source in ('books', 'sales', 'purchase', 'field', 'import')),
  source_id        uuid,                                    -- the sales or purchase document it came from
  client_id        uuid,                                    -- made on the device: a resend finds the first save
  created_by       uuid default auth.uid() references auth.users(id),
  created_at       timestamptz not null default now(),
  unique (company_id, vtype_id, no),
  unique (company_id, client_id)
);
create index vouchers_date on public.vouchers (company_id, date);
create index vouchers_party on public.vouchers (party_ledger_id);
create index vouchers_source on public.vouchers (source_id);

create table public.entries (
  id          bigint generated always as identity primary key,
  voucher_id  uuid not null references public.vouchers(id) on delete cascade,
  company_id  uuid not null references public.companies(id) on delete cascade,
  ledger_id   uuid not null references public.ledgers(id) on delete restrict,
  amount      bigint not null check (amount <> 0),          -- paisa, Dr + / Cr −
  role        text not null default 'line',                -- party, items, vat, round_off, line
  line        smallint not null default 0
);
create index entries_voucher on public.entries (voucher_id);
create index entries_ledger on public.entries (ledger_id);

create table public.stock_moves (
  id          bigint generated always as identity primary key,
  voucher_id  uuid not null references public.vouchers(id) on delete cascade,
  company_id  uuid not null references public.companies(id) on delete cascade,
  item_id     uuid not null references public.stock_items(id) on delete restrict,
  godown_id   uuid not null references public.godowns(id) on delete restrict,
  qty         bigint not null check (qty <> 0),             -- thousandths, in + / out −
  rate        bigint not null default 0,                   -- paisa per unit
  amount      bigint not null default 0,                   -- paisa
  line        smallint not null default 0
);
create index stock_moves_voucher on public.stock_moves (voucher_id);
create index stock_moves_item on public.stock_moves (item_id, godown_id);

alter table public.voucher_types enable row level security;
alter table public.vouchers enable row level security;
alter table public.entries enable row level security;
alter table public.stock_moves enable row level security;
create policy "members read" on public.voucher_types for select to authenticated using ((select public.is_member(company_id)));
create policy "owner and accountant edit types" on public.voucher_types for update to authenticated
  using ((select public.has_role(company_id, '{owner,accountant}'))) with check ((select public.has_role(company_id, '{owner,accountant}')));
create policy "members read" on public.vouchers for select to authenticated using ((select public.is_member(company_id)));
create policy "members read" on public.entries for select to authenticated using ((select public.is_member(company_id)));
create policy "members read" on public.stock_moves for select to authenticated using ((select public.is_member(company_id)));
-- no insert / update / delete on vouchers, entries or moves: only post_voucher() and cancel_voucher() write them

-- ---------- default voucher types ----------
create function public.seed_voucher_types(c uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.voucher_types (company_id, base, name, prefix, system) values
    (c, 'sales', 'Sales', 'SI', true), (c, 'purchase', 'Purchase', 'PI', true), (c, 'receipt', 'Receipt', 'RV', true),
    (c, 'payment', 'Payment', 'PV', true), (c, 'contra', 'Contra', 'CV', true), (c, 'journal', 'Journal', 'JV', true),
    (c, 'credit_note', 'Credit Note', 'CN', true), (c, 'debit_note', 'Debit Note', 'DN', true),
    (c, 'delivery_note', 'Delivery Note', 'DLN', true), (c, 'receipt_note', 'Receipt Note', 'GRN', true),
    (c, 'stock_journal', 'Stock Journal', 'SJ', true), (c, 'physical_stock', 'Physical Stock', 'PS', true),
    (c, 'sales_order', 'Sales Order', 'SO', true), (c, 'purchase_order', 'Purchase Order', 'PO', true)
  on conflict do nothing;
$$;
revoke execute on function public.seed_voucher_types(uuid) from public, anon, authenticated;
create or replace function public.seed_new_company() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.seed_company_masters(new.id); perform public.seed_voucher_types(new.id); return new; end $$;
select public.seed_voucher_types(id) from public.companies;

-- ---------- what each role may post ----------
create function public.may_post(c uuid, base text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when public.has_role(c, '{owner,accountant}') then true
    when public.has_role(c, '{billing}') then base in ('sales', 'receipt', 'credit_note', 'delivery_note', 'sales_order')
    when public.has_role(c, '{supervisor}') then base in ('sales_order', 'purchase_order', 'delivery_note', 'receipt_note', 'stock_journal', 'receipt', 'payment')  -- receipt and payment: field handovers
    when public.has_role(c, '{store}') then base in ('delivery_note', 'receipt_note', 'stock_journal', 'physical_stock')
    when public.has_role(c, '{salesman}') then base in ('sales_order', 'receipt')
    else false end;
$$;
revoke execute on function public.may_post(uuid, text) from public, anon;
grant execute on function public.may_post(uuid, text) to authenticated;

-- ---------- posting ----------
-- p: { company, base, vtype_id?, date, party_ledger_id?, narration?, ref?, source?, source_id?, client_id?, allow_negative?,
--      entries: [{ ledger_id, amount, role? }], moves: [{ item_id, godown_id, qty, rate?, amount? }] }
create function public.post_voucher(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c uuid := (p->>'company')::uuid;
  b text := p->>'base';
  vt public.voucher_types;
  vid uuid; num text; total bigint; e jsonb; m jsonb; k int := 0; short record;
begin
  if c is null or b is null then raise exception 'company and base are needed'; end if;
  if not public.may_post(c, b) then raise exception 'Your role can''t post a % voucher', replace(b, '_', ' '); end if;
  -- a resend of something already saved: give back the first one
  if p ? 'client_id' then
    select id into vid from public.vouchers where company_id = c and client_id = (p->>'client_id')::uuid;
    if vid is not null then return vid; end if;
  end if;
  -- the voucher type: the one asked for (same base), else the company's standard one; numbered under a row lock
  select * into vt from public.voucher_types
    where company_id = c and base = b and (case when p ? 'vtype_id' then id = (p->>'vtype_id')::uuid else system end)
    for update;
  if vt.id is null then raise exception 'No % voucher type in this company', b; end if;
  num := vt.prefix || '-' || lpad(vt.next_no::text, 4, '0');
  update public.voucher_types set next_no = next_no + 1 where id = vt.id;

  if p->>'date' is null then raise exception 'Give the voucher a date'; end if;
  select coalesce(sum((x->>'amount')::bigint), 0) into total from jsonb_array_elements(coalesce(p->'entries', '[]')) x;
  if total <> 0 then raise exception 'Debit and credit don''t match: off by Rs %', round(total / 100.0, 2); end if;
  if b in ('sales_order', 'purchase_order') and jsonb_array_length(coalesce(p->'entries', '[]')) > 0 then
    raise exception 'An order doesn''t post to ledgers';
  end if;

  insert into public.vouchers (company_id, vtype_id, base, no, date, party_ledger_id, narration, ref, source, source_id, client_id)
  values (c, vt.id, b, num, (p->>'date')::date, (p->>'party_ledger_id')::uuid, coalesce(p->>'narration', ''), coalesce(p->>'ref', ''),
          coalesce(p->>'source', 'books'), (p->>'source_id')::uuid, (p->>'client_id')::uuid)
  returning id into vid;

  for e in select * from jsonb_array_elements(coalesce(p->'entries', '[]')) loop
    if not exists (select 1 from public.ledgers l where l.id = (e->>'ledger_id')::uuid and l.company_id = c) then
      raise exception 'A ledger on this voucher isn''t in this company';
    end if;
    if (e->>'amount')::bigint <> 0 then
      insert into public.entries (voucher_id, company_id, ledger_id, amount, role, line)
      values (vid, c, (e->>'ledger_id')::uuid, (e->>'amount')::bigint, coalesce(e->>'role', 'line'), k);
    end if;
    k := k + 1;
  end loop;

  k := 0;
  for m in select * from jsonb_array_elements(coalesce(p->'moves', '[]')) loop
    if not exists (select 1 from public.stock_items i where i.id = (m->>'item_id')::uuid and i.company_id = c) then
      raise exception 'An item on this voucher isn''t in this company';
    end if;
    if not exists (select 1 from public.godowns g where g.id = (m->>'godown_id')::uuid and g.company_id = c) then
      raise exception 'A godown on this voucher isn''t in this company';
    end if;
    insert into public.stock_moves (voucher_id, company_id, item_id, godown_id, qty, rate, amount, line)
    values (vid, c, (m->>'item_id')::uuid, (m->>'godown_id')::uuid, (m->>'qty')::bigint,
            coalesce((m->>'rate')::bigint, 0), coalesce((m->>'amount')::bigint, 0), k);
    k := k + 1;
  end loop;

  -- stock can't go below zero in a godown (unless the caller says so, e.g. a correction)
  if not coalesce((p->>'allow_negative')::boolean, false) then
    select i.part_no, i.description, s.qty into short
    from public.stock_on_hand s join public.stock_items i on i.id = s.item_id
    where s.company_id = c and s.qty < 0 and (s.item_id, s.godown_id) in (select item_id, godown_id from public.stock_moves where voucher_id = vid)
    limit 1;
    if found then raise exception 'Not enough stock of % %: this would leave %', short.part_no, short.description, round(short.qty / 1000.0, 3); end if;
  end if;
  return vid;
end $$;
revoke execute on function public.post_voucher(jsonb) from public, anon;
grant execute on function public.post_voucher(jsonb) to authenticated;

-- cancel keeps the voucher and its number (like Tally) but it stops counting
create function public.cancel_voucher(v uuid, note text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare r public.vouchers;
begin
  select * into r from public.vouchers where id = v for update;
  if r.id is null then raise exception 'Voucher not found'; end if;
  if not public.has_role(r.company_id, '{owner,accountant}') then raise exception 'Only the owner or accountant can cancel a voucher'; end if;
  if r.cancelled then return; end if;
  update public.vouchers set cancelled = true, cancel_note = coalesce(note, '') where id = v;
end $$;
revoke execute on function public.cancel_voucher(uuid, text) from public, anon;
grant execute on function public.cancel_voucher(uuid, text) to authenticated;

-- ---------- balances and stock, always from the vouchers ----------
create view public.ledger_balances with (security_invoker = true) as
  select l.company_id, l.id as ledger_id, l.name, l.group_id, l.kind,
         l.opening + coalesce((select sum(e.amount) from public.entries e join public.vouchers v on v.id = e.voucher_id
                               where e.ledger_id = l.id and not v.cancelled), 0) as balance
  from public.ledgers l;

create view public.stock_on_hand with (security_invoker = true) as
  select i.company_id, i.id as item_id, g.id as godown_id,
         (case when g.id = coalesce(i.opening_godown_id, (select id from public.godowns m where m.company_id = i.company_id and m.is_main)) then i.opening_qty else 0 end)
         + coalesce((select sum(sm.qty) from public.stock_moves sm join public.vouchers v on v.id = sm.voucher_id
                     where sm.item_id = i.id and sm.godown_id = g.id and not v.cancelled), 0) as qty
  from public.stock_items i join public.godowns g on g.company_id = i.company_id;
commit;
