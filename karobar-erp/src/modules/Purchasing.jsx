import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { landed, partnerMap, itemMap, PO_STEPS, TRACK, IMPORT_STAGES, poStep, STEP_DONE, lcClosed, withCustomsVat, CUSTOMS_VAT, costBasis, COST_BASES, marginLedger, commissionLedger, bankFor, bankLedger, bankAccounts, bankLabel, returnValue, receivedValue, supplierBalance } from '../store/calc.js'
import { rs, rs2, inr, short, fmtDate, daysBetween, todayISO, addDays, sum } from '../lib/format.js'
import { Btn, Badge, Drawer, Field, Tabs, Stat, Search, Empty, Card, Steps } from '../components/ui.jsx'
import { godownList, godownName, mainGodown } from '../store/stock.js'
import BankSelect from '../components/BankSelect.jsx'
import { CATS, costName, sheetFromImport, exportClearingExcel, exportCostSheetExcel, clearingPrintHtml } from '../store/clearing.js'
import { takeKept } from '../lib/intent.js'

const LC_STATES = ['Not applied', 'Applied', 'Opened', 'Amended', 'Docs received', 'Accepted', 'Retired']
const BORDERS = ['Kakarbhitta', 'Jogbani', 'Birgunj', 'Bhairahawa']
const DOCS = ['Commercial invoice', 'Packing list', 'LR / bilty', 'Certificate of origin', 'Insurance', 'Bank documents released']
const USUAL = { transit: 2, border: 6, customs: 2, cleared: 4 } // usual days from the previous milestone
const RETURN_REASONS = ['Damaged in transit', 'Wrong part supplied', 'Quality defect', 'Short received']
const editRoles = { po: ['Owner', 'Accountant'], track: ['Owner', 'Accountant', 'Store'], entry: ['Owner', 'Store', 'Accountant'], ret: ['Owner', 'Store', 'Accountant'] }

export default function Purchasing() {
  const { state: s, user, actions } = useStore()
  const [open, setOpen] = useState(null), [create, setCreate] = useState(() => takeKept('new-import')), [tab, setTab] = useState('active'), [q, setQ] = useState('')
  const [wantNew, setWantNew] = useState(false), [claims, setClaims] = useState(false)
  useEffect(() => { if (wantNew && s.imports[0]?.po?.status === 'Draft') { setOpen(s.imports[0].id); setWantNew(false) } }, [s.imports, wantNew])
  const P = partnerMap(s), today = todayISO()
  if (open && s.imports.some(i => i.id === open)) return <PODetail id={open} onBack={() => setOpen(null)} />

  const active = s.imports.filter(i => i.stage !== 'Received')
  const list = s.imports.filter(i => tab === 'all' || (tab === 'active' ? i.stage !== 'Received' : i.stage === 'Received'))
    .filter(i => !q || (i.no + ' ' + P[i.supplierId]?.name + ' ' + i.pi?.no + ' ' + i.lc?.no).toLowerCase().includes(q.toLowerCase()))
  const exposure = sum(active.filter(i => ['Opened', 'Amended', 'Docs received', 'Accepted'].includes(i.lc.status)), i => i.lc.amountInr * (i.inrRate || s.company.inrRate))
  const loans = s.imports.filter(i => i.lc.loanAmt && i.lc.status !== 'Retired')
  const soon = active.filter(i => i.lc.expiry && i.lc.mode !== 'TT' && daysBetween(today, i.lc.expiry) < 30)
  const openClaims = s.imports.flatMap(i => (i.returns || []).filter(r => r.status === 'Claimed').map(r => returnValue(s, i, r)))

  return <div className="page">
    <div className="ph">
      <div><h1>Purchase orders</h1></div>
      {editRoles.po.includes(user.role) && <Btn kind="primary" onClick={() => setCreate(true)}>New purchase order</Btn>}
    </div>
    <div className="stats">
      <Stat label="Open purchase orders" value={active.length} sub={short(sum(active, i => landed(s, i).goods)) + ' goods value'} />
      <Stat label="Open L/C exposure" value={short(exposure)} sub={soon.length ? `${soon.length} expiring within 30 days` : 'none expiring soon'} tone={soon.length ? 'down' : ''} />
      <Stat label="TR / import loans" value={short(sum(loans, i => i.lc.loanAmt))} sub={`≈ ${short(sum(loans, i => i.lc.loanAmt * i.lc.interest / 1200))} interest a month`} />
      <Stat label="Open supplier claims" value={short(sum(openClaims))} sub={`${openClaims.length} return${openClaims.length === 1 ? '' : 's'} not yet settled · details`} onClick={() => setClaims(true)} />
    </div>
    <div className="filters"><Search value={q} onChange={setQ} placeholder="PO, supplier, PI or L/C number" /></div>
    <Tabs value={tab} onChange={setTab} tabs={[['active', 'Active', active.length], ['done', 'Received', s.imports.length - active.length], ['all', 'All']]} />
    <div className="implist">{list.map(i => {
      const step = poStep(i), L = landed(s, i), left = i.lc.expiry && i.lc.mode !== 'TT' ? daysBetween(today, i.lc.expiry) : null
      return <button className="imp" key={i.id} onClick={() => setOpen(i.id)}>
        <div className="imp-h"><b>{i.no}</b><span>{P[i.supplierId]?.name}</span>
          {i.po.status === 'Draft' ? <Badge tone="mute">Draft PO</Badge> : <Badge>{i.lc.mode === 'TT' ? (i.lc.ttPaidOn ? 'Retired' : 'Applied') : i.lc.status}</Badge>}
          <span className="muted">{fmtDate(i.date)} · {i.border}</span><b className="r">{inr(sum(i.lines, l => l.qty * l.inrRate))} <small className="muted">≈ {short(L.goods)}</small></b></div>
        <Steps steps={IMPORT_STAGES} current={i.po.status === 'Draft' ? '' : i.stage} compact />
        <small className="muted">{step < STEP_DONE && <span className="nextstep">Next: {PO_STEPS[step]}</span>}{i.lc.no ? i.lc.no + ' · ' + i.lc.bank : i.lc.mode === 'TT' ? 'TT/RTGS' : 'No L/C yet'}{left != null && step < 5 ? ` · expires in ${left} days` : ''}{i.lc.loanNo ? ` · loan ${i.lc.loanNo} ${short(i.lc.loanAmt)}` : ''}{step < 5 && i.eta ? ' · ETA ' + fmtDate(i.eta) : ''}{i.returns?.length ? ` · ${i.returns.length} return${i.returns.length > 1 ? 's' : ''}` : ''}</small>
      </button>
    })}</div>
    {!list.length && <Empty>No purchase orders here.</Empty>}
    {claims && <SupplierClaims onClose={() => setClaims(false)} onOpen={id => { setClaims(false); setOpen(id) }} />}
    {create && <NewPO onClose={() => setCreate(false)} onCreated={() => { setCreate(false); setWantNew(true) }} />}
  </div>
}

