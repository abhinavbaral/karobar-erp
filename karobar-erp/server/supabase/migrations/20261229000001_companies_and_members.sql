-- Phase 1: companies and who can open them.
-- A person signs in with Supabase Auth (email + password). They see a company only if they are a member of it.
-- Members are added and removed only through the functions below, and only by an owner.

create table public.companies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  created_by  uuid not null default auth.uid() references auth.users(id),
  created_at  timestamptz not null default now()
);

create table public.company_members (
  company_id  uuid not null references public.companies(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null check (role in ('owner', 'supervisor', 'accountant', 'billing', 'store', 'salesman')),
  added_at    timestamptz not null default now(),
  primary key (company_id, user_id)
);
create index company_members_user_idx on public.company_members (user_id);

alter table public.companies enable row level security;
alter table public.company_members enable row level security;

-- membership checks, used by every policy. security definer so a policy on company_members
-- can ask about company_members without going round in a circle.
create function public.is_member(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_members m where m.company_id = c and m.user_id = (select auth.uid()));
$$;

create function public.is_owner(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_members m where m.company_id = c and m.user_id = (select auth.uid()) and m.role = 'owner');
$$;

create function public.my_role(c uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.company_members m where m.company_id = c and m.user_id = (select auth.uid());
$$;

revoke execute on function public.is_member(uuid), public.is_owner(uuid), public.my_role(uuid) from public, anon;
grant execute on function public.is_member(uuid), public.is_owner(uuid), public.my_role(uuid) to authenticated;

create policy "members see their companies" on public.companies
  for select to authenticated using ((select public.is_member(id)));
create policy "owners rename their companies" on public.companies
  for update to authenticated using ((select public.is_owner(id))) with check ((select public.is_owner(id)));

create policy "members see who else is in the company" on public.company_members
  for select to authenticated using ((select public.is_member(company_id)));
-- no insert / update / delete policies: changes go through the functions below

-- create a company: the person creating it becomes its owner
create function public.create_company(company_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  if (select auth.uid()) is null then raise exception 'Sign in first'; end if;
  if length(trim(coalesce(company_name, ''))) = 0 then raise exception 'Give the company a name'; end if;
  insert into public.companies (name, created_by) values (trim(company_name), (select auth.uid())) returning id into cid;
  insert into public.company_members (company_id, user_id, role) values (cid, (select auth.uid()), 'owner');
  return cid;
end $$;

-- add someone who already has an account, or change their role
create function public.add_member(c uuid, member_email text, member_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.is_owner(c) then raise exception 'Only an owner can add people'; end if;
  if member_role not in ('owner', 'supervisor', 'accountant', 'billing', 'store', 'salesman') then raise exception 'Unknown role %', member_role; end if;
  select u.id into uid from auth.users u where lower(u.email) = lower(trim(member_email));
  if uid is null then raise exception 'No account with the email %. Ask them to sign up first.', member_email; end if;
  if uid = (select auth.uid()) and member_role <> 'owner'
     and not exists (select 1 from public.company_members m where m.company_id = c and m.role = 'owner' and m.user_id <> uid) then
    raise exception 'The company needs at least one owner';
  end if;
  insert into public.company_members (company_id, user_id, role) values (c, uid, member_role)
  on conflict (company_id, user_id) do update set role = excluded.role;
end $$;

create function public.remove_member(c uuid, member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner(c) then raise exception 'Only an owner can remove people'; end if;
  if not exists (select 1 from public.company_members m where m.company_id = c and m.role = 'owner' and m.user_id <> member) then
    raise exception 'The company needs at least one owner';
  end if;
  delete from public.company_members m where m.company_id = c and m.user_id = member;
end $$;

-- members with their emails (auth.users is not readable from the app)
create function public.list_members(c uuid) returns table (user_id uuid, email text, role text, added_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_member(c) then raise exception 'Not a member of this company'; end if;
  return query select m.user_id, u.email::text, m.role, m.added_at
    from public.company_members m join auth.users u on u.id = m.user_id
    where m.company_id = c order by m.added_at;
end $$;

revoke execute on function public.create_company(text), public.add_member(uuid, text, text), public.remove_member(uuid, uuid), public.list_members(uuid) from public, anon;
grant execute on function public.create_company(text), public.add_member(uuid, text, text), public.remove_member(uuid, uuid), public.list_members(uuid) to authenticated;
