-- Phase 1: each company's data, saved whole, with a version number so two devices can't overwrite each other.
--   books   the accounting file (vouchers, ledgers, stock items), kept in the private "books" storage bucket
--   og      the business screens (sales board, purchase, salesmen, field sales), kept here as JSON
-- A save says which version it started from. If someone saved since, the save is refused and the app asks to reload.

create table public.company_data (
  company_id       uuid primary key references public.companies(id) on delete cascade,
  books_version    integer not null default 0,
  books_path       text,
  books_size       integer,
  og_version       integer not null default 0,
  og_data          jsonb,
  updated_at       timestamptz not null default now(),
  updated_by       uuid references auth.users(id),
  updated_by_email text
);

-- every saved books file. The first save of each day is kept as that day's backup; the others are replaced.
create table public.company_files (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references public.companies(id) on delete cascade,
  version     integer not null,
  path        text not null,
  size        integer,
  keep        boolean not null default false,
  saved_by    uuid references auth.users(id),
  saved_at    timestamptz not null default now(),
  unique (company_id, version)
);
create index company_files_path_idx on public.company_files (path);

alter table public.company_data enable row level security;
alter table public.company_files enable row level security;

create policy "members read their company data" on public.company_data
  for select to authenticated using ((select public.is_member(company_id)));
create policy "members read their file history" on public.company_files
  for select to authenticated using ((select public.is_member(company_id)));
-- no write policies: saves go through commit_books and save_og

-- a new company starts with an empty data row
create function public.company_data_row() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.company_data (company_id, updated_by) values (new.id, new.created_by);
  return new;
end $$;
create trigger companies_data_row after insert on public.companies
  for each row execute function public.company_data_row();

-- the salesman works in the phone app; everyone else may save the office files
create function public.can_save(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role(c) in ('owner', 'supervisor', 'accountant', 'billing', 'store'), false);
$$;

-- after uploading the books file to {company}/..., record it as the new version
create function public.commit_books(c uuid, expected integer, file_path text, file_size integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cur public.company_data; prev public.company_files; keep_it boolean; me text;
begin
  if not public.can_save(c) then raise exception 'You can''t save this company'; end if;
  if split_part(file_path, '/', 1) <> c::text then raise exception 'That file is not in this company''s folder'; end if;
  select * into cur from public.company_data where company_id = c for update;
  if cur.books_version <> expected then
    return jsonb_build_object('ok', false, 'version', cur.books_version, 'by', cur.updated_by_email, 'at', cur.updated_at);
  end if;
  select * into prev from public.company_files where company_id = c and version = cur.books_version;
  keep_it := not exists (select 1 from public.company_files f where f.company_id = c and f.keep and f.saved_at::date = now()::date);
  select email into me from auth.users where id = (select auth.uid());
  insert into public.company_files (company_id, version, path, size, keep, saved_by) values (c, expected + 1, file_path, file_size, keep_it, (select auth.uid()));
  update public.company_data set books_version = expected + 1, books_path = file_path, books_size = file_size,
    updated_at = now(), updated_by = (select auth.uid()), updated_by_email = me where company_id = c;
  return jsonb_build_object('ok', true, 'version', expected + 1,
    'drop_path', case when prev.id is not null and not prev.keep then prev.path end);
end $$;

-- save the business screens' data
create function public.save_og(c uuid, expected integer, data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cur public.company_data; me text;
begin
  if not public.can_save(c) then raise exception 'You can''t save this company'; end if;
  select * into cur from public.company_data where company_id = c for update;
  if cur.og_version <> expected then
    return jsonb_build_object('ok', false, 'version', cur.og_version, 'by', cur.updated_by_email, 'at', cur.updated_at);
  end if;
  select email into me from auth.users where id = (select auth.uid());
  update public.company_data set og_version = expected + 1, og_data = data,
    updated_at = now(), updated_by = (select auth.uid()), updated_by_email = me where company_id = c;
  return jsonb_build_object('ok', true, 'version', expected + 1);
end $$;

revoke execute on function public.can_save(uuid), public.commit_books(uuid, integer, text, integer), public.save_og(uuid, integer, jsonb) from public, anon;
grant execute on function public.can_save(uuid), public.commit_books(uuid, integer, text, integer), public.save_og(uuid, integer, jsonb) to authenticated;
revoke execute on function public.company_data_row() from public, anon, authenticated;

-- other devices hear about saves at once
alter publication supabase_realtime add table public.company_data;
