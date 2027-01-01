import CustomerSelect from '../components/CustomerSelect.jsx'
import { useState } from 'react'
import BankSelect from '../components/BankSelect.jsx'
import { useStore } from '@shared/store/store.jsx'
import { customerBalance, supplierBalance, partnerMap, importJvPaid, visibleCustomers } from '@shared/store/calc.js'
import { rs, fmtDate, sum, todayISO } from '@shared/lib/format.js'
import { Tabs, Btn, Drawer, Field, Search, Empty } from '../components/ui.jsx'
import { BillPick } from '../components/Bills.jsx'
import { takeIntent } from '../lib/intent.js'

// Money in and out: receipts from customers, payments to vendors. Sales documents live in Sales.
export default function Transactions() {
  const { state: s, user } = useStore()
  const canPay = ['Owner', 'Accountant'].includes(user.role)
  const [init] = useState(() => ['receipt', 'payment'].find(k => takeIntent(k)) || null)
  const [tab, setTab] = useState(init === 'payment' && canPay ? 'PV' : 'RC'), [q, setQ] = useState('')
  const [rcpt, setRcpt] = useState(init === 'receipt'), [pay, setPay] = useState(init === 'payment' && canPay)
  const P = partnerMap(s), month = todayISO().slice(0, 7)
  const seen = new Set(visibleCustomers(s, user).map(c => c.id))
  const money = kind => s.payments.filter(p => p.kind === kind && !p.notMoney && (kind === 'out' || user.role !== 'Salesman' || seen.has(p.partnerId)))
  const list = money(tab === 'PV' ? 'out' : 'in').filter(p => !q || (p.no + ' ' + P[p.partnerId]?.name + ' ' + p.ref).toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const tiles = [['RC', 'Receipts this month', rs(sum(money('in').filter(p => p.date.startsWith(month)), p => p.amount))], ...(canPay ? [['PV', 'Payments this month', rs(sum(money('out').filter(p => p.date.startsWith(month)), p => p.amount))]] : [])]
  return <div className="page">
    <div className="ph">
      <div><p className="muted">Money received from customers and paid to vendors on the Sales and Purchase side. (The books' receipt and payment vouchers are under Accounting Vouchers.)</p></div>
      <div className="row">
        {['Owner', 'Billing', 'Accountant', 'Salesman'].includes(user.role) && <Btn kind="primary" onClick={() => setRcpt(true)}>Record receipt</Btn>}
        {canPay && <Btn onClick={() => setPay(true)}>Record payment</Btn>}
      </div>
    </div>
    <div className="stats">{tiles.map(([k, l, v]) => <button key={k} className={'stat click' + (tab === k ? ' sel' : '')} onClick={() => setTab(k)}><span className="lab">{l}</span><b>{v}</b></button>)}</div>
    <Tabs value={tab} onChange={t => { setTab(t); setQ('') }} tabs={[['RC', 'Receipts'], ...(canPay ? [['PV', 'Payments']] : [])]} />
    <Search value={q} onChange={setQ} placeholder={`Filter by number, ${tab === 'PV' ? 'supplier' : 'customer'} or reference`} />
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>No.</th><th>Date</th><th>{tab === 'PV' ? 'Vendor' : 'Customer'}</th><th>Mode</th><th>Reference</th><th className="r">Amount</th></tr></thead>
      <tbody>{list.slice(0, 80).map(p => <tr key={p.id}><td><b>{p.no}</b></td><td>{fmtDate(p.date)}</td><td>{P[p.partnerId]?.name}</td><td>{p.mode}</td><td>{p.ref || '—'}</td><td className="r">{rs(p.amount)}</td></tr>)}</tbody>
      {list.length > 0 && <tfoot><tr className="big"><td colSpan="5">Total ({list.length})</td><td className="r">{rs(sum(list, p => p.amount))}</td></tr></tfoot>}
    </table></div>
    {!list.length && <Empty>No {tab === 'PV' ? 'payments' : 'receipts'} {q ? 'match' : 'yet'}.</Empty>}
    {rcpt && <Receipt onClose={() => setRcpt(false)} />}
    {pay && <Payment onClose={() => setPay(false)} />}
  </div>
}

// init: filled in from a bill (customer, what's left on it, its number); shown first so anything can be changed before saving
export function Receipt({ onClose, init, from }) {
  const { state: s, user, actions } = useStore()
  const [p, setP] = useState(() => ({ kind: 'in', partnerId: '', amount: '', mode: 'Bank', ref: '', ...(init || {}) }))
  const customers = visibleCustomers(s, user)
  const bal = p.partnerId ? customerBalance(s, p.partnerId) : null
  return <Drawer title="Record receipt" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.receipt({ ...p, amount: +p.amount }) && onClose()}>Save receipt</Btn></>}>
    {from && <p className="notice small">Filled in from {from}. Check it and change anything that's different (a part payment, cheque instead of bank), then Save receipt.</p>}
    <Field label="From customer"><CustomerSelect value={p.partnerId} label="From customer" onChange={id => setP(x => ({ ...x, partnerId: id, allocs: undefined }))} /></Field>
    {bal != null && <p className="muted">Outstanding: <b>{rs(bal)}</b></p>}
    <Field label="Amount (Rs)"><input type="number" value={p.amount} onChange={e => setP({ ...p, amount: e.target.value, allocs: undefined })} /></Field>
    <BillPick partnerId={p.partnerId} amount={p.amount} value={p.allocs} onChange={a => setP(x => ({ ...x, allocs: a }))} />
    <Field label="Mode"><select value={p.mode} onChange={e => setP({ ...p, mode: e.target.value })}>{['Bank', 'Cash', 'Cheque', 'Fonepay'].map(m => <option key={m}>{m}</option>)}</select></Field>
    {p.mode !== 'Cash' && <BankSelect label="Into bank account" value={p.bankId} onChange={v => setP({ ...p, bankId: v })} />}
    <Field label="Reference"><input value={p.ref} onChange={e => setP({ ...p, ref: e.target.value })} placeholder="Cheque no., bank ref…" /></Field>
  </Drawer>
}

export function Payment({ onClose }) {
  const { state: s, actions } = useStore()
  const sups = s.partners.filter(p => p.type === 'S')
  const [p, setP] = useState({ kind: 'out', partnerId: '', importId: '', amount: '', mode: 'Bank', ref: '' })
  const paidOn = imp => sum(s.payments.filter(x => x.kind === 'out' && x.ref && x.ref === imp.lc.no), x => x.amount) + importJvPaid(s, imp)
  const bills = s.imports.filter(i => i.supplierId === p.partnerId && i.stage !== 'PO sent').map(i => ({ i, due: i.lc.amountInr * s.company.inrRate - paidOn(i) })).filter(x => x.due > 0.5)
  const bal = p.partnerId ? supplierBalance(s, p.partnerId) : null
  const pickBill = id => { const b = bills.find(x => x.i.id === id); setP({ ...p, importId: id, amount: b ? Math.round(b.due) : p.amount, ref: b?.i.lc.no || p.ref, mode: b?.i.lc.no ? 'LC' : p.mode }) }
  return <Drawer title="Record payment" sub="Money paid out to a vendor" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.receipt({ kind: 'out', partnerId: p.partnerId, amount: +p.amount, mode: p.mode, bankId: p.bankId, ref: p.ref, ...(p.allocs ? { allocs: p.allocs } : {}) }) && onClose()}>Save payment</Btn></>}>
    <Field label="To vendor"><select value={p.partnerId} onChange={e => setP({ ...p, partnerId: e.target.value, importId: '', ref: '', allocs: undefined })}><option value="">Choose…</option>{sups.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    {bal != null && <p className="muted">Owed for received goods: <b>{rs(bal)}</b></p>}
    {p.partnerId && <Field label="Against import" hint={bills.length ? 'Picking one fills in the amount still due and its LC number' : 'No open imports for this vendor — record an advance or other payment'}>
      <select value={p.importId} onChange={e => pickBill(e.target.value)} disabled={!bills.length}><option value="">Not against an import</option>{bills.map(b => <option key={b.i.id} value={b.i.id}>{b.i.no} · {b.i.stage} · {rs(b.due)} due</option>)}</select>
    </Field>}
    <Field label="Amount (Rs)" hint={bal != null && +p.amount > Math.max(0, bal) ? `${rs(+p.amount - Math.max(0, bal))} will sit as an advance to the vendor until the goods are received` : ''}><input type="number" value={p.amount} onChange={e => setP({ ...p, amount: e.target.value, allocs: undefined })} /></Field>
    <BillPick partnerId={p.partnerId} amount={p.amount} value={p.allocs} onChange={a => setP(x => ({ ...x, allocs: a }))} />
    <Field label="Mode"><select value={p.mode} onChange={e => setP({ ...p, mode: e.target.value })}>{['Bank', 'LC', 'TT/RTGS', 'Cheque', 'Cash'].map(m => <option key={m}>{m}</option>)}</select></Field>
    {!['Cash', 'LC'].includes(p.mode) && <BankSelect label="From bank account" value={p.bankId} onChange={v => setP({ ...p, bankId: v })} />}
    <Field label="Reference"><input value={p.ref} onChange={e => setP({ ...p, ref: e.target.value })} placeholder="LC no., TT ref, cheque no…" /></Field>
  </Drawer>
}
