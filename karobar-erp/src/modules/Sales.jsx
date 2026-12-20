import { useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { docTotals, lineNet, needsOwner, customerBalance, supplierBalance, partnerMap, itemMap, SO_FLOW } from '../store/calc.js'
import { rs, rs2, fmtDate, sum, todayISO } from '../lib/format.js'
import { Tabs, Btn, Badge, Drawer, Field, Search, Steps, Empty } from '../components/ui.jsx'
import { GODOWNS } from '../store/seed.js'
import { userName } from '../store/calc.js'
import { takeIntent } from '../lib/intent.js'

const ACT = { 'Pending Supervisor': ['Supervisor', 'Approve'], 'Pending Owner': ['Owner', 'Approve as owner'], 'To Pick': ['Store', 'Mark picked'], 'To Bill': ['Billing', 'Raise invoice'] }
const canAct = (role, status) => ACT[status] && (role === 'Owner' || ACT[status][0] === role || (status === 'Pending Supervisor' && role === 'Supervisor'))

const TABS = [['INV', 'Sales'], ['RC', 'Receipts'], ['SO', 'Orders'], ['QT', 'Quotation'], ['PV', 'Payment']]
const INTENTS = ['pending-owner', 'to-bill', 'to-pick', 'new-so', 'new-qt', 'receipt', 'payment']

export default function Sales() {
  const { state: s, user, actions } = useStore()
  const [init] = useState(() => INTENTS.find(k => takeIntent(k)) || null)
  const canPay = ['Owner', 'Accountant'].includes(user.role)
  const tabs = TABS.filter(t => t[0] !== 'PV' || canPay)
  const def = { Store: 'To Pick', Billing: 'To Bill', Supervisor: 'Pending Supervisor' }[user.role] || 'all'
  const startTab = { 'pending-owner': 'SO', 'to-bill': 'SO', 'to-pick': 'SO', 'new-so': 'SO', 'new-qt': 'QT', receipt: 'RC', payment: 'PV' }[init] || (['Store', 'Billing', 'Supervisor', 'Salesman'].includes(user.role) ? 'SO' : 'INV')
  const newDoc = kind => ({ kind, partnerId: '', salesmanId: user.role === 'Salesman' ? user.id : '', godown: 'DMK', lines: [], note: '' })
  const [tab, setTab] = useState(startTab), [q, setQ] = useState('')
  const [filter, setFilter] = useState({ 'pending-owner': 'Pending Owner', 'to-bill': 'To Bill', 'to-pick': 'To Pick' }[init] || def)
  const [edit, setEdit] = useState(() => init === 'new-so' ? newDoc('SO') : init === 'new-qt' ? newDoc('QT') : null), [view, setView] = useState(null)
  const [rcpt, setRcpt] = useState(init === 'receipt'), [pay, setPay] = useState(init === 'payment' && canPay)
  const P = partnerMap(s), v = s.company.vat, month = todayISO().slice(0, 7)
  const mine = d => user.role !== 'Salesman' || d.salesmanId === user.id
  const match = t => !q || t.toLowerCase().includes(q.toLowerCase())

  const docs = useMemo(() => s.docs.filter(d => d.kind === tab && mine(d) && d.opening == null)
    .filter(d => tab !== 'SO' || filter === 'all' || d.status === filter)
    .filter(d => match(d.no + ' ' + P[d.partnerId]?.name))
    .sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no)), [s, tab, filter, q, user])
  const counts = st => s.docs.filter(d => d.kind === 'SO' && d.status === st && mine(d)).length
  const money = kind => s.payments.filter(p => p.kind === kind && (kind === 'out' || user.role !== 'Salesman' || P[p.partnerId]?.salesmanId === user.id))
  const payList = money(tab === 'PV' ? 'out' : 'in').filter(p => match(p.no + ' ' + P[p.partnerId]?.name + ' ' + p.ref)).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const canCreate = ['Owner', 'Supervisor', 'Salesman', 'Billing'].includes(user.role)
  const open = s.docs.filter(d => d.kind === 'SO' && mine(d) && !['Invoiced', 'Rejected'].includes(d.status))
  const openQt = s.docs.filter(d => d.kind === 'QT' && mine(d) && d.status === 'Open')
  const tiles = [
    ['INV', 'Sales this month', rs(sum(s.docs.filter(d => d.kind === 'INV' && d.opening == null && mine(d) && d.date.startsWith(month)), d => docTotals(d, v).total))],
    ['RC', 'Receipts this month', rs(sum(money('in').filter(p => p.date.startsWith(month)), p => p.amount))],
    ['SO', 'Open orders', open.length + ' · ' + rs(sum(open, d => docTotals(d, v).total))],
    ['QT', 'Open quotations', openQt.length + ' · ' + rs(sum(openQt, d => docTotals(d, v).total))],
    ...(canPay ? [['PV', 'Payments this month', rs(sum(money('out').filter(p => p.date.startsWith(month)), p => p.amount))]] : []),
  ]
  const label = { INV: 'invoice', SO: 'order', QT: 'quotation', RC: 'receipt', PV: 'payment' }[tab]

  return (
    <div className="page">
      <div className="ph">
        <div><h1>Transactions</h1><p className="muted">Sales invoices, money received, orders, quotations and payments to suppliers. Orders run quotation → order → supervisor → owner (if needed) → store → invoice.</p></div>
        <div className="row">
          {canCreate && <Btn onClick={() => setEdit(newDoc('QT'))}>New quotation</Btn>}
          {canCreate && <Btn kind="primary" onClick={() => setEdit(newDoc('SO'))}>New sales order</Btn>}
          {['Owner', 'Billing', 'Accountant', 'Salesman'].includes(user.role) && <Btn onClick={() => setRcpt(true)}>Record receipt</Btn>}
          {canPay && <Btn onClick={() => setPay(true)}>Record payment</Btn>}
        </div>
      </div>

      <div className="stats">{tiles.map(([k, l, val]) => <button key={k} className={'stat click' + (tab === k ? ' sel' : '')} onClick={() => setTab(k)}><span className="lab">{l}</span><b>{val}</b></button>)}</div>

      <Tabs value={tab} onChange={t => { setTab(t); setQ('') }} tabs={tabs.map(([k, l]) => [k, l, k === 'SO' ? open.length : k === 'QT' ? openQt.length : undefined])} />

      {tab === 'SO' && <div className="chips">
        {['all', ...SO_FLOW, 'Rejected'].map(st => <button key={st} className={filter === st ? 'on' : ''} onClick={() => setFilter(st)}>{st === 'all' ? 'All' : st}{st !== 'all' && st !== 'Invoiced' && <i>{counts(st)}</i>}</button>)}
      </div>}

      <Search value={q} onChange={setQ} placeholder={`Filter ${label}s by number, ${tab === 'PV' ? 'supplier' : 'customer'}${tab === 'PV' || tab === 'RC' ? ' or reference' : ''}`} />

      {['INV', 'SO', 'QT'].includes(tab) ? <>
        <div className="scroll"><table className="tbl stack">
          <thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>Salesman</th><th className="r">Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>{docs.slice(0, 80).map(d => <tr key={d.id} onClick={() => setView(d.id)} className="click">
            <td><b>{d.no}</b></td><td>{fmtDate(d.date)}</td><td>{P[d.partnerId]?.name}<br /><small className="muted">{P[d.partnerId]?.town}</small></td>
            <td>{userName(s, d.salesmanId) || '—'}</td><td className="r">{rs(docTotals(d, v).total)}</td>
            <td><Badge>{d.status}</Badge></td>
            <td className="r">{tab === 'SO' && canAct(user.role, d.status) && <Btn kind="primary" className="sm" onClick={e => { e.stopPropagation(); actions.approve(d.id) }}>{ACT[d.status][1]}</Btn>}</td>
          </tr>)}</tbody>
        </table></div>
        {!docs.length && <Empty>No {label}s {q ? 'match' : user.role === 'Salesman' ? 'for your customers' : 'for this filter'}.</Empty>}
        {docs.length > 80 && <p className="muted small">Showing latest 80 of {docs.length}.</p>}
      </> : <>
        <div className="scroll"><table className="tbl stack">
          <thead><tr><th>No.</th><th>Date</th><th>{tab === 'PV' ? 'Supplier' : 'Customer'}</th><th>Mode</th><th>Reference</th><th className="r">Amount</th></tr></thead>
          <tbody>{payList.slice(0, 80).map(p => <tr key={p.id}><td><b>{p.no}</b></td><td>{fmtDate(p.date)}</td><td>{P[p.partnerId]?.name}</td><td>{p.mode}</td><td>{p.ref || '—'}</td><td className="r">{rs(p.amount)}</td></tr>)}</tbody>
          {payList.length > 0 && <tfoot><tr className="big"><td colSpan="5">Total ({payList.length})</td><td className="r">{rs(sum(payList, p => p.amount))}</td></tr></tfoot>}
        </table></div>
        {!payList.length && <Empty>No {label}s {q ? 'match' : 'yet'}.</Empty>}
      </>}

      {edit && <DocEditor doc={edit} onClose={() => setEdit(null)} />}
      {view && <DocView id={view} onClose={() => setView(null)} onEdit={d => { setView(null); setEdit(d) }} />}
      {rcpt && <Receipt onClose={() => setRcpt(false)} />}
      {pay && <Payment onClose={() => setPay(false)} />}
    </div>
  )
}

