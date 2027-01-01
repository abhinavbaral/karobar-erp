import DEMO_IMPORT from './demoImport.json'
import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { fyStart } from '../lib/bs.js'
import { seedGroups, groupById, groupSubtree, groupOfLedger, groupDeleteBlock } from './groups.js'
import { migrateStock, seedStockGroups, godownList, godownName, mainGodown, unitList, groupList as stockGroups, stockGroupSubtree, stockDeleteBlock, itemUsed } from './stock.js'
import { makeSeed, USERS, seedSalesmen, seedRegions, seedPurchase, seedBanks } from './seed.js'
import { needsOwner, landed, totalStock, users, normalizeImport, stageOf, withCustomsVat, CUSTOMS_VAT, LOCAL_VAT, docTotals, userName, commissionCost, insuranceLedger, INSURANCE_COST } from './calc.js'
import { todayISO, nowHM, setDateMode } from '../lib/format.js'
import { orderRoute, routeOf, sendTarget, stepStatus, stepTitle, canActStep, routeError, enteredBy, placeOnRoute, DEFAULT_ROUTE, fmtQty } from './route.js'
import { unitOf } from './stock.js'
import { seedStations, seedField, cashWith, EXP_CATS, CHEQUE_STATES, stationOf, customerDetails, seedVisitsAndEarnings, EARN_TYPES } from './field.js'

const KEY = 'karobar-erp-v1'
const Ctx = createContext(null)

// Once: the demo's open orders go, so the client can follow a new order into the books himself.
// Purchase side: every PO/import, request, RFQ and its L/C journals. Sales side: orders not yet billed and unbilled
// delivery challans (their stock comes back). Posted bills, and the orders behind them, stay as sales history.
// "L/C amendment charges" in the custom sheet = every posted amendment charge of this order (not once it is locked)
const AMEND_COST = 'L/C amendment charges'
function amendCost(s, imp, newLines, dropNo) {
  if (imp.costLocked) return
  const old = (s.journals || []).filter(j => j.importId === imp.id && String(j.kind).startsWith('amend') && j.no !== dropNo && /Bank Commission$/.test(j.lines[0][0]))
  // the journal being posted is already in s.journals; the one being reversed is left out by its number
  const total = Math.round(old.reduce((a, j) => a + j.lines[0][1], 0))
  imp.expenses = imp.expenses.filter(e => e.name !== AMEND_COST).concat(total ? [{ name: AMEND_COST, amt: total }] : [])
}

// "Freight charge" in the custom sheet = the freight posted on the order's "To pay" LRs (not once the sheet is locked)
function freightCost(s, imp, dropNo) {
  if (imp.costLocked) return
  const js = (s.journals || []).filter(j => j.importId === imp.id && String(j.kind).startsWith('freight') && j.no !== dropNo)
  const total = Math.round(js.reduce((a, j) => a + j.lines[0][1], 0))
  imp.expenses = imp.expenses.filter(e => e.name !== 'Freight charge').concat([{ name: 'Freight charge', amt: total }])
}

// one row of an item master / Excel import → the stock item (made if new; a known part only gets its empty fields filled)
function upsertItem(s, r, k, at, code) {
  let made = 0
        let it = s.items.find(i => i.code.toLowerCase() === code.toLowerCase())
        let groupId = r.groupId || ''
        if (!groupId && r.group) {
          const g = s.stockGroups.find(x => [x.name, x.alias].filter(Boolean).some(n => n.toLowerCase() === String(r.group).trim().toLowerCase()))
          if (g) groupId = g.id
          else { const ng = { id: 'g' + Date.now().toString(36) + k, name: String(r.group).trim(), alias: '', parentId: null, addQty: true }; s.stockGroups.push(ng); groupId = ng.id }
        }
        if (!it) {
          if (!String(r.name || '').trim()) throw new Error(at + code + ' is a new part — give its description')
          saveOneItem(s, { code, name: r.name, groupId, company: r.company, brand: r.brand, hsn: r.hsn, unit: s.units.find(u => u.symbol === r.unit || u.id === r.unit)?.id || 'pcs', inr: +r.inr || 0, cost: +r.cost || 0, price: +r.price || 0, mrp: +r.mrp || 0, reorder: 10 })
          it = s.items.find(i => i.code.toLowerCase() === code.toLowerCase()); made = 1
        } else {
          // fill what the master doesn't have yet; never overwrite what is already there
          for (const [k, v] of [['hsn', r.hsn], ['company', r.company], ['brand', r.brand]]) if (!it[k] && v) it[k] = String(v).trim()
          if (groupId && !it.groupId) { it.groupId = groupId; it.cat = s.stockGroups.find(g => g.id === groupId)?.name || '' }
          for (const [k, v] of [['inr', r.inr], ['price', r.price], ['mrp', r.mrp]]) if (!+it[k] && +v > 0) it[k] = +v
          if (!+it.cost && +r.cost > 0 && !Object.values(it.stock || {}).some(q => q > 0)) it.cost = +r.cost
        }
  return { it, made }
}

function clearDemoOrders(st) {
  if (st.ordersCleared) return st
  const gone = new Set((st.docs || []).filter(d => (d.kind === 'SO' && d.status !== 'Invoiced') || (d.kind === 'DC' && d.status === 'Not invoiced')).map(d => d.id))
  const goneDocs = (st.docs || []).filter(d => gone.has(d.id)), refs = new Set(goneDocs.map(d => d.no))
  const items = (st.items || []).map(i => ({ ...i, stock: { ...(i.stock || {}) } }))
  ;(st.moves || []).filter(m => refs.has(m.ref)).forEach(m => { const it = items.find(i => i.id === m.itemId); if (it) it.stock[m.godown] = (it.stock[m.godown] || 0) - m.qty })
  const impIds = new Set((st.imports || []).map(i => i.id))
  return { ...st, ordersCleared: true, imports: [], purchaseRequests: [], rfqs: [], stockReqs: [], items,
    docs: (st.docs || []).filter(d => !gone.has(d.id)),
    moves: (st.moves || []).filter(m => !refs.has(m.ref)),
    payments: (st.payments || []).filter(p => !(p.kind === 'out' && p.mode === 'LC') && !impIds.has(p.importId)),
    journals: (st.journals || []).filter(j => !impIds.has(j.importId)),
    notifications: (st.notifications || []).filter(n => !gone.has(n.docId) && !impIds.has(n.importId)) }
}

// Once: a complete received import (Brakes India, L/C SI1326 M 44306 — the office's own cost sheet) from PO to L/C closed,
// with its journals and stock, so every figure can be followed into the ledgers. Numbers are taken from the running series.
function addReceivedDemo(st) {
  if (st.receivedDemo) return st
  // continue each series after whatever is already there (on first load the counters may not exist yet)
  const top = (list, re) => Math.max(0, ...(list || []).map(x => +((x.no || '').match(re) || [])[1] || 0))
  const seq = { ...st.seq }
  seq.JV = Math.max(+seq.JV || 1, top(st.journals, /^JV-(\d+)$/) + 1)
  seq.IMP = Math.max(+seq.IMP || 1, top(st.imports, /^IMP-(\d+)$/) + 1)
  if ((st.imports || []).some(i => i.lc?.no === DEMO_IMPORT.imports[0].lc.no)) return { ...st, receivedDemo: true }
  const map = {}
  DEMO_IMPORT.imports.forEach(i => { map[i.no] = 'IMP-' + String(seq.IMP++).padStart(3, '0') })
  DEMO_IMPORT.journals.forEach(j => { map[j.no] = 'JV-' + String(seq.JV++).padStart(4, '0') })
  // older data may not have its stock groups yet: make them from the item categories first, so they aren't skipped later
  if (!st.stockGroups) st = { ...st, stockGroups: seedStockGroups(st.items || []) }
  const grp = st.stockGroups.find(g => g.name.toLowerCase() === DEMO_IMPORT.stockGroups[0].name.toLowerCase())
  if (grp) map[DEMO_IMPORT.stockGroups[0].id] = grp.id
  const re = new RegExp(Object.keys(map).map(k => k.replace(/[-]/g, '\\-')).join('|'), 'g')
  const fx = JSON.parse(JSON.stringify(DEMO_IMPORT).replace(re, m => map[m]))
  return { ...st, receivedDemo: true, seq,
    imports: [...(st.imports || []), ...fx.imports], items: [...st.items, ...fx.items], journals: [...(st.journals || []), ...fx.journals],
    moves: [...(st.moves || []), ...fx.moves], partners: [...st.partners, ...fx.partners],
    stockGroups: grp ? st.stockGroups : [...(st.stockGroups || []), ...fx.stockGroups] }
}

const withBrands = st => st.brands ? st : { ...st, brands: [...new Set((st.items || []).map(i => i.brand).filter(Boolean))].sort().map((name, k) => ({ id: 'br' + k, name, company: (st.items || []).find(i => i.brand === name && i.company)?.company || '' })) }
const migrate = st0 => {
  const st = withBrands(addReceivedDemo(clearDemoOrders(st0)))
  const regions = st.regions || seedRegions()
  // older saves kept territory as free text: match it to a region, or make one from it
  const salesmen = (st.salesmen || []).map(m => {
    if (m.regionId !== undefined) return m
    const t = m.territory || ''
    let r = regions.find(x => x.name === t || (x.towns.length && x.towns.every(tw => t.includes(tw)))) || (t ? null : undefined)
    if (r === null) { r = { id: 'rg' + Math.random().toString(36).slice(2, 8), name: m.territory, towns: [], note: '' }; regions.push(r) }
    const { territory, ...rest } = m; return { ...rest, regionId: r?.id || '' }
  })
  const docs = [...(st.docs || [])], moves = [...(st.moves || [])], items = (st.items || []).map(i => ({ ...i, stock: { ...i.stock } })), seq = { DC: 1, SR: 1, ...st.seq }
  docs.filter(d => d.kind === 'SO' && d.status === 'To Bill' && !docs.some(x => x.kind === 'DC' && x.baseId === d.id)).forEach(d => {
    const no = 'DC-' + String(seq.DC++).padStart(4, '0')
    docs.push({ ...structuredClone(d), id: 'dc-' + d.id, kind: 'DC', no, status: 'Not invoiced', baseId: d.id, approvals: [], vehicle: '', driver: '', note: '' })
    d.lines.forEach(l => { const it = items.find(i => i.id === l.itemId); if (it) { it.stock[d.godown] = (it.stock[d.godown] || 0) - l.qty; moves.push({ date: d.date, itemId: it.id, godown: d.godown, qty: -l.qty, ref: no }) } })
  })
  const route = st.orderRoute || DEFAULT_ROUTE
  docs.forEach((d, i) => { docs[i] = placeOnRoute(d, route) })
  // orders saved before the fix that are stuck at an owner approval although the owner already approved them: move them on
  docs.forEach(d => {
    const R = d.route || route
    if (d.kind !== 'SO' || d.step == null || !d.approvals?.some(a => a.action === 'Approved' && (a.step === 'Owner' || a.role === 'Owner'))) return
    let i = d.step
    while (i < R.length - 1 && R[i]?.kind === 'review' && R[i].role === 'Owner') { d.approvals.push({ step: 'Owner', by: 'System', at: todayISO() + ' ' + nowHM(), action: 'Skipped', note: 'Already approved by the owner' }); i++ }
    if (i !== d.step) { d.step = i; d.status = stepStatus(R[i]) }
  })
  const pur = st.expenses ? {} : seedPurchase(todayISO())
  // stations: every customer belongs to one; field money (collections, expenses, handovers, targets) seeded once
  const stations = st.stations || seedStations(st.partners)
  const partners = (st.partners || []).map((p, i) => customerDetails(p.type === 'C' && !p.stationId ? { ...p, stationId: stationOf({ stations }, p)?.id || '' } : p, i))
  let field = {}
  closeOldVisits(st)
  const more = st.earnings ? {} : (() => { const x = seedVisitsAndEarnings({ ...st, partners }); return { visits: [...x.visits, ...(st.visits || [])], earnings: x.earnings } })()
  if (!st.fieldExpenses) { const f = seedField({ ...st, partners, stations, seq }); field = { payments: [...(st.payments || []), ...f.payments], fieldExpenses: f.fieldExpenses, handovers: f.handovers, targets: f.targets }; seq.RC = f.rc; seq.FE = f.fe; seq.HO = f.ho }
  return { ...st, ...pur, trips: undefined, reminders: st.reminders || [], stockIns: st.stockIns || [], stockReqs: st.stockReqs || [], stations, partners, fieldExpenses: st.fieldExpenses || [], handovers: st.handovers || [], targets: st.targets || [], earnings: st.earnings || [], ...field, ...more, notifications: st.notifications || [], notifyOn: { step: true, rejected: true, qty: true, invoiced: true, ...(st.notifyOn || {}) }, orderRoute: route, regions, salesmen, docs, moves, items, clearings: st.clearings || [], bankAccounts: st.bankAccounts || seedBanks(), groups: st.groups || seedGroups(), ledgers: st.ledgers || [], ledgerGroups: st.ledgerGroups || {}, journals: st.journals || [], seq: { EXP: 20, PRQ: 3, RFQ: 2, JV: 1, CLR: 1, SIN: 1, SA: 1, FE: 1, HO: 1, ...seq }, imports: (st.imports || []).map(i => normalizeImport(i, st)).map(i => ['Docs received', 'Accepted'].includes(i.lc?.status) ? { ...i, lc: { ...i.lc, status: 'Opened' } } : i).map(i => i.kind === 'local' ? i : ({ ...i, expenses: withCustomsVat(i.expenses || []) })), ...migrateStock(st) }
}

// saved JSON (or nothing) → a ready state. The phone app passes what it read from its own storage.
// The software starts blank. Data saved before the blank start is wiped once; demo data loaded later is kept.
export function hydrate(raw) {
  try { if (raw) { const st = JSON.parse(raw); if (!st.blankStart) return makeBlank(); if (!st.salesmen) st.salesmen = seedSalesmen(); return migrate(st) } } catch { /* bad or old data */ }
  return makeBlank()
}
export const makeDemo = () => migrate({ ...makeSeed(), blankStart: true })

// Nothing entered: no company details, items, parties, banks, staff in the field, bills or journals.
// Kept: the account groups, units, one main godown, the order route and notification settings.
export function makeBlank() {
  const d = migrate(makeSeed())
  const empty = Object.fromEntries(Object.entries(d).filter(([, v]) => Array.isArray(v)).map(([k]) => [k, []]))
  const main = (d.godowns || []).find(g => g.system) || { id: 'MAIN', system: true }
  return { ...d, ...empty, blank: true, blankStart: true, ordersCleared: true, receivedDemo: true,
    company: { name: '', short: '', pan: '', address: '', phone: '', email: '', vat: 0.13, inrRate: d.company.inrRate, ownerDiscount: 10, dateMode: 'BS' },
    groups: d.groups, units: d.units, godowns: [{ ...main, name: 'Main godown' }], orderRoute: d.orderRoute, notifyOn: d.notifyOn, ledgerGroups: {},
    seq: Object.fromEntries(Object.keys(d.seq).map(k => [k, 1])) }
}
function load() {
  let raw = null; try { raw = localStorage.getItem(KEY) } catch { /* storage blocked */ }
  return hydrate(raw)
}
export const STORE_KEY = KEY
// web default: the browser's localStorage. The phone app passes its own { save, saveUser }.
const webPersist = {
  save: st => { try { localStorage.setItem(KEY, JSON.stringify(st)) } catch { /* ignore */ } },
  saveUser: id => { try { localStorage.setItem(KEY + ':user', id) } catch { /* ignore */ } },
}


