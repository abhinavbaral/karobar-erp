// Reports built from the entries table. All amounts are signed paisa (+ Dr, - Cr).
import { fyOf, fyRange, addDays, bsMonthRange, bsParts, BS_MONTHS } from '../lib/nepdate.js';
import { VOUCHER_TYPES } from './schema.js';

const toBSMonth = (iso) => { const { y, m } = bsParts(iso); return `${BS_MONTHS[m - 1]} ${y}`; };

const IE = (n) => n === 'I' || n === 'E';

/** Start of the fiscal year containing `iso`, but never before the books begin. */
export function fyStartOf(book, iso) {
  const { from } = fyRange(fyOf(iso));
  const books = book.company().books_from;
  return from < books ? books : from;
}

/**
 * Per-ledger balances for a period, Tally-style:
 *   - asset/liability ledgers carry their balance forward forever
 *   - income/expense ledgers restart every fiscal year; what they held before
 *     `roll` is moved into Profit & Loss A/c
 * Each row: { id, name, group_id, nature, opening, dr, cr, closing }
 */
export function ledgerRows(book, from, to, roll = fyStartOf(book, from), { provisional = false } = {}) {
  // provisional: also count reversing journals that still apply on `to` (Tally's scenario view)
  const lines = provisional
    ? `(SELECT voucher_id, ledger_id, amount FROM entries
        UNION ALL SELECT m.voucher_id, m.ledger_id, m.amount FROM memo_entries m
        JOIN memo_info i ON i.voucher_id = m.voucher_id WHERE i.upto >= :to)`
    : 'entries';
  const raw = book.all(
    `SELECT l.id, l.name, l.group_id, l.opening AS lopen, l.system,
       COALESCE(SUM(CASE WHEN v.date < :roll THEN e.amount END), 0) AS before_roll,
       COALESCE(SUM(CASE WHEN v.date >= :roll AND v.date < :from THEN e.amount END), 0) AS before_from,
       COALESCE(SUM(CASE WHEN v.date BETWEEN :from AND :to AND e.amount > 0 THEN e.amount END), 0) AS dr,
       COALESCE(SUM(CASE WHEN v.date BETWEEN :from AND :to AND e.amount < 0 THEN -e.amount END), 0) AS cr
     FROM ledgers l
     LEFT JOIN ${lines} e ON e.ledger_id = l.id
     LEFT JOIN vouchers v ON v.id = e.voucher_id AND v.cancelled = 0
     GROUP BY l.id
     ORDER BY l.name COLLATE NOCASE`,
    { ':roll': roll, ':from': from, ':to': to },
  );
  const plId = book.systemLedger('Profit & Loss A/c').id;
  // In the books' first fiscal year, an income/expense opening balance is this year's
  // figure to date (a company that switched mid-year). In later years it is old profit.
  const firstYear = roll <= book.company().books_from;
  let rolled = 0;
  const rows = raw.map((r) => {
    const g = book.group(r.group_id);
    let opening;
    if (IE(g.nature)) {
      if (firstYear) {
        rolled += r.before_roll;
        opening = r.lopen + r.before_from;
      } else {
        rolled += r.lopen + r.before_roll;
        opening = r.before_from;
      }
    } else {
      opening = r.lopen + r.before_roll + r.before_from;
    }
    return { id: r.id, name: r.name, group_id: r.group_id, nature: g.nature, system: r.system, opening, dr: r.dr, cr: r.cr, lopen: r.lopen };
  });
  for (const r of rows) {
    if (r.id === plId) r.opening += rolled;
    r.closing = r.opening + r.dr - r.cr;
  }
  return rows;
}

/** Sum of every ledger's opening balance. Non-zero means the opening balances don't tally. */
export function openingDifference(book) {
  return book.get('SELECT COALESCE(SUM(opening), 0) AS d FROM ledgers').d;
}

// ---------------- group tree ----------------

/**
 * Build a tree of groups -> sub-groups -> ledgers with a value per ledger.
 * valueOf(row) gives the signed amount to show. Empty branches are dropped.
 */
export function groupTree(book, rows, valueOf, filter = () => true) {
  const byGroup = new Map();
  for (const r of rows) {
    if (!filter(r)) continue;
    const v = valueOf(r);
    if (!v) continue;
    if (!byGroup.has(r.group_id)) byGroup.set(r.group_id, []);
    byGroup.get(r.group_id).push({ kind: 'ledger', id: r.id, name: r.name, value: v });
  }
  const build = (g) => {
    const children = [
      ...g.children.map(build).filter(Boolean),
      ...(byGroup.get(g.id) || []),
    ];
    if (!children.length) return null;
    return { kind: 'group', id: g.id, name: g.name, nature: g.nature, gross: g.gross, value: children.reduce((s, c) => s + c.value, 0), children };
  };
  return [...book.groups().values()].filter((g) => !g.parent_id).map(build).filter(Boolean);
}

// ---------------- stock ----------------

function stockLedgerIds(book) {
  const g = book.groupByName('Stock-in-Hand');
  const ids = new Set(book.groupSubtree(g.id));
  return new Set(book.ledgers().filter((l) => ids.has(l.group_id)).map((l) => l.id));
}

