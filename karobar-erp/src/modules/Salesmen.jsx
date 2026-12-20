import { useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { docTotals, salesmen, userName, customerBalance } from '../store/calc.js'
import { rs, short, sum, todayISO } from '../lib/format.js'
import { Btn, Badge, Empty } from '../components/ui.jsx'
import { TOWNS } from '../store/seed.js'
import { takeIntentPrefix } from '../lib/intent.js'

// list of salesmen; "Add salesman" sits at the end of the page
export default function Salesmen({ go }) {
  const { state: s } = useStore()
  const month = todayISO().slice(0, 7)
  const rows = useMemo(() => salesmen(s).map(m => {
    const custs = s.partners.filter(p => p.type === 'C' && p.salesmanId === m.id)
    const sales = sum(s.docs.filter(d => d.kind === 'INV' && d.opening == null && d.salesmanId === m.id && d.date.startsWith(month)), d => docTotals(d).sub)
    return { m, custs, sales, dues: sum(custs, c => customerBalance(s, c.id)) }
  }), [s, month])
  const unassigned = s.partners.filter(p => p.type === 'C' && !s.salesmen.some(m => m.id === p.salesmanId))

  return <div className="page">
    <div className="ph"><div><h1>Salesmen</h1><p className="muted">Each salesman's code, territory and the customers (sundry debtors) they look after. Click a row to edit.</p></div></div>
    {unassigned.length > 0 && <p className="warn">{unassigned.length} customer{unassigned.length > 1 ? 's have' : ' has'} no salesman: {unassigned.map(p => p.name).join(', ')}</p>}
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>Code</th><th>Name</th><th>Territory</th><th>Phone</th><th className="r">Customers</th><th className="r">Sales this month</th><th className="r">Dues with customers</th><th>Approval before Tally</th><th>Status</th></tr></thead>
      <tbody>{rows.map(({ m, custs, sales, dues }) => <tr key={m.id} className={'click ' + (m.active ? '' : 'na')} onClick={() => go('salesman-new', 'edit:' + m.id)}>
        <td><b>{m.code}</b></td><td>{m.name}</td><td>{m.territory || '—'}</td><td>{m.phone || '—'}</td>
        <td className="r">{custs.length}</td><td className="r">{rs(sales)}</td><td className="r">{short(dues)}</td>
        <td>{m.approvalBeforeTally ? <Badge tone="info">Required</Badge> : <Badge tone="warn">Skipped</Badge>}</td>
        <td>{m.active ? <Badge tone="ok">Active</Badge> : <Badge tone="mute">Inactive</Badge>}</td>
      </tr>)}</tbody>
    </table></div>
    {!rows.length && <Empty>No salesmen yet.</Empty>}
    <div className="endbar"><Btn kind="primary" onClick={() => go('salesman-new')}>+ Add salesman</Btn></div>
  </div>
}

// full-page form: Details, Assign customer, flags, Add salesman
export function SalesmanForm({ go }) {
  const { state: s, actions } = useStore()
  const [editId] = useState(() => takeIntentPrefix('edit:'))
  const existing = editId && s.salesmen.find(m => m.id === editId)
  const nextCode = 'SM-' + String(Math.max(0, ...s.salesmen.map(m => +m.code.replace(/\D/g, '') || 0)) + 1).padStart(3, '0')
  const [f, setF] = useState(() => existing ? { ...existing } : { name: '', code: nextCode, territory: '', phone: '', approvalBeforeTally: true, active: true })
  const [assigned, setAssigned] = useState(() => existing ? s.partners.filter(p => p.type === 'C' && p.salesmanId === existing.id).map(p => p.id) : [])
  const [pick, setPick] = useState('')
  const debtors = s.partners.filter(p => p.type === 'C').sort((a, b) => a.name.localeCompare(b.name))
  const territories = [...new Set([...Object.keys(TOWNS), ...s.salesmen.map(m => m.territory).filter(Boolean)])]
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const add = id => { if (id && !assigned.includes(id)) setAssigned([...assigned, id]); setPick('') }
  const moving = assigned.map(id => s.partners.find(p => p.id === id)).filter(p => p.salesmanId && p.salesmanId !== editId && s.salesmen.some(m => m.id === p.salesmanId))
  const submit = e => { e.preventDefault(); if (actions.saveSalesman({ ...f, id: existing?.id }, assigned)) go('salesmen') }

  return <form className="page narrowform" onSubmit={submit}>
    <div className="ph"><div>
      <button type="button" className="back" onClick={() => go('salesmen')}>← Salesmen</button>
      <h1>{existing ? 'Edit salesman' : 'New salesman'}</h1>
    </div></div>

    <fieldset className="box">
      <legend>Details</legend>
      <div className="form2">
        <label className="field"><span>Salesman name</span><input id="sm-name" value={f.name} onChange={e => set('name', e.target.value)} required autoFocus /></label>
        <label className="field"><span>Code</span><input id="sm-code" value={f.code} onChange={e => set('code', e.target.value)} required /></label>
        <label className="field"><span>Territory</span><input id="sm-territory" list="territories" value={f.territory} onChange={e => set('territory', e.target.value)} placeholder="e.g. Damak – Urlabari" /></label>
        <label className="field"><span>Phone</span><input id="sm-phone" type="tel" inputMode="numeric" value={f.phone} onChange={e => set('phone', e.target.value)} placeholder="98XXXXXXXX" /></label>
      </div>
      <datalist id="territories">{territories.map(t => <option key={t} value={t} />)}</datalist>
    </fieldset>

    <fieldset className="box">
      <legend>Assign customer</legend>
      <label className="field"><span>Sundry Debtors</span>
        <select id="sm-debtors" value={pick} onChange={e => add(e.target.value)}>
          <option value="">Select a customer to assign…</option>
          {debtors.filter(p => !assigned.includes(p.id)).map(p => { const cur = userName(s, p.salesmanId); return <option key={p.id} value={p.id}>{p.name} — {p.town}{cur && p.salesmanId !== editId ? ` (now with ${cur})` : ''}</option> })}
        </select>
      </label>
      {assigned.length ? <ul className="assigned">{assigned.map(id => { const p = s.partners.find(x => x.id === id); return <li key={id}>
        <span><b>{p.name}</b><small className="muted">{p.town} · balance {short(customerBalance(s, id))}</small></span>
        <button type="button" className="x" aria-label={'Remove ' + p.name} onClick={() => setAssigned(assigned.filter(x => x !== id))}>×</button>
      </li> })}</ul> : <p className="muted small">No customers assigned yet.</p>}
      {moving.length > 0 && <p className="warn small">{moving.map(p => p.name).join(', ')} will move from {[...new Set(moving.map(p => userName(s, p.salesmanId)))].join(', ')} to this salesman.</p>}
    </fieldset>

    <div className="checks">
      <label className="check"><input type="checkbox" id="sm-approval" checked={f.approvalBeforeTally} onChange={e => set('approvalBeforeTally', e.target.checked)} />
        <span><b>Approval before Tally</b><small>Orders go through supervisor approval before they're billed and posted to Tally. Untick to send this salesman's orders straight to the store (credit and discount limits still apply).</small></span></label>
      <label className="check"><input type="checkbox" id="sm-active" checked={f.active} onChange={e => set('active', e.target.checked)} />
        <span><b>Active</b><small>Inactive salesmen keep their history but drop off the field map, route editor and cockpit.</small></span></label>
    </div>

    <div className="endbar"><Btn type="button" onClick={() => go('salesmen')}>Cancel</Btn><Btn kind="primary" type="submit">{existing ? 'Save salesman' : 'Add salesman'}</Btn></div>
  </form>
}
