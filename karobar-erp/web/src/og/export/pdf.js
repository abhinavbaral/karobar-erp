// Real PDF files (downloaded, no print pop-up): the import cost sheet and the proforma invoice.
import { landed } from '@shared/store/calc.js'
import { bsLong } from '@shared/lib/bs.js'

const n0 = v => (Math.round(+v || 0)).toLocaleString('en-IN')
const n2 = v => (+v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const NAVY = [1, 39, 102], RED = [200, 16, 46]

async function lib() {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  return { jsPDF, autoTable }
}
function header(doc, s, title, right) {
  const W = doc.internal.pageSize.getWidth()
  doc.setFillColor(...NAVY); doc.rect(0, 0, W, 22, 'F'); doc.setFillColor(...RED); doc.rect(0, 22, W, 1.2, 'F')
  doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(s.company.name || 'Company name not set', 12, 10)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.text([s.company.address, s.company.pan ? 'PAN ' + s.company.pan : ''].filter(Boolean).join(' · ') || ' ', 12, 16)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(title, W - 12, 10, { align: 'right' })
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.text(right || '', W - 12, 16, { align: 'right' })
  doc.setTextColor(20)
}
function facts(doc, y, pairs, cols = 3) {
  const W = doc.internal.pageSize.getWidth(), cw = (W - 24) / cols
  pairs.forEach(([k, v], i) => { const x = 12 + (i % cols) * cw, yy = y + Math.floor(i / cols) * 9
    doc.setFontSize(7.5); doc.setTextColor(110); doc.text(k, x, yy); doc.setFontSize(9.5); doc.setTextColor(20); doc.text(String(v || '—'), x, yy + 4.2) })
  return y + Math.ceil(pairs.length / cols) * 9 + 2
}
function footer(doc, left) {
  const pages = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight()
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(120); doc.text(left, 12, H - 6); doc.text(`Page ${i} of ${pages}`, W - 12, H - 6, { align: 'right' }) }
}
const TABLE = { theme: 'grid', styles: { fontSize: 7.6, cellPadding: 1.6, lineColor: [210, 214, 222], lineWidth: 0.1 }, headStyles: { fillColor: NAVY, textColor: 255, fontStyle: 'bold' }, footStyles: { fillColor: [238, 241, 246], textColor: 20, fontStyle: 'bold' }, margin: { left: 12, right: 12 } }
const save = (doc, name) => doc.save(name.replace(/[^\w .-]+/g, '-') + '.pdf')

// The cost sheet as the office keeps it: one row per part, every cost in its own column, spread the way
// the custom sheet spreads it (duty and excise on their own part, the rest by value or qty).
const SHEET_COLS = [['Custom L/U', 'Custom L/U'], ['CSF', 'CSF'], ['Excise duty', 'Excise duty'], ['Freight charge', 'Freight charge'], ['Customs duty', 'Import duty'],
  ['Marine insurance', 'Insurance charge'], ['L/C commission', 'L/C commission'], ['TT commission', 'TT commission'], ['Load / unload charge', 'Load/unload charge'],
  ['Miscellaneous expenses', 'Misc. exp.'], ['Truck fare', 'Truck fare ICP']]
export function costSheetTable(s, imp) {
  const L = landed(s, imp), I = Object.fromEntries(s.items.map(i => [i.id, i]))
  const names = Object.keys(L.colTotals)
  // fixed columns always show (as on paper); TT commission only on a TT order; anything else the user added gets its own column before the totals
  const fixed = SHEET_COLS.filter(([n]) => n === 'TT commission' ? names.includes(n) : n === 'L/C commission' ? !names.includes('TT commission') : true)
  const extra = names.filter(n => !SHEET_COLS.some(([c]) => c === n)).map(n => [n, n])
  const cols = [...fixed, ...extra]
  const rows = L.rows.map(r => ({ code: I[r.itemId]?.code || '', desc: r.desc || I[r.itemId]?.name || '', qty: r.qty, cur: L.rate, rate: r.inrRate, basic: r.value,
    costs: cols.map(([n]) => r.vals[n] || 0), addnl: r.share, net: r.total, cost: r.unit }))
  const tot = { qty: sum(rows, 'qty'), basic: L.goods, costs: cols.map(([n]) => L.colTotals[n] || 0), addnl: L.capitalised, net: L.total }
  tot.rate = tot.qty ? L.rows.reduce((a, r) => a + r.qty * r.inrRate, 0) / tot.qty : 0 // average INR rate, as the sheet shows it
  return { cols, rows, tot, L }
}
function sum(a, k) { return a.reduce((x, r) => x + (+r[k] || 0), 0) }
const SHEET_HEAD = cols => ['Short name', 'Description', 'Qty', 'Curr. rate', 'Rate', 'Basic amount', 'Net basic', ...cols.map(c => c[1]), 'Total addnl.', 'Net amount', 'Cost rate']

