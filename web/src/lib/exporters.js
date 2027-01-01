// Everything in the books, out again: an Excel workbook (that Import of Data reads back),
// Tally's own XML import format, and an Excel workbook laid out for Busy's "Import from Excel".
import { VOUCHER_TYPES } from '../db/schema.js';

const BILL_TYPE = { new: 'New Ref', agst: 'Agst Ref', onacc: 'On Account', adv: 'Advance' };
const rupees = (p) => Math.round(Number(p) || 0) / 100;
const qtyOf = (t) => Math.round(Number(t) || 0) / 1000;
const ymd = (iso) => String(iso || '').replace(/-/g, '');
// Tally creates these itself; every other ledger, even "Sales" and "VAT", is the company's own there
const TALLY_OWN = new Set(['cash', 'profit & loss a/c']);

/** What the exports read: plain rows, names instead of ids */
export function collect(book, { from = null, to = null, cloud = true } = {}) {
  const groups = book.groups();
  const gname = (id) => groups.get(id)?.name || '';
  const ledgers = book.ledgers();
  const lname = new Map(ledgers.map((l) => [l.id, l.name]));
  const units = book.units();
  const uname = new Map(units.map((u) => [u.id, u.symbol]));
  const godowns = book.godowns();
  const dname = new Map(godowns.map((g) => [g.id, g.name]));
  const sgroups = book.stockGroups();
  const sgname = new Map(sgroups.map((g) => [g.id, g.name]));
  const items = book.stockItems();
  const iname = new Map(items.map((i) => [i.id, i.name]));
  const centres = book.costCentres ? book.costCentres() : [];
  const ccname = new Map(centres.map((c) => [c.id, c.name]));

  const where = ['cancelled = 0'];
  const args = [];
  if (from) { where.push('date >= ?'); args.push(from); }
  if (to) { where.push('date <= ?'); args.push(to); }
  if (!cloud) where.push("(import_key IS NULL OR import_key NOT LIKE 'cloud:%')");
  const vrows = book.all(`SELECT id FROM vouchers WHERE ${where.join(' AND ')} ORDER BY date, id`, args);
  const vouchers = vrows.map(({ id }) => {
    const v = book.voucher(id);
    return {
      id, type: v.type, typeName: VOUCHER_TYPES[v.type]?.label || v.type, no: book.voucherNo(v), date: v.date,
      party: lname.get(v.party_id) || '', narration: v.narration || '', ref: v.ref_no || '',
      entries: v.entries.map((e) => ({ ledger: lname.get(e.ledger_id) || '', amount: e.amount, role: e.role, costCentre: ccname.get(e.cost_centre_id) || '' })),
      bills: (v.bills || []).map((b) => ({ ledger: lname.get(b.ledger_id) || '', kind: b.kind, bill: b.bill, amount: b.amount, due: b.due })),
      moves: (v.moves || []).filter((m) => m.counted == null).map((m) => ({ item: iname.get(m.item_id) || '', unit: uname.get(items.find((i) => i.id === m.item_id)?.unit_id) || '', godown: dname.get(m.godown_id) || '', qty: m.qty, rate: m.rate, amount: m.amount, tracked: !!m.tracked })),
    };
  });
  return {
    company: book.company(),
    groups: [...groups.values()].map((g) => ({ name: g.name, parent: gname(g.parent_id), system: !!g.system, nature: g.nature })),
    ledgers: ledgers.map((l) => ({
      name: l.name, group: gname(l.group_id), opening: l.opening, pan: l.pan || '', address: l.address || '', phone: l.phone || '',
      billwise: !!l.billwise, creditDays: l.credit_days ?? null, mailingName: l.mailing_name || '', system: !!l.system,
      openingBills: book.openingBills ? book.openingBills(l.id) : [],
    })),
    units: units.map((u) => ({ symbol: u.symbol, name: u.name || '', decimals: u.decimals })),
    stockGroups: sgroups.map((g) => ({ name: g.name, parent: sgname.get(g.parent_id) || '' })),
    godowns: godowns.map((g) => ({ name: g.name, system: !!g.system })),
    items: items.map((i) => ({
      name: i.name, alias: i.alias || '', group: sgname.get(i.group_id) || '', unit: uname.get(i.unit_id) || '',
      openingQty: i.opening_qty, openingValue: i.opening_value, godown: dname.get(i.opening_godown_id) || '',
      vat: i.vat_rate, sellingRate: i.selling_rate, mrp: i.mrp,
    })),
    costCentres: centres.map((c) => ({ name: c.name, parent: ccname.get(c.parent_id) || '' })),
    vouchers,
  };
}

