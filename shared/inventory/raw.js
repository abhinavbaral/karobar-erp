// Inventory Intelligence: the raw input for compute() (docs: DATA_CONTRACT.md), built from "facts" that either
// the cloud gives (inventory_intelligence_raw, on the website) or the books on this computer give (the PC app).
// Facts are in the stored units: quantities in thousandths, money in paisa. The raw input is in units and rupees.
//
// facts = { today: 'YYYY-MM-DD', from: 'YYYY-MM-01' (24 months back), books_from, inr,
//   items: [{ id, sku, name, cat, landing, price, ved, pack, vendor, opening_qty, opening_value,
//             before (net qty before `from`), net: { 'YYYY-MM': qty }, sold: { 'YYYY-MM': qty }, last_sale, buys: [{ d, q, r }] newest first }],
//   vendors: [{ id, name, city, promised, leads: [days] }], open_pos: [{ po, item, qty, date }], schedules }

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const NO_VENDOR = 'no-vendor';
/** the policy numbers the report moves with; the owner can change them later (placeholders from the module) */
export const DEFAULT_PARAMS = {
  S: 1800, h: 0.22,
  sl: { V: { A: 0.98, B: 0.97, C: 0.95 }, E: { A: 0.95, B: 0.93, C: 0.9 }, D: { A: 0.9, B: 0.88, C: 0.85 } },
  prov: [0, 0, 0, 0.1, 0.25, 0.5],
};
const DEFAULT_LEAD = 30; // days, when a vendor has neither a promised figure nor any history

const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const r2 = (x) => Math.round(x * 100) / 100;

/** the 24 full months before `today`: ['2025-01', …, '2026-12'] */
export function monthKeys(today) {
  const [y, m] = today.split('-').map(Number);
  const out = [];
  for (let k = 24; k >= 1; k--) { const d = new Date(Date.UTC(y, m - 1 - k, 1)); out.push(d.toISOString().slice(0, 7)); }
  return out;
}
const label = (ym) => `${MON[Number(ym.slice(5)) - 1]} ${ym.slice(2, 4)}`;

/**
 * -> { raw, notes } where notes says what is approximate and what to fill in:
 *    { left: [{ sku, name, why }], untagged: n, noVendor: n, negative: n, openingLots: n, defaultLead: [vendor names] }
 */
