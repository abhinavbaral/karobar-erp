// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { Book, BookError } from '../src/db/book.js';
import { SCHEMA_VERSION, VOUCHER_TYPES } from '../src/db/schema.js';
import { profitLoss, balanceSheet, trialBalance, dayBook, ledgerStatement, dashboard, godownSummary } from '../src/db/reports.js';
import { fromBSParts, fyRange, toBS, parseBS, fyOf, addDays as addDaysT } from '../src/lib/nepdate.js';
import { toPaisa } from '../src/lib/money.js';

const SQL = await initSqlJs();
const R = (rupees) => Math.round(rupees * 100);
const d = (y, m, day) => fromBSParts(y, m, day);

function setup() {
  const b = Book.create(SQL, { name: 'Test Traders', booksFrom: d(2082, 4, 1) });
  const g = (n) => b.groupByName(n).id;
  const id = {
    cash: b.systemLedger('Cash').id,
    sales: b.systemLedger('Sales').id,
    purchase: b.systemLedger('Purchase').id,
    capital: b.saveLedger({ name: 'Owner Capital', group_id: g('Capital Account'), opening: -R(500000) }),
    bank: b.saveLedger({ name: 'Nabil Bank', group_id: g('Bank Accounts'), opening: R(300000) }),
    supplier: b.saveLedger({ name: 'Bajaj Parts', group_id: g('Sundry Creditors') }),
    customer: b.saveLedger({ name: 'Sharma Garage', group_id: g('Sundry Debtors') }),
    rent: b.saveLedger({ name: 'Rent', group_id: g('Indirect Expenses') }),
    salary: b.saveLedger({ name: 'Salary', group_id: g('Indirect Expenses') }),
    salaryPayable: b.saveLedger({ name: 'Salary Payable', group_id: g('Provisions') }),
  };
  b.saveLedger({ ...b.ledger(id.cash), opening: R(200000) });
  return { b, id };
}

function postYear1(b, id) {
  b.saveVoucher({ type: 'purchase', date: d(2082, 5, 2), partyId: id.supplier, applyVat: true, lines: [{ ledgerId: id.purchase, amount: R(100000) }] });
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 10), partyId: id.customer, applyVat: true, lines: [{ ledgerId: id.sales, amount: R(150000) }] });
  b.saveVoucher({ type: 'receipt', date: d(2082, 6, 1), partyId: id.bank, lines: [{ ledgerId: id.customer, amount: R(100000) }] });
  b.saveVoucher({ type: 'payment', date: d(2082, 6, 5), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(20000) }] });
  b.saveVoucher({ type: 'contra', date: d(2082, 7, 1), partyId: id.cash, lines: [{ ledgerId: id.bank, amount: R(50000) }] });
  b.saveVoucher({ type: 'journal', date: d(2083, 3, 30), lines: [
    { ledgerId: id.salary, amount: R(30000), side: 'Dr' },
    { ledgerId: id.salaryPayable, amount: R(30000), side: 'Cr' },
  ] });
  b.saveStockValue(fyRange('2082/83').to, R(40000));
}

test('BS dates and fiscal year', () => {
  assert.equal(toBS('2026-12-19'), '2083-09-04');
  assert.equal(fyOf('2026-12-19'), '2083/84');
  assert.equal(fyOf(d(2083, 3, 31)), '2082/83');
  assert.equal(parseBS('9-4', '2026-12-19'), '2026-12-19');
  assert.equal(parseBS('2083/9/4'), '2026-12-19');
  assert.equal(parseBS('2083-13-01'), null);
  assert.equal(parseBS('2083-09-40'), null);
});

test('money parsing', () => {
  assert.equal(toPaisa('1,23,456.78'), 12345678);
  assert.equal(toPaisa('=100*3'), 30000);
  assert.equal(toPaisa('abc'), null);
  assert.equal(toPaisa('alert(1)'), null);
});

test('year 1 P&L, Balance Sheet and Trial Balance', () => {
  const { b, id } = setup();
  postYear1(b, id);
  const { from, to } = fyRange('2082/83');

  const pl = profitLoss(b, from, to);
  assert.equal(pl.grossProfit, R(90000));
  assert.equal(pl.netProfit, R(40000));

  const bs = balanceSheet(b, to);
  assert.equal(bs.totalA, R(689500));
  assert.equal(bs.totalL, R(689500));
  assert.equal(bs.plCurrent, R(40000));
  assert.equal(bs.diff, 0);

  const tb = trialBalance(b, to);
  assert.equal(tb.dr, tb.cr);

  const vat = ledgerStatement(b, b.systemLedger('VAT').id, from, to);
  assert.equal(vat.closing, -R(6500)); // 19,500 out - 13,000 in = 6,500 payable
});

test('next fiscal year carries profit forward and still balances', () => {
  const { b, id } = setup();
  postYear1(b, id);
  b.saveVoucher({ type: 'sales', date: d(2083, 5, 1), partyId: id.cash, applyVat: false, lines: [{ ledgerId: id.sales, amount: R(10000) }] });
  const asOf = d(2083, 9, 4);
  const bs = balanceSheet(b, asOf);
  assert.equal(bs.plOpening, R(40000));
  assert.equal(bs.plCurrent, R(10000)); // stock unchanged at 40,000
  assert.equal(bs.totalA, bs.totalL);

  const tb = trialBalance(b, asOf);
  assert.equal(tb.dr, tb.cr);
  // income ledgers restart in the new year
  const sales = ledgerStatement(b, id.sales, fyRange('2083/84').from, asOf);
  assert.equal(sales.opening, 0);
  assert.equal(sales.closing, -R(10000));
  // asset ledgers carry forward
  const bank = ledgerStatement(b, id.bank, fyRange('2083/84').from, asOf);
  assert.equal(bank.opening, R(450000));
});

test('cancel and edit keep books right, with an audit trail', () => {
  const { b, id } = setup();
  const v = b.saveVoucher({ type: 'payment', date: d(2082, 6, 5), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(20000) }] });
  b.saveVoucher({ id: v, type: 'payment', date: d(2082, 6, 5), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(25000) }] });
  let { to } = fyRange('2082/83');
  assert.equal(ledgerStatement(b, id.rent, d(2082, 4, 1), to).closing, R(25000));
  b.cancelVoucher(v);
  assert.equal(ledgerStatement(b, id.rent, d(2082, 4, 1), to).closing, 0);
  assert.equal(dayBook(b, d(2082, 4, 1), to)[0].cancelled, 1);
  const actions = b.auditLog().filter((a) => a.entity === 'voucher').map((a) => a.action);
  assert.deepEqual(actions, ['cancel', 'update', 'create']);
});

test('voucher numbers run per type per fiscal year', () => {
  const { b, id } = setup();
  const mk = (date) => b.saveVoucher({ type: 'payment', date, partyId: id.cash, lines: [{ ledgerId: id.rent, amount: 100 }] });
  const a = b.voucher(mk(d(2082, 5, 1)));
  const c = b.voucher(mk(d(2082, 5, 2)));
  const n = b.voucher(mk(d(2083, 4, 1)));
  assert.deepEqual([a.number, c.number, n.number], [1, 2, 1]);
  assert.equal(b.voucherNo(c), 'PV-0002');
});

test('validation rules', () => {
  const { b, id } = setup();
  const bad = (input, msg) => assert.throws(() => b.saveVoucher(input), (e) => e instanceof BookError && msg.test(e.message));
  bad({ type: 'journal', date: d(2082, 5, 1), lines: [{ ledgerId: id.rent, amount: 100, side: 'Dr' }, { ledgerId: id.cash, amount: 90, side: 'Cr' }] }, /do not match/);
  bad({ type: 'contra', date: d(2082, 5, 1), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: 100 }] }, /cash and bank/);
  bad({ type: 'payment', date: d(2082, 5, 1), partyId: id.rent, lines: [{ ledgerId: id.salary, amount: 100 }] }, /cash or bank/);
  bad({ type: 'payment', date: d(2082, 5, 1), partyId: id.cash, lines: [] }, /at least one line/);
  bad({ type: 'payment', date: d(2081, 5, 1), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: 100 }] }, /before the books/);
  assert.throws(() => b.saveLedger({ name: 'rent', group_id: b.groupByName('Indirect Expenses').id }), /already exists/);
});

test('save and reopen from bytes', () => {
  const { b, id } = setup();
  postYear1(b, id);
  const bytes = b.export();
  const b2 = Book.open(SQL, bytes);
  const { to } = fyRange('2082/83');
  assert.equal(balanceSheet(b2, to).totalA, R(689500));
  assert.ok(dashboard(b2, to, d(2083, 3, 1)).recent.length > 0);
});

test('demo company balances', async () => {
  const { createDemoBook } = await import('../src/db/demo.js');
  const { todayIso } = await import('../src/lib/nepdate.js');
  const b = createDemoBook(SQL);
  const bs = balanceSheet(b, todayIso());
  assert.equal(bs.diff, 0);
  assert.equal(bs.totalA, bs.totalL);
  const d = dashboard(b, todayIso(), todayIso());
  assert.ok(d.cash > 0, 'demo cash should not go negative');
  assert.ok(d.vatPayable > 0);
});

test('company: Nepal by default, any country can be chosen; Nepal checks postal code / PAN, email always checked', () => {
  const b = Book.create(SQL, { name: 'X', booksFrom: d(2082, 4, 1), postalCode: '57217', email: 'A@B.com' });
  const c = b.company();
  assert.equal(c.country, 'Nepal');
  assert.equal(c.postal_code, '57217');
  assert.equal(c.email, 'a@b.com');
  assert.throws(() => b.updateCompany({ postal_code: '5721' }), /5 digits/);
  assert.throws(() => b.updateCompany({ pan: '12345' }), /9 digits/);
  assert.throws(() => b.updateCompany({ email: 'nope' }), /email/);
  assert.throws(() => Book.create(SQL, { name: 'Y', booksFrom: d(2082, 4, 1), pan: 'abc' }), /9 digits/);
  // another country: its own tax ID and postcode shapes, its own money symbol
  b.updateCompany({ country: 'India', pan: '27AAPFU0939F1ZV', postal_code: '400001', currency_symbol: '₹' });
  assert.equal(b.company().country, 'India');
  assert.equal(b.company().currency_symbol, '₹');
  const u = Book.create(SQL, { name: 'Z', country: 'United States', booksFrom: d(2082, 4, 1), pan: '12-3456789', postalCode: '10001' });
  assert.equal(u.company().country, 'United States');
  assert.equal(u.company().currency_symbol, '$');
});

test('a version-1 company file upgrades when opened', async () => {
  const b = Book.create(SQL, { name: 'Old Co', booksFrom: d(2082, 4, 1) });
  // turn it back into a v1 file: drop the new columns
  b.db.exec(`CREATE TABLE c1 AS SELECT id, name, address, pan, phone, email, vat_registered, vat_rate, books_from FROM company;
             DROP TABLE company; ALTER TABLE c1 RENAME TO company; UPDATE meta SET value = '1' WHERE key = 'schema_version';`);
  const old = b.export();
  const b2 = Book.open(SQL, old);
  assert.equal(b2.company().country, 'Nepal');
  assert.equal(b2.company().postal_code, '');
  assert.equal(b2.get("SELECT value FROM meta WHERE key='schema_version'").value, String((await import('../src/db/schema.js')).SCHEMA_VERSION));
  assert.equal(b2.company().currency_symbol, 'Rs.');
  assert.equal(b2.company().name, 'Old Co');
});

test('date of last entry ignores cancelled vouchers', () => {
  const { b, id } = setup();
  assert.equal(b.lastEntryDate(), null);
  b.saveVoucher({ type: 'payment', date: d(2082, 5, 1), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: 100 }] });
  const late = b.saveVoucher({ type: 'payment', date: d(2082, 6, 1), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: 100 }] });
  assert.equal(b.lastEntryDate(), d(2082, 6, 1));
  b.cancelVoucher(late);
  assert.equal(b.lastEntryDate(), d(2082, 5, 1));
});

test('amount in words uses lakh, crore, arab, kharab', async () => {
  const { amountInWords, numberInWords, money } = await import('../src/lib/money.js');
  assert.equal(amountInWords(12345678), 'Rupees One Lakh Twenty-Three Thousand Four Hundred Fifty-Six and Seventy-Eight Paisa Only');
  assert.equal(amountInWords(100000000), 'Rupees Ten Lakh Only');
  assert.equal(amountInWords(5), 'Five Paisa Only');
  assert.equal(amountInWords(0), 'Rupees Zero Only');
  assert.equal(numberInWords(10_00_00_000), 'Ten Crore');
  assert.equal(numberInWords(1_00_00_00_000), 'One Arab');
  assert.equal(numberInWords(2_50_00_00_00_000), 'Two Kharab Fifty Arab');
  assert.equal(numberInWords(1_23_45_67_89_012), 'One Kharab Twenty-Three Arab Forty-Five Crore Sixty-Seven Lakh Eighty-Nine Thousand Twelve');
  assert.equal(numberInWords(101), 'One Hundred One');
  assert.equal(money(1_00_00_00_000_00), '1,00,00,00,000.00'); // grouped as arab, never millions
});

test('currency symbol: Rs. by default, only Nepali choices allowed', () => {
  const b = Book.create(SQL, { name: 'X', booksFrom: d(2082, 4, 1) });
  assert.equal(b.company().currency_symbol, 'Rs.');
  b.updateCompany({ currency_symbol: 'रु' });
  assert.equal(b.company().currency_symbol, 'रु');
  assert.throws(() => b.updateCompany({ currency_symbol: '$' }), /symbol/);
});

// ---------------- security ----------------
const vaultMod = await import('../src/lib/vault.js');
const { Vault, isVault, userKeyId, RECOVERY_ID, newRecoveryKey } = vaultMod;
const FAST = 1000; // PBKDF2 iterations for tests only; the app uses 600,000

test('vault: encrypted on disk, opens only with the right password', async () => {
  const { b, id } = setup();
  postYear1(b, id);
  const plain = b.export();
  const v = Vault.create(FAST);
  await v.addKey(userKeyId('Baral'), 'correct horse battery');
  const rk = newRecoveryKey();
  await v.addKey(RECOVERY_ID, rk);
  const sealed = await v.seal(plain);

  assert.ok(isVault(sealed));
  assert.ok(!isVault(plain));
  // no readable company data in the file
  const text = new TextDecoder('latin1').decode(sealed);
  assert.ok(!text.includes('Bajaj Parts') && !text.includes('SQLite format'));

  await assert.rejects(Vault.unlock(sealed, userKeyId('baral'), 'wrong password'), /wrong/);
  await assert.rejects(Vault.unlock(sealed, userKeyId('nobody'), 'correct horse battery'), /wrong/);
  const { plain: back } = await Vault.unlock(sealed, userKeyId('BARAL'), 'correct horse battery');
  assert.equal(balanceSheet(Book.open(SQL, back), fyRange('2082/83').to).totalA, R(689500));
  // recovery key works with any spacing/case
  const { plain: viaRk } = await Vault.unlock(sealed, RECOVERY_ID, rk.toLowerCase().replace(/-/g, ' '));
  assert.equal(viaRk.length, back.length);
});

test('vault: a removed user can no longer open new saves; others still can', async () => {
  const v = Vault.create(FAST);
  await v.addKey(userKeyId('owner1'), 'owner-pass-1');
  await v.addKey(userKeyId('staff'), 'staff-pass-1');
  v.removeKey(userKeyId('staff'));
  const sealed = await v.seal(new Uint8Array([1, 2, 3]));
  await assert.rejects(Vault.unlock(sealed, userKeyId('staff'), 'staff-pass-1'), /wrong/);
  const { plain } = await Vault.unlock(sealed, userKeyId('owner1'), 'owner-pass-1');
  assert.deepEqual([...plain], [1, 2, 3]);
  // tampering is detected
  const bad = sealed.slice(); bad[bad.length - 1] ^= 1;
  await assert.rejects(Vault.unlock(bad, userKeyId('owner1'), 'owner-pass-1'), /damaged/);
});

