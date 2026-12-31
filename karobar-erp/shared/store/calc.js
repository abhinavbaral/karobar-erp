// Derived numbers. Nothing here mutates state; the UI and actions both read from these.
import { fyStart } from '../lib/bs.js'
import { natureType, isGross } from './groups.js'
import { sum, daysBetween, todayISO } from '../lib/format.js'
import { USERS } from './seed.js'

export const lineNet = l => l.qty * l.price * (1 - (l.disc || 0) / 100)

export function docTotals(doc, vat = 0.13) {
  if (doc.opening != null) return { sub: doc.opening, disc: 0, tax: 0, total: doc.opening }
  if (doc.fixed) return doc.fixed // a voucher from the books: its own totals (Tally's discounts and rounding included)
  const gross = sum(doc.lines, l => l.qty * l.price)
  const sub = sum(doc.lines, lineNet)
  // a line carries its item's own VAT rate when it isn't the standard one (exempt items: 0)
  const tax = sum(doc.lines, l => lineNet(l) * (l.vat != null ? l.vat : vat))
  return { gross, disc: gross - sub, sub, tax, total: sub + tax }
}

export const itemMap = s => Object.fromEntries(s.items.map(i => [i.id, i]))
export const partnerMap = s => Object.fromEntries(s.partners.map(p => [p.id, p]))
export const totalStock = it => sum(Object.values(it.stock))

// PDC: a customer's cheque not yet cleared (In hand or Deposited). It is kept and shown, but a customer has paid only
// once it clears, so outstanding, aging, overdue bills and the credit limit leave it out.
export const isPdc = p => p.kind === 'in' && (p.mode === 'Cheque' || p.mode === 'Online') && !!p.cheque && ['In hand', 'Deposited'].includes(p.cheque.status || 'In hand')
const counted = p => p.kind === 'in' && p.cheque?.status !== 'Bounced' && !isPdc(p)
/** the PDC a customer has given that hasn't cleared: { list, total } */
export function pdcOf(s, pid) {
  const list = (s.payments || []).filter(p => p.partnerId === pid && isPdc(p)).sort((a, b) => (a.cheque.date || '').localeCompare(b.cheque.date || ''))
  return { list, total: sum(list, p => p.amount) }
}
/** every PDC on hand, cheque date first */
export const allPdc = s => (s.payments || []).filter(isPdc).sort((a, b) => (a.cheque.date || '').localeCompare(b.cheque.date || ''))

export function customerBalance(s, pid) {
  const inv = sum(s.docs.filter(d => d.kind === 'INV' && d.partnerId === pid), d => docTotals(d, s.company.vat).total)
  const paid = sum(s.payments.filter(p => counted(p) && p.partnerId === pid), p => p.amount)
  const returned = sum(s.docs.filter(d => d.kind === 'SR' && d.partnerId === pid), d => docTotals(d, s.company.vat).total)
  return inv - paid - returned
}

// what L/C posts paid the vendor for an import (trust receipt loan, margin used)
export const importJvPaid = (s, imp) => sum((s.journals || []).filter(j => j.importId === imp.id), j => sum(j.lines.filter(l => l[0] === 'Sundry Creditors (Import)'), l => l[1] - l[2]))

export function supplierBalance(s, pid) {
  const opening = s.partners.find(p => p.id === pid)?.openingPayable || 0
  const mine = s.imports.filter(i => i.supplierId === pid && i.stage === 'Received')
  // a local vendor is owed the bill's VAT as well (an importer's VAT goes to customs)
  const bought = sum(mine, i => isLocal(i) ? localBilled(s, i) + landed(s, i).vatPaid : landed(s, i).goods) - sum(mine, i => sum(i.returns || [], r => returnValue(s, i, r) * (isLocal(i) ? 1 + localVatRate(s, i) : 1)))
  const paid = sum(s.payments.filter(p => p.kind === 'out' && p.partnerId === pid), p => p.amount)
  return opening + bought - paid - sum(s.imports.filter(i => i.supplierId === pid), i => importJvPaid(s, i))
}

