// Ask before posting: when an action will make vouchers (a sales invoice, a credit note, a purchase entry, a purchase
// return or shortage claim, the receipt of a cash sale), show them first — ledgers, Dr / Cr, items — and post only on
// "Post". Actions that make no voucher run straight away.
//   const { post, modal } = usePost();  ...  post('approve', [id, opts], { done })  ...  {modal}
import { useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { simulate, previewVouchers, newLedgerOf } from '@shared/store/preview.js'
import { rs2, fmtDate } from '@shared/lib/format.js'
import { Btn } from './ui.jsx'

export function usePost() {
  const { state, user, actions } = useStore()
  const [ask, setAsk] = useState(null) // { name, args, done, vouchers, problem }

  const go = async (name, args, done) => {
    const ok = await actions[name](...args)
    if (ok && done) done()
    return ok
  }
  const post = (name, args, { done } = {}) => {
    let vouchers = [], problem = ''
    try { vouchers = previewVouchers(state, simulate(state, user, name, args).after) } catch (e) { problem = e.message || String(e) }
    if (!problem && !vouchers.length) return go(name, args, done) // nothing gets posted: no need to ask
    setAsk({ name, args, done, vouchers, problem })
    return false
  }
  const close = () => setAsk(null)
  const fresh = ask ? [...new Map(ask.vouchers.filter(v => v.named).flatMap(v => v.lines.map(l => newLedgerOf(state, [l.ledger, l.dr]))).filter(Boolean).map(x => [x.name, x])).values()] : []
  const modal = ask && <div className="veil postask" role="dialog" aria-modal="true" aria-label="Post these vouchers?" onClick={close}>
    <div className="postbox" onClick={e => e.stopPropagation()}>
      <header>
        <h2>{ask.problem ? 'This can\'t be posted yet' : ask.vouchers.length === 1 ? `Post this ${ask.vouchers[0].type.toLowerCase()} voucher?` : `Post these ${ask.vouchers.length} vouchers?`}</h2>
        <button className="x" aria-label="Close" onClick={close}>×</button>
      </header>
      <div className="body">
        {ask.problem && <p className="postproblem"><b>Couldn't do that: </b>{ask.problem}</p>}
        {ask.vouchers.map(v => <VoucherCard key={v.no} v={v} isNew={l => v.named ? newLedgerOf(state, [l.ledger, l.dr]) : null} />)}
        {fresh.length > 0 && <p className="notice small">Posting also creates {fresh.length === 1 ? 'a new ledger' : fresh.length + ' new ledgers'}: {fresh.map(x => <span key={x.name}><b>{x.name}</b> under {x.group}; </span>)}check the names before you post.</p>}
        {!ask.problem && <p className="muted small">Voucher numbers are given when they post. They go to the books too (as Karobar vouchers) and can't be changed there — a mistake is put right with a return or a note.</p>}
      </div>
      <footer>
        <Btn onClick={close}>{ask.problem ? 'Close' : 'Cancel'}</Btn>
        {!ask.problem && <Btn kind="primary" autoFocus onClick={() => { const a = ask; setAsk(null); go(a.name, a.args, a.done) }}>
          {fresh.length ? `Create ${fresh.length} ledger${fresh.length === 1 ? '' : 's'} and post` : ask.vouchers.length === 1 ? `Post ${ask.vouchers[0].type.split(' (')[0].toLowerCase()} voucher` : `Post ${ask.vouchers.length} vouchers`}</Btn>}
      </footer>
    </div>
  </div>
  return { post, modal }
}

function VoucherCard({ v, isNew }) {
  const dr = v.lines.reduce((t, l) => t + l.dr, 0), cr = v.lines.reduce((t, l) => t + l.cr, 0)
  return <section className="vcard">
    <div className="vhead"><b>{v.type}</b><span>{v.no}</span><span>{fmtDate(v.date)}</span></div>
    <p className="vtext">{v.text}</p>
    <table className="tbl">
      <thead><tr><th>Ledger</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
      <tbody>{v.lines.map((l, i) => <tr key={i}><td>{l.cr && !l.dr ? <span className="to">To </span> : null}{l.ledger}{isNew(l) && <small className="newled"> new ledger · {isNew(l).group}</small>}</td><td className="r">{l.dr ? rs2(l.dr) : ''}</td><td className="r">{l.cr ? rs2(l.cr) : ''}</td></tr>)}</tbody>
      <tfoot><tr><td>Total</td><td className="r">{rs2(dr)}</td><td className="r">{rs2(cr)}</td></tr></tfoot>
    </table>
    {v.items?.length > 0 && <details>
      <summary>{v.items.length} item{v.items.length === 1 ? '' : 's'}</summary>
      <table className="tbl">
        <thead><tr><th>Part</th><th>Description</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Amount</th></tr></thead>
        <tbody>{v.items.map((it, i) => <tr key={i}><td>{it.part}</td><td>{it.name}{it.note ? <small className="muted"> · {it.note}</small> : null}</td><td className="r">{it.qty}</td><td className="r">{rs2(it.rate)}</td><td className="r">{rs2(it.amount)}</td></tr>)}</tbody>
      </table>
    </details>}
  </section>
}
