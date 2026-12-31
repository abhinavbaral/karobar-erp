// Purchase module: Vendors · Import Purchase · Local Purchase; and Office Purchases: requests, quotes, expenses
import { useEffect, useRef, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { takeAndKeep } from '../lib/intent.js'
import Suppliers from './Suppliers.jsx'
import { Expenses, Recurring } from './Expenses.jsx'
import { PurchaseRequests, Rfqs } from './Procurement.jsx'
import PurchaseOrders from './Purchasing.jsx'
import { takeIntent } from '../lib/intent.js'

// buying stock: vendors, import purchase (PO → PI → L/C → … ) and local purchase (PO → GRN → purchase entry)
const MENU = [
  { id: 'suppliers', label: 'Vendors' },
  { id: 'orders', label: 'Import Purchase' },
  { id: 'local', label: 'Local Purchase' },
]
// office purchases: requests and quotes for what the office buys (stationery and the like), expenses, recurring bills
const EXP_MENU = [{ id: 'requests', label: 'Purchase Request' }, { id: 'rfq', label: 'Request for Quotes' }, { id: 'expenses', label: 'Expenses' }, { id: 'recurring', label: 'Recurring Expenses' }]
export const isExpenseView = v => v === 'expenses' || v === 'recurring' || v === 'requests' || v === 'rfq'
const LocalOrders = props => <PurchaseOrders {...props} kind="local" />
const ImportOrders = props => <PurchaseOrders {...props} kind="import" />
const VIEWS = { suppliers: Suppliers, expenses: Expenses, recurring: Recurring, requests: PurchaseRequests, rfq: Rfqs, orders: ImportOrders, local: LocalOrders }
const KEY = 'karobar-erp-v1:purchase-view'
const INTENT_VIEW = { 'new-import': 'orders', 'new-expense': 'expenses', recurring: 'recurring', 'new-supplier': 'suppliers', requests: 'requests' }

export default function Purchase({ go, start }) {
  const { user } = useStore()
  const [view, setView] = useState(() => {
    if (start && VIEWS[start]) return start // the desktop menu opens a tab directly
    const hit = Object.keys(INTENT_VIEW).find(k => takeAndKeep(k))
    if (hit) return INTENT_VIEW[hit]
    try { const v = localStorage.getItem(KEY); return VIEWS[v] ? v : 'orders' } catch { return 'orders' }
  })
  const [open, setOpen] = useState(null), bar = useRef()
  useEffect(() => { try { localStorage.setItem(KEY, view) } catch { /* ignore */ } }, [view])
  useEffect(() => {
    const close = e => { if (!bar.current?.contains(e.target)) setOpen(null) }, esc = e => e.key === 'Escape' && setOpen(null)
    addEventListener('pointerdown', close); addEventListener('keydown', esc)
    return () => { removeEventListener('pointerdown', close); removeEventListener('keydown', esc) }
  }, [])
  const V = VIEWS[view] || ImportOrders
  return <>
    <nav className="subnav" ref={bar} aria-label="Purchase">
      {(isExpenseView(view) ? EXP_MENU : MENU).map(m => m.items
        ? <div key={m.label} className="dd">
          <button className={m.items.some(([id]) => id === view) ? 'on' : ''} aria-expanded={open === m.label} onClick={() => setOpen(open === m.label ? null : m.label)}>
            {m.label}{m.items.some(([id]) => id === view) && <small> · {m.items.find(([id]) => id === view)[1]}</small>} <span className="caret">▾</span></button>
          {open === m.label && <ul role="menu">{m.items.map(([id, l]) => <li key={id}><button role="menuitem" className={view === id ? 'on' : ''} onClick={() => { setView(id); setOpen(null) }}>{l}</button></li>)}</ul>}
        </div>
        : <button key={m.id} className={view === m.id ? 'on' : ''} onClick={() => { setView(m.id); setOpen(null) }}>{m.label}</button>)}
    </nav>
    <V go={go} key={view + user.id} />
  </>
}
