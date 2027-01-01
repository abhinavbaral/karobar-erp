begin;
-- Phase 2 · 0022 · Receipts and payments typed in the books (F6 / F5) reach the cloud. The books keep their own voucher;
-- a copy is posted here (source 'books', so the books don't show it twice), with the books' bill-wise choices, so
-- Outstanding Bills, advances, ledger balances and the salesman app see the money. Altering the voucher in the books
-- replaces the copy; cancelling or deleting it there cancels the copy. Safe to run again.

create index if not exists vouchers_books_ref on public.vouchers (company_id, (meta->>'books_ref')) where source = 'books';

-- p: { company, ref (the books' own key for the voucher), voucher: null (gone) | { base: receipt|payment, date, no,
--      narration, party (ledger name), entries: [{ name, amount (paisa, Dr + / Cr −) }],
--      bills: [{ name (ledger), kind new|agst|adv|onacc, bill, amount (paisa, as on the ledger), due }] } }
create or replace function public.books_money_sync(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  c uuid := (p->>'company')::uuid; ref text := p->>'ref'; v jsonb := p->'voucher'; old uuid; vid uuid; vno text;
  e jsonb; en jsonb := '[]'; lid uuid; party uuid; b jsonb; pend bigint; amt bigint; ids jsonb := '{}';
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor}') then raise exception 'Your role can''t post receipts or payments'; end if;
  if coalesce(ref, '') = '' then raise exception 'The voucher has no key'; end if;
  -- the copy posted before: cancelled (an alteration posts it again below)
  for old in select id from public.vouchers where company_id = c and source = 'books' and meta->>'books_ref' = ref and not cancelled loop
    update public.vouchers set cancelled = true, cancel_note = case when v is null then 'Cancelled or deleted in the books' else 'Altered in the books' end where id = old;
  end loop;
  if v is null or jsonb_typeof(v) = 'null' then return jsonb_build_object('ok', true); end if;
  if v->>'base' not in ('receipt', 'payment') then raise exception 'Only receipts and payments go to the cloud from the books'; end if;

  -- ledgers by name (the books' ledgers reach the cloud on their own, a moment after they're made)
  for e in select * from jsonb_array_elements(coalesce(v->'entries', '[]')) loop
    select id into lid from public.ledgers where company_id = c and lower(name) = lower(trim(e->>'name'));
    if lid is null then raise exception 'Ledger "%" isn''t in the cloud yet — it goes up a moment after it''s made; this voucher will be sent again', e->>'name'; end if;
    ids := ids || jsonb_build_object(lower(trim(e->>'name')), lid);
    en := en || jsonb_build_array(jsonb_build_object('ledger_id', lid, 'amount', (e->>'amount')::bigint, 'role', 'line'));
  end loop;
  if coalesce(v->>'party', '') <> '' then select id into party from public.ledgers where company_id = c and lower(name) = lower(trim(v->>'party')); end if;
  en := (select jsonb_agg(case when (x->>'ledger_id')::uuid = party then x || '{"role":"party"}' else x end) from jsonb_array_elements(en) x);

  vid := public.post_voucher_internal(jsonb_build_object('company', c, 'base', v->>'base', 'date', v->>'date', 'party_ledger_id', party,
    'narration', coalesce(v->>'narration', ''), 'ref', coalesce(v->>'no', ''), 'source', 'books', 'entries', en));
  update public.vouchers set meta = jsonb_build_object('books_ref', ref, 'books_no', v->>'no'), tag = 'books' where id = vid returning no into vno;

  -- the books' bill-wise choices. A bill the cloud doesn't have open goes On Account (it was the books' own bill).
  -- Ledgers with no choices are left to the cloud's own rule (oldest bills first), at the end of this save.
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
revoke execute on function public.books_money_sync(jsonb) from public, anon;
grant execute on function public.books_money_sync(jsonb) to authenticated;
commit;
