# Karobar Khata: the app (web page and PC screens)

One React codebase. `npm run build:web` makes the web page; `../pc` wraps `npm run build` in the Windows app.

- **Business screens** (Cockpit, Sales, Purchase, Salesmen, Field sales, Reports) live in `src/og` (imported as `@og`) and run on the shared rules in `../shared`, which the phone app uses too.
  - **Cockpit** is the home screen (Alt+H). The Tally Gateway letters still work on it.
  - **Sales:** Customers · Quotations · Sales · Sales Returns. **Purchase:** Vendors · Expenses · Recurring Expenses · Purchase Request · Request for Quotes · Purchase Orders.
- **Books** (vouchers, ledgers, Day Book, Trial Balance, P&L, Balance Sheet…), Tally style: double-entry, 13% VAT, Bikram Sambat dates, Shrawan–Ashadh fiscal year. They started as LekhaKhata; the LekhaKhata project itself is kept separately for its own client.

**For now the two halves keep their own data.** An invoice raised on the Sales board is not yet a Sales voucher in the books. Joining them comes with the backend (`../server`).

How the styles stay apart: the business screens' stylesheet is scoped under `.og` and the books' stylesheet skips anything inside `.og` (see `vite.config.js`), so each half keeps its own look.

Two builds:
- **PC app** (`../pc`: Electron, Windows installer). Works fully offline. Each company is one `.kkdb` file (SQLite).
- **Web page** (`dist-web`). Opens a sample company, data stays in the browser.

## Run it

```powershell
npm install
npm run dev          # in the browser, empty
npm run dev:demo     # in the browser, with the sample company
npm test             # accounting engine tests (node:test)
npm start            # serves the built web page + /api/forex (exchange rates) on :8080
```

The PC app with hot reload: `npm run dev` in `../pc` (starts this dev server and Electron together).

## Ship it

```powershell
npm run build:web    # -> dist-web\  (the web page, static files; host anywhere)
cd ..\pc
npm run dist:win     # -> pc\release\Karobar Khata Setup 0.1.0.exe
```

Web page on Render: the Blueprint in `../render.yaml`, or a **Static Site** with build command `npm install && npm run build:web` and publish directory `dist-web`.

## Keys

| Key | Does |
|---|---|
| F4 / F5 / F6 / F7 / F8 / F9 | Contra / Payment / Receipt / Journal / Sales / Purchase (also switches type inside a voucher) |
| Enter | next field. On the last amount: new line. On a blank ledger line: jump to narration. In narration: save |
| Ctrl+A or Ctrl+S | save (voucher, ledger, group, company) |
| Alt+C | create a ledger from inside any ledger box, or on the Ledgers screen |
| Alt+X | cancel the voucher you are altering |
| Alt+V | VAT on / off in sales and purchase |
| Esc | back (asks first if a voucher has unsaved changes) |
| Alt+F2 or F2 | change period |
| Ctrl+K | go to any report, voucher type or ledger |
| Alt+H / D / B / P / T / S / L / G / K | Dashboard, Day Book, Balance Sheet, P&L, Trial Balance, Ledger statement, Ledgers, Groups, Company |
| ↑ ↓ Enter | move through any list and open the row (drill down from Day Book and statements into vouchers) |

Amount boxes take maths: `=1200*3`. Date boxes take `2083-09-04`, `9-4` (this year), or `4` (this month). ↑ / ↓ move the date a day.

## What's in v0.1

