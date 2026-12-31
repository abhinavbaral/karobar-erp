import GodownSelect from '../components/GodownSelect.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DateInput } from '../components/DateInput.jsx'
import { useStore } from '@shared/store/store.jsx'
import { landed, partnerMap, itemMap, PO_STEPS, TRACK, IMPORT_STAGES, poStep, STEP_DONE, lcClosed, withCustomsVat, withCustomsDuty, CUSTOMS_VAT, CUSTOMS_DUTY, isInputVat, isFixedCost, costBasis, COST_BASES, marginLedger, commissionLedger, bankFor, bankLedger, bankAccounts, bankLabel, returnValue, isClaim, receivedValue, supplierBalance, isLocal, LOCAL_STEPS, localStep, LOCAL_STAGES, LOCAL_STAGE_NAMES, LOCAL_VAT, localBilled } from '@shared/store/calc.js'
import { rs, rs2, inr, short, fmtDate, daysBetween, todayISO, addDays, sum } from '@shared/lib/format.js'
import { Btn, Badge, Drawer, Field, Tabs, Stat, Search, Empty, Card, Steps , negCls } from '../components/ui.jsx'
import { godownList, godownName, mainGodown } from '@shared/store/stock.js'
import BankSelect from '../components/BankSelect.jsx'
import { exportLandingExcel, landingPrintHtml } from '../export/landingExport.js'
import { lcRef, commissionCost } from '@shared/store/calc.js'
import { takeKept, setIntent } from '../lib/intent.js'
import { SupplierForm } from './Suppliers.jsx'
import ItemPicker from '../components/ItemPicker.jsx'
import ListSelect, { beneficiaries, fillBank } from '../components/ListSelect.jsx'
import { ItemMaster, ImportLines, itemTemplate, readItemSheet } from './PurchaseExtras.jsx'
import { costSheetPdf, costSheetExcel, proformaPdf } from '../export/pdf.js'
import { COST_HEADS, DELIVERY_TERMS, PAYMENT_TERMS } from '@shared/store/store.jsx'
import { insuranceLedger, INSURANCE_COST } from '@shared/store/calc.js'
import { usePost } from '../components/PostConfirm.jsx'
import { newLedgerOf } from '@shared/store/preview.js'
import { portalRoot } from '../lib/portal.js'

const LC_STATES = ['Not applied', 'Applied', 'Opened', 'Amended', 'Retired'] // Retired is set by closing the L/C
const BORDERS = ['Kakarbhitta', 'Jogbani', 'Birgunj', 'Bhairahawa']
// The PO and its proforma are one order. Once the L/C has its number, the order goes by the L/C no.;
// the PO no. moves to the side.
// On TT/RTGS the TT number takes that place.
// what is left to pay a vendor: received goods not yet paid + anything owed to its own account (e.g. insurance on credit)
export function vendorDue(s, v) {
  if (!v) return null
  const own = (s.journals || []).reduce((a, j) => a + j.lines.filter(l => l[0] === v.name).reduce((b, l) => b + (l[2] || 0) - (l[1] || 0), 0), 0)
  return Math.round((v.id ? supplierBalance(s, v.id) : 0) + own)
}
export function DueLine({ s, v }) {
  const d = vendorDue(s, v)
  if (d == null) return null
  return <span className={'due ' + (d > 0 ? 'owe' : d < 0 ? 'adv' : 'clear')}>{d > 0 ? rs(d) + ' to pay' : d < 0 ? rs(-d) + ' paid in advance' : 'Cleared — nothing to pay'}</span>
}
const withPrefix = (p, v) => (new RegExp('^' + p.replace('/', '\\/?') + '\\b', 'i').test(v) ? v : p + ' ' + v)
export const impTitle = imp => imp.lc?.mode === 'TT' ? ((imp.lc?.ttRef || '').trim() ? withPrefix('TT', imp.lc.ttRef.trim()) : imp.no)
  : ['Opened', 'Amended', 'Retired'].includes(imp.lc?.status) && (imp.lc?.no || '').trim() ? withPrefix('L/C', imp.lc.no.trim()) : imp.no
const byLC = imp => impTitle(imp) !== imp.no
const DOCS = ['Commercial invoice', 'Packing list', 'LR / bilty', 'Certificate of origin', 'Insurance', 'Bank documents released']
const USUAL = { transit: 2, border: 6, customs: 2, cleared: 4 } // usual days from the previous milestone
const RETURN_REASONS = ['None', 'Damaged in transit', 'Wrong part supplied', 'Quality defect', 'Short received'] // None: nothing to return or claim on that part
const editRoles = { po: ['Owner', 'Accountant'], track: ['Owner', 'Accountant', 'Store'], entry: ['Owner', 'Supervisor'], ret: ['Owner', 'Store', 'Accountant'] }

export default function Purchasing({ kind = 'import' }) {
  const { state: s, user, actions } = useStore()
  const local = kind === 'local', mine = i => isLocal(i) === local
  const [open, setOpen] = useState(null), [create, setCreate] = useState(() => takeKept('new-import')), [tab, setTab] = useState('active'), [q, setQ] = useState('')
  const [wantNew, setWantNew] = useState(false), [claims, setClaims] = useState(false), [detail, setDetail] = useState(null)
  useEffect(() => { const n = s.imports.find(i => isLocal(i) === (kind === 'local')); if (wantNew && n?.po?.status === 'Draft' && !n.lines.length) { setOpen(n.id); setWantNew(false) } }, [s.imports, wantNew, kind])
  const P = partnerMap(s), today = todayISO()
  if (open && s.imports.some(i => i.id === open)) return <PODetail id={open} onBack={() => setOpen(null)} />

  const all = s.imports.filter(mine)
  const active = all.filter(i => i.stage !== 'Received')
  const list = all.filter(i => tab === 'all' || (tab === 'active' ? i.stage !== 'Received' : i.stage === 'Received'))
    .filter(i => !q || (i.no + ' ' + P[i.supplierId]?.name + ' ' + i.pi?.no + ' ' + i.lc?.no).toLowerCase().includes(q.toLowerCase()))
  const exposure = sum(active.filter(i => ['Opened', 'Amended'].includes(i.lc.status)), i => i.lc.amountInr * (i.inrRate || s.company.inrRate))
  const loans = all.filter(i => i.lc.loanAmt && i.lc.status !== 'Retired')
  const soon = active.filter(i => i.lc.expiry && i.lc.mode !== 'TT' && daysBetween(today, i.lc.expiry) < 30)
  const openRets = all.flatMap(i => (i.returns || []).filter(r => r.status === 'Claimed').map(r => ({ v: returnValue(s, i, r), claim: isClaim(r) })))
  const openClaims = openRets.map(x => x.v), nClaim = openRets.filter(x => x.claim).length

  return <div className="page">
    <div className="ph">
      <div><h1>{local ? 'Local purchase' : 'Import purchase'}</h1><p className="muted">{local ? 'Buying in Nepal: purchase order → goods received (GRN no.) → purchase entry. Rates in rupees, VAT on the vendor’s bill.' : 'Buying from another country: purchase order → proforma → L/C or TT → tracking → custom sheet → purchase entry → L/C closed.'}</p></div>
      {editRoles.po.includes(user.role) && <Btn kind="primary" onClick={() => setCreate(true)}>{local ? 'New local purchase order' : 'New import purchase order'}</Btn>}
    </div>
    {local ? <div className="stats">
      <Stat label="Waiting for goods" value={active.filter(i => localStep(i) <= 1).length} sub={short(sum(active.filter(i => localStep(i) <= 1), i => landed(s, i).goods)) + ' on order'} />
      <Stat label="Goods in, entry not posted" value={active.filter(i => localStep(i) === 2).length} sub="post the purchase entry" tone={active.some(i => localStep(i) === 2) ? 'down' : ''} />
      <Stat label="Entered this month" value={all.filter(i => i.stage === 'Received' && (i.receivedOn || '').slice(0, 7) === today.slice(0, 7)).length} sub={short(sum(all.filter(i => i.stage === 'Received' && (i.receivedOn || '').slice(0, 7) === today.slice(0, 7)), i => landed(s, i).goods + landed(s, i).vatPaid)) + ' incl. VAT'} />
      <Stat label="Open vendor claims" value={short(sum(openClaims))} sub={`${nClaim} shortage claim${nClaim === 1 ? '' : 's'}, ${openClaims.length - nClaim} return${openClaims.length - nClaim === 1 ? '' : 's'} not settled · details`} onClick={() => setClaims(true)} />
    </div> : <div className="stats">
      <Stat label="Open purchase orders" value={active.length} sub={short(sum(active, i => landed(s, i).goods)) + ' goods value · details'} onClick={() => setDetail('po')} />
      <Stat label="Open L/C exposure" value={short(exposure)} sub={(soon.length ? `${soon.length} expiring within 30 days` : 'none expiring soon') + ' · details'} tone={soon.length ? 'down' : ''} onClick={() => setDetail('lc')} />
      <Stat label="TR / import loans" value={short(sum(loans, i => i.lc.loanAmt))} sub={`≈ ${short(sum(loans, i => i.lc.loanAmt * i.lc.interest / 1200))} interest a month · details`} onClick={() => setDetail('loan')} />
      <Stat label="Open vendor claims" value={short(sum(openClaims))} sub={`${nClaim} shortage claim${nClaim === 1 ? '' : 's'}, ${openClaims.length - nClaim} return${openClaims.length - nClaim === 1 ? '' : 's'} not settled · details`} onClick={() => setClaims(true)} />
    </div>}
    <div className="filters"><Search value={q} onChange={setQ} placeholder="PO, vendor, PI or L/C number" /></div>
    <Tabs value={tab} onChange={setTab} tabs={[['active', 'Active', active.length], ['done', 'Received', all.length - active.length], ['all', 'All']]} />
    <div className="implist">{list.map(i => {
      if (local) { const k = localStep(i), L = landed(s, i)
        return <button className="imp" key={i.id} onClick={() => setOpen(i.id)}>
          <div className="imp-h"><b>{i.no}</b><span>{P[i.supplierId]?.name}</span>
            {i.po.status === 'Draft' ? <Badge tone="mute">Draft PO</Badge> : <Badge>{LOCAL_STAGE_NAMES[i.stage] || i.stage}</Badge>}
            <span className="muted">{fmtDate(i.date)}{i.grn?.no ? ' · GRN ' + i.grn.no : ''}{i.entry?.billNo ? ' · bill ' + i.entry.billNo : ''}</span><b className="r">{rs(L.goods)}{L.vatPaid ? <small className="muted"> + VAT {short(L.vatPaid)}</small> : null}</b></div>
          <Steps steps={LOCAL_STAGES.map(x => LOCAL_STAGE_NAMES[x])} current="" at={i.po.status === 'Draft' ? -1 : LOCAL_STAGES.indexOf(i.stage)} compact />
          <small className="muted">{k < 3 && <span className="nextstep">Next: {LOCAL_STEPS[k]}</span>}{i.eta && k < 2 ? 'Expected ' + fmtDate(i.eta) : ''}{i.returns?.length ? ` · ${i.returns.length} return${i.returns.length > 1 ? 's' : ''}` : ''}</small>
        </button> }
      const step = poStep(i), L = landed(s, i), left = i.lc.expiry && i.lc.mode !== 'TT' ? daysBetween(today, i.lc.expiry) : null
      return <button className="imp" key={i.id} onClick={() => setOpen(i.id)}>
        <div className="imp-h"><b>{impTitle(i)}</b>{byLC(i) && <small className="muted">{i.no}</small>}<span>{P[i.supplierId]?.name}</span>
          {i.po.status === 'Draft' ? <Badge tone="mute">Draft PO</Badge> : <Badge>{i.lc.mode === 'TT' ? (i.lc.ttPaidOn ? 'Retired' : 'Applied') : i.lc.status}</Badge>}
          <span className="muted">{fmtDate(i.date)} · {i.border}</span><b className="r">{inr(sum(i.lines, l => l.qty * l.inrRate))} <small className="muted">≈ {short(L.goods)}</small></b></div>
        <Steps steps={IMPORT_STAGES} current={i.po.status === 'Draft' ? '' : i.stage} compact />
        <small className="muted">{step < STEP_DONE && <span className="nextstep">Next: {PO_STEPS[step]}</span>}{i.lc.mode === 'TT' ? (i.lc.ttRef ? 'TT ' + i.lc.ttRef + (i.lc.bank ? ' · ' + i.lc.bank : '') : 'TT/RTGS') : i.lc.no ? i.lc.no + ' · ' + i.lc.bank : 'No L/C yet'}{left != null && step < 5 ? ` · expires in ${left} days` : ''}{i.lc.loanNo ? ` · loan ${i.lc.loanNo} ${short(i.lc.loanAmt)}` : ''}{step < 5 && i.eta ? ' · ETA ' + fmtDate(i.eta) : ''}{i.returns?.length ? ` · ${i.returns.length} return${i.returns.length > 1 ? 's' : ''}` : ''}</small>
      </button>
    })}</div>
    {!list.length && <Empty>No purchase orders here.</Empty>}
    {detail === 'po' && <OpenPOs list={active} onClose={() => setDetail(null)} onOpen={id => { setDetail(null); setOpen(id) }} />}
    {detail === 'lc' && <LcExposure list={active.filter(i => ['Opened', 'Amended'].includes(i.lc.status))} onClose={() => setDetail(null)} onOpen={id => { setDetail(null); setOpen(id) }} />}
    {detail === 'loan' && <ImportLoans list={loans} onClose={() => setDetail(null)} onOpen={id => { setDetail(null); setOpen(id) }} />}
    {claims && <SupplierClaims onClose={() => setClaims(false)} onOpen={id => { setClaims(false); setOpen(id) }} />}
    {create && <NewPO kind={kind} onClose={() => setCreate(false)} onCreated={() => { setCreate(false); setWantNew(true) }} />}
  </div>
}

function NewPO({ onClose, onCreated, kind = 'import' }) {
  const { state: s, actions } = useStore()
  const local = kind === 'local'
  const sups = s.partners.filter(p => p.type === 'S' && p.active !== false && !p.foc)
  const [f, setF] = useState({ kind, supplierId: sups[0]?.id || '', border: local ? '' : 'Kakarbhitta', godown: mainGodown(s).id, expected: addDays(todayISO(), local ? 7 : 45) })
  const [newVendor, setNewVendor] = useState(false), [before, setBefore] = useState(null)
  // after the vendor master saves, pick the vendor that was just added
  useEffect(() => { if (before == null) return; const added = s.partners.filter(p => p.type === 'S' && !before.includes(p.id)); if (added.length) { setF(x => ({ ...x, supplierId: added[added.length - 1].id })); setBefore(null) } }, [s.partners, before])
  if (newVendor) return <div className="overlay-page" role="dialog" aria-label="New vendor"><SupplierForm backLabel="New purchase order" onDone={() => setNewVendor(false)} /></div>
  return <Drawer title={local ? 'New local purchase order' : 'New import purchase order'} sub="Starts as a draft — add parts on the next screen" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.newImport(f) && onCreated()}>Create draft</Btn></>}>
    <Field label="Vendor"><div className="row gap"><select value={f.supplierId} onChange={e => setF({ ...f, supplierId: e.target.value })} aria-label="Vendor">{sups.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <Btn onClick={() => { setBefore(s.partners.map(p => p.id)); setNewVendor(true) }} title="Vendor master">+ New vendor</Btn></div></Field>
    {!local && <Field label="Border point"><select value={f.border} onChange={e => setF({ ...f, border: e.target.value })}>{BORDERS.map(x => <option key={x}>{x}</option>)}</select></Field>}
    <Field label="Receive into"><GodownSelect value={f.godown} onChange={v => setF({ ...f, godown: v })} /></Field>
    <Field label="Expected arrival"><DateInput value={f.expected} onChange={e => setF({ ...f, expected: e.target.value })} /></Field>
  </Drawer>
}

// ---------- detail page with the 7 steps ----------
function PODetail({ id, onBack }) {
  const { state: s } = useStore()
  const imp0 = s.imports.find(i => i.id === id)
  if (isLocal(imp0)) return <LocalDetail id={id} onBack={onBack} />
  return <ImportDetail id={id} onBack={onBack} />
}
function ImportDetail({ id, onBack }) {
  const { state: s } = useStore()
  const imp = s.imports.find(i => i.id === id), cur = poStep(imp)
  const [step, setStep] = useState(Math.min(cur, 6)), [lcDraft, setLcDraft] = useState(null)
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
  // what is typed on the L/C step shows in the title straight away, before Save
  const shown = lcDraft && step === 2 ? { ...imp, lc: { ...imp.lc, ...lcDraft } } : imp

  return <div className="page">
    <div className="ph">
      <div><button className="back" onClick={onBack}>← Purchase orders</button>
        <h1>{impTitle(shown)} · {P[imp.supplierId]?.name}</h1>
        <p className="vendue">{P[imp.supplierId]?.name}: <DueLine s={s} v={P[imp.supplierId]} /></p>
        <p className="muted">Ordered {fmtDate(imp.date)} · via {imp.border} · into {godownName(s, imp.godown)} · {inr(sum(imp.lines, l => l.qty * l.inrRate))} ≈ {rs(L.goods)} at ₹1 = Rs {L.rate}</p></div>
      {byLC(shown) && <div className="refside" aria-label="Order references">PO {imp.no}{imp.pi?.no && <><br />PI {imp.pi.no}</>}</div>}
    </div>
    <ol className="postep" role="tablist">{PO_STEPS.map((n, k) => {
      const st = k < cur || (k === 7 && imp.returns.length) ? 'done' : k === cur ? 'now' : 'todo'
      return <li key={n}><button role="tab" aria-selected={step === k} className={st + (step === k ? ' sel' : '')} onClick={() => setStep(k)}>
        <span className="n">{st === 'done' ? '✓' : k + 1}</span><span className="t">{n}<small>{sub(k)}</small></span></button></li>
    })}</ol>
    {step > cur && step < 7 && !(step === 6 && imp.stage === 'Received') && !(step === 4 && cur >= 3) ? <div className="na-box"><h3>Step {step + 1} isn't open yet</h3><p>Finish <b>step {cur + 1}: {PO_STEPS[cur]}</b> first.</p><Btn kind="primary" onClick={() => setStep(cur)}>Go to step {cur + 1}</Btn></div>
      : step === 7 && imp.stage !== 'Received' ? <div className="na-box"><h3>Returns open after the purchase entry</h3><p>Damaged, wrong or short-received parts are returned or claimed once the goods are entered (step 6).</p><Btn kind="primary" onClick={() => setStep(cur)}>Go to step {cur + 1}</Btn></div>
      : <C key={step} imp={imp} next={() => setStep(k => Math.min(7, k + 1))} onDraft={setLcDraft} />}
  </div>
}

