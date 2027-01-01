# shared/

Business logic used by every Karobar Khata app: web (and so the PC app) and mobile. One copy, so a rule changed here changes everywhere.

- `store/store.jsx` — state and every action (save order, approve, pack, invoice, post journal…)
- `store/calc.js` — totals, balances, ageing, landed cost, journal, trial balance
- `store/route.js` — order approval route
- `store/stock.js`, `field.js`, `groups.js`, `sales.js` — stock, field sales, ledger groups, the Sales board's order → challan → invoice → paid
- `store/seed.js`, `demoImport.json` — demo data
- `lib/format.js`, `lib/bs.js` — money, dates and Bikram Sambat

Rules for this folder:
- No screens and nothing that only works in a browser or only on a phone. PDF and Excel exports live in `web/src/og/export/`.
- Packages used here (`react`, `nepali-date-converter`) must be installed in every app that uses `shared/`.
- Web imports it as `@shared/...` (alias in `web/vite.config.js`). Mobile imports it as `../shared/...` (`mobile/metro.config.js` watches the project folder).
- When the backend starts, the money and stock rules move into Postgres functions in `server/supabase/`. `store.jsx` then calls them instead of changing local data.
