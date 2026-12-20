import { useState } from 'react'
import { useStore } from '../store/store.jsx'
import { NAV } from '../App.jsx'
import { ROLES } from '../store/seed.js'
import { Btn, Card, Field } from '../components/ui.jsx'

export default function Settings() {
  const { state: s, actions, reset } = useStore()
  const [c, setC] = useState(s.company), [sure, setSure] = useState(false)
  return <div className="page">
    <div className="ph"><div><h1>Settings</h1><p className="muted">Company, approval rules and who sees what.</p></div></div>
    <div className="grid g-2">
      <Card title="Company & rules">
        <Field label="Company name"><input value={c.name} onChange={e => setC({ ...c, name: e.target.value })} /></Field>
        <div className="form2">
          <Field label="VAT rate" hint="13% in Nepal"><input type="number" step="0.01" value={c.vat} onChange={e => setC({ ...c, vat: +e.target.value })} /></Field>
          <Field label="INR → NPR rate" hint="Used for LC and landed cost"><input type="number" step="0.01" value={c.inrRate} onChange={e => setC({ ...c, inrRate: +e.target.value })} /></Field>
          <Field label="Owner approval above discount %"><input type="number" value={c.ownerDiscount} onChange={e => setC({ ...c, ownerDiscount: +e.target.value })} /></Field>
        </div>
        <Btn kind="primary" onClick={() => actions.setCompany(c)}>Save</Btn>
      </Card>
      <Card title="Demo data">
        <p className="muted">Everything you do is saved in this browser only. Resetting brings back the original sample shipments, orders and visits.</p>
        {sure ? <div className="row"><Btn kind="danger" onClick={() => { reset(); setSure(false) }}>Yes, reset everything</Btn><Btn onClick={() => setSure(false)}>Cancel</Btn></div> : <Btn onClick={() => setSure(true)}>Reset demo data</Btn>}
      </Card>
    </div>
    <Card title="Who sees which module">
      <div className="scroll"><table className="tbl matrix"><thead><tr><th>Module</th>{ROLES.map(r => <th key={r}>{r}</th>)}</tr></thead>
        <tbody>{NAV.map(n => <tr key={n.id}><td>{n.label}</td>{ROLES.map(r => <td key={r} className={n.roles.includes(r) ? 'yes' : 'no'}>{n.roles.includes(r) ? '●' : '—'}</td>)}</tr>)}</tbody></table></div>
      <p className="muted small">Salesmen only see their own customers and orders. Only the owner can create routes, open LCs and approve orders above the limits.</p>
    </Card>
  </div>
}
