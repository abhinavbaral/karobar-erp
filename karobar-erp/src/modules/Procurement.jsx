import { useState } from 'react'
import { useStore } from '../store/store.jsx'
import { itemMap, partnerMap, totalStock } from '../store/calc.js'
import { rs, inr, fmtDate, todayISO, addDays, sum, daysBetween } from '../lib/format.js'
import { Btn, Badge, Drawer, Field, Search, Empty, Tabs, Stat } from '../components/ui.jsx'
import { takeKept } from '../lib/intent.js'

const TONE = { Pending: 'warn', Approved: 'info', Rejected: 'mute', Ordered: 'ok', Open: 'info', Awarded: 'ok' }
const supplierFor = (s, it) => s.partners.find(p => p.type === 'S' && p.name.toLowerCase().includes(it.brand.toLowerCase().split(' ')[0]))

// parts picker shared by requests and RFQs
function LinePicker({ lines, onChange }) {
  const { state: s } = useStore()
  const [q, setQ] = useState('')
  const I = itemMap(s)
  const found = q.length > 1 ? s.items.filter(i => !lines.some(l => l.itemId === i.id) && (i.code + ' ' + i.name + ' ' + i.brand + ' ' + i.fits).toLowerCase().includes(q.toLowerCase())).slice(0, 8) : []
  const low = s.items.filter(i => totalStock(i) <= i.reorder && !lines.some(l => l.itemId === i.id))
  return <>
    <Search value={q} onChange={setQ} placeholder="Add part: part no., name, brand or vehicle" />
    {found.length > 0 && <div className="chips">{found.map(i => <button type="button" key={i.id} onClick={() => { onChange([...lines, { itemId: i.id, qty: Math.max(1, i.reorder * 3) }]); setQ('') }}>+ {i.code} <small>{i.name}</small></button>)}</div>}
    {low.length > 0 && <button type="button" className="linkbtn" onClick={() => onChange([...lines, ...low.map(i => ({ itemId: i.id, qty: Math.max(1, i.reorder * 3 - totalStock(i)) }))])}>+ Add all {low.length} low-stock parts</button>}
    <div className="scroll"><table className="tbl lines"><thead><tr><th>Part</th><th className="r">In stock</th><th className="r">Reorder at</th><th className="r">Qty</th><th></th></tr></thead>
      <tbody>{lines.map((l, k) => { const it = I[l.itemId]; return <tr key={l.itemId}><td><b>{it?.code}</b><br /><small className="muted">{it?.name} · {it?.brand}</small></td>
        <td className="r">{totalStock(it)}</td><td className="r">{it?.reorder}</td>
        <td className="r"><input type="number" min="1" value={l.qty} onChange={e => onChange(lines.map((x, j) => j === k ? { ...x, qty: Math.max(0, +e.target.value) } : x))} aria-label={it?.code + ' quantity'} /></td>
        <td><button type="button" className="x" aria-label={'Remove ' + it?.code} onClick={() => onChange(lines.filter((_, j) => j !== k))}>×</button></td></tr> })}</tbody></table></div>
    {!lines.length && <Empty>No parts yet.</Empty>}
  </>
}

// ---------- Purchase requests ----------
export function PurchaseRequests() {
  const { state: s, user } = useStore()
  const [tab, setTab] = useState('open'), [edit, setEdit] = useState(() => { takeKept('requests'); return null }), [view, setView] = useState(null)
  const list = (s.purchaseRequests || []).filter(r => tab === 'all' || (tab === 'open' ? ['Pending', 'Approved'].includes(r.status) : ['Ordered', 'Rejected'].includes(r.status)))
  const I = itemMap(s), pending = (s.purchaseRequests || []).filter(r => r.status === 'Pending')
  return <div className="page">
    <div className="ph"><div><h1>Purchase requests</h1><p className="muted">Store or sales staff ask for stock; the owner approves; then it goes out for quotes or straight to a purchase order.</p></div>
      <Btn kind="primary" onClick={() => setEdit({ lines: [], needBy: addDays(todayISO(), 30), note: '' })}>New purchase request</Btn></div>
    {user.role === 'Owner' && pending.length > 0 && <p className="info">{pending.length} request{pending.length > 1 ? 's' : ''} waiting for your approval.</p>}
    <Tabs value={tab} onChange={setTab} tabs={[['open', 'Open', list.length && tab === 'open' ? list.length : undefined], ['closed', 'Done'], ['all', 'All']]} />
    <div className="scroll"><table className="tbl stack"><thead><tr><th>No.</th><th>Date</th><th>Requested by</th><th>Parts</th><th>Need by</th><th>Status</th></tr></thead>
      <tbody>{list.map(r => <tr key={r.id} className="click" onClick={() => setView(r.id)}><td><b>{r.no}</b></td><td>{fmtDate(r.date)}</td><td>{r.by}</td>
        <td>{r.lines.map(l => `${l.qty} × ${I[l.itemId]?.code}`).join(', ')}</td><td>{fmtDate(r.needBy)}</td>
        <td><Badge tone={TONE[r.status]}>{r.status}</Badge>{r.poNo && <small className="muted"> → {r.poNo}</small>}</td></tr>)}</tbody></table></div>
    {!list.length && <Empty>No requests here.</Empty>}
    {edit && <PRForm pr={edit} onClose={() => setEdit(null)} />}
    {view && <PRView id={view} onClose={() => setView(null)} />}
  </div>
}

