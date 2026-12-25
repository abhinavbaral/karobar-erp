import { useEffect, useMemo, useState } from 'react'
import { SALESMAN_APP } from '../lib/app.js'
import { openReq, STOCK_DECIDERS } from '../store/store.jsx'
import { StockReqCard } from './StockFlow.jsx'
import { DateInput } from '../components/DateInput.jsx'
import { useStore } from '../store/store.jsx'
import { docTotals, lineNet, needsOwner, customerBalance, partnerMap, itemMap, SO_FLOW, userName, visibleCustomers, aging } from '../store/calc.js'
import { rs, rs2, fmtDate, sum, todayISO, addDays, daysBetween } from '../lib/format.js'
import { Btn, Badge, Drawer, Field, Search, Steps, Empty } from '../components/ui.jsx'
import { godownList, mainGodown, godownName, unitOf } from '../store/stock.js'
import { routeOf, curStep, canActStep, actLabel, stepTitle, orderStatuses, changeNote, enteredBy, fmtQty } from '../store/route.js'
import { totalStock, lastSoldTo } from '../store/calc.js'
import { takeIntent, peekIntent, takeAndKeep, takeOrderFor, takeIntentPrefix } from '../lib/intent.js'
import Customers from './Customers.jsx'

const TABS = [['QT', 'Quotation / Estimate'], ['SO', 'Sales order'], ['DC', 'Sales challan'], ['INV', 'Sales invoice'], ['SR', 'Sales return']]
const NAME = { QT: 'quotation', SO: 'sales order', DC: 'sales challan', INV: 'sales invoice', SR: 'sales return' }
const INTENTS = ['pending-owner', 'to-bill', 'to-pick', 'new-so', 'new-qt', 'new-inv', 'new-sr']
const STATUS_TONE = { 'Not invoiced': 'warn', Credited: 'info', Expired: 'mute' }
const HEAD = {
  QT: ['Quotations', 'Estimates you give customers before they order. Convert one to a sales order when they say yes.'],
  SO: ['Sales Orders', 'Order → supervisor / owner approval → store packs and makes the challan → billing invoices.'],
  DC: ['Sales Challans', 'Made when the store packs an order. Each one waits here until billing raises the invoice.'],
  INV: ['Sales Invoices', 'Invoices raised from challans, plus direct counter sales.'],
  SR: ['Sales Returns', 'Goods coming back against an invoice. Each return is a credit note on the customer.'],
}
// pick a customer on a new document: also set salesman and the nearer godown
function withCustomer(s, d, pid) {
  const c = pid && s.partners.find(p => p.id === pid)
  if (!c) return { ...d, partnerId: pid || '' }
  return { ...d, partnerId: pid, salesmanId: d.salesmanId || c.salesmanId, godown: ['Birtamode', 'Kakarbhitta', 'Bhadrapur'].includes(c.town) && godownList(s).some(g => g.id === 'BTM') ? 'BTM' : mainGodown(s).id }
}

// what the customer has bought, owes and paid — shown while taking an order
function CustomerHistory({ cust }) {
  const { state: s, user } = useStore()
  const v = s.company.vat, I = itemMap(s)
  // salesmen see only orders that have been approved or acted on, not ones still waiting for approval
  const waiting = d => d.kind === 'SO' && curStep(s, d)?.kind === 'review'
  const docs = s.docs.filter(d => d.partnerId === cust.id && d.opening == null && ['SO', 'INV', 'SR'].includes(d.kind) && !(user.role === 'Salesman' && waiting(d))).sort((a, b) => b.date.localeCompare(a.date))
  const ag = aging(s, cust.id), old = ag['61-90'] + ag['90+']
  const lastPay = s.payments.filter(p => p.kind === 'in' && p.partnerId === cust.id).sort((a, b) => b.date.localeCompare(a.date))[0]
  const lastVisit = s.visits.filter(x => x.partnerId === cust.id && x.out).sort((a, b) => (b.date + b.in).localeCompare(a.date + a.in))[0]
  const bought = []; docs.filter(d => d.kind === 'INV').forEach(d => d.lines.forEach(l => { if (!bought.some(b => b.itemId === l.itemId)) bought.push({ ...l, date: d.date }) }))
  const inv90 = sum(docs.filter(d => d.kind === 'INV' && daysBetween(d.date, todayISO()) <= 90), d => docTotals(d, v).total)
  return <details className="custhist" open>
    <summary>History · {cust.name}</summary>
    <div className="hstats">
      <span>Bought (90 days) <b>{rs(inv90)}</b></span>
      <span>Over 60 days due <b className={old ? 'red' : ''}>{rs(old)}</b></span>
      <span>Last payment <b>{lastPay ? rs(lastPay.amount) + ' · ' + fmtDate(lastPay.date) : 'none'}</b></span>
      <span>Last visit <b>{lastVisit ? fmtDate(lastVisit.date) + ' · ' + lastVisit.outcome : 'none'}</b></span>
    </div>
    <div className="hcols">
      <div><p className="lab">Recent documents</p>
        <ul className="hlist">{docs.slice(0, 6).map(d => <li key={d.id}><b>{d.no}</b> <span className="muted">{fmtDate(d.date)}</span> <span>{rs(docTotals(d, v).total)}</span> <Badge tone={d.kind === 'SR' ? 'warn' : d.status === 'Rejected' ? 'alert' : 'mute'}>{d.kind === 'INV' ? 'Invoice' : d.kind === 'SR' ? 'Return' : d.status}</Badge></li>)}
          {!docs.length && <li className="muted">No orders or invoices yet.</li>}</ul></div>
      <div><p className="lab">Last bought</p>
        <ul className="hlist">{bought.slice(0, 6).map(b => <li key={b.itemId}><b>{I[b.itemId]?.code}</b> <span>{b.qty} × {rs(b.price)}{b.disc ? ' −' + b.disc + '%' : ''}</span> <span className="muted">{fmtDate(b.date)}</span></li>)}
          {!bought.length && <li className="muted">Nothing invoiced yet.</li>}</ul></div>
    </div>
  </details>
}