// FIFO: receipts settle the oldest invoices first
export function aging(s, pid) {
  const today = todayISO()
  const invs = s.docs.filter(d => d.kind === 'INV' && d.partnerId === pid).sort((a, b) => a.date.localeCompare(b.date))
  let credit = sum(s.payments.filter(p => counted(p) && p.partnerId === pid), p => p.amount) + sum(s.docs.filter(d => d.kind === 'SR' && d.partnerId === pid), d => docTotals(d, s.company.vat).total)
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

// price history for an item: what we paid (supplier rate and landed cost per piece) and what we sold at
export function priceHistory(s, itemId) {
  const P = Object.fromEntries(s.partners.map(p => [p.id, p])), v = s.company.vat
  const buys = s.imports.filter(i => i.lines.some(l => l.itemId === itemId) && ['Received'].includes(i.stage)).map(i => { const l = i.lines.find(x => x.itemId === itemId), r = landed(s, i).rows.find(x => x.itemId === itemId)
    return { date: i.receivedOn || i.date, ref: i.no, party: P[i.supplierId]?.name, qty: l.qty, inr: l.inrRate, landed: r?.unit || 0 } }).sort((a, b) => b.date.localeCompare(a.date))
  const sells = s.docs.filter(d => d.kind === 'INV' && d.opening == null).flatMap(d => d.lines.filter(l => l.itemId === itemId && l.qty > 0).map(l => ({ date: d.date, ref: d.no, partnerId: d.partnerId, party: P[d.partnerId]?.name, qty: l.qty, list: l.price, disc: l.disc || 0, net: lineNet(l) / l.qty })))
    .sort((a, b) => b.date.localeCompare(a.date))
  return { buys, sells }
}
export const lastSoldTo = (s, partnerId, itemId) => priceHistory(s, itemId).sells.find(x => x.partnerId === partnerId)

// unpaid invoices oldest first, after payments and returns are set against the oldest bills
export function openInvoices(s, pid) {
  const today = todayISO()
  const invs = s.docs.filter(d => d.kind === 'INV' && d.partnerId === pid).sort((a, b) => a.date.localeCompare(b.date))
  let credit = sum(s.payments.filter(p => counted(p) && p.partnerId === pid), p => p.amount) + sum(s.docs.filter(d => d.kind === 'SR' && d.partnerId === pid), d => docTotals(d, s.company.vat).total)
  const out = []
  invs.forEach(d => { let open = docTotals(d, s.company.vat).total; const used = Math.min(open, credit); open -= used; credit -= used; if (open > 0.5) out.push({ d, open, age: daysBetween(d.date, today) }) })
  return out
}

export function needsOwner(s, doc) {
  const reasons = []
  const maxDisc = Math.max(0, ...doc.lines.map(l => l.disc || 0))
  if (maxDisc > s.company.ownerDiscount) reasons.push(`Discount ${maxDisc}% is above the ${s.company.ownerDiscount}% limit`)
  const p = s.partners.find(x => x.id === doc.partnerId)
  if (p?.creditLimit && doc.payMode !== 'cash') { // a cash sale is paid when it's invoiced
    const after = customerBalance(s, p.id) + docTotals(doc, s.company.vat).total
    if (after > p.creditLimit) reasons.push(`Credit limit crossed: balance after order ${Math.round(after / 1000)}k vs limit ${Math.round(p.creditLimit / 1000)}k`)
  }
  const od = p?.creditCheck && doc.payMode !== 'cash' ? overdueBills(s, p) : []
  if (od.length) reasons.push(`${od.length} bill${od.length === 1 ? '' : 's'} overdue (Rs ${Math.round(sum(od, b => b.open)).toLocaleString('en-IN')}), oldest ${Math.max(...od.map(b => b.late))} days past due — credit days ${p.terms ?? 45}`)
  return reasons
}

/** a customer's bills past their due date: the cloud's bill-by-bill when there is one, else invoices matched oldest first */
export function overdueBills(s, p) {
  const t = todayISO()
  const bills = s.cloudBills ? s.cloudBills.bills.filter(b => b.partnerId === p.id && !b.advance && b.due)
    : settle(s, p.id).filter(x => x.open > 0.5).map(x => ({ bill: x.d.no, open: x.open, due: addDaysISO(x.d.date, p.terms ?? 45) }))
  return bills.filter(b => b.due < t && b.open > 0.5).map(b => ({ ...b, late: daysBetween(b.due, t) }))
}
const addDaysISO = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + Number(n || 0)); return x.toISOString().slice(0, 10) }