function stockLedgerBalance(book, asOf) {
  const ids = [...stockLedgerIds(book)];
  if (!ids.length) return 0;
  const q = ids.map(() => '?').join(',');
  const open = book.get(`SELECT COALESCE(SUM(opening),0) AS s FROM ledgers WHERE id IN (${q})`, ids).s;
  const mov = book.get(
    `SELECT COALESCE(SUM(e.amount),0) AS s FROM entries e JOIN vouchers v ON v.id = e.voucher_id
     WHERE v.cancelled = 0 AND v.date <= ? AND e.ledger_id IN (${q})`, [asOf, ...ids],
  ).s;
  return open + mov;
}

/** Stock value on a date: the latest hand-entered value, else the Stock-in-Hand ledgers' balance. */
export function stockOn(book, asOf) {
  // a company that keeps stock items values its stock from them (weighted average), as Tally does
  if (book.hasInventory()) return book.stockValue(asOf);
  const v = book.get('SELECT amount FROM stock_values WHERE date <= ? ORDER BY date DESC LIMIT 1', [asOf]);
  return v ? v.amount : stockLedgerBalance(book, asOf);
}

// ---------------- Profit & Loss ----------------

export function profitLoss(book, from, to, opts = {}) {
  const rows = ledgerRows(book, from, to, undefined, opts);
  const stockIds = stockLedgerIds(book);
  // a period that starts at the books' start also carries the income/expense brought in
  // as opening balances (year to date when the company switched mid-year)
  const withOpening = from <= book.company().books_from;
  // movement within the period only; income shows as positive
  const value = (r) => (r.dr - r.cr + (withOpening ? r.lopen : 0)) * (r.nature === 'I' ? -1 : 1);
  const tree = groupTree(book, rows, value, (r) => IE(r.nature) && !stockIds.has(r.id));
  const pick = (gross, nature) => tree.filter((g) => g.gross === gross && g.nature === nature);

  const openingStock = stockOn(book, addDays(from, -1));
  const closingStock = stockOn(book, to);

  const tradingDr = pick(1, 'E');
  const tradingCr = pick(1, 'I');
  const sum = (arr) => arr.reduce((s, g) => s + g.value, 0);
  const grossProfit = sum(tradingCr) + closingStock - openingStock - sum(tradingDr);

  const indirectExp = pick(0, 'E');
  const indirectInc = pick(0, 'I');
  const netProfit = grossProfit + sum(indirectInc) - sum(indirectExp);

  return { from, to, openingStock, closingStock, tradingDr, tradingCr, grossProfit, indirectExp, indirectInc, netProfit };
}

// ---------------- Balance Sheet ----------------

export function balanceSheet(book, asOf, opts = {}) {
  const from = fyStartOf(book, asOf);
  const rows = ledgerRows(book, from, asOf, from, opts);
  const plId = book.systemLedger('Profit & Loss A/c').id;
  const stockIds = stockLedgerIds(book);
  const pl = profitLoss(book, from, asOf, opts);

  const liabilities = groupTree(book, rows, (r) => -r.closing, (r) => r.nature === 'L' && r.id !== plId);
  const assets = groupTree(book, rows, (r) => r.closing, (r) => r.nature === 'A' && !stockIds.has(r.id));

  const closingStock = pl.closingStock;
  if (closingStock) {
    const ca = assets.find((g) => g.name === 'Current Assets');
    const node = { kind: 'stock', id: 'stock', name: 'Closing Stock', value: closingStock };
    if (ca) { ca.children.push(node); ca.value += closingStock; }
    else assets.push({ kind: 'group', id: 'ca', name: 'Current Assets', value: closingStock, children: [node] });
  }

  const plRow = rows.find((r) => r.id === plId);
  // previous years' profit, plus any stock gain from before this year
  const plOpening = -plRow.closing + (pl.openingStock - stockLedgerBalance(book, asOf));
  const plCurrent = pl.netProfit;

  const sum = (arr) => arr.reduce((s, g) => s + g.value, 0);
  const totalL = sum(liabilities) + plOpening + plCurrent;
  const totalA = sum(assets);
  const diff = openingDifference(book);

  return { asOf, from, liabilities, assets, plOpening, plCurrent, totalL, totalA, diff };
}

// ---------------- Trial Balance ----------------

export function trialBalance(book, asOf, opts = {}) {
  const from = fyStartOf(book, asOf);
  const rows = ledgerRows(book, from, asOf, from, opts);
  const tree = groupTree(book, rows, (r) => r.closing);
  let dr = 0, cr = 0;
  for (const r of rows) {
    if (r.closing > 0) dr += r.closing;
    else cr -= r.closing;
  }
  return { asOf, from, tree, dr, cr, diff: openingDifference(book) };
}

// ---------------- Day Book ----------------

function particulars(book, v, entries, names) {
  if (VOUCHER_TYPES[v.type].stockOnly) {
    if (v.party_id) return names.get(v.party_id);
    const items = (VOUCHER_TYPES[v.type].order ? book.voucherOrderLines(v.id) : book.voucherMoves(v.id)).map((m) => book.stockItem(m.item_id).name);
    return items.length === 1 ? items[0] : `${items[0] || ''} (+${items.length - 1})`;
  }
  if (v.type === 'journal' || VOUCHER_TYPES[v.type].nonPosting) {
    const dr = entries.filter((e) => e.amount > 0);
    return dr.length === 1 ? names.get(dr[0].ledger_id) : `${names.get(dr[0]?.ledger_id) || ''} (+${dr.length - 1})`;
  }
  if (VOUCHER_TYPES[v.type].trade && v.party_id) return names.get(v.party_id);
  const lines = entries.filter((e) => e.role === 'line');
  return lines.length === 1 ? names.get(lines[0].ledger_id) : `${names.get(lines[0]?.ledger_id) || ''} (+${lines.length - 1})`;
}