const canInvoice = r => ['Owner', 'Billing'].includes(r)
// a tapped phone notification leaves the order to open here
const peekPushOpen = () => { try { return sessionStorage.getItem('karobar-open') } catch { return null } }
const takePushOpen = () => { const id = peekPushOpen(); try { sessionStorage.removeItem('karobar-open') } catch { /* ignore */ } return id }

// Sales module shell — same layout as Purchase: Customers · Quotes · Sales Orders · Challans · Invoices · Returns
const MENU = [['customers', 'Customers'], ...TABS.map(([k, l]) => [k, { QT: 'Quotations', SO: 'Sales Orders', DC: 'Sales Challans', INV: 'Sales Invoices', SR: 'Sales Returns' }[k]])]
const KEY = 'karobar-erp-v1:sales-view'
const CUST_ROLES = ['Owner', 'Supervisor', 'Salesman', 'Billing', 'Accountant']

export default function Sales({ go, start }) {
  const { user } = useStore()
  const menu = MENU.filter(([id]) => id !== 'customers' || CUST_ROLES.includes(user.role))
  const [view, setView] = useState(() => {
    if (start === 'customers' || takeAndKeep('customers') || takeAndKeep('new-customer')) return 'customers'
    const p = peekIntent()
    const byIntent = { 'new-qt': 'QT', 'new-inv': 'INV', 'new-sr': 'SR', 'pending-owner': 'SO', 'to-bill': 'SO', 'to-pick': 'SO', 'new-so': 'SO' }[p]
    if (byIntent) return byIntent
    if ((typeof p === 'string' && p.startsWith('open:')) || peekPushOpen()) return 'SO' // opened from a notification
    let saved = null; try { saved = localStorage.getItem(KEY) } catch { /* ignore */ }
    if (saved && menu.some(([id]) => id === saved)) return saved
    return user.role === 'Billing' ? 'DC' : 'SO'
  })
  useEffect(() => { try { localStorage.setItem(KEY, view) } catch { /* ignore */ } }, [view])
  // salesman phone app: the Orders tab is just his sales orders, the Customers tab just his customers
  if (SALESMAN_APP) return start === 'customers' ? <Customers go={go} key={'c' + user.id} /> : <SalesDocs tab="SO" setTab={() => {}} key={'d' + user.id} />
  return <>
    <nav className="subnav" aria-label="Sales">
      {menu.map(([id, l]) => <button key={id} type="button" className={view === id ? 'on' : ''} onClick={() => setView(id)}>{l}</button>)}
    </nav>
    {view === 'customers' ? <Customers go={go} key={'c' + user.id} /> : <SalesDocs tab={view} setTab={setView} key={'d' + user.id} />}
  </>
}