test('roles are enforced inside the engine and audit records who', () => {
  const { b, id } = setup();
  b.enableSecurity('baral');
  b.addUser('ram', 'entry');
  b.addUser('sita', 'viewer');
  b.addUser('hari', 'accountant');
  const pay = (extra = {}) => ({ type: 'payment', date: d(2082, 6, 5), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: 100 }], ...extra });

  b.signIn('ram');
  const v = b.saveVoucher(pay());
  assert.throws(() => b.saveVoucher(pay({ id: v })), /Data entry users can’t alter vouchers/);
  assert.throws(() => b.cancelVoucher(v), /can’t cancel/);
  assert.throws(() => b.updateCompany({ name: 'Hacked' }), /can’t change company/);
  assert.throws(() => b.addUser('x1y', 'owner'), /can’t manage users/);

  b.signIn('sita');
  assert.throws(() => b.saveVoucher(pay()), /Viewer users can’t enter vouchers/);

  b.signIn('hari');
  b.cancelVoucher(v);
  assert.throws(() => b.updateCompany({ name: 'X' }), /Accountant users can’t/);

  const who = b.all("SELECT user, action FROM audit_log WHERE entity='voucher' ORDER BY id").map((r) => `${r.user}:${r.action}`);
  assert.deepEqual(who, ['ram:create', 'hari:cancel']);

  b.signIn('baral');
  assert.throws(() => b.deactivateUser('baral'), /at least one owner|yourself/);
  b.deactivateUser('ram');
  assert.throws(() => b.signIn('ram'), /switched off/);
  assert.throws(() => Book.checkUsername('a b'), /Username/);
});

test('version-3 file upgrades to users table', () => {
  const b = Book.create(SQL, { name: 'Old', booksFrom: d(2082, 4, 1) });
  b.db.exec(`DROP TABLE users; CREATE TABLE a2 AS SELECT id, at, action, entity, entity_id, before, after FROM audit_log;
             DROP TABLE audit_log; ALTER TABLE a2 RENAME TO audit_log; UPDATE meta SET value='3' WHERE key='schema_version';`);
  const b2 = Book.open(SQL, b.export());
  assert.equal(b2.users().length, 0);
  assert.equal(b2.securityOn(), false);
  b2.saveLedger({ name: 'After upgrade', group_id: b2.groupByName('Indirect Expenses').id });
});

test('weekday with BS date', async () => {
  const { toBSDay, weekday } = await import('../src/lib/nepdate.js');
  assert.equal(weekday('2026-12-19'), 'Saturday');
  assert.equal(toBSDay('2026-12-19'), 'Saturday, 4 Poush 2083');
  assert.equal(toBSDay('2026-12-21', true), 'Mon, 6 Poush 2083');
});

test('mid-year switch: income/expense openings count in the first year, then roll into P&L A/c', () => {
  // books start 1 Poush 2082 (mid FY 2082/83) with year-to-date figures brought in as openings
  const b = Book.create(SQL, { name: 'Switcher', booksFrom: d(2082, 9, 1) });
  const g = (n) => b.groupByName(n).id;
  const cash = b.systemLedger('Cash').id;
  b.saveLedger({ ...b.ledger(cash), opening: R(80000) });
  b.saveLedger({ ...b.ledger(b.systemLedger('Sales').id), opening: -R(500000) });       // sales so far this year
  b.saveLedger({ ...b.ledger(b.systemLedger('Purchase').id), opening: R(300000) });     // purchases so far
  const rent = b.saveLedger({ name: 'Rent', group_id: g('Indirect Expenses'), opening: R(60000) });
  b.saveLedger({ name: 'Capital', group_id: g('Capital Account'), opening: -R(160000) });
  b.saveLedger({ name: 'Debtors', group_id: g('Sundry Debtors'), opening: R(220000) });
  b.saveVoucher({ type: 'payment', date: d(2082, 10, 1), partyId: cash, lines: [{ ledgerId: rent, amount: R(10000) }] });
  assert.equal(b.get('SELECT SUM(opening) AS s FROM ledgers').s, 0);

  const fy = fyRange('2082/83');
  const pl = profitLoss(b, fy.from, fy.to);
  assert.equal(pl.netProfit, R(500000 - 300000 - 60000 - 10000)); // 1,30,000 includes the year-to-date openings
  const bs = balanceSheet(b, fy.to);
  assert.equal(bs.totalA, bs.totalL);
  assert.equal(bs.plCurrent, R(130000));
  assert.equal(trialBalance(b, fy.to).dr, trialBalance(b, fy.to).cr);

  // next year: last year's profit sits in P&L A/c, this year's P&L starts clean
  const next = fyRange('2083/84');
  const bs2 = balanceSheet(b, next.to);
  assert.equal(bs2.plOpening, R(130000));
  assert.equal(bs2.plCurrent, 0);
  assert.equal(bs2.totalA, bs2.totalL);
  assert.equal(ledgerStatement(b, rent, next.from, next.to).opening, 0);
});

// ---------------- import from Tally / Busy ----------------
const imp = await import('../src/lib/importers.js');
const { planImport } = await import('../src/db/importPlan.js');
const fsx = await import('node:fs');
const fixture = (f) => new Uint8Array(fsx.readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));

test('import: Tally masters XML (UTF-16) with custom groups and reserved ledgers', async () => {
  const parsed = await imp.readMastersFile('Master.xml', fixture('tally-masters.xml'));
  assert.equal(parsed.source, 'Tally XML');
  const shrestha = parsed.ledgers.find((l) => l.name === 'Shrestha & Sons');
  assert.equal(shrestha.opening, R(50000)); // Tally -50000 = Dr
  assert.equal(shrestha.address, 'New Road, Kathmandu');
  assert.equal(shrestha.pan, '301112223');

  const b = Book.create(SQL, { name: 'Head Office', booksFrom: d(2083, 4, 1) });
  const plan = planImport(b, parsed);
  assert.equal(plan.counts.error, 0);
  assert.deepEqual(plan.toCreate.map((g) => `${g.our} < ${g.parent}`), [
    'Kathmandu Debtors < Sundry Debtors', 'Office Expenses < Indirect Expenses', 'Telephone & Internet < Office Expenses',
  ]);
  assert.equal(plan.counts.exists, 2); // Cash and Profit & Loss A/c are built in
  assert.equal(plan.totals.diff, 0);

  const done = b.importMasters(plan, { updateExisting: true });
  assert.deepEqual(done, { groups: 3, created: 5, updated: 2, skipped: 0 });
  assert.equal(b.ledgerByName('Cash').opening, R(75000));
  assert.equal(b.ledgerByName('Profit & Loss A/c').opening, -R(120000));
  assert.equal(b.group(b.ledgerByName('Ncell Bill').group_id).name, 'Telephone & Internet');
  assert.equal(b.group(b.groupByName('Telephone & Internet').parent_id).name, 'Office Expenses');
  const bs = balanceSheet(b, d(2083, 9, 4));
  assert.equal(bs.diff, 0);
  assert.equal(bs.totalA, bs.totalL);
  assert.equal(b.auditLog(1)[0].entity, 'import');
});

test('import: Busy account list from Excel, group names translated', async () => {
  const parsed = await imp.readMastersFile('accounts.xlsx', fixture('busy-accounts.xlsx'));
  assert.equal(parsed.ledgers.length, 15);
  const b = Book.create(SQL, { name: 'Branch', booksFrom: d(2083, 4, 1) });
  const plan = planImport(b, parsed);
  assert.equal(plan.counts.error, 0, JSON.stringify(plan.rows.filter((r) => r.status === 'error')));
  const where = Object.fromEntries(plan.rows.map((r) => [r.name, r.groupOur]));
  assert.equal(where['Shop Rent'], 'Indirect Expenses');
  assert.equal(where['Freight Inward'], 'Direct Expenses');
  assert.equal(where['Sales A/c'], 'Sales Accounts');
  assert.equal(where['Security Deposit - NEA'], 'Deposits (Asset)');
  assert.equal(where['Cash'], 'Cash-in-Hand');
  assert.equal(plan.rows.find((r) => r.name === 'Bajaj Auto Ltd').opening, -R(92500.5));
  assert.equal(plan.totals.diff, 0);
  b.importMasters(plan, { updateExisting: true });
  assert.equal(b.ledgerByName('Koshi Motors').pan, '301234567');
  assert.equal(balanceSheet(b, d(2083, 9, 4)).diff, 0);
});

test('import: CSV with Dr/Cr text, errors, duplicates, unknown groups, existing skipped', async () => {
  const csv = 'Ledger Name,Under,Opening Balance\n' +
    'Ram Traders,Sundry Debtors,"1,000.00 Dr"\n' +
    'Ram Traders,Sundry Debtors,5\n' +
    'Mystery,Something Odd,0\n' +
    'Cash,Cash-in-Hand,abc\n' +
    'Sita Suppliers,Sundry Creditors,(1000)\n' +
    'Electricity,Utility Expenses,0\n' +
    'Grand Total,,1000\n';
  const parsed = await imp.readMastersFile('x.csv', new TextEncoder().encode(csv));
  const b = Book.create(SQL, { name: 'C', booksFrom: d(2083, 4, 1) });
  b.saveLedger({ name: 'Sita Suppliers', group_id: b.groupByName('Sundry Creditors').id });
  let plan = planImport(b, parsed);
  const st = Object.fromEntries(plan.rows.map((r, i) => [`${i}:${r.name}`, r.status]));
  assert.deepEqual(st, { '0:Ram Traders': 'new', '1:Ram Traders': 'error', '2:Mystery': 'error', '3:Cash': 'error', '4:Sita Suppliers': 'exists', '5:Electricity': 'new' });
  assert.equal(plan.rows[5].groupOur, 'Utility Expenses'); // new group, guessed under Indirect Expenses
  assert.equal(plan.toCreate[0].parent, 'Indirect Expenses');
  // the user puts "Something Odd" into an existing group
  plan = planImport(b, parsed, { 'Something Odd': 'map:Suspense A/c' });
  assert.equal(plan.rows[2].status, 'new');
  const done = b.importMasters(plan);
  assert.equal(done.created, 3);
  assert.equal(b.ledgerByName('Sita Suppliers').opening, 0); // existing left alone
  assert.equal(b.ledgerByName('Ram Traders').opening, R(1000));
});

