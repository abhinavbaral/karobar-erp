// Reading ledgers and groups from other accounting software.
//   Tally:  Gateway -> Export -> Masters (XML, often UTF-16), or any Tally report exported to Excel
//   Busy:   account list exported to Excel (.xlsx) or CSV
// Everything here is pure (no database), so it can be tested on its own.
import readXlsx from 'read-excel-file/universal';
import { fromBSParts } from './nepdate.js';

// ---------------- text and files ----------------

/** bytes -> text, honouring the UTF-16 files Tally writes */
export function decodeText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  // UTF-16 without a byte-order mark: every other byte is zero
  if (b.length > 4 && b[1] === 0 && b[3] === 0 && b[0] !== 0) return new TextDecoder('utf-16le').decode(b);
  const t = new TextDecoder('utf-8').decode(b);
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}

/** What kind of file is this? */
export function sniff(name, bytes) {
  const b = new Uint8Array(bytes);
  if (b[0] === 0x50 && b[1] === 0x4b) return 'xlsx'; // zip
  if (b[0] === 0xd0 && b[1] === 0xcf) return 'xls'; // old binary Excel
  const head = decodeText(b.subarray(0, 4000)).trimStart();
  if (head.startsWith('<')) return 'xml';
  if (/\.csv$/i.test(name) || /[,;\t]/.test(head.split('\n')[0] || '')) return 'csv';
  return 'unknown';
}

// ---------------- Tally XML ----------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescapeXml(s) {
  return String(s || '').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n < 32 && n !== 9 && n !== 10 && n !== 13 ? '' : String.fromCodePoint(n); // Tally writes &#4; etc.
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  }).trim();
}
const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? unescapeXml(m[1]) : '';
};
const tags = (block, name) => [...block.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi'))].map((m) => unescapeXml(m[1]));

/** A block with its nested *.LIST blocks taken out, so its own fields can be read (not a bill's AMOUNT) */
const own = (block) => block.replace(/<([A-Z][A-Z0-9_.]*?)\.LIST(?:\s[^>]*)?>[\s\S]*?<\/\1\.LIST>/gi, '');

/** Tally's credit period: "30 Days", "30", or a due date -> days (or null) */
function creditDays(s, from) {
  const t = String(s || '').trim();
  if (!t) return null;
  const n = t.match(/^(\d+)\s*(days?)?$/i);
  if (n) return Number(n[1]);
  const due = parseDateCell(t.replace(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/, (m, d, mon, y) => `${d}-${MONTHS[mon.toLowerCase()] || mon}-${y.length === 2 ? `20${y}` : y}`));
  if (due && from) return Math.max(0, Math.round((new Date(`${due}T00:00`) - new Date(`${from}T00:00`)) / 86400000));
  return null;
}
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/**
 * Tally bill-wise lines in a block: [{ name, type: 'New Ref'|'Agst Ref'|'Advance'|'On Account', amount (paisa, + Dr), days, date }]
 * amountTag: AMOUNT on a voucher line, OPENINGBALANCE in a ledger master.
 */
function tallyBills(block, amountTag = 'AMOUNT', date = null) {
  return [...block.matchAll(/<BILLALLOCATIONS\.LIST>([\s\S]*?)<\/BILLALLOCATIONS\.LIST>/gi)].map((m) => {
    const b = m[1];
    const billDate = parseDateCell(tag(b, 'BILLDATE')) || date;
    return {
      name: tag(b, 'NAME'),
      type: tag(b, 'BILLTYPE') || 'New Ref',
      amount: tallyAmount(tag(b, amountTag) || tag(b, 'AMOUNT')),
      days: creditDays(tag(b, 'BILLCREDITPERIOD'), billDate),
      date: billDate,
    };
  }).filter((b) => b.amount);
}

/** Tally amounts in XML: '-25000.00' = debit, '25000.00' = credit. -> paisa, + Dr */
function tallyAmount(s) {
  const t = String(s || '').replace(/,/g, '').trim();
  if (!t) return 0;
  const n = parseFloat(t);
  if (!Number.isFinite(n)) return 0;
  return -Math.round(n * 100);
}

/**
 * Tally "Masters" XML export -> { groups, ledgers }.
 * Read with patterns rather than a full XML parser: Tally files often contain
 * characters (like &#4;) that strict parsers reject.
 */
export function parseTallyXml(text) {
  if (!/<ENVELOPE/i.test(text)) throw new Error('This XML file is not a Tally export.');
  const groups = [];
  for (const m of text.matchAll(/<GROUP\s+NAME="([^"]*)"([^>]*)>([\s\S]*?)<\/GROUP>/gi)) {
    const reserved = /RESERVEDNAME="([^"]+)"/i.test(m[2]);
    groups.push({ name: unescapeXml(m[1]), parent: tag(m[3], 'PARENT'), reserved });
  }
  const ledgers = [];
  for (const m of text.matchAll(/<LEDGER\s+NAME="([^"]*)"([^>]*)>([\s\S]*?)<\/LEDGER>/gi)) {
    const body = m[3];
    const reserved = /RESERVEDNAME="([^"]+)"/i.test(m[2]);
    const address = tags(body, 'ADDRESS').filter(Boolean).join(', ');
    const mine = own(body);
    ledgers.push({
      name: unescapeXml(m[1]),
      group: tag(body, 'PARENT'),
      opening: tallyAmount(tag(body, 'OPENINGBALANCE')),
      pan: tag(body, 'INCOMETAXNUMBER') || tag(body, 'VATTINNUMBER') || tag(body, 'PANNUMBER'),
      address,
      phone: tag(body, 'LEDGERMOBILE') || tag(body, 'LEDGERPHONE'),
      reserved,
      // bill-by-bill: the switch, the default credit period, and the bills open at the start
      billwise: /^yes$/i.test(tag(mine, 'ISBILLWISEON')),
      creditDays: creditDays(tag(mine, 'BILLCREDITPERIOD')),
      openingBills: tallyBills(body, 'OPENINGBALANCE'),
    });
  }
  if (!ledgers.length && !groups.length) throw new Error('No groups or ledgers found. In Tally use Export → Masters.');
  return { source: 'Tally XML', groups, ledgers };
}

