// Hit: what each entry on the business side changed and where — accounts, the customer's balance and stock, before and after.
import { useMemo, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { hitLog } from '@shared/store/hit.js'
import { rs, fmtDate } from '@shared/lib/format.js'
import { Search, Empty } from '../components/ui.jsx'

const money = n => (n < 0 ? '−' : '') + rs(Math.abs(n))
const dc = n => (Math.abs(n) < 0.005 ? '0' : `${rs(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`)
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n)

function summary(e) {
  return [...e.parties.map(p => `${p.name} ${p.change > 0 ? 'owes more' : 'owes less'}`), ...e.accounts.map(a => `${a.name} ${a.change > 0 ? 'Dr' : 'Cr'}`), ...e.stock.map(x => `${x.code} ${signed(x.change)}`)].join(' · ')
}

export default function Hit() {
  const { state: s } = useStore()
  const all = useMemo(() => hitLog(s), [s])
  const [q, setQ] = useState(''), [open, setOpen] = useState(null), [show, setShow] = useState(60)
  const ql = q.trim().toLowerCase()
  const list = ql ? all.filter(e => (e.ref + ' ' + (e.text || '') + ' ' + summary(e)).toLowerCase().includes(ql)) : all
  return <div className="page">
    <p className="muted">Every entry on the Sales and Purchase side, newest first, with what it changed: each account's balance, what the customer owes, and each part's stock, before and after. Books vouchers have their own Hit column in the Day Book.</p>
    <div className="filters"><Search value={q} onChange={v => { setQ(v); setShow(60) }} placeholder="Find by number, customer, account or part no." /></div>
    <div className="scroll"><table className="tbl hit-log">
      <thead><tr><th>Date</th><th>Entry</th><th>What it was</th><th>Hit</th></tr></thead>
      <tbody>{list.slice(0, show).map(e => <HitRow key={e.ref} e={e} open={open === e.ref} onToggle={() => setOpen(open === e.ref ? null : e.ref)} />)}</tbody>
    </table></div>
    {!list.length && <Empty>{q ? 'Nothing matches.' : 'Nothing entered yet. Make a sale, receipt or purchase and it shows here.'}</Empty>}
    {list.length > show && <p className="c"><button className="linkbtn" onClick={() => setShow(show + 60)}>Show more ({list.length - show} left)</button></p>}
  </div>
}

function HitRow({ e, open, onToggle }) {
  return <>
    <tr className={'click' + (open ? ' row-hi' : '')} onClick={onToggle}>
      <td className="nowrap">{fmtDate(e.date)}</td><td className="nowrap"><b>{e.ref}</b></td><td>{e.text || ''}</td>
      <td className="hit-sum">{open ? '▾ ' : '▸ '}{summary(e)}</td>
    </tr>
    {open && <tr className="hit-detail"><td colSpan={4}>
      {e.parties.length > 0 && <table className="tbl mini"><thead><tr><th>Customer</th><th className="r">Owed before</th><th className="r">This entry</th><th className="r">Owed after</th></tr></thead>
        <tbody>{e.parties.map(p => <tr key={p.name}><td>{p.name}</td><td className="r">{money(p.before)}</td><td className={'r ' + (p.change > 0 ? 'up' : 'down')}>{p.change > 0 ? '+' : '−'}{rs(Math.abs(p.change))}</td><td className="r"><b>{money(p.after)}</b></td></tr>)}</tbody></table>}
      {e.accounts.length > 0 && <table className="tbl mini"><thead><tr><th>Account</th><th className="r">Before</th><th className="r">This entry</th><th className="r">After</th></tr></thead>
        <tbody>{e.accounts.map(a => <tr key={a.name}><td>{a.name}</td><td className="r">{dc(a.before)}</td><td className={'r ' + (a.change > 0 ? 'up' : 'down')}>{rs(Math.abs(a.change))} {a.change > 0 ? 'Dr' : 'Cr'}</td><td className="r"><b>{dc(a.after)}</b></td></tr>)}</tbody></table>}
      {e.stock.length > 0 && <table className="tbl mini"><thead><tr><th>Part</th><th>Godown</th><th className="r">Stock before</th><th className="r">This entry</th><th className="r">Stock after</th></tr></thead>
        <tbody>{e.stock.map(x => <tr key={x.itemId + x.godown}><td><b>{x.code}</b> {x.name}</td><td>{x.godown}</td><td className="r">{x.before} {x.unit}</td><td className={'r ' + (x.change > 0 ? 'up' : 'down')}>{signed(x.change)} {x.unit}</td><td className="r"><b>{x.after} {x.unit}</b></td></tr>)}</tbody></table>}
    </td></tr>}
  </>
}
