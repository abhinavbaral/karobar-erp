// Office side of the salesmen's money: collections by station, cash each salesman holds (take it in),
// cheques (deposit / cleared / bounced), field expenses (approve), targets and stations.
import { useMemo, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { salesmen, userName, bankAccounts, bankLabel, defaultBank } from '@shared/store/calc.js'
import { fieldCollections, fieldExpenses, cashWith, byStation, stationName, progress, periodRange, thisMonthKey, thisFYKey, targetFor, CHEQUE_STATES, earningsOf, earningsTotal, signed, EARN_TYPES } from '@shared/store/field.js'
import { rs, fmtDate, sum, todayISO, addDays } from '@shared/lib/format.js'
import { bsMonthKey, bsMonthLabel } from '@shared/lib/bs.js'
import { Btn, Badge, Drawer, Field, Empty, Stat } from '../components/ui.jsx'
import { latLngOf, gmapsRoute, gmapsPlace } from '../lib/geo.js'

const OFFICE = ['Owner', 'Supervisor', 'Billing', 'Accountant']
const CHQ_TONE = { 'In hand': 'warn', Deposited: 'info', Cleared: 'ok', Bounced: 'alert' }
const EXP_TONE = { Pending: 'warn', Approved: 'ok', Rejected: 'alert' }

// last 12 BS months plus this FY and last FY, newest first
function periods() {
  const out = [], seen = new Set()
  for (let d = 0; d < 380; d += 15) { const k = bsMonthKey(addDays(todayISO(), -d)); if (!seen.has(k)) { seen.add(k); out.push([k, bsMonthLabel(k)]) } }
  const fy = thisFYKey(), y = +fy.slice(3, 7), last = `FY ${y - 1}/${String(y % 100).padStart(2, '0')}`
  return [[fy, fy + ' (this year)'], ...out.slice(0, 12), [last, last]]
}

export function Collections() {
  const { state: s } = useStore()
  const [per, setPer] = useState(thisMonthKey()), r = periodRange(per)
  const [sm, setSm] = useState('')
  const list = fieldCollections(s, sm).filter(p => p.date >= r.from && p.date <= r.to && p.cheque?.status !== 'Bounced')
  const st = byStation(s, list), tot = sum(list, p => p.amount)
  const [open, setOpen] = useState(null)
  return <>
    <div className="row gap wrap">
      <Field label="Period"><select value={per} onChange={e => setPer(e.target.value)}>{periods().map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Salesman"><select value={sm} onChange={e => setSm(e.target.value)}><option value="">All salesmen</option>{salesmen(s).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
    </div>
    <div className="stats">
      <Stat label="Collected" value={rs(tot)} sub={`${list.length} receipts · ${r.label}`} />
      <Stat label="Cash" value={rs(sum(list.filter(p => p.mode === 'Cash'), p => p.amount))} />
      <Stat label="Cheques" value={rs(sum(list.filter(p => p.mode === 'Cheque'), p => p.amount))} />
      <Stat label="Stations" value={st.length} />
    </div>
    <div className="card"><h3>By station</h3>
      {!st.length ? <Empty>No collections in {r.label}.</Empty> : <div className="tablewrap"><table className="tbl">
        <thead><tr><th>Station</th><th className="r">Receipts</th><th className="r">Cash</th><th className="r">Cheques</th><th className="r">Total</th><th>Share</th></tr></thead>
        <tbody>{st.map(x => <tr key={x.id}><td><b>{x.name}</b></td><td className="r">{x.n}</td><td className="r">{rs(x.cash)}</td><td className="r">{rs(x.cheque)}</td><td className="r"><b>{rs(x.total)}</b></td>
          <td style={{ minWidth: 140 }}><div className="pbar"><i style={{ width: (tot ? (x.total / tot) * 100 : 0) + '%' }} /></div></td></tr>)}</tbody>
        <tfoot><tr><td><b>Total</b></td><td className="r">{list.length}</td><td className="r">{rs(sum(st, x => x.cash))}</td><td className="r">{rs(sum(st, x => x.cheque))}</td><td className="r"><b>{rs(tot)}</b></td><td /></tr></tfoot>
      </table></div>}
    </div>
    <div className="card"><h3>Receipts</h3>
      {!list.length ? <Empty>None.</Empty> : <div className="tablewrap"><table className="tbl">
        <thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>Station</th><th>Salesman</th><th>Mode</th><th className="r">Amount</th></tr></thead>
        <tbody>{[...list].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no)).slice(0, 150).map(p => { const c = s.partners.find(x => x.id === p.partnerId)
          return <tr key={p.id} className="click" onClick={() => setOpen(p)}><td><b>{p.no}</b></td><td>{fmtDate(p.date)}</td><td>{c?.name}</td><td>{stationName(s, c)}</td><td>{userName(s, p.salesmanId)}</td>
            <td>{p.mode === 'Cheque' ? <Badge tone={CHQ_TONE[p.cheque.status]}>{(['In hand', 'Deposited'].includes(p.cheque.status) ? 'PDC · ' : 'Cheque · ') + p.cheque.status}</Badge> : 'Cash'}</td><td className="r">{rs(p.amount)}</td></tr> })}</tbody></table></div>}
    </div>
    {open && <Drawer title={'Receipt ' + open.no} sub={`${fmtDate(open.date)} · ${userName(s, open.salesmanId)}`} onClose={() => setOpen(null)}>
      <p><b>{s.partners.find(x => x.id === open.partnerId)?.name}</b> · {rs(open.amount)} {open.mode.toLowerCase()}</p>
      {open.cheque && <p>Cheque {open.cheque.no} · {open.cheque.bank} · dated {fmtDate(open.cheque.date)} · <Badge tone={CHQ_TONE[open.cheque.status]}>{open.cheque.status}</Badge></p>}
      {open.ref && <p className="muted">Note: {open.ref}</p>}
      <p className="muted small">Entered {open.at || open.date}</p>
    </Drawer>}
  </>
}

