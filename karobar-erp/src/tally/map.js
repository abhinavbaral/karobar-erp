// Turns parsed Tally data into Karobar Khata's owner-module data, and checks the result against Tally's own totals.
import { docTotals, customerBalance, supplierBalance, stockValue, totalStock } from '../store/calc.js'
import { sum, addDays } from '../lib/format.js'

export const KINDS = [['sales', 'Sales invoice'], ['receipt', 'Receipt'], ['payment', 'Payment'], ['purchase', 'Purchase (stock in)'], ['ignore', 'Ignore']]
export const guessKind = t => /order|quotation|delivery|challan|rejection|credit note|debit note|return|memo/i.test(t) ? 'ignore'
  : /sale/i.test(t) ? 'sales' : /receipt/i.test(t) ? 'receipt' : /payment/i.test(t) ? 'payment' : /purchase/i.test(t) ? 'purchase' : 'ignore'

// group ancestry: is `name` under `root` (e.g. a ledger in "Jhapa Debtors" under "Sundry Debtors")?
function makeUnder(groups) {
  const parent = Object.fromEntries(groups.map(g => [g.name.toLowerCase(), (g.parent || '').toLowerCase()]))
  return (name, root) => { let g = (name || '').toLowerCase(), n = 0; root = root.toLowerCase(); while (g && n++ < 30) { if (g === root) return true; g = parent[g] } return false }
}

// Tally exports debit balances as negative numbers. Debtors are normally debit, so check which way this file leans.
export function detectDebitNegative(data) {
  const under = makeUnder(data.groups)
  const debtors = data.ledgers.filter(l => under(l.parent, 'Sundry Debtors'))
  return sum(debtors, l => l.closing) <= 0
}