// ---------------- Excel (reads back through Import of Data) ----------------

/** Sheets of plain rows: { name: [ {col: value} ] } */
export function excelSheets(d) {
  const drcr = (p) => (p > 0 ? 'Dr' : p < 0 ? 'Cr' : '');
  return {
    Ledgers: d.ledgers.map((l) => ({ Name: l.name, Group: l.group, 'Opening Balance': Math.abs(rupees(l.opening)), 'Dr/Cr': drcr(l.opening), PAN: l.pan, Address: l.address, Phone: l.phone, 'Bill-wise': l.billwise ? 'Yes' : 'No', 'Credit Days': l.creditDays ?? '' })),
    Groups: d.groups.filter((g) => !g.system).map((g) => ({ Name: g.name, Under: g.parent })),
    'Stock Items': d.items.map((i) => ({ Name: i.name, 'Part No': i.alias, Group: i.group, Unit: i.unit, 'Opening Qty': qtyOf(i.openingQty), 'Opening Value': rupees(i.openingValue), 'Opening Rate': i.openingQty ? Math.round((i.openingValue / 100) / (i.openingQty / 1000) * 100) / 100 : '', Godown: i.godown, 'VAT %': i.vat ?? 13, 'Selling Rate': rupees(i.sellingRate), MRP: rupees(i.mrp) })),
    // one row per ledger line: the same columns as the voucher template, so this file imports again
    Vouchers: d.vouchers.flatMap((v) => v.entries.map((e) => ({ Date: v.date, 'Voucher Type': v.typeName, 'Voucher No': v.no, Party: v.party, Ledger: e.ledger, Amount: Math.abs(rupees(e.amount)), 'Dr/Cr': drcr(e.amount), 'Cost Centre': e.costCentre, Ref: v.ref, Narration: v.narration }))),
    'Stock Lines': d.vouchers.flatMap((v) => v.moves.map((m) => ({ Date: v.date, 'Voucher Type': v.typeName, 'Voucher No': v.no, Party: v.party, Item: m.item, Godown: m.godown, 'Qty In': m.qty > 0 ? qtyOf(m.qty) : '', 'Qty Out': m.qty < 0 ? -qtyOf(m.qty) : '', Unit: m.unit, Rate: rupees(m.rate), Amount: rupees(m.amount) }))),
    Bills: [
      ...d.ledgers.flatMap((l) => l.openingBills.map((b) => ({ Ledger: l.name, Date: b.date, 'Voucher No': 'Opening', Type: 'New Ref', Bill: b.bill, Amount: Math.abs(rupees(b.amount)), 'Dr/Cr': drcr(b.amount), Due: b.due || '' }))),
      ...d.vouchers.flatMap((v) => v.bills.map((b) => ({ Ledger: b.ledger, Date: v.date, 'Voucher No': v.no, Type: BILL_TYPE[b.kind], Bill: b.bill, Amount: Math.abs(rupees(b.amount)), 'Dr/Cr': drcr(b.amount), Due: b.due || '' }))),
    ],
    Units: d.units.map((u) => ({ Symbol: u.symbol, Name: u.name, Decimals: u.decimals })),
    'Stock Groups': d.stockGroups.map((g) => ({ Name: g.name, Under: g.parent })),
    Godowns: d.godowns.map((g) => ({ Name: g.name })),
    'Cost Centres': d.costCentres.map((c) => ({ Name: c.name, Under: c.parent })),
  };
}

// ---------------- Tally XML (Gateway → Import → Masters / Transactions) ----------------

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const t = (name, v) => (v === '' || v == null ? '' : `<${name}>${esc(v)}</${name}>`);
/** Tally's sign: a debit is negative */
const tAmt = (paisa) => (-rupees(paisa)).toFixed(2);
const tQty = (thou, unit) => ` ${qtyOf(Math.abs(thou))} ${unit}`.trimEnd();

