// Field money: stations, salesman collections (cash / cheque), his daily expenses, cash he still holds, and targets.
// Pure functions on the state — shared by the office web app and the salesman phone app.
import { toBS, fromBS, fiscalYear, bsMonthKey, bsMonthLabel } from '../lib/bs.js'
import { sum, todayISO, addDays } from '../lib/format.js'
import { docTotals, customerBalance, aging, routeCustomerIds } from './calc.js'

export const EXP_CATS = ['Fuel', 'Bus / taxi fare', 'Food', 'Lodging', 'Phone / internet', 'Vehicle repair', 'Loading / porter', 'Other']
export const CHEQUE_STATES = ['In hand', 'Deposited', 'Cleared', 'Bounced']

// ── stations: every customer belongs to one (e.g. Birgunj station). Seeded one per town; the owner can merge towns.
export function seedStations(partners) {
  const towns = [...new Set((partners || []).filter(p => p.type === 'C').map(p => p.town).filter(Boolean))]
  return towns.map((t, k) => ({ id: 'stn' + (k + 1), name: t, towns: [t] }))
}
export const stationOf = (s, p) => p && ((s.stations || []).find(x => x.id === p.stationId) || (s.stations || []).find(x => x.towns.includes(p.town)))
export const stationName = (s, p) => stationOf(s, p)?.name || p?.town || '—'

// ── collections are customer receipts (s.payments, kind 'in') that a salesman took in the field
export const isField = p => p.kind === 'in' && !!p.salesmanId
export const counts = p => !(p.cheque && p.cheque.status === 'Bounced') // bounced cheques don't reduce the customer's balance
export const fieldCollections = (s, smId) => (s.payments || []).filter(p => isField(p) && (!smId || p.salesmanId === smId))
export const fieldExpenses = (s, smId) => (s.fieldExpenses || []).filter(e => !smId || e.salesmanId === smId)

// cash the salesman still holds = cash collected − cash handed over − approved expenses (paid out of that cash)
export function cashWith(s, smId) {
  const got = sum(fieldCollections(s, smId).filter(p => p.mode === 'Cash'), p => p.amount)
  const gave = sum((s.handovers || []).filter(h => h.salesmanId === smId), h => h.amount)
  const spent = sum(fieldExpenses(s, smId).filter(e => e.status === 'Approved'), e => e.amount)
  return { got, gave, spent, holding: got - gave - spent }
}
export const chequesInHand = (s, smId) => fieldCollections(s, smId).filter(p => p.mode === 'Cheque' && p.cheque?.status === 'In hand')

// ── periods: a BS month ('2083-09') or a fiscal year ('FY 2083/84'); targets use the same keys
export function periodRange(key) {
  if (key.startsWith('FY ')) { const y = +key.slice(3, 7); return { from: fromBS(y, 4, 1), to: addDays(fromBS(y + 1, 4, 1), -1), label: 'FY ' + key.slice(3) } }
  const [y, m] = key.split('-').map(Number), next = m === 12 ? fromBS(y + 1, 1, 1) : fromBS(y, m + 1, 1)
  return { from: fromBS(y, m, 1), to: addDays(next, -1), label: bsMonthLabel(key) }
}
export const thisMonthKey = () => bsMonthKey(todayISO())
export const thisFYKey = () => 'FY ' + fiscalYear(todayISO()).label
const inRange = (d, r) => d >= r.from && d <= r.to

export const targetFor = (s, smId, key) => (s.targets || []).find(t => t.salesmanId === smId && t.period === key)

// what the salesman has done in a period: collected (cash + cheques that weren't bounced), sold (taxable value, pieces)
export function achieved(s, smId, key) {
  const r = periodRange(key), v = s.company.vat
  const coll = fieldCollections(s, smId).filter(p => inRange(p.date, r) && counts(p))
  const inv = s.docs.filter(d => d.kind === 'INV' && d.salesmanId === smId && inRange(d.date, r))
  return {
    collected: sum(coll, p => p.amount), cash: sum(coll.filter(p => p.mode === 'Cash'), p => p.amount), cheque: sum(coll.filter(p => p.mode === 'Cheque'), p => p.amount),
    sales: sum(inv, d => docTotals(d, v).sub), qty: sum(inv.flatMap(d => d.lines), l => l.qty), invoices: inv.length, range: r,
  }
}
export function progress(s, smId, key) {
  const t = targetFor(s, smId, key) || {}, a = achieved(s, smId, key)
  const row = (label, target, done, money) => ({ label, target: +target || 0, done, money, pct: +target ? Math.min(999, Math.round((done / target) * 100)) : null })
  return { key, label: a.range.label, a, rows: [row('Collection', t.collection, a.collected, true), row('Sales', t.sales, a.sales, true), row('Pieces sold', t.qty, a.qty, false)] }
}

// collected in a period, split by station (for the pie chart and the office report)
export function byStation(s, payments) {
  const m = new Map()
  payments.forEach(p => { const st = stationOf(s, s.partners.find(x => x.id === p.partnerId)), k = st?.id || '—', o = m.get(k) || { id: k, name: st?.name || 'No station', cash: 0, cheque: 0, total: 0, n: 0 }
    o[p.mode === 'Cheque' ? 'cheque' : 'cash'] += p.amount; o.total += p.amount; o.n++; m.set(k, o) })
  return [...m.values()].sort((a, b) => b.total - a.total)
}

