begin;
-- Phase 2 · 0017 · Bill-by-bill in the cloud, as in Tally: every sale or purchase opens a bill with a due date, and every
-- receipt, payment, credit note or claim is set against bills (Agst Ref), kept as a named Advance, or left On Account.
-- Bills are made when a voucher is saved (a trigger that runs at the end of the save, when its entries are in), so every
-- path that posts — the sales board, purchase, field money, the books — gets them without each one being changed.
-- Also: an overdue-bills check on sales orders (credit days, per customer), province and mailing name on ledgers, and
-- shortage claims posted apart from purchase returns. Safe to run again.

-- ---------- ledgers: Tally's extra fields ----------
alter table public.ledgers add column if not exists credit_check boolean not null default false; -- warn on a sale when bills are overdue
alter table public.ledgers add column if not exists province text not null default '';
alter table public.ledgers add column if not exists mailing_name text not null default '';

-- ---------- bill allocations ----------
create table if not exists public.bill_allocs (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references public.companies(id) on delete cascade,
  voucher_id  uuid not null references public.vouchers(id) on delete cascade,
  ledger_id   uuid not null references public.ledgers(id) on delete restrict,
  kind        text not null check (kind in ('new', 'agst', 'adv', 'onacc')),
  bill        text not null default '',
  amount      bigint not null check (amount <> 0),   -- paisa, Dr + / Cr −, as on the ledger
  due         date
);
create index if not exists bill_allocs_ledger on public.bill_allocs (ledger_id, bill);
create index if not exists bill_allocs_voucher on public.bill_allocs (voucher_id);
alter table public.bill_allocs enable row level security;
drop policy if exists "members read" on public.bill_allocs;
create policy "members read" on public.bill_allocs for select to authenticated using ((select public.is_member(company_id)));
-- no insert / update / delete: only the save trigger and adjust_bills() write them

-- every bill line of every party, the opening balance as a bill of its own
create or replace view public.bill_lines with (security_invoker = true) as
  select ba.company_id, ba.ledger_id, ba.bill, ba.kind, ba.amount, ba.due, v.date, v.no, v.id as voucher_id, v.source_id
  from public.bill_allocs ba join public.vouchers v on v.id = ba.voucher_id
  where not v.cancelled and ba.kind <> 'onacc'
  union all
  select l.company_id, l.id, 'Opening balance', case when (l.kind = 'customer') = (l.opening > 0) then 'new' else 'adv' end,
         l.opening, null, date '2000-01-01', 'Opening', null, null
  from public.ledgers l where l.kind in ('customer', 'vendor') and l.opening <> 0;

-- open bills and advances. pending: Dr + / Cr −. advance: money paid ahead (a customer's Cr, a vendor's Dr)
create or replace view public.bill_outstanding with (security_invoker = true) as
  select b.company_id, b.ledger_id, l.name as ledger, l.kind as party_kind, b.bill,
         min(b.date) filter (where b.kind in ('new', 'adv')) as bill_date,
         max(b.due) filter (where b.kind = 'new') as due,
         min(b.no) filter (where b.kind in ('new', 'adv')) as voucher_no,
         coalesce(sum(b.amount) filter (where b.kind in ('new', 'adv')), 0) ::bigint as original,
         sum(b.amount)::bigint as pending,
         ((l.kind = 'customer') <> (sum(b.amount) > 0)) as advance
  from public.bill_lines b join public.ledgers l on l.id = b.ledger_id
  group by b.company_id, b.ledger_id, l.name, l.kind, b.bill
  having sum(b.amount) <> 0;

-- money left On Account (not against any bill), per party
create or replace view public.bill_on_account with (security_invoker = true) as
  select ba.company_id, ba.ledger_id, l.name as ledger, l.kind as party_kind, sum(ba.amount)::bigint as amount, max(v.date) as last_date
  from public.bill_allocs ba join public.vouchers v on v.id = ba.voucher_id join public.ledgers l on l.id = ba.ledger_id
  where not v.cancelled and ba.kind = 'onacc'
  group by ba.company_id, ba.ledger_id, l.name, l.kind
  having sum(ba.amount) <> 0;

