import { useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { totalStock, stockValue } from '../store/calc.js'
import { rs, short, fmtDate, sum, num } from '../lib/format.js'
import { Btn, Badge, Drawer, Field, Search, Stat, Empty } from '../components/ui.jsx'
import { GODOWNS } from '../store/seed.js'
import { takeIntent } from '../lib/intent.js'

export default function Inventory() {
  const { state: s, user } = useStore()
  const [q, setQ] = useState(''), [brand, setBrand] = useState(''), [cat, setCat] = useState(''), [onlyLow, setOnlyLow] = useState(() => takeIntent('low-stock'))
  const [open, setOpen] = useState(null), [create, setCreate] = useState(() => takeIntent('new-item'))
  const brands = [...new Set(s.items.map(i => i.brand))].sort(), cats = [...new Set(s.items.map(i => i.cat))].sort()
  const showCost = ['Owner', 'Store', 'Accountant'].includes(user.role)
  const rows = useMemo(() => s.items.filter(i =>
    (!q || (i.code + ' ' + i.name + ' ' + i.fits + ' ' + i.brand).toLowerCase().includes(q.toLowerCase())) &&
    (!brand || i.brand === brand) && (!cat || i.cat === cat) && (!onlyLow || totalStock(i) <= i.reorder)), [s.items, q, brand, cat, onlyLow])
  const low = s.items.filter(i => totalStock(i) <= i.reorder).length
  const inbound = itemId => sum(s.imports.filter(m => m.stage !== 'Received'), m => sum(m.lines.filter(l => l.itemId === itemId), l => l.qty))

  return <div className="page">
    <div className="ph">
      <div><h1>Inventory</h1><p className="muted">Parts by brand, category and vehicle fitment, across both godowns. Costs are weighted-average landed cost.</p></div>
      {['Owner', 'Store'].includes(user.role) && <Btn kind="primary" onClick={() => setCreate(true)}>Add part</Btn>}
    </div>
    <div className="stats">
      <Stat label="Parts in catalogue" value={s.items.length} sub={brands.length + ' brands'} />
      {showCost && <Stat label="Stock value" value={short(stockValue(s))} sub="at landed cost" />}
      {GODOWNS.map(g => <Stat key={g.id} label={g.name} value={num(sum(s.items, i => i.stock[g.id] || 0)) + ' pcs'} sub={showCost ? short(sum(s.items, i => (i.stock[g.id] || 0) * i.cost)) : ''} />)}
      <Stat label="At/below reorder" value={low} tone={low ? 'down' : ''} onClick={() => setOnlyLow(!onlyLow)} sub={onlyLow ? 'showing only these — tap to clear' : 'tap to filter'} />
    </div>
    <div className="filters">
      <Search value={q} onChange={setQ} placeholder="Part no., name or vehicle (e.g. Splendor)" />
      <select value={brand} onChange={e => setBrand(e.target.value)} aria-label="Brand"><option value="">All brands</option>{brands.map(b => <option key={b}>{b}</option>)}</select>
      <select value={cat} onChange={e => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{cats.map(b => <option key={b}>{b}</option>)}</select>
    </div>
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>Part no.</th><th>Description</th><th>Brand</th><th>Fits</th>{GODOWNS.map(g => <th key={g.id} className="r">{g.id}</th>)}<th className="r">Inbound</th>{showCost && <th className="r">Cost</th>}<th className="r">Dealer price</th><th></th></tr></thead>
      <tbody>{rows.map(i => { const t = totalStock(i), inb = inbound(i.id); return <tr key={i.id} className="click" onClick={() => setOpen(i.id)}>
        <td><b>{i.code}</b></td><td>{i.name}<br /><small className="muted">{i.cat}</small></td><td>{i.brand}</td><td>{i.fits}</td>
        {GODOWNS.map(g => <td key={g.id} className="r">{i.stock[g.id] || 0}</td>)}
        <td className="r">{inb || '—'}</td>{showCost && <td className="r">{rs(i.cost)}</td>}<td className="r">{rs(i.price)}</td>
        <td>{t <= i.reorder ? <Badge tone="alert">Low</Badge> : null}</td></tr> })}</tbody>
    </table></div>
    {!rows.length && <Empty>No parts match.</Empty>}
    {open && <ItemView id={open} onClose={() => setOpen(null)} showCost={showCost} />}
    {create && <ItemEdit onClose={() => setCreate(false)} />}
  </div>
}

function ItemView({ id, onClose, showCost }) {
  const { state: s, user, actions } = useStore()
  const it = s.items.find(i => i.id === id)
  const [tr, setTr] = useState({ from: 'DMK', to: 'BTM', qty: 1 }), [edit, setEdit] = useState(false)
  const moves = s.moves.filter(m => m.itemId === id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40)
  const sold90 = -sum(s.moves.filter(m => m.itemId === id && m.qty < 0 && !m.ref.startsWith('TRF')), m => m.qty)
  const perMonth = sold90 / 3, cover = perMonth ? totalStock(it) / perMonth : Infinity
  if (edit) return <ItemEdit item={it} onClose={() => setEdit(false)} />
  return <Drawer wide title={`${it.code} · ${it.name}`} sub={`${it.brand} · ${it.cat} · fits ${it.fits}`} onClose={onClose}
    foot={['Owner', 'Store'].includes(user.role) && <Btn onClick={() => setEdit(true)}>Edit part</Btn>}>
    <div className="stats">
      {GODOWNS.map(g => <Stat key={g.id} label={g.name} value={it.stock[g.id] || 0} />)}
      <Stat label="Sold last 90 days" value={sold90} sub={`≈ ${perMonth.toFixed(0)} a month`} />
      <Stat label="Stock cover" value={cover === Infinity ? '—' : cover.toFixed(1) + ' months'} tone={cover < 1 ? 'down' : ''} sub={`reorder at ${it.reorder}`} />
    </div>
    <div className="kv">
      {showCost && <span>Landed cost <b>{rs(it.cost)}</b></span>}<span>Dealer price <b>{rs(it.price)}</b></span><span>MRP <b>{rs(it.mrp)}</b></span>
      {showCost && <span>Margin <b>{((it.price - it.cost) / it.price * 100).toFixed(1)}%</b></span>}<span>Supplier rate <b>₹ {it.inr}</b></span>
    </div>
    {['Owner', 'Store'].includes(user.role) && <div className="transfer">
      <h4>Transfer between godowns</h4>
      <div className="row">
        <select value={tr.from} onChange={e => setTr({ ...tr, from: e.target.value, to: e.target.value === 'DMK' ? 'BTM' : 'DMK' })} aria-label="From godown">{GODOWNS.map(g => <option key={g.id} value={g.id}>{g.id}</option>)}</select>
        <span>→ {tr.to}</span>
        <input type="number" min="1" value={tr.qty} onChange={e => setTr({ ...tr, qty: +e.target.value })} aria-label="Quantity" />
        <Btn kind="primary" onClick={() => actions.transfer(id, tr.from, tr.to, tr.qty)}>Move</Btn>
      </div>
    </div>}
    <h4>Stock ledger</h4>
    <div className="scroll"><table className="tbl"><thead><tr><th>Date</th><th>Reference</th><th>Godown</th><th className="r">In</th><th className="r">Out</th></tr></thead>
      <tbody>{moves.map((m, i) => <tr key={i}><td>{fmtDate(m.date)}</td><td>{m.ref}</td><td>{m.godown}</td><td className="r green">{m.qty > 0 ? m.qty : ''}</td><td className="r">{m.qty < 0 ? -m.qty : ''}</td></tr>)}</tbody></table></div>
  </Drawer>
}

function ItemEdit({ item, onClose }) {
  const { actions } = useStore()
  const [f, setF] = useState(item || { code: '', name: '', brand: '', cat: '', fits: '', unit: 'pcs', inr: 0, cost: 0, price: 0, mrp: 0, reorder: 10 })
  const F = (k, label, type = 'text') => <Field label={label}><input type={type} value={f[k]} onChange={e => setF({ ...f, [k]: type === 'number' ? +e.target.value : e.target.value })} /></Field>
  return <Drawer title={item ? 'Edit ' + item.code : 'Add part'} onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => { if (!f.code) return; actions.saveItem(f); onClose() }}>Save</Btn></>}>
    <div className="form2">{F('code', 'Part number')}{F('name', 'Description')}{F('brand', 'Brand')}{F('cat', 'Category')}{F('fits', 'Fits vehicle')}{F('inr', 'Supplier rate (₹)', 'number')}{F('price', 'Dealer price (Rs)', 'number')}{F('mrp', 'MRP (Rs)', 'number')}{F('reorder', 'Reorder level', 'number')}</div>
  </Drawer>
}
