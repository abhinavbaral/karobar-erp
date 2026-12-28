# server/

The backend. **Not built yet** (on hold until the go-ahead). Planned: Supabase (Postgres + login), Mumbai region, Pro plan, in its own Supabase organization.

```
supabase/
  migrations/   numbered SQL files, applied in order. The only way the database changes
  functions/    edge functions (push notifications, WhatsApp reminders, scheduled jobs)
api/            optional Node/Express service, only if edge functions don't cover something
```

Rules agreed so far:
- Folder structure and schema are approved before any code or SQL is written.
- Every database change is a migration file here. Nothing is changed in the database by hand.
- Money and stock moves (approve, pack, invoice, post journal, close L/C) run as Postgres functions, each in one transaction.
- Every table has `company_id` (Karobar Khata will be sold to other businesses) and row-level security by role.
- Money as integer paisa; dates stored in AD, shown in BS or AD.
- The salesman app must work offline: entries get an ID made on the phone so a resend never saves twice.