// Landing cost sheet. Rate is per shipment.
// Customs VAT is input tax (claimable), so it is never part of stock cost.
// Customs VAT is fixed: always input VAT, an exact amount per shipment (from its PP), never spread into cost
export const CUSTOMS_VAT = 'Customs VAT'
export const isInputVat = e => e.name === CUSTOMS_VAT || !!e.vat
// a local purchase's VAT is on the vendor's own bill (owed to the vendor, not to customs)
export const LOCAL_VAT = 'VAT on bill'
export const isLocal = imp => imp?.kind === 'local'
// every import carries a Customs VAT line, first in its cost sheet
export const withCustomsVat = exps => exps.some(e => e.name === CUSTOMS_VAT) ? exps.map(e => e.name === CUSTOMS_VAT ? { ...e, vat: true } : e) : [{ name: CUSTOMS_VAT, amt: 0, vat: true }, ...exps]
// Customs duty is part of stock cost; it is a % of the goods value (assessable value), or a typed amount
export const CUSTOMS_DUTY = 'Customs duty'
export const withCustomsDuty = exps => exps.some(e => e.name === CUSTOMS_DUTY) ? exps : [...exps.filter(e => e.name === CUSTOMS_VAT), { name: CUSTOMS_DUTY, amt: 0, pct: '', vat: false }, ...exps.filter(e => e.name !== CUSTOMS_VAT)]
export const isFixedCost = e => e.name === CUSTOMS_VAT || e.name === CUSTOMS_DUTY
// Each cost spreads over the parts by its own basis, as in the Clearing app:
//   each - the amount on every part line   value - by share of NPR value   only - typed per part
//   weight - by share of weight            ctn - by share of cartons
// Older orders had one basis for the whole sheet (imp.costBasis); a cost without its own uses that.
export const COST_BASES = [['each', 'Each', 'Same amount on every part'], ['value', 'Value', 'Divide by value'], ['only', 'Only', 'Typed per part'], ['weight', 'Weight', 'Divide by weight'], ['ctn', 'Cartoon', 'Divide by cartons']]
export const costBasis = (imp, e) => e.basis || (imp.costBasis === 'weight' ? 'weight' : imp.costBasis === 'qty' ? 'qty' : 'value')
export function landed(s, imp) {
  const rate = isLocal(imp) ? 1 : +imp.inrRate || s.company.inrRate
  const goods = sum(imp.lines, l => l.qty * l.inrRate * rate)
  const W = sum(imp.lines, l => +l.weight || 0), C = sum(imp.lines, l => +l.ctn || 0), Q = sum(imp.lines, l => l.qty)
  const costs = imp.expenses.filter(e => !isInputVat(e))
  const vatPaid = sum(imp.expenses.filter(isInputVat), e => +e.amt || 0)
  const part = (e, l, value) => {
    const b = costBasis(imp, e), amt = +e.amt || 0
    if (b === 'each') return amt
    if (b === 'only') return +(e.only?.[l.itemId]) || 0
    if (b === 'weight') return W ? (+l.weight || 0) / W * amt : 0
    if (b === 'ctn') return C ? (+l.ctn || 0) / C * amt : 0
    if (b === 'qty') return Q ? l.qty / Q * amt : 0
    return goods ? value / goods * amt : 0
  }
  const rows = imp.lines.map(l => {
    const value = l.qty * l.inrRate * rate, vals = {}
    costs.forEach(e => { vals[e.name] = part(e, l, value) })
    const share = sum(Object.values(vals), v => v)
    return { ...l, value, vals, share, total: value + share, unit: l.qty ? (value + share) / l.qty : 0 }
  })
  const capitalised = sum(rows, r => r.share)
  const colTotals = Object.fromEntries(costs.map(e => [e.name, sum(rows, r => r.vals[e.name])]))
  // a cost spread by weight or cartons with none entered adds nothing: say so
  const unspread = costs.filter(e => (+e.amt || 0) > 0 && ((costBasis(imp, e) === 'weight' && !W) || (costBasis(imp, e) === 'ctn' && !C)))
  return { rate, goods, capitalised, vatPaid, total: goods + capitalised, rows, colTotals, unspread, weight: W, ctn: C, pct: goods ? capitalised / goods : 0 }
}
// value of goods actually received (short-received lines are claimed back from the vendor)
export function receivedValue(s, imp) {
  const L = landed(s, imp), got = imp.entry?.received || {}
  return sum(L.rows, r => (got[r.itemId] ?? r.qty) * r.unit)
}

