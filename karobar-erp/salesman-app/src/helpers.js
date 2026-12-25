// Salesman-side helpers built on the shared store (../../src). Nothing here changes data.
import { Linking } from 'react-native'
import { godownList, mainGodown } from '../../src/store/stock.js'
import { curStep } from '../../src/store/route.js'
import { latLngOf, gmapsPlace, gmapsRoute } from '../../src/lib/geo.js'

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const OUTCOMES = ['Order taken', 'Collected payment', 'No order — stock full', 'Shop closed', 'Complaint / return']

// same as the web order form: Birtamode side shops are supplied from the Birtamode godown
export function withCustomer(st, d, pid) {
  const c = pid && st.partners.find(p => p.id === pid)
  if (!c) return { ...d, partnerId: pid || '' }
  return { ...d, partnerId: pid, salesmanId: d.salesmanId || c.salesmanId, godown: ['Birtamode', 'Kakarbhitta', 'Bhadrapur'].includes(c.town) && godownList(st).some(g => g.id === 'BTM') ? 'BTM' : mainGodown(st).id }
}
export const blankOrder = (st, user) => ({ kind: 'SO', partnerId: '', salesmanId: user.id, godown: mainGodown(st).id, lines: [], note: '' })

// an order still waiting for someone to approve it (the salesman doesn't see these in a shop's history)
export const waitingApproval = (st, d) => d.kind === 'SO' && curStep(st, d)?.kind === 'review'

export function statusTone(status) {
  if (status === 'Invoiced') return 'ok'
  if (status === 'Rejected') return 'alert'
  if (String(status).startsWith('Pending')) return 'warn'
  return 'info'
}

export const todaysRoute = (st, user) => {
  const dow = DAYS[new Date().getDay()], routes = st.routes.filter(r => r.salesmanId === user.id)
  const route = routes.find(r => r.days.includes(dow)) || routes[0]
  return { route, scheduled: !!route && route.days.includes(dow) }
}

export const open = url => Linking.openURL(url).catch(() => {})
export const mapTo = (st, p) => { const ll = latLngOf(st, p); ll && open(gmapsPlace(ll, p.name)) }
export const mapRoute = (st, ids) => { const pts = ids.map(id => latLngOf(st, st.partners.find(x => x.id === id))).filter(Boolean); pts.length && open(gmapsRoute(pts)) }

export function phoneDigits(p) {
  const raw = String(p.phone || '').trim(), d = raw.replace(/\D/g, '')
  if (!d) return ''
  if (raw.startsWith('+') || d.startsWith('977')) return d
  return '977' + d.replace(/^0+/, '')
}
export const call = p => p.phone && open('tel:' + p.phone)
export const whatsapp = p => { const n = phoneDigits(p); n && open('https://wa.me/' + n) }
