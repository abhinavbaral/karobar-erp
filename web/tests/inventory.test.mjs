// Inventory Intelligence: the engine still gives the reference numbers, and the books on this computer give a raw
// input that keeps the data contract (24 months, lots adding up to the stock, every part's vendor present, lead
// times from purchase orders), which the engine turns into a report with no gaps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { Book } from '../src/db/book.js';
import { compute } from '../../shared/inventory/compute.js';
import { buildRaw, monthKeys } from '../../shared/inventory/raw.js';
import { booksFacts, saveBookSchedules } from '../src/inventory/booksFacts.js';

test('the engine gives the reference numbers on the example input', () => {
  const r = compute(JSON.parse(readFileSync(new URL('../../shared/inventory/rawInput.example.json', import.meta.url), 'utf8')));
  assert.equal(r.items.length, 146); assert.equal(r.tot.val, 34487350); assert.equal(r.tot.itr, 1.95); assert.equal(r.tot.dio, 187); assert.equal(r.tot.gmroi, 0.59);
});

test('months: the 24 full months before today', () => {
  const k = monthKeys('2027-01-02');
  assert.equal(k.length, 24); assert.equal(k[0], '2025-01'); assert.equal(k[23], '2026-12');
});

const SQL = await initSqlJs();
const R = (r) => Math.round(r * 100), q = (n) => n * 1000;
const b = Book.create(SQL, { name: 'Test Parts', booksFrom: '2025-07-17' });
const g = (n) => b.groupByName(n).id;
const pcs = b.units().find((u) => u.symbol === 'pcs').id;
const brakes = b.saveStockGroup({ name: 'Brake' });
const shop = b.saveLedger({ name: 'Sharma Garage', group_id: g('Sundry Debtors') });
const sup = b.saveLedger({ name: 'Bajaj Parts', group_id: g('Sundry Creditors'), address: 'Aurangabad' });
const pad = b.saveStockItem({ name: 'BRAKE PAD', alias: 'BP', unit_id: pcs, group_id: brakes, opening_qty: q(30), opening_value: R(30 * 500), selling_rate: R(800) });
const horn = b.saveStockItem({ name: 'HORN', alias: 'HN', unit_id: pcs, opening_qty: q(5), opening_value: R(5 * 300), selling_rate: R(450) });
const none = b.saveStockItem({ name: 'NO PRICE', alias: 'NP', unit_id: pcs, opening_qty: q(2), opening_value: R(200) });
// a year and a half of sales, a purchase order received 12 days later, and one still open
for (let m = 0; m < 17; m++) {
  const date = new Date(Date.UTC(2025, 7 + m, 10)).toISOString().slice(0, 10);
  b.saveVoucher({ type: 'sales', date, partyId: shop, applyVat: false, items: [{ itemId: pad, qty: q(2 + (m % 3)), rate: R(800) }] });
}
const po = b.saveVoucher({ type: 'purchase_order', date: '2026-10-01', partyId: sup, moves: [{ itemId: pad, qty: q(40), rate: R(520) }] });
b.saveVoucher({ type: 'purchase', date: '2026-10-13', partyId: sup, applyVat: false, items: [{ itemId: pad, qty: q(40), rate: R(520), againstId: po }] });
b.saveVoucher({ type: 'purchase_order', date: '2026-12-20', partyId: sup, moves: [{ itemId: pad, qty: q(25), rate: R(520) }] });
saveBookSchedules(b, { [sup]: { mode: 'fixed', cycle: 30, next: '2027-01-15', off: false } });

test('the books give a raw input that keeps the contract', () => {
  const { raw, notes } = buildRaw(booksFacts(b, '2027-01-02'));
  assert.equal(raw.months.length, 24); assert.equal(raw.months[0], 'Jan 25'); assert.equal(raw.months[23], 'Dec 26');
  const bp = raw.items.find((i) => i.sku === 'BP');
  assert.equal(bp.monthlySales.length, 24);
  assert.equal(bp.onHand, 30 + 40 - bp.monthlySales.reduce((s, x) => s + x, 0), 'stock now: opening + bought - sold');
  assert.equal(Math.round(bp.lots.reduce((s, l) => s + l.qty, 0) * 1000), Math.round(bp.onHand * 1000), 'lots add up to the stock');
  assert.equal(bp.cost, 520, 'no landing rate: the last purchase rate');
  assert.equal(raw.items.find((i) => i.sku === 'HN').cost, 300, 'never bought: the opening rate');
  assert.equal(bp.vendorId, sup);
  const v = raw.vendors.find((x) => x.id === sup);
  assert.deepEqual(v.actualLeadDays, [12], 'order 1 Oct, goods 13 Oct');
  assert.equal(v.city, 'Aurangabad');
  assert.deepEqual(raw.openPOs.map((p) => [p.sku, p.qty]), [['BP', 25]]);
  assert.equal(raw.schedules[sup].cycle, 30);
  assert.ok(notes.left.some((x) => x.sku === 'NP' && /selling rate/.test(x.why)), 'a part with no selling rate is left out and listed');
  assert.ok(raw.items.every((i) => raw.vendors.some((x) => x.id === i.vendorId)), 'every part has its vendor');
  assert.ok(raw.items.find((i) => i.sku === 'HN').vendorId === 'no-vendor', 'never bought: under "No vendor yet"');
});

test('the report from the books has no gaps', () => {
  const r = compute(buildRaw(booksFacts(b, '2027-01-02')).raw);
  const bad = [];
  for (const it of r.items) for (const [k, x] of Object.entries(it)) if (typeof x === 'number' && !Number.isFinite(x)) bad.push(`${it.sku}.${k}=${x}`);
  for (const [k, x] of Object.entries(r.tot)) if (typeof x === 'number' && !Number.isFinite(x)) bad.push(`tot.${k}=${x}`);
  assert.deepEqual(bad, []);
  assert.equal(r.pos.length, 1);
  assert.ok(r.items.find((i) => i.sku === 'BP').rop > 0);
});
