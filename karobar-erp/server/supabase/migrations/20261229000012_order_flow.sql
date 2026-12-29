begin;
-- Phase 2 · 0012 · The whole sales order flow in the database, the same rules as the app's Sales board:
--   · the owner's route (Settings › Order route): approval, pack and invoice steps, each for a role or one named person,
--     an approval can be "only when over limits" (discount above the owner's limit, or the customer's credit limit crossed)
--   · the person entering an order doesn't ask themselves: their own approval steps at the start are passed
--   · an owner approval after packing is passed when the owner already approved the order
--   · the supervisor can send an order straight on (store / billing) or ask the owner; he can't pass the owner's limits
--   · packing makes the delivery challan (DC) and takes the stock out; a store keeper's packing waits for the supervisor
--     (who can ask the owner) before stock leaves; the same for a store keeper's sales return
--   · quantities can be changed at a step that allows it, each change noted with who set the old figure
--   · the owner can move an order to another step (never back before packing once stock has left)
--   · billing invoices the challan (Sales voucher); a return makes a credit note, good parts go back into stock
--   · notifications go to whoever's turn it is, and to the person who entered the order
-- Money in paisa, quantities in thousandths. Every function checks the caller's role; nothing writes these tables directly.
-- This replaces the simpler order functions from 0007 (record_receipt and open_invoices stay).

drop function if exists public.save_sales_doc(jsonb);
drop function if exists public.quote_to_order(uuid);
drop function if exists public.review_sales_doc(uuid, boolean, text);
drop function if exists public.pack_sales_order(uuid, jsonb);
drop function if exists public.raise_invoice(uuid);
drop function if exists public.sales_return(uuid, jsonb, text);
drop function if exists public.build_review_steps(uuid);

-- ---------- tables ----------
alter table public.sales_docs drop constraint if exists sales_docs_status_check;
alter table public.sales_docs drop constraint if exists sales_docs_kind_check;
alter table public.sales_docs add constraint sales_docs_kind_check check (kind in ('QT', 'SO', 'DC', 'INV', 'SR'));
alter table public.sales_docs alter column status set default 'Open';
alter table public.sales_docs
  add column if not exists route      jsonb,                                -- the route the order started on
  add column if not exists step       integer,                              -- where it is on that route (null = closed)
  add column if not exists ask_owner  boolean not null default false,       -- the supervisor asked the owner
  add column if not exists trail      jsonb not null default '[]'::jsonb,   -- [{ step, by, role, at, action, note }]
  add column if not exists changes    jsonb not null default '[]'::jsonb,   -- qty changes
  add column if not exists so_id      uuid references public.sales_docs(id) on delete set null,
  add column if not exists pack_req   uuid,
  add column if not exists vehicle    text not null default '',
  add column if not exists driver     text not null default '',
  add column if not exists valid_till date,
  add column if not exists direct     boolean not null default false,       -- counter sale: invoice without an order
  add column if not exists entered_by text not null default '',
  add column if not exists req_no     text not null default '';
alter table public.sales_lines add column if not exists restock boolean not null default true;
drop table if exists public.doc_approvals;

alter table public.company_settings
  add column if not exists notify_on jsonb not null default '{"step":true,"rejected":true,"qty":true,"invoiced":true}'::jsonb;

create table if not exists public.stock_requests (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  no          text not null,
  kind        text not null check (kind in ('out', 'back')),
  doc_id      uuid references public.sales_docs(id) on delete cascade,      -- the order being packed (out)
  invoice_id  uuid references public.sales_docs(id) on delete cascade,      -- the invoice goods come back on (back)
  party_ledger_id uuid references public.ledgers(id),
  godown_id   uuid references public.godowns(id),
  lines       jsonb not null default '[]'::jsonb,                           -- [{ item_id, qty, restock }]
  extra       jsonb not null default '{}'::jsonb,                           -- vehicle, driver
  reason      text not null default '',
  by_user     uuid default auth.uid() references auth.users(id),
  by_name     text not null default '',
  by_role     text not null default '',
  step_role   text not null default '',
  at          timestamptz not null default now(),
  status      text not null default 'Pending Supervisor' check (status in ('Pending Supervisor', 'Pending Owner', 'Approved', 'Rejected')),
  log         jsonb not null default '[]'::jsonb,
  result      text not null default '',
  unique (company_id, no)
);

create table if not exists public.notifications (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references public.companies(id) on delete cascade,
  to_user     uuid not null references auth.users(id) on delete cascade,
  event       text not null,
  text        text not null,
  doc_id      uuid references public.sales_docs(id) on delete set null,
  at          timestamptz not null default now(),
  read        boolean not null default false
);
create index if not exists notifications_to on public.notifications (to_user, read);

alter table public.stock_requests enable row level security;
alter table public.notifications enable row level security;
drop policy if exists "staff read" on public.stock_requests;
create policy "staff read" on public.stock_requests for select to authenticated
  using ((select public.has_role(company_id, '{owner,supervisor,store,billing,accountant}')));
drop policy if exists "mine" on public.notifications;
create policy "mine" on public.notifications for select to authenticated using (to_user = (select auth.uid()));

-- a salesman sees what he entered and everything done on his customers' orders (challans, invoices, returns)
drop policy if exists "members read" on public.sales_docs;
create policy "members read" on public.sales_docs for select to authenticated
  using ((select public.is_member(company_id)) and (not (select public.has_role(company_id, '{salesman}'))
         or created_by = (select auth.uid()) or salesman_id in (select id from public.salesmen where user_id = (select auth.uid()))));

-- the Sales board refreshes when anything here changes
do $$ begin
  begin alter publication supabase_realtime add table public.sales_docs; exception when others then null; end;
  begin alter publication supabase_realtime add table public.stock_requests; exception when others then null; end;
  begin alter publication supabase_realtime add table public.notifications; exception when others then null; end;
end $$;

-- ---------- who is acting ----------
create or replace function public.role_title(c uuid) returns text language sql stable security definer set search_path = '' as $$
  select initcap(public.my_role(c));
$$;
create or replace function public.me_name() returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(split_part(replace(email, '@staff.easterngroupholdings.com', ''), '@', 1), ''), 'someone') from auth.users where id = auth.uid();
$$;
create or replace function public.users_with_role(c uuid, r text) returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(user_id), '{}') from public.company_members where company_id = c and role = lower(r);
$$;
revoke execute on function public.role_title(uuid) from public, anon;
revoke execute on function public.me_name() from public, anon;
revoke execute on function public.users_with_role(uuid, text) from public, anon, authenticated;
grant execute on function public.role_title(uuid) to authenticated;
grant execute on function public.me_name() to authenticated;

create or replace function public.now_label() returns text language sql stable as $$
  select to_char(now() at time zone 'Asia/Kathmandu', 'YYYY-MM-DD HH24:MI');
$$;

