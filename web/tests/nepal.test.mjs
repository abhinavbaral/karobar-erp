// The reports the owner's phone has, in the books: group summary and vouchers, FSN, the four IRD registers, Annex 13, confirmation letter
import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { Book } from '../src/db/book.js';
import { fromBSParts } from '../src/lib/nepdate.js';
import { groupSummary, groupVouchers, fsnAnalysis, fatbari, annex13, confirmationLetter } from '../src/db/nepal.js';

const SQL = await initSqlJs();
const R = (r) => Math.round(r * 100), d = (y, m, day) => fromBSParts(y, m, day);
const b = Book.create(SQL, { name: 'Test Traders', booksFrom: d(2083, 4, 1) });
const g = (n) => b.groupByName(n).id;
const pcs = b.units().find((u) => u.symbol === 'pcs').id;
const sales = b.systemLedger('Sales').id, purchase = b.systemLedger('Purchase').id;
const shop = b.saveLedger({ name: 'Sharma Garage', group_id: g('Sundry Debtors'), pan: '601234567' });
const small = b.saveLedger({ name: 'Small Shop', group_id: g('Sundry Debtors') });
const sup = b.saveLedger({ name: 'Bajaj Parts', group_id: g('Sundry Creditors'), pan: '300111222' });
const fast = b.saveStockItem({ name: 'BRAKE PAD', alias: 'BP', unit_id: pcs, opening_qty: 100000, opening_value: R(50000) });
const slow = b.saveStockItem({ name: 'CLUTCH', alias: 'CL', unit_id: pcs, opening_qty: 10000, opening_value: R(5000) });
const still = b.saveStockItem({ name: 'HORN', alias: 'HN', unit_id: pcs, opening_qty: 5000, opening_value: R(1000) });
b.saveVoucher({ type: 'sales', date: d(2083, 5, 1), partyId: shop, applyVat: true, items: [{ itemId: fast, qty: 40000, rate: R(1000) }] });
b.saveVoucher({ type: 'sales', date: d(2083, 5, 2), partyId: small, applyVat: true, items: [{ itemId: slow, qty: 2000, rate: R(700) }] });
b.saveVoucher({ type: 'credit_note', date: d(2083, 5, 5), partyId: shop, applyVat: true, items: [{ itemId: fast, qty: 2000, rate: R(1000) }] });
b.saveVoucher({ type: 'purchase', date: d(2083, 5, 3), partyId: sup, applyVat: true, lines: [{ ledgerId: purchase, amount: R(200000) }] });
const from = d(2083, 4, 1), to = d(2084, 3, 31);

test('the four registers are kept apart, returns as their own register', () => {
  const s = fatbari(b, 'sales', from, to), sr = fatbari(b, 'sales_return', from, to), p = fatbari(b, 'purchase', from, to), pr = fatbari(b, 'purchase_return', from, to);
  assert.equal(s.totals.count, 2); assert.equal(sr.totals.count, 1); assert.equal(p.totals.count, 1); assert.equal(pr.totals.count, 0);
  assert.equal(s.totals.taxable, R(40000 + 1400)); assert.equal(sr.totals.taxable, R(2000)); assert.ok(sr.totals.vat > 0);
  assert.equal(s.bills[0].pan, '601234567');
});
test('Annex 13: parties above the limit, returns off, PAN missing flagged', () => {
  const a = annex13(b, from, to, R(100000));
  assert.deepEqual(a.rows.map((r) => r.party).sort(), ['Bajaj Parts']);
  const a2 = annex13(b, from, to, R(10000));
  const sh = a2.rows.find((r) => r.party === 'Sharma Garage');
  assert.equal(sh.sTaxable, R(38000));
  const a3 = annex13(b, from, to, R(1000));
  assert.equal(a3.noPan, 1);
});
test('group summary: primary groups, then a group, then its ledgers', () => {
  const top = groupSummary(b, null, from, to);
  assert.ok(top.lines.some((l) => l.name === 'Current Assets'));
  const deb = groupSummary(b, g('Sundry Debtors'), from, to);
  assert.deepEqual(deb.lines.map((l) => l.name).sort(), ['Sharma Garage', 'Small Shop']);
  assert.equal(deb.totals.closing, b.balanceOf(shop, to) + b.balanceOf(small, to));
  const gv = groupVouchers(b, g('Sundry Debtors'), from, to);
  assert.equal(gv.lines.length, 3);
});
test('FSN: fast by value, slow the rest, non-moving in stock and unsold', () => {
  const f = fsnAnalysis(b, from, to);
  const cls = Object.fromEntries(f.rows.map((r) => [r.alias, r.cls]));
  assert.deepEqual(cls, { BP: 'F', CL: 'S', HN: 'N' });
});
test('confirmation letter: the balance and its side', () => {
  const l = confirmationLetter(b, shop, to, (p) => (p / 100).toFixed(2), (x) => x);
  assert.equal(l.balance, b.balanceOf(shop, to));
  assert.match(l.text, /Dr \(receivable by us from you\)/);
  assert.match(l.text, /Sharma Garage/);
});