function SalesDocs({ tab, setTab }) {
  const { state: s, user, actions } = useStore()
  const [init] = useState(() => INTENTS.find(k => takeIntent(k)) || null)
  const def = { Store: 'To Pick', Billing: 'To Bill', Supervisor: 'Pending Supervisor' }[user.role] || 'all'
  const blank = kind => ({ kind, partnerId: '', salesmanId: user.role === 'Salesman' ? user.id : '', godown: mainGodown(s).id, lines: [], note: '', ...(kind === 'QT' ? { validTill: addDays(todayISO(), 15) } : {}) })
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState({ 'pending-owner': 'Pending Owner', 'to-bill': 'To Bill', 'to-pick': 'To Pick' }[init] || def)
  const [edit, setEdit] = useState(() => init === 'new-so' ? withCustomer(s, blank('SO'), takeOrderFor()) : init === 'new-qt' ? blank('QT') : init === 'new-inv' && canInvoice(user.role) ? blank('INV') : null)
  const [view, setView] = useState(() => takeIntentPrefix('open:') || takePushOpen()), [ret, setRet] = useState(init === 'new-sr' ? {} : null), [openList, setOpenList] = useState(false)
  const P = partnerMap(s), v = s.company.vat, month = todayISO().slice(0, 7), today = todayISO()
  const mine = d => user.role !== 'Salesman' || d.salesmanId === user.id
  const qtStatus = d => d.status === 'Open' && d.validTill && d.validTill < today ? 'Expired' : d.status

  const docs = useMemo(() => s.docs.filter(d => d.kind === tab && mine(d) && d.opening == null)
    .filter(d => tab !== 'SO' || filter === 'all' || d.status === filter)
    .filter(d => !q || (d.no + ' ' + P[d.partnerId]?.name).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no)), [s, tab, filter, q, user])
  const counts = st => s.docs.filter(d => d.kind === 'SO' && d.status === st && mine(d)).length
  const of = k => s.docs.filter(d => d.kind === k && mine(d) && d.opening == null)
  const openQt = of('QT').filter(d => qtStatus(d) === 'Open'), openSo = of('SO').filter(d => !['Invoiced', 'Rejected'].includes(d.status)), toInvoice = of('DC').filter(d => d.status === 'Not invoiced')
  const tiles = [
    ['QT', 'Open quotations', openQt.length, rs(sum(openQt, d => docTotals(d, v).total))],
    ['SO', 'Open orders', openSo.length, rs(sum(openSo, d => docTotals(d, v).total))],
    ['DC', 'Challans to invoice', toInvoice.length, rs(sum(toInvoice, d => docTotals(d, v).total))],
    ['INV', 'Invoiced this month', of('INV').filter(d => d.date.startsWith(month)).length, rs(sum(of('INV').filter(d => d.date.startsWith(month)), d => docTotals(d, v).total))],
    ['SR', 'Returns this month', of('SR').filter(d => d.date.startsWith(month)).length, rs(sum(of('SR').filter(d => d.date.startsWith(month)), d => docTotals(d, v).total))],
  ]
  const canCreate = ['Owner', 'Supervisor', 'Salesman', 'Billing'].includes(user.role)

  return <div className="page">
    <div className="ph">
      <div><h1>{HEAD[tab][0]}</h1></div>
      <div className="row">
        {tab === 'QT' && canCreate && <Btn kind="primary" onClick={() => setEdit(blank('QT'))}>New quotation</Btn>}
        {tab === 'SO' && canCreate && <Btn kind="primary" onClick={() => setEdit(blank('SO'))}>New sales order</Btn>}
        {tab === 'INV' && canInvoice(user.role) && <Btn kind="primary" onClick={() => setEdit(blank('INV'))}>New sales invoice</Btn>}
        {tab === 'SR' && ['Owner', 'Supervisor', 'Store'].includes(user.role) && <Btn kind="primary" onClick={() => setRet({})}>New sales return</Btn>}
      </div>
    </div>

    <div className="stats">{tiles.filter(([k]) => !SALESMAN_APP || k === 'SO').map(([k, l, n, val]) => <button key={k} className={'stat click' + (tab === k ? ' sel' : '')} onClick={() => { setTab(k); setQ(''); if (k === 'SO') setOpenList(true) }} title={k === 'SO' ? 'Show the open orders with amounts' : undefined}><span className="lab">{l}</span><b>{n}</b><small>{val}</small></button>)}</div>

    {tab === 'SO' && <div className="chips">{['all', ...orderStatuses(s), 'Rejected'].map(st => <button key={st} className={filter === st ? 'on' : ''} onClick={() => setFilter(st)}>{st === 'all' ? 'All' : st}{st !== 'all' && st !== 'Invoiced' && <i>{counts(st)}</i>}</button>)}</div>}
    <Search value={q} onChange={setQ} placeholder={`Filter ${NAME[tab]}s by number or customer`} />

    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>{tab === 'DC' ? 'Vehicle' : tab === 'SR' ? 'Against' : tab === 'QT' ? 'Valid till' : 'Salesman'}</th><th className="r">Amount</th><th>Status</th><th></th></tr></thead>
      <tbody>{docs.slice(0, 80).map(d => <tr key={d.id} onClick={() => setView(d.id)} className="click">
        <td><b>{d.no}</b></td><td>{fmtDate(d.date)}</td><td>{P[d.partnerId]?.name}<br /><small className="muted">{P[d.partnerId]?.town}</small></td>
        <td>{tab === 'DC' ? d.vehicle || '—' : tab === 'SR' ? s.docs.find(x => x.id === d.baseId)?.no : tab === 'QT' ? fmtDate(d.validTill) : userName(s, d.salesmanId) || '—'}</td>
        <td className="r">{rs(docTotals(d, v).total)}</td>
        <td><Badge tone={STATUS_TONE[tab === 'QT' ? qtStatus(d) : d.status]}>{tab === 'QT' ? qtStatus(d) : tab === 'INV' && d.direct ? 'Direct' : d.status}</Badge>{tab === 'SO' && d.changes?.length > 0 && <> <Badge tone="warn">Qty changed</Badge></>}</td>
        <td className="r">{tab === 'SO' && (() => { const st = curStep(s, d), q = st?.kind === 'pack' && openReq(s, d.id)
            if (q) return <Badge tone="warn">{q.status === 'Pending Owner' ? 'Stock out with owner' : 'Stock out with supervisor'}</Badge>
            if (!canActStep(user, st)) return null
            return st.kind === 'review' ? <Btn kind="primary" className="sm" onClick={e => { e.stopPropagation(); actions.approve(d.id) }}>{actLabel(st)}</Btn>
              : <Btn kind="primary" className="sm" onClick={e => { e.stopPropagation(); setView(d.id) }}>{st.kind === 'pack' ? 'Pack…' : 'Invoice…'}</Btn> })()}
          {tab === 'DC' && d.status === 'Not invoiced' && canInvoice(user.role) && <Btn kind="primary" className="sm" onClick={e => { e.stopPropagation(); actions.invoiceChallan(d.id) }}>Raise invoice</Btn>}</td>
      </tr>)}</tbody>
    </table></div>
    {!docs.length && <Empty>No {NAME[tab]}s {q ? 'match' : user.role === 'Salesman' ? 'for your customers' : 'here'}.</Empty>}
    {docs.length > 80 && <p className="muted small">Showing latest 80 of {docs.length}.</p>}

    {edit && <DocEditor doc={edit} onClose={() => setEdit(null)} />}
    {openList && <OpenOrders orders={openSo} onClose={() => setOpenList(false)} onOpen={id => { setOpenList(false); setView(id) }} />}
    {view && <DocView id={view} onClose={() => setView(null)} onEdit={d => { setView(null); setEdit(d) }} onReturn={invId => { setView(null); setRet({ invoiceId: invId }) }} />}
    {ret && <ReturnForm preset={ret.invoiceId} onClose={() => setRet(null)} />}
  </div>
}