-- ---------- posting from the order flow ----------
-- The flow functions check who may do each step themselves (a supervisor approving a store keeper's return posts the
-- credit note, a salesman's counter sale posts a sales voucher). They post through this copy of post_voucher, which
-- leaves out the role check; post_voucher itself, called from the app, still checks the role.
create or replace function public.post_voucher_internal(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c uuid := (p->>'company')::uuid;
  b text := p->>'base';
  vt public.voucher_types;
  vid uuid; num text; total bigint; e jsonb; m jsonb; k int := 0; short record;
begin
  if c is null or b is null then raise exception 'company and base are needed'; end if;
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
revoke execute on function public.post_voucher_internal(jsonb) from public, anon, authenticated;

-- ---------- small helpers ----------
create or replace function public.sales_stamp(d uuid, step_role text, act text, note_text text default '') returns void
language sql security definer set search_path = '' as $$
  update public.sales_docs set trail = trail || jsonb_build_array(jsonb_build_object(
    'step', step_role, 'by', public.me_name(), 'role', public.role_title(company_id), 'at', public.now_label(), 'action', act, 'note', coalesce(note_text, '')))
  where id = d;
$$;
create or replace function public.sales_system_stamp(d uuid, step_role text, act text, note_text text) returns void
language sql security definer set search_path = '' as $$
  update public.sales_docs set trail = trail || jsonb_build_array(jsonb_build_object('step', step_role, 'by', 'System', 'at', public.now_label(), 'action', act, 'note', note_text))
  where id = d;
$$;

create or replace function public.notify(c uuid, users uuid[], event text, msg text, d uuid default null) returns void
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
begin
  if not coalesce((select (notify_on->>event)::boolean from public.company_settings where company_id = c), true) then return; end if;
  insert into public.notifications (company_id, to_user, event, text, doc_id)
  select distinct c, u, event, msg, d from unnest(users) u where u is not null and u is distinct from auth.uid();
end $$;

-- the person who entered the order: its salesman's login, else whoever saved it
create or replace function public.entered_user(d public.sales_docs) returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((select user_id from public.salesmen where id = d.salesman_id), d.created_by);
$$;

create or replace function public.party_name(l uuid) returns text language sql stable security definer set search_path = '' as $$
  select name from public.ledgers where id = l;
$$;

create or replace function public.fmt_rs(p bigint) returns text language sql immutable as $$
  select 'Rs ' || to_char(round(p / 100.0), 'FM99,99,99,99,990');
$$;
create or replace function public.fmt_qty(q bigint) returns text language sql immutable as $$
  select trim(trailing '.' from trim(trailing '0' from to_char(q / 1000.0, 'FM999999990.000')));
$$;

-- the step's title the way the board says it: "Store packs", "Owner approves"
create or replace function public.step_title(st jsonb) returns text language sql immutable as $$
  select st->>'role' || case st->>'kind' when 'pack' then ' packs' when 'bill' then ' invoices' else ' approves' end;
$$;
create or replace function public.step_status(st jsonb) returns text language sql immutable as $$
  select case st->>'kind' when 'pack' then 'To Pick' when 'bill' then 'To Bill' else 'Pending ' || (st->>'role') end;
$$;
create or replace function public.step_who(st jsonb) returns text language sql immutable as $$
  select st->>'role';
$$;

-- the owner can act on any step; others on their role's step (only theirs when a person is named);
-- the supervisor has the owner's rights on approval steps, except on an order he sent to the owner
create or replace function public.can_act_step(c uuid, st jsonb, ask_owner boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select st is not null and (public.role_title(c) = 'Owner'
    or (public.role_title(c) = st->>'role' and coalesce(st->>'userId', '') in ('', auth.uid()::text))
    or (public.role_title(c) = 'Supervisor' and st->>'kind' = 'review' and st->>'role' = 'Owner' and not ask_owner));
$$;

-- what makes an order need the owner: a discount above the limit, or the customer's credit limit crossed
create or replace function public.needs_owner(d uuid) returns text[]
language plpgsql stable security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; lim numeric; maxd numeric; bal bigint; cl bigint; out text[] := '{}';
begin
  select * into doc from public.sales_docs where id = d;
  select discount_limit into lim from public.company_settings where company_id = doc.company_id;
  select coalesce(max(discount_pct), 0) into maxd from public.sales_lines where doc_id = d;
  if maxd > lim then out := out || format('Discount %s%% is above the %s%% limit', trim(trailing '.' from trim(trailing '0' from maxd::text)), trim(trailing '.' from trim(trailing '0' from lim::text))); end if;
  select credit_limit into cl from public.ledgers where id = doc.party_ledger_id;
  if cl > 0 then
    select coalesce(balance, 0) into bal from public.ledger_balances where ledger_id = doc.party_ledger_id;
    if coalesce(bal, 0) + doc.total > cl then
      out := out || format('Credit limit crossed: balance after order %sk vs limit %sk', round((coalesce(bal, 0) + doc.total) / 100000.0), round(cl / 100000.0));
    end if;
  end if;
  return out;
end $$;

create or replace function public.owner_approved(d uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sales_docs, jsonb_array_elements(trail) a
                 where id = d and a->>'action' = 'Approved' and (a->>'step' = 'Owner' or a->>'role' = 'Owner'));
$$;

-- totals again from the lines (no rounding to the rupee: the board shows paisa)
create or replace function public.sales_doc_totals(d uuid) returns void
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare s bigint; net bigint; v bigint;
begin
  update public.sales_lines set amount = round(qty * rate / 1000.0 * (1 - discount_pct / 100)) where doc_id = d;
  select coalesce(sum(round(qty * rate / 1000.0)), 0), coalesce(sum(amount), 0), coalesce(sum(round(amount * vat_rate / 100)), 0)
    into s, net, v from public.sales_lines where doc_id = d;
  update public.sales_docs set subtotal = s, discount = s - net, vat = v, round_off = 0, total = net + v where id = d;
end $$;

create or replace function public.sales_no(c uuid, k text) returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(c::text || ':sales:' || k));
  if k in ('SA') then
    select coalesce(max(nullif(regexp_replace(no, '\D', '', 'g'), '')::int), 0) + 1 into n from public.stock_requests where company_id = c;
  else
    select coalesce(max(nullif(regexp_replace(no, '\D', '', 'g'), '')::int), 0) + 1 into n from public.sales_docs where company_id = c and kind = k;
  end if;
  return k || '-' || lpad(n::text, 4, '0');
end $$;

-- move an order to step i, passing "only when over limits" steps when it's within them,
-- and owner approvals when the owner already approved it; tells whoever's turn it is
create or replace function public.go_step(d uuid, i int) returns void
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; r jsonb; n int; st jsonb; flagged boolean; who uuid[]; verb text;
begin
  select * into doc from public.sales_docs where id = d;
  r := doc.route; n := jsonb_array_length(r);
  loop
    exit when i >= n - 1;
    st := r->i;
    flagged := st->>'when' = 'flagged' and cardinality(public.needs_owner(d)) = 0;
    exit when not (flagged or (st->>'kind' = 'review' and st->>'role' = 'Owner' and public.owner_approved(d)));
    perform public.sales_system_stamp(d, st->>'role', 'Skipped', case when flagged then 'Within credit limit and discount' else 'Already approved by the owner' end);
    i := i + 1;
  end loop;
  st := r->i;
  update public.sales_docs set step = i, status = public.step_status(st) where id = d;
  who := case when coalesce(st->>'userId', '') <> '' then array[(st->>'userId')::uuid] else public.users_with_role(doc.company_id, st->>'role') end;
  verb := case st->>'kind' when 'pack' then 'pack' when 'bill' then 'invoice' else 'approve' end;
  select * into doc from public.sales_docs where id = d;
  perform public.notify(doc.company_id, who, 'step', format('%s for %s is waiting for you to %s — %s', doc.no, public.party_name(doc.party_ledger_id), verb, public.fmt_rs(doc.total)), d);
end $$;

-- the approval steps at the start of the route that are the enterer's own are approved as they enter it
create or replace function public.pass_own_approvals(d uuid) returns void
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; st jsonb; me text;
begin
  loop
    select * into doc from public.sales_docs where id = d;
    exit when doc.step is null;
    st := doc.route->doc.step; me := public.role_title(doc.company_id);
    exit when st->>'kind' <> 'review' or not (me = 'Owner' or st->>'role' = me);
    perform public.sales_stamp(d, st->>'role', 'Approved', case when me = 'Owner' and st->>'role' <> 'Owner' then 'entered by the owner' else 'entered by ' || lower(me) end);
    exit when doc.step >= jsonb_array_length(doc.route) - 1;
    perform public.go_step(d, doc.step + 1);
  end loop;
end $$;

-- qty edits at a step: qty = { item_id: new qty (thousandths) }; returns how many changed
create or replace function public.apply_qty(d uuid, qty jsonb, step_role text) returns int
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; l public.sales_lines; nq bigint; n int := 0; code text; prev jsonb; dec int;
begin
  if qty is null or qty = '{}'::jsonb then return 0; end if;
  select * into doc from public.sales_docs where id = d;
  for l in select * from public.sales_lines where doc_id = d order by line loop
    continue when not qty ? l.item_id::text or coalesce(qty->>l.item_id::text, '') = '';
    nq := (qty->>l.item_id::text)::bigint;
    select coalesce(nullif(i.part_no, ''), i.description), u.decimals into code, dec from public.stock_items i join public.units u on u.id = i.unit_id where i.id = l.item_id;
    if nq < 0 then raise exception '%: enter a quantity of 0 or more', code; end if;
    if nq % (10 ^ (3 - dec))::bigint <> 0 then raise exception '%: % whole numbers only', code, case when dec = 0 then 'this unit takes' else 'too many decimals,' end; end if;
    continue when nq = l.qty;
    select x.v into prev from jsonb_array_elements(doc.changes) with ordinality x(v, k) where x.v->>'item_id' = l.item_id::text order by x.k desc limit 1;
    doc.changes := doc.changes || jsonb_build_array(jsonb_build_object('item_id', l.item_id, 'code', code, 'from', l.qty, 'to', nq, 'by', public.me_name(),
      'role', public.role_title(doc.company_id), 'step', step_role, 'at', public.now_label(), 'enteredBy', doc.entered_by,
      'fromBy', case when prev is null then '' else (prev->>'by') || ' (' || (prev->>'role') || ')' end));
    perform public.notify(doc.company_id, array[public.entered_user(doc)], 'qty', format('%s: %s qty changed %s → %s by %s (%s)', doc.no, code, public.fmt_qty(l.qty), public.fmt_qty(nq), public.me_name(), public.role_title(doc.company_id)), d);
    perform public.sales_stamp(d, step_role, 'Changed qty', format('%s %s → %s', code, public.fmt_qty(l.qty), public.fmt_qty(nq)));
    if nq = 0 then delete from public.sales_lines where id = l.id; else update public.sales_lines set qty = nq where id = l.id; end if;
    n := n + 1;
  end loop;
  if n > 0 then
    if not exists (select 1 from public.sales_lines where doc_id = d) then raise exception 'That would leave the order empty — reject it instead'; end if;
    update public.sales_docs set changes = doc.changes where id = d;
    perform public.sales_doc_totals(d);
  end if;
  return n;
end $$;

-- can it be packed: the owner's limits, and the stock in the godown
create or replace function public.check_pack(d uuid, role text, lines jsonb default null) returns void
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; why text[]; short text;
begin
  select * into doc from public.sales_docs where id = d;
  why := public.needs_owner(d);
  if cardinality(why) > 0 and role <> 'Owner' and not exists (select 1 from jsonb_array_elements(doc.trail) a where a->>'step' = 'Owner' and a->>'action' = 'Approved') then
    raise exception '% — the owner has to approve this order before it is packed', why[1];
  end if;
  select string_agg(coalesce(nullif(i.part_no, ''), i.description), ', ') into short
  from public.sales_lines l join public.stock_items i on i.id = l.item_id
  where l.doc_id = d and coalesce((select sum(qty) from public.stock_on_hand s where s.item_id = l.item_id and s.godown_id = doc.godown_id), 0) < l.qty;
  if short is not null then
    raise exception 'Not enough stock in % for % — lower the quantity or ask the owner', (select name from public.godowns where id = doc.godown_id), short;
  end if;
end $$;

-- the challan: a DC copy of the order and a Delivery Note voucher that takes the stock out; returns the DC no.
create or replace function public.do_pack(d uuid, extra jsonb default '{}') returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; dc uuid; no text; v uuid;
begin
  select * into doc from public.sales_docs where id = d;
  no := public.sales_no(doc.company_id, 'DC');
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, status, from_doc_id, so_id, note, vehicle, driver, entered_by, created_by)
  values (doc.company_id, 'DC', no, current_date, doc.party_ledger_id, doc.salesman_id, doc.godown_id, 'Not invoiced', d, d, '',
          coalesce(extra->>'vehicle', ''), coalesce(extra->>'driver', ''), doc.entered_by, doc.created_by)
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

-- the invoice for a challan: an INV copy and a Sales voucher (ledgers only; the stock left with the challan)
create or replace function public.do_invoice(dc uuid) returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare c public.sales_docs; inv uuid; i public.sales_docs; no text; v uuid;
begin
  select * into c from public.sales_docs where id = dc for update;
  no := public.sales_no(c.company_id, 'INV');
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, status, from_doc_id, so_id, note, entered_by, created_by)
  values (c.company_id, 'INV', no, current_date, c.party_ledger_id, c.salesman_id, c.godown_id, 'Invoiced', dc, c.so_id, '', c.entered_by, c.created_by)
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
  return no;