export async function costSheetPdf(s, imp) {
  const { jsPDF, autoTable } = await lib()
  const { cols, rows, tot } = costSheetTable(s, imp)
  const wide = cols.length > 11
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: wide ? 'a3' : 'a4' })
  const sup = s.partners.find(p => p.id === imp.supplierId)
  const ref = imp.lc?.mode === 'TT' ? 'TT ' + (imp.lc?.ttRef || '') : 'L/C ' + (imp.lc?.no || '')
  header(doc, s, 'COST SHEET', `${imp.no} · ${bsLong(new Date().toISOString().slice(0, 10))}`)
  const y = facts(doc, 30, [['Vendor', sup?.name], [imp.lc?.mode === 'TT' ? 'TT / RTGS' : 'L/C no.', imp.lc?.mode === 'TT' ? imp.lc?.ttRef : imp.lc?.no], ['Proforma invoice', imp.pi?.no],
    ['Pragyapan no.', imp.pp?.no], ['Pragyapan date', imp.pp?.date ? bsLong(imp.pp.date) : ''], ['Costs spread by', imp.costBasis === 'qty' ? 'Quantity' : 'Value']], 6)
  const R = v => ({ content: n2(v), styles: { halign: 'right' } })
  const body = [[{ content: imp.no, styles: { fontStyle: 'bold' } }, { content: `${ref.trim()}  ${sup?.name || ''}`.toUpperCase(), colSpan: 2, styles: { fontStyle: 'bold' } }, ...Array(SHEET_HEAD(cols).length - 3).fill('')],
    ...rows.map(r => [r.code, r.desc, { content: r.qty, styles: { halign: 'right' } }, { content: r.cur, styles: { halign: 'right' } }, R(r.rate), R(r.basic), R(r.basic), ...r.costs.map(R), R(r.addnl), R(r.net), R(r.cost)])]
  const foot = [['', 'Total', { content: tot.qty, styles: { halign: 'right' } }, '', R(tot.rate), R(tot.basic), R(tot.basic), ...tot.costs.map(R), R(tot.addnl), R(tot.net), '']]
  autoTable(doc, { ...TABLE, startY: y + 1, head: [SHEET_HEAD(cols)], body, foot, styles: { ...TABLE.styles, fontSize: wide ? 7 : 6.4, cellPadding: 1.1, overflow: 'linebreak' },
    headStyles: { ...TABLE.headStyles, fontSize: wide ? 7 : 6.2, valign: 'middle', halign: 'center' }, columnStyles: { 0: { cellWidth: 17 }, 1: { cellWidth: wide ? 46 : 34 } }, margin: { left: 8, right: 8 } })
  let yy = doc.lastAutoTable.finalY + 16
  if (yy > doc.internal.pageSize.getHeight() - 20) { doc.addPage(); yy = 30 }
  const W = doc.internal.pageSize.getWidth(), sw = (W - 24) / 3
  ;['Prepared by', 'Checked by', 'Approved by'].forEach((k, i) => { doc.setDrawColor(150); doc.line(12 + i * sw, yy, 12 + i * sw + sw - 16, yy); doc.setFontSize(8); doc.setTextColor(90); doc.text(k, 12 + i * sw, yy + 4.5) })
  footer(doc, `Cost sheet ${imp.no} · ${sup?.name || ''}`)
  save(doc, `Cost sheet ${imp.no}`)
}

export async function costSheetExcel(s, imp) {
  const XLSX = await import('xlsx')
  const { cols, rows, tot } = costSheetTable(s, imp), sup = s.partners.find(p => p.id === imp.supplierId)
  const r2 = v => Math.round(v * 100) / 100
  const aoa = [SHEET_HEAD(cols), [imp.no, `${imp.lc?.mode === 'TT' ? 'TT ' + (imp.lc?.ttRef || '') : 'L/C ' + (imp.lc?.no || '')} ${sup?.name || ''}`.toUpperCase()],
    ...rows.map(r => [r.code, r.desc, r.qty, r.cur, r.rate, r2(r.basic), r2(r.basic), ...r.costs.map(r2), r2(r.addnl), r2(r.net), r2(r.cost)]),
    ['', 'Total', tot.qty, '', r2(tot.rate), r2(tot.basic), r2(tot.basic), ...tot.costs.map(r2), r2(tot.addnl), r2(tot.net), '']]
  const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = aoa[0].map((h, i) => ({ wch: i === 1 ? 30 : 12 }))
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Cost sheet'); XLSX.writeFile(wb, `Cost sheet ${imp.no}.xlsx`)
}

