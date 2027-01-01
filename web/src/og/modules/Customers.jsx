// Sales → Customers: balances, aging and the customer form (same layout as Purchase → Vendors)
import { useMemo, useState } from 'react'
import { DateInput } from '../components/DateInput.jsx'
import { stationOf, stationName, SHOP_TYPE_LIST, SEGMENTS, WEEKDAYS } from '@shared/store/field.js'
import { useStore } from '@shared/store/store.jsx'
import { aging, customerBalance, docTotals, salesmen, userName, visibleCustomers, isPdc, pdcOf } from '@shared/store/calc.js'
import { PdcLine } from '../components/Pdc.jsx'
import { rs, short, fmtDate, sum, todayISO } from '@shared/lib/format.js'
import { Btn, Drawer, Search, Stat, Badge, Bars, Empty, Tabs } from '../components/ui.jsx'
import { WhatsAppPanel, lastReminder, ago } from '../components/WhatsApp.jsx'
import { takeKept } from '../lib/intent.js'

import { parseLatLng, gmapsPlace, latLngOf } from '../lib/geo.js'
import { PartyBills } from '../components/Bills.jsx'

const PROVINCES = ['Koshi', 'Madhesh', 'Bagmati', 'Gandaki', 'Lumbini', 'Karnali', 'Sudurpashchim']

// area = the sales region whose towns include the customer's town
export const areaOf = (s, p) => (s.regions || []).find(r => r.towns.includes(p.town))

const B = ['0-30', '31-60', '61-90', '90+']
const BL = { '0-30': 'Dues 0–30 days', '31-60': 'Dues 31–60 days', '61-90': 'Dues 61–90 days', '90+': 'Dues 90+ days' }
const blankAddr = () => ({ attention: '', country: 'Nepal', street1: '', street2: '', city: '', state: '', pin: '', phone: '' })
const CAN_EDIT = ['Owner', 'Supervisor', 'Accountant', 'Billing']

export default function Customers() {
  const { state: s, user } = useStore()
  const [edit, setEdit] = useState(() => takeKept('new-customer') ? {} : null)
  const [q, setQ] = useState(''), [open, setOpen] = useState(null), [sort, setSort] = useState('overdue'), [area, setArea] = useState(''), [queue, setQueue] = useState(null)
  const can = CAN_EDIT.includes(user.role)
  const rows = useMemo(() => visibleCustomers(s, user)
    .filter(p => !q || (p.name + ' ' + (p.company || '') + ' ' + p.town).toLowerCase().includes(q.toLowerCase()))
    .filter(p => !area || (area === 'none' ? !areaOf(s, p) : areaOf(s, p)?.id === area))
    .map(p => ({ p, area: areaOf(s, p), bal: customerBalance(s, p.id), ag: aging(s, p.id) }))
    .sort((a, b) => sort === 'name' ? a.p.name.localeCompare(b.p.name) : sort === 'balance' ? b.bal - a.bal : (b.ag['90+'] + b.ag['61-90']) - (a.ag['90+'] + a.ag['61-90'])), [s, q, sort, area, user])
  const tot = Object.fromEntries(B.map(k => [k, sum(rows, r => r.ag[k])]))
  if (edit) return <CustomerForm cust={edit.id ? edit : null} onDone={() => setEdit(null)} />

  return <div className="page">
    <div className="ph"><div><h1>Customers</h1></div>
      <div className="row">{(() => { const due = rows.filter(r => r.ag['31-60'] + r.ag['61-90'] + r.ag['90+'] > 0); return due.length > 0 && <Btn onClick={() => setQueue(due.map(r => r.p.id))}>Remind overdue on WhatsApp ({due.length})</Btn> })()}
        {can && <Btn kind="primary" onClick={() => setEdit({})}>New customer</Btn>}</div></div>
    <div className="stats">
      <Stat label="Customers" value={rows.length} />
      <Stat label="Receivable" value={short(sum(rows, r => Math.max(0, r.bal)))} />
      {B.map(k => <Stat key={k} label={BL[k]} value={short(tot[k])} tone={k === '90+' || k === '61-90' ? 'down' : ''} />)}
    </div>
    <div className="filters">
      <Search value={q} onChange={setQ} placeholder="Search customers or towns" />
      <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort"><option value="overdue">Most overdue first</option><option value="balance">Highest balance</option><option value="name">Name</option></select>
      <select value={area} onChange={e => setArea(e.target.value)} aria-label="Area"><option value="">All areas</option>{(s.regions || []).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}<option value="none">No area</option></select>
    </div>
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>Customer</th><th>Area</th><th>Salesman</th><th className="r">Credit limit</th><th className="r">Outstanding</th><th className="r" title="Cheques not cleared yet — not counted as paid">PDC</th><th>Limit used</th>{B.map(k => <th key={k} className="r">{BL[k]}</th>)}<th>Last reminded</th></tr></thead>
      <tbody>{rows.map(({ p, area: ar, bal, ag }) => <tr key={p.id} className="click" onClick={() => setOpen(p.id)}>
        <td><b>{p.name}</b> {p.active === false && <Badge tone="mute">Inactive</Badge>}<br /><small className="muted">{p.town}</small></td>
        <td>{ar?.name || <span className="muted">—</span>}</td>
        <td>{userName(s, p.salesmanId) || <span className="muted">Unassigned</span>}</td>
        <td className="r">{p.creditLimit ? short(p.creditLimit) : <span className="muted">Not set</span>}</td><td className="r">{rs(bal)}</td><td className="r">{(x => x ? short(x) : '')(pdcOf(s, p.id).total)}</td>
        <td>{p.creditLimit > 0 && <span className="meter"><i style={{ width: Math.min(100, bal / p.creditLimit * 100) + '%' }} className={bal > p.creditLimit ? 'over' : ''} /></span>}</td>
        {B.map(k => <td key={k} className={'r ' + ((k === '90+' || k === '61-90') && ag[k] ? 'red' : '')}>{ag[k] ? short(ag[k]) : '—'}</td>)}<td>{(() => { const l = lastReminder(s, p.id); return l ? <small>{ago(l.at)}<br /><span className="muted">{l.by}</span></small> : <span className="muted">—</span> })()}</td></tr>)}</tbody>
    </table></div>
    {!rows.length && <Empty>No customers match.</Empty>}
    {queue && <RemindQueue ids={queue} onClose={() => setQueue(null)} />}
    {open && <Statement id={open} onClose={() => setOpen(null)} onEdit={can ? p => { setOpen(null); setEdit(p) } : null} />}
  </div>
}

