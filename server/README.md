# server/

The backend: Supabase project **karobar-khata** (ref `ppzmnugsqxuruaihmyxk`, Mumbai), in the Eastern Auto Distributors org, Free plan for now.

```
supabase/
  migrations/   numbered SQL files, applied in order. The only way the database changes
  functions/    edge functions (later: push notifications, WhatsApp reminders, scheduled jobs)
api/            optional Node/Express service, only if edge functions don't cover something
```

## Phase 1 (live): Karobar cloud, whole-company sync

Each company's data is saved whole, with a version number, so it opens on any device after signing in.

| Migration | What it adds |
|---|---|
| `20261229000001_companies_and_members.sql` | `companies`, `company_members` (owner · supervisor · accountant · billing · store · salesman), `create_company`, `add_member`, `remove_member`, `list_members` |
| `20261229000002_company_data_and_versions.sql` | `company_data` (versions), `company_files` (every books file; the first save of each day is kept as a backup), `commit_books`, `save_og`, realtime on `company_data` |
| `20261229000003_books_bucket.sql` | private `books` storage bucket, `{company_id}/books-v{n}-{random}.kkdb`, members only; daily backups can't be deleted from the app |
| `20261229000004_og_data_table.sql` | the business screens' JSON in `company_og`, so realtime notices stay small |

How a save works: the app uploads the books file, then `commit_books(company, version it started from, path)`. If another device saved since, the
function refuses and the app asks: load theirs, or keep mine. Other devices get a realtime notice and load the new copy themselves.

Row-level security on every table and the bucket: a person sees a company only if they are a member. Only owners add or remove people.
The salesman role can't save the office files (the phone app will get its own tables in Phase 2).

The web app turns on cloud mode on easterngroupholdings.com, with `?cloud` in the address, or after "Sign in to Karobar cloud" on the company list.
Everywhere else (the workers.dev address, the PC app until signed in) it keeps working on the device only.

## Phase 2 (later): proper tables, screen by screen

Vouchers, ledgers, items, orders as their own tables, so several people can work at the same time and the salesman app's orders land live.

## Rules

- Folder structure and schema are approved before any code or SQL is written.
- Every database change is a migration file here. Nothing is changed in the database by hand.
- Money and stock moves run as Postgres functions, each in one transaction.
- Every table has `company_id` and row-level security by role.
- Money as integer paisa; dates stored in AD, shown in BS or AD.