// create or alter one stock item (shared by the single form and the Multiple Stock Items grid)
const FY_START = fyStart()
const QUIET = Symbol('quiet')
// demo: today's salesmen who already checked in are on a trip that began 20 minutes before their first visit
function saveOneItem(s, item) {
  const code = (item.code || '').trim(), name = (item.name || '').trim()
  const brand = (item.brand || '').trim()
  if (brand) { s.brands = s.brands || []; if (!s.brands.some(b => b.name.toLowerCase() === brand.toLowerCase())) s.brands.push({ id: 'br' + Date.now().toString(36) + s.brands.length, name: brand, company: (item.company || '').trim() }) }
  if (!code) throw new Error('Give the item a part no.')
  if (!name) throw new Error('Give the item a name.')
  if (s.items.some(i => i.id !== item.id && i.code.toLowerCase() === code.toLowerCase())) throw new Error('Part no. ' + code + ' is already used by another item.')
  const unit = s.units.find(u => u.id === item.unit)
  if (!unit) throw new Error('Choose a unit for the item.')
  if (item.groupId && !s.stockGroups.some(g => g.id === item.groupId)) throw new Error('That stock group does not exist.')
  if (item.vatRate != null && item.vatRate !== '' && (!Number.isFinite(+item.vatRate) || +item.vatRate < 0 || +item.vatRate > 100)) throw new Error('VAT rate must be between 0 and 100.')
  for (const [k, what] of [['reorder', 'Reorder level'], ['price', 'Sales rate'], ['mrp', 'MRP'], ['inr', 'INR rate'], ['cost', 'Cost rate']]) if (+item[k] < 0) throw new Error(what + ' can’t be negative.')
  const op = item.opening && +item.opening.qty ? { qty: +item.opening.qty, rate: +item.opening.rate || 0, godown: item.opening.godown || mainGodown(s).id } : null
  if (op) {
    if (op.qty < 0 || op.rate < 0) throw new Error('Opening quantity and rate can’t be negative.')
    const f = 10 ** unit.decimals
    if (Math.round(op.qty * f) !== op.qty * f) throw new Error(unit.symbol + ' allows ' + unit.decimals + ' decimal place' + (unit.decimals === 1 ? '' : 's') + '.')
    if (!s.godowns.some(g => g.id === op.godown)) throw new Error('That godown does not exist.')
  }
  const group = s.stockGroups.find(g => g.id === item.groupId)
  const rec = { code, name, brand: (item.brand || '').trim(), company: (item.company || '').trim(), hsn: String(item.hsn || '').trim(), fits: (item.fits || '').trim(), unit: unit.id, groupId: item.groupId || null, cat: group?.name || '',
    inr: +item.inr || 0, price: +item.price || 0, mrp: +item.mrp || 0, reorder: +item.reorder || 0,
    vatRate: item.vatRate === '' || item.vatRate == null ? null : +item.vatRate, salesLedger: item.salesLedger || '' }
  const was = item.id && s.items.find(i => i.id === item.id)
  const setOpening = it => {
    s.moves = s.moves.filter(m => !(m.itemId === it.id && String(m.ref).startsWith('OPENING')))
    it.stock = Object.fromEntries(s.godowns.map(g => [g.id, 0])); it.opening = op
    if (op) { it.stock[op.godown] = op.qty; it.cost = op.rate; s.moves.push({ date: FY_START, itemId: it.id, godown: op.godown, qty: op.qty, ref: 'OPENING' }) }
  }
  if (was) {
    const used = itemUsed(s, was.id), sameOpening = JSON.stringify(was.opening || null) === JSON.stringify(op)
    if (!sameOpening && used) throw new Error(was.code + ' already has stock movements, so its opening stock can’t change. Use a stock adjustment instead.')
    if (was.unit !== rec.unit && used) throw new Error(was.code + ' is already used, so its unit can’t change.')
    Object.assign(was, rec)
    if (!sameOpening) setOpening(was)
    return was.code + ' updated'
  }
  const it = { ...rec, id: 'i' + Date.now() + Math.random().toString(36).slice(2, 6), cost: 0, stock: {}, opening: null }
  s.items.push(it); setOpening(it)
  if (!op && +item.cost > 0) it.cost = +item.cost // cost rate (NPR) of a new part, until stock comes in
  return code + ' added'
}

export function StoreProvider({ children, initialState, initialUser, persist = webPersist }) {
  const [state, setState] = useState(() => initialState || load())
  const [userId, setUserId] = useState(() => { if (initialUser) return initialUser; try { return localStorage.getItem(KEY + ':user') || 'u1' } catch { return 'u1' } })
  const [toast, setToast] = useState(null)
  const user = users(state).find(u => u.id === userId) || USERS[0]
  setDateMode(state.company.dateMode) // every date on screen follows the company's BS / AD choice

  useEffect(() => { persist.save(state) }, [state])
  useEffect(() => { persist.saveUser(userId) }, [userId])
  // a problem stays long enough to read (and has a close button); a done message goes quickly
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.ok ? 3200 : Math.max(8000, toast.text.length * 70)); return () => clearTimeout(t) }, [toast])

  // every action: clone, mutate the draft, log it. Throwing an Error shows it as a toast.
  const ref = useRef(state); ref.current = state
  const run = useCallback((label, fn) => {
    const draft = structuredClone(ref.current)
    try {
      const msg = fn(draft)
      if (msg === QUIET) { ref.current = draft; setState(draft); return true } // housekeeping: no toast, no log line
      draft.log.unshift({ at: todayISO() + ' ' + nowHM(), who: user.name + ' (' + user.role + ')', text: msg || label })
      draft.log = draft.log.slice(0, 200)
      ref.current = draft; setState(draft); setToast({ ok: true, text: msg || label })
      return true
    } catch (e) { setToast({ ok: false, text: e.message }); return false }
  }, [user])

  // change the data without a toast or a log line (cloud data arriving)
  const patch = useCallback(fn => { const st = fn(ref.current); ref.current = st; setState(st) }, [])
  // actions that run somewhere else (a cloud company's sales run in the database): same names, async
  const [overrides, setOverrides] = useState(null)
  const queue = useRef(Promise.resolve(true))
  const actions = useMemo(() => {
    const a = makeActions(run, user)
    if (!overrides) return a
    const local = { ...a } // an override can still do the local part after the cloud's
    // one at a time: each waits for the one before it and starts from the data it left (two saves of the same
    // document sent together would clash — "changed by … a moment ago")
    for (const [k, fn] of Object.entries(overrides)) {
      a[k] = (...args) => {
        const waitPrev = Promise.race([queue.current, new Promise(r => setTimeout(r, 30000))]) // never stuck behind one that hangs
        const p = waitPrev.then(() => fn({ state: ref.current, user, local, patch }, ...args))
          .then(msg => { if (msg) setToast({ ok: true, text: msg }); return true })
          .catch(e => { setToast({ ok: false, text: e.message }); return false })
        queue.current = p
        return p
      }
    }
    return a
  }, [run, user, overrides, patch])
  // replace everything with data from elsewhere (another device, via the cloud): no toast, no log line
  const replace = useCallback(data => { const st = hydrate(data ? JSON.stringify(data) : null); ref.current = st; setState(st) }, [])
  const value = { state, user, setUserId, actions, toast, setToast, replace, patch, setOverrides, reset: () => { setState(makeDemo()); setToast({ ok: true, text: 'Demo data loaded' }) },
    clear: () => { setState(makeBlank()); setUserId(USERS[0].id); setToast({ ok: true, text: 'Everything cleared — blank software' }) } }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useStore = () => useContext(Ctx)


// new draft purchase order (also used when an RFQ is awarded)
// the custom sheet's usual costs (import duty and excise come from the pragyapan, per part)
export const COST_HEADS = ['Custom L/U', 'CSF', 'Freight charge', 'Load / unload charge', 'Truck fare', 'Miscellaneous expenses']
export const DELIVERY_TERMS = ['EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DDP', 'FOR border']
export const PAYMENT_TERMS = ['L/C at sight', 'Usance L/C', 'TT in advance', 'TT against documents', 'Documents against payment (DP)', 'Documents against acceptance (DA)', 'Open account']

function createPO(s, f) {
  if (!f.supplierId) throw new Error('Choose a vendor')
  const no = 'IMP-' + String(s.seq.IMP++).padStart(3, '0')
  if (f.kind === 'local') { // a local purchase: PO → goods received (GRN no.) → purchase entry, in rupees, VAT on the vendor's bill
    s.imports.unshift({
      id: 'im' + Date.now(), no, flow: 2, kind: 'local', date: todayISO(), supplierId: f.supplierId, border: '', godown: f.godown || mainGodown(s).id, eta: f.expected || '',
      stage: 'PO sent', inrRate: 1, costBasis: 'value', lines: f.lines || [], poLines: [],
      po: { status: 'Draft', sentOn: '', terms: 'Delivered to our godown', payment: 'Credit 30 days', expected: f.expected || '', notes: '' },
      pi: { no: '', date: '', validTill: '', accepted: false },
      lc: { mode: 'Local', no: '', bank: '', amountInr: 0, status: 'Local', margin: 0, loanAmt: 0, interest: 0, ttPaidOn: '' },
      tracking: { invoiceNo: '', invoices: [], files: [], docs: {}, events: {} },
      expenses: [{ name: LOCAL_VAT, amt: 0, vat: true }, { name: 'Freight & cartage', amt: 0, vat: false }],
      grn: null, costLocked: false, entry: null, returns: [],
    })
    return no
  }
      s.imports.unshift({
        id: 'im' + Date.now(), no, flow: 2, date: todayISO(), supplierId: f.supplierId, border: f.border || 'Kakarbhitta', godown: f.godown || mainGodown(s).id, eta: f.expected || '',
        stage: 'PO sent', inrRate: s.company.inrRate, costBasis: 'value', lines: f.lines || [], poLines: [],
        po: { status: 'Draft', sentOn: '', terms: 'FOR border, Indian side', payment: 'Irrevocable LC at sight', expected: f.expected || '', notes: '' },
        pi: { no: '', date: '', validTill: '', accepted: false, delivery: 'FOB', place: '', payment: 'L/C at sight', usanceDays: '', tolerance: 10, otherTerms: '', bank: { ...(s.partners.find(p => p.id === f.supplierId)?.bank || {}) } },
        lc: { mode: 'LC', no: '', bank: '', amountInr: 0, applied: '', opened: '', lastShipment: '', expiry: '', usance: 0, maturity: '', margin: 20, status: 'Not applied', loanNo: '', loanAmt: 0, interest: 10.5, loanDue: '', ttPaidOn: '' },
        tracking: { invoiceNo: '', invoices: [], files: [], docs: {}, events: {} },
        expenses: [{ name: 'Customs VAT', amt: 0, vat: true }, { name: 'Customs duty', amt: 0, pct: '', vat: false }, ...COST_HEADS.map(name => ({ name, amt: 0, vat: false }))],
        costLocked: false, entry: null, returns: [],
      })
  return no
}

const nextNo = (s, k) => k + '-' + String(s.seq[k]++).padStart(4, '0')

// a cash sale: the receipt is made with the invoice, so the customer owes nothing on it
function cashReceipt(s, inv) {
  if (inv.payMode !== 'cash') return
  const no = nextNo(s, 'RC'), amount = Math.round(docTotals(inv, s.company.vat).total * 100) / 100
  s.payments.push({ id: no, no, kind: 'in', date: todayISO(), partnerId: inv.partnerId, amount, mode: 'Cash', ref: inv.no, auto: true })
}
// ── stock out / stock back / stock in ──────────────────────────────────────────
// Store keeper's stock out (packing) and stock back (returns) wait for the supervisor, who can ask the owner.
// The owner and supervisor post their own straight away; only they take stock in.
export const STOCK_DECIDERS = ['Owner', 'Supervisor']
const usersWithRole = (s, role) => users(s).filter(u => u.role === role).map(u => u.id)
const partnerName = (s, id) => s.partners.find(p => p.id === id)?.name || ''
export const openReq = (s, docId) => (s.stockReqs || []).find(q => q.docId === docId && q.status.startsWith('Pending'))
const itemOf = (s, id) => s.items.find(i => i.id === id)

// "4332252350 (Brake shoe) needs 5, has 2; …" — what is short, so the person knows what to change
const shortText = (s, lines, godown) => lines.map(l => { const it = itemOf(s, l.itemId); return `${it.code}${it.name ? ' (' + it.name + ')' : ''} needs ${l.qty}, has ${Math.max(0, it.stock[godown] || 0)}` }).join('; ')

