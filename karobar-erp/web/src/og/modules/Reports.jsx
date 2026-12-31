import { useMemo, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { CATEGORIES, REPORTS } from './reports/defs.js'
import { takeIntent } from '../lib/intent.js'
import { rs, num, fmtDate, addDays, todayISO, short } from '@shared/lib/format.js'
import { Btn, Badge, Empty } from '../components/ui.jsx'
import { BarChart, HBarChart, LineChart, PieChart } from '../components/Charts.jsx'
import { buildChart } from './reports/charts.js'

const KINDS = [['bar', 'Bar'], ['hbar', 'Horizontal'], ['line', 'Line'], ['pie', 'Pie'], ['table', 'Table only']]
const DRAW = { bar: BarChart, hbar: HBarChart, line: LineChart, pie: PieChart }

const VKEY = 'karobar-erp-v1:report-visits'
const readVisits = () => { try { return JSON.parse(localStorage.getItem(VKEY)) || {} } catch { return {} } }
const RANGES = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['month', 'This month'], ['all', 'All time']]
const toRange = (k, first) => { const t = todayISO(); return k === 'month' ? { from: t.slice(0, 8) + '01', to: t } : k === 'all' ? { from: first, to: t } : { from: addDays(t, -Number(k) + 1), to: t } }
const available = r => !r.run.isNA