export function buildFromTally(data, { company, typeMap, debitNegative, from, to }, base) {
  const under = makeUnder(data.groups), warn = [], dr = v => debitNegative ? -v : v
  const inRange = d => d >= from && d <= to
  const S = {
    ...structuredClone(base), company: { ...base.company, name: company || base.company.name },
    items: [], partners: [], routes: [], docs: [], payments: [], imports: [], visits: [], moves: [], log: [],
    salesmen: (base.salesmen || []).map(m => ({ ...m })), seq: { QT: 1, SO: 1, INV: 1, RC: 1, PV: 1, IMP: 1 },
    source: { kind: 'tally', company, from, to, loadedAt: new Date().toISOString() },
  }
  // ---- masters
  const debtors = data.ledgers.filter(l => under(l.parent, 'Sundry Debtors'))
  const creditors = data.ledgers.filter(l => under(l.parent, 'Sundry Creditors'))
  const cashBank = new Set(data.ledgers.filter(l => under(l.parent, 'Cash-in-Hand') || under(l.parent, 'Bank Accounts') || under(l.parent, 'Bank OD A/c')).map(l => l.name))
  const cashOnly = new Set(data.ledgers.filter(l => under(l.parent, 'Cash-in-Hand')).map(l => l.name))
  const P = {}
  debtors.forEach((l, i) => { P[l.name] = { id: 'c' + (i + 1), type: 'C', name: l.name, town: /^sundry debtors$/i.test(l.parent) ? '' : l.parent, salesmanId: '', creditLimit: 0, pan: l.pan, phone: l.phone, terms: 45, tally: l } })
  creditors.forEach((l, i) => { P[l.name] = { id: 's' + (i + 1), type: 'S', name: l.name, town: '', currency: 'NPR', terms: 60, tally: l } })
  const I = {}
  data.stock.forEach((st, i) => {
    I[st.name] = { id: 'i' + (i + 1), code: st.name, name: st.name, brand: st.category || '—', cat: st.group || 'Ungrouped', fits: '', unit: st.unit,
      inr: 0, cost: Math.round(st.rate || (st.qty ? st.value / st.qty : 0)), price: 0, mrp: 0, reorder: 0, stock: { DMK: Math.round(st.qty), BTM: 0 }, tally: st }
  })
  const extraItem = name => { if (!I[name]) { I[name] = { id: 'i' + (Object.keys(I).length + 1), code: name, name, brand: '—', cat: 'Not in stock list', fits: '', unit: 'pcs', inr: 0, cost: 0, price: 0, mrp: 0, reorder: 0, stock: { DMK: 0, BTM: 0 }, extra: true } } return I[name] }
  const extraCustomer = name => { if (!P[name]) P[name] = { id: 'c' + (Object.keys(P).length + 1), type: 'C', name, town: '', salesmanId: '', creditLimit: 0, terms: 45, extra: true }; return P[name] }

  // ---- vouchers
  const vs = data.vouchers.filter(v => !v.cancelled && !v.optional && inRange(v.date))
  const skipped = {}, noItems = [], lastRate = {}
  let n = 0
  vs.sort((a, b) => a.date.localeCompare(b.date)).forEach(v => {
    const kind = typeMap[v.type] || 'ignore'
    if (kind === 'ignore') { skipped[v.type] = (skipped[v.type] || 0) + 1; return }
    n++
    if (kind === 'sales') {
      const party = P[v.party]?.type === 'C' ? P[v.party] : cashBank.has(v.party) ? extraCustomer('Cash / counter sales') : extraCustomer(v.party || 'Unknown party')
      const lines = v.items.filter(x => x.qty > 0).map(x => { const it = extraItem(x.item), price = x.amount / x.qty; lastRate[it.id] = price; return { itemId: it.id, qty: x.qty, price, disc: 0 } })
      const tallyTotal = Math.abs(v.ledgers.find(e => e.ledger === v.party)?.amount || 0)
      const doc = { id: 'inv' + n, kind: 'INV', no: v.no || 'T-' + n, date: v.date, partnerId: party.id, salesmanId: party.salesmanId, godown: 'DMK', lines, status: 'Invoiced', approvals: [], tallyTotal }
      if (!lines.length) { doc.opening = tallyTotal; doc.noItems = true; noItems.push(v.no) }
      S.docs.push(doc)
      lines.forEach(l => S.moves.push({ date: v.date, itemId: l.itemId, godown: 'DMK', qty: -l.qty, ref: doc.no }))
    } else if (kind === 'receipt' || kind === 'payment') {
      const cashSide = v.ledgers.find(e => cashBank.has(e.ledger))
      const mode = cashSide ? (cashOnly.has(cashSide.ledger) ? 'Cash' : 'Bank') : 'Bank'
      v.ledgers.filter(e => P[e.ledger]?.type === (kind === 'receipt' ? 'C' : 'S')).forEach(e => {
        S.payments.push({ id: (kind === 'receipt' ? 'rc' : 'pv') + n + e.ledger.length, no: v.no || 'T-' + n, kind: kind === 'receipt' ? 'in' : 'out', date: v.date, partnerId: P[e.ledger].id, amount: Math.abs(e.amount), mode, ref: v.narration.slice(0, 40) })
      })
      if (!v.ledgers.some(e => P[e.ledger])) skipped[v.type + ' (not to a customer/supplier)'] = (skipped[v.type + ' (not to a customer/supplier)'] || 0) + 1
    } else if (kind === 'purchase') {
      v.items.filter(x => x.qty > 0).forEach(x => S.moves.push({ date: v.date, itemId: extraItem(x.item).id, godown: 'DMK', qty: x.qty, ref: 'PUR ' + (v.no || n) }))
    }
  })

  S.partners = Object.values(P); S.items = Object.values(I)
  S.items.forEach(it => { it.price = Math.round(lastRate[it.id] || it.cost); it.mrp = Math.round(it.price * 1.13) })

  // ---- reconcile to Tally's closing figures with an opening entry before the period
  const openDate = addDays(from, -1)
  S.partners.filter(p => p.type === 'C' && p.tally).forEach(p => {
    const tallyBal = dr(p.tally.closing)
    const opening = tallyBal - (customerBalance(S, p.id))
    if (Math.abs(opening) > 0.5) S.docs.push({ id: 'ob' + p.id, kind: 'INV', no: 'OPENING', date: openDate, partnerId: p.id, salesmanId: '', godown: 'DMK', lines: [], opening, status: 'Invoiced', approvals: [] })
  })
  S.partners.filter(p => p.type === 'S' && p.tally).forEach(p => { p.openingPayable = -dr(p.tally.closing) - supplierBalance(S, p.id) })
  S.items.forEach(it => {
    const moved = sum(S.moves.filter(m => m.itemId === it.id), m => m.qty), open = totalStock(it) - moved
    if (open) S.moves.unshift({ date: openDate, itemId: it.id, godown: 'DMK', qty: open, ref: 'Opening (from Tally)' })
  })
  S.seq.INV = 1; S.seq.RC = 1; S.seq.PV = 1

  // ---- checks against Tally
  const tallyDebtors = sum(debtors, l => dr(l.closing)), erpDebtors = sum(S.partners.filter(p => p.type === 'C'), p => customerBalance(S, p.id))
  const tallyStock = sum(data.stock, st => st.value), erpStock = stockValue(S)
  const tallySales = sum(S.docs.filter(d => d.tallyTotal != null), d => d.tallyTotal), erpSales = sum(S.docs.filter(d => d.tallyTotal != null), d => docTotals(d, S.company.vat).total)
  const checks = [
    { label: 'Money owed by customers (Sundry Debtors)', tally: tallyDebtors, erp: erpDebtors },
    { label: 'Stock value', tally: tallyStock, erp: erpStock },
    { label: `Sales invoices ${from} → ${to} incl. VAT`, tally: tallySales, erp: erpSales, tol: Math.max(10, tallySales * 0.001) },
  ].map(c => ({ ...c, ok: Math.abs(c.tally - c.erp) <= (c.tol || 1) }))

  if (!data.ledgers.length) warn.push('No ledgers found — customers and balances need the ledger list (live fetch, or export List of Accounts).')
  if (!data.stock.length) warn.push('No stock items found — stock value needs the stock item list.')
  if (!vs.length) warn.push('No vouchers in this date range — sales, receipts and charts will be empty.')
  if (noItems.length) warn.push(`${noItems.length} sales voucher(s) have no item lines (accounting-mode invoices). They count in balances but not in item or category reports: ${noItems.slice(0, 5).join(', ')}${noItems.length > 5 ? '…' : ''}`)
  const extraI = S.items.filter(i => i.extra), extraP = S.partners.filter(p => p.extra)
  if (extraI.length) warn.push(`${extraI.length} item(s) appear in vouchers but not in the stock list: ${extraI.slice(0, 4).map(i => i.name).join(', ')}`)
  if (extraP.length) warn.push(`Sales to ledgers outside Sundry Debtors were grouped as customers: ${extraP.map(p => p.name).join(', ')}`)
  const godowns = new Set(data.vouchers.flatMap(v => v.items.map(i => i.godown)).filter(Boolean))
  if (godowns.size > 1) warn.push(`Tally has ${godowns.size} godowns (${[...godowns].slice(0, 4).join(', ')}). This version puts all stock in Damak; splitting by godown comes next.`)
  warn.push('Credit limits, reorder levels, salesmen and routes are not in Tally — set them in Karobar Khata after loading.')

  return { state: S, checks, warn, skipped, counts: { customers: S.partners.filter(p => p.type === 'C').length, suppliers: S.partners.filter(p => p.type === 'S').length, items: S.items.length, invoices: S.docs.filter(d => d.tallyTotal != null).length, receipts: S.payments.filter(p => p.kind === 'in').length, payments: S.payments.filter(p => p.kind === 'out').length } }
}