function DocEditor({ doc: init, onClose }) {
  const { state: s, user, actions } = useStore()
  const [doc, setDoc] = useState(structuredClone(init)), [q, setQ] = useState('')
  const I = itemMap(s), v = s.company.vat
  const customers = visibleCustomers(s, user)
  const cust = s.partners.find(p => p.id === doc.partnerId)
  const bal = cust ? customerBalance(s, cust.id) : 0
  const t = docTotals(doc, v), warn = doc.partnerId && doc.lines.length ? needsOwner(s, doc) : []
  const set = p => setDoc(d => ({ ...d, ...p }))
  const setLine = (i, p) => setDoc(d => ({ ...d, lines: d.lines.map((l, j) => j === i ? { ...l, ...p } : l) }))
  const found = q.length > 1 ? s.items.filter(i => (i.code + ' ' + i.name + ' ' + i.brand + ' ' + i.fits).toLowerCase().includes(q.toLowerCase())).slice(0, 8) : []
  const add = it => { if (!doc.lines.some(l => l.itemId === it.id)) set({ lines: [...doc.lines, { itemId: it.id, qty: 1, price: it.price, disc: 0, ...(it.vatRate != null ? { vat: +it.vatRate / 100 } : {}) }] }); setQ('') }
  const verb = { QT: 'Save quotation', SO: 'Submit for approval', INV: 'Raise invoice' }[doc.kind]

  return <Drawer wide title={(doc.id ? 'Edit ' : 'New ') + NAME[doc.kind]} sub={doc.kind === 'INV' ? 'Direct invoice — stock leaves the godown now, no order or challan' : doc.no} onClose={onClose}
    foot={<><span className="tot">Total incl. VAT <b>{rs2(t.total)}</b></span><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveDoc(doc) && onClose()}>{verb}</Btn></>}>
    <div className="form2">
      <Field label="Customer">
        <select value={doc.partnerId} onChange={e => setDoc(d => withCustomer(s, d, e.target.value))}>
          <option value="">Choose…</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name} — {c.town}</option>)}
        </select>
      </Field>
      <Field label={doc.kind === 'QT' ? 'Supply from' : 'Dispatch from'}><select value={doc.godown} onChange={e => set({ godown: e.target.value })}>{godownList(s).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      {doc.kind === 'QT' && <Field label="Valid till"><DateInput value={doc.validTill || ''} onChange={e => set({ validTill: e.target.value })} /></Field>}
    </div>
    {cust && !cust.creditLimit && <div className="credit"><span>Balance <b>{rs(bal)}</b></span><span className="muted">No credit limit set for this customer</span></div>}
    {cust && cust.creditLimit > 0 && <div className="credit">
      <span>Balance <b>{rs(bal)}</b></span><span>Limit <b>{rs(cust.creditLimit)}</b></span>
      <span>Available <b className={cust.creditLimit - bal - t.total < 0 ? 'red' : ''}>{rs(cust.creditLimit - bal - t.total)}</b></span>
      <span className="meter"><i style={{ width: Math.min(100, (bal + t.total) / cust.creditLimit * 100) + '%' }} className={bal + t.total > cust.creditLimit ? 'over' : ''} /></span>
    </div>}

    {cust && <CustomerHistory cust={cust} />}
    <div className="picker">
      <Search value={q} onChange={setQ} placeholder="Add part: type part no., name, brand or vehicle (e.g. Bolero, Gabriel)" />
      {found.length > 0 && <ul className="hits inline">{found.map(i => <li key={i.id}><button onClick={() => add(i)}><b>{i.code}</b> {i.name} <small className="muted">{i.brand} · {i.fits} · {i.stock[doc.godown] || 0} in {doc.godown} · {rs(i.price)}</small></button></li>)}</ul>}
    </div>

    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part</th><th className="r">Stock</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Disc %</th><th className="r">Net</th><th></th></tr></thead>
      <tbody>{doc.lines.map((l, i) => { const it = I[l.itemId], st = it.stock[doc.godown] || 0; return <tr key={l.itemId}>
        <td><b>{it.code}</b><br /><small className="muted">{it.name} · {it.fits}</small></td>
        <td className={'r ' + (st < l.qty ? 'red' : '')}>{st}</td>
        <td className="r"><input type="number" min="1" value={l.qty} onChange={e => setLine(i, { qty: Math.max(1, +e.target.value) })} aria-label={it.code + ' quantity'} /></td>
        <td className="r"><input type="number" value={l.price} onChange={e => setLine(i, { price: +e.target.value })} aria-label={it.code + ' rate'} />{doc.partnerId && (() => { const ls = lastSoldTo(s, doc.partnerId, l.itemId); return ls && <><br /><small className="muted" title={`${ls.ref} · rate ${ls.list}, ${ls.disc}% off`}>last {rs(ls.net)} · {fmtDate(ls.date)}</small></> })()}</td>
        <td className="r"><input type="number" min="0" max="50" value={l.disc} onChange={e => setLine(i, { disc: +e.target.value })} aria-label={it.code + ' discount'} /></td>
        <td className="r">{rs(lineNet(l))}</td>
        <td><button className="x" aria-label="Remove line" onClick={() => set({ lines: doc.lines.filter((_, j) => j !== i) })}>×</button></td>
      </tr> })}</tbody>
    </table></div>
    {!doc.lines.length && <Empty>Search above to add parts.</Empty>}
    <div className="totals"><span>Gross {rs2(t.gross)}</span><span>Discount −{rs2(t.disc)}</span><span>Taxable {rs2(t.sub)}</span><span>VAT {rs2(t.tax)}</span></div>
    {warn.length > 0 && doc.kind === 'SO' && <div className="warn"><b>Will need owner approval:</b><ul>{warn.map(w => <li key={w}>{w}</li>)}</ul></div>}
    {warn.length > 0 && doc.kind === 'INV' && <div className="warn"><b>{user.role === 'Owner' ? 'You are overriding:' : 'Only the owner can invoice this directly:'}</b><ul>{warn.map(w => <li key={w}>{w}</li>)}</ul></div>}
    <Field label="Note"><input value={doc.note || ''} onChange={e => set({ note: e.target.value })} placeholder={doc.kind === 'QT' ? 'Terms, delivery time…' : 'Delivery instructions, promised date…'} /></Field>
  </Drawer>
}

