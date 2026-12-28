import { fmtDate } from '@shared/lib/format.js'
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const nice = l => /^\d{4}-\d{2}-\d{2}$/.test(l) ? fmtDate(l) : /^\d{4}-\d{2}$/.test(l) ? M[+l.slice(5) - 1] + ' ' + l.slice(0, 4) : l
// Which chart each report draws by default, and how its rows become chart data.
// spec: { type: bar|hbar|line|pie, x, y: [keys] | '__count', groupBy?: true, sumCols?: [keys], pick?: rows=>rows, asc?: true, top?: n, names?: {key: label} }
const BK = ['0-30', '31-60', '61-90', '90+']
const section = (start, end) => rows => { const a = rows.findIndex(r => r.acc === start), b = rows.findIndex(r => r.acc === end); return rows.slice(a + 1, b) }

export const SPECS = {
  'VAT Summary (Nepal)': { type: 'bar', x: 'm', y: ['o', 'i'], names: { o: 'Output VAT', i: 'Input VAT' }, asc: true },
  'Sales Register by Month (BS)': { type: 'bar', x: 'm', y: ['tv'], names: { tv: 'Taxable sales' }, asc: true },
  'Party PAN Report': { type: 'hbar', x: 'name', y: ['t'], top: 12 },
  'Sales Book (बिक्री खाता)': null, 'Purchase Book (खरिद खाता)': null,
  'Profit and Loss': { type: 'bar', x: 'acc', y: ['amt'], pick: rows => rows.filter(r => !r.acc.startsWith('Memo') && !r.acc.startsWith('Operating exp')) },
  'Horizontal Profit and Loss': { type: 'pie', x: 'a', y: ['x'], pick: rows => rows.filter(r => !r.strong) },
  'Cash Flow Statement': { type: 'bar', x: 'item', y: ['amt'] },
  'Balance Sheet': { type: 'pie', x: 'acc', y: ['amt'], pick: section('Assets', 'Total assets'), title: 'Where the assets are' },
  'Horizontal Balance Sheet': { type: 'pie', x: 'b', y: ['y'], pick: rows => rows.filter(r => !r.strong && r.b), title: 'Assets' },
  'Business Performance Ratios': null,
  'Cash Flow Forecasting': { type: 'bar', x: 'wk', y: ['inn', 'out', 'net'], names: { inn: 'Expected in', out: 'Expected out', net: 'Net' } },
  'Movement of Equity': { type: 'bar', x: 'k', y: ['v'] },
  'Sales by Customer': { type: 'hbar', x: 'key', y: ['v'], top: 12 },
  'Sales by Item': { type: 'hbar', x: 'key', y: ['v'], top: 12 },
  'Order Fulfillment By Item': { type: 'bar', x: 'key', y: ['o', 'f'], names: { o: 'Ordered', f: 'Invoiced' }, top: 12 },
  'Sales by Category': { type: 'pie', x: 'key', y: ['v'] },
  'Sales by Salesperson': { type: 'pie', x: 'key', y: ['v'] },
  'Sales Summary': { type: 'line', x: 'key', y: ['v'], asc: true, names: { v: 'Taxable sales' } },
  'Profit By Item': { type: 'hbar', x: 'key', y: ['p'], top: 12 },
  'Inventory Summary': { type: 'bar', x: 'code', y: ['DMK', 'BTM'], top: 12, sortBy: 'h', names: { DMK: 'Damak', BTM: 'Birtamode' } },
  'Committed Stock Details': { type: 'hbar', x: 'p', y: ['q'], groupBy: true },
  'Inventory Aging Summary': { type: 'pie', sumCols: BK, title: 'Stock value by age (days)' },
  'Stock Summary': { type: 'bar', x: 'code', y: ['i', 'x'], top: 12, names: { i: 'In', x: 'Out' }, sortBy: 'x' },
  'Inventory Adjustment Summary': { type: 'bar', x: 'g', y: ['q'], groupBy: true },
  'Inventory Adjustment Details': { type: 'hbar', x: 'p', y: ['v'], groupBy: true },
  'Packing History': { type: 'pie', x: 'by', y: '__count', groupBy: true, title: 'Orders packed by' },
  'Shipment Details': { type: 'line', x: 'date', y: ['q'], groupBy: true, asc: true, names: { q: 'Pieces shipped' } },
  'Shipment By Item': { type: 'bar', x: 'key', y: ['DMK', 'BTM'], top: 12, sortBy: 'q', names: { DMK: 'From Damak', BTM: 'From Birtamode' } },
  'Inventory Turnover By Quantity': { type: 'hbar', x: 'code', y: ['d'], top: 12, pick: rows => rows.filter(r => r.d < 999), names: { d: 'Days of stock' } },
  'Inventory Valuation Summary': { type: 'pie', x: 'b', y: ['v'], groupBy: true, title: 'Stock value by brand' },
  'ABC classification': { type: 'pie', x: 'cls', y: ['v'], groupBy: true, title: 'Sales value by class' },
  'Inventory Turnover By Amount': { type: 'bar', x: 'key', y: ['c', 'v'], names: { c: 'COGS in period', v: 'Stock value' } },
  'Weighted Average Cost (Moving Average) Summary': { type: 'hbar', x: 'code', y: ['load'], top: 15, names: { load: 'Load over ₹ price %' } },
  'Customer Beat Frequency': { type: 'bar', x: 'c', y: ['pw', 'v'], names: { pw: 'Planned / week', v: 'Visits' } },
  'Beat Execution': { type: 'bar', x: 'sm', y: ['p', 'v'], names: { p: 'Stops planned', v: 'Visited' } },
  'AR Aging Summary': { type: 'pie', sumCols: BK, title: 'Dues by age (days)' },
  'AR Aging Details': { type: 'pie', x: 'b', y: ['open'], groupBy: true, title: 'Open amount by age bucket' },
  'Invoice Details': { type: 'line', x: 'date', y: ['g'], groupBy: true, asc: true, names: { g: 'Invoiced' } },
  'Sales Order Details': { type: 'pie', x: 'st', y: ['v'], groupBy: true, title: 'Order value by status' },
  'Delivery Challan Details': { type: 'pie', x: 'inv', y: ['v'], groupBy: true, title: 'Challan value invoiced?' },
  'Sales Return History': { type: 'bar', x: 'no', y: ['v'] },
  'Quote Details': { type: 'pie', x: 'st', y: ['v'], groupBy: true },
  'Quote Item Details': { type: 'hbar', x: 'p', y: ['n'], groupBy: true },
  'Customer Balance Summary': { type: 'bar', x: 'c', y: ['b', 'l'], top: 10, names: { b: 'Balance', l: 'Credit limit' } },
  'Receivable Summary': { type: 'pie', x: 'key', y: ['b'] },
  'Receivable Details': { type: 'hbar', x: 'c', y: ['o'], groupBy: true, top: 12 },
  'Net Revenue': { type: 'line', x: 'key', y: ['g', 'n'], asc: true, names: { g: 'Gross', n: 'Net' } },
  'Payments Received': { type: 'line', x: 'date', y: ['a'], groupBy: true, asc: true, names: { a: 'Received' } },
  'Time to Get Paid': { type: 'bar', x: 'c', y: ['avg', 'terms'], top: 12, sortBy: 'avg', names: { avg: 'Avg days to pay', terms: 'Credit terms' } },
  'Vendor Balance Summary': { type: 'bar', x: 'n', y: ['b', 'p'], names: { b: 'Billed', p: 'Paid' } },
  'AP Aging Summary': { type: 'pie', sumCols: BK },
  'AP Aging Details': { type: 'hbar', x: 'no', y: ['o'] },
  'Bill Details': { type: 'bar', x: 'no', y: ['g', 'c'], names: { g: 'Goods', c: 'Clearing costs' } },
  'Payments Made': { type: 'bar', x: 'no', y: ['a'] },
  'Purchase Order Details': { type: 'pie', x: 'st', y: ['npr'], groupBy: true, title: 'Import value by stage' },
  'Purchase Orders by Vendor': { type: 'pie', x: 'key', y: ['v'] },
  'Purchase Order By Item': { type: 'bar', x: 'key', y: ['rc', 'p'], top: 12, names: { rc: 'Received', p: 'In pipeline' } },
  'Payable Summary': { type: 'pie', x: 'k', y: ['v'] },
  'Payable Details': { type: 'bar', x: 'no', y: ['a', 'p'], names: { a: 'Amount', p: 'Paid' } },
  'Purchases by Vendor': { type: 'pie', x: 'key', y: ['v'] },
  'Purchases by Item': { type: 'hbar', x: 'key', y: ['v'] },
  'Purchases by Category': { type: 'pie', x: 'key', y: ['v'] },
  'Receives History': { type: 'bar', x: 'no', y: ['q'] },
  'Receives History By Item': { type: 'hbar', x: 'p', y: ['q'], groupBy: true },
  'Expense Details': { type: 'pie', x: 'c', y: ['t'], groupBy: true, title: 'Expenses by category' },
  'Expenses by Category': { type: 'pie', x: 'key', y: ['v'] },
  'Account Transactions': { type: 'hbar', x: 'acc', y: ['dr', 'cr'], groupBy: true, names: { dr: 'Debit', cr: 'Credit' } },
  'Account Type Summary': { type: 'bar', x: 'key', y: ['dr', 'cr'], names: { dr: 'Debit', cr: 'Credit' } },
  'Account Type Transactions': { type: 'pie', x: 'type', y: ['dr'], groupBy: true, title: 'Debits by account type' },
  'Day Book': { type: 'line', x: 'date', y: ['dr'], groupBy: true, asc: true, names: { dr: 'Total debits' } },
  'General Ledger': { type: 'hbar', x: 'a', y: ['dr', 'cr'], names: { dr: 'Debit', cr: 'Credit' } },
  'Detailed General Ledger': { type: 'line', x: 'date', y: ['bal'], asc: true, needsFilter: true, names: { bal: 'Running balance' } },
  'Journal Report': { type: 'hbar', x: 'acc', y: ['dr'], groupBy: true },
  'Trial Balance': { type: 'hbar', x: 'name', y: ['dr', 'cr'], names: { dr: 'Debit', cr: 'Credit' } },
  'Realized Gain or Loss': { type: 'bar', x: 'no', y: ['gl'] },
  'Activity Logs & Audit Trail': { type: 'pie', x: 'who', y: '__count', groupBy: true, title: 'Actions by person' },
  'Exception Report': { type: 'pie', x: 'type', y: '__count', groupBy: true, title: 'Exceptions by type' },
  'Pending Inventory Valuations': null,
}

