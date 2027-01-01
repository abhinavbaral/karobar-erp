// Bank reconciliation, period lock, cost centres, TDS, interest, print formats, VAT return, expenses → books
import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { Book } from '../src/db/book.js';
import { fromBSParts, addDays } from '../src/lib/nepdate.js';
import { postExpenses, expensesNotInBooks } from '../src/sync/expensesToBooks.js';

const SQL = await initSqlJs();
const R = (r) => Math.round(r * 100);
const d = (y, m, day) => fromBSParts(y, m, day);
function setup() {
  const b = Book.create(SQL, { name: 'X Traders', booksFrom: d(2082, 4, 1) });
  const g = (n) => b.groupByName(n).id;
  const id = {
    cash: b.systemLedger('Cash').id, sales: b.systemLedger('Sales').id, purchase: b.systemLedger('Purchase').id,
    bank: b.saveLedger({ name: 'Nabil Bank', group_id: g('Bank Accounts'), opening: R(100000) }),
    customer: b.saveLedger({ name: 'Sharma Garage', group_id: g('Sundry Debtors') }),
    supplier: b.saveLedger({ name: 'Bajaj Parts', group_id: g('Sundry Creditors') }),
    rent: b.saveLedger({ name: 'Rent', group_id: g('Indirect Expenses') }),
    landlord: b.saveLedger({ name: 'Ram Landlord', group_id: g('Sundry Creditors') }),
  };
  return { b, id };
}

test('bank reconciliation: books vs bank balance, dates kept per voucher', () => {
  const { b, id } = setup();
  const r1 = b.saveVoucher({ type: 'receipt', date: d(2082, 5, 1), partyId: id.bank, lines: [{ ledgerId: id.customer, amount: R(20000) }] });
  const p1 = b.saveVoucher({ type: 'payment', date: d(2082, 5, 3), partyId: id.bank, lines: [{ ledgerId: id.rent, amount: R(5000) }] });
  let rc = b.bankReco(id.bank, d(2082, 5, 1), d(2082, 5, 32 > 31 ? 31 : 31));
  assert.equal(rc.books, R(115000));
  assert.equal(rc.notCredited, R(20000));
  assert.equal(rc.notPresented, R(5000));
  assert.equal(rc.bank, R(100000));
  const row = rc.rows.find((x) => x.id === r1);
  b.setBankDate(row.vkey, id.bank, d(2082, 5, 2));
  rc = b.bankReco(id.bank, d(2082, 5, 1), d(2082, 5, 31));
  assert.equal(rc.bank, R(120000));
  assert.equal(rc.rows.find((x) => x.id === r1).bankDate, d(2082, 5, 2));
  assert.ok(p1);
});

test('period lock: nothing on or before the lock date', () => {
  const { b, id } = setup();
  const v = b.saveVoucher({ type: 'payment', date: d(2082, 5, 3), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(500) }] });
  b.setLockUntil(d(2082, 5, 31));
  assert.throws(() => b.saveVoucher({ type: 'payment', date: d(2082, 5, 10), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(1) }] }), /locked/);
  assert.throws(() => b.cancelVoucher(v), /locked/);
  assert.throws(() => b.saveVoucher({ id: v, type: 'payment', date: d(2082, 6, 3), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(1) }] }), /locked/);
  assert.ok(b.saveVoucher({ type: 'payment', date: d(2082, 6, 1), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(1) }] }));
  b.setLockUntil('');
  b.cancelVoucher(v);
});

test('cost centres: lines carry their centre, report splits income and expense', () => {
  const { b, id } = setup();
  const ead = b.saveCostCentre({ name: 'EAD' }), emco = b.saveCostCentre({ name: 'EMCO' });
  b.saveVoucher({ type: 'payment', date: d(2082, 5, 3), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(800) }], costCentres: { [id.rent]: emco } });
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 4), partyId: id.customer, lines: [{ ledgerId: id.sales, amount: R(1000) }], costCentres: { [id.sales]: ead } });
  const rep = b.costCentreReport(d(2082, 4, 1), d(2083, 3, 31));
  assert.equal(rep.find((x) => x.name === 'EMCO').expense, R(800));
  assert.equal(rep.find((x) => x.name === 'EAD').income, R(1000));
  assert.throws(() => b.deleteCostCentre(emco), /used/);
});

