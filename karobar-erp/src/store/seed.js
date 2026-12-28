// Demo data for an auto-parts import & distribution business in Jhapa.
// Everything here is sample data, generated deterministically relative to today.
import { addDays, todayISO, rng } from '../lib/format.js'

export const GODOWNS = [
  { id: 'DMK', name: 'Damak main godown' },
  { id: 'BTM', name: 'Birtamode branch' },
]

export const ROLES = ['Owner', 'Supervisor', 'Salesman', 'Store', 'Billing', 'Accountant']

export const USERS = [
  { id: 'u1', name: 'Owner', role: 'Owner' },
  { id: 'u2', name: 'Suresh Karki', role: 'Supervisor' },
  { id: 'u3', name: 'Ramesh Limbu', role: 'Salesman' },
  { id: 'u4', name: 'Bikash Rai', role: 'Salesman' },
  { id: 'u5', name: 'Anil Shrestha', role: 'Salesman' },
  { id: 'u6', name: 'Gita Bhandari', role: 'Store' },
  { id: 'u7', name: 'Sunita Thapa', role: 'Billing' },
  { id: 'u8', name: 'Hari Adhikari', role: 'Accountant' },
]

// Town positions on the field-sales map (0–100 grid, roughly west→east)
export const TOWNS = {
  Itahari: [8, 70], Urlabari: [30, 42], Damak: [42, 55], Birtamode: [66, 50],
  Bhadrapur: [72, 82], Kakarbhitta: [90, 40], Ilam: [70, 10], Gauradaha: [52, 78],
}

const ITEM_DEFS = [
  // code, name, brand, category, fits, inrRate, margin
  ['LMX-HL-2041', 'Headlamp assembly', 'Lumax', 'Lighting', 'Bolero', 2850, 0.32],
  ['LMX-TL-1180', 'Tail lamp LH', 'Lumax', 'Lighting', 'Pulsar 150', 640, 0.34],
  ['LMX-IND-077', 'Indicator set (4)', 'Lumax', 'Lighting', 'Universal 2W', 210, 0.4],
  ['MND-SW-3312', 'Handlebar switch RH', 'Uno Minda', 'Electricals', 'Splendor', 385, 0.36],
  ['MND-HRN-12V', 'Horn 12V pair', 'Uno Minda', 'Electricals', 'Universal', 520, 0.38],
  ['MND-FLS-220', 'Flasher relay', 'Uno Minda', 'Electricals', 'Universal 4W', 145, 0.42],
  ['RNE-TRE-410', 'Tie rod end', 'Rane', 'Steering', 'Tata 407', 690, 0.3],
  ['RNE-BJ-2207', 'Ball joint lower', 'Rane', 'Steering', 'Scorpio', 1120, 0.3],
  ['GBR-SA-F150', 'Front shock absorber', 'Gabriel', 'Suspension', 'Pulsar 150', 1450, 0.28],
  ['GBR-SA-R807', 'Rear shock absorber', 'Gabriel', 'Suspension', 'Bolero', 2380, 0.27],
  ['TVS-BP-0915', 'Brake pad set front', 'TVS Girling', 'Brakes', 'Swift', 980, 0.33],
  ['TVS-BS-2W12', 'Brake shoe 2W', 'TVS Girling', 'Brakes', 'Splendor', 260, 0.4],
  ['TVS-MC-1810', 'Brake master cylinder', 'TVS Girling', 'Brakes', 'Tata Ace', 2640, 0.29],
  ['STC-CK-3305', 'Clutch kit 330mm', 'Setco', 'Clutch', 'Tata 1613', 14800, 0.22],
  ['STC-CP-2802', 'Clutch plate 280mm', 'Setco', 'Clutch', 'Tata 709', 4300, 0.24],
  ['RLN-CS-428H', 'Chain sprocket kit', 'Rolon', 'Transmission', 'Pulsar 150', 1180, 0.31],
  ['RLN-CS-420S', 'Chain sprocket kit', 'Rolon', 'Transmission', 'Splendor', 890, 0.33],
  ['MHL-OF-4412', 'Oil filter', 'Mahle', 'Filters', 'Bolero', 245, 0.45],
  ['MHL-AF-1907', 'Air filter element', 'Mahle', 'Filters', 'Scorpio', 520, 0.4],
  ['MHL-FF-0331', 'Fuel filter', 'Mahle', 'Filters', 'Tata Ace', 330, 0.42],
  ['VRC-CDI-150', 'CDI unit', 'Varroc', 'Electricals', 'Pulsar 150', 1340, 0.33],
  ['VRC-RR-0812', 'Regulator rectifier', 'Varroc', 'Electricals', 'Apache 160', 760, 0.35],
  ['END-FF-2W31', 'Front fork assembly', 'Endurance', 'Suspension', 'Apache 160', 3950, 0.26],
  ['END-DB-0450', 'Disc brake rotor', 'Endurance', 'Brakes', 'Pulsar 150', 1650, 0.3],
  ['EXD-BT-65AH', 'Battery 65Ah', 'Exide', 'Batteries', 'Universal 4W', 6100, 0.18],
  ['EXD-BT-9AH2', 'Battery 9Ah 2W', 'Exide', 'Batteries', 'Universal 2W', 1380, 0.22],
  ['SFL-WN-M14', 'Wheel nut M14 (10)', 'Sundram', 'Fasteners', 'Tata 407', 290, 0.45],
  ['SFL-HB-1206', 'Hub bolt set', 'Sundram', 'Fasteners', 'Bolero', 460, 0.4],
  ['LCS-ST-2410', 'Starter motor 24V', 'Lucas TVS', 'Electricals', 'Tata 1613', 11200, 0.21],
  ['LCS-AL-1290', 'Alternator 12V 90A', 'Lucas TVS', 'Electricals', 'Scorpio', 9400, 0.22],
]

