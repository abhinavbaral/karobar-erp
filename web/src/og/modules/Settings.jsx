import { useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { NAV } from '../nav.js'
import { ROLES, USERS } from '@shared/store/seed.js'
import { Appearance } from '../components/Appearance.jsx'
import { bsLong, fiscalYear } from '@shared/lib/bs.js'
import { notifyPermission, askPermission } from '../components/Notifications.jsx'
import { todayISO, fmtAD } from '@shared/lib/format.js'
import { orderRoute, STEP_KINDS, ROUTE_ROLES, routeError, stepTitle } from '@shared/store/route.js'
import { Btn, Card, Field, Badge } from '../components/ui.jsx'
import { bankAccounts, trialBalance } from '@shared/store/calc.js'
import { rs } from '@shared/lib/format.js'

export default function Settings() {
  const { state: s, actions, reset, clear } = useStore()
  const [c, setC] = useState(s.company), [sure, setSure] = useState(false)
  return <div className="page">
    <div className="ph"><div><h1>Settings</h1><p className="muted">Company, approval rules and who sees what.</p></div></div>
    <div className="grid g-2">
      <Card title="Company & rules">
        <div className="form2">
          <Field label="Company name"><input value={c.name || ''} onChange={e => setC({ ...c, name: e.target.value })} aria-label="Company name" placeholder="e.g. Eastern Auto Distributors Pvt. Ltd." /></Field>
          <Field label="Short name" hint="Shown in the sidebar badge"><input value={c.short || ''} maxLength={4} onChange={e => setC({ ...c, short: e.target.value.toUpperCase() })} aria-label="Short name" /></Field>
          <Field label="PAN / VAT no."><input value={c.pan || ''} onChange={e => setC({ ...c, pan: e.target.value })} aria-label="PAN" /></Field>
          <Field label="Phone"><input value={c.phone || ''} onChange={e => setC({ ...c, phone: e.target.value })} aria-label="Company phone" /></Field>
          <Field label="Address"><input value={c.address || ''} onChange={e => setC({ ...c, address: e.target.value })} aria-label="Company address" placeholder="e.g. Damak-5, Jhapa" /></Field>
          <Field label="Email"><input value={c.email || ''} onChange={e => setC({ ...c, email: e.target.value })} aria-label="Company email" /></Field>
        </div>
        <div className="form2">
          <Field label="VAT rate" hint="13% in Nepal"><input type="number" step="0.01" value={c.vat} onChange={e => setC({ ...c, vat: +e.target.value })} /></Field>
          <Field label="INR → NPR rate" hint="Used for LC and landed cost"><input type="number" step="0.01" value={c.inrRate} onChange={e => setC({ ...c, inrRate: +e.target.value })} /></Field>
          <Field label="Owner approval above discount %"><input type="number" value={c.ownerDiscount} onChange={e => setC({ ...c, ownerDiscount: +e.target.value })} /></Field>
          <Field label="Dates shown in" hint={`Today: ${bsLong(todayISO())} BS · ${fmtAD(todayISO())} ${todayISO().slice(0, 4)} AD · FY ${fiscalYear(todayISO())?.label}`}>
            <select value={c.dateMode || 'BS'} onChange={e => setC({ ...c, dateMode: e.target.value })} aria-label="Dates shown in"><option value="BS">Bikram Sambat (BS)</option><option value="AD">English (AD)</option></select></Field>
        </div>
        <Btn kind="primary" onClick={() => actions.setCompany(c)}>Save</Btn>
      </Card>
      <Card title="Data">
        <p className="muted">Everything is saved in this browser only. <b>Clear everything</b> leaves blank software: no company details, items, customers, vendors, banks, salesmen, bills or journals. <b>Load demo data</b> brings in the sample company to show how it works. Either one replaces what is here now.</p>
        {sure === 'clear' ? <div className="row"><Btn kind="danger" onClick={() => { clear(); setSure(false) }}>Yes, clear everything</Btn><Btn onClick={() => setSure(false)}>Cancel</Btn></div>
          : sure === 'demo' ? <div className="row"><Btn kind="danger" onClick={() => { reset(); setSure(false) }}>Yes, replace with demo data</Btn><Btn onClick={() => setSure(false)}>Cancel</Btn></div>
          : <div className="row"><Btn onClick={() => setSure('clear')}>Clear everything</Btn><Btn onClick={() => setSure('demo')}>Load demo data</Btn></div>}
      </Card>
    </div>
    <Card title="Appearance"><p className="muted small">Light: blue sidebar, white pages. Dark: white sidebar, dark pages. Match device follows the phone or computer setting. Saved on this browser.</p><Appearance /></Card>
    <OrderRoute />
    <NotifySettings />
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

// Sales order approval route — owner decides the order of steps and who each goes to
function OrderRoute() {
  const { state: s, user, actions } = useStore()
  const [r, setR] = useState(() => structuredClone(orderRoute(s)))
  const owner = user.role === 'Owner'
  const set = (i, k, v) => setR(x => x.map((st, j) => j !== i ? st : { ...st, [k]: v, ...(k === 'role' ? { userId: '' } : {}), ...(k === 'kind' && v !== 'review' ? { when: 'always' } : {}), ...(k === 'kind' && v === 'bill' ? { editQty: false } : {}) }))
  const move = (i, by) => setR(x => { const y = [...x], [a] = y.splice(i, 1); y.splice(i + by, 0, a); return y })
  const err = routeError(r), dirty = JSON.stringify(r) !== JSON.stringify(orderRoute(s))
  const openOld = s.docs.filter(d => d.kind === 'SO' && d.step != null && JSON.stringify(d.route) !== JSON.stringify(orderRoute(s))).length
  return <Card title="Sales order approval route" action={owner && <Btn onClick={() => setR(x => [...x.slice(0, -1), { id: '', kind: 'review', role: 'Supervisor', userId: '', editQty: true, when: 'always' }, ...x.slice(-1)])}>Add approval step</Btn>}>
    <p className="muted small">A salesman's order goes through these steps in order. Steps that can change quantities show the stock in hand next to each line, and every change is noted with who made it. Orders already on their way keep the route they started with; the owner can move one with “Send to…” on the order.</p>
    <div className="scroll"><table className="tbl route-tbl">
      <thead><tr><th>#</th><th>Step</th><th>Goes to</th><th>Person</th><th>Can change qty</th><th>When</th><th></th></tr></thead>
      <tbody>
        <tr className="muted"><td>0</td><td colSpan="6">Salesman (or anyone who makes orders) enters the order</td></tr>
        {r.map((st, i) => <tr key={i}>
          <td>{i + 1}</td>
          <td><select disabled={!owner} value={st.kind} onChange={e => set(i, 'kind', e.target.value)} aria-label={`Step ${i + 1} action`}>{Object.entries(STEP_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
          <td><select disabled={!owner} value={st.role} onChange={e => set(i, 'role', e.target.value)} aria-label={`Step ${i + 1} role`}>{ROUTE_ROLES.map(x => <option key={x}>{x}</option>)}</select></td>
          <td><select disabled={!owner} value={st.userId} onChange={e => set(i, 'userId', e.target.value)} aria-label={`Step ${i + 1} person`}><option value="">Anyone in {st.role}</option>{USERS.filter(u => u.role === st.role).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></td>
          <td>{st.kind !== 'bill' ? <label className="tog"><input type="checkbox" disabled={!owner} checked={!!st.editQty} onChange={e => set(i, 'editQty', e.target.checked)} aria-label={`Step ${i + 1} can change qty`} />Yes</label> : <span className="muted">—</span>}</td>
          <td>{st.kind === 'review' ? <select disabled={!owner} value={st.when} onChange={e => set(i, 'when', e.target.value)} aria-label={`Step ${i + 1} when`}><option value="always">Every order</option><option value="flagged">Only over credit limit / discount</option></select> : <span className="muted">Every order</span>}</td>
          <td className="r nowrap">{owner && <><Btn className="sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move step ${i + 1} up`}>↑</Btn><Btn className="sm" disabled={i === r.length - 1} onClick={() => move(i, 1)} aria-label={`Move step ${i + 1} down`}>↓</Btn><Btn className="sm" kind="danger" onClick={() => setR(x => x.filter((_, j) => j !== i))} aria-label={`Remove step ${i + 1}`}>×</Btn></>}</td>
        </tr>)}
      </tbody>
    </table></div>
    <p className="small"><b>Route:</b> Salesman → {r.map(x => stepTitle(x) + (x.when === 'flagged' ? ' (only over limits)' : '')).join(' → ')}</p>
    {err && <div className="warn">{err}</div>}
    {openOld > 0 && <p className="muted small">{openOld} open order{openOld > 1 ? 's are' : ' is'} on an earlier route.</p>}
    {owner ? <div className="row"><Btn kind="primary" disabled={!dirty || !!err} onClick={() => actions.saveOrderRoute(r)}>Save route</Btn>{dirty && <Btn onClick={() => setR(structuredClone(orderRoute(s)))}>Undo changes</Btn>}</div>
      : <p className="muted small">Only the owner can change the route.</p>}
  </Card>
}

// mobile notifications to the team: which events go out, and turning pop-ups on for this device
const NOTE_EVENTS = [['step', 'An order reaches your step', 'To whoever has to approve, pack or invoice it next'], ['qty', 'Your order\'s quantity was changed', 'To the salesman who entered it'],
  ['rejected', 'Your order was rejected', 'To the salesman, with the reason'], ['invoiced', 'Your order was invoiced', 'To the salesman']]
function NotifySettings() {
  const { state: s, user, actions } = useStore(), owner = user.role === 'Owner'
  const [on, setOn] = useState(() => ({ ...s.notifyOn })), [perm, setPerm] = useState(notifyPermission())
  const dirty = JSON.stringify(on) !== JSON.stringify(s.notifyOn)
  const permText = { granted: 'Pop-ups are on for this device.', denied: 'Pop-ups are blocked for this site — allow notifications in the browser or phone settings.', default: 'Pop-ups are off on this device.', unsupported: 'This browser can\'t show pop-ups; the bell still shows everything.' }[perm]
  return <Card title="Mobile notifications">
    <p className="muted small">Each person gets their notifications in the bell at the top and, once turned on, as pop-ups on their phone, tablet or computer. In the live apps they arrive through Firebase Cloud Messaging, even with the app closed.</p>
    <div className="form2">
      <div><h4>Notify when</h4>
        {NOTE_EVENTS.map(([k, l, h]) => <label key={k} className="tog block"><input type="checkbox" disabled={!owner} checked={!!on[k]} onChange={e => setOn({ ...on, [k]: e.target.checked })} aria-label={l} />{l}<br /><small className="muted">{h}</small></label>)}
        {owner && <Btn kind="primary" disabled={!dirty} onClick={() => actions.saveNotifyOn(on)}>Save</Btn>}</div>
      <div><h4>This device</h4><p className="small">{permText}</p>
        {perm === 'default' && <Btn onClick={async () => setPerm(await askPermission())}>Turn on pop-ups</Btn>}</div>
    </div>
  </Card>
}