-- a document's related source: a sales return points at its invoice
create or replace function public.bill_source(s uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select array_remove(array[s, (select from_doc_id from public.sales_docs where id = s)], null);
$$;

-- a bill name not used yet on this ledger
create or replace function public.free_bill_name(l uuid, want text, vno text) returns text
language sql stable security definer set search_path = '' as $$
  select case when not exists (select 1 from public.bill_allocs where ledger_id = l and lower(bill) = lower(want)) and lower(want) <> 'opening balance'
              then want else want || ' (' || vno || ')' end;
$$;

create or replace function public.make_bills(vid uuid) returns void
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  vr public.vouchers; e record; inc boolean; sgn int; rem bigint; take bigint; ob record; given jsonb; a jsonb;
  srcs uuid[]; nm text; amt bigint; rec record; imp text;
begin
  select * into vr from public.vouchers where id = vid;
  if vr.id is null or vr.cancelled then return; end if;
  if exists (select 1 from public.bill_allocs where voucher_id = vid) then return; end if; -- set by hand (adjust_bills)
  srcs := case when vr.source_id is null then '{}'::uuid[] else public.bill_source(vr.source_id) end;
  if vr.source = 'field' and vr.source_id is not null then
    select data->'allocs' into given from public.money_records where id = vr.source_id;
  end if;
  if vr.source = 'purchase' and vr.source_id is not null then select no into imp from public.imports where id = vr.source_id; end if;

  for e in
    select en.ledger_id, sum(en.amount)::bigint as amt, l.kind, l.credit_days
    from public.entries en join public.ledgers l on l.id = en.ledger_id
    where en.voucher_id = vid and l.kind in ('customer', 'vendor')
    group by en.ledger_id, l.kind, l.credit_days
  loop
    continue when e.amt = 0;
    inc := (e.kind = 'customer') = (e.amt > 0);   -- this raises what the party owes us / we owe them
    sgn := sign(e.amt);
    rem := abs(e.amt);

    -- a bounced cheque: undo what its receipt settled, bill by bill
    if inc and vr.source = 'field' and vr.source_id is not null then
      for rec in
        select ba.kind, ba.bill, sum(ba.amount)::bigint as amt from public.bill_allocs ba join public.vouchers v on v.id = ba.voucher_id
        where v.source_id = vr.source_id and v.id <> vid and not v.cancelled and ba.ledger_id = e.ledger_id
        group by ba.kind, ba.bill having sign(sum(ba.amount)) = -sgn
      loop
        exit when rem <= 0;
        take := least(rem, abs(rec.amt));
        insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount)
        values (vr.company_id, vid, e.ledger_id, case when rec.kind = 'onacc' then 'onacc' else 'agst' end, rec.bill, sgn * take);
        rem := rem - take;
      end loop;
    end if;

    if inc then
      -- first settle advances paid ahead for this same document (an import's L/C payment before the goods)
      for ob in
        select bo.bill, bo.pending from public.bill_outstanding bo
        where bo.ledger_id = e.ledger_id and bo.advance and cardinality(srcs) > 0
          and exists (select 1 from public.bill_lines bl where bl.ledger_id = e.ledger_id and bl.bill = bo.bill and bl.source_id = any (srcs) and bl.voucher_id is distinct from vid)
        order by bo.bill_date
      loop
        exit when rem <= 0;
        take := least(rem, abs(ob.pending));
        insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (vr.company_id, vid, e.ledger_id, 'agst', ob.bill, sgn * take);
        rem := rem - take;
      end loop;
      if rem > 0 then
        nm := case when e.kind = 'vendor' then coalesce(nullif(regexp_replace(vr.ref, '^GRN\s+', ''), ''), vr.no)
                   when vr.source = 'sales' and vr.base = 'sales' then coalesce((select sd.no from public.sales_docs sd where sd.id = vr.source_id), vr.no)
                   else vr.no end;
        insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount, due)
        values (vr.company_id, vid, e.ledger_id, 'new', public.free_bill_name(e.ledger_id, nm, vr.no), sgn * rem, vr.date + coalesce(e.credit_days, 0));
      end if;
      continue;
    end if;

    -- settling: what the person chose on the receipt (amounts in rupees, as the board keeps them)
    if given is not null and jsonb_typeof(given) = 'array' then
      for a in select * from jsonb_array_elements(given) where coalesce(value->>'ledgerId', e.ledger_id::text) = e.ledger_id::text loop
        exit when rem <= 0;
        amt := least(rem, round(coalesce((a->>'amount')::numeric, 0) * 100)::bigint);
        continue when amt <= 0;
        if a->>'kind' = 'agst' then
          select bo.pending into take from public.bill_outstanding bo where bo.ledger_id = e.ledger_id and bo.bill = a->>'bill' and sign(bo.pending) = -sgn;
          continue when take is null;
          amt := least(amt, abs(take));
          insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (vr.company_id, vid, e.ledger_id, 'agst', a->>'bill', sgn * amt);
        elsif a->>'kind' = 'adv' and coalesce(trim(a->>'bill'), '') <> '' then
          insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount)
          values (vr.company_id, vid, e.ledger_id, 'adv', public.free_bill_name(e.ledger_id, trim(a->>'bill'), vr.no), sgn * amt);
        elsif a->>'kind' = 'onacc' then
          insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (vr.company_id, vid, e.ledger_id, 'onacc', '', sgn * amt);
        else continue;
        end if;
        rem := rem - amt;
      end loop;
    end if;

    -- the rest: oldest bill first (this document's own bills before others)
    for ob in
      select bo.bill, bo.pending,
             exists (select 1 from public.bill_lines bl where bl.ledger_id = e.ledger_id and bl.bill = bo.bill and bl.source_id = any (srcs) and bl.voucher_id is distinct from vid) as mine
      from public.bill_outstanding bo
      where bo.ledger_id = e.ledger_id and sign(bo.pending) = -sgn and not bo.advance
      order by 3 desc, bo.bill_date, bo.voucher_no
    loop
      exit when rem <= 0;
      take := least(rem, abs(ob.pending));
      insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (vr.company_id, vid, e.ledger_id, 'agst', ob.bill, sgn * take);
      rem := rem - take;
    end loop;
    if rem > 0 then
      if imp is not null and e.kind = 'vendor' then -- paid ahead for an import: an advance named after it
        insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount)
        values (vr.company_id, vid, e.ledger_id, 'adv', 'Advance ' || imp, sgn * rem);
      else
        insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values (vr.company_id, vid, e.ledger_id, 'onacc', '', sgn * rem);
      end if;
    end if;
  end loop;