function PRForm({ pr, onClose }) {
  const { actions } = useStore()
  const [f, setF] = useState(pr)
  return <Drawer wide title={pr.id ? 'Edit ' + pr.no : 'New purchase request'} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.savePR(f) && onClose()}>{pr.id ? 'Save' : 'Send for approval'}</Btn></>}>
    <div className="form2"><Field label="Need by"><input type="date" value={f.needBy} onChange={e => setF({ ...f, needBy: e.target.value })} /></Field></div>
    <LinePicker lines={f.lines} onChange={lines => setF({ ...f, lines })} />
    <Field label="Why is this needed?"><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="e.g. Two garages waiting, festival season" /></Field>
  </Drawer>
}

function PRView({ id, onClose }) {
  const { state: s, user, actions } = useStore()
  const pr = s.purchaseRequests.find(r => r.id === id), I = itemMap(s), P = partnerMap(s)
  const sups = s.partners.filter(p => p.type === 'S')
  const guess = [...new Set(pr.lines.map(l => supplierFor(s, I[l.itemId])?.id).filter(Boolean))]
  const [pick, setPick] = useState(guess), [poSup, setPoSup] = useState(guess[0] || sups[0]?.id), [reason, setReason] = useState(''), [due, setDue] = useState(addDays(todayISO(), 5))
  const rfq = pr.rfqId && s.rfqs.find(r => r.id === pr.rfqId)
  return <Drawer wide title={pr.no} sub={`${pr.by} · ${fmtDate(pr.date)} · need by ${fmtDate(pr.needBy)}`} onClose={onClose}
    foot={<>
      {pr.status === 'Pending' && user.role === 'Owner' && <><input className="reason" placeholder="Reason to reject" value={reason} onChange={e => setReason(e.target.value)} aria-label="Reason to reject" /><Btn kind="danger" onClick={() => actions.decidePR(id, false, reason) && onClose()}>Reject</Btn><Btn kind="primary" onClick={() => actions.decidePR(id, true)}>Approve</Btn></>}
      {pr.status === 'Pending' && user.role !== 'Owner' && <span className="muted">Waiting for the owner to approve.</span>}
    </>}>
    <Badge tone={TONE[pr.status]}>{pr.status}</Badge>
    {pr.note && <p className="info">{pr.note}</p>}
    <div className="scroll"><table className="tbl"><thead><tr><th>Part</th><th className="r">Qty</th><th className="r">In stock</th><th className="r">Last ₹ rate</th></tr></thead>
      <tbody>{pr.lines.map(l => <tr key={l.itemId}><td><b>{I[l.itemId]?.code}</b> {I[l.itemId]?.name}</td><td className="r">{l.qty}</td><td className="r">{totalStock(I[l.itemId])}</td><td className="r">{inr(I[l.itemId]?.inr)}</td></tr>)}</tbody></table></div>
    {pr.decidedBy && <p className="muted small">{pr.status === 'Rejected' ? 'Rejected' : 'Approved'} by {pr.decidedBy} on {fmtDate(pr.decidedOn)}{pr.reason ? ' — ' + pr.reason : ''}</p>}
    {pr.status === 'Approved' && !rfq && ['Owner', 'Accountant'].includes(user.role) && <>
      <h4>Ask suppliers for quotes</h4>
      <div className="chips">{sups.map(p => <button key={p.id} className={pick.includes(p.id) ? 'on' : ''} onClick={() => setPick(pick.includes(p.id) ? pick.filter(x => x !== p.id) : [...pick, p.id])}>{p.name}</button>)}</div>
      <div className="row"><Field label="Quotes due by"><input type="date" value={due} onChange={e => setDue(e.target.value)} /></Field><Btn kind="primary" onClick={() => actions.prToRfq(id, pick, due)}>Send request for quotes</Btn></div>
      <h4>…or order straight away</h4>
      <div className="row"><select value={poSup} onChange={e => setPoSup(e.target.value)} aria-label="Supplier" style={{ maxWidth: 280 }}>{sups.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><Btn onClick={() => actions.prToPO(id, poSup) && onClose()}>Create draft purchase order</Btn></div>
    </>}
    {rfq && <p className="info">Sent for quotes as <b>{rfq.no}</b> to {rfq.supplierIds.map(x => P[x]?.name).join(', ')} — {rfq.status === 'Awarded' ? 'awarded, purchase order ' + rfq.poNo : 'see Procurement → Request for Quotes'}.</p>}
    {pr.poNo && <p className="info">Ordered on purchase order <b>{pr.poNo}</b>.</p>}
  </Drawer>
}

// ---------- Requests for quotes ----------
export function Rfqs() {
  const { state: s, user } = useStore()
  const [view, setView] = useState(null), [edit, setEdit] = useState(null), [tab, setTab] = useState('open')
  const P = partnerMap(s), I = itemMap(s), all = s.rfqs || []
  const list = all.filter(r => tab === 'all' || (tab === 'open' ? r.status === 'Open' : r.status !== 'Open'))
  return <div className="page">
    <div className="ph"><div><h1>Requests for quotes</h1><p className="muted">Ask several suppliers for the same parts, enter what each quotes, compare side by side and award the best — that becomes a purchase order.</p></div>
      {['Owner', 'Accountant'].includes(user.role) && <Btn kind="primary" onClick={() => setEdit({ lines: [], supplierIds: [], dueBy: addDays(todayISO(), 5), note: '' })}>New request for quotes</Btn>}</div>
    <div className="stats"><Stat label="Open" value={all.filter(r => r.status === 'Open').length} /><Stat label="Quotes received" value={sum(all.filter(r => r.status === 'Open'), r => Object.keys(r.quotes).length) + ' of ' + sum(all.filter(r => r.status === 'Open'), r => r.supplierIds.length)} /><Stat label="Awarded" value={all.filter(r => r.status === 'Awarded').length} /></div>
    <Tabs value={tab} onChange={setTab} tabs={[['open', 'Open'], ['done', 'Awarded'], ['all', 'All']]} />
    <div className="scroll"><table className="tbl stack"><thead><tr><th>No.</th><th>Date</th><th>Parts</th><th>Suppliers</th><th>Quotes due</th><th>Status</th></tr></thead>
      <tbody>{list.map(r => <tr key={r.id} className="click" onClick={() => setView(r.id)}><td><b>{r.no}</b>{r.prId && <><br /><small className="muted">from {s.purchaseRequests.find(p => p.id === r.prId)?.no}</small></>}</td><td>{fmtDate(r.date)}</td>
        <td>{r.lines.map(l => `${l.qty} × ${I[l.itemId]?.code}`).join(', ')}</td><td>{r.supplierIds.map(x => P[x]?.name + (r.quotes[x] ? ' ✓' : '')).join(', ')}</td>
        <td>{fmtDate(r.dueBy)}{r.status === 'Open' && r.dueBy < todayISO() && <> <Badge tone="alert">Late</Badge></>}</td>
        <td><Badge tone={TONE[r.status]}>{r.status}</Badge>{r.poNo && <small className="muted"> → {r.poNo}</small>}</td></tr>)}</tbody></table></div>
    {!list.length && <Empty>No requests for quotes here.</Empty>}
    {edit && <RfqForm rfq={edit} onClose={() => setEdit(null)} />}
    {view && <RfqView id={view} onClose={() => setView(null)} />}
  </div>
}

function RfqForm({ rfq, onClose }) {
  const { state: s, actions } = useStore()
  const [f, setF] = useState(rfq)
  return <Drawer wide title="New request for quotes" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveRfq(f) && onClose()}>Create</Btn></>}>
    <LinePicker lines={f.lines} onChange={lines => setF({ ...f, lines })} />
    <p className="lab">Ask these suppliers</p>
    <div className="chips">{s.partners.filter(p => p.type === 'S').map(p => <button key={p.id} className={f.supplierIds.includes(p.id) ? 'on' : ''} onClick={() => setF({ ...f, supplierIds: f.supplierIds.includes(p.id) ? f.supplierIds.filter(x => x !== p.id) : [...f.supplierIds, p.id] })}>{p.name}</button>)}</div>
    <div className="form2"><Field label="Quotes due by"><input type="date" value={f.dueBy} onChange={e => setF({ ...f, dueBy: e.target.value })} /></Field><Field label="Terms / note to suppliers"><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="e.g. FOR Kakarbhitta, 30-day validity" /></Field></div>
  </Drawer>
}