function tallyMastersBody(d) {
  const out = [];
  const msg = (x) => out.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF">${x}</TALLYMESSAGE>`);
  // our own groups, parents first (Tally's 28 are there already)
  const own = d.groups.filter((g) => !g.system);
  const placed = new Set(d.groups.filter((g) => g.system).map((g) => g.name));
  for (let pass = 0; pass < 12 && own.some((g) => !placed.has(g.name)); pass++) {
    for (const g of own) {
      if (placed.has(g.name) || (g.parent && !placed.has(g.parent))) continue;
      msg(`<GROUP NAME="${esc(g.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(g.name)}</NAME></NAME.LIST>${t('PARENT', g.parent)}</GROUP>`);
      placed.add(g.name);
    }
  }
  for (const l of d.ledgers) {
    if (l.name.toLowerCase() === 'profit & loss a/c') continue;
    const action = TALLY_OWN.has(l.name.toLowerCase()) ? 'Alter' : 'Create';
    const bills = l.openingBills.map((b) => `<BILLALLOCATIONS.LIST>${t('NAME', b.bill)}${t('BILLDATE', ymd(b.date))}${b.due && b.date ? t('BILLCREDITPERIOD', `${Math.max(0, Math.round((new Date(b.due) - new Date(b.date)) / 86400000))} Days`) : ''}<OPENINGBALANCE>${tAmt(b.amount)}</OPENINGBALANCE></BILLALLOCATIONS.LIST>`).join('');
    msg(`<LEDGER NAME="${esc(l.name)}" ACTION="${action}"><NAME.LIST><NAME>${esc(l.name)}</NAME></NAME.LIST>${action === 'Create' ? t('PARENT', l.group) : ''}`
      + `${l.address ? `<ADDRESS.LIST>${l.address.split(/,\s*/).map((a) => t('ADDRESS', a)).join('')}</ADDRESS.LIST>` : ''}${t('LEDGERMOBILE', l.phone)}${t('INCOMETAXNUMBER', l.pan)}${t('MAILINGNAME', l.mailingName)}`
      + `${l.billwise ? '<ISBILLWISEON>Yes</ISBILLWISEON>' : ''}${l.billwise && l.creditDays ? t('BILLCREDITPERIOD', `${l.creditDays} Days`) : ''}`
      + `<OPENINGBALANCE>${tAmt(l.opening)}</OPENINGBALANCE>${bills}</LEDGER>`);
  }
  for (const u of d.units) msg(`<UNIT NAME="${esc(u.symbol)}" ACTION="Create"><NAME>${esc(u.symbol)}</NAME>${t('ORIGINALNAME', u.name)}<ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><DECIMALPLACES>${u.decimals}</DECIMALPLACES></UNIT>`);
  const sgPlaced = new Set();
  for (let pass = 0; pass < 12 && d.stockGroups.some((g) => !sgPlaced.has(g.name)); pass++) {
    for (const g of d.stockGroups) {
      if (sgPlaced.has(g.name) || (g.parent && !sgPlaced.has(g.parent))) continue;
      msg(`<STOCKGROUP NAME="${esc(g.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(g.name)}</NAME></NAME.LIST>${t('PARENT', g.parent)}</STOCKGROUP>`);
      sgPlaced.add(g.name);
    }
  }
  // the main godown is Tally's "Main Location"
  const gd = (name) => (d.godowns.find((g) => g.name === name)?.system ? 'Main Location' : name);
  for (const g of d.godowns) if (!g.system) msg(`<GODOWN NAME="${esc(g.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(g.name)}</NAME></NAME.LIST></GODOWN>`);
  for (const c of d.costCentres) msg(`<COSTCENTRE NAME="${esc(c.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(c.name)}</NAME></NAME.LIST>${t('PARENT', c.parent)}</COSTCENTRE>`);
  for (const i of d.items) {
    const rate = i.openingQty ? (rupees(i.openingValue) / qtyOf(i.openingQty)).toFixed(2) : '';
    msg(`<STOCKITEM NAME="${esc(i.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(i.name)}</NAME>${i.alias ? `<NAME>${esc(i.alias)}</NAME>` : ''}</NAME.LIST>${t('PARENT', i.group)}${t('BASEUNITS', i.unit)}`
      + (i.openingQty ? `<OPENINGBALANCE>${tQty(i.openingQty, i.unit)}</OPENINGBALANCE><OPENINGRATE>${rate}/${esc(i.unit)}</OPENINGRATE><OPENINGVALUE>${tAmt(i.openingValue)}</OPENINGVALUE>`
        + `<BATCHALLOCATIONS.LIST><GODOWNNAME>${esc(gd(i.godown))}</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><OPENINGBALANCE>${tQty(i.openingQty, i.unit)}</OPENINGBALANCE><OPENINGRATE>${rate}/${esc(i.unit)}</OPENINGRATE><OPENINGVALUE>${tAmt(i.openingValue)}</OPENINGVALUE></BATCHALLOCATIONS.LIST>` : '')
      + '</STOCKITEM>');
  }
  return { out, gd };
}

