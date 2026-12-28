import { takeIntentPrefix } from '../lib/intent.js'
import { useMemo, useState } from 'react'
import { DateInput } from '../components/DateInput.jsx'
import { useStore } from '@shared/store/store.jsx'
import { journal, trialBalance, docTotals, landed, accountList, ledger, bankAccounts, bankLabel, accType } from '@shared/store/calc.js'
import { EXPENSE_CATEGORIES } from '@shared/store/seed.js'
import { rs, fmtDate, sum, todayISO } from '@shared/lib/format.js'
import { Tabs, Stat, Search, Btn, Field, Empty } from '../components/ui.jsx'
import { Ledgers, Groups, GroupedTrialBalance } from './ChartOfAccounts.jsx'

export default function Finance() {
  const { state: s, user } = useStore()
  // opened from a "Posted" badge elsewhere: go straight to that ledger
  const [acc0] = useState(() => takeIntentPrefix('ledger:'))
  const [tab, setTab] = useState(acc0 ? 'ledger' : 'day'), [q, setQ] = useState(''), [acc, setAcc] = useState(acc0 || '')
  const openLedger = a => { setAcc(a); setTab('ledger') }
  const canJv = ['Owner', 'Accountant'].includes(user.role)
  const J = useMemo(() => journal(s), [s]), TB = useMemo(() => trialBalance(s), [s])
  const month = todayISO().slice(0, 7)
  const out = sum(s.docs.filter(d => d.kind === 'INV' && d.opening == null && d.date.startsWith(month)), d => docTotals(d, s.company.vat).tax)
  const inp = sum(s.imports.filter(i => i.stage === 'Received' && i.receivedOn?.startsWith(month)), i => landed(s, i).vatPaid)
  const cash = TB.find(a => a.name === 'Cash in Hand')
  const banks = bankAccounts(s).map(b => { const r = TB.find(a => a.name === 'Bank — ' + b.name); return { b, bal: (r?.dr || 0) - (r?.cr || 0) } })
  const rows = J.filter(j => !q || (j.ref + j.text).toLowerCase().includes(q.toLowerCase()))

  return <div className="page">
    <div className="ph"><div><h1>Accounts</h1><p className="muted">Invoices, receipts, payments, expenses and purchase entries post their own double entry. Anything else goes in as a journal entry, and every ledger updates from it.</p></div></div>
    <div className="stats">
      <Stat label="Cash in hand" value={rs((cash?.dr || 0) - (cash?.cr || 0))} />
      <Stat label={'Bank (' + banks.length + ' accounts)'} value={rs(sum(banks, x => x.bal))} sub={banks.map(x => x.b.name.split(' ')[0] + ' ' + rs(x.bal)).join(' · ')} />
      <Stat label="Output VAT this month" value={rs(out)} />
      <Stat label="Input VAT this month" value={rs(inp)} sub={'Net payable ' + rs(out - inp)} tone={out - inp > 0 ? 'down' : ''} />
    </div>
    <Tabs value={tab} onChange={setTab} tabs={[['day', 'Day book'], ...(canJv ? [['jv', 'Journal entry']] : []), ['ledgers', 'Ledgers'], ['groups', 'Groups'], ['tb', 'Trial balance'], ['vat', 'VAT summary']]} />
    {tab === 'day' && <>
      <Search value={q} onChange={setQ} placeholder="Voucher or party" />
      <div className="journal">{rows.slice(0, 50).map((j, i) => <div className="jv" key={i}>
        <div className="jh"><b>{j.ref}</b><span>{j.text}</span><span className="muted">{fmtDate(j.date)}</span></div>
        <table className="tbl mini"><tbody>{j.lines.filter(l => l[1] || l[2]).map(([a, dr, cr], k) => <tr key={k}><td className={cr ? 'indent' : ''}>{cr ? 'To ' : ''}<button type="button" className="linkbtn" onClick={() => openLedger(a)}>{a}</button></td><td className="r">{dr ? rs(dr) : ''}</td><td className="r">{cr ? rs(cr) : ''}</td></tr>)}</tbody></table>
      </div>)}</div>
    </>}
    {tab === 'tb' && <GroupedTrialBalance openStatement={openLedger} />}
    {tab === 'jv' && canJv && <JournalEntry onPosted={() => setTab('day')} />}
    {tab === 'ledgers' && <Ledgers openStatement={openLedger} />}
    {tab === 'groups' && <Groups openStatement={openLedger} />}
    {tab === 'ledger' && <><Btn onClick={() => setTab('ledgers')}>← Ledgers</Btn><Ledger acc={acc} setAcc={setAcc} /></>}
    {tab === 'vat' && <VatTable />}
  </div>
}