export function dayBook(book, from, to, { type = null, includeCancelled = true, includeMemo = false } = {}) {
  // memorandum and reversing journals are not in the books, so the Day Book leaves them out unless asked
  const apart = Object.keys(VOUCHER_TYPES).filter((k) => VOUCHER_TYPES[k].nonPosting).map((k) => `'${k}'`).join(',');
  const vs = book.all(
    `SELECT * FROM vouchers WHERE date BETWEEN ? AND ? ${type ? 'AND type = ?' : includeMemo ? '' : `AND type NOT IN (${apart})`}
     ${includeCancelled ? '' : 'AND cancelled = 0'} ORDER BY date, id`,
    type ? [from, to, type] : [from, to],
  );
  if (!vs.length) return [];
  const names = new Map(book.ledgers().map((l) => [l.id, l.name]));
  const ids = vs.map((v) => v.id);
  const marks = ids.map(() => '?').join(',');
  const ents = [
    ...book.all(`SELECT * FROM entries WHERE voucher_id IN (${marks}) ORDER BY line`, ids),
    ...book.all(`SELECT * FROM memo_entries WHERE voucher_id IN (${marks}) ORDER BY line`, ids),
  ];
  const byV = new Map();
  for (const e of ents) {
    if (!byV.has(e.voucher_id)) byV.set(e.voucher_id, []);
    byV.get(e.voucher_id).push(e);
  }
  return vs.map((v) => ({
    ...v,
    no: book.voucherNo(v),
    typeLabel: book.vtypeOf(v).name,
    particulars: particulars(book, v, byV.get(v.id) || [], names),
  }));
}

export function recentVouchers(book, n) {
  const last = book.all('SELECT date FROM vouchers ORDER BY date DESC, id DESC LIMIT ?', [n]);
  if (!last.length) return [];
  return dayBook(book, last[last.length - 1].date, last[0].date).reverse().slice(0, n);
}

// ---------------- Ledger statement ----------------

export function ledgerStatement(book, ledgerId, from, to) {
  const ledger = book.ledger(ledgerId);
  const row = ledgerRows(book, from, to).find((r) => r.id === ledgerId);
  const lines = book.all(
    `SELECT e.id, e.amount, e.voucher_id, v.date, v.type, v.vtype_id, v.number, v.narration, v.fy
     FROM entries e JOIN vouchers v ON v.id = e.voucher_id
     WHERE e.ledger_id = ? AND v.cancelled = 0 AND v.date BETWEEN ? AND ?
     ORDER BY v.date, v.id, e.id`, [ledgerId, from, to],
  );
  const names = new Map(book.ledgers().map((l) => [l.id, l.name]));
  let bal = row.opening;
  const out = lines.map((l) => {
    // the other side of this entry: the biggest opposite-signed line in the same voucher
    const opp = book.all(
      'SELECT ledger_id, amount FROM entries WHERE voucher_id = ? AND ledger_id != ? ORDER BY ABS(amount) DESC',
      [l.voucher_id, ledgerId],
    ).filter((o) => Math.sign(o.amount) !== Math.sign(l.amount));
    bal += l.amount;
    return {
      ...l,
      no: book.voucherNo(l),
      typeLabel: book.vtypeOf(l).name,
      particulars: opp.length ? names.get(opp[0].ledger_id) + (opp.length > 1 ? ` (+${opp.length - 1})` : '') : '',
      balance: bal,
    };
  });
  return { ledger, group: book.group(ledger.group_id), from, to, opening: row.opening, dr: row.dr, cr: row.cr, closing: row.closing, lines: out };
}

// ---------------- Dashboard ----------------

export function dashboard(book, today, monthFrom) {
  const from = fyStartOf(book, today);
  const rows = ledgerRows(book, from, today, from);
  const under = (name) => {
    const ids = new Set(book.groupSubtree(book.groupByName(name).id));
    return rows.filter((r) => ids.has(r.group_id)).reduce((s, r) => s + r.closing, 0);
  };
  const vatRow = rows.find((r) => r.name === 'VAT');
  const month = book.get(
    `SELECT
       COALESCE(SUM(CASE WHEN type='sales' THEN taxable WHEN type='credit_note' THEN -taxable END),0) AS sales,
       COALESCE(SUM(CASE WHEN type='purchase' THEN taxable WHEN type='debit_note' THEN -taxable END),0) AS purchase,
       COALESCE(SUM(CASE WHEN type='receipt' THEN total END),0) AS receipts,
       COALESCE(SUM(CASE WHEN type='payment' THEN total END),0) AS payments
     FROM vouchers WHERE cancelled = 0 AND date BETWEEN ? AND ?`, [monthFrom, today],
  );
  const pl = profitLoss(book, from, today);
  return {
    cash: under('Cash-in-Hand'),
    bank: under('Bank Accounts') + under('Bank OD A/c'),
    receivable: under('Sundry Debtors'),
    payable: -under('Sundry Creditors'),
    vatPayable: vatRow ? -vatRow.closing : 0,
    month,
    netProfit: pl.netProfit,
    grossProfit: pl.grossProfit,
    recent: recentVouchers(book, 8),
  };
}

