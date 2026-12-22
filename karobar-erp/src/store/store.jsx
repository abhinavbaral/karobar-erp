import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { seedGroups, groupById, groupSubtree, groupOfLedger, groupDeleteBlock } from './groups.js'
import { makeSeed, USERS, seedSalesmen, seedRegions, seedPurchase, seedBanks } from './seed.js'
import { needsOwner, landed, totalStock, users, normalizeImport, stageOf, withCustomsVat, CUSTOMS_VAT } from './calc.js'
import { todayISO, nowHM } from '../lib/format.js'

const KEY = 'karobar-erp-v1'
const Ctx = createContext(null)

const migrate = st => {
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
  const pur = st.expenses ? {} : seedPurchase(todayISO())
  return { ...st, ...pur, regions, salesmen, docs, moves, items, clearings: st.clearings || [], bankAccounts: st.bankAccounts || seedBanks(), groups: st.groups || seedGroups(), ledgers: st.ledgers || [], ledgerGroups: st.ledgerGroups || {}, journals: st.journals || [], seq: { EXP: 20, PRQ: 3, RFQ: 2, JV: 1, CLR: 1, ...seq }, imports: (st.imports || []).map(i => normalizeImport(i, st)).map(i => ({ ...i, expenses: withCustomsVat(i.expenses || []) })) }
}

function load() {
  try { const raw = localStorage.getItem(KEY); if (raw) { const st = JSON.parse(raw); if (!st.salesmen) st.salesmen = seedSalesmen(); return migrate(st) } } catch { /* storage blocked */ }
  return migrate(makeSeed())
}

export function StoreProvider({ children }) {
  const [state, setState] = useState(load)
  const [userId, setUserId] = useState(() => { try { return localStorage.getItem(KEY + ':user') || 'u1' } catch { return 'u1' } })
  const [toast, setToast] = useState(null)
  const user = users(state).find(u => u.id === userId) || USERS[0]

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* ignore */ } }, [state])
  useEffect(() => { try { localStorage.setItem(KEY + ':user', userId) } catch { /* ignore */ } }, [userId])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t) }, [toast])

  // every action: clone, mutate the draft, log it. Throwing an Error shows it as a toast.
  const ref = useRef(state); ref.current = state
  const run = useCallback((label, fn) => {
    const draft = structuredClone(ref.current)
    try {
      const msg = fn(draft)
      draft.log.unshift({ at: todayISO() + ' ' + nowHM(), who: user.name + ' (' + user.role + ')', text: msg || label })
      draft.log = draft.log.slice(0, 200)
      ref.current = draft; setState(draft); setToast({ ok: true, text: msg || label })
      return true
    } catch (e) { setToast({ ok: false, text: e.message }); return false }
  }, [user])

  const actions = useMemo(() => makeActions(run, user), [run, user])
  const value = { state, user, setUserId, actions, toast, reset: () => { setState(migrate(makeSeed())); setToast({ ok: true, text: 'Demo data reset' }) } }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useStore = () => useContext(Ctx)


// new draft purchase order (also used when an RFQ is awarded)
function createPO(s, f) {
  if (!f.supplierId) throw new Error('Choose a supplier')
  const no = 'IMP-' + String(s.seq.IMP++).padStart(3, '0')
      s.imports.unshift({
        id: 'im' + Date.now(), no, flow: 2, date: todayISO(), supplierId: f.supplierId, border: f.border || 'Kakarbhitta', godown: f.godown || 'DMK', eta: f.expected || '',
        stage: 'PO sent', inrRate: s.company.inrRate, costBasis: 'value', lines: f.lines || [], poLines: [],
        po: { status: 'Draft', sentOn: '', terms: 'FOR border, Indian side', payment: 'Irrevocable LC at sight', expected: f.expected || '', notes: '' },
        pi: { no: '', date: '', validTill: '', accepted: false },
        lc: { mode: 'LC', no: '', bank: '', amountInr: 0, applied: '', opened: '', lastShipment: '', expiry: '', usance: 0, maturity: '', margin: 20, status: 'Not applied', loanNo: '', loanAmt: 0, interest: 10.5, loanDue: '', ttPaidOn: '' },
        tracking: { invoiceNo: '', transporter: '', lrNo: '', vehicle: '', cartons: '', weight: '', ppNo: '', docs: {}, events: {} },
        expenses: ['Customs duty', 'Customs VAT', 'Agent / C&F', 'Freight India→border', 'Transport border→godown', 'Bank LC charges'].map(name => ({ name, amt: 0, vat: name === 'Customs VAT' })),
        costLocked: false, entry: null, returns: [],
      })
  return no
}