test('TDS register and interest on overdue bills', () => {
  const { b, id } = setup();
  b.setLedgerTds(id.rent, 10, 'Rent');
  const tds = b.tdsLedger();
  b.saveVoucher({ type: 'journal', date: d(2082, 5, 1), lines: [{ ledgerId: id.rent, amount: R(10000), side: 'Dr' }, { ledgerId: id.landlord, amount: R(9000), side: 'Cr' }, { ledgerId: tds, amount: R(1000), side: 'Cr' }] });
  const reg = b.tdsRegister(d(2082, 4, 1), d(2083, 3, 31));
  assert.equal(reg.total, R(1000));
  assert.equal(reg.rows[0].nature, 'Rent');
  assert.equal(reg.rows[0].party, 'Ram Landlord');
  // interest
  b.saveLedger({ ...b.ledger(id.customer), billwise: 1, credit_days: 30 });
  b.setLedgerInterest(id.customer, 18);
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 1), partyId: id.customer, lines: [{ ledgerId: id.sales, amount: R(100000) }] });
  const at = addDays(d(2082, 5, 1), 30 + 73);
  const rows = b.interestOn(at);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].days, 73);
  assert.equal(rows[0].interest, Math.round(R(100000) * 0.18 * 73 / 365));
  const ids = b.postInterest(rows, at);
  assert.equal(ids.length, 1);
});

test('print formats and VAT return', () => {
  const { b, id } = setup();
  b.savePrintFormat({ doc: 'sales', name: 'EAD invoice', template: '<h1>{{company.name}}</h1>{{#lines}}<p>{{particulars}}</p>{{/lines}}' });
  assert.equal(b.printFormat('sales').name, 'EAD invoice');
  assert.throws(() => b.savePrintFormat({ doc: 'nope', template: 'x' }), /which document/);
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 4), partyId: id.customer, applyVat: true, lines: [{ ledgerId: id.sales, amount: R(1000) }] });
  b.saveVoucher({ type: 'purchase', date: d(2082, 5, 5), partyId: id.supplier, applyVat: true, lines: [{ ledgerId: id.purchase, amount: R(600) }] });
  const v = b.vatReturn(d(2082, 5, 1), d(2082, 5, 31));
  assert.equal(v.salesTaxable, R(1000));
  assert.equal(v.outVat, R(130));
  assert.equal(v.inVat, R(78));
  assert.equal(v.payable, R(52));
});

test('office expenses post to the books as payment vouchers, follow changes and deletes', () => {
  const { b } = setup();
  const s = { bankAccounts: [{ id: 'b1', name: 'Nabil Bank' }], expenses: [
    { id: 'e1', no: 'EXP-0001', date: d(2082, 5, 2), category: 'Rent', amount: 10000, vat: 0, mode: 'Cash' },
    { id: 'e2', no: 'EXP-0002', date: d(2082, 5, 3), category: 'Stationery', amount: 1000, vat: 130, mode: 'Bank', bankId: 'b1' },
  ] };
  assert.equal(expensesNotInBooks(b, s).length, 2);
  let r = postExpenses(b, s);
  assert.deepEqual(r.errors, []);
  assert.equal(r.posted, 2);
  assert.equal(expensesNotInBooks(b, s).length, 0);
  assert.equal(postExpenses(b, s).posted, 0);
  s.expenses[1].amount = 2000;
  r = postExpenses(b, s); assert.equal(r.replaced, 1);
  s.expenses.shift();
  r = postExpenses(b, s); assert.equal(r.cancelled, 1);
  const live = b.all("SELECT * FROM vouchers WHERE import_key LIKE 'exp:%' AND cancelled = 0");
  assert.equal(live.length, 1);
  assert.equal(live[0].total, R(2130));
  assert.equal(b.balanceOf(b.ledgerByName('Stationery').id, d(2083, 1, 1)), R(2000));
});

test('full backup: pack / unpack, every id swapped wherever it appears', async () => {
  const { packFull, unpackFull, freshIds } = await import('../src/sync/fullBackup.js');
  const cid = '11111111-1111-4111-8111-111111111111', led = '22222222-2222-4222-8222-222222222222', user = '33333333-3333-4333-8333-333333333333';
  const dump = { format: 'karobar-cloud', company: { id: cid, name: 'EAD' }, tables: {
    ledgers: [{ id: led, company_id: cid, name: 'RK Store', created_by: user }],
    money_records: [{ id: '44444444-4444-4444-8444-444444444444', company_id: cid, data: { partnerId: led, note: `cloud:${led}` }, vouchers: [led] }],
  } };
  const { dump: f } = freshIds(dump);
  const txt = JSON.stringify(f);
  assert.ok(!txt.includes(cid) && !txt.includes(led));
  assert.ok(txt.includes(user)); // logins are not the company's: kept
  assert.equal(f.tables.money_records[0].data.partnerId, f.tables.ledgers[0].id);
  assert.equal(f.tables.money_records[0].data.note, `cloud:${f.tables.ledgers[0].id}`);
  const books = new Uint8Array([83, 81, 76, 105, 116, 101, 0, 1, 2, 255]);
  const back = unpackFull(packFull({ name: 'EAD', books, cloud: dump, og: '{"a":1}' }));
  assert.deepEqual([...back.books], [...books]);
  assert.equal(back.cloud.company.name, 'EAD');
  assert.equal(back.og, '{"a":1}');
  assert.equal(unpackFull(books), null); // an old books-only backup
});