/** Tally quantities: " 10 pcs", "-2.5 kg", "10 pcs = 1 box" -> { qty (number, sign kept), unit } */
function tallyQty(s) {
  const m = String(s || '').trim().match(/^(-?[\d,]*\.?\d+)\s*([^\s=]*)/);
  return m ? { qty: parseFloat(m[1].replace(/,/g, '')), unit: m[2] || '' } : { qty: 0, unit: '' };
}
/** Tally rates: "500.00/pcs" -> 500 */
const tallyRate = (s) => { const n = parseFloat(String(s || '').replace(/,/g, '').split('/')[0]); return Number.isFinite(n) ? Math.abs(n) : 0; };

/**
 * Tally "All Masters" XML -> the inventory side and cost centres:
 * { units, stockGroups, godowns, items (with opening stock per godown), costCentres }.
 */
export function parseTallyInventoryXml(text) {
  if (!/<ENVELOPE/i.test(text)) throw new Error('This XML file is not a Tally export.');
  const named = (obj) => [...text.matchAll(new RegExp(`<${obj}\\s+NAME="([^"]*)"([^>]*)>([\\s\\S]*?)</${obj}>`, 'gi'))]
    .map((m) => ({ name: unescapeXml(m[1]), attrs: m[2], body: m[3] }));
  const units = named('UNIT').map(({ name, body }) => ({
    symbol: name, name: tag(own(body), 'ORIGINALNAME') || name, decimals: Number(tag(own(body), 'DECIMALPLACES')) || 0,
    simple: !/^no$/i.test(tag(own(body), 'ISSIMPLEUNIT')),
  })).filter((u) => u.simple && u.symbol);
  const stockGroups = named('STOCKGROUP').map(({ name, body }) => ({ name, parent: tag(own(body), 'PARENT') }));
  const godowns = named('GODOWN').map(({ name, body }) => ({ name, parent: tag(own(body), 'PARENT') }))
    .filter((g) => g.name && !/^main location$/i.test(g.name));
  const items = named('STOCKITEM').map(({ name, body }) => {
    const mine = own(body);
    const alias = tags(body, 'NAME').map((x) => x.trim()).filter((x) => x && x !== name)[0] || '';
    const q = tallyQty(tag(mine, 'OPENINGBALANCE'));
    // the opening stock in each godown (Tally keeps it in BATCHALLOCATIONS)
    const byGodown = [...body.matchAll(/<BATCHALLOCATIONS\.LIST>([\s\S]*?)<\/BATCHALLOCATIONS\.LIST>/gi)].map((b) => ({
      godown: tag(b[1], 'GODOWNNAME'), qty: Math.abs(tallyQty(tag(b[1], 'OPENINGBALANCE')).qty), value: Math.abs(tallyAmount(tag(b[1], 'OPENINGVALUE'))),
    })).filter((b) => b.qty);
    return {
      name, alias, group: tag(mine, 'PARENT'), unit: tag(mine, 'BASEUNITS') || q.unit,
      openingQty: Math.abs(q.qty), openingValue: Math.abs(tallyAmount(tag(mine, 'OPENINGVALUE'))), openingRate: tallyRate(tag(mine, 'OPENINGRATE')),
      byGodown,
    };
  });
  const costCentres = named('COSTCENTRE').map(({ name, body }) => ({ name, parent: tag(own(body), 'PARENT') }));
  return { source: 'Tally XML', units, stockGroups, godowns, items, costCentres };
}