function Statement({ id, onClose, onEdit }) {
  const { state: s } = useStore()
  const p = s.partners.find(x => x.id === id), ag = aging(s, id)
  const entries = [
    ...s.docs.filter(d => d.kind === 'INV' && d.partnerId === id).map(d => ({ date: d.date, ref: d.no, dr: docTotals(d, s.company.vat).total, cr: 0 })),
    ...s.docs.filter(d => d.kind === 'SR' && d.partnerId === id).map(d => ({ date: d.date, ref: d.no + ' · return', dr: 0, cr: docTotals(d, s.company.vat).total })),
    ...s.payments.filter(x => x.kind === 'in' && x.partnerId === id && x.cheque?.status !== 'Bounced' && !isPdc(x)).map(x => ({ date: x.date, ref: x.no + ' · ' + x.mode, dr: 0, cr: x.amount })),
  ].sort((a, b) => a.date.localeCompare(b.date))
  let run = 0; entries.forEach(e => { run += e.dr - e.cr; e.bal = run })
  const orders = s.docs.filter(d => d.kind === 'SO' && d.partnerId === id && d.status !== 'Invoiced' && d.status !== 'Rejected')
  const phone = p.mobile || p.workPhone || p.billing?.phone || p.phone
  return <Drawer wide title={p.name} sub={[p.town, stationName(s, p) + ' station', areaOf(s, p)?.name, p.pan && 'PAN ' + p.pan, phone, (p.terms || 45) + '-day credit'].filter(Boolean).join(' · ')} onClose={onClose}>
    <p className="row">{onEdit && <Btn onClick={() => onEdit(p)}>Edit customer</Btn>}<a className="maplink" href={gmapsPlace(latLngOf(s, p), p.name + ' ' + p.town)} target="_blank" rel="noreferrer">Open in Google Maps ↗</a></p>
    <div className="stats"><Stat label="Outstanding" value={rs(run)} /><Stat label="Credit limit" value={p.creditLimit ? rs(p.creditLimit) : 'Not set'} /><Stat label="Over 60 days" value={rs(ag['61-90'] + ag['90+'])} tone={ag['61-90'] + ag['90+'] ? 'down' : ''} /></div>
    <PdcLine partnerId={id} />
    <Bars rows={B.map(k => ({ label: BL[k], value: ag[k] }))} fmt={rs} accent />
    <PartyBills partnerId={id} />
    {orders.length > 0 && <p>Open orders: {orders.map(o => <span key={o.id}> <b>{o.no}</b> <Badge>{o.status}</Badge></span>)}</p>}
    <h4>WhatsApp</h4>
    <WhatsAppPanel partner={p} />
    <h4>Statement of account</h4>
    <div className="scroll"><table className="tbl"><thead><tr><th>Date</th><th>Reference</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Balance</th></tr></thead>
      <tbody>{entries.slice().reverse().slice(0, 60).map((e, i) => <tr key={i}><td>{fmtDate(e.date)}</td><td>{e.ref}</td><td className="r">{e.dr ? rs(e.dr) : ''}</td><td className="r green">{e.cr ? rs(e.cr) : ''}</td><td className="r">{rs(e.bal)}</td></tr>)}</tbody></table></div>
  </Drawer>
}

