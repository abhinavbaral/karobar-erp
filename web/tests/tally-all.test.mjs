// Everything from Tally: units, stock groups, godowns, items with opening stock, cost centres, stock lines in vouchers
import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { Book } from '../src/db/book.js';
import { parseTallyInventoryXml, parseTallyVouchersXml, parseTallyXml } from '../src/lib/importers.js';
import { planVoucherImport } from '../src/db/voucherPlan.js';
import { fromBSParts } from '../src/lib/nepdate.js';

const SQL = await initSqlJs();
const d = (y, m, day) => fromBSParts(y, m, day);

const MASTERS = `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA>
<TALLYMESSAGE><UNIT NAME="pcs"><NAME>pcs</NAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><DECIMALPLACES>0</DECIMALPLACES></UNIT></TALLYMESSAGE>
<TALLYMESSAGE><UNIT NAME="ltr"><NAME>ltr</NAME><ORIGINALNAME>Litre</ORIGINALNAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><DECIMALPLACES>2</DECIMALPLACES></UNIT></TALLYMESSAGE>
<TALLYMESSAGE><STOCKGROUP NAME="Bajaj Brakes"><PARENT>Bajaj</PARENT></STOCKGROUP></TALLYMESSAGE>
<TALLYMESSAGE><STOCKGROUP NAME="Bajaj"><PARENT></PARENT></STOCKGROUP></TALLYMESSAGE>
<TALLYMESSAGE><GODOWN NAME="Damak Store"><PARENT></PARENT></GODOWN></TALLYMESSAGE>
<TALLYMESSAGE><GODOWN NAME="Birtamode Store"><PARENT></PARENT></GODOWN></TALLYMESSAGE>
<TALLYMESSAGE><COSTCENTRE NAME="Damak Branch"><PARENT></PARENT></COSTCENTRE></TALLYMESSAGE>
<TALLYMESSAGE><STOCKITEM NAME="Brake Shoe Pulsar"><PARENT>Bajaj Brakes</PARENT><BASEUNITS>pcs</BASEUNITS>
 <OPENINGBALANCE> 15 pcs</OPENINGBALANCE><OPENINGRATE>400.00/pcs</OPENINGRATE><OPENINGVALUE>-6000.00</OPENINGVALUE>
 <LANGUAGENAME.LIST><NAME.LIST><NAME>Brake Shoe Pulsar</NAME><NAME>BSP150</NAME></NAME.LIST></LANGUAGENAME.LIST>
 <BATCHALLOCATIONS.LIST><GODOWNNAME>Damak Store</GODOWNNAME><OPENINGBALANCE> 10 pcs</OPENINGBALANCE><OPENINGVALUE>-4000.00</OPENINGVALUE></BATCHALLOCATIONS.LIST>
 <BATCHALLOCATIONS.LIST><GODOWNNAME>Birtamode Store</GODOWNNAME><OPENINGBALANCE> 5 pcs</OPENINGBALANCE><OPENINGVALUE>-2000.00</OPENINGVALUE></BATCHALLOCATIONS.LIST>
</STOCKITEM></TALLYMESSAGE>
<TALLYMESSAGE><STOCKITEM NAME="Engine Oil"><PARENT></PARENT><BASEUNITS>ltr</BASEUNITS><OPENINGBALANCE> 2.5 ltr</OPENINGBALANCE><OPENINGVALUE>-1500.00</OPENINGVALUE></STOCKITEM></TALLYMESSAGE>
<TALLYMESSAGE><LEDGER NAME="Sharma Garage"><PARENT>Sundry Debtors</PARENT></LEDGER></TALLYMESSAGE>
</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

const sale = (date) => `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA>
<TALLYMESSAGE><VOUCHER VCHTYPE="Sales" ACTION="Create"><DATE>${date.replace(/-/g, '')}</DATE><GUID>g-1</GUID><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>1</VOUCHERNUMBER>
<PARTYLEDGERNAME>Sharma Garage</PARTYLEDGERNAME>
<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>Brake Shoe Pulsar</STOCKITEMNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><RATE>600.00/pcs</RATE><AMOUNT>1800.00</AMOUNT><ACTUALQTY> 3 pcs</ACTUALQTY><BILLEDQTY> 3 pcs</BILLEDQTY>
 <BATCHALLOCATIONS.LIST><GODOWNNAME>Damak Store</GODOWNNAME><AMOUNT>1800.00</AMOUNT><ACTUALQTY> 3 pcs</ACTUALQTY></BATCHALLOCATIONS.LIST>
 <ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>Sales</LEDGERNAME><AMOUNT>1800.00</AMOUNT></ACCOUNTINGALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>
