import { useEffect, useMemo, useState } from 'react'
import { FX_SNAPSHOT } from '../lib/fxSnapshot.js'
import { useStore } from '@shared/store/store.jsx'
import { NAV } from '../nav.js'
import { docTotals, aging, customerBalance, totalStock, partnerMap, needsOwner } from '@shared/store/calc.js'
import { short, rs, sum, todayISO, addDays, daysBetween, fmtDate } from '@shared/lib/format.js'
import { Card, Badge, Btn } from '../components/ui.jsx'
import { salesmen, userName, users } from '@shared/store/calc.js'
import { routeOf } from '@shared/store/route.js'

const can = (role, page) => NAV.find(n => n.id === page)?.roles.includes(role)

// ---------- Attention required ----------
export function Attention({ go }) {
  const { state: s, user } = useStore()
  const items = useMemo(() => {
    const t = todayISO(), P = partnerMap(s), out = []
    const push = (sev, title, detail, label, page, intent) => out.push({ sev, title, detail, label, page, intent })
    const so = s.docs.filter(d => d.kind === 'SO')
    const ownerQ = so.filter(d => d.status === 'Pending Owner')
    if (ownerQ.length) push(3, `${ownerQ.length} order${ownerQ.length > 1 ? 's' : ''} need owner approval`, ownerQ.map(d => `${d.no} ${P[d.partnerId]?.name}`).join(' · '), user.role === 'Owner' ? 'Review' : 'View', 'sales', 'pending-owner')
    const lc = s.imports.filter(i => i.stage !== 'Received' && i.lc.expiry && daysBetween(t, i.lc.expiry) <= 30)
    lc.forEach(i => push(daysBetween(t, i.lc.expiry) <= 15 ? 3 : 2, `LC ${i.lc.no} expires in ${daysBetween(t, i.lc.expiry)} days`, `${i.no} is still "${i.stage}" — ship and present documents before expiry or ask ${i.lc.bank} to extend`, 'Open import', 'imports'))
    const over = s.partners.filter(p => p.type === 'C' && p.creditLimit > 0 && customerBalance(s, p.id) > p.creditLimit)
    if (over.length) push(2, `${over.length} customer${over.length > 1 ? 's' : ''} over credit limit`, over.map(p => `${p.name} (${short(customerBalance(s, p.id) - p.creditLimit)} over)`).join(' · '), 'See balances', 'partners')
    const old = s.partners.filter(p => p.type === 'C').map(p => ({ p, v: aging(s, p.id)['90+'] })).filter(x => x.v > 0).sort((a, b) => b.v - a.v)
    if (old.length) push(3, `${short(sum(old, x => x.v))} unpaid for 90+ days`, old.slice(0, 3).map(x => `${x.p.name} ${short(x.v)}`).join(' · ') + (old.length > 3 ? ` +${old.length - 3} more` : ''), 'Aging report', 'reports', 'report:AR Aging Details')
    const inbound = new Set(s.imports.filter(i => i.stage !== 'Received').flatMap(i => i.lines.map(l => l.itemId)))
    const dry = s.items.filter(i => totalStock(i) <= i.reorder && !inbound.has(i.id))
    if (dry.length) push(2, `${dry.length} part${dry.length > 1 ? 's' : ''} low with nothing on order`, dry.slice(0, 4).map(i => `${i.code} (${totalStock(i)} left)`).join(' · '), 'Reorder', 'inventory', 'low-stock')
    const noCost = s.imports.filter(i => ['At customs', 'Cleared'].includes(i.stage) && !i.expenses.some(e => +e.amt))
    noCost.forEach(i => push(2, `${i.no} at customs with no clearing costs entered`, 'Landed cost will be understated when it is received', 'Enter costs', 'imports'))
    const toBill = so.filter(d => d.status === 'To Bill')
    if (toBill.length) push(1, `${toBill.length} packed order${toBill.length > 1 ? 's' : ''} not yet invoiced`, 'Goods leaving without a VAT invoice is an IRD problem', 'Bill now', 'sales', 'to-bill')
    const stuck = so.filter(d => d.step != null && !['Pending Owner', 'To Bill'].includes(d.status) && daysBetween(d.date, t) >= 1)
    if (stuck.length) push(1, `${stuck.length} order${stuck.length > 1 ? 's' : ''} waiting more than a day`, stuck.map(d => `${d.no} at "${d.status}"`).join(' · '), 'Chase', 'sales', stuck[0].status === 'To Pick' ? 'to-pick' : null)
    if (new Date().getHours() >= 10) {
      const idle = salesmen(s, true).filter(u => !s.visits.some(v => v.salesmanId === u.id && v.date === t))
      if (idle.length) push(1, `${idle.map(u => u.name).join(', ')} not checked in today`, 'No shop visit recorded since morning', 'Field map', 'field')
    }
    const dueRec = (s.recurring || []).filter(r => r.active && r.next <= t)
    if (dueRec.length) push(1, `${dueRec.length} recurring expense${dueRec.length > 1 ? 's' : ''} due`, dueRec.map(r => r.name).join(' · '), 'Create', 'imports', 'recurring')
    const prq = (s.purchaseRequests || []).filter(r => r.status === 'Pending')
    if (prq.length && user.role === 'Owner') push(2, `${prq.length} purchase request${prq.length > 1 ? 's' : ''} waiting for approval`, prq.map(r => r.no + ' from ' + r.by).join(' · '), 'Review', 'imports', 'requests')
    const thin = s.items.filter(i => i.price < i.cost * 1.08)
    if (thin.length) push(1, `${thin.length} part${thin.length > 1 ? 's' : ''} priced under 8% above cost`, thin.slice(0, 4).map(i => i.code).join(' · '), 'Check prices', 'inventory')
    return out.filter(x => can(user.role, x.page)).sort((a, b) => b.sev - a.sev)
  }, [s, user])
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, 6)

  return <Card title={<>Attention required {items.length > 0 && <span className="count">{items.length}</span>}</>} className="attn">
    {!items.length ? <p className="allclear">All clear — nothing needs you right now.</p> : <ul>
      {shown.map((x, i) => <li key={i} className={'sev' + x.sev}>
        <div><b>{x.title}</b><small>{x.detail}</small></div>
        <button className="btn sm" onClick={() => go(x.page, x.intent)}>{x.label}</button>
      </li>)}
    </ul>}
    {items.length > 6 && <button className="linkbtn" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
  </Card>
}