export function CashWithSalesmen() {
  const { state: s, user, actions } = useStore()
  const can = OFFICE.includes(user.role)
  const [take, setTake] = useState(null)
  const rows = salesmen(s).map(m => ({ m, ...cashWith(s, m.id), pendingExp: sum(fieldExpenses(s, m.id).filter(e => e.status === 'Pending'), e => e.amount), lastHo: (s.handovers || []).find(h => h.salesmanId === m.id) }))
  return <>
    <p className="muted">Cash a salesman collected stays in <b>Cash with salesmen</b> until he hands it over. His approved expenses come off what he owes.</p>
    <div className="tablewrap"><table className="tbl">
      <thead><tr><th>Salesman</th><th className="r">Cash collected</th><th className="r">Handed over</th><th className="r">Approved expenses</th><th className="r">Holding now</th><th className="r">Expenses waiting</th><th>Last handover</th><th /></tr></thead>
      <tbody>{rows.map(x => <tr key={x.m.id}><td><b>{x.m.name}</b></td><td className="r">{rs(x.got)}</td><td className="r">{rs(x.gave)}</td><td className="r">{rs(x.spent)}</td>
        <td className={'r' + (x.holding < 0 ? ' bad' : '')}><b>{rs(x.holding)}</b>{x.holding < 0 && <><br /><small>we owe him</small></>}</td>
        <td className="r">{x.pendingExp ? rs(x.pendingExp) : '—'}</td><td>{x.lastHo ? `${fmtDate(x.lastHo.date)} · ${rs(x.lastHo.amount)}` : '—'}</td>
        <td className="r">{can && x.holding > 0 && <Btn kind="primary" className="sm" onClick={() => setTake({ salesmanId: x.m.id, amount: String(Math.round(x.holding)), to: 'Cash', bankId: defaultBank(s)?.id || '', note: '' })}>Take cash in</Btn>}</td></tr>)}</tbody>
    </table></div>
    <div className="card"><h3>Handovers</h3>
      {!(s.handovers || []).length ? <Empty>None yet.</Empty> : <div className="tablewrap"><table className="tbl"><thead><tr><th>No.</th><th>Date</th><th>Salesman</th><th>Into</th><th>Taken by</th><th className="r">Amount</th></tr></thead>
        <tbody>{s.handovers.slice(0, 60).map(h => <tr key={h.id}><td><b>{h.no}</b></td><td>{fmtDate(h.date)}</td><td>{userName(s, h.salesmanId)}</td><td>{h.to === 'Bank' ? bankLabel(bankAccounts(s).find(b => b.id === h.bankId) || { name: 'Bank' }) : 'Cash box'}</td><td>{h.by}</td><td className="r">{rs(h.amount)}</td></tr>)}</tbody></table></div>}
    </div>
    {take && <Drawer title={'Take cash from ' + userName(s, take.salesmanId)} sub={`Holding ${rs(cashWith(s, take.salesmanId).holding)}`} onClose={() => setTake(null)}
      foot={<><Btn onClick={() => setTake(null)}>Cancel</Btn><Btn kind="primary" onClick={() => actions.receiveCash(take) && setTake(null)}>Take Rs {(+take.amount || 0).toLocaleString('en-IN')} in</Btn></>}>
      <Field label="Amount handed over"><input inputMode="decimal" value={take.amount} onChange={e => setTake({ ...take, amount: e.target.value })} /></Field>
      <Field label="Into"><div className="seg" role="group" aria-label="Into">{[['Cash', 'Cash box'], ['Bank', 'Straight to bank']].map(([k, l]) => <button key={k} type="button" className={take.to === k ? 'on' : ''} onClick={() => setTake({ ...take, to: k })}>{l}</button>)}</div></Field>
      {take.to === 'Bank' && <Field label="Bank account"><select value={take.bankId} onChange={e => setTake({ ...take, bankId: e.target.value })}>{bankAccounts(s).filter(b => b.type !== 'Loan').map(b => <option key={b.id} value={b.id}>{bankLabel(b)}</option>)}</select></Field>}
      <Field label="Note"><input value={take.note} onChange={e => setTake({ ...take, note: e.target.value })} /></Field>
    </Drawer>}
  </>
}

