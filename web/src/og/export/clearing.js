// The Clearing app's expense list, spreading rules and exports, used by a PO's landing cost sheet:
// each expense spreads over the order's parts by its own basis. Customs VAT is fixed and never spread.
import { sum } from '@shared/lib/format.js'
import { costBasis, CUSTOMS_VAT } from '@shared/store/calc.js'

// Expense categories in the accountant's sheet order, with the basis each one usually uses
export const CATS = [
  { key: 'n_custom', label: 'NEPAL CUSTOM', basis: 'value' },
  { key: 'pp', label: 'PRAGYAPAN PATRA', basis: 'only' },
  { key: 'officer', label: 'OFFISYAAJI', basis: 'value' },
  { key: 'inspector', label: 'WARDISYAAJI', basis: 'value' },
  { key: 'agent', label: 'CLEARING AGENT', basis: 'value' },
  { key: 'ss', label: 'SS CHARGES', basis: 'value' },
  { key: 'clearing', label: 'INDIA CL. CHARGES', basis: 'value' },
  { key: 'file', label: 'FILE CHARGES', basis: 'only' },
  { key: 'boe', label: 'BILL OF EXPORT', basis: 'only' },
  { key: 'off_agent', label: 'OFFICE AGENT', basis: 'value' },
  { key: 'salary', label: 'CUSTOM SALARY', basis: 'value' },
  { key: 'n_parking', label: 'NEPAL PARKING', basis: 'weight' },
  { key: 'india_parking', label: 'INDIA PARKING', basis: 'weight' },
  { key: 'detention', label: 'VECHILE DETENTION', basis: 'weight' },
  { key: 'freight', label: 'JBN-BRT FREIGHT', basis: 'weight' },
  { key: 'load_unload', label: 'LOAD/UNLOAD', basis: 'ctn' },
]

//   each   - same amount for every consignment      value  - by share of NPR value
//   only   - typed per consignment                   weight - by share of weight
//   ctn    - by share of cartoons
export const BASES = [
  { key: 'each', label: 'Each', hint: 'Same for every consignment' },
  { key: 'value', label: 'Value', hint: 'Divide by total value' },
  { key: 'only', label: 'Only', hint: 'Only for specific consignments' },
  { key: 'weight', label: 'Weight', hint: 'Divide by total weight' },
  { key: 'ctn', label: 'Cartoon', hint: 'Divide by total cartoons' },
]

export const basisOf = (sheet, c) => sheet?.bases?.[c.key] || c.basis
export const basisLabel = (sheet, c) => (BASES.find(o => o.key === basisOf(sheet, c))?.label || '').toUpperCase()
export const allExpensesOf = sheet => [...CATS, ...(sheet?.custom || [])]
export const catsOf = sheet => allExpensesOf(sheet).filter(c => (sheet?.active || []).includes(c.key))
// PP first, then the rest — as in the accountant's sheet
export const orderOf = sheet => { const all = catsOf(sheet), pp = all.find(c => c.key === 'pp'); return [...(pp ? [pp] : []), ...all.filter(c => c.key !== 'pp')] }
// "CLEARING AGENT" -> "Clearing agent", the name used on a PO's landing cost sheet
export const costName = c => c.label.charAt(0) + c.label.slice(1).toLowerCase()

export const emptySheet = () => ({ label: '', date: '', categories: {}, bases: Object.fromEntries(CATS.map(c => [c.key, c.basis])), custom: [], active: [], rows: [], applied: null })
export const emptyRow = (extra = {}) => ({ importId: '', company: '', ppNo: '', ppDate: '', inr: '', rate: '', weight: '', ctn: '', customsVat: '', ...extra })

// a row as it stands now: a PO row reads its company, INR value and rate from the order
export function liveRow(s, r) {
  const imp = r.importId && s.imports.find(i => i.id === r.importId)
  if (!imp) return { ...r, rate: +r.rate || s.company.inrRate }
  const sup = s.partners.find(p => p.id === imp.supplierId)?.name || ''
  return { ...r, imp, company: imp.no + ' · ' + sup, inr: sum(imp.lines, l => l.qty * l.inrRate), rate: +imp.inrRate || s.company.inrRate }
}