// ---------------- Cash / Bank Book ----------------

/** Every cash and bank ledger with opening, debit, credit and closing for the period. */
export function cashBankBook(book, from, to) {
  const rows = ledgerRows(book, from, to).filter((r) => book.isCashOrBank(r.id));
  const groups = book.groups();
  return rows.map((r) => ({ ...r, groupName: groups.get(r.group_id).name }));
}

// ---------------- Monthly summary / day-wise ----------------

/** BS months of the fiscal year containing `asOf`, as { label, from, to } (AD ISO), never before the books begin. */
export function fyMonths(book, asOf) {
  const { from, to } = fyRange(fyOf(asOf));
  const books = book.company().books_from;
  const out = [];
  let d = from;
  while (d <= to) {
    const m = bsMonthRange(d);
    if (m.to >= books) out.push({ label: toBSMonth(m.from), from: m.from < books ? books : m.from, to: m.to });
    d = addDays(m.to, 1);
  }
  return out;
}

/** Tally's ledger "Monthly Summary": every month of the year, quiet ones included, with closing balance. */
export function monthlySummary(book, ledgerId, asOf) {
  const months = fyMonths(book, asOf);
  const st = ledgerStatement(book, ledgerId, months[0].from, months[months.length - 1].to);
  let bal = st.opening;
  const rows = months.map((m) => {
    const ls = st.lines.filter((l) => l.date >= m.from && l.date <= m.to);
    const dr = ls.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
    const cr = -ls.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0);
    bal += dr - cr;
    return { ...m, dr, cr, closing: bal, count: ls.length };
  });
  return { ledger: st.ledger, group: st.group, opening: st.opening, rows, dr: st.dr, cr: st.cr, closing: bal };
}

/** Every day in a range, days without entries included, with the closing balance carried. */
export function dayWise(book, ledgerId, from, to) {
  const st = ledgerStatement(book, ledgerId, from, to);
  let bal = st.opening;
  const rows = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const ls = st.lines.filter((l) => l.date === d);
    const dr = ls.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
    const cr = -ls.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0);
    bal += dr - cr;
    rows.push({ date: d, dr, cr, closing: bal, count: ls.length });
  }
  return { ledger: st.ledger, opening: st.opening, rows, closing: bal };
}

// ---------------- Ratio Analysis (as in Tally) ----------------

export function ratioAnalysis(book, from, to) {
  const bs = balanceSheet(book, to);
  const pl = profitLoss(book, from, to);
  const rows = ledgerRows(book, from, to);
  const under = (name) => {
    const g = book.groupByName(name);
    if (!g) return 0;
    const ids = new Set(book.groupSubtree(g.id));
    return rows.filter((r) => ids.has(r.group_id)).reduce((s, r) => s + r.closing, 0);
  };
  const top = (list, name) => list.find((g) => g.name === name)?.value || 0;
  const groupValue = (list, name) => list.filter((g) => g.name === name).reduce((s, g) => s + g.value, 0);

  const currentAssets = top(bs.assets, 'Current Assets');
  const currentLiabilities = top(bs.liabilities, 'Current Liabilities');
  const stock = pl.closingStock;
  const sales = groupValue(pl.tradingCr, 'Sales Accounts');
  const purchases = groupValue(pl.tradingDr, 'Purchase Accounts');
  const netProfit = pl.netProfit;
  const capital = top(bs.liabilities, 'Capital Account') + bs.plOpening + bs.plCurrent;
  const loans = top(bs.liabilities, 'Loans (Liability)');
  const workingCapital = currentAssets - currentLiabilities;
  const debtors = under('Sundry Debtors');
  const days = Math.round((new Date(`${to}T00:00`) - new Date(`${from}T00:00`)) / 86400000) + 1;

  const ratio = (a, b) => (b ? a / b : null);
  const pct = (a, b) => (b ? (a / b) * 100 : null);
  return {
    from, to, days,
    groups: [
      { name: 'Working Capital', value: workingCapital, note: 'Current Assets − Current Liabilities' },
      { name: 'Cash-in-Hand', value: under('Cash-in-Hand'), dc: true },
      { name: 'Bank Accounts', value: under('Bank Accounts'), dc: true },
      { name: 'Bank OD A/c', value: under('Bank OD A/c'), dc: true },
      { name: 'Sundry Debtors', value: debtors, dc: true },
      { name: 'Sundry Creditors', value: under('Sundry Creditors'), dc: true },
      { name: 'Sales Accounts', value: sales },
      { name: 'Purchase Accounts', value: purchases },
      { name: 'Stock-in-Hand', value: stock },
      { name: 'Net Profit', value: netProfit },
      { name: 'Working Capital Turnover', ratio: ratio(sales, workingCapital), unit: 'times', note: 'Sales ÷ Working Capital' },
      { name: 'Inventory Turnover', ratio: ratio(sales, stock), unit: 'times', note: 'Sales ÷ Closing Stock' },
    ],
    ratios: [
      { name: 'Current Ratio', ratio: ratio(currentAssets, currentLiabilities), unit: ': 1', note: 'Current Assets ÷ Current Liabilities', good: (r) => r >= 1.5 },
      { name: 'Quick Ratio', ratio: ratio(currentAssets - stock, currentLiabilities), unit: ': 1', note: '(Current Assets − Stock) ÷ Current Liabilities', good: (r) => r >= 1 },
      { name: 'Debt / Equity Ratio', ratio: ratio(loans, capital), unit: ': 1', note: 'Loans ÷ (Capital + Profit)', good: (r) => r <= 1 },
      { name: 'Gross Profit %', ratio: pct(pl.grossProfit, sales), unit: '%', note: 'Gross Profit ÷ Sales' },
      { name: 'Net Profit %', ratio: pct(netProfit, sales), unit: '%', note: 'Net Profit ÷ Sales' },
      { name: 'Operating Cost %', ratio: pct(sales - netProfit, sales), unit: '%', note: '(Sales − Net Profit) ÷ Sales' },
      { name: 'Receivable Turnover in Days', ratio: sales ? (debtors / sales) * days : null, unit: 'days', note: `Debtors ÷ Sales × ${days} days (the days in the period shown; a full year gives 365). Same as Debtors ÷ the yearly sales pace × 365.` },
      { name: 'Return on Investment %', ratio: pct(netProfit, capital), unit: '%', note: 'Net Profit ÷ (Capital + Profit)' },
      { name: 'Return on Working Capital %', ratio: pct(netProfit, workingCapital), unit: '%', note: 'Net Profit ÷ Working Capital' },
    ],
  };
}