function VatTable() {
  const { state: s } = useStore()
  const months = [...new Set(s.docs.filter(d => d.kind === 'INV' && d.opening == null).map(d => d.date.slice(0, 7)))].sort().reverse()
  return <div className="scroll"><table className="tbl">
    <thead><tr><th>Month (AD)</th><th className="r">Taxable sales</th><th className="r">Output VAT</th><th className="r">Input VAT (customs)</th><th className="r">Net</th></tr></thead>
    <tbody>{months.map(m => { const inv = s.docs.filter(d => d.kind === 'INV' && d.opening == null && d.date.startsWith(m)), o = sum(inv, d => docTotals(d, s.company.vat).tax), i = sum(s.imports.filter(x => x.stage === 'Received' && x.receivedOn?.startsWith(m)), x => landed(s, x).vatPaid)
      return <tr key={m}><td>{m}</td><td className="r">{rs(sum(inv, d => docTotals(d, s.company.vat).sub))}</td><td className="r">{rs(o)}</td><td className="r">{rs(i)}</td><td className="r"><b>{rs(o - i)}</b></td></tr> })}</tbody>
  </table><p className="muted small">VAT returns in Nepal are filed by BS month — the real build should bucket by BS dates using HajiriKhata's calendar util.</p></div>
}

// manual journal voucher: any balanced set of debits and credits
function JournalEntry({ onPosted }) {
  const { state: s, actions } = useStore()
  const accounts = accountList(s, EXPENSE_CATEGORIES)
  const blank = () => ['', '', '']
  const [f, setF] = useState({ date: todayISO(), text: '', lines: [blank(), blank()] })
  const setLine = (k, i, v) => setF(x => ({ ...x, lines: x.lines.map((l, j) => j === k ? l.map((c, n) => n === i ? v : (i === 1 && n === 2 && v !== '' ? '' : i === 2 && n === 1 && v !== '' ? '' : c)) : l) }))
  const dr = sum(f.lines, l => +l[1] || 0), cr = sum(f.lines, l => +l[2] || 0), diff = Math.round((dr - cr) * 100) / 100
  const recent = (s.journals || []).slice().reverse().slice(0, 8)
  const post = () => { if (actions.postJournal({ date: f.date, text: f.text, lines: f.lines })) { setF({ date: todayISO(), text: '', lines: [blank(), blank()] }); onPosted && onPosted() } }
  return <div className="jvform">
    <div className="form2">
      <Field label="Date"><DateInput value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
      <Field label="Narration"><input value={f.text} onChange={e => setF({ ...f, text: e.target.value })} placeholder="e.g. Owner's capital introduced" /></Field>
    </div>
    <datalist id="acc-list">{accounts.map(a => <option key={a} value={a} />)}</datalist>
    <div className="scroll"><table className="tbl lines">
      <thead><tr><th>Account</th><th className="r">Debit (Rs)</th><th className="r">Credit (Rs)</th><th></th></tr></thead>
      <tbody>{f.lines.map((l, k) => <tr key={k}>
        <td><input list="acc-list" value={l[0]} onChange={e => setLine(k, 0, e.target.value)} placeholder="Type to pick an account" aria-label={'Line ' + (k + 1) + ' account'} />
          {l[0] && !accounts.includes(l[0]) && <small className="red">Not an account yet — pick one from the list</small>}</td>
        <td className="r"><input type="number" min="0" value={l[1]} onChange={e => setLine(k, 1, e.target.value)} aria-label={'Line ' + (k + 1) + ' debit'} /></td>
        <td className="r"><input type="number" min="0" value={l[2]} onChange={e => setLine(k, 2, e.target.value)} aria-label={'Line ' + (k + 1) + ' credit'} /></td>
        <td>{f.lines.length > 2 && <button className="x" aria-label="Remove line" onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== k) })}>×</button>}</td>
      </tr>)}</tbody>
      <tfoot><tr className="big"><td><button type="button" className="linkbtn" onClick={() => setF({ ...f, lines: [...f.lines, blank()] })}>+ Add line</button></td><td className="r">{rs(dr)}</td><td className="r">{rs(cr)}</td><td /></tr></tfoot>
    </table></div>
    <div className="endbar">
      <span className={diff ? 'red' : 'green'}>{diff ? 'Difference ' + rs(Math.abs(diff)) + (diff > 0 ? ' more debit' : ' more credit') : dr ? 'Balanced' : ''}</span>
      <Btn kind="primary" disabled={!!diff || !dr || f.lines.some(l => l[0] && !accounts.includes(l[0]))} onClick={post}>Post journal</Btn>
    </div>
    {recent.length > 0 && <><h4>Recent journal entries</h4>
      <div className="scroll"><table className="tbl"><thead><tr><th>No.</th><th>Date</th><th>Narration</th><th className="r">Amount</th><th>By</th><th></th></tr></thead>
        <tbody>{recent.map(j => <tr key={j.no}><td><b>{j.no}</b></td><td>{fmtDate(j.date)}</td><td>{j.text}{j.importId && <small className="muted"> · from purchase order</small>}</td><td className="r">{rs(sum(j.lines, l => l[1]))}</td><td>{j.by}</td>
          <td>{!j.importId && <button type="button" className="linkbtn" onClick={() => actions.reverseJournal(j.no)}>Reverse</button>}</td></tr>)}</tbody></table></div></>}
  </div>
}

