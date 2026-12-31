// PDC: a customer's cheques not yet cleared. Shown next to the outstanding everywhere, never taken off it.
import { useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { pdcOf } from '@shared/store/calc.js'
import { rs, fmtDate } from '@shared/lib/format.js'

/** one line: "PDC Rs 30,000 · 2 cheques" with the cheques under it on a tap */
export function PdcLine({ partnerId, state, compact }) {
  const store = useStore()
  const s = state || store?.state
  const [open, setOpen] = useState(false)
  if (!s || !partnerId) return null
  const { list, total } = pdcOf(s, partnerId)
  if (!list.length) return null
  return <div className={'pdcline' + (compact ? ' compact' : '')}>
    <button type="button" className="pdc-sum" onClick={() => setOpen(!open)} aria-expanded={open}>
      <b>PDC {rs(total)}</b> · {list.length} cheque{list.length === 1 ? '' : 's'} not cleared — not counted as paid {open ? '▴' : '▾'}
    </button>
    {open && <table className="tbl pdc-list"><thead><tr><th>Cheque</th><th>Bank</th><th>Cheque date</th><th>Status</th><th className="r">Amount</th></tr></thead>
      <tbody>{list.map(p => <tr key={p.id}><td>{p.cheque.no || '—'}</td><td>{p.cheque.bank || '—'}</td><td>{p.cheque.date ? fmtDate(p.cheque.date) : '—'}</td><td>{p.cheque.status || 'In hand'}</td><td className="r">{rs(p.amount)}</td></tr>)}</tbody></table>}
  </div>
}
