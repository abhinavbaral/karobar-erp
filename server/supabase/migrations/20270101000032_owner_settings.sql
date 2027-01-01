-- The owner's Settings on the phone: when the books last sent anything, the company's logins and their roles,
-- the approval route the orders follow, and which parts of the salesman app the salesmen get.
begin;

-- parts of the salesman app the owner has turned off: { "stock": false, "edit_rate": false, ... } (missing = on)
alter table public.company_settings add column if not exists app_features jsonb not null default '{}'::jsonb;

create or replace function public.save_app_features(c uuid, f jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare r jsonb;
begin
  if public.role_title(c) <> 'Owner' then raise exception 'Only the owner turns parts of the app on and off'; end if;
  if jsonb_typeof(f) <> 'object' then raise exception 'Send the features as an object'; end if;
  update public.company_settings set app_features = f, updated_at = now() where company_id = c returning app_features into r;
  return r;
end $$;
revoke execute on function public.save_app_features(uuid, jsonb) from public, anon;
grant execute on function public.save_app_features(uuid, jsonb) to authenticated;

-- a change of features reaches the salesmen's phones at once
do $$ begin
  begin alter publication supabase_realtime add table public.company_settings; exception when others then null; end;
end $$;

create or replace function public.owner_settings_info(c uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
begin
  perform public.office_check(c);
  return jsonb_build_object(
    'company', (select jsonb_build_object('id', co.id, 'name', co.name, 'since', co.created_at, 'code', to_jsonb(co)->>'code') from public.companies co where co.id = c),
    -- the books send each voucher as it is saved; this is the newest that arrived
    'books_at', (select max(created_at) from public.vouchers where company_id = c and source = 'books'),
    'books_vouchers', (select count(*) from public.vouchers where company_id = c and source = 'books' and not cancelled),
    'app_at', (select max(created_at) from public.vouchers where company_id = c and source <> 'books'),
    'ledgers', (select count(*) from public.ledgers where company_id = c),
    'items', (select count(*) from public.stock_items where company_id = c),
    'me', (select jsonb_build_object('email', u.email, 'role', m.role) from public.company_members m join auth.users u on u.id = m.user_id where m.company_id = c and m.user_id = auth.uid()),
    'members', coalesce((select jsonb_agg(jsonb_build_object('login', replace(u.email, '@staff.easterngroupholdings.com', ''), 'role', m.role, 'since', m.added_at,
        'salesman', (select s.name from public.salesmen s where s.company_id = c and s.user_id = m.user_id)) order by array_position(array['owner','supervisor','accountant','billing','store','salesman'], m.role), u.email)
      from public.company_members m join auth.users u on u.id = m.user_id where m.company_id = c), '[]'),
    'order_route', (select order_route from public.company_settings where company_id = c),
    'discount_limit', (select discount_limit from public.company_settings where company_id = c),
    'app_features', (select app_features from public.company_settings where company_id = c));
end $$;
revoke execute on function public.owner_settings_info(uuid) from public, anon;
grant execute on function public.owner_settings_info(uuid) to authenticated;

commit;
