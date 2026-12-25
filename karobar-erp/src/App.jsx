import { useEffect, useMemo, useState } from 'react'
import { useStore } from './store/store.jsx'
import { users } from './store/calc.js'
import { docTotals } from './store/calc.js'
import { rs, fmtDate } from './lib/format.js'
import { setIntent } from './lib/intent.js'
import { SALESMAN_APP } from './lib/app.js'
import Dashboard from './modules/Dashboard.jsx'
import Sales from './modules/Sales.jsx'
import Transactions from './modules/Transactions.jsx'
import Purchase from './modules/Purchase.jsx'
import Inventory from './modules/Inventory.jsx'
import FieldSales from './modules/FieldSales.jsx'
import Finance from './modules/Finance.jsx'
import Reports from './modules/Reports.jsx'
import Settings from './modules/Settings.jsx'
import { ThemeToggle } from './components/Appearance.jsx'
import { Bell } from './components/Notifications.jsx'
import Salesmen, { SalesmanForm } from './modules/Salesmen.jsx'

const ALL = ['Owner']
// the salesman phone app is the same code built with VITE_APP=salesman: only his screens, bottom tabs, no role switcher
const SM_TABS = [['field', 'My day'], ['sales', 'Orders'], ['partners', 'Customers'], ['inventory', 'Stock']]
const SM_KEY = 'karobar-salesman'
const savedSalesman = () => { try { return localStorage.getItem(SM_KEY) || '' } catch { return '' } }
export const NAV = [
  { id: 'cockpit', label: 'Cockpit', icon: 'M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z', C: Dashboard, roles: [...ALL, 'Supervisor', 'Accountant'] },
  { id: 'transactions', label: 'Transactions', icon: 'M3 7h18v10H3zM7 12h.01M17 12h.01M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', C: Transactions, roles: [...ALL, 'Salesman', 'Billing', 'Accountant'] },
  { id: 'imports', label: 'Purchase', icon: 'M2 17h20M5 17l-1-6h16l-1 6M8 11V5h8v6M12 5V2', C: Purchase, roles: [...ALL, 'Store', 'Accountant'] },
  { id: 'sales', label: 'Sales', icon: 'M3 3h2l2.4 12.2a2 2 0 0 0 2 1.8h8.2a2 2 0 0 0 2-1.6L21 8H6M9 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm9 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2z', C: Sales, roles: [...ALL, 'Supervisor', 'Salesman', 'Store', 'Billing', 'Accountant'] },
  { id: 'inventory', label: 'Inventory', icon: 'M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8', C: Inventory, roles: [...ALL, 'Supervisor', 'Salesman', 'Store', 'Billing'] },
  { id: 'partners', label: 'Customers', parent: 'sales', hidden: true, C: p => <Sales {...p} start="customers" />, roles: [...ALL, 'Supervisor', 'Salesman', 'Billing', 'Accountant'] },
  { id: 'salesmen', label: 'Salesmen', icon: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1M16 14l2 2 4-4', C: Salesmen, roles: [...ALL, 'Supervisor'] },
  { id: 'salesman-new', label: 'New salesman', parent: 'salesmen', hidden: true, C: SalesmanForm, roles: [...ALL, 'Supervisor'] },
  { id: 'field', label: 'Field sales', icon: 'M12 21s-7-6.2-7-11.5a7 7 0 1 1 14 0C19 14.8 12 21 12 21zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', C: FieldSales, roles: [...ALL, 'Supervisor', 'Salesman'] },
  { id: 'accounts', label: 'Accounts', icon: 'M4 4h16v16H4zM4 9h16M9 9v11', C: Finance, roles: [...ALL, 'Billing', 'Accountant'] },
  { id: 'reports', label: 'Reports', icon: 'M4 20V10m6 10V4m6 16v-7m4 7H2', C: Reports, roles: [...ALL, 'Supervisor', 'Accountant'] },
  { id: 'settings', label: 'Settings', icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z', C: Settings, roles: ALL },
]

const Icon = ({ d }) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>

export default function App() {
  const { state, user, setUserId } = useStore()
  if (SALESMAN_APP && (user.role !== 'Salesman' || savedSalesman() !== user.id)) return <PickSalesman onPick={id => { try { localStorage.setItem(SM_KEY, id) } catch { /* ignore */ } location.hash = 'field'; setUserId(id) }} />
  return <Shell />
}

// first launch of the salesman app: choose who you are (the backend will replace this with a sign-in)
function PickSalesman({ onPick }) {
  const { state } = useStore()
  const list = users(state).filter(u => u.role === 'Salesman' && u.active !== false)
  return <div className="smpick">
    <div className="smpick-card">
      <div className="brand"><span className="mark">KK</span><div><b>Karobar Khata</b><small>Salesman app</small></div></div>
      <h1>Who are you?</h1>
      <p className="muted">Pick your name to see your route for today.</p>
      <div className="smpick-list">{list.map(u => <button key={u.id} type="button" onClick={() => onPick(u.id)}><b>{u.name}</b><small>{(state.routes || []).filter(r => r.salesmanId === u.id).map(r => r.name).join(' · ') || 'No route yet'}</small></button>)}</div>
    </div>
  </div>
}

function Shell() {
  const { state, user, setUserId, toast } = useStore()
  const allowed = NAV.filter(n => n.roles.includes(user.role) && (!SALESMAN_APP || SM_TABS.some(([id]) => id === n.id)))
  const home = SALESMAN_APP ? 'field' : (allowed.find(n => n.id === 'cockpit') || allowed.find(n => n.id === 'sales') || allowed[0]).id
  const read = () => { const h = location.hash.slice(1); return allowed.find(n => n.id === h) ? h : home }
  const [page, setPage] = useState(read), [visit, setVisit] = useState(0)
  const [menu, setMenu] = useState(false)
  const [q, setQ] = useState('')

  useEffect(() => { const f = () => setPage(read()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) })
  useEffect(() => { if (!allowed.find(n => n.id === page)) go(home) }, [user.role])
  // going somewhere with an intent restarts that page, so it opens what was asked even if you are already on it
  const go = (id, intent) => { setIntent(intent || null); location.hash = id; setPage(id); if (intent) setVisit(v => v + 1); setMenu(false); setQ('') }
  const Cur = NAV.find(n => n.id === page)?.C || Dashboard

  // global search across items, partners and documents
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase(); if (t.length < 2) return []
    const P = Object.fromEntries(state.partners.map(p => [p.id, p]))
    return [
      ...state.items.filter(i => (i.code + ' ' + i.name + ' ' + i.brand + ' ' + i.fits).toLowerCase().includes(t)).slice(0, 6).map(i => ({ k: i.id, type: 'Item', title: i.code + ' · ' + i.name, sub: i.brand + ' · ' + i.fits, to: 'inventory' })),
      ...state.partners.filter(p => (p.name + ' ' + p.town).toLowerCase().includes(t)).slice(0, 5).map(p => ({ k: p.id, type: p.type === 'C' ? 'Customer' : 'Vendor', title: p.name, sub: p.town, to: p.type === 'C' ? 'partners' : 'imports' })),
      ...state.docs.filter(d => d.no.toLowerCase().includes(t)).slice(0, 5).map(d => ({ k: d.id, type: d.kind, title: d.no, sub: P[d.partnerId]?.name + ' · ' + fmtDate(d.date) + ' · ' + rs(docTotals(d, state.company.vat).total), to: 'sales' })),
    ].filter(h => allowed.some(n => n.id === h.to))
  }, [q, state, allowed])

  if (SALESMAN_APP) return (
    <div className="shell smapp">
      <div className="main">
        <div className="top">
          <div className="gsearch">
            <input type="search" placeholder="Search part, customer, order…" value={q} onChange={e => setQ(e.target.value)} aria-label="Global search" />
            {hits.length > 0 && <ul className="hits">{hits.map(h => <li key={h.k}><button onClick={() => go(h.to)}><i>{h.type}</i><b>{h.title}</b><small>{h.sub}</small></button></li>)}</ul>}
          </div>
          <Bell go={go} />
          <ThemeToggle />
          <button type="button" className="themebtn me-btn" aria-label={`${user.name} — switch salesman`} title="Not you? Switch" onClick={() => { try { localStorage.removeItem(SM_KEY) } catch { /* ignore */ } setUserId('u1') }}>{user.name.split(' ').map(w => w[0]).join('').slice(0, 2)}</button>
        </div>
        <main><Cur go={go} key={user.id + ':' + visit} /></main>
      </div>
      <nav className="tabbar" aria-label="Main">{SM_TABS.map(([id, label]) => { const n = NAV.find(x => x.id === id); const on = page === id || (id === 'sales' && page === 'sales')
        return <a key={id} href={'#' + id} className={on ? 'on' : ''} onClick={e => { e.preventDefault(); go(id) }}><Icon d={id === 'partners' ? 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M17 3.5a4 4 0 0 1 0 7.5M22 21v-1a6 6 0 0 0-4-5.6' : n.icon} /><span>{label}</span></a> })}</nav>
      {toast && <div className={`toast ${toast.ok ? '' : 'bad'}`} role="status">{toast.text}</div>}
    </div>
  )
  return (
    <div className={`shell ${menu ? 'menu-open' : ''}`}>
      <nav className="side">
        <div className="brand"><span className="mark">EAD</span><div><b>Karobar Khata</b><small>Eastern Auto Distributors</small></div></div>
        <ul>{allowed.filter(n => !n.hidden).map(n => <li key={n.id}><a href={'#' + n.id} className={page === n.id || NAV.find(x => x.id === page)?.parent === n.id ? 'on' : ''} onClick={e => { e.preventDefault(); go(n.id) }}><Icon d={n.icon} />{n.label}</a></li>)}</ul>
        <div className="who">
          <label htmlFor="role">Viewing as</label>
          <select id="role" value={user.id} onChange={e => setUserId(e.target.value)}>
            {users(state).map(u => <option key={u.id} value={u.id}>{u.role === u.name ? u.role : `${u.name} — ${u.role}`}{u.active === false ? ' (inactive)' : ''}</option>)}
          </select>
          <small>Switch roles to see each person's screens and approval buttons.</small>
        </div>
      </nav>
      <div className="main">
        <div className="top">
          <button className="burger" aria-label="Menu" onClick={() => setMenu(!menu)}><Icon d="M3 6h18M3 12h18M3 18h18" /></button>
          <div className="gsearch">
            <input type="search" placeholder="Search part no., customer, SO/INV number…" value={q} onChange={e => setQ(e.target.value)} aria-label="Global search" />
            {hits.length > 0 && <ul className="hits">{hits.map(h => <li key={h.k}><button onClick={() => go(h.to)}><i>{h.type}</i><b>{h.title}</b><small>{h.sub}</small></button></li>)}</ul>}
          </div>
          <span className="me"><b>{user.name}</b><small>{user.role}</small></span>
          <Bell go={go} />
          <ThemeToggle />
        </div>
        <main><Cur go={go} key={user.id + ':' + visit} /></main>
      </div>
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      {toast && <div className={`toast ${toast.ok ? '' : 'bad'}`} role="status">{toast.text}</div>}
    </div>
  )
}
