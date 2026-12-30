// Ask before posting: when an action will make vouchers (a sales invoice, a credit note, a purchase entry, a purchase
// return or shortage claim, the receipt of a cash sale), show them first and post only on "Post". On a cloud company
// each voucher can be changed first: ledgers, amounts, narration, date, lines added or taken out. Debit and credit
// must match. A ledger name that doesn't exist yet is marked and listed, and is made when it posts.
// Actions that make no voucher run straight away.
//   const { post, modal } = usePost();  ...  post('approve', [id, opts], { done })  ...  {modal}
import { useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { simulate, previewVouchers, newLedgerOf } from '@shared/store/preview.js'
import { rs2, fmtDate } from '@shared/lib/format.js'
import { setVoucherEdits, clearVoucherEdits } from '../../sync/cloud.js'
import { Btn } from './ui.jsx'
import { DateInput } from './DateInput.jsx'

// a voucher as the box edits it: amounts as text; a paisa or two of rounding goes into its biggest line so it balances
function toEdit(v) {
  const lines = v.lines.map(l => ({ ...l }))
  const off = lines.reduce((t, l) => t + Math.round(l.dr * 100) - Math.round(l.cr * 100), 0)
  if (off && Math.abs(off) <= 5) { const big = lines.reduce((a, l) => (Math.max(l.dr, l.cr) > Math.max(a.dr, a.cr) ? l : a)); if (big.dr) big.dr = Math.round(big.dr * 100 - off) / 100; else big.cr = Math.round(big.cr * 100 + off) / 100 }
  return { ...v, narration: v.text, lines: lines.map(l => ({ ...l, dr: l.dr ? String(l.dr) : '', cr: l.cr ? String(l.cr) : '' })) }
}
const paisa = x => Math.round((+x || 0) * 100)
const offBy = v => v.lines.reduce((t, l) => t + paisa(l.dr) - paisa(l.cr), 0)
const sameAs = (e, v) => e.date === v.date && e.narration === v.narration && e.lines.length === v.lines.length
  && e.lines.every((l, i) => l.ledger === v.lines[i].ledger && paisa(l.dr) === paisa(v.lines[i].dr) && paisa(l.cr) === paisa(v.lines[i].cr))

export function usePost() {
  const { state, user, actions } = useStore()
  const [ask, setAsk] = useState(null) // { name, args, done, vouchers, edits, problem, groups }
  const canEdit = !!state.cloudSystem // the database posts the changed voucher; off the cloud the books work it out

  const go = async (name, args, done, changed) => {
    if (changed?.length) setVoucherEdits(name, changed)
    try {
      const ok = await actions[name](...args)
      if (ok && done) done()
      return ok
    } finally { clearVoucherEdits() }
  }
  const post = (name, args, { done } = {}) => {
    let vouchers = [], problem = ''
    try { vouchers = previewVouchers(state, simulate(state, user, name, args).after) } catch (e) { problem = e.message || String(e) }
    if (!problem && !vouchers.length) return go(name, args, done) // nothing gets posted: no need to ask
    // vouchers: as worked out (balanced); edits: what the person sees and changes
    vouchers = vouchers.map(toEdit)
    setAsk({ name, args, done, vouchers, edits: vouchers.map(v => ({ ...v, lines: v.lines.map(l => ({ ...l })) })), problem, groups: {} })
    return false
  }
  const close = () => setAsk(null)
  const setEdit = (i, fn) => setAsk(a => ({ ...a, edits: a.edits.map((e, k) => (k === i ? fn(e) : e)) }))

  let modal = null
  if (ask) {
    // new ledgers, each with the group it will go in: the person's choice, else a sales line → Sales Accounts,
    // a purchase line → Purchase Accounts, else by its side
    const fresh = [...new Map(ask.edits.flatMap(v => v.lines.map(l => { const x = newLedgerOf(state, [l.ledger, paisa(l.dr), l.bank]); if (!x) return null
      const guess = !l.bank && ['sales', 'credit_note'].includes(v.base) && paisa(l.cr) > 0 ? 'Sales Accounts' : !l.bank && v.base === 'purchase' && paisa(l.dr) > 0 ? 'Purchase Accounts' : x.group
      return { ...x, group: ask.groups[x.name.toLowerCase()] || guess } }))
      .filter(Boolean).map(x => [x.name.toLowerCase(), x])).values()]
    // a voucher goes to the database as shown when its lines changed or it makes a new ledger (so the ledger lands in
    // the group shown here); otherwise the database works it out itself
    const freshNames = fresh.map(x => x.name.toLowerCase())
    const edited = ask.edits.filter((e, i) => !sameAs(e, ask.vouchers[i]))
    const changed = ask.edits.filter((e, i) => !sameAs(e, ask.vouchers[i]) || e.lines.some(l => freshNames.includes(String(l.ledger).trim().toLowerCase())))
    const groupOf = nm => fresh.find(x => x.name.toLowerCase() === String(nm).trim().toLowerCase())?.group
    const unbalanced = ask.edits.filter(e => offBy(e) !== 0 || !e.lines.some(l => paisa(l.dr) || paisa(l.cr)))
    const blankLedger = ask.edits.some(e => e.lines.some(l => (paisa(l.dr) || paisa(l.cr)) && !String(l.ledger).trim()))
    const n = ask.vouchers.length
    const label = fresh.length ? `Create ${fresh.length} ledger${fresh.length === 1 ? '' : 's'} and post` : n === 1 ? `Post ${ask.vouchers[0].type.split(' (')[0].toLowerCase()} voucher` : `Post ${n} vouchers`
    const send = () => {
      const a = ask; setAsk(null)
      const out = changed.map(e => ({ base: e.base, date: e.date, narration: e.narration,
        lines: e.lines.filter(l => paisa(l.dr) || paisa(l.cr)).map(l => ({ name: String(l.ledger).trim(), bank: !!l.bank, ...(groupOf(l.ledger) ? { group: groupOf(l.ledger) } : {}), amount: paisa(l.dr) - paisa(l.cr) })) }))
      go(a.name, a.args, a.done, out)
    }
    modal = <div className="veil postask" role="dialog" aria-modal="true" aria-label="Post these vouchers?" onClick={close}>
      <div className="postbox" onClick={e => e.stopPropagation()}>
        <header>
          <h2>{ask.problem ? 'This can\'t be posted yet' : n === 1 ? `Post this ${ask.vouchers[0].type.toLowerCase()} voucher?` : `Post these ${n} vouchers?`}</h2>
          <button className="x" aria-label="Close" onClick={close}>×</button>
        </header>
        <div className="body">
          {ask.problem && <p className="postproblem"><b>Couldn't do that: </b>{ask.problem}</p>}
          {ask.edits.map((e, i) => <VoucherCard key={ask.vouchers[i].no} v={ask.vouchers[i]} e={e} edit={canEdit} state={state} groupFor={groupOf}
            onChange={fn => setEdit(i, fn)} onReset={() => setEdit(i, () => ({ ...ask.vouchers[i], lines: ask.vouchers[i].lines.map(l => ({ ...l })) }))} />)}
          {fresh.length > 0 && <div className="notice small newleds">
            <p>Posting also creates {fresh.length === 1 ? 'a new ledger' : fresh.length + ' new ledgers'}. Check the name{fresh.length === 1 ? '' : 's'}, or pick an existing ledger on the line instead.</p>
            {fresh.map(x => <label key={x.name}><b>{x.name}</b> under {state.cloudGroups?.length
              ? <select value={x.group} aria-label={'Group for ' + x.name} onChange={ev => setAsk(a => ({ ...a, groups: { ...a.groups, [x.name.toLowerCase()]: ev.target.value } }))}>
                  {[...new Set([x.group, ...state.cloudGroups])].map(g => <option key={g}>{g}</option>)}</select>
              : x.group}</label>)}
          </div>}
          {edited.length > 0 && <p className="notice small">You changed {edited.length === 1 ? 'a voucher' : edited.length + ' vouchers'}. It posts as you see it here; the invoice or document itself (its items, quantities and total) stays as it is.</p>}
          {!ask.problem && <p className="muted small">Voucher numbers are given when they post. {canEdit ? 'Change a ledger, an amount, the narration or the date before you post. ' : ''}Posted vouchers go to the books too (as Karobar vouchers) and can't be changed there — a mistake is put right with a return or a note.</p>}
        </div>
        <footer>
          {unbalanced.length > 0 && !ask.problem && <span className="tot bad-text">Debit and credit don't match on {unbalanced.map(e => e.no).join(', ')}</span>}
          {blankLedger && !ask.problem && <span className="tot bad-text">A line has no ledger</span>}
          <Btn onClick={close}>{ask.problem ? 'Close' : 'Cancel'}</Btn>
          {!ask.problem && <Btn kind="primary" autoFocus disabled={unbalanced.length > 0 || blankLedger} onClick={send}>{label}</Btn>}
        </footer>
      </div>
    </div>
  }
  return { post, modal }
}

function VoucherCard({ v, e, edit, state, groupFor, onChange, onReset }) {
  const dr = e.lines.reduce((t, l) => t + paisa(l.dr), 0) / 100, cr = e.lines.reduce((t, l) => t + paisa(l.cr), 0) / 100
  const diff = Math.round((dr - cr) * 100) / 100, changed = !sameAs(e, v)
  const setLine = (i, k, val) => onChange(x => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, [k]: val, ...(k === 'ledger' ? { bank: false } : {}) } : l)) }))
  const names = [...new Set([...(state.cloudLedgers || []), ...(state.cloudParties || [])])]
  const listId = 'ledgers-' + v.no.replace(/\W/g, '')
  return <section className={'vcard' + (changed ? ' changed' : '')}>
    <div className="vhead"><b>{v.type}</b><span>{v.no}</span>
      {edit ? <span className="vdate"><DateInput value={e.date} onChange={ev => onChange(x => ({ ...x, date: ev.target.value }))} aria-label={'Date of ' + v.no} /></span> : <span>{fmtDate(v.date)}</span>}
      {changed && <><span className="chg">changed</span><button type="button" className="linkbtn" onClick={onReset}>Undo changes</button></>}</div>
    {edit ? <input className="vnarr" value={e.narration} onChange={ev => onChange(x => ({ ...x, narration: ev.target.value }))} aria-label={'Narration of ' + v.no} placeholder="Narration" />
      : <p className="vtext">{v.text}</p>}
    {edit && <datalist id={listId}>{names.map(n => <option key={n} value={n} />)}</datalist>}
    <table className="tbl">
      <thead><tr><th>Ledger</th><th className="r">Debit</th><th className="r">Credit</th>{edit && <th />}</tr></thead>
      <tbody>{e.lines.map((l, i) => { const nw = newLedgerOf(state, [l.ledger, paisa(l.dr), l.bank]); return <tr key={i}>
        <td>{edit ? <input className="vled" list={listId} value={l.ledger} onChange={ev => setLine(i, 'ledger', ev.target.value)} aria-label={'Ledger, line ' + (i + 1)} />
          : <>{l.cr && !l.dr ? <span className="to">To </span> : null}{l.ledger}</>}
          {nw && <small className="newled"> new ledger · {groupFor(l.ledger) || nw.group}</small>}</td>
        <td className="r">{edit ? <input className="vamt" type="number" min="0" step="0.01" value={l.dr} onChange={ev => setLine(i, 'dr', ev.target.value)} aria-label={'Debit, line ' + (i + 1)} /> : (+l.dr ? rs2(+l.dr) : '')}</td>
        <td className="r">{edit ? <input className="vamt" type="number" min="0" step="0.01" value={l.cr} onChange={ev => setLine(i, 'cr', ev.target.value)} aria-label={'Credit, line ' + (i + 1)} /> : (+l.cr ? rs2(+l.cr) : '')}</td>
        {edit && <td><button type="button" className="x" aria-label={'Take out line ' + (i + 1)} disabled={e.lines.length <= 2} onClick={() => onChange(x => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}>×</button></td>}
      </tr> })}</tbody>
      <tfoot><tr><td>Total{diff !== 0 && <small className="bad-text"> · off by {rs2(Math.abs(diff))}</small>}</td><td className="r">{rs2(dr)}</td><td className="r">{rs2(cr)}</td>{edit && <td />}</tr></tfoot>
    </table>
    {edit && <button type="button" className="linkbtn" onClick={() => onChange(x => ({ ...x, lines: [...x.lines, { ledger: '', dr: '', cr: diff > 0 ? String(diff) : '', ...(diff < 0 ? { dr: String(-diff) } : {}) }] }))}>+ Add a line</button>}
    {v.items?.length > 0 && <details>
      <summary>{v.items.length} item{v.items.length === 1 ? '' : 's'}</summary>
      <table className="tbl">
        <thead><tr><th>Part</th><th>Description</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Amount</th></tr></thead>
        <tbody>{v.items.map((it, i) => <tr key={i}><td>{it.part}</td><td>{it.name}{it.note ? <small className="muted"> · {it.note}</small> : null}</td><td className="r">{it.qty}</td><td className="r">{rs2(it.rate)}</td><td className="r">{rs2(it.amount)}</td></tr>)}</tbody>
      </table>
    </details>}
  </section>
}