// ---------------- Sales / Purchase Register (VAT books) ----------------

/**
 * Sales Book / Purchase Book in the IRD layout: date, bill no., party, PAN,
 * total, non-taxable, taxable, VAT. Plus month totals and the VAT position.
 */
export function vatRegister(book, type, from, to) {
  // the register's own vouchers plus their returns (credit notes in the Sales Book, debit notes in the
  // Purchase Book), the returns as minus rows so every total is net
  const ret = type === 'sales' ? 'credit_note' : 'debit_note';
  const vs = book.all(
    `SELECT * FROM vouchers WHERE type IN (?, ?) AND cancelled = 0 AND date BETWEEN ? AND ? ORDER BY date, id`,
    [type, ret, from, to],
  );
  const ledgers = new Map(book.ledgers().map((l) => [l.id, l]));
  const bills = vs.map((v) => {
    const party = v.party_id ? ledgers.get(v.party_id) : null;
    const partyEntry = v.party_id ? book.get('SELECT SUM(amount) AS a FROM entries WHERE voucher_id = ? AND ledger_id = ?', [v.id, v.party_id]).a : null;
    const total = partyEntry != null ? Math.abs(partyEntry) : v.taxable + v.vat;
    const taxable = v.vat ? v.taxable : 0;
    const sign = v.type === ret ? -1 : 1;
    return {
      id: v.id, date: v.date, no: book.voucherNo(v), ref: v.ref_no, ret: v.type === ret,
      party: party?.name || '', pan: party?.pan || '',
      total: sign * total, taxable: sign * taxable, vat: sign * v.vat, nonTaxable: sign * Math.max(0, total - taxable - v.vat),
    };
  });
  const months = new Map();
  for (const b of bills) {
    const m = bsMonthRange(b.date);
    const k = m.from;
    if (!months.has(k)) months.set(k, { label: toBSMonth(m.from), from: m.from, to: m.to, count: 0, total: 0, taxable: 0, nonTaxable: 0, vat: 0 });
    const t = months.get(k);
    t.count++; t.total += b.total; t.taxable += b.taxable; t.nonTaxable += b.nonTaxable; t.vat += b.vat;
  }
  const sum = (k) => bills.reduce((s, b) => s + b[k], 0);
  return { type, from, to, bills, months: [...months.values()], totals: { count: bills.length, total: sum('total'), taxable: sum('taxable'), nonTaxable: sum('nonTaxable'), vat: sum('vat') } };
}

/** Output VAT − input VAT for a period (the figure for the VAT return) */
export function vatPosition(book, from, to) {
  const s = vatRegister(book, 'sales', from, to).totals;
  const p = vatRegister(book, 'purchase', from, to).totals;
  return { salesTaxable: s.taxable, outputVat: s.vat, purchaseTaxable: p.taxable, inputVat: p.vat, payable: s.vat - p.vat };
}

/** Rows of a register as CSV text (for the VAT return or the auditor) */
export function registerCsv(reg, company) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const amt = (p) => (p / 100).toFixed(2);
  const head = reg.type === 'sales'
    ? ['Miti (BS)', 'Bill No', "Buyer's Name", "Buyer's PAN", 'Total Sales', 'Non-taxable Sales', 'Taxable Sales', 'VAT']
    : ['Miti (BS)', 'Bill No', "Supplier's Name", "Supplier's PAN", 'Total Purchase', 'Non-taxable Purchase', 'Taxable Purchase', 'VAT'];
  const lines = [
    q(`${reg.type === 'sales' ? 'Sales Book' : 'Purchase Book'} — ${company.name} (PAN ${company.pan || '-'})`),
    head.map(q).join(','),
    ...reg.bills.map((b) => [toBSDate(b.date), reg.type === 'purchase' && b.ref ? `${b.ref} (${b.no})` : b.no, b.party, b.pan, amt(b.total), amt(b.nonTaxable), amt(b.taxable), amt(b.vat)].map(q).join(',')),
    ['Total', '', '', '', amt(reg.totals.total), amt(reg.totals.nonTaxable), amt(reg.totals.taxable), amt(reg.totals.vat)].map(q).join(','),
  ];
  return lines.join('\r\n');
}
const toBSDate = (iso) => { const { y, m, d } = bsParts(iso); return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };

// ---------------- Outstandings with ageing ----------------

export const AGE_BUCKETS = [[0, 30, '0–30 days'], [31, 60, '31–60'], [61, 90, '61–90'], [91, 180, '91–180'], [181, Infinity, 'Over 180']];

/**
 * Who owes us (receivable) or whom we owe (payable) as on a date, with ageing.
 * Without bill-by-bill matching, payments settle the oldest amounts first (FIFO).
 */
export function outstandings(book, kind, asOf) {
  const groupName = kind === 'receivable' ? 'Sundry Debtors' : 'Sundry Creditors';
  const ids = new Set(book.groupSubtree(book.groupByName(groupName).id));
  const books = book.company().books_from;
  const sign = kind === 'receivable' ? 1 : -1; // what increases the amount due
  const out = [];
  const days = (a, b) => Math.round((new Date(`${a}T00:00`) - new Date(`${b}T00:00`)) / 86400000);
  for (const l of book.ledgers().filter((x) => ids.has(x.group_id))) {
    if (l.billwise) {
      // the party's real bills: pending amounts, aged by bill date, overdue by due date
      const { bills, onAccount } = book.billsOf(l.id, { asOf });
      const balance = bills.reduce((s, b) => s + b.pending, 0) + onAccount;
      if (!balance && !bills.length) continue;
      const buckets = AGE_BUCKETS.map(() => 0);
      let oldest = null, overdue = 0, maxLate = 0;
      for (const b of bills.filter((x) => x.pending > 0)) {
        const age = days(asOf, b.date);
        buckets[AGE_BUCKETS.findIndex(([lo, hi]) => age >= lo && age <= hi)] += b.pending;
        if (!oldest || b.date < oldest) oldest = b.date;
        if (b.due < asOf) { overdue += b.pending; maxLate = Math.max(maxLate, days(asOf, b.due)); }
      }
      if (!balance) continue;
      out.push({ id: l.id, name: l.name, phone: l.phone, pan: l.pan, balance, buckets, oldest, advance: balance < 0,
        billwise: true, overdue, maxLate, creditDays: l.credit_days, onAccount,
        bills: bills.map((b) => ({ ...b, late: b.pending > 0 && b.due < asOf ? days(asOf, b.due) : 0 })) });
      continue;
    }
    const moves = [];
    if (l.opening) moves.push({ date: books, amount: l.opening * sign });
    for (const e of book.all(
      `SELECT v.date, e.amount FROM entries e JOIN vouchers v ON v.id = e.voucher_id
       WHERE e.ledger_id = ? AND v.cancelled = 0 AND v.date <= ? ORDER BY v.date, v.id`, [l.id, asOf],
    )) moves.push({ date: e.date, amount: e.amount * sign });
    const due = moves.filter((m) => m.amount > 0).map((m) => ({ ...m }));
    let paid = -moves.filter((m) => m.amount < 0).reduce((s, m) => s + m.amount, 0);
    for (const d of due) { const take = Math.min(d.amount, paid); d.amount -= take; paid -= take; }
    const balance = due.reduce((s, d) => s + d.amount, 0) - paid; // paid > 0 left over = advance
    if (!balance) continue;
    const buckets = AGE_BUCKETS.map(() => 0);
    let oldest = null;
    for (const d of due.filter((x) => x.amount > 0)) {
      const age = Math.round((new Date(`${asOf}T00:00`) - new Date(`${d.date}T00:00`)) / 86400000);
      buckets[AGE_BUCKETS.findIndex(([lo, hi]) => age >= lo && age <= hi)] += d.amount;
      if (!oldest || d.date < oldest) oldest = d.date;
    }
    out.push({ id: l.id, name: l.name, phone: l.phone, pan: l.pan, balance, buckets, oldest, advance: balance < 0, billwise: false, overdue: null });
  }
  out.sort((a, b) => b.balance - a.balance);
  const totals = AGE_BUCKETS.map((_, i) => out.reduce((s, r) => s + (r.advance ? 0 : r.buckets[i]), 0));
  return { kind, asOf, rows: out, total: out.reduce((s, r) => s + r.balance, 0), totals, overdue: out.reduce((s, r) => s + (r.overdue || 0), 0) };
}

// ---------------- Stock Summary ----------------

/**
 * Tally's Stock Summary for a period: for each item, opening, inwards, outwards and closing
 * (quantity and value at weighted-average cost), grouped by stock group. godownId: one godown only.
 */