export function Cheques() {
  const { state: s, user, actions } = useStore()
  const can = OFFICE.includes(user.role)
  const [f, setF] = useState('open'), [bank, setBank] = useState(defaultBank(s)?.id || '')
  const all = fieldCollections(s).filter(p => p.cheque), list = all.filter(p => f === 'all' || (f === 'open' ? ['In hand', 'Deposited'].includes(p.cheque.status) : p.cheque.status === f)).sort((a, b) => a.cheque.date.localeCompare(b.cheque.date))
  const n = k => all.filter(p => k === 'all' || (k === 'open' ? ['In hand', 'Deposited'].includes(p.cheque.status) : p.cheque.status === k)).length
  return <>
    <div className="row between wrap">
      <div className="chips">{[['open', 'Not cleared'], ...CHEQUE_STATES.map(x => [x, x]), ['all', 'All']].map(([k, l]) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l}<i>{n(k)}</i></button>)}</div>
      {can && <Field label="Deposit into"><select value={bank} onChange={e => setBank(e.target.value)}>{bankAccounts(s).filter(b => b.type !== 'Loan').map(b => <option key={b.id} value={b.id}>{bankLabel(b)}</option>)}</select></Field>}
    </div>
    {!list.length ? <Empty>No cheques here.</Empty> : <div className="tablewrap"><table className="tbl">
      <thead><tr><th>Cheque</th><th>Bank</th><th>Dated</th><th>Customer</th><th>Station</th><th>Salesman</th><th className="r">Amount</th><th>Status</th><th /></tr></thead>
      <tbody>{list.map(p => { const c = s.partners.find(x => x.id === p.partnerId), q = p.cheque, post = q.date > todayISO()
        return <tr key={p.id}><td><b>{q.no}</b><br /><small className="muted">{p.no}</small></td><td>{q.bank}</td><td>{fmtDate(q.date)}{post && <><br /><Badge tone="info">Post-dated</Badge></>}</td><td>{c?.name}</td><td>{stationName(s, c)}</td><td>{userName(s, p.salesmanId)}</td><td className="r">{rs(p.amount)}</td>
          <td><Badge tone={CHQ_TONE[q.status]}>{q.status}</Badge></td>
          <td className="r nowrap">{can && q.status === 'In hand' && <Btn className="sm" disabled={post} title={post ? 'Not before the cheque date' : ''} onClick={() => actions.chequeStatus(p.id, 'Deposited', bank)}>Deposited</Btn>}
            {can && q.status === 'Deposited' && <><Btn className="sm" kind="primary" onClick={() => actions.chequeStatus(p.id, 'Cleared')}>Cleared</Btn> <Btn className="sm" kind="danger" onClick={() => confirm(`Mark cheque ${q.no} as bounced? Rs ${p.amount.toLocaleString('en-IN')} goes back on ${c?.name}'s balance.`) && actions.chequeStatus(p.id, 'Bounced')}>Bounced</Btn></>}</td></tr> })}</tbody>
    </table></div>}
  </>
}

