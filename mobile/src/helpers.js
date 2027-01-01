// Salesman-side helpers built on the shared store (../../src). Nothing here changes data.
import { Linking } from 'react-native'
import { godownList, mainGodown } from '../../shared/store/stock.js'
import { curStep } from '../../shared/store/route.js'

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

export function phoneDigits(p) {
  const raw = String(p.phone || '').trim(), d = raw.replace(/\D/g, '')
  if (!d) return ''
  if (raw.startsWith('+') || d.startsWith('977')) return d
  return '977' + d.replace(/^0+/, '')
}
export const call = p => p.phone && open('tel:' + p.phone)
export const whatsapp = p => { const n = phoneDigits(p); n && open('https://wa.me/' + n) }

// an order the salesman can send the shop on WhatsApp, so both sides have the same list
export function orderText(st, d, I, totals) {
  const c = st.partners.find(p => p.id === d.partnerId)
  const lines = d.lines.map((l, i) => { const it = I[l.itemId]; return `${i + 1}. ${it?.code || ''} ${it?.name || ''} × ${l.qty}${+l.price ? ` @ Rs ${(+l.price).toLocaleString('en-IN')}` : ''}${l.disc ? ` − ${l.disc}%` : ''}` })
  return `${st.company.name}\nOrder ${d.no} for ${c?.name || ''}\n${lines.join('\n')}\nTotal with VAT: Rs ${Math.round(totals.total).toLocaleString('en-IN')}\nPrices and stock are confirmed on the invoice. Thank you.`
}

// the parts of a shop's last order or invoice, to take the same again (newest first)
export function lastOrderLines(st, pid) {
  const d = st.docs.filter(x => x.partnerId === pid && ['SO', 'INV'].includes(x.kind) && x.opening == null && x.lines.length && x.status !== 'Rejected')
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.no).localeCompare(String(a.no)))[0]
  return d ? { from: d, lines: d.lines.map(l => ({ itemId: l.itemId, qty: l.qty, price: l.price, disc: l.disc || 0, ...(l.vat != null ? { vat: l.vat } : {}) })) } : null
}
