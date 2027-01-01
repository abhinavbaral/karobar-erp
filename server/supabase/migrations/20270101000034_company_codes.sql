-- Each company gets a short code (ead, emco …) and its staff usernames carry it: shiva.ead, shiva.emco. Two
-- companies can then both have a "shiva". Usernames are still kept as <name>.<code>@staff.easterngroupholdings.com
-- (no mail ever goes there); the "staff" edge function makes them and renames them when the code changes.
begin;

alter table public.companies add column if not exists code text;

-- a code from the name: the first letters of its words (Eastern Auto Distributors -> ead), or the first word
-- when the name is one word; a number on the end if another company has it already
create or replace function public.code_from_name(nm text, own uuid default null) returns text
language plpgsql stable set search_path = '' as $$
declare w text[]; base text; k int := 1; out text;
begin
  w := array(select x from regexp_split_to_table(lower(regexp_replace(coalesce(nm, ''), '(private|pvt\.?|limited|ltd\.?|\d+-\d+)', ' ', 'gi')), '[^a-z0-9]+') x where x <> '' and x not in ('and', 'of', 'the', '&'));
  base := case when coalesce(array_length(w, 1), 0) = 0 then 'co'
               when array_length(w, 1) = 1 then left(w[1], 8)
               else left((select string_agg(left(x, 1), '') from unnest(w) x), 8) end;
  if base !~ '^[a-z]' then base := 'c' || base; end if;
  if length(base) < 2 then base := base || 'co'; end if;
  out := base;
  while exists (select 1 from public.companies where code = out and id is distinct from own) loop k := k + 1; out := base || k; end loop;
  return out;
end $$;
revoke execute on function public.code_from_name(text, uuid) from public, anon, authenticated;

update public.companies set code = public.code_from_name(name, id) where code is null;
alter table public.companies alter column code set not null;
do $$ begin
  alter table public.companies add constraint companies_code_format check (code ~ '^[a-z][a-z0-9]{1,9}$');
exception when duplicate_object then null; end $$;
create unique index if not exists companies_code on public.companies (code);

-- a new company gets its code from its name; the owner can change it later (People on the website)
create or replace function public.companies_code_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.code is null or new.code = '' then new.code := public.code_from_name(new.name, new.id); end if;
  new.code := lower(new.code);
  return new;
end $$;
drop trigger if exists companies_code on public.companies;
create trigger companies_code before insert on public.companies for each row execute function public.companies_code_trg();

-- the owner checks a new code before the edge function renames the logins with it
create or replace function public.company_code_free(c uuid, new_code text) returns text
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare k text := lower(trim(coalesce(new_code, '')));
begin
  if not public.is_owner(c) then raise exception 'Only the owner changes the company code'; end if;
  if k !~ '^[a-z][a-z0-9]{1,9}$' then raise exception 'The code: 2 to 10 letters or numbers, starting with a letter (e.g. ead)'; end if;
  if exists (select 1 from public.companies where code = k and id <> c) then raise exception 'Another company already uses the code %', k; end if;
  return k;
end $$;
revoke execute on function public.company_code_free(uuid, text) from public, anon;
grant execute on function public.company_code_free(uuid, text) to authenticated;

commit;