export default function Reports({ report }) {
  const [cat, setCat] = useState('all'), [q, setQ] = useState(''), [onlyData, setOnlyData] = useState(false)
  const [open, setOpen] = useState(() => (report && REPORTS.some(r => r.id === report) ? report : null) || REPORTS.find(r => takeIntent('report:' + r.name))?.id || null), [visits, setVisits] = useState(readVisits)
  const counts = useMemo(() => Object.fromEntries(CATEGORIES.map(([id]) => { const rs = REPORTS.filter(r => r.cat === id); return [id, [rs.length, rs.filter(available).length]] })), [])
  const catName = Object.fromEntries(CATEGORIES)
  const list = REPORTS.filter(r => (cat === 'all' || r.cat === cat) && (!onlyData || available(r)) && (!q || (r.name + ' ' + catName[r.cat]).toLowerCase().includes(q.toLowerCase())))
  const visit = r => { const v = { ...visits, [r.id]: new Date().toISOString() }; setVisits(v); try { localStorage.setItem(VKEY, JSON.stringify(v)) } catch { /* ignore */ } setOpen(r.id) }

  if (open) return <ReportView report={REPORTS.find(r => r.id === open)} catName={catName} onBack={() => setOpen(null)} />

  const withData = REPORTS.filter(available).length
  return <div className="page">
    <div className="ph">
      <div><h1>Reports centre</h1><p className="muted">{REPORTS.length} reports in {CATEGORIES.length} categories, laid out like Zoho. {withData} run on this business's data; the rest say what they'd need.</p></div>
    </div>
    <div className="rc">
      <nav className="rc-cats" aria-label="Report categories">
        <p className="lab">Report category</p>
        <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>All reports <i>{REPORTS.length}</i></button>
        {CATEGORIES.map(([id, name]) => <button key={id} className={(cat === id ? 'on ' : '') + (counts[id][1] ? '' : 'dim')} onClick={() => setCat(id)}>{name} <i>{counts[id][1]}/{counts[id][0]}</i></button>)}
      </nav>
      <div className="rc-list">
        <div className="filters">
          <input className="search" type="search" placeholder="Search reports" value={q} onChange={e => setQ(e.target.value)} aria-label="Search reports" />
          <label className="tog"><input type="checkbox" checked={onlyData} onChange={e => setOnlyData(e.target.checked)} /> Only reports with data</label>
          <select className="rc-catsel" value={cat} onChange={e => setCat(e.target.value)} aria-label="Report category"><option value="all">All categories</option>{CATEGORIES.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
        </div>
        <div className="scroll"><table className="tbl stack">
          <thead><tr><th>Report name</th><th>Report category</th><th>Created by</th><th>Last visited</th></tr></thead>
          <tbody>{list.map(r => <tr key={r.id} className={'click ' + (available(r) ? '' : 'na')} onClick={() => visit(r)}>
            <td><b>{r.name}</b>{r.added && <> <Badge tone="info">Nepal</Badge></>}{!available(r) && <> <Badge tone="mute">{r.saas ? 'SaaS only' : r.hajiri ? 'HajiriKhata' : 'No data'}</Badge></>}</td>
            <td>{catName[r.cat]}</td><td className="muted">System generated</td>
            <td className="muted">{visits[r.id] ? new Date(visits[r.id]).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}</td>
          </tr>)}</tbody>
        </table></div>
        {!list.length && <Empty>No reports match.</Empty>}
      </div>
    </div>
  </div>
}

function fmt(v, type) {
  if (v == null || v === '') return ''
  if (type === 'money') return rs(v)
  if (type === 'num') return num(v)
  if (type === 'pct') return isFinite(v) ? v.toFixed(1) + '%' : '—'
  if (type === 'date') return fmtDate(v)
  if (type === 'days') return v >= 999 ? '—' : v + ' d'
  return String(v)
}
const numeric = t => t === 'money' || t === 'num'

function ReportView({ report, catName, onBack }) {
  const { state: s } = useStore()
  const [range, setRange] = useState('30'), [kind, setKind] = useState(null), [sort, setSort] = useState(null), [filter, setFilter] = useState(''), [copied, setCopied] = useState(false)
  const out = useMemo(() => { try { const first = s.docs.reduce((m, d) => d.date < m ? d.date : m, todayISO()); return report.run(s, toRange(range, first)) } catch (e) { return { na: 'Report failed: ' + e.message } } }, [report, s, range])
  const cols = out.cols || []
  let rows = out.rows || []
  if (out.filterBy && filter) rows = rows.filter(r => r[out.filterBy] === filter)
  if (sort) { const [k, dir] = sort; rows = [...rows].sort((a, b) => { const x = a[k], y = b[k]; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''))) * dir }) }
  const totals = out.total && Object.fromEntries(cols.filter(c => numeric(c[2])).map(c => [c[1], rows.reduce((a, r) => a + (+r[c[1]] || 0), 0)]))
  const chart = useMemo(() => out.na ? null : buildChart(report.name, { ...out, rows }, !!filter), [out, rows, filter, report])
  const type = kind || chart?.type, Draw = DRAW[type]
  const cfmt = chart?.money ? rs : num, cshort = chart?.money ? short : v => Math.abs(v) >= 1e5 ? (v / 1e5).toFixed(1) + ' L' : num(v)
  const copy = () => {
    const esc = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v
    const csv = [cols.map(c => c[0]), ...rows.map(r => cols.map(c => r[c[1]] ?? ''))].map(l => l.map(esc).join(',')).join('\n')
    navigator.clipboard?.writeText(csv).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800) }).catch(() => {})
  }

  return <div className="page">
    <div className="ph">
      <div><button className="back" onClick={onBack}>← All reports</button><h1>{report.name}</h1><p className="muted">{catName[report.cat]} · {s.company.name}</p></div>
      {!out.na && <div className="row">
        <select value={range} onChange={e => setRange(e.target.value)} aria-label="Date range">{RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {out.filterBy && <select value={filter} onChange={e => setFilter(e.target.value)} aria-label="Filter"><option value="">All {cols.find(c => c[1] === out.filterBy)?.[0].toLowerCase()}s</option>{[...new Set((out.rows || []).map(r => r[out.filterBy]))].sort().map(v => <option key={v}>{v}</option>)}</select>}
        <Btn onClick={copy}>{copied ? 'Copied' : 'Copy as CSV'}</Btn>
      </div>}
    </div>

    {out.na ? <div className="na-box"><h3>No data for this report</h3><p>{out.na}</p><Btn onClick={onBack}>Back to reports</Btn></div> : <>
      {out.note && <p className="info">{out.note}</p>}
      {out.tiles && <div className="stats">{rows.map(r => <div className="stat" key={r.k}><span className="lab">{r.k}</span><b>{r.v}</b><small>{r.m}</small></div>)}</div>}
      {chart?.hint && <p className="muted">{chart.hint}</p>}
      {chart?.series && <div className="card chartcard">
        <header><h3>{chart.title || report.name}</h3>
          <div className="seg" role="group" aria-label="Chart type">{KINDS.map(([k, l]) => <button key={k} className={type === k ? 'on' : ''} disabled={k === 'pie' && !chart.canPie} onClick={() => setKind(k)}>{l}</button>)}</div>
        </header>
        {Draw ? <Draw data={chart} fmt={cfmt} short={cshort} /> : <p className="muted small">Chart hidden — showing the table only.</p>}
      </div>}
      <div className="scroll"><table className="tbl report">
        <thead><tr>{cols.map(([l, k, t]) => <th key={k + l} className={numeric(t) || t === 'pct' || t === 'days' ? 'r' : ''}>
          <button onClick={() => setSort(sort?.[0] === k ? [k, -sort[1]] : [k, numeric(t) || t === 'pct' || t === 'days' ? -1 : 1])}>{l}{sort?.[0] === k ? (sort[1] > 0 ? ' ↑' : ' ↓') : ''}</button></th>)}</tr></thead>
        <tbody>{rows.slice(0, 500).map((r, i) => <tr key={i} className={(r.strong ? 'strong ' : '') + (r.warn ? 'warnrow' : '')}>
          {cols.map(([l, k, t]) => <td key={k + l} className={numeric(t) || t === 'pct' || t === 'days' ? 'r' : ''}>{fmt(r[k], t)}</td>)}</tr>)}</tbody>
        {totals && <tfoot><tr className="big">{cols.map(([l, k, t], i) => <td key={k + l} className={numeric(t) ? 'r' : ''}>{i === 0 ? 'Total' : numeric(t) ? fmt(totals[k], t) : ''}</td>)}</tr></tfoot>}
      </table></div>
      {!rows.length && <Empty>Nothing to show{range !== 'all' ? ' in this date range — try All time' : ''}.</Empty>}
      {rows.length > 500 && <p className="muted small">Showing first 500 of {rows.length} rows.</p>}
    </>}
  </div>
}