<LEDGERENTRIES.LIST><LEDGERNAME>Sharma Garage</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-1800.00</AMOUNT></LEDGERENTRIES.LIST>
</VOUCHER></TALLYMESSAGE>
<TALLYMESSAGE><VOUCHER VCHTYPE="Stock Journal" ACTION="Create"><DATE>${date.replace(/-/g, '')}</DATE><GUID>g-2</GUID><VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME><VOUCHERNUMBER>1</VOUCHERNUMBER>
<INVENTORYENTRIESOUT.LIST><STOCKITEMNAME>Brake Shoe Pulsar</STOCKITEMNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><RATE>400.00/pcs</RATE><AMOUNT>2000.00</AMOUNT><ACTUALQTY> 5 pcs</ACTUALQTY><BATCHALLOCATIONS.LIST><GODOWNNAME>Damak Store</GODOWNNAME></BATCHALLOCATIONS.LIST></INVENTORYENTRIESOUT.LIST>
<INVENTORYENTRIESIN.LIST><STOCKITEMNAME>Brake Shoe Pulsar</STOCKITEMNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><RATE>400.00/pcs</RATE><AMOUNT>-2000.00</AMOUNT><ACTUALQTY> 5 pcs</ACTUALQTY><BATCHALLOCATIONS.LIST><GODOWNNAME>Birtamode Store</GODOWNNAME></BATCHALLOCATIONS.LIST></INVENTORYENTRIESIN.LIST>
</VOUCHER></TALLYMESSAGE>
</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

test('Tally inventory masters come in, and again changes nothing', () => {
  const b = Book.create(SQL, { name: 'T', booksFrom: d(2082, 4, 1) });
  const inv = parseTallyInventoryXml(MASTERS);
  assert.equal(inv.items.length, 2);
  assert.equal(inv.items[0].alias, 'BSP150');
  assert.equal(inv.items[0].byGodown.length, 2);
  const r = b.importTallyInventory(inv);
  assert.deepEqual(r.errors, []);
  assert.equal(r.made.items, 2);
  assert.equal(r.made.stockGroups, 2);
  assert.equal(r.made.godowns, 2);
  assert.equal(r.made.costCentres, 1);
  const bsp = b.stockItems().find((i) => i.name === 'Brake Shoe Pulsar');
  assert.equal(bsp.opening_qty, 15000);
  assert.equal(bsp.opening_value, 600000);
  assert.equal(bsp.alias, 'BSP150');
  assert.equal(b.godown(bsp.opening_godown_id).name, 'Damak Store');
  assert.equal(b.stockGroup(bsp.group_id).name, 'Bajaj Brakes');
  assert.equal(b.stockGroup(b.stockGroup(bsp.group_id).parent_id).name, 'Bajaj');
  const oil = b.stockItems().find((i) => i.name === 'Engine Oil');
  assert.equal(oil.opening_qty, 2500);
  assert.ok(r.notes.some((n) => /2 godowns/.test(n)));
  const again = b.importTallyInventory(inv);
  assert.equal(Object.values(again.made).reduce((s, n) => s + n, 0), 0);
});

test('Tally vouchers bring their stock lines: sale goes out, stock journal moves godown', () => {
  const b = Book.create(SQL, { name: 'T', booksFrom: d(2082, 4, 1) });
  const masters = parseTallyXml(MASTERS);
  b.saveLedger({ name: 'Sharma Garage', group_id: b.groupByName('Sundry Debtors').id });
  b.importTallyInventory(parseTallyInventoryXml(MASTERS));
  assert.ok(masters.ledgers.length);
  const parsed = parseTallyVouchersXml(sale(d(2082, 5, 1)));
  assert.equal(parsed.vouchers[0].items.length, 1);
  assert.equal(parsed.vouchers[0].items[0].qty, -3);
  const plan = planVoucherImport(b, parsed);
  const bad = plan.vouchers.filter((v) => v.status === 'error');
  assert.deepEqual(bad.map((v) => v.message), []);
  const res = b.importVouchers(plan.vouchers.map((v) => v.item));
  assert.equal(res.saved ?? res.added ?? plan.vouchers.length, 2);
  const bsp = b.stockItems().find((i) => i.name === 'Brake Shoe Pulsar');
  const moves = b.all('SELECT m.qty, g.name FROM stock_moves m JOIN godowns g ON g.id = m.godown_id WHERE item_id = ? ORDER BY m.id', [bsp.id]);
  assert.deepEqual(moves.map((m) => [m.qty, m.name]), [[-3000, 'Damak Store'], [-5000, 'Damak Store'], [5000, 'Birtamode Store']]);
});

