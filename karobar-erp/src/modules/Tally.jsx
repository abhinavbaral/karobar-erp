import { useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { REQ } from '../../server/tally/requests.js'
import { parseTally, mergeTally, readFileText } from '../tally/parse.js'
import { buildFromTally, detectDebitNegative, guessKind, KINDS } from '../tally/map.js'
import { makeSeed } from '../store/seed.js'
import { rs, short, todayISO, addDays, fmtDate } from '../lib/format.js'
import { Btn, Card, Badge, Field, Empty } from '../components/ui.jsx'

const ask = async xml => {
  const r = await fetch('api/tally/request', { method: 'POST', body: xml, headers: { 'Content-Type': 'text/xml' } })
  const t = await r.text()
  if (!r.ok) { let m = t; try { m = JSON.parse(t).error } catch { /* not json */ } throw new Error(m) }
  return parseTally(t)
}

export default function Tally({ go }) {
  const { state: s, replaceState, reset } = useStore()
  const [mode, setMode] = useState('live')
  const [health, setHealth] = useState(null), [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const [company, setCompany] = useState(''), [from, setFrom] = useState(addDays(todayISO(), -89)), [to, setTo] = useState(todayISO())
  const [data, setData] = useState(null), [files, setFiles] = useState([])
  const [typeMap, setTypeMap] = useState({}), [debitNeg, setDebitNeg] = useState(true)

  const testConn = async () => {
    setBusy('Checking Tally…'); setErr(''); setHealth(null)
    try {
      const r = await fetch('api/tally/health'), j = await r.json().catch(() => ({ ok: false, error: 'No Tally link on this server' }))
      if (!j.ok) throw new Error(j.error)
      setHealth(j); setCompany(j.companies[0] || '')
    } catch (e) {
      setErr(/Failed to fetch|No Tally link|Unexpected token|JSON/i.test(e.message)
        ? 'This copy of Karobar Khata has no Tally link — it only works when Karobar Khata runs on your office PC (npm run dev or npm start). Use "From Tally XML files" here instead.'
        : e.message)
    }
    setBusy('')
  }
  const fetchLive = async () => {
    setErr(''); setData(null)
    try {
      const parts = []
      for (const [label, req] of [['groups', REQ.groups(company)], ['ledgers', REQ.ledgers(company)], ['stock items', REQ.stockItems(company)], ['Day Book', REQ.dayBook(company, from, to)]]) {
        setBusy(`Reading ${label} from Tally…`); parts.push(await ask(req))
      }
      prepare(mergeTally(parts))
    } catch (e) { setErr(e.message) }
    setBusy('')
  }
  const readFiles = async list => {
    setErr(''); setData(null); setBusy('Reading files…')
    try {
      const parts = []
      for (const f of list) parts.push(parseTally(await readFileText(f)))
      setFiles([...list].map(f => f.name))
      const merged = mergeTally(parts)
      if (!company && merged.companies[0]) setCompany(merged.companies[0].name)
      const dates = merged.vouchers.map(v => v.date).sort()
      if (dates.length) { setFrom(dates[0]); setTo(dates[dates.length - 1]) }
      prepare(merged)
    } catch (e) { setErr(e.message) }
    setBusy('')
  }
  const prepare = d => {
    setData(d)
    setTypeMap(Object.fromEntries([...new Set(d.vouchers.map(v => v.type))].map(t => [t, guessKind(t)])))
    setDebitNeg(detectDebitNegative(d))
  }

  const result = useMemo(() => data && buildFromTally(data, { company: company || data.companies[0]?.name || 'Tally company', typeMap, debitNegative: debitNeg, from, to }, makeSeed()), [data, typeMap, debitNeg, from, to, company])
  const typeCounts = useMemo(() => data ? Object.entries(data.vouchers.reduce((a, v) => { if (v.date >= from && v.date <= to) a[v.type] = (a[v.type] || 0) + 1; return a }, {})).sort((a, b) => b[1] - a[1]) : [], [data, from, to])
  const load = () => { replaceState(result.state, `Loaded Tally data: ${result.state.company.name} (${result.counts.invoices} invoices, ${result.counts.customers} customers)`); go('cockpit') }

  return <div className="page">
    <div className="ph"><div><h1>Tally</h1><p className="muted">Bring your Tally company into Karobar Khata — customers and balances, stock, sales, receipts and payments — and check the totals match before anything changes.</p></div></div>

    {s.source?.kind === 'tally'
      ? <p className="info">Showing Tally data: <b>{s.source.company}</b>, {fmtDate(s.source.from)} → {fmtDate(s.source.to)}, loaded {new Date(s.source.loadedAt).toLocaleString('en-GB')}. <button className="linkbtn" onClick={reset}>Switch back to sample data</button></p>
      : <p className="muted small">Karobar Khata is showing sample data now.</p>}

    <div className="seg big" role="tablist">{[['live', 'Live from Tally'], ['file', 'From Tally XML files']].map(([k, l]) => <button key={k} className={mode === k ? 'on' : ''} onClick={() => { setMode(k); setErr('') }}>{l}</button>)}</div>

    {mode === 'live' ? <Card title="1. Connect">
      <ol className="steps-text">
        <li>In TallyPrime, press <b>F1 (Help) → Settings → Connectivity</b> and set <b>TallyPrime acts as</b> to <b>Server</b> (or Both), port <b>9000</b>. Keep the company open.</li>
        <li>Run Karobar Khata on the same PC or office network (<code>npm run dev</code>, or <code>npm start</code> after a build). If Tally is on another PC, start it with <code>TALLY_URL=http://that-pc:9000</code>.</li>
      </ol>
      <div className="row"><Btn kind="primary" onClick={testConn} disabled={!!busy}>Test connection</Btn>
        {health && <span className="okline">Tally answered at {health.tally} · {health.companies.length} open compan{health.companies.length === 1 ? 'y' : 'ies'}</span>}</div>
      {health && <div className="form2">
        <Field label="Company"><select value={company} onChange={e => setCompany(e.target.value)}>{health.companies.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Vouchers from"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
        <Field label="to"><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field>
        <div className="row end"><Btn kind="primary" onClick={fetchLive} disabled={!!busy || !company}>Read from Tally</Btn></div>
      </div>}
    </Card> : <Card title="1. Choose files">
      <ol className="steps-text">
        <li>In Tally: <b>Display More Reports → List of Accounts</b>, press <b>Alt+E (Export)</b>, format <b>XML</b>. Do this once for ledgers and once for stock items (Ctrl+I in List of Accounts switches to inventory masters).</li>
        <li>Then <b>Day Book</b> for your period (Alt+F2 to set dates) → <b>Alt+E</b> → XML.</li>
        <li>Pick all the files together below. UTF-16 files from Tally are fine.</li>
      </ol>
      <label className="drop"><input type="file" accept=".xml,text/xml" multiple onChange={e => e.target.files.length && readFiles(e.target.files)} />
        <span><b>Choose Tally XML files</b><small>{files.length ? files.join(', ') : 'Masters + Day Book, any order'}</small></span></label>
    </Card>}

    {busy && <p className="info">{busy}</p>}
    {err && <p className="warn">{err}</p>}

    {result && <>
      <Card title="2. What Tally sent">
        <div className="stats">{[['Customers', result.counts.customers], ['Suppliers', result.counts.suppliers], ['Stock items', result.counts.items], ['Sales invoices', result.counts.invoices], ['Receipts', result.counts.receipts], ['Payments', result.counts.payments]].map(([l, v]) => <div className="stat" key={l}><span className="lab">{l}</span><b>{v}</b></div>)}</div>
        <h4>Voucher types in {fmtDate(from)} → {fmtDate(to)}</h4>
        <p className="muted small">Your Tally may name its voucher types differently ("Sales VAT", "Counter Sale"). Tell Karobar Khata what each one is.</p>
        {typeCounts.length ? <div className="scroll"><table className="tbl"><thead><tr><th>Tally voucher type</th><th className="r">Count</th><th>Treat as</th></tr></thead>
          <tbody>{typeCounts.map(([t, c]) => <tr key={t}><td><b>{t}</b></td><td className="r">{c}</td><td>
            <select value={typeMap[t]} onChange={e => setTypeMap({ ...typeMap, [t]: e.target.value })} aria-label={'Treat ' + t + ' as'}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td></tr>)}</tbody></table></div>
          : <Empty>No vouchers in this period.</Empty>}
        <label className="check inline"><input type="checkbox" checked={debitNeg} onChange={e => setDebitNeg(e.target.checked)} />
          <span><b>Debit balances are negative in this data</b><small>Tally's normal XML. Detected automatically — only change it if the checks below are the wrong way round.</small></span></label>
      </Card>

      <Card title="3. Check against Tally">
        <div className="checks-tbl">{result.checks.map(c => <div key={c.label} className={c.ok ? 'ok' : 'bad'}>
          <span>{c.ok ? '✓' : '✗'}</span><b>{c.label}</b><span>Tally <b>{rs(c.tally)}</b></span><span>Karobar Khata <b>{rs(c.erp)}</b></span>
        </div>)}</div>
        {result.warn.length > 0 && <ul className="warnlist">{result.warn.map(w => <li key={w}>{w}</li>)}</ul>}
        {Object.keys(result.skipped).length > 0 && <p className="muted small">Left out: {Object.entries(result.skipped).map(([t, n]) => `${n} × ${t}`).join(' · ')}</p>}
        <h4>First customers</h4>
        <div className="scroll"><table className="tbl"><thead><tr><th>Customer</th><th>Tally group</th><th className="r">Tally closing</th></tr></thead>
          <tbody>{result.state.partners.filter(p => p.type === 'C' && p.tally).slice(0, 8).map(p => <tr key={p.id}><td>{p.name}</td><td>{p.tally.parent}</td><td className="r">{rs(debitNeg ? -p.tally.closing : p.tally.closing)} {(debitNeg ? -p.tally.closing : p.tally.closing) >= 0 ? 'Dr' : 'Cr'}</td></tr>)}</tbody></table></div>
      </Card>

      <div className="endbar">
        {!result.checks.every(c => c.ok) && <span className="muted small">Some totals don't match — you can still load and look, but check the voucher types first.</span>}
        <Btn kind="primary" onClick={load}>Load into Karobar Khata</Btn>
      </div>
    </>}
  </div>
}