function Payment({ onClose }) {
  const { state: s, actions } = useStore()
  const sups = s.partners.filter(p => p.type === 'S')
  const [p, setP] = useState({ kind: 'out', partnerId: '', importId: '', amount: '', mode: 'Bank', ref: '' })
  const paidOn = imp => sum(s.payments.filter(x => x.kind === 'out' && x.ref && x.ref === imp.lc.no), x => x.amount)
  const bills = s.imports.filter(i => i.supplierId === p.partnerId && i.stage !== 'PO sent').map(i => ({ i, due: i.lc.amountInr * s.company.inrRate - paidOn(i) })).filter(x => x.due > 0.5)
  const bal = p.partnerId ? supplierBalance(s, p.partnerId) : null
  const pickBill = id => { const b = bills.find(x => x.i.id === id); setP({ ...p, importId: id, amount: b ? Math.round(b.due) : p.amount, ref: b?.i.lc.no || p.ref, mode: b?.i.lc.no ? 'LC' : p.mode }) }
  return <Drawer title="Record payment" sub="Money paid out to a supplier" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.receipt({ kind: 'out', partnerId: p.partnerId, amount: +p.amount, mode: p.mode, ref: p.ref }) && onClose()}>Save payment</Btn></>}>
    <Field label="To supplier"><select value={p.partnerId} onChange={e => setP({ ...p, partnerId: e.target.value, importId: '', ref: '' })}><option value="">Choose…</option>{sups.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    {bal != null && <p className="muted">Owed for received goods: <b>{rs(bal)}</b></p>}
    {p.partnerId && <Field label="Against import" hint={bills.length ? 'Picking one fills in the amount still due and its LC number' : 'No open imports for this supplier — record an advance or other payment'}>
      <select value={p.importId} onChange={e => pickBill(e.target.value)} disabled={!bills.length}><option value="">Not against an import</option>{bills.map(b => <option key={b.i.id} value={b.i.id}>{b.i.no} · {b.i.stage} · {rs(b.due)} due</option>)}</select>
    </Field>}
    <Field label="Amount (Rs)" hint={bal != null && +p.amount > Math.max(0, bal) ? `${rs(+p.amount - Math.max(0, bal))} will sit as an advance to the supplier until the goods are received` : ''}><input type="number" value={p.amount} onChange={e => setP({ ...p, amount: e.target.value })} /></Field>
    <Field label="Mode"><select value={p.mode} onChange={e => setP({ ...p, mode: e.target.value })}>{['Bank', 'LC', 'TT', 'Cheque', 'Cash'].map(m => <option key={m}>{m}</option>)}</select></Field>
    <Field label="Reference"><input value={p.ref} onChange={e => setP({ ...p, ref: e.target.value })} placeholder="LC no., TT ref, cheque no…" /></Field>
  </Drawer>
}

