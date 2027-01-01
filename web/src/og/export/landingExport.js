// Landing cost (step 5) exports: Excel and a print view (save as PDF from the print dialog)
import { landed, isInputVat, costBasis } from '@shared/store/calc.js'

const NUM = '#,##0', NUM2 = '#,##0.00'
const basisName = b => b === 'qty' ? 'Quantity' : 'Value'
function build(s, imp) {
  const L = landed(s, imp), I = Object.fromEntries(s.items.map(i => [i.id, i]))
  const sup = s.partners.find(p => p.id === imp.supplierId)?.name || ''
  const costs = imp.expenses.filter(e => !isInputVat(e)), vat = imp.expenses.filter(isInputVat)
  return { L, I, sup, costs, vat }
}
const download = (XLSX, wb, name) => {
  const blob = new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = name + '.xlsx'; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// full: parts sheet + costs sheet; costOnly: costs sheet alone
export async function exportLandingExcel(s, imp, costOnly) {
  const XLSX = await import('xlsx')
  const { L, I, sup, costs, vat } = build(s, imp), C = XLSX.utils.encode_col
  const sheet = () => { const ws = {}; let mr = 0, mc = 0
    const put = (r, c, cell) => { ws[C(c) + r] = cell; mr = Math.max(mr, r); mc = Math.max(mc, c) }
    return { S: (r, c, v) => put(r, c, { t: 's', v: String(v ?? '') }), N: (r, c, v, z = NUM) => put(r, c, { t: 'n', v: +v || 0, z }), F: (r, c, f, z = NUM) => put(r, c, { t: 'n', f, z }),
      ws, done: cols => { ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: mr - 1, c: mc } }); ws['!cols'] = cols; return ws } } }
  const wb = XLSX.utils.book_new()
  if (!costOnly) {
    const x = sheet()
    x.S(1, 0, `${imp.no} — custom sheet`); x.S(2, 0, `Vendor: ${sup}`); x.S(3, 0, `Exchange rate ₹1 = Rs ${L.rate}`)
    const head = ['Part no', 'Description', 'HSN code', 'Qty', 'Rate (INR)', 'Amount (INR)', 'Amount (NPR)', ...costs.map(e => e.name), '+ costs', 'Landed total', 'Landed / pc', 'Selling', 'Margin %']
    head.forEach((h, c) => x.S(5, c, h))
    const k = costs.length, R0 = 6
    const line = id => imp.lines.find(l => l.itemId === id) || {}
    L.rows.forEach((r, i) => { const R = R0 + i, it = I[r.itemId], ln = line(r.itemId)
      x.S(R, 0, it?.code); x.S(R, 1, ln.desc || it?.name); x.S(R, 2, ln.hsn || ''); x.N(R, 3, r.qty); x.N(R, 4, r.inrRate, NUM2); x.F(R, 5, `D${R}*E${R}`, NUM2); x.F(R, 6, `F${R}*${L.rate}`)
      costs.forEach((e, j) => x.N(R, 7 + j, r.vals[e.name]))
      x.F(R, 7 + k, k ? `SUM(${C(7)}${R}:${C(6 + k)}${R})` : '0'); x.F(R, 8 + k, `G${R}+${C(7 + k)}${R}`); x.F(R, 9 + k, `IF(D${R},${C(8 + k)}${R}/D${R},0)`, NUM2)
      x.N(R, 10 + k, it?.price); x.F(R, 11 + k, `IF(${C(10 + k)}${R},(${C(10 + k)}${R}-${C(9 + k)}${R})/${C(10 + k)}${R}*100,0)`, '0.0') })
    const T = R0 + L.rows.length
    x.S(T, 0, 'Total'); [3, 5, 6, ...costs.map((_, j) => 7 + j), 7 + k, 8 + k].forEach(c => x.F(T, c, `SUM(${C(c)}${R0}:${C(c)}${T - 1})`))
    XLSX.utils.book_append_sheet(wb, x.done([{ wch: 14 }, { wch: 28 }, { wch: 11 }, ...head.slice(3).map(() => ({ wch: 13 }))]), 'Custom sheet')
  }
  const y = sheet()
  y.S(1, 0, `${imp.no} — costs`); ['Cost', 'Amount (Rs)', 'Duty %', 'Spread by', 'Treated as'].forEach((h, c) => y.S(3, c, h))
  const all = [...costs, ...vat]
  all.forEach((e, i) => { const R = 4 + i; y.S(R, 0, e.name); y.N(R, 1, e.amt); y.S(R, 2, e.pct ? String(e.pct) : ''); y.S(R, 3, isInputVat(e) ? '—' : basisName(costBasis(imp, e))); y.S(R, 4, isInputVat(e) ? 'Input VAT (claimable)' : 'Stock cost') })
  const T = 4 + all.length
  y.S(T, 0, 'Costs added to stock'); y.N(T, 1, L.capitalised); y.S(T + 1, 0, 'Input VAT'); y.N(T + 1, 1, L.vatPaid)
  y.S(T + 2, 0, 'Goods value'); y.N(T + 2, 1, L.goods); y.S(T + 3, 0, 'Landed total'); y.N(T + 3, 1, L.total)
  XLSX.utils.book_append_sheet(wb, y.done([{ wch: 28 }, { wch: 16 }, { wch: 9 }, { wch: 12 }, { wch: 22 }]), 'Costs')
  download(XLSX, wb, `${imp.no}_custom_sheet${costOnly ? '_costs' : ''}`.replace(/[^\w-]+/g, '_'))
}

