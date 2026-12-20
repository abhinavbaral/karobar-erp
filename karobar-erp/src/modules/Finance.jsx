import { useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { journal, trialBalance, docTotals, landed } from '../store/calc.js'
import { rs, fmtDate, sum, todayISO } from '../lib/format.js'
import { Tabs, Stat, Search } from '../components/ui.jsx'

export default function Finance() {
  const { state: s } = useStore()
  const [tab, setTab] = useState('day'), [q, setQ] = useState('')
  const J = useMemo(() => journal(s), [s]), TB = useMemo(() => trialBalance(s), [s])
  const month = todayISO().slice(0, 7)
  const out = sum(s.docs.filter(d => d.kind === 'INV' && d.opening == null && d.date.startsWith(month)), d => docTotals(d, s.company.vat).tax)
  const inp = sum(s.imports.filter(i => i.stage === 'Received' && i.receivedOn?.startsWith(month)), i => landed(s, i).vatPaid)
  const cash = TB.find(a => a.name === 'Cash in Hand'), bank = TB.find(a => a.name === 'Bank — NIC Asia')
  const rows = J.filter(j => !q || (j.ref + j.text).toLowerCase().includes(q.toLowerCase()))

  return <div className="page">
    <div className="ph"><div><h1>Accounts</h1><p className="muted">Every invoice, receipt and import receipt posts its own double entry — nobody keys a journal twice. This is the part LekhaKhata could own.</p></div></div>
    <div className="stats">
      <Stat label="Cash in hand" value={rs((cash?.dr || 0) - (cash?.cr || 0))} />
      <Stat label="Bank (NIC Asia)" value={rs((bank?.dr || 0) - (bank?.cr || 0))} sub="receipts only in demo" />
      <Stat label="Output VAT this month" value={rs(out)} />
      <Stat label="Input VAT this month" value={rs(inp)} sub={'Net payable ' + rs(out - inp)} tone={out - inp > 0 ? 'down' : ''} />
    </div>
    <Tabs value={tab} onChange={setTab} tabs={[['day', 'Day book'], ['tb', 'Trial balance'], ['vat', 'VAT summary']]} />
    {tab === 'day' && <>
      <Search value={q} onChange={setQ} placeholder="Voucher or party" />
      <div className="journal">{rows.slice(0, 50).map((j, i) => <div className="jv" key={i}>
        <div className="jh"><b>{j.ref}</b><span>{j.text}</span><span className="muted">{fmtDate(j.date)}</span></div>
        <table className="tbl mini"><tbody>{j.lines.filter(l => l[1] || l[2]).map(([a, dr, cr], k) => <tr key={k}><td className={cr ? 'indent' : ''}>{cr ? 'To ' : ''}{a}</td><td className="r">{dr ? rs(dr) : ''}</td><td className="r">{cr ? rs(cr) : ''}</td></tr>)}</tbody></table>
      </div>)}</div>
    </>}
    {tab === 'tb' && <div className="scroll"><table className="tbl">
      <thead><tr><th>Ledger</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
      <tbody>{TB.map(a => <tr key={a.name}><td>{a.name}</td><td className="r">{a.dr ? rs(a.dr) : ''}</td><td className="r">{a.cr ? rs(a.cr) : ''}</td></tr>)}</tbody>
      <tfoot><tr className="big"><td>Total</td><td className="r">{rs(sum(TB, a => a.dr))}</td><td className="r">{rs(sum(TB, a => a.cr))}</td></tr></tfoot>
    </table></div>}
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