export function buildRaw(facts, params = {}) {
  const today = String(facts.today).slice(0, 10);
  const keys = monthKeys(today), last12 = keys.slice(12);
  const booksFrom = String(facts.books_from || facts.from).slice(0, 10);
  const notes = { left: [], untagged: 0, noVendor: 0, negative: 0, openingLots: 0, defaultLead: [], parts: 0 };
  const poQty = {};
  for (const p of facts.open_pos || []) poQty[p.item] = (poQty[p.item] || 0) + Number(p.qty);

  const items = [];
  for (const f of facts.items || []) {
    const sold = keys.map((k) => Math.max(0, Number(f.sold?.[k] || 0) / 1000));
    // stock at each month end, and now
    let bal = Number(f.opening_qty || 0) + Number(f.before || 0);
    const monthEnd = {};
    const allKeys = [...keys, today.slice(0, 7)];
    for (const k of allKeys) { bal += Number(f.net?.[k] || 0); monthEnd[k] = bal / 1000; }
    const rawOnHand = bal / 1000;
    const anySale = sold.some((x) => x > 0);
    if (rawOnHand <= 0 && !anySale && !poQty[f.id]) continue; // nothing in stock, nothing sold, nothing coming: not a decision
    // cost: landing rate, else what it was last bought at, else the opening rate
    const buys = f.buys || [];
    const opRate = Number(f.opening_qty) > 0 ? Number(f.opening_value) / (Number(f.opening_qty) / 1000) : 0;
    const cost = r2((Number(f.landing) || (buys.length ? median(buys.slice(0, 5).map((b) => Number(b.r))) : 0) || opRate) / 100);
    const price = r2(Number(f.price || 0) / 100);
    if (!(cost > 0)) { notes.left.push({ sku: f.sku, name: f.name, why: 'no cost (landing rate, purchase or opening value)' }); continue; }
    if (!(price > 0)) { notes.left.push({ sku: f.sku, name: f.name, why: 'no selling rate' }); continue; }
    if (rawOnHand < 0) notes.negative++;
    const onHand = Math.max(0, rawOnHand);
    // lots: what is on hand, oldest receipts last (first in, first out); anything older than the receipts is the opening stock
    const lots = [];
    let need = onHand;
    for (const b of buys) {
      if (need <= 0) break;
      const q = Math.min(need, Number(b.q) / 1000);
      if (q > 0) { lots.push({ ageDays: Math.max(0, days(String(b.d).slice(0, 10), today)), qty: q }); need -= q; }
    }
    if (need > 1e-9) { lots.push({ ageDays: Math.max(0, days(booksFrom, today)), qty: need }); notes.openingLots++; }
    // usual order quantity: the median of the last five receipts
    const usual = buys.length ? median(buys.slice(0, 5).map((b) => Number(b.q) / 1000)) : 0;
    // average stock value: the last 12 month-ends at cost (at least one unit, so turnover can be worked out)
    const ends = last12.map((k) => Math.max(0, monthEnd[k] || 0));
    const avgVal = Math.max(cost, r2((ends.reduce((s, x) => s + x, 0) / 12) * cost));
    const oos = last12.filter((k) => (monthEnd[k] || 0) <= 0).length;
    const ved = ['V', 'E', 'D'].includes(f.ved) ? f.ved : 'E';
    if (!f.ved) notes.untagged++;
    const vendor = f.vendor || NO_VENDOR;
    if (!f.vendor) notes.noVendor++;
    items.push({
      sku: f.sku, name: f.name, category: f.cat || 'Other', vendorId: vendor, cost, price, ved, pack: Math.max(1, Number(f.pack) || 1),
      monthlySales: sold, daysSinceLastSale: f.last_sale ? Math.max(0, days(String(f.last_sale).slice(0, 10), today)) : 999,
      usualOrderQty: usual, onHand, lots, avgStockValue: avgVal, monthsOutOfStock: oos, _id: f.id,
    });
  }
  notes.parts = items.length;

  // vendors that have parts here; each needs at least one lead time (the promised figure once, with no history)
  const used = new Set(items.map((i) => i.vendorId));
  const vendors = [];
  for (const v of facts.vendors || []) {
    if (!used.has(v.id)) continue;
    const leads = (v.leads || []).map(Number).filter((x) => x >= 0);
    const promised = Number(v.promised) || (leads.length ? Math.round(median(leads)) : DEFAULT_LEAD);
    if (!v.promised && !leads.length) notes.defaultLead.push(v.name);
    vendors.push({ id: v.id, name: v.name, city: v.city || '', promisedLeadDays: promised, actualLeadDays: leads.length ? leads : [promised] });
  }
  if (used.has(NO_VENDOR)) vendors.push({ id: NO_VENDOR, name: 'No vendor yet', city: '', promisedLeadDays: DEFAULT_LEAD, actualLeadDays: [DEFAULT_LEAD] });
  // a part whose vendor isn't in the list (a ledger that was removed) goes under "No vendor yet"
  const known = new Set(vendors.map((v) => v.id));
  for (const it of items) if (!known.has(it.vendorId)) {
    it.vendorId = NO_VENDOR;
    if (!known.has(NO_VENDOR)) { vendors.push({ id: NO_VENDOR, name: 'No vendor yet', city: '', promisedLeadDays: DEFAULT_LEAD, actualLeadDays: [DEFAULT_LEAD] }); known.add(NO_VENDOR); }
  }

  const sku = Object.fromEntries(items.map((i) => [i._id, i.sku]));
  const openPOs = (facts.open_pos || []).filter((p) => sku[p.item] && Number(p.qty) > 0)
    .map((p) => ({ po: p.po, sku: sku[p.item], qty: Number(p.qty) / 1000, placedDaysAgo: Math.max(0, days(String(p.date).slice(0, 10), today)) }));
  for (const it of items) delete it._id;

  const raw = {
    today, months: keys.map(label),
    params: { ...DEFAULT_PARAMS, inr: Number(facts.inr) || 1.6, ...params },
    vendors, items, openPOs,
    ...(facts.schedules && typeof facts.schedules === 'object' ? { schedules: facts.schedules } : {}),
  };
  return { raw, notes };
}
