// FOC (free of cost): goods vendors give free — posters, caps, samples, free parts. They have their own vendors and
// their own stock, apart from stock for sale. FOC Received adds to that stock, FOC Supply gives it out (to a customer,
// a mechanic, a salesman's shop visit…). No money moves, so nothing is posted to the books.
import { useMemo, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { fmtDate, todayISO, sum } from '@shared/lib/format.js'
import { Btn, Drawer, Field, Stat, Search, Empty, Badge } from '../components/ui.jsx'
import { DateInput } from '../components/DateInput.jsx'
import CustomerSelect from '../components/CustomerSelect.jsx'

const EDIT = ['Owner', 'Supervisor', 'Store']
const blankFoc = { vendors: [], items: [], receipts: [], supplies: [] }
const useFoc = () => { const { state: s } = useStore(); return { ...blankFoc, ...(s.foc || {}) } }

export default function Foc({ start = 'stock' }) {
  const View = { stock: FocStock, in: FocReceived, out: FocSupply, vendors: FocVendors }[start] || FocStock
  return <View />
}

// ---------- FOC stock: what is on hand, and each item's ins and outs ----------
function FocStock() {
  const { user } = useStore(), f = useFoc(), can = EDIT.includes(user.role)
  const [q, setQ] = useState(''), [edit, setEdit] = useState(null), [open, setOpen] = useState(null)
  const rows = f.items.filter(i => !q || (i.code + ' ' + i.name + ' ' + (i.note || '')).toLowerCase().includes(q.toLowerCase()))
    .map(i => ({ i, inQ: sum(f.receipts.flatMap(r => r.lines).filter(l => l.itemId === i.id), l => l.qty), outQ: sum(f.supplies.flatMap(r => r.lines).filter(l => l.itemId === i.id), l => l.qty) }))
    .sort((a, b) => a.i.name.localeCompare(b.i.name))
  return <div className="page">
    <div className="ph"><div><h1>FOC stock</h1><p className="muted">Free goods from vendors, kept apart from stock for sale. Received adds to it, FOC supply gives it out. No money is posted.</p></div>
      {can && <Btn kind="primary" onClick={() => setEdit({ name: '', code: '', unit: 'pcs', note: '' })}>New FOC item</Btn>}</div>
    <div className="stats">
      <Stat label="FOC items" value={f.items.length} />
      <Stat label="Pieces on hand" value={sum(f.items, i => i.qty || 0).toLocaleString('en-IN')} />
      <Stat label="Received this month" value={sum(f.receipts.filter(r => r.date?.slice(0, 7) === todayISO().slice(0, 7)).flatMap(r => r.lines), l => l.qty).toLocaleString('en-IN')} sub="pieces" />
      <Stat label="Supplied this month" value={sum(f.supplies.filter(r => r.date?.slice(0, 7) === todayISO().slice(0, 7)).flatMap(r => r.lines), l => l.qty).toLocaleString('en-IN')} sub="pieces" />
    </div>
    <div className="filters"><Search value={q} onChange={setQ} placeholder="FOC item code or name" /></div>
    {rows.length ? <div className="scroll"><table className="tbl">
      <thead><tr><th>Code</th><th>FOC item</th><th>Unit</th><th className="r">Received</th><th className="r">Supplied</th><th className="r">On hand</th><th /></tr></thead>
      <tbody>{rows.map(({ i, inQ, outQ }) => <tr key={i.id} className="click" onClick={() => setOpen(i.id)}>
        <td><b>{i.code || '—'}</b></td><td>{i.name}{i.note && <><br /><small className="muted">{i.note}</small></>}</td><td>{i.unit}</td>
        <td className="r">{inQ}</td><td className="r">{outQ}</td><td className="r"><b className={(i.qty || 0) <= 0 ? 'red' : ''}>{i.qty || 0}</b></td>
        <td>{can && <button className="linkbtn" onClick={e => { e.stopPropagation(); setEdit(i) }}>Edit</button>}</td></tr>)}</tbody>
    </table></div> : <Empty>{f.items.length ? 'No FOC item matches.' : 'No FOC items yet. Add one, then record what a vendor sent in FOC Received.'}</Empty>}
    {edit && <ItemForm item={edit} onClose={() => setEdit(null)} />}
    {open && <ItemHistory id={open} onClose={() => setOpen(null)} />}
  </div>
}

function ItemForm({ item, onClose }) {
  const { actions } = useStore()
  const [f, setF] = useState(item)
  return <Drawer title={item.id ? 'Edit FOC item' : 'New FOC item'} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.focSave('item', f) && onClose()}>Save</Btn></>}>
    <Field label="Code (optional)"><input value={f.code || ''} onChange={e => setF({ ...f, code: e.target.value })} placeholder="e.g. FOC-CAP" /></Field>
    <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Minda cap, brake pad sample" autoFocus /></Field>
    <Field label="Unit"><input value={f.unit || 'pcs'} onChange={e => setF({ ...f, unit: e.target.value })} /></Field>
    <Field label="Note"><input value={f.note || ''} onChange={e => setF({ ...f, note: e.target.value })} placeholder="What it is for" /></Field>
  </Drawer>
}