test('import: roles and file checks', async () => {
  await assert.rejects(imp.readMastersFile('a.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), /Save As/);
  assert.throws(() => imp.parseTallyXml('<foo/>'), /not a Tally export/);
  const b = Book.create(SQL, { name: 'R', booksFrom: d(2083, 4, 1) });
  b.enableSecurity('own');
  b.addUser('dataop', 'entry');
  b.signIn('dataop');
  const plan = planImport(b, imp.tableToLedgers([['Name', 'Group'], ['X1', 'Sundry Debtors']]));
  b.importMasters(plan); // data entry may create ledgers
  const plan2 = planImport(b, imp.tableToLedgers([['Name', 'Group'], ['X2', 'Brand New Group Expenses']]));
  assert.throws(() => b.importMasters(plan2), /can’t change groups/);
});

// ---------------- voucher import ----------------
const { planVoucherImport } = await import('../src/db/voucherPlan.js');

async function tallyCompany() {
  const b = Book.create(SQL, { name: 'HO', booksFrom: d(2083, 4, 1) });
  b.importMasters(planImport(b, await imp.readMastersFile('m.xml', fixture('tally-masters.xml'))), { updateExisting: true });
  b.saveLedger({ name: 'Discount Allowed', group_id: b.groupByName('Indirect Expenses').id });
  return b;
}

test('voucher import: Tally XML with exact entries, re-import skips duplicates', async () => {
  const b = await tallyCompany();
  const parsed = await imp.readVouchersFile('DayBook.xml', fixture('tally-vouchers.xml'));
  assert.equal(parsed.vouchers.length, 11);
  const plan = planVoucherImport(b, parsed);
  assert.deepEqual(plan.counts, { ok: 8, duplicate: 0, error: 1 }); // cancelled + optional left out, Mystery Vendor missing
  assert.deepEqual(plan.missing, [['Mystery Vendor', 1]]);
  const done = b.importVouchers(plan.items);
  assert.equal(done.created, 8);

  const vs = dayBook(b, d(2083, 4, 1), d(2083, 9, 30));
  const types = vs.map((v) => v.type).join(',');
  assert.equal(types, 'sales,purchase,sales,receipt,payment,contra,journal,credit_note');
  const s2 = vs.find((v) => v.ref_no === 'Tally Sales 2');
  assert.equal(s2.total, R(56370)); // discount kept exactly
  assert.equal(s2.vat, R(6370));
  assert.equal(s2.taxable, R(50000));
  const cnote = vs.find((v) => v.type === 'credit_note');
  assert.equal(cnote.no, 'CN-0001');
  assert.equal(b.voucher(cnote.id).taxable, R(10000), 'credit note taxable value found from its sales line');
  assert.equal(b.voucher(cnote.id).vat, R(1300));
  // VAT ledger: 13,000 + 6,370 out, 26,000 + 1,300 in
  const vat = ledgerStatement(b, b.systemLedger('VAT').id, d(2083, 4, 1), d(2083, 9, 30));
  assert.equal(vat.closing, R(26000 + 1300 - 13000 - 6370));
  assert.equal(trialBalance(b, d(2083, 9, 30)).dr, trialBalance(b, d(2083, 9, 30)).cr);

  const again = planVoucherImport(b, parsed);
  assert.equal(again.counts.ok, 0);
  assert.equal(again.counts.duplicate, 8);
});

test('voucher import: spreadsheet template groups rows into vouchers', async () => {
  const b = Book.create(SQL, { name: 'Branch', booksFrom: d(2083, 4, 1) });
  b.importMasters(planImport(b, await imp.readMastersFile('a.xlsx', fixture('busy-accounts.xlsx'))), { updateExisting: true });
  b.saveLedger({ name: 'Staff Salary', group_id: b.groupByName('Indirect Expenses').id });
  b.saveLedger({ name: 'Salary Payable', group_id: b.groupByName('Provisions').id });
  const csv = imp.VOUCHER_TEMPLATE.replace(/NIC Asia Bank/g, 'NIC Asia Bank').replace(/,Sales,/g, ',Sales A/c,').replace(/,Purchase,50000/, ',Purchase A/c,50000');
  const parsed = await imp.readVouchersFile('v.csv', new TextEncoder().encode(csv));
  const plan = planVoucherImport(b, parsed);
  assert.equal(plan.counts.error, 0, JSON.stringify(plan.vouchers.filter((v) => v.status === 'error').map((v) => v.message)));
  assert.equal(plan.counts.ok, 6); // the two sales rows S-101 make one voucher, the journal J-9 too
  const sale = plan.vouchers.find((v) => v.number === 'S-101');
  assert.equal(sale.total, R(12500 * 1.13));
  b.importVouchers(plan.items);
  assert.equal(planVoucherImport(b, parsed).counts.duplicate, 6);
  const tb = trialBalance(b, d(2083, 9, 30));
  assert.equal(tb.dr, tb.cr);
});

test('voucher import: bad rows are reported, nothing half-saved', async () => {
  const b = Book.create(SQL, { name: 'E', booksFrom: d(2083, 4, 1) });
  const csv = 'Date,Voucher Type,Ledger,Amount,Party\n' +
    '2083-09-01,Sales,Sales,abc,Cash\n' +
    '2083-02-01,Sales,Sales,100,Cash\n' +
    '2083-09-01,Credit,Sales,100,Cash\n' +
    '2083-09-01,Payment,Rent,100,Cash\n' +
    '31/31/2026,Payment,Rent,100,Cash\n' +
    '2083-09-01,Receipt,Sales,100,Cash\n';
  const plan = planVoucherImport(b, await imp.readVouchersFile('x.csv', new TextEncoder().encode(csv)));
  const msgs = plan.vouchers.map((v) => `${v.status}:${v.message}`);
  assert.deepEqual(msgs, [
    'error:An amount is not a number', 'error:Before the books begin', 'error:Voucher type “Credit” is not supported',
    'error:Ledger not here: Rent', 'error:Date not understood', 'ok:',
  ]);
  // a failing item rolls the whole batch back
  const items = [plan.items[0], { key: 'bad', input: { type: 'payment', date: d(2083, 9, 1), partyId: 999, lines: [] } }];
  assert.throws(() => b.importVouchers(items));
  assert.equal(b.get('SELECT COUNT(*) AS n FROM vouchers').n, 0);
});

test('imported vouchers that do not fit the form are detected', async () => {
  const b = await tallyCompany();
  b.importVouchers(planVoucherImport(b, await imp.readVouchersFile('d.xml', fixture('tally-vouchers.xml'))).items);
  const vs = dayBook(b, d(2083, 4, 1), d(2083, 9, 30));
  const fit = Object.fromEntries(vs.map((v) => [v.ref_no, b.formFits(b.voucher(v.id))]));
  assert.equal(fit['Tally Sales 1'], true);
  assert.equal(fit['Tally Sales 2'], true); // its discount line is now a "less" line on the form
  assert.equal(fit['Tally Receipt 1'], true);
  assert.equal(fit['Tally Journal 1'], true);
  const own = b.saveVoucher({ type: 'sales', date: d(2083, 9, 1), partyId: b.ledgerByName('Cash').id, applyVat: true, lines: [{ ledgerId: b.systemLedger('Sales').id, amount: R(100) }] });
  assert.equal(b.formFits(b.voucher(own)), true);
});

test('cash/bank book, monthly summary (every month) and day-wise (every day)', async () => {
  const { cashBankBook, monthlySummary, dayWise, fyMonths } = await import('../src/db/reports.js');
  const { b, id } = setup();
  postYear1(b, id);
  const { from, to } = fyRange('2082/83');
  const cb = cashBankBook(b, from, to);
  assert.deepEqual(cb.map((r) => r.name).sort(), ['Cash', 'Nabil Bank']);
  assert.equal(cb.find((r) => r.name === 'Nabil Bank').closing, R(450000));

  assert.equal(fyMonths(b, to).length, 12);
  const ms = monthlySummary(b, id.cash, to);
  assert.equal(ms.rows.length, 12);
  assert.equal(ms.rows[0].label, 'Shrawan 2082');
  assert.equal(ms.rows[2].cr, R(20000)); // Ashwin: rent
  assert.equal(ms.rows[11].closing, R(130000));
  assert.ok(ms.rows.filter((r) => r.count === 0).length >= 9); // quiet months still listed

  const dw = dayWise(b, id.cash, d(2082, 6, 1), d(2082, 6, 10));
  assert.equal(dw.rows.length, 10);
  assert.equal(dw.rows[3].closing, R(200000)); // 4 Ashwin: nothing yet
  assert.equal(dw.rows[4].cr, R(20000));       // 5 Ashwin: rent
  assert.equal(dw.rows[9].closing, R(180000)); // carried forward through empty days
});

test('ratio analysis', async () => {
  const { ratioAnalysis } = await import('../src/db/reports.js');
  const { b, id } = setup();
  postYear1(b, id);
  const { from, to } = fyRange('2082/83');
  const ra = ratioAnalysis(b, from, to);
  const r = Object.fromEntries(ra.ratios.map((x) => [x.name, x.ratio]));
  const g = Object.fromEntries(ra.groups.map((x) => [x.name, x.value ?? x.ratio]));
  // CA: cash 130k + bank 450k + debtors 69.5k + stock 40k = 689.5k; CL: creditors 113k + VAT 6.5k + salary 30k = 149.5k
  assert.equal(g['Working Capital'], R(540000));
  assert.ok(Math.abs(r['Current Ratio'] - 689500 / 149500) < 1e-9);
  assert.ok(Math.abs(r['Gross Profit %'] - 60) < 1e-9);       // 90k of 150k
  assert.ok(Math.abs(r['Net Profit %'] - 26.666666) < 1e-4);   // 40k of 150k
  assert.equal(r['Debt / Equity Ratio'], 0);
});

test('sales/purchase register (VAT books) and VAT position', async () => {
  const { vatRegister, vatPosition, registerCsv } = await import('../src/db/reports.js');
  const { b, id } = setup();
  postYear1(b, id);
  b.saveLedger({ ...b.ledger(id.customer), pan: '601234567' });
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 20), partyId: id.cash, applyVat: false, lines: [{ ledgerId: id.sales, amount: R(5000) }] });
  const { from, to } = fyRange('2082/83');
  const s = vatRegister(b, 'sales', from, to);
  assert.equal(s.bills.length, 2);
  assert.deepEqual(s.bills.map((x) => [x.total, x.taxable, x.nonTaxable, x.vat]), [[R(169500), R(150000), 0, R(19500)], [R(5000), 0, R(5000), 0]]);
  assert.equal(s.bills[0].pan, '601234567');
  assert.equal(s.months.length, 1);
  assert.equal(s.totals.vat, R(19500));
  const vp = vatPosition(b, from, to);
  assert.equal(vp.payable, R(6500)); // matches the VAT ledger
  const csv = registerCsv(s, b.company());
  assert.ok(csv.includes('"Buyer\'s PAN"') && csv.includes('"169500.00"'));
});

test('outstandings with FIFO ageing', async () => {
  const { outstandings } = await import('../src/db/reports.js');
  const { b, id } = setup();
  const sale = (date, amt) => b.saveVoucher({ type: 'sales', date, partyId: id.customer, applyVat: false, lines: [{ ledgerId: id.sales, amount: R(amt) }] });
  sale(d(2082, 5, 1), 10000);   // old
  sale(d(2082, 8, 1), 20000);   // newer
  b.saveVoucher({ type: 'receipt', date: d(2082, 8, 15), partyId: id.cash, lines: [{ ledgerId: id.customer, amount: R(12000) }] });
  const asOf = d(2082, 9, 1);
  const o = outstandings(b, 'receivable', asOf);
  assert.equal(o.rows.length, 1);
  const r = o.rows[0];
  assert.equal(r.balance, R(18000));
  // the 12,000 receipt cleared the 10,000 Bhadra bill and 2,000 of the Mangsir one
  assert.equal(r.oldest, d(2082, 8, 1));
  assert.equal(r.buckets[0], R(18000)); // 30 days old -> 0–30
  const p = outstandings(b, 'payable', asOf);
  assert.equal(p.rows.length, 0);
});

test('printing: tax invoice, voucher slip and multi-account statements', async () => {
  const { createDemoBook } = await import('../src/db/demo.js');
  const { invoiceHtml, voucherHtml, ledgerStatementsHtml } = await import('../src/print/docs.js');
  const b = createDemoBook(SQL);
  const hm = b.ledgerByName('Himalayan Motors');
  b.saveLedger({ ...hm, pan: '609876543', address: 'Itahari <script>alert(1)</script>' });
  const all = dayBook(b, '2000-01-01', '2100-01-01');
  const sale = all.find((v) => v.type === 'sales' && v.particulars === 'Himalayan Motors');
  const html = invoiceHtml(b, sale.id, ['Original (for buyer)', 'Copy (for seller)']);
  assert.match(html, /TAX INVOICE/);
  assert.match(html, /609876543/);
  assert.match(html, /600000000/, 'seller PAN');
  assert.match(html, /Rupees One Lakh Seventy-Four Thousand Twenty Only/);
  assert.match(html, /1,74,020\.00/);
  assert.equal((html.match(/class="page"/g) || []).length, 2, 'two copies');
  assert.ok(!html.includes('<script>alert'), 'ledger text is escaped');
  const pay = all.find((v) => v.type === 'payment');
  const slip = voucherHtml(b, pay.id);
  assert.match(slip, /PAYMENT VOUCHER/);
  assert.ok(slip.indexOf('Freight Inward') < slip.indexOf('To Cash'), 'debits before credits');
  const { from, to } = fyRange(fyOf('2026-12-19'));
  const st = ledgerStatementsHtml(b, [hm.id, b.ledgerByName('Cash').id], from, to);
  assert.equal((st.match(/class="page"/g) || []).length, 2);
  assert.match(st, /Closing balance/);
});

test('voucher types: own prefix and numbering, locks once used, switched-off types', () => {
  const { b, id } = setup();
  const sale = (extra = {}) => b.saveVoucher({ type: 'sales', date: d(2082, 5, 10), partyId: id.customer, applyVat: true, lines: [{ ledgerId: id.sales, amount: R(1000) }], ...extra });
  const s1 = sale();
  const branch = b.saveVoucherType({ name: 'Branch Sales', base: 'sales', prefix: 'br-si', width: 5, startNo: 101, narration: 'Damak branch' });
  assert.equal(b.voucherType(branch).prefix, 'BR-SI');
  const bs1 = sale({ vtypeId: branch });
  const bs2 = sale({ vtypeId: branch });
  const s2 = sale();
  assert.deepEqual([s1, bs1, bs2, s2].map((v) => b.voucherNo(b.voucher(v))), ['SI-0001', 'BR-SI-00101', 'BR-SI-00102', 'SI-0002']);
  // each type is its own series in reports
  assert.equal(dayBook(b, d(2082, 5, 10), d(2082, 5, 10)).find((v) => v.id === bs1).typeLabel, 'Branch Sales');
  // wrong base, clashes, locks
  assert.throws(() => b.saveVoucher({ type: 'purchase', vtypeId: branch, date: d(2082, 5, 10), partyId: id.supplier, lines: [{ ledgerId: id.purchase, amount: 100 }] }), /not a purchase/);
  assert.throws(() => b.saveVoucherType({ name: 'Cash Sales', base: 'sales', prefix: 'SI' }), /already uses the prefix SI/);
  assert.throws(() => b.saveVoucherType({ name: 'branch sales', base: 'sales', prefix: 'BS' }), /already a voucher type called/);
  assert.throws(() => b.saveVoucherType({ name: 'X', base: 'sales', prefix: 'A B' }), /Prefix/);
  assert.throws(() => b.saveVoucherType({ id: branch, name: 'Branch Sales', prefix: 'BR', width: 5, startNo: 101 }), /locked/);
  b.saveVoucherType({ id: branch, name: 'Damak Sales', prefix: 'BR-SI', width: 5, startNo: 101, narration: '' }); // rename is fine
  assert.equal(b.voucherNo(b.voucher(bs1)), 'BR-SI-00101');
  const sys = b.baseVtype('sales');
  assert.throws(() => b.saveVoucherType({ id: sys.id, name: 'Invoice', prefix: 'SI' }), /predefined/);
  assert.throws(() => b.saveVoucherType({ id: sys.id, name: 'Sales', prefix: 'SI', active: false }), /can’t be switched off/);
  b.saveVoucherType({ id: branch, name: 'Damak Sales', prefix: 'BR-SI', width: 5, startNo: 101, active: false });
  assert.throws(() => sale({ vtypeId: branch }), /switched off/);
  // an unused predefined type can change its prefix
  const pv = b.baseVtype('journal');
  b.saveVoucherType({ id: pv.id, name: 'Journal', prefix: 'JNL', width: 3, startNo: 1 });
  const j = b.saveVoucher({ type: 'journal', date: d(2082, 5, 10), lines: [{ ledgerId: id.rent, amount: 500, side: 'Dr' }, { ledgerId: id.cash, amount: 500, side: 'Cr' }] });
  assert.equal(b.voucherNo(b.voucher(j)), 'JNL-001');
  // a new fiscal year starts again at the starting number; reopen keeps it all
  const b2 = Book.open(SQL, b.export());
  assert.equal(b2.nextNumber(branch, '2083/84'), 101);
  assert.equal(b2.nextNumber(branch, '2082/83'), 103);
  assert.ok(b2.auditLog().some((a) => a.entity === 'voucher_type'));
});

test('version-5 company file upgrades: vouchers keep their numbers, entries stay linked', () => {
  const { b, id } = setup();
  postYear1(b, id);
  const before = dayBook(b, '2000-01-01', '2100-01-01').map((v) => `${v.id}:${v.no}:${v.total}`);
  const tb = trialBalance(b, d(2082, 4, 1), d(2083, 3, 31));
  // turn it back into a v5 file: old vouchers table (numbered per base type), no voucher_types
  b.db.run('PRAGMA foreign_keys = OFF;');
  b.db.exec(`CREATE TABLE v5 (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, fy TEXT NOT NULL, number INTEGER NOT NULL,
      date TEXT NOT NULL, narration TEXT DEFAULT '', party_id INTEGER REFERENCES ledgers(id), ref_no TEXT DEFAULT '',
      taxable INTEGER NOT NULL DEFAULT 0, vat INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
      cancelled INTEGER NOT NULL DEFAULT 0, import_key TEXT, created_at TEXT, updated_at TEXT, UNIQUE (type, fy, number));
    INSERT INTO v5 SELECT id, type, fy, number, date, narration, party_id, ref_no, taxable, vat, total, cancelled, import_key, created_at, updated_at FROM vouchers;
    DROP TABLE vouchers; ALTER TABLE v5 RENAME TO vouchers; DROP TABLE voucher_types;
    UPDATE meta SET value = '5' WHERE key = 'schema_version';`);
  const old = b.export();
  const b2 = Book.open(SQL, old);
  assert.equal(b2.getMeta('schema_version'), String(SCHEMA_VERSION));
  assert.deepEqual(dayBook(b2, '2000-01-01', '2100-01-01').map((v) => `${v.id}:${v.no}:${v.total}`), before);
  assert.deepEqual(trialBalance(b2, d(2082, 4, 1), d(2083, 3, 31)), tb);
  assert.equal(b2.all('PRAGMA foreign_key_check').length, 0);
  assert.equal(b2.get('PRAGMA foreign_keys').foreign_keys, 1);
  assert.equal(b2.voucherTypes().length, Object.keys(VOUCHER_TYPES).length, 'one built-in type per kind of voucher');
  // numbering carries on from the old numbers
  const next = b2.saveVoucher({ type: 'sales', date: d(2082, 5, 12), partyId: id.customer, lines: [{ ledgerId: id.sales, amount: R(10) }] });
  assert.equal(b2.voucherNo(b2.voucher(next)), 'SI-0002');
});

test('multiple ledgers and groups: all-or-nothing with every bad row named', () => {
  const { b, id } = setup();
  const debtors = b.groupByName('Sundry Debtors').id;
  const before = b.ledgers().length;
  const bad = () => b.saveLedgers([
    { key: 'a', name: 'Koshi Motors', group_id: debtors, opening: R(5000) },
    { key: 'b', name: 'Sharma Garage', group_id: debtors, opening: 0 }, // already exists
    { key: 'c', name: '', group_id: debtors, opening: 0 },
  ]);
  assert.throws(bad, (e) => e.rows.length === 2 && e.rows[0].key === 'b' && /already exists/.test(e.rows[0].message) && /2 rows/.test(e.message));
  assert.equal(b.ledgers().length, before, 'nothing saved');
  const r = b.saveLedgers([
    { name: 'Koshi Motors', group_id: debtors, opening: R(5000) },
    { name: 'Mechi Autos', group_id: debtors, opening: -R(200) },
    { id: id.customer, name: 'Sharma Garage Pvt', group_id: debtors, opening: R(100), pan: '123456789' },
  ]);
  assert.deepEqual(r, { created: 2, altered: 1 });
  assert.equal(b.ledger(id.customer).name, 'Sharma Garage Pvt');
  assert.equal(b.ledger(id.customer).pan, '123456789');
  const g = b.saveGroups([
    { name: 'Jhapa Debtors', parent_id: debtors },
    { name: 'Ilam Debtors', parent_id: debtors },
  ]);
  assert.equal(g.created, 2);
  assert.throws(() => b.saveGroups([{ name: 'Morang Debtors', parent_id: debtors }, { name: 'jhapa debtors', parent_id: debtors }]), /Row 2: .*already exists/);
  assert.ok(!b.groupByName('Morang Debtors'), 'nothing saved');
});