export function FieldExpenses() {
  const { state: s, user, actions } = useStore()
  const can = ['Owner', 'Supervisor'].includes(user.role)
  const [f, setF] = useState('Pending'), [note, setNote] = useState({})
  const all = fieldExpenses(s), list = all.filter(e => f === 'all' || e.status === f)
  const n = k => all.filter(e => k === 'all' || e.status === k).length
  return <>
    <div className="chips">{[['Pending', 'Waiting'], ['Approved', 'Approved'], ['Rejected', 'Rejected'], ['all', 'All']].map(([k, l]) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l}<i>{n(k)}</i></button>)}</div>
    {!list.length ? <Empty>{f === 'Pending' ? 'Nothing waiting.' : 'None.'}</Empty> : <div className="tablewrap"><table className="tbl">
      <thead><tr><th>No.</th><th>Date</th><th>Salesman</th><th>For</th><th>Note</th><th className="r">Amount</th><th>Status</th>{can && f === 'Pending' && <th />}</tr></thead>
      <tbody>{list.map(e => <tr key={e.id}><td><b>{e.no}</b></td><td>{fmtDate(e.date)}</td><td>{userName(s, e.salesmanId)}</td><td>{e.category}</td><td>{e.note || <span className="muted">—</span>}{e.reason && <><br /><small className="bad">{e.reason}</small></>}</td><td className="r">{rs(e.amount)}</td>
        <td><Badge tone={EXP_TONE[e.status]}>{e.status}</Badge>{e.decidedBy && <><br /><small className="muted">{e.decidedBy}</small></>}</td>
        {can && f === 'Pending' && <td className="r nowrap"><input className="reason sm" placeholder="Reason to reject" value={note[e.id] || ''} onChange={x => setNote({ ...note, [e.id]: x.target.value })} aria-label={'Reason to reject ' + e.no} /> <Btn className="sm" kind="danger" onClick={() => actions.decideFieldExpense(e.id, 'reject', note[e.id])}>Reject</Btn> <Btn className="sm" kind="primary" onClick={() => actions.decideFieldExpense(e.id, 'approve')}>Approve</Btn></td>}</tr>)}</tbody>
    </table></div>}
    <p className="muted small">Approved expenses post to <b>Expense — Field …</b> and come off the cash the salesman holds.</p>
  </>
}

