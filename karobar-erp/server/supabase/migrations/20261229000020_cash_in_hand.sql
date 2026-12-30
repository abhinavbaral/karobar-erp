begin;
-- Phase 2 · 0020 · An L/C margin or commission paid in cash went to a new ledger called "Cash in Hand" instead of the
-- company's Cash. It now goes to Cash. (Asking before a new ledger is made is on the screen: the journal shows which
-- ledgers would be new, lets you pick an existing one, and asks before posting.) Safe to run again.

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
      when nm in ('Sundry Creditors (Import)', 'Sundry Creditors') and vendor is not null then vendor
      when nm in ('Cash', 'Cash in Hand') then public.system_ledger(c, 'cash') -- the board calls it Cash in Hand
      when nm like 'Bank — %' then public.ensure_bank_ledger(c, substr(nm, 8))
      else public.ledger_by_name(c, nm, amt > 0) end;
    e := e || jsonb_build_array(jsonb_build_object('ledger_id', lid, 'amount', amt, 'role', case when lid = vendor then 'party' else 'line' end));
  end loop;
  v := public.post_voucher_internal(jsonb_build_object('company', c, 'base', base, 'date', jdate, 'party_ledger_id', vendor,
    'narration', coalesce(narration, ''), 'ref', coalesce(ref, ''), 'source', 'purchase', 'source_id', src, 'entries', e, 'moves', coalesce(moves, '[]'::jsonb)));
  update public.vouchers set tag = coalesce(post_named_journal.tag, ''), meta = post_named_journal.meta where id = v;
  return v;
end $$;

-- anything already posted to a stray "Cash in Hand" ledger moves to Cash, and the stray ledger goes
do $$
declare r record; cash uuid;
begin
  for r in select l.id, l.company_id from public.ledgers l
           where lower(l.name) = 'cash in hand' and l.id <> public.system_ledger(l.company_id, 'cash') loop
    cash := public.system_ledger(r.company_id, 'cash');
    update public.entries set ledger_id = cash where ledger_id = r.id;
    update public.bill_allocs set ledger_id = cash where ledger_id = r.id;
    delete from public.ledgers where id = r.id and not exists (select 1 from public.entries where ledger_id = r.id);
  end loop;
end $$;
commit;