test('delete group: only an empty group of your own', () => {
  const { b } = setup();
  const debtors = b.groupByName('Sundry Debtors').id;
  const zero = b.saveGroup({ name: '0', parent_id: b.groupByName('Loans & Advances (Asset)').id });
  const o = b.saveGroup({ name: 'o', parent_id: zero });
  assert.throws(() => b.deleteGroup(zero), /has 1 group under it \(o\)/);
  assert.throws(() => b.deleteGroup(debtors), /built-in/);
  const withLedger = b.saveGroup({ name: 'Jhapa Debtors', parent_id: debtors });
  b.saveLedger({ name: 'Koshi Motors', group_id: withLedger });
  assert.throws(() => b.deleteGroup(withLedger), /has 1 ledger in it/);
  b.deleteGroup(o);
  b.deleteGroup(zero);
  assert.ok(!b.groupByName('0') && !b.groupByName('o'));
  assert.ok(b.auditLog().some((a) => a.entity === 'group' && a.action === 'delete'));
});

test('delete ledger: only one no voucher has used, with no opening balance', () => {
  const { b, id } = setup();
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 10), partyId: id.customer, lines: [{ ledgerId: id.sales, amount: R(100) }] });
  const debtors = b.groupByName('Sundry Debtors').id;
  const spare = b.saveLedger({ name: 'Typo Ledger', group_id: debtors });
  const opened = b.saveLedger({ name: 'Has Opening', group_id: debtors, opening: R(50) });
  const cancelled = b.saveLedger({ name: 'Once Used', group_id: debtors });
  const v = b.saveVoucher({ type: 'sales', date: d(2082, 5, 11), partyId: cancelled, lines: [{ ledgerId: id.sales, amount: R(10) }] });
  b.cancelVoucher(v);
  assert.match(b.ledgerDeleteBlock(id.customer), /used in 1 voucher, so it stays/);
  assert.match(b.ledgerDeleteBlock(cancelled), /used in 1 voucher \(1 cancelled\)/);
  assert.match(b.ledgerDeleteBlock(opened), /opening balance/);
  assert.match(b.ledgerDeleteBlock(b.ledgerByName('Cash').id), /built-in/);
  assert.throws(() => b.deleteLedger(id.customer), /stays/);
  b.deleteLedger(spare);
  assert.ok(!b.ledgerByName('Typo Ledger'));
  assert.ok(b.auditLog().some((a) => a.entity === 'ledger' && a.action === 'delete'));
});

test('roles: owner can change what each role may do, per company', () => {
  const { b, id } = setup();
  b.enableSecurity('baral');
  b.addUser('ram', 'entry');
  b.addUser('sita', 'viewer');
  const debtors = b.groupByName('Sundry Debtors').id;
  b.signIn('ram');
  const l = b.saveLedger({ name: 'Koshi Motors', group_id: debtors });
  assert.throws(() => b.saveLedger({ ...b.ledger(l), name: 'Koshi Motors Pvt' }), /Data entry users can’t alter ledgers/);
  assert.throws(() => b.setRoleRules('entry', ['ledger.alter']), /can’t manage users/);
  // the owner lets data entry alter ledgers
  b.signIn('baral');
  b.setRoleRules('entry', ['voucher.create', 'ledger.create', 'ledger.alter', 'daybook.view']);
  b.signIn('ram');
  assert.ok(b.can('ledger.alter'));
  b.saveLedger({ ...b.ledger(l), name: 'Koshi Motors Pvt' });
  assert.ok(!b.can('voucher.alter'), 'the rest stays as it was');
  // owner-only actions can't be handed out, and the owner role can't be limited
  b.signIn('baral');
  assert.throws(() => b.setRoleRules('viewer', ['users.manage']), /Only the owner can manage users/);
  assert.throws(() => b.setRoleRules('owner', []), /always do everything/);
  // a viewer with nothing at all
  b.setRoleRules('viewer', []);
  b.signIn('sita');
  assert.ok(!b.can('reports.view'));
  // the rules travel with the company file, and can go back to default
  const b2 = Book.open(SQL, b.export());
  b2.signIn('ram');
  assert.ok(b2.can('ledger.alter'));
  b2.signIn('baral');
  b2.setRoleRules('entry', null);
  b2.signIn('ram');
  assert.ok(!b2.can('ledger.alter'));
  assert.ok(b2.auditLog().some((a) => a.entity === 'role'));
});

test('credit note and debit note: entries, VAT registers, upgrade from v6', async () => {
  const { vatRegister, vatPosition } = await import('../src/db/reports.js');
  const { b, id } = setup();
  const sale = b.saveVoucher({ type: 'sales', date: d(2082, 5, 10), partyId: id.customer, applyVat: true, lines: [{ ledgerId: id.sales, amount: R(10000) }] });
  // customer returns part: credit note
  const cn = b.saveVoucher({ type: 'credit_note', date: d(2082, 5, 15), partyId: id.customer, refNo: b.voucherNo(b.voucher(sale)), applyVat: true, lines: [{ ledgerId: id.sales, amount: R(2000) }] });
  const ce = b.voucher(cn).entries;
  assert.equal(ce.find((e) => e.role === 'party').amount, -R(2260), 'customer credited 2000 + 13% VAT');
  assert.equal(ce.find((e) => e.role === 'line').amount, R(2000), 'sales debited');
  assert.equal(ce.find((e) => e.role === 'vat').amount, R(260), 'output VAT reversed');
  assert.equal(b.voucherNo(b.voucher(cn)), 'CN-0001');
  assert.equal(b.balanceOf(id.customer, d(2082, 5, 31)), R(11300 - 2260));
  // purchase and a debit note back to the supplier
  b.saveVoucher({ type: 'purchase', date: d(2082, 5, 11), partyId: id.supplier, applyVat: true, lines: [{ ledgerId: id.purchase, amount: R(5000) }] });
  const dn = b.saveVoucher({ type: 'debit_note', date: d(2082, 5, 16), partyId: id.supplier, applyVat: true, lines: [{ ledgerId: id.purchase, amount: R(1000) }] });
  const de = b.voucher(dn).entries;
  assert.equal(de.find((e) => e.role === 'party').amount, R(1130), 'supplier debited');
  assert.equal(de.find((e) => e.role === 'line').amount, -R(1000), 'purchase credited');
  assert.equal(de.find((e) => e.role === 'vat').amount, -R(130), 'input VAT reversed');
  // registers show returns as minus rows and net them
  const sr = vatRegister(b, 'sales', d(2082, 5, 1), d(2082, 5, 31));
  assert.deepEqual(sr.bills.map((x) => [x.no, x.ret, x.total]), [['SI-0001', false, R(11300)], ['CN-0001', true, -R(2260)]]);
  assert.equal(sr.totals.vat, R(1300 - 260));
  const vp = vatPosition(b, d(2082, 5, 1), d(2082, 5, 31));
  assert.equal(vp.outputVat, R(1040));
  assert.equal(vp.inputVat, R(650 - 130));
  assert.equal(vp.payable, R(1040 - 520));
  // a v6 file (no notes) upgrades: CN/DN types appear; a custom type already using CN keeps it
  const old = setup().b;
  old.db.exec("DELETE FROM voucher_types WHERE base IN ('credit_note','debit_note'); UPDATE meta SET value = '6' WHERE key = 'schema_version';");
  old._vtypes = null;
  old.saveVoucherType({ name: 'Counter Note', base: 'journal', prefix: 'CN' });
  const up = Book.open(SQL, old.export());
  assert.equal(up.getMeta('schema_version'), String(SCHEMA_VERSION));
  assert.equal(up.baseVtype('credit_note').prefix, 'CN2');
  assert.equal(up.baseVtype('debit_note').prefix, 'DN');
  assert.equal(up.all('PRAGMA foreign_key_check').length, 0);
});

test('bill-wise: new bills with due dates, receipts against bills, on account, notes, overdue', async () => {
  const { outstandings } = await import('../src/db/reports.js');
  const { b, id } = setup();
  const c = id.customer;
  assert.equal(b.ledger(c).billwise, 1, 'party ledgers keep bills by default');
  assert.equal(b.ledger(id.rent).billwise, 0);
  b.saveLedger({ ...b.ledger(c), credit_days: 30, check_credit: true });
  const sale = (day, amt) => b.saveVoucher({ type: 'sales', date: d(2082, 5, day), partyId: c, lines: [{ ledgerId: id.sales, amount: R(amt) }] });
  const s1 = sale(1, 1000); const s2 = sale(5, 2000); const s3 = sale(9, 3000);
  const bills = () => b.billsOf(c).bills.map((x) => `${x.bill}:${x.pending / 100}`);
  assert.deepEqual(bills(), ['SI-0001:1000', 'SI-0002:2000', 'SI-0003:3000']);
  const { addDays } = await import('../src/lib/nepdate.js');
  assert.equal(b.billsOf(c).bills[0].due, addDays(b.voucher(s1).date, 30), 'due = bill date + 30 days');

  // a receipt with nothing picked settles the oldest first
  b.saveVoucher({ type: 'receipt', date: d(2082, 5, 12), partyId: id.cash, lines: [{ ledgerId: c, amount: R(1500) }] });
  assert.deepEqual(bills(), ['SI-0002:1500', 'SI-0003:3000']);
  // the customer says this payment is for SI-0003; the rest goes on account
  const r2 = b.saveVoucher({ type: 'receipt', date: d(2082, 5, 13), partyId: id.cash, lines: [{ ledgerId: c, amount: R(3500) }],
    bills: { [c]: [{ kind: 'agst', bill: 'SI-0003', amount: R(3000) }, { kind: 'onacc', amount: R(500) }] } });
  assert.deepEqual(bills(), ['SI-0002:1500']);
  assert.equal(b.billsOf(c).onAccount, -R(500));
  assert.deepEqual(b.voucher(r2).bills.map((a) => `${a.kind}:${a.bill}:${a.amount}`), [`agst:SI-0003:${-R(3000)}`, `onacc::${-R(500)}`]);
  // the ledger balance and the bills always agree
  assert.equal(b.balanceOf(c, d(2083, 3, 31)), b.billsOf(c).bills.reduce((s, x) => s + x.pending, 0) + b.billsOf(c).onAccount);

  // wrong picks are refused
  const pay = (bills) => () => b.saveVoucher({ type: 'receipt', date: d(2082, 5, 14), partyId: id.cash, lines: [{ ledgerId: c, amount: R(100) }], bills: { [c]: bills } });
  assert.throws(pay([{ kind: 'agst', bill: 'SI-0002', amount: R(50) }]), /add up to 50.00, but the entry is 100.00/);
  assert.throws(pay([{ kind: 'agst', bill: 'SI-0009', amount: R(100) }]), /no open bill SI-0009/);
  assert.throws(pay([{ kind: 'agst', bill: 'SI-0003', amount: R(100) }]), /no open bill SI-0003/, 'already settled');
  assert.throws(pay([{ kind: 'new', bill: 'SI-0001', amount: R(100) }]), /already exists/);

  // a credit note against a named bill settles that bill, not the oldest
  sale(20, 800);
  b.saveVoucher({ type: 'credit_note', date: d(2082, 5, 21), partyId: c, refNo: 'SI-0004', lines: [{ ledgerId: id.sales, amount: R(300) }] });
  assert.deepEqual(bills(), ['SI-0002:1500', 'SI-0004:500']);

  // purchase bills are named by the supplier's bill number
  b.saveVoucher({ type: 'purchase', date: d(2082, 5, 3), partyId: id.supplier, refNo: 'BAP/77', lines: [{ ledgerId: id.purchase, amount: R(900) }] });
  b.saveVoucher({ type: 'purchase', date: d(2082, 5, 4), partyId: id.supplier, refNo: 'BAP/77', lines: [{ ledgerId: id.purchase, amount: R(100) }] });
  assert.deepEqual(b.billsOf(id.supplier).bills.map((x) => x.bill), ['BAP/77', 'BAP/77 (2)'], 'a repeated bill no. gets told apart');

  // overdue: SI-0002 (5 Bhadra + 30 days) is overdue a month later
  const late = b.overdueBills(c, d(2082, 7, 1));
  assert.deepEqual(late.map((x) => x.bill), ['SI-0002', 'SI-0004']);
  const o = outstandings(b, 'receivable', d(2082, 7, 1));
  const row = o.rows.find((r) => r.id === c);
  assert.ok(row.billwise);
  assert.equal(row.overdue, R(2000));
  assert.equal(row.balance, R(1500 + 500 - 500));

  // a cancelled receipt stops settling its bill
  b.cancelVoucher(r2);
  assert.deepEqual(bills(), ['SI-0002:1500', 'SI-0003:3000', 'SI-0004:500']);
});

test('bill-wise: an advance kept by name, set against a later sale; province and mailing name on a ledger', () => {
  const { b, id } = setup();
  const c = id.customer;
  b.saveLedger({ ...b.ledger(c), province: 'Koshi', mailing_name: 'R K Traders' });
  assert.equal(b.ledger(c).province, 'Koshi');
  assert.equal(b.ledger(c).mailing_name, 'R K Traders');
  // money before any sale, kept as an advance with a name
  const r = b.saveVoucher({ type: 'receipt', date: d(2082, 5, 1), partyId: id.cash, lines: [{ ledgerId: c, amount: R(1000) }],
    bills: { [c]: [{ kind: 'adv', bill: 'Advance SO-12', amount: R(1000) }] } });
  let o = b.billsOf(c);
  assert.deepEqual(o.bills.map((x) => `${x.bill}:${x.pending / 100}:${!!x.advance}`), ['Advance SO-12:-1000:true']);
  assert.equal(o.onAccount, 0);
  assert.equal(b.voucher(r).bills[0].kind, 'adv');
  // a second advance can't take the same name
  assert.throws(() => b.saveVoucher({ type: 'receipt', date: d(2082, 5, 2), partyId: id.cash, lines: [{ ledgerId: c, amount: R(10) }],
    bills: { [c]: [{ kind: 'adv', bill: 'Advance SO-12', amount: R(10) }] } }), /already exists/);
  // the sale settles the advance (Agst Ref on the sale); the rest is a new bill
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 5), partyId: c, lines: [{ ledgerId: id.sales, amount: R(1500) }],
    bills: { [c]: [{ kind: 'agst', bill: 'Advance SO-12', amount: R(1000) }, { kind: 'new', bill: 'SI-0001', amount: R(500) }] } });
  o = b.billsOf(c);
  assert.deepEqual(o.bills.map((x) => `${x.bill}:${x.pending / 100}`), ['SI-0001:500']);
  assert.equal(b.balanceOf(c, d(2083, 3, 31)), R(500));
  // an "Advance" on a sale itself (some Tally data has it) is a new bill
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 6), partyId: c, lines: [{ ledgerId: id.sales, amount: R(200) }], bills: { [c]: [{ kind: 'adv', bill: 'X-1', amount: R(200) }] } });
  assert.equal(b.billsOf(c).bills.find((x) => x.bill === 'X-1').pending, R(200));
});