export async function proformaPdf(s, imp) {
  const { jsPDF, autoTable } = await lib()
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const sup = s.partners.find(p => p.id === imp.supplierId), pi = imp.pi || {}, b = pi.bank || {}, I = Object.fromEntries(s.items.map(i => [i.id, i]))
  header(doc, s, 'PROFORMA INVOICE', `${pi.no || 'not numbered yet'} · ${imp.no}`)
  const addr = a => a ? [a.street1, a.street2, a.city, a.state, a.country].filter(Boolean).join(', ') : ''
  let y = facts(doc, 30, [['Seller (vendor)', sup?.name], ['Buyer', s.company.name], ['Our purchase order', imp.no],
    ['PI date', pi.date ? bsLong(pi.date) + ' (' + pi.date + ')' : ''], ['Valid till', pi.validTill ? bsLong(pi.validTill) : ''], ['Border point', imp.border]], 3)
  if (addr(sup?.billing)) { doc.setFontSize(8); doc.setTextColor(90); doc.text('Seller address: ' + addr(sup.billing), 12, y); y += 5; doc.setTextColor(20) }
  const tot = imp.lines.reduce((a, l) => a + l.qty * l.inrRate, 0)
  autoTable(doc, { ...TABLE, startY: y + 1, head: [['SN', 'Part no', 'Description', 'HSN code', 'Qty', 'Rate (INR)', 'Amount (INR)']],
    body: imp.lines.map((l, i) => [i + 1, I[l.itemId]?.code, l.desc || I[l.itemId]?.name, l.hsn || I[l.itemId]?.hsn || '', l.qty, n2(l.inrRate), n2(l.qty * l.inrRate)]),
    foot: [['', 'Total', '', '', imp.lines.reduce((a, l) => a + l.qty, 0), '', 'INR ' + n2(tot)]],
    columnStyles: { 0: { halign: 'right', cellWidth: 9 }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } } })
  y = doc.lastAutoTable.finalY + 7
  const pay = pi.payment === 'Usance L/C' ? `Usance L/C, ${pi.usanceDays || '—'} days` : pi.payment
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text('Terms and conditions', 12, y); doc.setFont('helvetica', 'normal')
  autoTable(doc, { ...TABLE, startY: y + 2, theme: 'plain', styles: { fontSize: 8.6, cellPadding: 1.4 }, columnStyles: { 0: { cellWidth: 42, textColor: 90 } },
    body: [['Delivery', [pi.delivery, pi.place].filter(Boolean).join(' — ')], ['Payment', pay], ['Tolerance', `± ${pi.tolerance ?? 10}% in quantity and value`], ['Validity', pi.validTill ? 'Till ' + bsLong(pi.validTill) : ''], ...(pi.otherTerms ? [['Other terms', pi.otherTerms]] : [])] })
  y = doc.lastAutoTable.finalY + 6
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text("Seller's bank details", 12, y); doc.setFont('helvetica', 'normal')
  autoTable(doc, { ...TABLE, startY: y + 2, theme: 'plain', styles: { fontSize: 8.6, cellPadding: 1.4 }, columnStyles: { 0: { cellWidth: 42, textColor: 90 } },
    body: [['Beneficiary', b.beneficiary || sup?.name], ['Bank', b.bank], ['Branch / address', b.branch], ['Account no.', b.account], ['IFSC code', b.ifsc], ['SWIFT code', b.swift], ['MICR code', b.micr]].map(([k, v]) => [k, v || '—']) })
  y = doc.lastAutoTable.finalY + 18
  const W = doc.internal.pageSize.getWidth()
  doc.setDrawColor(150); doc.line(W - 72, y, W - 12, y); doc.setFontSize(8); doc.setTextColor(90); doc.text('For ' + (sup?.name || 'the seller'), W - 72, y + 4.5)
  footer(doc, `Proforma invoice ${pi.no || ''} · ${imp.no}`)
  save(doc, `Proforma ${pi.no || imp.no}`)
}
