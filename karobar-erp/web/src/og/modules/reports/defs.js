// Report catalogue in Zoho's categories. Each report: run(state, range) → { cols, rows, chart?, note?, total? }
// or { na } when the demo has no data behind it. Columns: [label, key, type]; types: text, money, num, pct, date, days.
import { allPdc, pdcOf } from '@shared/store/calc.js'
import { docTotals, lineNet, partnerMap, itemMap, aging, customerBalance, supplierBalance, landed, totalStock, journal, trialBalance, ACCOUNT_TYPE, accType, isGross, settle, stockValue, returnValue, isClaim } from '@shared/store/calc.js'
import { sum, daysBetween, todayISO, addDays, fmtDate } from '@shared/lib/format.js'
import { TOWNS } from '@shared/store/seed.js'
import { godownList } from '@shared/store/stock.js'
import { bsMonthKey, bsMonthLabel, bsISO } from '@shared/lib/bs.js'
import { userName } from '@shared/store/calc.js'

export const CATEGORIES = [
  ['business_overview', 'Business Overview'], ['sales', 'Sales'], ['inventory', 'Inventory'], ['inventory_valuation', 'Inventory Valuation'],
  ['retail', 'Retail'], ['beat', 'Beat Management'], ['receivables', 'Receivables'], ['acquisition', 'Acquisition Insights'],
  ['signups', 'Signups & Activations'], ['subscriptions', 'Subscriptions'], ['revenue', 'Revenue'], ['retention', 'Retention'],
  ['mrr', 'MRR & ARR'], ['churn', 'Churn'], ['churn_insights', 'Churn Insights'], ['payments_received', 'Payments Received'],
  ['payables', 'Payables'], ['purchases', 'Purchases and Expenses'], ['taxes', 'Taxes'], ['banking', 'Banking'],
  ['projects', 'Projects and Timesheet'], ['accounting', 'Accounting'], ['budgets', 'Budgets'], ['currency', 'Currency'],
  ['activity', 'Activity'], ['automation', 'Automation'], ['payroll', 'Payroll Overview'], ['statutory', 'Statutory Reports'],
  ['employee', 'Employee/Contractor Reports'], ['deductions', 'Deduction Reports'],
  ['taxes_forms', 'Taxes and Forms'], ['loans', 'Loan Reports'], ['payroll_journal', 'Payroll Journal'], ['expense_claims', 'Expense Claims'],
  ['expense_reports', 'Expense Reports'], ['reimbursements', 'Reimbursements'], ['trips', 'Trips'], ['expense_budgets', 'Employee Expense Budgets'],
  ['corporate_cards', 'Corporate Cards'], ['purchase_requests', 'Purchase Requests'],
]

// ---------- helpers ----------
const inR = (d, r) => d && d >= r.from && d <= r.to
const sales = (s, r) => s.docs.filter(d => d.kind === 'INV' && d.opening == null && inR(d.date, r))
const salesLines = (s, r) => { const I = itemMap(s), v = s.company.vat; return sales(s, r).flatMap(d => d.lines.map(l => ({ d, l, it: I[l.itemId], qty: l.qty, gross: l.qty * l.price, net: lineNet(l), tax: lineNet(l) * v, cogs: l.qty * (I[l.itemId]?.cost || 0) }))) }
const group = (arr, key, agg) => { const m = new Map(); arr.forEach(x => { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x) }); return [...m].map(([k, xs]) => ({ key: k, ...agg(xs, k) })) }
let S = null
const sm = id => userName(S, id) || 'Counter'
const custs = s => s.partners.filter(p => p.type === 'C')
const openSO = s => s.docs.filter(d => d.kind === 'SO' && d.step != null)
const BK = ['0-30', '31-60', '61-90', '90+']
const bucket = a => a <= 30 ? '0-30' : a <= 60 ? '31-60' : a <= 90 ? '61-90' : '90+'
const byDesc = k => (a, b) => b[k] - a[k]
const na = reason => Object.assign(() => ({ na: reason }), { isNA: true })
const NO_SUBS = na('Subscription metrics apply to businesses that bill recurring plans. A parts distributor sells one-off invoices, so there is nothing to measure here.')
const NO_PAYROLL = na('Payroll lives in HajiriKhata. Link it to the ERP and these reports read its salary data.')
const NO_TDS = na('Nepal TDS (withholding under the Income Tax Act): needs TDS recorded on payments and salaries — not tracked yet.')
const NO_EXP = na('No employee expense claims module in the demo.')

function jl(s, r) { // journal lines in range
  return journal(s).filter(j => !r || inR(j.date, r)).flatMap(j => j.lines.filter(l => l[1] || l[2]).map(([acc, dr, cr]) => ({ j, acc, dr, cr, type: accType(acc, s) })))
}
function pnl(s, r) {
  const L = jl(s, r), inc = sum(L.filter(x => x.type === 'Income'), x => x.cr - x.dr)
  const g = x => isGross(s, x.acc), cogs = sum(L.filter(x => x.type === 'Expense' && g(x)), x => x.dr - x.cr), opexL = L.filter(x => x.type === 'Expense' && !g(x))
  const opex = sum(opexL, x => x.dr - x.cr), byAcc = {}
  opexL.forEach(x => { byAcc[x.acc] = (byAcc[x.acc] || 0) + x.dr - x.cr })
  return { inc, cogs, exp: cogs, gp: inc - cogs, opex, net: inc - cogs - opex, byAcc, disc: r ? sum(salesLines(s, r), x => x.gross - x.net) : 0 }
}
function balances(s) { // as of today, signed natural balance per account
  return trialBalance(s).map(a => { const t = accType(a.name, s), nat = ['Asset', 'Expense'].includes(t) ? a.dr - a.cr : a.cr - a.dr; return { name: a.name, type: t, bal: nat } })
}

// ---------- report definitions ----------
const R = []
const add = (cat, name, run, tags = {}) => R.push({ id: cat + ':' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), cat, name, run: Object.assign((s, r) => { S = s; return run(s, r) }, { isNA: run.isNA }), ...tags })