function RfqView({ id, onClose }) {
  const { state: s, user, actions } = useStore()
  const r = s.rfqs.find(x => x.id === id), P = partnerMap(s), I = itemMap(s), rate = s.company.inrRate
  const [entry, setEntry] = useState(null)
  const can = ['Owner', 'Accountant'].includes(user.role) && r.status === 'Open'
  const total = sid => r.quotes[sid] ? sum(r.lines, l => l.qty * (+r.quotes[sid].rates[l.itemId] || 0)) : null
  const quoted = r.supplierIds.filter(x => r.quotes[x]), best = quoted.length ? quoted.reduce((a, b) => total(a) <= total(b) ? a : b) : null
  const low = itemId => Math.min(...quoted.map(x => +r.quotes[x].rates[itemId] || Infinity))
  return <Drawer wide title={r.no} sub={`Sent ${fmtDate(r.date)} · quotes due ${fmtDate(r.dueBy)}${r.note ? ' · ' + r.note : ''}`} onClose={onClose}>
    <Badge tone={TONE[r.status]}>{r.status}</Badge>
    <h4>Quote comparison (₹ per piece)</h4>
    <div className="scroll"><table className="tbl cmp">
      <thead><tr><th>Part</th><th className="r">Qty</th>{r.supplierIds.map(x => <th key={x} className="r">{P[x]?.name}{x === best && quoted.length > 1 ? ' ★' : ''}</th>)}</tr></thead>
      <tbody>{r.lines.map(l => <tr key={l.itemId}><td><b>{I[l.itemId]?.code}</b><br /><small className="muted">last paid {inr(I[l.itemId]?.inr)}</small></td><td className="r">{l.qty}</td>
        {r.supplierIds.map(x => { const v = r.quotes[x] && +r.quotes[x].rates[l.itemId]; return <td key={x} className={'r ' + (v && v === low(l.itemId) && quoted.length > 1 ? 'best' : '')}>{v ? inr(v) : '—'}</td> })}</tr>)}</tbody>
      <tfoot>
        <tr className="big"><td>Total</td><td />{r.supplierIds.map(x => <td key={x} className="r">{total(x) != null ? inr(total(x)) : '—'}<br /><small className="muted">{total(x) != null ? '≈ ' + rs(total(x) * rate) : 'no quote yet'}</small></td>)}</tr>
        <tr><td>Lead time</td><td />{r.supplierIds.map(x => <td key={x} className="r">{r.quotes[x] ? r.quotes[x].leadDays + ' days' : '—'}</td>)}</tr>
        <tr><td>Note</td><td />{r.supplierIds.map(x => <td key={x} className="r"><small>{r.quotes[x]?.note || ''}</small></td>)}</tr>
        {can && <tr><td /><td />{r.supplierIds.map(x => <td key={x} className="r"><div className="stackbtn"><Btn className="sm" onClick={() => setEntry(x)}>{r.quotes[x] ? 'Edit quote' : 'Enter quote'}</Btn>{r.quotes[x] && <Btn className="sm" kind={x === best ? 'primary' : undefined} onClick={() => actions.awardRfq(id, x) && onClose()}>Award</Btn>}</div></td>)}</tr>}
      </tfoot>
    </table></div>
    {best && quoted.length > 1 && r.status === 'Open' && <p className="muted small">★ {P[best]?.name} is cheapest overall. Green cells are the lowest rate per part — the cheapest supplier isn't always the fastest, so check lead times.</p>}
    {r.status === 'Awarded' && <p className="info">Awarded to <b>{P[r.awardedTo]?.name}</b> — draft purchase order <b>{r.poNo}</b> in Purchase Orders.</p>}
    {entry && <QuoteEntry rfq={r} supplierId={entry} onClose={() => setEntry(null)} />}
  </Drawer>
}

function QuoteEntry({ rfq, supplierId, onClose }) {
  const { state: s, actions } = useStore()
  const I = itemMap(s), old = rfq.quotes[supplierId]
  const [q, setQ] = useState(old || { rates: Object.fromEntries(rfq.lines.map(l => [l.itemId, ''])), leadDays: 21, note: '', receivedOn: todayISO() })
  return <Drawer title={'Quote from ' + s.partners.find(p => p.id === supplierId)?.name} sub={rfq.no} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveQuote(rfq.id, supplierId, q) && onClose()}>Save quote</Btn></>}>
    {rfq.lines.map(l => <Field key={l.itemId} label={`${I[l.itemId]?.code} — ${l.qty} pcs (₹ per piece)`} hint={'Last paid ' + inr(I[l.itemId]?.inr)}><input type="number" step="0.01" value={q.rates[l.itemId]} onChange={e => setQ({ ...q, rates: { ...q.rates, [l.itemId]: e.target.value } })} /></Field>)}
    <div className="form2"><Field label="Lead time (days)"><input type="number" value={q.leadDays} onChange={e => setQ({ ...q, leadDays: +e.target.value })} /></Field><Field label="Received on"><input type="date" value={q.receivedOn} onChange={e => setQ({ ...q, receivedOn: e.target.value })} /></Field></div>
    <Field label="Note"><input value={q.note} onChange={e => setQ({ ...q, note: e.target.value })} placeholder="Validity, payment terms…" /></Field>
  </Drawer>
}
