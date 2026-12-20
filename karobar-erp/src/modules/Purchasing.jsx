import { useState } from 'react'
import { useStore } from '../store/store.jsx'
import { landed, partnerMap, itemMap, IMPORT_STAGES, supplierBalance } from '../store/calc.js'
import { rs, inr, short, fmtDate, daysBetween, todayISO, sum } from '../lib/format.js'
import { Btn, Badge, Drawer, Field, Steps, Tabs, Stat, Search, Empty } from '../components/ui.jsx'
import { GODOWNS } from '../store/seed.js'
import { takeIntent } from '../lib/intent.js'

const LC_STATES = ['Not applied', 'Applied', 'Opened', 'Docs received', 'Retired']

export default function Purchasing() {
  const { state: s, user } = useStore()
  const [open, setOpen] = useState(null), [create, setCreate] = useState(() => takeIntent('new-import')), [tab, setTab] = useState('active')
  const P = partnerMap(s), today = todayISO(), rate = s.company.inrRate
  const list = s.imports.filter(i => tab === 'active' ? i.stage !== 'Received' : i.stage === 'Received')
  const active = s.imports.filter(i => i.stage !== 'Received')
  const exposure = sum(active.filter(i => ['Opened', 'Docs received'].includes(i.lc.status)), i => i.lc.amountInr * rate)
  const loans = sum(s.imports.filter(i => i.lc.loanAmt && i.lc.status !== 'Retired'), i => i.lc.loanAmt)
  const interestMonth = sum(s.imports.filter(i => i.lc.loanAmt && i.lc.status !== 'Retired'), i => i.lc.loanAmt * i.lc.interest / 100 / 12)
  const soon = active.filter(i => i.lc.expiry && daysBetween(today, i.lc.expiry) < 30)

  return <div className="page">
    <div className="ph">
      <div><h1>Imports & LC</h1><p className="muted">Purchase orders to Indian manufacturers, letters of credit, trust-receipt loans, customs clearing and landed cost — in one record per shipment.</p></div>
      {['Owner', 'Accountant'].includes(user.role) && <Btn kind="primary" onClick={() => setCreate(true)}>New import order</Btn>}
    </div>
    <div className="stats">
      <Stat label="In transit / at customs" value={short(sum(active, i => landed(s, i).goods))} sub={`${active.length} shipments`} />
      <Stat label="Open LC exposure" value={short(exposure)} sub={`at ₹1 = Rs ${rate}`} />
      <Stat label="TR / import loans" value={short(loans)} sub={`≈ ${short(interestMonth)} interest a month`} tone={loans ? 'down' : ''} />
      <Stat label="LCs expiring < 30 days" value={soon.length} sub={soon.map(i => i.no).join(', ') || 'none'} tone={soon.length ? 'down' : ''} />
    </div>
    <Tabs value={tab} onChange={setTab} tabs={[['active', 'Active', active.length], ['done', 'Received', s.imports.length - active.length]]} />
    <div className="implist">{list.map(i => {
      const L = landed(s, i), left = i.lc.expiry ? daysBetween(today, i.lc.expiry) : null
      return <button className="imp" key={i.id} onClick={() => setOpen(i.id)}>
        <div className="imp-h"><b>{i.no}</b><span>{P[i.supplierId]?.name}</span><Badge>{i.lc.status}</Badge><span className="muted">{fmtDate(i.date)} · {i.border}</span><b className="r">{inr(i.lc.amountInr)} <small className="muted">≈ {short(L.goods)}</small></b></div>
        <Steps steps={IMPORT_STAGES} current={i.stage} compact />
        <small className="muted">{i.lc.no || 'No LC yet'}{i.lc.bank && ' · ' + i.lc.bank}{left != null && i.stage !== 'Received' && ` · expires in ${left} days`}{i.lc.loanNo && ` · loan ${i.lc.loanNo} ${short(i.lc.loanAmt)}`}{i.stage !== 'Received' && ` · ETA ${fmtDate(i.eta)}`}</small>
      </button>
    })}</div>
    {!list.length && <Empty>No shipments here.</Empty>}
    {open && <ImportView id={open} onClose={() => setOpen(null)} />}
    {create && <NewImport onClose={() => setCreate(false)} />}
  </div>
}

