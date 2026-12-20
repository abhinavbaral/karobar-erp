// Derived numbers. Nothing here mutates state; the UI and actions both read from these.
import { sum, daysBetween, todayISO } from '../lib/format.js'
import { USERS } from './seed.js'

export const lineNet = l => l.qty * l.price * (1 - (l.disc || 0) / 100)

export function docTotals(doc, vat = 0.13) {
  if (doc.opening != null) return { sub: doc.opening, disc: 0, tax: 0, total: doc.opening }
  const gross = sum(doc.lines, l => l.qty * l.price)
  const sub = sum(doc.lines, lineNet)
  const tax = sub * vat
  return { gross, disc: gross - sub, sub, tax, total: sub + tax }
}

export const itemMap = s => Object.fromEntries(s.items.map(i => [i.id, i]))
export const partnerMap = s => Object.fromEntries(s.partners.map(p => [p.id, p]))
export const totalStock = it => sum(Object.values(it.stock))

export function customerBalance(s, pid) {
  const inv = sum(s.docs.filter(d => d.kind === 'INV' && d.partnerId === pid), d => docTotals(d, s.company.vat).total)
  const paid = sum(s.payments.filter(p => p.kind === 'in' && p.partnerId === pid), p => p.amount)
  return inv - paid
}

export function supplierBalance(s, pid) {
  const opening = s.partners.find(p => p.id === pid)?.openingPayable || 0
  const bought = sum(s.imports.filter(i => i.supplierId === pid && i.stage === 'Received'), i => i.lc.amountInr * s.company.inrRate)
  const paid = sum(s.payments.filter(p => p.kind === 'out' && p.partnerId === pid), p => p.amount)
  return opening + bought - paid
}

// FIFO: receipts settle the oldest invoices first
export function aging(s, pid) {
  const today = todayISO()
  const invs = s.docs.filter(d => d.kind === 'INV' && d.partnerId === pid).sort((a, b) => a.date.localeCompare(b.date))
  let credit = sum(s.payments.filter(p => p.kind === 'in' && p.partnerId === pid), p => p.amount)
  const b = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }
  invs.forEach(d => {
    let open = docTotals(d, s.company.vat).total
    const used = Math.min(open, credit); open -= used; credit -= used
    if (open <= 0.5) return
    const age = daysBetween(d.date, today)
    b[age <= 30 ? '0-30' : age <= 60 ? '31-60' : age <= 90 ? '61-90' : '90+'] += open
  })
  return b
}

export function needsOwner(s, doc) {
  const reasons = []
  const maxDisc = Math.max(0, ...doc.lines.map(l => l.disc || 0))
  if (maxDisc > s.company.ownerDiscount) reasons.push(`Discount ${maxDisc}% is above the ${s.company.ownerDiscount}% limit`)
  const p = s.partners.find(x => x.id === doc.partnerId)
  if (p?.creditLimit) {
    const after = customerBalance(s, p.id) + docTotals(doc, s.company.vat).total
    if (after > p.creditLimit) reasons.push(`Credit limit crossed: balance after order ${Math.round(after / 1000)}k vs limit ${Math.round(p.creditLimit / 1000)}k`)
  }
  return reasons
}

export function landed(s, imp) {
  const rate = s.company.inrRate
  const goods = sum(imp.lines, l => l.qty * l.inrRate * rate)
  // Customs VAT is input tax (claimable), so it is not part of inventory cost
  const capitalised = sum(imp.expenses.filter(e => e.name !== 'Customs VAT'), e => +e.amt || 0)
  const vatPaid = sum(imp.expenses.filter(e => e.name === 'Customs VAT'), e => +e.amt || 0)
  const rows = imp.lines.map(l => {
    const value = l.qty * l.inrRate * rate
    const share = goods ? capitalised * value / goods : 0
    return { ...l, value, share, unit: (value + share) / l.qty }
  })
  return { goods, capitalised, vatPaid, total: goods + capitalised, rows, pct: goods ? capitalised / goods : 0 }
}

export const stockValue = s => sum(s.items, i => totalStock(i) * i.cost)

export const IMPORT_STAGES = ['PO sent', 'Proforma', 'LC opened', 'Dispatched', 'At customs', 'Cleared', 'Received']
export const SO_FLOW = ['Pending Supervisor', 'Pending Owner', 'To Pick', 'To Bill', 'Invoiced']

