import CustomerSelect from '../components/CustomerSelect.jsx'
import GodownSelect from '../components/GodownSelect.jsx'
import { useEffect, useMemo, useState } from 'react'
import { openReq, STOCK_DECIDERS } from '@shared/store/store.jsx'
import { sendTarget } from '@shared/store/route.js'
import { StockReqCard } from './StockFlow.jsx'
import { DateInput } from '../components/DateInput.jsx'
import { useStore } from '@shared/store/store.jsx'
import { docTotals, lineNet, needsOwner, customerBalance, partnerMap, itemMap, SO_FLOW, userName, visibleCustomers, aging, overdueBills } from '@shared/store/calc.js'
import { rs, rs2, fmtDate, sum, todayISO, addDays, daysBetween } from '@shared/lib/format.js'
import { Btn, Badge, Drawer, Field, Search, Steps, Empty, Tabs } from '../components/ui.jsx'
import { godownList, mainGodown, godownName, unitOf } from '@shared/store/stock.js'
import { routeOf, curStep, canActStep, actLabel, stepTitle, orderStatuses, changeNote, enteredBy, fmtQty } from '@shared/store/route.js'
import { totalStock, lastSoldTo } from '@shared/store/calc.js'
import { takeIntent, peekIntent, takeAndKeep, takeOrderFor, takeIntentPrefix } from '../lib/intent.js'
import Customers from './Customers.jsx'
import { Receipt } from './Transactions.jsx'
import { buildSales, SALE_STEPS, saleTitle, saleSub, isActive, salePath } from '@shared/store/sales.js'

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

// Sales module shell: Customers · Quotations · Sales (order → challan → invoice → paid) · Sales Returns
const MENU = [['customers', 'Customers'], ['QT', 'Quotations'], ['sales', 'Sales'], ['SR', 'Sales Returns']]
const KEY = 'karobar-erp-v1:sales-view'
const CUST_ROLES = ['Owner', 'Supervisor', 'Salesman', 'Billing', 'Accountant']

export default function Sales({ go, start }) {
  const { state: st, user } = useStore()
  const menu = MENU.filter(([id]) => id !== 'customers' || CUST_ROLES.includes(user.role))
  const [view, setView] = useState(() => {
    if (start === 'customers' || takeAndKeep('customers') || takeAndKeep('new-customer')) return 'customers'
    if (start && menu.some(([id]) => id === start)) return start // the desktop menu opens a tab directly
    const p = peekIntent()
    const byIntent = { 'new-qt': 'QT', 'new-sr': 'SR', 'new-inv': 'sales', 'pending-owner': 'sales', 'to-bill': 'sales', 'to-pick': 'sales', 'new-so': 'sales' }[p]
    if (byIntent) return byIntent
    const openId = (typeof p === 'string' && p.startsWith('open:')) ? p.slice(5) : peekPushOpen() // opened from a notification
    if (openId) { const k = st.docs.find(d => d.id === openId)?.kind; return k === 'QT' || k === 'SR' ? k : 'sales' }
    let saved = null; try { saved = localStorage.getItem(KEY) } catch { /* ignore */ }
    if (saved && menu.some(([id]) => id === saved)) return saved
    return 'sales'
  })
  useEffect(() => { try { localStorage.setItem(KEY, view) } catch { /* ignore */ } }, [view])
  return <>
    <nav className="subnav" aria-label="Sales">
      {menu.map(([id, l]) => <button key={id} type="button" className={view === id ? 'on' : ''} onClick={() => setView(id)}>{l}</button>)}
    </nav>
    {view === 'customers' ? <Customers go={go} key={'c' + user.id} /> : view === 'sales' ? <SalesBoard go={go} key={'b' + user.id} /> : <SalesDocs tab={view} setTab={setView} key={'d' + user.id} />}
  </>
}

// ── Sales board: one card per sale, the same way Purchase orders shows imports ──
const SALE_FILTERS = { deliver: 'Orders not delivered', approve: 'Waiting for approval', pack: 'To pack', bill: 'Challans not billed', unpaid: 'Unpaid invoices', late: 'Overdue invoices' }
const pillOf = x => x.stage === 'approve' ? ['Waiting approval', 'warn'] : x.stage === 'pack' ? ['Approved', 'info'] : x.stage === 'bill' ? ['Delivered', 'ok']
  : x.stage === 'unpaid' ? (x.late ? [`Overdue ${x.late} day${x.late > 1 ? 's' : ''}`, 'alert'] : ['Invoiced', 'info']) : x.stage === 'done' ? ['Paid', 'ok'] : ['Rejected', 'alert']
const nextOf = x => x.stage === 'unpaid' ? (x.late ? 'Collect ' + rs(x.left) : 'Payment due ' + fmtDate(x.due)) : x.next
const inSaleFilter = (x, f) => !f || (f === 'deliver' ? ['approve', 'pack'].includes(x.stage) : f === 'late' ? x.stage === 'unpaid' && x.late > 0 : x.stage === f)

function Panel({ title, sub, foot, children }) {
  return <section className="salepanel">
    <div className="salepanel-h"><h3>{title}</h3>{sub && <small className="muted">{sub}</small>}</div>
    {children}
    {foot && <div className="salepanel-f">{foot}</div>}
  </section>
}