end $$;

-- ---------- master lookups the app needs (made on first use) ----------
create or replace function public.ensure_godown(c uuid, gname text) returns uuid
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare g uuid;
begin
  if not public.is_member(c) then raise exception 'Not your company'; end if;
  if coalesce(trim(gname), '') = '' then return (select id from public.godowns where company_id = c and is_main); end if;
  select id into g from public.godowns where company_id = c and lower(name) = lower(trim(gname));
  if g is null then insert into public.godowns (company_id, name) values (c, trim(gname)) returning id into g; end if;
  return g;
end $$;
create or replace function public.ensure_salesman(c uuid, sname text, phone text default '') returns uuid
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare s uuid;
begin
  if not public.is_member(c) then raise exception 'Not your company'; end if;
  if coalesce(trim(sname), '') = '' then return null; end if;
  select id into s from public.salesmen where company_id = c and lower(name) = lower(trim(sname));
  if s is null then insert into public.salesmen (company_id, name, phone) values (c, trim(sname), coalesce(phone, '')) returning id into s; end if;
  return s;
end $$;

-- ---------- the order route ----------
create or replace function public.save_order_route(c uuid, route jsonb) returns void
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare st jsonb; n int := jsonb_array_length(coalesce(route, '[]'));
begin
  if public.role_title(c) <> 'Owner' then raise exception 'Only the owner can change the approval route'; end if;
  if n = 0 then raise exception 'Add at least the pack and invoice steps'; end if;
  if (select count(*) from jsonb_array_elements(route) x where x->>'kind' = 'pack') <> 1 then raise exception 'The route needs exactly one pack step (that is where the challan is made and stock leaves the godown)'; end if;
  if (select count(*) from jsonb_array_elements(route) x where x->>'kind' = 'bill') <> 1 then raise exception 'The route needs exactly one invoice step'; end if;
  if route->(n - 1)->>'kind' <> 'bill' then raise exception 'Invoicing has to be the last step'; end if;
  for st in select * from jsonb_array_elements(route) loop
    if st->>'role' not in ('Supervisor', 'Owner', 'Store', 'Billing', 'Accountant') then raise exception 'Choose who each step goes to'; end if;
    if st->>'kind' = 'pack' and st->>'role' not in ('Store', 'Owner') then raise exception 'Packing goes to the store (or the owner)'; end if;
    if st->>'kind' = 'bill' and st->>'role' not in ('Billing', 'Owner', 'Accountant') then raise exception 'Invoicing goes to billing, accounts or the owner'; end if;
  end loop;
  update public.company_settings set order_route = route, updated_at = now() where company_id = c;
