# Data contract

Two JSON shapes. You build the first from the database; `compute.js` turns it into the second.

    database  ->  loadRawInput()  ->  RAW INPUT  ->  compute()  ->  REPORT  ->  page

A full working example of the raw input is `server/inventory-intelligence/rawInput.example.json`.

## Raw input (what `loadRawInput()` must return)

All money is in rupees as plain numbers (convert from paisa). All quantities are in the item's stock unit.

```
{
  "today": "2027-01-02",                 // report date, ISO
  "months": ["Jan 25", ... "Dec 26"],    // 24 labels, oldest first, ending with the last full month
  "params": {
    "S": 1800,                            // cost of placing one PO line, Rs
    "h": 0.22,                            // yearly holding cost as a share of item cost
    "inr": 1.6,                           // NPR per INR
    "sl":  { "V": {"A":0.98,"B":0.97,"C":0.95}, "E": {"A":0.95,"B":0.93,"C":0.90}, "D": {"A":0.90,"B":0.88,"C":0.85} },
    "prov": [0, 0, 0, 0.10, 0.25, 0.50]   // provision rate per ageing bucket: 0-30, 31-60, 61-90, 91-180, 181-365, 365+
  },
  "vendors": [ {
    "id": "V1", "name": "...", "city": "...",
    "promisedLeadDays": 28,               // what the vendor quotes, PO date to goods in godown
    "actualLeadDays": [31, 27, 35, ...]   // one number per received PO in the last 12 months: GRN date - PO date
  } ],
  "items": [ {
    "sku": "BR-1001", "name": "...", "category": "Brake", "vendorId": "V1",
    "cost": 1250,                         // current landed cost per unit
    "price": 1600,                        // current selling price per unit
    "ved": "V",                           // V, E or D. Tagged by a person on the item master
    "pack": 10,                           // order multiple
    "monthlySales": [24 numbers],         // units sold per month, same order as "months". Sales challan/invoice qty minus returns
    "daysSinceLastSale": 12,              // 999 if never sold
    "usualOrderQty": 120,                 // typical PO quantity for this item (median of the last few POs)
    "onHand": 85,                         // stock in all godowns now
    "lots": [ {"ageDays": 40, "qty": 60}, {"ageDays": 95, "qty": 25} ],   // what is on hand, by receipt (FIFO). qty must add up to onHand
    "avgStockValue": 98000,               // mean of the last 12 month-end stock values at cost
    "monthsOutOfStock": 1                 // of the last 12 months, how many the item was at zero stock for most of the month
  } ],
  "openPOs": [ { "po": "PO-2083101", "sku": "BR-1001", "qty": 150, "placedDaysAgo": 19 } ],   // ordered, not yet received
  "schedules": { "V1": { "mode": "fixed", "cycle": 30, "next": "2027-01-15", "off": false } }  // optional, saved vendor ordering schedules
}
```

Rules that matter:

- Every item needs a vendor that exists in `vendors`, and every vendor needs at least one value in `actualLeadDays`
  (use the promised figure once if there is no history yet).
- Items with fewer than 24 months of history: pad the start of `monthlySales` with zeros.
- `lots` needs receipt-level data. If only a running balance exists, send one lot aged from the last purchase date and
  treat the ageing report as approximate.
- `ved` cannot be calculated. Default untagged items to "E" and show the owner a list to tag.

## Report (what `compute()` returns and the page reads)

Top level: `today, todayIso, months, buckets, params, items[], vendors[], pos[], tot, bt, cat, fsnCut, schedules`.
Each item carries the raw fields plus every calculated one (abc, xyz, fsn, ved, stage, fc, ss, rop, eoq, age[], itr,
dio, gmroi, cover, risk and so on). The page adds the order decision itself, because that depends on the vendor
schedule the user can edit. Do not hand-build this shape; always produce it with `compute()`.

## How the page gets the report

- Inside the app: `<InventoryIntelligence loadData={...} />` fetches it and hands it to the page.
- Standalone: open `inventory-intelligence/index.html?data=/api/inventory-intelligence`.
- With neither, the page shows its built-in demo data and a DEMO badge.

## Deep links

`index.html?vendor=<vendor id or exact name>&filter=<filter>#<report>`, or the same three as props on the component.

Reports: `master abc xyz fsn ved croston leadtime safety rop eoq git ageing lifecycle turnover gmroi vendor-schedule`
Filters (master report): `Act Pareto Today Expedite "Order now" "Order soon" Reduce Liquidate Healthy All Stock Sell`
