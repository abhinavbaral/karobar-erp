// Bill by bill on the business side (Tally's bill-wise details). The cloud keeps the bills (0017): every invoice or
// purchase opens one with a due date, and receipts, payments, credit notes and claims are set against them.
//   · BillPick: on a receipt or payment, which bills it pays; the rest goes On Account or is kept as a named Advance
//   · PartyBills: a party's open bills and advances, and setting an advance (or On Account money) against a bill
import { useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { rs, fmtDate, todayISO, daysBetween } from '@shared/lib/format.js'
import { Btn, Badge, Field } from './ui.jsx'

const ADJUSTERS = ['Owner', 'Accountant', 'Billing']
const openBills = (s, pid) => (s.cloudBills?.bills || []).filter(b => b.partnerId === pid && !b.advance && b.open > 0.5)
  .sort((a, b) => String(a.date).localeCompare(String(b.date)))

/** value: undefined = oldest first; else [{ kind: agst|adv|onacc, bill, amount }]. Shown only when the cloud keeps bills. */
export function BillPick({ partnerId, amount, value, onChange }) {
  const { state: s } = useStore()
  if (!s.cloudBills || !partnerId) return null
  const bills = openBills(s, partnerId), total = +amount || 0
  const picked = value || null
  const agst = picked ? picked.filter(a => a.kind === 'agst') : []
  const rest = Math.max(0, total - agst.reduce((t, a) => t + (+a.amount || 0), 0))
  const restRow = picked?.find(a => a.kind !== 'agst') || { kind: 'onacc', bill: '' }
  const build = (ag, rr) => { const left = Math.max(0, total - ag.reduce((t, a) => t + (+a.amount || 0), 0)); return [...ag.filter(a => +a.amount > 0), ...(left > 0 ? [{ ...rr, amount: left }] : [])] }
  const setAmt = (bill, v) => onChange(build([...agst.filter(a => a.bill !== bill), { kind: 'agst', bill, amount: v }], restRow))
  const fillOldest = () => { let left = total; onChange(build(bills.map(b => { const t = Math.min(left, b.open); left -= t; return { kind: 'agst', bill: b.bill, amount: Math.round(t * 100) / 100 } }), restRow)) }
  return <div className="billpick">
    <div className="seg" role="group" aria-label="How this money is set against bills">
      <button type="button" className={!picked ? 'on' : ''} onClick={() => onChange(undefined)}>Oldest bills first</button>
      <button type="button" className={picked ? 'on' : ''} onClick={fillOldest}>Choose bills</button>
    </div>
    {!picked && <p className="muted small">{bills.length ? `Pays ${bills.length} open bill${bills.length === 1 ? '' : 's'} from the oldest; anything over goes On Account.` : 'No open bills: this goes On Account (or choose bills to keep it as a named advance).'}</p>}
    {picked && <>
      {bills.length > 0 && <div className="scroll"><table className="tbl">
        <thead><tr><th>Bill</th><th>Date</th><th>Due</th><th className="r">Pending</th><th className="r">Pay now</th></tr></thead>
        <tbody>{bills.map(b => { const a = agst.find(x => x.bill === b.bill); return <tr key={b.bill} className={b.due && b.due < todayISO() ? 'warnrow' : ''}>
          <td><b>{b.bill}</b></td><td>{fmtDate(b.date)}</td><td>{b.due ? fmtDate(b.due) : ''}</td><td className="r">{rs(b.open)}</td>
          <td className="r"><input type="number" min="0" max={b.open} value={a?.amount ?? ''} aria-label={'Pay against ' + b.bill}
            onChange={e => setAmt(b.bill, Math.min(b.open, Math.max(0, +e.target.value)))} /></td></tr> })}</tbody>
      </table></div>}
      {rest > 0.5 && <div className="row2">
        <Field label={`The rest (${rs(rest)})`}>
          <span className="seg" role="group" aria-label="What the rest becomes">
            <button type="button" className={restRow.kind === 'onacc' ? 'on' : ''} onClick={() => onChange(build(agst, { kind: 'onacc', bill: '' }))}>On Account</button>
            <button type="button" className={restRow.kind === 'adv' ? 'on' : ''} onClick={() => onChange(build(agst, { kind: 'adv', bill: restRow.bill || '' }))}>Advance</button>
          </span>
        </Field>
        {restRow.kind === 'adv' && <Field label="Advance name"><input value={restRow.bill} placeholder="e.g. Advance for SO-0012" onChange={e => onChange(build(agst, { kind: 'adv', bill: e.target.value }))} /></Field>}
      </div>}
    </>}
  </div>
}

/** a party's bills and advances, with "set against a bill" for the office */
export function PartyBills({ partnerId }) {
  const { state: s, user, actions } = useStore()
  const [f, setF] = useState(null)
  if (!s.cloudBills) return null
  const t = todayISO(), mine = s.cloudBills.bills.filter(b => b.partnerId === partnerId)
  const bills = mine.filter(b => !b.advance && b.open > 0.5), advs = mine.filter(b => b.advance)
  const onAcc = (s.cloudBills.onAccount || []).find(o => o.partnerId === partnerId && o.amount > 0.5)
  const sources = [...advs.map(a => ({ key: a.bill, label: 'Advance ' + a.bill, amt: -a.open })), ...(onAcc ? [{ key: '', label: 'On Account', amt: onAcc.amount }] : [])]
  const can = ADJUSTERS.includes(user.role) && sources.length > 0 && bills.length > 0
  const start = () => { const src = sources[0], to = bills[0]; setF({ from: src.key, to: to.bill, amount: Math.min(src.amt, to.open) }) }
  const save = async () => { if (await actions.adjustBills({ partnerId, ...f })) setF(null) }
  return <>
    <h4>Bills {bills.length > 0 && <Badge tone={bills.some(b => b.due && b.due < t) ? 'alert' : 'mute'}>{bills.length} open</Badge>}</h4>
    {!bills.length && !sources.length && <p className="muted small">No open bills.</p>}
    {bills.length > 0 && <div className="scroll"><table className="tbl">
      <thead><tr><th>Bill</th><th>Date</th><th>Due</th><th className="r">Overdue</th><th className="r">Bill amount</th><th className="r">Pending</th></tr></thead>
      <tbody>{bills.map(b => { const od = b.due ? daysBetween(b.due, t) : 0; return <tr key={b.bill} className={od > 0 ? 'warnrow' : ''}>
        <td><b>{b.bill}</b></td><td>{fmtDate(b.date)}</td><td>{b.due ? fmtDate(b.due) : ''}</td><td className="r">{od > 0 ? od + ' d' : ''}</td><td className="r">{rs(b.original)}</td><td className="r">{rs(b.open)}</td></tr> })}</tbody>
    </table></div>}
    {sources.length > 0 && <p className="small">Not set against a bill yet: {sources.map(x => <span key={x.label}> <b>{x.label}</b> {rs(x.amt)}</span>)}
      {can && !f && <> · <button className="link" onClick={start}>Set against a bill</button></>}</p>}
    {f && <div className="row2">
      <Field label="From"><select value={f.from} onChange={e => setF({ ...f, from: e.target.value })}>{sources.map(x => <option key={x.label} value={x.key}>{x.label} · {rs(x.amt)}</option>)}</select></Field>
      <Field label="Against bill"><select value={f.to} onChange={e => setF({ ...f, to: e.target.value })}>{bills.map(b => <option key={b.bill} value={b.bill}>{b.bill} · {rs(b.open)} pending</option>)}</select></Field>
      <Field label="Amount (Rs)"><input type="number" min="0" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></Field>
      <span className="row"><Btn onClick={() => setF(null)}>Cancel</Btn><Btn kind="primary" disabled={!(+f.amount > 0)} onClick={save}>Set against bill</Btn></span>
    </div>}
  </>
}
