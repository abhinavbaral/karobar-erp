# Karobar Khata

ERP for Eastern Auto Distributors (to be sold to other Nepali businesses too): books, sales, imports and L/C, field sales.

## Folders

```
web/       the app: books (vouchers, ledgers, Day Book, TB, P&L, Balance Sheet, Tally keys) plus Cockpit,
           Sales, Purchase, Salesmen, Field sales and Reports. One codebase = the web page AND the PC screens
pc/        PC app (Windows): Electron window, installer, .kkdb company files. Loads web/'s build
mobile/    phone app (Expo): salesman, owner, supervisor
server/    backend (Supabase: migrations, edge functions; optional Express api/). Not built yet
shared/    business rules used by web, pc and mobile: store, calc, route, stock, sales, dates
docs/      INSTALL.md, HOSTING.md
scripts/   setup-windows.bat, start-windows.bat, setup.sh
```

Run `npm install` in `web/`, `pc/` and `mobile/` (each has its own packages), or `npm run setup` once from this folder.
`node_modules` stays inside those folders and is never zipped or committed. Nothing to install in the main folder, `shared/` or `server/`.

```
npm run setup      # installs web/, pc/ and mobile/
npm run dev        # the app in the browser, empty            → http://localhost:5173
npm run demo       # the app in the browser, sample company   → http://localhost:5173
npm run build:web  # the web page → web/dist-web
npm start          # serves the web page + exchange rates      → http://localhost:8080
npm run pc         # PC app with hot reload (Electron)
npm run pc:win     # Windows installer → pc/release
npm run mobile     # phone app (Expo)
```

Full installation, APK and hosting steps: **docs/INSTALL.md** (or run `scripts/setup-windows.bat`).

**For now the books and the business screens keep their own data.** An invoice on the Sales board is not yet a Sales voucher in the books; joining them comes with the backend.

## Modules

| Module | What it shows |
|---|---|
| Cockpit (owner) | Headline, sales vs last month, receivables & 60+ day dues, stock value, open LC exposure + TR loans, approvals inbox, import pipeline, field team today, reorder list, audit log |
| Sales | Quotation → Sales order → Supervisor → Owner (only if discount > limit or credit limit crossed) → Store pick → Billing invoice. Live credit check in the editor, approval trail, rejection with reason, receipts |
| Imports & LC | Import PO to Indian supplier, LC status/bank/expiry/margin, TR loan + monthly interest, customs stages, clearing costs, landed cost per piece (₹ × 1.6 + costs by value, customs VAT kept out as input tax), GRN that re-averages item cost |
| Inventory | Parts by brand/category/vehicle, two godowns, inbound qty, stock ledger, stock cover, godown transfer |
| Customers & suppliers | Credit limit use, FIFO aging buckets, statement of account; supplier payables |
| Field sales | Owner sets routes/days/stops; map of today's check-ins with times; salesman "My day" screen with check-in/out and outcome |
| Accounts | Auto-posted double entry from invoices/receipts/GRNs, day book, trial balance (balances), VAT summary |
| Reports | Sales by brand (with GM%), salesman, town, category, top parts, top customers |
| Settings | VAT, INR rate, owner-approval discount limit, role × module matrix |

## Code map

- `shared/store/seed.js` — sample data (items, customers, routes, imports, 90 days of invoices)
- `shared/store/calc.js` — all derived numbers: totals, balances, aging, landed cost, journal, trial balance
- `shared/store/sales.js` — one sale = order → challan → invoice → paid, for the Sales board
- `shared/store/store.jsx` — state + actions (each action = clone → mutate → audit log). This is the layer to swap for API calls
- `web/src/screens`, `db`, `state` — the books (vouchers, ledgers, reports), SQLite via sql.js
- `web/src/og/` — the business screens: `modules/*` one file per module, `components/`, `export/` (PDF and Excel), and `OgPages.jsx`, which puts them in the app's menu
- `pc/electron/` — the PC window, company files, printing and the Tally link; `pc/scripts/copy-web.cjs` copies `web/dist` in before packing
- The web app imports shared code as `@shared/...` and its business screens as `@og/...` (aliases in `web/vite.config.js`); the mobile app uses relative paths (`../shared/...`, see `mobile/metro.config.js`)

## Not in the demo (needed for production)

Real auth & row-level security, a backend (Express + Postgres/Supabase), BS dates (reuse HajiriKhata's calendar), GPS from the phone app, printing/PDF, IRD-compliant invoice numbering and CBMS sync, returns/credit notes, supplier payments against LC retirement, stock reservation on approval.


## Hosting (Render)
Push to GitHub, then in Render: New → Blueprint → pick the repo (uses `render.yaml`, which builds from `web/`). It runs `npm run build:web` and serves the page with `npm start`.

## Google Maps (Field sales)

Set `VITE_GOOGLE_MAPS_KEY` (see `web/.env.example`) before `npm run build` to show Google Maps in Field sales. Use a browser key with the Maps JavaScript API enabled, restricted to your domain. Without a key the app shows its simple map; the "Open in Google Maps" links work either way.