// ---------- Quick links ----------
const LINKS = [
  { label: 'New sales order', page: 'sales', intent: 'new-so', icon: 'M12 5v14M5 12h14' },
  { label: 'New quotation', page: 'sales', intent: 'new-qt', icon: 'M7 3h7l5 5v13H7zM14 3v5h5' },
  { label: 'Record receipt', page: 'transactions', intent: 'receipt', icon: 'M3 7h18v10H3zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z' },
  { label: 'Record payment', page: 'transactions', intent: 'payment', roles: ['Owner', 'Accountant'], icon: 'M3 7h18v10H3zM7 12h10M14 9l3 3-3 3' },
  { label: 'Record expense', page: 'imports', intent: 'new-expense', roles: ['Owner', 'Accountant'], icon: 'M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6' },
  { label: 'New purchase order', page: 'imports', intent: 'new-import', icon: 'M2 17h20M5 17l-1-6h16l-1 6M8 11V5h8v6' },
  { label: 'Add part', page: 'inventory', intent: 'new-item', icon: 'M21 8l-9-5-9 5v8l9 5 9-5zM12 8v8M8 12h8' },
  { label: 'Low stock', page: 'inventory', intent: 'low-stock', icon: 'M12 3v14M6 11l6 6 6-6M4 21h16' },
  { label: 'Customer dues', page: 'reports', intent: 'report:AR Aging Summary', icon: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z' },
  { label: 'Profit & loss', page: 'reports', intent: 'report:Profit and Loss', icon: 'M4 20V10m6 10V4m6 16v-7m4 7H2' },
  { label: 'Day book', page: 'accounts', icon: 'M4 4h16v16H4zM4 9h16M9 9v11' },
  { label: 'Field map', page: 'field', icon: 'M12 21s-7-6.2-7-11.5a7 7 0 1 1 14 0C19 14.8 12 21 12 21z' },
  { label: 'VAT summary', page: 'reports', intent: 'report:VAT Summary (Nepal)', icon: 'M5 19L19 5M7 7h.01M17 17h.01' },
  { label: 'Reports centre', page: 'reports', icon: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z' },
]
export function QuickLinks({ go }) {
  const { user } = useStore()
  return <Card title="Quick links" className="quick">
    <div className="qgrid">{LINKS.filter(l => can(user.role, l.page) && (!l.roles || l.roles.includes(user.role))).map(l => <button key={l.label} onClick={() => go(l.page, l.intent)}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={l.icon} /></svg>{l.label}
    </button>)}</div>
  </Card>
}

// ---------- Recent activity ----------
const KINDS = [['all', 'All'], ['sales', 'Sales'], ['money', 'Money'], ['stock', 'Stock & imports'], ['field', 'Field']]
export function RecentActivity({ go }) {
  const { state: s } = useStore()
  const [kind, setKind] = useState('all'), [n, setN] = useState(12)
  const feed = useMemo(() => {
    const P = partnerMap(s), ev = [], name = id => userName(s, id)
    const e = (date, time, k, text, who, page, amt) => ev.push({ date, time: time || '', k, text, who, page, amt })
    s.log.forEach(l => { const [d, t] = l.at.split(' '); e(d, t, /receipt|RC-|PV-/i.test(l.text) ? 'money' : /IMP|GRN|stock|Moved|transfer|part/i.test(l.text) ? 'stock' : /Check|route/i.test(l.text) ? 'field' : 'sales', l.text, l.who, /IMP|GRN/.test(l.text) ? 'imports' : /Moved|added|updated/.test(l.text) ? 'inventory' : /Check|route/i.test(l.text) ? 'field' : /receipt|RC-|PV-/i.test(l.text) ? 'transactions' : 'sales') })
    const logged = s.log.map(l => l.text).join(' ')
    s.docs.filter(d => d.opening == null && !logged.includes(d.no)).forEach(d => {
      if (d.kind === 'INV') e(d.date, '', 'sales', `${d.no} invoiced to ${P[d.partnerId]?.name}`, 'Billing', 'sales', docTotals(d).total)
      if (d.kind === 'QT') e(d.date, '', 'sales', `${d.no} quotation for ${P[d.partnerId]?.name}`, name(d.salesmanId), 'sales', docTotals(d).total)
      if (d.kind === 'SO' && d.status !== 'Invoiced') e(d.date, '', 'sales', `${d.no} order from ${P[d.partnerId]?.name} — now ${d.status.toLowerCase()}`, name(d.salesmanId), 'sales', docTotals(d).total)
    })
    s.payments.filter(p => !logged.includes(p.no)).forEach(p => e(p.date, '', 'money', p.kind === 'in' ? `${p.no} received from ${P[p.partnerId]?.name} by ${p.mode.toLowerCase()}` : `${p.no} paid to ${P[p.partnerId]?.name} (${p.mode})`, p.kind === 'in' ? 'Accounts' : 'Owner', 'transactions', p.kind === 'in' ? p.amount : -p.amount))
    s.imports.forEach(i => {
      if (!logged.includes(i.no)) e(i.date, '', 'stock', `${i.no} import order sent to ${P[i.supplierId]?.name}`, 'Owner', 'imports')
      if (i.receivedOn && !logged.includes('GRN ' + i.no) && !logged.includes(i.no + ' received')) e(i.receivedOn, '', 'stock', `${i.no} received into ${i.godown}`, 'Store', 'imports')
    })
    s.visits.forEach(v => {
      e(v.date, v.in, 'field', `Checked in at ${P[v.partnerId]?.name}`, name(v.salesmanId), 'field')
      if (v.out) e(v.date, v.out, 'field', `Left ${P[v.partnerId]?.name} — ${v.outcome.toLowerCase()}`, name(v.salesmanId), 'field')
    })
    return ev.sort((a, b) => (b.date + (b.time || '99')).localeCompare(a.date + (a.time || '99')))
  }, [s])
  const list = feed.filter(x => kind === 'all' || x.k === kind)
  const t = todayISO(), day = d => d === t ? 'Today' : d === addDays(t, -1) ? 'Yesterday' : fmtDate(d)
  let last = null

  return <Card title="Recent activity" className="feed" action={<div className="chips">{KINDS.map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setN(12) }}>{l}</button>)}</div>}>
    <ol>{list.slice(0, n).map((x, i) => { const head = x.date !== last ? day(x.date) : null; last = x.date; return <li key={i}>
      {head && <h5>{head}</h5>}
      <button onClick={() => go(x.page)} className={'ev ' + x.k}>
        <span className="dot" /><span className="tm">{x.time || '—'}</span>
        <span className="tx">{x.text}<small>{x.who}</small></span>
        {x.amt != null && <b className={x.amt < 0 ? 'red' : ''}>{rs(x.amt)}</b>}
      </button>
    </li> })}</ol>
    {list.length > n && <button className="linkbtn" onClick={() => setN(n + 15)}>Show more</button>}
  </Card>
}