// Double-entry journal derived from documents (what a real ERP would post on save)
export function journal(s) {
  const v = s.company.vat, rows = []
  const P = partnerMap(s)
  s.docs.filter(d => d.kind === 'INV').forEach(d => {
    const t = docTotals(d, v)
    if (d.opening != null) { rows.push({ date: d.date, ref: d.no, text: 'Opening balance ' + P[d.partnerId]?.name, lines: [['Sundry Debtors', t.total, 0], ['Opening Balance Equity', 0, t.total]] }); return }
    const I = itemMap(s), cogs = sum(d.lines, l => l.qty * (I[l.itemId]?.cost || 0))
    rows.push({ date: d.date, ref: d.no, text: 'Sales to ' + P[d.partnerId]?.name, lines: [['Sundry Debtors', t.total, 0], ['Sales — Spare Parts', 0, t.sub], ['VAT Payable (Output)', 0, t.tax], ['Cost of Goods Sold', cogs, 0], ['Inventory', 0, cogs]] })
  })
  s.payments.forEach(p => {
    const acc = p.mode === 'Cash' ? 'Cash in Hand' : 'Bank — NIC Asia'
    if (p.kind === 'in') rows.push({ date: p.date, ref: p.no, text: 'Receipt from ' + P[p.partnerId]?.name, lines: [[acc, p.amount, 0], ['Sundry Debtors', 0, p.amount]] })
    else rows.push({ date: p.date, ref: p.no, text: 'Payment to ' + P[p.partnerId]?.name, lines: [['Sundry Creditors (Import)', p.amount, 0], [p.mode === 'LC' ? 'Bank — LC Margin / TR Loan' : acc, 0, p.amount]] })
  })
  s.imports.filter(i => i.stage === 'Received').forEach(i => {
    const L = landed(s, i)
    rows.push({ date: i.receivedOn, ref: 'GRN ' + i.no, text: 'Import received — ' + P[i.supplierId]?.name, lines: [['Inventory', L.total, 0], ['VAT Receivable (Input)', L.vatPaid, 0], ['Sundry Creditors (Import)', 0, L.goods], ['Clearing & Duty Payable', 0, L.capitalised + L.vatPaid]] })
  })
  // opening stock, so Inventory never runs negative and the balance sheet balances
  const cogsAll = sum(rows.flatMap(r => r.lines.filter(l => l[0] === 'Cost of Goods Sold')), l => l[1])
  const grnAll = sum(rows.flatMap(r => r.ref.startsWith('GRN') ? r.lines.filter(l => l[0] === 'Inventory') : []), l => l[1])
  const openStock = Math.round(stockValue(s) + cogsAll - grnAll)
  const first = rows.reduce((m, r) => r.date < m ? r.date : m, '9999')
  if (openStock > 0) rows.push({ date: first, ref: 'OPEN-STOCK', text: 'Opening stock', lines: [['Inventory', openStock, 0], ['Opening Balance Equity', 0, openStock]] })
  return rows.sort((a, b) => b.date.localeCompare(a.date))
}

export const ACCOUNT_TYPE = {
  'Sundry Debtors': 'Asset', Inventory: 'Asset', 'Cash in Hand': 'Asset', 'Bank — NIC Asia': 'Asset', 'VAT Receivable (Input)': 'Asset',
  'Sundry Creditors (Import)': 'Liability', 'VAT Payable (Output)': 'Liability', 'Clearing & Duty Payable': 'Liability', 'Bank — LC Margin / TR Loan': 'Liability',
  'Opening Balance Equity': 'Equity', 'Sales — Spare Parts': 'Income', 'Cost of Goods Sold': 'Expense',
}

// FIFO settlement: when (if ever) each invoice of a customer was fully paid
export function settle(s, pid) {
  const invs = s.docs.filter(d => d.kind === 'INV' && d.partnerId === pid).sort((a, b) => a.date.localeCompare(b.date))
    .map(d => ({ d, amt: docTotals(d, s.company.vat).total, open: docTotals(d, s.company.vat).total, paidOn: null }))
  const rcs = s.payments.filter(p => p.kind === 'in' && p.partnerId === pid).sort((a, b) => a.date.localeCompare(b.date))
  let k = 0
  rcs.forEach(r => {
    let left = r.amount
    while (left > 0.5 && k < invs.length) {
      const use = Math.min(left, invs[k].open); invs[k].open -= use; left -= use
      if (invs[k].open <= 0.5) { invs[k].paidOn = r.date; k++ }
    }
  })
  return invs
}

export function trialBalance(s) {
  const acc = {}
  journal(s).forEach(j => j.lines.forEach(([a, dr, cr]) => { acc[a] = acc[a] || { dr: 0, cr: 0 }; acc[a].dr += dr; acc[a].cr += cr }))
  return Object.entries(acc).map(([name, { dr, cr }]) => ({ name, dr: dr > cr ? dr - cr : 0, cr: cr > dr ? cr - dr : 0 })).sort((a, b) => a.name.localeCompare(b.name))
}

// people: fixed staff logins + the salesman master (which the owner can add to)
export const users = s => [...USERS.filter(u => u.role !== 'Salesman'), ...(s.salesmen || []).map(m => ({ id: m.id, name: m.name, role: 'Salesman', active: m.active }))]
export const salesmen = (s, activeOnly) => (s.salesmen || []).filter(m => !activeOnly || m.active)
export const userName = (s, id) => users(s).find(u => u.id === id)?.name
const SM_COLORS = ['#C41C24', '#1f6feb', '#d97706', '#14946a', '#7a4bd1', '#d4477a', '#0891b2', '#65a30d']
export const smColor = (s, id) => SM_COLORS[Math.max(0, (s.salesmen || []).findIndex(m => m.id === id)) % SM_COLORS.length]