end $$;

-- owner's settings for the flow: discount limit, notifications
create or replace function public.save_sales_settings(c uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
begin
  if public.role_title(c) <> 'Owner' then raise exception 'Only the owner changes these settings'; end if;
  update public.company_settings set
    discount_limit = coalesce((p->>'discount_limit')::numeric, discount_limit),
    vat_rate = coalesce((p->>'vat_rate')::numeric, vat_rate),
    notify_on = coalesce(p->'notify_on', notify_on), updated_at = now()
  where company_id = c;
end $$;

-- ---------- save a quote, an order, or a counter sale ----------
-- p: { company, kind: QT|SO|INV, id?, party_ledger_id, salesman_id?, godown_id?, note?, valid_till?, client_id?,
--      lines: [{ item_id, qty, rate, discount_pct?, vat_rate? }] }  → { id, no, message }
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
      godown_id = coalesce((p->>'godown_id')::uuid, godown_id), note = coalesce(p->>'note', note), valid_till = (p->>'valid_till')::date
    where id = d;
    delete from public.sales_lines where doc_id = d;
  else
    insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, note, valid_till, client_id, entered_by, status)
    values (c, k, 'NEW', current_date, (p->>'party_ledger_id')::uuid, (p->>'salesman_id')::uuid,
            coalesce((p->>'godown_id')::uuid, (select id from public.godowns where company_id = c and is_main)), coalesce(p->>'note', ''),
            (p->>'valid_till')::date, (p->>'client_id')::uuid,
            coalesce((select name from public.salesmen where id = (p->>'salesman_id')::uuid), public.me_name()),
            case k when 'QT' then 'Open' when 'INV' then 'Invoiced' else 'Draft' end)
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
    return jsonb_build_object('id', d, 'no', doc.no, 'message', format('Sales invoice %s raised; stock issued from %s', doc.no, (select name from public.godowns where id = doc.godown_id)));
  end if;

  if k = 'QT' then return jsonb_build_object('id', d, 'no', doc.no, 'message', 'Quotation ' || doc.no || ' created'); end if;

  update public.sales_docs set route = (select order_route from public.company_settings where company_id = c) where id = d;
  perform public.go_step(d, 0);
  perform public.pass_own_approvals(d);
  select * into doc from public.sales_docs where id = d;
  msg := case when jsonb_array_length(doc.trail) > 0 then format('Sales order %s created and approved; now: %s', doc.no, doc.status) else 'Sales order ' || doc.no || ' created' end;
  return jsonb_build_object('id', d, 'no', doc.no, 'message', msg);
end $$;

create or replace function public.sales_quote_to_order(qt uuid) returns jsonb
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare q public.sales_docs; so uuid; doc public.sales_docs; me text;
begin
  select * into q from public.sales_docs where id = qt and kind = 'QT' for update;
  if q.id is null then raise exception 'Quote not found'; end if;
  me := public.role_title(q.company_id);
  if me not in ('Owner', 'Supervisor', 'Billing', 'Salesman', 'Accountant') then raise exception 'Your role can''t make orders'; end if;
  if q.status = 'Converted' then raise exception '% is already an order', q.no; end if;
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, note, from_doc_id, entered_by, status, route)
  values (q.company_id, 'SO', public.sales_no(q.company_id, 'SO'), current_date, q.party_ledger_id, q.salesman_id, q.godown_id, q.note, q.id,
          public.me_name(), 'Draft', (select order_route from public.company_settings where company_id = q.company_id))
  returning id into so;
  insert into public.sales_lines (doc_id, company_id, line, item_id, qty, rate, discount_pct, vat_rate)
    select so, company_id, line, item_id, qty, rate, discount_pct, vat_rate from public.sales_lines where doc_id = qt;
  update public.sales_docs set status = 'Converted' where id = qt;
  perform public.sales_doc_totals(so);
  perform public.go_step(so, 0);
  perform public.pass_own_approvals(so);
  select * into doc from public.sales_docs where id = so;
  return jsonb_build_object('id', so, 'no', doc.no, 'message', format('%s copied to %s%s', q.no, doc.no,
    case when jsonb_array_length(doc.trail) > 0 then ' and approved; now: ' || doc.status else '' end));
end $$;

-- ---------- act on the order's current step ----------
-- extra: { qty: { item_id: qty }, to: 'owner' (supervisor asks the owner), vehicle, driver }
create or replace function public.sales_approve(d uuid, extra jsonb default '{}') returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare
  doc public.sales_docs; st jsonb; r jsonb; n int; me text; changed int; qnote text; owner_tag text; j int; why text[];
  q uuid; qno text; dc public.sales_docs; no text; k int;