function NewPO({ onClose, onCreated }) {
  const { state: s, actions } = useStore()
  const sups = s.partners.filter(p => p.type === 'S')
  const [f, setF] = useState({ supplierId: sups[0]?.id || '', border: 'Kakarbhitta', godown: mainGodown(s).id, expected: addDays(todayISO(), 45) })
  return <Drawer title="New purchase order" sub="Starts as a draft — add parts on the next screen" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.newImport(f) && onCreated()}>Create draft</Btn></>}>
    <Field label="Supplier"><select value={f.supplierId} onChange={e => setF({ ...f, supplierId: e.target.value })}>{sups.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    <Field label="Border point"><select value={f.border} onChange={e => setF({ ...f, border: e.target.value })}>{BORDERS.map(x => <option key={x}>{x}</option>)}</select></Field>
    <Field label="Receive into"><select value={f.godown} onChange={e => setF({ ...f, godown: e.target.value })}>{godownList(s).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
    <Field label="Expected arrival"><input type="date" value={f.expected} onChange={e => setF({ ...f, expected: e.target.value })} /></Field>
  </Drawer>
}

// ---------- detail page with the 7 steps ----------
function PODetail({ id, onBack }) {
  const { state: s } = useStore()
  const imp = s.imports.find(i => i.id === id), cur = poStep(imp)
  const [step, setStep] = useState(Math.min(cur, 6))
  const P = partnerMap(s), L = landed(s, imp)
  const sub = k => k === 0 ? (imp.po.status === 'Sent' ? 'Sent ' + fmtDate(imp.po.sentOn) : 'Draft')
    : k === 1 ? (imp.pi.accepted ? imp.pi.no : imp.pi.no ? 'Not accepted' : '—')
    : k === 2 ? (imp.lc.mode === 'TT' ? (imp.lc.ttPaidOn ? 'TT/RTGS paid' : 'TT/RTGS pending') : imp.lc.status)
    : k === 3 ? (TRACK.slice().reverse().find(([e]) => imp.tracking.events[e])?.[1] || '—')
    : k === 4 ? (imp.costLocked ? 'Locked' : 'Open')
    : k === 5 ? (imp.entry ? fmtDate(imp.entry.date) : '—')
    : k === 6 ? (imp.lc.mode === 'TT' ? 'Paid by TT/RTGS' : imp.lc.status === 'Retired' ? (imp.lc.closedOn ? 'Closed ' + fmtDate(imp.lc.closedOn) : 'Closed') : imp.lc.loanAmt && !imp.lc.repaidOn ? 'Loan open' : 'Open')
    : (imp.returns.length ? imp.returns.length + ' posted' : 'Optional')
  const C = [StepPO, StepPI, StepLC, StepTrack, StepCost, StepEntry, StepClose, StepReturn][step]

  return <div className="page">
    <div className="ph">
      <div><button className="back" onClick={onBack}>← Purchase orders</button>
        <h1>{imp.no} · {P[imp.supplierId]?.name}</h1>
        <p className="muted">Ordered {fmtDate(imp.date)} · via {imp.border} · into {godownName(s, imp.godown)} · {inr(sum(imp.lines, l => l.qty * l.inrRate))} ≈ {rs(L.goods)} at ₹1 = Rs {L.rate}</p></div>
    </div>
    <ol className="postep" role="tablist">{PO_STEPS.map((n, k) => {
      const st = k < cur || (k === 7 && imp.returns.length) ? 'done' : k === cur ? 'now' : 'todo'
      return <li key={n}><button role="tab" aria-selected={step === k} className={st + (step === k ? ' sel' : '')} onClick={() => setStep(k)}>
        <span className="n">{st === 'done' ? '✓' : k + 1}</span><span className="t">{n}<small>{sub(k)}</small></span></button></li>
    })}</ol>
    {step > cur && step < 7 && !(step === 6 && imp.stage === 'Received') && !(step === 4 && cur >= 3) ? <div className="na-box"><h3>Step {step + 1} isn't open yet</h3><p>Finish <b>step {cur + 1}: {PO_STEPS[cur]}</b> first.</p><Btn kind="primary" onClick={() => setStep(cur)}>Go to step {cur + 1}</Btn></div>
      : step === 7 && imp.stage !== 'Received' ? <div className="na-box"><h3>Returns open after the purchase entry</h3><p>Damaged, wrong or short-received parts are returned or claimed once the goods are entered (step 6).</p><Btn kind="primary" onClick={() => setStep(cur)}>Go to step {cur + 1}</Btn></div>
      : <C key={step} imp={imp} next={() => setStep(k => Math.min(7, k + 1))} />}
  </div>
}

const useCan = key => { const { user } = useStore(); return editRoles[key].includes(user.role) }

// lines table used by PO (editable while draft) and PI (editable until accepted)
function LinesEditor({ imp, lines, onChange, editable, compare, rate }) {
  const { state: s } = useStore()
  const [q, setQ] = useState('')
  const I = itemMap(s), sup = s.partners.find(p => p.id === imp.supplierId)?.name.toLowerCase() || ''
  const pool = (q ? s.items.filter(i => (i.code + ' ' + i.name + ' ' + i.brand + ' ' + i.fits).toLowerCase().includes(q.toLowerCase())) : s.items.filter(i => sup.includes(i.brand.toLowerCase().split(' ')[0]))).filter(i => !lines.some(l => l.itemId === i.id)).slice(0, 10)
  const set = (k, p) => onChange(lines.map((l, j) => j === k ? { ...l, ...p } : l))
  const po = id => compare?.find(l => l.itemId === id)
  const tot = sum(lines, l => l.qty * l.inrRate)
  return <>
    {editable && <><Search value={q} onChange={setQ} placeholder="Add part: search any part (shows this supplier's brand by default)" />
      {pool.length > 0 && <div className="chips">{pool.map(i => <button key={i.id} onClick={() => { onChange([...lines, { itemId: i.id, qty: Math.max(1, i.reorder * 3), inrRate: i.inr || 0 }]); setQ('') }}>+ {i.code} <small>{i.name}</small></button>)}</div>}</>}
    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part</th>{compare && <th className="r">PO qty</th>}<th className="r">Qty</th>{compare && <th className="r">PO ₹ rate</th>}<th className="r">₹ rate</th><th className="r">₹ amount</th><th className="r">≈ NPR</th>{editable && <th></th>}</tr></thead>
      <tbody>{lines.map((l, k) => { const it = I[l.itemId], p = po(l.itemId); return <tr key={l.itemId}>
        <td><b>{it?.code}</b><br /><small className="muted">{it?.name}{compare && !p ? ' · added by supplier' : ''}</small></td>
        {compare && <td className="r">{p?.qty ?? '—'}</td>}
        <td className={'r ' + (p && p.qty !== l.qty ? 'diff' : '')}>{editable ? <input type="number" min="1" value={l.qty} onChange={e => set(k, { qty: Math.max(0, +e.target.value) })} aria-label={it?.code + ' quantity'} /> : l.qty}</td>
        {compare && <td className="r">{p ? inr(p.inrRate) : '—'}</td>}
        <td className={'r ' + (p && p.inrRate !== l.inrRate ? 'diff' : '')}>{editable ? <input type="number" min="0" step="0.01" value={l.inrRate} onChange={e => set(k, { inrRate: +e.target.value })} aria-label={it?.code + ' rupee rate'} /> : inr(l.inrRate)}</td>
        <td className="r">{inr(l.qty * l.inrRate)}</td><td className="r">{rs(l.qty * l.inrRate * rate)}</td>
        {editable && <td><button className="x" aria-label={'Remove ' + it?.code} onClick={() => onChange(lines.filter((_, j) => j !== k))}>×</button></td>}
      </tr> })}</tbody>
      {lines.length > 0 && <tfoot><tr className="big"><td>Total</td>{compare && <td />}<td className="r">{sum(lines, l => l.qty)}</td>{compare && <td />}<td /><td className="r">{inr(tot)}</td><td className="r">{rs(tot * rate)}</td>{editable && <td />}</tr></tfoot>}
    </table></div>
    {!lines.length && <Empty>No parts yet.</Empty>}
  </>
}

function StepPO({ imp, next }) {
  const { state: s, actions } = useStore(), can = useCan('po')
  const [f, setF] = useState({ ...imp.po, border: imp.border, godown: imp.godown, lines: imp.lines })
  const draft = imp.po.status !== 'Sent' && can, rate = imp.inrRate || s.company.inrRate
  const save = () => actions.updateImport(imp.id, { po: { terms: f.terms, payment: f.payment, expected: f.expected, notes: f.notes }, border: f.border, godown: f.godown, eta: f.expected, lines: f.lines }, 'Draft saved')
  return <Card title="1 · Purchase order" action={imp.po.status === 'Sent' ? <Badge tone="ok">Sent {fmtDate(imp.po.sentOn)}</Badge> : <Badge tone="mute">Draft</Badge>}>
    <div className="form2">
      <Field label="Supplier"><input value={s.partners.find(p => p.id === imp.supplierId)?.name || ''} disabled /></Field>
      <Field label="Expected arrival"><input type="date" value={f.expected} disabled={!draft} onChange={e => setF({ ...f, expected: e.target.value })} /></Field>
      <Field label="Border point"><select value={f.border} disabled={!draft} onChange={e => setF({ ...f, border: e.target.value })}>{BORDERS.map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Receive into"><select value={f.godown} disabled={!draft} onChange={e => setF({ ...f, godown: e.target.value })}>{godownList(s).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      <Field label="Delivery terms"><input value={f.terms} disabled={!draft} onChange={e => setF({ ...f, terms: e.target.value })} /></Field>
      <Field label="Payment terms"><input value={f.payment} disabled={!draft} onChange={e => setF({ ...f, payment: e.target.value })} /></Field>
      <Field label="Notes to supplier"><input value={f.notes || ''} disabled={!draft} onChange={e => setF({ ...f, notes: e.target.value })} placeholder="Packing, marking, documents needed…" /></Field>
    </div>
    <h4>Parts ordered</h4>
    <LinesEditor imp={imp} lines={draft ? f.lines : imp.poLines.length ? imp.poLines : imp.lines} onChange={lines => setF({ ...f, lines })} editable={draft} rate={rate} />
    <div className="endbar">
      {draft ? <><Btn onClick={save}>Save draft</Btn><Btn kind="primary" onClick={() => { if (save()) actions.sendPO(imp.id) && next() }}>Send purchase order</Btn></>
        : <><span className="muted small">Sent POs are fixed. Changes the supplier makes go on the proforma invoice (step 2).</span><Btn kind="primary" onClick={next}>Next: proforma invoice →</Btn></>}
    </div>
  </Card>
}

// 2 · Proforma invoice
function StepPI({ imp, next }) {
  const { state: s, actions } = useStore(), can = useCan('po')
  const [f, setF] = useState({ no: imp.pi.no, date: imp.pi.date || todayISO(), validTill: imp.pi.validTill || addDays(todayISO(), 30), lines: imp.lines })
  const edit = !imp.pi.accepted && can, rate = imp.inrRate || s.company.inrRate
  const poTot = sum(imp.poLines, l => l.qty * l.inrRate), piTot = sum(f.lines, l => l.qty * l.inrRate)
  const changed = f.lines.filter(l => { const p = imp.poLines.find(x => x.itemId === l.itemId); return !p || p.qty !== l.qty || p.inrRate !== l.inrRate }).length + imp.poLines.filter(p => !f.lines.some(l => l.itemId === p.itemId)).length
  const save = () => actions.updateImport(imp.id, { pi: { no: f.no.trim(), date: f.date, validTill: f.validTill }, lines: f.lines }, 'Proforma saved')
  return <Card title="2 · Proforma invoice" action={imp.pi.accepted ? <Badge tone="ok">Accepted</Badge> : <Badge tone="warn">Waiting</Badge>}>
    <div className="form2">
      <Field label="Proforma invoice no."><input value={f.no} disabled={!edit} onChange={e => setF({ ...f, no: e.target.value })} placeholder="e.g. UM/PI/2026/0418" /></Field>
      <Field label="PI date"><input type="date" value={f.date} disabled={!edit} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Valid till" hint={f.validTill ? (daysBetween(todayISO(), f.validTill) >= 0 ? daysBetween(todayISO(), f.validTill) + ' days left' : 'expired') : ''}><input type="date" value={f.validTill} disabled={!edit} onChange={e => setF({ ...f, validTill: e.target.value })} /></Field>
    </div>
    <LinesEditor imp={imp} lines={f.lines} onChange={lines => setF({ ...f, lines })} editable={edit} compare={imp.poLines} rate={rate} />
    <div className="totals"><span>PO {inr(poTot)}</span><span>Proforma <b>{inr(piTot)}</b></span><span className={piTot !== poTot ? 'red' : ''}>Difference {inr(piTot - poTot)}</span><span>{changed ? changed + ' line' + (changed > 1 ? 's' : '') + ' changed' : 'Matches PO'}</span></div>
    <div className="endbar">
      {edit ? <><Btn onClick={save}>Save</Btn><Btn kind="primary" onClick={() => { if (save()) actions.acceptPI(imp.id) && next() }}>Accept proforma</Btn></>
        : <Btn kind="primary" onClick={next}>Next: L/C →</Btn>}
    </div>
  </Card>
}

// % and amount boxes that fill each other: type a % and the amount comes out, type an amount and the % comes out
function PctAmt({ label, base, pct, amt, onChange, disabled, hint }) {
  const r2 = x => Math.round(x * 100) / 100
  return <Field label={label} hint={hint}><div className="pctamt">
    <div className="suffix"><input type="number" step="0.01" min="0" value={pct ?? ''} disabled={disabled} aria-label={label + ' %'} onChange={e => { const p = e.target.value; onChange({ pct: p === '' ? '' : +p, amt: p === '' ? '' : Math.round(base * +p / 100) }) }} /><span>%</span></div>
    <div className="prefix"><span>Rs</span><input type="number" min="0" value={amt ?? ''} disabled={disabled} aria-label={label + ' amount'} onChange={e => { const a = e.target.value; onChange({ amt: a === '' ? '' : +a, pct: a === '' || !base ? '' : r2(+a / base * 100) }) }} /></div>
  </div></Field>
}

// what a post button will write, so the accountant sees it before confirming
// each L/C keeps its margin in its own ledger: "L/C EU104SI0957 Margin Held"
const pct = v => (+v ? +(+v).toFixed(2) + '% ' : '')
const from = x => x.src === 'cash' ? 'paid in cash' : x.src === 'stdl' ? 'paid from STDL' + (x.stdlNo ? ' ' + x.stdlNo : '') + ' (' + x.bankName + ')' : 'paid from ' + x.bankName
// narrations in the Tally way ("Being ..."), written from the figures; the accountant can still edit them
const POSTS = {
  margin: { title: 'Post margin held', text: (imp, lc, x) => `Being ${pct(lc.margin)}margin held on L/C ${lc.no || imp.no} with ${lc.bank || 'the bank'}, ${from(x)}.`,
    lines: ({ bank, amt, imp, lc }) => [[marginLedger(imp, lc), amt, 0], [bank, 0, amt]] },
  commission: { title: 'Post bank commission', text: (imp, lc, x) => `Being ${pct(lc.commPct)}bank commission on L/C ${lc.no || imp.no} charged by ${lc.bank || 'the bank'}, ${from(x)}.`,
    lines: ({ bank, amt, imp, lc }) => [[imp.costLocked ? 'Bank Charges' : commissionLedger(imp, lc), amt, 0], [bank, 0, amt]] },
  release: {
    title: 'Post margin release', text: (imp, lc, x) => x.to === 'supplier' ? `Being margin of L/C ${lc.no || imp.no} applied by ${lc.bank || 'the bank'} towards payment to the supplier.` : `Being margin of L/C ${lc.no || imp.no} released by ${lc.bank || 'the bank'} into ${x.bankName} on closing the L/C.`,
    choice: { key: 'to', label: 'Margin goes to', options: [['bank', 'Back to a bank account'], ['supplier', 'Used to pay the supplier']] },
    noBank: o => o.to === 'supplier',
    lines: ({ bank, amt, o, held }) => [[o.to === 'supplier' ? 'Sundry Creditors (Import)' : bank, amt, 0], [held, 0, amt]],
  },
  loan: { title: 'Post trust receipt loan', text: (imp, lc) => `Being trust receipt loan ${lc.loanNo || ''} availed from ${lc.bank || 'the bank'} at ${+lc.interest || 0}% a year to pay the supplier against L/C ${lc.no || imp.no}.`.replace('loan  ', 'loan '),
    noBank: () => true, lines: ({ amt }) => [['Sundry Creditors (Import)', amt, 0], ['Trust Receipt Loan', 0, amt]] },
  repay: {
    title: 'Post loan repayment', text: (imp, lc, x) => `Being trust receipt loan ${lc.loanNo || ''} of L/C ${lc.no || imp.no} repaid with interest of ${rs(x.int || 0)} for ${x.days} days, ${from(x)}.`.replace('loan  ', 'loan '), interest: true,
    lines: ({ bank, amt, int }) => [['Trust Receipt Loan', amt, 0], ['Interest on Import Loan', int, 0], [bank, 0, amt + int]],
  },
}

function PostButton({ imp, lc, kind, amount, can, onBefore, disabledWhy }) {
  const { state: s, actions } = useStore()
  const [open, setOpen] = useState(false)
  const no = imp.lc.posts?.[kind], jv = no && (s.journals || []).find(j => j.no === no)
  if (jv) return <div className="posted"><Badge tone="ok">Posted</Badge> <b>{jv.no}</b> · {fmtDate(jv.date)} · {rs(jv.lines.reduce((a, l) => a + l[1], 0))} · {(jv.lines.map(l => l[0]).find(a => /^(Bank|STDL) — |^Cash in Hand$/.test(a)) || jv.lines.find(l => l[1])[0]).replace('Bank — ', '')}
    {can && imp.lc.status !== 'Retired' && <button type="button" className="linkbtn" onClick={() => actions.reverseJournal(jv.no)}> Reverse</button>}</div>
  return <>
    {can && <Btn className="sm" disabled={!(amount > 0) || !!disabledWhy} title={disabledWhy || ''} onClick={() => setOpen(true)}>Post</Btn>}
    {open && <PostDrawer imp={imp} lc={lc} kind={kind} amount={amount} onBefore={onBefore} onClose={() => setOpen(false)} />}
  </>
}

function PostDrawer({ imp, lc, kind, amount, onBefore, onClose }) {
  const { state: s, actions } = useStore()
  const P = POSTS[kind]
  const marginJv = (s.journals || []).find(j => j.no === imp.lc.posts?.margin)
  const startBank = kind === 'release' && marginJv ? bankAccounts(s).find(b => marginJv.lines.some(l => l[0] === 'Bank — ' + b.name))?.id : bankFor(s, lc.bank)?.id
  const startDate = kind === 'loan' && lc.loanOn ? lc.loanOn : todayISO()
  const interestFor = d => lc.loanOn ? Math.round((+lc.loanAmt || 0) * (+lc.interest || 0) * Math.max(0, daysBetween(lc.loanOn, d)) / 36500) : 0
  const [o, setO] = useState({ to: 'bank' })
  const canSource = ['margin', 'commission', 'repay'].includes(kind)
  const [src, setSrc] = useState('bank'), [stdlNo, setStdlNo] = useState('')
  const [f, setF] = useState({ date: startDate, bankId: startBank, text: '', textEdited: false, int: interestFor(startDate), intEdited: false })
  const noBank = (P.noBank && P.noBank(o)) || (canSource && src === 'cash')
  const amt = Math.round(amount), int = Math.round(+f.int || 0)
  const stdlBank = bankAccounts(s).find(b => b.id === f.bankId)?.bank || lc.bank || 'Bank'
  const payAcc = canSource && src === 'cash' ? 'Cash in Hand' : canSource && src === 'stdl' ? 'STDL — ' + stdlBank : bankLedger(s, f.bankId)
  const held = marginJv ? marginJv.lines[0][0] : marginLedger(imp, lc) // release goes back to the ledger the margin went into
  const lines = P.lines({ bank: payAcc, amt, int, imp, o, lc, held }).filter(l => l[1] || l[2])
  const setDate = d => setF(x => ({ ...x, date: d, int: x.intEdited ? x.int : interestFor(d) }))
  const pickChoice = v => setO({ to: v })
  const auto = P.text(imp, lc, { to: o.to, src: canSource ? src : 'bank', stdlNo: stdlNo.trim(), bankName: canSource && src === 'stdl' ? stdlBank : (bankAccounts(s).find(b => b.id === f.bankId)?.name || 'the bank'), int, days: lc.loanOn ? daysBetween(lc.loanOn, f.date) : 0 })
  const text = f.textEdited ? f.text : auto
  const post = () => { if (onBefore && !onBefore()) return; if (actions.postJournal({ date: f.date, text, lines, importId: imp.id, kind })) onClose() }
  return <Drawer title={P.title} sub={(lc.no || imp.no) + ' · ' + (lc.bank || '')} onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={post}>Post journal</Btn></>}>
    {P.choice && <Field label={P.choice.label}><div className="seg" role="group" aria-label={P.choice.label}>{P.choice.options.map(([k, l]) => <button key={k} type="button" className={o.to === k ? 'on' : ''} onClick={() => pickChoice(k)}>{l}</button>)}</div></Field>}
    {canSource && <Field label="Paid from"><div className="seg" role="group" aria-label="Paid from">{[['bank', 'Bank account'], ['cash', 'Cash'], ['stdl', 'STDL (short term loan)']].map(([k, l]) => <button key={k} type="button" className={src === k ? 'on' : ''} onClick={() => setSrc(k)}>{l}</button>)}</div></Field>}
    <div className="form2">
      <Field label="Date"><input type="date" value={f.date} onChange={e => setDate(e.target.value)} aria-label="Date" /></Field>
      {!noBank && <BankSelect label={kind === 'release' ? 'Released into' : canSource && src === 'stdl' ? 'STDL from bank' : 'Paid from'} value={f.bankId} onChange={v => setF({ ...f, bankId: v })} />}
      {canSource && src === 'stdl' && <Field label="STDL no." hint={'Posts to "STDL — ' + stdlBank + '", a loan you owe the bank'}><input value={stdlNo} onChange={e => setStdlNo(e.target.value)} placeholder="Optional" aria-label="STDL number" /></Field>}
      {P.interest && <Field label="Interest (Rs)" hint={`Worked out: ${rs(interestFor(f.date))} for ${lc.loanOn ? daysBetween(lc.loanOn, f.date) : 0} days at ${lc.interest || 0}% — change it to what the bank actually charged`}>
        <input type="number" min="0" value={f.int} onChange={e => setF({ ...f, int: e.target.value, intEdited: true })} aria-label="Interest amount" /></Field>}
    </div>
    <Field label="Narration" hint={f.textEdited ? <button type="button" className="linkbtn" onClick={() => setF({ ...f, textEdited: false })}>Use the suggested narration</button> : 'Filled in from the figures — edit if needed'}>
      <textarea rows="2" value={text} onChange={e => setF({ ...f, text: e.target.value, textEdited: true })} aria-label="Narration" /></Field>
    <table className="tbl mini jvprev"><thead><tr><th>Account</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
      <tbody>{lines.map(([a, dr, cr]) => <tr key={a}><td className={cr ? 'indent' : ''}>{cr ? 'To ' : ''}{a}</td><td className="r">{dr ? rs(dr) : ''}</td><td className="r">{cr ? rs(cr) : ''}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan="3" className="narr"><i>({text})</i></td></tr></tfoot></table>
  </Drawer>
}

// 3 · L/C Open (or TT/RTGS)
function StepLC({ imp, next }) {
  const { state: s, actions } = useStore(), can = useCan('po')
  const [lc, setLc] = useState({ commPct: '', commAmt: '', ...imp.lc, amountInr: imp.lc.amountInr || sum(imp.lines, l => l.qty * l.inrRate) })
  const rate = imp.inrRate || s.company.inrRate, left = lc.expiry ? daysBetween(todayISO(), lc.expiry) : null
  const base = Math.round((+lc.amountInr || 0) * rate)
  const marginAmt = lc.marginAmt ?? Math.round(base * (+lc.margin || 0) / 100)
  const set = p => setLc(x => ({ ...x, ...p }))
  const F = (k, label, type = 'text', hint) => <Field label={label} hint={hint}><input type={type} value={lc[k] ?? ''} disabled={!can} onChange={e => set({ [k]: type === 'number' ? +e.target.value : e.target.value })} /></Field>
  const done = lc.mode === 'TT' ? !!imp.lc.ttPaidOn : ['Opened', 'Amended', 'Docs received', 'Accepted', 'Retired'].includes(imp.lc.status)
  const save = () => actions.updateImport(imp.id, { lc: { ...lc, marginAmt } }, lc.mode === 'TT' ? 'TT/RTGS details saved' : 'L/C saved')
  const posted = k => !!imp.lc.posts?.[k]
  return <Card title={lc.mode === 'TT' ? '3 · TT/RTGS' : '3 · L/C Open (Letter of Credit)'} action={<Badge tone={done ? 'ok' : 'warn'}>{lc.mode === 'TT' ? (imp.lc.ttPaidOn ? 'TT/RTGS paid' : 'TT/RTGS pending') : imp.lc.status}</Badge>}>
    <div className="seg" role="group" aria-label="Payment method">{[['LC', 'Letter of Credit'], ['TT', 'TT/RTGS']].map(([k, l]) => <button key={k} className={lc.mode === k ? 'on' : ''} disabled={!can || posted('margin') || posted('commission')} onClick={() => set({ mode: k })}>{l}</button>)}</div>
    {lc.mode === 'LC' ? <>
      <div className="form2">
        <Field label="Status"><select value={lc.status} disabled={!can} onChange={e => set({ status: e.target.value })}>{LC_STATES.filter(x => x !== 'Retired' || lc.status === 'Retired').map(x => <option key={x}>{x}</option>)}</select></Field>
        {F('bank', 'Opening bank')}{F('no', 'L/C number')}
        {F('amountInr', 'L/C amount (₹)', 'number', '≈ ' + rs(base) + ' · proforma ' + inr(sum(imp.lines, l => l.qty * l.inrRate)))}
        {F('applied', 'Applied on', 'date')}{F('opened', 'Opened on', 'date')}
        {F('lastShipment', 'Last shipment date', 'date')}
        {F('expiry', 'Expiry', 'date', left != null ? (left >= 0 ? left + ' days left' : 'expired ' + -left + ' days ago') : '')}
        {F('usance', 'Usance (days, 0 = at sight)', 'number')}
        {F('maturity', 'Maturity / payment due', 'date', lc.usance && lc.opened && !lc.maturity ? 'about ' + fmtDate(addDays(lc.opened, +lc.usance + 21)) : '')}
      </div>
      <h4>Margin and bank commission</h4>
      <div className="postrows">
        <div className="postrow">
          <PctAmt label="Margin held" base={base} pct={lc.margin} amt={marginAmt} disabled={!can || posted('margin')} onChange={({ pct, amt }) => set({ margin: pct, marginAmt: amt })} />
          <PostButton imp={imp} lc={lc} kind="margin" amount={+marginAmt} can={can} onBefore={save} disabledWhy={!lc.bank ? 'Enter the opening bank first' : ''} />
        </div>
        <div className="postrow">
          <PctAmt label="Bank commission" base={base} pct={lc.commPct} amt={lc.commAmt} disabled={!can || posted('commission')} onChange={({ pct, amt }) => set({ commPct: pct, commAmt: amt })} />
          <PostButton imp={imp} lc={lc} kind="commission" amount={+lc.commAmt} can={can} onBefore={save} disabledWhy={!lc.bank ? 'Enter the opening bank first' : ''} />
        </div>
      </div>
    </> : <div className="form2">
      {F('amountInr', 'TT/RTGS amount (₹)', 'number', '≈ ' + rs(base))}{F('bank', 'Remitting bank')}{F('ttRef', 'TT / RTGS / SWIFT reference')}{F('ttPaidOn', 'Paid on', 'date')}
    </div>}
    <div className="endbar">
      {can && <Btn kind={done ? undefined : 'primary'} onClick={save}>Save</Btn>}
      {done ? <Btn kind="primary" onClick={next}>Next: tracking →</Btn> : <span className="muted small">{lc.mode === 'TT' ? 'Enter the date the TT/RTGS was paid' : 'Set status to "Opened" once the bank opens the L/C'} to move on.</span>}
    </div>
  </Card>
}

// 4 · Tracking (transport)
function StepTrack({ imp, next }) {
  const { actions } = useStore(), can = useCan('track')
  const [t, setT] = useState({ ...imp.tracking }), [eta, setEta] = useState(imp.eta || '')
  const ev = t.events, set = p => setT(x => ({ ...x, ...p }))
  const F = (k, label, type = 'text') => <Field label={label}><input type={type} value={t[k] ?? ''} disabled={!can} onChange={e => set({ [k]: e.target.value })} /></Field>
  const at = TRACK.filter(([k]) => ev[k]).length, last = TRACK.slice().reverse().find(([k]) => ev[k])
  const nextKey = TRACK[at]?.[0], waiting = last && nextKey ? daysBetween(ev[last[0]], todayISO()) : 0, stuck = nextKey && last && waiting > (USUAL[nextKey] || 5)
  const save = () => actions.updateImport(imp.id, { tracking: t, eta }, ev.cleared && !imp.tracking.events.cleared ? `${imp.no} cleared from customs` : 'Tracking saved')
  return <Card title="4 · Tracking (transport)" action={stuck ? <Badge tone="alert">Stuck {waiting} days at "{last[1]}"</Badge> : <Badge tone={ev.cleared ? 'ok' : 'info'}>{last?.[1] || 'Not dispatched'}</Badge>}>
    <div className="form2">
      {F('invoiceNo', 'Commercial invoice no.')}{F('transporter', 'Transporter')}{F('lrNo', 'LR / bilty no.')}{F('vehicle', 'Vehicle no.')}{F('cartons', 'Cartons')}{F('weight', 'Gross weight (kg)')}
      <Field label="ETA"><input type="date" value={eta} disabled={!can} onChange={e => setEta(e.target.value)} /></Field>
      {F('ppNo', 'Customs PP / BOE no.')}
    </div>
    <h4>Milestones</h4>
    <ol className="track">{TRACK.map(([k, label], n) => {
      const prev = n ? ev[TRACK[n - 1][0]] : imp.lc.opened || imp.pi.date, days = ev[k] && prev ? daysBetween(prev, ev[k]) : null
      return <li key={k} className={ev[k] ? 'done' : k === nextKey ? 'now' : ''}>
        <span className="dot" /><b>{label}</b>
        <input type="date" value={ev[k] || ''} disabled={!can || (n > 0 && !ev[TRACK[n - 1][0]])} onChange={e => set({ events: { ...ev, [k]: e.target.value } })} aria-label={label + ' date'} />
        {can && !ev[k] && (n === 0 || ev[TRACK[n - 1][0]]) && <button className="linkbtn" onClick={() => set({ events: { ...ev, [k]: todayISO() } })}>Today</button>}
        {days != null && <small className={days > (USUAL[k] || 99) ? 'red' : 'muted'}>{days} day{days === 1 ? '' : 's'}{USUAL[k] ? ` (usual ${USUAL[k]})` : ''}</small>}
      </li>
    })}</ol>
    <h4>Documents</h4>
    <div className="doclist">{DOCS.map(d => <label key={d} className="tog"><input type="checkbox" checked={!!t.docs[d]} disabled={!can} onChange={e => set({ docs: { ...t.docs, [d]: e.target.checked } })} />{d}</label>)}</div>
    <div className="endbar">
      {can && <Btn kind={imp.tracking.events.cleared ? undefined : 'primary'} onClick={save}>Save tracking</Btn>}
      {imp.tracking.events.cleared ? <Btn kind="primary" onClick={next}>Next: landing cost →</Btn> : <span className="muted small">Moves on once "Cleared" has a date and is saved.</span>}
    </div>
  </Card>
}

// 5 · Landing cost sheet
function StepCost({ imp, next }) {
  const { state: s, actions } = useStore(), can = useCan('po')
  const locked = imp.costLocked || !can, I = itemMap(s)
  // costs: the fixed Customs VAT, then every other cost with its own spread
  const [exp, setExp] = useState(() => withCustomsVat(imp.expenses).map(e => e.name === CUSTOMS_VAT ? e : { ...e, basis: costBasis(imp, e) }))
  const [rate, setRate] = useState(imp.inrRate || s.company.inrRate), [lines, setLines] = useState(imp.lines)
  const [nk, setNk] = useState(''), [nn, setNn] = useState(''), [nb, setNb] = useState('value'), [na, setNa] = useState('')
  const [msg, setMsg] = useState(''), [menu, setMenu] = useState(false)
  const cur = { ...imp, expenses: exp, inrRate: +rate, lines }
  const L = landed(s, cur)
  const vat = exp.find(e => e.name === CUSTOMS_VAT), costs = exp.filter(e => e.name !== CUSTOMS_VAT)
  const patch = { expenses: exp, inrRate: +rate, lines }
  const setCost = (name, p) => setExp(x => x.map(e => e.name === name ? { ...e, ...p } : e))
  const setLine = (id, p) => setLines(x => x.map(l => l.itemId === id ? { ...l, ...p } : l))
  const lcComm = name => name === 'L/C commission' && imp.lc.posts?.commission // posted from step 3: amount fixed here
  const addCost = () => {
    const other = nk === '__other', label = other ? nn.trim() : CATS.find(c => c.key === nk)?.label
    if (!label) return
    const name = other ? label : costName({ label })
    if (exp.some(e => e.name.toLowerCase() === name.toLowerCase())) return setMsg(name + ' is already on this order')
    setExp(x => [...x, { name, amt: nb === 'only' ? 0 : +na || 0, basis: nb, vat: false, ...(nb === 'only' ? { only: {} } : {}) }])
    setNk(''); setNn(''); setNa(''); setNb('value'); setMsg('')
  }
  const sheet = () => sheetFromImport(s, cur)
  const printOut = costOnly => { const w = window.open('', '_blank'); if (!w) return setMsg('Printing opens a new window, which this preview blocks. Allow pop-ups, or print from the hosted app.'); w.document.write(clearingPrintHtml(s, sheet(), costOnly)); w.document.close() }

  return <Card title="5 · Landing cost sheet" action={<div className="row">
      <div className="dd-wrap"><Btn className="sm" onClick={() => setMenu(m => !m)}>Export ▾</Btn>
        {menu && <ul className="ddmenu" onMouseLeave={() => setMenu(false)}>
          <li><button type="button" onClick={() => { setMenu(false); exportClearingExcel(s, sheet()) }}>Full sheet — Excel</button></li>
          <li><button type="button" onClick={() => { setMenu(false); exportCostSheetExcel(s, sheet()) }}>Cost sheet only — Excel</button></li>
          <li><button type="button" onClick={() => { setMenu(false); printOut(false) }}>Full sheet — print / PDF</button></li>
          <li><button type="button" onClick={() => { setMenu(false); printOut(true) }}>Cost sheet only — print / PDF</button></li>
        </ul>}</div>
      {imp.costLocked ? <Badge tone="ok">Locked</Badge> : <Badge tone="warn">Open</Badge>}</div>}>
    <div className="form2">
      <Field label="Exchange rate for this shipment (₹1 = Rs)"><input type="number" step="0.0001" value={rate} disabled={locked} onChange={e => setRate(e.target.value)} aria-label="Exchange rate" /></Field>
      <Field label="Customs VAT (Rs)" hint="Input VAT · fixed amount from the PP, not spread into cost"><input type="number" min="0" value={vat?.amt ?? 0} disabled={locked} onChange={e => setCost(CUSTOMS_VAT, { amt: +e.target.value })} aria-label="Customs VAT" /></Field>
    </div>

    <section className="cl-card">
      <h3>Expense totals</h3>
      {!locked && <div className="cl-add">
        <Field label="Expense"><select value={nk} onChange={e => { const k = e.target.value; setNk(k); setNb(CATS.find(c => c.key === k)?.basis || 'value') }} aria-label="Expense to add">
          <option value="">Select expense…</option>
          {CATS.filter(c => !exp.some(e => e.name.toLowerCase() === costName(c).toLowerCase())).map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          <option value="__other">Other (type a name)…</option>
        </select></Field>
        {nk === '__other' && <Field label="Name"><input value={nn} onChange={e => setNn(e.target.value)} aria-label="New expense name" /></Field>}
        <Field label="Spread by"><Bases value={nb} onChange={setNb} /></Field>
        <Field label={nb === 'each' ? 'Amount per part' : 'Total amount'}><input type="number" min="0" disabled={nb === 'only'} value={nb === 'only' ? '' : na} onChange={e => setNa(e.target.value)} placeholder={nb === 'only' ? 'Per part, below' : '0'} aria-label="New expense amount" /></Field>
        <Btn onClick={addCost} disabled={!nk}>+ Add</Btn>
      </div>}
      {msg && <p className="warn">{msg}</p>}
      <div className="cl-list">{costs.map(e => <div key={e.name} className="cl-exp">
        <b>{e.name}</b>
        <Bases value={e.basis} disabled={locked} onChange={b => setCost(e.name, { basis: b, ...(b === 'only' ? { only: e.only || {} } : {}) })} />
        {e.basis === 'only' ? <span className="muted small">Typed per part · {rs(L.colTotals[e.name] || 0)}</span>
          : <input type="number" min="0" value={e.amt} disabled={locked || lcComm(e.name)} onChange={ev => setCost(e.name, { amt: +ev.target.value })} aria-label={e.name + ' amount'} placeholder={e.basis === 'each' ? 'Per part' : 'Total'} />}
        {lcComm(e.name) ? <span className="muted small">posted in step 3</span> : !locked && <button type="button" className="x" aria-label={'Remove ' + e.name} onClick={() => setExp(x => x.filter(y => y.name !== e.name))}>×</button>}
      </div>)}
        {!costs.length && <p className="muted small">No expenses yet. Choose one above and press Add.</p>}</div>
    </section>

    <section className="cl-card">
      <h3>Shipment</h3>
      <div className="scroll"><table className="tbl cl-table">
        <thead><tr><th>Part</th><th className="r">Qty</th><th className="r">₹ amount</th><th className="r">NPR value</th><th className="r">Weight</th><th className="r">CTN</th>
          {costs.map(e => <th key={e.name} className="r">{e.name.toUpperCase()}</th>)}<th className="r">+ costs</th><th className="r">Landed total</th><th className="r">Landed / pc</th><th className="r">Selling</th><th className="r">Margin</th></tr></thead>
        <tbody>{L.rows.map(r => { const it = I[r.itemId], m = it?.price ? (it.price - r.unit) / it.price * 100 : 0; return <tr key={r.itemId}>
          <td><b>{it?.code}</b><br /><small className="muted">{it?.name}</small></td><td className="r">{r.qty}</td>
          <td className="r">{inr(r.qty * r.inrRate)}</td><td className="r">{rs(r.value)}</td>
          <td className="r"><input type="number" min="0" value={r.weight || ''} disabled={locked} onChange={e => setLine(r.itemId, { weight: +e.target.value })} aria-label={it?.code + ' weight'} /></td>
          <td className="r"><input type="number" min="0" value={r.ctn || ''} disabled={locked} onChange={e => setLine(r.itemId, { ctn: +e.target.value })} aria-label={it?.code + ' cartons'} /></td>
          {costs.map(e => <td key={e.name} className="r">{e.basis === 'only'
            ? <input type="number" min="0" value={e.only?.[r.itemId] ?? ''} disabled={locked} onChange={ev => setCost(e.name, { only: { ...(e.only || {}), [r.itemId]: +ev.target.value } })} aria-label={it?.code + ' ' + e.name} />
            : <span className="muted">{rs(r.vals[e.name])}</span>}</td>)}
          <td className="r">{rs(r.share)}</td><td className="r">{rs(r.total)}</td><td className="r"><b>{rs2(r.unit)}</b></td><td className="r">{rs(it?.price)}</td><td className={'r ' + (m < 15 ? 'red' : '')}>{m.toFixed(1)}%</td></tr> })}</tbody>
        <tfoot><tr className="big"><td>Total</td><td className="r">{sum(L.rows, r => r.qty)}</td><td className="r">{inr(sum(L.rows, r => r.qty * r.inrRate))}</td><td className="r">{rs(L.goods)}</td><td className="r">{L.weight || ''}</td><td className="r">{L.ctn || ''}</td>
          {costs.map(e => <td key={e.name} className="r">{rs(L.colTotals[e.name] || 0)}</td>)}<td className="r">{rs(L.capitalised)}</td><td className="r">{rs(L.total)}</td><td colSpan="3" /></tr></tfoot>
      </table></div>
      {L.unspread.length > 0 && <p className="warn">{L.unspread.map(e => e.name).join(', ')} {L.unspread.length === 1 ? 'spreads' : 'spread'} by {L.unspread.map(e => e.basis === 'ctn' ? 'cartons' : 'weight').filter((x, i, a) => a.indexOf(x) === i).join(' / ')}, but none {L.unspread.length === 1 ? 'is' : 'are'} entered above — {rs(sum(L.unspread, e => +e.amt || 0))} isn't in the landed cost yet.</p>}
    </section>

    <div className="totals"><span>Goods {rs(L.goods)}</span><span>Costs added {rs(L.capitalised)} ({(L.pct * 100).toFixed(1)}% of goods)</span><span>Input VAT {rs(L.vatPaid)}</span><span><b>Landed {rs(L.total)}</b></span></div>
    <div className="endbar">
      {!imp.costLocked && can && <><Btn onClick={() => actions.updateImport(imp.id, patch, 'Cost sheet saved')}>Save</Btn><Btn kind="primary" disabled={L.unspread.length > 0} onClick={() => { if (actions.updateImport(imp.id, { ...patch, costLocked: true }, 'Landing cost sheet locked')) next() }}>Lock cost sheet</Btn></>}
      {imp.costLocked && imp.stage !== 'Received' && can && <Btn onClick={() => actions.updateImport(imp.id, { costLocked: false }, 'Cost sheet unlocked')}>Unlock</Btn>}
      {imp.costLocked && <Btn kind="primary" onClick={next}>Next: purchase entry →</Btn>}
    </div>
  </Card>
}

function Bases({ value, onChange, disabled }) {
  return <div className="basis" role="group" aria-label="Spread by">{COST_BASES.map(([k, l, h]) => <button key={k} type="button" title={h} disabled={disabled} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>
}

// 6 · Purchase entry (GRN + supplier bill)
function StepEntry({ imp, next }) {
  const { state: s, actions } = useStore(), can = useCan('entry')
  const L = landed(s, imp), I = itemMap(s), posted = imp.stage === 'Received'
  const [e, setE] = useState(imp.entry || { billNo: imp.tracking.invoiceNo || '', date: todayISO(), godown: imp.godown, received: Object.fromEntries(imp.lines.map(l => [l.itemId, l.qty])) })
  const got = id => +(e.received[id] ?? 0)
  const shortQty = sum(L.rows, r => Math.max(0, r.qty - got(r.itemId)))
  return <Card title="6 · Purchase entry" action={posted ? <Badge tone="ok">Posted {fmtDate(imp.entry.date)}</Badge> : <Badge tone="warn">Not posted</Badge>}>
    <div className="form2">
      <Field label="Supplier bill / invoice no."><input value={e.billNo} disabled={posted || !can} onChange={x => setE({ ...e, billNo: x.target.value })} /></Field>
      <Field label="Received on"><input type="date" value={e.date} disabled={posted || !can} onChange={x => setE({ ...e, date: x.target.value })} /></Field>
      <Field label="Into godown"><select value={e.godown} disabled={posted || !can} onChange={x => setE({ ...e, godown: x.target.value })}>{godownList(s).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
    </div>
    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part</th><th className="r">Proforma qty</th><th className="r">Received</th><th className="r">Short</th><th className="r">Landed / pc</th><th className="r">Stock value</th></tr></thead>
      <tbody>{L.rows.map(r => { const sh = Math.max(0, r.qty - got(r.itemId)); return <tr key={r.itemId}>
        <td><b>{I[r.itemId]?.code}</b><br /><small className="muted">{I[r.itemId]?.name}</small></td><td className="r">{r.qty}</td>
        <td className="r">{posted || !can ? got(r.itemId) : <input type="number" min="0" max={r.qty} value={e.received[r.itemId] ?? ''} onChange={x => setE({ ...e, received: { ...e.received, [r.itemId]: Math.min(r.qty, Math.max(0, +x.target.value)) } })} aria-label={I[r.itemId]?.code + ' received'} />}</td>
        <td className={'r ' + (sh ? 'red' : '')}>{sh || '—'}</td><td className="r">{rs2(r.unit)}</td><td className="r">{rs(got(r.itemId) * r.unit)}</td></tr> })}</tbody>
      <tfoot><tr className="big"><td>Total</td><td className="r">{sum(L.rows, r => r.qty)}</td><td className="r">{sum(L.rows, r => got(r.itemId))}</td><td className="r">{shortQty || '—'}</td><td /><td className="r">{rs(sum(L.rows, r => got(r.itemId) * r.unit))}</td></tr></tfoot>
    </table></div>
    {shortQty > 0 && <p className="warn">{shortQty} pcs short. After posting, raise a "Short received" claim in step 8 so the supplier's bill is reduced.</p>}
    {posted && <p className="info">Posted: stock added to {godownName(s, imp.entry.godown)}, average costs updated, supplier owed {rs(L.goods)}{imp.returns.length ? ' less returns' : ''}. Supplier balance now {rs(supplierBalance(s, imp.supplierId))}.</p>}
    <div className="endbar">
      {!posted && can && <Btn kind="primary" onClick={() => actions.postEntry(imp.id, e) && next()}>Post purchase entry</Btn>}
      {posted && <Btn kind="primary" onClick={next}>Next: L/C closed →</Btn>}
    </div>
  </Card>
}

// 7 · L/C closed: trust receipt / import loan, repaid and L/C retired
function StepClose({ imp, next }) {
  const { state: s, actions } = useStore(), can = useCan('po')
  const [lc, setLc] = useState({ loanOn: imp.lc.loanOn || imp.entry?.date || '', repaidOn: '', closedOn: '', ...imp.lc })
  const set = p => setLc(x => ({ ...x, ...p }))
  const closed = imp.lc.status === 'Retired'
  const F = (k, label, type = 'text', hint) => <Field label={label} hint={hint}><input type={type} value={lc[k] ?? ''} disabled={!can || closed} onChange={e => set({ [k]: type === 'number' ? +e.target.value : e.target.value })} /></Field>
  const posts = imp.lc.posts || {}
  const repaidOn = imp.lc.repaidOn
  const days = lc.loanOn ? daysBetween(lc.loanOn, repaidOn || todayISO()) : 0
  const interest = Math.round((+lc.loanAmt || 0) * (+lc.interest || 0) * Math.max(0, days) / 36500)
  const overdue = lc.loanDue && !repaidOn && lc.loanDue < todayISO()
  if (imp.lc.mode === 'TT') return <Card title="7 · L/C closed" action={<Badge tone="ok">Paid by TT/RTGS</Badge>}>
    <p>This order was paid by TT/RTGS, so there is no L/C or import loan to close.</p>
    <div className="endbar"><Btn kind="primary" onClick={next}>Purchase returns →</Btn></div>
  </Card>
  const marginJv = posts.margin && (s.journals || []).find(j => j.no === posts.margin)
  const repayJv = posts.repay && (s.journals || []).find(j => j.no === posts.repay)
  const held = marginJv ? marginJv.lines[0][1] : 0
  const save = () => actions.updateImport(imp.id, { lc }, 'Loan details saved')
  const lock = !can || closed || !!posts.loan
  const L = (k, label, type = 'text', hint) => <Field label={label} hint={hint}><input type={type} value={lc[k] ?? ''} disabled={lock} onChange={e => set({ [k]: type === 'number' ? +e.target.value : e.target.value })} /></Field>
  const why = lc.loanAmt > 0 && !posts.loan ? 'Post the trust receipt loan' : posts.loan && !posts.repay ? 'Post the loan repayment' : held > 0 && !posts.release ? 'Post the margin release' : ''
  const close = () => actions.updateImport(imp.id, { lc: { ...lc, status: 'Retired', closedOn: lc.closedOn || todayISO() } }, 'L/C ' + (lc.no || '') + ' closed')
  return <Card title="7 · L/C closed" action={<Badge tone={closed ? 'ok' : overdue ? 'alert' : 'warn'}>{closed ? 'Closed' : overdue ? 'Loan overdue' : 'Open'}</Badge>}>
    <h4>Trust receipt / import loan</h4>
    <div className="form2">
      {L('loanNo', 'Loan no.')}{L('loanAmt', 'Loan amount (Rs)', 'number')}
      <Field label="Interest % a year" hint={lc.loanAmt ? '≈ ' + rs(lc.loanAmt * lc.interest / 1200) + ' a month' : ''}><input type="number" step="0.01" value={lc.interest ?? ''} disabled={!can || closed || !!posts.repay} onChange={e => set({ interest: +e.target.value })} aria-label="Interest % a year" /></Field>
      {L('loanOn', 'Loan taken on', 'date')}
      <Field label="Loan due" hint={overdue ? 'Past due — penal interest may apply' : ''}><input type="date" value={lc.loanDue ?? ''} disabled={!can || closed || !!posts.repay} onChange={e => set({ loanDue: e.target.value })} aria-label="Loan due" /></Field>
      <Field label="Loan repaid on" hint="Filled in by the repayment post"><input type="date" value={repaidOn || ''} disabled aria-label="Loan repaid on" /></Field>
    </div>
    {lc.loanAmt > 0 && lc.loanOn && <p className={overdue ? 'warn' : 'info'}>Interest {repaidOn ? 'paid' : 'so far'}: <b>{rs(repayJv ? repayJv.lines.find(l => l[0] === 'Interest on Import Loan')?.[1] || 0 : interest)}</b> {repayJv ? '(as posted)' : `for ${days} days at ${lc.interest || 0}%`}.</p>}
    {lc.loanAmt > 0 && <div className="postrows">
      <div className="postrow"><p><b>Loan drawn</b> — bank paid the supplier {rs(lc.loanAmt)}{lc.loanOn ? ' on ' + fmtDate(lc.loanOn) : ''}.</p>
        <PostButton imp={imp} lc={lc} kind="loan" amount={+lc.loanAmt} can={can} onBefore={save} disabledWhy={!lc.loanOn ? 'Enter the date the loan was taken' : posts.repay ? 'Reverse the repayment first' : ''} /></div>
      <div className="postrow"><p><b>Loan repaid</b> — {rs(lc.loanAmt)} plus interest, from your bank account.</p>
        {posts.loan ? <PostButton imp={imp} lc={lc} kind="repay" amount={+lc.loanAmt} can={can} onBefore={save} /> : <span className="muted small">Post the loan first</span>}</div>
    </div>}
    <h4>Margin release</h4>
    {held > 0 ? <div className="postrow"><p>Margin held: <b>{rs(held)}</b> ({marginJv.no}, {fmtDate(marginJv.date)}). Post where it went — back to your bank account or used to pay the supplier.</p>
      <PostButton imp={imp} lc={lc} kind="release" amount={held} can={can} />
    </div> : <p className="muted small">No margin was posted in step 3, so there is nothing to release.</p>}
    <h4>Close the L/C</h4>
    <div className="form2"><Field label="L/C closed / retired on"><input type="date" value={lc.closedOn ?? ''} disabled={!can || closed} onChange={e => set({ closedOn: e.target.value })} aria-label="L/C closed on" /></Field></div>
    {closed && <p className="info">L/C closed {fmtDate(imp.lc.closedOn)}{repaidOn ? ' · loan repaid ' + fmtDate(repaidOn) : ''}.</p>}
    <div className="endbar">
      {can && !closed && <Btn onClick={save}>Save</Btn>}
      {can && !closed && (why ? <span className="muted small">{why}, then close the L/C.</span> : <Btn kind="primary" onClick={() => close() && next()}>Close L/C</Btn>)}
      {closed && <Btn kind="primary" onClick={next}>Purchase returns →</Btn>}
    </div>
  </Card>
}

// 8 · Purchase return / supplier claim
function StepReturn({ imp }) {
  const { state: s, actions } = useStore(), can = useCan('ret')
  const L = landed(s, imp), I = itemMap(s), rate = L.rate
  const blank = () => ({ lines: imp.lines.map(l => ({ itemId: l.itemId, qty: 0, reason: 'Damaged in transit' })), note: '' })
  const [r, setR] = useState(blank)
  const done = (id, short) => sum(imp.returns.flatMap(x => x.lines).filter(x => x.itemId === id && (short ? x.reason === 'Short received' : x.reason !== 'Short received')), x => x.qty)
  const avail = l => { const ord = imp.lines.find(x => x.itemId === l.itemId).qty, got = imp.entry.received[l.itemId] ?? ord; return l.reason === 'Short received' ? ord - got - done(l.itemId, true) : got - done(l.itemId, false) }
  const value = sum(r.lines, l => l.qty * imp.lines.find(x => x.itemId === l.itemId).inrRate * rate)
  return <Card title="8 · Purchase return" action={<Badge tone={imp.returns.length ? 'info' : 'mute'}>{imp.returns.length ? imp.returns.length + ' posted' : 'None'}</Badge>}>
    {imp.returns.length > 0 && <div className="scroll"><table className="tbl">
      <thead><tr><th>Debit note</th><th>Date</th><th>Parts</th><th className="r">Claim value</th><th>Status</th><th></th></tr></thead>
      <tbody>{imp.returns.map(x => <tr key={x.no}><td><b>{x.no}</b></td><td>{fmtDate(x.date)}</td>
        <td>{x.lines.map(l => `${l.qty} × ${I[l.itemId]?.code} (${l.reason.toLowerCase()})`).join(', ')}{x.note && <><br /><small className="muted">{x.note}</small></>}</td>
        <td className="r">{rs(returnValue(s, imp, x))}</td><td><Badge tone={x.status === 'Settled' ? 'ok' : 'warn'}>{x.status}</Badge></td>
        <td>{x.status === 'Claimed' && can && <Btn className="sm" onClick={() => actions.settleReturn(imp.id, x.no)}>Mark settled</Btn>}</td></tr>)}</tbody>
    </table></div>}
    {can ? <>
      <h4>New return or claim</h4>
      <div className="scroll"><table className="tbl lines">
        <thead><tr><th>Part</th><th>Reason</th><th className="r">Can return</th><th className="r">Qty</th><th className="r">Claim value</th></tr></thead>
        <tbody>{r.lines.map((l, k) => { const a = Math.max(0, avail(l)), it = I[l.itemId]; return <tr key={l.itemId}>
          <td><b>{it?.code}</b><br /><small className="muted">{it?.name} · in {imp.godown}: {it?.stock[imp.godown] || 0}</small></td>
          <td><select value={l.reason} onChange={e => setR({ ...r, lines: r.lines.map((x, j) => j === k ? { ...x, reason: e.target.value, qty: 0 } : x) })} aria-label={it?.code + ' reason'}>{RETURN_REASONS.map(x => <option key={x}>{x}</option>)}</select></td>
          <td className="r">{a}</td>
          <td className="r"><input type="number" min="0" max={a} value={l.qty} disabled={!a} onChange={e => setR({ ...r, lines: r.lines.map((x, j) => j === k ? { ...x, qty: Math.min(a, Math.max(0, +e.target.value)) } : x) })} aria-label={it?.code + ' return quantity'} /></td>
          <td className="r">{rs(l.qty * imp.lines.find(x => x.itemId === l.itemId).inrRate * rate)}</td></tr> })}</tbody>
      </table></div>
      <Field label="Note to supplier"><input value={r.note} onChange={e => setR({ ...r, note: e.target.value })} placeholder="Photos sent on WhatsApp, LR no. of return lorry…" /></Field>
      <div className="endbar"><span className="tot">Supplier bill reduced by <b>{rs(value)}</b></span><Btn kind="primary" disabled={!value} onClick={() => { if (actions.postReturn(imp.id, r)) setR(blank()) }}>Post return</Btn></div>
    </> : !imp.returns.length && <Empty>No returns on this purchase order.</Empty>}
  </Card>
}

// Open supplier claims tile → every purchase return / debit note, by supplier
function SupplierClaims({ onClose, onOpen }) {
  const { state: s, actions } = useStore(), can = useCan('ret')
  const [show, setShow] = useState('Claimed')
  const P = partnerMap(s), I = itemMap(s), today = todayISO()
  const all = s.imports.flatMap(imp => (imp.returns || []).map(r => ({ imp, r, value: returnValue(s, imp, r), days: daysBetween(r.date, r.settledOn || today), pcs: sum(r.lines, l => l.qty) })))
  const rows = all.filter(x => show === 'all' || x.r.status === show)
  const groups = [...new Set(rows.map(x => x.imp.supplierId))].map(id => ({ id, rs: rows.filter(x => x.imp.supplierId === id).sort((a, b) => b.days - a.days) }))
    .sort((a, b) => sum(b.rs, x => x.value) - sum(a.rs, x => x.value))
  const open = all.filter(x => x.r.status === 'Claimed'), old = open.filter(x => x.days > 30)
  const reasons = [...new Set(open.flatMap(x => x.r.lines.map(l => l.reason)))].map(k => [k, sum(open, x => sum(x.r.lines.filter(l => l.reason === k), l => l.qty * (x.imp.lines.find(y => y.itemId === l.itemId)?.inrRate || 0) * (+x.imp.inrRate || s.company.inrRate)))]).sort((a, b) => b[1] - a[1])

  return <Drawer wide title={`Supplier claims · ${open.length} open`} sub={`${rs2(sum(open, x => x.value))} to recover from suppliers`} onClose={onClose}>
    <div className="stats">
      <div className="stat"><span className="lab">Open claims</span><b>{rs(sum(open, x => x.value))}</b><small>{open.length} debit notes · {sum(open, x => x.pcs)} pcs</small></div>
      <div className="stat"><span className="lab">Open over 30 days</span><b>{old.length}</b><small>{rs(sum(old, x => x.value))}</small></div>
      <div className="stat"><span className="lab">Settled so far</span><b>{rs(sum(all.filter(x => x.r.status === 'Settled'), x => x.value))}</b><small>{all.filter(x => x.r.status === 'Settled').length} debit notes</small></div>
    </div>
    {reasons.length > 0 && <p className="small"><b>Open by reason:</b> {reasons.map(([k, v]) => `${k} ${rs(v)}`).join(' · ')}</p>}
    <div className="chips">{[['Claimed', 'Open'], ['Settled', 'Settled'], ['all', 'All']].map(([k, l]) => <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>)}</div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Debit note</th><th>PO</th><th>Date</th><th>Parts returned / short</th><th className="r">Days</th><th>Status</th><th className="r">Claim value</th><th></th></tr></thead>
      {groups.map(g => <tbody key={g.id}>
        <tr className="strong"><td colSpan="6">{P[g.id]?.name || 'Supplier'} <span className="muted">· {g.rs.length}</span></td><td className="r">{rs2(sum(g.rs, x => x.value))}</td><td /></tr>
        {g.rs.map(({ imp, r, value, days }) => <tr key={imp.id + r.no}>
          <td><b>{r.no}</b></td>
          <td><button className="link" onClick={() => onOpen(imp.id)}>{imp.no}</button></td>
          <td>{fmtDate(r.date)}</td>
          <td>{r.lines.map(l => <div key={l.itemId + l.reason}>{l.qty} × <b>{I[l.itemId]?.code}</b> {I[l.itemId]?.name} <small className="muted">· {l.reason.toLowerCase()}</small></div>)}{r.note && <small className="muted">{r.note}</small>}</td>
          <td className={'r' + (r.status === 'Claimed' && days > 30 ? ' bad' : '')}>{days}</td>
          <td><Badge tone={r.status === 'Settled' ? 'ok' : 'warn'}>{r.status}</Badge>{r.settledOn && <><br /><small className="muted">{fmtDate(r.settledOn)}</small></>}</td>
          <td className="r">{rs2(value)}</td>
          <td>{r.status === 'Claimed' && can && <Btn className="sm" onClick={() => actions.settleReturn(imp.id, r.no)}>Mark settled</Btn>}</td>
        </tr>)}
      </tbody>)}
      {rows.length > 0 && <tfoot><tr className="big"><td colSpan="6" className="r">Total</td><td className="r">{rs2(sum(rows, x => x.value))}</td><td /></tr></tfoot>}
    </table></div>
    {!rows.length && <Empty>{show === 'Claimed' ? 'No open claims — every return is settled.' : 'No claims here.'}</Empty>}
    <p className="muted small">Claim value is the supplier's price in INR × the PO's exchange rate. Days count from the debit note to today, or to settlement. Raise new claims in step 8 of the purchase order.</p>
  </Drawer>
}