function tallyVoucher(v, gd) {
  const billsOf = (ledger) => v.bills.filter((b) => b.ledger === ledger).map((b) => `<BILLALLOCATIONS.LIST>${t('NAME', b.kind === 'onacc' ? '' : b.bill)}<BILLTYPE>${BILL_TYPE[b.kind]}</BILLTYPE>${b.due && b.kind === 'new' ? t('BILLCREDITPERIOD', `${Math.max(0, Math.round((new Date(b.due) - new Date(v.date)) / 86400000))} Days`) : ''}<AMOUNT>${tAmt(b.amount)}</AMOUNT></BILLALLOCATIONS.LIST>`).join('');
  const cc = (e) => (e.costCentre ? `<CATEGORYALLOCATIONS.LIST><CATEGORY>Primary Cost Category</CATEGORY><COSTCENTREALLOCATIONS.LIST>${t('NAME', e.costCentre)}<AMOUNT>${tAmt(e.amount)}</AMOUNT></COSTCENTREALLOCATIONS.LIST></CATEGORYALLOCATIONS.LIST>` : '');
  const ledgerLine = (e, tagName = 'ALLLEDGERENTRIES.LIST') => `<${tagName}>${t('LEDGERNAME', e.ledger)}<ISDEEMEDPOSITIVE>${e.amount > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>${e.ledger === v.party ? '<ISPARTYLEDGER>Yes</ISPARTYLEDGER>' : ''}<AMOUNT>${tAmt(e.amount)}</AMOUNT>${billsOf(e.ledger)}${cc(e)}</${tagName}>`;
  const batch = (m) => `<BATCHALLOCATIONS.LIST><GODOWNNAME>${esc(gd(m.godown))}</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><AMOUNT>${tAmt(m.qty > 0 ? m.amount : -m.amount)}</AMOUNT><ACTUALQTY>${tQty(m.qty, m.unit)}</ACTUALQTY><BILLEDQTY>${tQty(m.qty, m.unit)}</BILLEDQTY></BATCHALLOCATIONS.LIST>`;
  const inv = (m, tagName, alloc = '') => `<${tagName}>${t('STOCKITEMNAME', m.item)}<ISDEEMEDPOSITIVE>${m.qty > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><RATE>${rupees(m.rate).toFixed(2)}/${esc(m.unit)}</RATE><AMOUNT>${tAmt(m.qty > 0 ? m.amount : -m.amount)}</AMOUNT><ACTUALQTY>${tQty(m.qty, m.unit)}</ACTUALQTY><BILLEDQTY>${tQty(m.qty, m.unit)}</BILLEDQTY>${batch(m)}${alloc}</${tagName}>`;
  const head = `<VOUCHER VCHTYPE="${esc(v.typeName)}" ACTION="Create"><DATE>${ymd(v.date)}</DATE><EFFECTIVEDATE>${ymd(v.date)}</EFFECTIVEDATE>${t('VOUCHERTYPENAME', v.typeName)}${t('VOUCHERNUMBER', v.no)}${t('REFERENCE', v.ref)}${t('PARTYLEDGERNAME', v.party)}${t('NARRATION', v.narration)}`;
  const vt = VOUCHER_TYPES[v.type] || {};
  const moves = v.moves.filter((m) => m.item && !m.tracked);
  let body = '';
  if (vt.stockOnly) {
    // a stock journal or note: goods in and out (a note may also carry a party)
    body = (vt.moves === 'signed'
      ? moves.filter((m) => m.qty < 0).map((m) => inv(m, 'INVENTORYENTRIESOUT.LIST')).join('') + moves.filter((m) => m.qty > 0).map((m) => inv(m, 'INVENTORYENTRIESIN.LIST')).join('')
      : moves.map((m) => inv(m, 'ALLINVENTORYENTRIES.LIST')).join('')) + v.entries.map((e) => ledgerLine(e)).join('');
    return `${head}<PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>${body}</VOUCHER>`;
  }
  if (moves.length) {
    // an invoice: the goods on the sales/purchase ledger ("line"), everything else as ledger lines
    const lineLedger = v.entries.find((e) => e.role === 'line' && e.ledger !== v.party);
    let left = lineLedger ? lineLedger.amount : 0;
    const items = moves.map((m) => {
      const signed = m.qty > 0 ? m.amount : -m.amount; // + Dr, like the ledger line
      left -= signed;
      return inv(m, 'ALLINVENTORYENTRIES.LIST', lineLedger ? `<ACCOUNTINGALLOCATIONS.LIST>${t('LEDGERNAME', lineLedger.ledger)}<ISDEEMEDPOSITIVE>${signed > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${tAmt(signed)}</AMOUNT>${cc({ ...lineLedger, amount: signed })}</ACCOUNTINGALLOCATIONS.LIST>` : '');
    }).join('');
    const rest = v.entries.filter((e) => e !== lineLedger).map((e) => ledgerLine(e, 'LEDGERENTRIES.LIST')).join('');
    const diff = lineLedger && left ? ledgerLine({ ...lineLedger, amount: left }, 'LEDGERENTRIES.LIST') : ''; // discount or rounding on the same ledger
    return `${head}<ISINVOICE>Yes</ISINVOICE><PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>${rest}${items}${diff}</VOUCHER>`;
  }
  body = v.entries.map((e) => ledgerLine(e)).join('');
  return `${head}<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${body}</VOUCHER>`;
}