begin
  select * into doc from public.sales_docs where id = d for update;
  if doc.id is null or doc.kind <> 'SO' then raise exception 'Order not found'; end if;
  me := public.role_title(doc.company_id);
  r := doc.route; n := jsonb_array_length(r);
  if doc.step is null then raise exception '% is "%" — nothing to approve', doc.no, doc.status; end if;
  st := r->doc.step;
  if not public.can_act_step(doc.company_id, st, doc.ask_owner) then
    if doc.ask_owner and me = 'Supervisor' then raise exception '% is with the owner — you asked for the owner''s approval', doc.no; end if;
    raise exception '% is waiting for %', doc.no, public.step_who(st);
  end if;
  changed := public.apply_qty(d, extra->'qty', st->>'role');
  qnote := case when changed > 0 then changed || ' qty change' || case when changed > 1 then 's' else '' end else '' end;
  owner_tag := case when me = 'Owner' and st->>'role' <> 'Owner' then ' (by owner)' else '' end;

  if st->>'kind' = 'review' then
    if me = 'Supervisor' then
      if extra->>'to' = 'owner' then -- the supervisor asks the owner
        if st->>'role' = 'Owner' then j := doc.step;
        else select min(x.k - 1) into j from jsonb_array_elements(r) with ordinality x(v, k) where x.k - 1 > doc.step and x.v->>'kind' = 'review' and x.v->>'role' = 'Owner';
        end if;
        if j is null then raise exception 'This order route has no owner step — the owner can add one under Settings › Order route'; end if;
        if st->>'role' <> 'Owner' then perform public.sales_stamp(d, st->>'role', 'Approved', concat_ws(' · ', nullif(qnote, ''), 'asked the owner'));
        else perform public.sales_stamp(d, 'Supervisor', 'Asked owner', qnote); end if;
        update public.sales_docs set ask_owner = true where id = d;
        if j <> doc.step then perform public.go_step(d, j);
        else perform public.notify(doc.company_id, public.users_with_role(doc.company_id, 'Owner'), 'step', format('%s asks you to approve %s for %s', public.me_name(), doc.no, public.party_name(doc.party_ledger_id)), d);
        end if;
        return doc.no || ' sent to the owner for approval';
      end if;
      why := public.needs_owner(d);
      if cardinality(why) > 0 and not public.owner_approved(d) then raise exception '% — this needs the owner: use Ask owner', why[1]; end if;
      j := doc.step + 1; -- where the supervisor's approval sends it: the next step that isn't an owner approval
      while j < n and r->j->>'kind' = 'review' and r->j->>'role' = 'Owner' loop j := j + 1; end loop;
      if j >= n then raise exception 'Nothing comes after this step'; end if;
      perform public.sales_stamp(d, st->>'role', 'Approved', concat_ws(' · ', nullif(qnote, ''), case when st->>'role' = 'Owner' then 'by supervisor' end,
        case when doc.step + 1 < j then 'sent straight to ' || public.step_who(r->j) end));
      for k in doc.step + 1 .. j - 1 loop perform public.sales_system_stamp(d, r->k->>'role', 'Skipped', 'Supervisor sent it on'); end loop;
      perform public.go_step(d, j);
      select * into doc from public.sales_docs where id = d;
      return format('%s approved — sent to %s', doc.no, public.step_who(r->doc.step));
    end if;
    perform public.sales_stamp(d, st->>'role', 'Approved', qnote || owner_tag);
    if me = 'Owner' and st->>'role' = 'Supervisor' then
      perform public.notify(doc.company_id, public.users_with_role(doc.company_id, 'Supervisor'), 'invoiced',
        format('The owner approved %s for %s — it was waiting for you, nothing left to do', doc.no, public.party_name(doc.party_ledger_id)), d);
    end if;
    update public.sales_docs set ask_owner = false where id = d;
    j := doc.step + 1;
    if me = 'Owner' then
      while j < n - 1 and r->j->>'kind' = 'review' and r->j->>'role' = 'Owner' loop
        perform public.sales_system_stamp(d, 'Owner', 'Skipped', 'Owner already approved'); j := j + 1;
      end loop;
    end if;
    perform public.go_step(d, j);
    select * into doc from public.sales_docs where id = d;
    return format('%s approved — now with %s', doc.no, public.step_who(r->doc.step));
  end if;

  if st->>'kind' = 'pack' then -- packing makes the challan; stock leaves the godown here
    perform public.check_pack(d, me);
    if me not in ('Owner', 'Supervisor') then -- store keeper: stock leaves only once the supervisor approves
      if exists (select 1 from public.stock_requests where doc_id = d and status like 'Pending%') then raise exception '% is already packed and waiting for the supervisor', doc.no; end if;
      qno := public.sales_no(doc.company_id, 'SA');
      insert into public.stock_requests (company_id, no, kind, doc_id, party_ledger_id, godown_id, lines, extra, by_name, by_role, step_role)
      values (doc.company_id, qno, 'out', d, doc.party_ledger_id, doc.godown_id,
              (select jsonb_agg(jsonb_build_object('item_id', item_id, 'qty', qty) order by line) from public.sales_lines where doc_id = d),
              jsonb_build_object('vehicle', coalesce(extra->>'vehicle', ''), 'driver', coalesce(extra->>'driver', '')), public.me_name(), me, st->>'role')
      returning id into q;
      update public.sales_docs set pack_req = q where id = d;
      perform public.sales_stamp(d, st->>'role', 'Packed', qno || ' — waiting for the supervisor before stock leaves' || case when changed > 0 then ' · ' || qnote else '' end);
      perform public.notify(doc.company_id, public.users_with_role(doc.company_id, 'Supervisor'), 'step',
        format('%s: %s packed %s for %s — approve the stock out', qno, public.me_name(), doc.no, public.party_name(doc.party_ledger_id)), d);
      return format('%s packed — %s sent to the supervisor; stock leaves when it''s approved', doc.no, qno);
    end if;
    no := public.do_pack(d, extra);
    perform public.sales_stamp(d, st->>'role', 'Picked', 'Challan ' || no || owner_tag);
    perform public.go_step(d, doc.step + 1);
    return format('%s packed — challan %s made, stock issued', doc.no, no);
  end if;

  -- the invoice step
  select * into dc from public.sales_docs where so_id = d and kind = 'DC' and status = 'Not invoiced' order by created_at limit 1;
  if dc.id is null then raise exception '% has no challan yet — it has to be packed first', doc.no; end if;
  perform public.sales_stamp(d, st->>'role', 'Invoiced', trim(owner_tag));
  no := public.do_invoice(dc.id);
  update public.sales_docs set status = 'Invoiced', step = null where id = d;
  perform public.notify(doc.company_id, array[public.entered_user(doc)], 'invoiced', format('%s is invoiced as %s — goods on challan %s', doc.no, no, dc.no), d);
  return format('Sales invoice %s raised from challan %s', no, dc.no);
end $$;

-- change quantities without moving the order on
create or replace function public.sales_save_qty(d uuid, qty jsonb) returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; st jsonb; n int;
begin
  select * into doc from public.sales_docs where id = d for update;
  st := case when doc.step is null then null else doc.route->doc.step end;
  if st is null or not public.can_act_step(doc.company_id, st, doc.ask_owner) or not coalesce((st->>'editQty')::boolean, false) then
    raise exception 'Quantities can only be changed at a step that allows it';
  end if;
  n := public.apply_qty(d, qty, st->>'role');
  if n = 0 then raise exception 'No quantity was changed'; end if;
  return format('%s quantit%s changed on %s', n, case when n > 1 then 'ies' else 'y' end, doc.no);
end $$;