// one account, every entry, running balance — built from the journal, so it is always up to date
function Ledger({ acc, setAcc }) {
  const { state: s } = useStore()
  const accounts = useMemo(() => [...new Set([...(acc ? [acc] : []), ...trialBalance(s).map(a => a.name)])].sort(), [s, acc])
  const cur = acc || accounts.find(a => a.startsWith('Bank — ')) || accounts[0]
  const rows = useMemo(() => ledger(s, cur), [s, cur])
  const t = accType(cur, s), credNature = ['Liability', 'Equity', 'Income'].includes(t)
  const show = b => { const v = credNature ? -b : b; return rs(Math.abs(v)) + (v < 0 ? (credNature ? ' Dr' : ' Cr') : (credNature ? ' Cr' : ' Dr')) }
  return <>
    <div className="filters"><Field label="Ledger"><select value={cur} onChange={e => setAcc(e.target.value)} aria-label="Ledger account">{accounts.map(a => <option key={a}>{a}</option>)}</select></Field></div>
    <p className="muted small">{t} account · {rows.length} entries · closing balance <b>{rows.length ? show(rows[rows.length - 1].bal) : rs(0)}</b></p>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Date</th><th>Voucher</th><th>Particulars</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Balance</th></tr></thead>
      <tbody>{rows.slice().reverse().slice(0, 200).map((r, i) => <tr key={i}><td>{fmtDate(r.date)}</td><td><b>{r.ref}</b></td><td>{r.text}<br /><small className="muted">{r.dr ? 'To ' : 'By '}{r.other.join(', ')}</small></td>
        <td className="r">{r.dr ? rs(r.dr) : ''}</td><td className="r">{r.cr ? rs(r.cr) : ''}</td><td className="r">{show(r.bal)}</td></tr>)}</tbody>
    </table></div>
    {!rows.length && <Empty>No entries in this ledger yet.</Empty>}
    {rows.length > 200 && <p className="muted small">Showing the latest 200 of {rows.length}.</p>}
  </>
}
