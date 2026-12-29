begin;
-- Phase 2 · 0010 · Stock items from the app into stock_items.
-- The app saves items in its books file as before. Every change is also sent here, in batches, so the cloud
-- has the item master that sales, purchase and the salesman app (0007–0009) work from.
-- An item is matched by part no. (any case); an item without one by its description. Units, stock groups and
-- godowns the app uses are created here by name when they're missing.

-- rows: [{ part_no, description, old_part_no?, old_description?, unit, unit_decimals?, grp?, grp_parent?, godown?,
--          vat_rate?, inr_rate, landing_rate, selling_rate, mrp, reorder_qty, opening_qty, opening_value,
--          opening_cur, opening_fx, opening_frate }]          (old_* = what the item was called before a rename)
create or replace function public.upsert_stock_items(c uuid, rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; uid uuid; gid uuid; pid uuid; gdn uuid; iid uuid; added int := 0; changed int := 0;
  pn text; descr text; opn text; odesc text;
begin
  if not public.has_role(c, '{owner,supervisor,accountant,store}') then raise exception 'Your role can''t change stock items'; end if;
  for r in select * from jsonb_array_elements(coalesce(rows, '[]')) loop
    pn := coalesce(trim(r->>'part_no'), ''); descr := trim(coalesce(r->>'description', ''));
    opn := coalesce(trim(r->>'old_part_no'), pn); odesc := coalesce(trim(r->>'old_description'), descr);
    continue when descr = '';

    insert into public.units (company_id, symbol, name, decimals)
    values (c, coalesce(nullif(trim(r->>'unit'), ''), 'pcs'), coalesce(nullif(trim(r->>'unit'), ''), 'pcs'), coalesce((r->>'unit_decimals')::smallint, 0))
    on conflict (company_id, symbol) do nothing;
    select id into uid from public.units where company_id = c and symbol = coalesce(nullif(trim(r->>'unit'), ''), 'pcs');

    gid := null;
    if coalesce(trim(r->>'grp'), '') <> '' then
      pid := null;
      if coalesce(trim(r->>'grp_parent'), '') <> '' then
        insert into public.stock_groups (company_id, name) values (c, trim(r->>'grp_parent')) on conflict (company_id, name) do nothing;
        select id into pid from public.stock_groups where company_id = c and name = trim(r->>'grp_parent');
      end if;
      insert into public.stock_groups (company_id, name, parent_id) values (c, trim(r->>'grp'), pid) on conflict (company_id, name) do nothing;
      select id into gid from public.stock_groups where company_id = c and name = trim(r->>'grp');
    end if;

    gdn := null;
    if coalesce(trim(r->>'godown'), '') <> '' then
      insert into public.godowns (company_id, name) values (c, trim(r->>'godown')) on conflict (company_id, name) do nothing;
      select id into gdn from public.godowns where company_id = c and name = trim(r->>'godown');
    end if;

    -- find it under its old name first (a rename), then its new one
    select id into iid from public.stock_items
     where company_id = c and ((opn <> '' and lower(part_no) = lower(opn)) or (opn = '' and part_no = '' and lower(description) = lower(odesc)))
     limit 1;
    if iid is null then
      select id into iid from public.stock_items
       where company_id = c and ((pn <> '' and lower(part_no) = lower(pn)) or (pn = '' and part_no = '' and lower(description) = lower(descr)))
       limit 1;
    end if;

    if iid is null then
      insert into public.stock_items (company_id, part_no, description, group_id, unit_id, vat_rate, inr_rate, landing_rate, selling_rate, mrp,
                                      reorder_qty, opening_qty, opening_value, opening_godown_id, opening_cur, opening_fx, opening_frate)
      values (c, pn, descr, gid, uid, (r->>'vat_rate')::numeric, coalesce((r->>'inr_rate')::bigint, 0), coalesce((r->>'landing_rate')::bigint, 0),
              coalesce((r->>'selling_rate')::bigint, 0), coalesce((r->>'mrp')::bigint, 0), coalesce((r->>'reorder_qty')::bigint, 0),
              coalesce((r->>'opening_qty')::bigint, 0), coalesce((r->>'opening_value')::bigint, 0), gdn,
              coalesce(nullif(r->>'opening_cur', ''), 'NPR'), coalesce((r->>'opening_fx')::numeric, 1), coalesce((r->>'opening_frate')::bigint, 0));
      added := added + 1;
    else
      update public.stock_items set part_no = pn, description = descr, group_id = gid, unit_id = uid, vat_rate = (r->>'vat_rate')::numeric,
        inr_rate = coalesce((r->>'inr_rate')::bigint, 0), landing_rate = coalesce((r->>'landing_rate')::bigint, 0),
        selling_rate = coalesce((r->>'selling_rate')::bigint, 0), mrp = coalesce((r->>'mrp')::bigint, 0),
        reorder_qty = coalesce((r->>'reorder_qty')::bigint, 0), opening_qty = coalesce((r->>'opening_qty')::bigint, 0),
        opening_value = coalesce((r->>'opening_value')::bigint, 0), opening_godown_id = gdn,
        opening_cur = coalesce(nullif(r->>'opening_cur', ''), 'NPR'), opening_fx = coalesce((r->>'opening_fx')::numeric, 1),
        opening_frate = coalesce((r->>'opening_frate')::bigint, 0), active = true
      where id = iid;
      changed := changed + 1;
    end if;
  end loop;
  return jsonb_build_object('added', added, 'changed', changed);
end $$;

-- items deleted in the app: removed here too, or only switched off when sales or purchase have already used them
-- keys: [{ part_no, description }]
create or replace function public.remove_stock_items(c uuid, keys jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k jsonb; iid uuid; removed int := 0; kept int := 0;
begin
  if not public.has_role(c, '{owner,supervisor,accountant,store}') then raise exception 'Your role can''t change stock items'; end if;
  for k in select * from jsonb_array_elements(coalesce(keys, '[]')) loop
    select id into iid from public.stock_items
     where company_id = c and ((coalesce(k->>'part_no', '') <> '' and lower(part_no) = lower(k->>'part_no'))
                               or (coalesce(k->>'part_no', '') = '' and part_no = '' and lower(description) = lower(k->>'description')))
     limit 1;
    continue when iid is null;
    if exists (select 1 from public.stock_moves where item_id = iid) or exists (select 1 from public.sales_lines where item_id = iid)
       or exists (select 1 from public.purchase_lines where item_id = iid) then
      update public.stock_items set active = false where id = iid; kept := kept + 1;
    else
      delete from public.stock_items where id = iid; removed := removed + 1;
    end if;
  end loop;
  return jsonb_build_object('removed', removed, 'switched_off', kept);
end $$;

revoke execute on function public.upsert_stock_items(uuid, jsonb) from public, anon;
revoke execute on function public.remove_stock_items(uuid, jsonb) from public, anon;
grant execute on function public.upsert_stock_items(uuid, jsonb) to authenticated;
grant execute on function public.remove_stock_items(uuid, jsonb) to authenticated;
commit;
