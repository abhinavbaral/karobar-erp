// Field money: stations, salesman collections (cash / cheque), his daily expenses, cash he still holds, and targets.
// Pure functions on the state — shared by the office web app and the salesman phone app.
import { toBS, fromBS, fiscalYear, bsMonthKey, bsMonthLabel } from '../lib/bs.js'
import { sum, todayISO, addDays } from '../lib/format.js'
import { docTotals, customerBalance, aging, routeCustomerIds, pdcOf } from './calc.js'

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
    return { p, bal, pdc: pdcOf(s, id).total, overdue: ag['31-60'] + ag['61-90'] + ag['90+'], old: ag['61-90'] + ag['90+'], station: stationName(s, p) } })
    .filter(x => x && x.bal > 0).sort((a, b) => b.old - a.old || b.overdue - a.overdue || b.bal - a.bal)
}

// receipt text the salesman can send the customer on WhatsApp
export function receiptText(s, p) {
  const c = s.partners.find(x => x.id === p.partnerId), who = (s.salesmen || []).find(m => m.id === p.salesmanId)?.name || ''
  const b = toBS(p.date), when = b ? `${b.d}/${b.m}/${b.y}` : p.date
  return `${s.company.name}\nReceipt ${p.no} — ${when}\nReceived from ${c?.name}: Rs ${Math.round(p.amount).toLocaleString('en-IN')} by ${p.mode === 'Cheque' ? `cheque ${p.cheque.no} (${p.cheque.bank}, dated ${p.cheque.date})` : p.mode === 'Online' ? `${p.cheque.bank}, ref ${p.cheque.no} (counted once it shows in our account)` : 'cash'}\nCollected by ${who}. Thank you.`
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

// ── customer insight (what the salesman sees at check-in) ───────────────────────────
export const INACTIVE_DAYS = [30, 60, 90, 120, 240, 365]
const daysSince = (iso, today = todayISO()) => iso ? Math.round((new Date(today) - new Date(iso)) / 864e5) : null
export { daysSince }
const invoicesOf = (s, pid) => s.docs.filter(d => d.kind === 'INV' && d.partnerId === pid).sort((a, b) => a.date.localeCompare(b.date))
const receiptsOf = (s, pid) => (s.payments || []).filter(p => p.kind === 'in' && p.partnerId === pid && counts(p)).sort((a, b) => a.date.localeCompare(b.date))

// average days between a bill and the money that paid it, matching receipts to the oldest bills first
export function avgPaymentDays(s, pid) {
  const v = s.company.vat, bills = invoicesOf(s, pid).map(d => ({ date: d.date, left: docTotals(d, v).total }))
  let wsum = 0, amt = 0, i = 0
  for (const p of receiptsOf(s, pid)) {
    let rest = p.amount
    while (rest > 0.5 && i < bills.length) {
      const take = Math.min(rest, bills[i].left)
      if (take > 0) { wsum += take * Math.max(0, daysSince(bills[i].date, p.date)); amt += take }
      bills[i].left -= take; rest -= take
      if (bills[i].left <= 0.5) i++
    }
  }
  return amt ? Math.round(wsum / amt) : null
}

// items this shop used to buy but hasn't bought in `days`
export function inactiveItemsOf(s, pid, days = 90) {
  const last = new Map()
  invoicesOf(s, pid).forEach(d => d.lines.forEach(l => { const o = last.get(l.itemId) || { qty: 0 }; last.set(l.itemId, { date: d.date, qty: o.qty + l.qty, price: l.price }) }))
  return [...last.entries()].map(([itemId, x]) => ({ item: s.items.find(i => i.id === itemId), last: x.date, since: daysSince(x.date), qty: x.qty, price: x.price }))
    .filter(x => x.item && x.since >= days).sort((a, b) => b.since - a.since)
}

export function customerSummary(s, pid, inactiveDays = 90) {
  const v = s.company.vat, inv = invoicesOf(s, pid), rec = receiptsOf(s, pid)
  const visits = (s.visits || []).filter(x => x.partnerId === pid).sort((a, b) => (b.date + b.in).localeCompare(a.date + a.in))
  const lines = inv.flatMap(d => d.lines)
  return {
    sales: sum(inv, d => docTotals(d, v).total), bills: inv.length, lastBill: inv[inv.length - 1]?.date,
    paid: sum(rec, p => p.amount), receipts: rec.length, lastPaid: rec[rec.length - 1]?.date,
    avgDays: avgPaymentDays(s, pid), qty: sum(lines, l => l.qty), items: new Set(lines.map(l => l.itemId)).size,
    inactive: inactiveItemsOf(s, pid, inactiveDays), visits: visits.length, lastVisit: visits[0],
    balance: customerBalance(s, pid), pdc: pdcOf(s, pid),
  }
}
export const billsOf = (s, pid) => invoicesOf(s, pid).slice().reverse()
export const receiptsList = (s, pid) => receiptsOf(s, pid).slice().reverse()

// shops this salesman goes to (his route + any shop he has visited) with no bill for `days` (or never billed)
export const shopsHeGoesTo = (s, smId) => new Set([...routeCustomerIds(s, smId), ...(s.visits || []).filter(v => v.salesmanId === smId).map(v => v.partnerId)])
export function inactiveCustomers(s, smId, days) {
  return [...shopsHeGoesTo(s, smId)].map(id => { const p = s.partners.find(x => x.id === id), inv = invoicesOf(s, id), last = inv[inv.length - 1]?.date
    const lv = (s.visits || []).filter(v => v.partnerId === id && v.salesmanId === smId).map(v => v.date).sort().pop()
    return p && { p, last, since: daysSince(last), lastVisit: lv, station: stationName(s, p), balance: customerBalance(s, id) } })
    .filter(x => x && (x.since == null || x.since >= days)).sort((a, b) => (b.since ?? 1e9) - (a.since ?? 1e9))
}
// parts in stock that this salesman himself hasn't sold (on his own bills) for `days`, or never
export function inactiveProducts(s, smId, days) {
  const last = new Map()
  s.docs.filter(d => d.kind === 'INV' && d.salesmanId === smId).forEach(d => d.lines.forEach(l => { if (!last.has(l.itemId) || last.get(l.itemId) < d.date) last.set(l.itemId, d.date) }))
  return s.items.map(i => { const d = last.get(i.id), stock = Object.values(i.stock || {}).reduce((a, b) => a + b, 0); return { item: i, last: d, since: daysSince(d), stock } })
    .filter(x => (x.since == null || x.since >= days) && x.stock > 0).sort((a, b) => (b.since ?? 1e9) - (a.since ?? 1e9))
}
// every bill where the company sold a part: shop, bill no., rate, days since (newest first)
export function productSales(s, itemId) {
  const out = []
  s.docs.filter(d => d.kind === 'INV').forEach(d => d.lines.filter(l => l.itemId === itemId).forEach(l => out.push({
    p: s.partners.find(x => x.id === d.partnerId), no: d.no, date: d.date, since: daysSince(d.date), qty: l.qty, rate: l.price, disc: l.disc || 0,
    net: Math.round(l.price * (1 - (l.disc || 0) / 100) * 100) / 100, salesmanId: d.salesmanId })))
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

// ── earnings the owner / supervisor enter for a salesman (salary, commission, incentive…)
export const EARN_TYPES = ['Salary', 'Commission', 'Incentive', 'Bonus', 'Allowance', 'Deduction']
export const earningsOf = (s, smId) => (s.earnings || []).filter(e => e.salesmanId === smId).sort((a, b) => b.period.localeCompare(a.period) || b.id.localeCompare(a.id))
export const signed = e => (e.type === 'Deduction' ? -e.amount : e.amount)
export function earningsTotal(s, smId, key) {
  const list = earningsOf(s, smId).filter(e => !key || (key.startsWith('FY ') ? inFY(e.period, key) : e.period === key))
  return { total: sum(list, signed), list }
}
const inFY = (monthKey, fyKey) => { const y = +fyKey.slice(3, 7), [py, pm] = monthKey.split('-').map(Number); return (py === y && pm >= 4) || (py === y + 1 && pm <= 3) }

// ── salesman reports ─────────────────────────────────────────────────────────────────
export function lastMonths(n) {
  const out = [], seen = new Set()
  for (let d = 0; out.length < n && d < 40 * n; d += 10) { const k = bsMonthKey(addDays(todayISO(), -d)); if (!seen.has(k)) { seen.add(k); out.push(k) } }
  return out.reverse()
}
export function monthlySales(s, smId, n = 6) {
  const v = s.company.vat
  return lastMonths(n).map(k => { const r = periodRange(k), inv = s.docs.filter(d => d.kind === 'INV' && d.salesmanId === smId && d.date >= r.from && d.date <= r.to)
    const col = fieldCollections(s, smId).filter(p => p.date >= r.from && p.date <= r.to && counts(p))
    return { key: k, label: bsMonthLabel(k).split(' ')[0], sales: sum(inv, d => docTotals(d, v).sub), collected: sum(col, p => p.amount), qty: sum(inv.flatMap(d => d.lines), l => l.qty) } })
}
export function customerWise(s, smId, key) {
  const r = periodRange(key), v = s.company.vat
  return [...routeCustomerIds(s, smId)].map(id => { const p = s.partners.find(x => x.id === id)
    const inv = s.docs.filter(d => d.kind === 'INV' && d.partnerId === id && d.date >= r.from && d.date <= r.to)
    const col = (s.payments || []).filter(x => x.kind === 'in' && x.partnerId === id && x.date >= r.from && x.date <= r.to && counts(x))
    return p && { p, sales: sum(inv, d => docTotals(d, v).sub), bills: inv.length, collected: sum(col, x => x.amount), balance: customerBalance(s, id) } }).filter(Boolean).sort((a, b) => b.sales - a.sales)
}
export function itemWise(s, smId, key) {
  const r = periodRange(key), m = new Map()
  s.docs.filter(d => d.kind === 'INV' && d.salesmanId === smId && d.date >= r.from && d.date <= r.to).forEach(d => d.lines.forEach(l => {
    const o = m.get(l.itemId) || { qty: 0, value: 0, shops: new Set() }; o.qty += l.qty; o.value += l.qty * l.price * (1 - (l.disc || 0) / 100); o.shops.add(d.partnerId); m.set(l.itemId, o) }))
  return [...m.entries()].map(([id, o]) => ({ item: s.items.find(i => i.id === id), qty: o.qty, value: o.value, shops: o.shops.size })).filter(x => x.item).sort((a, b) => b.value - a.value)
}
export function duesAging(s, smId) {
  const b = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }
  routeCustomerIds(s, smId).forEach(id => { const a = aging(s, id); Object.keys(b).forEach(k => { b[k] += a[k] || 0 }) })
  return b
}
export function visitReport(s, smId, days = 30) {
  const from = addDays(todayISO(), -days), vs = (s.visits || []).filter(v => v.salesmanId === smId && v.date >= from)
  const out = {}; vs.forEach(v => { if (v.outcome) out[v.outcome] = (out[v.outcome] || 0) + 1 })
  return { visits: vs.length, shops: new Set(vs.map(v => v.partnerId)).size, days: new Set(vs.map(v => v.date)).size, outcomes: Object.entries(out).sort((a, b) => b[1] - a[1]) }
}
export function expenseReport(s, smId, key) {
  const r = periodRange(key), list = fieldExpenses(s, smId).filter(e => e.date >= r.from && e.date <= r.to && e.status !== 'Rejected'), m = {}
  list.forEach(e => { m[e.category] = (m[e.category] || 0) + e.amount })
  return { total: sum(list, e => e.amount), approved: sum(list.filter(e => e.status === 'Approved'), e => e.amount), rows: Object.entries(m).sort((a, b) => b[1] - a[1]) }
}

// ── demo extras: past visits, earnings, richer customer details (seeded once)
const SHOP_TYPES = ['Workshop', 'Retail shop', 'Sub-dealer', 'Fleet owner', 'Garage']
export const SHOP_TYPE_LIST = SHOP_TYPES
export const SEGMENTS = ['2-wheeler', '4-wheeler', 'Tractor', 'Truck / bus']
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const FIRST = ['Ram', 'Hari', 'Sita', 'Gopal', 'Bishnu', 'Krishna', 'Laxmi', 'Dipak', 'Suman', 'Prakash', 'Nabin', 'Bimala']
const LAST = ['Shrestha', 'Rai', 'Limbu', 'Karki', 'Thapa', 'Bhattarai', 'Adhikari', 'Gurung', 'Tamang', 'Poudel']
export function customerDetails(p, i) {
  const d = p.type === 'C' && !p.shopType ? {
    shopType: SHOP_TYPES[i % SHOP_TYPES.length], segments: [SEGMENTS[i % 4], ...(i % 3 === 0 ? [SEGMENTS[(i + 1) % 4]] : [])],
    since: String(2015 + (i % 10)) + '-0' + (1 + (i % 9)) + '-1' + (i % 9), weeklyOff: i % 4 === 0 ? 'Tuesday' : 'Saturday', visitTime: ['Morning', 'Afternoon', 'Evening'][i % 3],
    landmark: ['near bus park', 'opposite the petrol pump', 'beside the bank', 'main chowk', 'near the hospital'][i % 5],
    first: p.first || FIRST[i % FIRST.length], last: p.last || LAST[(i * 3) % LAST.length], ownerPhone: '98' + String(41000000 + i * 7919).slice(0, 8),
  } : {}
  return { ...p, ...d }
}
export function seedVisitsAndEarnings(s) {
  const visits = [], earnings = [], today = todayISO(), outs = ['Order taken', 'Collected payment', 'No order — stock full', 'Order taken', 'Shop closed']
  ;(s.salesmen || []).forEach((m, si) => {
    const routes = (s.routes || []).filter(r => r.salesmanId === m.id)
    for (let d = 1; d <= 60; d++) {
      const date = addDays(today, -d), dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(date).getDay()], r = routes.find(x => x.days.includes(dow))
      if (!r || dow === 'Sat') continue
      r.stops.forEach((pid, k) => { if ((d + k + si) % 4 === 3) return
        const h = 9 + k, mm = (d * 7 + k * 13) % 50
        visits.push({ id: `v${m.id}${d}_${k}`, salesmanId: m.id, partnerId: pid, date, in: `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, out: `${String(h).padStart(2, '0')}:${String(mm + 9).padStart(2, '0')}`, outcome: outs[(d + k) % outs.length] }) })
    }
    lastMonths(4).forEach((k, j) => {
      earnings.push({ id: `e${m.id}${k}s`, salesmanId: m.id, period: k, type: 'Salary', amount: [32000, 28000, 25000][si] || 25000, note: '', by: 'Owner' })
      earnings.push({ id: `e${m.id}${k}c`, salesmanId: m.id, period: k, type: 'Commission', amount: 6000 + ((j * 3 + si * 5) % 7) * 1500, note: '1% of collection', by: 'Owner' })
      earnings.push({ id: `e${m.id}${k}a`, salesmanId: m.id, period: k, type: 'Allowance', amount: 4000, note: 'Mobile + travel', by: 'Suresh Karki' })
      if (j === 1) earnings.push({ id: `e${m.id}${k}i`, salesmanId: m.id, period: k, type: 'Incentive', amount: 5000, note: 'Hit monthly collection target', by: 'Owner' })
    })
  })
  return { visits, earnings }
}

// each bill of a shop and how many days it took to be paid (receipts matched to the oldest bills first)
export function billPayDays(s, pid) {
  const v = s.company.vat, bills = invoicesOf(s, pid).map(d => ({ id: d.id, no: d.no, date: d.date, total: docTotals(d, v).total, left: docTotals(d, v).total, paidOn: null }))
  let i = 0
  for (const p of receiptsOf(s, pid)) {
    let rest = p.amount
    while (rest > 0.5 && i < bills.length) {
      const take = Math.min(rest, bills[i].left); bills[i].left -= take; rest -= take
      if (bills[i].left <= 0.5) { bills[i].paidOn = p.date; i++ }
    }
  }
  return bills.map(b => ({ ...b, days: b.paidOn ? daysSince(b.date, b.paidOn) : null, age: daysSince(b.date), part: b.left > 0.5 && b.left < b.total - 0.5 })).reverse()
}