// Order → Challan → Invoice → Paid; a counter sale skips the first two
export function SaleLine({ x }) {
  return <ol className="steps compact sale">{SALE_STEPS.map((l, i) => {
    const skip = x.skip.includes(i), cls = skip ? 'skip' : x.cur < 0 ? '' : i < x.cur ? 'done' : i === x.cur ? 'now' : ''
    return <li key={l} className={cls}><span>{skip ? 'No ' + l.toLowerCase() : l}</span>{i === x.cur && x.sub && <small>{x.sub}</small>}</li>
  })}</ol>
}

function SalesBoard({ go }) {
  const { state: s, user } = useStore()
  const [init] = useState(() => ['pending-owner', 'to-bill', 'to-pick', 'new-so', 'new-inv', 'receipt'].find(k => takeIntent(k)) || null)
  const [rcpt, setRcpt] = useState(init === 'receipt')
  const roleDef = { Store: 'pack', Billing: 'bill', Supervisor: 'approve' }[user.role] || ''
  const blank = kind => ({ kind, partnerId: '', salesmanId: user.role === 'Salesman' ? user.id : '', godown: mainGodown(s).id, lines: [], note: '' })
  const [filter, setFilter] = useState({ 'pending-owner': 'approve', 'to-bill': 'bill', 'to-pick': 'pack' }[init] ?? roleDef)
  const [sug, setSug] = useState(false)
  const [tab, setTab] = useState('active'), [q, setQ] = useState(''), [sm, setSm] = useState(''), [rt, setRt] = useState(''), [show, setShow] = useState(40), [kind, setKind] = useState('sales')
  const [edit, setEdit] = useState(() => init === 'new-so' ? withCustomer(s, blank('SO'), takeOrderFor()) : init === 'new-inv' && canInvoice(user.role) ? blank('INV') : null)
  const [open, setOpen] = useState(() => takeIntentPrefix('open:') || takePushOpen()), [ret, setRet] = useState(null), [openList, setOpenList] = useState(false)
  const P = partnerMap(s), I = itemMap(s), v = s.company.vat
  const all = useMemo(() => buildSales(s), [s])
  const base = all.filter(x => user.role !== 'Salesman' || x.salesmanId === user.id)
  const stops = rt ? new Set((s.routes || []).find(r => r.id === rt)?.stops || []) : null
  const ql = q.trim().toLowerCase()
  const match = x => (!sm || x.salesmanId === sm) && (!stops || stops.has(x.partnerId)) && (!ql
    || [x.so?.no, x.dc?.no, x.inv?.no, x.qt?.no, P[x.partnerId]?.name, P[x.partnerId]?.town, userName(s, x.salesmanId)].join(' ').toLowerCase().includes(ql)
    || (x.inv || x.so).lines.some(l => I[l.itemId]?.code?.toLowerCase().includes(ql)))
  const active = base.filter(isActive), done = base.filter(x => !isActive(x))
  const rank = x => x.stage === 'unpaid' && x.late ? 0 : x.stage === 'unpaid' ? 2 : 1
  const list = (tab === 'active' ? active : tab === 'done' ? done : base).filter(match).filter(x => inSaleFilter(x, filter))
    .sort(tab === 'active' ? (a, b) => rank(a) - rank(b) || (rank(a) === 0 ? b.late - a.late : b.date.localeCompare(a.date)) : (a, b) => b.date.localeCompare(a.date))
  const of = f => active.filter(x => inSaleFilter(x, f))
  const appr = of('approve'), bill = of('bill'), unpaid = of('unpaid'), late = of('late')
  const tiles = [
    ['deliver', 'Orders not delivered', of('deliver').length, rs(sum(of('deliver'), x => x.total)) + ' to deliver'],
    ['approve', 'Waiting for approval', appr.length, `${appr.filter(x => x.st?.role !== 'Owner').length} supervisor · ${appr.filter(x => x.st?.role === 'Owner').length} owner`, appr.length ? 'warn' : ''],
    ['bill', 'Challans not billed', rs(sum(bill, x => x.total)), bill.length ? `${bill.length} challan${bill.length > 1 ? 's' : ''} · oldest ${Math.max(...bill.map(x => x.days))} days` : 'none waiting'],
    ['unpaid', 'Unpaid invoices', rs(sum(unpaid, x => x.left)), late.length ? `${rs(sum(late, x => x.left))} overdue · ${late.length} bills` : 'none overdue', '', late.length ? 'down' : ''],
  ]
  const salesmen = [...new Set(base.map(x => x.salesmanId).filter(Boolean))].map(id => [id, userName(s, id)]).filter(x => x[1]).sort((a, b) => a[1].localeCompare(b[1]))
  const canCreate = ['Owner', 'Supervisor', 'Salesman', 'Billing'].includes(user.role)
  const docs = kind === 'sales' ? [] : s.docs.filter(d => d.kind === kind && d.opening == null && (user.role !== 'Salesman' || d.salesmanId === user.id))
    .filter(d => (!sm || d.salesmanId === sm) && (!stops || stops.has(d.partnerId)) && (!ql || (d.no + ' ' + P[d.partnerId]?.name).toLowerCase().includes(ql)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const pickTab = t => { setTab(t); setShow(40); if (t !== 'all') setKind('sales') }

  // the search box suggests parts (start an order with one) and customers (show their sales)
  const sugs = useMemo(() => {
    const ql = q.trim().toLowerCase()
    if (!ql) return { items: [], customers: [] }
    const items = s.items.filter(i => i.code.toLowerCase().includes(ql) || i.name.toLowerCase().includes(ql))
      .sort((a, b) => (b.code.toLowerCase().startsWith(ql) - a.code.toLowerCase().startsWith(ql)) || a.code.localeCompare(b.code)).slice(0, 8)
    const customers = visibleCustomers(s, user).filter(p => p.name.toLowerCase().includes(ql)).slice(0, 5)
    return { items, customers }
  }, [q, s.items, s.partners])
  return <div className="page">
    {rcpt && <Receipt onClose={() => setRcpt(false)} />}
    <div className="ph">
      <div><h1>Sales</h1></div>
      <div className="row">
        {canInvoice(user.role) && <Btn onClick={() => setEdit(blank('INV'))}>Counter sale</Btn>}
        {canCreate && <Btn kind="primary" onClick={() => setEdit(blank('SO'))}>New sales order</Btn>}
      </div>
    </div>
    <div className="stats">{tiles.map(([k, l, n, sub, tone, subTone]) => <button key={k} className={'stat click' + (filter === k ? ' sel' : '') + (subTone ? ' ' + subTone : '')} aria-pressed={filter === k} onClick={() => { setFilter(filter === k ? '' : k); pickTab('active') }}>
      <span className="lab">{l}</span><b style={tone ? { color: 'var(--warn)' } : undefined}>{n}</b><small>{sub} · details</small></button>)}</div>
    <div className="filters salefilters">
      <div className="sugwrap" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setSug(false) }} onFocus={() => setSug(true)}>
        <Search value={q} onChange={v => { setQ(v); setShow(40); setSug(true) }} placeholder="Order, invoice, customer, salesman or part no" />
        {sug && sugs.items.length + sugs.customers.length > 0 && <div className="sug" role="listbox" aria-label="Matching parts and customers">
          {sugs.items.length > 0 && <div className="sug-h">Parts</div>}
          {sugs.items.map(it => <button type="button" key={it.id} className="sug-row" onMouseDown={e => e.preventDefault()} onClick={() => { setSug(false); if (canCreate) setEdit({ ...blank('SO'), lines: [{ itemId: it.id, qty: 1, price: +it.price > 0 ? it.price : '', disc: 0 }] }); else setQ(it.code) }}>
            <b>{it.code}</b><span>{it.name}</span><small className="muted">{totalStock(it)} in stock{+it.price > 0 ? ' · ' + rs(it.price) : ' · no selling rate'}</small>{canCreate && <small className="sug-act">New order →</small>}</button>)}
          {sugs.customers.length > 0 && <div className="sug-h">Customers</div>}
          {sugs.customers.map(c => <button type="button" key={c.id} className="sug-row" onMouseDown={e => e.preventDefault()} onClick={() => { setSug(false); setQ(c.name) }}>
            <b>{c.name}</b><span className="muted">{c.town || ''}</span><small className="sug-act">Show their sales</small></button>)}
        </div>}
      </div>
      {user.role !== 'Salesman' && <label>Salesman<select value={sm} onChange={e => setSm(e.target.value)}><option value="">All salesmen</option>{salesmen.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>}
      {(s.routes || []).length > 0 && <label>Route<select value={rt} onChange={e => setRt(e.target.value)}><option value="">All routes</option>{s.routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
    </div>
    {filter && <div className="chips"><button className="on" onClick={() => setFilter('')}>Showing: {SALE_FILTERS[filter]} ✕</button>{filter === 'deliver' && <button onClick={() => setOpenList(true)}>Open orders report</button>}</div>}
    <Tabs value={tab} onChange={pickTab} tabs={[['active', 'Active', active.filter(match).length], ['done', 'Completed', done.filter(match).length], ['all', 'All']]} />
    {tab === 'all' && <div className="chips" aria-label="Show">{[['sales', 'Sales'], ['SO', 'Orders'], ['DC', 'Challans'], ['INV', 'Invoices']].map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setShow(40) }}>{l}</button>)}</div>}

    {tab === 'active' ? <div className="implist">{list.slice(0, show).map(x => { const [pill, tone] = pillOf(x), c = P[x.partnerId]
      return <button className={'imp' + (x.late ? ' late' : '')} key={x.id} onClick={() => setOpen(x.id)}>
        <div className="imp-h"><b>{saleTitle(x)}</b>{saleSub(x) && <small className="muted">{saleSub(x)}</small>}<span>{c?.name}</span><Badge tone={tone}>{pill}</Badge>
          {x.returns.length > 0 && <Badge tone="alert">{x.returns.length} return{x.returns.length > 1 ? 's' : ''}</Badge>}
          <span className="muted">{fmtDate(x.date)}{c?.town ? ' · ' + c.town : ''}</span>
          <b className="r">{x.stage === 'unpaid' && x.paid ? rs(x.left) + ' left' : rs(x.total)}</b></div>
        <SaleLine x={x} />
        <small className="muted"><span className={'nextstep' + (x.late ? ' bad' : '')}>Next: {nextOf(x)}</span>{x.direct ? 'Counter sale' : userName(s, x.salesmanId) || '—'} · {(x.inv || x.so).lines.length} line{(x.inv || x.so).lines.length === 1 ? '' : 's'}{x.stage === 'unpaid' ? ` · invoice ${rs(x.total)}${x.paid ? ', settled ' + rs(x.paid) : ''}` : ''}{x.so?.changes?.length ? ' · qty changed' : ''}</small>
      </button> })}
      {!list.length && <Empty>{filter ? `Nothing under "${SALE_FILTERS[filter]}".` : 'No sales in progress.'}</Empty>}
    </div>
    : kind === 'sales' ? <div className="scroll"><table className="tbl stack">
      <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Salesman</th><th>How it went</th>{tab === 'all' && <th>Status</th>}<th>Return</th><th className="r">Amount</th></tr></thead>
      <tbody>{list.slice(0, show).map(x => { const [pill, tone] = pillOf(x), rv = sum(x.returns, d => docTotals(d, v).total)
        return <tr key={x.id} className="click" onClick={() => setOpen(x.id)}>
          <td data-l="Invoice"><b>{saleTitle(x)}</b>{saleSub(x) && <><br /><small className="muted">{saleSub(x)}</small></>}</td><td data-l="Date">{fmtDate(x.date)}</td>
          <td data-l="Customer">{P[x.partnerId]?.name}</td><td data-l="Salesman">{x.direct ? 'Counter' : userName(s, x.salesmanId) || '—'}</td>
          <td data-l="How it went" className="muted">{salePath(x)}</td>{tab === 'all' && <td data-l="Status"><Badge tone={tone}>{pill}</Badge></td>}
          <td data-l="Return">{x.returns.length > 0 && <Badge tone="alert">{x.returns.length} return · {rs(rv)}</Badge>}</td>
          <td data-l="Amount" className="r">{rs(x.total)}</td></tr> })}</tbody>
    </table>{!list.length && <Empty>No sales here.</Empty>}</div>
    : <div className="scroll"><table className="tbl stack">
      <thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>{kind === 'DC' ? 'Vehicle' : 'Salesman'}</th><th className="r">Amount</th><th>Status</th></tr></thead>
      <tbody>{docs.slice(0, show).map(d => <tr key={d.id} className="click" onClick={() => setOpen(d.id)}>
        <td data-l="No."><b>{d.no}</b></td><td data-l="Date">{fmtDate(d.date)}</td><td data-l="Customer">{P[d.partnerId]?.name}<br /><small className="muted">{P[d.partnerId]?.town}</small></td>
        <td data-l={kind === 'DC' ? 'Vehicle' : 'Salesman'}>{kind === 'DC' ? d.vehicle || '—' : userName(s, d.salesmanId) || (d.direct ? 'Counter' : '—')}</td>
        <td data-l="Amount" className="r">{rs(docTotals(d, v).total)}</td><td data-l="Status"><Badge tone={STATUS_TONE[d.status]}>{kind === 'INV' && d.direct ? 'Direct' : d.status}</Badge></td></tr>)}</tbody>
    </table>{!docs.length && <Empty>Nothing here.</Empty>}</div>}
    {(kind === 'sales' ? list : docs).length > show && <p className="center"><Btn onClick={() => setShow(n => n + 40)}>Show 40 more · {(kind === 'sales' ? list : docs).length - show} left</Btn></p>}

    {edit && <DocEditor doc={edit} onClose={() => setEdit(null)} />}
    {openList && <OpenOrders orders={of('deliver').map(x => x.so)} onClose={() => setOpenList(false)} onOpen={id => { setOpenList(false); setOpen(id) }} />}
    {open && <SaleView id={open} go={go} onClose={() => setOpen(null)} onEdit={d => { setOpen(null); setEdit(d) }} onReturn={invId => { setOpen(null); setRet({ invoiceId: invId }) }} />}
    {ret && <ReturnForm preset={ret.invoiceId} onClose={() => setRet(null)} />}
  </div>
}