export const SUPPLIERS = [
  ['s1', 'Lumax Industries', 'Gurugram'], ['s2', 'Uno Minda', 'Manesar'], ['s3', 'Rane (Madras)', 'Chennai'],
  ['s4', 'Gabriel India', 'Pune'], ['s5', 'TVS Girling', 'Chennai'], ['s6', 'Setco Automotive', 'Kalol'],
  ['s7', 'Rolon Chains', 'Mumbai'], ['s8', 'Mahle Filters', 'Gurugram'], ['s9', 'Varroc Engineering', 'Aurangabad'],
  ['s10', 'Endurance Technologies', 'Aurangabad'], ['s11', 'Exide Industries', 'Kolkata'], ['s12', 'Sundram Fasteners', 'Chennai'],
  ['s13', 'Lucas TVS', 'Chennai'],
]
const BRAND_SUP = { Lumax: 's1', 'Uno Minda': 's2', Rane: 's3', Gabriel: 's4', 'TVS Girling': 's5', Setco: 's6', Rolon: 's7', Mahle: 's8', Varroc: 's9', Endurance: 's10', Exide: 's11', Sundram: 's12', 'Lucas TVS': 's13' }

const CUSTOMERS = [
  ['Sagarmatha Auto Parts', 'Damak', 'u3', 800000], ['Kanchan Motor Workshop', 'Damak', 'u3', 300000],
  ['Shree Ganesh Auto Center', 'Damak', 'u3', 500000], ['Urlabari Spare House', 'Urlabari', 'u3', 400000],
  ['Pathibhara Motors', 'Urlabari', 'u3', 250000], ['Itahari Auto Mart', 'Itahari', 'u3', 1200000],
  ['Mechi Auto Traders', 'Birtamode', 'u4', 1000000], ['Arjun Two-Wheeler Works', 'Birtamode', 'u4', 200000],
  ['Birta Tractor & Truck Parts', 'Birtamode', 'u4', 1500000], ['Kakarbhitta Border Auto', 'Kakarbhitta', 'u4', 600000],
  ['Kankai Garage', 'Bhadrapur', 'u4', 350000], ['Bhadrapur Diesel Service', 'Bhadrapur', 'u4', 700000],
  ['Ilam Hill Motors', 'Ilam', 'u5', 450000], ['Gauradaha Auto Spare', 'Gauradaha', 'u5', 300000],
  ['Laxmi Bike Center', 'Gauradaha', 'u5', 150000], ['Fikkal Auto Point', 'Ilam', 'u5', 250000],
]