export function computeClearing(s, sheet) {
  const rows = (sheet.rows || []).map(r => liveRow(s, r)), cats = sheet.categories || {}
  const npr = r => (+r.inr || 0) * (+r.rate || 0)
  const totalNpr = sum(rows, npr), totalWeight = sum(rows, r => +r.weight || 0), totalCtn = sum(rows, r => +r.ctn || 0)
  const one = (r, c) => {
    const b = basisOf(sheet, c), cat = +cats[c.key] || 0
    if (b === 'only') return +r[c.key] || 0
    if (b === 'each') return cat
    if (b === 'value') return totalNpr ? npr(r) / totalNpr * cat : 0
    if (b === 'weight') return totalWeight ? (+r.weight || 0) / totalWeight * cat : 0
    if (b === 'ctn') return totalCtn ? (+r.ctn || 0) / totalCtn * cat : 0
    return 0
  }
  const all = catsOf(sheet)
  const computed = rows.map(r => { const vals = {}; let total = 0; all.forEach(c => { const v = one(r, c); vals[c.key] = v; total += v }); return { row: r, npr: npr(r), vals, total, vat: +r.customsVat || 0 } })
  const colTotals = Object.fromEntries(all.map(c => [c.key, sum(computed, x => x.vals[c.key])]))
  return { computed, totalNpr, totalWeight, totalCtn, colTotals, grandTotal: sum(computed, x => x.total), vatTotal: sum(computed, x => x.vat) }
}

