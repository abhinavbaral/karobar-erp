begin;
-- Phase 2 · 0019 · Money left On Account pays the party's next bill by itself. Before this, a receipt larger than the
-- open bills left the extra On Account and the next invoice opened at its full amount, so the bill showed more pending
-- than the customer owed (INV-0002: Rs 3,563 pending while the balance was Rs 1,271). A named Advance still waits to be
-- set against a bill by hand, since it was paid for something particular. Bills already made are worked out again, in
-- the order they were saved; choices made on receipts and "set against a bill" journals are kept. Safe to run again.

-- a bill name not opened yet on this ledger (references to a name don't count: they may be waiting for it)
create or replace function public.free_bill_name(l uuid, want text, vno text) returns text
language sql stable security definer set search_path = '' as $$
  select case when not exists (select 1 from public.bill_allocs where ledger_id = l and kind in ('new', 'adv') and lower(bill) = lower(want)) and lower(want) <> 'opening balance'
              then want else want || ' (' || vno || ')' end;
$$;
revoke execute on function public.free_bill_name(uuid, text, text) from public, anon, authenticated;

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
        nm := public.free_bill_name(e.ledger_id, nm, vr.no);
        insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount, due)
        values (vr.company_id, vid, e.ledger_id, 'new', nm, sgn * rem, vr.date + coalesce(e.credit_days, 0));
        -- money the party left On Account pays this bill straight away (a named advance waits to be set by hand)
        select -sgn * coalesce(sum(ba.amount), 0) into take from public.bill_allocs ba join public.vouchers v on v.id = ba.voucher_id
        where ba.ledger_id = e.ledger_id and ba.kind = 'onacc' and not v.cancelled;
        take := least(rem, greatest(coalesce(take, 0), 0));
        if take > 0 then
          insert into public.bill_allocs (company_id, voucher_id, ledger_id, kind, bill, amount) values
            (vr.company_id, vid, e.ledger_id, 'onacc', '', sgn * take),
            (vr.company_id, vid, e.ledger_id, 'agst', nm, -sgn * take);
        end if;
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

do $$
declare r record;
begin
  -- work every bill out again, except the ones set by hand (adjust_bills journals)
  delete from public.bill_allocs ba using public.vouchers v where v.id = ba.voucher_id and v.tag <> 'adjust';
  for r in select v.id, v.tag from public.vouchers v where not v.cancelled order by v.company_id, v.created_at, v.no loop
    if r.tag <> 'adjust' then perform public.make_bills(r.id); end if;
  end loop;
end $$;
commit;
