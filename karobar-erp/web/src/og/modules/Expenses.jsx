import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../../state/app.jsx'
import { postExpenses, expensesNotInBooks } from '../../sync/expensesToBooks.js'
import { DateInput } from '../components/DateInput.jsx'
import BankSelect from '../components/BankSelect.jsx'
import { useStore } from '@shared/store/store.jsx'
import { rs, short, sum, fmtDate, todayISO, daysBetween } from '@shared/lib/format.js'
import { Btn, Badge, Drawer, Field, Search, Empty, Stat, Bars, Card } from '../components/ui.jsx'
import { EXPENSE_CATEGORIES } from '@shared/store/seed.js'
import { takeKept } from '../lib/intent.js'

const canEdit = r => ['Owner', 'Accountant'].includes(r)
const MODES = ['Cash', 'Bank', 'Cheque', 'Fonepay']
const FREQ = ['Weekly', 'Monthly', 'Quarterly', 'Yearly']

// every expense saved, changed, deleted or made from a schedule here goes to the books as a payment voucher
function useBooksPosting() {
  const { state: s, actions, setToast } = useStore(), { book, version } = useApp()
  const pending = useRef(false)
  const report = r => { if (r.errors.length) setToast?.({ ok: false, text: 'Not posted to the books: ' + r.errors.join('; ') }) }
  useEffect(() => { if (!pending.current || !book) return; pending.current = false; report(postExpenses(book, s)) }, [s.expenses]) // eslint-disable-line react-hooks/exhaustive-deps
  const wrap = name => (...a) => { const r = actions[name](...a); if (r) pending.current = true; return r }
  const missing = useMemo(() => { try { return expensesNotInBooks(book, s) } catch { return [] } }, [book, version, s.expenses]) // eslint-disable-line react-hooks/exhaustive-deps
  const postAll = () => { const r = postExpenses(book, s); report(r); if (!r.errors.length) setToast?.({ ok: true, text: `${r.posted + r.replaced} expense${r.posted + r.replaced === 1 ? '' : 's'} posted to the books` }) }
  return { act: { saveExpense: wrap('saveExpense'), deleteExpense: wrap('deleteExpense'), runRecurring: wrap('runRecurring') }, missing, postAll }
}
function BooksNote({ missing, postAll, can }) {
  if (!missing.length) return null
  return <p className="notice">{missing.length} expense{missing.length === 1 ? ' is' : 's are'} not in the books yet (payment vouchers).{can && <> <button className="linkbtn" onClick={postAll}>Post {missing.length === 1 ? 'it' : 'them'} now</button></>}</p>
}