// defined outside the form so inputs keep focus while typing
const Row = ({ label, req, children }) => <div className="frow"><label className={req ? 'req' : ''}>{label}{req && '*'}</label><div className="fctl">{children}</div></div>

// New / edit customer: contact block, then Other details · Address · Remarks
export function CustomerForm({ cust, onDone, backLabel = 'Customers' }) {
  const { state: s, actions } = useStore()
  const ob = cust && s.docs.find(d => d.partnerId === cust.id && d.opening != null)
  const [f, setF] = useState(() => ({
    salutation: '', first: '', last: '', company: '', name: '', email: '', workPhone: '', mobile: cust?.phone || '', language: 'Nepali',
    pan: '', opening: ob ? String(ob.opening) : '', creditLimit: '', terms: 45, salesmanId: '', remarks: '', active: true,
    ...cust, billing: { ...blankAddr(), city: cust?.town || '', ...(cust?.billing || {}) }, shipping: { ...blankAddr(), ...(cust?.shipping || {}) },
  }))
  const [tab, setTab] = useState('other')
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  // Deals in: the four standard kinds plus any added on a customer, so a new kind shows for everyone once saved
  const [newSeg, setNewSeg] = useState(null)
  const segments = [...new Set([...SEGMENTS, ...(s.partners || []).flatMap(p => p.segments || []), ...(f.segments || [])])]
  const addSeg = () => { const v = (newSeg || '').trim(); if (!v) { setNewSeg(null); return }
    const known = segments.find(x => x.toLowerCase() === v.toLowerCase()) || v
    set('segments', [...new Set([...(f.segments || []), known])]); setNewSeg(null) }
  const setAddr = (which, k, v) => setF(x => ({ ...x, [which]: { ...x[which], [k]: v } }))
  const names = [...new Set([f.company, [f.salutation, f.first, f.last].filter(Boolean).join(' '), [f.first, f.last].filter(Boolean).join(' ')].filter(x => x && x.trim()))]
  const save = e => { e.preventDefault(); const { pin, ...rest } = f; const newId = cust?.id ? undefined : 'c' + Date.now().toString(36)
    if (actions.saveCustomer({ ...rest, ...(newId ? { newId } : {}), opening: +f.opening || 0, creditLimit: +f.creditLimit || 0, terms: +f.terms || 0 })) onDone(cust?.id || newId) }
  const addr = (which, title, extra) => <div className="addr"><h3>{title}{extra}</h3>
    {[['attention', 'Attention'], ['country', 'Country / region']].map(([k, l]) => <Row key={k} label={l}><input value={f[which][k]} onChange={e => setAddr(which, k, e.target.value)} aria-label={title + ' ' + l} /></Row>)}
    <Row label="Address"><textarea rows="2" placeholder="Street 1" value={f[which].street1} onChange={e => setAddr(which, 'street1', e.target.value)} aria-label={title + ' street 1'} /><textarea rows="2" placeholder="Street 2" value={f[which].street2} onChange={e => setAddr(which, 'street2', e.target.value)} aria-label={title + ' street 2'} /></Row>
    {[['city', 'City / town'], ['state', 'Province'], ['pin', 'Postal code'], ['phone', 'Phone']].map(([k, l]) => <Row key={k} label={l}><input value={f[which][k]} type={k === 'phone' ? 'tel' : 'text'} onChange={e => setAddr(which, k, e.target.value)} aria-label={title + ' ' + l} /></Row>)}
  </div>

  return <form className="page supform" onSubmit={save}>
    <div className="ph"><div><button type="button" className="back" onClick={() => onDone()}>← {backLabel}</button><h1>{cust ? 'Edit customer' : 'New customer'}</h1></div></div>
    <section className="fblock">
      <Row label="Primary contact"><div className="three">
        <select value={f.salutation} onChange={e => set('salutation', e.target.value)} aria-label="Salutation"><option value="">Salutation</option>{['Mr.', 'Mrs.', 'Ms.', 'Dr.'].map(x => <option key={x}>{x}</option>)}</select>
        <input placeholder="First name" value={f.first} onChange={e => set('first', e.target.value)} aria-label="First name" />
        <input placeholder="Last name" value={f.last} onChange={e => set('last', e.target.value)} aria-label="Last name" /></div></Row>
      <Row label="Company name"><input value={f.company} onChange={e => { const v = e.target.value; setF(x => ({ ...x, company: v, name: !x.name || x.name === x.company ? v : x.name })) }} aria-label="Company name" /></Row>
      <Row label="Display name" req><input id="cust-name" list="cust-names" value={f.name} onChange={e => set('name', e.target.value)} placeholder="Select or type to add" required aria-label="Display name" />
        <datalist id="cust-names">{names.map(n => <option key={n} value={n} />)}</datalist></Row>
      <Row label="Email address"><input type="email" value={f.email} onChange={e => set('email', e.target.value)} aria-label="Email address" /></Row>
      <Row label="Phone"><div className="two"><input type="tel" placeholder="Work phone" value={f.workPhone} onChange={e => set('workPhone', e.target.value)} aria-label="Work phone" /><input type="tel" placeholder="Mobile" value={f.mobile} onChange={e => set('mobile', e.target.value)} aria-label="Mobile" /></div></Row>
      <Row label="Customer language"><select value={f.language} onChange={e => set('language', e.target.value)} aria-label="Customer language"><option>Nepali</option><option>English</option><option>Hindi</option></select></Row>
    </section>

    <Tabs value={tab} onChange={setTab} tabs={[['other', 'Other details'], ['address', 'Address'], ['remarks', 'Remarks']]} />
    {tab === 'other' && <section className="fblock">
      <Row label="Shop type"><select value={f.shopType || ''} onChange={e => set('shopType', e.target.value)} aria-label="Shop type"><option value="">—</option>{SHOP_TYPE_LIST.map(x => <option key={x}>{x}</option>)}</select></Row>
      <Row label="Deals in"><div className="checks row wrap gap">{segments.map(x => <label key={x} className="check"><input type="checkbox" checked={(f.segments || []).includes(x)} onChange={e => set('segments', e.target.checked ? [...(f.segments || []), x] : (f.segments || []).filter(y => y !== x))} /> {x}</label>)}
        {newSeg === null
          ? <button type="button" className="linkbtn" onClick={() => setNewSeg('')}>+ Add</button>
          : <span className="seg-add"><input autoFocus value={newSeg} onChange={e => setNewSeg(e.target.value)} placeholder="e.g. E-rickshaw" aria-label="New kind of vehicle"
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSeg() } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNewSeg(null) } }} />
            <button type="button" className="btn small" onClick={addSeg}>Add</button></span>}
      </div></Row>
      <Row label="Owner's mobile"><input type="tel" value={f.ownerPhone || ''} onChange={e => set('ownerPhone', e.target.value)} aria-label="Owner's mobile" /></Row>
      <Row label="Customer since"><DateInput value={f.since || ''} onChange={v => set('since', v)} aria-label="Customer since" /></Row>
      <Row label="Weekly off"><select value={f.weeklyOff || ''} onChange={e => set('weeklyOff', e.target.value)} aria-label="Weekly off"><option value="">—</option>{WEEKDAYS.map(x => <option key={x}>{x}</option>)}</select></Row>
      <Row label="Best time to visit"><select value={f.visitTime || ''} onChange={e => set('visitTime', e.target.value)} aria-label="Best time to visit"><option value="">—</option>{['Morning', 'Afternoon', 'Evening'].map(x => <option key={x}>{x}</option>)}</select></Row>
      <Row label="Landmark"><input value={f.landmark || ''} onChange={e => set('landmark', e.target.value)} placeholder="e.g. near bus park" aria-label="Landmark" /></Row>
      <Row label="PAN / VAT no."><input value={f.pan} onChange={e => set('pan', e.target.value)} aria-label="PAN" /></Row>
      <Row label="Area"><input value={areaOf(s, { town: f.billing.city })?.name || (f.billing.city ? 'No sales region has ' + f.billing.city + ' yet' : 'Set from the billing city (Address tab)')} disabled aria-label="Area" /></Row>
      <Row label="Station"><select value={f.stationPinned ? f.stationId || '' : ''} onChange={e => setF(x => ({ ...x, stationId: e.target.value, stationPinned: !!e.target.value }))} aria-label="Station"><option value="">{'From the town' + (stationOf(s, { town: f.billing.city }) ? ' — ' + stationOf(s, { town: f.billing.city }).name : '')}</option>{(s.stations || []).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Row>
      <Row label="Salesman"><select value={f.salesmanId} onChange={e => set('salesmanId', e.target.value)} aria-label="Salesman"><option value="">Unassigned</option>{salesmen(s).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Row>
      <Row label="Credit limit"><div className="prefix"><span>NPR</span><input type="number" min="0" value={f.creditLimit} onChange={e => set('creditLimit', e.target.value)} aria-label="Credit limit" placeholder="Orders above this need owner approval" /></div></Row>
      <Row label="Credit days"><input type="number" min="0" value={f.terms} onChange={e => set('terms', e.target.value)} aria-label="Credit days" />
        <label className="tog"><input type="checkbox" checked={!!f.creditCheck} onChange={e => set('creditCheck', e.target.checked)} />Send new orders to the owner when bills are past these credit days</label></Row>
      <Row label="Province"><select value={f.province || ''} onChange={e => set('province', e.target.value)} aria-label="Province"><option value="">—</option>{PROVINCES.map(x => <option key={x}>{x}</option>)}</select></Row>
      <Row label="Opening balance"><div className="prefix"><span>NPR</span><input type="number" min="0" value={f.opening} onChange={e => set('opening', e.target.value)} aria-label="Opening balance" placeholder="What they already owe you" /></div></Row>
      {cust && <Row label="Status"><label className="tog"><input type="checkbox" checked={f.active !== false} onChange={e => set('active', e.target.checked)} />Active customer</label></Row>}
    </section>}
    {tab === 'address' && <section className="fblock">
      <Row label="Shop location"><input value={f.pin ?? (f.lat != null && f.lat !== '' ? f.lat + ', ' + f.lng : '')} onChange={e => { const v = e.target.value, ll = parseLatLng(v); setF(x => ({ ...x, pin: v, lat: ll ? ll[0] : '', lng: ll ? ll[1] : '' })) }} placeholder="Paste a Google Maps link or 26.6587, 87.7032" aria-label="Shop location" />
        <small className="muted">{f.lat !== '' && f.lat != null ? <>Pinned at {(+f.lat).toFixed(5)}, {(+f.lng).toFixed(5)} · <a href={gmapsPlace([+f.lat, +f.lng])} target="_blank" rel="noreferrer">check in Google Maps ↗</a></> : f.pin ? 'No coordinates found — in Google Maps, long-press the shop and copy the numbers' : 'Optional. Without it the shop shows near the town centre.'}</small></Row>
    </section>}
    {tab === 'address' && <div className="addrs">
      {addr('billing', 'Billing address')}
      {addr('shipping', 'Shipping address', <button type="button" className="linkbtn" onClick={() => set('shipping', { ...f.billing })}> (↓ Copy billing address)</button>)}
    </div>}
    {tab === 'remarks' && <section className="fblock"><Row label="Remarks"><textarea rows="5" value={f.remarks} onChange={e => set('remarks', e.target.value)} placeholder="For internal use — not shown to the customer" aria-label="Remarks" /></Row></section>}

    <div className="savebar"><Btn kind="primary" type="submit">Save</Btn><Btn type="button" onClick={onDone}>Cancel</Btn></div>
  </form>
}