// ---- 7-step purchase flow
export const PO_STEPS = ['Purchase order', 'Proforma invoice', 'L/C Open', 'Tracking', 'Custom sheet', 'Purchase entry', 'L/C closed', 'Purchase return']
export const STEP_DONE = 7 // all required steps done; purchase return (index 7) is optional
export const lcClosed = imp => imp.lc?.mode === 'TT' || imp.lc?.status === 'Retired'
export const TRACK = [['dispatched', 'Dispatched'], ['transit', 'In transit'], ['border', 'At border'], ['customs', 'Customs clearing'], ['cleared', 'Cleared']]
// index of the step that needs doing next (7 = all done, returns optional)
// a local purchase: Purchase order → Goods received (GRN no.) → Purchase entry → (Purchase return)
export const LOCAL_STEPS = ['Purchase order', 'Goods received (GRN)', 'Purchase entry', 'Purchase return']
export const LOCAL_DONE = 3
export function localStep(imp) {
  if (imp.po?.status !== 'Sent') return 0
  if (!imp.grn?.no) return 1
  if (imp.stage !== 'Received') return 2
  return 3
}
export const LOCAL_STAGES = ['PO sent', 'Cleared', 'Received']
export const LOCAL_STAGE_NAMES = { 'PO sent': 'Ordered', Cleared: 'Goods received', Received: 'Entered' }
export function poStep(imp) {
  if (isLocal(imp)) { const k = localStep(imp); return k === 3 ? STEP_DONE : k === 2 ? 5 : k } // in the import's numbering, for lists and the cockpit
  if (imp.po?.status !== 'Sent') return 0
  if (!imp.pi?.accepted) return 1
  if (!(imp.lc?.mode === 'TT' ? imp.lc.ttPaidOn : ['Opened', 'Amended', 'Retired'].includes(imp.lc?.status))) return 2
  // tracking doesn't hold the order back: with the L/C opened it can go on to the custom sheet
  if (!imp.costLocked) return 4
  if (imp.stage !== 'Received') return 5
  if (!lcClosed(imp)) return 6
  return 7
}
// keep the older single `stage` field in step with the flow (cockpit, reports and inventory read it)
export function stageOf(imp) {
  if (imp.stage === 'Received') return 'Received'
  if (isLocal(imp)) return imp.grn?.no ? 'Cleared' : 'PO sent'
  const e = imp.tracking?.events || {}
  if (e.cleared) return 'Cleared'
  if (e.border || e.customs) return 'At customs'
  if (e.dispatched || e.transit) return 'Dispatched'
  if (['Opened', 'Amended'].includes(imp.lc?.status) || imp.lc?.ttPaidOn) return 'LC opened'
  if (imp.pi?.accepted || imp.pi?.no) return 'Proforma'
  return 'PO sent'
}
// a shortage claim (goods never received) as against a purchase return (goods sent back); older docs held both kinds of line
export const isClaim = r => r.type === 'claim' || (!r.type && r.lines.every(l => l.reason === 'Short received'))
// a local bill's VAT as a share of its goods (returns give the VAT back too)
// a local vendor bills only what came: rupee value of the goods received
export const localBilled = (s, imp) => sum(imp.lines, l => (imp.entry?.received?.[l.itemId] ?? l.qty) * l.inrRate)
export const localVatRate = (s, imp) => { const L = landed(s, imp), b = imp.entry ? localBilled(s, imp) : L.goods; return b ? L.vatPaid / b : 0 }
export const returnValue = (s, imp, r) => sum(r.lines, l => l.qty * (imp.lines.find(x => x.itemId === l.itemId)?.inrRate || 0) * (+imp.inrRate || s.company.inrRate))

// fill in the step data for shipments made before the 7-step flow (safe to run repeatedly)
export function normalizeImport(imp, s) {
  if (imp.flow === 2) return imp
  const at = ['PO sent', 'Proforma', 'LC opened', 'Dispatched', 'At customs', 'Cleared', 'Received'].indexOf(imp.stage)
  const plus = (d, n) => { const t = new Date(d + 'T00:00:00'); t.setDate(t.getDate() + n); return t.toISOString().slice(0, 10) }
  const ev = {}
  if (at >= 3) { ev.dispatched = plus(imp.date, 18); ev.transit = plus(imp.date, 19) }
  if (at >= 4) { ev.border = plus(imp.date, 24); ev.customs = plus(imp.date, 25) }
  if (at >= 5) ev.cleared = imp.receivedOn ? plus(imp.receivedOn, -1) : plus(imp.date, 28)
  return {
    ...imp, flow: 2, inrRate: imp.inrRate || s.company.inrRate, costBasis: imp.costBasis || 'value',
    po: imp.po || { status: at >= 0 ? 'Sent' : 'Draft', sentOn: imp.date, terms: 'FOR border, Indian side', payment: 'Irrevocable LC at sight', expected: imp.eta || '' },
    poLines: imp.poLines || imp.lines.map(l => ({ ...l })),
    pi: imp.pi || (at >= 1 ? { no: 'PI/' + imp.no.replace('IMP-', ''), date: plus(imp.date, 3), validTill: plus(imp.date, 33), accepted: true } : { no: '', date: '', validTill: '', accepted: false }),
    lc: { mode: 'LC', ttPaidOn: '', applied: imp.lc.opened ? plus(imp.lc.opened, -2) : '', lastShipment: imp.lc.expiry ? plus(imp.lc.expiry, -21) : '', usance: 0, maturity: '', loanDue: '', ...imp.lc },
    tracking: imp.tracking || { invoiceNo: at >= 3 ? 'CI-' + imp.no.slice(4) : '', transporter: at >= 3 ? 'Shree Ganesh Roadlines' : '', lrNo: at >= 3 ? 'LR-' + (5500 + +imp.no.slice(4)) : '', vehicle: '', cartons: '', weight: '', ppNo: at >= 5 ? 'PP-' + (7700 + +imp.no.slice(4)) : '', docs: {}, events: ev },
    costLocked: imp.costLocked ?? at >= 6,
    entry: imp.entry || (at >= 6 ? { billNo: 'INV-' + imp.no.slice(4), date: imp.receivedOn, godown: imp.godown, received: Object.fromEntries(imp.lines.map(l => [l.itemId, l.qty])) } : null),
    returns: imp.returns || [],
  }
}
export const stockValue = s => sum(s.items, i => totalStock(i) * i.cost)