export function makeSeed() {
  const r = rng(20261220)
  const today = todayISO()
  const items = ITEM_DEFS.map(([code, name, brand, cat, fits, inr, m], i) => {
    const cost = Math.round(inr * 1.6 * 1.18) // INR→NPR at 1.6 plus ~18% clearing
    const price = Math.round(cost * (1 + m) / 5) * 5
    const reorder = cost > 8000 ? 4 : cost > 2000 ? 10 : 25
    return {
      id: 'i' + (i + 1), code, name, brand, cat, fits, unit: 'pcs', inr, cost, price,
      mrp: Math.round(price * 1.13 * 1.15 / 10) * 10, reorder,
      stock: { DMK: Math.round(reorder * (0.4 + r() * 3.2)), BTM: Math.round(reorder * r() * 1.4) },
    }
  })
  // force a few low-stock lines for the demo
  items[6].stock = { DMK: 3, BTM: 0 }; items[13].stock = { DMK: 1, BTM: 1 }; items[24].stock = { DMK: 2, BTM: 1 }

  const partners = [
    ...CUSTOMERS.map(([name, town, sm, limit], i) => ({
      id: 'c' + (i + 1), type: 'C', name, town, salesmanId: sm, creditLimit: limit,
      pan: String(600000000 + Math.floor(r() * 9e7)), phone: '98' + String(Math.floor(r() * 1e8)).padStart(8, '0'), terms: 45,
    })),
    ...SUPPLIERS.map(([id, name, city]) => ({ id, type: 'S', name, town: city + ', India', currency: 'INR', terms: 60 })),
  ]

  const routes = [
    { id: 'r1', name: 'Damak – Urlabari – Itahari', salesmanId: 'u3', regionId: 'rg1', days: ['Sun', 'Tue', 'Thu'], stops: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'] },
    { id: 'r2', name: 'Birtamode – Kakarbhitta – Bhadrapur', salesmanId: 'u4', regionId: 'rg2', days: ['Sun', 'Wed', 'Fri'], stops: ['c7', 'c8', 'c9', 'c10', 'c11', 'c12'] },
    { id: 'r3', name: 'Ilam hills & Gauradaha', salesmanId: 'u5', regionId: 'rg3', days: ['Mon', 'Thu'], stops: ['c14', 'c15', 'c13', 'c16'] },
  ]

  const docs = [], payments = [], moves = []
  let qn = 1, sn = 1, inv = 1, rc = 1
  const customers = partners.filter(p => p.type === 'C')
  const pickLines = () => {
    const n = 1 + Math.floor(r() * 4), used = new Set(), lines = []
    while (lines.length < n) {
      const it = items[Math.floor(r() * items.length)]
      if (used.has(it.id)) continue
      used.add(it.id)
      const qty = Math.max(1, Math.round((it.cost > 8000 ? 2 : it.cost > 2000 ? 5 : 14) * r()))
      lines.push({ itemId: it.id, qty, price: it.price, disc: [0, 0, 2, 5, 5, 8][Math.floor(r() * 6)] })
    }
    return lines
  }

  // opening balances (older than the demo window)
  customers.forEach((c, i) => {
    if (i % 3 === 2) return
    const amt = Math.round(c.creditLimit * (0.15 + r() * 0.35) / 100) * 100
    docs.push({ id: 'ob' + c.id, kind: 'INV', no: 'OB/' + c.id, date: addDays(today, -95 - Math.floor(r() * 20)), partnerId: c.id, salesmanId: c.salesmanId, godown: 'DMK', lines: [], opening: amt, status: 'Invoiced', approvals: [] })
  })

  // 90 days of invoiced history
  for (let d = -90; d <= -1; d++) {
    const date = addDays(today, d)
    if (new Date(date).getDay() === 6) continue // Saturday off
    const count = 1 + Math.floor(r() * 4)
    for (let k = 0; k < count; k++) {
      const c = customers[Math.floor(r() * customers.length)]
      const lines = pickLines(), godown = ['Birtamode', 'Kakarbhitta', 'Bhadrapur'].includes(c.town) ? 'BTM' : 'DMK'
      const soId = 'so' + sn
      docs.push({ id: soId, kind: 'SO', no: 'SO-' + String(sn++).padStart(4, '0'), date, partnerId: c.id, salesmanId: c.salesmanId, godown, lines, status: 'Invoiced', approvals: [{ step: 'Supervisor', by: 'Suresh Karki', at: date, action: 'Approved' }] })
      const invId = 'inv' + inv
      docs.push({ id: invId, kind: 'INV', no: 'INV-' + String(inv++).padStart(4, '0'), date, partnerId: c.id, salesmanId: c.salesmanId, godown, lines, status: 'Invoiced', baseId: soId, approvals: [] })
      lines.forEach(l => moves.push({ date, itemId: l.itemId, godown, qty: -l.qty, ref: 'INV-' + String(inv - 1).padStart(4, '0') }))
    }
    if (r() < 0.55) {
      const c = customers[Math.floor(r() * customers.length)]
      payments.push({ id: 'rc' + rc, no: 'RC-' + String(rc++).padStart(4, '0'), kind: 'in', date, partnerId: c.id, amount: Math.round((20000 + r() * 160000) / 500) * 500, mode: r() < 0.6 ? 'Bank' : 'Cash', ref: '' })
    }
  }

  // live pipeline: quotations and orders at each approval step
  const live = [
    ['QT', 'Open', 'c6', -2], ['QT', 'Open', 'c9', -1], ['QT', 'Open', 'c13', 0],
    ['SO', 'Pending Supervisor', 'c1', 0], ['SO', 'Pending Supervisor', 'c7', 0],
    ['SO', 'Pending Owner', 'c9', -1], ['SO', 'Pending Owner', 'c12', 0],
    ['SO', 'To Pick', 'c3', -1], ['SO', 'To Pick', 'c10', 0], ['SO', 'To Bill', 'c4', -1],
  ]
  live.forEach(([kind, status, pid, d]) => {
    const c = partners.find(p => p.id === pid), date = addDays(today, d)
    const lines = pickLines()
    if (status === 'Pending Owner') lines[0].disc = 12
    const approvals = []
    if (['Pending Owner', 'To Pick', 'To Bill'].includes(status)) approvals.push({ step: 'Supervisor', by: 'Suresh Karki', at: date, action: 'Approved' })
    if (status === 'To Bill') approvals.push({ step: 'Store', by: 'Gita Bhandari', at: date, action: 'Picked' })
    const no = kind === 'QT' ? 'QT-' + String(qn++).padStart(4, '0') : 'SO-' + String(sn++).padStart(4, '0')
    docs.push({ id: kind.toLowerCase() + 'L' + no, kind, no, date, partnerId: pid, salesmanId: c.salesmanId, godown: ['Birtamode', 'Kakarbhitta', 'Bhadrapur'].includes(c.town) ? 'BTM' : 'DMK', lines, status, approvals, note: status === 'Pending Owner' ? 'Discount above 10% — needs owner OK' : '' })
  })

  // imports with LC tracking
  const imp = (no, sup, d, stage, lcStatus, border, lineDefs, loan, exp) => {
    const lines = lineDefs.map(([idx, qty]) => ({ itemId: items[idx].id, qty, inrRate: items[idx].inr }))
    const inrTotal = lines.reduce((s, l) => s + l.qty * l.inrRate, 0)
    return {
      id: 'im' + no, no: 'IMP-' + no, supplierId: sup, date: addDays(today, d), stage, border, godown: 'DMK', lines,
      lc: { no: lcStatus ? 'LC/' + (2600 + Number(no)) + '/NIC' : '', bank: lcStatus ? ['NIC Asia Bank', 'Global IME Bank', 'Nabil Bank'][Number(no) % 3] : '', amountInr: inrTotal, opened: lcStatus ? addDays(today, d + 4) : '', expiry: lcStatus ? addDays(today, d + 94) : '', margin: 20, status: lcStatus || 'Not applied', loanNo: loan ? 'TR-' + (8800 + Number(no)) : '', loanAmt: loan ? Math.round(inrTotal * 1.6 * 0.8) : 0, interest: 10.5 },
      expenses: exp ? [['Customs duty', 0.12], ['Customs VAT', 0.13], ['Bank LC charges', 0.006]].map(([name, pct]) => ({ name, amt: Math.round(inrTotal * 1.6 * pct) })) : [],
      eta: addDays(today, d + 40),
    }
  }
  const imports = [
    imp('041', 's6', -70, 'Received', 'Retired', 'Birgunj', [[13, 10], [14, 18]], true, true),
    imp('044', 's2', -32, 'At customs', 'Docs received', 'Kakarbhitta', [[3, 120], [4, 80], [5, 200]], true, true),
    imp('045', 's11', -24, 'Dispatched', 'Opened', 'Jogbani', [[24, 40], [25, 120]], true, false),
    imp('046', 's3', -9, 'LC opened', 'Opened', 'Kakarbhitta', [[6, 80], [7, 50]], false, false),
    imp('047', 's1', -3, 'Proforma', 'Applied', 'Kakarbhitta', [[0, 30], [1, 60], [2, 150]], false, false),
  ]
  imports[0].receivedOn = addDays(today, -28)
  moves.push(...imports[0].lines.map(l => ({ date: imports[0].receivedOn, itemId: l.itemId, godown: 'DMK', qty: l.qty, ref: 'GRN IMP-041' })))
  payments.push({ id: 'pv1', no: 'PV-0001', kind: 'out', date: addDays(today, -40), partnerId: 's6', amount: Math.round(imports[0].lc.amountInr * 1.6), mode: 'LC', ref: imports[0].lc.no })

  // opening stock so each item's ledger reconciles to its current stock
  items.forEach(it => GODOWNS.forEach(g => {
    const moved = moves.filter(m => m.itemId === it.id && m.godown === g.id).reduce((a, m) => a + m.qty, 0)
    const open = it.stock[g.id] - moved
    if (open > 0) moves.unshift({ date: addDays(today, -91), itemId: it.id, godown: g.id, qty: open, ref: 'Opening stock' })
    else if (open < 0) it.stock[g.id] -= open // never let history drive stock negative
  }))

  // field visits for today (some done, some open)
  const visits = []
  const nowH = new Date().getHours()
  ;[['u3', ['c1', 'c2', 'c3']], ['u4', ['c7', 'c9']], ['u5', ['c14']]].forEach(([sm, stops]) => {
    const nowD = new Date(), now = nowD.getHours() + nowD.getMinutes() / 60
    stops.forEach((pid, i) => {
      const inH = 9 + i * 1.5
      if (inH > now) return // nothing later than the current time
      const done = inH + 0.6 <= now && (i < stops.length - 1 || nowH > 15)
      visits.push({ id: 'v' + sm + pid, salesmanId: sm, partnerId: pid, date: today, in: hm(inH), out: done ? hm(inH + 0.6) : '', outcome: done ? ['Order taken', 'Collected payment', 'No order — stock full'][i % 3] : '' })
    })
  })

  const salesmen = seedSalesmen()

  return {
    salesmen, regions: seedRegions(), ...seedPurchase(today),
    company: { name: 'Eastern Auto Distributors Pvt. Ltd.', short: 'EAD', pan: '6xxxxxxxx', vat: 0.13, inrRate: 1.6, ownerDiscount: 10 },
    items, partners, routes, docs, payments, imports, visits, moves,
    seq: { QT: qn, SO: sn, INV: inv, RC: rc, PV: 2, IMP: 48 },
    log: [],
  }
}

function hm(h) { const H = Math.floor(h), M = Math.round((h - H) * 60); return String(H).padStart(2, '0') + ':' + String(M).padStart(2, '0') }

export function seedSalesmen() {
  return [
    { id: 'u3', name: 'Ramesh Limbu', code: 'SM-001', regionId: 'rg1', phone: '9842012345', active: true },
    { id: 'u4', name: 'Bikash Rai', code: 'SM-002', regionId: 'rg2', phone: '9852034567', active: true },
    { id: 'u5', name: 'Anil Shrestha', code: 'SM-003', regionId: 'rg3', phone: '9817045678', active: true },
  ]
}

export function seedRegions() {
  return [
    { id: 'rg1', name: 'Jhapa West', towns: ['Damak', 'Urlabari', 'Itahari'], note: 'Damak base, highway towns west' },
    { id: 'rg2', name: 'Jhapa East', towns: ['Birtamode', 'Kakarbhitta', 'Bhadrapur'], note: 'Birtamode branch area, border' },
    { id: 'rg3', name: 'Ilam Hills', towns: ['Ilam', 'Gauradaha'], note: 'Hill route, fewer but larger shops' },
  ]
}

export const seedBanks = () => [
  { id: 'ba1', name: 'NIC Asia Current', bank: 'NIC Asia Bank', last4: '4521', type: 'Current', opening: 0, isDefault: true },
  { id: 'ba2', name: 'Global IME Current', bank: 'Global IME Bank', last4: '7710', type: 'Current', opening: 0 },
  { id: 'ba3', name: 'Nabil OD', bank: 'Nabil Bank', last4: '3388', type: 'Overdraft', opening: 0 },
]
export const EXPENSE_CATEGORIES = ['Rent', 'Electricity', 'Fuel', 'Vehicle repair', 'Internet & phone', 'Office supplies', 'Tea & refreshments', 'Insurance', 'Bank charges', 'Advertising', 'Travel', 'Other']

// sample expenses, recurring expenses, purchase requests and a request for quotes
export function seedPurchase(today) {
  const d = n => addDays(today, n)
  const expenses = [], recurring = []
  let n = 1
  const ex = (date, category, paidTo, amount, vat, mode, ref = '') => expenses.push({ id: 'ex' + n, no: 'EXP-' + String(n++).padStart(4, '0'), date, category, paidTo, amount, vat, mode, ref, note: '' })
  ;[-60, -30, 0].forEach(o => { const first = d(o).slice(0, 8) + '01'; if (first <= today) ex(first, 'Rent', 'Godown owner, Damak', 85000, 0, 'Bank', 'Monthly rent') })
  ;[-55, -25].forEach(o => ex(d(o), 'Electricity', 'NEA Damak', 6200 + o * -10, 0, 'Bank'))
  for (let o = -56; o <= -1; o += 7) ex(d(o), 'Fuel', 'Sita Petrol Pump', 9500 + (o % 3) * 400, 0, 'Cash')
  ex(d(-40), 'Vehicle repair', 'Jhapa Auto Works', 14800, 1924, 'Bank', 'Bolero clutch')
  ex(d(-20), 'Internet & phone', 'WorldLink', 2500, 325, 'Bank')
  ex(d(-12), 'Advertising', 'Kantipur FM Jhapa', 18000, 2340, 'Bank', 'Dashain offer ad')
  ex(d(-3), 'Tea & refreshments', 'Local shop', 3200, 0, 'Cash')
  recurring.push(
    { id: 're1', name: 'Godown rent — Damak', category: 'Rent', paidTo: 'Godown owner, Damak', amount: 85000, vat: 0, mode: 'Bank', frequency: 'Monthly', next: (() => { const t = new Date(today + 'T00:00:00'); t.setMonth(t.getMonth() + 1, 1); return t.toISOString().slice(0, 10) })(), active: true },
    { id: 're2', name: 'WorldLink internet', category: 'Internet & phone', paidTo: 'WorldLink', amount: 2500, vat: 325, mode: 'Bank', frequency: 'Monthly', next: d(-1), active: true },
    { id: 're3', name: 'Bolero insurance', category: 'Insurance', paidTo: 'Shikhar Insurance', amount: 32000, vat: 0, mode: 'Bank', frequency: 'Yearly', next: d(40), active: true },
  )
  const purchaseRequests = [
    { id: 'pr1', no: 'PRQ-0001', date: d(-2), by: 'Gita Bhandari (Store)', lines: [{ itemId: 'i7', qty: 60 }, { itemId: 'i25', qty: 20 }], needBy: d(30), note: 'Tie rods and 65Ah batteries nearly out; two garages asking', status: 'Pending' },
    { id: 'pr2', no: 'PRQ-0002', date: d(-6), by: 'Suresh Karki (Supervisor)', lines: [{ itemId: 'i21', qty: 80 }, { itemId: 'i22', qty: 80 }], needBy: d(40), note: 'Pulsar/Apache electricals moving fast before festival season', status: 'Approved', decidedBy: 'Owner', decidedOn: d(-5), rfqId: 'rq1' },
  ]
  const rfqs = [
    { id: 'rq1', no: 'RFQ-0001', date: d(-5), prId: 'pr2', lines: [{ itemId: 'i21', qty: 80 }, { itemId: 'i22', qty: 80 }], supplierIds: ['s9', 's2'], dueBy: d(2), status: 'Open', note: 'Price for 80 each, FOR Kakarbhitta',
      quotes: { s9: { rates: { i21: 1310, i22: 745 }, leadDays: 21, note: 'Valid 30 days', receivedOn: d(-2) }, s2: { rates: { i21: 1365, i22: 720 }, leadDays: 14, note: 'Can ship in 2 weeks', receivedOn: d(-1) } } },
  ]
  return { expenses, recurring, purchaseRequests, rfqs }
}