test('bill-wise: switching on rebuilds bills from history (oldest first), switching off removes them, upgrade from v7', async () => {
  const { outstandings } = await import('../src/db/reports.js');
  const { b, id } = setup();
  const c = id.customer;
  b.saveLedger({ ...b.ledger(c), billwise: false, opening: R(700) });
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 1), partyId: c, lines: [{ ledgerId: id.sales, amount: R(1000) }] });
  b.saveVoucher({ type: 'receipt', date: d(2082, 5, 9), partyId: id.cash, lines: [{ ledgerId: c, amount: R(1200) }] });
  const fifo = outstandings(b, 'receivable', d(2082, 6, 1)).rows.find((r) => r.id === c);
  assert.equal(b.all('SELECT * FROM bill_allocs WHERE ledger_id = ?', [c]).length, 0);
  b.saveLedger({ ...b.ledger(c), billwise: true });
  assert.deepEqual(b.billsOf(c).bills.map((x) => `${x.bill}:${x.pending / 100}`), ['Opening balance:0', 'SI-0001:500'].filter((x) => !x.endsWith(':0')));
  const bw = outstandings(b, 'receivable', d(2082, 6, 1)).rows.find((r) => r.id === c);
  assert.equal(bw.balance, fifo.balance);
  assert.deepEqual(bw.buckets, fifo.buckets);
  b.saveLedger({ ...b.ledger(c), billwise: false });
  assert.equal(b.all('SELECT * FROM bill_allocs WHERE ledger_id = ?', [c]).length, 0);

  // a v7 file: party ledgers become bill-wise on upgrade, outstanding unchanged
  const old = setup();
  postYear1(old.b, old.id);
  const before = outstandings(old.b, 'receivable', d(2083, 3, 31)).rows.map((r) => [r.name, r.balance, r.buckets.join()]);
  old.b.db.run('PRAGMA foreign_keys = OFF;');
  old.b.db.exec(`DROP TABLE bill_allocs; UPDATE meta SET value = '7' WHERE key = 'schema_version';
    CREATE TABLE l7 (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, group_id INTEGER NOT NULL REFERENCES groups(id),
      opening INTEGER NOT NULL DEFAULT 0, pan TEXT DEFAULT '', address TEXT DEFAULT '', phone TEXT DEFAULT '', system INTEGER NOT NULL DEFAULT 0, created_at TEXT);
    INSERT INTO l7 SELECT id, name, group_id, opening, pan, address, phone, system, created_at FROM ledgers;
    DROP TABLE ledgers; ALTER TABLE l7 RENAME TO ledgers;`);
  const up = Book.open(SQL, old.b.export());
  assert.equal(up.getMeta('schema_version'), String(SCHEMA_VERSION));
  assert.equal(up.ledger(old.id.customer).billwise, 1);
  assert.equal(up.ledger(old.id.rent).billwise, 0);
  assert.deepEqual(outstandings(up, 'receivable', d(2083, 3, 31)).rows.map((r) => [r.name, r.balance, r.buckets.join()]), before);
  assert.ok(up.all('SELECT * FROM bill_allocs').length > 0);
});

test('inventory: items, item invoices, weighted average, returns, stock journal, closing stock in P&L', async () => {
  const { stockSummary, itemVouchers } = await import('../src/db/reports.js');
  const { b, id } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const q = (n) => n * 1000;
  // opening: 10 pcs worth 1,000, matched by an Opening Stock ledger so the books balance
  b.saveLedger({ name: 'Opening Stock', group_id: b.groupByName('Stock-in-Hand').id, opening: R(1000) });
  b.saveLedger({ ...b.ledger(id.capital), opening: -R(501000) });
  const grp = b.saveStockGroup({ name: 'Brake Parts' });
  const pad = b.saveStockItem({ name: 'Brake Pad', alias: 'BP-01', group_id: grp, unit_id: pcs, opening_qty: q(10), opening_value: R(1000) });
  assert.throws(() => b.saveStockItem({ name: 'brake pad', unit_id: pcs }), /already an item/);
  assert.throws(() => b.saveStockItem({ name: 'Other', alias: 'bp-01', unit_id: pcs }), /Part no. bp-01 is already used/);
  assert.throws(() => b.saveStockItem({ name: 'Half', unit_id: pcs, opening_qty: 500 }), /pcs allows 0 decimal places/);

  // purchase 10 @ 130 (item invoice): Purchase ledger and VAT, stock in at cost
  const p1 = b.saveVoucher({ type: 'purchase', date: d(2082, 5, 1), partyId: id.supplier, applyVat: true,
    items: [{ itemId: pad, qty: q(10), rate: R(130) }] });
  const pv = b.voucher(p1);
  assert.equal(pv.entries.find((e) => e.role === 'items').amount, R(1300));
  assert.equal(pv.entries.find((e) => e.role === 'vat').amount, R(169));
  assert.equal(pv.moves[0].qty, q(10));
  let h = b.itemHistory(pad);
  assert.deepEqual([h.qty, h.value], [q(20), R(2300)], 'avg 115');

  // sell 5 @ 200: out at average 115
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 5), partyId: id.customer, items: [{ itemId: pad, qty: q(5), rate: R(200) }] });
  h = b.itemHistory(pad); assert.deepEqual([h.qty, h.value], [q(15), R(1725)]);
  // customer returns 1 (credit note): back in at the average, not at the sale price
  b.saveVoucher({ type: 'credit_note', date: d(2082, 5, 6), partyId: id.customer, items: [{ itemId: pad, qty: q(1), rate: R(200) }] });
  h = b.itemHistory(pad); assert.deepEqual([h.qty, h.value], [q(16), R(1840)]);
  // 2 back to the supplier (debit note): out at the average
  b.saveVoucher({ type: 'debit_note', date: d(2082, 5, 7), partyId: id.supplier, items: [{ itemId: pad, qty: q(2), rate: R(130) }] });
  h = b.itemHistory(pad); assert.deepEqual([h.qty, h.value], [q(14), R(1610)]);

  // stock journal: move 4 to a branch godown; quantity per godown changes, value does not
  const branch = b.saveGodown({ name: 'Damak Branch' });
  const main = b.mainGodown().id;
  b.saveVoucher({ type: 'stock_journal', date: d(2082, 5, 8), moves: [
    { itemId: pad, godownId: main, qty: -q(4) }, { itemId: pad, godownId: branch, qty: q(4) }] });
  assert.equal(b.stockQty(pad, { godownId: main }), q(10));
  assert.equal(b.stockQty(pad, { godownId: branch }), q(4));
  h = b.itemHistory(pad); assert.deepEqual([h.qty, h.value], [q(14), R(1610)]);
  assert.equal(dayBook(b, d(2082, 5, 8), d(2082, 5, 8))[0].particulars, 'Brake Pad (+1)');

  // shortages: selling 12 from the branch (4 there) is short
  const short = b.shortages('sales', [{ itemId: pad, godownId: branch, qty: q(12), rate: R(200) }], { date: d(2082, 5, 9) });
  assert.deepEqual(short.map((s) => [s.item.name, s.have, s.need]), [['Brake Pad', q(4), q(12)]]);

  // closing stock in P&L comes from inventory: sales 1000 - return 200 = 800 net;
  // purchases 1300 - 260 returned = 1040; gross profit = 800 + 1610 - 1000 - 1040 = 370
  const pl = profitLoss(b, d(2082, 4, 1), d(2083, 3, 31));
  assert.equal(pl.openingStock, R(1000));
  assert.equal(pl.closingStock, R(1610));
  assert.equal(pl.grossProfit, R(370));
  const bs = balanceSheet(b, d(2083, 3, 31));
  assert.equal(bs.totalA, bs.totalL, 'balance sheet balances with inventory valuation');

  // stock summary and item vouchers
  const ss = stockSummary(b, d(2082, 4, 1), d(2083, 3, 31));
  const row = ss.groups[0].items[0];
  // the move to the branch is not stock coming or going, so it stays out of the company-wide columns
  assert.deepEqual([row.opening.qty, row.inQ, row.outQ, row.closing.qty], [q(10), q(10 + 1), q(5 + 2), q(14)]);
  const atBranch = stockSummary(b, d(2082, 4, 1), d(2083, 3, 31), { godownId: branch }).groups[0].items[0];
  assert.deepEqual([atBranch.opening.qty, atBranch.inQ, atBranch.outQ, atBranch.closing.qty], [0, q(4), 0, q(4)]);
  assert.equal(row.closing.value, R(1610));
  assert.equal(row.rate, R(115));
  assert.deepEqual(ss.openingCheck, { items: R(1000), ledgers: R(1000) });
  const iv = itemVouchers(b, pad, d(2082, 4, 1), d(2083, 3, 31));
  assert.deepEqual(iv.rows.map((r) => r.typeLabel), ['Purchase', 'Sales', 'Credit Note', 'Debit Note', 'Stock Journal', 'Stock Journal']);

  // a cancelled sale gives its stock back; masters in use can't be deleted
  const s2 = b.saveVoucher({ type: 'sales', date: d(2082, 5, 9), partyId: id.customer, items: [{ itemId: pad, qty: q(3), rate: R(200) }] });
  assert.equal(b.itemHistory(pad).qty, q(11));
  b.cancelVoucher(s2);
  assert.equal(b.itemHistory(pad).qty, q(14));
  assert.match(b.inventoryDeleteBlock('item', pad), /used in/);
  assert.match(b.inventoryDeleteBlock('godown', main), /always stays/);
  assert.match(b.inventoryDeleteBlock('unit', pcs), /uses it/);
  const spare = b.saveStockItem({ name: 'Spare Bolt', unit_id: pcs });
  b.deleteInventoryMaster('item', spare);
  assert.equal(b.stockItem(spare), null);
  // reopen keeps everything
  const b2 = Book.open(SQL, b.export());
  assert.deepEqual([b2.itemHistory(pad).qty, b2.itemHistory(pad).value], [q(14), R(1610)]);
});

test('inventory: v8 file upgrades (godown, units, stock journal type) and keeps manual closing stock until items exist', () => {
  const { b, id } = setup();
  postYear1(b, id);
  b.saveStockValue(d(2083, 3, 31), R(40000));
  b.db.run('PRAGMA foreign_keys = OFF;');
  b.db.exec(`DROP TABLE stock_moves; DROP TABLE stock_items; DROP TABLE godowns; DROP TABLE units; DROP TABLE stock_groups;
    DELETE FROM voucher_types WHERE base = 'stock_journal'; UPDATE meta SET value = '8' WHERE key = 'schema_version';`);
  const up = Book.open(SQL, b.export());
  assert.equal(up.getMeta('schema_version'), String(SCHEMA_VERSION));
  assert.ok(up.mainGodown());
  assert.ok(up.units().length >= 4);
  assert.equal(up.baseVtype('stock_journal').prefix, 'SJ');
  assert.equal(profitLoss(up, d(2082, 4, 1), d(2083, 3, 31)).closingStock, R(40000), 'no items yet: typed closing stock still counts');
  assert.equal(up.all('PRAGMA foreign_key_check').length, 0);
});

test('party country: Nepal by default, changeable, kept on upgrade', () => {
  const { b, id } = setup();
  assert.equal(b.ledger(id.customer).country, 'Nepal');
  const indian = b.saveLedger({ name: 'Bajaj Auto Ltd (Pune)', group_id: b.groupByName('Sundry Creditors').id, country: 'India', pan: 'AABCB1234C' });
  assert.equal(b.ledger(indian).country, 'India');
  b.saveLedger({ ...b.ledger(indian), phone: '+91 20 1234' }); // altering keeps it
  assert.equal(b.ledger(indian).country, 'India');
  b.saveLedger({ ...b.ledger(indian), country: '  ' });
  assert.equal(b.ledger(indian).country, 'Nepal', 'blank falls back to Nepal');
  assert.equal(Book.open(SQL, b.export()).ledger(id.customer).country, 'Nepal');
});

test('foreign currency: INR preset at 1.60, rates by date, parties in Nepal have none', () => {
  const { b, id } = setup();
  const cr = b.groupByName('Sundry Creditors').id;
  const pune = b.saveLedger({ name: 'Bajaj Auto Pune', group_id: cr, country: 'India' });
  const usa = b.saveLedger({ name: 'Acme Inc', group_id: cr, country: 'United States' });
  const de = b.saveLedger({ name: 'Bosch GmbH', group_id: cr, country: 'Germany' });
  assert.equal(b.foreignOf(id.supplier, R(160), d(2082, 5, 1)), null, 'a Nepali party shows NPR only');
  assert.deepEqual(b.foreignOf(pune, R(160), d(2082, 5, 1)), { code: 'INR', rate: 16000, units: 100 });
  assert.equal(b.currencyOf(de), 'EUR');
  assert.deepEqual(b.foreignOf(usa, R(13500), d(2082, 5, 1)), { code: 'USD', rate: null, units: null }, 'no USD rate yet');
  b.saveRate('USD', d(2082, 4, 1), 135);
  b.saveRate('USD', d(2082, 6, 1), 140);
  assert.equal(b.foreignOf(usa, R(13500), d(2082, 5, 1)).units, 100);
  assert.equal(b.foreignOf(usa, R(14000), d(2082, 7, 1)).units, 100, 'the later rate applies after its date');
  assert.throws(() => b.saveRate('USD', d(2082, 4, 1), 0), /more than zero/);
  assert.throws(() => b.saveRate('XYZ', d(2082, 4, 1), 1), /Choose a currency/);
  assert.equal(Book.open(SQL, b.export()).rateOn('USD', d(2082, 7, 1)), 1400000);
});

test('ledger not in use: hidden from new vouchers, history kept, only with no balance', () => {
  const { b, id } = setup();
  const v = b.saveVoucher({ type: 'sales', date: d(2082, 5, 1), partyId: id.customer, lines: [{ ledgerId: id.sales, amount: R(500) }] });
  assert.throws(() => b.saveLedger({ ...b.ledger(id.customer), active: false }), /still has a balance of 500.00 Dr/);
  b.saveVoucher({ type: 'receipt', date: d(2082, 5, 2), partyId: id.cash, lines: [{ ledgerId: id.customer, amount: R(500) }] });
  b.saveLedger({ ...b.ledger(id.customer), active: false });
  assert.equal(b.ledger(id.customer).active, 0);
  assert.throws(() => b.saveVoucher({ type: 'sales', date: d(2082, 5, 3), partyId: id.customer, lines: [{ ledgerId: id.sales, amount: R(10) }] }), /not in use/);
  // an old voucher can still be altered, and its history is intact
  b.saveVoucher({ id: v, type: 'sales', date: d(2082, 5, 1), partyId: id.customer, narration: 'fixed', lines: [{ ledgerId: id.sales, amount: R(500) }] });
  assert.equal(b.voucher(v).narration, 'fixed');
  assert.equal(ledgerStatement(b, id.customer, d(2082, 4, 1), d(2083, 3, 31)).lines.length, 2);
  assert.throws(() => b.saveLedger({ ...b.ledger(b.systemLedger('Cash').id), active: false }), /built-in/);
  assert.match(b.ledgerDeleteBlock(id.customer), /mark it not in use instead/);
  b.saveLedger({ ...b.ledger(id.customer), active: true });
  assert.ok(b.saveVoucher({ type: 'sales', date: d(2082, 5, 3), partyId: id.customer, lines: [{ ledgerId: id.sales, amount: R(10) }] }));
});