// ---------- Foreign exchange (Nepal Rastra Bank) ----------
export function ForexCard() {
  const { state: s } = useStore()
  const [fx, setFx] = useState(null)
  useEffect(() => { fetch('api/forex').then(r => r.ok ? r.json() : null).then(j => setFx(j?.ok ? j : FX_SNAPSHOT)).catch(() => setFx(FX_SNAPSHOT)) }, [])
  const d = fx || FX_SNAPSHOT, inr = d.rates.find(r => r.iso3 === 'INR')
  return <Card title="Foreign exchange rates" className="fx" action={<span className="muted small">NRB · {fmtDate(d.date)}{d.snapshot ? ' (saved)' : d.stale ? ' (last fetched)' : ''}</span>}>
    <div className="scroll"><table className="tbl fxt"><thead><tr><th>Currency</th><th className="r">Unit</th><th className="r">Buy</th><th className="r">Sell</th><th className="r">Change</th></tr></thead>
      <tbody>{d.rates.map(r => { const ch = r.prevBuy ? r.buy - r.prevBuy : null; return <tr key={r.iso3}>
        <td><b className="iso">{r.iso3}</b> <small className="muted">{r.name}</small></td><td className="r">{r.unit}</td>
        <td className="r">{r.buy.toFixed(2)}</td><td className="r">{r.sell.toFixed(2)}</td>
        <td className={'r ' + (ch > 0 ? 'red' : ch < 0 ? 'green' : 'muted')}>{ch == null ? '—' : ch === 0 ? '0.00' : (ch > 0 ? '▲ ' : '▼ ') + Math.abs(ch).toFixed(2)}</td></tr> })}</tbody></table></div>
    <p className="muted small">Rupees (NPR) per unit shown. {inr && `INR is pegged: ₹100 = Rs ${inr.buy.toFixed(2)} — your landing cost uses ₹1 = Rs ${s.company.inrRate}.`} {d.snapshot && 'Live rates load when Karobar Khata runs on its own server.'}</p>
  </Card>
}