function checkPack(s, d, role) {
  const why = needsOwner(s, d)
  if (why.length && role !== 'Owner' && !d.approvals.some(x => x.step === 'Owner' && x.action === 'Approved')) throw new Error(why[0] + ' — the owner has to approve this order before it is packed')
  const short = d.lines.filter(l => (itemOf(s, l.itemId).stock[d.godown] || 0) < l.qty)
  if (short.length) throw new Error(`Not enough stock in ${godownName(s, d.godown)} — ${shortText(s, short, d.godown)}. Lower the quantity, or ask the owner to move stock in`)
}
// makes the challan and takes the stock out; returns the challan no.
function doPack(s, d, extra = {}) {
  const no = nextNo(s, 'DC')
  s.docs.push({ ...structuredClone(d), id: 'dc' + Date.now(), kind: 'DC', no, date: todayISO(), status: 'Not invoiced', baseId: d.id, approvals: [], route: undefined, step: undefined, changes: undefined, packReq: undefined, vehicle: extra.vehicle || '', driver: extra.driver || '', note: '' })
  d.lines.forEach(l => { const it = itemOf(s, l.itemId); it.stock[d.godown] -= l.qty; s.moves.push({ date: todayISO(), itemId: it.id, godown: d.godown, qty: -l.qty, ref: no }) })
  return no
}
function checkReturn(s, r) {
  const inv = s.docs.find(d => d.id === r.invoiceId)
  if (!inv) throw new Error('Choose the invoice being returned')
  const lines = r.lines.filter(l => l.qty > 0)
  if (!lines.length) throw new Error('Enter a quantity to return')
  const waiting = (s.stockReqs || []).filter(q => q.kind === 'back' && q.invoiceId === inv.id && q.status.startsWith('Pending') && q !== r.via)
  for (const l of lines) {
    const sold = inv.lines.find(x => x.itemId === l.itemId)?.qty || 0
    const back = s.docs.filter(d => d.kind === 'SR' && d.baseId === inv.id).flatMap(d => d.lines).filter(x => x.itemId === l.itemId).reduce((a, x) => a + x.qty, 0)
      + waiting.flatMap(q => q.lines).filter(x => x.itemId === l.itemId).reduce((a, x) => a + x.qty, 0)
    if (l.qty > sold - back) throw new Error(`${itemOf(s, l.itemId).code}: only ${sold - back} can still be returned on ${inv.no}` + (waiting.length ? ' (counting returns waiting for approval)' : ''))
  }
  return inv
}
// credit note + good parts back into the godown
function doReturn(s, r) {
  const inv = checkReturn(s, r), lines = r.lines.filter(l => l.qty > 0)
  const no = nextNo(s, 'SR')
  const srLines = lines.map(l => { const o = inv.lines.find(x => x.itemId === l.itemId); return { itemId: l.itemId, qty: +l.qty, price: o.price, disc: o.disc || 0, restock: !!l.restock } })
  s.docs.push({ id: 'sr' + Date.now(), kind: 'SR', no, date: todayISO(), partnerId: inv.partnerId, salesmanId: inv.salesmanId, godown: inv.godown, lines: srLines, status: 'Credited', baseId: inv.id, approvals: [], note: r.reason || '', ...(r.via ? { reqNo: r.via.no, enteredBy: r.via.by } : {}) })
  srLines.filter(l => l.restock).forEach(l => { const it = itemOf(s, l.itemId); it.stock[inv.godown] = (it.stock[inv.godown] || 0) + l.qty; s.moves.push({ date: todayISO(), itemId: it.id, godown: inv.godown, qty: l.qty, ref: no }) })
  return `Credit note ${no} against ${inv.no}` + (srLines.some(l => l.restock) ? ' — good parts back in stock' : '')
}
// e = { godown, type: 'opening' | 'other', note, lines: [{ itemId, qty, rate }], newItems: [item…] (from Excel) }
/** how a shop can pay without cash or a cheque */
export const ONLINE_VIA = ['Fonepay', 'eSewa', 'Khalti', 'Bank transfer']
export const STOCK_IN_TYPES = [['opening', 'Opening stock'], ['other', 'Other stock in']]
function doStockIn(s, e, user) {
  if (!s.godowns.some(g => g.id === e.godown)) throw new Error('Choose the godown the stock goes into')
  ;(e.newItems || []).forEach(it => saveOneItem(s, it))
  const lines = (e.lines || []).map(l => ({ ...l, itemId: l.itemId || s.items.find(i => i.code.toLowerCase() === String(l.code || '').trim().toLowerCase())?.id, qty: +l.qty, rate: +l.rate || 0 })).filter(l => l.itemId || l.code || l.qty)
  if (!lines.length) throw new Error('Add at least one part')
  lines.forEach((l, k) => {
    if (!l.itemId) throw new Error(`Row ${k + 1}: part no. ${l.code || '(blank)'} is not a stock item`)
    if (!(l.qty > 0)) throw new Error(`Row ${k + 1}: ${itemOf(s, l.itemId).code} needs a quantity`)
    if (l.rate < 0) throw new Error(`Row ${k + 1}: rate can't be negative`)
    const u = unitOf(s, itemOf(s, l.itemId)), f = 10 ** (u?.decimals || 0)
    if (Math.round(l.qty * f) !== l.qty * f) throw new Error(`Row ${k + 1}: ${u.symbol} allows ${u.decimals} decimal place${u.decimals === 1 ? '' : 's'}`)
  })
  const dup = lines.find((l, k) => lines.findIndex(x => x.itemId === l.itemId) !== k)
  if (dup) throw new Error(`${itemOf(s, dup.itemId).code} is on two rows — put it on one`)
  const no = nextNo(s, 'SIN'), date = todayISO()
  lines.forEach(l => {
    const it = itemOf(s, l.itemId), had = totalStock(it)
    if (l.rate) it.cost = had > 0 ? ((it.cost || 0) * had + l.rate * l.qty) / (had + l.qty) : l.rate // weighted average
    it.stock[e.godown] = (it.stock[e.godown] || 0) + l.qty
    s.moves.push({ date, itemId: it.id, godown: e.godown, qty: l.qty, ref: no })
  })
  s.stockIns.unshift({ id: 'sin' + Date.now(), no, date, godown: e.godown, type: e.type === 'opening' ? 'opening' : 'other', note: (e.note || '').trim(), source: e.source || 'typed',
    lines: lines.map(l => ({ itemId: l.itemId, qty: l.qty, rate: l.rate })), by: user.name, role: user.role, newItems: (e.newItems || []).length })
  const n = lines.length, made = (e.newItems || []).length
  return `${no}: ${n} part${n === 1 ? '' : 's'} into ${godownName(s, e.godown)}` + (made ? ` · ${made} new stock item${made === 1 ? '' : 's'} created` : '')
}

// a visit left open on an earlier day is closed so it can't block today's check-ins
function closeOldVisits(s) {
  const today = todayISO()
  ;(s.visits || []).forEach(v => { if (!v.out && v.date < today) { v.out = '—'; v.outcome = 'Not checked out' } })
}