export const IMPORT_STAGES = ['PO sent', 'Proforma', 'LC opened', 'Dispatched', 'At customs', 'Cleared', 'Received']
export const SO_FLOW = ['Pending Supervisor', 'Pending Owner', 'To Pick', 'To Bill', 'Invoiced']

// Bank accounts: each one is its own ledger ("Bank — NIC Asia Current")
export const bankAccounts = s => s.bankAccounts || []
export const defaultBank = s => bankAccounts(s).find(b => b.isDefault) || bankAccounts(s)[0]
export const bankLedger = (s, id) => { const b = bankAccounts(s).find(x => x.id === id) || defaultBank(s); return b ? 'Bank — ' + b.name : 'Bank' }
export const bankLabel = b => b.name + (b.last4 ? ' ••' + b.last4 : '')
// the account at the L/C's opening bank, else the default one
export const bankFor = (s, bankName) => bankAccounts(s).find(b => b.type !== 'Loan' && bankName && b.bank && bankName.toLowerCase().startsWith(b.bank.toLowerCase().split(' ')[0])) || defaultBank(s)
const payLedger = (s, x) => x.mode === 'Cash' ? 'Cash in Hand' : bankLedger(s, x.bankId)

// Double-entry journal derived from documents (what a real ERP would post on save)
export function journal(s) {
  const v = s.company.vat, rows = []
  const P = partnerMap(s)
  s.docs.filter(d => d.kind === 'INV').forEach(d => {
    const t = docTotals(d, v)
    if (d.opening != null) { rows.push({ date: d.date, ref: d.no, text: 'Opening balance ' + P[d.partnerId]?.name, lines: [['Sundry Debtors', t.total, 0], ['Opening Balance Equity', 0, t.total]] }); return }
    const I = itemMap(s), cogs = sum(d.lines, l => l.qty * (I[l.itemId]?.cost || 0))
    // sales go to each item's own sales ledger ("Sales count in"), else Sales — Spare Parts
    const by = {}; d.lines.forEach(l => { const a = I[l.itemId]?.salesLedger || 'Sales — Spare Parts'; by[a] = (by[a] || 0) + lineNet(l) })
    const salesLines = d.opening != null ? [['Sales — Spare Parts', 0, t.sub]] : Object.entries(by).map(([a, v]) => [a, 0, v])
    rows.push({ date: d.date, ref: d.no, text: 'Sales to ' + P[d.partnerId]?.name, lines: [['Sundry Debtors', t.total, 0], ...salesLines, ['VAT Payable (Output)', 0, t.tax], ['Cost of Goods Sold', cogs, 0], ['Inventory', 0, cogs]] })
  })
  ;(s.expenses || []).forEach(e => {
    const acc = payLedger(s, e)
    rows.push({ date: e.date, ref: e.no, text: e.category + ' — ' + (e.paidTo || ''), lines: [['Expense — ' + e.category, e.amount, 0], ['VAT Receivable (Input)', e.vat || 0, 0], [acc, 0, e.amount + (e.vat || 0)]] })
  })
  // cash a salesman handed to the office / paid into the bank, and his approved field expenses (paid out of that cash)
  ;(s.handovers || []).forEach(h => rows.push({ date: h.date, ref: h.no, text: 'Cash handed over by ' + (userName(s, h.salesmanId) || 'salesman'), lines: [[h.to === 'Bank' ? bankLedger(s, h.bankId) : 'Cash in Hand', h.amount, 0], ['Cash with salesmen', 0, h.amount]] }))
  ;(s.fieldExpenses || []).filter(e => e.status === 'Approved').forEach(e => rows.push({ date: e.date, ref: e.no, text: `${e.category} — ${userName(s, e.salesmanId) || 'salesman'}${e.note ? ' · ' + e.note : ''}`, lines: [['Expense — Field ' + e.category.toLowerCase(), e.amount, 0], ['Cash with salesmen', 0, e.amount]] }))
  s.docs.filter(d => d.kind === 'SR').forEach(d => {
    const t = docTotals(d, v), I = itemMap(s), back = sum(d.lines.filter(l => l.restock), l => l.qty * (I[l.itemId]?.cost || 0))
    rows.push({ date: d.date, ref: d.no, text: 'Sales return from ' + P[d.partnerId]?.name, lines: [['Sales Returns', t.sub, 0], ['VAT Payable (Output)', t.tax, 0], ['Sundry Debtors', 0, t.total], ['Inventory', back, 0], ['Cost of Goods Sold', 0, back]] })
  })
  s.payments.forEach(p => {
    // a salesman's collection sits in "Cash with salesmen" / "Cheques in hand" until it reaches the office or the bank
    const acc = p.kind === 'in' && p.salesmanId ? (p.mode === 'Cash' ? 'Cash with salesmen' : 'Cheques in hand') : payLedger(s, p)
    if (p.kind === 'in') rows.push({ date: p.date, ref: p.no, text: 'Receipt from ' + P[p.partnerId]?.name + (p.salesmanId ? ' (field)' : ''), lines: [[acc, p.amount, 0], ['Sundry Debtors', 0, p.amount]] })
    if (p.cheque?.status === 'Cleared') rows.push({ date: p.cheque.clearedOn || p.date, ref: p.no + '-CLR', text: `Cheque ${p.cheque.no} cleared — ${P[p.partnerId]?.name}`, lines: [[bankLedger(s, p.cheque.bankId), p.amount, 0], ['Cheques in hand', 0, p.amount]] })
    if (p.cheque?.status === 'Bounced') rows.push({ date: p.cheque.bouncedOn || p.date, ref: p.no + '-BNC', text: `Cheque ${p.cheque.no} bounced — ${P[p.partnerId]?.name}`, lines: [['Sundry Debtors', p.amount, 0], ['Cheques in hand', 0, p.amount]] })
    if (p.kind === 'out') rows.push({ date: p.date, ref: p.no, text: 'Payment to ' + P[p.partnerId]?.name, lines: [['Sundry Creditors (Import)', p.amount, 0], [p.mode === 'LC' ? 'Bank — LC Margin / TR Loan' : acc, 0, p.amount]] })
  })
  s.imports.filter(i => i.stage === 'Received').forEach(i => {
    const L = landed(s, i), got = receivedValue(s, i)
    // L/C commission posted earlier sits in its own ledger until the goods come in; the entry clears it into stock cost
    // L/C commission and amendment charges posted earlier sit in the commission ledger until the goods come in
    const cjs = (s.journals || []).filter(j => j.importId === i.id && (j.kind === 'commission' || String(j.kind).startsWith('amend')) && /Bank Commission$/.test(j.lines[0][0]))
    const comm = Math.min(sum(cjs, j => j.lines[0][1]), L.capitalised)
    const ij = (s.journals || []).find(j => j.importId === i.id && j.kind === 'insurance'), insL = insuranceLedger(i)
    const ins = ij ? Math.min(sum(ij.lines.filter(l => l[0] === insL), l => l[1]), L.capitalised - comm) : 0
    if (isLocal(i)) { // local: the vendor is owed goods + the bill's VAT; freight and other costs go to their own payable
      // the vendor bills what came (goods + the bill's VAT); freight and other costs on what came go to their own payable
      const billed = localBilled(s, i)
      rows.push({ date: i.receivedOn, ref: 'GRN ' + i.no, text: 'Purchase entry (local) — ' + P[i.supplierId]?.name + (i.entry?.billNo ? ' · bill ' + i.entry.billNo : ''), lines: [['Inventory', got, 0], ['VAT Receivable (Input)', L.vatPaid, 0], ['Sundry Creditors', 0, billed + L.vatPaid], ['Freight & purchase expenses payable', 0, got - billed]] })
      ;(i.returns || []).forEach(r => {
        const sup = returnValue(s, i, r), vat = sup * localVatRate(s, i), unit = id => L.rows.find(x => x.itemId === id)?.unit || 0
        const inv = sum(r.lines.filter(l => l.reason !== 'Short received'), l => l.qty * unit(l.itemId)), short = sum(r.lines.filter(l => l.reason === 'Short received'), l => l.qty * unit(l.itemId))
        rows.push({ date: r.date, ref: r.no, text: (isClaim(r) ? 'Shortage claim — ' : 'Purchase return — ') + P[i.supplierId]?.name + ' (' + i.no + ')', lines: [['Sundry Creditors', sup + vat, 0], ['Loss on purchase returns', inv + short - sup, 0], ['Inventory', 0, inv], ['Shortage claim (supplier)', 0, short], ['VAT Receivable (Input)', 0, vat]] })
      })
      return
    }
    rows.push({ date: i.receivedOn, ref: 'GRN ' + i.no, text: 'Purchase entry — ' + P[i.supplierId]?.name, lines: [['Inventory', got, 0], ['Shortage claim (supplier)', L.total - got, 0], ['VAT Receivable (Input)', L.vatPaid, 0], ['Sundry Creditors (Import)', 0, L.goods], ['Clearing & Duty Payable', 0, L.capitalised + L.vatPaid - comm - ins], ...(comm ? [[cjs[0].lines[0][0], 0, comm]] : []), ...(ins ? [[insL, 0, ins]] : [])] })
    ;(i.returns || []).forEach(r => {
      const sup = returnValue(s, i, r), unit = id => L.rows.find(x => x.itemId === id)?.unit || 0
      const inv = sum(r.lines.filter(l => l.reason !== 'Short received'), l => l.qty * unit(l.itemId)), short = sum(r.lines.filter(l => l.reason === 'Short received'), l => l.qty * unit(l.itemId))
      rows.push({ date: r.date, ref: r.no, text: (isClaim(r) ? 'Shortage claim — ' : 'Purchase return — ') + P[i.supplierId]?.name + ' (' + i.no + ')', lines: [['Sundry Creditors (Import)', sup, 0], ['Loss on purchase returns', inv + short - sup, 0], ['Inventory', 0, inv], ['Shortage claim (supplier)', 0, short]] })
    })
  })
  // journal vouchers: manual entries and the L/C posts (margin, commission, release)
  ;(s.journals || []).forEach(j => rows.push({ date: j.date, ref: j.no, text: j.text, lines: j.lines, jv: true }))
  // opening balances of ledgers the owner created
  ;(s.ledgers || []).filter(l => +l.opening).forEach(l => rows.push({ date: fyStart(), ref: 'OPEN-' + l.id, text: 'Opening balance ' + l.name, lines: +l.opening > 0 ? [[l.name, +l.opening, 0], ['Opening Balance Equity', 0, +l.opening]] : [['Opening Balance Equity', -l.opening, 0], [l.name, 0, -l.opening]] }))
  // bank opening balances
  bankAccounts(s).filter(b => +b.opening).forEach(b => rows.push({ date: b.openingDate || fyStart(), ref: 'OPEN-' + b.id, text: 'Opening balance ' + bankLabel(b), lines: +b.opening > 0 ? [['Bank — ' + b.name, +b.opening, 0], ['Opening Balance Equity', 0, +b.opening]] : [['Opening Balance Equity', -b.opening, 0], ['Bank — ' + b.name, 0, -b.opening]] }))
  // stock in outside a purchase order (owner / supervisor). Opening stock is left to the opening-stock line below.
  ;(s.stockIns || []).filter(x => x.type === 'other').forEach(x => { const v = Math.round(sum(x.lines, l => l.qty * l.rate)); if (v) rows.push({ date: x.date, ref: x.no, text: 'Stock in — ' + (x.note || 'outside a purchase order'), lines: [['Inventory', v, 0], ['Stock Adjustment', 0, v]] }) })
  // opening stock, so Inventory never runs negative and the balance sheet balances
  const cogsAll = sum(rows.flatMap(r => r.lines.filter(l => l[0] === 'Cost of Goods Sold')), l => l[1])
  const grnAll = sum(rows.flatMap(r => r.ref.startsWith('GRN') ? r.lines.filter(l => l[0] === 'Inventory') : []), l => l[1])
  const retAll = sum(rows.flatMap(r => r.ref.startsWith('PR-') ? r.lines.filter(l => l[0] === 'Inventory') : []), l => l[2])
  const srBack = sum(rows.flatMap(r => r.ref.startsWith('SR-') ? r.lines.filter(l => l[0] === 'Inventory') : []), l => l[1])
  const sinAll = sum(rows.flatMap(r => r.ref.startsWith('SIN-') ? r.lines.filter(l => l[0] === 'Inventory') : []), l => l[1])
  const openStock = Math.round(stockValue(s) + cogsAll - grnAll + retAll - srBack - sinAll)
  const first = rows.reduce((m, r) => r.date < m ? r.date : m, '9999')
  if (openStock > 0) rows.push({ date: first, ref: 'OPEN-STOCK', text: 'Opening stock', lines: [['Inventory', openStock, 0], ['Opening Balance Equity', 0, openStock]] })
  return rows.sort((a, b) => b.date.localeCompare(a.date))
}

