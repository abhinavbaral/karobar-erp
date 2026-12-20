import { useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { aging, customerBalance, supplierBalance, docTotals, landed } from '../store/calc.js'
import { rs, short, fmtDate, sum } from '../lib/format.js'
import { Tabs, Drawer, Search, Stat, Badge, Bars } from '../components/ui.jsx'
import { userName } from '../store/calc.js'

const B = ['0-30', '31-60', '61-90', '90+']

export default function Partners() {
  const { state: s, user } = useStore()
  const [tab, setTab] = useState('C'), [q, setQ] = useState(''), [open, setOpen] = useState(null), [sort, setSort] = useState('overdue')
  const rows = useMemo(() => s.partners.filter(p => p.type === tab && (user.role !== 'Salesman' || p.salesmanId === user.id))
    .filter(p => !q || (p.name + p.town).toLowerCase().includes(q.toLowerCase()))
    .map(p => tab === 'C' ? { p, bal: customerBalance(s, p.id), ag: aging(s, p.id) } : { p, bal: supplierBalance(s, p.id) })
    .sort((a, b) => sort === 'name' ? a.p.name.localeCompare(b.p.name) : sort === 'balance' ? b.bal - a.bal : (b.ag?.['90+'] + b.ag?.['61-90'] || 0) - (a.ag?.['90+'] + a.ag?.['61-90'] || 0)), [s, tab, q, sort, user])
  const tot = Object.fromEntries(B.map(k => [k, sum(rows, r => r.ag?.[k] || 0)]))

  return <div className="page">
    <div className="ph"><div><h1>Customers & suppliers</h1><p className="muted">Credit limits, balances and age of dues for every garage and shop; payables for every manufacturer.</p></div></div>
    <Tabs value={tab} onChange={setTab} tabs={[['C', 'Customers'], ['S', 'Suppliers (India)']]} />
    {tab === 'C' && <div className="stats">{B.map(k => <Stat key={k} label={k + ' days'} value={short(tot[k])} tone={k === '90+' || k === '61-90' ? 'down' : ''} />)}</div>}
    <div className="filters">
      <Search value={q} onChange={setQ} placeholder="Name or town" />
      {tab === 'C' && <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort"><option value="overdue">Most overdue first</option><option value="balance">Highest balance</option><option value="name">Name</option></select>}
    </div>
    <div className="scroll"><table className="tbl stack">
      <thead>{tab === 'C'
        ? <tr><th>Customer</th><th>Salesman</th><th className="r">Limit</th><th className="r">Balance</th><th>Used</th>{B.map(k => <th key={k} className="r">{k}</th>)}</tr>
        : <tr><th>Supplier</th><th>Location</th><th className="r">Payable (Rs)</th><th className="r">Open imports</th></tr>}</thead>
      <tbody>{rows.map(({ p, bal, ag }) => tab === 'C'
        ? <tr key={p.id} className="click" onClick={() => setOpen(p.id)}><td><b>{p.name}</b><br /><small className="muted">{p.town}</small></td><td>{userName(s, p.salesmanId) || <span className="muted">Unassigned</span>}</td>
          <td className="r">{p.creditLimit ? short(p.creditLimit) : <span className="muted">Not set</span>}</td><td className="r">{rs(bal)}</td>
          <td>{p.creditLimit > 0 && <span className="meter"><i style={{ width: Math.min(100, bal / p.creditLimit * 100) + '%' }} className={bal > p.creditLimit ? 'over' : ''} /></span>}</td>
          {B.map(k => <td key={k} className={'r ' + ((k === '90+' || k === '61-90') && ag[k] ? 'red' : '')}>{ag[k] ? short(ag[k]) : '—'}</td>)}</tr>
        : <tr key={p.id}><td><b>{p.name}</b></td><td>{p.town}</td><td className="r">{rs(bal)}</td><td className="r">{s.imports.filter(i => i.supplierId === p.id && i.stage !== 'Received').length || '—'}</td></tr>)}</tbody>
    </table></div>
    {open && <Statement id={open} onClose={() => setOpen(null)} />}
  </div>
}

function Statement({ id, onClose }) {
  const { state: s } = useStore()
  const p = s.partners.find(x => x.id === id), ag = aging(s, id)
  const entries = [
    ...s.docs.filter(d => d.kind === 'INV' && d.partnerId === id).map(d => ({ date: d.date, ref: d.no, dr: docTotals(d, s.company.vat).total, cr: 0 })),
    ...s.payments.filter(x => x.kind === 'in' && x.partnerId === id).map(x => ({ date: x.date, ref: x.no + ' · ' + x.mode, dr: 0, cr: x.amount })),
  ].sort((a, b) => a.date.localeCompare(b.date))
  let run = 0; entries.forEach(e => { run += e.dr - e.cr; e.bal = run })
  const orders = s.docs.filter(d => d.kind === 'SO' && d.partnerId === id && d.status !== 'Invoiced' && d.status !== 'Rejected')
  return <Drawer wide title={p.name} sub={`${p.town} · PAN ${p.pan} · ${p.phone} · ${p.terms}-day terms`} onClose={onClose}>
    <div className="stats"><Stat label="Balance" value={rs(run)} /><Stat label="Credit limit" value={p.creditLimit ? rs(p.creditLimit) : 'Not set'} /><Stat label="Over 60 days" value={rs(ag['61-90'] + ag['90+'])} tone={ag['61-90'] + ag['90+'] ? 'down' : ''} /></div>
    <Bars rows={B.map(k => ({ label: k + ' days', value: ag[k] }))} fmt={rs} accent />
    {orders.length > 0 && <p>Open orders: {orders.map(o => <span key={o.id}> <b>{o.no}</b> <Badge>{o.status}</Badge></span>)}</p>}
    <h4>Statement of account</h4>
    <div className="scroll"><table className="tbl"><thead><tr><th>Date</th><th>Reference</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Balance</th></tr></thead>
      <tbody>{entries.slice().reverse().slice(0, 60).map((e, i) => <tr key={i}><td>{fmtDate(e.date)}</td><td>{e.ref}</td><td className="r">{e.dr ? rs(e.dr) : ''}</td><td className="r green">{e.cr ? rs(e.cr) : ''}</td><td className="r">{rs(e.bal)}</td></tr>)}</tbody></table></div>
  </Drawer>
}