- Tally's predefined groups (Capital, Loans, Current Liabilities, Sundry Debtors/Creditors, Sales/Purchase, Direct/Indirect…) plus your own sub-groups
- Ledgers with opening balances, PAN, phone, address
- Vouchers: Contra, Payment, Receipt, Journal, Sales, Purchase. Numbered per type per fiscal year (SI-0001, PV-0001…)
- VAT on sales/purchase into one VAT ledger (output − input = payable)
- Reports: Dashboard, Day Book, Ledger statement with running balance, Trial Balance, Profit & Loss (Trading + P&L), Balance Sheet. Groups expand down to ledgers, ledgers open their statement, statement rows open the voucher
- Closing stock entered by value (inventory is off in this version, same as Tally without inventory)
- Fiscal-year rollover: income/expense restart each year and their balance moves to Profit & Loss A/c
- Nothing is hard-deleted. Vouchers are cancelled, not removed. Every create/alter/cancel is in the audit trail (Company screen)
- Desktop files live in `Documents\Karobar Khata\`, with one automatic copy per company per day in `backups\`. Company → Download backup makes a portable `.kkdb`

## Security (Company screen)

Turn security on and the company file is **encrypted** (AES-256-GCM). Each user opens it with their own password; no password is stored anywhere, it is what unlocks the file.

| Role | Can |
|---|---|
| Owner | everything, including users, security and company details |
| Accountant | enter, alter, cancel vouchers; ledgers and groups; all reports; backups |
| Data entry | enter new vouchers and ledgers; Day Book. No altering, cancelling or financial reports |
| Viewer | reports only |

- Roles are checked inside the accounting engine, not just hidden on screen.
- The audit trail records which user did each thing.
- Auto-lock after 5–60 minutes idle (default 10), or the Lock button in the top bar.
- 5 wrong passwords in a row → 30-second wait each try.
- **Recovery key**: shown once when security is turned on. If every owner forgets their password it is the only way in. Without it nobody can open the books. Write it on paper.
- Daily backups and downloaded backups are encrypted too. Backups downloaded *before* turning security on are not, delete them.
- Still visible without logging in: the company name and last entry date on the company list.

## Import from Tally or Busy (Masters → Import)

Brings in groups, ledgers and opening balances, with a preview before anything is saved.

| From | How to export | What comes across |
|---|---|---|
| Tally | Gateway → Export → Masters, format XML (UTF-16 is fine) | groups with their parents, ledgers, opening balances, PAN, address, phone |
| Tally / Busy / anything | ledger or account list as Excel .xlsx or CSV | name, group, opening balance (with Dr/Cr, or Debit and Credit columns), PAN, address, phone |

- Tally and Busy group names are translated (e.g. Busy “Expenses (Indirect/Admn.)” → Indirect Expenses). Their own groups are created under the right parent; anything uncertain is marked “guessed” and can be changed.
- Errors (no group, duplicate names, bad amounts) are listed and skipped; the rest imports in one go and is logged in the audit trail.
- Ledgers that already exist: update or leave alone. A “swap Dr/Cr” switch fixes files exported with reversed signs.
- Opening balances are as on the day the books begin. Switching mid-year: use the balances on the day before, income and expenses included; in the first year these count as this year’s figures.
- Old .xls files: open in Excel and Save As .xlsx or CSV.

### Vouchers (Import → Vouchers tab)

| From | How | Notes |
|---|---|---|
| Tally | Export → Transactions (Day Book), XML | every entry exactly as in Tally (discounts, round-off, several taxes); cancelled and optional vouchers left out; Credit/Debit Notes come in as journals for now |
| Spreadsheet | the template (Date, Voucher Type, Voucher No, Party, Ledger, Amount, Dr/Cr, VAT, Ref, Narration) | rows with the same type + number make one voucher; dates in BS or AD; VAT “Yes” adds the VAT rate |

- Re-importing a file skips what came in before, so a daily or weekly export can be imported again safely.
- Vouchers whose ledgers don’t exist yet are listed and skipped; create or import those ledgers and choose the file again.
- All ready vouchers go in together, or none do.
- An imported Tally voucher the form can’t show exactly (e.g. with a discount line) opens read-only; cancel and re-enter it to change it.

## How it's built

```
src/db/schema.js     tables, default groups, voucher types
src/db/book.js       one company: ledgers, groups, voucher posting rules, audit log
src/db/reports.js    balances, Day Book, statement, TB, P&L, BS, dashboard
src/lib/nepdate.js   BS <-> AD, fiscal year
src/lib/money.js     paisa integers, en-IN formatting, safe calculator
src/screens/         React screens
electron/            main process (app:// protocol, file storage) and preload bridge
tests/core.test.mjs  engine tests
```

- Money is stored as integer **paisa**, so totals never drift.
- SQLite runs as WebAssembly (sql.js) in both builds, so the PC app needs no native modules to compile on Windows. The whole company sits in memory and is written to disk 300 ms after each change (atomic write). That's fine up to tens of thousands of vouchers. Past that, move the PC build to `better-sqlite3` in the main process.

## Not yet (next candidates)

- Printable sales invoice / PDF
- Sales & purchase VAT registers (IRD format) and the annex 13 style VAT return summary
- Bill-wise tracking (which invoice a receipt settles) and party ageing
- Inventory (items, godowns, stock valuation)
- CBMS sync. Only needed above the IRD turnover threshold, and the software then has to be IRD-certified