// his route customers ranked by what they bought in the last 90 days
export function topCustomers(s, smId, n = 5) {
  const ids = routeCustomerIds(s, smId), from = addDays(todayISO(), -90), v = s.company.vat
  return [...ids].map(id => { const p = s.partners.find(x => x.id === id), inv = s.docs.filter(d => d.kind === 'INV' && d.partnerId === id && d.date >= from)
    return { p, sales: sum(inv, d => docTotals(d, v).sub), invoices: inv.length } }).filter(x => x.p).sort((a, b) => b.sales - a.sales).slice(0, n)
}

// what he has to collect: his customers with a balance, oldest money first
export function toCollect(s, smId) {
  return [...routeCustomerIds(s, smId)].map(id => { const p = s.partners.find(x => x.id === id); if (!p) return null
    const bal = customerBalance(s, id), ag = aging(s, id)
    return { p, bal, overdue: ag['31-60'] + ag['61-90'] + ag['90+'], old: ag['61-90'] + ag['90+'], station: stationName(s, p) } })
    .filter(x => x && x.bal > 0).sort((a, b) => b.old - a.old || b.overdue - a.overdue || b.bal - a.bal)
}

// receipt text the salesman can send the customer on WhatsApp
export function receiptText(s, p) {
  const c = s.partners.find(x => x.id === p.partnerId), who = (s.salesmen || []).find(m => m.id === p.salesmanId)?.name || ''
  const b = toBS(p.date), when = b ? `${b.d}/${b.m}/${b.y}` : p.date
  return `${s.company.name}\nReceipt ${p.no} — ${when}\nReceived from ${c?.name}: Rs ${Math.round(p.amount).toLocaleString('en-IN')} by ${p.mode === 'Cheque' ? `cheque ${p.cheque.no} (${p.cheque.bank}, dated ${p.cheque.date})` : 'cash'}\nCollected by ${who}. Thank you.`
}

// demo data: a month of collections, a few cheques, expenses, handovers and targets for the seeded salesmen
export function seedField(s) {
  const out = { payments: [], fieldExpenses: [], handovers: [], targets: [] }
  const sms = (s.salesmen || []).map(m => m.id), today = todayISO()
  let rc = s.seq.RC, fe = 1, ho = 1, k = 0
  const banks = ['Nabil Bank', 'NIC Asia', 'Global IME', 'Himalayan Bank', 'Kumari Bank']
  sms.forEach((sm, si) => {
    const cust = [...routeCustomerIds(s, sm)]
    for (let d = 26; d >= 0; d -= 1 + ((d + si) % 3)) {
      const date = addDays(today, -d), pid = cust[(d + si) % cust.length]; if (!pid) continue
      const chq = (d + si) % 5 === 0, amt = 5000 * (4 + ((d * 7 + si * 3) % 17))
      const no = 'RC-' + String(rc++).padStart(4, '0')
      out.payments.push({ id: no, no, kind: 'in', date, partnerId: pid, amount: amt, mode: chq ? 'Cheque' : 'Cash', salesmanId: sm, ref: '', at: date + ' ' + String(10 + (d % 7)).padStart(2, '0') + ':15',
        ...(chq ? { cheque: { bank: banks[k++ % banks.length], no: String(100200 + d * 13 + si), date, status: d > 12 ? 'Cleared' : d > 4 ? 'Deposited' : 'In hand' } } : {}) })
    }
    // most cash handed over, a little still with him
    const cashOld = sum(out.payments.filter(p => p.salesmanId === sm && p.mode === 'Cash' && p.date <= addDays(today, -3)), p => p.amount)
    if (cashOld) out.handovers.push({ id: 'ho' + ho, no: 'HO-' + String(ho++).padStart(4, '0'), salesmanId: sm, date: addDays(today, -3), amount: Math.round(cashOld * 0.9 / 1000) * 1000, to: 'Cash', by: 'Sunita Thapa', note: '' })
    for (let d = 10; d >= 0; d--) {
      if ((d + si) % 2) continue
      const cat = EXP_CATS[(d + si) % 6], amt = [800, 250, 350, 1500, 500, 1200][(d + si) % 6]
      out.fieldExpenses.push({ id: 'fe' + fe, no: 'FE-' + String(fe++).padStart(4, '0'), salesmanId: sm, date: addDays(today, -d), category: cat, amount: amt, note: '', status: d > 1 ? 'Approved' : 'Pending', decidedBy: d > 1 ? 'Suresh Karki' : '' })
    }
    out.targets.push({ id: 'tg' + sm + 'm', salesmanId: sm, period: thisMonthKey(), collection: [2500000, 2000000, 1200000][si] || 1500000, sales: [3000000, 2500000, 1500000][si] || 2000000, qty: [1500, 1200, 700][si] || 1000 })
    out.targets.push({ id: 'tg' + sm + 'y', salesmanId: sm, period: thisFYKey(), collection: [30000000, 24000000, 15000000][si] || 20000000, sales: [36000000, 30000000, 18000000][si] || 25000000, qty: [18000, 15000, 9000][si] || 12000 })
  })
  return { ...out, rc, fe, ho }
}
