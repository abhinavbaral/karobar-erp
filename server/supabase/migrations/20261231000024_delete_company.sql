begin;
-- Phase 2 · 0024 · The owner can delete a cloud company.
-- Two steps from the app, because the daily backups in the "books" bucket are protected while their history rows exist:
--   1. delete_company_start(c, name): the owner confirms with the company's name; the file history is dropped so the
--      app can remove the company's files from storage (its folder)
--   2. delete_company(c, name): everything of the company goes, child tables first, then the company itself
-- Only an owner of that company, and only with its exact name typed.

create or replace function public.delete_company_check(c uuid, typed text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare nm text;
begin
  select name into nm from public.companies where id = c;
  if nm is null then raise exception 'Company not found'; end if;
  if not public.has_role(c, '{owner}') then raise exception 'Only an owner of % can delete it', nm; end if;
  if lower(trim(coalesce(typed, ''))) <> lower(trim(nm)) then raise exception 'Type the company name exactly (%) to delete it', nm; end if;
end $$;

create or replace function public.delete_company_start(c uuid, typed text) returns setof text
language plpgsql security definer set search_path = '' as $$
begin
  perform public.delete_company_check(c, typed);
  return query delete from public.company_files where company_id = c returning path;
end $$;

create or replace function public.delete_company(c uuid, typed text) returns text
language plpgsql security definer set search_path = '' as $$
declare nm text;
begin
  perform public.delete_company_check(c, typed);
  select name into nm from public.companies where id = c;
  -- children before parents (several links are RESTRICT, so the order matters)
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
  delete from public.companies where id = c; -- company_data, company_og, company_settings, company_members go with it
  return nm;
end $$;

revoke execute on function public.delete_company_check(uuid, text) from public, anon, authenticated;
revoke execute on function public.delete_company_start(uuid, text) from public, anon;
revoke execute on function public.delete_company(uuid, text) from public, anon;
grant execute on function public.delete_company_start(uuid, text) to authenticated;
grant execute on function public.delete_company(uuid, text) to authenticated;
commit;