export function stockSummary(book, from, to, { godownId = null } = {}) {
  const items = book.stockItems().map((it) => {
    const h = book.itemHistory(it.id, { from, to, godownId });
    // across all godowns, a transfer (same item out and back in on one stock journal) is not stock
    // coming or going, so it stays out of inwards and outwards
    if (!godownId) {
      const net = new Map();
      for (const r of h.rows.filter((x) => x.type === 'stock_journal')) net.set(r.voucher_id, (net.get(r.voucher_id) || 0) + r.qty);
      h.rows = h.rows.filter((r) => !(r.type === 'stock_journal' && net.get(r.voucher_id) === 0));
    }
    const inQ = h.rows.filter((r) => r.qty > 0).reduce((s, r) => s + r.qty, 0);
    const inV = h.rows.filter((r) => r.qty > 0).reduce((s, r) => s + r.value, 0);
    const outQ = h.rows.filter((r) => r.qty < 0).reduce((s, r) => s - r.qty, 0);
    const outV = h.rows.filter((r) => r.qty < 0).reduce((s, r) => s - r.value, 0);
    const unit = book.unit(it.unit_id);
    return {
      id: it.id, name: it.name, alias: it.alias, group_id: it.group_id, unit: unit.symbol, decimals: unit.decimals,
      opening: h.opening, inQ, inV, outQ, outV, closing: { qty: h.qty, value: h.value },
      rate: h.qty > 0 ? Math.round((h.value * 1000) / h.qty) : 0, // paisa per unit
      reorder: it.reorder_qty > 0 && h.qty <= it.reorder_qty,
      negative: h.qty < 0,
    };
  });
  const groups = book.stockGroups();
  const byGroup = [...groups, { id: null, name: 'Not in a group' }].map((g) => {
    const rows = items.filter((r) => r.group_id === g.id);
    const sum = (f) => rows.reduce((s, r) => s + f(r), 0);
    // quantities are added up only when the group asks for it and every item counts in the same unit
    const units = new Set(rows.map((r) => r.unit));
    const qty = g.add_qty && units.size === 1
      ? { unit: [...units][0], opening: sum((r) => r.opening.qty), inQ: sum((r) => r.inQ), outQ: sum((r) => r.outQ), closing: sum((r) => r.closing.qty) }
      : null;
    return { id: g.id, name: g.name, items: rows, qty,
      opening: sum((r) => r.opening.value), inV: sum((r) => r.inV), outV: sum((r) => r.outV), closing: sum((r) => r.closing.value) };
  }).filter((g) => g.items.length);
  const total = (f) => items.reduce((s, r) => s + f(r), 0);
  return {
    from, to, godownId, groups: byGroup,
    totals: { opening: total((r) => r.opening.value), inV: total((r) => r.inV), outV: total((r) => r.outV), closing: total((r) => r.closing.value) },
    openingCheck: { items: book.itemOpeningValue(), ledgers: stockLedgerOpening(book) },
  };
}

/** Opening balance of the Stock-in-Hand ledgers: what the item openings should add up to */
function stockLedgerOpening(book) {
  const ids = [...stockLedgerIds(book)];
  if (!ids.length) return 0;
  return book.get(`SELECT COALESCE(SUM(opening),0) AS s FROM ledgers WHERE id IN (${ids.map(() => '?').join(',')})`, ids).s;
}

/** One item's movements in a period (Tally's Stock Item Vouchers) */
export function itemVouchers(book, itemId, from, to, { godownId = null } = {}) {
  const h = book.itemHistory(itemId, { from, to, godownId });
  const parties = new Map(book.ledgers().map((l) => [l.id, l.name]));
  return {
    item: h.item, unit: book.unit(h.item.unit_id), opening: h.opening, closing: { qty: h.qty, value: h.value },
    rows: h.rows.map((r) => {
      const v = book.get('SELECT * FROM vouchers WHERE id = ?', [r.voucher_id]);
      return { ...r, no: book.voucherNo(v), typeLabel: book.vtypeOf(v).name, party: v.party_id ? parties.get(v.party_id) : '', godown: book.godown(r.godown_id).name };
    }),
  };
}

// ---------------- Orders outstanding ----------------

/**
 * Orders with something still to deliver / receive (Tally's Sales/Purchase Orders Outstanding).
 * kind: sales_order | purchase_order | job_work_in_order | job_work_out_order.
 * Rows: one per order line with ordered, done and pending quantities, due date and overdue days.
 */
export function ordersOutstanding(book, kind, asOf) {
  const orders = book.all('SELECT * FROM vouchers WHERE type = ? AND cancelled = 0 AND date <= ? ORDER BY date, id', [kind, asOf]);
  const rows = [];
  for (const o of orders) {
    const left = book.pendingOn(o.id);
    const party = o.party_id ? book.ledger(o.party_id) : null;
    const seen = new Map();
    for (const l of book.voucherOrderLines(o.id)) {
      const before = seen.get(l.item_id) || 0;
      const pending = Math.max(0, Math.min(l.qty, (left.get(l.item_id) || 0) - before));
      seen.set(l.item_id, before + pending);
      if (!pending) continue;
      const it = book.stockItem(l.item_id);
      const late = l.due && l.due < asOf ? Math.round((new Date(`${asOf}T00:00`) - new Date(`${l.due}T00:00`)) / 86400000) : 0;
      rows.push({ orderId: o.id, no: book.voucherNo(o), date: o.date, party: party?.name || '', partyId: o.party_id, ref: o.ref_no,
        itemId: it.id, item: it.name, unit: book.unit(it.unit_id).symbol, ordered: l.qty, done: l.qty - pending, pending,
        rate: l.rate, value: Math.round((pending * l.rate) / 1000), due: l.due, late });
    }
  }
  return { kind, asOf, rows, value: rows.reduce((s, r) => s + r.value, 0) };
}

