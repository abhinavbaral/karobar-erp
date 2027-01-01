-- Phase 1: the private "books" bucket. Files live at {company_id}/books-v{n}-{random}.kkdb.
-- Members can read and upload in their own company's folder. A file kept as a daily backup can't be deleted from the app.

insert into storage.buckets (id, name, public, file_size_limit)
values ('books', 'books', false, 52428800)  -- 50 MB per file
on conflict (id) do nothing;

-- the company folder of an object path, or null when it isn't a company id
create function public.path_company(object_name text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return split_part(object_name, '/', 1)::uuid;
exception when others then
  return null;
end $$;
grant execute on function public.path_company(text) to authenticated;

create policy "members read their company's books files" on storage.objects
  for select to authenticated
  using (bucket_id = 'books' and (select public.is_member(public.path_company(name))));

create policy "savers upload books files to their company's folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'books' and (select public.can_save(public.path_company(name))));

create policy "savers remove replaced books files, never daily backups" on storage.objects
  for delete to authenticated
  using (bucket_id = 'books' and (select public.can_save(public.path_company(name)))
         and not exists (select 1 from public.company_files f where f.path = name and f.keep));