end $$;
revoke execute on function public.make_bills(uuid) from public, anon, authenticated;

create or replace function public.vouchers_bills_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.make_bills(new.id);
  return null;
end $$;
revoke execute on function public.vouchers_bills_trg() from public, anon, authenticated;

drop trigger if exists vouchers_bills on public.vouchers;
-- runs at the end of the save, so the voucher's entries (and a money record's choices) are all in
create constraint trigger vouchers_bills after insert on public.vouchers
  deferrable initially deferred for each row execute function public.vouchers_bills_trg();

-- set an advance (or money on account) against a bill: a journal with the party on both sides, as Tally does it.
-- p: { company, ledger, from: advance bill name or '' for On Account, to: bill name, amount (rupees), date? }
create or replace function public.adjust_bills(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  c uuid := (p->>'company')::uuid; l uuid := (p->>'ledger')::uuid; lk text; amt bigint; fromb text := coalesce(p->>'from', '');
  tob text := p->>'to'; src bigint; dst bigint; v uuid; vno text; s int;
begin
  if not public.has_role(c, '{owner,accountant,billing}') then raise exception 'Only the owner, accountant or billing adjusts bills'; end if;
  select kind into lk from public.ledgers where id = l and company_id = c;
  if lk not in ('customer', 'vendor') then raise exception 'Pick a customer or vendor'; end if;
  amt := round(coalesce((p->>'amount')::numeric, 0) * 100)::bigint;
  if amt <= 0 then raise exception 'Enter the amount to adjust'; end if;
  s := case when lk = 'customer' then 1 else -1 end; -- the side a bill sits on
  if fromb = '' then
    select -s * amount into src from public.bill_on_account where ledger_id = l;
  else
    select -s * pending into src from public.bill_outstanding where ledger_id = l and bill = fromb and advance;
  end if;
  if coalesce(src, 0) < amt then raise exception 'Only % is there to adjust', public.fmt_rs(greatest(coalesce(src, 0), 0)); end if;
  select s * pending into dst from public.bill_outstanding where ledger_id = l and bill = tob and not advance;
  if coalesce(dst, 0) < amt then raise exception 'Bill % has only % pending', tob, public.fmt_rs(greatest(coalesce(dst, 0), 0)); end if;
  v := public.post_voucher_internal(jsonb_build_object('company', c, 'base', 'journal', 'date', coalesce((p->>'date')::date, current_date),
    'party_ledger_id', l, 'narration', format('%s set against %s', case when fromb = '' then 'On Account' else 'Advance ' || fromb end, tob),
    'ref', tob, 'source', 'sales', 'entries', jsonb_build_array(
      jsonb_build_object('ledger_id', l, 'amount', s * amt, 'role', 'party'),
      jsonb_build_object('ledger_id', l, 'amount', -s * amt, 'role', 'party', 'line', 1))));
  update public.vouchers set tag = 'adjust' where id = v;
  insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values
    (c, v, l, case when fromb = '' then 'onacc' else 'agst' end, fromb, s * amt),
    (c, v, l, 'agst', tob, -s * amt);
  select no into vno from public.vouchers where id = v;
  return jsonb_build_object('voucher', v, 'no', vno);
end $$;
revoke execute on function public.adjust_bills(jsonb) from public, anon;
grant execute on function public.adjust_bills(jsonb) to authenticated;

-- ---------- the overdue check on sales orders ----------
create or replace function public.needs_owner(d uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare doc public.sales_docs; lim numeric; maxd numeric; bal bigint; cl bigint; out text[] := '{}'; led public.ledgers; od record;
begin
  select * into doc from public.sales_docs where id = d;
  select discount_limit into lim from public.company_settings where company_id = doc.company_id;
  select coalesce(max(discount_pct), 0) into maxd from public.sales_lines where doc_id = d;
  if maxd > lim then out := out || format('Discount %s%% is above the %s%% limit', trim(trailing '.' from trim(trailing '0' from maxd::text)), trim(trailing '.' from trim(trailing '0' from lim::text))); end if;
  select * into led from public.ledgers where id = doc.party_ledger_id;
  cl := led.credit_limit;
  if cl > 0 and doc.pay_mode <> 'cash' then -- a cash sale is paid when it's invoiced
    select coalesce(balance, 0) into bal from public.ledger_balances where ledger_id = doc.party_ledger_id;
    if coalesce(bal, 0) + doc.total > cl then
      out := out || format('Credit limit crossed: balance after order %sk vs limit %sk', round((coalesce(bal, 0) + doc.total) / 100000.0), round(cl / 100000.0));
    end if;
  end if;
  if led.credit_check and doc.pay_mode <> 'cash' then -- bills past their credit days
    select count(*) as n, sum(pending) as amt, max(current_date - due) as days into od
    from public.bill_outstanding where ledger_id = doc.party_ledger_id and not advance and pending > 0 and due < current_date;
    if od.n > 0 then
      out := out || format('%s bill%s overdue (%s), oldest %s days past due — credit days %s',
        od.n, case when od.n = 1 then '' else 's' end, public.fmt_rs(od.amt::bigint), od.days, led.credit_days);
    end if;
  end if;
  return out;
end $$;

-- ---------- ledgers from the books: the new fields too ----------
create or replace function public.upsert_ledgers(c uuid, rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; lid uuid; gid uuid; added int := 0; changed int := 0; nm text;
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor}') then raise exception 'Your role can''t change ledgers'; end if;
  for r in select * from jsonb_array_elements(coalesce(rows, '[]')) loop
    nm := trim(coalesce(r->>'name', ''));
    continue when nm = '';
    gid := public.group_for_chain(c, r->'chain');
    continue when gid is null;
    lid := null;
    if coalesce(r->>'old_name', '') <> '' then select id into lid from public.ledgers where company_id = c and lower(name) = lower(r->>'old_name'); end if;
    if lid is null then select id into lid from public.ledgers where company_id = c and lower(name) = lower(nm); end if;
    if lid is null then
      insert into public.ledgers (company_id, name, group_id, kind, opening, pan, phone, address, country, credit_days, active, sync_hash,
                                  credit_check, province, mailing_name)
      values (c, nm, gid, coalesce(r->>'kind', 'other'), coalesce((r->>'opening')::bigint, 0), coalesce(r->>'pan', ''), coalesce(r->>'phone', ''),
              coalesce(r->>'address', ''), coalesce(nullif(r->>'country', ''), 'Nepal'), coalesce((r->>'credit_days')::int, 0),
              coalesce((r->>'active')::boolean, true), coalesce(r->>'h', ''),
              coalesce((r->>'credit_check')::boolean, false), coalesce(r->>'province', ''), coalesce(r->>'mailing_name', ''));
      added := added + 1;
    else
      update public.ledgers set name = nm, group_id = gid, kind = coalesce(r->>'kind', kind), opening = coalesce((r->>'opening')::bigint, 0),
        pan = coalesce(r->>'pan', ''), phone = coalesce(nullif(r->>'phone', ''), phone), address = coalesce(nullif(r->>'address', ''), address),
        country = coalesce(nullif(r->>'country', ''), 'Nepal'), credit_days = coalesce((r->>'credit_days')::int, 0),
        active = coalesce((r->>'active')::boolean, true), sync_hash = coalesce(r->>'h', ''),
        credit_check = coalesce((r->>'credit_check')::boolean, false), province = coalesce(r->>'province', ''),
        mailing_name = coalesce(r->>'mailing_name', '')
      where id = lid;
      changed := changed + 1;
    end if;
  end loop;
  return jsonb_build_object('added', added, 'changed', changed);
end $$;

-- customers and vendors from the business side: as in 0012, plus the overdue check and province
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
      insert into public.ledgers (company_id, name, group_id, kind, phone, pan, town, address, credit_limit, credit_days, currency, active, details, og_id, og_hash,
                                  credit_check, province)
      values (c, nm, (select id from public.account_groups where company_id = c and name = case k when 'vendor' then 'Sundry Creditors' else 'Sundry Debtors' end),
              k, coalesce(r->>'phone', ''), coalesce(r->>'pan', ''), coalesce(r->>'town', ''), coalesce(r->>'address', ''),
              coalesce((r->>'credit_limit')::bigint, 0), coalesce((r->>'credit_days')::int, 0), coalesce(nullif(r->>'currency', ''), 'NPR'),
              coalesce((r->>'active')::boolean, true), coalesce(r->'details', '{}'), coalesce(r->>'og_id', ''), coalesce(r->>'h', ''),
              coalesce((r->>'credit_check')::boolean, false), coalesce(r->>'province', ''));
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
        og_id = coalesce(r->>'og_id', og_id), og_hash = coalesce(r->>'h', ''),
        credit_check = coalesce((r->>'credit_check')::boolean, false), province = coalesce(r->>'province', province)
      where id = lid;
      changed := changed + 1;
    end if;
  end loop;
  return jsonb_build_object('added', added, 'changed', changed);
end $$;

-- the office sets a customer's credit days, check and province from the business side
create or replace function public.set_party_terms(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := (p->>'company')::uuid; l uuid := (p->>'ledger')::uuid;
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor}') then raise exception 'Your role can''t change credit terms'; end if;
  update public.ledgers set
    credit_days = coalesce((p->>'credit_days')::int, credit_days),
    credit_check = coalesce((p->>'credit_check')::boolean, credit_check),
    province = coalesce(p->>'province', province),
    mailing_name = coalesce(p->>'mailing_name', mailing_name)
  where id = l and company_id = c;
  if not found then raise exception 'Ledger not found'; end if;
end $$;
revoke execute on function public.set_party_terms(jsonb) from public, anon;
grant execute on function public.set_party_terms(jsonb) to authenticated;

-- ---------- shortage claims apart from purchase returns ----------
-- import_save as in 0015, except: ret.kind = 'claim' posts a journal tagged 'claim' (the vendor owes us for goods never
-- received: no stock goes back), a return stays a debit note tagged 'return'.
create or replace function public.import_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  c uuid := (p->>'company')::uuid; d jsonb := p->'data'; row public.imports; me text; old jsonb; v uuid; jno text; posts jsonb; k text; vendor uuid; vr public.vouchers;
  claim boolean := coalesce(p->'ret'->>'kind', '') = 'claim';
begin
  me := public.role_title(c);
  if me is null or me not in ('Owner', 'Supervisor', 'Accountant', 'Store') then raise exception 'Your role can''t change purchase orders'; end if;
  if d is null then raise exception 'Nothing to save'; end if;
  vendor := nullif(d->>'supplierId', '')::uuid;
  if vendor is not null and not exists (select 1 from public.ledgers where id = vendor and company_id = c) then raise exception 'Choose a vendor'; end if;

  if coalesce(p->>'id', '') = '' then -- a new import
    if vendor is null then raise exception 'Choose a vendor'; end if;
    d := jsonb_set(d, '{no}', to_jsonb(public.next_import_no(c)));
    d := jsonb_set(d, '{lc,posts}', '{}'::jsonb, true);
    insert into public.imports (company_id, no, supplier_ledger_id, stage, data, updated_by)
    values (c, d->>'no', vendor, public.import_stage(d), d, public.me_name()) returning * into row;
    update public.imports set data = jsonb_set(data, '{id}', to_jsonb(row.id::text)) where id = row.id returning * into row;
    return jsonb_build_object('id', row.id, 'no', row.no, 'version', row.version, 'message', row.no || ' created as a draft purchase order');
  end if;

  select * into row from public.imports where id = (p->>'id')::uuid and company_id = c for update;
  if row.id is null then raise exception 'Purchase order not found'; end if;
  if p ? 'version' and (p->>'version')::int <> row.version then
    raise exception '% was changed by % a moment ago — it has been reloaded, do it again', row.no, nullif(row.updated_by, '');
  end if;
  old := row.data;
  if old->>'stage' = 'Received' then
    foreach k in array array['lines', 'expenses', 'inrRate', 'costBasis'] loop
      if (d->k) is distinct from (old->k) then raise exception 'Purchase entry is posted — these figures are locked'; end if;
    end loop;
    if not (p ? 'ret') and (d->'entry') is distinct from (old->'entry') then raise exception 'Purchase entry is already posted'; end if;
  end if;
  if old->'po'->>'status' = 'Sent' and (d->'poLines') is distinct from (old->'poLines') then raise exception 'The purchase order is sent — changes go on the proforma invoice'; end if;
  d := jsonb_set(d, '{no}', to_jsonb(row.no));
  d := jsonb_set(d, '{id}', to_jsonb(row.id::text));
  posts := coalesce(old->'lc'->'posts', '{}'::jsonb);

  if p ? 'journal' then
    k := p->'journal'->>'kind';
    if k is not null and posts ? k then raise exception 'Already posted as %', posts->>k; end if;
    v := public.post_named_journal(c, vendor, 'journal', (p->'journal'->>'date')::date, p->'journal'->>'text', row.no, k,
           jsonb_build_object('lines', p->'journal'->'shown', 'kind', k, 'importId', row.id, 'text', p->'journal'->>'text'), p->'journal'->'lines', '[]', row.id);
    select no into jno from public.vouchers where id = v;
    if k is not null then posts := posts || jsonb_build_object(k, jno); end if;
  end if;
  if p ? 'unjournal' then
    select * into vr from public.vouchers where company_id = c and source_id = row.id and no = p->>'unjournal' and not cancelled;
    if vr.id is null then raise exception 'Journal not found'; end if;
    if old->'lc'->>'status' = 'Retired' then raise exception 'The L/C is closed — this entry is locked'; end if;
    if vr.tag = 'margin' and posts ? 'release' then raise exception 'Reverse the margin release first'; end if;
    if vr.tag = 'loan' and posts ? 'repay' then raise exception 'Reverse the loan repayment first'; end if;
    update public.vouchers set cancelled = true, cancel_note = 'Reversed from ' || row.no where id = vr.id;
    if vr.tag <> '' then posts := posts - vr.tag; end if;
  end if;
  if p ? 'entry' then
    if me not in ('Owner', 'Supervisor') then raise exception 'Only the owner or the supervisor can take stock in'; end if;
    if old->>'stage' = 'Received' then raise exception 'Purchase entry is already posted'; end if;
    if not coalesce((old->>'costLocked')::boolean, false) then raise exception 'Lock the custom sheet first (step 5)'; end if;
    perform public.post_named_journal(c, vendor, 'purchase', (p->'entry'->>'date')::date, p->'entry'->>'narration', 'GRN ' || row.no, 'entry',
      jsonb_build_object('lines', p->'entry'->'shown', 'importId', row.id), p->'entry'->'lines', p->'entry'->'moves', row.id);
    d := jsonb_set(d, '{stage}', '"Received"');
  end if;
  if p ? 'ret' then -- a purchase return (goods go back) or a shortage claim (goods never came)
    if old->>'stage' <> 'Received' then raise exception 'Post the purchase entry before a return or claim'; end if;
    if claim and jsonb_array_length(coalesce(p->'ret'->'moves', '[]')) > 0 then raise exception 'A shortage claim moves no stock'; end if;
    perform public.post_named_journal(c, vendor, case when claim then 'journal' else 'debit_note' end, current_date, p->'ret'->>'narration', p->'ret'->>'ref',
      case when claim then 'claim' else 'return' end,
      jsonb_build_object('lines', p->'ret'->'shown', 'importId', row.id, 'kind', case when claim then 'claim' else 'return' end), p->'ret'->'lines', p->'ret'->'moves', row.id);
  end if;

  d := jsonb_set(d, '{lc,posts}', posts, true);
  d := jsonb_set(d, '{stage}', to_jsonb(public.import_stage(d)));
  update public.imports set data = d, stage = d->>'stage', supplier_ledger_id = vendor, version = version + 1, updated_at = now(), updated_by = public.me_name()
  where id = row.id returning * into row;
  return jsonb_build_object('id', row.id, 'no', row.no, 'version', row.version, 'journal_no', jno, 'message', 'Saved ' || row.no);
end $$;

-- ---------- bills for what is already posted, oldest first ----------
do $$
declare r record;
begin
  for r in select v.id from public.vouchers v where not v.cancelled and not exists (select 1 from public.bill_allocs b where b.voucher_id = v.id)
           order by v.company_id, v.date, v.created_at, v.no loop
    perform public.make_bills(r.id);
  end loop;
end $$;

revoke execute on function public.bill_source(uuid) from public, anon, authenticated;
revoke execute on function public.free_bill_name(uuid, text, text) from public, anon, authenticated;
grant select on public.bill_allocs, public.bill_lines, public.bill_outstanding, public.bill_on_account to authenticated;
commit;