function DocEditor({ doc: init, onClose }) {
  const { state: s, user, actions } = useStore()
  const [doc, setDoc] = useState(structuredClone(init)), [q, setQ] = useState('')
  const I = itemMap(s), v = s.company.vat
  const customers = s.partners.filter(p => p.type === 'C' && (user.role !== 'Salesman' || p.salesmanId === user.id))
  const cust = s.partners.find(p => p.id === doc.partnerId)
  const bal = cust ? customerBalance(s, cust.id) : 0
  const t = docTotals(doc, v), warn = doc.partnerId && doc.lines.length ? needsOwner(s, doc) : []
  const set = p => setDoc(d => ({ ...d, ...p }))
  const setLine = (i, p) => setDoc(d => ({ ...d, lines: d.lines.map((l, j) => j === i ? { ...l, ...p } : l) }))
  const found = q.length > 1 ? s.items.filter(i => (i.code + ' ' + i.name + ' ' + i.brand + ' ' + i.fits).toLowerCase().includes(q.toLowerCase())).slice(0, 8) : []
  const add = it => { if (!doc.lines.some(l => l.itemId === it.id)) set({ lines: [...doc.lines, { itemId: it.id, qty: 1, price: it.price, disc: 0 }] }); setQ('') }

  return <Drawer wide title={(doc.id ? 'Edit ' : 'New ') + (doc.kind === 'QT' ? 'quotation' : 'sales order')} sub={doc.no} onClose={onClose}
    foot={<><span className="tot">Total incl. VAT <b>{rs2(t.total)}</b></span><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveDoc(doc) && onClose()}>{doc.kind === 'QT' ? 'Save quotation' : 'Submit for approval'}</Btn></>}>
    <div className="form2">
      <Field label="Customer">
        <select value={doc.partnerId} onChange={e => { const c = s.partners.find(p => p.id === e.target.value); set({ partnerId: e.target.value, salesmanId: doc.salesmanId || c?.salesmanId, godown: ['Birtamode', 'Kakarbhitta', 'Bhadrapur'].includes(c?.town) ? 'BTM' : 'DMK' }) }}>
          <option value="">Choose…</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name} — {c.town}</option>)}
        </select>
      </Field>
      <Field label="Dispatch from"><select value={doc.godown} onChange={e => set({ godown: e.target.value })}>{GODOWNS.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
    </div>
    {cust && !cust.creditLimit && <div className="credit"><span>Balance <b>{rs(bal)}</b></span><span className="muted">No credit limit set for this customer</span></div>}
    {cust && cust.creditLimit > 0 && <div className="credit">
      <span>Balance <b>{rs(bal)}</b></span><span>Limit <b>{rs(cust.creditLimit)}</b></span>
      <span>Available <b className={cust.creditLimit - bal - t.total < 0 ? 'red' : ''}>{rs(cust.creditLimit - bal - t.total)}</b></span>
      <span className="meter"><i style={{ width: Math.min(100, (bal + t.total) / cust.creditLimit * 100) + '%' }} className={bal + t.total > cust.creditLimit ? 'over' : ''} /></span>
    </div>}

    <div className="picker">
      <Search value={q} onChange={setQ} placeholder="Add part: type part no., name, brand or vehicle (e.g. Bolero, Gabriel)" />
      {found.length > 0 && <ul className="hits inline">{found.map(i => <li key={i.id}><button onClick={() => add(i)}><b>{i.code}</b> {i.name} <small className="muted">{i.brand} · {i.fits} · {i.stock[doc.godown] || 0} in {doc.godown} · {rs(i.price)}</small></button></li>)}</ul>}
    </div>

    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part</th><th className="r">Stock</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Disc %</th><th className="r">Net</th><th></th></tr></thead>
      <tbody>{doc.lines.map((l, i) => { const it = I[l.itemId], st = it.stock[doc.godown] || 0; return <tr key={l.itemId}>
        <td><b>{it.code}</b><br /><small className="muted">{it.name} · {it.fits}</small></td>
        <td className={'r ' + (st < l.qty ? 'red' : '')}>{st}</td>
        <td className="r"><input type="number" min="1" value={l.qty} onChange={e => setLine(i, { qty: Math.max(1, +e.target.value) })} /></td>
        <td className="r"><input type="number" value={l.price} onChange={e => setLine(i, { price: +e.target.value })} /></td>
        <td className="r"><input type="number" min="0" max="50" value={l.disc} onChange={e => setLine(i, { disc: +e.target.value })} /></td>
        <td className="r">{rs(lineNet(l))}</td>
        <td><button className="x" aria-label="Remove line" onClick={() => set({ lines: doc.lines.filter((_, j) => j !== i) })}>×</button></td>
      </tr> })}</tbody>
    </table></div>
    {!doc.lines.length && <Empty>Search above to add parts.</Empty>}
    <div className="totals"><span>Gross {rs2(t.gross)}</span><span>Discount −{rs2(t.disc)}</span><span>Taxable {rs2(t.sub)}</span><span>VAT 13% {rs2(t.tax)}</span></div>
    {warn.length > 0 && doc.kind === 'SO' && <div className="warn"><b>Will need owner approval:</b><ul>{warn.map(w => <li key={w}>{w}</li>)}</ul></div>}
    <Field label="Note"><input value={doc.note || ''} onChange={e => set({ note: e.target.value })} placeholder="Delivery instructions, promised date…" /></Field>
  </Drawer>
}