// ---------- exports (Excel loads the library only when asked) ----------
const SH = 'Shipment Details', EX = 'Clearing Expenses', CS = 'Cost Sheet', AL = 'All In One', NUM = '#,##0'
const download = (XLSX, wb, name) => {
  const blob = new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = name + '.xlsx'; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const fileName = sheet => (sheet.label || 'clearing').replace(/[^\w-]+/g, '_')

// 4 sheets with live formulas, as in the Clearing app: Shipment Details, Clearing Expenses, Cost Sheet, All In One
export async function exportClearingExcel(s, sheet) {
  const XLSX = await import('xlsx')
  const rows = (sheet.rows || []).map(r => liveRow(s, r)), cats = sheet.categories || {}, ORDER = orderOf(sheet)
  const E0 = 5, n = rows.length, L = XLSX.utils.encode_col, ref = (nm, a) => `'${nm}'!${a}`
  const mk = () => {
    const ws = {}; let mr = 1, mc = 0
    const put = (r, c, cell) => { ws[`${L(c)}${r}`] = cell; mr = Math.max(mr, r); mc = Math.max(mc, c) }
    return {
      S: (r, c, v) => put(r, c, { t: 's', v: String(v ?? '') }), N: (r, c, v) => put(r, c, { t: 'n', v: +v || 0, z: NUM }),
      R: (r, c, v) => put(r, c, { t: 'n', v }), F: (r, c, f) => put(r, c, { t: 'n', f, z: NUM }), FS: (r, c, f) => put(r, c, { t: 's', f }),
      done: cols => { ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: mr - 1, c: mc } }); ws['!cols'] = cols; return ws },
    }
  }
  const widths = (a, b, k) => [{ wch: a }, ...Array.from({ length: k }, () => ({ wch: b }))]
  const HEAD = ['SN', 'COMPANY', 'INR VALUE', 'NPR VALUE', 'WEIGHT', 'CARTOON', 'PP NO', 'PP DATE', 'RATE', 'CUSTOMS VAT']
  // 1 Shipment Details (NPR = INR x that consignment's rate)
  const first = 2, last = first + n - 1, tot = last + 1, s1 = mk()
  HEAD.forEach((h, c) => s1.S(1, c, h))
  rows.forEach((r, i) => {
    const R = first + i
    s1.R(R, 0, i + 1); s1.S(R, 1, r.company); s1.N(R, 2, r.inr); s1.F(R, 3, `C${R}*I${R}`); s1.N(R, 4, r.weight); s1.N(R, 5, r.ctn)
    s1.S(R, 6, r.ppNo || ''); s1.S(R, 7, r.ppDate || ''); s1.R(R, 8, +r.rate); s1.N(R, 9, r.customsVat)
  })
  s1.S(tot, 1, 'TOTAL'); [2, 3, 4, 5, 9].forEach(c => s1.F(tot, c, `SUM(${L(c)}${first}:${L(c)}${last})`))
  // 2 Clearing Expenses
  const s2 = mk()
  ORDER.forEach((c, i) => {
    const R = i + 1, b = basisOf(sheet, c)
    if (b === 'only' || b === 'each') s2.F(R, 0, `SUM(${ref(CS, `C${E0 + i}:${L(n + 1)}${E0 + i}`)})`); else s2.N(R, 0, cats[c.key])
    s2.S(R, 1, c.label.toUpperCase()); s2.S(R, 2, basisLabel(sheet, c))
  })
  s2.S(ORDER.length + 1, 1, 'TOTAL'); s2.F(ORDER.length + 1, 0, `SUM(A1:A${ORDER.length})`)
  // 3 Cost Sheet
  const s3 = mk(), bc = { value: 'D', weight: 'E', ctn: 'F' }, ctot = E0 + ORDER.length
  s3.S(1, 0, sheet.label || ''); s3.S(2, 0, 'SN'); s3.S(2, 1, 'EXPENSES')
  rows.forEach((_, k) => s3.FS(2, 2 + k, ref(SH, `B${first + k}`))); s3.S(2, n + 2, 'TOTAL'); s3.S(2, n + 3, 'SPREAD BY')
  ;['PP NO', 'PP DATE'].forEach((h, j) => { s3.S(3 + j, 1, h); rows.forEach((_, k) => { const a = ref(SH, `${L(6 + j)}${first + k}`); s3.FS(3 + j, 2 + k, `IF(${a}="","",${a})`) }) })
  ORDER.forEach((c, i) => {
    const R = E0 + i, b = basisOf(sheet, c)
    s3.R(R, 0, i + 1); s3.S(R, 1, c.label.toUpperCase())
    rows.forEach((r, k) => {
      const col = 2 + k
      if (b === 'only') s3.N(R, col, r[c.key]); else if (b === 'each') s3.N(R, col, cats[c.key])
      else s3.F(R, col, `IFERROR(${ref(SH, `${bc[b]}${first + k}`)}/${ref(SH, `$${bc[b]}$${tot}`)}*${ref(EX, `$A$${i + 1}`)},0)`)
    })
    s3.F(R, n + 2, `SUM(C${R}:${L(n + 1)}${R})`); s3.S(R, n + 3, basisLabel(sheet, c))
  })
  s3.S(ctot, 1, 'TOTAL'); for (let col = 2; col <= n + 2; col++) s3.F(ctot, col, `SUM(${L(col)}${E0}:${L(col)}${ctot - 1})`)
  s3.S(ctot + 1, 1, 'CUSTOMS VAT (input, not in cost)'); rows.forEach((_, k) => s3.F(ctot + 1, 2 + k, ref(SH, `J${first + k}`))); s3.F(ctot + 1, n + 2, `SUM(C${ctot + 1}:${L(n + 1)}${ctot + 1})`)
  // 4 All In One (links only)
  const s4 = mk(); let r = 1
  s4.S(r++, 0, 'SHIPMENT DETAILS'); HEAD.forEach((h, c) => s4.S(r, c, h)); r++
  rows.forEach((_, k) => { for (let c = 0; c < HEAD.length; c++) (c === 1 || c === 6 || c === 7 ? s4.FS : s4.F)(r, c, ref(SH, `${L(c)}${first + k}`)); r++ })
  s4.S(r, 1, 'TOTAL'); [2, 3, 4, 5, 9].forEach(c => s4.F(r, c, ref(SH, `${L(c)}${tot}`))); r += 3
  s4.S(r++, 0, 'CLEARING EXPENSES')
  ORDER.forEach((c, i) => { s4.S(r, 0, c.label.toUpperCase()); s4.F(r, 1, ref(EX, `A${i + 1}`)); s4.FS(r, 2, ref(EX, `C${i + 1}`)); r++ })
  s4.S(r, 0, 'TOTAL'); s4.F(r, 1, ref(EX, `A${ORDER.length + 1}`)); r += 3
  s4.S(r++, 0, 'COST CALCULATION (COST SHEET)'); s4.S(r, 0, 'SN'); s4.S(r, 1, 'EXPENSES')
  rows.forEach((_, k) => s4.FS(r, 2 + k, ref(CS, `${L(2 + k)}2`))); s4.S(r, n + 2, 'TOTAL'); s4.S(r, n + 3, 'SPREAD BY'); r++
  ;['PP NO', 'PP DATE'].forEach((h, j) => { s4.S(r, 1, h); for (let col = 2; col <= n + 1; col++) s4.FS(r, col, ref(CS, `${L(col)}${3 + j}`)); r++ })
  ORDER.forEach((c, i) => { s4.F(r, 0, ref(CS, `A${E0 + i}`)); s4.S(r, 1, c.label.toUpperCase()); for (let col = 2; col <= n + 2; col++) s4.F(r, col, ref(CS, `${L(col)}${E0 + i}`)); s4.FS(r, n + 3, ref(CS, `${L(n + 3)}${E0 + i}`)); r++ })
  s4.S(r, 1, 'TOTAL'); for (let col = 2; col <= n + 2; col++) s4.F(r, col, ref(CS, `${L(col)}${ctot}`))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, s1.done([{ wch: 5 }, { wch: 28 }, { wch: 13 }, { wch: 13 }, { wch: 10 }, { wch: 9 }, { wch: 12 }, { wch: 12 }, { wch: 7 }, { wch: 13 }]), SH)
  XLSX.utils.book_append_sheet(wb, s2.done([{ wch: 13 }, { wch: 22 }, { wch: 12 }]), EX)
  XLSX.utils.book_append_sheet(wb, s3.done([{ wch: 5 }, ...widths(30, 14, n + 2)]), CS)
  XLSX.utils.book_append_sheet(wb, s4.done(widths(32, 14, Math.max(n + 3, 10))), AL)
  download(XLSX, wb, fileName(sheet))
}

