-- Phase 1: keep the business screens' JSON out of company_data, so the realtime notice other devices get
-- on every save stays small (version numbers only) even with thousands of parts.

create table public.company_og (
  company_id  uuid primary key references public.companies(id) on delete cascade,
  data        jsonb not null,
  saved_at    timestamptz not null default now()
);
alter table public.company_og enable row level security;
create policy "members read their business data" on public.company_og
  for select to authenticated using ((select public.is_member(company_id)));

insert into public.company_og (company_id, data)
  select company_id, og_data from public.company_data where og_data is not null;
alter table public.company_data drop column og_data;

create or replace function public.save_og(c uuid, expected integer, data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cur public.company_data; me text;
begin
  if not public.can_save(c) then raise exception 'You can''t save this company'; end if;
  select * into cur from public.company_data where company_id = c for update;
  if cur.og_version <> expected then
    return jsonb_build_object('ok', false, 'version', cur.og_version, 'by', cur.updated_by_email, 'at', cur.updated_at);
  end if;
  select email into me from auth.users where id = (select auth.uid());
  insert into public.company_og (company_id, data, saved_at) values (c, data, now())
    on conflict (company_id) do update set data = excluded.data, saved_at = excluded.saved_at;
  update public.company_data set og_version = expected + 1,
    updated_at = now(), updated_by = (select auth.uid()), updated_by_email = me where company_id = c;
  return jsonb_build_object('ok', true, 'version', expected + 1);
end $$;
