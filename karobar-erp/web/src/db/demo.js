// Sample company for the web demo: a small spare-parts trader in the current fiscal year.
import { Book } from './book.js';
import { fyRange, fyOf, todayIso, addDays } from '../lib/nepdate.js';

export function createDemoBook(SQL, onChange) {
  const today = todayIso();
  const { from } = fyRange(fyOf(today));
  const b = Book.create(SQL, {
    name: 'Demo Spare Parts Pvt. Ltd.', address: 'Birtamode, Jhapa', pan: '600000000', booksFrom: from,
  });
  const g = (n) => b.groupByName(n).id;
  const R = (r) => Math.round(r * 100);
  const L = (name, group, opening = 0) => b.saveLedger({ name, group_id: g(group), opening });

  const cash = b.systemLedger('Cash').id;
  const sales = b.systemLedger('Sales').id;
  const purchase = b.systemLedger('Purchase').id;
  b.saveLedger({ ...b.ledger(cash), opening: R(185000) });
  L('Owner Capital', 'Capital Account', -R(2250000));
  const nabil = L('Nabil Bank', 'Bank Accounts', R(900000));
  const gibl = L('Global IME Bank', 'Bank Accounts', R(250000));
  L('Furniture & Fixtures', 'Fixed Assets', R(265000));
  const s1 = L('Bajaj Auto Parts', 'Sundry Creditors');
  const s2 = L('Minda Industries', 'Sundry Creditors');
  const c1 = L('Sharma Auto Garage', 'Sundry Debtors');
  const c2 = L('Himalayan Motors', 'Sundry Debtors');
  const c3 = L('Kafle Bike Workshop', 'Sundry Debtors');
  // parties abroad: amounts also show in INR / USD
  const s3 = b.saveLedger({ name: 'Bajaj Auto Ltd (Pune)', group_id: g('Sundry Creditors'), country: 'India', address: 'Akurdi, Pune', credit_days: 45 });
  const c4 = b.saveLedger({ name: 'Summit Moto LLC', group_id: g('Sundry Debtors'), country: 'United States', address: 'Denver, Colorado', credit_days: 30 });
  b.saveRate('USD', from, 136.5);
  // credit terms, so Outstandings has due dates and overdue bills to show
  for (const [id, days, check] of [[c1, 30, true], [c2, 45, true], [c3, 15, false], [s1, 60, false], [s2, 30, false]]) {
    b.saveLedger({ ...b.ledger(id), credit_days: days, check_credit: check });
  }
  const rent = L('Shop Rent', 'Indirect Expenses');
  const salary = L('Staff Salary', 'Indirect Expenses');
  const elec = L('Electricity', 'Indirect Expenses');
  const freight = L('Freight Inward', 'Direct Expenses');
  const payable = L('Salary Payable', 'Provisions');
  L('Opening Stock', 'Stock-in-Hand', R(650000));

  // stock items whose opening values add up to the Opening Stock ledger above (6,50,000)
  const q = (n) => n * 1000;
  const unit = (s) => b.units().find((u) => u.symbol === s).id;
  const brake = b.saveStockGroup({ name: 'Brake Parts' });
  const clutch = b.saveStockGroup({ name: 'Clutch Parts' });
  const elect = b.saveStockGroup({ name: 'Electricals' });
  const lube = b.saveStockGroup({ name: 'Lubricants' });
  const main = b.mainGodown().id;
  const branch = b.saveGodown({ name: 'Damak Branch' });
  const I = (name, alias, group, u, qty, value, reorder = 0) => b.saveStockItem({ name, alias, group_id: group, unit_id: unit(u), opening_qty: q(qty), opening_value: R(value), reorder_qty: q(reorder) });
  const pad = I('Brake Pad Set (Pulsar 150)', 'BP-P150', brake, 'pcs', 200, 90000, 50);
  I('Brake Shoe (Splendor)', 'BS-SPL', brake, 'pcs', 150, 45000, 40);
  const ckit = I('Clutch Plate Kit (Apache 160)', 'CP-AP160', clutch, 'set', 80, 120000, 20);
  const cable = I('Clutch Cable (Universal)', 'CC-UNI', clutch, 'pcs', 300, 45000);
  const lamp = I('Head Lamp Assembly (Pulsar)', 'HL-P150', elect, 'pcs', 60, 150000, 15);
  const sw = I('Indicator Switch', 'HS-IND', elect, 'pcs', 400, 100000);
  const oil = I('Engine Oil 1L (20W-40)', 'EO-2040', lube, 'ltr', 500, 100000, 100);

  const days = Math.max(0, Math.round((new Date(today) - new Date(from)) / 86400000));
  const at = (frac) => addDays(from, Math.floor(days * frac));
  const V = (type, frac, rest) => b.saveVoucher({ type, date: at(frac), ...rest });
  const line = (ledgerId, amount, side) => ({ ledgerId, amount: R(amount), side });

  V('purchase', 0.02, { partyId: s1, refNo: 'BAP/2231', applyVat: true, lines: [line(purchase, 420000)], narration: 'Brake pads, clutch plates' });
  V('purchase', 0.05, { partyId: s2, refNo: 'MI-8812', applyVat: true, lines: [line(purchase, 185000)], narration: 'Lighting and switches' });
  V('payment', 0.06, { partyId: cash, lines: [line(freight, 6500)], narration: 'Truck freight Birgunj to Birtamode' });
  V('sales', 0.08, { partyId: c1, applyVat: true, lines: [line(sales, 96000)] });
  V('sales', 0.12, { partyId: c2, applyVat: true, lines: [line(sales, 154000)] });
  V('sales', 0.15, { partyId: cash, applyVat: true, lines: [line(sales, 18500)], narration: 'Counter sale' });
  V('receipt', 0.18, { partyId: nabil, lines: [line(c1, 80000)], narration: 'Cheque received' });
  V('payment', 0.2, { partyId: nabil, lines: [line(s1, 300000)], narration: 'Part payment by RTGS' });
  V('payment', 0.22, { partyId: cash, lines: [line(rent, 35000)], narration: 'Shop rent' });
  V('sales', 0.28, { partyId: c3, applyVat: true, lines: [line(sales, 42000)] });
  V('contra', 0.3, { partyId: cash, lines: [line(nabil, 60000)], narration: 'Cash deposited' });
  V('purchase', 0.35, { partyId: s1, refNo: 'BAP/2310', applyVat: true, lines: [line(purchase, 260000)] });
  V('sales', 0.4, { partyId: c2, applyVat: true, lines: [line(sales, 310000)] });
  V('credit_note', 0.42, { partyId: c2, applyVat: true, lines: [line(sales, 12000)], narration: 'Returned 4 brake pads, damaged in transit' });
  V('debit_note', 0.45, { partyId: s1, refNo: 'BAP/2310', applyVat: true, lines: [line(purchase, 8000)], narration: 'Short supply: 2 clutch plates' });
  V('receipt', 0.45, { partyId: gibl, lines: [line(c2, 150000)] });
  V('payment', 0.5, { partyId: cash, lines: [line(elec, 4200)], narration: 'NEA bill' });
  V('journal', 0.55, { lines: [line(salary, 90000, 'Dr'), line(payable, 90000, 'Cr')], narration: 'Salary for the month' });
  V('payment', 0.6, { partyId: nabil, lines: [line(payable, 90000)], narration: 'Salary paid' });
  V('sales', 0.65, { partyId: c1, applyVat: true, lines: [line(sales, 228000)] });
  V('sales', 0.72, { partyId: cash, applyVat: true, lines: [line(sales, 22600)], narration: 'Counter sale' });
  V('receipt', 0.78, { partyId: nabil, lines: [line(c1, 120000)] });
  V('payment', 0.82, { partyId: gibl, lines: [line(s2, 150000)] });
  V('payment', 0.88, { partyId: cash, lines: [line(rent, 35000)], narration: 'Shop rent' });
  V('sales', 0.94, { partyId: c3, applyVat: true, lines: [line(sales, 38500)] });
  V('sales', 1, { partyId: c2, applyVat: true, lines: [line(sales, 67000)] });

  // item invoices and a transfer to the branch, so Stock Summary has movement to show
  const it = (itemId, qty, rate) => ({ itemId, qty: q(qty), rate: R(rate) });
  V('purchase', 0.7, { partyId: s1, refNo: 'BAP/2402', applyVat: true, items: [it(pad, 100, 455), it(ckit, 20, 1520)] });
  V('sales', 0.75, { partyId: c1, applyVat: true, items: [it(pad, 40, 650), it(oil, 60, 320)] });
  V('stock_journal', 0.8, { moves: [{ itemId: lamp, godownId: main, qty: -q(10) }, { itemId: lamp, godownId: branch, qty: q(10) }], narration: 'Sent to Damak branch' });
  V('sales', 0.9, { partyId: c3, applyVat: true, items: [it(cable, 25, 240), it(sw, 30, 380)] });
  V('sales', 0.96, { partyId: c2, applyVat: true, items: [{ ...it(lamp, 4, 3400), godownId: branch }] });
  V('purchase', 0.6, { partyId: s3, refNo: 'BAL/EXP/7781', items: [it(pad, 50, 448), it(cable, 100, 145)], narration: 'Imported from Pune' });
  V('sales', 0.85, { partyId: c4, items: [it(oil, 40, 330)], narration: 'Export order' });
  b.onChange = onChange || (() => {});
  return b;
}