const useCan = key => { const { user } = useStore(); return editRoles[key].includes(user.role) }

// lines table used by PO (editable while draft) and PI (editable until accepted)
function LinesEditor({ imp, lines, onChange, editable, compare, rate, onNewItem }) {
  if (isLocal(imp)) return <LocalLines lines={lines} onChange={onChange} editable={editable} onNewItem={onNewItem} />
  const { state: s } = useStore()
  const I = itemMap(s)
  const set = (k, p) => onChange(lines.map((l, j) => j === k ? { ...l, ...p } : l))
  const po = id => compare?.find(l => l.itemId === id)
  const tot = sum(lines, l => l.qty * l.inrRate)
  return <>
    {editable && <div className="addline"><ItemPicker label="Add part" placeholder="Add part: type part no. or description…" exclude={lines.map(l => l.itemId)} onNew={onNewItem}
      onPick={i => onChange([...lines, { itemId: i.id, qty: Math.max(1, (+i.reorder || 1) * 3), inrRate: i.inr || 0 }])} /></div>}
    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part no · description</th><th>HSN code</th>{compare && <th className="r">PO qty</th>}<th className="r">Qty</th>{compare && <th className="r">PO ₹ rate</th>}<th className="r">₹ rate</th><th className="r">₹ amount</th><th className="r">≈ NPR</th>{editable && <th></th>}</tr></thead>
      <tbody>{lines.map((l, k) => { const it = I[l.itemId], p = po(l.itemId); return <tr key={l.itemId}>
        <td><b>{it?.code}</b> <span>{it?.name}</span><br /><small className="muted">{[it?.brand, it?.company].filter(Boolean).join(' · ')}{compare && !p ? ' · added by vendor' : ''}</small></td>
        <td>{l.hsn || it?.hsn || <span className="muted">—</span>}</td>
        {compare && <td className="r">{p?.qty ?? '—'}</td>}
        <td className={'r ' + (p && p.qty !== l.qty ? 'diff' : '')}>{editable ? <input type="number" min="1" value={l.qty} onChange={e => set(k, { qty: Math.max(0, +e.target.value) })} aria-label={it?.code + ' quantity'} /> : l.qty}</td>
        {compare && <td className="r">{p ? inr(p.inrRate) : '—'}</td>}
        <td className={'r ' + (p && p.inrRate !== l.inrRate ? 'diff' : '')}>{editable ? <input type="number" min="0" step="0.01" value={l.inrRate} onChange={e => set(k, { inrRate: +e.target.value })} aria-label={it?.code + ' rupee rate'} /> : inr(l.inrRate)}</td>
        <td className="r">{inr(l.qty * l.inrRate)}</td><td className="r">{rs(l.qty * l.inrRate * rate)}</td>
        {editable && <td><button className="x" aria-label={'Remove ' + it?.code} onClick={() => onChange(lines.filter((_, j) => j !== k))}>×</button></td>}
      </tr> })}</tbody>
      {lines.length > 0 && <tfoot><tr className="big"><td>Total</td><td />{compare && <td />}<td className="r">{sum(lines, l => l.qty)}</td>{compare && <td />}<td /><td className="r">{inr(tot)}</td><td className="r">{rs(tot * rate)}</td>{editable && <td />}</tr></tfoot>}
    </table></div>
    {!lines.length && <Empty>No parts yet.</Empty>}
  </>
}

function StepPO({ imp, next }) {
  const { state: s, actions, setToast } = useStore(), can = useCan('po')
  const [f, setF] = useState({ ...imp.po, border: imp.border, godown: imp.godown, lines: imp.lines })
  const draft = imp.po.status !== 'Sent' && can, rate = imp.inrRate || s.company.inrRate
  const [master, setMaster] = useState(false), [sheet, setSheet] = useState(null), [alterV, setAlterV] = useState(false)
  useEffect(() => { if (imp.linesRev) setF(x => ({ ...x, lines: imp.lines })) }, [imp.linesRev])
  const addRows = rows => actions.poAddItems(imp.id, rows, f.lines) && (setMaster(false), setSheet(null))
  const pick = async e => { const file = e.target.files[0]; e.target.value = ''; if (!file) return
    try { setSheet(await readItemSheet(s, file)) } catch (err) { setToast({ ok: false, text: "Couldn't read " + file.name + ': ' + err.message }) } }
  const save = () => actions.updateImport(imp.id, { po: { terms: f.terms, payment: f.payment, expected: f.expected, notes: f.notes }, border: f.border, godown: f.godown, eta: f.expected, lines: f.lines, ...(draft && f.supplierId && f.supplierId !== imp.supplierId ? { supplierId: f.supplierId } : {}) }, 'Draft saved')
  return <Card title="1 · Purchase order" action={imp.po.status === 'Sent' ? <Badge tone="ok">Sent {fmtDate(imp.po.sentOn)}</Badge> : <Badge tone="mute">Draft</Badge>}>
    <div className="form2">
      <Field label="Vendor" hint={<DueLine s={s} v={s.partners.find(p => p.id === (f.supplierId || imp.supplierId))} />}><div className="sel-add">
        {draft ? <select value={f.supplierId || imp.supplierId} onChange={e => { const v = e.target.value; setF(x => ({ ...x, supplierId: v })); actions.updateImport(imp.id, { supplierId: v }, 'Vendor changed to ' + (s.partners.find(p => p.id === v)?.name || '')) }} aria-label="Vendor">{s.partners.filter(p => p.type === 'S' && (p.active !== false || p.id === imp.supplierId)).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          : <input value={s.partners.find(p => p.id === imp.supplierId)?.name || ''} disabled aria-label="Vendor" />}
        {can && <button type="button" className="btn" onClick={() => setAlterV(true)} title="Edit this vendor's details">Alter</button>}</div></Field>
      {alterV && createPortal(<div className="overlay-page" role="dialog" aria-label="Alter vendor"><SupplierForm sup={s.partners.find(p => p.id === (f.supplierId || imp.supplierId))} backLabel="Purchase order" onDone={() => setAlterV(false)} /></div>, portalRoot())}
      <Field label="Expected arrival"><DateInput value={f.expected} disabled={!draft} onChange={e => setF({ ...f, expected: e.target.value })} /></Field>
      {!isLocal(imp) && <Field label="Border point"><select value={f.border} disabled={!draft} onChange={e => setF({ ...f, border: e.target.value })}>{BORDERS.map(x => <option key={x}>{x}</option>)}</select></Field>}
      <Field label="Receive into"><GodownSelect value={f.godown} disabled={!draft} onChange={v => setF({ ...f, godown: v })} /></Field>
      <Field label="Delivery terms"><input value={f.terms} disabled={!draft} onChange={e => setF({ ...f, terms: e.target.value })} /></Field>
      <Field label="Payment terms"><input value={f.payment} disabled={!draft} onChange={e => setF({ ...f, payment: e.target.value })} /></Field>
      <Field label="Notes to vendor"><input value={f.notes || ''} disabled={!draft} onChange={e => setF({ ...f, notes: e.target.value })} placeholder="Packing, marking, documents needed…" /></Field>
    </div>
    <div className="row between wrap"><h4>Parts ordered</h4>
      {draft && <div className="row gap wrap"><Btn kind="primary" onClick={() => setMaster(true)}>+ New item</Btn>
        <label className="btn">Import Excel<input type="file" accept=".xlsx,.xls,.csv" hidden onChange={pick} aria-label="Import order lines from Excel" /></label>
        <Btn kind="ghost" onClick={() => itemTemplate(s)}>Template</Btn></div>}</div>
    {master && <ItemMaster initialCode={typeof master === 'string' ? master : ''} vendor={s.partners.find(p => p.id === imp.supplierId)} onClose={() => setMaster(false)} onSave={addRows} />}
    {sheet && <ImportLines data={sheet} onClose={() => setSheet(null)} onSave={addRows} />}
    <LinesEditor onNewItem={draft ? code => setMaster(code || true) : undefined} imp={imp} lines={draft ? f.lines : imp.poLines.length ? imp.poLines : imp.lines} onChange={lines => setF({ ...f, lines })} editable={draft} rate={rate} />
    <div className="endbar">
      {draft ? <><Btn onClick={save}>Save draft</Btn><Btn kind="primary" onClick={() => { if (save()) actions.sendPO(imp.id) && next() }}>Send purchase order</Btn></>
        : isLocal(imp) ? <><span className="muted small">Sent POs are fixed. What actually came is entered on the purchase entry (step 3).</span><Btn kind="primary" onClick={next}>Next: goods received →</Btn></>
        : <><span className="muted small">Sent POs are fixed. Changes the vendor makes go on the proforma invoice (step 2).</span><Btn kind="primary" onClick={next}>Next: proforma invoice →</Btn></>}
    </div>
  </Card>
}

// Marine insurance on the L/C. The insurance company is a vendor (create it here if it's new).
// Insurance charge = taxable amount + VAT + stamp duty (what the policy costs in all).
// Journal: Dr "L/C … Insurance" (taxable + stamp duty, later cleared into stock cost), Dr VAT Receivable (Input),
// Cr the bank (by cheque) and/or the insurance company's account (by credit).
function InsuranceCard({ imp }) {
  const { state: s, actions, setToast } = useStore(), can = useCan('po')
  const ins0 = imp.lc.insurance || {}
  const [f, setF] = useState({ insurerId: '', policyNo: '', policyDate: todayISO(), sumInsured: '', taxable: '', vatPct: Math.round(s.company.vat * 100), vat: '', stamp: '',
    chequeNo: '', bankId: bankFor(s, imp.lc.bank)?.id, credit: '', ...ins0 })
  const [newIns, setNewIns] = useState(false), [tried, setTried] = useState(false)
  const set = p => setF(x => ({ ...x, ...p }))
  const jv = ins0.postedOn && (s.journals || []).find(j => j.no === imp.lc.posts?.insurance)
  const lock = !can || !!jv
  const vendors = s.partners.filter(p => p.type === 'S' && p.active !== false)
  // older entries kept the company as typed text
  const insurer = vendors.find(v => v.id === f.insurerId) || (f.insurer ? { id: '', name: f.insurer } : null)
  const vat = f.vat === '' ? Math.round((+f.taxable || 0) * (+f.vatPct || 0)) / 100 : +f.vat
  const cap = (+f.taxable || 0) + (+f.stamp || 0), charge = Math.round((cap + vat) * 100) / 100
  // what isn't on credit is paid by cheque
  const credit = +f.credit || 0, cheque = Math.round((charge - credit) * 100) / 100
  const rec = () => ({ ...f, insurer: insurer?.name || '', policyNo: f.policyNo.trim(), vat, grand: charge, cheque, ...(ins0.postedOn ? { postedOn: ins0.postedOn } : {}) })
  const save = () => actions.updateImport(imp.id, { lc: { insurance: rec() } }, 'Insurance saved')
  // what is still missing — listed in the red box, and those boxes get a red line
  const miss = {
    insurer: !insurer && 'Choose the insurance company',
    policyNo: !f.policyNo.trim() && 'Enter the policy no.',
    taxable: !(+f.taxable > 0) && 'Enter the taxable amount (premium before VAT)',
    credit: cheque < -0.005 && 'By credit is more than the insurance charge',
    bank: cheque > 0.005 && !bankAccounts(s).some(b => b.id === f.bankId) && 'Choose the bank the cheque is from (or create it with +)',
    locked: imp.costLocked && 'The custom sheet is locked — post this as an ordinary journal',
  }
  const pending = Object.values(miss).filter(Boolean)
  const lines = [[insuranceLedger(imp), cap, 0], ['VAT Receivable (Input)', vat, 0], [bankLedger(s, f.bankId), 0, Math.max(0, cheque)], [insurer?.name || '', 0, credit]].filter(l => l[0] && (l[1] || l[2]))
  const post = () => {
    setTried(true)
    if (pending.length) return setToast({ ok: false, text: pending[0] })
    if (!save()) return
    actions.postJournal({ date: f.policyDate || todayISO(), importId: imp.id, kind: 'insurance', lines,
      text: `Being marine insurance policy ${f.policyNo.trim()} from ${insurer.name} on ${lcRef(imp)}: premium ${rs(+f.taxable)}, VAT ${rs(vat)}${+f.stamp ? ', stamp duty ' + rs(+f.stamp) : ''}${f.chequeNo && cheque > 0 ? ', cheque no. ' + f.chequeNo : ''}.` })
  }
  const red = k => !jv && (tried || f.taxable || f.policyNo) && miss[k] ? 'need' : ''
  const num = (k, label, hint, mk) => <Field label={label} hint={hint}><input className={red(mk || k)} type="number" min="0" step="0.01" value={f[k]} disabled={lock} onChange={e => set({ [k]: e.target.value })} aria-label={label} aria-invalid={!!red(mk || k) || undefined} /></Field>
  return <section className="inscard">
    <div className="row between"><h4>Insurance</h4>{jv ? <span className="posted"><Badge tone="ok">Posted</Badge> <b>{jv.no}</b> · {fmtDate(jv.date)} · {rs(charge)}
      {' · '}<button type="button" className="linkbtn" onClick={() => { setIntent('ledger:' + jv.lines[0][0]); window.location.hash = 'accounts' }}>Ledger</button>
      {can && !imp.costLocked && <button type="button" className="linkbtn" onClick={() => actions.reverseJournal(jv.no)}> Reverse</button>}</span> : <Badge tone="warn">Not posted</Badge>}</div>
    {!jv && can && pending.length > 0 && (tried || f.taxable || f.policyNo || f.insurerId) && <div className="alertbox" role="alert"><b>To complete before posting</b><ul>{pending.map(x => <li key={x}>{x}</li>)}</ul></div>}
    <div className="form3">
      <Field label="Insurance company" hint={insurer?.id ? <DueLine s={s} v={insurer} /> : 'Insurance companies are vendors'}>
        <div className="sel-add"><select className={red('insurer')} value={insurer?.id || ''} disabled={lock} aria-invalid={!!red('insurer') || undefined} onChange={e => e.target.value === '__new' ? setNewIns(true) : set({ insurerId: e.target.value, insurer: '' })} aria-label="Insurance company"
          onKeyDown={e => { if (!lock && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); setNewIns(true) } }}>
          <option value="">{insurer && !insurer.id ? insurer.name + ' (not a vendor yet)' : 'Choose…'}</option>
          {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          {!lock && <option value="__new">+ New insurance company…  (Alt+C)</option>}
        </select>{!lock && <button type="button" className="btn add-btn" onClick={() => setNewIns(true)} aria-label="Create an insurance company" title="Create it as a vendor (Alt+C)">+</button>}</div></Field>
      <Field label="Policy no."><input className={red('policyNo')} aria-invalid={!!red('policyNo') || undefined} value={f.policyNo} disabled={lock} onChange={e => set({ policyNo: e.target.value })} aria-label="Policy no" /></Field>
      <Field label="Policy date"><DateInput value={f.policyDate} disabled={lock} onChange={e => set({ policyDate: e.target.value })} aria-label="Policy date" /></Field>
      {num('sumInsured', 'Sum insured', 'Usually invoice value + 10%')}
      {num('taxable', 'Total taxable amount', 'Premium before VAT')}
      <Field label={`VAT amount (${+f.vatPct || 0}%)`} hint={f.vat === '' ? 'Worked out — type to change' : 'Typed in'}><input type="number" min="0" step="0.01" value={f.vat === '' ? vat || '' : f.vat} disabled={lock} onChange={e => set({ vat: e.target.value })} aria-label="VAT amount" /></Field>
      {num('stamp', 'Stamp duty')}
      <Field label="Insurance charge" hint="Taxable + VAT + stamp duty — the total to pay"><input className="total" value={rs2(charge)} disabled aria-label="Insurance charge" /></Field>
    </div>
    <h4 className="sub">Paid</h4>
    <div className="form3">
      <Field label="By cheque" hint="Whatever isn't on credit"><input value={rs2(Math.max(0, cheque))} disabled aria-label="By cheque" /></Field>
      <BankSelect label="Cheque from" value={f.bankId} disabled={lock || !(cheque > 0)} invalid={!!red('bank')} suggestBank={imp.lc.bank || ''} onChange={v => set({ bankId: v })} />
      <Field label="Cheque no."><input value={f.chequeNo} disabled={lock || !(cheque > 0)} onChange={e => set({ chequeNo: e.target.value })} aria-label="Cheque no" /></Field>
      {num('credit', 'By credit', insurer ? 'Owed to ' + insurer.name : 'Owed to the insurance company', 'credit')}
    </div>
    {+f.taxable > 0 && <table className="tbl jvprev"><thead><tr><th>Ledger</th><th className="r">Dr</th><th className="r">Cr</th></tr></thead>
      <tbody>{lines.map(l => <tr key={l[0]}><td>{l[2] ? 'To ' : ''}{l[0]}</td><td className="r">{l[1] ? rs2(l[1]) : ''}</td><td className="r">{l[2] ? rs2(l[2]) : ''}</td></tr>)}</tbody></table>}
    <p className="muted small">Premium and stamp duty sit in "{insuranceLedger(imp)}" and go into the landing cost as "{INSURANCE_COST}"; the VAT is input VAT you claim.</p>
    {can && !jv && <div className="endbar"><Btn onClick={save}>Save insurance</Btn><Btn kind="primary" onClick={post}>Post</Btn></div>}
    {newIns && createPortal(<NewInsurer onClose={() => setNewIns(false)} onSaved={id => { setNewIns(false); set({ insurerId: id, insurer: '' }) }} />, portalRoot())}
  </section>
}

// a new insurance company is saved as a vendor
function NewInsurer({ onClose, onSaved }) {
  const { actions } = useStore()
  const [name, setName] = useState(''), [pan, setPan] = useState('')
  const save = () => { const id = 's' + Date.now().toString(36); if (actions.saveSupplier({ name, pan, company: name, kind: 'Insurance', newId: id })) onSaved(id) }
  return <Drawer title="New insurance company" sub="Saved as a vendor — the premium on credit is owed to it" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save}>Create</Btn></>}>
    <Field label="Company name"><input autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save() }} placeholder="e.g. Shikhar Insurance" aria-label="New insurance company name" /></Field>
    <Field label="PAN / VAT no." hint="Optional"><input value={pan} onChange={e => setPan(e.target.value)} aria-label="New insurance company PAN" /></Field>
  </Drawer>
}