// One sale opened: the four steps down the side, the chosen step's document beside them
function SaleView({ id, go, onClose, onEdit, onReturn }) {
  const { state: s } = useStore()
  const x = useMemo(() => buildSales(s).find(y => y.id === id || y.so?.id === id || y.dc?.id === id || y.inv?.id === id || y.returns.some(r => r.id === id)), [s, id])
  const defStep = y => !y ? 0 : y.stage === 'bill' ? 1 : y.stage === 'approve' ? 0 : y.stage === 'unpaid' ? 3 : y.stage === 'done' ? 2 : y.direct ? 2 : 0
  const [step, setStep] = useState(() => !x ? 0 : x.dc?.id === id ? 1 : x.inv?.id === id ? 2 : x.returns.some(r => r.id === id) ? 'r:' + id : defStep(x))
  const [seen, setSeen] = useState(x?.stage)
  if (x && x.stage !== seen) { setSeen(x.stage); setStep(defStep(x)) } // moved on: follow it to the next step
  if (!x) return <DocView id={id} onClose={onClose} onEdit={onEdit} onReturn={onReturn} />
  const P = partnerMap(s), c = P[x.partnerId], v = s.company.vat, [pill, tone] = pillOf(x)
  const nav = [
    [x.so, x.so ? `${x.so.no} · ${fmtDate(x.so.date)}${x.cur === 0 ? ' · ' + x.sub.toLowerCase() : ''}` : 'Counter sale, no order'],
    [x.dc, x.dc ? `${x.dc.no}${x.dc.vehicle ? ' · ' + x.dc.vehicle : ''}` : x.skip.includes(1) ? 'No challan' : x.direct ? 'Not needed' : 'Made when the store packs'],
    [x.inv, x.inv ? `${x.inv.no} · ${fmtDate(x.inv.date)}` : 'Raised from the challan'],
    [x.inv, x.inv ? (x.left ? `${rs(x.left)} left${x.late ? ` · ${x.late} days late` : ''}` : 'Paid in full') : 'After the invoice'],
  ]
  const docOf = { 0: x.so, 1: x.dc, 2: x.inv }
  const retId = typeof step === 'string' ? step.slice(2) : null
  return <Drawer wide title={`${saleTitle(x)} · ${c?.name || ''}`} sub={[saleSub(x), x.direct ? 'Counter sale' : userName(s, x.salesmanId), fmtDate(x.date), rs(x.total)].filter(Boolean).join(' · ')} onClose={onClose}>
    <div className="row"><Badge tone={tone}>{pill}</Badge>{x.stage !== 'done' && x.stage !== 'rejected' && <span className={'nextstep' + (x.late ? ' bad' : '')}>Next: {nextOf(x)}</span>}</div>
    <div className="salegrid">
      <nav className="salenav" aria-label="Steps of this sale">
        {SALE_STEPS.map((l, i) => { const [has, note] = nav[i], st = x.skip.includes(i) ? 'skip' : x.cur < 0 ? '' : i < x.cur ? 'done' : i === x.cur ? 'now' : ''
          return <button key={l} type="button" className={(step === i ? 'on ' : '') + st} disabled={!has} aria-current={step === i ? 'step' : undefined} onClick={() => setStep(i)}>
            <span className="n">{st === 'done' ? '✓' : i + 1}</span><span><b>{i === 3 ? 'Payment' : l}</b><small>{note}</small></span></button> })}
        {x.returns.map(r => <button key={r.id} type="button" className={'ret' + (step === 'r:' + r.id ? ' on' : '')} onClick={() => setStep('r:' + r.id)}>
          <span className="n">↩</span><span><b>Return {r.no}</b><small>{fmtDate(r.date)} · {rs(docTotals(r, v).total)}</small></span></button>)}
        {x.inv && !x.returns.length && <p className="muted small">A return isn't a step. If goods come back, it shows here as a red ↩ box and in Sales Returns.</p>}
      </nav>
      {retId ? <DocView embed id={retId} onClose={onClose} onEdit={onEdit} onReturn={onReturn} />
        : step === 3 ? <PaymentPanel x={x} go={go} />
        : docOf[step] ? <DocView embed id={docOf[step].id} onClose={onClose} onEdit={onEdit} onReturn={onReturn} />
        : <Panel title={SALE_STEPS[step]}><p className="muted">Not reached yet.</p></Panel>}
    </div>
  </Drawer>
}

function PaymentPanel({ x }) {
  const { state: s, user } = useStore()
  const [rec, setRec] = useState(false)
  const c = s.partners.find(p => p.id === x.partnerId), v = s.company.vat
  const rv = sum(x.returns, d => docTotals(d, v).total)
  const recent = s.payments.filter(p => p.kind === 'in' && p.partnerId === x.partnerId).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6)
  const toGo = x.due ? daysBetween(todayISO(), x.due) : 0
  return <Panel title="4 · Payment" sub={`${c?.terms ?? 45}-day credit · due ${fmtDate(x.due)}`}
    foot={['Owner', 'Accountant', 'Billing', 'Supervisor', 'Salesman'].includes(user.role) && x.left > 0 ? <Btn kind="primary" onClick={() => setRec(true)}>Record a receipt</Btn> : null}>
    {rec && <Receipt from={x.inv?.no || saleTitle(x)} init={{ partnerId: x.partnerId, amount: Math.round(x.left), ref: x.inv?.no || '' }} onClose={() => setRec(false)} />}
    <div className="stats">
      <div className="stat"><span className="lab">Invoice</span><b>{rs(x.total)}</b><small>{x.inv?.no}</small></div>
      <div className="stat"><span className="lab">Settled</span><b>{rs(x.paid)}</b><small>{rv ? `incl. returns ${rs(rv)}` : 'receipts'}</small></div>
      <div className={'stat' + (x.late ? ' down' : '')}><span className="lab">Left</span><b>{rs(x.left)}</b><small>{!x.left ? 'paid in full' : x.late ? `${x.late} days late` : toGo ? `due in ${toGo} days` : 'due today'}</small></div>
    </div>
    <p className="muted small">Receipts are recorded against the customer, not one bill. They settle the oldest bills first (the same rule as ageing), so this is how much of this bill is covered.</p>
    <h4>Recent receipts from {c?.name}</h4>
    <div className="scroll"><table className="tbl"><thead><tr><th>No.</th><th>Date</th><th>Mode</th><th className="r">Amount</th></tr></thead>
      <tbody>{recent.map(p => <tr key={p.id}><td>{p.no || p.id}</td><td>{fmtDate(p.date)}</td><td>{p.mode || '—'}{p.cheque?.status === 'Bounced' ? ' · bounced' : ''}</td><td className="r">{rs(p.amount)}</td></tr>)}</tbody></table></div>
    {!recent.length && <Empty>No receipts from this customer yet.</Empty>}
  </Panel>
}