// just the Cost Sheet, computed values with live totals
export async function exportCostSheetExcel(s, sheet) {
  const XLSX = await import('xlsx')
  const calc = computeClearing(s, sheet), rows = calc.computed.map(x => x.row), n = rows.length, order = orderOf(sheet), L = XLSX.utils.encode_col, ws = {}
  const put = (r, c, cell) => { ws[`${L(c)}${r}`] = cell }
  const S = (r, c, v) => put(r, c, { t: 's', v: String(v ?? '') }), N = (r, c, v) => put(r, c, { t: 'n', v: +v || 0, z: NUM }), F = (r, c, f) => put(r, c, { t: 'n', f, z: NUM })
  S(1, 0, sheet.label || ''); S(2, 0, 'SN'); S(2, 1, 'EXPENSES'); rows.forEach((r, k) => S(2, 2 + k, r.company)); S(2, n + 2, 'TOTAL'); S(2, n + 3, 'SPREAD BY')
  ;[['ppNo', 'PP NO'], ['ppDate', 'PP DATE']].forEach(([k, h], j) => { S(3 + j, 1, h); rows.forEach((r, i) => S(3 + j, 2 + i, r[k] || '')) })
  const E0 = 5
  order.forEach((c, i) => { const R = E0 + i; put(R, 0, { t: 'n', v: i + 1 }); S(R, 1, c.label.toUpperCase()); rows.forEach((_, k) => N(R, 2 + k, calc.computed[k].vals[c.key])); F(R, n + 2, `SUM(C${R}:${L(n + 1)}${R})`); S(R, n + 3, basisLabel(sheet, c)) })
  const tot = E0 + order.length
  S(tot, 1, 'TOTAL'); for (let col = 2; col <= n + 2; col++) F(tot, col, `SUM(${L(col)}${E0}:${L(col)}${tot - 1})`)
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: tot - 1, c: n + 3 } })
  ws['!cols'] = [{ wch: 5 }, { wch: 30 }, ...Array.from({ length: n + 2 }, () => ({ wch: 14 }))]
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, CS)
  download(XLSX, wb, fileName(sheet) + '_cost_sheet')
}