// Business Overview
const plReport = (s, r) => {
  const p = pnl(s, r)
  return { cols: [['Account', 'acc'], ['Amount', 'amt', 'money']], rows: [
    { acc: 'Operating income — sales less returns', amt: p.inc }, { acc: 'Less: cost of goods sold', amt: -p.cogs },
    { acc: 'Gross profit', amt: p.gp, strong: true },
    ...Object.entries(p.byAcc).sort((a, b) => b[1] - a[1]).map(([a, v]) => ({ acc: '  ' + a.replace('Expense — ', '').replace('Loss on purchase returns', 'Loss on purchase returns'), amt: -v })),
    { acc: 'Total operating expenses', amt: -p.opex, strong: true },
    { acc: 'Net profit', amt: p.net, strong: true }, { acc: 'Memo: discounts given (already netted from sales)', amt: p.disc },
  ], note: `Gross margin ${(p.gp / p.inc * 100 || 0).toFixed(1)}%, net margin ${(p.net / p.inc * 100 || 0).toFixed(1)}%. Salaries come in once HajiriKhata is linked.`, chart: null }
}
add('business_overview', 'Profit and Loss', plReport)
add('business_overview', 'Horizontal Profit and Loss', (s, r) => {
  const p = pnl(s, r)
  return { cols: [['Particulars (Dr)', 'a'], ['Amount', 'x', 'money'], ['Particulars (Cr)', 'b'], ['Amount', 'y', 'money']], rows: [
    { a: 'Cost of goods sold', x: p.cogs, b: 'Sales less returns', y: p.inc }, { a: 'Operating expenses', x: p.opex, b: '', y: null }, { a: 'Net profit c/o', x: p.net, b: '', y: null },
    { a: 'Total', x: p.inc, b: 'Total', y: p.inc, strong: true }], note: 'Two-sided layout: debits on the left, credits on the right.' }
})
add('business_overview', 'Cash Flow Statement', (s, r) => {
  const ps = s.payments.filter(p => inR(p.date, r)), P = partnerMap(s)
  const rows = [
    { item: 'Cash received from customers', amt: sum(ps.filter(p => p.kind === 'in'), p => p.amount) },
    { item: 'Cash paid to vendors (incl. LC)', amt: -sum(ps.filter(p => p.kind === 'out'), p => p.amount) },
  ]
  rows.push({ item: 'Net cash from operating activities', amt: rows[0].amt + rows[1].amt, strong: true })
  ;['Cash', 'Bank', 'Cheque', 'Fonepay', 'LC'].forEach(m => { const v = sum(ps.filter(p => p.mode === m), p => p.kind === 'in' ? p.amount : -p.amount); if (v) rows.push({ item: '  of which ' + m, amt: v }) })
  return { cols: [['Activity', 'item'], ['Amount', 'amt', 'money']], rows, note: 'Direct method. No investing or financing entries exist in the demo data.' }
})
const bsRows = s => {
  const B = balances(s), p = pnl(s, null), rows = []
  ;[['Asset', 'Assets'], ['Liability', 'Liabilities'], ['Equity', 'Equity']].forEach(([t, h]) => {
    const xs = B.filter(b => b.type === t)
    rows.push({ acc: h, amt: null, strong: true })
    xs.forEach(b => rows.push({ acc: '  ' + b.name, amt: b.bal }))
    if (t === 'Equity') rows.push({ acc: '  Profit to date', amt: p.net })
    rows.push({ acc: 'Total ' + h.toLowerCase(), amt: sum(xs, b => b.bal) + (t === 'Equity' ? p.net : 0), strong: true })
  })
  return rows
}
add('business_overview', 'Balance Sheet', s => ({ cols: [['Account', 'acc'], ['As of today', 'amt', 'money']], rows: bsRows(s), note: 'Assets = liabilities + equity. Ignores the date range — a balance sheet is a point in time.' }))
add('business_overview', 'Horizontal Balance Sheet', s => {
  const B = balances(s), p = pnl(s, null), L = [...B.filter(b => b.type === 'Liability'), ...B.filter(b => b.type === 'Equity'), { name: 'Profit to date', bal: p.net }], A = B.filter(b => b.type === 'Asset')
  const n = Math.max(L.length, A.length), rows = Array.from({ length: n }, (_, i) => ({ a: L[i]?.name || '', x: L[i]?.bal ?? null, b: A[i]?.name || '', y: A[i]?.bal ?? null }))
  rows.push({ a: 'Total', x: sum(L, b => b.bal), b: 'Total', y: sum(A, b => b.bal), strong: true })
  return { cols: [['Liabilities & equity', 'a'], ['Amount', 'x', 'money'], ['Assets', 'b'], ['Amount', 'y', 'money']], rows }
})
add('business_overview', 'Business Performance Ratios', (s, r) => {
  const days = Math.max(1, daysBetween(r.from, r.to) + 1), p = pnl(s, r), recv = sum(custs(s), c => customerBalance(s, c.id))
  const B = balances(s), ca = sum(B.filter(b => b.type === 'Asset'), b => b.bal), cl = sum(B.filter(b => b.type === 'Liability'), b => b.bal)
  const over = custs(s).filter(c => c.creditLimit > 0 && customerBalance(s, c.id) > c.creditLimit).length
  return { cols: [['Ratio', 'k'], ['Value', 'v'], ['What it means', 'm']], rows: [
    { k: 'Gross margin', v: (p.gp / p.inc * 100 || 0).toFixed(1) + '%', m: 'Profit kept from each rupee of sales' },
    { k: 'Debtor days (DSO)', v: (recv / (p.inc * 1.13 / days) || 0).toFixed(0) + ' days', m: 'How long customers take to pay, on average' },
    { k: 'Stock days', v: (stockValue(s) / (p.cogs / days) || 0).toFixed(0) + ' days', m: 'How long current stock lasts at this selling rate' },
    { k: 'Current ratio', v: (ca / cl || 0).toFixed(2), m: 'Current assets ÷ current liabilities; under 1 is tight' },
    { k: 'Customers over credit limit', v: over + ' of ' + custs(s).length, m: 'Should be zero if approvals are enforced' },
  ], tiles: true }
})
add('business_overview', 'Cash Flow Forecasting', s => {
  const t = todayISO(), weeks = [0, 1, 2, 3, 4].map(w => ({ wk: w === 4 ? 'Later / overdue' : `Week ${w + 1} · ${fmtDate(addDays(t, w * 7))}`, inn: 0, out: 0 }))
  const wk = d => { const n = Math.floor(daysBetween(t, d) / 7); return n < 0 || n > 3 ? 4 : n }
  custs(s).forEach(c => settle(s, c.id).filter(x => x.open > 0.5).forEach(x => { weeks[wk(addDays(x.d.date, c.terms || 45))].inn += x.open }))
  s.imports.filter(i => i.stage !== 'Received' && ['Opened', 'Amended'].includes(i.lc.status)).forEach(i => { weeks[wk(i.eta || i.lc.expiry)].out += i.lc.amountInr * s.company.inrRate })
  return { cols: [['Period', 'wk'], ['Expected in (dues by credit terms)', 'inn', 'money'], ['Expected out (LC payments)', 'out', 'money'], ['Net', 'net', 'money']], rows: weeks.map(w => ({ ...w, net: w.inn - w.out })), total: true }
})
add('business_overview', 'Movement of Equity', s => {
  const B = balances(s), eq = B.find(b => b.name === 'Opening Balance Equity')?.bal || 0, p = pnl(s, null)
  return { cols: [['Item', 'k'], ['Amount', 'v', 'money']], rows: [{ k: 'Opening equity (balances + stock)', v: eq }, { k: 'Add: profit to date', v: p.net }, { k: 'Less: drawings / dividends (none recorded)', v: 0 }, { k: 'Closing equity', v: eq + p.net, strong: true }] }
})