function DocView({ id, onClose, onEdit }) {
  const { state: s, user, actions } = useStore()
  const [reason, setReason] = useState('')
  const d = s.docs.find(x => x.id === id); if (!d) return null
  const I = itemMap(s), P = partnerMap(s), t = docTotals(d, s.company.vat), c = P[d.partnerId]
  const base = d.baseId && s.docs.find(x => x.id === d.baseId)
  const children = s.docs.filter(x => x.baseId === d.id)
  const flow = SO_FLOW.filter(st => st !== 'Pending Owner' || d.approvals.some(a => a.step === 'Owner') || d.status === 'Pending Owner')
  const label = { QT: 'Quotation', SO: 'Sales order', INV: 'Tax invoice' }[d.kind]

  return <Drawer wide title={`${label} ${d.no}`} sub={`${c?.name} · ${fmtDate(d.date)} · ${d.godown}`} onClose={onClose}
    foot={<>
      {d.kind === 'QT' && d.status === 'Open' && <><Btn onClick={() => onEdit(d)}>Edit</Btn><Btn kind="primary" onClick={() => actions.quoteToOrder(d.id)}>Copy to sales order</Btn></>}
      {d.kind === 'SO' && canAct(user.role, d.status) && <>
        <input className="reason" placeholder="Reason to reject" value={reason} onChange={e => setReason(e.target.value)} aria-label="Reason to reject" />
        <Btn kind="danger" onClick={() => actions.reject(d.id, reason || 'No reason given')}>Reject</Btn>
        <Btn kind="primary" onClick={() => actions.approve(d.id)}>{ACT[d.status][1]}</Btn>
      </>}
      {d.kind === 'SO' && !canAct(user.role, d.status) && ACT[d.status] && <span className="muted">Waiting for {ACT[d.status][0]}. Switch role in the sidebar to act.</span>}
    </>}>
    {d.kind === 'SO' && d.status !== 'Rejected' && <Steps steps={flow} current={d.status} />}
    {d.note && <div className={d.status === 'Pending Owner' || d.status === 'Rejected' ? 'warn' : 'info'}>{d.note}</div>}

    {d.kind === 'INV' && <div className="invhead">
      <div><b>{s.company.name}</b><br /><small>Damak, Jhapa · PAN {s.company.pan}</small></div>
      <div className="r"><b>TAX INVOICE</b><br /><small>Buyer: {c?.name}, {c?.town} · PAN {c?.pan}</small></div>
    </div>}

    <div className="scroll"><table className="tbl">
      <thead><tr><th>Part</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Disc</th><th className="r">Amount</th></tr></thead>
      <tbody>{d.lines.map(l => <tr key={l.itemId}><td><b>{I[l.itemId]?.code}</b> {I[l.itemId]?.name}</td><td className="r">{l.qty}</td><td className="r">{rs2(l.price)}</td><td className="r">{l.disc ? l.disc + '%' : '—'}</td><td className="r">{rs2(lineNet(l))}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan="4" className="r">Taxable</td><td className="r">{rs2(t.sub)}</td></tr><tr><td colSpan="4" className="r">VAT 13%</td><td className="r">{rs2(t.tax)}</td></tr><tr className="big"><td colSpan="4" className="r">Total</td><td className="r">{rs2(t.total)}</td></tr></tfoot>
    </table></div>

    {(base || children.length > 0) && <p className="muted small">Linked: {base && <>from <b>{base.no}</b> </>}{children.map(x => <b key={x.id}> → {x.no}</b>)}</p>}

    {d.approvals.length > 0 && <><h4>Approval trail</h4><ul className="trail">{d.approvals.map((a, i) =>
      <li key={i} className={a.action === 'Rejected' ? 'bad' : ''}><b>{a.step}</b> {a.action.toLowerCase()} by {a.by}<small className="muted"> · {a.at}{a.note ? ' · ' + a.note : ''}</small></li>)}</ul></>}
  </Drawer>
}

function Receipt({ onClose }) {
  const { state: s, user, actions } = useStore()
  const [p, setP] = useState({ kind: 'in', partnerId: '', amount: '', mode: 'Bank', ref: '' })
  const customers = s.partners.filter(x => x.type === 'C' && (user.role !== 'Salesman' || x.salesmanId === user.id))
  const bal = p.partnerId ? customerBalance(s, p.partnerId) : null
  return <Drawer title="Record receipt" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.receipt({ ...p, amount: +p.amount }) && onClose()}>Save receipt</Btn></>}>
    <Field label="From customer"><select value={p.partnerId} onChange={e => setP({ ...p, partnerId: e.target.value })}><option value="">Choose…</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
    {bal != null && <p className="muted">Outstanding: <b>{rs(bal)}</b></p>}
    <Field label="Amount (Rs)"><input type="number" value={p.amount} onChange={e => setP({ ...p, amount: e.target.value })} /></Field>
    <Field label="Mode"><select value={p.mode} onChange={e => setP({ ...p, mode: e.target.value })}>{['Bank', 'Cash', 'Cheque', 'Fonepay'].map(m => <option key={m}>{m}</option>)}</select></Field>
    <Field label="Reference"><input value={p.ref} onChange={e => setP({ ...p, ref: e.target.value })} placeholder="Cheque no., bank ref…" /></Field>
  </Drawer>
}