// 2 · Proforma invoice
function StepPI({ imp, next }) {
  const { state: s, actions, setToast } = useStore(), can = useCan('po')
  const vend = s.partners.find(p => p.id === imp.supplierId)
  // a new proforma starts with this vendor's terms from its last one — change them when this order differs
  const lastPI = !imp.pi.termsSaved && !imp.pi.acceptedOn ? s.imports.filter(i => i.id !== imp.id && i.supplierId === imp.supplierId && i.pi?.termsSaved).sort((a, b) => (b.pi.date || '').localeCompare(a.pi.date || ''))[0]?.pi : null
  const pi0 = lastPI ? { ...imp.pi, delivery: lastPI.delivery, place: lastPI.place, payment: lastPI.payment, usanceDays: lastPI.usanceDays, tolerance: lastPI.tolerance, otherTerms: lastPI.otherTerms } : imp.pi
  const [f, setF] = useState({ no: imp.pi.no, date: imp.pi.date || todayISO(), validTill: imp.pi.validTill || addDays(todayISO(), 30), lines: imp.lines,
    delivery: pi0.delivery || 'FOB', place: pi0.place || '', payment: pi0.payment || 'L/C at sight', usanceDays: pi0.usanceDays || '', tolerance: pi0.tolerance ?? 10, otherTerms: pi0.otherTerms || '',
    bank: { beneficiary: '', bank: '', branch: '', account: '', ifsc: '', swift: '', micr: '', ...(vend?.bank || {}), ...Object.fromEntries(Object.entries(imp.pi.bank || {}).filter(([, v]) => v)) } })
  const setBank = (k, v) => setF(x => ({ ...x, bank: { ...x.bank, [k]: v } }))
  const terms = () => ({ termsSaved: true, delivery: f.delivery, place: f.place.trim(), payment: f.payment, usanceDays: f.payment === 'Usance L/C' ? +f.usanceDays || '' : '', tolerance: +f.tolerance || 0, otherTerms: f.otherTerms.trim(), bank: f.bank })
  const edit = !imp.pi.accepted && can, rate = imp.inrRate || s.company.inrRate
  const poTot = sum(imp.poLines, l => l.qty * l.inrRate), piTot = sum(f.lines, l => l.qty * l.inrRate)
  const changed = f.lines.filter(l => { const p = imp.poLines.find(x => x.itemId === l.itemId); return !p || p.qty !== l.qty || p.inrRate !== l.inrRate }).length + imp.poLines.filter(p => !f.lines.some(l => l.itemId === p.itemId)).length
  const save = () => {
    if (f.payment === 'Usance L/C' && !(+f.usanceDays > 0)) return setToast({ ok: false, text: 'Usance L/C needs the number of days' }), false
    if (!(+f.tolerance >= 0 && +f.tolerance <= 50)) return setToast({ ok: false, text: 'Tolerance should be between 0 and 50%' }), false
    return actions.updateImport(imp.id, { pi: { no: f.no.trim(), date: f.date, validTill: f.validTill, ...terms() }, lines: f.lines }, 'Proforma saved')
  }
  const pdf = () => proformaPdf({ ...s, imports: s.imports }, { ...imp, lines: f.lines, pi: { ...imp.pi, no: f.no, date: f.date, validTill: f.validTill, ...terms() } })
  return <Card title="2 · Proforma invoice" action={imp.pi.accepted ? <Badge tone="ok">Accepted</Badge> : <Badge tone="warn">Waiting</Badge>}>
    <div className="form2">
      <Field label="Proforma invoice no."><input value={f.no} disabled={!edit} onChange={e => setF({ ...f, no: e.target.value })} placeholder="e.g. UM/PI/2026/0418" /></Field>
      <Field label="PI date"><DateInput value={f.date} disabled={!edit} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Valid till" hint={f.validTill ? (daysBetween(todayISO(), f.validTill) >= 0 ? daysBetween(todayISO(), f.validTill) + ' days left' : 'expired') : ''}><DateInput value={f.validTill} disabled={!edit} onChange={e => setF({ ...f, validTill: e.target.value })} /></Field>
    </div>
    <LinesEditor imp={imp} lines={f.lines} onChange={lines => setF({ ...f, lines })} editable={edit} compare={imp.poLines} rate={rate} />
    <h4>Terms and conditions {lastPI && <small className="muted">— from {vend?.name}'s last proforma ({lastPI.no}); change them if this order differs</small>}</h4>
    <div className="form3">
      <Field label="Delivery"><select value={f.delivery} disabled={!edit} onChange={e => setF({ ...f, delivery: e.target.value })} aria-label="Delivery term">{DELIVERY_TERMS.map(x => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Delivery place" hint="Port, border or city the term names"><ListSelect listKey="deliveryPlace" value={f.place} disabled={!edit} onChange={v => setF(x => ({ ...x, place: v }))} aria-label="Delivery place" /></Field>
      <Field label="Tolerance ±%" hint={`Qty and value may vary by ±${+f.tolerance || 0}%`}><input type="number" min="0" max="50" value={f.tolerance} disabled={!edit} onChange={e => setF({ ...f, tolerance: e.target.value })} aria-label="Tolerance percent" /></Field>
      <Field label="Payment"><select value={f.payment} disabled={!edit} onChange={e => setF({ ...f, payment: e.target.value })} aria-label="Payment term">{PAYMENT_TERMS.map(x => <option key={x}>{x}</option>)}</select></Field>
      {f.payment === 'Usance L/C' && <Field label="Usance days" hint="Days after sight / B/L"><input type="number" min="1" value={f.usanceDays} disabled={!edit} onChange={e => setF({ ...f, usanceDays: e.target.value })} aria-label="Usance days" /></Field>}
      <Field wide label="Other terms" hint="Pick as many as apply — each one prints on the proforma"><ListSelect listKey="otherTerms" multi value={f.otherTerms} disabled={!edit} onChange={v => setF(x => ({ ...x, otherTerms: v }))} aria-label="Other terms" /></Field>
    </div>
    <h4>Vendor bank details <small className="muted">{vend?.bank?.account ? 'from the vendor master' : 'not in the vendor master yet — type them here or add them under Vendors → Bank details'}</small></h4>
    <div className="form3">{[['beneficiary', 'Beneficiary name'], ['bank', 'Bank name'], ['branch', 'Branch / address'], ['account', 'Account no.'], ['ifsc', 'IFSC code'], ['swift', 'SWIFT code'], ['micr', 'MICR code']].map(([k, l]) =>
      <Field key={k} label={l}>{k === 'beneficiary' ? <ListSelect listKey="beneficiary" value={f.bank.beneficiary || ''} extra={beneficiaries(s)} disabled={!edit} onChange={v => setF(x => ({ ...x, bank: { ...fillBank(s, v, x.bank), beneficiary: v } }))} aria-label="Vendor Beneficiary name" />
        : k === 'bank' ? <ListSelect listKey="bankName" value={f.bank.bank || ''} disabled={!edit} onChange={v => setBank('bank', v)} aria-label="Vendor Bank name" />
        : <input value={f.bank[k] || ''} disabled={!edit} onChange={e => setBank(k, e.target.value)} aria-label={'Vendor ' + l} />}</Field>)}</div>
    <div className="totals"><span>PO {inr(poTot)}</span><span>Proforma <b>{inr(piTot)}</b></span><span className={piTot !== poTot ? 'red' : ''}>Difference {inr(piTot - poTot)}</span><span>{changed ? changed + ' line' + (changed > 1 ? 's' : '') + ' changed' : 'Matches PO'}</span></div>
    <div className="endbar">
      <Btn onClick={pdf}>Proforma PDF</Btn>
      {edit ? <><Btn onClick={save}>Save</Btn><Btn kind="primary" onClick={() => { if (save()) actions.acceptPI(imp.id) && next() }}>Accept proforma</Btn></>
        : <Btn kind="primary" onClick={next}>Next: L/C →</Btn>}
    </div>
  </Card>
}

// % and amount boxes that fill each other: type a % and the amount comes out, type an amount and the % comes out
function PctAmt({ label, base, pct, amt, onChange, disabled, hint }) {
  const r2 = x => Math.round(x * 100) / 100
  return <Field label={label} hint={hint}><div className="pctamt">
    <div className="suffix"><input type="number" step="0.01" min="0" value={pct ?? ''} disabled={disabled} aria-label={label + ' %'} onChange={e => { const p = e.target.value; onChange({ by: 'pct', pct: p === '' ? '' : +p, amt: p === '' ? '' : Math.round(base * +p / 100) }) }} /><span>%</span></div>
    <div className="prefix"><span>Rs</span><input type="number" min="0" value={amt ?? ''} disabled={disabled} aria-label={label + ' amount'} onChange={e => { const a = e.target.value; onChange({ by: 'amt', amt: a === '' ? '' : +a, pct: a === '' || !base ? '' : r2(+a / base * 100) }) }} /></div>
  </div></Field>
}

// what a post button will write, so the accountant sees it before confirming
// each L/C keeps its margin in its own ledger: "L/C EU104SI0957 Margin Held"
const pct = v => (+v ? +(+v).toFixed(2) + '% ' : '')
const from = x => x.src === 'cash' ? 'paid in cash' : x.src === 'stdl' ? 'paid from STDL' + (x.stdlNo ? ' ' + x.stdlNo : '') + ' (' + x.bankName + ')' : 'paid from ' + x.bankName
// narrations in the Tally way ("Being ..."), written from the figures; the accountant can still edit them
const POSTS = {
  margin: { title: 'Post margin held', text: (imp, lc, x) => `Being ${pct(lc.margin)}margin held on ${lcRef(imp, lc)} with ${lc.bank || 'the bank'}, ${from(x)}.`,
    lines: ({ bank, amt, imp, lc }) => [[marginLedger(imp, lc), amt, 0], [bank, 0, amt]] },
  commission: { title: 'Post bank commission', text: (imp, lc, x) => `Being ${pct(lc.commPct)}bank commission on ${lcRef(imp, lc)} charged by ${lc.bank || 'the bank'}, ${from(x)}.`,
    lines: ({ bank, amt, imp, lc }) => [[imp.costLocked ? 'Bank Charges' : commissionLedger(imp, lc), amt, 0], [bank, 0, amt]] },
  // L/C amendment charge: waits in the L/C's commission ledger and goes into stock cost at the purchase entry (like the commission)
  amend: { title: 'Post amendment charge', text: (imp, lc, x) => { const n = +String(x.kind || '').slice(5) || 0, a = (lc.amendments || [])[n] || {}
      return `Being amendment ${n + 1} charge on ${lcRef(imp, lc)} charged by ${lc.bank || 'the bank'}${a.remarks ? ' (' + a.remarks + ')' : ''}, ${from(x)}.` },
    lines: ({ bank, amt, imp, lc }) => [[imp.costLocked ? 'Bank Charges' : commissionLedger(imp, lc), amt, 0], [bank, 0, amt]] },
  // freight on a "To pay" LR: pays part of what the purchase entry books as clearing costs, and is the custom sheet's freight
  freight: { title: 'Post freight', text: (imp, lc, x) => { const n = +String(x.kind || '').slice(7) || 0, v = (lc._inv || imp.tracking?.invoices || [])[n] || {}
      return `Being freight on invoice ${v.no || n + 1}${v.lrNo ? ', LR ' + v.lrNo : ''}${v.transporter ? ' (' + v.transporter + ')' : ''} for ${imp.no}, ${from(x)}.` },
    lines: ({ bank, amt }) => [['Clearing & Duty Payable', amt, 0], [bank, 0, amt]] },
  // at closing: the bank's IC/NC (Indian / Nepali currency) exchange amount and the NRB custom margin, each posted to its own ledger
  icnc: { title: 'Post IC/NC exchange amount', text: (imp, lc, x) => `Being IC/NC exchange amount on ${lcRef(imp, lc)} charged by ${lc.bank || 'the bank'}, ${from(x)}.`,
    lines: ({ bank, amt }) => [['IC/NC Exchange', amt, 0], [bank, 0, amt]] },
  nrbMargin: { title: 'Post NRB custom margin', text: (imp, lc, x) => `Being NRB custom margin on ${lcRef(imp, lc)} with ${lc.bank || 'the bank'}, ${from(x)}.`,
    lines: ({ bank, amt }) => [['NRB Custom Margin', amt, 0], [bank, 0, amt]] },
  // TT/RTGS: interest the bank charges on the TT (finance cost, not part of the stock cost)
  ttInterest: { title: 'Post TT interest', text: (imp, lc, x) => `Being ${pct(lc.ttIntPct)}interest on ${lcRef(imp, lc)} charged by ${lc.bank || 'the bank'}, ${from(x)}.`,
    lines: ({ bank, amt }) => [['Interest on Import Loan', amt, 0], [bank, 0, amt]] },
  release: {
    title: 'Post margin release', text: (imp, lc, x) => x.to === 'supplier' ? `Being margin of ${lcRef(imp, lc)} applied by ${lc.bank || 'the bank'} towards payment to the vendor.` : `Being margin of ${lcRef(imp, lc)} released by ${lc.bank || 'the bank'} into ${x.bankName}${lc.mode === 'TT' ? '' : ' on closing the L/C'}.`,
    choice: { key: 'to', label: 'Margin goes to', options: [['bank', 'Back to a bank account'], ['supplier', 'Used to pay the vendor']] },
    noBank: o => o.to === 'supplier',
    lines: ({ bank, amt, o, held }) => [[o.to === 'supplier' ? 'Sundry Creditors (Import)' : bank, amt, 0], [held, 0, amt]],
  },
  loan: { title: 'Post trust receipt loan', text: (imp, lc) => `Being trust receipt loan ${lc.loanNo || ''} availed from ${lc.bank || 'the bank'} at ${+lc.interest || 0}% a year to pay the vendor against L/C ${lc.no || imp.no}.`.replace('loan  ', 'loan '),
    noBank: () => true, lines: ({ amt }) => [['Sundry Creditors (Import)', amt, 0], ['Trust Receipt Loan', 0, amt]] },
  settle: {
    title: 'Post L/C payment', editAmount: true,
    text: (imp, lc, x) => `Being payment of ${lcRef(imp, lc)} to the vendor ${lc.lcType === 'Usance' ? 'at maturity' : 'against documents (at sight)'}, ${from(x)}.`,
    lines: ({ bank, amt }) => [['Sundry Creditors (Import)', amt, 0], [bank, 0, amt]],
  },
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
    {' · '}<button type="button" className="linkbtn" title={'Open "' + jv.lines[0][0] + '" in Accounts → Ledgers'} onClick={() => { setIntent('ledger:' + jv.lines[0][0]); window.location.hash = 'accounts' }}>Ledger</button>
    {can && imp.lc.status !== 'Retired' && <button type="button" className="linkbtn" onClick={() => actions.reverseJournal(jv.no)}> Reverse</button>}</div>
  return <>
    {can && <Btn className="sm" disabled={!(amount > 0) || !!disabledWhy} title={disabledWhy || ''} onClick={() => setOpen(true)}>Post</Btn>}
    {open && <PostDrawer imp={imp} lc={lc} kind={kind} amount={amount} onBefore={onBefore} onClose={() => setOpen(false)} />}
  </>
}

const postDef = kind => POSTS[kind] || (String(kind).startsWith('amend') ? POSTS.amend : String(kind).startsWith('freight') ? POSTS.freight : null)
function PostDrawer({ imp, lc, kind, amount, onBefore, onClose }) {
  const { state: s, actions } = useStore()
  const P = postDef(kind)
  const marginJv = (s.journals || []).find(j => j.no === imp.lc.posts?.margin)
  const startBank = kind === 'release' && marginJv ? bankAccounts(s).find(b => marginJv.lines.some(l => l[0] === 'Bank — ' + b.name))?.id : bankFor(s, lc.bank)?.id
  const startDate = kind === 'loan' && lc.loanOn ? lc.loanOn : todayISO()
  const interestFor = d => lc.loanOn ? Math.round((+lc.loanAmt || 0) * (+lc.interest || 0) * Math.max(0, daysBetween(lc.loanOn, d)) / 36500) : 0
  const [o, setO] = useState({ to: 'bank' })
  // where the money can come from: margin and commission from a bank account or cash; paying the L/C or the loan also from an STDL
  const SOURCES = { margin: ['bank', 'cash'], commission: ['bank', 'cash'], ttInterest: ['bank', 'cash'], icnc: ['bank', 'cash'], nrbMargin: ['bank', 'cash'], repay: ['bank', 'cash', 'stdl'], settle: ['bank', 'cash', 'stdl'] }
  const srcKey = String(kind).startsWith('amend') || String(kind).startsWith('freight') ? 'commission' : kind
  const canSource = !!SOURCES[srcKey]
  const [src, setSrc] = useState('bank'), [stdlNo, setStdlNo] = useState('')
  const [f, setF] = useState({ date: startDate, bankId: startBank, text: '', textEdited: false, int: interestFor(startDate), intEdited: false })
  const noBank = (P.noBank && P.noBank(o)) || (canSource && src === 'cash')
  const [amtIn, setAmtIn] = useState(Math.round(amount))
  const amt = Math.round(P.editAmount ? +amtIn || 0 : amount), int = Math.round(+f.int || 0)
  const stdlBank = bankAccounts(s).find(b => b.id === f.bankId)?.bank || lc.bank || 'Bank'
  const payAcc = canSource && src === 'cash' ? 'Cash in Hand' : canSource && src === 'stdl' ? 'STDL — ' + stdlBank : bankLedger(s, f.bankId)
  const held = marginJv ? marginJv.lines[0][0] : marginLedger(imp, lc) // release goes back to the ledger the margin went into
  const suggested = P.lines({ bank: payAcc, amt, int, imp, o, lc, held }).filter(l => l[1] || l[2])
  // which ledger each line posts to: the suggested one, or one the person picks (the cloud company's ledgers)
  const [pick, setPick] = useState({}), [sure, setSure] = useState(false)
  const lines = suggested.map(([a, dr, cr]) => [pick[a] || a, dr, cr])
  const fresh = lines.map(l => newLedgerOf(s, l)).filter(Boolean)
  const fixed = a => /^(Bank|STDL) — |^Cash in Hand$|^Cash$|^Inventory$|^VAT |^Sundry /.test(a)
  // an L/C's own ledgers (margin, commission, insurance) stay among ledgers of the same kind, so the release and the
  // purchase entry still find them
  const choicesFor = a => { const kind = (a.match(/(Margin|Bank Commission|Insurance)$/i) || [])[1]
    const all = (s.cloudLedgers || []).filter(n => !kind || n.toLowerCase().endsWith(kind.toLowerCase()))
    return [...new Set([a, ...all])] }
  const setDate = d => setF(x => ({ ...x, date: d, int: x.intEdited ? x.int : interestFor(d) }))
  const pickChoice = v => setO({ to: v })
  const auto = P.text(imp, lc, { kind, to: o.to, src: canSource ? src : 'bank', stdlNo: stdlNo.trim(), bankName: canSource && src === 'stdl' ? stdlBank : (bankAccounts(s).find(b => b.id === f.bankId)?.name || 'the bank'), int, days: lc.loanOn ? daysBetween(lc.loanOn, f.date) : 0 })
  const text = f.textEdited ? f.text : auto
  // save the L/C's figures first and wait for that, then post (both at once clashed: the journal came back "changed by…")
  const post = async () => { if (onBefore && !(await onBefore())) return; if (await actions.postJournal({ date: f.date, text, lines, importId: imp.id, kind })) onClose() }
  const ask = fresh.length ? `Create ${fresh.length === 1 ? 'the ledger' : fresh.length + ' ledgers'} and post this journal?` : 'Post this journal?'
  return <Drawer title={P.title} sub={(lc.no || imp.no) + ' · ' + (lc.bank || '')} onClose={onClose} foot={sure
    ? <><span className="tot">{ask}</span><Btn onClick={() => setSure(false)}>Back</Btn><Btn kind="primary" autoFocus onClick={post}>{fresh.length ? 'Yes, create and post' : 'Yes, post'}</Btn></>
    : <><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!lines.length} onClick={() => setSure(true)}>{fresh.length ? 'Create ledger & post journal…' : 'Post journal…'}</Btn></>}>
    {P.choice && <Field label={P.choice.label}><div className="seg" role="group" aria-label={P.choice.label}>{P.choice.options.map(([k, l]) => <button key={k} type="button" className={o.to === k ? 'on' : ''} onClick={() => pickChoice(k)}>{l}</button>)}</div></Field>}
    {canSource && <Field label="Paid from"><div className="seg" role="group" aria-label="Paid from">{[['bank', 'Bank account'], ['cash', 'Cash'], ['stdl', 'STDL (short term loan)']].filter(([k]) => SOURCES[srcKey].includes(k)).map(([k, l]) => <button key={k} type="button" className={src === k ? 'on' : ''} onClick={() => setSrc(k)}>{l}</button>)}</div></Field>}
    <div className="form2">
      <Field label="Date"><DateInput value={f.date} onChange={e => setDate(e.target.value)} aria-label="Date" /></Field>
      {!noBank && <BankSelect label={kind === 'release' ? 'Released into' : canSource && src === 'stdl' ? 'STDL from bank' : 'Paid from'} value={f.bankId} suggestBank={lc.bank || ''} onChange={v => setF(x => ({ ...x, bankId: v }))} />}
      {canSource && src === 'stdl' && <Field label="STDL no." hint={'Posts to "STDL — ' + stdlBank + '", a loan you owe the bank'}><input value={stdlNo} onChange={e => setStdlNo(e.target.value)} placeholder="Optional" aria-label="STDL number" /></Field>}
      {P.editAmount && <Field label="Amount (Rs)" hint="What the bank paid the vendor — change it if it differs"><input type="number" min="0" value={amtIn} onChange={e => setAmtIn(e.target.value)} aria-label="Payment amount" /></Field>}
      {P.interest && <Field label="Interest (Rs)" hint={`Worked out: ${rs(interestFor(f.date))} for ${lc.loanOn ? daysBetween(lc.loanOn, f.date) : 0} days at ${lc.interest || 0}% — change it to what the bank actually charged`}>
        <input type="number" min="0" value={f.int} onChange={e => setF({ ...f, int: e.target.value, intEdited: true })} aria-label="Interest amount" /></Field>}
    </div>
    <Field label="Narration" hint={f.textEdited ? <button type="button" className="linkbtn" onClick={() => setF({ ...f, textEdited: false })}>Use the suggested narration</button> : 'Filled in from the figures — edit if needed'}>
      <textarea rows="2" value={text} onChange={e => setF({ ...f, text: e.target.value, textEdited: true })} aria-label="Narration" /></Field>
    <table className="tbl mini jvprev"><thead><tr><th>Account</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
      <tbody>{suggested.map(([a0, dr, cr], i) => { const a = lines[i][0], nw = newLedgerOf(s, lines[i]); return <tr key={a0}>
        <td className={cr ? 'indent' : ''}>{cr ? 'To ' : ''}{s.cloudLedgers && !fixed(a0)
          ? <select value={a} aria-label={'Ledger for ' + a0} onChange={e => { setSure(false); setPick(x => ({ ...x, [a0]: e.target.value })) }}>
              {choicesFor(a0).map(n => <option key={n} value={n}>{n === a0 && newLedgerOf(s, [n, dr]) ? n + ' (new)' : n}</option>)}</select>
          : a}
          {nw && <small className="newled"> new ledger · {nw.group}</small>}</td>
        <td className="r">{dr ? rs(dr) : ''}</td><td className="r">{cr ? rs(cr) : ''}</td></tr> })}</tbody>
      <tfoot><tr><td colSpan="3" className="narr"><i>({text})</i></td></tr></tfoot></table>
    {fresh.length > 0 && <p className="notice small">Posting creates {fresh.length === 1 ? 'a new ledger' : fresh.length + ' new ledgers'}: {fresh.map(x => <span key={x.name}><b>{x.name}</b> under {x.group}; </span>)}pick an existing ledger above instead if it should go there.</p>}
  </Drawer>
}

// 3 · L/C Open (or TT/RTGS)
function StepLC({ imp, next, onDraft }) {
  const { state: s, actions } = useStore(), can = useCan('po')
  const [lc, setLc] = useState({ commPct: '', commAmt: '', ...imp.lc, lcType: imp.lc.lcType || (+imp.lc.usance > 0 ? 'Usance' : 'Sight'), amountInr: imp.lc.amountInr || sum(imp.lines, l => l.qty * l.inrRate) })
  const rate = imp.inrRate || s.company.inrRate, left = lc.expiry ? daysBetween(todayISO(), lc.expiry) : null
  const base = Math.round((+lc.amountInr || 0) * rate)
  const marginAmt = lc.marginAmt ?? Math.round(base * (+lc.margin || 0) / 100)
  const set = p => setLc(x => ({ ...x, ...p }))
  const setAmend = (n, p) => setLc(x => ({ ...x, amendments: (x.amendments || []).map((a, k) => k === n ? { ...a, ...p } : a) }))
  const applied = lc.status !== 'Not applied', opened = ['Opened', 'Amended', 'Retired'].includes(lc.status)
  useEffect(() => { onDraft?.({ mode: lc.mode, no: lc.no, ttRef: lc.ttRef, status: lc.status }) }, [lc.mode, lc.no, lc.ttRef, lc.status])
  useEffect(() => () => onDraft?.(null), [])
  const F = (k, label, type = 'text', hint) => <Field label={label} hint={hint}>{type === 'date' ? <DateInput value={lc[k] ?? ''} disabled={!can} onChange={e => set({ [k]: e.target.value })} aria-label={label} /> : <input type={type} value={lc[k] ?? ''} disabled={!can} onChange={e => set({ [k]: type === 'number' ? +e.target.value : e.target.value })} aria-label={label} />}</Field>
  const done = lc.mode === 'TT' ? !!imp.lc.ttPaidOn : ['Opened', 'Amended', 'Retired'].includes(imp.lc.status)
  const save = () => actions.updateImport(imp.id, { lc: { ...lc, marginAmt, lcType: lc.mode === 'LC' ? lc.lcType || 'Sight' : undefined, maturity: lc.maturity || (lc.lcType === 'Usance' && lc.tenorBase && +lc.usance > 0 ? addDays(lc.tenorBase, +lc.usance) : lc.maturity) } }, lc.mode === 'TT' ? 'TT/RTGS details saved' : 'L/C saved')
  const posted = k => !!imp.lc.posts?.[k]
  const maturityAuto = lc.lcType === 'Usance' && lc.tenorBase && +lc.usance > 0 ? addDays(lc.tenorBase, +lc.usance) : ''
  return <Card title={lc.mode === 'TT' ? '3 · TT/RTGS' : '3 · L/C Open (Letter of Credit)'} action={<Badge tone={done ? 'ok' : 'warn'}>{lc.mode === 'TT' ? (imp.lc.ttPaidOn ? 'TT/RTGS paid' : 'TT/RTGS pending') : imp.lc.status}</Badge>}>
    <div className="seg" role="group" aria-label="Payment method">{[['LC', 'Letter of Credit'], ['TT', 'TT/RTGS']].map(([k, l]) => <button key={k} className={lc.mode === k ? 'on' : ''} disabled={!can || posted('margin') || posted('commission')} onClick={() => set({ mode: k })}>{l}</button>)}</div>
    {lc.mode === 'LC' ? <>
      <div className="form2">
        <Field label="Status"><select value={lc.status} disabled={!can} onChange={e => set({ status: e.target.value })} aria-label="L/C status">{LC_STATES.filter(x => x !== 'Retired' || lc.status === 'Retired').map(x => <option key={x}>{x}</option>)}</select></Field>
        {applied && <>{F('bank', 'Opening bank')}
          {F('amountInr', 'L/C amount (₹)', 'number', '≈ ' + rs(base) + ' · proforma ' + inr(sum(imp.lines, l => l.qty * l.inrRate)))}
          {!opened && F('applied', 'Applied on', 'date')}</>}
        {opened && <>{F('no', 'L/C number')}{F('opened', 'Opened on', 'date')}
          {F('lastShipment', 'Last shipment date', 'date')}
          {F('expiry', 'Expiry', 'date', left != null ? (left >= 0 ? left + ' days left' : 'expired ' + -left + ' days ago') : '')}
          <Field label="L/C type" hint={lc.lcType === 'Usance' ? 'Bank pays the vendor after the tenor' : 'Bank pays the vendor when the documents are presented'}>
            <div className="seg" role="group" aria-label="L/C type">{['Sight', 'Usance'].map(k => <button key={k} type="button" disabled={!can} className={(lc.lcType || 'Sight') === k ? 'on' : ''} onClick={() => set({ lcType: k, ...(k === 'Sight' ? { usance: 0 } : {}) })}>{k}</button>)}</div></Field>
          {lc.lcType === 'Usance' && <>
            {F('usance', 'Tenor (days)', 'number')}
            <Field label="Tenor counted from"><select value={lc.tenorFrom || 'bl'} disabled={!can} onChange={e => set({ tenorFrom: e.target.value })} aria-label="Tenor counted from">{[['bl', 'B/L or lorry receipt date'], ['accept', 'Acceptance date'], ['invoice', 'Invoice date']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            {F('tenorBase', 'That date', 'date')}
            <Field label="Maturity (payment due)" hint={maturityAuto && lc.maturity && lc.maturity !== maturityAuto ? `Tenor gives ${fmtDate(maturityAuto)}` : maturityAuto ? 'From the date + tenor — change it if the bank says otherwise' : 'Enter the date and tenor'}>
              <DateInput value={lc.maturity || maturityAuto || ''} disabled={!can} onChange={e => set({ maturity: e.target.value })} aria-label="Maturity" /></Field>
          </>}</>}
      </div>
      {!applied && <p className="muted small">Set the status to "Applied" when you apply to the bank — then the opening bank, L/C amount and date. The L/C number comes once it is opened.</p>}
      {applied && !opened && <p className="muted small">Applied — the L/C number, dates and type come when the bank opens it (status "Opened"). Until then the order stays {imp.no}.</p>}
      {(lc.status === 'Amended' || (lc.amendments || []).length > 0) && <>
        <h4>Amendments</h4>
        <div className="amends">{(lc.amendments || []).map((a, n) => <div key={n} className="amend-row">
          <b className="amend-n">{n + 1}</b>
          <Field label="Amended on"><DateInput value={a.date || ''} disabled={!can} onChange={e => setAmend(n, { date: e.target.value })} aria-label={`Amendment ${n + 1} date`} /></Field>
          <Field label="Amendment charge (Rs)"><input type="number" min="0" value={a.charge ?? ''} disabled={!can || posted('amend' + n)} onChange={e => setAmend(n, { charge: e.target.value })} aria-label={`Amendment ${n + 1} charge`} /></Field>
          <Field label="Remarks"><input value={a.remarks || ''} disabled={!can} onChange={e => setAmend(n, { remarks: e.target.value })} placeholder="What changed — expiry extended, amount, shipment date…" aria-label={`Amendment ${n + 1} remarks`} /></Field>
          <div className="amend-post"><PostButton imp={imp} lc={lc} kind={'amend' + n} amount={+a.charge || 0} can={can} onBefore={save} disabledWhy={!lc.bank ? 'Enter the opening bank first' : ''} />
            {can && !posted('amend' + n) && <button type="button" className="linkbtn danger" onClick={() => set({ amendments: lc.amendments.filter((_, k) => k !== n) })}>Remove</button>}</div>
        </div>)}</div>
        {can && <Btn className="sm" onClick={() => set({ amendments: [...(lc.amendments || []), { date: todayISO(), charge: '', remarks: '' }] })}>+ Add amendment</Btn>}
      </>}
    </> : <div className="form2">
      <Field label="TT number" hint={posted('margin') || posted('commission') ? 'Locked: its margin and commission ledgers use this number' : 'TT / RTGS / SWIFT reference'}><input value={lc.ttRef ?? ''} disabled={!can || posted('margin') || posted('commission')} onChange={e => set({ ttRef: e.target.value })} aria-label="TT reference" /></Field>
      {F('ttName', 'Name', 'text', 'Name on the TT (remitter / beneficiary)')}
      {F('amountInr', 'TT/RTGS amount (₹)', 'number', '≈ ' + rs(base))}{F('bank', 'Remitting bank')}
      {F('ttExpiry', 'Expiry date', 'date', lc.ttExpiry ? (daysBetween(todayISO(), lc.ttExpiry) >= 0 ? daysBetween(todayISO(), lc.ttExpiry) + ' days left' : 'expired ' + -daysBetween(todayISO(), lc.ttExpiry) + ' days ago') : '')}
      {F('ttPaidOn', 'Paid on', 'date')}
    </div>}
      {(lc.mode === 'TT' || applied) && <><h4>{lc.mode === 'TT' ? 'Margin, bank commission and interest' : 'Margin and bank commission'}</h4>
      <div className="postrows">
        <div className="postrow">
          <PctAmt label="Margin held" base={base} pct={lc.margin} amt={marginAmt} disabled={!can || posted('margin')} onChange={({ pct, amt }) => set({ margin: pct, marginAmt: amt })} />
          <PostButton imp={imp} lc={lc} kind="margin" amount={+marginAmt} can={can} onBefore={save} disabledWhy={!lc.bank ? (lc.mode === 'TT' ? 'Enter the remitting bank first' : 'Enter the opening bank first') : ''} />
        </div>
        <div className="postrow">
          <PctAmt label="Bank commission" base={base} pct={lc.commPct} amt={lc.commAmt} disabled={!can || posted('commission')} onChange={({ pct, amt }) => set({ commPct: pct, commAmt: amt })} />
          <PostButton imp={imp} lc={lc} kind="commission" amount={+lc.commAmt} can={can} onBefore={save} disabledWhy={!lc.bank ? (lc.mode === 'TT' ? 'Enter the remitting bank first' : 'Enter the opening bank first') : ''} />
        </div>
        {lc.mode === 'TT' && <div className="postrow">
          <PctAmt label="Interest" base={base} pct={lc.ttIntPct} amt={lc.ttIntAmt} disabled={!can || posted('ttInterest')} onChange={({ pct, amt }) => set({ ttIntPct: pct, ttIntAmt: amt })} />
          <PostButton imp={imp} lc={lc} kind="ttInterest" amount={+lc.ttIntAmt} can={can} onBefore={save} disabledWhy={!lc.bank ? 'Enter the remitting bank first' : ''} />
        </div>}
      </div></>}

    {(lc.mode === 'TT' || applied) && <InsuranceCard imp={imp} />}
    <div className="endbar">
      {can && <Btn kind={done ? undefined : 'primary'} onClick={save}>Save</Btn>}
      {done ? <Btn kind="primary" onClick={next}>Next: tracking →</Btn> : <span className="muted small">{lc.mode === 'TT' ? 'Enter the date the TT/RTGS was paid' : 'Set status to "Opened" once the bank opens the L/C'} to move on.</span>}
    </div>
  </Card>
}

// 4 · Tracking (Transport)
// 4 · Tracking: one L/C can bring several invoices (consignments). Each has its own LR: "To pay" means we pay the
// freight (enter it and Post — it becomes the custom sheet's freight); "Paid" means the vendor paid it, so it is 0.
// More documents can be added to the checklist. Moving on to the custom sheet needs only the L/C opened, not "Cleared".
const LR_TYPES = ['To pay', 'Paid']
const blankInvoice = () => ({ no: '', date: '', value: '', transporter: '', lrNo: '', lrType: 'To pay', freight: '', vehicle: '', cartons: '', weight: '' })
export const invoicesOf = imp => imp.tracking?.invoices?.length ? imp.tracking.invoices
  : imp.tracking?.invoiceNo || imp.tracking?.lrNo ? [{ ...blankInvoice(), no: imp.tracking.invoiceNo || '', transporter: imp.tracking.transporter || '', lrNo: imp.tracking.lrNo || '', vehicle: imp.tracking.vehicle || '', cartons: imp.tracking.cartons || '', weight: imp.tracking.weight || '', lrType: 'Paid' }] : []
function StepTrack({ imp, next }) {
  const { state: s, actions, setToast } = useStore(), can = useCan('track')
  const [t, setT] = useState(() => ({ ...imp.tracking, invoices: invoicesOf(imp).length ? invoicesOf(imp) : [blankInvoice()] })), [eta, setEta] = useState(imp.eta || '')
  const [addingDoc, setAddingDoc] = useState(false), [docName, setDocName] = useState('')
  // the usual documents, any added before (kept for the next orders) and any on this order
  const docNames = [...new Set([...DOCS, ...(s.lists?.docTypes || []), ...Object.keys(t.docs || {})])]
  const addDoc = () => { const v = docName.trim(); if (!v) return
    if (docNames.some(d => d.toLowerCase() === v.toLowerCase())) { setToast({ ok: false, text: v + ' is already in the list' }); return }
    actions.addListValue('docTypes', v); set({ docs: { ...t.docs, [v]: false } }); setDocName(''); setAddingDoc(false) }
  const ev = t.events
  const set = p => setT(x => ({ ...x, ...p }))
  // entering an invoice's transport details means the goods have left: "Dispatched" today if it has no date yet
  const setInv = (n, p) => setT(x => { const invoices = x.invoices.map((v, k) => k === n ? { ...v, ...p, ...(p.lrType === 'Paid' ? { freight: '' } : {}) } : v)
    const moved = ['transporter', 'lrNo', 'vehicle'].some(k => k in p && String(p[k] || '').trim())
    return { ...x, invoices, events: !x.events.dispatched && moved ? { ...x.events, dispatched: todayISO() } : x.events } })
  const at = TRACK.filter(([k]) => ev[k]).length, last = TRACK.slice().reverse().find(([k]) => ev[k])
  const nextKey = TRACK[at]?.[0], waiting = last && nextKey ? daysBetween(ev[last[0]], todayISO()) : 0, stuck = nextKey && last && waiting > (USUAL[nextKey] || 5)
  const clean = () => ({ ...t, invoiceNo: t.invoices.map(v => v.no).filter(Boolean).join(', '), ppNo: undefined })
  const save = () => actions.updateImport(imp.id, { tracking: clean(), eta }, ev.cleared && !imp.tracking.events.cleared ? `${imp.no} cleared from customs` : 'Tracking saved')
  const total = sum(t.invoices, v => +v.value || 0), lcAmt = +imp.lc.amountInr || sum(imp.lines, l => l.qty * l.inrRate), tol = +(imp.pi?.tolerance ?? 10)
  const over = lcAmt && total > lcAmt * (1 + tol / 100) + 0.5
  const lcForPost = { ...imp.lc, _inv: t.invoices }
  return <Card title="4 · Tracking (Transport)" action={stuck ? <Badge tone="alert">Stuck {waiting} days at "{last[1]}"</Badge> : <Badge tone={ev.cleared ? 'ok' : 'info'}>{last?.[1] || 'Not dispatched'}</Badge>}>
    <div className="row between wrap"><h4>Invoices <small className="muted">{t.invoices.length} in this {imp.lc.mode === 'TT' ? 'TT' : 'L/C'} · {inr(total)} of {inr(lcAmt)}</small></h4>
      {can && <Btn className="sm" onClick={() => set({ invoices: [...t.invoices, blankInvoice()] })}>+ Add invoice</Btn>}</div>
    {over && <div className="alertbox" role="alert"><b>Invoices are more than the L/C allows</b><ul><li>{inr(total)} against {inr(lcAmt)} + {tol}% tolerance — check the invoice values or amend the L/C.</li></ul></div>}
    <div className="invoices">{t.invoices.map((v, n) => { const lock = !can || !!imp.lc.posts?.['freight' + n]
      return <div key={n} className="inv-card">
        <div className="inv-head"><b>Invoice {n + 1}</b>{v.no && <span className="muted"> · {v.no}</span>}{can && t.invoices.length > 1 && !imp.lc.posts?.['freight' + n] && <button type="button" className="linkbtn danger" onClick={() => set({ invoices: t.invoices.filter((_, k) => k !== n) })}>Remove</button>}</div>
        <div className="form3">
          <Field label="Invoice no."><input value={v.no} disabled={!can} onChange={e => setInv(n, { no: e.target.value })} aria-label={`Invoice ${n + 1} no`} /></Field>
          <Field label="Invoice date"><DateInput value={v.date} disabled={!can} onChange={e => setInv(n, { date: e.target.value })} aria-label={`Invoice ${n + 1} date`} /></Field>
          <Field label="Invoice value (₹)" hint={+v.value ? '≈ ' + rs(+v.value * (imp.inrRate || s.company.inrRate)) : ''}><input type="number" min="0" step="0.01" value={v.value} disabled={!can} onChange={e => setInv(n, { value: e.target.value })} aria-label={`Invoice ${n + 1} value`} /></Field>
          <Field label="Transporter"><input value={v.transporter} disabled={!can} onChange={e => setInv(n, { transporter: e.target.value })} aria-label={`Invoice ${n + 1} transporter`} /></Field>
          <Field label="LR / bilty no."><input value={v.lrNo} disabled={!can} onChange={e => setInv(n, { lrNo: e.target.value })} aria-label={`Invoice ${n + 1} LR no`} /></Field>
          <Field label="LR type" hint={v.lrType === 'Paid' ? 'Vendor paid the freight — nothing to post' : 'We pay the freight — enter it and Post'}>
            <div className="seg" role="group" aria-label={`Invoice ${n + 1} LR type`}>{LR_TYPES.map(k => <button key={k} type="button" disabled={lock} className={v.lrType === k ? 'on' : ''} onClick={() => setInv(n, { lrType: k })}>{k}</button>)}</div></Field>
          <Field label="Vehicle no."><input value={v.vehicle} disabled={!can} onChange={e => setInv(n, { vehicle: e.target.value })} aria-label={`Invoice ${n + 1} vehicle`} /></Field>
          <Field label="Cartons"><input value={v.cartons} disabled={!can} onChange={e => setInv(n, { cartons: e.target.value })} aria-label={`Invoice ${n + 1} cartons`} /></Field>
          <Field label="Gross weight (kg)"><input value={v.weight} disabled={!can} onChange={e => setInv(n, { weight: e.target.value })} aria-label={`Invoice ${n + 1} weight`} /></Field>
        </div>
        {v.lrType === 'To pay' && <div className="postrow inv-freight">
          <Field label="Freight (Rs)" hint="Goes into the custom sheet as freight"><input type="number" min="0" value={v.freight} disabled={lock} onChange={e => setInv(n, { freight: e.target.value })} aria-label={`Invoice ${n + 1} freight`} /></Field>
          <PostButton imp={imp} lc={lcForPost} kind={'freight' + n} amount={+v.freight || 0} can={can} onBefore={save} disabledWhy={!v.lrNo ? 'Enter the LR no. first' : ''} />
        </div>}
      </div> })}</div>
    <div className="form3"><Field label="ETA"><DateInput value={eta} disabled={!can} onChange={e => setEta(e.target.value)} aria-label="ETA" /></Field></div>
    <h4>Milestones</h4>
    <ol className="track">{TRACK.map(([k, label], n) => {
      const prev = n ? ev[TRACK[n - 1][0]] : imp.lc.opened || imp.pi.date, days = ev[k] && prev ? daysBetween(prev, ev[k]) : null
      return <li key={k} className={ev[k] ? 'done' : k === nextKey ? 'now' : ''}>
        <span className="dot" /><b>{label}</b>
        <DateInput value={ev[k] || ''} disabled={!can || (n > 0 && !ev[TRACK[n - 1][0]])} onChange={e => set({ events: { ...ev, [k]: e.target.value } })} aria-label={label + ' date'} />
        {can && !ev[k] && (n === 0 || ev[TRACK[n - 1][0]]) && <button className="linkbtn" onClick={() => set({ events: { ...ev, [k]: todayISO() } })}>Today</button>}
        {days != null && <small className={days > (USUAL[k] || 99) ? 'red' : 'muted'}>{days} day{days === 1 ? '' : 's'}{USUAL[k] ? ` (usual ${USUAL[k]})` : ''}</small>}
      </li>
    })}</ol>
    <h4>Documents</h4>
    <div className="doclist">{docNames.map(d => <label key={d} className="tog"><input type="checkbox" checked={!!t.docs[d]} disabled={!can} onChange={e => set({ docs: { ...t.docs, [d]: e.target.checked } })} />{d}</label>)}</div>
    {can && (addingDoc
      ? <div className="add-doc"><input autoFocus value={docName} onChange={e => setDocName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addDoc(); if (e.key === 'Escape') setAddingDoc(false) }} placeholder="e.g. Test certificate, Phytosanitary certificate" aria-label="New document name" />
          <Btn kind="primary" className="sm" onClick={addDoc}>Add</Btn><Btn className="sm" onClick={() => { setAddingDoc(false); setDocName('') }}>Cancel</Btn></div>
      : <Btn className="sm" onClick={() => setAddingDoc(true)}>+ Add document</Btn>)}
    <div className="endbar">
      {can && <Btn onClick={save}>Save tracking</Btn>}
      <Btn kind="primary" onClick={() => { if (!can || save()) next() }}>Next: custom sheet →</Btn>
    </div>
  </Card>
}

// 5 · Custom sheet: invoice entry (what the vendor billed), pragyapan entry (what customs charged per part),
// then the landing cost calculation (other clearing costs spread over the parts)
const CUSTOMS_OFFICES = ['Kakarbhitta', 'Biratnagar', 'Birgunj', 'Bhairahawa', 'Rasuwa', 'Tatopani', 'Mechi (Pashupatinagar)', 'Other']
const EXCISE = 'Excise duty'
const r0 = n => Math.round(+n || 0)
// one part's customs figures: duty and VAT follow the typed % unless an amount was typed
function ppRow(l, npr, vatRate) {
  const ass = l.ass === '' || l.ass == null ? npr : +l.ass
  const duty = l.dutyBy === 'amt' ? +l.duty || 0 : r0(ass * (+l.dutyPct || 0) / 100)
  const excise = +l.excise || 0
  const vat = l.vatBy === 'amt' ? +l.vat || 0 : r0((ass + duty + excise) * vatRate)
  return { ass, duty, excise, vat, total: duty + excise + vat }
}
function StepCost({ imp, next }) {
  const { state: s, actions } = useStore(), can = useCan('po')
  const locked = imp.costLocked || !can, I = itemMap(s), VR = s.company.vat
  const DROP = /^(agent|freight|transport|clearing agent|office agent|pragyapan)/i
  const [rate, setRate] = useState(imp.inrRate || s.company.inrRate), [basis, setBasis] = useState(imp.costBasis === 'qty' ? 'qty' : 'value')
  const [pp, setPp] = useState(() => ({ no: '', date: '', office: 'Kakarbhitta', ...(imp.pp || {}) }))
  // older orders kept duty and VAT as one total: share them out by value once, so nothing is lost
  const [lines, setLines] = useState(() => {
    const ls = imp.lines.map(({ hs, ...l }, k) => ({ key: 'r' + k, hsn: l.hsn ?? hs ?? '', ...l }))
    if (ls.some(l => l.duty != null || l.dutyPct != null || l.vat != null)) return ls
    const dutyE = imp.expenses.find(e => e.name === CUSTOMS_DUTY), vatE = imp.expenses.find(e => e.name === CUSTOMS_VAT)
    const tot = sum(ls, l => l.qty * l.inrRate) || 1
    return ls.map(l => ({ ...l, ...(+dutyE?.amt ? { duty: r0(dutyE.amt * l.qty * l.inrRate / tot), dutyBy: 'amt' } : {}), ...(+vatE?.amt ? { vat: r0(vatE.amt * l.qty * l.inrRate / tot), vatBy: 'amt' } : {}) }))
  })
  // the standard cost heads always show (older orders get the missing ones, at 0); "+ Add cost" for anything else
  const [exp, setExp] = useState(() => { const kept = imp.expenses.filter(e => ![CUSTOMS_DUTY, CUSTOMS_VAT, EXCISE].includes(e.name) && !(DROP.test(e.name) && !(+e.amt) && !COST_HEADS.includes(e.name))).map(({ only, basis, ...e }) => e)
    return imp.costLocked ? kept : [...kept, ...COST_HEADS.filter(h => !kept.some(e => e.name === h)).map(name => ({ name, amt: 0, vat: false }))] })
  const [add, setAdd] = useState({ itemId: '', qty: '', rate: '', amt: '' }), [msg, setMsg] = useState(''), [menu, setMenu] = useState(false)
  const R = +rate || 0
  const rows = lines.map(l => { const npr = r0(l.qty * l.inrRate * R); return { l, it: I[l.itemId], npr, c: ppRow(l, npr, VR) } })
  const T = { npr: sum(rows, r => r.npr), ass: sum(rows, r => r.c.ass), duty: sum(rows, r => r.c.duty), excise: sum(rows, r => r.c.excise), vat: sum(rows, r => r.c.vat) }
  // what goes to the books: duty and excise land on their own part, customs VAT is input VAT, other costs are spread
  const only = k => Object.fromEntries(rows.map(r => [r.l.itemId, r.c[k]]))
  const effExp = [
    { name: CUSTOMS_VAT, amt: T.vat, vat: true },
    { name: CUSTOMS_DUTY, amt: T.duty, basis: 'only', only: only('duty'), vat: false },
    ...(T.excise ? [{ name: EXCISE, amt: T.excise, basis: 'only', only: only('excise'), vat: false }] : []),
    ...exp.map(e => isInputVat(e) ? e : { ...e, basis }),
  ]
  const cleanLines = lines.map(({ key, ...l }) => l)
  const cur = { ...imp, expenses: effExp, inrRate: R, costBasis: basis, lines: cleanLines, pp }
  const L = landed(s, cur), Lr = Object.fromEntries(L.rows.map(r => [r.itemId, r]))
  const lcComm = name => (['L/C commission', 'TT commission'].includes(name) && imp.lc.posts?.commission) || (name === INSURANCE_COST && imp.lc.posts?.insurance) || (name === 'Freight charge' && Object.keys(imp.lc.posts || {}).some(k => k.startsWith('freight'))) || (name === 'L/C amendment charges' && Object.keys(imp.lc.posts || {}).some(k => k.startsWith('amend')))
  const setLine = (key, p) => setLines(x => x.map(l => l.key === key ? { ...l, ...p } : l))
  const setAddF = p => setAdd(a => { const x = { ...a, ...p }
    if ('qty' in p || 'rate' in p) x.amt = x.qty !== '' && x.rate !== '' ? String(+(+x.qty * +x.rate).toFixed(2)) : x.amt
    if ('amt' in p && +x.qty > 0 && x.amt !== '') x.rate = String(+(+x.amt / +x.qty).toFixed(4))
    return x })
  const addRow = () => {
    if (!add.itemId) return setMsg('Choose the part no')
    if (!(+add.qty > 0)) return setMsg('Enter the quantity')
    if (add.rate === '' || +add.rate < 0) return setMsg('Enter the rate or the amount')
    setLines(x => [...x, { key: 'n' + Date.now(), itemId: add.itemId, qty: +add.qty, inrRate: +add.rate, hsn: '' }]); setAdd({ itemId: '', qty: '', rate: '', amt: '' }); setMsg('')
  }
  // + New item from the custom sheet: stored in the item master for good, and added to these invoice rows
  const [newItem, setNewItem] = useState(false)
  const saveNewItem = ([r]) => {
    if (!actions.storeItem(r)) return
    setNewItem(false)
    const code = String(r.code).trim().toLowerCase()
    setTimeout(() => setPendingCode(code), 0)
  }
  const [pendingCode, setPendingCode] = useState('')
  useEffect(() => { if (!pendingCode) return; const it = s.items.find(i => i.code.toLowerCase() === pendingCode); if (!it) return
    const row = newItemRow.current || {}
    if (+row.qty > 0 && !lines.some(l => l.itemId === it.id)) setLines(x => [...x, { key: 'n' + Date.now(), itemId: it.id, qty: +row.qty, inrRate: +row.inr || it.inr || 0, hsn: row.hsn || it.hsn || '' }])
    else setAddF({ itemId: it.id, ...(it.inr ? { rate: String(it.inr) } : {}) })
    setPendingCode(''); newItemRow.current = null }, [pendingCode, s.items]) // eslint-disable-line react-hooks/exhaustive-deps
  const newItemRow = useRef(null)
  const delRow = key => { if (lines.length === 1) return setMsg('An order needs at least one part'); setLines(x => x.filter(l => l.key !== key)); setMsg('') }
  const printOut = costOnly => { const w = window.open('', '_blank'); if (!w) return setMsg('Printing opens a new window, which this preview blocks. Allow pop-ups, or print from the hosted app.'); w.document.write(landingPrintHtml(s, cur, costOnly)); w.document.close() }
  const save = lock => {
    if (lines.some(l => !(+l.qty > 0))) return setMsg('Every invoice row needs a quantity')
    if (exp.some(e => !String(e.name || '').trim())) return setMsg('Give every cost a name, or remove the empty one')
    const names = effExp.map(e => String(e.name).trim().toLowerCase()); if (names.some((n, i) => names.indexOf(n) !== i)) return setMsg('Two costs have the same name')
    if (lock && (!pp.no.trim() || !pp.date)) return setMsg('Enter the pragyapan number and date before locking')
    setMsg('')
    if (actions.updateImport(imp.id, { expenses: effExp, inrRate: R, costBasis: basis, lines: cleanLines, pp, ...(lock ? { costLocked: true } : {}) }, lock ? 'Custom sheet locked' : 'Custom sheet saved') && lock) next()
  }
  const num = (v, on, label, extra = {}) => locked ? <span>{rs(v)}</span> : <input className="qtyin" type="number" min="0" value={v} onChange={e => on(e.target.value)} aria-label={label} {...extra} />

  return <Card title="5 · Custom sheet" action={<div className="row">
      <div className="dd-wrap"><Btn className="sm" onClick={() => setMenu(m => !m)}>Export ▾</Btn>
        {menu && <ul className="ddmenu" onMouseLeave={() => setMenu(false)}>
          <li><button type="button" onClick={() => { setMenu(false); costSheetPdf(s, cur) }}>Cost sheet — PDF</button></li>
          <li><button type="button" onClick={() => { setMenu(false); costSheetExcel(s, cur) }}>Cost sheet — Excel</button></li>
          <li><button type="button" onClick={() => { setMenu(false); exportLandingExcel(s, cur, false) }}>Full sheet — Excel</button></li>
          <li><button type="button" onClick={() => { setMenu(false); exportLandingExcel(s, cur, true) }}>Costs only — Excel</button></li>
          <li><button type="button" onClick={() => { setMenu(false); printOut(false) }}>Full sheet — print / PDF</button></li>
          <li><button type="button" onClick={() => { setMenu(false); printOut(true) }}>Costs only — print / PDF</button></li>
        </ul>}</div>
      {imp.costLocked ? <Badge tone="ok">Locked</Badge> : <Badge tone="warn">Open</Badge>}</div>}>

    <h4>1 · Invoice entry</h4>
    <div className="form3"><Field label="Exchange rate (₹1 = Rs)"><input type="number" step="0.0001" value={rate} disabled={locked} onChange={e => setRate(e.target.value)} aria-label="Exchange rate" /></Field></div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>SN</th><th>Part no</th><th>Description</th><th>HSN code</th><th className="r">Qty</th><th className="r">Rate (INR)</th><th className="r">Amount (INR)</th><th className="r">Amount (NPR)</th>{!locked && <th />}</tr></thead>
      <tbody>{rows.map(({ l, it, npr }, n) => <tr key={l.key}>
        <td className="muted">{n + 1}</td><td className="nowrap"><b>{it?.code}</b></td>
        <td>{locked ? l.desc || it?.name : <input value={l.desc ?? it?.name ?? ''} onChange={e => setLine(l.key, { desc: e.target.value })} aria-label={`${it?.code} description`} />}</td>
        <td>{locked ? l.hsn || '—' : <input className="qtyin" value={l.hsn || ''} onChange={e => setLine(l.key, { hsn: e.target.value })} placeholder="8708.93" aria-label={`${it?.code} HSN code`} />}</td>
        <td className="r">{locked ? l.qty : <input className="qtyin" type="number" min="1" value={l.qty} onChange={e => setLine(l.key, { qty: +e.target.value })} aria-label={`${it?.code} qty`} />}</td>
        <td className="r">{locked ? inr(l.inrRate) : <input className="qtyin" type="number" min="0" step="0.01" value={l.inrRate} onChange={e => setLine(l.key, { inrRate: +e.target.value })} aria-label={`${it?.code} rate`} />}</td>
        <td className="r">{inr(l.qty * l.inrRate)}</td><td className="r">{rs(npr)}</td>
        {!locked && <td><button type="button" className="x" aria-label={'Remove ' + it?.code} onClick={() => delRow(l.key)}>×</button></td>}</tr>)}</tbody>
      <tfoot><tr className="big"><td /><td>Total</td><td /><td /><td className="r">{sum(lines, l => +l.qty)}</td><td /><td className="r">{inr(sum(lines, l => l.qty * l.inrRate))}</td><td className="r">{rs(T.npr)}</td>{!locked && <td />}</tr></tfoot>
    </table></div>
    {!locked && <div className="addpart">
      <Field label="Part no">{add.itemId ? <div className="picked"><b>{I[add.itemId]?.code}</b> {I[add.itemId]?.name}<button type="button" className="linkbtn" onClick={() => setAddF({ itemId: '' })}>change</button></div>
        : <ItemPicker label="Part name" exclude={lines.map(l => l.itemId)} onNew={code => setNewItem(code || true)} onPick={it => setAddF({ itemId: it.id, ...(add.rate === '' && it?.inr ? { rate: String(it.inr) } : {}) })} />}</Field>
      <Field label="Qty"><input type="number" min="1" value={add.qty} onChange={e => setAddF({ qty: e.target.value })} aria-label="Part qty" /></Field>
      <Field label="Rate (INR)"><input type="number" min="0" step="0.01" value={add.rate} onChange={e => setAddF({ rate: e.target.value })} aria-label="Part rate" /></Field>
      <Field label="Amount (INR)"><input type="number" min="0" step="0.01" value={add.amt} onChange={e => setAddF({ amt: e.target.value })} aria-label="Part amount" /></Field>
      <Btn className="sm" onClick={addRow}>+ Add row</Btn>
    </div>}

    {newItem && <ItemMaster initialCode={typeof newItem === 'string' ? newItem : ''} vendor={s.partners.find(p => p.id === imp.supplierId)} onClose={() => setNewItem(false)}
      onSave={rows => { newItemRow.current = rows[0]; saveNewItem(rows) }} />}
    <h4>2 · Pragyapan entry</h4>
    <div className="form3">
      <Field label="Pragyapan no."><input value={pp.no} disabled={locked} onChange={e => setPp({ ...pp, no: e.target.value })} placeholder="e.g. 3456" aria-label="Pragyapan number" /></Field>
      <Field label="Pragyapan date"><DateInput value={pp.date} disabled={locked} onChange={e => setPp({ ...pp, date: e.target.value })} aria-label="Pragyapan date" /></Field>
      <Field label="Customs office"><select value={pp.office} disabled={locked} onChange={e => setPp({ ...pp, office: e.target.value })} aria-label="Customs office">{CUSTOMS_OFFICES.map(o => <option key={o}>{o}</option>)}</select></Field>
    </div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Part no</th><th className="r">Assessable value</th><th className="r">Duty %</th><th className="r">Customs duty</th><th className="r">Excise</th><th className="r">VAT {Math.round(VR * 100)}%</th><th className="r">Total customs</th></tr></thead>
      <tbody>{rows.map(({ l, it, npr, c }) => <tr key={l.key}>
        <td><b>{it?.code}</b></td>
        <td className="r">{num(l.ass ?? '', v => setLine(l.key, { ass: v === '' ? '' : +v }), `${it?.code} assessable value`, { placeholder: String(npr) })}</td>
        <td className="r">{locked ? (l.dutyBy === 'amt' ? (c.ass ? (c.duty / c.ass * 100).toFixed(2) : '0') : l.dutyPct || 0) + '%' : <input className="qtyin" type="number" min="0" step="0.01" value={l.dutyBy === 'amt' ? (c.ass ? +(c.duty / c.ass * 100).toFixed(2) : '') : l.dutyPct ?? ''} onChange={e => setLine(l.key, { dutyPct: e.target.value === '' ? '' : +e.target.value, dutyBy: 'pct' })} aria-label={`${it?.code} duty %`} />}</td>
        <td className="r">{num(c.duty, v => setLine(l.key, { duty: +v, dutyBy: 'amt' }), `${it?.code} customs duty`)}</td>
        <td className="r">{num(l.excise ?? 0, v => setLine(l.key, { excise: +v }), `${it?.code} excise`)}</td>
        <td className="r">{num(c.vat, v => setLine(l.key, { vat: +v, vatBy: 'amt' }), `${it?.code} VAT`)}{!locked && l.vatBy === 'amt' && <><br /><button type="button" className="linkbtn" onClick={() => setLine(l.key, { vatBy: 'pct' })}>use 13%</button></>}</td>
        <td className="r"><b>{rs(c.total)}</b></td></tr>)}</tbody>
      <tfoot><tr className="big"><td>Total</td><td className="r">{rs(T.ass)}</td><td /><td className="r">{rs(T.duty)}</td><td className="r">{rs(T.excise)}</td><td className="r">{rs(T.vat)}</td><td className="r">{rs(T.duty + T.excise + T.vat)}</td></tr></tfoot>
    </table></div>
    <p className="muted small">Assessable value starts at the invoice NPR. Duty follows the % or the amount, whichever you typed last; VAT is {Math.round(VR * 100)}% of assessable value + duty + excise unless you type the amount from the pragyapan. Duty and excise go into that part's cost; customs VAT is input VAT, claimed back.</p>

    <h4>3 · Landing cost calculation</h4>
    <div className="form3"><Field label="Spread other costs by"><select value={basis} disabled={locked} onChange={e => setBasis(e.target.value)} aria-label="Spread costs by"><option value="value">Value</option><option value="qty">Quantity</option></select></Field></div>
    <div className="exp">
      <div className="exp-row3 fixed"><input value="Import duty (customs)" disabled aria-label="Import duty" /><input value={T.duty} disabled aria-label="Import duty amount" /><span className="muted small">from the pragyapan</span><span /></div>
      <div className="exp-row3 fixed"><input value="Excise duty" disabled aria-label="Excise duty" /><input value={T.excise} disabled aria-label="Excise duty amount" /><span className="muted small">from the pragyapan</span><span /></div>
      {exp.map((e, k) => <div key={k} className="exp-row3">
        <input value={e.name} disabled={locked || lcComm(e.name)} aria-label="Cost name" placeholder="e.g. Bank charges" onChange={ev => setExp(exp.map((x, j) => j === k ? { ...x, name: ev.target.value } : x))} />
        <input type="number" min="0" value={e.amt} disabled={locked || lcComm(e.name)} aria-label={(e.name || 'Cost') + ' amount'} onChange={ev => setExp(exp.map((x, j) => j === k ? { ...x, amt: +ev.target.value } : x))} />
        <label className="tog"><input type="checkbox" checked={!!e.vat} disabled={locked} onChange={ev => setExp(exp.map((x, j) => j === k ? { ...x, vat: ev.target.checked } : x))} />Input VAT</label>
        {lcComm(e.name) ? <span className="muted small nowrap">{e.name === 'Freight charge' ? 'from tracking' : 'from step 3 (L/C)'}</span> : !locked ? <button type="button" className="x" aria-label={'Remove ' + (e.name || 'cost')} onClick={() => setExp(exp.filter((_, j) => j !== k))}>×</button> : <span />}
      </div>)}
      {!locked && <Btn className="sm" onClick={() => setExp([...exp, { name: '', amt: 0, vat: false }])}>+ Add cost</Btn>}
      <span className="muted small">Costs at 0 are left off the books.</span>
    </div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Part no</th><th className="r">Qty</th><th className="r">Amount (NPR)</th><th className="r">Duty + excise</th><th className="r">Other costs</th><th className="r">Landed total</th><th className="r">Landed / pc</th><th className="r">Selling</th><th className="r">Margin</th></tr></thead>
      <tbody>{rows.map(({ l, it, c }) => { const r = Lr[l.itemId]; if (!r) return null; const m = it?.price ? (it.price - r.unit) / it.price * 100 : 0
        return <tr key={l.key}><td><b>{it?.code}</b><br /><small className="muted">{l.desc || it?.name}</small></td><td className="r">{r.qty}</td><td className="r">{rs(r.value)}</td><td className="r">{rs(c.duty + c.excise)}</td><td className="r">{rs(r.share - c.duty - c.excise)}</td>
          <td className="r">{rs(r.total)}</td><td className="r"><b>{rs2(r.unit)}</b></td><td className="r">{rs(it?.price)}</td><td className={'r ' + (m < 15 ? 'red' : '')}>{m.toFixed(1)}%</td></tr> })}</tbody>
      <tfoot><tr className="big"><td>Total</td><td className="r">{sum(L.rows, r => r.qty)}</td><td className="r">{rs(L.goods)}</td><td className="r">{rs(T.duty + T.excise)}</td><td className="r">{rs(L.capitalised - T.duty - T.excise)}</td><td className="r">{rs(L.total)}</td><td colSpan="3" /></tr></tfoot>
    </table></div>
    {msg && <p className="warn">{msg}</p>}
    <div className="totals"><span>Goods {rs(L.goods)}</span><span>Duty + excise {rs(T.duty + T.excise)}</span><span>Other costs {rs(L.capitalised - T.duty - T.excise)}</span><span>Input VAT {rs(L.vatPaid)}</span><span><b>Landed {rs(L.total)}</b></span></div>
    <div className="endbar">
      {!imp.costLocked && can && <><Btn onClick={() => save(false)}>Save</Btn><Btn kind="primary" onClick={() => save(true)}>Lock custom sheet</Btn></>}
      {imp.costLocked && imp.stage !== 'Received' && can && <Btn onClick={() => actions.updateImport(imp.id, { costLocked: false }, 'Custom sheet unlocked')}>Unlock</Btn>}
      {imp.costLocked && <Btn kind="primary" onClick={next}>Next: purchase entry →</Btn>}
    </div>
  </Card>
}

// 6 · Purchase entry (GRN + vendor bill)
function StepEntry({ imp, next, title = '6 · Purchase entry', nextLabel = 'Next: L/C closed →', qtyLabel = 'Proforma qty' }) {
  const { state: s, actions } = useStore(), can = useCan('entry'), { post, modal } = usePost()
  const L = landed(s, imp), I = itemMap(s), posted = imp.stage === 'Received'
  const [e, setE] = useState(imp.entry || { billNo: invoicesOf(imp).map(v => v.no).filter(Boolean).join(', ') || imp.tracking.invoiceNo || '', date: todayISO(), godown: imp.godown, received: {} })
  const got = id => +(e.received[id] || 0), typed = id => e.received[id] != null && e.received[id] !== ''
  const left = posted ? [] : L.rows.filter(r => !typed(r.itemId))
  const shortQty = sum(L.rows, r => posted || (e.received[r.itemId] != null && e.received[r.itemId] !== '') ? Math.max(0, r.qty - +(e.received[r.itemId] || 0)) : 0)
  return <Card title={title} action={posted ? <Badge tone="ok">Posted {fmtDate(imp.entry.date)}</Badge> : <Badge tone="warn">Not posted</Badge>}>
    <div className="form2">
      <Field label="Vendor bill / invoice no."><input value={e.billNo} disabled={posted || !can} onChange={x => setE({ ...e, billNo: x.target.value })} /></Field>
      <Field label="Received on"><DateInput value={e.date} disabled={posted || !can} onChange={x => setE({ ...e, date: x.target.value })} /></Field>
      <Field label="Into godown"><GodownSelect value={e.godown} disabled={posted || !can} onChange={v => setE({ ...e, godown: v })} /></Field>
    </div>
    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part</th><th className="r">{qtyLabel}</th><th className="r">Received</th><th className="r">Short</th><th className="r">Landed / pc</th><th className="r">Stock value</th></tr></thead>
      <tbody>{L.rows.map(r => { const sh = typed(r.itemId) || posted ? Math.max(0, r.qty - got(r.itemId)) : 0; return <tr key={r.itemId}>
        <td><b>{I[r.itemId]?.code}</b><br /><small className="muted">{I[r.itemId]?.name}</small></td><td className="r">{r.qty}</td>
        <td className="r">{posted || !can ? got(r.itemId) : <input type="number" min="0" max={r.qty} value={e.received[r.itemId] ?? ''} placeholder="Enter" onChange={x => setE({ ...e, received: { ...e.received, [r.itemId]: x.target.value === '' ? '' : Math.min(r.qty, Math.max(0, +x.target.value)) } })} aria-label={I[r.itemId]?.code + ' received'} />}</td>
        <td className={'r ' + (sh ? 'red' : '')}>{sh || '—'}</td><td className="r">{rs2(r.unit)}</td><td className="r">{rs(got(r.itemId) * r.unit)}</td></tr> })}</tbody>
      <tfoot><tr className="big"><td>Total</td><td className="r">{sum(L.rows, r => r.qty)}</td><td className="r">{sum(L.rows, r => got(r.itemId))}</td><td className="r">{shortQty || '—'}</td><td /><td className="r">{rs(sum(L.rows, r => got(r.itemId) * r.unit))}</td></tr></tfoot>
    </table></div>
    {shortQty > 0 && (isLocal(imp) ? <p className="warn">{shortQty} pcs didn't come. The vendor is owed only for what came (the bill should say the same); the rest of the order stays unfilled.</p>
      : <p className="warn">{shortQty} pcs short. After posting, raise a "Short received" claim in step 8 so the vendor's bill is reduced.</p>)}
    {posted && <p className="info">Posted: stock added to {godownName(s, imp.entry.godown)}, average costs updated, vendor owed {rs(isLocal(imp) ? localBilled(s, imp) + L.vatPaid : L.goods)}{imp.returns.length ? ' less returns' : ''}. Vendor balance now {rs(supplierBalance(s, imp.supplierId))}.</p>}
    <div className="endbar">
      {!posted && can && left.length > 0 && <span className="muted small">Enter what arrived for {left.length} part{left.length > 1 ? 's' : ''} (0 if none came)</span>}
      {!posted && can && <Btn kind="primary" disabled={left.length > 0} onClick={() => post('postEntry', [imp.id, e], { done: next })}>Post purchase entry</Btn>}{modal}
      {posted && <Btn kind="primary" onClick={next}>{nextLabel}</Btn>}
    </div>
  </Card>
}

// 7 · L/C closed: trust receipt / import loan, repaid and L/C retired
function StepClose({ imp, next }) {
  const { state: s, actions } = useStore(), can = useCan('po')
  const [lc, setLc] = useState({ loanOn: imp.lc.loanOn || imp.entry?.date || '', repaidOn: '', closedOn: '', ...imp.lc })
  const set = p => setLc(x => ({ ...x, ...p }))
  const closed = imp.lc.status === 'Retired'
  const F = (k, label, type = 'text', hint) => <Field label={label} hint={hint}>{type === 'date' ? <DateInput value={lc[k] ?? ''} disabled={!can || closed} onChange={e => set({ [k]: e.target.value })} aria-label={label} /> : <input type={type} value={lc[k] ?? ''} disabled={!can || closed} onChange={e => set({ [k]: type === 'number' ? +e.target.value : e.target.value })} aria-label={label} />}</Field>
  const posts = imp.lc.posts || {}
  const repaidOn = imp.lc.repaidOn
  const days = lc.loanOn ? daysBetween(lc.loanOn, repaidOn || todayISO()) : 0
  const interest = Math.round((+lc.loanAmt || 0) * (+lc.interest || 0) * Math.max(0, days) / 36500)
  const overdue = lc.loanDue && !repaidOn && lc.loanDue < todayISO()
  const marginJv = posts.margin && (s.journals || []).find(j => j.no === posts.margin)
  const repayJv = posts.repay && (s.journals || []).find(j => j.no === posts.repay)
  const held = marginJv ? marginJv.lines[0][1] : 0
  const save = () => actions.updateImport(imp.id, { lc }, 'Loan details saved')
  const lock = !can || closed || !!posts.loan
  const L = (k, label, type = 'text', hint) => <Field label={label} hint={hint}>{type === 'date' ? <DateInput value={lc[k] ?? ''} disabled={lock} onChange={e => set({ [k]: e.target.value })} aria-label={label} /> : <input type={type} value={lc[k] ?? ''} disabled={lock} onChange={e => set({ [k]: type === 'number' ? +e.target.value : e.target.value })} aria-label={label} />}</Field>
  const rate = imp.inrRate || s.company.inrRate, lcNpr = Math.round((+lc.amountInr || 0) * rate)
  const settleDefault = Math.max(0, lcNpr - (+lc.loanAmt || 0))
  if (imp.lc.mode === 'TT') return <Card title="7 · L/C closed" action={<Badge tone="ok">Paid by TT/RTGS</Badge>}>
    <p>This order was paid by TT/RTGS, so there is no L/C or import loan to close.</p>
    {held > 0 && <><h4>Margin release</h4><div className="postrow"><p>Margin held on {lcRef(imp)}: <b>{rs(held)}</b> ({marginJv.no}, {fmtDate(marginJv.date)}). Post where it went — back to your bank account or used to pay the vendor.</p>
      <PostButton imp={imp} lc={lc} kind="release" amount={held} can={can} /></div></>}
    <div className="endbar"><Btn kind="primary" onClick={next}>Purchase returns →</Btn></div>
  </Card>
  const why = !(+lc.loanAmt > 0) && !posts.settle ? 'Post the L/C payment' : lc.loanAmt > 0 && !posts.loan ? 'Post the trust receipt loan' : posts.loan && !posts.repay ? 'Post the loan repayment' : held > 0 && !posts.release ? 'Post the margin release' : ''
  const close = () => actions.updateImport(imp.id, { lc: { ...lc, status: 'Retired', closedOn: lc.closedOn || todayISO() } }, 'L/C ' + (lc.no || '') + ' closed')
  return <Card title="7 · L/C closed" action={<Badge tone={closed ? 'ok' : overdue ? 'alert' : 'warn'}>{closed ? 'Closed' : overdue ? 'Loan overdue' : 'Open'}</Badge>}>
    <h4>L/C payment</h4>
    <div className="postrow"><p>{lc.lcType === 'Usance' ? <>Usance L/C · {lc.usance || 0} days{lc.maturity ? <> · payment due <b>{fmtDate(lc.maturity)}</b>{lc.maturity < todayISO() && !posts.settle ? <span className="bad"> — past due</span> : ''}</> : ''}.</> : <>Sight L/C · paid when the documents were presented.</>} The bank paid the vendor {rs(settleDefault)}{lc.loanAmt > 0 ? ` (L/C ${rs(lcNpr)} less the ${rs(lc.loanAmt)} trust receipt loan below)` : ''}; post where that money came from: bank account, cash or an STDL.</p>
      {settleDefault > 0 ? <PostButton imp={imp} lc={lc} kind="settle" amount={settleDefault} can={can} onBefore={save} /> : <span className="muted small">The loan covers the whole L/C.</span>}</div>
    <h4>IC/NC exchange and NRB custom margin</h4>
    <div className="postrows">
      {[['icnc', 'IC/NC exchange amount', 'Indian / Nepali currency exchange amount the bank charged on settling the L/C'], ['nrbMargin', 'NRB custom margin', 'NRB custom margin taken on the L/C']].map(([k, label, hint]) =>
        <div key={k} className="postrow">
          <Field label={label + ' (Rs)'} hint={hint}><input type="number" min="0" step="0.01" value={lc[k + 'Amt'] ?? ''} disabled={!can || !!posts[k]} onChange={e => setLc(x => ({ ...x, [k + 'Amt']: e.target.value }))} aria-label={label} /></Field>
          <PostButton imp={imp} lc={lc} kind={k} amount={+lc[k + 'Amt'] || 0} can={can} onBefore={save} disabledWhy={!lc.bank ? 'Enter the opening bank first (step 3)' : ''} />
        </div>)}
    </div>
    <h4>Trust receipt / import loan</h4>
    <div className="form2">
      {L('loanNo', 'Loan no.')}{L('loanAmt', 'Loan amount (Rs)', 'number')}
      <Field label="Interest % a year" hint={lc.loanAmt ? '≈ ' + rs(lc.loanAmt * lc.interest / 1200) + ' a month' : ''}><input type="number" step="0.01" value={lc.interest ?? ''} disabled={!can || closed || !!posts.repay} onChange={e => set({ interest: +e.target.value })} aria-label="Interest % a year" /></Field>
      {L('loanOn', 'Loan taken on', 'date')}
      <Field label="Loan due" hint={overdue ? 'Past due — penal interest may apply' : ''}><DateInput value={lc.loanDue ?? ''} disabled={!can || closed || !!posts.repay} onChange={e => set({ loanDue: e.target.value })} aria-label="Loan due" /></Field>
      <Field label="Loan repaid on" hint="Filled in by the repayment post"><DateInput value={repaidOn || ''} disabled aria-label="Loan repaid on" /></Field>
    </div>
    {lc.loanAmt > 0 && lc.loanOn && <p className={overdue ? 'warn' : 'info'}>Interest {repaidOn ? 'paid' : 'so far'}: <b>{rs(repayJv ? repayJv.lines.find(l => l[0] === 'Interest on Import Loan')?.[1] || 0 : interest)}</b> {repayJv ? '(as posted)' : `for ${days} days at ${lc.interest || 0}%`}.</p>}
    {lc.loanAmt > 0 && <div className="postrows">
      <div className="postrow"><p><b>Loan drawn</b> — bank paid the vendor {rs(lc.loanAmt)}{lc.loanOn ? ' on ' + fmtDate(lc.loanOn) : ''}.</p>
        <PostButton imp={imp} lc={lc} kind="loan" amount={+lc.loanAmt} can={can} onBefore={save} disabledWhy={!lc.loanOn ? 'Enter the date the loan was taken' : posts.repay ? 'Reverse the repayment first' : ''} /></div>
      <div className="postrow"><p><b>Loan repaid</b> — {rs(lc.loanAmt)} plus interest, from your bank account.</p>
        {posts.loan ? <PostButton imp={imp} lc={lc} kind="repay" amount={+lc.loanAmt} can={can} onBefore={save} /> : <span className="muted small">Post the loan first</span>}</div>
    </div>}
    <h4>Margin release</h4>
    {held > 0 ? <div className="postrow"><p>Margin held: <b>{rs(held)}</b> ({marginJv.no}, {fmtDate(marginJv.date)}). Post where it went — back to your bank account or used to pay the vendor.</p>
      <PostButton imp={imp} lc={lc} kind="release" amount={held} can={can} />
    </div> : <p className="muted small">No margin was posted in step 3, so there is nothing to release.</p>}
    <h4>Close the L/C</h4>
    <div className="form2"><Field label="L/C closed / retired on"><DateInput value={lc.closedOn ?? ''} disabled={!can || closed} onChange={e => set({ closedOn: e.target.value })} aria-label="L/C closed on" /></Field></div>
    {closed && <p className="info">L/C closed {fmtDate(imp.lc.closedOn)}{repaidOn ? ' · loan repaid ' + fmtDate(repaidOn) : ''}.</p>}
    <div className="endbar">
      {can && !closed && <Btn onClick={save}>Save</Btn>}
      {can && !closed && (why ? <span className="muted small">{why}, then close the L/C.</span> : <Btn kind="primary" onClick={() => close() && next()}>Close L/C</Btn>)}
      {closed && <Btn kind="primary" onClick={next}>Purchase returns →</Btn>}
    </div>
  </Card>
}

// 8 · Purchase return (goods sent back: PR, stock out) / shortage claim (goods never came: CLM, no stock)
function StepReturn({ imp, title = '8 · Purchase return / shortage claim' }) {
  const { state: s, actions } = useStore(), can = useCan('ret'), { post, modal } = usePost()
  const L = landed(s, imp), I = itemMap(s), rate = L.rate
  const blank = () => ({ lines: imp.lines.map(l => ({ itemId: l.itemId, qty: 0, reason: 'None' })), note: '' })
  const [r, setR] = useState(blank)
  const done = (id, short) => sum(imp.returns.flatMap(x => x.lines).filter(x => x.itemId === id && (short ? x.reason === 'Short received' : x.reason !== 'Short received')), x => x.qty)
  const avail = l => { if (l.reason === 'None') return 0; const ord = imp.lines.find(x => x.itemId === l.itemId).qty, got = imp.entry.received[l.itemId] ?? ord; return l.reason === 'Short received' ? ord - got - done(l.itemId, true) : got - done(l.itemId, false) }
  const value = sum(r.lines, l => l.qty * imp.lines.find(x => x.itemId === l.itemId).inrRate * rate)
  const nShort = r.lines.filter(l => l.qty > 0 && l.reason === 'Short received').length, nBack = r.lines.filter(l => l.qty > 0 && l.reason !== 'Short received').length
  return <Card title={title} action={<Badge tone={imp.returns.length ? 'info' : 'mute'}>{imp.returns.length ? imp.returns.length + ' posted' : 'None'}</Badge>}>
    {imp.returns.length > 0 && <div className="scroll"><table className="tbl">
      <thead><tr><th>No.</th><th>Type</th><th>Date</th><th>Parts</th><th className="r">Value</th><th>Status</th><th></th></tr></thead>
      <tbody>{imp.returns.map(x => <tr key={x.no}><td><b>{x.no}</b></td><td>{isClaim(x) ? <Badge tone="info">Shortage claim</Badge> : <Badge tone="mute">Return</Badge>}</td><td>{fmtDate(x.date)}</td>
        <td>{x.lines.map(l => `${l.qty} × ${I[l.itemId]?.code} (${l.reason.toLowerCase()})`).join(', ')}{x.note && <><br /><small className="muted">{x.note}</small></>}</td>
        <td className="r">{rs(returnValue(s, imp, x))}</td><td><Badge tone={x.status === 'Settled' ? 'ok' : 'warn'}>{x.status}</Badge></td>
        <td>{x.status === 'Claimed' && can && <Btn className="sm" onClick={() => actions.settleReturn(imp.id, x.no)}>Mark settled</Btn>}</td></tr>)}</tbody>
    </table></div>}
    {can ? <>
      <h4>New return or claim</h4>
      <p className="muted small">Goods sent back post a <b>purchase return</b> (PR: stock goes out, a debit note). Parts marked <b>Short received</b> never came, so they post a separate <b>shortage claim</b> (CLM: no stock moves).</p>
      <div className="scroll"><table className="tbl lines">
        <thead><tr><th>Part</th><th>Reason</th><th className="r">Can return</th><th className="r">Qty</th><th className="r">Claim value</th></tr></thead>
        <tbody>{r.lines.map((l, k) => { const a = Math.max(0, avail(l)), it = I[l.itemId]; return <tr key={l.itemId}>
          <td><b>{it?.code}</b><br /><small className="muted">{it?.name} · in {imp.godown}: <span className={negCls(it?.stock[imp.godown])}>{it?.stock[imp.godown] || 0}</span></small></td>
          <td><select value={l.reason} onChange={e => setR({ ...r, lines: r.lines.map((x, j) => j === k ? { ...x, reason: e.target.value, qty: 0 } : x) })} aria-label={it?.code + ' reason'}>{RETURN_REASONS.filter(x => !(isLocal(imp) && x === 'Short received')).map(x => <option key={x}>{x}</option>)}</select></td>
          <td className="r">{a}</td>
          <td className="r"><input type="number" min="0" max={a} value={l.qty} disabled={!a} onChange={e => setR({ ...r, lines: r.lines.map((x, j) => j === k ? { ...x, qty: Math.min(a, Math.max(0, +e.target.value)) } : x) })} aria-label={it?.code + ' return quantity'} /></td>
          <td className="r">{rs(l.qty * imp.lines.find(x => x.itemId === l.itemId).inrRate * rate)}</td></tr> })}</tbody>
      </table></div>
      <Field label="Note to vendor"><input value={r.note} onChange={e => setR({ ...r, note: e.target.value })} placeholder="Photos sent on WhatsApp, LR no. of return lorry…" /></Field>
      <div className="endbar"><span className="tot">Vendor bill reduced by <b>{rs(value)}</b></span><Btn kind="primary" disabled={!value} onClick={() => post('postReturn', [imp.id, r], { done: () => setR(blank()) })}>{nShort && nBack ? 'Post return and claim' : nShort ? 'Post shortage claim' : 'Post return'}</Btn></div>{modal}
    </> : !imp.returns.length && <Empty>No returns on this purchase order.</Empty>}
  </Card>
}

// Open vendor claims tile → every purchase return / debit note, by vendor
function SupplierClaims({ onClose, onOpen }) {
  const { state: s, actions } = useStore(), can = useCan('ret')
  const [show, setShow] = useState('Claimed'), [adding, setAdding] = useState(null), [type, setType] = useState('all')
  const P = partnerMap(s), I = itemMap(s), today = todayISO()
  const every = s.imports.flatMap(imp => (imp.returns || []).map(r => ({ imp, r, claim: isClaim(r), value: returnValue(s, imp, r), days: daysBetween(r.date, r.settledOn || today), pcs: sum(r.lines, l => l.qty) })))
  const all = every.filter(x => type === 'all' || (type === 'claim') === x.claim)
  const rows = all.filter(x => show === 'all' || x.r.status === show)
  const openOf = c => every.filter(x => x.r.status === 'Claimed' && x.claim === c)
  const groups = [...new Set(rows.map(x => x.imp.supplierId))].map(id => ({ id, rs: rows.filter(x => x.imp.supplierId === id).sort((a, b) => b.days - a.days) }))
    .sort((a, b) => sum(b.rs, x => x.value) - sum(a.rs, x => x.value))
  const open = all.filter(x => x.r.status === 'Claimed'), old = open.filter(x => x.days > 30)
  const reasons = [...new Set(open.flatMap(x => x.r.lines.map(l => l.reason)))].map(k => [k, sum(open, x => sum(x.r.lines.filter(l => l.reason === k), l => l.qty * (x.imp.lines.find(y => y.itemId === l.itemId)?.inrRate || 0) * (+x.imp.inrRate || s.company.inrRate)))]).sort((a, b) => b[1] - a[1])

  const received = s.imports.filter(i => i.entry).sort((a, b) => (b.entry.date || '').localeCompare(a.entry.date || ''))
  const addImp = adding && s.imports.find(i => i.id === adding)
  return <Drawer wide title={`Vendor claims & returns · ${open.length} open`} sub={`${rs2(sum(open, x => x.value))} to recover from vendors`} onClose={onClose}>
    {can && <div className="sendto"><b>New claim</b>
      <select value={adding || ''} onChange={e => setAdding(e.target.value || null)} aria-label="Claim against purchase order">
        <option value="">Choose the purchase order…</option>
        {received.map(i => <option key={i.id} value={i.id}>{i.no} · {P[i.supplierId]?.name} · received {fmtDate(i.entry.date)}</option>)}
      </select>
      {!received.length && <span className="muted small">Claims can be raised once goods are received (step 6).</span>}
    </div>}
    {addImp && <StepReturn imp={addImp} />}
    <div className="stats">
      <div className="stat"><span className="lab">Open shortage claims</span><b>{rs(sum(openOf(true), x => x.value))}</b><small>{openOf(true).length} claims · {sum(openOf(true), x => x.pcs)} pcs never received</small></div>
      <div className="stat"><span className="lab">Open purchase returns</span><b>{rs(sum(openOf(false), x => x.value))}</b><small>{openOf(false).length} debit notes · {sum(openOf(false), x => x.pcs)} pcs sent back</small></div>
      <div className="stat"><span className="lab">Open over 30 days</span><b>{old.length}</b><small>{rs(sum(old, x => x.value))}</small></div>
      <div className="stat"><span className="lab">Settled so far</span><b>{rs(sum(all.filter(x => x.r.status === 'Settled'), x => x.value))}</b><small>{all.filter(x => x.r.status === 'Settled').length} debit notes</small></div>
    </div>
    {reasons.length > 0 && <p className="small"><b>Open by reason:</b> {reasons.map(([k, v]) => `${k} ${rs(v)}`).join(' · ')}</p>}
    <div className="chips">{[['all', 'Returns and claims'], ['claim', 'Shortage claims'], ['return', 'Purchase returns']].map(([k, l]) => <button key={k} className={type === k ? 'on' : ''} onClick={() => setType(k)}>{l}</button>)}</div>
    <div className="chips">{[['Claimed', 'Open'], ['Settled', 'Settled'], ['all', 'All']].map(([k, l]) => <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>)}</div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>No.</th><th>PO</th><th>Date</th><th>Parts returned / short</th><th className="r">Days</th><th>Status</th><th className="r">Claim value</th><th></th></tr></thead>
      {groups.map(g => <tbody key={g.id}>
        <tr className="strong"><td colSpan="6">{P[g.id]?.name || 'Vendor'} <span className="muted">· {g.rs.length}</span></td><td className="r">{rs2(sum(g.rs, x => x.value))}</td><td /></tr>
        {g.rs.map(({ imp, r, value, days, claim }) => <tr key={imp.id + r.no}>
          <td><b>{r.no}</b><br /><small className="muted">{claim ? 'Shortage claim' : 'Purchase return'}</small></td>
          <td className="nowrap"><button className="link" onClick={() => onOpen(imp.id)}>{impTitle(imp)}</button>{byLC(imp) && <small className="muted"> {imp.no}</small>}</td>
          <td className="nowrap">{fmtDate(r.date)}</td>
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
    <p className="muted small">Claim value is the vendor's price in INR × the PO's exchange rate. Days count from the debit note to today, or to settlement. Raise new claims in step 8 of the purchase order.</p>
  </Drawer>
}

const DetailShell = ({ title, sub, onClose, children, note }) => <Drawer wide title={title} sub={sub} onClose={onClose}>{children}{note && <p className="muted small">{note}</p>}</Drawer>
const dayCls = (n, warn) => 'r' + (n != null && n <= warn ? ' bad' : '')

// Open purchase orders tile → every open PO, by the step it is on
function OpenPOs({ list, onClose, onOpen }) {
  const { state: s } = useStore(), P = partnerMap(s), today = todayISO()
  const rows = list.map(i => { const L = landed(s, i), st = poStep(i); return { i, L, st, age: daysBetween(i.date, today) } })
  const groups = PO_STEPS.map((name, k) => ({ name, rs: rows.filter(r => r.st === k).sort((a, b) => b.age - a.age) })).filter(g => g.rs.length)
  const goods = sum(rows, r => r.L.goods)
  return <DetailShell title={`Open purchase orders · ${rows.length}`} sub={`${rs2(goods)} goods value · ${rs2(sum(rows, r => r.L.total))} landed so far`} onClose={onClose}
    note="Goods value is the vendor price in INR × the PO's exchange rate. Landed adds the costs entered in step 5 so far. Click a PO to open it.">
    <div className="stats">
      <div className="stat"><span className="lab">Goods value</span><b>{rs(goods)}</b><small>{rows.length} orders · {sum(rows, r => sum(r.i.lines, l => l.qty))} pcs</small></div>
      <div className="stat"><span className="lab">Paid by L/C</span><b>{rows.filter(r => r.i.lc.mode !== 'TT').length}</b><small>{rs(sum(rows.filter(r => r.i.lc.mode !== 'TT'), r => r.L.goods))}</small></div>
      <div className="stat"><span className="lab">Paid by TT/RTGS</span><b>{rows.filter(r => r.i.lc.mode === 'TT').length}</b><small>{rs(sum(rows.filter(r => r.i.lc.mode === 'TT'), r => r.L.goods))}</small></div>
    </div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>PO</th><th>Date</th><th>Vendor</th><th>Payment</th><th>Where it is</th><th className="r">Days</th><th className="r">Goods</th><th className="r">Landed so far</th></tr></thead>
      {groups.map(g => <tbody key={g.name}>
        <tr className="strong"><td colSpan="6">Step {PO_STEPS.indexOf(g.name) + 1} · {g.name} <span className="muted">· {g.rs.length}</span></td><td className="r">{rs2(sum(g.rs, r => r.L.goods))}</td><td className="r">{rs2(sum(g.rs, r => r.L.total))}</td></tr>
        {g.rs.map(({ i, L, age }) => <tr key={i.id} className="click" onClick={() => onOpen(i.id)}>
          <td><b>{impTitle(i)}</b>{byLC(i) && <small className="muted"> {i.no}</small>}{i.po?.status === 'Draft' && <> <Badge tone="mute">Draft</Badge></>}</td><td>{fmtDate(i.date)}</td><td>{P[i.supplierId]?.name}</td>
          <td>{i.lc.mode === 'TT' ? (i.lc.ttRef ? 'TT ' + i.lc.ttRef : 'TT/RTGS') : i.lc.no ? <>L/C {i.lc.no}<br /><small className="muted">{i.lc.bank}</small></> : <span className="muted">L/C not opened</span>}</td>
          <td>{i.stage}</td><td className="r">{age}</td><td className="r">{rs2(L.goods)}</td><td className="r">{rs2(L.total)}</td>
        </tr>)}
      </tbody>)}
      <tfoot><tr className="big"><td colSpan="6" className="r">Total</td><td className="r">{rs2(goods)}</td><td className="r">{rs2(sum(rows, r => r.L.total))}</td></tr></tfoot>
    </table></div>
    {!rows.length && <Empty>No open purchase orders.</Empty>}
  </DetailShell>
}

// Open L/C exposure tile → every open L/C, by bank
function LcExposure({ list, onClose, onOpen }) {
  const { state: s } = useStore(), P = partnerMap(s), today = todayISO()
  const rows = list.map(i => { const rate = +i.inrRate || s.company.inrRate, npr = i.lc.amountInr * rate, margin = i.lc.marginAmt ?? Math.round(npr * (+i.lc.margin || 0) / 100)
    return { i, rate, npr, margin, comm: +i.lc.commAmt || 0, left: i.lc.expiry ? daysBetween(today, i.lc.expiry) : null, posts: i.lc.posts || {} } })
  const banks = [...new Set(rows.map(r => r.i.lc.bank || 'Bank not set'))].map(b => ({ b, rs: rows.filter(r => (r.i.lc.bank || 'Bank not set') === b).sort((x, y) => (x.left ?? 9e9) - (y.left ?? 9e9)) }))
    .sort((a, b) => sum(b.rs, r => r.npr) - sum(a.rs, r => r.npr))
  const total = sum(rows, r => r.npr), soon = rows.filter(r => r.left != null && r.left < 30)
  return <DetailShell title={`Open L/C exposure · ${rows.length} L/Cs`} sub={`${rs(total)} (INR ${inr(sum(rows, r => r.i.lc.amountInr))})`} onClose={onClose}
    note="Exposure is the L/C amount in INR × the PO's exchange rate, for L/Cs that are opened, amended, with documents received or accepted. Margin and commission show ✓ once their journal is posted.">
    <div className="stats">
      <div className="stat"><span className="lab">Exposure</span><b>{rs(total)}</b><small>{rows.length} L/Cs · {banks.length} bank{banks.length === 1 ? '' : 's'}</small></div>
      <div className="stat"><span className="lab">Margin held</span><b>{rs(sum(rows, r => r.margin))}</b><small>{rows.filter(r => r.posts.margin).length} of {rows.length} posted</small></div>
      <div className="stat"><span className="lab">Expiring within 30 days</span><b>{soon.length}</b><small>{rs(sum(soon, r => r.npr))}</small></div>
    </div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>L/C</th><th>PO · vendor</th><th>Opened → expiry</th><th className="r">Days left</th><th className="r">INR</th><th className="r">Margin</th><th className="r">Comm.</th><th className="r">NPR</th></tr></thead>
      {banks.map(g => <tbody key={g.b}>
        <tr className="strong"><td colSpan="5">{g.b} <span className="muted">· {g.rs.length}</span></td><td className="r">{rs(sum(g.rs, r => r.margin))}</td><td className="r">{rs(sum(g.rs, r => r.comm))}</td><td className="r">{rs(sum(g.rs, r => r.npr))}</td></tr>
        {g.rs.map(({ i, npr, margin, comm, left, posts }) => <tr key={i.id} className="click" onClick={() => onOpen(i.id)}>
          <td className="nowrap"><b>{i.lc.no || '—'}</b><br /><Badge tone="info">{i.lc.status}</Badge> <small className="muted">{(i.lc.lcType || (+i.lc.usance > 0 ? 'Usance' : 'Sight')) + (+i.lc.usance > 0 ? ` ${i.lc.usance}d` : '')}</small></td><td>{i.no}<br /><small className="muted">{P[i.supplierId]?.name}</small></td>
          <td className="nowrap">{fmtDate(i.lc.opened)} → {fmtDate(i.lc.expiry)}</td><td className={dayCls(left, 29)}>{left ?? '—'}</td>
          <td className="r">{inr(i.lc.amountInr)}</td><td className="r">{rs(margin)} {posts.margin ? '✓' : ''}</td><td className="r">{comm ? rs(comm) : '—'} {posts.commission ? '✓' : ''}</td><td className="r">{rs(npr)}</td>
        </tr>)}
      </tbody>)}
      <tfoot><tr className="big"><td colSpan="5" className="r">Total</td><td className="r">{rs(sum(rows, r => r.margin))}</td><td className="r">{rs(sum(rows, r => r.comm))}</td><td className="r">{rs(total)}</td></tr></tfoot>
    </table></div>
    {!rows.length && <Empty>No open L/Cs.</Empty>}
  </DetailShell>
}

// TR / import loans tile → every loan not yet closed, with interest to date
function ImportLoans({ list, onClose, onOpen }) {
  const { state: s } = useStore(), P = partnerMap(s), today = todayISO()
  const rows = list.map(i => { const lc = i.lc, days = lc.loanOn ? Math.max(0, daysBetween(lc.loanOn, lc.repaidOn || today)) : 0
    return { i, lc, days, accrued: Math.round((+lc.loanAmt || 0) * (+lc.interest || 0) * days / 36500), monthly: Math.round((+lc.loanAmt || 0) * (+lc.interest || 0) / 1200), due: lc.loanDue ? daysBetween(today, lc.loanDue) : null } })
    .sort((a, b) => (a.due ?? 9e9) - (b.due ?? 9e9))
  const total = sum(rows, r => +r.lc.loanAmt || 0), overdue = rows.filter(r => r.due != null && r.due < 0 && !r.lc.repaidOn)
  return <DetailShell title={`TR / import loans · ${rows.length}`} sub={`${rs2(total)} outstanding`} onClose={onClose}
    note="Interest to date = loan × rate × days since drawn ÷ 365. The bank's own figure may differ slightly. Repay and close each loan in step 7 (L/C closed) of the PO.">
    <div className="stats">
      <div className="stat"><span className="lab">Outstanding</span><b>{rs(total)}</b><small>{rows.length} loans</small></div>
      <div className="stat"><span className="lab">Interest to date</span><b>{rs(sum(rows, r => r.accrued))}</b><small>≈ {rs(sum(rows, r => r.monthly))} a month{rows.some(r => !r.lc.loanOn) ? ` · ${rows.filter(r => !r.lc.loanOn).length} without a drawn date` : ''}</small></div>
      <div className="stat"><span className="lab">Overdue</span><b>{overdue.length}</b><small>{rs(sum(overdue, r => +r.lc.loanAmt || 0))}</small></div>
    </div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Loan</th><th>PO · L/C</th><th>Bank</th><th>Drawn → due</th><th className="r">Days to due</th><th className="r">Rate</th><th className="r">Days</th><th className="r">Interest to date</th><th className="r">Loan</th></tr></thead>
      <tbody>{rows.map(({ i, lc, days, accrued, due }) => <tr key={i.id} className="click" onClick={() => onOpen(i.id)}>
        <td><b>{lc.loanNo || '—'}</b>{lc.posts?.loan && <> <Badge tone="ok">Posted</Badge></>}</td>
        <td>{i.no}<br /><small className="muted">L/C {lc.no || '—'} · {P[i.supplierId]?.name}</small></td><td>{lc.bank || '—'}</td>
        <td className="nowrap">{lc.loanOn ? fmtDate(lc.loanOn) : <span className="bad">not set</span>} → {lc.loanDue ? fmtDate(lc.loanDue) : '—'}</td>
        <td className={dayCls(due, -1)}>{due == null ? '—' : due < 0 ? `${-due} overdue` : due}</td>
        <td className="r">{lc.interest || 0}%</td><td className="r">{days}</td><td className="r">{rs(accrued)}</td><td className="r">{rs2(+lc.loanAmt || 0)}</td>
      </tr>)}</tbody>
      <tfoot><tr className="big"><td colSpan="7" className="r">Total</td><td className="r">{rs(sum(rows, r => r.accrued))}</td><td className="r">{rs2(total)}</td></tr></tfoot>
    </table></div>
    {!rows.length && <Empty>No import loans outstanding.</Empty>}
  </DetailShell>
}

// ---------- local purchase: Purchase order → Goods received (GRN) → Purchase entry → Purchase return ----------
function LocalDetail({ id, onBack }) {
  const { state: s } = useStore()
  const imp = s.imports.find(i => i.id === id), cur = localStep(imp)
  const [step, setStep] = useState(Math.min(cur, 2))
  const P = partnerMap(s), L = landed(s, imp)
  const sub = k => k === 0 ? (imp.po.status === 'Sent' ? 'Sent ' + fmtDate(imp.po.sentOn) : 'Draft')
    : k === 1 ? (imp.grn?.no ? 'GRN ' + imp.grn.no : '—')
    : k === 2 ? (imp.entry ? fmtDate(imp.entry.date) : '—')
    : (imp.returns.length ? imp.returns.length + ' posted' : 'Optional')
  const go = () => setStep(k => Math.min(3, k + 1))
  return <div className="page">
    <div className="ph">
      <div><button className="back" onClick={onBack}>← Local purchase</button>
        <h1>{imp.no} · {P[imp.supplierId]?.name} <Badge tone="info">Local</Badge></h1>
        <p className="vendue">{P[imp.supplierId]?.name}: <DueLine s={s} v={P[imp.supplierId]} /></p>
        <p className="muted">Ordered {fmtDate(imp.date)} · into {godownName(s, imp.godown)} · goods {rs(L.goods)}{L.vatPaid ? ` + VAT ${rs(L.vatPaid)}` : ''}</p></div>
    </div>
    <ol className="postep" role="tablist">{LOCAL_STEPS.map((n, k) => {
      const st = k < cur || (k === 3 && imp.returns.length) ? 'done' : k === cur ? 'now' : 'todo'
      return <li key={n}><button role="tab" aria-selected={step === k} className={st + (step === k ? ' sel' : '')} onClick={() => setStep(k)}>
        <span className="n">{st === 'done' ? '✓' : k + 1}</span><span className="t">{n}<small>{sub(k)}</small></span></button></li>
    })}</ol>
    {step > cur && step < 3 ? <div className="na-box"><h3>Step {step + 1} isn't open yet</h3><p>Finish <b>step {cur + 1}: {LOCAL_STEPS[cur]}</b> first.</p><Btn kind="primary" onClick={() => setStep(cur)}>Go to step {cur + 1}</Btn></div>
      : step === 3 && imp.stage !== 'Received' ? <div className="na-box"><h3>Returns open after the purchase entry</h3><p>Damaged, wrong or short parts are returned or claimed once the purchase entry is posted (step 3).</p><Btn kind="primary" onClick={() => setStep(cur)}>Go to step {cur + 1}</Btn></div>
      : step === 0 ? <StepPO key="po" imp={imp} next={go} />
      : step === 1 ? <StepGRN key="grn" imp={imp} next={go} />
      : step === 2 ? <StepEntry key="entry" imp={imp} next={go} title="3 · Purchase entry" nextLabel="Next: purchase return →" qtyLabel="Ordered qty" />
      : <StepReturn key="ret" imp={imp} title="4 · Purchase return / shortage claim" />}
  </div>
}

// lines of a local order: rupee rates, no foreign currency
function LocalLines({ lines, onChange, editable, onNewItem }) {
  const { state: s } = useStore()
  const I = itemMap(s)
  const set = (k, p) => onChange(lines.map((l, j) => j === k ? { ...l, ...p } : l))
  const tot = sum(lines, l => l.qty * l.inrRate)
  return <>
    {editable && <div className="addline"><ItemPicker label="Add part" placeholder="Add part: type part no. or description…" exclude={lines.map(l => l.itemId)} onNew={onNewItem}
      onPick={i => onChange([...lines, { itemId: i.id, qty: Math.max(1, (+i.reorder || 1) * 3), inrRate: Math.round(i.cost || 0) }])} /></div>}
    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Part no · description</th><th className="r">In stock</th><th className="r">Qty</th><th className="r">Rate (Rs, before VAT)</th><th className="r">Amount</th>{editable && <th></th>}</tr></thead>
      <tbody>{lines.map((l, k) => { const it = I[l.itemId]; return <tr key={l.itemId}>
        <td><b>{it?.code}</b> <span>{it?.name}</span><br /><small className="muted">{[it?.brand, it?.company].filter(Boolean).join(' · ')}</small></td>
        <td className="r muted">{it ? Object.values(it.stock || {}).reduce((a, b) => a + (+b || 0), 0) : '—'}</td>
        <td className="r">{editable ? <input type="number" min="1" value={l.qty} onChange={e => set(k, { qty: Math.max(0, +e.target.value) })} aria-label={it?.code + ' quantity'} /> : l.qty}</td>
        <td className="r">{editable ? <input type="number" min="0" step="0.01" value={l.inrRate} onChange={e => set(k, { inrRate: +e.target.value })} aria-label={it?.code + ' rate'} /> : rs2(l.inrRate)}</td>
        <td className="r">{rs2(l.qty * l.inrRate)}</td>
        {editable && <td><button className="x" aria-label={'Remove ' + it?.code} onClick={() => onChange(lines.filter((_, j) => j !== k))}>×</button></td>}
      </tr> })}</tbody>
      {lines.length > 0 && <tfoot><tr className="big"><td>Total</td><td /><td className="r">{sum(lines, l => l.qty)}</td><td /><td className="r">{rs2(tot)}</td>{editable && <td />}</tr></tfoot>}
    </table></div>
    {!lines.length && <Empty>No parts yet.</Empty>}
  </>
}

// 2 · Goods received: the GRN number, the vendor's challan, and the bill's VAT and freight (they go into stock cost / input VAT)
function StepGRN({ imp, next }) {
  const { state: s } = useStore(), can = useCan('entry'), { post, modal } = usePost()
  const L = landed(s, imp), vatRate = +s.company.vat || 0.13
  const vatE = imp.expenses.find(e => e.name === LOCAL_VAT) || { name: LOCAL_VAT, amt: 0, vat: true }
  const others = imp.expenses.filter(e => e.name !== LOCAL_VAT)
  const done = !!imp.grn?.no
  const [g, setG] = useState(() => ({ no: imp.grn?.no || '', date: imp.grn?.date || todayISO(), challan: imp.grn?.challan || '',
    vat: vatE.amt || Math.round(L.goods * (vatRate > 1 ? vatRate / 100 : vatRate) * 100) / 100, others: others.map(e => ({ ...e })) }))
  const save = () => post('recordGRN', [imp.id, { no: g.no, date: g.date, challan: g.challan, expenses: [{ ...vatE, amt: +g.vat || 0, vat: true }, ...g.others.map(e => ({ ...e, amt: +e.amt || 0, vat: false }))] }], { done: next })
  return <Card title="2 · Goods received (GRN)" action={done ? <Badge tone="ok">GRN {imp.grn.no} · {fmtDate(imp.grn.date)}</Badge> : <Badge tone="warn">Not received</Badge>}>
    <div className="form2">
      <Field label="GRN no."><input value={g.no} disabled={done || !can} onChange={e => setG({ ...g, no: e.target.value })} placeholder="e.g. GRN-0012" /></Field>
      <Field label="Goods came on"><DateInput value={g.date} disabled={done || !can} onChange={e => setG({ ...g, date: e.target.value })} /></Field>
      <Field label="Vendor challan / delivery note"><input value={g.challan} disabled={done || !can} onChange={e => setG({ ...g, challan: e.target.value })} /></Field>
      <Field label="VAT on the vendor's bill" hint={`Input VAT, owed to the vendor with the bill · ${rs(L.goods)} goods`}><input type="number" min="0" step="0.01" value={g.vat} disabled={done || !can} onChange={e => setG({ ...g, vat: e.target.value })} /></Field>
      {g.others.map((e, k) => <Field key={e.name} label={e.name} hint="Adds to the stock cost, spread by value"><input type="number" min="0" step="0.01" value={e.amt} disabled={done || !can} onChange={x => setG({ ...g, others: g.others.map((o, j) => j === k ? { ...o, amt: x.target.value } : o) })} /></Field>)}
    </div>
    <p className="muted small">Quantities that actually came are entered on the purchase entry (step 3). Short parts become a shortage claim (step 4).</p>
    <div className="endbar">
      {!done && can && <Btn kind="primary" onClick={save}>Save GRN</Btn>}{modal}
      {done && <Btn kind="primary" onClick={next}>Next: purchase entry →</Btn>}
    </div>
  </Card>
}
