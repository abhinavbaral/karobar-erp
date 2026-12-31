begin;
-- Phase 2 · 0023 · PDC: a customer's cheque counts as paid only once it clears.
-- A cheque the salesman or office has taken stays on the books as before (Cheques in hand Dr, customer Cr), so it is
-- never lost; but until it is Cleared (status In hand or Deposited) it is a PDC:
--   · pdc_cheques lists them, per customer
--   · bill_outstanding_gross / bill_on_account_gross are the bills as if the PDC hadn't come (what the app shows)
--   · needs_owner (credit limit and overdue bills) counts PDC as unpaid
-- Bounced cheques are reversed by their own entry (0017), so only In hand / Deposited are left out here.

-- ---------- repair: 0020 lost two things of post_named_journal (0016) ----------
-- a salesman's collection credited a ledger called "Sundry Debtors" instead of the customer, and money entries were
-- marked as purchase. Both back; and anything posted that way moves to the customer, with its bills worked again.
create or replace function public.post_named_journal(c uuid, vendor uuid, base text, jdate date, narration text, ref text, tag text, meta jsonb,
                                                     lines jsonb, moves jsonb default '[]', src uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare l jsonb; e jsonb := '[]'::jsonb; lid uuid; amt bigint; nm text; v uuid;
begin
  for l in select * from jsonb_array_elements(coalesce(lines, '[]')) loop
    amt := coalesce((l->>'dr')::bigint, 0) - coalesce((l->>'cr')::bigint, 0);
    continue when amt = 0;
    nm := l->>'name';
    lid := case
      when nm = 'Inventory' then public.system_ledger(c, 'purchase')
      when nm in ('VAT Receivable (Input)', 'VAT Payable (Output)') then public.system_ledger(c, 'vat')
      when nm in ('Sundry Creditors (Import)', 'Sundry Creditors', 'Sundry Debtors') and vendor is not null then vendor
      when nm in ('Cash', 'Cash in Hand') then public.system_ledger(c, 'cash') -- the board calls it Cash in Hand
      when nm like 'Bank — %' then public.ensure_bank_ledger(c, substr(nm, 8))
      else public.ledger_by_name(c, nm, amt > 0) end;
    e := e || jsonb_build_array(jsonb_build_object('ledger_id', lid, 'amount', amt, 'role', case when lid = vendor then 'party' else 'line' end));
  end loop;
  v := public.post_voucher_internal(jsonb_build_object('company', c, 'base', base, 'date', jdate, 'party_ledger_id', vendor,
    'narration', coalesce(narration, ''), 'ref', coalesce(ref, ''), 'source', case when tag in ('field', 'money') then 'field' else 'purchase' end,
    'source_id', src, 'entries', e, 'moves', coalesce(moves, '[]'::jsonb)));
  update public.vouchers set tag = coalesce(post_named_journal.tag, ''), meta = post_named_journal.meta where id = v;
  return v;
end $$;
revoke execute on function public.post_named_journal(uuid, uuid, text, date, text, text, text, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;

do $$
declare r record;
begin
  for r in select distinct v.id from public.vouchers v join public.entries en on en.voucher_id = v.id join public.ledgers l on l.id = en.ledger_id
           where v.tag = 'money' and v.party_ledger_id is not null and l.name = 'Sundry Debtors' and l.kind not in ('customer', 'vendor') loop
    update public.entries en set ledger_id = v.party_ledger_id, role = 'party' from public.vouchers v, public.ledgers l
      where v.id = r.id and en.voucher_id = v.id and l.id = en.ledger_id and l.name = 'Sundry Debtors' and l.kind not in ('customer', 'vendor');
    update public.vouchers set source = 'field' where id = r.id;
    perform public.make_bills(r.id);
  end loop;
end $$;

-- the money records that are cheques not yet cleared
create or replace function public.is_pdc(d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(d->>'kind', '') = 'in' and coalesce(d->>'mode', '') = 'Cheque'
     and coalesce(d->'cheque'->>'status', 'In hand') in ('In hand', 'Deposited')
$$;

create or replace view public.pdc_cheques with (security_invoker = true) as
  select mr.company_id, mr.id, mr.no, (mr.data->>'partnerId')::uuid as ledger_id, l.name as ledger, mr.salesman_id,
         round(coalesce((mr.data->>'amount')::numeric, 0) * 100)::bigint as amount,
         coalesce(mr.data->'cheque'->>'no', '') as cheque_no, coalesce(mr.data->'cheque'->>'bank', '') as bank,
         nullif(mr.data->'cheque'->>'date', '')::date as cheque_date, coalesce(mr.data->'cheque'->>'status', 'In hand') as status,
         nullif(mr.data->>'date', '')::date as received_on, mr.vouchers
  from public.money_records mr left join public.ledgers l on l.id = (mr.data->>'partnerId')::uuid
  where mr.kind = 'payment' and public.is_pdc(mr.data) and coalesce(mr.data->>'partnerId', '') ~ '^[0-9a-f-]{36}$';

-- bill lines less what an uncleared cheque settled
create or replace view public.bill_lines_gross with (security_invoker = true) as
  select b.* from public.bill_lines b
  where b.voucher_id is null or not exists (
    select 1 from public.money_records mr
    where mr.company_id = b.company_id and mr.kind = 'payment' and b.voucher_id = any(mr.vouchers) and public.is_pdc(mr.data));

create or replace view public.bill_outstanding_gross with (security_invoker = true) as
  select b.company_id, b.ledger_id, l.name as ledger, l.kind as party_kind, b.bill,
         min(b.date) filter (where b.kind in ('new', 'adv')) as bill_date,
         max(b.due) filter (where b.kind = 'new') as due,
         min(b.no) filter (where b.kind in ('new', 'adv')) as voucher_no,
         coalesce(sum(b.amount) filter (where b.kind in ('new', 'adv')), 0) ::bigint as original,
         sum(b.amount)::bigint as pending,
         ((l.kind = 'customer') <> (sum(b.amount) > 0)) as advance
  from public.bill_lines_gross b join public.ledgers l on l.id = b.ledger_id
  group by b.company_id, b.ledger_id, l.name, l.kind, b.bill
  having sum(b.amount) <> 0;

create or replace view public.bill_on_account_gross with (security_invoker = true) as
  select ba.company_id, ba.ledger_id, l.name as ledger, l.kind as party_kind, sum(ba.amount)::bigint as amount, max(v.date) as last_date
  from public.bill_allocs ba join public.vouchers v on v.id = ba.voucher_id join public.ledgers l on l.id = ba.ledger_id
  where not v.cancelled and ba.kind = 'onacc'
    and not exists (select 1 from public.money_records mr
                    where mr.company_id = ba.company_id and mr.kind = 'payment' and ba.voucher_id = any(mr.vouchers) and public.is_pdc(mr.data))
  group by ba.company_id, ba.ledger_id, l.name, l.kind
  having sum(ba.amount) <> 0;

-- PDC a customer has given that hasn't cleared (paisa)
create or replace function public.pdc_held(lid uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(round(coalesce((mr.data->>'amount')::numeric, 0) * 100)), 0)::bigint
  from public.money_records mr join public.ledgers l on l.id = lid
  where mr.company_id = l.company_id and mr.kind = 'payment' and mr.data->>'partnerId' = lid::text and public.is_pdc(mr.data)
$$;

-- the owner checks an order when: discount over the limit, credit limit crossed, bills overdue — PDC counted as unpaid
create or replace function public.needs_owner(d uuid) returns text[]
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare doc public.sales_docs; lim numeric; maxd numeric; bal bigint; cl bigint; out text[] := '{}'; led public.ledgers; od record; pdc bigint;
begin
  select * into doc from public.sales_docs where id = d;
  select discount_limit into lim from public.company_settings where company_id = doc.company_id;
  select coalesce(max(discount_pct), 0) into maxd from public.sales_lines where doc_id = d;
  if maxd > lim then out := out || format('Discount %s%% is above the %s%% limit', trim(trailing '.' from trim(trailing '0' from maxd::text)), trim(trailing '.' from trim(trailing '0' from lim::text))); end if;
  select * into led from public.ledgers where id = doc.party_ledger_id;
  cl := led.credit_limit;
  pdc := public.pdc_held(doc.party_ledger_id);
  if cl > 0 and doc.pay_mode <> 'cash' then -- a cash sale is paid when it's invoiced
    select coalesce(balance, 0) into bal from public.ledger_balances where ledger_id = doc.party_ledger_id;
    bal := coalesce(bal, 0) + pdc;
    if bal + doc.total > cl then
      out := out || format('Credit limit crossed: balance after order %sk vs limit %sk%s', round((bal + doc.total) / 100000.0), round(cl / 100000.0),
                           case when pdc > 0 then format(' (PDC %s not counted)', public.fmt_rs(pdc)) else '' end);
    end if;
  end if;
  if led.credit_check and doc.pay_mode <> 'cash' then -- bills past their credit days
    select count(*) as n, sum(pending) as amt, max(current_date - due) as days into od
    from public.bill_outstanding_gross where ledger_id = doc.party_ledger_id and not advance and pending > 0 and due < current_date;
    if od.n > 0 then
      out := out || format('%s bill%s overdue (%s), oldest %s days past due — credit days %s%s',
        od.n, case when od.n = 1 then '' else 's' end, public.fmt_rs(od.amt::bigint), od.days, led.credit_days,
        case when pdc > 0 then format(' (PDC %s not counted)', public.fmt_rs(pdc)) else '' end);
    end if;
  end if;
  return out;
end $$;

grant select on public.pdc_cheques, public.bill_lines_gross, public.bill_outstanding_gross, public.bill_on_account_gross to authenticated;
revoke execute on function public.pdc_held(uuid) from public, anon;
grant execute on function public.pdc_held(uuid) to authenticated;

commit;
