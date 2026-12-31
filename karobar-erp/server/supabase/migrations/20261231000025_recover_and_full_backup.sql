begin;
-- Phase 2 · 0025 · A deleted company can be recovered for 30 days; a full backup carries the whole company.
--
-- Delete (owner, company name typed):
--   · the company is put aside: everyone's access is taken away (their memberships move to company_members_deleted)
--     and nothing else is touched, so Restore brings it back exactly as it was, with its daily backups
--   · after 30 days it is removed for good (checked whenever someone deletes or lists deleted companies)
--   · "delete forever" removes it at once; "delete my account too" also removes the owner's own login when they
--     have no other company (then it can't be recovered)
--   · staff logins (…@staff.easterngroupholdings.com) left with no company are removed when the company goes for good
-- Full backup: export_company(c) gives every row of the company as JSON; import_company(dump) makes a new company
-- from it for whoever restores it (the app gives the rows new ids first, so it can sit next to the original).

-- ---------- recover ----------
alter table public.companies add column if not exists deleted_at timestamptz;
alter table public.companies add column if not exists deleted_by uuid;

create table if not exists public.company_members_deleted (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null,
  role text not null,
  primary key (company_id, user_id)
);
alter table public.company_members_deleted enable row level security;
-- read only through deleted_companies(); no direct access

-- the old one-step delete (0024)
drop function if exists public.delete_company(uuid, text);

-- remove a company for good (the 0024 order: children first, RESTRICT links)
create or replace function public.purge_company(c uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uids uuid[];
begin
  select array_agg(distinct user_id) into uids from (
    select user_id from public.company_members where company_id = c
    union select user_id from public.company_members_deleted where company_id = c) x;
  delete from public.bill_allocs where company_id = c;
  delete from public.entries where company_id = c;
  delete from public.stock_moves where company_id = c;
  delete from public.sales_lines where company_id = c;
  delete from public.purchase_lines where company_id = c;
  delete from public.collections where company_id = c;
  delete from public.visits where company_id = c;
  delete from public.handovers where company_id = c;
  delete from public.field_expenses where company_id = c;
  delete from public.money_records where company_id = c;
  delete from public.notifications where company_id = c;
  delete from public.stock_requests where company_id = c;
  delete from public.sales_docs where company_id = c;
  delete from public.purchase_docs where company_id = c;
  delete from public.imports where company_id = c;
  delete from public.purchase_requests where company_id = c;
  delete from public.routes where company_id = c;
  delete from public.vouchers where company_id = c;
  delete from public.voucher_types where company_id = c;
  delete from public.salesmen where company_id = c;
  delete from public.ledgers where company_id = c;
  update public.account_groups set parent_id = null where company_id = c;
  delete from public.account_groups where company_id = c;
  delete from public.stock_items where company_id = c;
  update public.stock_groups set parent_id = null where company_id = c;
  delete from public.stock_groups where company_id = c;
  delete from public.units where company_id = c;
  delete from public.godowns where company_id = c;
  delete from public.company_files where company_id = c;
  delete from public.companies where id = c;
  -- staff logins that now belong to no company
  delete from auth.users u where u.id = any(coalesce(uids, '{}')) and lower(u.email) like '%@staff.easterngroupholdings.com'
    and not exists (select 1 from public.company_members m where m.user_id = u.id)
    and not exists (select 1 from public.company_members_deleted m where m.user_id = u.id);
end $$;
revoke execute on function public.purge_company(uuid) from public, anon, authenticated;

create or replace function public.purge_expired_companies() returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select id from public.companies where deleted_at is not null and deleted_at < now() - interval '30 days' loop
    perform public.purge_company(r.id);
  end loop;
end $$;
revoke execute on function public.purge_expired_companies() from public, anon, authenticated;

create or replace function public.delete_company(c uuid, typed text, forever boolean default false, drop_account boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare nm text; me uuid := (select auth.uid());
begin
  perform public.delete_company_check(c, typed);
  select name into nm from public.companies where id = c;
  perform public.purge_expired_companies();
  if forever or drop_account then
    perform public.purge_company(c);
  else
    insert into public.company_members_deleted (company_id, user_id, role)
      select company_id, user_id, role from public.company_members where company_id = c
      on conflict (company_id, user_id) do update set role = excluded.role;
    delete from public.company_members where company_id = c;
    update public.companies set deleted_at = now(), deleted_by = me where id = c;
  end if;
  if drop_account then
    if exists (select 1 from public.company_members where user_id = me) then
      raise exception 'You are still in other companies, so your login stays. The company is deleted.';
    end if;
    delete from public.company_members_deleted where user_id = me;
    delete from auth.users where id = me;
  end if;
  return nm;
end $$;

-- the companies this person owned and deleted in the last 30 days
create or replace function public.deleted_companies() returns table (id uuid, name text, deleted_at timestamptz, purge_on date)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.purge_expired_companies();
  return query select c.id, c.name, c.deleted_at, (c.deleted_at + interval '30 days')::date
    from public.companies c join public.company_members_deleted m on m.company_id = c.id
    where m.user_id = (select auth.uid()) and m.role = 'owner' and c.deleted_at is not null
    order by c.deleted_at desc;
end $$;

create or replace function public.restore_company(c uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare nm text;
begin
  if not exists (select 1 from public.company_members_deleted m where m.company_id = c and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Only an owner of the deleted company can restore it';
  end if;
  select name into nm from public.companies where id = c and deleted_at is not null;
  if nm is null then raise exception 'That company is not waiting in deleted companies'; end if;
  insert into public.company_members (company_id, user_id, role)
    select m.company_id, m.user_id, m.role from public.company_members_deleted m
    join auth.users u on u.id = m.user_id where m.company_id = c
    on conflict do nothing;
  delete from public.company_members_deleted where company_id = c;
  update public.companies set deleted_at = null, deleted_by = null where id = c;
  return nm;
end $$;

revoke execute on function public.delete_company(uuid, text, boolean, boolean), public.deleted_companies(), public.restore_company(uuid) from public, anon;
grant execute on function public.delete_company(uuid, text, boolean, boolean), public.deleted_companies(), public.restore_company(uuid) to authenticated;

-- ---------- full backup ----------
-- the company's tables, parents first (a restore inserts in this order)
create or replace function public.backup_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['company_settings', 'company_og', 'units', 'godowns', 'stock_groups', 'account_groups', 'stock_items', 'ledgers',
    'voucher_types', 'salesmen', 'routes', 'vouchers', 'entries', 'stock_moves', 'sales_docs', 'sales_lines', 'purchase_docs',
    'purchase_lines', 'visits', 'collections', 'field_expenses', 'handovers', 'stock_requests', 'imports', 'purchase_requests',
    'money_records', 'bill_allocs']
$$;

create or replace function public.export_company(c uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare t text; rows jsonb; out jsonb := '{}';
begin
  if not public.has_role(c, '{owner,supervisor,accountant}') then raise exception 'Only an owner, supervisor or accountant can make a full backup'; end if;
  foreach t in array public.backup_tables() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x where x.company_id = $1%s', t,
      case when t = 'bill_allocs' then ' and x.kind = ''adjust''' else '' end) into rows using c; -- the other bill links are worked out again
    out := out || jsonb_build_object(t, rows);
  end loop;
  return jsonb_build_object('format', 'karobar-cloud', 'version', 1, 'company', (select jsonb_build_object('id', id, 'name', name) from public.companies where id = c),
    'made_at', now(), 'tables', out);
end $$;

-- a new company from a full backup; the caller is its owner. The rows already carry new ids (the app swaps them).
create or replace function public.import_company(dump jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare me uuid := (select auth.uid()); cid uuid; t text; rows jsonb; cols text; acol record; nm text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if dump->>'format' <> 'karobar-cloud' then raise exception 'This is not a Karobar full backup'; end if;
  cid := (dump->'company'->>'id')::uuid;
  nm := coalesce(nullif(trim(dump->'company'->>'name'), ''), 'Restored company');
  if exists (select 1 from public.companies where id = cid) then raise exception 'This backup is already restored'; end if;
  insert into public.companies (id, name, created_by) values (cid, nm, me);
  insert into public.company_members (company_id, user_id, role) values (cid, me, 'owner');
  -- a new company comes with starter masters: the backup's own replace them
  foreach t in array (select array_agg(x order by o desc) from unnest(public.backup_tables()) with ordinality as a(x, o)) loop
    if t in ('account_groups', 'stock_groups') then execute format('update public.%I set parent_id = null where company_id = $1', t) using cid; end if;
    execute format('delete from public.%I where company_id = $1', t) using cid;
  end loop;
  foreach t in array public.backup_tables() loop
    rows := coalesce(dump->'tables'->t, '[]');
    continue when jsonb_array_length(rows) = 0;
    -- ids made by the database (bigint) and generated columns are left to it
    select string_agg(quote_ident(column_name), ', ') into cols from information_schema.columns
      where table_schema = 'public' and table_name = t and is_generated = 'NEVER' and identity_generation is null;
    -- logins: kept when they exist here, else the restorer (or none where the column allows it); a salesman's login stays with the old company
    for acol in select a.attname as col, a.attnotnull as notnull from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
                where k.contype = 'f' and k.conrelid = ('public.' || t)::regclass and k.confrelid = 'auth.users'::regclass loop
      rows := (select coalesce(jsonb_agg(case
          when t = 'salesmen' and acol.col = 'user_id' then r || jsonb_build_object(acol.col, null)
          when r->>acol.col is null or exists (select 1 from auth.users u where u.id::text = r->>acol.col) then r
          when acol.notnull then r || jsonb_build_object(acol.col, me)
          else r || jsonb_build_object(acol.col, null) end), '[]') from jsonb_array_elements(rows) r);
    end loop;
    if t in ('account_groups', 'stock_groups') then -- parents first: in without them, then linked
      execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)', t, cols, cols, t)
        using (select jsonb_agg(r || '{"parent_id": null}') from jsonb_array_elements(rows) r);
      execute format('update public.%I x set parent_id = (r->>''parent_id'')::uuid from jsonb_array_elements($1) r where x.id = (r->>''id'')::uuid and r->>''parent_id'' is not null', t) using rows;
    else
      execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)', t, cols, cols, t) using rows;
    end if;
  end loop;
  return cid;
end $$;

revoke execute on function public.export_company(uuid), public.import_company(jsonb) from public, anon;
grant execute on function public.export_company(uuid), public.import_company(jsonb) to authenticated;
commit;
