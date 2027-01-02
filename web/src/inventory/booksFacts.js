// Inventory Intelligence facts from the books on this computer (the PC app, or the website's own books), in the
// same shape the cloud's inventory_intelligence_raw gives, so shared/inventory/raw.js treats both alike.
// The books know two things the cloud doesn't: purchase orders with the purchases made against them, so real
// order-to-goods lead times and open orders come from Tally's own orders.
import { monthKeys } from '../../../shared/inventory/raw.js';
import { RATE_SCALE } from '../lib/currencies.js';

const SCHEDULES = 'inventory_schedules';
// goods coming in from a vendor: a purchase bill, or a receipt note (GRN) when the bill follows later
const IN = new Set(['purchase', 'receipt_note']);
export const loadBookSchedules = (book) => { try { return JSON.parse(book.getMeta(SCHEDULES, '{}')); } catch { return {}; } };
export const saveBookSchedules = (book, s) => book.setMeta(SCHEDULES, JSON.stringify(s || {}));

export function booksFacts(book, today = new Date().toISOString().slice(0, 10)) {
  const keys = monthKeys(today), from = keys[0] + '-01';
  const co = book.company();
  const inr = (() => { try { const r = book.rateOn('INR', today); return r ? r / RATE_SCALE : 1.6; } catch { return 1.6; } })();
  // goods that moved (a line that only values goods a note already moved carries no quantity)
  const mv = book.all(
    `SELECT m.item_id, m.qty, m.rate, m.against_id, v.id AS vid, v.date, v.type, v.party_id
     FROM stock_moves m JOIN vouchers v ON v.id = m.voucher_id
     WHERE v.cancelled = 0 AND m.tracked = 0`);
  const by = new Map();
  const get = (id) => { let x = by.get(id); if (!x) by.set(id, (x = { before: 0, net: {}, sold: {}, last: null, buys: [] })); return x; };
  for (const m of mv) {
    const x = get(m.item_id), ym = m.date.slice(0, 7);
    if (m.date < from) x.before += m.qty; else x.net[ym] = (x.net[ym] || 0) + m.qty;
    if ((m.type === 'sales' || m.type === 'credit_note') && m.date >= from) x.sold[ym] = (x.sold[ym] || 0) - m.qty;
    if (m.type === 'sales' && (!x.last || m.date > x.last)) x.last = m.date;
    if (IN.has(m.type) && m.qty > 0) x.buys.push({ d: m.date, q: m.qty, r: m.rate, v: m.party_id, against: m.against_id });
  }
  const groups = new Map(book.all('SELECT id, name FROM stock_groups').map((g) => [g.id, g.name]));
  const items = book.all('SELECT * FROM stock_items').map((i) => {
    const x = by.get(i.id) || { before: 0, net: {}, sold: {}, last: null, buys: [] };
    x.buys.sort((a, b) => (a.d < b.d ? 1 : -1));
    return {
      id: i.id, sku: i.alias || `#${i.id}`, name: i.name, cat: groups.get(i.group_id) || 'Other',
      landing: i.landing_rate, price: i.selling_rate, ved: '', pack: 1, vendor: x.buys[0]?.v ?? null,
      opening_qty: i.opening_qty, opening_value: i.opening_value, before: x.before, net: x.net, sold: x.sold, last_sale: x.last,
      buys: x.buys.slice(0, 60).map((b) => ({ d: b.d, q: b.q, r: b.r })),
    };
  });
  // purchase orders: what was ordered, and what came in against each
  const orders = book.all(`SELECT v.id, v.date, v.party_id, v.number, v.vtype_id, v.fy, o.item_id, o.qty
    FROM order_lines o JOIN vouchers v ON v.id = o.voucher_id WHERE v.cancelled = 0 AND v.type = 'purchase_order'`);
  const got = {};
  const leadsBy = {};
  const orderDate = Object.fromEntries(orders.map((o) => [o.id, o]));
  for (const m of mv) if (IN.has(m.type) && m.against_id && orderDate[m.against_id]) {
    const k = m.against_id + ':' + m.item_id; got[k] = (got[k] || 0) + m.qty;
    const o = orderDate[m.against_id], d = Math.round((Date.parse(m.date) - Date.parse(o.date)) / 864e5);
    const yearAgo = new Date(Date.parse(today) - 365 * 864e5).toISOString().slice(0, 10);
    if (d >= 0 && m.date >= yearAgo) (leadsBy[o.party_id] ||= new Set()).add(m.vid + ':' + d);
  }
  const open_pos = orders.map((o) => ({ po: book.voucherNo(o), item: o.item_id, qty: o.qty - (got[o.id + ':' + o.item_id] || 0), date: o.date, vendor: o.party_id }))
    .filter((p) => p.qty > 0);
  const vendorIds = new Set([...items.map((i) => i.vendor), ...orders.map((o) => o.party_id)].filter(Boolean));
  const vendors = [...vendorIds].map((id) => {
    const l = book.ledger(id) || { name: `Ledger ${id}` };
    return { id, name: l.name, city: l.address ? String(l.address).split(/[,\n]/).pop().trim() : '', promised: null,
      leads: [...(leadsBy[id] || [])].map((s) => Number(s.split(':')[1])) };
  });
  return { today, from, books_from: co.books_from, inr, items, vendors, open_pos, schedules: loadBookSchedules(book) };
}
