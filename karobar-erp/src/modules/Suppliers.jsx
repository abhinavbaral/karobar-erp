import { useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { supplierBalance, landed } from '../store/calc.js'
import { rs, short, sum } from '../lib/format.js'
import { Btn, Badge, Search, Empty, Tabs } from '../components/ui.jsx'
import { takeKept } from '../lib/intent.js'

const TERMS = ['Due on receipt', 'Net 15', 'Net 30', 'Net 45', 'Net 60', 'Net 90', 'Against L/C', 'Advance (TT)']
const CURRENCIES = [['INR', 'INR — Indian Rupee'], ['NPR', 'NPR — Nepalese Rupee'], ['USD', 'USD — US Dollar'], ['CNY', 'CNY — Chinese Yuan']]
const blankAddr = () => ({ attention: '', country: '', street1: '', street2: '', city: '', state: '', pin: '', phone: '' })

export default function Suppliers() {
  const { state: s, user } = useStore()
  const [edit, setEdit] = useState(() => takeKept('new-supplier') ? {} : null), [q, setQ] = useState('')
  const can = ['Owner', 'Accountant'].includes(user.role)
  const rows = useMemo(() => s.partners.filter(p => p.type === 'S' && (!q || (p.name + ' ' + (p.company || '') + ' ' + p.town).toLowerCase().includes(q.toLowerCase())))
    .map(p => ({ p, bal: supplierBalance(s, p.id), open: s.imports.filter(i => i.supplierId === p.id && i.stage !== 'Received'), bought: sum(s.imports.filter(i => i.supplierId === p.id && i.stage === 'Received'), i => landed(s, i).goods) }))
    .sort((a, b) => b.bal - a.bal || a.p.name.localeCompare(b.p.name)), [s, q])
  if (edit) return <SupplierForm sup={edit.id ? edit : null} onDone={() => setEdit(null)} />

  return <div className="page">
    <div className="ph"><div><h1>Suppliers</h1><p className="muted">The manufacturers and traders you buy from, what you owe each one and what's on order.</p></div>
      {can && <Btn kind="primary" onClick={() => setEdit({})}>New supplier</Btn>}</div>
    <div className="stats">
      <Stat2 label="Suppliers" value={rows.length} />
      <Stat2 label="You owe suppliers" value={short(sum(rows, r => Math.max(0, r.bal)))} />
      <Stat2 label="Advances paid" value={short(-sum(rows, r => Math.min(0, r.bal)))} sub="paid before goods arrived" />
      <Stat2 label="Open purchase orders" value={sum(rows, r => r.open.length)} />
    </div>
    <Search value={q} onChange={setQ} placeholder="Search suppliers" />
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>Supplier</th><th>Location</th><th>Phone</th><th>Terms</th><th className="r">Bought (received)</th><th className="r">Open POs</th><th className="r">Payable</th><th></th></tr></thead>
      <tbody>{rows.map(({ p, bal, open, bought }) => <tr key={p.id} className={can ? 'click' : ''} onClick={() => can && setEdit(p)}>
        <td><b>{p.name}</b>{p.company && p.company !== p.name && <><br /><small className="muted">{p.company}</small></>}</td>
        <td>{p.town || '—'}</td><td>{p.billing?.phone || p.phone || '—'}</td><td>{p.paymentTerms || '—'}</td>
        <td className="r">{rs(bought)}</td><td className="r">{open.length || '—'}</td>
        <td className={'r ' + (bal < 0 ? 'green' : '')}>{bal < 0 ? rs(-bal) + ' adv.' : rs(bal)}</td>
        <td>{p.active === false ? <Badge tone="mute">Inactive</Badge> : null}</td></tr>)}</tbody>
    </table></div>
    {!rows.length && <Empty>No suppliers match.</Empty>}
  </div>
}
// defined outside the form so inputs keep focus while typing
const Row = ({ label, req, children }) => <div className="frow"><label className={req ? 'req' : ''}>{label}{req && '*'}</label><div className="fctl">{children}</div></div>
const Stat2 = ({ label, value, sub }) => <div className="stat"><span className="lab">{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>

// New / edit supplier: contact block, then Other details · Address · Remarks
function SupplierForm({ sup, onDone }) {
  const { actions } = useStore()
  const [f, setF] = useState(() => ({
    salutation: '', first: '', last: '', company: '', name: '', email: '', workPhone: '', mobile: '', language: 'English',
    pan: '', currency: 'INR', opening: '', paymentTerms: 'Against L/C', remarks: '', active: true,
    ...sup, billing: { ...blankAddr(), ...(sup?.billing || {}) }, shipping: { ...blankAddr(), ...(sup?.shipping || {}) },
  }))
  const [tab, setTab] = useState('other')
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const setAddr = (which, k, v) => setF(x => ({ ...x, [which]: { ...x[which], [k]: v } }))
  const names = [...new Set([f.company, [f.salutation, f.first, f.last].filter(Boolean).join(' '), [f.first, f.last].filter(Boolean).join(' ')].filter(x => x && x.trim()))]
  const save = e => { e.preventDefault(); if (actions.saveSupplier({ ...f, openingPayable: +f.opening || 0 })) onDone() }
  const addr = (which, title, extra) => <div className="addr"><h3>{title}{extra}</h3>
    {[['attention', 'Attention'], ['country', 'Country / region']].map(([k, l]) => <Row key={k} label={l}><input value={f[which][k]} onChange={e => setAddr(which, k, e.target.value)} list={k === 'country' ? 'countries' : undefined} aria-label={title + ' ' + l} /></Row>)}
    <Row label="Address"><textarea rows="2" placeholder="Street 1" value={f[which].street1} onChange={e => setAddr(which, 'street1', e.target.value)} aria-label={title + ' street 1'} /><textarea rows="2" placeholder="Street 2" value={f[which].street2} onChange={e => setAddr(which, 'street2', e.target.value)} aria-label={title + ' street 2'} /></Row>
    {[['city', 'City'], ['state', 'State / province'], ['pin', 'Postal / PIN code'], ['phone', 'Phone']].map(([k, l]) => <Row key={k} label={l}><input value={f[which][k]} type={k === 'phone' ? 'tel' : 'text'} onChange={e => setAddr(which, k, e.target.value)} aria-label={title + ' ' + l} /></Row>)}
  </div>

  return <form className="page supform" onSubmit={save}>
    <div className="ph"><div><button type="button" className="back" onClick={onDone}>← Suppliers</button><h1>{sup ? 'Edit supplier' : 'New supplier'}</h1></div></div>
    <section className="fblock">
      <Row label="Primary contact"><div className="three">
        <select value={f.salutation} onChange={e => set('salutation', e.target.value)} aria-label="Salutation"><option value="">Salutation</option>{['Mr.', 'Mrs.', 'Ms.', 'Dr.'].map(x => <option key={x}>{x}</option>)}</select>
        <input placeholder="First name" value={f.first} onChange={e => set('first', e.target.value)} aria-label="First name" />
        <input placeholder="Last name" value={f.last} onChange={e => set('last', e.target.value)} aria-label="Last name" /></div></Row>
      <Row label="Company name"><input value={f.company} onChange={e => { const v = e.target.value; setF(x => ({ ...x, company: v, name: !x.name || x.name === x.company ? v : x.name })) }} aria-label="Company name" /></Row>
      <Row label="Display name" req><input id="sup-name" list="disp-names" value={f.name} onChange={e => set('name', e.target.value)} placeholder="Select or type to add" required aria-label="Display name" />
        <datalist id="disp-names">{names.map(n => <option key={n} value={n} />)}</datalist></Row>
      <Row label="Email address"><input type="email" value={f.email} onChange={e => set('email', e.target.value)} aria-label="Email address" /></Row>
      <Row label="Phone"><div className="two"><input type="tel" placeholder="Work phone" value={f.workPhone} onChange={e => set('workPhone', e.target.value)} aria-label="Work phone" /><input type="tel" placeholder="Mobile" value={f.mobile} onChange={e => set('mobile', e.target.value)} aria-label="Mobile" /></div></Row>
      <Row label="Supplier language"><select value={f.language} onChange={e => set('language', e.target.value)} aria-label="Supplier language"><option>English</option><option>Nepali</option><option>Hindi</option></select></Row>
    </section>

    <Tabs value={tab} onChange={setTab} tabs={[['other', 'Other details'], ['address', 'Address'], ['remarks', 'Remarks']]} />
    {tab === 'other' && <section className="fblock">
      <Row label="PAN / tax no."><input value={f.pan} onChange={e => set('pan', e.target.value)} aria-label="PAN" placeholder="PAN, or GSTIN for Indian suppliers" /></Row>
      <Row label="Currency"><select value={f.currency} onChange={e => set('currency', e.target.value)} aria-label="Currency">{CURRENCIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Row>
      <Row label="Opening balance"><div className="prefix"><span>NPR</span><input type="number" value={f.opening} onChange={e => set('opening', e.target.value)} aria-label="Opening balance" placeholder="What you already owe them" /></div></Row>
      <Row label="Payment terms"><select value={f.paymentTerms} onChange={e => set('paymentTerms', e.target.value)} aria-label="Payment terms">{TERMS.map(x => <option key={x}>{x}</option>)}</select></Row>
      {sup && <Row label="Status"><label className="tog"><input type="checkbox" checked={f.active !== false} onChange={e => set('active', e.target.checked)} />Active supplier</label></Row>}
    </section>}
    {tab === 'address' && <div className="addrs">
      {addr('billing', 'Billing address')}
      {addr('shipping', 'Shipping address', <button type="button" className="linkbtn" onClick={() => set('shipping', { ...f.billing })}> (↓ Copy billing address)</button>)}
      <datalist id="countries">{['India', 'Nepal', 'China', 'Bangladesh', 'Thailand'].map(c => <option key={c} value={c} />)}</datalist>
    </div>}
    {tab === 'remarks' && <section className="fblock"><Row label="Remarks"><textarea rows="5" value={f.remarks} onChange={e => set('remarks', e.target.value)} placeholder="For internal use — not shown to the supplier" aria-label="Remarks" /></Row></section>}

    <div className="savebar"><Btn kind="primary" type="submit">Save</Btn><Btn type="button" onClick={onDone}>Cancel</Btn></div>
  </form>
}