const nextNo = (s, k) => k + '-' + String(s.seq[k]++).padStart(4, '0')

function makeActions(run, user) {
  const stamp = (doc, step, action, note) => doc.approvals.push({ step, by: user.name, at: todayISO() + ' ' + nowHM(), action, note })
  return {
    saveDoc: (doc) => run('Saved', s => {
      if (!doc.partnerId) throw new Error('Pick a customer first')
      if (!doc.lines.length) throw new Error('Add at least one item')
      if (doc.lines.some(l => !(l.qty > 0))) throw new Error('Every line needs a quantity')
      if (doc.id) { const i = s.docs.findIndex(d => d.id === doc.id); s.docs[i] = doc; return 'Updated ' + doc.no }
      const d = { ...doc, id: doc.kind.toLowerCase() + Date.now(), date: todayISO(), approvals: [] }
      if (d.kind === 'INV') { // direct invoice (counter sale): stock leaves now, limits still apply
        const why = needsOwner(s, d)
        if (why.length && user.role !== 'Owner') throw new Error(why[0] + ' — make a sales order so the owner can approve it')
        const short = d.lines.filter(l => (s.items.find(i => i.id === l.itemId).stock[d.godown] || 0) < l.qty)
        if (short.length) throw new Error(`Not enough stock in ${d.godown} for ${short.map(l => s.items.find(i => i.id === l.itemId).code).join(', ')}`)
        d.no = nextNo(s, 'INV'); d.status = 'Invoiced'; d.direct = true
        d.lines.forEach(l => { const it = s.items.find(i => i.id === l.itemId); it.stock[d.godown] -= l.qty; s.moves.push({ date: d.date, itemId: it.id, godown: d.godown, qty: -l.qty, ref: d.no }) })
        s.docs.push(d); return `Sales invoice ${d.no} raised; stock issued from ${d.godown}`
      }
      d.no = nextNo(s, d.kind); d.status = d.kind === 'QT' ? 'Open' : 'Pending Supervisor'
      s.docs.push(d)
      return (d.kind === 'QT' ? 'Quotation ' : 'Sales order ') + d.no + ' created'
    }),
    quoteToOrder: (id) => run('Converted', s => {
      const q = s.docs.find(d => d.id === id); q.status = 'Converted'
      const no = nextNo(s, 'SO')
      s.docs.push({ ...structuredClone(q), id: 'so' + Date.now(), kind: 'SO', no, date: todayISO(), status: 'Pending Supervisor', baseId: q.id, approvals: [], validTill: undefined })
      return `${q.no} copied to ${no}`
    }),
    approve: (id, extra = {}) => run('Approved', s => {
      const d = s.docs.find(x => x.id === id), r = user.role
      if (d.status === 'Pending Supervisor' && ['Supervisor', 'Owner'].includes(r)) {
        stamp(d, 'Supervisor', 'Approved')
        const why = needsOwner(s, d)
        if (why.length && r !== 'Owner') { d.status = 'Pending Owner'; d.note = why.join('; '); return d.no + ' sent to owner — ' + why[0] }
        d.status = 'To Pick'; return d.no + ' approved, sent to store'
      }
      if (d.status === 'Pending Owner' && r === 'Owner') { stamp(d, 'Owner', 'Approved', d.note); d.status = 'To Pick'; return d.no + ' approved by owner' }
      if (d.status === 'To Pick' && ['Store', 'Owner'].includes(r)) { // packing makes the delivery challan; stock leaves the godown here
        const short = d.lines.filter(l => (s.items.find(i => i.id === l.itemId).stock[d.godown] || 0) < l.qty)
        if (short.length) throw new Error(`Not enough stock in ${d.godown} for ${short.map(l => s.items.find(i => i.id === l.itemId).code).join(', ')}`)
        const no = nextNo(s, 'DC')
        s.docs.push({ ...structuredClone(d), id: 'dc' + Date.now(), kind: 'DC', no, date: todayISO(), status: 'Not invoiced', baseId: d.id, approvals: [], vehicle: extra.vehicle || '', driver: extra.driver || '', note: '' })
        d.lines.forEach(l => { const it = s.items.find(i => i.id === l.itemId); it.stock[d.godown] -= l.qty; s.moves.push({ date: todayISO(), itemId: it.id, godown: d.godown, qty: -l.qty, ref: no }) })
        stamp(d, 'Store', 'Picked', 'Challan ' + no); d.status = 'To Bill'; return `${d.no} packed — challan ${no} made, stock issued`
      }
      if (d.status === 'To Bill' && ['Billing', 'Owner'].includes(r)) {
        const dc = s.docs.find(x => x.kind === 'DC' && x.baseId === d.id && x.status === 'Not invoiced')
        stamp(d, 'Billing', 'Invoiced')
        const no = nextNo(s, 'INV')
        s.docs.push({ ...structuredClone(d), id: 'inv' + Date.now(), kind: 'INV', no, date: todayISO(), status: 'Invoiced', baseId: dc?.id || d.id, soId: d.id, approvals: [], note: '' })
        if (dc) dc.status = 'Invoiced'
        d.status = 'Invoiced'; return `Sales invoice ${no} raised from ${dc ? 'challan ' + dc.no : d.no}`
      }
      throw new Error(`${r} can't act on an order that is "${d.status}"`)
    }),
    invoiceChallan: (dcId) => run('Invoiced', s => {
      const dc = s.docs.find(x => x.id === dcId), so = s.docs.find(x => x.id === dc.baseId)
      if (dc.status !== 'Not invoiced') throw new Error(dc.no + ' is already invoiced')
      const no = nextNo(s, 'INV')
      s.docs.push({ ...structuredClone(dc), id: 'inv' + Date.now(), kind: 'INV', no, date: todayISO(), status: 'Invoiced', baseId: dc.id, soId: so?.id, approvals: [], note: '' })
      dc.status = 'Invoiced'; if (so) { so.status = 'Invoiced'; stamp(so, 'Billing', 'Invoiced') }
      return `Sales invoice ${no} raised from challan ${dc.no}`
    }),
    salesReturn: (r) => run('Sales return', s => {
      const inv = s.docs.find(d => d.id === r.invoiceId)
      if (!inv) throw new Error('Choose the invoice being returned')
      const lines = r.lines.filter(l => l.qty > 0)
      if (!lines.length) throw new Error('Enter a quantity to return')
      for (const l of lines) {
        const sold = inv.lines.find(x => x.itemId === l.itemId)?.qty || 0
        const back = s.docs.filter(d => d.kind === 'SR' && d.baseId === inv.id).flatMap(d => d.lines).filter(x => x.itemId === l.itemId).reduce((a, x) => a + x.qty, 0)
        if (l.qty > sold - back) throw new Error(`${s.items.find(i => i.id === l.itemId).code}: only ${sold - back} can still be returned on ${inv.no}`)
      }
      const no = nextNo(s, 'SR')
      const srLines = lines.map(l => { const o = inv.lines.find(x => x.itemId === l.itemId); return { itemId: l.itemId, qty: l.qty, price: o.price, disc: o.disc || 0, restock: !!l.restock } })
      s.docs.push({ id: 'sr' + Date.now(), kind: 'SR', no, date: todayISO(), partnerId: inv.partnerId, salesmanId: inv.salesmanId, godown: inv.godown, lines: srLines, status: 'Credited', baseId: inv.id, approvals: [], note: r.reason || '' })
      srLines.filter(l => l.restock).forEach(l => { const it = s.items.find(i => i.id === l.itemId); it.stock[inv.godown] = (it.stock[inv.godown] || 0) + l.qty; s.moves.push({ date: todayISO(), itemId: it.id, godown: inv.godown, qty: l.qty, ref: no }) })
      return `Credit note ${no} against ${inv.no}` + (srLines.some(l => l.restock) ? ' — good parts back in stock' : '')
    }),
    reject: (id, reason) => run('Rejected', s => {
      const d = s.docs.find(x => x.id === id); stamp(d, user.role, 'Rejected', reason); d.status = 'Rejected'; d.note = reason
      return d.no + ' rejected'
    }),
    receipt: (p) => run('Receipt', s => {
      if (!p.partnerId || !(p.amount > 0)) throw new Error((p.kind === 'out' ? 'Supplier' : 'Customer') + ' and amount are required')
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
    newImport: (f) => run('Purchase order created', s => { const no = createPO(s, f); return no + ' created as a draft purchase order' }),
    sendPO: (id) => run('PO sent', s => {
      const i = s.imports.find(x => x.id === id)
      if (!i.lines.length) throw new Error('Add at least one part to the purchase order')
      if (i.lines.some(l => !(l.qty > 0) || !(l.inrRate > 0))) throw new Error('Every line needs a quantity and a ₹ rate')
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
    postEntry: (id, e) => run('Purchase entry', s => {
      const imp = s.imports.find(x => x.id === id)
      if (!imp.tracking.events.cleared) throw new Error('Mark the shipment as cleared from customs first (step 4)')
      if (!imp.costLocked) throw new Error('Lock the landing cost sheet first (step 5)')
      if (imp.stage === 'Received') throw new Error('Purchase entry is already posted')
      if (!e.billNo) throw new Error('Enter the supplier bill number')
      const L = landed(s, imp)
      L.rows.forEach(r => {
        const q = Math.max(0, +(e.received[r.itemId] ?? r.qty)); if (!q) return
        const it = s.items.find(i => i.id === r.itemId), have = totalStock(it)
        it.cost = Math.round((have * it.cost + q * r.unit) / (have + q)) // weighted-average landed cost
        it.stock[e.godown] = (it.stock[e.godown] || 0) + q
        s.moves.push({ date: e.date, itemId: it.id, godown: e.godown, qty: q, ref: 'GRN ' + imp.no })
      })
      imp.entry = { ...e, postedOn: todayISO() }; imp.godown = e.godown; imp.stage = 'Received'; imp.receivedOn = e.date
      const short = L.rows.reduce((a, r) => a + Math.max(0, r.qty - (e.received[r.itemId] ?? r.qty)), 0)
      return `${imp.no} received into ${e.godown}; stock and average costs updated` + (short ? ` · ${short} pcs short — raise a return/claim in step 8` : '')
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
      s.seq.PR = s.seq.PR || 1
      const no = nextNo(s, 'PR')
      lines.filter(l => l.reason !== 'Short received').forEach(l => {
        const it = s.items.find(i => i.id === l.itemId); it.stock[imp.godown] -= l.qty
        s.moves.push({ date: todayISO(), itemId: it.id, godown: imp.godown, qty: -l.qty, ref: no })
      })
      imp.returns.push({ no, date: todayISO(), lines, note: r.note || '', status: 'Claimed' })
      return `${no} posted against ${imp.no} — supplier payable reduced`
    }),
    settleReturn: (id, no) => run('Claim settled', s => { const r = s.imports.find(x => x.id === id).returns.find(x => x.no === no); r.status = 'Settled'; r.settledOn = todayISO(); return no + ' marked settled' }),
    transfer: (itemId, from, to, qty) => run('Transfer', s => {
      const it = s.items.find(i => i.id === itemId)
      if (!(qty > 0) || it.stock[from] < qty) throw new Error('Not enough stock in ' + from)
      it.stock[from] -= qty; it.stock[to] = (it.stock[to] || 0) + qty
      s.moves.push({ date: todayISO(), itemId, godown: from, qty: -qty, ref: 'TRF → ' + to }, { date: todayISO(), itemId, godown: to, qty, ref: 'TRF ← ' + from })
      return `Moved ${qty} × ${it.code} ${from} → ${to}`
    }),
    saveItem: (item) => run('Item saved', s => {
      if (item.id) { Object.assign(s.items.find(i => i.id === item.id), item); return item.code + ' updated' }
      s.items.push({ ...item, id: 'i' + Date.now(), stock: { DMK: 0, BTM: 0 } }); return item.code + ' added'
    }),
    checkIn: (salesmanId, partnerId) => run('Check-in', s => {
      if (s.visits.some(v => v.salesmanId === salesmanId && !v.out)) throw new Error('Check out of the current shop first')
      s.visits.push({ id: 'v' + Date.now(), salesmanId, partnerId, date: todayISO(), in: nowHM(), out: '', outcome: '' })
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
      } else s.bankAccounts.push({ ...rec, id: 'ba' + Date.now() })
      if (!s.bankAccounts.some(x => x.isDefault)) s.bankAccounts[0].isDefault = true
      return name + ' saved'
    }),
    postJournal: (j) => run('Journal posted', s => {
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
        if (j.kind === 'loan' && !imp.lc.loanOn) imp.lc.loanOn = j.date
        // commission paid before the cost sheet is locked becomes part of landed cost
        if (j.kind === 'commission' && !imp.costLocked) {
          imp.expenses = imp.expenses.filter(e => e.name !== 'L/C commission').concat([{ name: 'L/C commission', amt: Math.round(dr) }])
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
        const { [j.kind]: _, ...rest } = imp.lc.posts || {}; imp.lc.posts = rest
        if (j.kind === 'commission' && !imp.costLocked) imp.expenses = imp.expenses.filter(e => e.name !== 'L/C commission')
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
      else { p = { ...rec, name, id: 'c' + Date.now(), type: 'C', town, phone, active: true }; s.partners.push(p) }
      // opening balance lives as an opening invoice, like the seeded ones
      const ob = s.docs.find(d => d.partnerId === p.id && d.opening != null)
      if (ob && opening) ob.opening = opening
      else if (ob && !opening) s.docs = s.docs.filter(d => d !== ob)
      else if (opening) s.docs.push({ id: 'ob' + p.id, kind: 'INV', no: 'OB/' + p.id, date: todayISO(), partnerId: p.id, salesmanId: p.salesmanId, godown: 'DMK', lines: [], opening, status: 'Invoiced', approvals: [] })
      return c.id ? name + ' updated' : name + ' added as a customer'
    }),
    saveSupplier: (sup) => run('Supplier saved', s => {
      const name = (sup.name || '').trim()
      if (!name) throw new Error('Display name is required')
      if (s.partners.some(p => p.type === 'S' && p.name.toLowerCase() === name.toLowerCase() && p.id !== sup.id)) throw new Error('A supplier called ' + name + ' already exists')
      if (sup.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sup.email)) throw new Error('Email address looks wrong')
      const town = [sup.billing?.city, sup.billing?.country].filter(Boolean).join(', ')
      if (sup.id) { Object.assign(s.partners.find(p => p.id === sup.id), { ...sup, name, town: town || s.partners.find(p => p.id === sup.id).town }); return name + ' updated' }
      s.partners.push({ ...sup, name, id: 's' + Date.now(), type: 'S', town, active: true })
      return name + ' added as a supplier'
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
      if (!supplierIds.length) throw new Error('Pick at least one supplier to ask for quotes')
      const no = nextNo(s, 'RFQ'), rid = 'rq' + Date.now()
      s.rfqs.unshift({ id: rid, no, date: todayISO(), prId: id, lines: pr.lines.map(l => ({ ...l })), supplierIds, dueBy, status: 'Open', note: pr.note || '', quotes: {} })
      pr.rfqId = rid
      return `${no} sent to ${supplierIds.length} supplier${supplierIds.length > 1 ? 's' : ''}`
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
      if (!r.supplierIds.length) throw new Error('Pick at least one supplier')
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
      if (!q) throw new Error('No quote from this supplier yet')
      const no = createPO(s, { supplierId, lines: r.lines.map(l => ({ itemId: l.itemId, qty: l.qty, inrRate: +q.rates[l.itemId] })) })
      Object.assign(r, { status: 'Awarded', awardedTo: supplierId, poNo: no })
      const pr = s.purchaseRequests.find(x => x.id === r.prId); if (pr) { pr.status = 'Ordered'; pr.poNo = no }
      return `${r.no} awarded to ${s.partners.find(p => p.id === supplierId)?.name} — draft purchase order ${no}`
    }),
    setCompany: (patch) => run('Settings', s => { Object.assign(s.company, patch); return 'Settings saved' }),
  }
}