export function Targets() {
  const { state: s, user, actions } = useStore()
  const [per, setPer] = useState(thisMonthKey())
  const [edit, setEdit] = useState(null)
  const can = user.role === 'Owner'
  return <>
    <div className="row gap wrap"><Field label="Period"><select value={per} onChange={e => setPer(e.target.value)}>{periods().map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
    <div className="tablewrap"><table className="tbl">
      <thead><tr><th>Salesman</th><th>Collection</th><th>Sales (taxable)</th><th>Pieces sold</th>{can && <th />}</tr></thead>
      <tbody>{salesmen(s).map(m => { const pr = progress(s, m.id, per)
        return <tr key={m.id}><td><b>{m.name}</b></td>
          {pr.rows.map(r => <td key={r.label} style={{ minWidth: 190 }}>{r.target ? <><div className="row between small"><span>{r.money ? rs(r.done) : r.done.toLocaleString('en-IN')} / {r.money ? rs(r.target) : r.target.toLocaleString('en-IN')}</span><b>{r.pct}%</b></div>
            <div className="pbar"><i style={{ width: Math.min(100, r.pct) + '%', background: r.pct >= 100 ? 'var(--ok, #067647)' : undefined }} /></div></> : <span className="muted">{r.money ? rs(r.done) : r.done.toLocaleString('en-IN')} · no target</span>}</td>)}
          {can && <td className="r"><Btn className="sm" onClick={() => { const t = targetFor(s, m.id, per) || {}; setEdit({ salesmanId: m.id, period: per, collection: t.collection || '', sales: t.sales || '', qty: t.qty || '' }) }}>Set target</Btn></td>}</tr> })}</tbody>
    </table></div>
    {!can && <p className="muted small">Only the owner sets targets.</p>}
    {edit && <Drawer title={`Target — ${userName(s, edit.salesmanId)}`} sub={periodRange(edit.period).label} onClose={() => setEdit(null)}
      foot={<><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveTarget(edit) && setEdit(null)}>Save target</Btn></>}>
      {[['collection', 'Collection (Rs)', 'e.g. 10,00,00,000 for 10 crore'], ['sales', 'Sales, taxable (Rs)', 'Invoiced value before VAT'], ['qty', 'Pieces sold', 'e.g. 50,000']].map(([k, l, h]) =>
        <Field key={k} label={l} hint={h}><input inputMode="numeric" value={edit[k]} onChange={e => setEdit({ ...edit, [k]: e.target.value.replace(/[^0-9.]/g, '') })} /></Field>)}
    </Drawer>}
  </>
}

export function Stations() {
  const { state: s, user, actions } = useStore()
  const can = ['Owner', 'Supervisor'].includes(user.role)
  const [edit, setEdit] = useState(null)
  const towns = useMemo(() => [...new Set(s.partners.filter(p => p.type === 'C').map(p => p.town))].sort(), [s.partners])
  return <>
    <div className="row between"><p className="muted">Every customer belongs to one station. Collections, dues and the salesman's app split by station.</p>{can && <Btn kind="primary" onClick={() => setEdit({ name: '', towns: [] })}>New station</Btn>}</div>
    <div className="tablewrap"><table className="tbl">
      <thead><tr><th>Station</th><th>Towns</th><th className="r">Customers</th>{can && <th />}</tr></thead>
      <tbody>{(s.stations || []).map(x => <tr key={x.id}><td><b>{x.name}</b></td><td>{x.towns.join(', ') || '—'}</td><td className="r">{s.partners.filter(p => p.type === 'C' && p.stationId === x.id).length}</td>
        {can && <td className="r"><Btn className="sm" onClick={() => setEdit({ ...x, towns: [...x.towns] })}>Edit</Btn></td>}</tr>)}</tbody>
    </table></div>
    {edit && <Drawer title={edit.id ? 'Edit station' : 'New station'} onClose={() => setEdit(null)} foot={<><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveStation(edit) && setEdit(null)}>Save station</Btn></>}>
      <Field label="Station name" hint="e.g. Birgunj station"><input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></Field>
      <fieldset className="field"><legend>Towns in this station</legend>
        <div className="checks">{towns.map(tw => { const other = (s.stations || []).find(x => x.id !== edit.id && x.towns.includes(tw))
          return <label key={tw} className="check"><input type="checkbox" checked={edit.towns.includes(tw)} onChange={e => setEdit(x => ({ ...x, towns: e.target.checked ? [...x.towns, tw] : x.towns.filter(y => y !== tw) }))} /> {tw}{other && <small className="muted"> (now {other.name})</small>}</label> })}</div>
        <small className="muted">Customers in these towns move to this station, unless their station was set by hand.</small></fieldset>
    </Drawer>}
  </>
}