export function Expenses() {
  const { state: s, user } = useStore(), { act: actions, missing, postAll } = useBooksPosting()
  const [edit, setEdit] = useState(() => takeKept('new-expense') ? {} : null), [q, setQ] = useState(''), [cat, setCat] = useState('')
  const month = todayISO().slice(0, 7), list = s.expenses || []
  const rows = useMemo(() => list.filter(e => (!cat || e.category === cat) && (!q || (e.no + ' ' + e.paidTo + ' ' + e.ref + ' ' + e.category).toLowerCase().includes(q.toLowerCase()))).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no)), [list, q, cat])
  const thisMonth = list.filter(e => e.date.startsWith(month))
  const byCat = Object.entries(thisMonth.reduce((a, e) => ({ ...a, [e.category]: (a[e.category] || 0) + e.amount }), {})).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
  const due = (s.recurring || []).filter(r => r.active && r.next <= todayISO())

  return <div className="page">
    <div className="ph"><div><h1>Expenses</h1></div>
      {canEdit(user.role) && <Btn kind="primary" onClick={() => setEdit({})}>Record expense</Btn>}</div>
    <BooksNote missing={missing} postAll={postAll} can={canEdit(user.role)} />
    {due.length > 0 && <p className="warn">{due.length} recurring expense{due.length > 1 ? 's are' : ' is'} due: {due.map(r => r.name).join(', ')}. {canEdit(user.role) && <button className="linkbtn" onClick={() => actions.runRecurring()}>Create them now</button>}</p>}
    <div className="grid g-main">
      <div className="stats">
        <Stat label="This month" value={short(sum(thisMonth, e => e.amount))} sub={`${thisMonth.length} entries · VAT ${rs(sum(thisMonth, e => e.vat || 0))}`} />
        <Stat label="Last 30 days, cash" value={short(sum(list.filter(e => e.mode === 'Cash' && daysBetween(e.date, todayISO()) < 30), e => e.amount + (e.vat || 0)))} />
        <Stat label="Last 30 days, bank" value={short(sum(list.filter(e => e.mode !== 'Cash' && daysBetween(e.date, todayISO()) < 30), e => e.amount + (e.vat || 0)))} />
      </div>
      <Card title="This month by category">{byCat.length ? <Bars rows={byCat} fmt={short} /> : <p className="muted">Nothing yet this month.</p>}</Card>
    </div>
    <div className="filters"><Search value={q} onChange={setQ} placeholder="Search number, paid to, reference" />
      <select value={cat} onChange={e => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{EXPENSE_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></div>
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>No.</th><th>Date</th><th>Category</th><th>Paid to</th><th>Paid by</th><th className="r">Amount</th><th className="r">VAT</th><th className="r">Total</th></tr></thead>
      <tbody>{rows.slice(0, 100).map(e => <tr key={e.id} className={canEdit(user.role) ? 'click' : ''} onClick={() => canEdit(user.role) && setEdit(e)}>
        <td><b>{e.no}</b>{e.recurringId && <><br /><small className="muted">recurring</small></>}</td><td>{fmtDate(e.date)}</td><td>{e.category}</td><td>{e.paidTo}{e.ref && <><br /><small className="muted">{e.ref}</small></>}</td><td>{e.mode}</td>
        <td className="r">{rs(e.amount)}</td><td className="r">{e.vat ? rs(e.vat) : '—'}</td><td className="r">{rs(e.amount + (e.vat || 0))}</td></tr>)}</tbody>
      {rows.length > 0 && <tfoot><tr className="big"><td colSpan="5">Total ({rows.length})</td><td className="r">{rs(sum(rows, e => e.amount))}</td><td className="r">{rs(sum(rows, e => e.vat || 0))}</td><td className="r">{rs(sum(rows, e => e.amount + (e.vat || 0)))}</td></tr></tfoot>}
    </table></div>
    {!rows.length && <Empty>No expenses match.</Empty>}
    {edit && <ExpenseForm exp={edit.id ? edit : null} onClose={() => setEdit(null)} act={actions} />}
  </div>
}

function ExpenseForm({ exp, onClose, act }) {
  const { state: s, actions: raw } = useStore(), actions = act || raw
  const [e, setE] = useState(exp || { date: todayISO(), category: 'Fuel', paidTo: '', amount: '', vat: '', mode: 'Cash', ref: '', note: '' })
  const [vatOn, setVatOn] = useState(!!exp?.vat)
  const set = (k, v) => setE(x => ({ ...x, [k]: v }))
  const payees = [...new Set((s.expenses || []).map(x => x.paidTo).filter(Boolean))]
  return <Drawer title={exp ? 'Edit ' + exp.no : 'Record expense'} onClose={onClose}
    foot={<>{exp && <Btn kind="danger" onClick={() => actions.deleteExpense(exp.id) && onClose()}>Delete</Btn>}<span className="tot">Total <b>{rs((+e.amount || 0) + (vatOn ? +e.vat || 0 : 0))}</b></span><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveExpense({ ...e, vat: vatOn ? e.vat : 0 }) && onClose()}>Save</Btn></>}>
    <div className="form2">
      <Field label="Date"><DateInput value={e.date} onChange={x => set('date', x.target.value)} /></Field>
      <Field label="Category"><select value={e.category} onChange={x => set('category', x.target.value)}>{EXPENSE_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></Field>
    </div>
    <Field label="Paid to"><input list="payees" value={e.paidTo} onChange={x => set('paidTo', x.target.value)} placeholder="e.g. Sita Petrol Pump" /><datalist id="payees">{payees.map(p => <option key={p} value={p} />)}</datalist></Field>
    <div className="form2">
      <Field label="Amount (Rs, before VAT)"><input type="number" value={e.amount} onChange={x => set('amount', x.target.value)} /></Field>
      <Field label="Paid by"><select value={e.mode} onChange={x => set('mode', x.target.value)}>{MODES.map(m => <option key={m}>{m}</option>)}</select></Field>
      {e.mode !== 'Cash' && <BankSelect label="From bank account" value={e.bankId} onChange={v => set('bankId', v)} />}
    </div>
    <label className="tog"><input type="checkbox" checked={vatOn} onChange={x => { setVatOn(x.target.checked); if (x.target.checked && !e.vat) set('vat', Math.round((+e.amount || 0) * 0.13)) }} />VAT bill (13% VAT can be claimed back)</label>
    {vatOn && <Field label="VAT amount (Rs)"><input type="number" value={e.vat} onChange={x => set('vat', x.target.value)} /></Field>}
    <Field label="Bill / reference no."><input value={e.ref} onChange={x => set('ref', x.target.value)} /></Field>
    <Field label="Note"><input value={e.note || ''} onChange={x => set('note', x.target.value)} /></Field>
  </Drawer>
}

export function Recurring() {
  const { state: s, user, actions: raw } = useStore(), { act, missing, postAll } = useBooksPosting(), actions = { ...raw, runRecurring: act.runRecurring }
  const [edit, setEdit] = useState(null), today = todayISO(), list = s.recurring || []
  const monthly = sum(list.filter(r => r.active), r => (r.amount + (r.vat || 0)) * ({ Weekly: 52 / 12, Monthly: 1, Quarterly: 1 / 3, Yearly: 1 / 12 }[r.frequency] || 1))
  const due = list.filter(r => r.active && r.next <= today)
  return <div className="page">
    <div className="ph"><div><h1>Recurring expenses</h1></div>
      <div className="row">{canEdit(user.role) && due.length > 0 && <Btn kind="primary" onClick={() => actions.runRecurring()}>Create {due.length} due expense{due.length > 1 ? 's' : ''}</Btn>}
        {canEdit(user.role) && <Btn kind={due.length ? undefined : 'primary'} onClick={() => setEdit({})}>New recurring expense</Btn>}</div></div>
    <div className="stats"><Stat label="Active schedules" value={list.filter(r => r.active).length} /><Stat label="About a month" value={short(monthly)} sub="all schedules, averaged" /><Stat label="Due now" value={due.length} tone={due.length ? 'down' : ''} /></div>
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>Name</th><th>Category</th><th>Repeats</th><th>Next</th><th>Paid by</th><th className="r">Amount</th><th>Status</th></tr></thead>
      <tbody>{list.map(r => <tr key={r.id} className={canEdit(user.role) ? 'click' : ''} onClick={() => canEdit(user.role) && setEdit(r)}>
        <td><b>{r.name}</b><br /><small className="muted">{r.paidTo}</small></td><td>{r.category}</td><td>{r.frequency}</td>
        <td>{fmtDate(r.next)}{r.active && r.next <= today && <> <Badge tone="alert">Due</Badge></>}</td><td>{r.mode}</td><td className="r">{rs(r.amount + (r.vat || 0))}</td>
        <td>{r.active ? <Badge tone="ok">Active</Badge> : <Badge tone="mute">Stopped</Badge>}</td></tr>)}</tbody>
    </table></div>
    {!list.length && <Empty>No recurring expenses yet.</Empty>}
    {edit && <RecurringForm rec={edit.id ? edit : null} onClose={() => setEdit(null)} />}
  </div>
}

function RecurringForm({ rec, onClose }) {
  const { actions } = useStore()
  const [r, setR] = useState(rec || { name: '', category: 'Rent', paidTo: '', amount: '', vat: 0, mode: 'Bank', frequency: 'Monthly', next: todayISO(), active: true })
  const set = (k, v) => setR(x => ({ ...x, [k]: v }))
  return <Drawer title={rec ? 'Edit recurring expense' : 'New recurring expense'} onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveRecurring(r) && onClose()}>Save</Btn></>}>
    <Field label="Name"><input value={r.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Godown rent — Damak" /></Field>
    <div className="form2">
      <Field label="Category"><select value={r.category} onChange={e => set('category', e.target.value)}>{EXPENSE_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Paid to"><input value={r.paidTo} onChange={e => set('paidTo', e.target.value)} /></Field>
      <Field label="Amount (Rs, before VAT)"><input type="number" value={r.amount} onChange={e => set('amount', e.target.value)} /></Field>
      <Field label="VAT (Rs)"><input type="number" value={r.vat} onChange={e => set('vat', e.target.value)} /></Field>
      <Field label="Repeats"><select value={r.frequency} onChange={e => set('frequency', e.target.value)}>{FREQ.map(f => <option key={f}>{f}</option>)}</select></Field>
      <Field label="Next date"><DateInput value={r.next} onChange={e => set('next', e.target.value)} /></Field>
      <Field label="Paid by"><select value={r.mode} onChange={e => set('mode', e.target.value)}>{MODES.map(m => <option key={m}>{m}</option>)}</select></Field>
      {r.mode !== 'Cash' && <BankSelect label="From bank account" value={r.bankId} onChange={v => set('bankId', v)} />}
    </div>
    {rec && <label className="tog"><input type="checkbox" checked={r.active} onChange={e => set('active', e.target.checked)} />Active (untick to stop it)</label>}
  </Drawer>
}