test('inventory vouchers: delivery/receipt notes, invoices against them, rejections, physical stock, manufacturing, material', () => {
  const { b, id } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const q = (n) => n * 1000;
  const pad = b.saveStockItem({ name: 'Pad', unit_id: pcs, opening_qty: q(10), opening_value: R(1000) });
  const kit = b.saveStockItem({ name: 'Kit', unit_id: pcs });
  const qty = (i) => b.itemHistory(i).qty;
  const val = (i) => b.itemHistory(i).value;

  // receipt note: goods in at their cost; the purchase bill against it adds no stock again
  const grn = b.saveVoucher({ type: 'receipt_note', date: d(2082, 5, 1), partyId: id.supplier, moves: [{ itemId: pad, qty: q(10), rate: R(130) }] });
  assert.deepEqual([qty(pad), val(pad)], [q(20), R(2300)]);
  assert.equal(b.voucher(grn).entries.length, 0, 'a note posts nothing to the accounts');
  assert.deepEqual(b.pendingNotes('receipt_note', id.supplier).map((n) => n.lines.map((l) => l.qty)), [[q(10)]]);
  b.saveVoucher({ type: 'purchase', date: d(2082, 5, 3), partyId: id.supplier, items: [{ itemId: pad, qty: q(6), rate: R(130), againstId: grn }] });
  assert.equal(qty(pad), q(20), 'billing the received goods does not count them twice');
  assert.deepEqual(b.pendingNotes('receipt_note', id.supplier)[0].lines.map((l) => l.qty), [q(4)]);
  assert.throws(() => b.saveVoucher({ type: 'purchase', date: d(2082, 5, 3), partyId: id.supplier, items: [{ itemId: pad, qty: q(5), rate: R(130), againstId: grn }] }), /only 4 pcs left/);
  assert.throws(() => b.saveVoucher({ type: 'purchase', date: d(2082, 5, 3), partyId: id.customer, items: [{ itemId: pad, qty: q(1), rate: R(130), againstId: grn }] }), /for another party/);

  // delivery note out at average 115; the sale against it moves no stock; a rejection brings 1 back
  const dln = b.saveVoucher({ type: 'delivery_note', date: d(2082, 5, 5), partyId: id.customer, moves: [{ itemId: pad, qty: q(5), rate: R(200) }] });
  assert.deepEqual([qty(pad), val(pad)], [q(15), R(1725)]);
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 6), partyId: id.customer, items: [{ itemId: pad, qty: q(3), rate: R(200), againstId: dln }] });
  assert.equal(qty(pad), q(15));
  assert.equal(b.shortages('sales', [{ itemId: pad, qty: q(2), rate: R(1), againstId: dln }], { date: d(2082, 5, 6) }).length, 0, 'no shortage warning for goods already delivered');
  b.saveVoucher({ type: 'rejections_in', date: d(2082, 5, 7), partyId: id.customer, moves: [{ itemId: pad, qty: q(1), againstId: dln }] });
  assert.equal(qty(pad), q(16));
  assert.deepEqual(b.pendingNotes('delivery_note', id.customer)[0].lines.map((l) => l.qty), [q(1)], '5 delivered - 3 billed - 1 rejected');
  assert.throws(() => b.saveVoucher({ type: 'delivery_note', date: d(2082, 5, 5), moves: [{ itemId: pad, qty: q(1) }] }), /Choose the customer/);

  // physical stock: counted 14 in the main godown when the books say 16 -> 2 out at average
  b.saveVoucher({ type: 'physical_stock', date: d(2082, 5, 10), moves: [{ itemId: pad, qty: q(14) }] });
  assert.deepEqual([qty(pad), val(pad)], [q(14), R(1610)]);
  // the count holds even if an earlier voucher is added later (a 1-pc material out before the count)
  b.saveVoucher({ type: 'material_out', date: d(2082, 5, 9), partyId: id.supplier, moves: [{ itemId: pad, qty: q(1) }] });
  assert.equal(qty(pad), q(14), 'still what was counted');

  // manufacturing: 4 pads (avg 115 = 460) make 2 kits, which take that cost
  b.saveVoucher({ type: 'manufacturing_journal', date: d(2082, 5, 12), moves: [{ itemId: pad, qty: -q(4) }, { itemId: kit, qty: q(2) }] });
  assert.deepEqual([qty(kit), val(kit)], [q(2), R(460)]);
  assert.deepEqual([qty(pad), val(pad)], [q(10), R(1150)]);
  assert.throws(() => b.saveVoucher({ type: 'manufacturing_journal', date: d(2082, 5, 12), moves: [{ itemId: pad, qty: -q(1) }] }), /produces at least one/);
  // material in from the job worker at its value
  b.saveVoucher({ type: 'material_in', date: d(2082, 5, 13), partyId: id.supplier, moves: [{ itemId: kit, qty: q(1), rate: R(300) }] });
  assert.deepEqual([qty(kit), val(kit)], [q(3), R(760)]);
});

test('orders: no stock moves; notes and invoices against them; pending and outstanding', async () => {
  const { ordersOutstanding } = await import('../src/db/reports.js');
  const { b, id } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const q = (n) => n * 1000;
  const pad = b.saveStockItem({ name: 'Pad', unit_id: pcs, opening_qty: q(50), opening_value: R(5000) });
  const so = b.saveVoucher({ type: 'sales_order', date: d(2082, 5, 1), partyId: id.customer, refNo: 'their PO 77', due: d(2082, 5, 10),
    moves: [{ itemId: pad, qty: q(10), rate: R(200) }] });
  assert.equal(b.itemHistory(pad).qty, q(50), 'an order moves no stock');
  assert.equal(b.voucher(so).orderLines.length, 1);
  assert.equal(b.voucher(so).entries.length, 0);
  // deliver 6 against the order, then bill those 6 against the delivery note, and sell 3 straight against the order
  const dln = b.saveVoucher({ type: 'delivery_note', date: d(2082, 5, 4), partyId: id.customer, moves: [{ itemId: pad, qty: q(6), rate: R(200), againstId: so }] });
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 5), partyId: id.customer, items: [{ itemId: pad, qty: q(6), rate: R(200), againstId: dln }] });
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 6), partyId: id.customer, items: [{ itemId: pad, qty: q(3), rate: R(200), againstId: so }] });
  assert.equal(b.itemHistory(pad).qty, q(41), '6 on the note + 3 on the direct sale');
  assert.equal(b.pendingOn(so).get(pad), q(1));
  assert.throws(() => b.saveVoucher({ type: 'sales', date: d(2082, 5, 7), partyId: id.customer, items: [{ itemId: pad, qty: q(2), rate: R(200), againstId: so }] }), /only 1 pcs left on SO-0001/);
  const out = ordersOutstanding(b, 'sales_order', d(2082, 5, 20));
  assert.deepEqual(out.rows.map((r) => [r.no, r.ordered, r.done, r.pending, r.late, r.value]), [['SO-0001', q(10), q(9), q(1), 10, R(200)]]);
  assert.deepEqual(b.pendingNotes('sales_order', id.customer).map((n) => n.lines.map((l) => [l.qty, l.due])), [[[q(1), d(2082, 5, 10)]]]);
  // purchase order -> receipt note -> purchase bill; job work out order -> material out
  const po = b.saveVoucher({ type: 'purchase_order', date: d(2082, 5, 1), partyId: id.supplier, moves: [{ itemId: pad, qty: q(20), rate: R(100) }] });
  const grn = b.saveVoucher({ type: 'receipt_note', date: d(2082, 5, 8), partyId: id.supplier, moves: [{ itemId: pad, qty: q(20), rate: R(100), againstId: po }] });
  b.saveVoucher({ type: 'purchase', date: d(2082, 5, 9), partyId: id.supplier, items: [{ itemId: pad, qty: q(20), rate: R(100), againstId: grn }] });
  assert.equal(ordersOutstanding(b, 'purchase_order', d(2082, 5, 20)).rows.length, 0, 'fully received');
  assert.equal(b.itemHistory(pad).qty, q(61));
  const jwo = b.saveVoucher({ type: 'job_work_out_order', date: d(2082, 5, 10), partyId: id.supplier, moves: [{ itemId: pad, qty: q(5) }] });
  b.saveVoucher({ type: 'material_out', date: d(2082, 5, 11), partyId: id.supplier, moves: [{ itemId: pad, qty: q(5), againstId: jwo }] });
  assert.equal(ordersOutstanding(b, 'job_work_out_order', d(2082, 5, 20)).rows.length, 0);
  // a cancelled delivery puts its quantity back on the order; an item on an order can't be deleted
  b.cancelVoucher(dln);
  assert.equal(b.pendingOn(so).get(pad), q(7) - q(0), '10 ordered - 3 sold directly (the bill against the cancelled note still counts against the note, not the order)');
  assert.match(b.inventoryDeleteBlock('item', pad), /used in/);
  assert.throws(() => b.saveVoucher({ type: 'sales_order', date: d(2082, 5, 9), partyId: id.customer, due: d(2082, 5, 1), moves: [{ itemId: pad, qty: q(1) }] }), /before the order date/);
});

test('memorandum and reversing journal: kept out of the books; reversing shown only when asked; convert memorandum', () => {
  const { b, id } = setup();
  const tb = () => trialBalance(b, d(2082, 12, 30));
  const rentBal = (opts) => trialBalance(b, d(2082, 6, 30), opts).rows?.find?.((r) => r.id === id.rent);
  const before = JSON.stringify(tb());
  const memo = b.saveVoucher({ type: 'memorandum', date: d(2082, 5, 1), narration: 'Expected rent bill',
    lines: [{ ledgerId: id.rent, amount: R(5000), side: 'Dr' }, { ledgerId: id.cash, amount: R(5000), side: 'Cr' }] });
  assert.equal(JSON.stringify(tb()), before, 'a memorandum changes no report');
  assert.equal(b.voucher(memo).entries.length, 2);
  assert.equal(dayBook(b, d(2082, 5, 1), d(2082, 5, 1)).length, 0, 'not in the Day Book by default');
  assert.equal(dayBook(b, d(2082, 5, 1), d(2082, 5, 1), { includeMemo: true })[0].particulars, 'Rent');
  // reversing journal: a provision for 3 months
  assert.throws(() => b.saveVoucher({ type: 'reversing_journal', date: d(2082, 6, 1), lines: [{ ledgerId: id.rent, amount: R(800), side: 'Dr' }, { ledgerId: id.salaryPayable, amount: R(800), side: 'Cr' }] }), /applies up to/);
  b.saveVoucher({ type: 'reversing_journal', date: d(2082, 6, 1), upto: d(2082, 8, 15),
    lines: [{ ledgerId: id.rent, amount: R(800), side: 'Dr' }, { ledgerId: id.salaryPayable, amount: R(800), side: 'Cr' }] });
  const pl = (to, opts) => profitLoss(b, d(2082, 4, 1), to, opts).netProfit;
  assert.equal(pl(d(2082, 7, 1)), 0, 'normal reports ignore it');
  assert.equal(pl(d(2082, 7, 1), { provisional: true }), -R(800), 'asked for: included while it applies');
  assert.equal(pl(d(2082, 9, 15), { provisional: true }), 0, 'past its date it drops out');
  const bs = balanceSheet(b, d(2082, 7, 1), { provisional: true });
  assert.equal(bs.totalA, bs.totalL, 'still balances with provisional entries');
  // convert the memorandum into a journal
  const jid = b.convertMemorandum(memo);
  assert.equal(b.voucher(jid).type, 'journal');
  assert.equal(b.voucher(memo).cancelled, 1);
  assert.notEqual(JSON.stringify(tb()), before, 'now it is in the books');
  assert.throws(() => b.convertMemorandum(memo), /already/);
});

test('stock items: own sales/purchase ledger and VAT rate (standard 13% by default, exempt possible)', async () => {
  const { vatRegister } = await import('../src/db/reports.js');
  const { b, id } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const q = (n) => n * 1000;
  const tyreSales = b.saveLedger({ name: 'Sales - Tyres', group_id: b.groupByName('Sales Accounts').id });
  const std = b.saveStockItem({ name: 'Brake Pad', unit_id: pcs, opening_qty: q(50), opening_value: R(5000) });
  assert.equal(b.stockItem(std).vat_rate, null, 'new items use the standard rate');
  assert.equal(b.itemVatRate(b.stockItem(std)), 13);
  const tyre = b.saveStockItem({ name: 'Tyre', unit_id: pcs, opening_qty: q(20), opening_value: R(40000), sales_ledger_id: tyreSales });
  const book = b.saveStockItem({ name: 'Manual Book', unit_id: pcs, opening_qty: q(10), opening_value: R(1000), vat_rate: 0 });
  assert.throws(() => b.saveStockItem({ name: 'X', unit_id: pcs, sales_ledger_id: id.customer }), /party, cash or bank/);
  assert.throws(() => b.saveStockItem({ name: 'X', unit_id: pcs, vat_rate: 120 }), /between 0 and 100/);
  // an alter that leaves the new fields out keeps them
  b.saveStockItem({ ...b.stockItem(tyre), id: tyre, name: 'Tyre 90/90', sales_ledger_id: undefined, vat_rate: undefined, purchase_ledger_id: undefined });
  assert.equal(b.stockItem(tyre).sales_ledger_id, tyreSales);

  // a plain 13% bill is exactly as before
  const s1 = b.voucher(b.saveVoucher({ type: 'sales', date: d(2082, 5, 1), partyId: id.customer, applyVat: true,
    items: [{ itemId: std, qty: q(2), rate: R(500) }] }));
  assert.equal(s1.vat, R(130));
  assert.equal(s1.taxable, R(1000));

  // mixed bill: tyre to its own ledger, pad to Sales, book exempt; freight at the standard rate
  const s2 = b.voucher(b.saveVoucher({ type: 'sales', date: d(2082, 5, 2), partyId: id.customer, applyVat: true,
    items: [{ itemId: std, qty: q(1), rate: R(1000) }, { itemId: tyre, qty: q(2), rate: R(3000) }, { itemId: book, qty: q(1), rate: R(500) }],
    lines: [{ ledgerId: id.rent, amount: R(200) }] }));
  const amt = (lid, role) => s2.entries.filter((e) => e.ledger_id === lid && (!role || e.role === role)).reduce((s, e) => s + e.amount, 0);
  assert.equal(amt(tyreSales, 'items'), -R(6000), 'tyres went to their own ledger');
  assert.equal(amt(id.sales, 'items'), -R(1500), 'the pad and the book went to the voucher ledger');
  assert.equal(s2.taxable, R(7200), 'exempt book left out of taxable');
  assert.equal(s2.vat, R(936), '13% of 7,200');
  assert.equal(amt(id.customer), R(7700 + 936));
  const reg = vatRegister(b, 'sales', d(2082, 5, 2), d(2082, 5, 2)).bills[0];
  assert.equal(reg.nonTaxable, R(500), 'the exempt part shows as non-taxable in the Sales Book');
  // an all-exempt bill has no VAT at all
  const s3 = b.voucher(b.saveVoucher({ type: 'sales', date: d(2082, 5, 3), partyId: id.customer, applyVat: true, items: [{ itemId: book, qty: q(2), rate: R(500) }] }));
  assert.equal(s3.vat, 0);
  // the ledger can't be deleted while an item points at it (the vouchers also keep it)
  const spare = b.saveLedger({ name: 'Sales - Spare', group_id: b.groupByName('Sales Accounts').id });
  b.saveStockItem({ ...b.stockItem(std), id: std, sales_ledger_id: spare });
  assert.match(b.ledgerDeleteBlock(spare), /default ledger of Brake Pad/);
});

test('multiple stock items (all or nothing) and copy allocation details', () => {
  const { b, id } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const brakes = b.saveStockGroup({ name: 'Brakes' });
  const front = b.saveStockGroup({ name: 'Front brakes', parent_id: brakes });
  const res = b.saveStockItems([
    { name: 'Pad A', unit_id: pcs, group_id: brakes, opening_qty: 10000, opening_value: R(1000) },
    { name: 'Pad B', unit_id: pcs, group_id: front },
    { name: 'Oil', unit_id: pcs },
  ]);
  assert.deepEqual(res, { created: 3, altered: 0 });
  const by = (n) => b.stockItems().find((i) => i.name === n);
  // one bad row: nothing saved
  assert.throws(() => b.saveStockItems([{ id: by('Pad A').id, name: 'Pad A2' }, { name: '', unit_id: pcs }]), (e) => e.rows?.length === 1);
  assert.ok(by('Pad A'), 'first row was not saved');
  // altering one field keeps the rest
  b.saveStockItems([{ id: by('Pad A').id, vat_rate: 0 }]);
  assert.equal(by('Pad A').vat_rate, 0);
  assert.equal(by('Pad A').opening_value, R(1000));
  // copy: Pad A's sales ledger and VAT to the whole Brakes group (sub-group included), not the purchase ledger
  const brakeSales = b.saveLedger({ name: 'Sales - Brakes', group_id: b.groupByName('Sales Accounts').id });
  b.saveStockItems([{ id: by('Pad A').id, sales_ledger_id: brakeSales }]);
  assert.deepEqual(b.stockGroupSubtree(brakes).sort(), [brakes, front].sort());
  const targets = b.stockItems().filter((i) => b.stockGroupSubtree(brakes).includes(i.group_id)).map((i) => i.id);
  assert.equal(b.copyItemDefaults(by('Pad A').id, targets, { sales: true, vat: true }), 1, 'only Pad B changed');
  assert.equal(by('Pad B').sales_ledger_id, brakeSales);
  assert.equal(by('Pad B').vat_rate, 0);
  assert.equal(by('Oil').vat_rate, null, 'other groups untouched');
  assert.throws(() => b.copyItemDefaults(by('Pad A').id, targets, {}), /Tick at least one/);
});