// print view (save as PDF from the print dialog). costOnly prints just the cost sheet.
export function clearingPrintHtml(s, sheet, costOnly) {
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const m = v => Math.round(+v || 0).toLocaleString('en-IN')
  const calc = computeClearing(s, sheet), rows = calc.computed.map(x => x.row), cats = sheet.categories || {}, ORDER = orderOf(sheet)
  const tr = (cells, cls = '', left = 1) => `<tr class="${cls}">${cells.map((c, i) => `<${c.h ? 'th' : 'td'} class="${i < left ? 'l' : 'r'}">${c.v}</${c.h ? 'th' : 'td'}>`).join('')}</tr>`
  const H = v => ({ h: true, v: esc(v) }), D = v => ({ v })
  const ship = tr(['SN', 'COMPANY', 'INR VALUE', 'NPR VALUE', 'WEIGHT', 'CARTOON', 'PP NO', 'PP DATE', 'CUSTOMS VAT'].map(H), '', 2) +
    rows.map((r, i) => tr([D(i + 1), D(esc(r.company)), D(m(r.inr)), D(m(calc.computed[i].npr)), D(m(r.weight)), D(m(r.ctn)), D(esc(r.ppNo)), D(esc(r.ppDate)), D(m(r.customsVat))], '', 2)).join('') +
    tr([D(''), D('TOTAL'), D(m(sum(rows, r => +r.inr || 0))), D(m(calc.totalNpr)), D(m(calc.totalWeight)), D(m(calc.totalCtn)), D(''), D(''), D(m(calc.vatTotal))], 'tot', 2)
  const pool = c => { const b = basisOf(sheet, c); return b === 'only' || b === 'each' ? calc.colTotals[c.key] : +cats[c.key] || 0 }
  const exp = tr([H('EXPENSE'), H('AMOUNT'), H('SPREAD BY')]) + ORDER.map(c => tr([D(c.label), D(m(pool(c))), D(basisLabel(sheet, c))])).join('') + tr([D('TOTAL'), D(m(sum(ORDER, pool))), D('')], 'tot')
  const cost = tr([H('SN'), H('EXPENSES'), ...rows.map(r => H(r.company)), H('TOTAL'), H('SPREAD BY')], '', 2) +
    ['ppNo', 'ppDate'].map((k, j) => tr([D(''), D(j ? 'PP DATE' : 'PP NO'), ...rows.map(r => D(esc(r[k]))), D(''), D('')], '', 2)).join('') +
    ORDER.map((c, i) => tr([D(i + 1), D(c.label), ...rows.map((_, k) => D(m(calc.computed[k].vals[c.key]))), D(m(calc.colTotals[c.key])), D(basisLabel(sheet, c))], '', 2)).join('') +
    tr([D(''), D('TOTAL'), ...rows.map((_, k) => D(m(calc.computed[k].total))), D(m(calc.grandTotal)), D('')], 'tot', 2)
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(sheet.label) || 'Clearing'}</title><style>
    body{font-family:Arial,sans-serif;padding:20px;color:#111}h1{font-size:18px;margin:0 0 14px}h2{font-size:13px;margin:18px 0 6px}
    table{border-collapse:collapse;font-size:11px}th,td{border:1px solid #ccc;padding:4px 8px;white-space:nowrap}th{background:#f2f2f2}
    .l{text-align:left}.r{text-align:right}tr.tot td{font-weight:bold;background:#fafafa}.blk{break-inside:avoid}@media print{@page{size:A4 landscape;margin:12mm}}
  </style></head><body><h1>${esc(sheet.label) || 'Clearing sheet'}</h1>
  ${costOnly ? '' : `<div class="blk"><h2>SHIPMENT DETAILS</h2><table>${ship}</table></div><div class="blk"><h2>CLEARING EXPENSES</h2><table>${exp}</table></div>`}
  <div class="blk"><h2>COST CALCULATION (COST SHEET)</h2><table>${cost}</table></div><script>window.onload=()=>window.print()</script></body></html>`
}

// a PO's landing cost as a clearing sheet, so the Clearing app's Excel and print layouts work on it:
// one row per part, one expense column per cost
export function sheetFromImport(s, imp) {
  const rate = +imp.inrRate || s.company.inrRate
  const costs = imp.expenses.filter(e => e.name !== CUSTOMS_VAT && !e.vat)
  const key = i => 'e' + i, b = e => { const x = costBasis(imp, e); return x === 'qty' ? 'value' : x }
  return {
    label: imp.no + ' — landing cost',
    categories: Object.fromEntries(costs.map((e, i) => [key(i), e.amt])),
    bases: Object.fromEntries(costs.map((e, i) => [key(i), b(e)])),
    custom: costs.map((e, i) => ({ key: key(i), label: e.name.toUpperCase(), basis: b(e) })),
    active: costs.map((_, i) => key(i)),
    rows: imp.lines.map(l => {
      const it = s.items.find(x => x.id === l.itemId)
      return { company: it ? it.code : l.itemId, ppNo: imp.pp?.no || imp.tracking?.ppNo || '', ppDate: imp.pp?.date || '', inr: l.qty * l.inrRate, rate, weight: l.weight || '', ctn: l.ctn || '', customsVat: '',
        ...Object.fromEntries(costs.map((e, i) => [key(i), e.only?.[l.itemId] || ''])) }
    }),
  }
}