function ImportView({ id, onClose }) {
  const { state: s, user, actions } = useStore()
  const imp = s.imports.find(i => i.id === id), [tab, setTab] = useState('cost')
  const [exp, setExp] = useState(imp.expenses.length ? imp.expenses : [{ name: 'Customs duty', amt: 0 }, { name: 'Customs VAT', amt: 0 }, { name: 'Agent / C&F', amt: 0 }, { name: 'Freight India→border', amt: 0 }, { name: 'Transport border→godown', amt: 0 }, { name: 'Bank LC charges', amt: 0 }])
  const [lc, setLc] = useState(imp.lc)
  const P = partnerMap(s), I = itemMap(s), L = landed(s, { ...imp, expenses: exp })
  const idx = IMPORT_STAGES.indexOf(imp.stage), next = IMPORT_STAGES[idx + 1]
  const canEdit = ['Owner', 'Accountant'].includes(user.role)
  const lcGate = next === 'LC opened' && lc.status !== 'Opened'

  return <Drawer wide title={`${imp.no} · ${P[imp.supplierId]?.name}`} sub={`Ordered ${fmtDate(imp.date)} · via ${imp.border} · into ${imp.godown}`} onClose={onClose}
    foot={<>
      {canEdit && tab === 'cost' && imp.stage !== 'Received' && <Btn onClick={() => actions.updateImport(id, { expenses: exp }, 'Clearing costs saved on ' + imp.no)}>Save costs</Btn>}
      {canEdit && tab === 'lc' && <Btn onClick={() => actions.updateLC(id, lc)}>Save LC</Btn>}
      {canEdit && next && next !== 'Received' && <Btn kind="primary" disabled={lcGate} title={lcGate ? 'Open the LC first' : ''} onClick={() => actions.updateImport(id, { stage: next }, `${imp.no} moved to ${next}`)}>Move to “{next}”</Btn>}
      {next === 'Received' && ['Owner', 'Store'].includes(user.role) && <Btn kind="primary" onClick={() => { actions.updateImport(id, { expenses: exp }, 'Costs saved'); actions.receiveImport(id) }}>Receive into godown (GRN)</Btn>}
    </>}>
    <Steps steps={IMPORT_STAGES} current={imp.stage} />
    <Tabs value={tab} onChange={setTab} tabs={[['cost', 'Items & landed cost'], ['lc', 'LC & loan'], ['docs', 'Checklist']]} />

    {tab === 'cost' && <>
      <div className="scroll"><table className="tbl">
        <thead><tr><th>Part</th><th className="r">Qty</th><th className="r">₹ rate</th><th className="r">NPR value</th><th className="r">+ costs</th><th className="r">Landed / pc</th><th className="r">Sell</th></tr></thead>
        <tbody>{L.rows.map(r => { const it = I[r.itemId], m = (it.price - r.unit) / it.price * 100; return <tr key={r.itemId}>
          <td><b>{it.code}</b><br /><small className="muted">{it.name}</small></td><td className="r">{r.qty}</td><td className="r">{inr(r.inrRate)}</td><td className="r">{rs(r.value)}</td><td className="r">{rs(r.share)}</td>
          <td className="r"><b>{rs(r.unit)}</b></td><td className="r">{rs(it.price)}<br /><small className={m < 15 ? 'red' : 'muted'}>{m.toFixed(0)}% margin</small></td></tr> })}</tbody>
      </table></div>
      <h4>Clearing & import costs <small className="muted">— spread over items by value; Customs VAT is kept out as claimable input tax</small></h4>
      <div className="exp">{exp.map((e, i) => <div key={i} className="exp-row">
        <input value={e.name} aria-label="Expense name" disabled={!canEdit} onChange={ev => setExp(exp.map((x, j) => j === i ? { ...x, name: ev.target.value } : x))} />
        <input type="number" value={e.amt} aria-label={e.name + ' amount'} disabled={!canEdit} onChange={ev => setExp(exp.map((x, j) => j === i ? { ...x, amt: +ev.target.value } : x))} />
      </div>)}
        {canEdit && <Btn className="sm" onClick={() => setExp([...exp, { name: 'Other', amt: 0 }])}>+ Add cost line</Btn>}
      </div>
      <div className="totals"><span>Goods {rs(L.goods)}</span><span>Capitalised costs {rs(L.capitalised)} ({(L.pct * 100).toFixed(1)}%)</span><span>Input VAT {rs(L.vatPaid)}</span><span><b>Landed {rs(L.total)}</b></span></div>
    </>}

    {tab === 'lc' && <div className="form2">
      <Field label="LC status"><select value={lc.status} disabled={!canEdit} onChange={e => setLc({ ...lc, status: e.target.value })}>{LC_STATES.map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="LC number"><input value={lc.no} disabled={!canEdit} onChange={e => setLc({ ...lc, no: e.target.value })} /></Field>
      <Field label="Bank"><input value={lc.bank} disabled={!canEdit} onChange={e => setLc({ ...lc, bank: e.target.value })} /></Field>
      <Field label="LC amount (₹)"><input type="number" value={lc.amountInr} disabled={!canEdit} onChange={e => setLc({ ...lc, amountInr: +e.target.value })} /></Field>
      <Field label="Opened on"><input type="date" value={lc.opened} disabled={!canEdit} onChange={e => setLc({ ...lc, opened: e.target.value })} /></Field>
      <Field label="Expiry" hint={lc.expiry ? daysBetween(todayISO(), lc.expiry) + ' days left' : ''}><input type="date" value={lc.expiry} disabled={!canEdit} onChange={e => setLc({ ...lc, expiry: e.target.value })} /></Field>
      <Field label="Margin %" hint={'Margin held: ' + rs(lc.amountInr * s.company.inrRate * lc.margin / 100)}><input type="number" value={lc.margin} disabled={!canEdit} onChange={e => setLc({ ...lc, margin: +e.target.value })} /></Field>
      <Field label="TR / loan no."><input value={lc.loanNo} disabled={!canEdit} onChange={e => setLc({ ...lc, loanNo: e.target.value })} /></Field>
      <Field label="Loan amount (Rs)"><input type="number" value={lc.loanAmt} disabled={!canEdit} onChange={e => setLc({ ...lc, loanAmt: +e.target.value })} /></Field>
      <Field label="Interest % p.a." hint={lc.loanAmt ? '≈ ' + rs(lc.loanAmt * lc.interest / 100 / 12) + ' a month' : ''}><input type="number" step="0.1" value={lc.interest} disabled={!canEdit} onChange={e => setLc({ ...lc, interest: +e.target.value })} /></Field>
      <p className="muted small span2">Supplier balance with {P[imp.supplierId]?.name}: <b>{rs(supplierBalance(s, imp.supplierId))}</b></p>
    </div>}

    {tab === 'docs' && <ul className="check">{['Proforma invoice', 'LC application & margin', 'Commercial invoice', 'Packing list', 'Bill of lading / lorry receipt', 'Certificate of origin', 'Bhansar (customs) declaration', 'PP / BOE', 'Agent bill'].map((x, i) =>
      <li key={x} className={i <= idx + 1 ? 'done' : ''}>{x}</li>)}</ul>}
  </Drawer>
}

function NewImport({ onClose }) {
  const { state: s, actions } = useStore()
  const sups = s.partners.filter(p => p.type === 'S')
  const [f, setF] = useState({ supplierId: sups[0].id, border: 'Kakarbhitta', godown: 'DMK', lines: [], eta: '' })
  const [q, setQ] = useState('')
  const supName = sups.find(x => x.id === f.supplierId)?.name || ''
  const brandItems = s.items.filter(i => supName.toLowerCase().includes(i.brand.toLowerCase().split(' ')[0]))
  const pool = (q ? s.items.filter(i => (i.code + i.name + i.brand).toLowerCase().includes(q.toLowerCase())) : brandItems).slice(0, 10)
  const add = it => !f.lines.some(l => l.itemId === it.id) && setF({ ...f, lines: [...f.lines, { itemId: it.id, qty: it.reorder * 3, inrRate: it.inr }] })
  const I = itemMap(s), total = sum(f.lines, l => l.qty * l.inrRate)
  return <Drawer wide title="New import order" onClose={onClose} foot={<><span className="tot">{inr(total)} ≈ <b>{rs(total * s.company.inrRate)}</b></span><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.newImport(f) && onClose()}>Send PO</Btn></>}>
    <div className="form2">
      <Field label="Supplier"><select value={f.supplierId} onChange={e => setF({ ...f, supplierId: e.target.value, lines: [] })}>{sups.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Border point"><select value={f.border} onChange={e => setF({ ...f, border: e.target.value })}>{['Kakarbhitta', 'Jogbani', 'Birgunj'].map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Receive into"><select value={f.godown} onChange={e => setF({ ...f, godown: e.target.value })}>{GODOWNS.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      <Field label="Expected arrival"><input type="date" value={f.eta} onChange={e => setF({ ...f, eta: e.target.value })} /></Field>
    </div>
    <Search value={q} onChange={setQ} placeholder="Search any part (defaults to this supplier's brand)" />
    <div className="chips">{pool.map(i => <button key={i.id} onClick={() => add(i)}>+ {i.code}</button>)}</div>
    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part</th><th className="r">Qty</th><th className="r">₹ rate</th><th className="r">₹ amount</th><th></th></tr></thead>
      <tbody>{f.lines.map((l, i) => <tr key={l.itemId}><td><b>{I[l.itemId].code}</b> {I[l.itemId].name}</td>
        <td className="r"><input type="number" value={l.qty} onChange={e => setF({ ...f, lines: f.lines.map((x, j) => j === i ? { ...x, qty: +e.target.value } : x) })} /></td>
        <td className="r"><input type="number" value={l.inrRate} onChange={e => setF({ ...f, lines: f.lines.map((x, j) => j === i ? { ...x, inrRate: +e.target.value } : x) })} /></td>
        <td className="r">{inr(l.qty * l.inrRate)}</td><td><button className="x" aria-label="Remove" onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })}>×</button></td></tr>)}</tbody>
    </table></div>
  </Drawer>
}