export function makeActions(run, user) {
  const stamp = (doc, step, action, note) => doc.approvals.push({ step, by: user.name, role: user.role, at: todayISO() + ' ' + nowHM(), action, note })
  const curStepOf = (s, d) => (d.kind === 'SO' && d.step != null ? routeOf(s, d)[d.step] : null)
  // mobile notifications: stored per person; the device shows them (push through Firebase in the live system)
  const notify = (s, ids, event, text, docId) => {
    if (!s.notifyOn?.[event]) return
    s.notifications = s.notifications || []
    ;[...new Set(ids)].filter(id => id && id !== user.id).forEach(to => s.notifications.push({ id: 'nt' + Date.now() + Math.random().toString(36).slice(2, 6), to, event, text, docId, at: todayISO() + ' ' + nowHM(), read: false }))
  }
  const whoFor = (s, st) => st.userId ? [st.userId] : users(s).filter(u => u.role === st.role && u.active !== false).map(u => u.id)
  const enteredId = d => d.salesmanId || USERS.find(u => u.name === d.by)?.id
  // move to step i, skipping steps set to "only when over limits" when the order is within them
  const goStep = (s, d, i) => {
    const R = routeOf(s, d)
    // the owner approves an order once: a later owner step (after packing) is passed when the owner has already approved it
    const ownerOk = () => d.approvals.some(a => a.action === 'Approved' && (a.step === 'Owner' || a.role === 'Owner'))
    while (i < R.length - 1 && ((R[i].when === 'flagged' && !needsOwner(s, d).length) || (R[i].kind === 'review' && R[i].role === 'Owner' && ownerOk()))) {
      const flagged = R[i].when === 'flagged' && !needsOwner(s, d).length
      d.approvals.push({ step: R[i].role, by: 'System', at: todayISO() + ' ' + nowHM(), action: 'Skipped', note: flagged ? 'Within credit limit and discount' : 'Already approved by the owner' }); i++
    }
    d.step = i; d.status = stepStatus(R[i])
    const st = R[i], c = s.partners.find(p => p.id === d.partnerId)?.name
    notify(s, whoFor(s, st), 'step', `${d.no} for ${c} is waiting for you to ${st.kind === 'pack' ? 'pack' : st.kind === 'bill' ? 'invoice' : 'approve'} — Rs ${Math.round(docTotals(d, s.company.vat).total).toLocaleString('en-IN')}`, d.id)
  }
  // the person entering an order doesn't ask themselves: the approval steps at the start of the route that are theirs
  // (every one for the owner, their own role's for a supervisor) are approved as they enter it
  const passOwnApprovals = (s, d) => {
    const R = routeOf(s, d)
    while (d.step != null && R[d.step]?.kind === 'review' && (user.role === 'Owner' || R[d.step].role === user.role)) {
      stamp(d, R[d.step].role, 'Approved', user.role === 'Owner' && R[d.step].role !== 'Owner' ? 'entered by the owner' : 'entered by ' + user.role.toLowerCase())
      if (d.step >= R.length - 1) break
      goStep(s, d, d.step + 1)
    }
  }
  // qty edits at a step: every change is noted with who made it and who set the old figure
  const applyQty = (s, d, qty, st) => {
    let n = 0
    for (const l of d.lines) {
      if (qty[l.itemId] == null || qty[l.itemId] === '') continue
      const to = +qty[l.itemId], it = s.items.find(i => i.id === l.itemId), u = unitOf(s, it)
      if (!(to >= 0) || !isFinite(to)) throw new Error(`${it.code}: enter a quantity of 0 or more`)
      if (Math.round(to * 10 ** u.decimals) !== to * 10 ** u.decimals) throw new Error(`${it.code}: ${u.symbol} takes ${u.decimals ? 'up to ' + u.decimals + ' decimals' : 'whole numbers only'}`)
      if (to === l.qty) continue
      const prev = [...d.changes].reverse().find(c => c.itemId === l.itemId)
      const c = { itemId: l.itemId, code: it.code, from: l.qty, to, by: user.name, role: user.role, step: st.role, at: todayISO() + ' ' + nowHM(), enteredBy: enteredBy(s, d), fromBy: prev ? prev.by + ' (' + prev.role + ')' : '' }
      notify(s, [enteredId(d)], 'qty', `${d.no}: ${it.code} qty changed ${fmtQty(l.qty)} → ${fmtQty(to)} by ${user.name} (${user.role})`, d.id)
      d.changes.push(c); stamp(d, st.role, 'Changed qty', `${it.code} ${fmtQty(l.qty)} → ${fmtQty(to)}`); l.qty = to; n++
    }
    if (n) {
      d.lines = d.lines.filter(l => l.qty > 0)
      if (!d.lines.length) throw new Error('That would leave the order empty — reject it instead')
    }
    return n
  }
  return {
    saveDoc: (doc) => run('Saved', s => {
      if (!doc.partnerId) throw new Error('Pick a customer first')
      if (!doc.lines.length) throw new Error('Add at least one item')
      const codeOf = l => s.items.find(i => i.id === l.itemId)?.code || 'a line'
      const noQty = doc.lines.find(l => !(+l.qty > 0)); if (noQty) throw new Error('Give a quantity for ' + codeOf(noQty))
      const noRate = doc.lines.find(l => l.price === '' || l.price == null || !(+l.price >= 0)); if (noRate) throw new Error('Give a rate for ' + codeOf(noRate) + ' (it has no selling price yet)')
      doc = { ...doc, lines: doc.lines.map(l => ({ ...l, qty: +l.qty, price: +l.price, disc: +l.disc || 0 })) }
      if (doc.id) { const i = s.docs.findIndex(d => d.id === doc.id); s.docs[i] = doc; return 'Updated ' + doc.no }
      const d = { ...doc, id: doc.kind.toLowerCase() + Date.now(), date: todayISO(), approvals: [] }
      if (d.kind === 'INV') { // direct invoice (counter sale): stock leaves now, limits still apply
        const why = needsOwner(s, d)
        if (why.length && user.role !== 'Owner') throw new Error(why[0] + ' — make a sales order so the owner can approve it')
        const short = d.lines.filter(l => (s.items.find(i => i.id === l.itemId).stock[d.godown] || 0) < l.qty)
        if (short.length) throw new Error(`Not enough stock in ${godownName(s, d.godown)} — ${shortText(s, short, d.godown)}. Lower the quantity`)
        d.no = nextNo(s, 'INV'); d.status = 'Invoiced'; d.direct = true
        d.lines.forEach(l => { const it = s.items.find(i => i.id === l.itemId); it.stock[d.godown] -= l.qty; s.moves.push({ date: d.date, itemId: it.id, godown: d.godown, qty: -l.qty, ref: d.no }) })
        s.docs.push(d); cashReceipt(s, d); return `Sales invoice ${d.no} raised; stock issued from ${godownName(s, d.godown)}${d.payMode === 'cash' ? ' — cash received' : ''}`
      }
      d.no = nextNo(s, d.kind); d.by = user.name
      if (d.kind === 'QT') d.status = 'Open'
      else { d.route = structuredClone(orderRoute(s)); d.changes = []; goStep(s, d, 0); passOwnApprovals(s, d) }
      s.docs.push(d)
      if (d.kind === 'SO' && d.approvals.length) return `Sales order ${d.no} created and approved; now: ${d.status}`
      return (d.kind === 'QT' ? 'Quotation ' : 'Sales order ') + d.no + ' created'
    }),
    quoteToOrder: (id) => run('Converted', s => {
      const q = s.docs.find(d => d.id === id); q.status = 'Converted'
      const no = nextNo(s, 'SO')
      const so = { ...structuredClone(q), id: 'so' + Date.now(), kind: 'SO', no, date: todayISO(), baseId: q.id, approvals: [], validTill: undefined, by: user.name, route: structuredClone(orderRoute(s)), changes: [] }
      goStep(s, so, 0); passOwnApprovals(s, so); s.docs.push(so)
      return `${q.no} copied to ${no}${so.approvals.length ? ' and approved; now: ' + so.status : ''}`
    }),
    approve: (id, extra = {}) => run('Approved', s => {
      const d = s.docs.find(x => x.id === id), st = curStepOf(s, d), r = user.role
      if (!st) throw new Error(`${d.no} is "${d.status}" — nothing to approve`)
      if (!canActStep(user, st, d)) throw new Error(d.askOwner && r === 'Supervisor' ? `${d.no} is with the owner — you asked for the owner's approval` : `${d.no} is waiting for ${stepTitle(st).replace(/ (approves|packs|invoices)$/, '')}`)
      const changed = extra.qty ? applyQty(s, d, extra.qty, st) : 0
      const owner = r === 'Owner' && st.role !== 'Owner' ? ' (by owner)' : ''
      const qtyNote = changed ? changed + ' qty change' + (changed > 1 ? 's' : '') : ''
      if (st.kind === 'review') {
        const R = routeOf(s, d), who = x => stepTitle(x).replace(/ (approves|packs|invoices)$/, '')
        if (r === 'Supervisor') {
          if (extra.to === 'owner') { // supervisor asks the owner: the order goes to (or stays at) the owner's approval
            const j = st.role === 'Owner' ? d.step : R.findIndex((x, k) => k > d.step && x.kind === 'review' && x.role === 'Owner')
            if (j < 0) throw new Error('This order route has no owner step — the owner can add one under Settings › Order route')
            if (st.role !== 'Owner') stamp(d, st.role, 'Approved', [qtyNote, 'asked the owner'].filter(Boolean).join(' · '))
            else stamp(d, 'Supervisor', 'Asked owner', qtyNote)
            d.askOwner = true
            if (j !== d.step) goStep(s, d, j)
            else notify(s, usersWithRole(s, 'Owner'), 'step', `${user.name} asks you to approve ${d.no} for ${partnerName(s, d.partnerId)}`, d.id)
            return `${d.no} sent to the owner for approval`
          }
          const why = needsOwner(s, d), ownerOk = d.approvals.some(x => x.role === 'Owner' && x.action === 'Approved')
          if (why.length && !ownerOk) throw new Error(why[0] + ' — this needs the owner: use Ask owner')
          const j = sendTarget(s, d)
          if (j == null) throw new Error('Nothing comes after this step')
          stamp(d, st.role, 'Approved', [qtyNote, st.role === 'Owner' ? 'by supervisor' : '', R[d.step + 1] && d.step + 1 < j ? 'sent straight to ' + who(R[j]) : ''].filter(Boolean).join(' · '))
          for (let k = d.step + 1; k < j; k++) d.approvals.push({ step: R[k].role, by: 'System', at: todayISO() + ' ' + nowHM(), action: 'Skipped', note: 'Supervisor sent it on' })
          goStep(s, d, j)
          return `${d.no} approved — sent to ${who(curStepOf(s, d))}`
        }
        stamp(d, st.role, 'Approved', qtyNote + owner)
        if (r === 'Owner' && st.role === 'Supervisor') notify(s, usersWithRole(s, 'Supervisor'), 'invoiced', `The owner approved ${d.no} for ${partnerName(s, d.partnerId)} — it was waiting for you, nothing left to do`, d.id)
        delete d.askOwner
        // the owner just approved: an owner approval right after it would only ask him twice
        let j = d.step + 1
        if (r === 'Owner') while (j < R.length - 1 && R[j].kind === 'review' && R[j].role === 'Owner') { d.approvals.push({ step: 'Owner', by: 'System', at: todayISO() + ' ' + nowHM(), action: 'Skipped', note: 'Owner already approved' }); j++ }
        goStep(s, d, j)
        return `${d.no} approved — now with ${who(curStepOf(s, d))}`
      }
      if (st.kind === 'pack') { // packing makes the delivery challan; stock leaves the godown here
        checkPack(s, d, r)
        if (!STOCK_DECIDERS.includes(r)) { // store keeper: stock leaves only once the supervisor approves
          if (openReq(s, d.id)) throw new Error(`${d.no} is already packed and waiting for the supervisor`)
          const q = { id: 'sa' + Date.now(), no: nextNo(s, 'SA'), kind: 'out', docId: d.id, partnerId: d.partnerId, godown: d.godown, lines: d.lines.map(l => ({ itemId: l.itemId, qty: l.qty })),
            extra: { vehicle: extra.vehicle || '', driver: extra.driver || '' }, by: user.name, byId: user.id, byRole: r, step: st.role, at: todayISO() + ' ' + nowHM(), status: 'Pending Supervisor', log: [] }
          s.stockReqs.unshift(q); d.packReq = q.id
          stamp(d, st.role, 'Packed', `${q.no} — waiting for the supervisor before stock leaves` + (changed ? ` · ${changed} qty change${changed > 1 ? 's' : ''}` : ''))
          notify(s, usersWithRole(s, 'Supervisor'), 'step', `${q.no}: ${user.name} packed ${d.no} for ${partnerName(s, d.partnerId)} — approve the stock out`, d.id)
          return `${d.no} packed — ${q.no} sent to the supervisor; stock leaves when it's approved`
        }
        const no = doPack(s, d, extra)
        stamp(d, st.role, 'Picked', 'Challan ' + no + owner); goStep(s, d, d.step + 1)
        return `${d.no} packed — challan ${no} made, stock issued`
      }
      const dc = s.docs.find(x => x.kind === 'DC' && x.baseId === d.id && x.status === 'Not invoiced')
      if (!dc) throw new Error(`${d.no} has no challan yet — it has to be packed first`)
      stamp(d, st.role, 'Invoiced', owner.trim())
      const no = nextNo(s, 'INV')
      s.docs.push({ ...structuredClone(dc), id: 'inv' + Date.now(), kind: 'INV', no, date: todayISO(), status: 'Invoiced', baseId: dc.id, soId: d.id, approvals: [], note: '' })
      cashReceipt(s, s.docs[s.docs.length - 1])
      dc.status = 'Invoiced'; d.status = 'Invoiced'; d.step = null
      notify(s, [enteredId(d)], 'invoiced', `${d.no} is invoiced as ${no} — goods on challan ${dc.no}`, d.id)
      return `Sales invoice ${no} raised from challan ${dc.no}`
    }),
    // change quantities without moving the order on (the person whose step it is, or the owner)
    saveOrderQty: (id, qty) => run('Quantities saved', s => {
      const d = s.docs.find(x => x.id === id), st = curStepOf(s, d)
      if (!st || !canActStep(user, st, d) || !st.editQty) throw new Error('Quantities can only be changed at a step that allows it')
      const n = applyQty(s, d, qty, st)
      if (!n) throw new Error('No quantity was changed')
      return `${n} quantit${n > 1 ? 'ies' : 'y'} changed on ${d.no}`
    }),
    // owner moves one order to another step of its route
    sendOrderTo: (id, to, why) => run('Order moved', s => {
      if (user.role !== 'Owner') throw new Error('Only the owner can move an order to another step')
      const d = s.docs.find(x => x.id === id), R = routeOf(s, d)
      if (d.step == null) throw new Error(d.no + ' is closed')
      const packAt = R.findIndex(x => x.kind === 'pack'), packed = s.docs.some(x => x.kind === 'DC' && x.baseId === d.id)
      if (!(to >= 0 && to < R.length) || to === d.step) throw new Error('Choose a different step')
      if (packed && to <= packAt) throw new Error('Already packed — stock has left the godown, so it can only go to a step after packing')
      if (!packed && to > packAt) throw new Error('Not packed yet — it can’t skip the pack step')
      stamp(d, 'Owner', 'Sent to ' + stepTitle(R[to]), (why || '').trim())
      d.step = to; d.status = stepStatus(R[to])
      return `${d.no} sent to ${stepTitle(R[to]).replace(/ (approves|packs|invoices)$/, '')}`
    }),
    readNote: (id) => run('', s => { const n = s.notifications.find(x => x.id === id); if (n) n.read = true; return QUIET }),
    readAllNotes: () => run('', s => { s.notifications.forEach(n => { if (n.to === user.id) n.read = true }); return QUIET }),
    saveNotifyOn: (on) => run('Saved', s => {
      if (user.role !== 'Owner') throw new Error('Only the owner can change which notifications go out')
      s.notifyOn = on; return 'Notification settings saved'
    }),
    // a WhatsApp reminder or balance confirmation that was sent from here
    logReminder: (partnerId, kind, amount, lang) => run('Noted', s => {
      s.reminders = s.reminders || []
      s.reminders.push({ id: 'rm' + Date.now(), partnerId, kind, amount: Math.round(+amount || 0), lang, by: user.name, at: todayISO() + ' ' + nowHM() })
      return `${kind === 'confirm' ? 'Balance confirmation' : 'Payment reminder'} to ${s.partners.find(p => p.id === partnerId)?.name} noted`
    }),
    saveOrderRoute: (route) => run('Route saved', s => {
      if (user.role !== 'Owner') throw new Error('Only the owner can change the approval route')
      const clean = route.map((x, i) => ({ id: x.id || 'r' + Date.now().toString(36) + i, kind: x.kind, role: x.role, userId: x.userId || '', editQty: !!x.editQty && x.kind !== 'bill', when: x.kind === 'review' ? (x.when || 'always') : 'always' }))
      const err = routeError(clean); if (err) throw new Error(err)
      s.orderRoute = clean
      return 'Approval route saved — new orders follow it'
    }),
    invoiceChallan: (dcId) => run('Invoiced', s => {
      const dc = s.docs.find(x => x.id === dcId), so = s.docs.find(x => x.id === dc.baseId)
      if (dc.status !== 'Not invoiced') throw new Error(dc.no + ' is already invoiced')
      const at = so && curStepOf(s, so)
      if (at && at.kind !== 'bill') throw new Error(`${so.no} is still waiting for ${stepTitle(at).replace(/ (approves|packs|invoices)$/, '')} before billing`)
      if (at && !canActStep(user, at)) throw new Error(`Invoicing ${so.no} is for ${stepTitle(at).replace(/ invoices$/, '')}`)
      const no = nextNo(s, 'INV')
      s.docs.push({ ...structuredClone(dc), id: 'inv' + Date.now(), kind: 'INV', no, date: todayISO(), status: 'Invoiced', baseId: dc.id, soId: so?.id, approvals: [], note: '' })
      cashReceipt(s, s.docs[s.docs.length - 1])
      dc.status = 'Invoiced'; if (so) { so.status = 'Invoiced'; so.step = null; stamp(so, at?.role || 'Billing', 'Invoiced'); notify(s, [enteredId(so)], 'invoiced', `${so.no} is invoiced as ${no} — goods on challan ${dc.no}`, so.id) }
      return `Sales invoice ${no} raised from challan ${dc.no}`
    }),
    salesReturn: (r) => run('Sales return', s => {
      if (!STOCK_DECIDERS.includes(user.role)) { // store keeper: goods come back only once the supervisor approves
        const inv = checkReturn(s, r)
        const q = { id: 'sa' + Date.now(), no: nextNo(s, 'SA'), kind: 'back', invoiceId: inv.id, partnerId: inv.partnerId, godown: inv.godown, lines: r.lines.filter(l => l.qty > 0).map(l => ({ itemId: l.itemId, qty: +l.qty, restock: !!l.restock })),
          reason: r.reason || '', by: user.name, byId: user.id, byRole: user.role, at: todayISO() + ' ' + nowHM(), status: 'Pending Supervisor', log: [] }
        s.stockReqs.unshift(q)
        notify(s, usersWithRole(s, 'Supervisor'), 'step', `${q.no}: ${user.name} entered goods back from ${partnerName(s, inv.partnerId)} on ${inv.no} — approve the return`)
        return `${q.no} sent to the supervisor — the credit note is made when it's approved`
      }
      return doReturn(s, r)
    }),
    // earnings the owner / supervisor enter for a salesman; he sees the total in his app
    saveEarning: (e) => run('Earning saved', s => {
      if (!['Owner', 'Supervisor'].includes(user.role)) throw new Error('Only the owner or the supervisor enters earnings')
      if (!(s.salesmen || []).some(m => m.id === e.salesmanId)) throw new Error('Choose the salesman')
      if (!EARN_TYPES.includes(e.type)) throw new Error('Choose what it is for')
      if (!/^\d{4}-\d{2}$/.test(e.period || '')) throw new Error('Choose the month')
      const amount = Math.round((+e.amount || 0) * 100) / 100
      if (!(amount > 0)) throw new Error('Enter the amount')
      const rec = { id: e.id || 'e' + Date.now(), salesmanId: e.salesmanId, period: e.period, type: e.type, amount, note: (e.note || '').trim(), by: user.name, at: todayISO() }
      const i = s.earnings.findIndex(x => x.id === e.id)
      if (i >= 0) s.earnings[i] = rec; else s.earnings.push(rec)
      notify(s, [e.salesmanId], 'invoiced', `${e.type} Rs ${amount.toLocaleString('en-IN')} added to your earnings by ${user.name}`)
      return `${e.type} of Rs ${amount.toLocaleString('en-IN')} saved for ${userName(s, e.salesmanId)}`
    }),
    deleteEarning: (id) => run('Earning removed', s => {
      if (!['Owner', 'Supervisor'].includes(user.role)) throw new Error('Only the owner or the supervisor changes earnings')
      s.earnings = s.earnings.filter(x => x.id !== id)
      return 'Removed'
    }),
    // ── field money ──────────────────────────────────────────────────────────────
    // a salesman's collection: cash or cheque, gets a receipt no. at once; it sits with him until the office takes it in
    collect: (c) => run('Collection', s => {
      const smId = user.role === 'Salesman' ? user.id : c.salesmanId
      if (!smId) throw new Error('Choose the salesman who collected it')
      const p = s.partners.find(x => x.id === c.partnerId)
      if (!p) throw new Error('Choose the customer')
      if (user.role === 'Salesman' && !(p.newShop && p.salesmanId === user.id) && !(s.routes || []).some(r => r.salesmanId === user.id && r.stops.includes(p.id))) throw new Error(p.name + ' is not on your route')
      const amount = Math.round((+c.amount || 0) * 100) / 100
      if (!(amount > 0)) throw new Error('Enter the amount collected')
      const mode = c.mode === 'Cheque' ? 'Cheque' : c.mode === 'Online' ? 'Online' : 'Cash'
      let cheque
      // paid online (Fonepay, eSewa, Khalti, bank transfer): kept like a cheque the office has deposited — it counts
      // once the office sees it in the account and marks it Cleared
      if (mode === 'Online') {
        const q = c.online || {}
        if (!ONLINE_VIA.includes(q.via)) throw new Error('Choose how they paid: ' + ONLINE_VIA.join(', '))
        if (!(q.ref || '').trim()) throw new Error('Enter the transaction ID or reference from their payment')
        if ((s.payments || []).some(x => x.mode === 'Online' && x.cheque?.no === q.ref.trim() && x.cheque?.bank === q.via)) throw new Error(`${q.via} payment ${q.ref} is already entered`)
        cheque = { bank: q.via, no: q.ref.trim(), date: todayISO(), status: 'Deposited', bankId: q.bankId || '', online: true }
      }
      if (mode === 'Cheque') {
        const q = c.cheque || {}
        if (!(q.bank || '').trim() || !(q.no || '').trim()) throw new Error('Enter the cheque\'s bank and number')
        if ((s.payments || []).some(x => x.cheque && x.cheque.no === q.no.trim() && x.cheque.bank.toLowerCase() === q.bank.trim().toLowerCase())) throw new Error(`Cheque ${q.no} of ${q.bank} is already entered`)
        if (q.date && !/^\d{4}-\d{2}-\d{2}$/.test(q.date)) throw new Error('Cheque date looks wrong')
        cheque = { bank: q.bank.trim(), no: q.no.trim(), date: q.date || todayISO(), status: 'In hand' }
      }
      const no = nextNo(s, 'RC')
      s.payments.push({ id: no, no, kind: 'in', date: todayISO(), at: todayISO() + ' ' + nowHM(), partnerId: p.id, amount, mode, salesmanId: smId, stationId: stationOf(s, p)?.id || '', ref: (c.note || '').trim(), ...(cheque ? { cheque } : {}) })
      return `Receipt ${no}: Rs ${amount.toLocaleString('en-IN')} ${mode === 'Cheque' ? 'cheque' : mode === 'Online' ? cheque.bank + ' (the office checks it in the account)' : 'cash'} from ${p.name}`
    }),
    addFieldExpense: (e) => run('Expense', s => {
      if (user.role !== 'Salesman') throw new Error('Field expenses are entered by the salesman')
      if (!EXP_CATS.includes(e.category)) throw new Error('Choose what it was for')
      const amount = Math.round((+e.amount || 0) * 100) / 100
      if (!(amount > 0)) throw new Error('Enter the amount spent')
      const no = nextNo(s, 'FE')
      s.fieldExpenses.unshift({ id: 'fe' + Date.now(), no, salesmanId: user.id, date: todayISO(), at: todayISO() + ' ' + nowHM(), category: e.category, amount, note: (e.note || '').trim(), status: 'Pending' })
      notify(s, users(s).filter(u => u.role === 'Supervisor').map(u => u.id), 'step', `${no}: ${user.name} spent Rs ${amount.toLocaleString('en-IN')} on ${e.category.toLowerCase()} — approve it`)
      return `${no} sent for approval — Rs ${amount.toLocaleString('en-IN')} ${e.category.toLowerCase()}`
    }),
    decideFieldExpense: (id, what, note) => run(what === 'approve' ? 'Approved' : 'Rejected', s => {
      if (!['Owner', 'Supervisor'].includes(user.role)) throw new Error('Only the supervisor or the owner approves field expenses')
      const e = s.fieldExpenses.find(x => x.id === id)
      if (e.status !== 'Pending') throw new Error(`${e.no} is already ${e.status.toLowerCase()}`)
      if (what !== 'approve' && !(note || '').trim()) throw new Error('Say why it is rejected')
      e.status = what === 'approve' ? 'Approved' : 'Rejected'; e.decidedBy = user.name; e.decidedAt = todayISO() + ' ' + nowHM(); e.reason = (note || '').trim()
      notify(s, [e.salesmanId], what === 'approve' ? 'invoiced' : 'rejected', `${e.no} (${e.category}, Rs ${e.amount.toLocaleString('en-IN')}) ${e.status.toLowerCase()} by ${user.name}${e.reason ? ': ' + e.reason : ''}`)
      if (user.role === 'Owner') notify(s, usersWithRole(s, 'Supervisor'), 'invoiced', `The owner ${e.status.toLowerCase()} ${e.no} (${userName(s, e.salesmanId)}'s ${e.category.toLowerCase()}) — it was waiting for you`)
      return `${e.no} ${e.status.toLowerCase()}`
    }),
    // the office takes the salesman's cash (into the cash box or straight to the bank)
    receiveCash: (h) => run('Cash received', s => {
      if (!['Owner', 'Supervisor', 'Billing', 'Accountant'].includes(user.role)) throw new Error('Only the office takes cash in')
      const amount = Math.round(+h.amount || 0), hold = cashWith(s, h.salesmanId).holding
      if (!(amount > 0)) throw new Error('Enter the amount handed over')
      if (amount > hold + 0.5) throw new Error(`${userName(s, h.salesmanId)} holds only Rs ${Math.round(hold).toLocaleString('en-IN')}`)
      const no = nextNo(s, 'HO')
      s.handovers.unshift({ id: 'ho' + Date.now(), no, salesmanId: h.salesmanId, date: todayISO(), amount, to: h.to === 'Bank' ? 'Bank' : 'Cash', bankId: h.bankId || '', by: user.name, note: (h.note || '').trim() })
      notify(s, [h.salesmanId], 'invoiced', `${no}: ${user.name} received Rs ${amount.toLocaleString('en-IN')} cash from you`)
      return `${no}: Rs ${amount.toLocaleString('en-IN')} from ${userName(s, h.salesmanId)} ${h.to === 'Bank' ? 'paid into the bank' : 'into the cash box'}`
    }),
    chequeStatus: (pid, status, bankId) => run('Cheque', s => {
      if (!['Owner', 'Supervisor', 'Billing', 'Accountant'].includes(user.role)) throw new Error('Only the office updates cheques')
      const p = s.payments.find(x => x.id === pid), q = p?.cheque
      if (!q) throw new Error('That is not a cheque or an online payment')
      const next = { 'In hand': ['Deposited'], Deposited: ['Cleared', 'Bounced'] }[q.status] || []
      if (!next.includes(status)) throw new Error(`A cheque that is ${q.status.toLowerCase()} can't be marked ${status.toLowerCase()}`)
      if (status === 'Deposited') { q.bankId = bankId || q.bankId || ''; q.depositedOn = todayISO() }
      if (status === 'Cleared') q.clearedOn = todayISO()
      if (status === 'Bounced') { q.bouncedOn = todayISO(); notify(s, [p.salesmanId], 'rejected', `Cheque ${q.no} (${q.bank}) from ${s.partners.find(x => x.id === p.partnerId)?.name} bounced — Rs ${p.amount.toLocaleString('en-IN')} is back on their balance`) }
      q.status = status; q.by = user.name
      if (q.online) return `${q.bank} ${q.no} ${status === 'Cleared' ? 'seen in the account' : status === 'Bounced' ? 'not received — amount back on the customer\'s balance' : status.toLowerCase()}`
      return `Cheque ${q.no} ${status.toLowerCase()}` + (status === 'Bounced' ? ' — amount back on the customer\'s balance' : '')
    }),
    saveTarget: (g) => run('Target saved', s => {
      if (user.role !== 'Owner') throw new Error('Only the owner sets targets')
      const vals = ['collection', 'sales', 'qty'].map(k => +g[k] || 0)
      if (vals.some(v => v < 0)) throw new Error('Targets can\'t be negative')
      const i = s.targets.findIndex(x => x.salesmanId === g.salesmanId && x.period === g.period), rec = { id: 'tg' + Date.now(), salesmanId: g.salesmanId, period: g.period, collection: vals[0], sales: vals[1], qty: vals[2] }
      if (i >= 0) s.targets[i] = { ...rec, id: s.targets[i].id }; else s.targets.push(rec)
      return `Target for ${userName(s, g.salesmanId)} saved`
    }),
    saveStation: (st) => run('Station saved', s => {
      if (!['Owner', 'Supervisor'].includes(user.role)) throw new Error('Only the owner or the supervisor manages stations')
      const name = (st.name || '').trim(), towns = [...new Set((st.towns || []).map(x => x.trim()).filter(Boolean))]
      if (!name) throw new Error('Give the station a name')
      if (s.stations.some(x => x.id !== st.id && x.name.toLowerCase() === name.toLowerCase())) throw new Error('There is already a station called ' + name)
      s.stations.forEach(x => { if (x.id !== st.id) x.towns = x.towns.filter(tw => !towns.includes(tw)) }) // a town moves to this station
      let rec = s.stations.find(x => x.id === st.id)
      if (rec) Object.assign(rec, { name, towns }); else { rec = { id: 'stn' + Date.now().toString(36), name, towns }; s.stations.push(rec) }
      s.partners.forEach(p => { if (p.type === 'C' && towns.includes(p.town) && !p.stationPinned) p.stationId = rec.id })
      return `Station "${name}" saved`
    }),
    setCustomerStation: (pid, stationId) => run('Station', s => {
      const p = s.partners.find(x => x.id === pid), st = s.stations.find(x => x.id === stationId)
      if (!st) throw new Error('Choose a station')
      p.stationId = st.id; p.stationPinned = true
      return `${p.name} → ${st.name} station`
    }),
    // supervisor (or owner) decides a store keeper's stock out / stock back: approve, reject, or ask the owner
    decideStock: (id, what, note) => run(what === 'approve' ? 'Approved' : what === 'owner' ? 'Sent to owner' : 'Rejected', s => {
      const q = s.stockReqs.find(x => x.id === id), r = user.role
      if (!q) throw new Error('That request is gone')
      if (!q.status.startsWith('Pending')) throw new Error(`${q.no} is already ${q.status.toLowerCase()}`)
      if (q.status === 'Pending Owner' && r !== 'Owner') throw new Error(`${q.no} is with the owner now`)
      if (!STOCK_DECIDERS.includes(r)) throw new Error('Only the supervisor or the owner can decide stock out and stock back')
      const at = todayISO() + ' ' + nowHM(), why = (note || '').trim()
      const d = q.kind === 'out' && s.docs.find(x => x.id === q.docId)
      const label = q.kind === 'out' ? `stock out for ${d?.no}` : 'stock back'
      const wasSup = q.status === 'Pending Supervisor' && r === 'Owner' && what !== 'owner'
      if (wasSup) notify(s, usersWithRole(s, 'Supervisor'), what === 'approve' ? 'invoiced' : 'rejected', `The owner ${what === 'approve' ? 'approved' : 'rejected'} ${q.no} (${q.kind === 'out' ? 'stock out' : 'stock back'}) — it was waiting for you, nothing left to do`, d?.id)
      if (what === 'owner') {
        if (r === 'Owner') throw new Error('You are the owner — approve or reject it')
        q.status = 'Pending Owner'; q.log.push({ at, by: user.name, role: r, action: 'Asked owner', note: why })
        notify(s, usersWithRole(s, 'Owner'), 'step', `${q.no}: ${user.name} asks you to decide the ${label}${why ? ' — ' + why : ''}`, d?.id)
        return `${q.no} sent to the owner`
      }
      if (what === 'reject') {
        if (!why) throw new Error('Say why it is rejected, so the store keeper can fix it')
        q.status = 'Rejected'; q.log.push({ at, by: user.name, role: r, action: 'Rejected', note: why })
        if (d) { delete d.packReq; d.approvals.push({ step: 'Supervisor', by: user.name, role: r, at, action: 'Stock out rejected', note: `${q.no}: ${why}` }) }
        notify(s, [q.byId], 'rejected', `${q.no} (${label}) rejected by ${user.name}: ${why}`, d?.id)
        return `${q.no} rejected — ${q.by} has been told`
      }
      if (q.kind === 'out') {
        const st = curStepOf(s, d)
        if (!d || d.packReq !== q.id || st?.kind !== 'pack') throw new Error(`${d?.no || 'The order'} is no longer waiting to be packed`)
        checkPack(s, d, 'Supervisor', q.lines)
        const no = doPack(s, d, q.extra)
        d.approvals.push({ step: q.step, by: q.by, role: q.byRole, at, action: 'Picked', note: `Challan ${no} · ${q.no} approved by ${user.name} (${r})` })
        delete d.packReq; goStep(s, d, d.step + 1)
        q.status = 'Approved'; q.result = no; q.log.push({ at, by: user.name, role: r, action: 'Approved', note: why })
        notify(s, [q.byId], 'invoiced', `${q.no} approved — challan ${no} made for ${d.no}, stock issued`, d.id)
        return `${q.no} approved — challan ${no} made, stock issued from ${godownName(s, d.godown)}`
      }
      const msg = doReturn(s, { invoiceId: q.invoiceId, lines: q.lines, reason: q.reason, via: q })
      q.status = 'Approved'; q.result = s.docs[s.docs.length - 1].no; q.log.push({ at, by: user.name, role: r, action: 'Approved', note: why })
      notify(s, [q.byId], 'invoiced', `${q.no} approved — ${msg}`)
      return `${q.no} approved — ${msg}`
    }),
    // stock in: only the owner or supervisor. Opening stock, or goods taken in outside a purchase order.
    stockIn: (e) => run('Stock in', s => {
      if (!STOCK_DECIDERS.includes(user.role)) throw new Error('Only the owner or the supervisor can take stock in')
      return doStockIn(s, e, user)
    }),
    reject: (id, reason) => run('Rejected', s => {
      const d = s.docs.find(x => x.id === id), st = curStepOf(s, d)
      if (d.kind === 'SO') {
        if (!st || !canActStep(user, st, d)) throw new Error(`You can't reject ${d.no} at this step`)
        if (s.docs.some(x => x.kind === 'DC' && x.baseId === d.id)) throw new Error(`${d.no} is already packed — take the goods back with a sales return instead`)
      }
      stamp(d, user.role, 'Rejected', reason); d.status = 'Rejected'; d.note = reason; if (d.kind === 'SO') d.step = null
      if (d.kind === 'SO') notify(s, [enteredId(d)], 'rejected', `${d.no} for ${s.partners.find(p => p.id === d.partnerId)?.name} was rejected by ${user.name} (${user.role}): ${reason}`, d.id)
      if (d.kind === 'SO' && user.role === 'Owner' && st?.role === 'Supervisor') notify(s, usersWithRole(s, 'Supervisor'), 'rejected', `The owner rejected ${d.no} — it was waiting for you, nothing left to do`, d.id)
      return d.no + ' rejected'
    }),
    receipt: (p) => run('Receipt', s => {
      if (!p.partnerId || !(p.amount > 0)) throw new Error((p.kind === 'out' ? 'Vendor' : 'Customer') + ' and amount are required')
      const no = nextNo(s, p.kind === 'out' ? 'PV' : 'RC')
      s.payments.push({ ...p, id: no, no, date: todayISO() }); return `${no} recorded`
    }),
    // ---- purchase order flow (7 steps). Nested parts (po, pi, lc, tracking) are merged, not replaced.
    updateImport: (id, patch, msg) => run('Purchase order updated', s => {
      const i = s.imports.find(x => x.id === id)
      if (i.stage === 'Received' && ['lines', 'expenses', 'inrRate', 'costBasis'].some(k => k in patch)) throw new Error('Purchase entry is posted — these figures are locked')
      for (const [k, v] of Object.entries(patch)) {
        // posts and repaidOn are written only by postJournal / reverseJournal, never by a form save
        if (k === 'lc') { const { posts, repaidOn, ...rest } = v; i.lc = { ...i.lc, ...rest } }
        else if (['po', 'pi'].includes(k)) i[k] = { ...i[k], ...v }
        else if (k === 'tracking') i.tracking = { ...i.tracking, ...v, events: { ...i.tracking.events, ...(v.events || {}) }, docs: { ...i.tracking.docs, ...(v.docs || {}) } }
        else i[k] = v
      }
      i.stage = stageOf(i)
      return msg || 'Saved ' + i.no
    }),
    // PO lines from the item master (+) or an Excel sheet: new part nos become stock items, known ones are reused
    // baseLines: the lines on screen (unsaved edits kept); linesRev tells the screen to reload them
    poAddItems: (id, rows, baseLines) => run('Parts added', s => {
      const imp = s.imports.find(x => x.id === id)
      if (imp.po.status === 'Sent') throw new Error('The purchase order is sent — changes go on the proforma invoice')
      if (!rows.length) throw new Error('Nothing to add')
      if (baseLines) imp.lines = baseLines.map(l => ({ ...l }))
      imp.linesRev = (imp.linesRev || 0) + 1
      let made = 0, added = 0, updated = 0, stored = 0
      rows.forEach((r, k) => {
        const code = String(r.code || '').trim(), at = rows.length > 1 ? `Row ${r.line || k + 1}: ` : ''
        if (!code) throw new Error(at + 'part no. is missing')
        if (!(+r.qty > 0) && !r.storeOnly) throw new Error(at + code + ' needs a quantity')
        if (+r.inr < 0 || !Number.isFinite(+r.inr)) throw new Error(at + code + ': INR rate looks wrong')
        const { it, made: m } = upsertItem(s, r, k, at, code); made += m
        if (!(+r.qty > 0)) { stored++; return } // item master only: kept as a stock item, not put on the order
        const line = imp.lines.find(l => l.itemId === it.id), inr = r.inr === '' || r.inr == null ? (it.inr || 0) : +r.inr
        if (line) { line.qty = +r.qty; line.inrRate = inr; if (r.hsn) line.hsn = String(r.hsn).trim(); updated++ }
        else { imp.lines.push({ itemId: it.id, qty: +r.qty, inrRate: inr, hsn: String(r.hsn || it.hsn || '').trim() }); added++ }
      })
      return [added && `${added} part${added > 1 ? 's' : ''} added to ${imp.no}`, updated && `${updated} updated`, made && `${made} new stock item${made > 1 ? 's' : ''} created`, stored && !made && 'saved to the item master (not on the order — no qty)', stored && made && 'not put on the order (no qty)'].filter(Boolean).join(' · ')
    }),
    // Inventory → Stock creation: make parts and set INR rate, landing rate, selling rate and MRP, many rows at once. No stock moves here.
    // the books' Stock Items → this store's items, matched by part no.: one item master for books, sales and purchase.
    // Rates and names follow the books; unit and cost only while the part has no stock moves here. No toast, no log line.
    syncBookItems: (list) => run('Items', s => {
      const units = unitList(s), pcs = units.find(u => u.symbol === 'pcs') || units[0]
      for (const b of list) {
        const unit = (units.find(u => u.symbol.toLowerCase() === String(b.unit || '').toLowerCase()) || pcs).id
        const grp = b.group ? (s.stockGroups || []).find(g => g.name.toLowerCase() === b.group.toLowerCase()) : null
        const it = s.items.find(i => i.code.toLowerCase() === b.code.toLowerCase())
        try {
          if (it) {
            Object.assign(it, { name: b.name, inr: b.inr, price: b.price, mrp: b.mrp })
            if (grp) Object.assign(it, { groupId: grp.id, cat: grp.name })
            if (!itemUsed(s, it.id)) { it.unit = unit; if (b.cost) it.cost = b.cost }
          } else {
            saveOneItem(s, { code: b.code, name: b.name, unit, groupId: grp?.id || '', inr: b.inr, price: b.price, mrp: b.mrp, cost: b.cost, reorder: 0,
              opening: b.openingQty > 0 ? { qty: b.openingQty, rate: b.openingRate, godown: mainGodown(s).id } : null })
          }
        } catch { /* a part this store can't take (e.g. a unit's decimals): left out, the rest go on */ }
      }
      return QUIET
    }),
    saveStockCreation: (rows) => run('Saved', s => {
      let made = 0, upd = 0
      rows.forEach((r, k) => {
        const at = `Row ${k + 1}: `, code = String(r.code || '').trim()
        if (!code) throw new Error(at + 'part no is missing')
        for (const [f, what] of [['inr', 'INR rate'], ['landRate', 'Landing rate'], ['price', 'Selling rate'], ['mrp', 'MRP']]) if (r[f] !== '' && r[f] != null && !(+r[f] >= 0)) throw new Error(at + what + ' must be a number, 0 or more')
        const land = +r.landRate || 0
        if (r.id) {
          const it = s.items.find(i => i.id === r.id); if (!it) throw new Error(at + code + ' is gone')
          if (s.items.some(i => i.id !== it.id && i.code.toLowerCase() === code.toLowerCase())) throw new Error(at + 'part no ' + code + ' is already used')
          if (!String(r.name || '').trim()) throw new Error(at + 'give ' + code + ' a description')
          if (it.unit !== r.unit && itemUsed(s, it.id)) throw new Error(at + code + ' is already used, so its unit can’t change')
          const group = s.stockGroups.find(g => g.id === r.groupId)
          Object.assign(it, { code, name: String(r.name).trim(), groupId: r.groupId || null, cat: group?.name || '', unit: r.unit, brand: String(r.brand || '').trim(), inr: +r.inr || 0, price: +r.price || 0, mrp: +r.mrp || 0 })
          delete it.buyPrice
          // landed cost is set by hand only before any stock arrives; after that purchases keep the weighted average
          if (!Object.values(it.stock || {}).some(q => q > 0)) it.cost = land
          upd++
        } else {
          saveOneItem(s, { code, name: r.name, groupId: r.groupId || '', unit: r.unit || 'pcs', brand: r.brand, company: r.company, inr: +r.inr || 0, cost: land, price: +r.price || 0, mrp: +r.mrp || 0, reorder: 10 })
          made++
        }
      })
      return [made && `${made} part${made > 1 ? 's' : ''} created`, upd && `${upd} updated`].filter(Boolean).join(' · ') || 'Nothing to save'
    }),
    // the item master on its own (custom sheet, or anywhere outside a draft PO): store the part, return nothing else
    storeItem: (r) => run('Item saved', s => {
      const code = String(r.code || '').trim()
      if (!code) throw new Error('Part No is missing')
      const known = s.items.some(i => i.code.toLowerCase() === code.toLowerCase())
      const { it } = upsertItem(s, r, 0, '', code)
      return known ? it.code + ' is already a stock item — its empty details were filled in' : it.code + ' saved to the item master'
    }),
    newImport: (f) => run('Purchase order created', s => { const no = createPO(s, f); return no + ' created as a draft purchase order' }),
    sendPO: (id) => run('PO sent', s => {
      const i = s.imports.find(x => x.id === id)
      if (!i.lines.length) throw new Error('Add at least one part to the purchase order')
      if (i.lines.some(l => !(l.qty > 0) || !(l.inrRate > 0))) throw new Error(i.kind === 'local' ? 'Every line needs a quantity and a rate' : 'Every line needs a quantity and a ₹ rate')
      i.po = { ...i.po, status: 'Sent', sentOn: todayISO() }; i.poLines = i.lines.map(l => ({ ...l })); i.stage = stageOf(i)
      return `${i.no} sent to ${s.partners.find(p => p.id === i.supplierId)?.name}`
    }),
    acceptPI: (id) => run('Proforma accepted', s => {
      const i = s.imports.find(x => x.id === id)
      if (!i.pi.no) throw new Error('Enter the proforma invoice number')
      if (!i.lines.length) throw new Error('The proforma has no lines')
      i.pi = { ...i.pi, accepted: true, acceptedOn: todayISO() }
      i.lc = { ...i.lc, amountInr: i.lines.reduce((a, l) => a + l.qty * l.inrRate, 0) } // LC is opened for the proforma value
      i.stage = stageOf(i)
      return `Proforma ${i.pi.no} accepted — L/C amount set to ₹${Math.round(i.lc.amountInr).toLocaleString('en-IN')}`
    }),
    // a local purchase: the goods came with the vendor's challan; the GRN number and the bill's VAT and freight are noted
    recordGRN: (id, g) => run('Goods received', s => {
      const imp = s.imports.find(x => x.id === id)
      if (imp.kind !== 'local') throw new Error('Goods received notes are for local purchases')
      if (imp.po?.status !== 'Sent') throw new Error('Send the purchase order first')
      if (imp.stage === 'Received') throw new Error('Purchase entry is already posted')
      if (!String(g.no || '').trim()) throw new Error('Enter the GRN number')
      if (!g.date) throw new Error('Enter the date the goods came')
      imp.grn = { no: String(g.no).trim(), date: g.date, challan: g.challan || '', by: user.name }
      if (g.expenses) imp.expenses = g.expenses
      imp.costLocked = true
      imp.tracking = { ...imp.tracking, events: { ...(imp.tracking?.events || {}), cleared: g.date } }
      imp.stage = stageOf(imp)
      return `GRN ${imp.grn.no} noted for ${imp.no} — post the purchase entry next`
    }),
    postEntry: (id, e) => run('Purchase entry', s => {
      if (!STOCK_DECIDERS.includes(user.role)) throw new Error('Only the owner or the supervisor can take stock in')
      const imp = s.imports.find(x => x.id === id)
      if (!imp.costLocked) throw new Error(imp.kind === 'local' ? 'Note the goods received (GRN) first' : 'Lock the custom sheet first (step 5)')
      if (imp.stage === 'Received') throw new Error('Purchase entry is already posted')
      if (!e.billNo) throw new Error('Enter the vendor bill number')
      const missing = imp.lines.filter(l => e.received[l.itemId] == null || e.received[l.itemId] === '')
      if (missing.length) throw new Error(`Enter the received quantity for ${missing.map(l => s.items.find(i => i.id === l.itemId)?.code).join(', ')} (0 if none came)`)
      const L = landed(s, imp)
      L.rows.forEach(r => {
        const q = Math.max(0, +e.received[r.itemId] || 0); if (!q) return
        const it = s.items.find(i => i.id === r.itemId), have = totalStock(it)
        it.cost = Math.round((have * it.cost + q * r.unit) / (have + q)) // weighted-average landed cost
        it.stock[e.godown] = (it.stock[e.godown] || 0) + q
        s.moves.push({ date: e.date, itemId: it.id, godown: e.godown, qty: q, ref: 'GRN ' + imp.no })
      })
      imp.entry = { ...e, postedOn: todayISO() }; imp.godown = e.godown; imp.stage = 'Received'; imp.receivedOn = e.date
      // goods in the godown have been cleared: date the tracking milestones that were left empty
      const ev = imp.tracking.events = { ...(imp.tracking.events || {}) }
      for (const k of ['dispatched', 'transit', 'border', 'customs', 'cleared']) if (!ev[k]) ev[k] = e.date
      const short = L.rows.reduce((a, r) => a + Math.max(0, r.qty - (e.received[r.itemId] ?? r.qty)), 0)
      return `${imp.no} received into ${godownName(s, e.godown)}; stock and average costs updated` + (short ? (imp.kind === 'local' ? ` · ${short} pcs didn't come — the vendor is owed only for what came` : ` · ${short} pcs short — raise a return/claim in step 8`) : '')
    }),
    postReturn: (id, r) => run('Purchase return', s => {
      const imp = s.imports.find(x => x.id === id)
      if (imp.stage !== 'Received') throw new Error('Post the purchase entry before a return')
      const lines = r.lines.filter(l => l.qty > 0)
      if (!lines.length) throw new Error('Enter a quantity to return')
      for (const l of lines) {
        const ordered = imp.lines.find(x => x.itemId === l.itemId).qty, got = imp.entry.received[l.itemId] ?? ordered
        const done = k => imp.returns.flatMap(x => x.lines).filter(x => x.itemId === l.itemId && (k === 'short' ? x.reason === 'Short received' : x.reason !== 'Short received')).reduce((a, x) => a + x.qty, 0)
        const it = s.items.find(i => i.id === l.itemId)
        if (l.reason === 'Short received') { if (l.qty > ordered - got - done('short')) throw new Error(`${it.code}: only ${ordered - got - done('short')} pcs were short`) }
        else {
          if (l.qty > got - done('stock')) throw new Error(`${it.code}: only ${got - done('stock')} pcs received that can still be returned`)
          if ((it.stock[imp.godown] || 0) < l.qty) throw new Error(`${it.code}: only ${it.stock[imp.godown] || 0} in ${imp.godown} now`)
        }
      }
      // goods sent back are a purchase return (PR, stock goes out); goods that never came are a shortage claim (CLM, no stock)
      const back = lines.filter(l => l.reason !== 'Short received'), short = lines.filter(l => l.reason === 'Short received'), made = []
      if (back.length) {
        s.seq.PR = s.seq.PR || 1
        const no = nextNo(s, 'PR')
        back.forEach(l => {
          const it = s.items.find(i => i.id === l.itemId); it.stock[imp.godown] -= l.qty
          s.moves.push({ date: todayISO(), itemId: it.id, godown: imp.godown, qty: -l.qty, ref: no })
        })
        imp.returns.push({ no, type: 'return', date: todayISO(), lines: back, note: r.note || '', status: 'Claimed' })
        made.push(no + ' (return)')
      }
      if (short.length) {
        s.seq.CLM = s.seq.CLM || 1
        const no = nextNo(s, 'CLM')
        imp.returns.push({ no, type: 'claim', date: todayISO(), lines: short, note: r.note || '', status: 'Claimed' })
        made.push(no + ' (shortage claim)')
      }
      return `${made.join(' and ')} posted against ${imp.no} — vendor payable reduced`
    }),
    settleReturn: (id, no) => run('Claim settled', s => { const r = s.imports.find(x => x.id === id).returns.find(x => x.no === no); r.status = 'Settled'; r.settledOn = todayISO(); return no + ' marked settled' }),
    transfer: (itemId, from, to, qty) => run('Transfer', s => {
      const it = s.items.find(i => i.id === itemId)
      const nm = id => s.godowns.find(g => g.id === id)?.name || id
      if (from === to) throw new Error('Choose two different godowns')
      if (!(qty > 0) || (it.stock[from] || 0) < qty) throw new Error('Not enough stock in ' + nm(from))
      it.stock[from] -= qty; it.stock[to] = (it.stock[to] || 0) + qty
      s.moves.push({ date: todayISO(), itemId, godown: from, qty: -qty, ref: 'TRF → ' + nm(to) }, { date: todayISO(), itemId, godown: to, qty, ref: 'TRF ← ' + nm(from) })
      return `Moved ${qty} × ${it.code} from ${nm(from)} to ${nm(to)}`
    }),
    // ---- stock masters (from LekhaKhata): items, groups, units, godowns
    saveItem: (item) => run('Item saved', s => saveOneItem(s, item)),
    // Multiple Stock Items: every changed row together, all or nothing
    saveItems: (rows) => run('Items saved', s => {
      const bad = []
      rows.forEach((r, k) => { try { saveOneItem(s, r) } catch (e) { bad.push('Row ' + (k + 1) + ' (' + (r.code || r.name || 'new') + '): ' + e.message) } })
      if (bad.length) throw new Error(bad.join(' · '))
      return rows.length + ' item' + (rows.length === 1 ? '' : 's') + ' saved'
    }),
    saveStockGroup: (g) => run('Stock group saved', s => {
      const name = (g.name || '').trim(), alias = (g.alias || '').trim()
      if (!name) throw new Error('Give the stock group a name.')
      if (s.stockGroups.some(x => x.id !== g.id && [x.name, x.alias].filter(Boolean).some(n => n.toLowerCase() === name.toLowerCase()))) throw new Error('There is already a stock group called ' + name + '.')
      if (alias && s.stockGroups.some(x => x.id !== g.id && [x.name, x.alias].filter(Boolean).some(n => n.toLowerCase() === alias.toLowerCase()))) throw new Error('The alias ' + alias + ' is already used by another stock group.')
      const parentId = g.parentId || null
      if (parentId && !s.stockGroups.some(x => x.id === parentId)) throw new Error('That parent group does not exist.')
      if (g.id && parentId && stockGroupSubtree(s, g.id).includes(parentId)) throw new Error('A group can’t sit under itself.')
      const rec = { name, alias: alias.toLowerCase() === name.toLowerCase() ? '' : alias, parentId, addQty: !!g.addQty }
      const was = g.id && s.stockGroups.find(x => x.id === g.id)
      if (was) { Object.assign(was, rec); s.items.filter(i => i.groupId === was.id).forEach(i => { i.cat = name }) }
      else s.stockGroups.push({ id: g.newId && !s.stockGroups.some(x => x.id === g.newId) ? g.newId : 'sg' + Date.now(), ...rec })
      return 'Stock group "' + name + '" saved'
    }),
    saveUnit: (u) => run('Unit saved', s => {
      const symbol = (u.symbol || '').trim(), decimals = Number(u.decimals ?? 0)
      if (!symbol) throw new Error('Give the unit a symbol, like pcs, set or kg.')
      if (symbol.length > 12) throw new Error('Keep the symbol short (12 letters at most).')
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 3) throw new Error('Decimal places are 0 to 3.')
      if (s.units.some(x => x.id !== u.id && x.symbol.toLowerCase() === symbol.toLowerCase())) throw new Error('There is already a unit ' + symbol + '.')
      const was = u.id && s.units.find(x => x.id === u.id)
      if (was) {
        const f = 10 ** decimals, frac = q => Math.round(q * f) !== q * f
        if (decimals < was.decimals && s.items.some(i => i.unit === was.id && (Object.values(i.stock).some(frac) || s.moves.some(m => m.itemId === i.id && frac(m.qty))))) throw new Error('Some quantities in ' + was.symbol + ' already use more decimal places.')
        Object.assign(was, { symbol, name: (u.name || '').trim(), decimals })
      } else s.units.push({ id: u.newId && !s.units.some(x => x.id === u.newId) ? u.newId : 'u' + Date.now(), symbol, name: (u.name || '').trim(), decimals })
      return 'Unit ' + symbol + ' saved'
    }),
    // remembered values for repeating fields (delivery place, other terms, bank names, beneficiaries)
    addListValue: (key, value) => run('Added', s => {
      const v = String(value || '').trim()
      if (!v) throw new Error('Type something to add.')
      s.lists = s.lists || {}; s.lists[key] = s.lists[key] || []
      if (s.lists[key].some(x => x.toLowerCase() === v.toLowerCase())) return '"' + v + '" is already in the list'
      s.lists[key].push(v); return '"' + v + '" added'
    }),
    // brands: a small master so the same brand isn't typed three ways; items keep the brand's name
    saveBrand: (b) => run('Brand saved', s => {
      const name = (b.name || '').trim(), company = (b.company || '').trim()
      if (!name) throw new Error('Give the brand a name.')
      s.brands = s.brands || []
      const was = b.id && s.brands.find(x => x.id === b.id)
      if (s.brands.some(x => x !== was && x.name.toLowerCase() === name.toLowerCase())) throw new Error('There is already a brand called ' + name + '.')
      if (was) { const old = was.name; s.items.filter(i => i.brand === old).forEach(i => { i.brand = name; if (company && !i.company) i.company = company }); Object.assign(was, { name, company }) }
      else s.brands.push({ id: 'br' + Date.now().toString(36), name, company })
      return 'Brand "' + name + '" saved'
    }),
    deleteBrand: (id) => run('Brand deleted', s => {
      const b = (s.brands || []).find(x => x.id === id), n = s.items.filter(i => i.brand === b.name).length
      if (n) throw new Error(`${n} item${n > 1 ? 's use' : ' uses'} ${b.name}.`)
      s.brands = s.brands.filter(x => x !== b); return 'Brand "' + b.name + '" deleted'
    }),
    saveGodown: (g) => run('Godown saved', s => {
      const name = (g.name || '').trim()
      if (!name) throw new Error('Give the godown a name.')
      if (s.godowns.some(x => x.id !== g.id && x.name.toLowerCase() === name.toLowerCase())) throw new Error('There is already a godown called ' + name + '.')
      const was = g.id && s.godowns.find(x => x.id === g.id)
      if (was) was.name = name
      else { const id = g.newId && !s.godowns.some(x => x.id === g.newId) ? g.newId : 'G' + Date.now().toString(36).toUpperCase(); s.godowns.push({ id, name, system: false }); s.items.forEach(i => { i.stock[id] = 0 }) }
      return 'Godown "' + name + '" saved'
    }),
    deleteStockMaster: (kind, id) => run('Deleted', s => {
      const why = stockDeleteBlock(s, kind, id)
      if (why) throw new Error(why)
      if (kind === 'item') { const it = s.items.find(i => i.id === id); s.items = s.items.filter(i => i !== it); s.moves = s.moves.filter(m => m.itemId !== id); return it.code + ' deleted' }
      if (kind === 'group') { const g = s.stockGroups.find(x => x.id === id); s.stockGroups = s.stockGroups.filter(x => x !== g); return 'Stock group "' + g.name + '" deleted' }
      if (kind === 'unit') { const u = s.units.find(x => x.id === id); s.units = s.units.filter(x => x !== u); return 'Unit ' + u.symbol + ' deleted' }
      const g = s.godowns.find(x => x.id === id); s.godowns = s.godowns.filter(x => x !== g); s.items.forEach(i => { delete i.stock[id] }); return 'Godown "' + g.name + '" deleted'
    }),
    checkIn: (salesmanId, partnerId, gps) => run('Check-in', s => {
      closeOldVisits(s)
      const open = s.visits.find(v => v.salesmanId === salesmanId && !v.out)
      if (open) throw new Error(`Check out of ${s.partners.find(p => p.id === open.partnerId)?.name} first`)
      s.visits.push({ id: 'v' + Date.now(), salesmanId, partnerId, date: todayISO(), in: nowHM(), out: '', outcome: '', ...(gps ? { gps } : {}) })
      return 'Checked in at ' + s.partners.find(p => p.id === partnerId).name
    }),
    checkOut: (visitId, outcome) => run('Check-out', s => {
      const v = s.visits.find(x => x.id === visitId); v.out = nowHM(); v.outcome = outcome; return 'Checked out — ' + outcome
    }),
    saveRoute: (route) => run('Route saved', s => {
      const i = s.routes.findIndex(r => r.id === route.id)
      if (i >= 0) s.routes[i] = route; else s.routes.push({ ...route, id: 'r' + Date.now() })
      return 'Route "' + route.name + '" saved'
    }),
    // FOC: free goods from vendors — their own vendors and their own stock, received and given out as FOC supply; no money moves
    focSave: (kind, rec) => run('FOC saved', s => {
      if (!['Owner', 'Supervisor', 'Store'].includes(user.role)) throw new Error('Only the owner, supervisor or store keeper changes FOC')
      const f = s.foc = { vendors: [], items: [], receipts: [], supplies: [], seq: { FIN: 1, FOUT: 1 }, ...(s.foc || {}) }
      f.seq = { FIN: 1, FOUT: 1, ...(f.seq || {}) }
      const list = { vendor: 'vendors', item: 'items', receipt: 'receipts', supply: 'supplies' }[kind]
      if (!list) throw new Error('Unknown FOC record')
      f[list] = f[list] || []
      if (kind === 'vendor') {
        const name = String(rec.name || '').trim(); if (!name) throw new Error('Enter the vendor name')
        if (f.vendors.some(v => v.id !== rec.id && v.name.toLowerCase() === name.toLowerCase())) throw new Error(`FOC vendor “${name}” already exists`)
        const v = { ...rec, name, id: rec.id || 'fv' + Date.now() }
        f.vendors = rec.id ? f.vendors.map(x => x.id === rec.id ? v : x) : [...f.vendors, v]
        return `FOC vendor ${name} saved`
      }
      if (kind === 'item') {
        const name = String(rec.name || '').trim(); if (!name) throw new Error('Enter the item name')
        const code = String(rec.code || '').trim()
        if (f.items.some(x => x.id !== rec.id && (x.name.toLowerCase() === name.toLowerCase() || (code && x.code && x.code.toLowerCase() === code.toLowerCase())))) throw new Error(`FOC item “${code || name}” already exists`)
        const old = f.items.find(x => x.id === rec.id)
        const it = { unit: 'pcs', ...old, ...rec, name, code, id: rec.id || 'fi' + Date.now(), qty: old?.qty || 0 }
        f.items = old ? f.items.map(x => x.id === rec.id ? it : x) : [...f.items, it]
        return `FOC item ${code || name} saved`
      }
      // a receipt adds to FOC stock, a supply takes from it
      const lines = (rec.lines || []).filter(l => l.itemId && +l.qty > 0).map(l => ({ itemId: l.itemId, qty: +l.qty }))
      if (!lines.length) throw new Error('Add at least one item with a quantity')
      if (!rec.date) throw new Error('Enter the date')
      if (kind === 'receipt' && !rec.vendorId) throw new Error('Choose the FOC vendor')
      if (kind === 'supply' && !rec.partnerId && !String(rec.to || '').trim()) throw new Error('Choose who it is given to')
      const sign = kind === 'receipt' ? 1 : -1
      for (const l of lines) {
        const it = f.items.find(x => x.id === l.itemId); if (!it) throw new Error('FOC item not found')
        if (sign < 0 && (it.qty || 0) < l.qty) throw new Error(`${it.code || it.name}: only ${it.qty || 0} in FOC stock`)
      }
      lines.forEach(l => { const it = f.items.find(x => x.id === l.itemId); it.qty = (it.qty || 0) + sign * l.qty })
      const k = kind === 'receipt' ? 'FIN' : 'FOUT', no = k + '-' + String(f.seq[k]++).padStart(4, '0')
      f[list] = [{ ...rec, id: 'fc' + Date.now(), no, lines, by: user.name, at: new Date().toISOString() }, ...f[list]]
      return kind === 'receipt' ? `${no}: FOC received, stock added` : `${no}: FOC supplied, stock reduced`
    }),
    saveSalesman: (m, customerIds) => run('Salesman saved', s => {
      const name = m.name.trim(), code = m.code.trim().toUpperCase(), phone = m.phone.replace(/\D/g, '')
      if (!name) throw new Error('Salesman name is required')
      if (!code) throw new Error('Code is required')
      if (s.salesmen.some(x => x.code.toUpperCase() === code && x.id !== m.id)) throw new Error('Code ' + code + ' is already used')
      if (phone && !/^9[78]\d{8}$/.test(phone)) throw new Error('Phone should be a 10-digit mobile number starting 97 or 98')
      if (m.regionId && !s.regions.some(r => r.id === m.regionId)) throw new Error('That territory no longer exists')
      const rec = { ...m, name, code, phone, regionId: m.regionId || '' }
      const id = m.id || 'sm' + Date.now()
      if (m.id) Object.assign(s.salesmen.find(x => x.id === m.id), rec); else s.salesmen.push({ ...rec, id })
      s.partners.forEach(p => {
        if (customerIds.includes(p.id)) p.salesmanId = id
        else if (p.salesmanId === id) p.salesmanId = ''
      })
      return `${m.id ? 'Updated' : 'Added'} ${name} (${code}) with ${customerIds.length} customer${customerIds.length === 1 ? '' : 's'}`
    }),
    saveRegion: (r) => run('Region saved', s => {
      const name = (r.name || '').trim()
      if (!name) throw new Error('Give the region a name')
      if (s.regions.some(x => x.name.toLowerCase() === name.toLowerCase() && x.id !== r.id)) throw new Error('A region called ' + name + ' already exists')
      if (!r.towns.length) throw new Error('Add at least one town to the region')
      if (r.id) Object.assign(s.regions.find(x => x.id === r.id), { ...r, name }); else s.regions.push({ ...r, name, id: 'rg' + Date.now() })
      return `Region "${name}" saved with ${r.towns.length} town${r.towns.length > 1 ? 's' : ''}`
    }),
    // ---- chart of accounts (groups and ledgers), rules as in LekhaKhata / Tally
    saveGroup: (g) => run('Group saved', s => {
      const name = (g.name || '').trim()
      if (!name) throw new Error('Group name is required.')
      const parent = groupById(s, g.parentId)
      if (!parent) throw new Error('Choose the group this one sits under.')
      if (s.groups.some(x => x.name.toLowerCase() === name.toLowerCase() && x.id !== g.id)) throw new Error(`A group named "${name}" already exists.`)
      if (g.id) {
        const before = groupById(s, g.id)
        if (before.system) throw new Error('Built-in groups cannot be changed.')
        if (groupSubtree(s, g.id).includes(parent.id)) throw new Error('A group cannot sit under itself.')
        // nature and gross follow the new parent, for this group and everything under it
        groupSubtree(s, g.id).forEach(id => { const x = groupById(s, id); x.nature = parent.nature; x.gross = parent.gross })
        Object.assign(before, { name, parentId: parent.id })
      } else s.groups.push({ id: 'g' + Date.now(), name, parentId: parent.id, nature: parent.nature, gross: parent.gross, sort: parent.sort, system: false })
      return `Group "${name}" saved`
    }),
    deleteGroup: (id, usedNames) => run('Group deleted', s => {
      const why = groupDeleteBlock(s, id, usedNames)
      if (why) throw new Error(why)
      const name = groupById(s, id).name
      s.groups = s.groups.filter(g => g.id !== id)
      return `Group "${name}" deleted`
    }),
    saveLedger: (l, usedNames) => run('Ledger saved', s => {
      const name = (l.name || '').trim()
      if (!name) throw new Error('Ledger name is required.')
      if (!groupById(s, l.groupId)) throw new Error('Choose a group for the ledger.')
      const days = l.creditDays === '' || l.creditDays == null ? 0 : Number(l.creditDays)
      if (!Number.isInteger(days) || days < 0 || days > 3650) throw new Error('Credit period is a number of days, 0 to 3650.')
      if (l.builtIn) { // a ledger the app posts to: only its group can change, and only to one of the same nature
        const was = groupOfLedger(s, name), to = groupById(s, l.groupId)
        if (was && was.nature !== to.nature) throw new Error(`${name} is ${({ A: 'an asset', L: 'a liability', I: 'an income', E: 'an expense' })[was.nature]} ledger; move it only to a group of the same kind.`)
        s.ledgerGroups = { ...s.ledgerGroups, [name]: l.groupId }
        return `${name} moved to ${groupById(s, l.groupId).name}`
      }
      if (usedNames.some(n => n.toLowerCase() === name.toLowerCase() && n !== l.origName) || s.ledgers.some(x => x.name.toLowerCase() === name.toLowerCase() && x.id !== l.id))
        throw new Error(`A ledger named "${name}" already exists.`)
      const opening = Math.round((+l.opening || 0) * 100) / 100
      const before = l.id && s.ledgers.find(x => x.id === l.id)
      if (before && before.active !== false && l.active === false) {
        const bal = l.balance - (+before.opening || 0) + opening
        if (Math.abs(bal) > 0.005) throw new Error(`${name} still has a balance of Rs ${Math.abs(bal).toLocaleString('en-IN')} ${bal > 0 ? 'Dr' : 'Cr'}. Clear it first, then mark it not in use.`)
      }
      const rec = { name, groupId: l.groupId, opening, pan: (l.pan || '').trim(), phone: (l.phone || '').trim(), address: (l.address || '').trim(), creditDays: days, active: l.active !== false }
      if (before) {
        // a rename carries the ledger's journal lines with it
        if (before.name !== name) s.journals.forEach(j => j.lines.forEach(x => { if (x[0] === before.name) x[0] = name }))
        Object.assign(before, rec)
      } else s.ledgers.push({ id: 'l' + Date.now(), ...rec, active: true })
      return `Ledger "${name}" saved`
    }),
    deleteLedger: (id) => run('Ledger deleted', s => {
      const l = s.ledgers.find(x => x.id === id)
      if (!l) throw new Error('Only ledgers you created can be deleted; built-in ones stay.')
      const n = s.journals.filter(j => j.lines.some(x => x[0] === l.name)).length
      if (n) throw new Error(`${l.name} is used in ${n} journal${n === 1 ? '' : 's'}, so it stays to keep your history intact. You can mark it not in use instead.`)
      if (+l.opening) throw new Error(`${l.name} has an opening balance. Set it to zero first, so your opening balances still match.`)
      s.ledgers = s.ledgers.filter(x => x !== l)
      return `Ledger "${l.name}" deleted`
    }),
    // ---- bank accounts and journal vouchers
    saveBankAccount: (b) => run('Bank account saved', s => {
      const name = (b.name || '').trim()
      if (!name || !b.bank) throw new Error('Account name and bank are required')
      if (b.last4 && !/^\d{3,6}$/.test(b.last4)) throw new Error('Enter only the last 3–6 digits of the account number')
      if (s.bankAccounts.some(x => x.name.toLowerCase() === name.toLowerCase() && x.id !== b.id)) throw new Error('An account called ' + name + ' already exists')
      const rec = { ...b, name, opening: +b.opening || 0 }
      if (rec.isDefault) s.bankAccounts.forEach(x => { x.isDefault = false })
      if (b.id) {
        const old = s.bankAccounts.find(x => x.id === b.id)
        // renaming keeps the history: move manual journal lines to the new ledger name
        if (old.name !== name) s.journals.forEach(j => j.lines.forEach(l => { if (l[0] === 'Bank — ' + old.name) l[0] = 'Bank — ' + name }))
        Object.assign(old, rec)
      } else { delete rec.newId; s.bankAccounts.push({ ...rec, id: b.newId && !s.bankAccounts.some(x => x.id === b.newId) ? b.newId : 'ba' + Date.now() }) }
      if (!s.bankAccounts.some(x => x.isDefault)) s.bankAccounts[0].isDefault = true
      return name + ' saved'
    }),
    postJournal: (j) => run('Journal posted', s => {
      // every line needs a real ledger: no bank account yet means the generic "Bank" — stop and ask for one
      if ((j.lines || []).some(l => l[0] === 'Bank' && (l[1] || l[2]))) throw new Error('Choose the bank account, or create it with + first')
      if ((j.lines || []).some(l => !String(l[0] || '').trim() && (l[1] || l[2]))) throw new Error('Every line needs a ledger')
      const lines = (j.lines || []).filter(l => l[0] && (+l[1] || +l[2])).map(([a, dr, cr]) => [a, Math.round((+dr || 0) * 100) / 100, Math.round((+cr || 0) * 100) / 100])
      if (lines.length < 2) throw new Error('A journal needs at least one debit and one credit line')
      if (lines.some(l => l[1] < 0 || l[2] < 0 || (l[1] && l[2]))) throw new Error('Each line is either a debit or a credit, never negative')
      const dr = lines.reduce((a, l) => a + l[1], 0), cr = lines.reduce((a, l) => a + l[2], 0)
      if (Math.abs(dr - cr) > 0.005) throw new Error('Debits and credits must be equal (difference Rs ' + (dr - cr).toFixed(2) + ')')
      if (!j.date) throw new Error('Enter the date')
      const no = nextNo(s, 'JV')
      s.journals.push({ id: 'jv' + Date.now(), no, date: j.date, text: (j.text || '').trim() || 'Journal entry', lines, by: user.name, importId: j.importId || null, kind: j.kind || 'manual' })
      if (j.importId && j.kind) {
        const imp = s.imports.find(x => x.id === j.importId)
        if (imp.lc.posts?.[j.kind]) throw new Error('Already posted as ' + imp.lc.posts[j.kind])
        imp.lc.posts = { ...(imp.lc.posts || {}), [j.kind]: no }
        if (j.kind === 'repay') imp.lc.repaidOn = j.date
        if (j.kind === 'settle') imp.lc.paidOn = j.date
        if (j.kind === 'loan' && !imp.lc.loanOn) imp.lc.loanOn = j.date
        // commission paid before the cost sheet is locked becomes part of landed cost
        if (j.kind === 'commission' && !imp.costLocked) {
          const nm = commissionCost(imp.lc)
          imp.expenses = imp.expenses.filter(e => e.name !== nm).concat([{ name: nm, amt: Math.round(dr) }])
        }
        // marine insurance: premium + stamp duty + charge go into landed cost; its VAT is input VAT (posted here)
        // amendment charges: all of them together are one cost in the custom sheet
        if (String(j.kind).startsWith('amend')) amendCost(s, imp, lines)
        if (String(j.kind).startsWith('freight')) freightCost(s, imp)
        if (j.kind === 'insurance') {
          const cap = Math.round(lines.filter(l => l[0] === insuranceLedger(imp)).reduce((a, l) => a + l[1], 0))
          if (!imp.costLocked) imp.expenses = imp.expenses.filter(e => e.name !== INSURANCE_COST).concat([{ name: INSURANCE_COST, amt: cap }])
          imp.lc.insurance = { ...(imp.lc.insurance || {}), postedOn: j.date }
        }
      }
      return no + ' posted · Rs ' + Math.round(dr).toLocaleString('en-IN')
    }),
    reverseJournal: (no) => run('Journal reversed', s => {
      const j = s.journals.find(x => x.no === no)
      if (!j) throw new Error('Journal not found')
      if (j.importId) {
        const imp = s.imports.find(x => x.id === j.importId)
        if (imp.lc.status === 'Retired') throw new Error('The L/C is closed — this entry is locked')
        if (j.kind === 'margin' && imp.lc.posts?.release) throw new Error('Reverse the margin release first')
        if (j.kind === 'loan' && imp.lc.posts?.repay) throw new Error('Reverse the loan repayment first')
        if (j.kind === 'repay') imp.lc.repaidOn = ''
        if (j.kind === 'settle') imp.lc.paidOn = ''
        const { [j.kind]: _, ...rest } = imp.lc.posts || {}; imp.lc.posts = rest
        if (j.kind === 'commission' && !imp.costLocked) imp.expenses = imp.expenses.filter(e => e.name !== 'L/C commission')
        if (j.kind === 'insurance') { if (!imp.costLocked) imp.expenses = imp.expenses.filter(e => e.name !== INSURANCE_COST); if (imp.lc.insurance) delete imp.lc.insurance.postedOn }
        if (String(j.kind).startsWith('amend')) amendCost(s, imp, null, j.no)
        if (String(j.kind).startsWith('freight')) freightCost(s, imp, j.no)
      }
      s.journals = s.journals.filter(x => x !== j)
      return no + ' reversed'
    }),
    saveCustomer: (c) => run('Customer saved', s => {
      const name = (c.name || '').trim()
      if (!name) throw new Error('Display name is required')
      if (s.partners.some(p => p.type === 'C' && p.name.toLowerCase() === name.toLowerCase() && p.id !== c.id)) throw new Error('A customer called ' + name + ' already exists')
      if (c.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email)) throw new Error('Email address looks wrong')
      if (c.creditLimit < 0 || c.opening < 0) throw new Error('Amounts cannot be negative')
      const { opening, ...rec } = c
      const town = c.billing?.city || ''
      const phone = c.mobile || c.workPhone || c.billing?.phone || ''
      let p = c.id && s.partners.find(x => x.id === c.id)
      if (p) Object.assign(p, { ...rec, name, town: town || p.town, phone: phone || p.phone })
      else { const { newId, ...r2 } = rec; p = { ...r2, name, id: newId && !s.partners.some(x => x.id === newId) ? newId : 'c' + Date.now(), type: 'C', town, phone, active: true }; s.partners.push(p) }
      // station: the one chosen, else the station of the customer's town
      if (c.stationPinned && c.stationId) { p.stationId = c.stationId; p.stationPinned = true } else { delete p.stationPinned; p.stationId = stationOf(s, { town: p.town })?.id || '' }
      // opening balance lives as an opening invoice, like the seeded ones
      const ob = s.docs.find(d => d.partnerId === p.id && d.opening != null)
      if (ob && opening) ob.opening = opening
      else if (ob && !opening) s.docs = s.docs.filter(d => d !== ob)
      else if (opening) s.docs.push({ id: 'ob' + p.id, kind: 'INV', no: 'OB/' + p.id, date: todayISO(), partnerId: p.id, salesmanId: p.salesmanId, godown: 'DMK', lines: [], opening, status: 'Invoiced', approvals: [] })
      return c.id ? name + ' updated' : name + ' added as a customer'
    }),
    saveSupplier: (sup) => run('Vendor saved', s => {
      const name = (sup.name || '').trim()
      if (!name) throw new Error('Display name is required')
      if (s.partners.some(p => p.type === 'S' && p.name.toLowerCase() === name.toLowerCase() && p.id !== sup.id)) throw new Error('A vendor called ' + name + ' already exists')
      if (sup.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sup.email)) throw new Error('Email address looks wrong')
      const town = [sup.billing?.city, sup.billing?.country].filter(Boolean).join(', ')
      if (sup.id) { Object.assign(s.partners.find(p => p.id === sup.id), { ...sup, name, town: town || s.partners.find(p => p.id === sup.id).town }); return name + ' updated' }
      const { newId, ...rest } = sup
      s.partners.push({ ...rest, name, id: newId && !s.partners.some(p => p.id === newId) ? newId : 's' + Date.now(), type: 'S', town, active: true })
      return name + ' added as a vendor'
    }),
    saveExpense: (e) => run('Expense saved', s => {
      if (!e.category) throw new Error('Choose a category')
      if (!(+e.amount > 0)) throw new Error('Enter the amount')
      const rec = { ...e, amount: +e.amount, vat: +e.vat || 0 }
      if (e.id) { Object.assign(s.expenses.find(x => x.id === e.id), rec); return 'Updated ' + e.no }
      const no = nextNo(s, 'EXP'); s.expenses.push({ ...rec, id: 'ex' + Date.now(), no })
      return `${no} recorded — ${e.category} Rs ${Math.round(+e.amount + (+e.vat || 0)).toLocaleString('en-IN')}`
    }),
    deleteExpense: (id) => run('Expense deleted', s => { const e = s.expenses.find(x => x.id === id); s.expenses = s.expenses.filter(x => x.id !== id); return e.no + ' deleted' }),
    saveRecurring: (r) => run('Recurring expense saved', s => {
      if (!r.name || !r.category) throw new Error('Name and category are required')
      if (!(+r.amount > 0)) throw new Error('Enter the amount')
      if (!r.next) throw new Error('Choose the next date')
      const rec = { ...r, amount: +r.amount, vat: +r.vat || 0 }
      if (r.id) Object.assign(s.recurring.find(x => x.id === r.id), rec); else s.recurring.push({ ...rec, id: 're' + Date.now(), active: true })
      return `"${r.name}" repeats ${r.frequency.toLowerCase()}, next on ${r.next}`
    }),
    // create every expense that has fallen due, and move each schedule to its next date
    runRecurring: () => run('Recurring expenses', s => {
      const today = todayISO(), step = (d, f) => { const t = new Date(d + 'T00:00:00'); if (f === 'Weekly') t.setDate(t.getDate() + 7); else t.setMonth(t.getMonth() + (f === 'Monthly' ? 1 : f === 'Quarterly' ? 3 : 12)); return t.toISOString().slice(0, 10) }
      let made = 0
      s.recurring.filter(r => r.active).forEach(r => {
        while (r.next <= today) {
          const no = nextNo(s, 'EXP')
          s.expenses.push({ id: 'ex' + Date.now() + made, no, date: r.next, category: r.category, paidTo: r.paidTo, amount: r.amount, vat: r.vat, mode: r.mode, bankId: r.bankId, ref: r.name, note: 'From recurring expense', recurringId: r.id })
          r.lastMade = r.next; r.next = step(r.next, r.frequency); made++
        }
      })
      if (!made) throw new Error('Nothing is due yet')
      return `${made} expense${made > 1 ? 's' : ''} created from recurring schedules`
    }),
    savePR: (pr) => run('Purchase request saved', s => {
      const lines = pr.lines.filter(l => l.qty > 0)
      if (!lines.length) throw new Error('Add at least one part')
      if (pr.id) { Object.assign(s.purchaseRequests.find(x => x.id === pr.id), { ...pr, lines }); return 'Updated ' + pr.no }
      const no = nextNo(s, 'PRQ'); s.purchaseRequests.unshift({ ...pr, lines, id: 'pr' + Date.now(), no, date: todayISO(), by: user.name + ' (' + user.role + ')', status: 'Pending' })
      return no + ' sent for approval'
    }),
    decidePR: (id, ok, reason) => run('Purchase request', s => {
      const pr = s.purchaseRequests.find(x => x.id === id)
      if (user.role !== 'Owner') throw new Error('Only the owner approves purchase requests')
      Object.assign(pr, { status: ok ? 'Approved' : 'Rejected', decidedBy: user.name, decidedOn: todayISO(), reason: reason || '' })
      return pr.no + (ok ? ' approved' : ' rejected')
    }),
    prToRfq: (id, supplierIds, dueBy) => run('RFQ created', s => {
      const pr = s.purchaseRequests.find(x => x.id === id)
      if (!supplierIds.length) throw new Error('Pick at least one vendor to ask for quotes')
      const no = nextNo(s, 'RFQ'), rid = 'rq' + Date.now()
      s.rfqs.unshift({ id: rid, no, date: todayISO(), prId: id, lines: pr.lines.map(l => ({ ...l })), supplierIds, dueBy, status: 'Open', note: pr.note || '', quotes: {} })
      pr.rfqId = rid
      return `${no} sent to ${supplierIds.length} vendor${supplierIds.length > 1 ? 's' : ''}`
    }),
    prToPO: (id, supplierId) => run('PO created', s => {
      const pr = s.purchaseRequests.find(x => x.id === id)
      const no = createPO(s, { supplierId, lines: pr.lines.map(l => ({ itemId: l.itemId, qty: l.qty, inrRate: s.items.find(i => i.id === l.itemId)?.inr || 0 })), expected: pr.needBy })
      pr.status = 'Ordered'; pr.poNo = no
      return `${pr.no} → draft purchase order ${no}`
    }),
    saveRfq: (r) => run('RFQ saved', s => {
      const lines = r.lines.filter(l => l.qty > 0)
      if (!lines.length) throw new Error('Add at least one part')
      if (!r.supplierIds.length) throw new Error('Pick at least one vendor')
      if (r.id) { Object.assign(s.rfqs.find(x => x.id === r.id), { ...r, lines }); return 'Updated ' + r.no }
      const no = nextNo(s, 'RFQ'); s.rfqs.unshift({ ...r, lines, id: 'rq' + Date.now(), no, date: todayISO(), status: 'Open', quotes: {} })
      return no + ' created'
    }),
    saveQuote: (rfqId, supplierId, q) => run('Quote saved', s => {
      const r = s.rfqs.find(x => x.id === rfqId)
      if (r.lines.some(l => !(+q.rates[l.itemId] > 0))) throw new Error('Enter a ₹ rate for every part')
      r.quotes = { ...r.quotes, [supplierId]: { ...q, receivedOn: q.receivedOn || todayISO() } }
      return 'Quote from ' + s.partners.find(p => p.id === supplierId)?.name + ' saved'
    }),
    awardRfq: (rfqId, supplierId) => run('RFQ awarded', s => {
      const r = s.rfqs.find(x => x.id === rfqId), q = r.quotes[supplierId]
      if (!q) throw new Error('No quote from this vendor yet')
      const no = createPO(s, { supplierId, lines: r.lines.map(l => ({ itemId: l.itemId, qty: l.qty, inrRate: +q.rates[l.itemId] })) })
      Object.assign(r, { status: 'Awarded', awardedTo: supplierId, poNo: no })
      const pr = s.purchaseRequests.find(x => x.id === r.prId); if (pr) { pr.status = 'Ordered'; pr.poNo = no }
      return `${r.no} awarded to ${s.partners.find(p => p.id === supplierId)?.name} — draft purchase order ${no}`
    }),
    setCompany: (patch) => run('Settings', s => { Object.assign(s.company, patch); return 'Settings saved' }),
  }
}