function ItemHistory({ id, onClose }) {
  const { state: s } = useStore(), f = useFoc(), it = f.items.find(i => i.id === id)
  const V = Object.fromEntries(f.vendors.map(v => [v.id, v.name])), P = Object.fromEntries(s.partners.map(p => [p.id, p.name]))
  const rows = [
    ...f.receipts.flatMap(r => r.lines.filter(l => l.itemId === id).map(l => ({ date: r.date, no: r.no, who: V[r.vendorId] || '—', inQ: l.qty, outQ: 0, note: r.ref }))),
    ...f.supplies.flatMap(r => r.lines.filter(l => l.itemId === id).map(l => ({ date: r.date, no: r.no, who: P[r.partnerId] || r.to || '—', inQ: 0, outQ: l.qty, note: r.purpose }))),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
  let run = 0; rows.forEach(r => { run += r.inQ - r.outQ; r.bal = run })
  return <Drawer wide title={it?.name || 'FOC item'} sub={`${it?.code || ''} · on hand ${it?.qty || 0} ${it?.unit || ''}`} onClose={onClose}>
    {rows.length ? <div className="scroll"><table className="tbl"><thead><tr><th>Date</th><th>No.</th><th>From / to</th><th className="r">In</th><th className="r">Out</th><th className="r">Balance</th><th>Note</th></tr></thead>
      <tbody>{rows.map((r, k) => <tr key={k}><td>{fmtDate(r.date)}</td><td>{r.no}</td><td>{r.who}</td><td className="r">{r.inQ || ''}</td><td className="r">{r.outQ || ''}</td><td className="r">{r.bal}</td><td className="muted">{r.note || ''}</td></tr>)}</tbody></table></div>
      : <Empty>Nothing received or supplied yet.</Empty>}
  </Drawer>
}

// ---------- FOC received from a vendor / FOC supply given out ----------
function Movement({ kind }) {
  const { state: s, user, actions } = useStore(), f = useFoc(), can = EDIT.includes(user.role)
  const inn = kind === 'receipt', list = inn ? f.receipts : f.supplies
  const [q, setQ] = useState(''), [making, setMaking] = useState(false)
  const V = Object.fromEntries(f.vendors.map(v => [v.id, v.name])), P = Object.fromEntries(s.partners.map(p => [p.id, p.name])), I = Object.fromEntries(f.items.map(i => [i.id, i]))
  const who = r => inn ? V[r.vendorId] || '—' : P[r.partnerId] || r.to || '—'
  const shown = list.filter(r => !q || (r.no + ' ' + who(r) + ' ' + (r.ref || '') + ' ' + (r.purpose || '')).toLowerCase().includes(q.toLowerCase()))
  return <div className="page">
    <div className="ph"><div><h1>{inn ? 'FOC received' : 'FOC supply'}</h1><p className="muted">{inn ? 'Free goods a vendor sent. They go into FOC stock, not stock for sale.' : 'FOC stock given out — to a customer, a mechanic, a scheme. It comes off FOC stock.'}</p></div>
      {can && <Btn kind="primary" disabled={!f.items.length || (inn && !f.vendors.length)} title={!f.items.length ? 'Add an FOC item first (FOC Stock)' : inn && !f.vendors.length ? 'Add an FOC vendor first' : ''} onClick={() => setMaking(true)}>{inn ? 'Record FOC received' : 'Give FOC supply'}</Btn>}</div>
    {can && !f.items.length && <p className="notice">Add the FOC items first on FOC Stock{inn && !f.vendors.length ? ', and the vendor on FOC Vendors' : ''}.</p>}
    <div className="filters"><Search value={q} onChange={setQ} placeholder={inn ? 'No., vendor or challan' : 'No., customer or purpose'} /></div>
    {shown.length ? <div className="scroll"><table className="tbl">
      <thead><tr><th>No.</th><th>Date</th><th>{inn ? 'Vendor' : 'Given to'}</th><th>Items</th><th className="r">Pieces</th><th>{inn ? 'Vendor challan' : 'Purpose'}</th><th>By</th></tr></thead>
      <tbody>{shown.map(r => <tr key={r.id}><td><b>{r.no}</b></td><td>{fmtDate(r.date)}</td><td>{who(r)}</td>
        <td>{r.lines.map(l => `${l.qty} × ${I[l.itemId]?.code || I[l.itemId]?.name || '?'}`).join(', ')}</td><td className="r">{sum(r.lines, l => l.qty)}</td>
        <td className="muted">{inn ? r.ref : r.purpose}</td><td className="muted">{r.by}</td></tr>)}</tbody>
    </table></div> : <Empty>{list.length ? 'Nothing matches.' : inn ? 'No FOC received yet.' : 'No FOC supplied yet.'}</Empty>}
    {making && <MoveForm kind={kind} onClose={() => setMaking(false)} />}
  </div>
}
const FocReceived = () => <Movement kind="receipt" />
const FocSupply = () => <Movement kind="supply" />

function MoveForm({ kind, onClose }) {
  const { state: s, actions } = useStore(), f = useFoc(), inn = kind === 'receipt'
  const [r, setR] = useState({ date: todayISO(), vendorId: f.vendors[0]?.id || '', partnerId: '', to: '', ref: '', purpose: '', lines: [{ itemId: '', qty: '' }] })
  const I = useMemo(() => Object.fromEntries(f.items.map(i => [i.id, i])), [f.items])
  const setLine = (k, p) => setR({ ...r, lines: r.lines.map((l, j) => j === k ? { ...l, ...p } : l) })
  return <Drawer wide title={inn ? 'FOC received' : 'FOC supply'} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.focSave(kind, r) && onClose()}>{inn ? 'Save — add to FOC stock' : 'Save — take from FOC stock'}</Btn></>}>
    <div className="form2">
      <Field label="Date"><DateInput value={r.date} onChange={e => setR({ ...r, date: e.target.value })} /></Field>
      {inn ? <Field label="FOC vendor"><select value={r.vendorId} onChange={e => setR({ ...r, vendorId: e.target.value })} aria-label="FOC vendor">{f.vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
        : <Field label="Customer" hint="Or type a name below if it isn't a customer"><CustomerSelect value={r.partnerId} onChange={id => setR({ ...r, partnerId: id })} /></Field>}
      {inn ? <Field label="Vendor challan / reference"><input value={r.ref} onChange={e => setR({ ...r, ref: e.target.value })} /></Field>
        : <Field label="Or given to (name)"><input value={r.to} onChange={e => setR({ ...r, to: e.target.value })} placeholder="e.g. mechanics meet, Damak" /></Field>}
      {!inn && <Field label="Purpose"><input value={r.purpose} onChange={e => setR({ ...r, purpose: e.target.value })} placeholder="Scheme, sample, promotion…" /></Field>}
    </div>
    <h4>Items</h4>
    <table className="tbl lines"><thead><tr><th>FOC item</th><th className="r">On hand</th><th className="r">Qty</th><th /></tr></thead>
      <tbody>{r.lines.map((l, k) => <tr key={k}>
        <td><select value={l.itemId} onChange={e => setLine(k, { itemId: e.target.value })} aria-label="FOC item"><option value="">Choose…</option>{f.items.map(i => <option key={i.id} value={i.id}>{(i.code ? i.code + ' · ' : '') + i.name}</option>)}</select></td>
        <td className="r muted">{l.itemId ? I[l.itemId]?.qty || 0 : ''}</td>
        <td className="r"><input type="number" min="0" value={l.qty} onChange={e => setLine(k, { qty: e.target.value })} aria-label="Quantity" /></td>
        <td><button className="x" aria-label="Remove line" onClick={() => setR({ ...r, lines: r.lines.filter((_, j) => j !== k) })}>×</button></td></tr>)}</tbody></table>
    <Btn onClick={() => setR({ ...r, lines: [...r.lines, { itemId: '', qty: '' }] })}>+ Add item</Btn>
  </Drawer>
}

