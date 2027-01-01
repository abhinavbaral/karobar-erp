begin;
-- Phase 2 · 0011 · Ledgers (customers, vendors, banks, everything in the books) into the cloud's ledgers table.
-- Two sources feed one row per name:
--   the books' ledgers: name, group, opening, PAN, phone, address, credit days  (upsert_ledgers)
--   the business screens' customers and vendors: town, salesman, route, shop details, credit limit (merge_partners)
-- A customer that exists only on the business side is created under Sundry Debtors (a vendor under Sundry Creditors).
-- PAN and phone from the business side only fill a gap; the books' figures win. Matching is by name, any case.

alter table public.ledgers add column if not exists sync_hash text not null default '';   -- last books copy sent
alter table public.ledgers add column if not exists og_id text not null default '';       -- the business side's id
alter table public.ledgers add column if not exists og_hash text not null default '';     -- last business copy sent
create index if not exists ledgers_og_id on public.ledgers (company_id, og_id) where og_id <> '';

-- the group for a chain of names from the top: [[name, nature], ...]  nature: A L I E
create or replace function public.group_for_chain(c uuid, chain jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare g jsonb; pid uuid := null; gid uuid; nat text;
begin
  for g in select * from jsonb_array_elements(coalesce(chain, '[]')) loop
    select id, nature into gid, nat from public.account_groups where company_id = c and lower(name) = lower(g->>0);
    if gid is null then
      nat := case g->>1 when 'A' then 'asset' when 'L' then 'liability' when 'I' then 'income' when 'E' then 'expense'
                       else coalesce((select nature from public.account_groups where id = pid), 'asset') end;
      insert into public.account_groups (company_id, name, parent_id, nature) values (c, g->>0, pid, nat) returning id into gid;
    end if;
    pid := gid;
  end loop;
  return pid;
end $$;
revoke execute on function public.group_for_chain(uuid, jsonb) from public, anon, authenticated;

-- rows: [{ name, old_name?, chain, kind, opening, pan, phone, address, country, credit_days, active, h }]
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
      insert into public.ledgers (company_id, name, group_id, kind, opening, pan, phone, address, country, credit_days, active, sync_hash)
      values (c, nm, gid, coalesce(r->>'kind', 'other'), coalesce((r->>'opening')::bigint, 0), coalesce(r->>'pan', ''), coalesce(r->>'phone', ''),
              coalesce(r->>'address', ''), coalesce(nullif(r->>'country', ''), 'Nepal'), coalesce((r->>'credit_days')::int, 0),
              coalesce((r->>'active')::boolean, true), coalesce(r->>'h', ''));
      added := added + 1;
    else
      update public.ledgers set name = nm, group_id = gid, kind = coalesce(r->>'kind', kind), opening = coalesce((r->>'opening')::bigint, 0),
        pan = coalesce(r->>'pan', ''), phone = coalesce(nullif(r->>'phone', ''), phone), address = coalesce(nullif(r->>'address', ''), address),
        country = coalesce(nullif(r->>'country', ''), 'Nepal'), credit_days = coalesce((r->>'credit_days')::int, 0),
        active = coalesce((r->>'active')::boolean, true), sync_hash = coalesce(r->>'h', '')
      where id = lid;
      changed := changed + 1;
    end if;
  end loop;
  return jsonb_build_object('added', added, 'changed', changed);
end $$;

-- ledgers deleted in the books: removed here too, or switched off when anything already uses them. Kept: the cloud's own ones.
create or replace function public.remove_ledgers(c uuid, names jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n text; lid uuid; removed int := 0; kept int := 0;
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor}') then raise exception 'Your role can''t change ledgers'; end if;
  for n in select jsonb_array_elements_text(coalesce(names, '[]')) loop
    select id into lid from public.ledgers where company_id = c and lower(name) = lower(n) and system_key is null and og_id = '';
    continue when lid is null;
    if exists (select 1 from public.entries where ledger_id = lid) or exists (select 1 from public.vouchers where party_ledger_id = lid)
       or exists (select 1 from public.sales_docs where party_ledger_id = lid) or exists (select 1 from public.purchase_docs where vendor_ledger_id = lid)
       or exists (select 1 from public.visits where party_ledger_id = lid) or exists (select 1 from public.collections where party_ledger_id = lid) then
      update public.ledgers set active = false where id = lid; kept := kept + 1;
    else
      delete from public.ledgers where id = lid; removed := removed + 1;
    end if;
  end loop;
  return jsonb_build_object('removed', removed, 'switched_off', kept);
end $$;

-- rows: [{ og_id, name, kind: customer|vendor, phone, pan, town, address, credit_limit, credit_days, currency, active, details, h }]
create or replace function public.merge_partners(c uuid, rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; lid uuid; added int := 0; changed int := 0; nm text; k text;
begin
  if not public.has_role(c, '{owner,accountant,billing,supervisor}') then raise exception 'Your role can''t change customers'; end if;
  for r in select * from jsonb_array_elements(coalesce(rows, '[]')) loop
    nm := trim(coalesce(r->>'name', ''));
    continue when nm = '';
    k := case when r->>'kind' = 'vendor' then 'vendor' else 'customer' end;
    lid := null;
    if coalesce(r->>'og_id', '') <> '' then select id into lid from public.ledgers where company_id = c and og_id = r->>'og_id'; end if;
    if lid is null then select id into lid from public.ledgers where company_id = c and lower(name) = lower(nm); end if;
    if lid is null then
      insert into public.ledgers (company_id, name, group_id, kind, phone, pan, town, address, credit_limit, credit_days, currency, active, details, og_id, og_hash)
      values (c, nm, (select id from public.account_groups where company_id = c and name = case k when 'vendor' then 'Sundry Creditors' else 'Sundry Debtors' end),
              k, coalesce(r->>'phone', ''), coalesce(r->>'pan', ''), coalesce(r->>'town', ''), coalesce(r->>'address', ''),
              coalesce((r->>'credit_limit')::bigint, 0), coalesce((r->>'credit_days')::int, 0), coalesce(nullif(r->>'currency', ''), 'NPR'),
              coalesce((r->>'active')::boolean, true), coalesce(r->'details', '{}'), coalesce(r->>'og_id', ''), coalesce(r->>'h', ''));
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
        og_id = coalesce(r->>'og_id', og_id), og_hash = coalesce(r->>'h', '')
      where id = lid;
      changed := changed + 1;
    end if;
  end loop;
  return jsonb_build_object('added', added, 'changed', changed);
end $$;

revoke execute on function public.upsert_ledgers(uuid, jsonb) from public, anon;
revoke execute on function public.remove_ledgers(uuid, jsonb) from public, anon;
revoke execute on function public.merge_partners(uuid, jsonb) from public, anon;
grant execute on function public.upsert_ledgers(uuid, jsonb) to authenticated;
grant execute on function public.remove_ledgers(uuid, jsonb) to authenticated;
grant execute on function public.merge_partners(uuid, jsonb) to authenticated;
commit;