function DocView({ id, onClose, onEdit, onReturn }) {
  const { state: s, user, actions } = useStore()
  const [reason, setReason] = useState(''), [veh, setVeh] = useState({ vehicle: '', driver: '' }), [qty, setQty] = useState({}), [send, setSend] = useState({ to: '', why: '' })
  const d = s.docs.find(x => x.id === id); if (!d) return null
  const I = itemMap(s), P = partnerMap(s), t = docTotals(d, s.company.vat), c = P[d.partnerId]
  const base = d.baseId && s.docs.find(x => x.id === d.baseId)
  const children = s.docs.filter(x => x.baseId === d.id)
  const label = { QT: 'Quotation / estimate', SO: 'Sales order', DC: 'Delivery challan', INV: 'Tax invoice', SR: 'Credit note (sales return)' }[d.kind]
  const returned = d.kind === 'INV' ? sum(s.docs.filter(x => x.kind === 'SR' && x.baseId === d.id).flatMap(x => x.lines), l => l.qty) : 0
  const showPrices = d.kind !== 'DC'
  // sales order route
  const R = d.kind === 'SO' ? routeOf(s, d) : [], st = curStep(s, d), sreq = d.kind === 'SO' && st?.kind === 'pack' && openReq(s, d.id), mayAct = canActStep(user, st), editing = mayAct && st.editQty && !sreq
  const packed = children.some(x => x.kind === 'DC'), packAt = R.findIndex(x => x.kind === 'pack')
  const showStock = d.kind === 'SO' && st && st.kind !== 'bill'
  const edited = Object.entries(qty).filter(([k, v]) => v !== '' && +v !== d.lines.find(l => l.itemId === k)?.qty)
  const flags = d.kind === 'SO' && st && st.role === 'Owner' ? needsOwner(s, d) : []
  const stepLabels = [...R.map((x, i) => (R.filter(y => stepTitle(y) === stepTitle(x)).length > 1 ? stepTitle(x) + (i > packAt ? ' (after packing)' : '') : stepTitle(x))), 'Invoiced']
  const done = () => { setQty({}) }

  return <Drawer wide title={`${label} ${d.no}`} sub={`${c?.name} · ${fmtDate(d.date)} · ${godownName(s, d.godown)}`} onClose={onClose}
    foot={<>
      {d.kind === 'QT' && d.status === 'Open' && <><Btn onClick={() => onEdit(d)}>Edit</Btn><Btn kind="primary" onClick={() => actions.quoteToOrder(d.id)}>Convert to sales order</Btn></>}
      {d.kind === 'SO' && sreq && <span className="muted">{sreq.no} — packed by {sreq.by}, waiting for {sreq.status === 'Pending Owner' ? 'the owner' : 'the supervisor'} before stock leaves</span>}
      {d.kind === 'SO' && mayAct && !sreq && <>
        {st.kind === 'pack' && <><input className="reason" placeholder="Vehicle no." value={veh.vehicle} onChange={e => setVeh({ ...veh, vehicle: e.target.value })} aria-label="Vehicle number" /><input className="reason" placeholder="Driver" value={veh.driver} onChange={e => setVeh({ ...veh, driver: e.target.value })} aria-label="Driver" /></>}
        {!packed && <><input className="reason" placeholder="Reason to reject" value={reason} onChange={e => setReason(e.target.value)} aria-label="Reason to reject" />
          <Btn kind="danger" onClick={() => actions.reject(d.id, reason || 'No reason given')}>Reject</Btn></>}
        {edited.length > 0 && <Btn onClick={() => actions.saveOrderQty(d.id, qty) && done()}>Save qty only</Btn>}
        <Btn kind="primary" onClick={() => actions.approve(d.id, { ...veh, qty }) && done()}>{actLabel(st)}{edited.length ? ` with ${edited.length} change${edited.length > 1 ? 's' : ''}` : ''}</Btn>
      </>}
      {d.kind === 'SO' && st && !mayAct && !sreq && <span className="muted">Waiting for {stepTitle(st).replace(/ (approves|packs|invoices)$/, '')}. Switch role in the sidebar to act.</span>}
      {d.kind === 'DC' && d.status === 'Not invoiced' && canInvoice(user.role) && <Btn kind="primary" onClick={() => actions.invoiceChallan(d.id)}>Raise invoice</Btn>}
      {d.kind === 'INV' && ['Owner', 'Supervisor', 'Store'].includes(user.role) && returned < sum(d.lines, l => l.qty) && <Btn onClick={() => onReturn(d.id)}>Sales return…</Btn>}
    </>}>
    {sreq && <StockReqCard q={sreq} compact />}
    {d.kind === 'SO' && d.status !== 'Rejected' && <Steps steps={stepLabels} at={st ? d.step : d.status === 'Invoiced' ? R.length : -1} />}
    {d.note && <div className={d.status === 'Rejected' ? 'warn' : 'info'}>{d.kind === 'SR' ? 'Reason: ' : ''}{d.note}</div>}
    {flags.length > 0 && <div className="warn"><b>Needs the owner's eye:</b><ul>{flags.map(w => <li key={w}>{w}</li>)}</ul></div>}
    {d.kind === 'SO' && d.changes?.length > 0 && <div className="warn qtynotes"><b>Quantity changes</b><ul>{d.changes.map((x, i) => <li key={i}>{changeNote(x)} <small className="muted">· {x.at}</small></li>)}</ul></div>}
    {d.kind === 'SO' && <p className="muted small">Entered by {enteredBy(s, d)}{editing ? ` · you can change quantities at this step; each change is noted with your name` : ''}</p>}
    {d.kind === 'QT' && <p className="muted small">Valid till {fmtDate(d.validTill)}{d.validTill && d.status === 'Open' ? (d.validTill < todayISO() ? ' — expired' : ` — ${daysBetween(todayISO(), d.validTill)} days left`) : ''}</p>}

    {['INV', 'DC', 'SR'].includes(d.kind) && <div className="invhead">
      <div><b>{s.company.name}</b><br /><small>Damak, Jhapa · PAN {s.company.pan}</small></div>
      <div className="r"><b>{d.kind === 'INV' ? 'TAX INVOICE' : d.kind === 'DC' ? 'DELIVERY CHALLAN' : 'CREDIT NOTE'}</b><br /><small>{d.kind === 'DC' ? 'To' : 'Buyer'}: {c?.name}, {c?.town} · PAN {c?.pan}</small>
        {d.kind === 'DC' && <><br /><small>Vehicle {d.vehicle || '—'} · Driver {d.driver || '—'}</small></>}</div>
    </div>}

    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part</th>{showStock && <th className="r">In stock</th>}<th className="r">Qty</th>{showPrices && <><th className="r">Rate</th><th className="r">Disc</th><th className="r">Amount</th></>}{d.kind === 'SR' && <th>Condition</th>}</tr></thead>
      <tbody>{d.lines.map(l => { const it = I[l.itemId], here = it?.stock[d.godown] || 0, all = it ? totalStock(it) : 0, want = qty[l.itemId] !== undefined && qty[l.itemId] !== '' ? +qty[l.itemId] : l.qty
        return <tr key={l.itemId} className={showStock && here < want ? 'short' : ''}><td><b>{it?.code}</b> {it?.name}</td>
        {showStock && <td className="r stockcell" data-l="In stock"><b>{fmtQty(here)}</b> <small className="muted gname">{godownName(s, d.godown)}</small>{all !== here && <><br /><small className="muted">{fmtQty(all)} all godowns</small></>}{here < want && <><br /><small className="bad">short {fmtQty(want - here)}</small></>}</td>}
        <td className="r" data-l="Qty">{editing ? <input className="qtyin" type="number" min="0" step={it ? 1 / 10 ** unitOf(s, it).decimals : 1} value={qty[l.itemId] ?? l.qty} onChange={e => setQty(q => ({ ...q, [l.itemId]: e.target.value }))} aria-label={`Qty ${it?.code}`} />
          : fmtQty(l.qty)}{editing && qty[l.itemId] !== undefined && qty[l.itemId] !== '' && +qty[l.itemId] !== l.qty && <><br /><small className="muted">was {fmtQty(l.qty)}</small></>}</td>
        {showPrices && <><td className="r" data-l="Rate">{rs2(l.price)}</td><td className="r" data-l="Disc">{l.disc ? l.disc + '%' : '—'}</td><td className="r" data-l="Amount">{rs2(lineNet(l))}</td></>}
        {d.kind === 'SR' && <td data-l="Condition">{l.restock ? 'Good — back in stock' : 'Damaged — not restocked'}</td>}</tr> })}</tbody>
      {showPrices ? <tfoot><tr><td colSpan={showStock ? 5 : 4} className="r">Taxable</td><td className="r">{rs2(t.sub)}</td></tr><tr><td colSpan={showStock ? 5 : 4} className="r">VAT</td><td className="r">{rs2(t.tax)}</td></tr><tr className="big"><td colSpan={showStock ? 5 : 4} className="r">Total</td><td className="r">{rs2(t.total)}</td></tr></tfoot>
        : <tfoot><tr className="big"><td>Total pieces</td><td className="r">{sum(d.lines, l => l.qty)}</td></tr></tfoot>}
    </table></div>
    {returned > 0 && <p className="muted small">{returned} piece{returned > 1 ? 's' : ''} returned on credit notes.</p>}

    {d.kind === 'SO' && st && user.role === 'Owner' && <div className="sendto">
      <b>Send to another step</b>
      <select value={send.to} onChange={e => setSend({ ...send, to: e.target.value })} aria-label="Send order to step">
        <option value="">Choose a step…</option>
        {R.map((x, i) => i !== d.step && (packed ? i > packAt : i <= packAt) && <option key={i} value={i}>{i + 1}. {stepLabels[i]}</option>)}
      </select>
      <input className="reason" placeholder="Why (optional)" value={send.why} onChange={e => setSend({ ...send, why: e.target.value })} aria-label="Why send" />
      <Btn disabled={send.to === ''} onClick={() => actions.sendOrderTo(d.id, +send.to, send.why) && setSend({ to: '', why: '' })}>Send</Btn>
    </div>}
    {(base || children.length > 0) && <p className="muted small">Linked: {base && <>from <b>{base.no}</b> </>}{children.map(x => <b key={x.id}> → {x.no}</b>)}</p>}
    {d.approvals.length > 0 && <><h4>Approval trail</h4><ul className="trail">{d.approvals.map((a, i) =>
      <li key={i} className={a.action === 'Rejected' ? 'bad' : ''}><b>{a.step}</b> {a.action.toLowerCase()} by {a.by}<small className="muted"> · {a.at}{a.note ? ' · ' + a.note : ''}</small></li>)}</ul></>}
  </Drawer>
}

// sales return = credit note against one invoice
function ReturnForm({ preset, onClose }) {
  const { state: s, user, actions } = useStore()
  const P = partnerMap(s), I = itemMap(s), v = s.company.vat
  const invoices = s.docs.filter(d => d.kind === 'INV' && d.opening == null && d.lines.length && (user.role !== 'Salesman' || d.salesmanId === user.id)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200)
  const [invId, setInvId] = useState(preset || ''), [reason, setReason] = useState('')
  const inv = s.docs.find(d => d.id === invId)
  const back = itemId => sum(s.docs.filter(d => d.kind === 'SR' && d.baseId === invId).flatMap(d => d.lines).filter(l => l.itemId === itemId), l => l.qty)
  const [lines, setLines] = useState({})
  const rows = inv ? inv.lines.map(l => ({ ...l, left: l.qty - back(l.itemId), ...(lines[l.itemId] || { qty: 0, restock: true }) })) : []
  const preview = { lines: rows.map(r => ({ ...r, qty: r.qty })), opening: undefined }
  const credit = docTotals({ lines: rows.map(r => ({ qty: lines[r.itemId]?.qty || 0, price: r.price, disc: r.disc })) }, v).total
  const set = (id, p) => setLines(x => ({ ...x, [id]: { qty: 0, restock: true, ...x[id], ...p } }))
  return <Drawer wide title={STOCK_DECIDERS.includes(user.role) ? "New sales return" : "Stock back"} sub={STOCK_DECIDERS.includes(user.role) ? "Credit note against an invoice" : "Goes to the supervisor — the credit note is made when it is approved"} onClose={onClose}
    foot={<><span className="tot">Credit to customer <b>{rs2(credit)}</b></span><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!credit} onClick={() => actions.salesReturn({ invoiceId: invId, reason, lines: rows.map(r => ({ itemId: r.itemId, qty: lines[r.itemId]?.qty || 0, restock: lines[r.itemId]?.restock ?? true })) }) && onClose()}>{STOCK_DECIDERS.includes(user.role) ? 'Post credit note' : 'Submit for approval'}</Btn></>}>
    <Field label="Invoice"><select value={invId} onChange={e => { setInvId(e.target.value); setLines({}) }}><option value="">Choose the invoice…</option>{invoices.map(d => <option key={d.id} value={d.id}>{d.no} · {fmtDate(d.date)} · {P[d.partnerId]?.name} · {rs(docTotals(d, v).total)}</option>)}</select></Field>
    {inv && <>
      <p className="muted small">{P[inv.partnerId]?.name} · from {inv.godown} · good parts go back into {inv.godown}</p>
      <div className="scroll"><table className="tbl lines">
        <thead><tr><th>Part</th><th className="r">Sold</th><th className="r">Can return</th><th className="r">Return</th><th>Condition</th><th className="r">Credit</th></tr></thead>
        <tbody>{rows.map(r => { const qn = lines[r.itemId]?.qty || 0; return <tr key={r.itemId}>
          <td><b>{I[r.itemId]?.code}</b><br /><small className="muted">{I[r.itemId]?.name} · {rs2(r.price)}{r.disc ? ` less ${r.disc}%` : ''}</small></td>
          <td className="r">{r.qty - 0}</td><td className="r">{r.left}</td>
          <td className="r"><input type="number" min="0" max={r.left} value={qn} disabled={!r.left} onChange={e => set(r.itemId, { qty: Math.min(r.left, Math.max(0, +e.target.value)) })} aria-label={I[r.itemId]?.code + ' return quantity'} /></td>
          <td><select value={(lines[r.itemId]?.restock ?? true) ? 'good' : 'bad'} onChange={e => set(r.itemId, { restock: e.target.value === 'good' })} aria-label={I[r.itemId]?.code + ' condition'}><option value="good">Good — back to stock</option><option value="bad">Damaged — write off</option></select></td>
          <td className="r">{rs2(qn * r.price * (1 - (r.disc || 0) / 100) * (1 + v))}</td></tr> })}</tbody>
      </table></div>
      <Field label="Reason"><input value={reason} onChange={e => setReason(e.target.value)} placeholder="Wrong part ordered, fitment issue, damaged in delivery…" /></Field>
    </>}
  </Drawer>
}

