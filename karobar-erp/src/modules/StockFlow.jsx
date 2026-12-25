// Stock in (owner / supervisor: typed or from Excel) and Stock approvals (store keeper's stock out and stock back,
// which the supervisor approves, rejects or sends to the owner).
import { useMemo, useState } from 'react'
import { useStore, STOCK_DECIDERS, STOCK_IN_TYPES } from '../store/store.jsx'
import { godownList, godownName, mainGodown, unitList, unitOf } from '../store/stock.js'
import { rs, rs2, fmtDate, sum } from '../lib/format.js'
import { Btn, Badge, Drawer, Field, Empty } from '../components/ui.jsx'

const blankRow = () => ({ key: Math.random().toString(36).slice(2), code: '', qty: '', rate: '' })
const itemByCode = (s, code) => s.items.find(i => i.code.toLowerCase() === String(code || '').trim().toLowerCase())

// ── Stock in ────────────────────────────────────────────────────────────────────
export function StockIn() {
  const { state: s, user, actions } = useStore()
  const can = STOCK_DECIDERS.includes(user.role)
  const [f, setF] = useState(() => ({ godown: mainGodown(s).id, type: 'other', note: '', rows: [blankRow(), blankRow(), blankRow()] }))
  const [imp, setImp] = useState(null) // Excel preview
  const set = p => setF(x => ({ ...x, ...p }))
  const setRow = (k, p) => setF(x => ({ ...x, rows: x.rows.map(r => (r.key === k ? { ...r, ...p } : r)) }))
  const used = f.rows.filter(r => r.code || r.qty)
  const total = sum(used, r => (+r.qty || 0) * (+r.rate || 0))
  const save = () => {
    if (actions.stockIn({ godown: f.godown, type: f.type, note: f.note, lines: used.map(r => ({ code: r.code, qty: r.qty, rate: r.rate })) }))
      setF(x => ({ ...x, note: '', rows: [blankRow(), blankRow(), blankRow()] }))
  }
  if (!can) return <Empty>Only the owner or the supervisor takes stock in. Store keepers pack orders and enter returns — those come to the supervisor for approval.</Empty>

  return <>
    <datalist id="partcodes">{s.items.map(i => <option key={i.id} value={i.code}>{i.name}</option>)}</datalist>
    <div className="card">
      <div className="row between wrap"><h3 style={{ margin: 0 }}>New stock in</h3>
        <div className="row gap"><Btn onClick={() => downloadTemplate(s)}>Excel template</Btn>
          <label className="btn ghost">Import Excel…<input type="file" accept=".xlsx,.xls,.csv" hidden onChange={e => { const file = e.target.files[0]; e.target.value = ''; file && readSheet(s, file).then(setImp).catch(err => alert('Could not read that file: ' + err.message)) }} /></label></div>
      </div>
      <div className="form3" style={{ marginTop: 12 }}>
        <Field label="Into godown"><select value={f.godown} onChange={e => set({ godown: e.target.value })}>{godownList(s).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
        <Field label="Type" hint={f.type === 'opening' ? 'Stock you already had when you started on Karobar — counts as opening balance' : 'Goods taken in without a purchase order — posted to Stock Adjustment'}>
          <div className="seg" role="group" aria-label="Stock in type">{STOCK_IN_TYPES.map(([k, l]) => <button key={k} type="button" className={f.type === k ? 'on' : ''} onClick={() => set({ type: k })}>{l}</button>)}</div></Field>
        <Field label="Note"><input value={f.note} onChange={e => set({ note: e.target.value })} placeholder="e.g. found in Birtamode count, local purchase from …" /></Field>
      </div>
      <div className="tablewrap"><table className="tbl">
        <thead><tr><th>Part no.</th><th>Name</th><th className="r">In {godownName(s, f.godown)} now</th><th className="r">Qty</th><th className="r">Rate (cost)</th><th className="r">Amount</th><th /></tr></thead>
        <tbody>{f.rows.map(r => { const it = itemByCode(s, r.code)
          return <tr key={r.key}>
            <td><input list="partcodes" value={r.code} onChange={e => { const c = e.target.value, x = itemByCode(s, c); setRow(r.key, { code: c, rate: r.rate === '' && x ? String(Math.round((x.cost || 0) * 100) / 100) : r.rate }) }} aria-label="Part no." placeholder="Type or pick" /></td>
            <td>{it ? it.name : r.code ? <span className="bad">Not a stock item</span> : <span className="muted">—</span>}</td>
            <td className="r">{it ? `${it.stock[f.godown] || 0} ${unitOf(s, it).symbol}` : ''}</td>
            <td className="r"><input className="num" inputMode="decimal" value={r.qty} onChange={e => setRow(r.key, { qty: e.target.value })} aria-label="Quantity" /></td>
            <td className="r"><input className="num" inputMode="decimal" value={r.rate} onChange={e => setRow(r.key, { rate: e.target.value })} aria-label="Rate" /></td>
            <td className="r">{rs2((+r.qty || 0) * (+r.rate || 0))}</td>
            <td><button type="button" className="x" aria-label="Remove row" onClick={() => set({ rows: f.rows.length > 1 ? f.rows.filter(x => x.key !== r.key) : [blankRow()] })}>×</button></td>
          </tr> })}</tbody>
        <tfoot><tr><td colSpan={5} className="r"><b>Total value</b></td><td className="r"><b>{rs2(total)}</b></td><td /></tr></tfoot>
      </table></div>
      <div className="row between" style={{ marginTop: 10 }}>
        <Btn onClick={() => set({ rows: [...f.rows, blankRow()] })}>+ Add row</Btn>
        <Btn kind="primary" disabled={!used.length} onClick={save}>Take stock in</Btn>
      </div>
    </div>
    <StockInHistory />
    {imp && <ImportPreview data={imp} godown={f.godown} type={f.type} onClose={() => setImp(null)} />}
  </>
}

function StockInHistory() {
  const { state: s } = useStore()
  const list = s.stockIns || []
  const [open, setOpen] = useState(null)
  return <div className="card"><h3>Stock in history</h3>
    {!list.length ? <Empty>Nothing taken in yet.</Empty> : <div className="tablewrap"><table className="tbl">
      <thead><tr><th>No.</th><th>Date</th><th>Godown</th><th>Type</th><th className="r">Parts</th><th className="r">Value</th><th>By</th></tr></thead>
      <tbody>{list.map(x => <tr key={x.id} className="click" onClick={() => setOpen(x)}>
        <td><b>{x.no}</b></td><td>{fmtDate(x.date)}</td><td>{godownName(s, x.godown)}</td>
        <td>{x.type === 'opening' ? 'Opening stock' : 'Other'}{x.source === 'excel' ? <> <Badge tone="info">Excel</Badge></> : null}</td>
        <td className="r">{x.lines.length}</td><td className="r">{rs(sum(x.lines, l => l.qty * l.rate))}</td><td>{x.by} <span className="muted">({x.role})</span></td>
      </tr>)}</tbody></table></div>}
    {open && <Drawer title={`Stock in ${open.no}`} sub={`${fmtDate(open.date)} · ${godownName(s, open.godown)} · ${open.by}`} onClose={() => setOpen(null)}>
      {open.note && <div className="info">{open.note}</div>}
      <table className="tbl"><thead><tr><th>Part</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Amount</th></tr></thead>
        <tbody>{open.lines.map((l, k) => { const it = s.items.find(i => i.id === l.itemId); return <tr key={k}><td><b>{it?.code}</b> {it?.name}</td><td className="r">{l.qty}</td><td className="r">{rs2(l.rate)}</td><td className="r">{rs2(l.qty * l.rate)}</td></tr> })}</tbody></table>
    </Drawer>}
  </div>
}

// ── Excel ───────────────────────────────────────────────────────────────────────
const COLS = ['Part no', 'Name', 'Brand', 'Fits', 'Unit', 'Qty', 'Rate', 'Dealer price', 'MRP']
async function downloadTemplate(s) {
  const XLSX = await import('xlsx')
  const eg = s.items.slice(0, 2).map(i => [i.code, i.name, i.brand, i.fits, unitOf(s, i).symbol, 10, Math.round(i.cost || 0), i.price, i.mrp])
  const ws = XLSX.utils.aoa_to_sheet([COLS, ...eg, ['NEW-PART-001', 'New part name (only for a new item)', 'Brand', 'Bolero', 'pcs', 5, 1200, 1500, 1950]])
  ws['!cols'] = COLS.map((c, k) => ({ wch: k === 1 ? 36 : 14 }))
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Stock in')
  XLSX.writeFile(wb, 'karobar-stock-in-template.xlsx')
}
const norm = h => String(h || '').toLowerCase().replace(/[^a-z]/g, '')
const HEAD = { partno: 'code', part: 'code', code: 'code', name: 'name', description: 'name', brand: 'brand', fits: 'fits', vehicle: 'fits', unit: 'unit', qty: 'qty', quantity: 'qty', rate: 'rate', cost: 'rate', dealerprice: 'price', price: 'price', mrp: 'mrp' }
async function readSheet(s, file) {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer())
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
  const hi = rows.findIndex(r => r.some(c => HEAD[norm(c)] === 'code'))
  if (hi < 0) throw new Error('no "Part no" column found — use the template')
  const map = rows[hi].map(c => HEAD[norm(c)])
  const units = unitList(s)
  const out = rows.slice(hi + 1).filter(r => r.some(c => String(c).trim())).map((r, k) => {
    const o = { line: hi + k + 2 }; map.forEach((key, j) => { if (key) o[key] = typeof r[j] === 'string' ? r[j].trim() : r[j] })
    const it = itemByCode(s, o.code), errs = []
    if (!o.code) errs.push('no part no.')
    if (!(+o.qty > 0)) errs.push('qty missing')
    if (o.rate !== '' && o.rate != null && !(+o.rate >= 0)) errs.push('bad rate')
    let unit = it?.unit
    if (!it) {
      if (!o.name) errs.push('new part needs a name')
      const u = units.find(x => [x.symbol, x.name].some(n => n && n.toLowerCase() === String(o.unit || 'pcs').toLowerCase())) || units[0]
      unit = u?.id
    }
    return { ...o, qty: +o.qty || 0, rate: +o.rate || 0, isNew: !it, unit, errs }
  })
  const seen = {}; out.forEach(r => { const c = String(r.code).toLowerCase(); if (seen[c]) r.errs.push('same part no. on line ' + seen[c]); else seen[c] = r.line })
  return { name: file.name, rows: out }
}