// ---------- FOC vendors: the companies that send free goods ----------
function FocVendors() {
  const { user, actions } = useStore(), f = useFoc(), can = EDIT.includes(user.role)
  const [edit, setEdit] = useState(null)
  const count = id => f.receipts.filter(r => r.vendorId === id).length
  return <div className="page">
    <div className="ph"><div><h1>FOC vendors</h1><p className="muted">Companies that send free goods. Kept apart from the vendors you buy from.</p></div>
      {can && <Btn kind="primary" onClick={() => setEdit({ name: '', phone: '', address: '', contact: '', note: '' })}>New FOC vendor</Btn>}</div>
    {f.vendors.length ? <div className="scroll"><table className="tbl">
      <thead><tr><th>Vendor</th><th>Contact</th><th>Phone</th><th>Address</th><th className="r">FOC received</th><th /></tr></thead>
      <tbody>{f.vendors.map(v => <tr key={v.id}><td><b>{v.name}</b>{v.note && <><br /><small className="muted">{v.note}</small></>}</td><td>{v.contact || '—'}</td><td>{v.phone || '—'}</td><td>{v.address || '—'}</td>
        <td className="r">{count(v.id) ? <Badge>{count(v.id)}</Badge> : '—'}</td><td>{can && <button className="linkbtn" onClick={() => setEdit(v)}>Edit</button>}</td></tr>)}</tbody>
    </table></div> : <Empty>No FOC vendors yet.</Empty>}
    {edit && <Drawer title={edit.id ? 'Edit FOC vendor' : 'New FOC vendor'} onClose={() => setEdit(null)}
      foot={<><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn kind="primary" onClick={() => actions.focSave('vendor', edit) && setEdit(null)}>Save</Btn></>}>
      <Field label="Name"><input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} autoFocus /></Field>
      <Field label="Contact person"><input value={edit.contact || ''} onChange={e => setEdit({ ...edit, contact: e.target.value })} /></Field>
      <Field label="Phone"><input value={edit.phone || ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} /></Field>
      <Field label="Address"><input value={edit.address || ''} onChange={e => setEdit({ ...edit, address: e.target.value })} /></Field>
      <Field label="Note"><input value={edit.note || ''} onChange={e => setEdit({ ...edit, note: e.target.value })} /></Field>
    </Drawer>}
  </div>
}