-- the owner moves an order to another step of its route
create or replace function public.sales_send_to(d uuid, dest int, why text default '') returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; r jsonb; pack_at int; packed boolean;
begin
  select * into doc from public.sales_docs where id = d for update;
  if public.role_title(doc.company_id) <> 'Owner' then raise exception 'Only the owner can move an order to another step'; end if;
  if doc.step is null then raise exception '% is closed', doc.no; end if;
  r := doc.route;
  select x.k - 1 into pack_at from jsonb_array_elements(r) with ordinality x(v, k) where x.v->>'kind' = 'pack';
  packed := exists (select 1 from public.sales_docs where so_id = d and kind = 'DC');
  if dest is null or dest < 0 or dest >= jsonb_array_length(r) or dest = doc.step then raise exception 'Choose a different step'; end if;
  if packed and dest <= pack_at then raise exception 'Already packed — stock has left the godown, so it can only go to a step after packing'; end if;
  if not packed and dest > pack_at then raise exception 'Not packed yet — it can’t skip the pack step'; end if;
  perform public.sales_stamp(d, 'Owner', 'Sent to ' || public.step_title(r->dest), trim(coalesce(why, '')));
  update public.sales_docs set step = dest, status = public.step_status(r->dest) where id = d;
  return format('%s sent to %s', doc.no, public.step_who(r->dest));
end $$;

create or replace function public.sales_reject(d uuid, reason text) returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare doc public.sales_docs; st jsonb; me text;
begin
  select * into doc from public.sales_docs where id = d for update;
  if doc.id is null then raise exception 'Not found'; end if;
  me := public.role_title(doc.company_id);
  if coalesce(trim(reason), '') = '' then raise exception 'Say why it is rejected'; end if;
  if doc.kind = 'SO' then
    st := case when doc.step is null then null else doc.route->doc.step end;
    if st is null or not public.can_act_step(doc.company_id, st, doc.ask_owner) then raise exception 'You can''t reject % at this step', doc.no; end if;
    if exists (select 1 from public.sales_docs where so_id = d and kind = 'DC') then raise exception '% is already packed — take the goods back with a sales return instead', doc.no; end if;
  elsif doc.kind = 'QT' then
    if me not in ('Owner', 'Supervisor', 'Billing', 'Salesman', 'Accountant') then raise exception 'Your role can''t reject quotes'; end if;
  else raise exception 'Only quotes and orders are rejected';
  end if;
  perform public.sales_stamp(d, me, 'Rejected', reason);
  update public.sales_docs set status = 'Rejected', note = reason, step = null where id = d;
  if doc.kind = 'SO' then
    perform public.notify(doc.company_id, array[public.entered_user(doc)], 'rejected', format('%s for %s was rejected by %s (%s): %s', doc.no, public.party_name(doc.party_ledger_id), public.me_name(), me, reason), d);
    if me = 'Owner' and st->>'role' = 'Supervisor' then
      perform public.notify(doc.company_id, public.users_with_role(doc.company_id, 'Supervisor'), 'rejected', format('The owner rejected %s — it was waiting for you, nothing left to do', doc.no), d);
    end if;
  end if;
  return doc.no || ' rejected';
end $$;

-- bill a challan directly (the Challans list)
create or replace function public.sales_invoice_challan(dc_id uuid) returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare dc public.sales_docs; so public.sales_docs; st jsonb; no text; me text;
begin
  select * into dc from public.sales_docs where id = dc_id and kind = 'DC' for update;
  if dc.id is null then raise exception 'Challan not found'; end if;
  if dc.status <> 'Not invoiced' then raise exception '% is already invoiced', dc.no; end if;
  me := public.role_title(dc.company_id);
  select * into so from public.sales_docs where id = dc.so_id for update;
  st := case when so.step is null then null else so.route->so.step end;
  if st is not null and st->>'kind' <> 'bill' then raise exception '% is still waiting for % before billing', so.no, public.step_who(st); end if;
  if st is not null and not public.can_act_step(dc.company_id, st, so.ask_owner) then raise exception 'Invoicing % is for %', so.no, public.step_who(st); end if;
  if st is null and me not in ('Owner', 'Billing', 'Accountant') then raise exception 'Only billing raises invoices'; end if;
  no := public.do_invoice(dc_id);
  if so.id is not null then
    update public.sales_docs set status = 'Invoiced', step = null where id = so.id;
    perform public.sales_stamp(so.id, coalesce(st->>'role', 'Billing'), 'Invoiced');
    perform public.notify(so.company_id, array[public.entered_user(so)], 'invoiced', format('%s is invoiced as %s — goods on challan %s', so.no, no, dc.no), so.id);
  end if;
  return format('Sales invoice %s raised from challan %s', no, dc.no);
end $$;

-- ---------- returns ----------
-- r: { invoice_id, lines: [{ item_id, qty, restock }], reason }; via = the store keeper's request being approved
create or replace function public.check_return(r jsonb, via uuid default null) returns public.sales_docs
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare inv public.sales_docs; l jsonb; sold bigint; back bigint; waiting int; code text;
begin
  select * into inv from public.sales_docs where id = (r->>'invoice_id')::uuid and kind = 'INV';
  if inv.id is null then raise exception 'Choose the invoice being returned'; end if;
  if not exists (select 1 from jsonb_array_elements(coalesce(r->'lines', '[]')) x where (x->>'qty')::bigint > 0) then raise exception 'Enter a quantity to return'; end if;
  select count(*) into waiting from public.stock_requests where kind = 'back' and invoice_id = inv.id and status like 'Pending%' and id is distinct from via;
  for l in select * from jsonb_array_elements(r->'lines') where (value->>'qty')::bigint > 0 loop
    select coalesce(sum(qty), 0) into sold from public.sales_lines where doc_id = inv.id and item_id = (l->>'item_id')::uuid;
    select coalesce(sum(sl.qty), 0) into back from public.sales_lines sl join public.sales_docs sd on sd.id = sl.doc_id
      where sd.kind = 'SR' and sd.from_doc_id = inv.id and sl.item_id = (l->>'item_id')::uuid;
    back := back + coalesce((select sum((x->>'qty')::bigint) from public.stock_requests q, jsonb_array_elements(q.lines) x
      where q.kind = 'back' and q.invoice_id = inv.id and q.status like 'Pending%' and q.id is distinct from via and x->>'item_id' = l->>'item_id'), 0);
    if (l->>'qty')::bigint > sold - back then
      select coalesce(nullif(part_no, ''), description) into code from public.stock_items where id = (l->>'item_id')::uuid;
      raise exception '%: only % can still be returned on %', code, public.fmt_qty(sold - back), inv.no || case when waiting > 0 then ' (counting returns waiting for approval)' else '' end;
    end if;
  end loop;
  return inv;
end $$;