// ---------------- CSV ----------------

export function parseCsv(text) {
  const first = text.split(/\r?\n/)[0] || '';
  const delim = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------------- Excel ----------------

/** .xlsx -> rows of the sheet that looks most like an account list */
export async function parseXlsx(arrayBuffer, prefer = null) {
  const sheets = await readXlsx(arrayBuffer);
  // a workbook Karobar Khata exported: its sheet for this import, by name
  const named = prefer && sheets.find((s) => String(s.sheet || s.name || '').toLowerCase() === prefer.toLowerCase() && s.data.length > 1);
  if (named) return named.data.map((r) => r.map((c) => (c == null ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : c)));
  let best = sheets[0];
  let bestScore = -1;
  for (const s of sheets) {
    const h = findHeader(s.data);
    const score = h ? 1000 + s.data.length : s.data.length;
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return best.data.map((r) => r.map((c) => (c == null ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : c)));
}

// ---------------- table -> ledgers ----------------

const COLS = {
  name: /^(ledger|account|party)?\s*(name|a\/c name|head)?$|^particulars$|^ledger$|^account$|^name of (ledger|account)$/i,
  group: /^(group|under|parent|group name|account group|under group)$/i,
  opening: /^(op(ening)?\.?\s*(bal(ance)?)?|opening balance|op\.? bal\.?|balance)$/i,
  drcr: /^(dr\s*\/\s*cr|cr\s*\/\s*dr|type|balance type|d\/c|dr or cr)$/i,
  debit: /^(debit|dr|opening debit|op\.? dr)$/i,
  credit: /^(credit|cr|opening credit|op\.? cr)$/i,
  pan: /(pan|vat|tin)\b/i,
  address: /addr/i,
  phone: /(phone|mobile|contact|tel)/i,
};
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** Find the header row (exports often start with a few title lines). */
export function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const cells = rows[i].map(clean);
    const name = cells.findIndex((c) => c && COLS.name.test(c));
    const group = cells.findIndex((c) => c && COLS.group.test(c));
    if (name >= 0 && group >= 0) return { index: i, cells };
  }
  return null;
}