test('stock group: alias and "should quantities of items be added"', async () => {
  const { stockSummary } = await import('../src/db/reports.js');
  const { b } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const ltr = b.units().find((u) => u.symbol === 'ltr').id;
  const g = b.saveStockGroup({ name: 'Brakes', alias: 'BRK', add_qty: true });
  assert.equal(b.stockGroup(g).alias, 'BRK');
  assert.throws(() => b.saveStockGroup({ name: 'brk' }), /already a stock group/);
  assert.throws(() => b.saveStockGroup({ name: 'Other', alias: 'Brakes' }), /alias Brakes is already used/);
  b.saveStockGroup({ id: g, name: 'Brakes' }); // an alter that leaves them out keeps them
  assert.equal(b.stockGroup(g).add_qty, 1);
  b.saveStockItem({ name: 'Pad', unit_id: pcs, group_id: g, opening_qty: 10000, opening_value: R(1000) });
  b.saveStockItem({ name: 'Shoe', unit_id: pcs, group_id: g, opening_qty: 5000, opening_value: R(500) });
  const row = () => stockSummary(b, d(2082, 4, 1), d(2082, 4, 1)).groups.find((x) => x.id === g);
  assert.deepEqual([row().qty.unit, row().qty.closing], ['pcs', 15000]);
  b.saveStockItem({ name: 'Brake oil', unit_id: ltr, group_id: g, opening_qty: 1000, opening_value: R(300) });
  assert.equal(row().qty, null, 'mixed units are not added');
  b.saveStockGroup({ id: g, name: 'Brakes', add_qty: false });
  assert.equal(row().qty, null);
});

test('Tally import keeps its own bill names: opening bills, New Ref, Agst Ref, Advance; item lines inside inventory entries', async () => {
  const b = Book.create(SQL, { name: 'HO', booksFrom: d(2083, 4, 1) });
  const ymd = (iso) => iso.replace(/-/g, '');
  const books = b.company().books_from;
  const masters = `<ENVELOPE><BODY><DATA><TALLYMESSAGE>
    <LEDGER NAME="Koshi Motors"><PARENT>Sundry Debtors</PARENT><ISBILLWISEON>Yes</ISBILLWISEON><BILLCREDITPERIOD>30 Days</BILLCREDITPERIOD>
      <OPENINGBALANCE>-15000.00</OPENINGBALANCE>
      <BILLALLOCATIONS.LIST><NAME>OB-7</NAME><BILLDATE>20260101</BILLDATE><OPENINGBALANCE>-10000.00</OPENINGBALANCE></BILLALLOCATIONS.LIST>
      <BILLALLOCATIONS.LIST><NAME>OB-9</NAME><BILLDATE>20260301</BILLDATE><OPENINGBALANCE>-5000.00</OPENINGBALANCE></BILLALLOCATIONS.LIST>
    </LEDGER>
    <LEDGER NAME="Nabil Bank"><PARENT>Bank Accounts</PARENT><OPENINGBALANCE>-15000.00</OPENINGBALANCE></LEDGER>
  </TALLYMESSAGE></DATA></BODY></ENVELOPE>`;
  const mp = planImport(b, imp.parseTallyXml(masters));
  const md = b.importMasters(mp, { updateExisting: true });
  assert.equal(md.openingBills, 2);
  const koshi = b.ledgerByName('Koshi Motors');
  assert.equal(koshi.billwise, 1);
  assert.equal(koshi.credit_days, 30);
  assert.deepEqual(b.billsOf(koshi.id).bills.map((x) => [x.bill, x.pending]), [['OB-7', R(10000)], ['OB-9', R(5000)]]);

  const day = (n) => ymd(d(2083, 4, n));
  const vouchers = `<ENVELOPE><BODY><DATA>
    <TALLYMESSAGE><VOUCHER VCHTYPE="Sales"><DATE>${day(5)}</DATE><GUID>g1</GUID><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>1</VOUCHERNUMBER><PARTYLEDGERNAME>Koshi Motors</PARTYLEDGERNAME>
      <ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>Pad</STOCKITEMNAME><AMOUNT>8000.00</AMOUNT>
        <ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>Sales</LEDGERNAME><AMOUNT>8000.00</AMOUNT></ACCOUNTINGALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>Koshi Motors</LEDGERNAME><AMOUNT>-8000.00</AMOUNT>
        <BILLALLOCATIONS.LIST><NAME>INV-1</NAME><BILLTYPE>New Ref</BILLTYPE><BILLCREDITPERIOD>15 Days</BILLCREDITPERIOD><AMOUNT>-8000.00</AMOUNT></BILLALLOCATIONS.LIST></LEDGERENTRIES.LIST>
    </VOUCHER></TALLYMESSAGE>
    <TALLYMESSAGE><VOUCHER VCHTYPE="Receipt"><DATE>${day(10)}</DATE><GUID>g2</GUID><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><VOUCHERNUMBER>1</VOUCHERNUMBER>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>Koshi Motors</LEDGERNAME><AMOUNT>9000.00</AMOUNT>
        <BILLALLOCATIONS.LIST><NAME>OB-9</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>5000.00</AMOUNT></BILLALLOCATIONS.LIST>
        <BILLALLOCATIONS.LIST><NAME>INV-1</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>3000.00</AMOUNT></BILLALLOCATIONS.LIST>
        <BILLALLOCATIONS.LIST><NAME>ADV-1</NAME><BILLTYPE>Advance</BILLTYPE><AMOUNT>1000.00</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>Nabil Bank</LEDGERNAME><AMOUNT>-9000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
    </VOUCHER></TALLYMESSAGE>
    <TALLYMESSAGE><VOUCHER VCHTYPE="Receipt"><DATE>${day(12)}</DATE><GUID>g3</GUID><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><VOUCHERNUMBER>2</VOUCHERNUMBER>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>Koshi Motors</LEDGERNAME><AMOUNT>500.00</AMOUNT>
        <BILLALLOCATIONS.LIST><NAME>NO-SUCH</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>500.00</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>Nabil Bank</LEDGERNAME><AMOUNT>-500.00</AMOUNT></ALLLEDGERENTRIES.LIST>
    </VOUCHER></TALLYMESSAGE>
  </DATA></BODY></ENVELOPE>`;
  const parsed = imp.parseTallyVouchersXml(vouchers);
  assert.deepEqual(parsed.vouchers[0].entries.map((e) => [e.ledger, e.amount]), [['Sales', -R(8000)], ['Koshi Motors', R(8000)]], 'sales line read from inside the item entry');
  const plan = planVoucherImport(b, parsed);
  assert.deepEqual(plan.counts, { ok: 3, duplicate: 0, error: 0 });
  const done = b.importVouchers(plan.items);
  assert.equal(done.billsKept, 2);
  assert.equal(done.billsRematched, 1, 'an unknown bill falls back to the usual rules');
  const open = Object.fromEntries(b.billsOf(koshi.id).bills.map((x) => [x.bill, x.pending]));
  // oldest-first would have settled OB-7; Tally said OB-9
  assert.equal(open['OB-7'], R(10000) - R(500), 'the unknown-bill receipt went oldest-first');
  assert.equal(open['OB-9'], undefined, 'OB-9 settled as in Tally');
  assert.equal(open['INV-1'], R(5000));
  assert.equal(open['ADV-1'], -R(1000), 'advance kept by name');
  assert.equal(b.billsOf(koshi.id, { all: true }).bills.find((x) => x.bill === 'INV-1').due, addDaysT(d(2083, 4, 5), 15));
  void books;
});

test('import check: Tally trial balance (XML and sheet) against our books', async () => {
  const { compareTrialBalance } = await import('../src/db/tallyCheck.js');
  const { b, id } = setup();
  postYear1(b, id);
  const asOf = d(2083, 3, 31);
  const tb = trialBalance(b, asOf);
  void tb;
  const bal = (lid) => compareTrialBalance(b, [{ name: b.ledger(lid).name, balance: 0 }], asOf).rows[0].ours;
  const cash = bal(id.cash), bank = bal(id.bank);
  const xml = `<ENVELOPE>
    <DSPACCNAME><DSPDISPNAME>Cash</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA>-${(cash / 100).toFixed(2)}</DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA></DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO>
    <DSPACCNAME><DSPDISPNAME>Nabil Bank</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA>-${((bank - 1000) / 100).toFixed(2)}</DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA></DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO>
    <DSPACCNAME><DSPDISPNAME>Bank Accounts</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA>-${(bank / 100).toFixed(2)}</DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA></DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO>
    <DSPACCNAME><DSPDISPNAME>Ghost Ledger</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA></DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA>500.00</DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO>
  </ENVELOPE>`;
  const theirs = imp.parseTallyTrialBalanceXml(xml);
  assert.deepEqual(theirs.map((r) => r.name), ['Cash', 'Nabil Bank', 'Bank Accounts', 'Ghost Ledger']);
  assert.equal(theirs[3].balance, -R(500));
  const c = compareTrialBalance(b, theirs, asOf);
  assert.deepEqual(c.rows.map((r) => r.status), ['match', 'differs', 'match', 'missing']);
  assert.equal(c.rows[1].diff, 1000);
  assert.equal(c.rows[2].kind, 'group');
  assert.deepEqual(c.counts, { match: 2, differs: 1, missing: 1 });
  // the same from a sheet with the "Closing Balance" row above Debit / Credit, as Tally's Excel has it
  const sheet = imp.tableToTrialBalance([
    ['Trial Balance'], ['', 'Closing Balance'], ['Particulars', 'Debit', 'Credit'],
    ['Cash', (cash / 100).toFixed(2), ''], ['Ghost Ledger', '', '500'], ['Grand Total', '1', '1'],
  ]);
  assert.deepEqual(sheet, [{ name: 'Cash', balance: cash }, { name: 'Ghost Ledger', balance: -R(500) }]);
  assert.deepEqual(imp.tableToTrialBalance([['Ledger', 'Closing Balance'], ['Cash', '1,200.00 Dr'], ['Sales', '900 Cr']]), [{ name: 'Cash', balance: R(1200) }, { name: 'Sales', balance: -R(900) }]);
});

test('wide voucher sheet: Dr_Ledger_n / Dr_amt_n columns, one voucher per row', async () => {
  const { b, id } = setup();
  const day = toBS(d(2082, 5, 3));
  const rows = [
    ['Vouchers for Tally'],
    ['DATE', 'Vch_num', 'Narration', 'VCHTYPE', 'Dr_Ledger_1', 'Dr_amt_1', 'Dr_Ledger_2', 'Dr_amt_2', 'Cr_Ledger_1', 'Cr_amt_1'],
    [day, '1', 'Rent and salary', 'PAYMENT', 'Rent', '1,000', 'Salary', '500', 'Cash', '1500'],
    [day, '2', 'From Sharma', 'RECEIPT', 'Sharma Garage', '700', '', '', 'Nabil Bank', '700'], // made for a tool that swaps receipts
    [day, '3', 'Credit sale', 'SALES', 'Sharma Garage', '2000', '', '', 'Sales', '2000'],
    [day, '4', '', 'JOURNAL', 'Rent', 'abc', '', '', 'Cash', '1'],
    ['', '', '', '', '', '', '', '', '', ''],
  ];
  const parsed = imp.tableToVoucherRows(rows);
  assert.equal(parsed.kind, 'tally');
  assert.equal(parsed.vouchers.length, 4);
  assert.deepEqual(parsed.vouchers[0].entries.map((e) => [e.ledger, e.amount]), [['Rent', R(1000)], ['Salary', R(500)], ['Cash', -R(1500)]]);
  const plan = planVoucherImport(b, parsed);
  assert.deepEqual(plan.counts, { ok: 3, duplicate: 0, error: 1 });
  assert.match(plan.vouchers[1].message, /wrong way round/);
  assert.equal(plan.vouchers[3].message, 'An amount is not a number');
  const before = b.balanceOf(id.customer, d(2082, 6, 1));
  b.importVouchers(plan.items);
  assert.equal(b.balanceOf(id.customer, d(2082, 6, 1)) - before, R(2000) - R(700), 'sale raises, receipt lowers what Sharma owes');
  assert.equal(b.voucher(b.all("SELECT id FROM vouchers WHERE type = 'sales'")[0].id).party_id, id.customer, 'party found among the sale’s ledgers');
  assert.deepEqual(planVoucherImport(b, parsed).counts, { ok: 0, duplicate: 3, error: 1 }, 'same sheet again is skipped');
});

test('TallyPrime keys in the engine: delete a voucher (Alt+D), previous/next (Page Up/Down), last narration (Ctrl+R / Alt+R)', () => {
  const { b, id } = setup();
  b.saveLedger({ ...b.ledger(id.customer), billwise: true });
  const sale = b.saveVoucher({ type: 'sales', date: d(2082, 5, 1), partyId: id.customer, narration: 'Brake pads', lines: [{ ledgerId: id.sales, amount: R(1000) }] });
  const rent = b.saveVoucher({ type: 'payment', date: d(2082, 5, 2), partyId: id.cash, narration: 'Shop rent', lines: [{ ledgerId: id.rent, amount: R(500) }] });
  const rcpt = b.saveVoucher({ type: 'receipt', date: d(2082, 5, 3), partyId: id.cash, lines: [{ ledgerId: id.customer, amount: R(400) }] });
  const rent2 = b.saveVoucher({ type: 'payment', date: d(2082, 5, 4), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(100) }] });
  assert.equal(b.neighbourVoucher(rent, 1), rent2, 'same type only');
  assert.equal(b.neighbourVoucher(rent2, -1), rent);
  assert.equal(b.neighbourVoucher(rent, -1), null);
  assert.equal(b.lastVoucherId('payment'), rent2);
  assert.equal(b.lastVoucherId('receipt'), rcpt);
  assert.equal(b.lastNarration('payment'), 'Shop rent');
  assert.equal(b.lastNarration('sales', id.customer), 'Brake pads');
  assert.equal(b.lastNarration('sales', id.supplier), null);
  // the sale's bill is settled by the receipt: it can't go while the receipt leans on it
  assert.match(b.voucherDeleteBlock(sale), /settled by 1 other voucher/);
  assert.throws(() => b.deleteVoucher(sale), /settled/);
  b.deleteVoucher(rcpt);
  assert.equal(b.voucher(rcpt), null);
  assert.equal(b.all('SELECT * FROM entries WHERE voucher_id = ?', [rcpt]).length, 0);
  assert.equal(b.voucherDeleteBlock(sale), null);
  b.deleteVoucher(sale);
  assert.equal(b.balanceOf(id.customer, d(2082, 6, 1)), 0);
});