create or replace function public.do_return(r jsonb, via uuid default null) returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare inv public.sales_docs; sr uuid; rd public.sales_docs; no text; n int := 0; l jsonb; src public.sales_lines; v uuid; q public.stock_requests;
begin
  inv := public.check_return(r, via);
  if via is not null then select * into q from public.stock_requests where id = via; end if;
  no := public.sales_no(inv.company_id, 'SR');
  insert into public.sales_docs (company_id, kind, no, date, party_ledger_id, salesman_id, godown_id, status, from_doc_id, so_id, note, entered_by, req_no, created_by)
  values (inv.company_id, 'SR', no, current_date, inv.party_ledger_id, inv.salesman_id, inv.godown_id, 'Credited', inv.id, inv.so_id,
          coalesce(r->>'reason', ''), coalesce(q.by_name, public.me_name()), coalesce(q.no, ''), coalesce(q.by_user, auth.uid()))
  returning id into sr;
  for l in select * from jsonb_array_elements(r->'lines') where (value->>'qty')::bigint > 0 loop
    select * into src from public.sales_lines where doc_id = inv.id and item_id = (l->>'item_id')::uuid limit 1;
    n := n + 1;
    insert into public.sales_lines (doc_id, company_id, line, item_id, qty, packed_qty, rate, discount_pct, vat_rate, restock)
    values (sr, inv.company_id, n, src.item_id, (l->>'qty')::bigint, (l->>'qty')::bigint, src.rate, src.discount_pct, src.vat_rate, coalesce((l->>'restock')::boolean, false));
  end loop;
  perform public.sales_doc_totals(sr);
  select * into rd from public.sales_docs where id = sr;
  v := public.post_voucher_internal(jsonb_build_object(
    'company', rd.company_id, 'base', 'credit_note', 'date', rd.date, 'party_ledger_id', rd.party_ledger_id,
    'narration', 'Return ' || rd.no || ' against ' || inv.no || case when rd.note <> '' then ': ' || rd.note else '' end,
    'ref', rd.no, 'source', 'sales', 'source_id', sr,
    'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', rd.party_ledger_id, 'amount', -rd.total, 'role', 'party'),
      jsonb_build_object('ledger_id', public.system_ledger(rd.company_id, 'sales'), 'amount', rd.subtotal - rd.discount, 'role', 'items'),
      jsonb_build_object('ledger_id', public.system_ledger(rd.company_id, 'vat'), 'amount', rd.vat, 'role', 'vat')),
    'moves', coalesce((select jsonb_agg(jsonb_build_object('item_id', item_id, 'godown_id', rd.godown_id, 'qty', qty, 'rate', rate, 'amount', round(qty * rate / 1000.0)) order by line)
              from public.sales_lines where doc_id = sr and restock), '[]'::jsonb)));
  update public.sales_docs set voucher_id = v where id = sr;
  return format('Credit note %s against %s%s', no, inv.no, case when exists (select 1 from public.sales_lines where doc_id = sr and restock) then ' — good parts back in stock' else '' end);
end $$;

create or replace function public.sales_return_goods(r jsonb) returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare inv public.sales_docs; me text; qno text;
begin
  inv := public.check_return(r);
  me := public.role_title(inv.company_id);
  if me is null or me = 'Salesman' then raise exception 'Your role can''t take returns'; end if;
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

-- ---------- the supervisor (or owner) decides a store keeper's stock out / stock back ----------
create or replace function public.stock_decide(q_id uuid, what text, note text default '') returns text
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare q public.stock_requests; me text; d public.sales_docs; why text := trim(coalesce(note, '')); label text; st jsonb; no text; msg text;
begin
  select * into q from public.stock_requests where id = q_id for update;
  if q.id is null then raise exception 'That request is gone'; end if;
  me := public.role_title(q.company_id);
  if q.status not like 'Pending%' then raise exception '% is already %', q.no, lower(q.status); end if;
  if q.status = 'Pending Owner' and me <> 'Owner' then raise exception '% is with the owner now', q.no; end if;
  if me not in ('Owner', 'Supervisor') then raise exception 'Only the supervisor or the owner can decide stock out and stock back'; end if;
  if q.kind = 'out' then select * into d from public.sales_docs where id = q.doc_id for update; end if;
  label := case when q.kind = 'out' then 'stock out for ' || coalesce(d.no, 'the order') else 'stock back' end;
  if q.status = 'Pending Supervisor' and me = 'Owner' and what <> 'owner' then
    perform public.notify(q.company_id, public.users_with_role(q.company_id, 'Supervisor'), case when what = 'approve' then 'invoiced' else 'rejected' end,
      format('The owner %s %s (%s) — it was waiting for you, nothing left to do', case when what = 'approve' then 'approved' else 'rejected' end, q.no, case when q.kind = 'out' then 'stock out' else 'stock back' end), d.id);
  end if;
  if what = 'owner' then
    if me = 'Owner' then raise exception 'You are the owner — approve or reject it'; end if;
    update public.stock_requests set status = 'Pending Owner', log = log || jsonb_build_array(jsonb_build_object('at', public.now_label(), 'by', public.me_name(), 'role', me, 'action', 'Asked owner', 'note', why)) where id = q_id;
    perform public.notify(q.company_id, public.users_with_role(q.company_id, 'Owner'), 'step', format('%s: %s asks you to decide the %s%s', q.no, public.me_name(), label, case when why <> '' then ' — ' || why else '' end), d.id);
    return q.no || ' sent to the owner';
  end if;
  if what = 'reject' then
    if why = '' then raise exception 'Say why it is rejected, so the store keeper can fix it'; end if;
    update public.stock_requests set status = 'Rejected', log = log || jsonb_build_array(jsonb_build_object('at', public.now_label(), 'by', public.me_name(), 'role', me, 'action', 'Rejected', 'note', why)) where id = q_id;
    if d.id is not null then
      update public.sales_docs set pack_req = null where id = d.id;
      update public.sales_docs set trail = trail || jsonb_build_array(jsonb_build_object('step', 'Supervisor', 'by', public.me_name(), 'role', me, 'at', public.now_label(), 'action', 'Stock out rejected', 'note', q.no || ': ' || why)) where id = d.id;
    end if;
    perform public.notify(q.company_id, array[q.by_user], 'rejected', format('%s (%s) rejected by %s: %s', q.no, label, public.me_name(), why), d.id);
    return q.no || ' rejected — ' || q.by_name || ' has been told';
  end if;
  if what <> 'approve' then raise exception 'Approve, reject or ask the owner'; end if;
  if q.kind = 'out' then
    st := case when d.step is null then null else d.route->d.step end;
    if d.id is null or d.pack_req is distinct from q.id or st->>'kind' is distinct from 'pack' then raise exception '% is no longer waiting to be packed', coalesce(d.no, 'The order'); end if;
    perform public.check_pack(d.id, 'Supervisor');
    no := public.do_pack(d.id, q.extra);
    update public.sales_docs set pack_req = null, trail = trail || jsonb_build_array(jsonb_build_object('step', q.step_role, 'by', q.by_name, 'role', q.by_role,
      'at', public.now_label(), 'action', 'Picked', 'note', format('Challan %s · %s approved by %s (%s)', no, q.no, public.me_name(), me))) where id = d.id;
    perform public.go_step(d.id, d.step + 1);
    update public.stock_requests set status = 'Approved', result = no, log = log || jsonb_build_array(jsonb_build_object('at', public.now_label(), 'by', public.me_name(), 'role', me, 'action', 'Approved', 'note', why)) where id = q_id;
    perform public.notify(q.company_id, array[q.by_user], 'invoiced', format('%s approved — challan %s made for %s, stock issued', q.no, no, d.no), d.id);
    return format('%s approved — challan %s made, stock issued from %s', q.no, no, (select name from public.godowns where id = d.godown_id));
  end if;
  msg := public.do_return(jsonb_build_object('invoice_id', q.invoice_id, 'lines', q.lines, 'reason', q.reason), q.id);
  update public.stock_requests set status = 'Approved', result = split_part(split_part(msg, 'Credit note ', 2), ' ', 1),
    log = log || jsonb_build_array(jsonb_build_object('at', public.now_label(), 'by', public.me_name(), 'role', me, 'action', 'Approved', 'note', why)) where id = q_id;
  perform public.notify(q.company_id, array[q.by_user], 'invoiced', q.no || ' approved — ' || msg);
  return q.no || ' approved — ' || msg;