export const ACCOUNT_TYPE = {
  'Sundry Debtors': 'Asset', Inventory: 'Asset', 'Cash in Hand': 'Asset', 'Cash with salesmen': 'Asset', 'Cheques in hand': 'Asset', 'L/C Margin Held': 'Asset', 'VAT Receivable (Input)': 'Asset',
  'Sundry Creditors (Import)': 'Liability', 'VAT Payable (Output)': 'Liability', 'Clearing & Duty Payable': 'Liability', 'Bank — LC Margin / TR Loan': 'Liability',
  'Shortage claim (supplier)': 'Asset', 'Opening Balance Equity': 'Equity', 'Stock Adjustment': 'Income', 'Sales — Spare Parts': 'Income', 'Sales Returns': 'Income', 'Cost of Goods Sold': 'Expense', 'Loss on purchase returns': 'Expense',
  'Bank Charges': 'Expense', 'Interest on Import Loan': 'Expense', 'Capital': 'Equity', 'Drawings': 'Equity', 'Trust Receipt Loan': 'Liability',
}

// FIFO settlement: when (if ever) each invoice of a customer was fully paid
export function settle(s, pid) {
  const invs = s.docs.filter(d => d.kind === 'INV' && d.partnerId === pid).sort((a, b) => a.date.localeCompare(b.date))
    .map(d => ({ d, amt: docTotals(d, s.company.vat).total, open: docTotals(d, s.company.vat).total, paidOn: null }))
  const rcs = [...s.payments.filter(p => counted(p) && p.partnerId === pid), ...s.docs.filter(d => d.kind === 'SR' && d.partnerId === pid).map(d => ({ date: d.date, amount: docTotals(d, s.company.vat).total }))].sort((a, b) => a.date.localeCompare(b.date))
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

// with the company state, the type comes from the ledger's group (Chart of accounts); without it, from the name
export const accType = (a, s) => s ? natureType(s, a) : ACCOUNT_TYPE[a] || (a.startsWith('Expense — ') ? 'Expense' : a.startsWith('Bank — ') ? 'Asset' : a.startsWith('STDL — ') ? 'Liability' : /^L\/C .+ (Margin Held|Bank Commission)$/.test(a) ? 'Asset' : 'Other')
// every account a journal line may use
// the two ledgers every L/C has: its margin and its bank commission
// each L/C (or TT/RTGS) keeps its own margin and commission ledgers: "L/C EU104SI0957 Margin Held", "TT SWF2291 Margin Held"
// "TT 88231" / "L/C 1002" — no second prefix when the number already starts with it ("TT/NIC/88231")
const refWith = (p, v) => (new RegExp('^' + p.replace('/', '\\/?') + '\\b', 'i').test(v) ? v : p + ' ' + v)
export const lcRef = (imp, lc = imp.lc) => lc.mode === 'TT' ? refWith('TT', (lc.ttRef || imp.no).trim()) : refWith('L/C', (lc.no || imp.no).trim())
export const marginLedger = (imp, lc = imp.lc) => `${lcRef(imp, lc)} Margin Held`
export const commissionLedger = (imp, lc = imp.lc) => `${lcRef(imp, lc)} Bank Commission`
export const commissionCost = lc => lc.mode === 'TT' ? 'TT commission' : 'L/C commission'
// marine insurance on an L/C: its own ledger ("L/C 123 Insurance") until the goods come in, then cleared into stock cost
export const insuranceLedger = (imp, lc = imp.lc) => `${lcRef(imp, lc)} Insurance`
export const INSURANCE_COST = 'Marine insurance'
export const lcLedgers = s => s.imports.filter(i => (i.lc?.mode === 'LC' && i.lc.no) || (i.lc?.mode === 'TT' && (i.lc.posts?.margin || i.lc.posts?.commission))).flatMap(i => [marginLedger(i), commissionLedger(i), ...(i.lc?.posts?.insurance ? [insuranceLedger(i)] : [])])
export const accountList = (s, cats = []) => {
  const off = new Set((s.ledgers || []).filter(l => l.active === false).map(l => l.name))
  const used = new Set(trialBalance(s).map(a => a.name))
  const legacy = ['L/C Margin Held'] // the shared margin ledger from before each L/C had its own
  return [...new Set([...Object.keys(ACCOUNT_TYPE).filter(a => !legacy.includes(a) || used.has(a)), 'Cash in Hand', ...bankAccounts(s).map(b => 'Bank — ' + b.name), ...[...new Set(bankAccounts(s).map(b => b.bank).filter(Boolean))].map(b => 'STDL — ' + b), ...cats.map(c => 'Expense — ' + c), ...(s.ledgers || []).map(l => l.name), ...lcLedgers(s), ...trialBalance(s).map(a => a.name)])].filter(a => !off.has(a)).sort()
}
// every ledger name the books know: built-in ones that have been used or can be posted to, and the owner's own
export const allLedgerNames = (s, cats = []) => [...new Set([...accountList(s, cats), ...(s.ledgers || []).map(l => l.name)])].sort()
export { isGross }
// one account's ledger with running balance (debit positive), oldest first
export function ledger(s, account) {
  let run = 0
  return journal(s).slice().sort((a, b) => a.date.localeCompare(b.date)).flatMap(j => j.lines.filter(l => l[0] === account && (l[1] || l[2])).map(([, dr, cr]) => { run += dr - cr; return { date: j.date, ref: j.ref, text: j.text, dr, cr, bal: run, other: j.lines.filter(l => l[0] !== account && (l[1] || l[2])).map(l => l[0]) } }))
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

// a salesman's customers are the shops on his routes; everyone else sees all customers
// a salesman's shops: those on his routes, and a shop he added himself that isn't on a route yet
export const routeCustomerIds = (s, uid) => new Set([...(s.routes || []).filter(r => r.salesmanId === uid).flatMap(r => r.stops), ...(s.partners || []).filter(p => p.newShop && p.salesmanId === uid).map(p => p.id)])
export const visibleCustomers = (s, user) => { const mine = user.role === 'Salesman' && routeCustomerIds(s, user.id); return s.partners.filter(p => p.type === 'C' && (!mine || mine.has(p.id))) }