test('Double Entry payment / receipt / contra, and As Voucher sales / purchase', () => {
  const { b, id } = setup();
  const g = (n) => b.groupByName(n).id;
  const charges = b.saveLedger({ name: 'Bank Charges', group_id: g('Indirect Expenses') });
  const vatId = b.systemLedger('VAT').id;
  // one cheque pays the supplier and the rent, with bank charges
  const pay = b.saveVoucher({ type: 'payment', asVoucher: true, date: d(2082, 6, 5), lines: [
    { ledgerId: id.supplier, amount: R(40000), side: 'Dr' },
    { ledgerId: id.rent, amount: R(10000), side: 'Dr' },
    { ledgerId: charges, amount: R(50), side: 'Dr' },
    { ledgerId: id.bank, amount: R(50050), side: 'Cr' },
  ] });
  let v = b.voucher(pay);
  assert.equal(v.entry_mode, 'voucher');
  assert.equal(v.party_id, id.bank); // the bank is the account: Cash/Bank Book works as usual
  assert.equal(v.total, R(50050));
  assert.equal(v.entries.find((e) => e.ledger_id === id.bank).role, 'account');
  assert.equal(b.balanceOf(id.bank, d(2082, 6, 5)), R(300000) - R(50050));
  assert.ok(b.formFits(v));
  // the cash/bank ledger must be on the paying side
  assert.throws(() => b.saveVoucher({ type: 'payment', asVoucher: true, date: d(2082, 6, 5), lines: [
    { ledgerId: id.rent, amount: R(100), side: 'Dr' }, { ledgerId: id.supplier, amount: R(100), side: 'Cr' },
  ] }), /cash or bank ledger on the credit side/);
  assert.throws(() => b.saveVoucher({ type: 'receipt', asVoucher: true, date: d(2082, 6, 5), lines: [
    { ledgerId: id.cash, amount: R(100), side: 'Dr' }, { ledgerId: id.customer, amount: R(90), side: 'Cr' },
  ] }), /do not match/);
  assert.throws(() => b.saveVoucher({ type: 'contra', asVoucher: true, date: d(2082, 6, 5), lines: [
    { ledgerId: id.cash, amount: R(100), side: 'Dr' }, { ledgerId: id.rent, amount: R(100), side: 'Cr' },
  ] }), /cash and bank ledgers only/);
  // a receipt from two customers into the bank
  const other = b.saveLedger({ name: 'Thapa Motors', group_id: g('Sundry Debtors') });
  const rc = b.saveVoucher({ type: 'receipt', asVoucher: true, date: d(2082, 6, 6), lines: [
    { ledgerId: id.bank, amount: R(3000), side: 'Dr' }, { ledgerId: id.customer, amount: R(2000), side: 'Cr' }, { ledgerId: other, amount: R(1000), side: 'Cr' },
  ] });
  assert.equal(b.voucher(rc).party_id, id.bank);

  // As Voucher sale with VAT entered by hand: party found, VAT and taxable value for the register
  const s = b.saveVoucher({ type: 'sales', asVoucher: true, date: d(2082, 6, 7), refNo: 'ADJ-1', lines: [
    { ledgerId: id.customer, amount: R(11300), side: 'Dr' },
    { ledgerId: id.sales, amount: R(10000), side: 'Cr' },
    { ledgerId: vatId, amount: R(1300), side: 'Cr' },
  ] });
  v = b.voucher(s);
  assert.equal(v.party_id, id.customer);
  assert.equal(v.vat, R(1300));
  assert.equal(v.taxable, R(10000));
  assert.equal(v.entries.find((e) => e.ledger_id === id.customer).role, 'party');
  assert.equal(v.entries.find((e) => e.ledger_id === vatId).role, 'vat');
  // the customer's bill is made as usual (bill-by-bill)
  assert.ok(b.voucherBills(s).some((a) => a.ledger_id === id.customer && a.kind === 'new'));
  // a sale split between two customers; altering keeps the mode
  const s2 = b.saveVoucher({ type: 'sales', asVoucher: true, date: d(2082, 6, 8), lines: [
    { ledgerId: id.customer, amount: R(600), side: 'Dr' }, { ledgerId: other, amount: R(400), side: 'Dr' }, { ledgerId: id.sales, amount: R(1000), side: 'Cr' },
  ] });
  assert.equal(b.voucher(s2).party_id, id.customer);
  b.saveVoucher({ id: s2, type: 'sales', asVoucher: true, date: d(2082, 6, 8), lines: [
    { ledgerId: id.customer, amount: R(700), side: 'Dr' }, { ledgerId: other, amount: R(300), side: 'Dr' }, { ledgerId: id.sales, amount: R(1000), side: 'Cr' },
  ] });
  assert.equal(b.voucher(s2).entry_mode, 'voucher');
  assert.equal(b.balanceOf(other, d(2082, 6, 8)), R(300) - R(1000));
  // items are not taken in this mode
  assert.throws(() => b.saveVoucher({ type: 'purchase', asVoucher: true, date: d(2082, 6, 8), items: [{ itemId: 1, qty: 1000, rate: 100, amount: 100 }], lines: [] }), /ledgers only/);
  // a normal voucher has no mode
  const n = b.saveVoucher({ type: 'payment', date: d(2082, 6, 9), partyId: id.cash, lines: [{ ledgerId: id.rent, amount: R(10) }] });
  assert.equal(b.voucher(n).entry_mode, null);
  assert.equal(SCHEMA_VERSION, 26);
});

test('Godown Summary: items, count and value per godown; a godown with stock cannot be deleted', () => {
  const { b } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const branch = b.saveGodown({ name: 'Damak Branch' });
  const empty = b.saveGodown({ name: 'Spare Room' });
  b.saveStockItem({ name: 'Horn', unit_id: pcs, opening_qty: 5000, opening_value: R(500) });
  b.saveStockItem({ name: 'Bulb', unit_id: pcs, opening_qty: 3000, opening_value: R(90), opening_godown_id: branch });
  const rows = godownSummary(b, d(2082, 9, 1));
  const main = rows.find((g) => g.system);
  assert.deepEqual(main.items.map((i) => [i.name, i.qty, i.value]), [['Horn', 5000, R(500)]]);
  const br = rows.find((g) => g.id === branch);
  assert.equal(br.count, 1);
  assert.equal(br.value, R(90));
  assert.equal(rows.find((g) => g.id === empty).count, 0);
  assert.ok(b.inventoryDeleteBlock('godown', branch));
  assert.equal(b.inventoryDeleteBlock('godown', empty), null);
  b.deleteInventoryMaster('godown', empty);
  assert.equal(godownSummary(b, d(2082, 9, 1)).length, 2);
});

test('a renamed built-in ledger (Purchase -> "Purchase A/c") is still found, so purchases open and save', () => {
  const { b, id } = setup();
  b.saveLedger({ ...b.ledger(id.purchase), name: 'Purchase A/c' });
  b.saveLedger({ ...b.ledger(id.sales), name: 'Sales Account' });
  assert.equal(b.systemLedger('Purchase').id, id.purchase);
  assert.equal(b.systemLedger('Sales').id, id.sales);
  const v = b.saveVoucher({ type: 'purchase', date: d(2082, 5, 2), partyId: id.supplier, applyVat: true, lines: [{ ledgerId: id.purchase, amount: R(1000) }] });
  assert.equal(b.voucher(v).vat, R(130));
});

test('discount on an invoice: a less line comes off the bill, VAT after discount; freight adds', () => {
  const { b, id } = setup();
  const g = (n) => b.groupByName(n).id;
  const allowed = b.saveLedger({ name: 'Discount Allowed', group_id: g('Indirect Expenses') });
  const received = b.saveLedger({ name: 'Discount Received', group_id: g('Indirect Incomes') });
  const freight = b.saveLedger({ name: 'Freight Charged', group_id: g('Indirect Incomes') });
  const vatId = b.systemLedger('VAT').id;
  // sale 10,000 + freight 500 - discount 3% of 10,000 (300) = 10,200, VAT 13% = 1,326
  const s = b.saveVoucher({ type: 'sales', date: d(2082, 5, 10), partyId: id.customer, applyVat: true, lines: [
    { ledgerId: id.sales, amount: R(10000) }, { ledgerId: freight, amount: R(500) }, { ledgerId: allowed, amount: R(300), less: true },
  ] });
  let v = b.voucher(s);
  const amt = (lid) => v.entries.filter((e) => e.ledger_id === lid).reduce((t, e) => t + e.amount, 0);
  assert.equal(v.taxable, R(10200));
  assert.equal(v.vat, R(1326));
  assert.equal(amt(id.customer), R(11526));
  assert.equal(amt(allowed), R(300)); // Dr: an expense
  assert.equal(amt(vatId), -R(1326));
  assert.ok(b.formFits(v));
  // purchase 5,000 less discount received 250 = 4,750 + VAT 617.50
  const p = b.saveVoucher({ type: 'purchase', date: d(2082, 5, 11), partyId: id.supplier, applyVat: true, lines: [
    { ledgerId: id.purchase, amount: R(5000) }, { ledgerId: received, amount: R(250), less: true },
  ] });
  v = b.voucher(p);
  assert.equal(v.taxable, R(4750));
  assert.equal(v.vat, R(617.5));
  assert.equal(amt(id.supplier), -R(5367.5));
  assert.equal(amt(received), -R(250)); // Cr: an income
  assert.throws(() => b.saveVoucher({ type: 'sales', date: d(2082, 5, 12), partyId: id.customer, lines: [
    { ledgerId: id.sales, amount: R(100) }, { ledgerId: allowed, amount: R(200), less: true },
  ] }), /discount is more than the bill/);
});

test('stock item rates: INR, landing, selling, MRP are kept, checked and left alone when not sent', () => {
  const { b } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const it = b.saveStockItem({ name: 'Kit Sliding Pin', alias: '29932007', unit_id: pcs, inr_rate: R(90.35), landing_rate: R(164), selling_rate: R(195), mrp: R(230) });
  let s = b.stockItem(it);
  assert.deepEqual([s.inr_rate, s.landing_rate, s.selling_rate, s.mrp], [9035, 16400, 19500, 23000]);
  // an alter that does not send rates (Multiple Stock Items, imports) keeps them
  b.saveStockItem({ id: it, name: 'Kit Sliding Pin', alias: '29932007', unit_id: pcs });
  s = b.stockItem(it);
  assert.equal(s.selling_rate, 19500);
  assert.throws(() => b.saveStockItem({ id: it, name: 'Kit Sliding Pin', unit_id: pcs, selling_rate: R(250), mrp: R(230) }), /above the MRP/);
  assert.throws(() => b.saveStockItem({ id: it, name: 'Kit Sliding Pin', unit_id: pcs, landing_rate: -1 }), /can’t be negative/);
  // cleared = 0
  b.saveStockItem({ id: it, name: 'Kit Sliding Pin', unit_id: pcs, mrp: '' });
  assert.equal(b.stockItem(it).mrp, 0);
});

test('opening stock rate in INR: value goes in NPR, the typed rate and currency are kept', () => {
  const { b } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  // 10 pcs at ₹250, ₹1 = Rs 1.6 → Rs 4,000
  const it = b.saveStockItem({ name: 'Clutch Plate', unit_id: pcs, opening_qty: 10000, opening_value: R(4000), opening_cur: 'INR', opening_fx: 1.6, opening_frate: R(250) });
  let s = b.stockItem(it);
  assert.deepEqual([s.opening_value, s.opening_cur, s.opening_fx, s.opening_frate], [R(4000), 'INR', 1.6, R(250)]);
  // an alter that leaves the opening alone keeps INR
  b.saveStockItem({ id: it, name: 'Clutch Plate', unit_id: pcs, opening_qty: 10000, opening_value: R(4000) });
  assert.equal(b.stockItem(it).opening_cur, 'INR');
  // a save with a new value and no currency (the quick popup) is NPR
  b.saveStockItem({ id: it, name: 'Clutch Plate', unit_id: pcs, opening_qty: 10000, opening_value: R(5000) });
  s = b.stockItem(it);
  assert.deepEqual([s.opening_cur, s.opening_frate], ['NPR', R(500)]);
  assert.throws(() => b.saveStockItem({ id: it, name: 'Clutch Plate', unit_id: pcs, opening_qty: 1000, opening_value: R(100), opening_cur: 'USD', opening_fx: 0 }), /USD exchange rate/);
  assert.throws(() => b.saveStockItem({ id: it, name: 'Clutch Plate', unit_id: pcs, opening_cur: 'EUR' }), /NPR, INR or USD/);
});

test('stock items: the description may repeat across part numbers, the part no. may not', () => {
  const { b } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  const a = b.saveStockItem({ name: 'Adjuster Assembly-R L H', alias: 'AD-1', unit_id: pcs });
  const c = b.saveStockItem({ name: 'Adjuster Assembly-R L H', alias: 'AD-2', unit_id: pcs });
  assert.notEqual(a, c);
  assert.equal(b.stockItems().filter((i) => i.name === 'Adjuster Assembly-R L H').length, 2);
  assert.throws(() => b.saveStockItem({ name: 'Something else', alias: 'ad-1', unit_id: pcs }), /Part no. ad-1 is already used/);
  // without a part no. the description has to be unique
  b.saveStockItem({ name: 'Grease 500g', unit_id: pcs });
  assert.throws(() => b.saveStockItem({ name: 'grease 500g', unit_id: pcs }), /already an item called/);
  assert.throws(() => b.saveStockItem({ name: 'Grease 500g', alias: 'GR-1', unit_id: pcs }), /without a part no/);
  // the database itself refuses a repeated part no.
  assert.throws(() => b.run("INSERT INTO stock_items (name, alias, unit_id) VALUES ('X', 'AD-2', ?)", [pcs]));
  // and many at once (Multiple Stock Items, import) follow the same rule
  b.saveStockItems([{ name: 'Brake Shoe', alias: 'BS-1', unit_id: pcs }, { name: 'Brake Shoe', alias: 'BS-2', unit_id: pcs }]);
  assert.equal(b.stockItems().filter((i) => i.name === 'Brake Shoe').length, 2);
});

test('Hit: a sale shows each ledger and item before and after it', async () => {
  const { voucherHits, hitSummary } = await import('../src/db/reports.js');
  const { b, id } = setup();
  const pcs = b.units().find((u) => u.symbol === 'pcs').id;
  b.saveLedger({ name: 'Opening Stock', group_id: b.groupByName('Stock-in-Hand').id, opening: R(1000) });
  b.saveLedger({ ...b.ledger(id.capital), opening: -R(501000) });
  const pad = b.saveStockItem({ name: 'Brake Pad', alias: 'BP-01', unit_id: pcs, opening_qty: 10000, opening_value: R(1000) });
  // an earlier sale the same customer already owes for
  b.saveVoucher({ type: 'sales', date: d(2082, 5, 1), partyId: id.customer, items: [{ itemId: pad, qty: 2000, rate: R(150) }] });
  const v = b.saveVoucher({ type: 'sales', date: d(2082, 5, 5), partyId: id.customer, applyVat: true, items: [{ itemId: pad, qty: 3000, rate: R(200) }] });
  const h = voucherHits(b, v);
  const cust = h.ledgers.find((l) => l.id === id.customer);
  assert.deepEqual([cust.before, cust.change, cust.after], [R(300), R(678), R(978)], 'owed 300, +600 +13% VAT');
  assert.ok(cust.reports.includes('Outstandings'));
  const sales = h.ledgers.find((l) => l.change === -R(600));
  assert.ok(sales && sales.reports.includes('Profit & Loss'));
  assert.ok(h.ledgers.some((l) => l.change === -R(78) && l.reports.includes('VAT')));
  const it = h.items[0];
  assert.deepEqual([it.qtyBefore, it.qty, it.qtyAfter], [8000, -3000, 5000]);
  assert.deepEqual([it.valueBefore, it.valueAfter], [R(800), R(500)], 'out at average cost 100');
  const s = hitSummary(b, [v]).get(v);
  assert.equal(s.items[0].qty, -3000);
  assert.equal(s.ledgers.length, 3);
});
