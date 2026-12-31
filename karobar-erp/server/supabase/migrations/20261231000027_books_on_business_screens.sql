begin;
-- Phase 2 · 0027 · What the books sent to the cloud, seen on the business screens, and four more stock vouchers.
--
--   · books_party_vouchers: every copy the books sent (0022 receipts and payments, 0026's imported year), one row per
--     voucher and party, with what it did to that party. The business screens add it to their own sales and money, so a
--     customer's balance, ageing and the salesman app count Tally's invoices and receipts too.
--   · books_doc_lines: the goods on those sales and credit notes, for the Sales list.
--   · Rejections In / Out and Material In / Out are voucher kinds of their own here now (they were sent as receipt and
--     delivery notes).
-- Safe to run again.

-- ---------- four more voucher kinds ----------
alter table public.voucher_types drop constraint if exists voucher_types_base_check;
alter table public.voucher_types add constraint voucher_types_base_check check (base in ('sales', 'purchase', 'receipt', 'payment', 'contra',
  'journal', 'credit_note', 'debit_note', 'delivery_note', 'receipt_note', 'stock_journal', 'physical_stock', 'sales_order', 'purchase_order',
  'rejections_in', 'rejections_out', 'material_in', 'material_out'));

create or replace function public.seed_voucher_types(c uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.voucher_types (company_id, base, name, prefix, system) values
    (c, 'sales', 'Sales', 'SI', true), (c, 'purchase', 'Purchase', 'PI', true), (c, 'receipt', 'Receipt', 'RV', true),
    (c, 'payment', 'Payment', 'PV', true), (c, 'contra', 'Contra', 'CV', true), (c, 'journal', 'Journal', 'JV', true),
    (c, 'credit_note', 'Credit Note', 'CN', true), (c, 'debit_note', 'Debit Note', 'DN', true),
    (c, 'delivery_note', 'Delivery Note', 'DLN', true), (c, 'receipt_note', 'Receipt Note', 'GRN', true),
    (c, 'stock_journal', 'Stock Journal', 'SJ', true), (c, 'physical_stock', 'Physical Stock', 'PS', true),
    (c, 'sales_order', 'Sales Order', 'SO', true), (c, 'purchase_order', 'Purchase Order', 'PO', true),
    (c, 'rejections_in', 'Rejections In', 'REJECTION-IN', true), (c, 'rejections_out', 'Rejections Out', 'REJECTION-OUT', true),
    (c, 'material_in', 'Material In', 'MATERIAL-IN', true), (c, 'material_out', 'Material Out', 'MATERIAL-OUT', true)
  on conflict do nothing;
$$;
revoke execute on function public.seed_voucher_types(uuid) from public, anon, authenticated;
select public.seed_voucher_types(id) from public.companies;
-- full words for these four (if an earlier copy of this file seeded the short ones and nothing is numbered with them yet)
update public.voucher_types t set prefix = r.long_name
from (values ('rejections_in', 'RJI', 'REJECTION-IN'), ('rejections_out', 'RJO', 'REJECTION-OUT'), ('material_in', 'MIN', 'MATERIAL-IN'), ('material_out', 'MOUT', 'MATERIAL-OUT')) as r(base, short, long_name)
where t.system and t.base = r.base and t.prefix = r.short and t.next_no = 1
  and not exists (select 1 from public.voucher_types x where x.company_id = t.company_id and x.prefix = r.long_name);

-- the books send them as they are now
create or replace function public.books_voucher_post(c uuid, ref text, v jsonb, allow_negative boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  vid uuid; vno text; e jsonb; en jsonb := '[]'; lid uuid; party uuid; b jsonb; pend bigint; amt bigint; ids jsonb := '{}';
  m jsonb; mv jsonb := '[]'; iid uuid; gid uuid; trade boolean; rl text; base text := v->>'base';
begin
  if base not in ('sales', 'purchase', 'receipt', 'payment', 'contra', 'journal', 'credit_note', 'debit_note',
                  'delivery_note', 'receipt_note', 'stock_journal', 'rejections_in', 'rejections_out', 'material_in', 'material_out') then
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

-- ---------- what the books sent, for the business screens ----------
create or replace view public.books_party_vouchers with (security_invoker = true) as
  select v.company_id, v.id as voucher_id, v.base, v.no, coalesce(nullif(v.meta->>'books_no', ''), v.ref) as books_no, v.date, v.narration,
         e.ledger_id, l.kind as party_kind, sum(e.amount)::bigint as amount,
         (select coalesce(sum(abs(x.amount)), 0) from public.entries x where x.voucher_id = v.id and x.role = 'vat')::bigint as vat
  from public.vouchers v join public.entries e on e.voucher_id = v.id join public.ledgers l on l.id = e.ledger_id
  where v.source = 'books' and not v.cancelled and l.kind in ('customer', 'vendor')
  group by v.company_id, v.id, v.base, v.no, v.meta, v.ref, v.date, v.narration, e.ledger_id, l.kind
  having sum(e.amount) <> 0;

create or replace view public.books_doc_lines with (security_invoker = true) as
  select v.company_id, sm.voucher_id, sm.line, sm.item_id, sm.godown_id, abs(sm.qty)::bigint as qty, sm.rate, sm.amount
  from public.stock_moves sm join public.vouchers v on v.id = sm.voucher_id
  where v.source = 'books' and not v.cancelled and v.base in ('sales', 'credit_note');

commit;
