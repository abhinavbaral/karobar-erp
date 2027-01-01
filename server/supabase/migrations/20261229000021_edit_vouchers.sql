begin;
-- Phase 2 · 0021 · Change a voucher before it posts. The confirm box on a sale or purchase lets the person change each
-- voucher's ledgers, amounts, narration and date; post_with runs the same step as before (sales_save, sales_approve,
-- sales_invoice_challan, sales_return_goods, import_save) with those changes, and post_voucher_internal posts the
-- changed voucher in place of the worked-out one. Debit and credit must still match. A ledger name that doesn't exist
-- is created (the screen asks first). Stock moves are never changed here. Safe to run again.

-- the next change waiting for a voucher of this base, taken off the list
create or replace function public.take_voucher_edit(b text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare lst jsonb; i int; it jsonb;
begin
  lst := nullif(current_setting('kk.vouchers', true), '')::jsonb;
  if lst is null or jsonb_typeof(lst) <> 'array' then return null; end if;
  for i in 0 .. jsonb_array_length(lst) - 1 loop
    it := lst->i;
    if it->>'base' = b then
      perform set_config('kk.vouchers', (lst - i)::text, true);
      return it;
    end if;
  end loop;
  return null;
end $$;
revoke execute on function public.take_voucher_edit(text) from public, anon, authenticated;

-- the changed lines as entries: ledger by name (a bank line by its bank name), created if new; roles as the
-- worked-out voucher has them (party, items, vat), so reports read them the same way
create or replace function public.edit_entries(c uuid, p jsonb, lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare l jsonb; out jsonb := '[]'; lid uuid; nm text; amt bigint; party uuid := nullif(p->>'party_ledger_id', '')::uuid;
begin
  if lines is null or jsonb_typeof(lines) <> 'array' or jsonb_array_length(lines) = 0 then raise exception 'The changed voucher has no lines'; end if;
  for l in select * from jsonb_array_elements(lines) loop
    nm := trim(coalesce(l->>'name', ''));
    amt := coalesce((l->>'amount')::bigint, 0);
    continue when amt = 0;
    if nm = '' then raise exception 'A line on the changed voucher has no ledger'; end if;
    select id into lid from public.ledgers where company_id = c and lower(name) = lower(nm);
    if lid is null and coalesce(l->>'group', '') <> '' then -- a new ledger, in the group the person chose
      insert into public.ledgers (company_id, name, group_id, kind)
      select c, nm, g.id, case when g.name = 'Bank Accounts' then 'bank' else 'other' end
      from public.account_groups g where g.company_id = c and g.name = l->>'group'
      returning id into lid;
    end if;
    if lid is null then
      lid := case when coalesce((l->>'bank')::boolean, false) then public.ensure_bank_ledger(c, nm) else public.ledger_by_name(c, nm, amt > 0) end;
    end if;
    out := out || jsonb_build_array(jsonb_build_object('ledger_id', lid, 'amount', amt, 'role',
      case when lid = party then 'party' when lid = public.system_ledger(c, 'vat') then 'vat'
           when lid in (public.system_ledger(c, 'sales'), public.system_ledger(c, 'purchase')) then 'items' else 'line' end));
  end loop;
  return out;
end $$;
revoke execute on function public.edit_entries(uuid, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.post_voucher_internal(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c uuid := (p->>'company')::uuid;
  b text := p->>'base';
  vt public.voucher_types;
  vid uuid; num text; total bigint; e jsonb; m jsonb; k int := 0; short record; ov jsonb;
begin
  if c is null or b is null then raise exception 'company and base are needed'; end if;
  -- the person's own changes to this voucher, made on the screen before posting (see post_with)
  ov := public.take_voucher_edit(b);
  if ov is not null then
    p := p || jsonb_build_object('date', coalesce(nullif(ov->>'date', ''), p->>'date'), 'narration', coalesce(ov->>'narration', p->>'narration', ''),
                                 'entries', public.edit_entries(c, p, ov->'lines'));
  end if;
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

-- run one posting step with the person's changes to its vouchers. vouchers: [{ base, date, narration,
-- lines: [{ name, bank, group (for a new ledger), amount (paisa, Dr + / Cr −) }] }]. Every change must be used, or nothing is saved.
create or replace function public.post_with(fn text, args jsonb, vouchers jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; left_over jsonb;
begin
  perform set_config('kk.vouchers', coalesce(vouchers, '[]'::jsonb)::text, true);
  if fn = 'sales_save' then r := public.sales_save(args->'p');
  elsif fn = 'sales_approve' then r := to_jsonb(public.sales_approve((args->>'d')::uuid, coalesce(args->'extra', '{}'::jsonb)));
  elsif fn = 'sales_invoice_challan' then r := to_jsonb(public.sales_invoice_challan((args->>'dc_id')::uuid));
  elsif fn = 'sales_return_goods' then r := to_jsonb(public.sales_return_goods(args->'r'));
  elsif fn = 'import_save' then r := public.import_save(args->'p');
  else raise exception 'This step can''t take voucher changes';
  end if;
  left_over := nullif(current_setting('kk.vouchers', true), '')::jsonb;
  perform set_config('kk.vouchers', '', true);
  if left_over is not null and jsonb_array_length(left_over) > 0 then
    raise exception 'The % voucher you changed wasn''t made by this step — nothing was saved. Open it again.', replace(left_over->0->>'base', '_', ' ');
  end if;
  return r;
end $$;
revoke execute on function public.post_with(text, jsonb, jsonb) from public, anon;
grant execute on function public.post_with(text, jsonb, jsonb) to authenticated;
commit;