import { collect, tallyXml, excelSheets, busySheets, workbook } from '../src/lib/exporters.js';
import { parseXlsx, readVouchersFile, readMastersFile } from '../src/lib/importers.js';
import { planImport } from '../src/db/importPlan.js';

function filled() {
  const b = Book.create(SQL, { name: 'T', booksFrom: d(2082, 4, 1) });
  const masters = parseTallyXml(MASTERS);
  b.importMasters(planImport(b, masters, {}), {});
  b.saveLedger({ name: 'Nabil Bank', group_id: b.groupByName('Bank Accounts').id, opening: 5000000 });
  b.importTallyInventory(parseTallyInventoryXml(MASTERS));
  const p = planVoucherImport(b, parseTallyVouchersXml(sale(d(2082, 5, 1))));
  b.importVouchers(p.items);
  const bank = b.ledgerByName('Nabil Bank').id;
  b.saveVoucher({ type: 'receipt', date: d(2082, 5, 2), partyId: bank, lines: [{ ledgerId: b.ledgerByName('Sharma Garage').id, amount: 100000 }] });
  return b;
}
const tb = (b) => Object.fromEntries(b.all('SELECT l.name, l.opening + COALESCE((SELECT SUM(amount) FROM entries e WHERE e.ledger_id = l.id), 0) AS bal FROM ledgers l').filter((r) => r.bal).map((r) => [r.name, r.bal]));
const stock = (b) => Object.fromEntries(b.all('SELECT i.name, i.opening_qty + COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.item_id = i.id AND m.tracked = 0), 0) AS q FROM stock_items i').map((r) => [r.name, r.q]));

test('export to Tally XML and read it back: same balances, same stock', () => {
  const a = filled();
  const x = tallyXml(collect(a));
  assert.match(x.masters, /<STOCKITEM NAME="Brake Shoe Pulsar"/);
  assert.match(x.vouchers, /<ISINVOICE>Yes<\/ISINVOICE>/);
  assert.match(x.vouchers, /INVENTORYENTRIESIN\.LIST/);
  const b = Book.create(SQL, { name: 'T2', booksFrom: d(2082, 4, 1) });
  b.importMasters(planImport(b, parseTallyXml(x.masters), {}), { updateExisting: true });
  const r = b.importTallyInventory(parseTallyInventoryXml(x.masters));
  assert.deepEqual(r.errors, []);
  const p = planVoucherImport(b, parseTallyVouchersXml(x.vouchers));
  assert.deepEqual(p.vouchers.filter((v) => v.status === 'error').map((v) => v.message), []);
  b.importVouchers(p.items);
  assert.deepEqual(tb(b), tb(a));
  assert.deepEqual(stock(b), stock(a));
});

test('export to Excel: Ledgers and Vouchers sheets read back', async () => {
  const a = filled();
  const sheets = excelSheets(collect(a));
  assert.ok(sheets['Stock Lines'].length >= 3);
  const bytes = await workbook(sheets);
  const ab = new Uint8Array(bytes).buffer;
  const m = await readMastersFile('x.xlsx', ab);
  assert.ok(m.ledgers.some((l) => l.name === 'Nabil Bank' && l.opening === 5000000));
  const v = await readVouchersFile('x.xlsx', ab);
  assert.ok(v.lines.length >= 4);
});

test('export for Busy: accounts, items, a sheet per voucher type', () => {
  const s = busySheets(collect(filled()));
  assert.ok(s.Accounts.find((r) => r.Name === 'Sharma Garage' && r.Group === 'Sundry Debtors'));
  assert.equal(s.Items.length, 2);
  assert.equal(s.Sale[0].Item, 'Brake Shoe Pulsar');
  assert.ok(s.Receipt.length === 2);
  assert.ok(s['Stock Transfer'].length >= 1);
});
