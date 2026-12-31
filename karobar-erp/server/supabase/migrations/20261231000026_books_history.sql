begin;
-- Phase 2 · 0026 · The books' whole history reaches the cloud, not only receipts and payments.
--
-- Made for bringing a year in from Tally into a new company: sales, purchases, returns, journals, contras and stock
-- vouchers go up as copies (source 'books', so the books never show them twice), with their stock lines and Tally's
-- own bill names, so Outstanding Bills, ageing, the overdue check, stock in hand and the salesman app match the books.
--
--   · opening_bills: a party's opening balance bill by bill (Tally's opening bills). What the bills don't cover stays
--     one "Opening balance" line, as before.
--   · books_voucher_post(): one copy, any posting voucher. books_money_sync() now uses it, and owners and accountants
--     can send any voucher through it (an imported sale altered later in the books replaces its copy).
--   · books_import_sync(): many at once, in date order, each one's bills made before the next is read. A voucher already
--     sent is skipped, so a batch that stopped half way can be sent again.
-- Safe to run again.

-- ---------- opening bills ----------
create table if not exists public.opening_bills (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  ledger_id   uuid not null references public.ledgers(id) on delete cascade,
  bill        text not null,
  date        date,
  due         date,
  amount      bigint not null              -- paisa, as on the ledger: Dr + / Cr −
);
create index if not exists opening_bills_ledger on public.opening_bills (ledger_id, bill);
alter table public.opening_bills enable row level security;
drop policy if exists "members read" on public.opening_bills;
create policy "members read" on public.opening_bills for select to authenticated using ((select public.is_member(company_id)));
-- no insert / update / delete: only set_opening_bills() writes them

-- the same columns as before, so every view built on it keeps working
create or replace view public.bill_lines with (security_invoker = true) as
  select ba.company_id, ba.ledger_id, ba.bill, ba.kind, ba.amount, ba.due, v.date, v.no, v.id as voucher_id, v.source_id
  from public.bill_allocs ba join public.vouchers v on v.id = ba.voucher_id
  where not v.cancelled and ba.kind <> 'onacc'
  union all
  select ob.company_id, ob.ledger_id, ob.bill, case when (l.kind = 'customer') = (ob.amount > 0) then 'new' else 'adv' end,
         ob.amount, ob.due, coalesce(ob.date, date '2000-01-01'), 'Opening', null, null
  from public.opening_bills ob join public.ledgers l on l.id = ob.ledger_id
  where l.kind in ('customer', 'vendor') and ob.amount <> 0
  union all
  select l.company_id, l.id, 'Opening balance', case when (l.kind = 'customer') = (r.rest > 0) then 'new' else 'adv' end,
         r.rest, null, date '2000-01-01', 'Opening', null, null
  from public.ledgers l
  cross join lateral (select (l.opening - coalesce((select sum(ob.amount) from public.opening_bills ob where ob.ledger_id = l.id), 0))::bigint as rest) r
  where l.kind in ('customer', 'vendor') and r.rest <> 0;

-- rows: [{ name (ledger), bills: [{ bill, date, due, amount }] }]: each named ledger's opening bills replaced
create or replace function public.set_opening_bills(c uuid, rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare r jsonb; b jsonb; lid uuid; n int := 0;
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor}') then raise exception 'Your role can''t change ledgers'; end if;
  for r in select * from jsonb_array_elements(coalesce(rows, '[]')) loop
    select id into lid from public.ledgers where company_id = c and lower(name) = lower(trim(r->>'name'));
    continue when lid is null;
    delete from public.opening_bills where ledger_id = lid;
    for b in select * from jsonb_array_elements(coalesce(r->'bills', '[]')) loop
      continue when coalesce((b->>'amount')::bigint, 0) = 0;
      insert into public.opening_bills (company_id, ledger_id, bill, date, due, amount)
      values (c, lid, coalesce(nullif(trim(b->>'bill'), ''), 'Opening'), nullif(b->>'date', '')::date, nullif(b->>'due', '')::date, (b->>'amount')::bigint);
      n := n + 1;
    end loop;
  end loop;
  return jsonb_build_object('bills', n);
end $$;
revoke execute on function public.set_opening_bills(uuid, jsonb) from public, anon;
grant execute on function public.set_opening_bills(uuid, jsonb) to authenticated;

-- a full backup carries them
create or replace function public.backup_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['company_settings', 'company_og', 'units', 'godowns', 'stock_groups', 'account_groups', 'stock_items', 'ledgers',
    'opening_bills', 'voucher_types', 'salesmen', 'routes', 'vouchers', 'entries', 'stock_moves', 'sales_docs', 'sales_lines', 'purchase_docs',
    'purchase_lines', 'visits', 'collections', 'field_expenses', 'handovers', 'stock_requests', 'imports', 'purchase_requests',
    'money_records', 'bill_allocs']
$$;

-- ---------- one voucher from the books ----------
-- v: { base, date, no, narration, party, entries: [{ name, amount, role }], bills: [{ name, kind, bill, amount, due }],
--      moves: [{ part_no, description, godown ('' = main), qty (thousandths, + in), rate, amount }] }
create or replace function public.books_voucher_post(c uuid, ref text, v jsonb, allow_negative boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  vid uuid; vno text; e jsonb; en jsonb := '[]'; lid uuid; party uuid; b jsonb; pend bigint; amt bigint; ids jsonb := '{}';
  m jsonb; mv jsonb := '[]'; iid uuid; gid uuid; trade boolean; rl text; base text := v->>'base';
begin
  if base not in ('sales', 'purchase', 'receipt', 'payment', 'contra', 'journal', 'credit_note', 'debit_note',
                  'delivery_note', 'receipt_note', 'stock_journal') then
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

-- one voucher, typed or altered in the books (replaces 0022's): receipts and payments from anyone who may post them,
-- any other voucher from owners and accountants
create or replace function public.books_money_sync(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; ref text := p->>'ref'; v jsonb := p->'voucher'; old uuid;
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor}') then raise exception 'Your role can''t post receipts or payments'; end if;
  if v is not null and jsonb_typeof(v) <> 'null' and v->>'base' not in ('receipt', 'payment') and not public.has_role(c, '{owner,accountant}') then
    raise exception 'Only owners and accountants send these vouchers to the cloud';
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

-- many at once (an import): p: { company, items: [{ ref, voucher }] } in date order
create or replace function public.books_import_sync(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare c uuid := (p->>'company')::uuid; it jsonb; sent int := 0; skipped int := 0;
begin
  if not public.has_role(c, '{owner,accountant}') then raise exception 'Only owners and accountants send imported vouchers to the cloud'; end if;
  for it in select * from jsonb_array_elements(coalesce(p->'items', '[]')) loop
    if coalesce(it->>'ref', '') = '' then raise exception 'A voucher has no key'; end if;
    if exists (select 1 from public.vouchers where company_id = c and source = 'books' and meta->>'books_ref' = it->>'ref' and not cancelled) then
      skipped := skipped + 1; continue; -- sent before
    end if;
    perform public.books_voucher_post(c, it->>'ref', it->'voucher', true);
    -- its bills now, so the next voucher (a receipt against this sale) finds them open
    set constraints public.vouchers_bills immediate;
    set constraints public.vouchers_bills deferred;
    sent := sent + 1;
  end loop;
  return jsonb_build_object('ok', true, 'sent', sent, 'skipped', skipped);
end $$;
revoke execute on function public.books_import_sync(jsonb) from public, anon;
grant execute on function public.books_import_sync(jsonb) to authenticated;

commit;