// step through overdue customers one at a time: send, mark as sent, next party
function RemindQueue({ ids, onClose }) {
  const { state: s } = useStore()
  const [i, setI] = useState(0), p = s.partners.find(x => x.id === ids[i]), ag = aging(s, ids[i])
  const sentToday = ids.filter(id => (s.reminders || []).some(r => r.partnerId === id && r.kind === 'remind' && r.at.startsWith(todayISO()))).length
  return <Drawer wide title={`Overdue reminders · ${i + 1} of ${ids.length}`} sub={`${sentToday} sent today`} onClose={onClose}
    foot={<><Btn disabled={i === 0} onClick={() => setI(i - 1)}>← Previous</Btn><Btn kind="primary" disabled={i === ids.length - 1} onClick={() => setI(i + 1)}>Next party →</Btn></>}>
    <h3>{p.name} <small className="muted">· {p.town}</small></h3>
    <div className="stats"><Stat label="Outstanding" value={rs(customerBalance(s, p.id))} /><Stat label="Over 30 days" value={rs(ag['31-60'] + ag['61-90'] + ag['90+'])} tone="down" /></div>
    <PdcLine partnerId={p.id} />
    <WhatsAppPanel key={p.id} partner={p} kinds={['remind', 'confirm']} onSent={() => i < ids.length - 1 && setI(i + 1)} />
  </Drawer>
}