function SalesDocs({ tab, setTab }) {
  const { state: s, user, actions } = useStore()
  const [init] = useState(() => ['new-qt', 'new-sr'].find(k => takeIntent(k)) || null)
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
  const tiles = tab === 'SR' ? [
    ['SR', 'Returns this month', of('SR').filter(d => d.date.startsWith(month)).length, rs(sum(of('SR').filter(d => d.date.startsWith(month)), d => docTotals(d, v).total))],
    ['SR', 'Returns all time', of('SR').length, rs(sum(of('SR'), d => docTotals(d, v).total))],
  ] : [
    ['QT', 'Open quotations', openQt.length, rs(sum(openQt, d => docTotals(d, v).total))],
    ['QT', 'Expired, not ordered', of('QT').filter(d => qtStatus(d) === 'Expired').length, rs(sum(of('QT').filter(d => qtStatus(d) === 'Expired'), d => docTotals(d, v).total))],
    ['QT', 'Turned into orders', of('QT').filter(d => d.status === 'Converted').length, rs(sum(of('QT').filter(d => d.status === 'Converted'), d => docTotals(d, v).total))],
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

    <div className="stats">{tiles.map(([k, l, n, val]) => <div key={l} className="stat"><span className="lab">{l}</span><b>{n}</b><small>{val}</small></div>)}</div>

    {tab === 'SO' && <div className="chips">{['all', ...orderStatuses(s), 'Rejected'].map(st => <button key={st} className={filter === st ? 'on' : ''} onClick={() => setFilter(st)}>{st === 'all' ? 'All' : st}{st !== 'all' && st !== 'Invoiced' && <i>{counts(st)}</i>}</button>)}</div>}
    <Search value={q} onChange={setQ} placeholder={`Filter ${NAME[tab]}s by number or customer`} />

    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>{tab === 'DC' ? 'Vehicle' : tab === 'SR' ? 'Against' : tab === 'QT' ? 'Valid till' : 'Salesman'}</th><th className="r">Amount</th><th>Status</th><th></th></tr></thead>
      <tbody>{docs.slice(0, 80).map(d => <tr key={d.id} onClick={() => setView(d.id)} className="click">
        <td><b>{d.no}</b></td><td>{fmtDate(d.date)}</td><td>{P[d.partnerId]?.name}<br /><small className="muted">{P[d.partnerId]?.town}</small></td>
        <td>{tab === 'DC' ? d.vehicle || '—' : tab === 'SR' ? s.docs.find(x => x.id === d.baseId)?.no : tab === 'QT' ? fmtDate(d.validTill) : userName(s, d.salesmanId) || '—'}</td>
        <td className="r">{rs(docTotals(d, v).total)}</td>
        <td><Badge tone={STATUS_TONE[tab === 'QT' ? qtStatus(d) : d.status]}>{tab === 'QT' ? qtStatus(d) : tab === 'INV' && d.direct ? 'Direct' : d.status}</Badge>{tab === 'SO' && d.changes?.length > 0 && <> <Badge tone="warn">Qty changed</Badge></>}{d.payMode === 'cash' && <> <Badge>Cash</Badge></>}</td>
        <td className="r">{tab === 'SO' && (() => { const st = curStep(s, d), q = st?.kind === 'pack' && openReq(s, d.id)
            if (q) return <Badge tone="warn">{q.status === 'Pending Owner' ? 'Stock out with owner' : 'Stock out with supervisor'}</Badge>
            if (!canActStep(user, st, d)) return null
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
  const add = it => { if (!doc.lines.some(l => l.itemId === it.id)) set({ lines: [...doc.lines, { itemId: it.id, qty: 1, price: +it.price > 0 ? it.price : '', disc: 0, ...(it.vatRate != null ? { vat: +it.vatRate / 100 } : {}) }] }); setQ('') }
  const verb = { QT: 'Save quotation', SO: user.role === 'Owner' ? 'Save order' : 'Submit for approval', INV: 'Raise invoice' }[doc.kind]

  return <Drawer wide title={(doc.id ? 'Edit ' : 'New ') + NAME[doc.kind]} sub={doc.kind === 'INV' ? 'Direct invoice — stock leaves the godown now, no order or challan' : doc.no} onClose={onClose}
    foot={<><span className="tot">Total incl. VAT <b>{rs2(t.total)}</b></span><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveDoc(doc) && onClose()}>{verb}</Btn></>}>
    <div className="form2">
      <Field label="Customer">
        <CustomerSelect value={doc.partnerId} customers={user.role === 'Salesman' ? customers : undefined} onChange={id => setDoc(d => withCustomer(s, d, id))} />
      </Field>
      <Field label={doc.kind === 'QT' ? 'Supply from' : 'Dispatch from'}><GodownSelect value={doc.godown} onChange={v => set({ godown: v })} /></Field>
      {doc.kind === 'QT' && <Field label="Valid till"><DateInput value={doc.validTill || ''} onChange={e => set({ validTill: e.target.value })} /></Field>}
      {doc.kind !== 'QT' && <Field label="Sale" hint={doc.payMode === 'cash' ? 'Paid in cash when invoiced: a receipt is made with the invoice and no credit limit applies' : 'On credit: added to the customer’s balance'}>
        <div className="seg" role="group" aria-label="Credit or cash sale">{[['credit', 'Credit'], ['cash', 'Cash']].map(([k, l]) => <button key={k} type="button" className={(doc.payMode || 'credit') === k ? 'on' : ''} onClick={() => set({ payMode: k })}>{l}</button>)}</div>
      </Field>}
    </div>
    {cust?.creditCheck && doc.payMode !== 'cash' && (() => { const od = overdueBills(s, cust); return od.length > 0 && <p className="notice small">{cust.name} has {od.length} bill{od.length === 1 ? '' : 's'} past {cust.terms ?? 45} credit days ({od.slice(0, 3).map(b => `${b.bill} ${b.late} d`).join(', ')}{od.length > 3 ? '…' : ''}) — this order goes to the owner.</p> })()}
    {cust && !cust.creditLimit && <div className="credit"><span>Balance <b>{rs(bal)}</b></span><span className="muted">No credit limit set for this customer</span></div>}
    {cust && cust.creditLimit > 0 && doc.payMode !== 'cash' && <div className="credit">
      <span>Balance <b>{rs(bal)}</b></span><span>Limit <b>{rs(cust.creditLimit)}</b></span>
      <span>Available <b className={cust.creditLimit - bal - t.total < 0 ? 'red' : ''}>{rs(cust.creditLimit - bal - t.total)}</b></span>
      <span className="meter"><i style={{ width: Math.min(100, (bal + t.total) / cust.creditLimit * 100) + '%' }} className={bal + t.total > cust.creditLimit ? 'over' : ''} /></span>
    </div>}

    {cust && <CustomerHistory cust={cust} />}
    <div className="picker">
      <Search value={q} onChange={setQ} placeholder="Add part: type part no., name, brand or vehicle (e.g. Bolero, Gabriel)" />
      {found.length > 0 && <ul className="hits inline">{found.map(i => <li key={i.id}><button onClick={() => add(i)}><b>{i.code}</b> {i.name} <small className="muted">{i.brand} · {i.fits} · {i.stock[doc.godown] || 0} in {doc.godown} · {+i.price > 0 ? rs(i.price) : 'no selling price'}</small></button></li>)}</ul>}
    </div>

    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part</th><th className="r">Stock</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Disc %</th><th className="r">Net</th><th></th></tr></thead>
      <tbody>{doc.lines.map((l, i) => { const it = I[l.itemId], st = it.stock[doc.godown] || 0; return <tr key={l.itemId}>
        <td><b>{it.code}</b><br /><small className="muted">{it.name} · {it.fits}</small></td>
        <td className={'r ' + (st < l.qty ? 'red' : '')}>{st}</td>
        <td className="r"><input type="number" min="0" value={l.qty} onChange={e => setLine(i, { qty: e.target.value === '' ? '' : Math.max(0, +e.target.value) })} className={!(+l.qty > 0) ? 'invalid' : ''} aria-label={it.code + ' quantity'} /></td>
        <td className="r"><input type="number" min="0" value={l.price} onChange={e => setLine(i, { price: e.target.value === '' ? '' : Math.max(0, +e.target.value) })} className={!(+l.price > 0) ? 'invalid' : ''} placeholder="Rate" title={!(+it.price > 0) ? 'No selling price set for this part (set it on the part in Inventory)' : ''} aria-label={it.code + ' rate'} />{doc.partnerId && (() => { const ls = lastSoldTo(s, doc.partnerId, l.itemId); return ls && <><br /><small className="muted" title={`${ls.ref} · rate ${ls.list}, ${ls.disc}% off`}>last {rs(ls.net)} · {fmtDate(ls.date)}</small></> })()}</td>
        <td className="r"><input type="number" min="0" max="50" value={l.disc} onChange={e => setLine(i, { disc: e.target.value === '' ? '' : Math.max(0, +e.target.value) })} aria-label={it.code + ' discount'} /></td>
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

function DocView({ id, onClose, onEdit, onReturn, embed }) {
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
  const R = d.kind === 'SO' ? routeOf(s, d) : [], st = curStep(s, d), sreq = d.kind === 'SO' && st?.kind === 'pack' && openReq(s, d.id), mayAct = canActStep(user, st, d), editing = mayAct && st.editQty && !sreq
  const packed = children.some(x => x.kind === 'DC'), packAt = R.findIndex(x => x.kind === 'pack')
  const showStock = d.kind === 'SO' && st && st.kind !== 'bill'
  const edited = Object.entries(qty).filter(([k, v]) => v !== '' && +v !== d.lines.find(l => l.itemId === k)?.qty)
  const flags = d.kind === 'SO' && st && (st.role === 'Owner' || user.role === 'Supervisor') ? needsOwner(s, d) : []
  const supChoice = d.kind === 'SO' && st?.kind === 'review' && user.role === 'Supervisor' && mayAct, target = supChoice ? sendTarget(s, d) : null
  const ownerOk = d.approvals?.some(x => x.role === 'Owner' && x.action === 'Approved')
  const stepLabels = [...R.map((x, i) => (R.filter(y => stepTitle(y) === stepTitle(x)).length > 1 ? stepTitle(x) + (i > packAt ? ' (after packing)' : '') : stepTitle(x))), 'Invoiced']
  const done = () => { setQty({}) }

  const Wrap = embed ? Panel : Drawer
  return <Wrap wide title={`${label} ${d.no}`} sub={`${c?.name} · ${fmtDate(d.date)} · ${godownName(s, d.godown)}${d.payMode === 'cash' ? ' · Cash sale' : ''}`} onClose={onClose}
    foot={<>
      {d.kind === 'QT' && d.status === 'Open' && <><Btn onClick={() => onEdit(d)}>Edit</Btn><Btn kind="primary" onClick={() => actions.quoteToOrder(d.id)}>Convert to sales order</Btn></>}
      {d.kind === 'SO' && sreq && <span className="muted">{sreq.no} — packed by {sreq.by}, waiting for {sreq.status === 'Pending Owner' ? 'the owner' : 'the supervisor'} before stock leaves</span>}
      {d.kind === 'SO' && mayAct && !sreq && <>
        {st.kind === 'pack' && <><input className="reason" placeholder="Vehicle no." value={veh.vehicle} onChange={e => setVeh({ ...veh, vehicle: e.target.value })} aria-label="Vehicle number" /><input className="reason" placeholder="Driver" value={veh.driver} onChange={e => setVeh({ ...veh, driver: e.target.value })} aria-label="Driver" /></>}
        {!packed && <><input className="reason" placeholder="Reason to reject" value={reason} onChange={e => setReason(e.target.value)} aria-label="Reason to reject" />
          <Btn kind="danger" onClick={() => actions.reject(d.id, reason || 'No reason given')}>Reject</Btn></>}
        {edited.length > 0 && <Btn onClick={() => actions.saveOrderQty(d.id, qty) && done()}>Save qty only</Btn>}
        {supChoice ? <>
          <Btn onClick={() => actions.approve(d.id, { qty, to: 'owner' }) && done()}>Ask owner</Btn>
          {target != null && <Btn kind="primary" disabled={flags.length > 0 && !ownerOk} title={flags.length && !ownerOk ? 'Over a limit — the owner has to approve' : ''} onClick={() => actions.approve(d.id, { qty }) && done()}>Approve → {stepTitle(R[target]).replace(/ (approves|packs|invoices)$/, '')}{R[target].kind === 'pack' ? ' (pack)' : R[target].kind === 'bill' ? ' (bill)' : ''}{edited.length ? ` · ${edited.length} change${edited.length > 1 ? 's' : ''}` : ''}</Btn>}
        </> : <Btn kind="primary" onClick={() => actions.approve(d.id, { ...veh, qty }) && done()}>{actLabel(st)}{edited.length ? ` with ${edited.length} change${edited.length > 1 ? 's' : ''}` : ''}</Btn>}
      </>}
      {d.kind === 'SO' && st && !mayAct && !sreq && <span className="muted">{d.askOwner && user.role === 'Supervisor' ? 'You asked the owner — waiting for the owner.' : `Waiting for ${stepTitle(st).replace(/ (approves|packs|invoices)$/, '')}. Switch role in the sidebar to act.`}</span>}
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
  </Wrap>
}

// sales return = credit note against one invoice
function ReturnForm({ preset, onClose }) {
  const { state: s, user, actions } = useStore()
  const P = partnerMap(s), I = itemMap(s), v = s.company.vat
  const invoices = s.docs.filter(d => d.kind === 'INV' && d.opening == null && d.lines.length && (user.role !== 'Salesman' || d.salesmanId === user.id)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200)
  const [invId, setInvId] = useState(preset || ''), [reason, setReason] = useState('')
  const [custId, setCustId] = useState(() => s.docs.find(d => d.id === preset)?.partnerId || '')
  const custs = [...new Set(invoices.map(d => d.partnerId))].map(id => P[id]).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name))
  const inv = s.docs.find(d => d.id === invId)
  const back = itemId => sum(s.docs.filter(d => d.kind === 'SR' && d.baseId === invId).flatMap(d => d.lines).filter(l => l.itemId === itemId), l => l.qty)
  const [lines, setLines] = useState({})
  const rows = inv ? inv.lines.map(l => ({ ...l, left: l.qty - back(l.itemId), ...(lines[l.itemId] || { qty: 0, restock: true }) })) : []
  const preview = { lines: rows.map(r => ({ ...r, qty: r.qty })), opening: undefined }
  const credit = docTotals({ lines: rows.map(r => ({ qty: lines[r.itemId]?.qty || 0, price: r.price, disc: r.disc })) }, v).total
  const set = (id, p) => setLines(x => ({ ...x, [id]: { qty: 0, restock: true, ...x[id], ...p } }))
  return <Drawer wide title={STOCK_DECIDERS.includes(user.role) ? "New sales return" : "Stock back"} sub={STOCK_DECIDERS.includes(user.role) ? "Credit note against an invoice" : "Goes to the supervisor — the credit note is made when it is approved"} onClose={onClose}
    foot={<><span className="tot">Credit to customer <b>{rs2(credit)}</b></span><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!credit} onClick={() => actions.salesReturn({ invoiceId: invId, reason, lines: rows.map(r => ({ itemId: r.itemId, qty: lines[r.itemId]?.qty || 0, restock: lines[r.itemId]?.restock ?? true })) }) && onClose()}>{STOCK_DECIDERS.includes(user.role) ? 'Post credit note' : 'Submit for approval'}</Btn></>}>
    <div className="form2"><Field label="Customer" hint="A return is against one of this customer's invoices"><CustomerSelect value={custId} customers={custs} allowNew={false} placeholder="All customers" onChange={id => { setCustId(id); setInvId(''); setLines({}) }} /></Field>
    <Field label="Invoice"><select value={invId} onChange={e => { setInvId(e.target.value); setLines({}); const d = s.docs.find(x => x.id === e.target.value); if (d) setCustId(d.partnerId) }} aria-label="Invoice"><option value="">Choose the invoice…</option>{invoices.filter(d => !custId || d.partnerId === custId).map(d => <option key={d.id} value={d.id}>{d.no} · {fmtDate(d.date)} · {P[d.partnerId]?.name} · {rs(docTotals(d, v).total)}</option>)}</select></Field></div>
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
