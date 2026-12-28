// One "sale" = the chain Order → Challan → Invoice → Paid, built from the documents.
// Quotations and returns are not steps: quotations live in their own tab, returns show as a badge.
import { docTotals } from './calc.js'
import { curStep, stepTitle } from './route.js'
import { godownName } from './stock.js'
import { todayISO, addDays, daysBetween, fmtDate } from '../lib/format.js'

export const SALE_STEPS = ['Order', 'Challan', 'Invoice', 'Paid']

// receipts and returns settle each customer's oldest bills first (same rule as ageing)
export function paidByInvoice(s) {
  const v = s.company.vat, out = {}
  const credit = {}
  s.payments.forEach(p => { if (p.kind === 'in' && p.cheque?.status !== 'Bounced') credit[p.partnerId] = (credit[p.partnerId] || 0) + p.amount })
  s.docs.forEach(d => { if (d.kind === 'SR') credit[d.partnerId] = (credit[d.partnerId] || 0) + docTotals(d, v).total })
  s.docs.filter(d => d.kind === 'INV').sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no)).forEach(d => {
    const total = docTotals(d, v).total, have = credit[d.partnerId] || 0, used = Math.min(total, have)
    credit[d.partnerId] = have - used
    out[d.id] = { total, paid: used, left: total - used < 0.5 ? 0 : total - used }
  })
  return out
}

const waitWho = st => stepTitle(st).replace(/ (approves|packs|invoices)$/, '')

export function buildSales(s) {
  const v = s.company.vat, today = todayISO(), pay = paidByInvoice(s)
  const docs = s.docs.filter(d => d.opening == null), P = Object.fromEntries(s.partners.map(p => [p.id, p]))
  const byId = Object.fromEntries(s.docs.map(d => [d.id, d]))
  const items = Object.fromEntries(s.items.map(i => [i.id, i]))
  const dcOf = {}, invOf = {}, srOf = {}
  docs.forEach(d => {
    if (d.kind === 'DC' && d.baseId) dcOf[d.baseId] = d
    if (d.kind === 'SR' && d.baseId) (srOf[d.baseId] = srOf[d.baseId] || []).push(d)
  })
  docs.forEach(d => {
    if (d.kind !== 'INV') return
    const b = d.baseId && byId[d.baseId]
    const so = d.soId || (b?.kind === 'DC' ? b.baseId : b?.kind === 'SO' ? b.id : null) // older invoices point straight at the order
    if (so) invOf[so] = d
  })
  const make = (so, dc, inv) => {
    const p = P[(inv || so).partnerId] || {}
    const ret = inv ? srOf[inv.id] || [] : []
    const qt = so?.baseId && byId[so.baseId]?.kind === 'QT' ? byId[so.baseId] : null
    const total = docTotals(inv || so, v).total
    const x = { id: (so || inv).id, so, dc, inv, qt, returns: ret, partnerId: (inv || so).partnerId, salesmanId: (inv || so).salesmanId, date: (so || inv).date, total, direct: !so, skip: !so ? [0, 1] : inv && !dc ? [1] : [], paid: 0, left: 0 }
    if (so?.status === 'Rejected') return { ...x, stage: 'rejected', cur: -1, note: so.note || '' }
    if (!inv && !dc) {
      const st = curStep(s, so)
      if (st?.kind === 'review') return { ...x, stage: 'approve', cur: 0, st, sub: 'Waiting ' + waitWho(st).toLowerCase(), next: waitWho(st) + ' approval' }
      const short = so.lines.filter(l => (items[l.itemId]?.stock?.[so.godown] || 0) < l.qty).length
      return { ...x, stage: 'pack', cur: 0, st, short, sub: 'Store packing' + (short ? ` · ${short} short` : ''), next: 'Pack · ' + godownName(s, so.godown) }
    }
    if (!inv) {
      const st = so && curStep(s, so), days = daysBetween(dc.date, today)
      if (st?.kind === 'review') return { ...x, stage: 'approve', cur: 2, st, days, sub: 'Waiting ' + waitWho(st).toLowerCase(), next: waitWho(st) + ' approval (after packing)' }
      return { ...x, stage: 'bill', cur: 2, days, sub: days ? `${days} day${days > 1 ? 's' : ''} unbilled` : 'Packed today', next: 'Raise invoice' }
    }
    const pp = pay[inv.id] || { paid: 0, left: total }
    const due = addDays(inv.date, p.terms ?? 45), late = Math.max(0, daysBetween(due, today))
    const y = { ...x, paid: pp.paid, left: pp.left, due, late }
    if (pp.left <= 0) return { ...y, stage: 'done', cur: 4 }
    return { ...y, stage: 'unpaid', cur: 3, sub: late ? `${late} day${late > 1 ? 's' : ''} late` : pp.paid ? `Paid ${Math.round(pp.paid).toLocaleString('en-IN')}` : 'Due ' + fmtDate(due), next: late ? 'Collect' : 'Payment due' }
  }
  const out = docs.filter(d => d.kind === 'SO').map(so => make(so, dcOf[so.id], invOf[so.id]))
  const linked = new Set(Object.values(invOf).map(d => d.id))
  docs.filter(d => d.kind === 'INV' && !linked.has(d.id)).forEach(inv => out.push(make(null, null, inv)))
  return out
}

// newest document gives the card its name; the order number stays beside it
export const saleTitle = x => (x.inv || x.dc || x.so).no
export const saleSub = x => [x.inv || x.dc ? x.so?.no : null, x.qt?.no].filter(Boolean).join(' · ')
export const isActive = x => x.stage !== 'done' && x.stage !== 'rejected'
export const salePath = x => x.direct ? 'Counter sale → ' + (x.left > 0 ? 'unpaid' : 'Paid')
  : x.stage === 'rejected' ? 'Order → Rejected' : ['Order', x.dc && 'Challan', x.inv && 'Invoice', x.stage === 'done' && 'Paid'].filter(Boolean).join(' → ')
