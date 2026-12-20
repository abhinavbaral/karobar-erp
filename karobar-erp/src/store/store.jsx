import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { makeSeed, USERS, seedSalesmen } from './seed.js'
import { needsOwner, landed, totalStock, users } from './calc.js'
import { todayISO, nowHM } from '../lib/format.js'

const KEY = 'karobar-erp-v1'
const Ctx = createContext(null)

function load() {
  try { const raw = localStorage.getItem(KEY); if (raw) { const st = JSON.parse(raw); if (!st.salesmen) st.salesmen = seedSalesmen(); return st } } catch { /* storage blocked */ }
  return makeSeed()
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
  const replaceState = (next, msg) => { next.log = [{ at: todayISO() + ' ' + nowHM(), who: user.name + ' (' + user.role + ')', text: msg }, ...(next.log || [])]; ref.current = next; setState(next); setToast({ ok: true, text: msg }) }
  const value = { state, user, setUserId, actions, toast, replaceState, reset: () => { setState(makeSeed()); setToast({ ok: true, text: 'Demo data reset' }) } }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useStore = () => useContext(Ctx)

const nextNo = (s, k) => k + '-' + String(s.seq[k]++).padStart(4, '0')

function makeActions(run, user) {
  const stamp = (doc, step, action, note) => doc.approvals.push({ step, by: user.name, at: todayISO() + ' ' + nowHM(), action, note })
  return {
    saveDoc: (doc) => run('Saved', s => {
      if (!doc.partnerId) throw new Error('Pick a customer first')
      if (!doc.lines.length) throw new Error('Add at least one item')
      if (doc.id) { const i = s.docs.findIndex(d => d.id === doc.id); s.docs[i] = doc; return 'Updated ' + doc.no }
      const no = nextNo(s, doc.kind), sm = s.salesmen?.find(m => m.id === doc.salesmanId)
      const d = { ...doc, id: doc.kind.toLowerCase() + Date.now(), no, date: todayISO(), status: doc.kind === 'QT' ? 'Open' : 'Pending Supervisor', approvals: [] }
      // salesman set to skip "approval before Tally": order goes straight to the store, unless it breaks a limit
      if (d.kind === 'SO' && sm && sm.approvalBeforeTally === false) {
        const why = needsOwner(s, d)
        if (why.length) { d.status = 'Pending Owner'; d.note = why.join('; ') }
        else { d.status = 'To Pick'; d.approvals.push({ step: 'Supervisor', by: 'Auto (no approval needed for ' + sm.name + ')', at: todayISO() + ' ' + nowHM(), action: 'Approved' }) }
      }
      s.docs.push(d)
      return (doc.kind === 'QT' ? 'Quotation ' : 'Sales order ') + no + ' created' + (d.status === 'To Pick' ? ' and sent straight to store' : '')
    }),
    quoteToOrder: (id) => run('Converted', s => {
      const q = s.docs.find(d => d.id === id); q.status = 'Converted'
      const no = nextNo(s, 'SO')
      s.docs.push({ ...structuredClone(q), id: 'so' + Date.now(), kind: 'SO', no, date: todayISO(), status: 'Pending Supervisor', baseId: q.id, approvals: [] })
      return `${q.no} copied to ${no}`
    }),
    approve: (id) => run('Approved', s => {
      const d = s.docs.find(x => x.id === id), r = user.role
      if (d.status === 'Pending Supervisor' && ['Supervisor', 'Owner'].includes(r)) {
        stamp(d, 'Supervisor', 'Approved')
        const why = needsOwner(s, d)
        if (why.length && r !== 'Owner') { d.status = 'Pending Owner'; d.note = why.join('; '); return d.no + ' sent to owner — ' + why[0] }
        d.status = 'To Pick'; return d.no + ' approved, sent to store'
      }
      if (d.status === 'Pending Owner' && r === 'Owner') { stamp(d, 'Owner', 'Approved', d.note); d.status = 'To Pick'; return d.no + ' approved by owner' }
      if (d.status === 'To Pick' && ['Store', 'Owner'].includes(r)) {
        const short = d.lines.filter(l => (s.items.find(i => i.id === l.itemId).stock[d.godown] || 0) < l.qty)
        if (short.length) throw new Error(`Not enough stock in ${d.godown} for ${short.map(l => s.items.find(i => i.id === l.itemId).code).join(', ')}`)
        stamp(d, 'Store', 'Picked'); d.status = 'To Bill'; return d.no + ' picked & packed'
      }
      if (d.status === 'To Bill' && ['Billing', 'Owner'].includes(r)) {
        stamp(d, 'Billing', 'Invoiced')
        const no = nextNo(s, 'INV')
        s.docs.push({ ...structuredClone(d), id: 'inv' + Date.now(), kind: 'INV', no, date: todayISO(), status: 'Invoiced', baseId: d.id, approvals: [] })
        d.lines.forEach(l => { const it = s.items.find(i => i.id === l.itemId); it.stock[d.godown] -= l.qty; s.moves.push({ date: todayISO(), itemId: it.id, godown: d.godown, qty: -l.qty, ref: no }) })
        d.status = 'Invoiced'; return `${no} raised from ${d.no}; stock issued`
      }
      throw new Error(`${r} can't act on an order that is "${d.status}"`)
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
    updateImport: (id, patch, msg) => run('Import updated', s => { const i = s.imports.find(x => x.id === id); Object.assign(i, patch); return msg }),
    updateLC: (id, patch) => run('LC updated', s => { const i = s.imports.find(x => x.id === id); Object.assign(i.lc, patch); return 'LC updated on ' + i.no }),
    newImport: (imp) => run('Import created', s => {
      if (!imp.lines.length) throw new Error('Add items to the import order')
      const no = 'IMP-' + String(s.seq.IMP++).padStart(3, '0')
      s.imports.unshift({ ...imp, id: 'im' + Date.now(), no, date: todayISO(), stage: 'PO sent', expenses: [], lc: { no: '', bank: '', amountInr: imp.lines.reduce((a, l) => a + l.qty * l.inrRate, 0), opened: '', expiry: '', margin: 20, status: 'Not applied', loanNo: '', loanAmt: 0, interest: 10.5 } })
      return no + ' purchase order sent'
    }),
    receiveImport: (id) => run('Received', s => {
      const imp = s.imports.find(x => x.id === id)
      if (imp.stage !== 'Cleared') throw new Error('Clear customs before receiving into godown')
      const L = landed(s, imp)
      L.rows.forEach(r => {
        const it = s.items.find(i => i.id === r.itemId), have = totalStock(it)
        it.cost = Math.round((have * it.cost + r.qty * r.unit) / (have + r.qty)) // weighted average
        it.stock[imp.godown] = (it.stock[imp.godown] || 0) + r.qty
        s.moves.push({ date: todayISO(), itemId: it.id, godown: imp.godown, qty: r.qty, ref: 'GRN ' + imp.no })
      })
      imp.stage = 'Received'; imp.receivedOn = todayISO()
      return `${imp.no} received into ${imp.godown}; costs re-averaged`
    }),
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
      const rec = { ...m, name, code, phone, territory: m.territory.trim() }
      const id = m.id || 'sm' + Date.now()
      if (m.id) Object.assign(s.salesmen.find(x => x.id === m.id), rec); else s.salesmen.push({ ...rec, id })
      s.partners.forEach(p => {
        if (customerIds.includes(p.id)) p.salesmanId = id
        else if (p.salesmanId === id) p.salesmanId = ''
      })
      return `${m.id ? 'Updated' : 'Added'} ${name} (${code}) with ${customerIds.length} customer${customerIds.length === 1 ? '' : 's'}`
    }),
    setCompany: (patch) => run('Settings', s => { Object.assign(s.company, patch); return 'Settings saved' }),
  }
}