// Sales
add('sales', 'Sales by Customer', (s, r) => { const P = partnerMap(s); return { cols: [['Customer', 'key'], ['Town', 'town'], ['Invoices', 'n', 'num'], ['Sales (ex-VAT)', 'v', 'money'], ['With VAT', 't', 'money']], rows: group(sales(s, r), d => P[d.partnerId]?.name, (xs) => ({ town: P[xs[0].partnerId]?.town, n: xs.length, v: sum(xs, d => docTotals(d).sub), t: sum(xs, d => docTotals(d).total) })).sort(byDesc('v')), total: true, chart: ['key', 'v'] } })
add('sales', 'Sales by Item', (s, r) => ({ cols: [['Part', 'key'], ['Name', 'name'], ['Qty', 'q', 'num'], ['Sales', 'v', 'money'], ['Avg price', 'avg', 'money']], rows: group(salesLines(s, r), x => x.it.code, xs => ({ name: xs[0].it.name, q: sum(xs, x => x.qty), v: sum(xs, x => x.net), avg: sum(xs, x => x.net) / sum(xs, x => x.qty) })).sort(byDesc('v')), total: true, chart: ['key', 'v'] }))
add('sales', 'Sales by Coupon', na('No coupons — B2B parts sales use line discounts. See "Profit By Item" for discount impact.'))
add('sales', 'Sales Details by Coupon', na('No coupons in this business.'))
add('sales', 'Order Fulfillment By Item', (s, r) => {
  const so = s.docs.filter(d => d.kind === 'SO' && inR(d.date, r) && d.status !== 'Rejected'), I = itemMap(s)
  return { cols: [['Part', 'key'], ['Ordered', 'o', 'num'], ['Invoiced', 'f', 'num'], ['Pending', 'p', 'num'], ['Fill rate', 'rate', 'pct']], rows: group(so.flatMap(d => d.lines.map(l => ({ d, l }))), x => I[x.l.itemId].code, xs => { const o = sum(xs, x => x.l.qty), f = sum(xs.filter(x => x.d.status === 'Invoiced'), x => x.l.qty); return { o, f, p: o - f, rate: f / o * 100 } }).sort(byDesc('p')), total: true }
})
add('sales', 'Sales Return History', (s, r) => { const P = partnerMap(s), I = itemMap(s); return { cols: [['Credit note', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Against', 'inv'], ['Parts', 'p'], ['Back to stock', 'back', 'num'], ['Credit', 'v', 'money']], rows: s.docs.filter(d => d.kind === 'SR' && inR(d.date, r)).map(d => ({ no: d.no, date: d.date, c: P[d.partnerId]?.name, inv: s.docs.find(x => x.id === d.baseId)?.no, p: d.lines.map(l => l.qty + ' × ' + I[l.itemId]?.code).join(', '), back: sum(d.lines.filter(l => l.restock), l => l.qty), v: docTotals(d).total })), total: true } })
add('sales', 'Sales by Category', (s, r) => ({ cols: [['Category', 'key'], ['Qty', 'q', 'num'], ['Sales', 'v', 'money'], ['Gross margin', 'gm', 'pct']], rows: group(salesLines(s, r), x => x.it.cat, xs => ({ q: sum(xs, x => x.qty), v: sum(xs, x => x.net), gm: (1 - sum(xs, x => x.cogs) / sum(xs, x => x.net)) * 100 })).sort(byDesc('v')), total: true, chart: ['key', 'v'] }))
add('sales', 'Sales by Salesperson', (s, r) => ({ cols: [['Salesperson', 'key'], ['Invoices', 'n', 'num'], ['Customers', 'c', 'num'], ['Sales', 'v', 'money'], ['Avg discount', 'disc', 'pct']], rows: group(sales(s, r), d => sm(d.salesmanId), xs => { const ls = xs.flatMap(d => d.lines); return { n: xs.length, c: new Set(xs.map(d => d.partnerId)).size, v: sum(xs, d => docTotals(d).sub), disc: sum(ls, l => l.qty * l.price - lineNet(l)) / sum(ls, l => l.qty * l.price) * 100 } }).sort(byDesc('v')), total: true, chart: ['key', 'v'] }))
add('sales', 'Sales Summary', (s, r) => ({ cols: [['Date', 'key', 'date'], ['Invoices', 'n', 'num'], ['Taxable', 'v', 'money'], ['VAT', 't', 'money'], ['Total', 'g', 'money']], rows: group(sales(s, r), d => d.date, xs => ({ n: xs.length, v: sum(xs, d => docTotals(d).sub), t: sum(xs, d => docTotals(d).tax), g: sum(xs, d => docTotals(d).total) })).sort((a, b) => b.key.localeCompare(a.key)), total: true }))
add('sales', 'Profit By Item', (s, r) => ({ cols: [['Part', 'key'], ['Brand', 'b'], ['Qty', 'q', 'num'], ['Sales', 'v', 'money'], ['Cost', 'c', 'money'], ['Profit', 'p', 'money'], ['Margin', 'm', 'pct']], rows: group(salesLines(s, r), x => x.it.code, xs => { const v = sum(xs, x => x.net), c = sum(xs, x => x.cogs); return { b: xs[0].it.brand, q: sum(xs, x => x.qty), v, c, p: v - c, m: (v - c) / v * 100 } }).sort(byDesc('p')), total: true, chart: ['key', 'p'] }))
add('sales', 'Sales Channel Integrations Sync Summary', na('No online sales channels connected. The planned B2B ordering app would appear here.'))

// Inventory
const committed = s => { const m = {}; openSO(s).forEach(d => d.lines.forEach(l => { m[l.itemId] = (m[l.itemId] || 0) + l.qty })); return m }
const inbound = s => { const m = {}; s.imports.filter(i => i.stage !== 'Received').forEach(i => i.lines.forEach(l => { m[l.itemId] = (m[l.itemId] || 0) + l.qty })); return m }
add('inventory', 'Inventory Summary', s => { const C = committed(s), N = inbound(s); return { cols: [['Part', 'code'], ['Name', 'name'], ...godownList(s).map(g => [g.id, g.id, 'num']), ['On hand', 'h', 'num'], ['Committed', 'c', 'num'], ['Available', 'a', 'num'], ['Inbound', 'in', 'num'], ['Reorder at', 'ro', 'num']], rows: s.items.map(i => ({ code: i.code, name: i.name, ...Object.fromEntries(godownList(s).map(g => [g.id, i.stock[g.id] || 0])), h: totalStock(i), c: C[i.id] || 0, a: totalStock(i) - (C[i.id] || 0), in: N[i.id] || 0, ro: i.reorder, warn: totalStock(i) - (C[i.id] || 0) <= i.reorder })), total: true } })
add('inventory', 'Committed Stock Details', s => { const P = partnerMap(s), I = itemMap(s); return { cols: [['Order', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Status', 'st'], ['Part', 'p'], ['Qty', 'q', 'num'], ['In godown', 'have', 'num']], rows: openSO(s).flatMap(d => d.lines.map(l => ({ no: d.no, date: d.date, c: P[d.partnerId]?.name, st: d.status, p: I[l.itemId].code, q: l.qty, have: I[l.itemId].stock[d.godown] || 0, warn: (I[l.itemId].stock[d.godown] || 0) < l.qty }))), total: true, note: 'Stock promised to approved-but-not-invoiced orders. Red = not enough in that godown.' } })
add('inventory', 'Inventory Aging Summary', s => {
  const t = todayISO()
  return { cols: [['Part', 'code'], ['On hand', 'h', 'num'], ['Last received', 'last', 'date'], ['Age', 'age', 'days'], ...BK.map(b => [b + ' days', b, 'money'])], rows: s.items.map(i => {
    const last = s.moves.filter(m => m.itemId === i.id && m.qty > 0).map(m => m.date).sort().pop(), age = last ? daysBetween(last, t) : 999, v = totalStock(i) * i.cost
    return { code: i.code, h: totalStock(i), last, age, ...Object.fromEntries(BK.map(b => [b, bucket(age) === b ? v : 0])) }
  }).sort(byDesc('age')), total: true, note: 'Ages each part by its last inward date — a simplification of lot-wise aging.' }
})
add('inventory', 'Stock Summary', (s, r) => ({ cols: [['Part', 'code'], ['Opening', 'o', 'num'], ['In', 'i', 'num'], ['Out', 'x', 'num'], ['Closing', 'c', 'num']], rows: s.items.map(it => { const ms = s.moves.filter(m => m.itemId === it.id), o = sum(ms.filter(m => m.date < r.from), m => m.qty), i = sum(ms.filter(m => inR(m.date, r) && m.qty > 0 && !m.ref.startsWith('TRF')), m => m.qty), x = -sum(ms.filter(m => inR(m.date, r) && m.qty < 0 && !m.ref.startsWith('TRF')), m => m.qty); return { code: it.code, o, i, x, c: o + i - x } }), total: true }))
add('inventory', 'Inventory Adjustment Summary', s => { const ts = s.moves.filter(m => m.ref.startsWith('TRF')); return ts.length ? { cols: [['Date', 'date', 'date'], ['Reference', 'ref'], ['Godown', 'g'], ['Qty', 'q', 'num']], rows: ts.map(m => ({ date: m.date, ref: m.ref, g: m.godown, q: m.qty })) } : { na: 'No adjustments yet. Godown transfers you make in Inventory show up here.' } })
add('inventory', 'Inventory Adjustment Details', s => { const I = itemMap(s), ts = s.moves.filter(m => m.ref.startsWith('TRF')); return ts.length ? { cols: [['Date', 'date', 'date'], ['Part', 'p'], ['Reference', 'ref'], ['Godown', 'g'], ['Qty', 'q', 'num'], ['Value', 'v', 'money']], rows: ts.map(m => ({ date: m.date, p: I[m.itemId].code, ref: m.ref, g: m.godown, q: m.qty, v: m.qty * I[m.itemId].cost })) } : { na: 'No adjustments yet.' } })
add('inventory', 'Packing History', (s, r) => { const P = partnerMap(s); return { cols: [['Order', 'no'], ['Customer', 'c'], ['Godown', 'g'], ['Packed by', 'by'], ['Packed at', 'at'], ['Lines', 'n', 'num']], rows: s.docs.filter(d => d.kind === 'SO').flatMap(d => d.approvals.filter(a => a.action === 'Picked' && inR(a.at.slice(0, 10), r)).map(a => ({ no: d.no, c: P[d.partnerId]?.name, g: d.godown, by: a.by, at: a.at, n: d.lines.length }))) } })
add('inventory', 'Shipment Details', (s, r) => { const P = partnerMap(s); return { cols: [['Invoice', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Town', 'town'], ['From', 'g'], ['Pieces', 'q', 'num']], rows: sales(s, r).map(d => ({ no: d.no, date: d.date, c: P[d.partnerId]?.name, town: P[d.partnerId]?.town, g: d.godown, q: sum(d.lines, l => l.qty) })).sort((a, b) => b.date.localeCompare(a.date)), total: true, note: 'Own-vehicle delivery; one shipment per invoice.' } })
add('inventory', 'Shipment By Item', (s, r) => ({ cols: [['Part', 'key'], ['Shipments', 'n', 'num'], ['Pieces', 'q', 'num'], ...godownList(s).map(g => ['From ' + g.id, g.id, 'num'])], rows: group(salesLines(s, r), x => x.it.code, xs => ({ n: new Set(xs.map(x => x.d.id)).size, q: sum(xs, x => x.qty), ...Object.fromEntries(godownList(s).map(g => [g.id, sum(xs.filter(x => x.d.godown === g.id), x => x.qty)])) })).sort(byDesc('q')), total: true }))
add('inventory', 'Inventory Turnover By Quantity', (s, r) => { const days = daysBetween(r.from, r.to) + 1; return { cols: [['Part', 'code'], ['Sold', 'q', 'num'], ['On hand', 'h', 'num'], ['Turnover (annualised)', 't'], ['Days of stock', 'd', 'days']], rows: s.items.map(i => { const q = sum(salesLines(s, r).filter(x => x.it.id === i.id), x => x.qty), h = totalStock(i); return { code: i.code, q, h, t: h ? (q / h * 365 / days).toFixed(1) + '×' : '—', d: q ? Math.round(h / (q / days)) : 999 } }).sort(byDesc('d')), note: 'High days of stock = slow movers tying up cash.' } })

// Inventory Valuation
add('inventory_valuation', 'Inventory Valuation Summary', s => ({ cols: [['Part', 'code'], ['Brand', 'b'], ['Qty', 'q', 'num'], ['Unit cost', 'c', 'money'], ['Value', 'v', 'money'], ['Share', 'sh', 'pct']], rows: s.items.map(i => ({ code: i.code, b: i.brand, q: totalStock(i), c: i.cost, v: totalStock(i) * i.cost, sh: totalStock(i) * i.cost / stockValue(s) * 100 })).sort(byDesc('v')), total: true, chart: ['code', 'v'] }))
add('inventory_valuation', 'FIFO Cost Lot Tracking', na('This ERP values stock at weighted-average landed cost (re-averaged on every import receipt). FIFO lots would need lot numbers on each GRN.'))
add('inventory_valuation', 'ABC classification', (s, r) => {
  const rows = group(salesLines(s, r), x => x.it.code, xs => ({ name: xs[0].it.name, v: sum(xs, x => x.net) })).sort(byDesc('v')), tot = sum(rows, x => x.v)
  let run = 0; rows.forEach(x => { run += x.v; x.cum = run / tot * 100; x.cls = x.cum <= 70 ? 'A' : x.cum <= 90 ? 'B' : 'C' })
  return { cols: [['Part', 'key'], ['Name', 'name'], ['Sales', 'v', 'money'], ['Cumulative', 'cum', 'pct'], ['Class', 'cls']], rows, note: 'A = top 70% of sales value (count these weekly), B = next 20%, C = the rest.' }
})
add('inventory_valuation', 'Inventory Turnover By Amount', (s, r) => { const days = daysBetween(r.from, r.to) + 1; return { cols: [['Brand', 'key'], ['COGS in period', 'c', 'money'], ['Stock value', 'v', 'money'], ['Turnover (annualised)', 't']], rows: group(s.items, i => i.brand, xs => { const v = sum(xs, i => totalStock(i) * i.cost), c = sum(salesLines(s, r).filter(x => x.it.brand === xs[0].brand), x => x.cogs); return { c, v, t: v ? (c / v * 365 / days).toFixed(1) + '×' : '—' } }).sort(byDesc('v')), total: true } })
add('inventory_valuation', 'Weighted Average Cost (Moving Average) Summary', s => ({ cols: [['Part', 'code'], ['Vendor rate ₹', 'inr', 'num'], ['At ₹1 = Rs ' + s.company.inrRate, 'base', 'money'], ['Avg landed cost', 'c', 'money'], ['Load %', 'load', 'pct'], ['Dealer price', 'p', 'money']], rows: s.items.filter(i => i.inr > 0).map(i => ({ code: i.code, inr: i.inr, base: i.inr * s.company.inrRate, c: i.cost, load: (i.cost / (i.inr * s.company.inrRate) - 1) * 100, p: i.price })) }))

// Retail
;['Sales by Register', 'Retail - Sales Summary', 'Conflict Invoice'].forEach(n => add('retail', n, na('No retail counter / POS — all sales go through sales orders.')))

// Beat Management (= routes)
add('beat', 'Customer Beat Frequency', s => { const P = partnerMap(s); return { cols: [['Customer', 'c'], ['Town', 't'], ['Route', 'r'], ['Planned / week', 'pw', 'num'], ['Visits recorded', 'v', 'num'], ['Last visit', 'last', 'date']], rows: s.routes.flatMap(rt => rt.stops.map(id => { const vs = s.visits.filter(x => x.partnerId === id); return { c: P[id]?.name, t: P[id]?.town, r: rt.name, pw: rt.days.length, v: vs.length, last: vs.map(x => x.date).sort().pop() } })) } })
add('beat', 'Beat Execution', (s, r) => ({ cols: [['Salesperson', 'sm'], ['Route', 'r'], ['Stops planned', 'p', 'num'], ['Visited', 'v', 'num'], ['Completion', 'c', 'pct'], ['Avg minutes / stop', 'm', 'num'], ['Orders', 'o', 'num']], rows: s.routes.map(rt => { const vs = s.visits.filter(x => x.salesmanId === rt.salesmanId && inR(x.date, r)), done = vs.filter(x => x.out), mins = sum(done, x => { const [a, b] = x.in.split(':').map(Number), [c, d] = x.out.split(':').map(Number); return c * 60 + d - a * 60 - b }); return { sm: sm(rt.salesmanId), r: rt.name, p: rt.stops.length, v: new Set(vs.map(x => x.partnerId)).size, c: new Set(vs.map(x => x.partnerId)).size / rt.stops.length * 100, m: done.length ? Math.round(mins / done.length) : 0, o: s.docs.filter(d => d.kind === 'SO' && d.salesmanId === rt.salesmanId && inR(d.date, r)).length } }), note: 'Demo has check-ins for today only.' }))

// Receivables
add('receivables', 'AR Aging Summary', s => ({ cols: [['Customer', 'c'], ...BK.map(b => [b + ' days', b, 'money']), ['Total', 't', 'money']], rows: custs(s).map(c => { const a = aging(s, c.id); return { c: c.name, ...a, t: sum(Object.values(a)), warn: a['90+'] > 0 } }).filter(x => x.t > 0.5).sort(byDesc('t')), total: true }))
add('receivables', 'AR Aging Details', s => { const t = todayISO(); return { cols: [['Invoice', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Due', 'due', 'date'], ['Age', 'age', 'days'], ['Bucket', 'b'], ['Open amount', 'open', 'money']], rows: custs(s).flatMap(c => settle(s, c.id).filter(x => x.open > 0.5).map(x => ({ no: x.d.no, date: x.d.date, c: c.name, due: addDays(x.d.date, c.terms || 45), age: daysBetween(x.d.date, t), b: bucket(daysBetween(x.d.date, t)), open: x.open, warn: daysBetween(x.d.date, t) > (c.terms || 45) }))).sort(byDesc('age')), total: true } })
add('receivables', 'PDC Register', s => { const P = partnerMap(s), t = todayISO(); return { cols: [['Cheque date', 'cd', 'date'], ['Customer', 'c'], ['Cheque no.', 'no'], ['Bank', 'bank'], ['Received', 'rd', 'date'], ['Receipt', 'rc'], ['Collected by', 'sm'], ['Status', 'st'], ['Days to cheque date', 'days', 'days'], ['Amount', 'a', 'money']],
  rows: allPdc(s).map(p => { const d = p.cheque.date ? daysBetween(t, p.cheque.date) : null; return { cd: p.cheque.date, c: P[p.partnerId]?.name, no: p.cheque.no || '', bank: p.cheque.bank || '', rd: p.date, rc: p.no, sm: p.salesmanId ? sm(p.salesmanId) : 'Office', st: p.cheque.status || 'In hand', days: d, a: p.amount, warn: d != null && d <= 0 && (p.cheque.status || 'In hand') === 'In hand' } }), total: true,
  note: 'Cheques not cleared yet. They are not counted as paid: outstanding, overdue bills and the credit limit leave them out until they clear. Red: the cheque date has come and it is still not deposited.' } })
add('receivables', 'PDC by Customer', s => ({ cols: [['Customer', 'c'], ['Outstanding', 'o', 'money'], ['PDC', 'p', 'money'], ['Cheques', 'n', 'num'], ['Left after PDC clears', 'l', 'money']],
  rows: custs(s).map(c => { const x = pdcOf(s, c.id), o = customerBalance(s, c.id); return { c: c.name, o, p: x.total, n: x.list.length, l: o - x.total } }).filter(r => r.p > 0).sort(byDesc('p')), total: true }))
add('receivables', 'Invoice Details', (s, r) => { const P = partnerMap(s); return { cols: [['Invoice', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Salesperson', 'sm'], ['Taxable', 'v', 'money'], ['VAT', 't', 'money'], ['Total', 'g', 'money'], ['Status', 'st']], rows: s.docs.filter(d => d.kind === 'INV' && inR(d.date, r)).map(d => { const paid = settle(s, d.partnerId).find(x => x.d.id === d.id); return { no: d.no, date: d.date, c: P[d.partnerId]?.name, sm: sm(d.salesmanId), v: docTotals(d).sub, t: docTotals(d).tax, g: docTotals(d).total, st: paid?.paidOn ? 'Paid' : paid?.open < paid?.amt ? 'Part paid' : 'Unpaid' } }).sort((a, b) => b.date.localeCompare(a.date)), total: true } })
add('receivables', 'Sales Order Details', (s, r) => { const P = partnerMap(s); return { cols: [['Order', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Status', 'st'], ['Amount', 'v', 'money'], ['Steps done', 'a', 'num']], rows: s.docs.filter(d => d.kind === 'SO' && inR(d.date, r)).map(d => ({ no: d.no, date: d.date, c: P[d.partnerId]?.name, st: d.status, v: docTotals(d).total, a: d.approvals.length })).sort((a, b) => b.date.localeCompare(a.date)), total: true } })
add('receivables', 'Delivery Challan Details', (s, r) => { const P = partnerMap(s); return { cols: [['Challan', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Godown', 'g'], ['Vehicle', 'veh'], ['Value', 'v', 'money'], ['Invoiced', 'inv']], rows: s.docs.filter(d => d.kind === 'DC' && inR(d.date, r)).map(d => ({ no: d.no, date: d.date, c: P[d.partnerId]?.name, g: d.godown, veh: d.vehicle || '—', v: docTotals(d).total, inv: d.status === 'Invoiced' ? 'Yes' : 'Not yet', warn: d.status !== 'Invoiced' })), total: true, note: 'Goods sent on challan. In Nepal a challan must be followed by a VAT invoice — rows in red are not billed yet.' } })
add('receivables', 'Quote Details', (s, r) => { const P = partnerMap(s); return { cols: [['Quote', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Status', 'st'], ['Amount', 'v', 'money']], rows: s.docs.filter(d => d.kind === 'QT' && inR(d.date, r)).map(d => ({ no: d.no, date: d.date, c: P[d.partnerId]?.name, st: d.status, v: docTotals(d).total })), total: true } })
add('receivables', 'Quote Item Details', (s, r) => { const I = itemMap(s); return { cols: [['Quote', 'no'], ['Part', 'p'], ['Qty', 'q', 'num'], ['Rate', 'rate', 'money'], ['Disc %', 'd', 'num'], ['Net', 'n', 'money']], rows: s.docs.filter(d => d.kind === 'QT' && inR(d.date, r)).flatMap(d => d.lines.map(l => ({ no: d.no, p: I[l.itemId].code, q: l.qty, rate: l.price, d: l.disc, n: lineNet(l) }))), total: true } })
add('receivables', 'Customer Balance Summary', s => ({ cols: [['Customer', 'c'], ['Town', 't'], ['Invoiced', 'i', 'money'], ['Received', 'r', 'money'], ['Balance', 'b', 'money'], ['Credit limit', 'l', 'money']], rows: custs(s).map(c => { const i = sum(s.docs.filter(d => d.kind === 'INV' && d.partnerId === c.id), d => docTotals(d).total), r = sum(s.payments.filter(p => p.kind === 'in' && p.partnerId === c.id), p => p.amount); return { c: c.name, t: c.town, i, r, b: i - r, l: c.creditLimit || null, warn: c.creditLimit > 0 && i - r > c.creditLimit } }).sort(byDesc('b')), total: true, chart: ['c', 'b'] }))
add('receivables', 'Receivable Summary', s => ({ cols: [['Salesperson', 'key'], ['Customers', 'n', 'num'], ['Outstanding', 'b', 'money'], ['Over 60 days', 'o', 'money']], rows: group(custs(s), c => sm(c.salesmanId), xs => ({ n: xs.length, b: sum(xs, c => customerBalance(s, c.id)), o: sum(xs, c => { const a = aging(s, c.id); return a['61-90'] + a['90+'] }) })), total: true }))
add('receivables', 'Receivable Details', s => ({ cols: [['Customer', 'c'], ['Invoice', 'no'], ['Date', 'date', 'date'], ['Amount', 'a', 'money'], ['Open', 'o', 'money']], rows: custs(s).flatMap(c => settle(s, c.id).filter(x => x.open > 0.5).map(x => ({ c: c.name, no: x.d.no, date: x.d.date, a: x.amt, o: x.open }))), total: true }))

// SaaS categories — kept for parity with Zoho, but nothing to measure
;[['acquisition', ['Active Trials', 'Inactive Trials', 'Trial to Live Conversions', 'Average Sales Cycle Length', 'Lost Opportunities']],
  ['signups', ['Signups', 'Activations', 'Activations By Country']],
  ['subscriptions', ['Active Subscriptions', 'Net Customers', 'Subscription Details', 'Subscription Line Item Details', 'Upgrades', 'Downgrades', 'Summary', 'ARPU', 'LTV', 'Active Subscriptions by Product', 'Active Subscriptions by Country']],
  ['retention', ['Revenue Retention Cohort', 'Revenue Retention Rate', 'Renewal Summary', 'Renewal Failures', 'Subscription Retention Rate']],
  ['mrr', ['MRR', 'ARR', 'MRR Quick Ratio']],
  ['churn', ['Under Risk', 'Non Renewing Profiles', 'Churned After Retries', 'Churned Subscriptions', 'Subscription Expiry']],
  ['churn_insights', ['Net Cancellations', 'Churn Rate', 'Cancellations by Country', 'Cancellations by Product', 'Revenue Churn']],
].forEach(([c, ns]) => ns.forEach(n => add(c, n, NO_SUBS, { saas: true })))
add('revenue', 'Net Revenue', (s, r) => ({ cols: [['Month', 'key'], ['Gross sales', 'g', 'money'], ['Discounts', 'd', 'money'], ['Net revenue', 'n', 'money']], rows: group(salesLines(s, r), x => x.d.date.slice(0, 7), xs => ({ g: sum(xs, x => x.gross), d: sum(xs, x => x.gross - x.net), n: sum(xs, x => x.net) })).sort((a, b) => b.key.localeCompare(a.key)), total: true }))

// Payments Received
add('payments_received', 'Payments Received', (s, r) => { const P = partnerMap(s); return { cols: [['Receipt', 'no'], ['Date', 'date', 'date'], ['Customer', 'c'], ['Mode', 'm'], ['Reference', 'ref'], ['Amount', 'a', 'money']], rows: s.payments.filter(p => p.kind === 'in' && inR(p.date, r)).map(p => ({ no: p.no, date: p.date, c: P[p.partnerId]?.name, m: p.mode, ref: p.ref, a: p.amount })).sort((a, b) => b.date.localeCompare(a.date)), total: true } })
add('payments_received', 'Time to Get Paid', s => ({ cols: [['Customer', 'c'], ['Terms', 'terms', 'days'], ['Invoices paid', 'n', 'num'], ['Avg days to pay', 'avg', 'days'], ['Still open', 'open', 'num']], rows: custs(s).map(c => { const st = settle(s, c.id).filter(x => x.d.opening == null), paid = st.filter(x => x.paidOn); return { c: c.name, terms: c.terms, n: paid.length, avg: paid.length ? Math.round(sum(paid, x => daysBetween(x.d.date, x.paidOn)) / paid.length) : null, open: st.length - paid.length, warn: paid.length && sum(paid, x => daysBetween(x.d.date, x.paidOn)) / paid.length > c.terms } }).sort((a, b) => (b.avg || 0) - (a.avg || 0)), note: 'Receipts settle oldest invoices first (FIFO).' }))
;['Credit Note Details', 'Refund History', 'Payment Failures'].forEach(n => add('payments_received', n, na(n === 'Payment Failures' ? 'No online payment gateway — receipts are recorded after the money arrives.' : 'Credit notes and refunds are not built in the demo yet.')))

// Payables
const sups = s => s.partners.filter(p => p.type === 'S')
add('payables', 'Vendor Balance Summary', s => ({ cols: [['Vendor', 'n'], ['Bills (received imports)', 'b', 'money'], ['Paid', 'p', 'money'], ['Balance', 'bal', 'money']], rows: sups(s).map(x => { const p = sum(s.payments.filter(y => y.kind === 'out' && y.partnerId === x.id), y => y.amount), bal = supplierBalance(s, x.id); return { n: x.name, b: bal + p, p, bal } }).filter(x => x.b || x.p), total: true }))
const apOpen = s => s.imports.filter(i => i.stage === 'Received').map(i => ({ i, paid: sum(s.payments.filter(p => p.kind === 'out' && p.ref === i.lc.no), p => p.amount), amt: i.lc.amountInr * s.company.inrRate })).filter(x => x.amt - x.paid > 0.5)
add('payables', 'AP Aging Summary', s => { const P = partnerMap(s), t = todayISO(); return { cols: [['Vendor', 'key'], ...BK.map(b => [b + ' days', b, 'money']), ['Total', 'tot', 'money']], rows: group(apOpen(s), x => P[x.i.supplierId].name, xs => { const o = Object.fromEntries(BK.map(b => [b, 0])); xs.forEach(x => { o[bucket(daysBetween(x.i.receivedOn, t))] += x.amt - x.paid }); return { ...o, tot: sum(xs, x => x.amt - x.paid) } }), total: true } })
add('payables', 'AP Aging Details', s => { const P = partnerMap(s), t = todayISO(); return { cols: [['Import', 'no'], ['Vendor', 's'], ['Received', 'd', 'date'], ['Age', 'age', 'days'], ['Open', 'o', 'money']], rows: apOpen(s).map(x => ({ no: x.i.no, s: P[x.i.supplierId].name, d: x.i.receivedOn, age: daysBetween(x.i.receivedOn, t), o: x.amt - x.paid })), total: true } })
add('payables', 'Bill Details', (s, r) => { const P = partnerMap(s); return { cols: [['Import', 'no'], ['Vendor', 's'], ['Received', 'd', 'date'], ['Goods', 'g', 'money'], ['Clearing costs', 'c', 'money'], ['Input VAT', 'v', 'money'], ['Landed total', 't', 'money']], rows: s.imports.filter(i => i.stage === 'Received' && inR(i.receivedOn, r)).map(i => { const L = landed(s, i); return { no: i.no, s: P[i.supplierId].name, d: i.receivedOn, g: L.goods, c: L.capitalised, v: L.vatPaid, t: L.total } }), total: true } })
add('payables', 'Vendor Credit Details', s => { const P = partnerMap(s); return { cols: [['No.', 'no'], ['Type', 'type'], ['Vendor', 'v'], ['PO', 'po'], ['Date', 'd', 'date'], ['Pcs', 'pcs', 'num'], ['Value', 'val', 'money'], ['Status', 'st']], filterBy: 'type',
  rows: s.imports.flatMap(i => (i.returns || []).map(r => ({ no: r.no, type: isClaim(r) ? 'Shortage claim' : 'Purchase return', v: P[i.supplierId]?.name, po: i.no, d: r.date, pcs: sum(r.lines, l => l.qty), val: returnValue(s, i, r), st: r.status, warn: r.status === 'Claimed' && daysBetween(r.date, todayISO()) > 30 }))).sort((a, b) => b.d.localeCompare(a.d)), total: true,
  note: 'Purchase returns (goods sent back, stock out) and shortage claims (goods never received, no stock) are kept apart.' } })

// ---------- bill by bill (Tally's bill-wise details): open bills, advances and on-account money ----------
// In the cloud every invoice and purchase is a bill and every receipt, payment, credit note or claim is set against bills;
// without the cloud the board matches receipts to invoices oldest first.
function billRows(s) {
  const P = partnerMap(s), t = todayISO()
  if (s.cloudBills) return s.cloudBills.bills.map(b => ({ ...b, partner: P[b.partnerId]?.name || b.party }))
  return custs(s).flatMap(c => settle(s, c.id).filter(x => x.open > 0.5).map(x => ({ partnerId: c.id, partner: c.name, type: 'Customer', bill: x.d.no, date: x.d.date, due: addDays(x.d.date, c.terms ?? 45), original: x.amt, open: x.open, advance: false })))
    .concat(custs(s).map(c => ({ c, bal: customerBalance(s, c.id) })).filter(x => x.bal < -0.5).map(x => ({ partnerId: x.c.id, partner: x.c.name, type: 'Customer', bill: 'On Account', date: t, original: 0, open: x.bal, advance: true, onacc: true })))
}
add('receivables', 'Outstanding Bills (bill-wise)', s => {
  const t = todayISO()
  const rows = billRows(s).filter(b => !b.advance).map(b => { const od = b.due ? daysBetween(b.due, t) : 0; return { p: b.partner, type: b.type, bill: b.bill, date: b.date, due: b.due, od: od > 0 ? od : 0, amt: b.original, open: b.open, warn: od > 0 } })
    .sort((a, b) => a.p.localeCompare(b.p) || String(a.date).localeCompare(String(b.date)))
  return { cols: [['Party', 'p'], ['Type', 'type'], ['Bill', 'bill'], ['Bill date', 'date', 'date'], ['Due', 'due', 'date'], ['Overdue', 'od', 'days'], ['Bill amount', 'amt', 'money'], ['Pending', 'open', 'money']], rows, total: true, filterBy: 'type',
    note: s.cloudBills ? 'Every sale and purchase is a bill; receipts, payments, credit notes and claims are set against them. Due = bill date + the party\'s credit days. Red rows are past due.' : 'Receipts are matched to invoices oldest first. Due = invoice date + the customer\'s payment terms.' }
})
add('receivables', 'Advances & On Account (not set against a bill)', s => {
  const t = todayISO(), list = billRows(s).filter(b => b.advance).map(b => ({ p: b.partner, type: b.type, ref: b.onacc ? 'On Account' : b.bill, date: b.date, age: daysBetween(b.date, t), amt: -b.open }))
  const oa = (s.cloudBills?.onAccount || []).map(o => ({ p: partnerMap(s)[o.partnerId]?.name || o.party, type: o.type, ref: 'On Account', date: o.lastDate, age: daysBetween(o.lastDate, t), amt: o.amount }))
  const rows = [...list, ...oa].filter(x => x.amt > 0.5).map(x => ({ ...x, warn: x.age > 60 })).sort((a, b) => b.amt - a.amt)
  return { cols: [['Party', 'p'], ['Type', 'type'], ['Advance / reference', 'ref'], ['Last date', 'date', 'date'], ['Age', 'age', 'days'], ['Not adjusted', 'amt', 'money']], rows, total: true, filterBy: 'type',
    note: 'Money received from a customer (or paid to a vendor) that is not set against any bill yet: a named advance, or a receipt left On Account. Set it against a bill from Customers → bills, so the bill-wise outstanding is right.' }
})
// ordered vs received, per import and part: what is short, what is claimed from the vendor, what is not claimed yet
add('payables', 'Short Supply Report', s => {
  const P = partnerMap(s), I = itemMap(s)
  const rows = s.imports.filter(i => i.entry).flatMap(i => i.lines.map(l => {
    const got = i.entry.received?.[l.itemId] ?? l.qty, short = Math.max(0, l.qty - got)
    const claimed = sum((i.returns || []).flatMap(r => r.lines).filter(x => x.itemId === l.itemId && x.reason === 'Short received'), x => x.qty)
    const rate = l.inrRate * (+i.inrRate || s.company.inrRate)
    return { po: i.no, v: P[i.supplierId]?.name, d: i.entry.date, part: I[l.itemId]?.code, name: I[l.itemId]?.name, ord: l.qty, got, short, claimed, un: Math.max(0, short - claimed), unv: Math.max(0, short - claimed) * rate, warn: short - claimed > 0 }
  })).filter(x => x.short > 0).sort((a, b) => b.unv - a.unv)
  return { cols: [['PO', 'po'], ['Vendor', 'v'], ['Received on', 'd', 'date'], ['Part no.', 'part'], ['Description', 'name'], ['Ordered', 'ord', 'num'], ['Received', 'got', 'num'], ['Short', 'short', 'num'], ['Claimed', 'claimed', 'num'], ['Not claimed', 'un', 'num'], ['Not claimed (Rs)', 'unv', 'money']], rows, total: true, filterBy: 'v',
    note: 'Ordered is the purchase order quantity; received is what the purchase entry took into stock. Red rows still have short parts not claimed from the vendor — raise a shortage claim in step 8 of the purchase order.' }
})
add('payables', 'Payments Made', (s, r) => { const P = partnerMap(s); return { cols: [['Voucher', 'no'], ['Date', 'date', 'date'], ['Vendor', 's'], ['Mode', 'm'], ['Reference', 'ref'], ['Amount', 'a', 'money']], rows: s.payments.filter(p => p.kind === 'out' && inR(p.date, r)).map(p => ({ no: p.no, date: p.date, s: P[p.partnerId]?.name, m: p.mode, ref: p.ref, a: p.amount })), total: true } })
add('payables', 'Refund History', na('No vendor refunds recorded.'))
add('payables', 'Purchase Order Details', (s, r) => { const P = partnerMap(s); return { cols: [['Import', 'no'], ['Date', 'date', 'date'], ['Vendor', 's'], ['Stage', 'st'], ['LC', 'lc'], ['₹ value', 'inr', 'num'], ['NPR value', 'npr', 'money']], rows: s.imports.filter(i => inR(i.date, r)).map(i => ({ no: i.no, date: i.date, s: P[i.supplierId].name, st: i.stage, lc: i.lc.status, inr: i.lc.amountInr, npr: i.lc.amountInr * s.company.inrRate })), total: true } })
add('payables', 'Purchase Orders by Vendor', (s, r) => { const P = partnerMap(s); return { cols: [['Vendor', 'key'], ['Orders', 'n', 'num'], ['Open', 'o', 'num'], ['NPR value', 'v', 'money']], rows: group(s.imports.filter(i => inR(i.date, r)), i => P[i.supplierId].name, xs => ({ n: xs.length, o: xs.filter(i => i.stage !== 'Received').length, v: sum(xs, i => i.lc.amountInr * s.company.inrRate) })).sort(byDesc('v')), total: true, chart: ['key', 'v'] } })
add('payables', 'Purchase Order By Item', (s, r) => { const I = itemMap(s); return { cols: [['Part', 'key'], ['Ordered', 'q', 'num'], ['Received', 'rc', 'num'], ['In pipeline', 'p', 'num'], ['NPR value', 'v', 'money']], rows: group(s.imports.filter(i => inR(i.date, r)).flatMap(i => i.lines.map(l => ({ i, l }))), x => I[x.l.itemId].code, xs => ({ q: sum(xs, x => x.l.qty), rc: sum(xs.filter(x => x.i.stage === 'Received'), x => x.l.qty), p: sum(xs.filter(x => x.i.stage !== 'Received'), x => x.l.qty), v: sum(xs, x => x.l.qty * x.l.inrRate * s.company.inrRate) })).sort(byDesc('v')), total: true } })
add('payables', 'Payable Summary', s => ({ cols: [['Type', 'k'], ['Amount', 'v', 'money']], rows: [{ k: 'Owed to vendors (received goods)', v: sum(sups(s), x => supplierBalance(s, x.id)) }, { k: 'Open LCs (goods not yet received)', v: sum(s.imports.filter(i => i.stage !== 'Received' && ['Opened', 'Amended'].includes(i.lc.status)), i => i.lc.amountInr * s.company.inrRate) }, { k: 'TR / import loans outstanding', v: sum(s.imports.filter(i => i.lc.loanAmt && i.lc.status !== 'Retired'), i => i.lc.loanAmt) }] }))
;['Purchase Return Summary', 'Purchase Return Details'].forEach(n => add('payables', n, na('Purchase returns to Indian vendors are not built in the demo.')))
add('payables', 'Payable Details', s => { const P = partnerMap(s); return { cols: [['Vendor', 's'], ['Import', 'no'], ['Received', 'd', 'date'], ['Amount', 'a', 'money'], ['Paid', 'p', 'money'], ['Open', 'o', 'money']], rows: s.imports.filter(i => i.stage === 'Received').map(i => { const a = i.lc.amountInr * s.company.inrRate, p = sum(s.payments.filter(x => x.kind === 'out' && x.ref === i.lc.no), x => x.amount); return { s: P[i.supplierId].name, no: i.no, d: i.receivedOn, a, p, o: a - p } }), total: true } })

// Purchases and Expenses
const grnLines = (s, r) => { const I = itemMap(s); return s.imports.filter(i => i.stage === 'Received' && inR(i.receivedOn, r)).flatMap(i => landed(s, i).rows.map(x => ({ i, x, it: I[x.itemId] }))) }
add('purchases', 'Purchases by Vendor', (s, r) => { const P = partnerMap(s); return { cols: [['Vendor', 'key'], ['Receipts', 'n', 'num'], ['Landed value', 'v', 'money']], rows: group(grnLines(s, r), y => P[y.i.supplierId].name, xs => ({ n: new Set(xs.map(y => y.i.id)).size, v: sum(xs, y => y.x.value + y.x.share) })).sort(byDesc('v')), total: true } })
add('purchases', 'Purchases by Item', (s, r) => ({ cols: [['Part', 'key'], ['Qty', 'q', 'num'], ['Landed value', 'v', 'money'], ['Landed / pc', 'u', 'money']], rows: group(grnLines(s, r), y => y.it.code, xs => ({ q: sum(xs, y => y.x.qty), v: sum(xs, y => y.x.value + y.x.share), u: sum(xs, y => y.x.value + y.x.share) / sum(xs, y => y.x.qty) })).sort(byDesc('v')), total: true }))
add('purchases', 'Purchases by Category', (s, r) => ({ cols: [['Category', 'key'], ['Qty', 'q', 'num'], ['Landed value', 'v', 'money']], rows: group(grnLines(s, r), y => y.it.cat, xs => ({ q: sum(xs, y => y.x.qty), v: sum(xs, y => y.x.value + y.x.share) })), total: true }))
add('purchases', 'Receives History', (s, r) => { const P = partnerMap(s); return { cols: [['GRN', 'no'], ['Date', 'd', 'date'], ['Vendor', 's'], ['Godown', 'g'], ['Border', 'b'], ['Pieces', 'q', 'num']], rows: s.imports.filter(i => i.stage === 'Received' && inR(i.receivedOn, r)).map(i => ({ no: 'GRN ' + i.no, d: i.receivedOn, s: P[i.supplierId].name, g: i.godown, b: i.border, q: sum(i.lines, l => l.qty) })) } })
add('purchases', 'Receives History By Item', (s, r) => ({ cols: [['Part', 'p'], ['GRN', 'no'], ['Date', 'd', 'date'], ['Qty', 'q', 'num'], ['Landed / pc', 'u', 'money']], rows: grnLines(s, r).map(y => ({ p: y.it.code, no: y.i.no, d: y.i.receivedOn, q: y.x.qty, u: y.x.unit })) }))
const expLines = (s, r) => (s.expenses || []).filter(e => inR(e.date, r))
add('purchases', 'Expense Details', (s, r) => ({ cols: [['No.', 'no'], ['Date', 'date', 'date'], ['Category', 'c'], ['Paid to', 'to'], ['Paid by', 'm'], ['Amount', 'a', 'money'], ['VAT', 'v', 'money'], ['Total', 't', 'money']], rows: expLines(s, r).map(e => ({ no: e.no, date: e.date, c: e.category, to: e.paidTo, m: e.mode, a: e.amount, v: e.vat || 0, t: e.amount + (e.vat || 0) })).sort((a, b) => b.date.localeCompare(a.date)), total: true, note: 'Running costs. Import clearing costs are on each purchase order\'s landing cost sheet.' }))
add('purchases', 'Expenses by Category', (s, r) => ({ cols: [['Category', 'key'], ['Entries', 'n', 'num'], ['Amount (ex-VAT)', 'v', 'money']], rows: group(expLines(s, r), e => e.category, xs => ({ n: xs.length, v: sum(xs, e => e.amount) })).sort(byDesc('v')), total: true }))
;['Expenses by Customer', 'Expenses by Project', 'Expenses by Employee', 'Billable Expense Details'].forEach(n => add('purchases', n, na('No expenses are billed to customers, projects or employees in this business.')))

// Taxes
// Nepal VAT: IRD purchase book and sales book (VAT Rule 25, format in force from FY 2078/79), by BS month
const bsKey = d => bsMonthKey(d) || d.slice(0, 7)
const invVat = (s, d) => { const I = itemMap(s), v = s.company.vat; let taxable = 0, exempt = 0, tax = 0
  d.lines.forEach(l => { const r = l.vat != null ? l.vat : v, n = lineNet(l); if (r > 0) { taxable += n; tax += n * r } else exempt += n })
  const k = (docTotals(d, v).sub - taxable - exempt) // invoice-level discount or charges beyond the lines go with taxable
  return { taxable: taxable + k, exempt, tax, total: taxable + k + exempt + tax, goods: d.lines.map(l => I[l.itemId]?.name).filter(Boolean).join(', '), qty: sum(d.lines, l => l.qty) } }
const salesBook = (s, r) => { const P = partnerMap(s)
  return sales(s, r).map(d => ({ d, p: P[d.partnerId], ...invVat(s, d) })).sort((a, b) => a.d.date.localeCompare(b.d.date) || a.d.no.localeCompare(b.d.no)) }
const purchaseBook = (s, r) => { const P = partnerMap(s), I = itemMap(s), rows = []
  s.imports.filter(i => i.stage === 'Received' && inR(i.receivedOn, r)).forEach(i => { const L = landed(s, i), vat = L.vatPaid, e = i.entry || {}
    rows.push({ date: i.pp?.date || i.receivedOn, no: i.pp?.no || e.billNo || i.no, name: P[i.supplierId]?.name, pan: P[i.supplierId]?.pan || '', goods: i.lines.map(l => I[l.itemId]?.name).filter(Boolean).join(', '), qty: sum(i.lines, l => e.received ? +e.received[l.itemId] || 0 : l.qty),
      exempt: 0, tp: 0, tpt: 0, ti: vat ? vat / s.company.vat : 0, tit: vat, cap: 0, capt: 0, total: (vat ? vat / s.company.vat : L.goods) + vat, kind: 'Import' }) })
  ;(s.expenses || []).filter(e => inR(e.date, r) && +e.vat > 0).forEach(e => { const v = s.partners.find(p => p.type !== 'C' && p.name === e.paidTo)
    rows.push({ date: e.date, no: e.ref || e.no, name: e.paidTo, pan: v?.pan || '', goods: e.category, qty: null, exempt: 0, tp: +e.amount, tpt: +e.vat, ti: 0, tit: 0, cap: 0, capt: 0, total: +e.amount + +e.vat, kind: 'Local' }) })
  return rows.sort((a, b) => a.date.localeCompare(b.date)) }

add('taxes', 'VAT Summary (Nepal)', (s, r) => { const m = {}
  const at = k => (m[k] = m[k] || { v: 0, x: 0, o: 0, i: 0 })
  salesBook(s, r).forEach(x => { const k = bsKey(x.d.date); at(k).v += x.taxable; at(k).x += x.exempt; at(k).o += x.tax })
  purchaseBook(s, r).forEach(x => { at(bsKey(x.date)).i += x.tit + x.tpt + x.capt })
  return { cols: [['Month (BS)', 'm'], ['Taxable sales', 'v', 'money'], ['Exempt sales', 'x', 'money'], ['Output VAT', 'o', 'money'], ['Input VAT', 'i', 'money'], ['Net payable', 'n', 'money']],
    rows: Object.entries(m).sort((a, b) => b[0].localeCompare(a[0])).map(([k, x]) => ({ m: /^\d{4}-\d{2}$/.test(k) && +k.slice(0, 4) > 2050 ? bsMonthLabel(k) : k, ...x, n: x.o - x.i })), total: true,
    note: 'Grouped by Bikram Sambat month, as the VAT return is filed (by the 25th of the next month). Input VAT = customs VAT on imports + VAT on expense bills. Net payable below zero is carried forward as a credit.' } }, { added: true })
add('taxes', 'Sales Book (बिक्री खाता)', (s, r) => ({
  cols: [['Date (BS)', 'bs'], ['Invoice no.', 'no'], ['Buyer', 'b'], ['Buyer PAN', 'pan'], ['Goods', 'g'], ['Qty', 'q', 'num'], ['Total invoice', 'tot', 'money'], ['Exempt sales', 'ex', 'money'], ['Taxable value', 'tv', 'money'], ['VAT', 'tax', 'money'], ['Export value', 'exp', 'money']],
  rows: salesBook(s, r).map(x => ({ bs: bsISO(x.d.date), no: x.d.no, b: x.p?.name, pan: x.p?.pan || '—', g: x.goods, q: x.qty, tot: x.total, ex: x.exempt, tv: x.taxable, tax: x.tax, exp: 0 })), total: true,
  note: 'IRD sales book columns (VAT Rule 25, from FY 2078/79). Export columns (country, pragyapan no. and date) stay empty: no exports are recorded. Header for filing: company name, PAN ' + (s.company.pan || '') + ', tax period (BS month).' }), { added: true })
add('taxes', 'Purchase Book (खरिद खाता)', (s, r) => ({
  cols: [['Date (BS)', 'bs'], ['Invoice / pragyapan no.', 'no'], ['Vendor', 'name'], ['Vendor PAN', 'pan'], ['Goods / service', 'goods'], ['Qty', 'qty', 'num'], ['Total purchase', 'total', 'money'], ['Exempt', 'exempt', 'money'], ['Taxable purchase', 'tp', 'money'], ['VAT', 'tpt', 'money'], ['Taxable import', 'ti', 'money'], ['Import VAT', 'tit', 'money'], ['Capital', 'cap', 'money'], ['Capital VAT', 'capt', 'money']],
  rows: purchaseBook(s, r).map(x => ({ ...x, bs: bsISO(x.date), pan: x.pan || (x.kind === 'Import' ? 'Foreign' : '—') })), total: true,
  note: 'IRD purchase book columns. Imports: the taxable value is the customs VAT ÷ 13% (the value customs charged VAT on) and the number and date come from the pragyapan on the custom sheet (step 5), or the vendor bill if none is entered. Local purchases are expense bills with VAT. Capital purchases are not tracked separately yet.' }), { added: true })
add('taxes', 'Party PAN Report', (s, r) => { const P = partnerMap(s), m = {}
  const at = (id, name, pan, kind) => (m[id] = m[id] || { name, pan, kind, sales: 0, buys: 0, n: 0 })
  salesBook(s, r).forEach(x => { const o = at(x.d.partnerId, x.p?.name, x.p?.pan, 'Customer'); o.sales += x.taxable + x.exempt; o.n++ })
  purchaseBook(s, r).forEach(x => { const v = s.partners.find(p => p.name === x.name); const o = at(v?.id || x.name, x.name, x.pan, x.kind === 'Import' ? 'Vendor (foreign)' : 'Vendor'); o.buys += x.total - x.tit - x.tpt - x.capt; o.n++ })
  const rows = Object.values(m).map(o => ({ ...o, pan: o.pan || (o.kind === 'Vendor (foreign)' ? 'Foreign' : 'Missing'), t: o.sales + o.buys, big: o.sales + o.buys >= 100000 ? 'Yes' : '' })).sort((a, b) => b.t - a.t)
  return { cols: [['Party', 'name'], ['Type', 'kind'], ['PAN', 'pan'], ['Bills', 'n', 'num'], ['Sales (ex-VAT)', 'sales', 'money'], ['Purchases (ex-VAT)', 'buys', 'money'], ['Total', 't', 'money'], ['Rs 1 lakh or more', 'big']], rows, total: true, filterBy: 'kind',
    note: `${rows.filter(x => x.pan === 'Missing').length} part${rows.filter(x => x.pan === 'Missing').length === 1 ? 'y has' : 'ies have'} no PAN — fill it in on the customer or vendor. Parties at Rs 1 lakh or more are flagged because IRD asks for party-wise details of larger transactions; check the current threshold with your auditor.` } }, { added: true })
add('taxes', 'Sales Register by Month (BS)', (s, r) => { const m = {}
  salesBook(s, r).forEach(x => { const k = bsKey(x.d.date), o = (m[k] = m[k] || { n: 0, tv: 0, ex: 0, tax: 0, tot: 0, cust: new Set() }); o.n++; o.tv += x.taxable; o.ex += x.exempt; o.tax += x.tax; o.tot += x.total; o.cust.add(x.d.partnerId) })
  return { cols: [['Month (BS)', 'm'], ['Invoices', 'n', 'num'], ['Customers', 'c', 'num'], ['Taxable', 'tv', 'money'], ['Exempt', 'ex', 'money'], ['VAT', 'tax', 'money'], ['Total', 'tot', 'money']],
    rows: Object.entries(m).sort((a, b) => b[0].localeCompare(a[0])).map(([k, o]) => ({ m: +k.slice(0, 4) > 2050 ? bsMonthLabel(k) : k, n: o.n, c: o.cust.size, tv: o.tv, ex: o.ex, tax: o.tax, tot: o.tot })), total: true } }, { added: true })
;['TDS Summary', 'TDS Receivable Summary'].forEach(n => add('taxes', n, NO_TDS))

// Banking
add('banking', 'Reconciliation Status', na('Bank statements are not imported in the demo. Receipts by bank are listed under Payments Received.'))

// Projects and Timesheet
;['Timesheet Details', 'Timesheet Profitability Summary', 'Project Summary', 'Project Details', 'Projects Cost Summary', 'Projects Revenue Summary', 'Projects Performance Summary'].forEach(n => add('projects', n, na('Project and timesheet billing is for service businesses; a parts distributor has no projects.')))

// Accounting
const accRows = L => L.map(x => ({ date: x.j.date, ref: x.j.ref, text: x.j.text, acc: x.acc, dr: x.dr || null, cr: x.cr || null }))
const jCols = [['Date', 'date', 'date'], ['Voucher', 'ref'], ['Narration', 'text'], ['Account', 'acc'], ['Debit', 'dr', 'money'], ['Credit', 'cr', 'money']]
add('accounting', 'Account Transactions', (s, r) => ({ cols: jCols, rows: accRows(jl(s, r)), total: true, filterBy: 'acc' }))
add('accounting', 'Account Type Summary', (s, r) => ({ cols: [['Type', 'key'], ['Debit', 'dr', 'money'], ['Credit', 'cr', 'money'], ['Net', 'n', 'money']], rows: group(jl(s, r), x => x.type, xs => ({ dr: sum(xs, x => x.dr), cr: sum(xs, x => x.cr), n: sum(xs, x => x.dr - x.cr) })), total: true }))
add('accounting', 'Account Type Transactions', (s, r) => ({ cols: [['Type', 'type'], ...jCols], rows: jl(s, r).map(x => ({ type: x.type, ...accRows([x])[0] })).sort((a, b) => a.type.localeCompare(b.type)), total: true, filterBy: 'type' }))
add('accounting', 'Day Book', (s, r) => ({ cols: jCols, rows: accRows(jl(s, r)), total: true }))
add('accounting', 'General Ledger', (s, r) => { const all = jl(s), names = [...new Set(all.map(x => x.acc))].sort(); return { cols: [['Account', 'a'], ['Opening', 'o', 'money'], ['Debit', 'dr', 'money'], ['Credit', 'cr', 'money'], ['Closing', 'c', 'money']], rows: names.map(a => { const xs = all.filter(x => x.acc === a), o = sum(xs.filter(x => x.j.date < r.from), x => x.dr - x.cr), ins = xs.filter(x => inR(x.j.date, r)), dr = sum(ins, x => x.dr), cr = sum(ins, x => x.cr); return { a, o, dr, cr, c: o + dr - cr } }), note: 'Balances shown as debit-positive.' } })
add('accounting', 'Detailed General Ledger', (s, r) => { const rows = []; const all = jl(s); [...new Set(all.map(x => x.acc))].sort().forEach(a => { let bal = sum(all.filter(x => x.acc === a && x.j.date < r.from), x => x.dr - x.cr); rows.push({ acc: a, text: 'Opening balance', bal, strong: true }); all.filter(x => x.acc === a && inR(x.j.date, r)).sort((p, q) => p.j.date.localeCompare(q.j.date)).forEach(x => { bal += x.dr - x.cr; rows.push({ acc: a, date: x.j.date, ref: x.j.ref, text: x.j.text, dr: x.dr || null, cr: x.cr || null, bal }) }) }); return { cols: [['Account', 'acc'], ['Date', 'date', 'date'], ['Voucher', 'ref'], ['Narration', 'text'], ['Debit', 'dr', 'money'], ['Credit', 'cr', 'money'], ['Balance', 'bal', 'money']], rows, filterBy: 'acc' } })
add('accounting', 'Journal Report', (s, r) => ({ cols: jCols, rows: accRows(jl(s, r).filter(x => !x.j.ref.startsWith('INV') && !x.j.ref.startsWith('RC'))), total: true, note: 'Non-sales vouchers: GRNs, payments, opening entries.' }))
add('accounting', 'Trial Balance', s => ({ cols: [['Ledger', 'name'], ['Type', 'type'], ['Debit', 'dr', 'money'], ['Credit', 'cr', 'money']], rows: trialBalance(s).map(a => ({ ...a, type: accType(a.name, s), dr: a.dr || null, cr: a.cr || null })), total: true }))

// Budgets, Currency
add('budgets', 'Budget Vs Actuals', na('No budgets set. A monthly sales target per salesman would be the first one worth adding.'))
add('currency', 'Realized Gain or Loss', (s, r) => { const P = partnerMap(s); const rows = s.payments.filter(p => p.kind === 'out' && inR(p.date, r)).map(p => { const i = s.imports.find(x => x.lc.no === p.ref), booked = i ? i.lc.amountInr * s.company.inrRate : p.amount; return { no: p.no, s: P[p.partnerId]?.name, booked, paid: p.amount, gl: booked - p.amount } }); return { cols: [['Payment', 'no'], ['Vendor', 's'], ['Booked at', 'booked', 'money'], ['Paid', 'paid', 'money'], ['Gain / (loss)', 'gl', 'money']], rows, total: true, note: 'INR is pegged at 1.6, so gains/losses only come from bank charges or rounding.' } })
add('currency', 'Unrealized Gain or Loss', na('INR–NPR is a fixed peg (1.6), so open LCs carry no exchange-rate risk to revalue.'))

// Activity
add('activity', 'Activity Logs & Audit Trail', s => s.log.length ? { cols: [['When', 'at'], ['Who', 'who'], ['What', 'text']], rows: s.log } : { na: 'Nothing logged yet — approvals, receipts, imports and transfers you make in the demo are recorded here.' })
;['System Mails', 'Portal Activities', 'Customer Reviews', 'API Usage'].forEach(n => add('activity', n, na('Not used in this setup (no email sending, customer portal or public API yet).')))
add('activity', 'Exception Report', s => { const P = partnerMap(s), rows = [
  ...s.docs.filter(d => d.kind === 'SO' && d.lines.some(l => l.disc > s.company.ownerDiscount) && !d.approvals.some(a => a.step === 'Owner') && d.status !== 'Rejected' && d.status !== 'Pending Owner' && d.status !== 'Pending Supervisor').map(d => ({ type: 'Discount over limit without owner OK', ref: d.no, who: P[d.partnerId]?.name })),
  ...custs(s).filter(c => c.creditLimit > 0 && customerBalance(s, c.id) > c.creditLimit).map(c => ({ type: 'Customer over credit limit', ref: c.name, who: 'Balance ' + Math.round(customerBalance(s, c.id)) })),
  ...s.items.filter(i => i.price <= i.cost).map(i => ({ type: 'Selling at or below cost', ref: i.code, who: '' })),
  ...s.imports.filter(i => i.stage !== 'Received' && i.lc.expiry && daysBetween(todayISO(), i.lc.expiry) < 15).map(i => ({ type: 'LC expiring within 15 days', ref: i.no, who: i.lc.no })),
]; return rows.length ? { cols: [['Exception', 'type'], ['Reference', 'ref'], ['Detail', 'who']], rows: rows.map(x => ({ ...x, warn: true })) } : { na: 'No exceptions right now.' } })
add('activity', 'Pending Inventory Valuations', s => { const P = partnerMap(s), rows = s.imports.filter(i => i.stage !== 'Received' && ['At customs', 'Cleared', 'Dispatched'].includes(i.stage) && !i.expenses.some(e => +e.amt)).map(i => ({ no: i.no, s: P[i.supplierId].name, st: i.stage, warn: true })); return rows.length ? { cols: [['Import', 'no'], ['Vendor', 's'], ['Stage', 'st']], rows, note: 'Shipments near arrival with no clearing costs entered — landed cost would be understated on receipt.' } : { na: 'All arriving shipments have clearing costs entered.' } })

// Automation
;['Scheduled Date Based Workflow Rules', 'Scheduled Time Based Workflow Actions', 'Workflow Execution Logs'].forEach(n => add('automation', n, na('No automation rules configured. The approval chain is built in rather than a configurable workflow.')))

// Payroll & HR (HajiriKhata) and Nepal statutory
;['Payroll Summary', 'Salary Register - Monthly', 'Employees Salary Statement', 'Employees Pay Summary', 'Payroll Liability Summary', 'Leave Encashment Summary', 'Loss Of Pay Summary', 'Variable Pay Earnings Report', 'Scheduled Earning Summary'].forEach(n => add('payroll', n, NO_PAYROLL, { hajiri: true }))
add('statutory', 'SSF / Provident Fund Summary', NO_PAYROLL, { hajiri: true })
;['Compensation Details', 'Reimbursement Claim Summary', 'Full and Final Settlement Report', 'Employees Salary Revisions', 'Salary Revision History', 'Salary Withhold Report'].forEach(n => add('employee', n, NO_PAYROLL, { hajiri: true }))
;['Benefits & Deductions Summary', 'Employee Deductions Summary', 'Employee Benefits Summary', 'Employee Donations Summary'].forEach(n => add('deductions', n, NO_PAYROLL, { hajiri: true }))
add('taxes_forms', 'TDS Deduction summary', NO_TDS)
;['Loan Outstanding Summary', 'Loan Summary Report'].forEach(n => add('loans', n, NO_PAYROLL, { hajiri: true }))
add('payroll_journal', 'Payroll Journal Summary', NO_PAYROLL, { hajiri: true })

// Expense management
;['Expense Details', 'Unsubmitted Expenses', 'Expenses by Category', 'Expenses by User', 'Mileage Expenses by User', 'Expense Policy Violations by User', 'Expenses by Department', 'Expenses by Attendee', 'Expenses by Customer', 'Expenses by Project', 'Expenses by Merchant', 'Expenses by Currency'].forEach(n => add('expense_claims', n, NO_EXP))
;['Expense Reports Details', 'Policy Violations', 'Report Approval Time'].forEach(n => add('expense_reports', n, NO_EXP))
;['Reimbursement details', 'Reimbursements by User', 'Awaiting Reimbursements by User', 'Online Reimbursements', 'Advances by User'].forEach(n => add('reimbursements', n, NO_EXP))
;['Trip Details', 'Trip Expense Summary', 'Trip Stage Summary', 'Trip Summary by Report Status', 'Time Taken for Booking', 'Booking Stage Time Summary'].forEach(n => add('trips', n, na('Business trips (e.g. customs runs, Automechanika) could live here; HajiriKhata already tracks tours.')))
;['Budget Vs Actuals', 'User Budget Vs Actuals'].forEach(n => add('expense_budgets', n, NO_EXP))
add('corporate_cards', 'Corporate Card Reconciliation', na('No company cards in use.'))
;['Purchase Requests Details', 'Purchase Request Item Details', 'Purchase Request Approval Time'].forEach(n => add('purchase_requests', n, na('Reorder requests are raised straight as import orders by the owner; a request → approval step isn\'t used yet.')))

export const REPORTS = R
