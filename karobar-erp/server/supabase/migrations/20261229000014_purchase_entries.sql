begin;
-- Phase 2 · 0014 · Purchase entries and purchase returns from the import flow into the cloud books and stock.
-- The import flow itself (PO, proforma, L/C, tracking, the custom sheet) stays on the business screens: one or two people
-- run it, so it doesn't need the database to referee. What other people's screens depend on goes to the cloud the moment
-- it happens:
--   · the purchase entry (step 7): stock comes in at the landed rate of each part, and the entry the board already makes
--     (Inventory, shortage claim, input VAT, the vendor, clearing & duty payable, L/C commission / insurance cleared)
--   · a purchase return or shortage claim (step 8): stock goes back out, the vendor owes us
-- The app sends the lines by ledger name, as the board's journal shows them. "Inventory" posts to Purchase, input VAT to VAT,
-- "Sundry Creditors (Import)" to the vendor's own ledger; any other name is found or made (debits under Current Assets,
-- credits under Current Liabilities, a loss under Indirect Expenses).

create or replace function public.ledger_by_name(c uuid, lname text, debit boolean) returns uuid
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare l uuid; grp text;
begin
  select id into l from public.ledgers where company_id = c and lower(name) = lower(trim(lname));
  if l is not null then return l; end if;
  grp := case when lname ilike 'loss%' or lname ilike 'expense%' then 'Indirect Expenses' when debit then 'Current Assets' else 'Current Liabilities' end;
  insert into public.ledgers (company_id, name, group_id, kind)
  values (c, trim(lname), (select id from public.account_groups where company_id = c and name = grp), 'other') returning id into l;
  return l;
end $$;
revoke execute on function public.ledger_by_name(uuid, text, boolean) from public, anon, authenticated;

-- p: { company, base: purchase|debit_note, ref, date, narration, vendor_ledger_id,
--      lines: [{ name, dr, cr }] (paisa), moves: [{ item_id, godown_id, qty (thousandths, + in / − out), rate, amount }] }
create or replace function public.post_purchase_doc(p jsonb) returns uuid
language plpgsql security definer set search_path = '' set plpgsql.variable_conflict = 'use_variable' as $$
declare c uuid := (p->>'company')::uuid; b text := p->>'base'; l jsonb; e jsonb := '[]'::jsonb; lid uuid; amt bigint; v uuid; nm text;
begin
  if not public.has_role(c, '{owner,supervisor}') then raise exception 'Only the owner or the supervisor can take stock in'; end if;
  if b not in ('purchase', 'debit_note') then raise exception 'Only a purchase entry or a purchase return goes here'; end if;
  if coalesce(p->>'ref', '') = '' then raise exception 'The entry needs its number'; end if;
  if exists (select 1 from public.vouchers where company_id = c and source = 'purchase' and ref = p->>'ref' and base = b and not cancelled) then
    raise exception '% is already posted', p->>'ref';
  end if;
  if not exists (select 1 from public.ledgers where id = (p->>'vendor_ledger_id')::uuid and company_id = c) then raise exception 'Pick the vendor'; end if;
  for l in select * from jsonb_array_elements(coalesce(p->'lines', '[]')) loop
    amt := coalesce((l->>'dr')::bigint, 0) - coalesce((l->>'cr')::bigint, 0);
    continue when amt = 0;
    nm := l->>'name';
    lid := case
      when nm = 'Inventory' then public.system_ledger(c, 'purchase')
      when nm in ('VAT Receivable (Input)', 'VAT Payable (Output)') then public.system_ledger(c, 'vat')
      when nm = 'Sundry Creditors (Import)' then (p->>'vendor_ledger_id')::uuid
      else public.ledger_by_name(c, nm, amt > 0) end;
    e := e || jsonb_build_array(jsonb_build_object('ledger_id', lid, 'amount', amt, 'role', case when lid = (p->>'vendor_ledger_id')::uuid then 'party' else 'line' end));
  end loop;
  v := public.post_voucher_internal(jsonb_build_object(
    'company', c, 'base', b, 'date', coalesce(p->>'date', current_date::text), 'party_ledger_id', p->>'vendor_ledger_id',
    'narration', coalesce(p->>'narration', ''), 'ref', p->>'ref', 'source', 'purchase',
    'entries', e, 'moves', coalesce(p->'moves', '[]'::jsonb)));
  return v;
end $$;
revoke execute on function public.post_purchase_doc(jsonb) from public, anon;
grant execute on function public.post_purchase_doc(jsonb) to authenticated;
commit;