/**
 * Tally's Godown Summary: for each godown, the items with stock in it on a date (quantity, rate, value).
 * Stock moves from the start of the books; a godown's value is its own items' value there.
 */
export function godownSummary(book, asOf) {
  const from = book.company().books_from;
  return book.godowns().map((g) => {
    const s = stockSummary(book, from, asOf, { godownId: g.id });
    const items = s.groups.flatMap((gr) => gr.items)
      .filter((r) => r.closing.qty !== 0)
      .map((r) => ({ id: r.id, name: r.name, alias: r.alias, unit: r.unit, decimals: r.decimals, qty: r.closing.qty, value: r.closing.value, rate: r.rate, negative: r.negative }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { id: g.id, name: g.name, system: !!g.system, items, count: items.length, value: items.reduce((t, r) => t + r.value, 0) };
  });
}

// ---------- Hit: what one voucher changed, and where ----------
const PL_GROUPS = ['Sales Accounts', 'Purchase Accounts', 'Direct Expenses', 'Indirect Expenses', 'Direct Incomes', 'Indirect Incomes'];
/** the reports a ledger's balance shows up in */
function reportsOf(book, ledgerId) {
  const out = [book.ledgerIn(ledgerId, ...PL_GROUPS) ? 'Profit & Loss' : 'Balance Sheet'];
  if (book.ledgerIn(ledgerId, 'Sundry Debtors', 'Sundry Creditors')) out.push('Outstandings');
  if (book.ledgerIn(ledgerId, 'Duties & Taxes')) out.push('VAT');
  if (book.ledgerIn(ledgerId, 'Cash-in-Hand', 'Bank Accounts')) out.push('Cash / Bank Book');
  return out;
}
/**
 * For one voucher: every ledger it posted to with its balance just before and just after this voucher,
 * and every stock item it moved with quantity and value before and after. Balances are signed (Dr +, Cr −).
 */
export function voucherHits(book, voucherId) {
  const v = book.get('SELECT * FROM vouchers WHERE id = ?', [voucherId]);
  if (!v) return null;
  const ents = book.all('SELECT ledger_id, SUM(amount) AS amount FROM entries WHERE voucher_id = ? GROUP BY ledger_id ORDER BY MIN(line)', [voucherId]);
  const ledgers = ents.map((e) => {
    const l = book.ledger(e.ledger_id);
    // everything up to and including this voucher (same day: vouchers entered before it)
    const upto = book.get(
      `SELECT COALESCE(SUM(x.amount), 0) AS s FROM entries x JOIN vouchers w ON w.id = x.voucher_id
       WHERE x.ledger_id = ? AND w.cancelled = 0 AND (w.date < ? OR (w.date = ? AND w.id <= ?))`, [e.ledger_id, v.date, v.date, v.id]).s;
    const after = l.opening + upto;
    const change = v.cancelled ? 0 : e.amount;
    return { id: l.id, name: l.name, group: book.group(l.group_id)?.name || '', reports: reportsOf(book, l.id), before: after - change, change, after };
  });
  const itemIds = book.all('SELECT DISTINCT item_id FROM stock_moves WHERE voucher_id = ?', [voucherId]).map((r) => r.item_id);
  const items = itemIds.map((id) => {
    const h = book.itemHistory(id, { to: v.date });
    const mine = h.rows.filter((r) => r.voucher_id === voucherId);
    const last = mine[mine.length - 1];
    const qty = mine.reduce((s, r) => s + r.qty, 0), value = mine.reduce((s, r) => s + r.value, 0);
    const it = h.item;
    const unit = book.unit(it.unit_id).symbol;
    if (!last) return { id, name: it.name, alias: it.alias, unit, qtyBefore: null, qty: 0, qtyAfter: null, valueBefore: null, value: 0, valueAfter: null, note: 'moved with its note' };
    return { id, name: it.name, alias: it.alias, unit, qtyBefore: last.balQty - qty, qty, qtyAfter: last.balQty, valueBefore: last.balValue - value, value, valueAfter: last.balValue };
  });
  return { voucher: v, no: book.voucherNo(v), typeLabel: book.vtypeOf(v).name, ledgers, items };
}

/** short list of what each voucher touched, for the Day Book's Hit column (no balances: quick for a long list) */
export function hitSummary(book, voucherIds) {
  if (!voucherIds.length) return new Map();
  const marks = voucherIds.map(() => '?').join(',');
  const out = new Map(voucherIds.map((id) => [id, { ledgers: [], items: [] }]));
  for (const e of book.all(`SELECT e.voucher_id, l.name, SUM(e.amount) AS amount FROM entries e JOIN ledgers l ON l.id = e.ledger_id WHERE e.voucher_id IN (${marks}) GROUP BY e.voucher_id, e.ledger_id ORDER BY MIN(e.line)`, voucherIds)) {
    out.get(e.voucher_id).ledgers.push({ name: e.name, amount: e.amount });
  }
  for (const m of book.all(`SELECT m.voucher_id, i.name, i.alias, SUM(m.qty) AS qty FROM stock_moves m JOIN stock_items i ON i.id = m.item_id WHERE m.voucher_id IN (${marks}) AND m.tracked = 0 GROUP BY m.voucher_id, m.item_id`, voucherIds)) {
    out.get(m.voucher_id).items.push({ name: m.alias || m.name, qty: m.qty });
  }
  return out;
}
