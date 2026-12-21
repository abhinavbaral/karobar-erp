import { useState } from 'react'
import { useStore } from '../store/store.jsx'
import { NAV } from '../App.jsx'
import { ROLES } from '../store/seed.js'
import { Btn, Card, Field, Badge } from '../components/ui.jsx'
import { bankAccounts, trialBalance } from '../store/calc.js'
import { rs } from '../lib/format.js'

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
    <BankAccounts />
    <Card title="Who sees which module">
      <div className="scroll"><table className="tbl matrix"><thead><tr><th>Module</th>{ROLES.map(r => <th key={r}>{r}</th>)}</tr></thead>
        <tbody>{NAV.map(n => <tr key={n.id}><td>{n.label}</td>{ROLES.map(r => <td key={r} className={n.roles.includes(r) ? 'yes' : 'no'}>{n.roles.includes(r) ? '●' : '—'}</td>)}</tr>)}</tbody></table></div>
      <p className="muted small">Salesmen only see their own customers and orders. Only the owner can create routes, open LCs and approve orders above the limits.</p>
    </Card>
  </div>
}

const BANK_TYPES = ['Current', 'Saving', 'Overdraft', 'Margin', 'Loan']
function BankAccounts() {
  const { state: s, actions } = useStore()
  const [f, setF] = useState(null)
  const TB = trialBalance(s), bal = b => { const r = TB.find(a => a.name === 'Bank — ' + b.name); return (r?.dr || 0) - (r?.cr || 0) }
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  return <Card title="Bank accounts" action={!f && <Btn onClick={() => setF({ name: '', bank: '', last4: '', type: 'Current', opening: '', isDefault: false })}>Add bank account</Btn>}>
    <p className="muted small">Each account has its own ledger. Receipts, payments, expenses and L/C posts ask which account the money went through; the default is picked first.</p>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Account</th><th>Bank</th><th>A/c no.</th><th>Type</th><th className="r">Balance</th><th></th></tr></thead>
      <tbody>{bankAccounts(s).map(b => <tr key={b.id} className="click" onClick={() => setF({ ...b })}><td><b>{b.name}</b> {b.isDefault && <Badge tone="info">Default</Badge>}</td><td>{b.bank}</td><td>{b.last4 ? '••' + b.last4 : '—'}</td><td>{b.type}</td><td className="r">{rs(bal(b))}</td><td className="r"><span className="linkbtn">Edit</span></td></tr>)}</tbody>
    </table></div>
    {f && <div className="bankform">
      <h4>{f.id ? 'Edit ' + f.name : 'New bank account'}</h4>
      <div className="form2">
        <Field label="Account name" hint="Shown in pickers and as the ledger name"><input value={f.name} onChange={e => set('name', e.target.value)} placeholder="e.g. NIC Asia Current" aria-label="Account name" /></Field>
        <Field label="Bank"><input value={f.bank} onChange={e => set('bank', e.target.value)} list="bank-names" placeholder="e.g. NIC Asia Bank" aria-label="Bank" /><datalist id="bank-names">{['NIC Asia Bank', 'Global IME Bank', 'Nabil Bank', 'Himalayan Bank', 'Everest Bank', 'Kumari Bank', 'Prabhu Bank', 'Siddhartha Bank', 'Rastriya Banijya Bank'].map(b => <option key={b} value={b} />)}</datalist></Field>
        <Field label="Last digits of a/c no." hint="Only the last 4 — never the full number"><input value={f.last4} maxLength="6" inputMode="numeric" onChange={e => set('last4', e.target.value.replace(/\D/g, ''))} aria-label="Last digits" /></Field>
        <Field label="Type"><select value={f.type} onChange={e => set('type', e.target.value)} aria-label="Type">{BANK_TYPES.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Opening balance (Rs)" hint="Negative for an overdraft in use"><input type="number" value={f.opening} onChange={e => set('opening', e.target.value)} aria-label="Opening balance" /></Field>
        <Field label="Default"><label className="tog"><input type="checkbox" checked={!!f.isDefault} onChange={e => set('isDefault', e.target.checked)} />Pick this account first</label></Field>
      </div>
      <div className="row"><Btn kind="primary" onClick={() => actions.saveBankAccount(f) && setF(null)}>Save account</Btn><Btn onClick={() => setF(null)}>Cancel</Btn></div>
    </div>}
  </Card>
}