export function landingPrintHtml(s, imp, costOnly) {
  const { L, I, sup, costs, vat } = build(s, imp)
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const m = (v, d = 0) => (+v || 0).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })
  const row = (cells, cls = '') => `<tr class="${cls}">${cells.map((c, i) => `<td class="${i < 3 ? 'l' : 'r'}">${c}</td>`).join('')}</tr>`
  const parts = `<table><tr>${['Part no', 'Description', 'HSN code', 'Qty', 'Rate (INR)', 'Amount (INR)', 'Amount (NPR)', ...costs.map(e => e.name), '+ costs', 'Landed total', 'Landed / pc'].map(h => `<th>${esc(h)}</th>`).join('')}</tr>` +
    L.rows.map(r => { const ln = imp.lines.find(l => l.itemId === r.itemId) || {}; return row([esc(I[r.itemId]?.code), esc(ln.desc || I[r.itemId]?.name), esc(ln.hsn || ''), m(r.qty), m(r.inrRate, 2), m(r.qty * r.inrRate, 2), m(r.value), ...costs.map(e => m(r.vals[e.name])), m(r.share), m(r.total), m(r.unit, 2)]) }).join('') +
    row(['Total', '', '', m(L.rows.reduce((a, r) => a + r.qty, 0)), '', m(L.rows.reduce((a, r) => a + r.qty * r.inrRate, 0), 2), m(L.goods), ...costs.map(e => m(L.colTotals[e.name])), m(L.capitalised), m(L.total), ''], 'tot') + '</table>'
  const all = [...costs, ...vat]
  const cost = `<table><tr><th>Cost</th><th>Treated as</th><th>Spread by</th><th>Amount (Rs)</th></tr>` +
    all.map(e => row([esc(e.name) + (e.pct ? ` (${esc(e.pct)}%)` : ''), isInputVat(e) ? 'Input VAT' : 'Stock cost', isInputVat(e) ? '—' : basisName(costBasis(imp, e)), m(e.amt)])).join('') +
    row(['Costs added to stock', '', '', m(L.capitalised)], 'tot') + row(['Input VAT', '', '', m(L.vatPaid)], 'tot') + row(['Goods value', '', '', m(L.goods)], 'tot') + row(['Landed total', '', '', m(L.total)], 'tot') + '</table>'
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(imp.no)} custom sheet</title><style>
    body{font-family:Arial,sans-serif;padding:20px;color:#111}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 14px;font-size:12px}h2{font-size:13px;margin:18px 0 6px}
    table{border-collapse:collapse;font-size:11px}th,td{border:1px solid #ccc;padding:4px 8px;white-space:nowrap}th{background:#f2f2f2}
    .l{text-align:left}.r{text-align:right}tr.tot td{font-weight:bold;background:#fafafa}@media print{@page{size:A4 landscape;margin:12mm}}
  </style></head><body><h1>${esc(imp.no)} — custom sheet</h1><p>${esc(sup)} · ₹1 = Rs ${L.rate}${imp.pp?.no ? ` · Pragyapan ${esc(imp.pp.no)}${imp.pp.office ? ', ' + esc(imp.pp.office) : ''}` : ''}</p>
  ${costOnly ? '' : `<h2>PARTS</h2>${parts}`}<h2>COSTS</h2>${cost}<script>window.onload=()=>window.print()</script></body></html>`
}