// Owner: what waits for him, what waits for the supervisor (he can do it too — the supervisor is then told), what the supervisor did.
// Supervisor: just what waits for him.
export function ApprovalDesk({ go }) {
  const { state: s, user } = useStore()
  const owner = user.role === 'Owner'
  const P = partnerMap(s)
  const data = useMemo(() => {
    const so = s.docs.filter(d => d.kind === 'SO' && d.step != null)
    const stepOf = d => routeOf(s, d)[d.step]
    const row = (key, what, title, sub, open, at) => ({ key, what, title, sub, open, at })
    const openOrder = d => () => go('sales', 'open:' + d.id)
    const orders = (pred, why) => so.filter(d => pred(stepOf(d), d)).map(d => row(d.id, 'Order', `${d.no} · ${P[d.partnerId]?.name}`, `${why(stepOf(d), d)} · ${rs(docTotals(d, s.company.vat).total)}`, openOrder(d), d.date))
    const reqs = st => (s.stockReqs || []).filter(q => q.status === st).map(q => row(q.id, q.kind === 'out' ? 'Stock out' : 'Stock back', `${q.no} · ${P[q.partnerId]?.name}`, `entered by ${q.by} · ${q.at}`, () => go('inventory', 'stock-approvals'), q.at))
    const exps = (s.fieldExpenses || []).filter(e => e.status === 'Pending').map(e => row(e.id, 'Expense', `${e.no} · ${userName(s, e.salesmanId)}`, `${e.category} · ${rs(e.amount)}`, () => go('field', 'field-expenses'), e.date))
    const forOwner = [...orders((st, d) => st.kind === 'review' && st.role === 'Owner' && (d.askOwner || owner), (st, d) => d.askOwner ? 'supervisor asked you' : 'owner approval'), ...reqs('Pending Owner')]
    const forSup = [...orders(st => st.kind === 'review' && st.role === 'Supervisor', () => 'supervisor approval'), ...reqs('Pending Supervisor'), ...exps]
    // what the supervisor did (last 7 days)
    const from = addDays(todayISO(), -7), did = []
    s.docs.filter(d => d.kind === 'SO').forEach(d => (d.approvals || []).filter(a => a.role === 'Supervisor' && a.at >= from).forEach(a => did.push({ at: a.at, text: `${a.action} ${d.no} · ${P[d.partnerId]?.name}${a.note ? ' — ' + a.note : ''}`, open: openOrder(d) })))
    ;(s.stockReqs || []).forEach(q => q.log.filter(x => x.role === 'Supervisor' && x.at >= from).forEach(x => did.push({ at: x.at, text: `${x.action} ${q.no} (${q.kind === 'out' ? 'stock out' : 'stock back'})${x.note ? ' — ' + x.note : ''}`, open: () => go('inventory', 'stock-approvals') })))
    ;(s.fieldExpenses || []).filter(e => e.decidedBy && users(s).find(u => u.name === e.decidedBy)?.role === 'Supervisor' && (e.decidedAt || e.date) >= from).forEach(e => did.push({ at: e.decidedAt || e.date, text: `${e.status} ${e.no} · ${userName(s, e.salesmanId)} ${e.category.toLowerCase()} ${rs(e.amount)}`, open: () => go('field', 'field-expenses') }))
    did.sort((a, b) => b.at.localeCompare(a.at))
    return { forOwner, forSup, did }
  }, [s, user])
  const List = ({ rows, empty, act }) => !rows.length ? <p className="muted small">{empty}</p> : <ul className="desk">{rows.slice(0, 8).map(r => <li key={r.key}>
    <div><Badge tone="warn">{r.what}</Badge> <b>{r.title}</b><br /><small className="muted">{r.sub}</small></div><Btn className="sm" kind={act ? 'primary' : undefined} onClick={r.open}>{act ? 'Open' : 'View'}</Btn></li>)}
    {rows.length > 8 && <li className="muted small">+{rows.length - 8} more</li>}</ul>
  if (!owner) return <Card title={<>Waiting for you {data.forSup.length > 0 && <span className="count">{data.forSup.length}</span>}</>} className="desk-card">
    <List rows={[...data.forSup, ...data.forOwner.filter(r => r.what === 'Order' && !s.docs.find(d => d.id === r.key)?.askOwner)]} empty="Nothing waiting for you." act />
  </Card>
  return <div className="desk-grid">
    <Card title={<>Waiting for you {data.forOwner.length > 0 && <span className="count">{data.forOwner.length}</span>}</>} className="desk-card"><List rows={data.forOwner} empty="Nothing waiting for you." act /></Card>
    <Card title={<>Waiting for the supervisor {data.forSup.length > 0 && <span className="count">{data.forSup.length}</span>}</>} className="desk-card">
      <p className="muted small" style={{ marginTop: 0 }}>You can do any of these — it leaves the supervisor's list and he is told.</p><List rows={data.forSup} empty="The supervisor has nothing pending." act /></Card>
    <Card title="What the supervisor did" className="desk-card">
      {!data.did.length ? <p className="muted small">Nothing in the last 7 days.</p> : <ul className="desk did">{data.did.slice(0, 10).map((x, i) => <li key={i} onClick={x.open} className="click"><small className="muted">{x.at}</small> {x.text}</li>)}</ul>}
    </Card>
  </div>
}
