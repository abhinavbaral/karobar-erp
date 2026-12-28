// Sales order approval route — the owner sets the steps in Settings.
// Each order keeps a copy of the route it started on, so editing the route never moves orders already on their way.
import { USERS } from './seed.js'

export const STEP_KINDS = { review: 'Approve', pack: 'Pack & make challan', bill: 'Raise invoice' }
export const ROUTE_ROLES = ['Supervisor', 'Owner', 'Store', 'Billing', 'Accountant']

export const DEFAULT_ROUTE = [
  { id: 'r1', kind: 'review', role: 'Supervisor', userId: '', editQty: true, when: 'always' },
  { id: 'r2', kind: 'review', role: 'Owner', userId: '', editQty: true, when: 'always' },
  { id: 'r3', kind: 'pack', role: 'Store', userId: '', editQty: true, when: 'always' },
  { id: 'r4', kind: 'review', role: 'Owner', userId: '', editQty: false, when: 'always' },
  { id: 'r5', kind: 'bill', role: 'Billing', userId: '', editQty: false, when: 'always' },
]

export const orderRoute = s => s.orderRoute || DEFAULT_ROUTE
export const routeOf = (s, d) => d.route || orderRoute(s)
export const curStep = (s, d) => (d.kind === 'SO' && d.step != null ? routeOf(s, d)[d.step] : null)
export const personName = id => USERS.find(u => u.id === id)?.name || ''

export const stepStatus = st => st.kind === 'pack' ? 'To Pick' : st.kind === 'bill' ? 'To Bill' : 'Pending ' + st.role
export const stepTitle = st => (st.userId ? personName(st.userId) : st.role) + (st.kind === 'pack' ? ' packs' : st.kind === 'bill' ? ' invoices' : ' approves')
export const actLabel = st => st.kind === 'review' ? (st.role === 'Owner' ? 'Approve as owner' : 'Approve') : STEP_KINDS[st.kind]

// the owner can act on any step; others only on their role's step (and only theirs if a person is named)
// the supervisor has the owner's rights on approval steps, except on an order he sent to the owner
export const canActStep = (user, st, d) => !!st && (user.role === 'Owner' || (user.role === st.role && (!st.userId || st.userId === user.id))
  || (user.role === 'Supervisor' && st.kind === 'review' && st.role === 'Owner' && !(d && d.askOwner)))
// where a supervisor's approval sends the order: the next step that isn't an owner approval (store packs / billing invoices)
export function sendTarget(s, d) {
  const R = routeOf(s, d); let j = d.step + 1
  while (j < R.length && R[j].kind === 'review' && R[j].role === 'Owner') j++
  return j < R.length ? j : null
}

// statuses to filter orders by: the route's, any older ones still on open orders, then the end states
export function orderStatuses(s) {
  const out = []
  const add = x => { if (!out.includes(x)) out.push(x) }
  orderRoute(s).forEach(st => add(stepStatus(st)))
  s.docs.filter(d => d.kind === 'SO' && d.step != null).forEach(d => add(d.status))
  add('Invoiced')
  return out
}
export const isOpenOrder = d => d.kind === 'SO' && !['Invoiced', 'Rejected', 'Converted'].includes(d.status)

export function routeError(route) {
  if (!route.length) return 'Add at least the pack and invoice steps'
  const packs = route.filter(x => x.kind === 'pack'), bills = route.filter(x => x.kind === 'bill')
  if (packs.length !== 1) return 'The route needs exactly one pack step (that is where the challan is made and stock leaves the godown)'
  if (bills.length !== 1) return 'The route needs exactly one invoice step'
  if (route[route.length - 1].kind !== 'bill') return 'Invoicing has to be the last step'
  for (const st of route) {
    if (!ROUTE_ROLES.includes(st.role)) return 'Choose who each step goes to'
    if (st.userId && USERS.find(u => u.id === st.userId)?.role !== st.role) return `${personName(st.userId)} is not a ${st.role}`
    if (st.kind === 'pack' && !['Store', 'Owner'].includes(st.role)) return 'Packing goes to the store (or the owner)'
    if (st.kind === 'bill' && !['Billing', 'Owner', 'Accountant'].includes(st.role)) return 'Invoicing goes to billing, accounts or the owner'
  }
  return ''
}

// who typed the order in: the salesman on it, else whoever saved it
export const enteredBy = (s, d) => USERS.find(u => u.id === d.salesmanId)?.name || d.by || 'unknown'

export const fmtQty = n => Number(n).toLocaleString('en-IN')
export const changeNote = c => `${c.code}: qty ${fmtQty(c.from)} → ${fmtQty(c.to)} by ${c.by} (${c.role}) · ${fmtQty(c.from)} was ${c.fromBy ? 'set by ' + c.fromBy : 'entered by ' + c.enteredBy}`

// put an older order on the route: the first step that matches its status
export function placeOnRoute(d, route) {
  if (d.kind !== 'SO' || d.route) return d
  const r = structuredClone(route)
  const i = r.findIndex(st => stepStatus(st) === d.status)
  return { ...d, route: r, step: ['Invoiced', 'Rejected', 'Converted'].includes(d.status) ? null : i >= 0 ? i : 0, changes: d.changes || [] }
}
