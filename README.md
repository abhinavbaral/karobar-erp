# Inventory Intelligence for Karobar Khata

A drop-in module: one master decision report (what to order, how much, by when, why; what to push or liquidate) and
14 analyses (ABC, XYZ, FSN, VED, Croston forecast, vendor lead time, safety stock, reorder point, EOQ, goods in
transit, ageing, lifecycle, turnover and DIO, GMROI), each viewable for all vendors or one.

## What works now, and what is left

Works now, on the built-in sample data:
- the page, opened on its own or through the React screen
- deep links to a report, a vendor and a decision filter
- vendor ordering schedules (fixed or flexible), Excel and PDF export, with no internet needed
- the Node calculation engine, checked value by value (9,012 values) against the reference engine

Left to do, because it needs your database: `loadRawInput()` in `server/inventory-intelligence/route.js`.
`PROMPT.md` is the instruction to give your coding assistant for that and for adding the menu and links.

## Try it in two minutes

1. Copy `web/public/inventory-intelligence/` into the web app's `public/` folder and open
   `/inventory-intelligence/index.html`. It shows a DEMO badge and the sample data.
2. `node server/inventory-intelligence/selftest.js` prints SELFTEST PASS.

## Files

    web/public/inventory-intelligence/   the report page (static)
      index.html  app.js  data.demo.js  libs/
    web/src/pages/InventoryIntelligence.jsx   React screen: <InventoryIntelligence view vendor filter loadData />
    server/inventory-intelligence/
      compute.js                calculation engine, compute(rawInput) -> report
      route.js                  GET /api/inventory-intelligence
      rawInput.example.json     example of what the database must supply
      selftest.js               node server/inventory-intelligence/selftest.js
    docs/DATA_CONTRACT.md       input and output shapes, deep links
    PROMPT.md                   prompt for wiring it into the ERP
    COMMIT.txt

## Opening it from elsewhere in the ERP

    <InventoryIntelligence />                                   master report, all vendors
    <InventoryIntelligence vendor="Vendor name or id" />        everything for one vendor
    <InventoryIntelligence view="fsn" vendor={vendor.id} />     one report for one vendor
    <InventoryIntelligence filter="Today" />                    decision list: lines to order today

## Notes

- Server files are CommonJS (`require`). If the server uses ES modules, convert the three files; the logic is plain.
- The policy numbers (ordering cost, holding rate, service levels, provision rates) are in `params` of the raw
  input. The example values are placeholders; every quantity in the report moves with them.
- Fonts load from Google Fonts when online and fall back to system fonts offline.
