// Customer box used wherever a customer is picked (quotation, sales order, invoice, receipt): pick one, or
// "+ New customer…" / Alt+C / the + button to open the full New customer form (the same as Customers → New customer);
// the new customer is chosen straight away. Only roles that may add customers see the create option.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@shared/store/store.jsx'
import { CustomerForm } from '../modules/Customers.jsx'
import { portalRoot } from '../lib/portal.js'

const MAKERS = ['Owner', 'Supervisor', 'Accountant', 'Billing']
const NEW = '__new_customer'

export default function CustomerSelect({ value, onChange, customers, disabled, allowNew = true, placeholder = 'Choose…', label = 'Customer' }) {
  const { state: s, user } = useStore()
  const [making, setMaking] = useState(false)
  const list = customers || s.partners.filter(p => p.type === 'C' && (p.active !== false || p.id === value)).sort((a, b) => a.name.localeCompare(b.name))
  const can = allowNew && MAKERS.includes(user.role) && !disabled
  const sel = <select value={value || ''} disabled={disabled} aria-label={label} title={can ? 'Alt+C: new customer' : undefined}
    onChange={e => e.target.value === NEW ? setMaking(true) : onChange(e.target.value)}
    onKeyDown={e => { if (can && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); e.stopPropagation(); setMaking(true) } }}>
    <option value="">{list.length ? placeholder : 'No customers yet'}</option>
    {list.map(c => <option key={c.id} value={c.id}>{c.name}{c.town ? ' — ' + c.town : ''}</option>)}
    {can && <option value={NEW}>+ New customer…  (Alt+C)</option>}
  </select>
  return <>
    {can ? <div className="sel-add">{sel}<button type="button" className="btn add-btn" onClick={() => setMaking(true)} title="New customer (Alt+C)" aria-label="Create a customer">+</button></div> : sel}
    {making && createPortal(<div className="overlay-page" role="dialog" aria-label="New customer">
      <CustomerForm backLabel="Back" onDone={id => { setMaking(false); if (id) onChange(id) }} /></div>, portalRoot())}
  </>
}