const envelope = (report, company, msgs) => `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${report}</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>\n${msgs.join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

/** Two files Tally imports in turn: masters, then vouchers */
export function tallyXml(d) {
  const { out, gd } = tallyMastersBody(d);
  const vmsgs = d.vouchers.filter((v) => v.entries.length || v.moves.length).map((v) => `<TALLYMESSAGE xmlns:UDF="TallyUDF">${tallyVoucher(v, gd)}</TALLYMESSAGE>`);
  return {
    masters: `<?xml version="1.0" encoding="UTF-8"?>\n${envelope('All Masters', d.company.name, out)}`,
    vouchers: `<?xml version="1.0" encoding="UTF-8"?>\n${envelope('Vouchers', d.company.name, vmsgs)}`,
  };
}

// ---------------- Busy (Administration → Data Export Import → Import Masters / Vouchers from Excel) ----------------

// Busy's own account groups, from Tally's names
const BUSY_GROUP = {
  'Sundry Debtors': 'Sundry Debtors', 'Sundry Creditors': 'Sundry Creditors', 'Bank Accounts': 'Bank Accounts', 'Cash-in-Hand': 'Cash-in-hand',
  'Bank OD A/c': 'Bank O/D Account', 'Duties & Taxes': 'Duties & Taxes', 'Capital Account': 'Capital Account', 'Reserves & Surplus': 'Reserves & Surplus',
  'Secured Loans': 'Secured Loans', 'Unsecured Loans': 'Unsecured Loans', 'Loans (Liability)': 'Loans (Liability)', 'Current Liabilities': 'Current Liabilities',
  Provisions: 'Provisions/Expenses Payable', 'Fixed Assets': 'Fixed Assets', Investments: 'Investments', 'Current Assets': 'Current Assets',
  'Deposits (Asset)': 'Securities & Deposits (Asset)', 'Loans & Advances (Asset)': 'Loans & Advances (Asset)', 'Stock-in-Hand': 'Stock-in-hand',
  'Sales Accounts': 'Revenue Accounts', 'Purchase Accounts': 'Purchase', 'Direct Incomes': 'Income (Direct/Opr.)', 'Indirect Incomes': 'Income (Indirect)',
  'Direct Expenses': 'Expenses (Direct/Mfg.)', 'Indirect Expenses': 'Expenses (Indirect/Admn.)', 'Suspense A/c': 'Suspense Account',
};
// Busy's voucher types
const BUSY_VCH = { sales: 'Sale', purchase: 'Purchase', credit_note: 'Sale Return', debit_note: 'Purchase Return', payment: 'Payment', receipt: 'Receipt', contra: 'Contra', journal: 'Journal', stock_journal: 'Stock Transfer', delivery_note: 'Delivery Challan', receipt_note: 'Receipt Note', material_in: 'Material Received', material_out: 'Material Issued' };

export function busySheets(d) {
  const isSystem = new Map(d.groups.map((g) => [g.name, g.system]));
  const busyGroup = (name) => (isSystem.get(name) ? BUSY_GROUP[name] || name : name);
  const drcr = (p) => (p > 0 ? 'Dr' : p < 0 ? 'Cr' : '');
  const sheets = {
    'Account Groups': d.groups.filter((g) => !g.system).map((g) => ({ Name: g.name, 'Under Group': busyGroup(g.parent) })),
    Accounts: d.ledgers.filter((l) => l.name.toLowerCase() !== 'profit & loss a/c').map((l) => ({
      Name: l.name, Group: busyGroup(l.group), 'Op. Bal.': Math.abs(rupees(l.opening)), 'Dr/Cr': drcr(l.opening),
      Address: l.address, Mobile: l.phone, 'PAN/VAT No.': l.pan, 'Print Name': l.mailingName || l.name, 'Maintain Bill By Bill': l.billwise ? 'Y' : 'N', 'Credit Days': l.creditDays ?? '',
    })),
    'Item Groups': d.stockGroups.map((g) => ({ Name: g.name, 'Under Group': g.parent || 'General' })),
    Units: d.units.map((u) => ({ Name: u.symbol, 'Print Name': u.name || u.symbol })),
    'Material Centres': d.godowns.map((g) => ({ Name: g.system ? 'Main Store' : g.name })),
    Items: d.items.map((i) => ({
      Name: i.name, Alias: i.alias, Group: i.group || 'General', Unit: i.unit, 'Op. Stock (Qty)': qtyOf(i.openingQty), 'Op. Stock (Value)': rupees(i.openingValue),
      'Material Centre': d.godowns.find((g) => g.name === i.godown)?.system ? 'Main Store' : i.godown, 'Sale Price': rupees(i.sellingRate), MRP: rupees(i.mrp), 'Tax %': i.vat ?? 13,
    })),
  };
  // one sheet per voucher type. Goods vouchers: a row per item. Money and journals: a row per account.
  for (const v of d.vouchers) {
    const name = BUSY_VCH[v.type];
    if (!name) continue;
    const rows = (sheets[name] ||= []);
    const moves = v.moves.filter((m) => m.item && !m.tracked);
    if (moves.length && !['payment', 'receipt', 'contra', 'journal'].includes(v.type)) {
      const lineLedger = v.entries.find((e) => e.role === 'line' && e.ledger !== v.party);
      const vat = v.entries.filter((e) => e.role === 'vat').reduce((s, e) => s + Math.abs(e.amount), 0);
      moves.forEach((m, i) => rows.push({
        Date: v.date, 'Vch/Bill No': v.no, Party: v.party, 'Sale/Purc Type': lineLedger?.ledger || '', 'Material Centre': m.godown,
        Item: m.item, Qty: Math.abs(qtyOf(m.qty)), Unit: m.unit, Price: rupees(m.rate), Amount: rupees(m.amount),
        'Tax Amount': i === 0 ? rupees(vat) : '', Narration: i === 0 ? v.narration : '',
      }));
    } else {
      v.entries.forEach((e, i) => rows.push({
        Date: v.date, 'Vch/Bill No': v.no, Account: e.ledger, 'Dr Amount': e.amount > 0 ? rupees(e.amount) : '', 'Cr Amount': e.amount < 0 ? -rupees(e.amount) : '',
        'Short Narration': i === 0 ? v.narration : '',
      }));
    }
  }
  return sheets;
}

/** A workbook from sheets of plain rows (needs the xlsx package) */
export async function workbook(sheets) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '': '(none)' }]);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}