function ImportPreview({ data, godown: g0, type: t0, onClose }) {
  const { state: s, actions } = useStore()
  const [godown, setGodown] = useState(g0), [type, setType] = useState(t0)
  const bad = data.rows.filter(r => r.errs.length), fresh = data.rows.filter(r => r.isNew && !r.errs.length), ok = data.rows.filter(r => !r.errs.length)
  const go = () => {
    const newItems = fresh.map(r => ({ code: r.code, name: r.name, brand: r.brand || '', fits: r.fits || '', unit: r.unit, price: +r.price || 0, mrp: +r.mrp || 0 }))
    if (actions.stockIn({ godown, type, source: 'excel', note: 'Imported from ' + data.name, newItems, lines: ok.map(r => ({ code: r.code, qty: r.qty, rate: r.rate })) })) onClose()
  }
  return <Drawer wide title="Import stock in from Excel" sub={`${data.name} · ${data.rows.length} rows`} onClose={onClose}
    foot={<><span className="tot">{ok.length} ready{fresh.length ? ` (${fresh.length} new items)` : ''} · value <b>{rs(sum(ok, r => r.qty * r.rate))}</b></span>
      <Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" disabled={!ok.length || bad.length > 0} onClick={go}>Take {ok.length} in</Btn></>}>
    <div className="form3">
      <Field label="Into godown"><select value={godown} onChange={e => setGodown(e.target.value)}>{godownList(s).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Type"><div className="seg" role="group" aria-label="Stock in type">{STOCK_IN_TYPES.map(([k, l]) => <button key={k} type="button" className={type === k ? 'on' : ''} onClick={() => setType(k)}>{l}</button>)}</div></Field>
    </div>
    {bad.length > 0 && <div className="warn">{bad.length} row{bad.length > 1 ? 's have' : ' has'} problems — fix them in the sheet and import again. Nothing is taken in until every row is right.</div>}
    <div className="tablewrap"><table className="tbl">
      <thead><tr><th>Line</th><th>Part no.</th><th>Name</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Amount</th><th>Check</th></tr></thead>
      <tbody>{data.rows.map(r => { const it = itemByCode(s, r.code); return <tr key={r.line} className={r.errs.length ? 'bad' : ''}>
        <td>{r.line}</td><td><b>{r.code}</b></td><td>{it ? it.name : r.name}</td><td className="r">{r.qty}</td><td className="r">{rs2(r.rate)}</td><td className="r">{rs2(r.qty * r.rate)}</td>
        <td>{r.errs.length ? <Badge tone="alert">{r.errs.join(', ')}</Badge> : r.isNew ? <Badge tone="info">New item</Badge> : <Badge tone="ok">OK</Badge>}</td>
      </tr> })}</tbody></table></div>
  </Drawer>
}

// ── Stock approvals ─────────────────────────────────────────────────────────────
export const pendingFor = (s, user) => (s.stockReqs || []).filter(q => q.status === 'Pending Supervisor' ? STOCK_DECIDERS.includes(user.role) : q.status === 'Pending Owner' && user.role === 'Owner')
const TONE = { 'Pending Supervisor': 'warn', 'Pending Owner': 'warn', Approved: 'ok', Rejected: 'alert' }

export function StockApprovals() {
  const { state: s, user } = useStore()
  const mineOnly = !STOCK_DECIDERS.includes(user.role)
  const all = (s.stockReqs || []).filter(q => !mineOnly || q.byId === user.id)
  const [f, setF] = useState('pending')
  const list = all.filter(q => f === 'all' || (f === 'pending' ? q.status.startsWith('Pending') : q.status === f))
  const n = k => all.filter(q => k === 'all' || (k === 'pending' ? q.status.startsWith('Pending') : q.status === k)).length
  return <>
    <p className="muted">{mineOnly ? 'Stock out (packing) and stock back (returns) you entered. Stock moves only when the supervisor — or the owner — approves.'
      : 'Store keeper’s stock out and stock back. Approve to move the stock, reject with a reason, or ask the owner.'}</p>
    <div className="chips">{[['pending', 'Waiting'], ['Approved', 'Approved'], ['Rejected', 'Rejected'], ['all', 'All']].map(([k, l]) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l}<i>{n(k)}</i></button>)}</div>
    {list.map(q => <StockReqCard key={q.id} q={q} />)}
    {!list.length && <Empty>{f === 'pending' ? 'Nothing waiting.' : 'Nothing here.'}</Empty>}
  </>
}

export function StockReqCard({ q, compact }) {
  const { state: s, user, actions } = useStore()
  const [note, setNote] = useState('')
  const d = q.kind === 'out' ? s.docs.find(x => x.id === q.docId) : s.docs.find(x => x.id === q.invoiceId)
  const cust = s.partners.find(p => p.id === q.partnerId)
  const mayDecide = (q.status === 'Pending Supervisor' && STOCK_DECIDERS.includes(user.role)) || (q.status === 'Pending Owner' && user.role === 'Owner')
  const lines = useMemo(() => (q.kind === 'out' && d && q.status.startsWith('Pending') ? d.lines : q.lines), [q, d])
  return <div className={'card sreq' + (compact ? ' compact' : '')}>
    <div className="row between wrap">
      <div><b>{q.no}</b> · {q.kind === 'out' ? <>Stock out — packing <b>{d?.no}</b></> : <>Stock back — return on <b>{d?.no}</b></>}
        <div className="muted small">{cust?.name} · {godownName(s, q.godown)} · entered by {q.by} ({q.byRole}) · {q.at}</div></div>
      <Badge tone={TONE[q.status]}>{q.status}</Badge>
    </div>
    <div className="tablewrap"><table className="tbl">
      <thead><tr><th>Part</th><th className="r">Qty {q.kind === 'out' ? 'out' : 'back'}</th><th className="r">In stock now</th>{q.kind === 'back' && <th>Condition</th>}</tr></thead>
      <tbody>{lines.map((l, k) => { const it = s.items.find(i => i.id === l.itemId), have = it?.stock[q.godown] || 0
        return <tr key={k}><td><b>{it?.code}</b> {it?.name}</td>
          <td className="r">{l.qty} {unitOf(s, it).symbol}</td>
          <td className={'r' + (q.kind === 'out' && q.status.startsWith('Pending') && have < l.qty ? ' bad' : '')}>{have}{q.kind === 'out' && q.status.startsWith('Pending') && have < l.qty ? ' — short' : ''}</td>
          {q.kind === 'back' && <td>{l.restock ? 'Good — back to stock' : 'Damaged — not restocked'}</td>}</tr> })}</tbody></table></div>
    {q.kind === 'out' && (q.extra?.vehicle || q.extra?.driver) && <div className="muted small">Vehicle {q.extra.vehicle || '—'} · driver {q.extra.driver || '—'}</div>}
    {q.reason && <div className="info">Reason: {q.reason}</div>}
    {q.log.length > 0 && <ul className="hlist small">{q.log.map((x, k) => <li key={k} className={x.action === 'Rejected' ? 'bad' : ''}><b>{x.action}</b> by {x.by} ({x.role}) <span className="muted">· {x.at}{x.note ? ' · ' + x.note : ''}</span></li>)}</ul>}
    {q.result && <div className="muted small">{q.kind === 'out' ? 'Challan' : 'Credit note'} {q.result}</div>}
    {mayDecide && <div className="row gap wrap sreq-act">
      <input className="reason" value={note} onChange={e => setNote(e.target.value)} placeholder="Note (needed to reject)" aria-label={'Note for ' + q.no} />
      <Btn kind="danger" onClick={() => actions.decideStock(q.id, 'reject', note) && setNote('')}>Reject</Btn>
      {q.status === 'Pending Supervisor' && user.role !== 'Owner' && <Btn onClick={() => actions.decideStock(q.id, 'owner', note) && setNote('')}>Ask owner</Btn>}
      <Btn kind="primary" onClick={() => actions.decideStock(q.id, 'approve', note) && setNote('')}>Approve {q.kind === 'out' ? 'stock out' : 'stock back'}</Btn>
    </div>}
  </div>
}