/** '1,23,456.50 Dr', '(500)', '-500', 500 -> paisa signed (+ Dr). drcr: 'Dr' | 'Cr' | '' */
export function parseAmountCell(v, drcr = '') {
  if (v == null || v === '') return 0;
  let s = String(v).replace(/,/g, '').trim();
  let sign = 1;
  const suffix = s.match(/\s*(dr|cr)\.?$/i);
  if (suffix) { if (suffix[1].toLowerCase() === 'cr') sign = -1; s = s.slice(0, suffix.index); }
  else if (/^cr/i.test(String(drcr).trim())) sign = -1;
  if (/^\(.*\)$/.test(s)) { s = s.slice(1, -1); sign = -sign; }
  const n = parseFloat(s.replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * sign;
}

/** Spreadsheet rows -> { ledgers, columns } */
export function tableToLedgers(rows, sourceName = 'Excel') {
  const h = findHeader(rows);
  if (!h) throw new Error('Couldn’t find the column headings. The sheet needs a “Name” and a “Group” column.');
  const col = {};
  h.cells.forEach((c, i) => {
    for (const [key, re] of Object.entries(COLS)) {
      if (col[key] === undefined && c && re.test(c)) { col[key] = i; break; }
    }
  });
  const ledgers = [];
  for (const r of rows.slice(h.index + 1)) {
    const name = clean(r[col.name]);
    if (!name || /^(grand\s*)?total\b/i.test(name)) continue;
    let opening = 0, bad = false;
    if (col.debit !== undefined || col.credit !== undefined) {
      const dr = parseAmountCell(r[col.debit]); const cr = parseAmountCell(r[col.credit]);
      if (dr === null || cr === null) bad = true; else opening = Math.abs(dr || 0) - Math.abs(cr || 0);
    } else if (col.opening !== undefined) {
      const a = parseAmountCell(r[col.opening], col.drcr !== undefined ? r[col.drcr] : '');
      if (a === null) bad = true; else opening = a;
    }
    ledgers.push({
      name,
      group: clean(r[col.group]),
      opening,
      badAmount: bad,
      pan: col.pan !== undefined ? clean(r[col.pan]).replace(/\.0$/, '') : '',
      address: col.address !== undefined ? clean(r[col.address]) : '',
      phone: col.phone !== undefined ? clean(r[col.phone]).replace(/\.0$/, '') : '',
    });
  }
  const found = Object.keys(col).filter((k) => k !== 'name' && k !== 'group');
  return { source: sourceName, groups: [], ledgers, columns: found };
}

/** Any supported file -> { source, groups, ledgers } */
export async function readMastersFile(name, bytes) {
  const kind = sniff(name, bytes);
  if (kind === 'xml') return parseTallyXml(decodeText(bytes));
  if (kind === 'xlsx') return tableToLedgers(await parseXlsx(bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer, 'Ledgers'), 'Excel');
  if (kind === 'csv') return tableToLedgers(parseCsv(decodeText(bytes)), 'CSV');
  if (kind === 'xls') throw new Error('This is an old .xls file. Open it in Excel and “Save As” .xlsx or CSV, then import that.');
  throw new Error('Use a Tally XML export, an Excel .xlsx file or a CSV file.');
}

// ---------------- group names from Tally and Busy ----------------

const norm = (s) => String(s || '').toLowerCase().replace(/&/g, '').replace(/[^a-z0-9]/g, '');

/** Other software's group names -> Karobar Khata's */
export const GROUP_ALIASES = {
  // Tally
  cashinhand: 'Cash-in-Hand', bankodac: 'Bank OD A/c', bankodaccount: 'Bank OD A/c', bankoverdraft: 'Bank OD A/c',
  branchdivisions: 'Current Liabilities', miscexpensesasset: 'Current Assets', suspenseac: 'Suspense A/c',
  suspenseaccount: 'Suspense A/c', depositsasset: 'Deposits (Asset)', loansadvancesasset: 'Loans & Advances (Asset)',
  loansliability: 'Loans (Liability)', stockinhand: 'Stock-in-Hand', salesaccounts: 'Sales Accounts',
  purchaseaccounts: 'Purchase Accounts', directincomes: 'Direct Incomes', indirectincomes: 'Indirect Incomes',
  directexpenses: 'Direct Expenses', indirectexpenses: 'Indirect Expenses', dutiestaxes: 'Duties & Taxes',
  reservessurplus: 'Reserves & Surplus', retainedearnings: 'Reserves & Surplus',
  // Busy
  sale: 'Sales Accounts', sales: 'Sales Accounts', saleaccount: 'Sales Accounts', purchase: 'Purchase Accounts',
  expensesdirectmfg: 'Direct Expenses', expensesdirect: 'Direct Expenses', directexpense: 'Direct Expenses',
  expensesindirectadmn: 'Indirect Expenses', expensesindirect: 'Indirect Expenses', indirectexpense: 'Indirect Expenses',
  incomedirectopr: 'Direct Incomes', incomedirect: 'Direct Incomes', directincome: 'Direct Incomes',
  incomeindirect: 'Indirect Incomes', indirectincome: 'Indirect Incomes',
  securitiesdepositsasset: 'Deposits (Asset)', securitiesdeposits: 'Deposits (Asset)',
  provisionsexpensespayable: 'Provisions', expensespayable: 'Provisions', loansadvances: 'Loans & Advances (Asset)',
  bankaccount: 'Bank Accounts', cashinhandaccount: 'Cash-in-Hand', capital: 'Capital Account',
  dutiestaxespayable: 'Duties & Taxes', stock: 'Stock-in-Hand',
};

/** Best guess for a group nobody named the same way: by keyword. */
export function guessParent(name) {
  const n = norm(name);
  if (/debtor|receivable|customer/.test(n)) return 'Sundry Debtors';
  if (/creditor|payable|supplier/.test(n)) return 'Sundry Creditors';
  if (/bank/.test(n)) return 'Bank Accounts';
  if (/cash/.test(n)) return 'Cash-in-Hand';
  if (/tax|vat|tds/.test(n)) return 'Duties & Taxes';
  if (/loan/.test(n)) return 'Unsecured Loans';
  if (/directexp|freight|wages|manufactur/.test(n)) return 'Direct Expenses';
  if (/expense|exp/.test(n)) return 'Indirect Expenses';
  if (/income|commission|interestrec|discountrec/.test(n)) return 'Indirect Incomes';
  if (/sale/.test(n)) return 'Sales Accounts';
  if (/purchase/.test(n)) return 'Purchase Accounts';
  if (/fixed|furniture|vehicle|machine|building|equipment/.test(n)) return 'Fixed Assets';
  if (/capital|partner|proprietor/.test(n)) return 'Capital Account';
  if (/asset|advance|deposit/.test(n)) return 'Current Assets';
  if (/liab|provision/.test(n)) return 'Current Liabilities';
  return null;
}

/** Match a source group name to one of ours (exact, then alias). -> our group name or null */
export function matchGroup(name, ourNames) {
  const n = norm(name);
  if (!n) return null;
  const byNorm = new Map(ourNames.map((g) => [norm(g), g]));
  if (byNorm.has(n)) return byNorm.get(n);
  const alias = GROUP_ALIASES[n];
  return alias && ourNames.includes(alias) ? alias : null;
}

// =====================================================================
// Vouchers
// =====================================================================

/** Voucher type names from Tally, Busy or a spreadsheet -> ours. null = not supported yet. */
export function mapVoucherType(name) {
  const n = norm(name);
  if (!n) return null;
  // stock and order vouchers first: "Sales Order" is not a sale, "Receipt Note" is not a receipt
  if (/salesorder/.test(n)) return 'sales_order';
  if (/purchaseorder/.test(n)) return 'purchase_order';
  if (/stockjournal|manufacturing/.test(n)) return 'stock_journal';
  if (/physicalstock/.test(n)) return 'physical_stock';
  if (/deliverynote|deliverychallan/.test(n)) return 'delivery_note';
  if (/receiptnote|goodsreceipt|^grn$/.test(n)) return 'receipt_note';
  if (/rejectionsin|rejectionin/.test(n)) return 'rejections_in';
  if (/rejectionsout|rejectionout/.test(n)) return 'rejections_out';
  if (/materialin/.test(n)) return 'material_in';
  if (/materialout/.test(n)) return 'material_out';
  if (/creditnote|salesreturn|^cn$/.test(n)) return 'credit_note';
  if (/debitnote|purchasereturn|^dn$/.test(n)) return 'debit_note';
  if (/contra/.test(n)) return 'contra';
  if (/receipt|rcpt|collection/.test(n)) return 'receipt';
  if (/payment|pymt|paid/.test(n)) return 'payment';
  if (/journal|^jv$|jnl/.test(n)) return 'journal';
  if (/purchase|purc|^pur/.test(n)) return 'purchase';
  if (/sale|invoice|bill/.test(n)) return 'sales';
  return null;
}

const pad2 = (n) => String(n).padStart(2, '0');
const adIso = (y, m, d) => {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? `${y}-${pad2(m)}-${pad2(d)}` : null;
};

/**
 * A date cell -> AD ISO. Understands Excel dates, Excel serial numbers, '20261219' (Tally),
 * and text dates in BS (years 2061–2099, e.g. 2083-09-04) or AD (1990–2060), y-m-d or d-m-y.
 */
export function parseDateCell(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return adIso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel serial
    const dt = new Date(Math.round((v - 25569) * 86400000));
    return adIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = String(v).trim();
  if (/^\d{8}$/.test(s)) return parseDateCell(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`);
  const p = s.split(/[-/. ]+/).map((x) => parseInt(x, 10));
  if (p.length !== 3 || p.some(Number.isNaN)) return null;
  let [y, m, d] = p;
  if (String(s.split(/[-/. ]+/)[2]).length === 4) [d, m, y] = p; // d-m-y
  if (y >= 2061 && y <= 2099) return fromBSParts(y, m, d);
  if (y >= 1990 && y <= 2060) return adIso(y, m, d);
  return null;
}

/** Tally "Transactions" (Day Book) XML export -> vouchers with their exact entries */
export function parseTallyVouchersXml(text) {
  if (!/<ENVELOPE/i.test(text)) throw new Error('This XML file is not a Tally export.');
  const out = [];
  for (const m of text.matchAll(/<VOUCHER\b([^>]*)>([\s\S]*?)<\/VOUCHER>/gi)) {
    const attrs = m[1], body = m[2];
    const typeName = tag(body, 'VOUCHERTYPENAME') || (attrs.match(/VCHTYPE="([^"]*)"/i)?.[1] ?? '');
    const date = parseDateCell(tag(own(body), 'DATE'));
    // ledger lines, plus the sales/purchase lines Tally keeps inside item entries (ACCOUNTINGALLOCATIONS)
    const lists = [...body.matchAll(/<(ALLLEDGERENTRIES|LEDGERENTRIES|ACCOUNTINGALLOCATIONS)\.LIST>([\s\S]*?)<\/\1\.LIST>/gi)];
    const entries = lists.map((e) => ({ ledger: tag(own(e[2]), 'LEDGERNAME'), amount: tallyAmount(tag(own(e[2]), 'AMOUNT')), bills: tallyBills(e[2], 'AMOUNT', date),
      costCentre: unescapeXml(e[2].match(/<COSTCENTREALLOCATIONS\.LIST>[\s\S]*?<NAME>([^<]*)<\/NAME>/i)?.[1] || '') }))
      .filter((e) => e.ledger && e.amount);
    // stock lines: in (deemed positive) or out, with the godown of the first batch
    const items = [...body.matchAll(/<(ALLINVENTORYENTRIES|INVENTORYENTRIES|INVENTORYENTRIESIN|INVENTORYENTRIESOUT)\.LIST>([\s\S]*?)<\/\1\.LIST>/gi)].map((e) => {
      const mine = own(e[2]);
      const q = tallyQty(tag(mine, 'ACTUALQTY') || tag(mine, 'BILLEDQTY'));
      const inward = /^yes$/i.test(tag(mine, 'ISDEEMEDPOSITIVE')) || (e[1].toUpperCase() === 'INVENTORYENTRIESIN');
      return { item: tag(mine, 'STOCKITEMNAME'), qty: Math.abs(q.qty) * (inward ? 1 : -1), rate: tallyRate(tag(mine, 'RATE')),
        amount: Math.abs(tallyAmount(tag(mine, 'AMOUNT'))), godown: tag(e[2], 'GODOWNNAME'),
        // a sale or purchase against a delivery/receipt note: Tally names the note, and the goods moved with it
        tracked: tags(e[2], 'TRACKINGNUMBER').some((t) => t && !/^not applicable$/i.test(t)) };
    }).filter((x) => x.item && x.qty);
    out.push({
      typeName: unescapeXml(typeName),
      number: tag(body, 'VOUCHERNUMBER'),
      date,
      party: tag(body, 'PARTYLEDGERNAME'),
      narration: tag(body, 'NARRATION'),
      ref: tag(body, 'REFERENCE'),
      guid: tag(body, 'GUID'),
      cancelled: /^yes$/i.test(tag(body, 'ISCANCELLED')),
      optional: /^yes$/i.test(tag(body, 'ISOPTIONAL')),
      entries,
      items,
    });
  }
  if (!out.length) throw new Error('No vouchers found. In Tally use Export → Transactions (Day Book) in XML.');
  return { source: 'Tally XML', kind: 'tally', vouchers: out };
}

const VCOLS = {
  date: /^(date|voucher date|vch\.? date|miti|bill date|invoice date)$/i,
  type: /^(voucher type|vch\.? type|type|voucher)$/i,
  number: /^(voucher no\.?|vch\.? no\.?|voucher number|no\.?|s\.? ?no\.?|bill no\.?|invoice no\.?)$/i,
  party: /^(party|party name|party a\/c|account|cash\/bank|bank\/cash|customer|supplier|paid from|received in|received into)$/i,
  ledger: /^(ledger|ledger name|particulars|account head|head|sales ledger|purchase ledger|expense)$/i,
  amount: /^(amount|amt|value|taxable amount)$/i,
  drcr: /^(dr\s*\/\s*cr|dr or cr|side|d\/c)$/i,
  debit: /^(debit|dr|debit amount)$/i,
  credit: /^(credit|cr|credit amount)$/i,
  vat: /^(vat|with vat|vat applicable|add vat|vat 13%)$/i,
  ref: /^(ref(erence)?\.?( no\.?)?|supplier bill no\.?|bill ref)$/i,
  narration: /^(narration|remarks?|note|description|details)$/i,
};

/** Spreadsheet rows -> voucher lines (one row per line; rows with the same type + number form one voucher) */
/**
 * One voucher per row, with numbered pairs of columns: Dr_Ledger_1 / Dr_amt_1, Cr_Ledger_1 / Cr_amt_1, …
 * (a layout many CA offices keep for Tally). -> vouchers with exact entries, like a Tally export.
 */
function wideVoucherRows(rows) {
  const PAIR = /^(dr|cr|debit|credit)[\s_.-]*(ledger|led|account|a\/c|amt|amount)[\s_.-]*(\d+)$/i;
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const cells = rows[i].map(clean);
    const pairs = new Map(); // "dr3" -> { ledger, amount } column indexes
    cells.forEach((c, j) => {
      const m = c && c.match(PAIR);
      if (!m) return;
      const k = `${/^d/i.test(m[1]) ? 'dr' : 'cr'}${m[3]}`;
      const p = pairs.get(k) || {};
      if (/^(amt|amount)$/i.test(m[2])) p.amount = j; else p.ledger = j;
      pairs.set(k, p);
    });
    const full = [...pairs].filter(([, p]) => p.ledger !== undefined && p.amount !== undefined);
    const at = (re) => cells.findIndex((c) => c && re.test(c));
    const date = at(/^(date|voucher date|vch\.? ?date)$/i);
    if (date < 0 || !full.some(([k]) => k.startsWith('dr')) || !full.some(([k]) => k.startsWith('cr'))) continue;
    const type = at(/^(vchtype|vch[\s_]?type|voucher[\s_]?type|type)$/i);
    const number = at(/^(vch[\s_]?num(ber)?|vch[\s_.]?no\.?|voucher[\s_]?no\.?|voucher[\s_]?number)$/i);
    const narration = at(/^(narration|remarks?)$/i);
    const ref = at(/^(ref(erence)?\.?( no\.?)?)$/i);
    const party = at(/^(party|party name|party ledger)$/i);
    const vouchers = [];
    rows.slice(i + 1).forEach((r, n) => {
      if (r.every((c) => c === '' || c == null)) return;
      const entries = [];
      let bad = false;
      for (const [k, p] of full) {
        const ledger = clean(r[p.ledger]);
        const a = parseAmountCell(r[p.amount]);
        if (a === null) bad = true;
        if (!ledger || !a) continue;
        entries.push({ ledger, amount: k.startsWith('dr') ? Math.abs(a) : -Math.abs(a) });
      }
      vouchers.push({
        row: i + n + 2, typeName: type >= 0 ? clean(r[type]) : 'Journal', number: number >= 0 ? clean(r[number]).replace(/\.0$/, '') : '',
        date: parseDateCell(r[date]), party: party >= 0 ? clean(r[party]) : '', narration: narration >= 0 ? clean(r[narration]) : '',
        ref: ref >= 0 ? clean(r[ref]) : '', guid: '', cancelled: false, optional: false, entries, bad,
      });
    });
    return { source: 'Spreadsheet (Dr/Cr columns)', kind: 'tally', wide: true, vouchers };
  }
  return null;
}

export function tableToVoucherRows(rows) {
  const wide = wideVoucherRows(rows);
  if (wide) return wide;
  let h = null;
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const cells = rows[i].map(clean);
    const has = (k) => cells.some((c) => c && VCOLS[k].test(c));
    if (has('date') && has('type') && has('ledger') && (has('amount') || has('debit'))) { h = { index: i, cells }; break; }
  }
  if (!h) throw new Error('Couldn’t find the columns. A voucher sheet needs Date, Voucher Type, Ledger and Amount (or Debit/Credit).');
  const col = {};
  h.cells.forEach((c, i) => {
    for (const [k, re] of Object.entries(VCOLS)) if (col[k] === undefined && c && re.test(c)) { col[k] = i; break; }
  });
  const get = (r, k) => (col[k] === undefined ? '' : r[col[k]]);
  const lines = [];
  rows.slice(h.index + 1).forEach((r, i) => {
    if (r.every((c) => c === '' || c == null)) return;
    const ledger = clean(get(r, 'ledger'));
    if (/^(grand\s*)?total\b/i.test(ledger) || /^(grand\s*)?total\b/i.test(clean(get(r, 'date')))) return;
    let amount, side = '';
    if (col.debit !== undefined || col.credit !== undefined) {
      const dr = parseAmountCell(get(r, 'debit')); const cr = parseAmountCell(get(r, 'credit'));
      amount = dr === null || cr === null ? null : Math.abs(dr || 0) - Math.abs(cr || 0);
      side = amount > 0 ? 'Dr' : amount < 0 ? 'Cr' : '';
      amount = amount === null ? null : Math.abs(amount);
    } else {
      const a = parseAmountCell(get(r, 'amount'), get(r, 'drcr'));
      side = /^cr/i.test(clean(get(r, 'drcr'))) || a < 0 ? 'Cr' : /^dr/i.test(clean(get(r, 'drcr'))) ? 'Dr' : '';
      amount = a === null ? null : Math.abs(a);
    }
    lines.push({
      row: h.index + i + 2, // 1-based row number as seen in Excel
      dateRaw: get(r, 'date'), date: parseDateCell(get(r, 'date')),
      typeName: clean(get(r, 'type')), number: clean(get(r, 'number')).replace(/\.0$/, ''),
      party: clean(get(r, 'party')), ledger, amount, side,
      vat: /^(y|yes|1|true|13%?)$/i.test(clean(get(r, 'vat'))),
      ref: clean(get(r, 'ref')).replace(/\.0$/, ''), narration: clean(get(r, 'narration')),
    });
  });
  return { source: 'Spreadsheet', kind: 'table', lines, columns: Object.keys(col) };
}

/** Any supported voucher file -> parsed vouchers */
export async function readVouchersFile(name, bytes) {
  const kind = sniff(name, bytes);
  if (kind === 'xml') return parseTallyVouchersXml(decodeText(bytes));
  const named = (parsed, src) => ({ ...parsed, source: parsed.wide ? `${src} (Dr/Cr columns)` : src });
  if (kind === 'xlsx') return named(tableToVoucherRows(await parseXlsx(bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer, 'Vouchers')), 'Excel');
  if (kind === 'csv') return named(tableToVoucherRows(parseCsv(decodeText(bytes))), 'CSV');
  if (kind === 'xls') throw new Error('This is an old .xls file. Open it in Excel and “Save As” .xlsx or CSV, then import that.');
  throw new Error('Use a Tally XML export, an Excel .xlsx file or a CSV file.');
}

/** The voucher template, as CSV text */
export const VOUCHER_TEMPLATE = [
  'Date,Voucher Type,Voucher No,Party,Ledger,Amount,Dr/Cr,VAT,Ref,Narration',
  '2083-09-01,Sales,S-101,Koshi Motors,Sales,10000,,Yes,,Brake pads',
  '2083-09-01,Sales,S-101,Koshi Motors,Sales,2500,,Yes,,Clutch plates',
  '2083-09-02,Purchase,P-55,Bajaj Auto Ltd,Purchase,50000,,Yes,BAL/889,',
  '2083-09-02,Receipt,R-12,NIC Asia Bank,Koshi Motors,12000,,,,Cheque',
  '2083-09-03,Payment,PY-7,Cash,Shop Rent,15000,,,,Poush rent',
  '2083-09-03,Contra,C-3,Cash,NIC Asia Bank,20000,,,,Deposit',
  '2083-09-04,Journal,J-9,,Staff Salary,30000,Dr,,,Salary for Mangsir',
  '2083-09-04,Journal,J-9,,Salary Payable,30000,Cr,,,',
].join('\n');

// ---------------- Tally Trial Balance (to check an import) ----------------

/**
 * Tally's Trial Balance, exported as XML (Display → Trial Balance → Export) -> [{ name, balance (paisa, + Dr) }].
 * Rows come as DSPACCNAME / DSPACCINFO pairs; debits are written negative.
 */
export function parseTallyTrialBalanceXml(text) {
  if (!/<ENVELOPE/i.test(text)) throw new Error('This XML file is not a Tally export.');
  const names = tags(text, 'DSPACCNAME').map((b) => tag(`<x>${b}</x>`, 'DSPDISPNAME'));
  const infos = [...text.matchAll(/<DSPACCINFO>([\s\S]*?)<\/DSPACCINFO>/gi)].map((m) => m[1]);
  if (!names.length || names.length !== infos.length) throw new Error('No trial balance found. In Tally open Display → Trial Balance and export it as XML.');
  return names.map((name, i) => {
    const dr = Math.abs(tallyAmount(tag(infos[i], 'DSPCLDRAMTA')));
    const cr = Math.abs(tallyAmount(tag(infos[i], 'DSPCLCRAMTA')));
    return { name, balance: dr - cr };
  }).filter((r) => r.name);
}

/** A trial balance sheet (Excel or CSV): Particulars + Debit/Credit, or one closing column with Dr/Cr */
export function tableToTrialBalance(rows) {
  const NAME = /^(particulars|ledger|ledger name|account|account name|name|group)$/i;
  const DR = /^(debit|dr|closing debit|debit balance)$/i;
  const CR = /^(credit|cr|closing credit|credit balance)$/i;
  const BAL = /^(closing balance|closing|balance)$/i;
  let h = null;
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const c = rows[i].map(clean);
    const at = (re) => c.findIndex((x) => x && re.test(x));
    const name = at(NAME);
    // Tally's Excel puts "Closing Balance" on one row and Debit / Credit on the next
    const dr = at(DR), cr = at(CR), bal = at(BAL);
    if (dr >= 0 && cr >= 0) { h = { i, name: name >= 0 ? name : 0, dr, cr }; break; }
    if (name >= 0 && bal >= 0) { h = { i, name, bal }; break; }
  }
  if (!h) throw new Error('Couldn’t find the columns. A trial balance needs Particulars with Debit and Credit (or a Closing Balance column).');
  const out = [];
  for (const r of rows.slice(h.i + 1)) {
    const name = clean(r[h.name]);
    if (!name || /^(grand\s*)?total\b/i.test(name)) continue;
    let balance;
    if (h.bal !== undefined) balance = parseAmountCell(r[h.bal]);
    else {
      const dr = parseAmountCell(r[h.dr]), cr = parseAmountCell(r[h.cr]);
      balance = dr === null || cr === null ? null : Math.abs(dr || 0) - Math.abs(cr || 0);
    }
    if (balance === null) continue;
    out.push({ name, balance });
  }
  if (!out.length) throw new Error('The trial balance has no rows.');
  return out;
}

/** Any supported trial balance file -> { source, rows } */
export async function readTrialBalanceFile(name, bytes) {
  const kind = sniff(name, bytes);
  if (kind === 'xml') return { source: 'Tally XML', rows: parseTallyTrialBalanceXml(decodeText(bytes)) };
  if (kind === 'xlsx') return { source: 'Excel', rows: tableToTrialBalance(await parseXlsx(bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer)) };
  if (kind === 'csv') return { source: 'CSV', rows: tableToTrialBalance(parseCsv(decodeText(bytes))) };
  if (kind === 'xls') throw new Error('This is an old .xls file. Open it in Excel and “Save As” .xlsx or CSV, then use that.');
  throw new Error('Use Tally’s Trial Balance exported as XML, Excel .xlsx or CSV.');
}