export function Earnings() {
  const { state: s, user, actions } = useStore()
  const can = ['Owner', 'Supervisor'].includes(user.role)
  const [sm, setSm] = useState(salesmen(s)[0]?.id || ''), [edit, setEdit] = useState(null)
  const list = earningsOf(s, sm), months = [...new Set(list.map(e => e.period))]
  const blank = () => ({ salesmanId: sm, period: thisMonthKey(), type: 'Commission', amount: '', note: '' })
  return <>
    <div className="row between wrap">
      <Field label="Salesman"><select value={sm} onChange={e => setSm(e.target.value)}>{salesmen(s).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
      {can && <Btn kind="primary" onClick={() => setEdit(blank())}>Add earning</Btn>}
    </div>
    <div className="stats">
      <Stat label="This month" value={rs(earningsTotal(s, sm, thisMonthKey()).total)} sub={bsMonthLabel(thisMonthKey())} />
      <Stat label="This year" value={rs(earningsTotal(s, sm, thisFYKey()).total)} sub={thisFYKey()} />
      <Stat label="All entries" value={list.length} />
    </div>
    {!list.length ? <Empty>No earnings entered for {userName(s, sm)} yet.</Empty> : months.map(k => { const rows = list.filter(e => e.period === k)
      return <div className="card" key={k}><div className="row between"><h3 style={{ margin: 0 }}>{bsMonthLabel(k)}</h3><b>{rs(sum(rows, signed))}</b></div>
        <table className="tbl"><tbody>{rows.map(e => <tr key={e.id}><td>{e.type}</td><td>{e.note || <span className="muted">—</span>}</td><td className="muted small">by {e.by}</td>
          <td className={'r' + (e.type === 'Deduction' ? ' bad' : '')}>{e.type === 'Deduction' ? '− ' : ''}{rs(e.amount)}</td>
          {can && <td className="r nowrap"><Btn className="sm" onClick={() => setEdit({ ...e, amount: String(e.amount) })}>Edit</Btn> <Btn className="sm" kind="danger" onClick={() => confirm('Remove this ' + e.type.toLowerCase() + '?') && actions.deleteEarning(e.id)}>Remove</Btn></td>}</tr>)}</tbody></table></div> })}
    {!can && <p className="muted small">Only the owner or the supervisor enters earnings.</p>}
    {edit && <Drawer title={(edit.id ? 'Edit ' : 'Add ') + 'earning — ' + userName(s, edit.salesmanId)} onClose={() => setEdit(null)}
      foot={<><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveEarning(edit) && setEdit(null)}>Save</Btn></>}>
      <Field label="Month"><select value={edit.period} onChange={e => setEdit({ ...edit, period: e.target.value })}>{periods().filter(([k]) => !k.startsWith('FY')).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="For"><div className="seg" role="group" aria-label="Earning type">{EARN_TYPES.map(x => <button key={x} type="button" className={edit.type === x ? 'on' : ''} onClick={() => setEdit({ ...edit, type: x })}>{x}</button>)}</div></Field>
      <Field label="Amount (Rs)" hint={edit.type === 'Deduction' ? 'Taken off his total (advance, shortage…)' : ''}><input inputMode="decimal" value={edit.amount} onChange={e => setEdit({ ...edit, amount: e.target.value })} /></Field>
      <Field label="Note"><input value={edit.note} onChange={e => setEdit({ ...edit, note: e.target.value })} placeholder="e.g. 1% of Poush collection" /></Field>
    </Drawer>}
  </>
}

// where the salesman checked in, in order, on Google Maps (his phone's GPS at check-in; the shop's pin if no GPS)
const distM = (a, b) => { const R = 6371000, r = x => x * Math.PI / 180, dLat = r(b[0] - a[0]), dLng = r(b[1] - a[1]); const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLng / 2) ** 2; return Math.round(2 * R * Math.asin(Math.sqrt(h))) }
export function VisitMap() {
  const { state: s } = useStore()
  const [sm, setSm] = useState(salesmen(s)[0]?.id || ''), [day, setDay] = useState(todayISO()), [sel, setSel] = useState(0)
  const vis = (s.visits || []).filter(v => v.salesmanId === sm && v.date === day).sort((a, b) => a.in.localeCompare(b.in))
  const rows = vis.map(v => { const p = s.partners.find(x => x.id === v.partnerId), shop = latLngOf(s, p), gps = v.gps ? [v.gps.lat, v.gps.lng] : null
    return { v, p, at: gps || shop, gps, shop, away: gps && shop ? distM(gps, shop) : null } })
  const cur = rows[Math.min(sel, rows.length - 1)]
  const days = [...new Set((s.visits || []).filter(v => v.salesmanId === sm).map(v => v.date))].sort().reverse().slice(0, 14)
  return <div className="card">
    <div className="row between wrap"><h3 style={{ margin: 0 }}>Visits on the map</h3>
      <div className="row gap wrap">
        <select style={{ width: 'auto' }} value={sm} onChange={e => { setSm(e.target.value); setSel(0) }} aria-label="Salesman">{salesmen(s).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <select style={{ width: 'auto' }} value={day} onChange={e => { setDay(e.target.value); setSel(0) }} aria-label="Day">{[...new Set([todayISO(), ...days])].map(d => <option key={d} value={d}>{d === todayISO() ? 'Today' : fmtDate(d)}</option>)}</select>
        {rows.length > 0 && <a className="btn" href={gmapsRoute(rows.map(r => r.at))} target="_blank" rel="noreferrer">Open the day's route in Google Maps ↗</a>}
      </div></div>
    {!rows.length ? <Empty>No check-ins {day === todayISO() ? 'yet today' : 'that day'}.</Empty> : <div className="vmap">
      <ol className="vlist">{rows.map((r, i) => <li key={r.v.id} className={i === sel ? 'on' : ''} onClick={() => setSel(i)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && setSel(i)}>
        <b>{i + 1}. {r.p?.name}</b><br /><small className="muted">in {r.v.in}{r.v.out ? ' · out ' + r.v.out : ' · still there'}{r.v.outcome ? ' · ' + r.v.outcome : ''}</small><br />
        <small>{r.gps ? (r.away > 300 ? <span className="bad">GPS {r.away >= 1000 ? (r.away / 1000).toFixed(1) + ' km' : r.away + ' m'} from the shop</span> : <span className="good">GPS at the shop{r.away != null ? ` (${r.away} m)` : ''}</span>) : <span className="muted">no GPS — shown at the shop's pin</span>}</small></li>)}</ol>
      {cur?.at && <div className="vframe"><iframe title={'Map: ' + cur.p?.name} src={`https://maps.google.com/maps?q=${cur.at[0]},${cur.at[1]}&z=16&output=embed`} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
        <a href={gmapsPlace(cur.at, cur.p?.name)} target="_blank" rel="noreferrer" className="small">Open {cur.p?.name} in Google Maps ↗</a></div>}
    </div>}
  </div>
}
