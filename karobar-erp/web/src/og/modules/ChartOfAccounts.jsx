// Ledgers and Groups (chart of accounts), ported from LekhaKhata, and a Tally-style grouped trial balance.
import { useMemo, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { trialBalance, allLedgerNames, customerBalance, supplierBalance, accType, lcLedgers } from '@shared/store/calc.js'
import { groupTree, groupList, groupById, groupOfLedger, groupSubtree, groupDeleteBlock, groupByName } from '@shared/store/groups.js'
import { EXPENSE_CATEGORIES } from '@shared/store/seed.js'
import { rs, sum } from '@shared/lib/format.js'
import { Btn, Field, Search, Empty, Badge } from '../components/ui.jsx'

const NATURE = { A: 'Asset', L: 'Liability', I: 'Income', E: 'Expense' }
export const canEditAccounts = role => ['Owner', 'Accountant'].includes(role)
const balMap = s => Object.fromEntries(trialBalance(s).map(a => [a.name, a.dr - a.cr])) // + Dr, - Cr
const drcr = b => Math.abs(b) < 0.005 ? '—' : rs(Math.abs(b)) + (b > 0 ? ' Dr' : ' Cr')
const PARTY = ['Sundry Debtors', 'Sundry Creditors']

// group chooser: the whole tree, indented; "exclude" leaves out a group and what is under it
export function GroupSelect({ value, onChange, exclude = [], label = 'Under', nature }) {
  const { state: s } = useStore()
  return <Field label={label}><select value={value || ''} onChange={e => onChange(e.target.value)} aria-label={label}>
    <option value="">Choose a group…</option>
    {groupTree(s).filter(g => !exclude.includes(g.id) && (!nature || g.nature === nature)).map(g => <option key={g.id} value={g.id}>{'\u00a0\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}
  </select></Field>
}

// ---------------- Ledgers ----------------
export function Ledgers({ openStatement }) {
  const { state: s, user } = useStore()
  const can = canEditAccounts(user.role)
  const [q, setQ] = useState(''), [showOff, setShowOff] = useState(false), [parties, setParties] = useState(false), [edit, setEdit] = useState(null)
  const B = useMemo(() => balMap(s), [s])
  const names = useMemo(() => [...new Set([...trialBalance(s).map(a => a.name), ...(s.ledgers || []).map(l => l.name), 'Cash in Hand', ...(s.bankAccounts || []).map(b => 'Bank — ' + b.name), ...lcLedgers(s)])], [s])
  const own = n => (s.ledgers || []).find(l => l.name === n)
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const base = names.map(n => ({ name: n, group: groupOfLedger(s, n), bal: B[n] || 0, own: own(n), off: own(n)?.active === false }))
    const partyRows = !parties ? [] : [
      ...s.partners.filter(p => p.type === 'C').map(p => ({ name: p.name, group: groupByName(s, 'Sundry Debtors'), bal: customerBalance(s, p.id), party: 'Customer' })),
      ...s.partners.filter(p => p.type === 'S').map(p => ({ name: p.name, group: groupByName(s, 'Sundry Creditors'), bal: -supplierBalance(s, p.id), party: 'Vendor' })),
    ]
    return [...base, ...partyRows].filter(r => (showOff || !r.off) && (!needle || (r.name + ' ' + r.group?.name).toLowerCase().includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [s, q, showOff, parties, names, B])
  const offCount = (s.ledgers || []).filter(l => l.active === false).length
  if (edit) return <LedgerForm initial={edit} usedNames={names} balance={B[edit.name] || 0} onDone={() => setEdit(null)} />
  return <>
    <div className="filters">
      <Search value={q} onChange={setQ} placeholder="Search ledgers or groups" />
      <label className="tog"><input type="checkbox" checked={parties} onChange={e => setParties(e.target.checked)} />Customers &amp; vendors</label>
      {offCount > 0 && <label className="tog"><input type="checkbox" checked={showOff} onChange={e => setShowOff(e.target.checked)} />Show {offCount} not in use</label>}
      {can && <Btn kind="primary" onClick={() => setEdit({})}>Create ledger</Btn>}
    </div>
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>Ledger</th><th>Under</th><th className="r">Closing balance</th><th></th></tr></thead>
      <tbody>{rows.map(r => <tr key={(r.party || '') + r.name} className={r.party ? '' : 'click'} onClick={() => !r.party && openStatement(r.name)}>
        <td><b>{r.name}</b> {r.off && <Badge tone="mute">Not in use</Badge>} {r.party && <Badge tone="info">{r.party}</Badge>} {!r.own && !r.party && <small className="muted">built in</small>}</td>
        <td>{r.group?.name}</td><td className="r">{drcr(r.bal)}</td>
        <td className="r">{can && !r.party && <button type="button" className="linkbtn" onClick={e => { e.stopPropagation(); setEdit(r.own ? { ...r.own } : { name: r.name, groupId: r.group?.id, builtIn: true }) }}>Alter</button>}</td>
      </tr>)}</tbody>
    </table></div>
    {!rows.length && <Empty>No ledgers match.</Empty>}
    {parties && <p className="muted small">Customers and vendors are kept in Sales and Purchase; together they make up the Sundry Debtors and Sundry Creditors (Import) totals.</p>}
  </>
}

function LedgerForm({ initial, usedNames, balance, onDone }) {
  const { state: s, actions } = useStore()
  const builtIn = !!initial.builtIn
  const [f, setF] = useState({ name: '', groupId: '', pan: '', phone: '', address: '', creditDays: '', active: true, ...initial, origName: initial.name })
  const g = f.groupId && groupById(s, f.groupId)
  // (built-in ledgers only list groups of their own nature)
  const [amt, setAmt] = useState(Math.abs(+initial.opening || 0) || '')
  const [side, setSide] = useState(initial.opening ? (initial.opening > 0 ? 'Dr' : 'Cr') : null)
  const effSide = side || (g && (g.nature === 'A' || g.nature === 'E') ? 'Dr' : 'Cr')
  const inParty = g && PARTY.some(n => groupSubtree(s, groupByName(s, n).id).includes(g.id))
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const del = () => { if (actions.deleteLedger(f.id)) onDone() }
  const save = e => { e?.preventDefault(); if (actions.saveLedger({ ...f, opening: effSide === 'Dr' ? +amt || 0 : -(+amt || 0), balance }, usedNames)) onDone() }
  return <form className="ledgerform" onSubmit={save}>
    <div className="row between"><h3>{builtIn ? 'Alter built-in ledger' : f.id ? 'Alter ledger' : 'Create ledger'}</h3><Btn type="button" onClick={onDone}>Back to ledgers</Btn></div>
    <div className="form2">
      <Field label="Name"><input value={f.name} disabled={builtIn} onChange={e => set('name', e.target.value)} autoFocus={!builtIn} aria-label="Ledger name" /></Field>
      <GroupSelect value={f.groupId} onChange={v => set('groupId', v)} nature={builtIn ? groupOfLedger(s, f.name)?.nature : undefined} />
      {!builtIn && <>
        <Field label="Opening balance (Rs)"><input type="number" min="0" step="0.01" value={amt} onChange={e => setAmt(e.target.value)} aria-label="Opening balance" /></Field>
        <Field label="Dr / Cr"><select value={effSide} onChange={e => setSide(e.target.value)} aria-label="Dr or Cr"><option>Dr</option><option>Cr</option></select></Field>
        <Field label="PAN / VAT no."><input value={f.pan} onChange={e => set('pan', e.target.value)} aria-label="PAN" /></Field>
        <Field label="Phone"><input value={f.phone} onChange={e => set('phone', e.target.value)} aria-label="Phone" /></Field>
        <Field label="Address"><input value={f.address} onChange={e => set('address', e.target.value)} aria-label="Address" /></Field>
        {inParty && <Field label="Default credit period (days)"><input inputMode="numeric" value={f.creditDays} onChange={e => set('creditDays', e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label="Credit days" /></Field>}
      </>}
    </div>
    {builtIn && <p className="muted small">Karobar posts to this ledger by itself, so its name stays. You can move it to another group; reports follow the group.</p>}
    {inParty && !builtIn && <p className="warn">Customers are added in Sales → Customers and vendors in Purchase → Vendors. Use this only for a party you don't sell to or buy from through those screens.</p>}
    {g && <p className="muted small">{g.name} · {NATURE[g.nature]}{g.nature === 'I' || g.nature === 'E' ? (g.gross ? ' · Trading (gross profit)' : ' · Net profit') : ''}</p>}
    {f.id && <label className="tog"><input type="checkbox" checked={f.active !== false} onChange={e => set('active', e.target.checked)} />In use <span className="muted small">— untick to hide it from new journal entries; its history stays in every report</span></label>}
    <div className="endbar">
      {f.id && <Btn type="button" onClick={del}>Delete</Btn>}
      <Btn kind="primary" type="submit">Save</Btn>
    </div>
  </form>
}

// ---------------- Groups ----------------
export function Groups({ openStatement }) {
  const { state: s, user, actions } = useStore()
  const can = canEditAccounts(user.role)
  const blank = { id: null, name: '', parentId: '' }
  const [f, setF] = useState(blank), [open, setOpen] = useState({}), [all, setAll] = useState(false)
  const used = useMemo(() => allLedgerNames(s, EXPENSE_CATEGORIES), [s])
  const inG = id => used.filter(n => groupOfLedger(s, n)?.id === id).sort()
  const B = useMemo(() => balMap(s), [s])
  const tree = groupTree(s)
  const count = id => used.filter(n => groupOfLedger(s, n)?.id === id).length
  const total = id => { const ids = groupSubtree(s, id); return sum(Object.keys(B).filter(n => ids.includes(groupOfLedger(s, n)?.id)), n => B[n]) }
  const save = () => { if (actions.saveGroup(f)) setF(blank) }
  const del = () => { if (actions.deleteGroup(f.id, used)) setF(blank) }
  return <div className={can ? 'split' : ''}>
    <div>
    <div className="filters"><label className="tog"><input type="checkbox" checked={all} onChange={e => { setAll(e.target.checked); setOpen({}) }} />Show ledgers in every group</label></div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Group</th><th>Nature</th><th>In P&amp;L</th><th className="r">Ledgers</th><th className="r">Closing</th><th></th></tr></thead>
      <tbody>{tree.flatMap(g => [<tr key={g.id} className={(g.parentId ? '' : 'strong ') + (f.id === g.id ? 'row-hi' : '')}>
        <td style={{ paddingLeft: 12 + g.depth * 18 }}>{count(g.id) ? <button type="button" className="linkbtn tree" aria-expanded={!!(all || open[g.id])} onClick={() => setOpen(o => ({ ...o, [g.id]: !o[g.id] }))}>{all || open[g.id] ? '▾' : '▸'} {g.name}</button> : g.name}</td>
        <td className="muted">{NATURE[g.nature]}</td>
        <td className="muted">{g.nature === 'I' || g.nature === 'E' ? (g.gross ? 'Trading (gross)' : 'Net') : '—'}</td>
        <td className="r">{count(g.id) || ''}</td><td className="r">{drcr(total(g.id))}</td>
        <td>{can && !g.system && <button type="button" className="linkbtn" onClick={() => setF({ id: g.id, name: g.name, parentId: g.parentId })}>Alter</button>}</td>
      </tr>, ...((all || open[g.id]) ? inG(g.id).map(n => <tr key={g.id + n} className="click ledrow" onClick={() => openStatement && openStatement(n)}>
        <td style={{ paddingLeft: 30 + g.depth * 18 }}><i>{n}</i></td><td colSpan="3" /><td className="r muted">{drcr(B[n] || 0)}</td><td /></tr>) : [])])}</tbody>
    </table></div>
    </div>
    {can && <div className="card side-form">
      <h3>{f.id ? 'Alter group' : 'Create group'}</h3>
      <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} aria-label="Group name" /></Field>
      <GroupSelect value={f.parentId} onChange={v => setF({ ...f, parentId: v })} exclude={f.id ? groupSubtree(s, f.id) : []} />
      <p className="muted small">A new group takes its nature (asset, liability, income, expense) from the group it sits under.</p>
      <div className="endbar">
        {f.id && <Btn onClick={del}>Delete</Btn>}
        {f.id && <Btn onClick={() => setF(blank)}>New instead</Btn>}
        <Btn kind="primary" onClick={save}>Save</Btn>
      </div>
    </div>}
  </div>
}

// ---------------- Trial balance, grouped like Tally ----------------
export function GroupedTrialBalance({ openStatement }) {
  const { state: s } = useStore()
  const [detail, setDetail] = useState(true)
  const B = useMemo(() => balMap(s), [s])
  const names = Object.keys(B).filter(n => Math.abs(B[n]) > 0.005)
  const inGroup = id => names.filter(n => groupOfLedger(s, n)?.id === id).sort()
  const sub = id => { const ids = groupSubtree(s, id); return sum(names.filter(n => ids.includes(groupOfLedger(s, n)?.id)), n => B[n]) }
  const rows = []
  const walk = (g, depth) => {
    const t = sub(g.id)
    if (Math.abs(t) < 0.005 && !names.some(n => groupSubtree(s, g.id).includes(groupOfLedger(s, n)?.id))) return
    rows.push({ kind: 'g', g, depth, bal: t })
    groupList(s).filter(c => c.parentId === g.id).sort((a, b) => a.sort - b.sort).forEach(c => walk(c, depth + 1))
    if (detail) inGroup(g.id).forEach(n => rows.push({ kind: 'l', name: n, depth: depth + 1, bal: B[n] }))
  }
  groupList(s).filter(g => !g.parentId).sort((a, b) => a.sort - b.sort).forEach(g => walk(g, 0))
  const dr = sum(names, n => Math.max(0, B[n])), cr = sum(names, n => Math.max(0, -B[n]))
  return <>
    <div className="filters"><label className="tog"><input type="checkbox" checked={detail} onChange={e => setDetail(e.target.checked)} />Show ledgers</label></div>
    <div className="scroll"><table className="tbl tbgroup">
      <thead><tr><th>Particulars</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
      <tbody>{rows.map((r, i) => r.kind === 'g'
        ? <tr key={i} className={r.depth ? 'gsub' : 'strong'}><td style={{ paddingLeft: 12 + r.depth * 18 }}>{r.g.name}</td><td className="r">{r.bal > 0.005 ? rs(r.bal) : ''}</td><td className="r">{r.bal < -0.005 ? rs(-r.bal) : ''}</td></tr>
        : <tr key={i} className="click" onClick={() => openStatement(r.name)}><td style={{ paddingLeft: 12 + r.depth * 18 }}><i>{r.name}</i></td><td className="r muted">{r.bal > 0 ? rs(r.bal) : ''}</td><td className="r muted">{r.bal < 0 ? rs(-r.bal) : ''}</td></tr>)}</tbody>
      <tfoot><tr className="big"><td>Grand total</td><td className="r">{rs(dr)}</td><td className="r">{rs(cr)}</td></tr></tfoot>
    </table></div>
    {Math.abs(dr - cr) > 0.5 && <p className="warn">Debits and credits differ by {rs(Math.abs(dr - cr))}.</p>}
    {names.some(n => accType(n, s) === 'Other' || groupOfLedger(s, n)?.name === 'Suspense A/c') && <p className="muted small">Ledgers in Suspense A/c have no group yet — alter them in Ledgers.</p>}
  </>
}