end $$;

-- ---------- notifications ----------
create or replace function public.read_note(n bigint) returns void language sql security definer set search_path = '' as $$
  update public.notifications set read = true where id = n and to_user = auth.uid();
$$;
create or replace function public.read_all_notes(c uuid) returns void language sql security definer set search_path = '' as $$
  update public.notifications set read = true where company_id = c and to_user = auth.uid();
$$;

-- ---------- a salesman can add the shops he sells to ----------
create or replace function public.merge_partners(c uuid, rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; lid uuid; added int := 0; changed int := 0; nm text; k text;
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor,salesman,store}') then raise exception 'Your role can''t change customers'; end if;
  -- a salesman adds shops (customers) from the field; vendors stay with the office
  if public.has_role(c, '{salesman,store}') and exists (select 1 from jsonb_array_elements(coalesce(rows, '[]')) x where x->>'kind' = 'vendor') then
    raise exception 'Only the office adds vendors';
  end if;
  for r in select * from jsonb_array_elements(coalesce(rows, '[]')) loop
    nm := trim(coalesce(r->>'name', ''));
    continue when nm = '';
    k := case when r->>'kind' = 'vendor' then 'vendor' else 'customer' end;
    lid := null;
    if coalesce(r->>'og_id', '') <> '' then select id into lid from public.ledgers where company_id = c and og_id = r->>'og_id'; end if;
    if lid is null then select id into lid from public.ledgers where company_id = c and lower(name) = lower(nm); end if;
    if lid is null then
      insert into public.ledgers (company_id, name, group_id, kind, phone, pan, town, address, credit_limit, credit_days, currency, active, details, og_id, og_hash)
      values (c, nm, (select id from public.account_groups where company_id = c and name = case k when 'vendor' then 'Sundry Creditors' else 'Sundry Debtors' end),
              k, coalesce(r->>'phone', ''), coalesce(r->>'pan', ''), coalesce(r->>'town', ''), coalesce(r->>'address', ''),
              coalesce((r->>'credit_limit')::bigint, 0), coalesce((r->>'credit_days')::int, 0), coalesce(nullif(r->>'currency', ''), 'NPR'),
              coalesce((r->>'active')::boolean, true), coalesce(r->'details', '{}'), coalesce(r->>'og_id', ''), coalesce(r->>'h', ''));
      added := added + 1;
    else
      update public.ledgers set
        name = case when og_id = r->>'og_id' then nm else name end,                 -- renamed on the business side
        kind = case when kind in ('other', k) then k else kind end,
        phone = case when phone = '' then coalesce(r->>'phone', '') else phone end,
        pan = case when pan = '' then coalesce(r->>'pan', '') else pan end,
        address = case when address = '' then coalesce(r->>'address', '') else address end,
        town = coalesce(r->>'town', town), credit_limit = coalesce((r->>'credit_limit')::bigint, credit_limit),
        credit_days = case when credit_days = 0 then coalesce((r->>'credit_days')::int, 0) else credit_days end,
        currency = coalesce(nullif(r->>'currency', ''), currency), details = coalesce(r->'details', details),
        og_id = coalesce(r->>'og_id', og_id), og_hash = coalesce(r->>'h', '')
      where id = lid;
      changed := changed + 1;
    end if;
  end loop;
  return jsonb_build_object('added', added, 'changed', changed);
end $$;

-- ---------- grants ----------
do $$
declare f text;
begin
  -- internal pieces: only reachable through the functions below
  foreach f in array array['sales_stamp(uuid, text, text, text)', 'sales_system_stamp(uuid, text, text, text)', 'notify(uuid, uuid[], text, text, uuid)',
                           'entered_user(public.sales_docs)', 'go_step(uuid, integer)', 'pass_own_approvals(uuid)', 'apply_qty(uuid, jsonb, text)',
                           'check_pack(uuid, text, jsonb)', 'do_pack(uuid, jsonb)', 'do_invoice(uuid)', 'sales_no(uuid, text)',
                           'check_return(jsonb, uuid)', 'do_return(jsonb, uuid)', 'party_name(uuid)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['needs_owner(uuid)', 'owner_approved(uuid)', 'can_act_step(uuid, jsonb, boolean)',
                           'ensure_godown(uuid, text)', 'ensure_salesman(uuid, text, text)', 'save_order_route(uuid, jsonb)', 'save_sales_settings(uuid, jsonb)',
                           'sales_save(jsonb)', 'sales_quote_to_order(uuid)', 'sales_approve(uuid, jsonb)', 'sales_save_qty(uuid, jsonb)',
                           'sales_send_to(uuid, integer, text)', 'sales_reject(uuid, text)', 'sales_invoice_challan(uuid)', 'sales_return_goods(jsonb)',
                           'stock_decide(uuid, text, text)', 'read_note(bigint)', 'read_all_notes(uuid)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

-- the route in settings uses the board's names (0005 wrote lower-case roles)
update public.company_settings set order_route = '[
  {"id":"r1","kind":"review","role":"Supervisor","userId":"","editQty":true,"when":"always"},
  {"id":"r2","kind":"review","role":"Owner","userId":"","editQty":true,"when":"always"},
  {"id":"r3","kind":"pack","role":"Store","userId":"","editQty":true,"when":"always"},
  {"id":"r4","kind":"review","role":"Owner","userId":"","editQty":false,"when":"always"},
  {"id":"r5","kind":"bill","role":"Billing","userId":"","editQty":false,"when":"always"}]'::jsonb
where order_route->0->>'role' = 'supervisor';
alter table public.company_settings alter column order_route set default '[
  {"id":"r1","kind":"review","role":"Supervisor","userId":"","editQty":true,"when":"always"},
  {"id":"r2","kind":"review","role":"Owner","userId":"","editQty":true,"when":"always"},
  {"id":"r3","kind":"pack","role":"Store","userId":"","editQty":true,"when":"always"},
  {"id":"r4","kind":"review","role":"Owner","userId":"","editQty":false,"when":"always"},
  {"id":"r5","kind":"bill","role":"Billing","userId":"","editQty":false,"when":"always"}]'::jsonb;
commit;