const numeric = t => t === 'money' || t === 'num' || t === 'pct' || t === 'days'

// guess a chart when a report has no spec
function infer(out) {
  const xCol = out.cols.find(c => !numeric(c[2])), yCols = out.cols.filter(c => c[2] === 'money').slice(0, 2)
  const ys = yCols.length ? yCols : out.cols.filter(c => c[2] === 'num').slice(0, 1)
  if (!xCol || !ys.length) return null
  const isDate = xCol[2] === 'date' || /^\d{4}-\d{2}/.test(out.rows[0]?.[xCol[1]] || '')
  return { type: isDate ? 'line' : ys.length === 1 && out.rows.length <= 8 ? 'pie' : 'hbar', x: xCol[1], y: ys.map(c => c[1]), asc: isDate, groupBy: isDate }
}

export function buildChart(name, out, filtered) {
  if (!out?.rows?.length) return null
  let spec = name in SPECS ? SPECS[name] : infer(out)
  if (!spec) return null
  if (spec.needsFilter && !filtered) return { hint: 'Pick an account above to chart its running balance.' }
  const colName = k => spec.names?.[k] || out.cols.find(c => c[1] === k)?.[0] || k
  let rows = (spec.pick ? spec.pick(out.rows) : out.rows).filter(r => spec.pick || !r.strong)
  let labels, series
  if (spec.sumCols) {
    labels = spec.sumCols.map(colName)
    series = [{ name: 'Total', values: spec.sumCols.map(k => rows.reduce((a, r) => a + (+r[k] || 0), 0)) }]
  } else {
    const ys = spec.y === '__count' ? ['__count'] : spec.y
    if (spec.groupBy) {
      const m = new Map()
      rows.forEach(r => { const k = r[spec.x] ?? '—'; const g = m.get(k) || { [spec.x]: k }; ys.forEach(y => { g[y] = (g[y] || 0) + (y === '__count' ? 1 : +r[y] || 0) }); m.set(k, g) })
      rows = [...m.values()]
    }
    if (spec.asc) rows = [...rows].sort((a, b) => String(a[spec.x]).localeCompare(String(b[spec.x])))
    else if (spec.type !== 'bar' || spec.top || spec.sortBy) { const sk = spec.sortBy || ys[0]; rows = [...rows].sort((a, b) => (+b[sk] || 0) - (+a[sk] || 0)) }
    if (spec.top) rows = rows.slice(0, spec.top)
    else if (spec.type === 'hbar' || spec.type === 'bar') rows = rows.slice(0, 20)
    labels = rows.map(r => nice(String(r[spec.x] ?? '—').trim()))
    series = ys.map(y => ({ name: y === '__count' ? 'Count' : colName(y), values: rows.map(r => +r[y] || 0) }))
  }
  const money = spec.y === '__count' ? false : !spec.sumCols && spec.y.some(y => out.cols.find(c => c[1] === y)?.[2] === 'money') || !!spec.sumCols
  return { type: spec.type, title: spec.title, labels, series, money, canPie: series.length === 1 && series[0].values.every(v => v >= 0) }
}