// Open orders tile → every open order with its amount, grouped by where it is waiting
function OpenOrders({ orders, onClose, onOpen }) {
  const { state: s } = useStore()
  const P = partnerMap(s), v = s.company.vat, today = todayISO()
  const [by, setBy] = useState('step')
  const rows = orders.map(d => {
    const st = curStep(s, d), t = docTotals(d, v)
    const since = (d.approvals.filter(a => a.by !== 'System').slice(-1)[0]?.at || d.date).slice(0, 10)
    return { d, t, st, waitFor: st ? stepTitle(st).replace(/ (approves|packs|invoices)$/, '') : d.status, days: daysBetween(since, today), pcs: sum(d.lines, l => l.qty) }
  })
  const keyOf = r => by === 'step' ? (r.st ? (r.st.kind === 'pack' ? 'To pack' : r.st.kind === 'bill' ? 'To invoice' : 'To approve') + ' — ' + r.waitFor : r.d.status) : by === 'salesman' ? (userName(s, r.d.salesmanId) || 'No salesman') : (P[r.d.partnerId]?.name || '—')
  const groups = [...new Set(rows.map(keyOf))].map(k => ({ k, rs: rows.filter(r => keyOf(r) === k).sort((a, b) => b.days - a.days) }))
  if (by !== 'step') groups.sort((a, b) => sum(b.rs, r => r.t.total) - sum(a.rs, r => r.t.total))
  const total = sum(rows, r => r.t.total), taxable = sum(rows, r => r.t.sub), late = rows.filter(r => r.days >= 2)

  return <Drawer wide title={`Open orders · ${orders.length}`} sub={`${rs2(total)} incl. VAT · ${rs2(taxable)} before VAT`} onClose={onClose}>
    <div className="stats">
      <div className="stat"><span className="lab">Total value</span><b>{rs(total)}</b><small>{rows.length} orders · {fmtQty(sum(rows, r => r.pcs))} pcs</small></div>
      <div className="stat"><span className="lab">Waiting 2+ days</span><b>{late.length}</b><small>{rs(sum(late, r => r.t.total))}</small></div>
      <div className="stat"><span className="lab">Qty changed on the way</span><b>{rows.filter(r => r.d.changes?.length).length}</b><small>orders</small></div>
    </div>
    <div className="chips">{[['step', 'By where it is waiting'], ['salesman', 'By salesman'], ['customer', 'By customer']].map(([k, l]) => <button key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{l}</button>)}</div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>Salesman</th><th>Waiting for</th><th className="r">Days</th><th className="r">Items · pcs</th><th className="r">Amount</th></tr></thead>
      {groups.map(g => <tbody key={g.k}>
        <tr className="strong"><td colSpan="7">{g.k} <span className="muted">· {g.rs.length}</span></td><td className="r">{rs2(sum(g.rs, r => r.t.total))}</td></tr>
        {g.rs.map(({ d, t, waitFor, days, pcs }) => <tr key={d.id} className="click" onClick={() => onOpen(d.id)}>
          <td><b>{d.no}</b>{d.changes?.length > 0 && <> <Badge tone="warn">Qty changed</Badge></>}</td><td>{fmtDate(d.date)}</td>
          <td>{P[d.partnerId]?.name}<br /><small className="muted">{P[d.partnerId]?.town}</small></td>
          <td>{userName(s, d.salesmanId) || '—'}</td><td>{waitFor}</td>
          <td className={'r' + (days >= 2 ? ' bad' : '')}>{days}</td>
          <td className="r">{d.lines.length} · {fmtQty(pcs)}</td><td className="r">{rs2(t.total)}</td>
        </tr>)}
      </tbody>)}
      <tfoot><tr className="big"><td colSpan="7" className="r">Total of {rows.length} open orders</td><td className="r">{rs2(total)}</td></tr></tfoot>
    </table></div>
    {!rows.length && <Empty>No open orders.</Empty>}
    <p className="muted small">Amounts include VAT. Days count from the last step that acted on the order. Click an order to open it.</p>
  </Drawer>
}
