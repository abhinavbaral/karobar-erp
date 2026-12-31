// Inventory: Karobar's parts list plus LekhaKhata's stock masters (Inventory Info):
// Stock Items (one at a time or Multiple), Stock Groups, Units, Godowns and the Stock Summary.
import GodownSelect from '../components/GodownSelect.jsx'
import StockGroupSelect from '../components/StockGroupSelect.jsx'
import BrandSelect, { brandList } from '../components/BrandSelect.jsx'
import UnitSelect from '../components/UnitSelect.jsx'
import { fyStart } from '@shared/lib/bs.js'
import { DateInput } from '../components/DateInput.jsx'
import { Fragment, useMemo, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { totalStock, stockValue, priceHistory } from '@shared/store/calc.js'
import { groupOfLedger, groupSubtree as ledgerGroupSubtree, groupByName } from '@shared/store/groups.js'
import { godownList, godownName, mainGodown, unitList, unitOf, groupList, stockGroupTree, stockGroupSubtree, stockDeleteBlock, itemUsed, stockSummary, itemVat, vatLabel, STD_VAT } from '@shared/store/stock.js'
import { rs, short, fmtDate, sum, num, todayISO } from '@shared/lib/format.js'
import { Btn, Badge, Drawer, Field, Search, Stat, Empty, Tabs , negCls } from '../components/ui.jsx'
import { takeIntent } from '../lib/intent.js'
import { StockIn, StockApprovals, pendingFor } from './StockFlow.jsx'
import { STOCK_DECIDERS } from '@shared/store/store.jsx'

// stock masters and opening stock are stock in: owner or supervisor. Godown transfers also by the store keeper.
const EDIT = ['Owner', 'Supervisor']
const TRANSFER = ['Owner', 'Supervisor', 'Store']
const FY_START = fyStart()

// ledgers an item's sales can count in: anything under Sales Accounts
function salesLedgers(s) {
  const ids = ledgerGroupSubtree(s, groupByName(s, 'Sales Accounts').id)
  return [...new Set(['Sales — Spare Parts', ...(s.ledgers || []).filter(l => l.active !== false && ids.includes(groupOfLedger(s, l.name)?.id)).map(l => l.name)])]
}
const vatModeOf = r => r == null || r === '' ? 'std' : +r === 0 ? 'exempt' : 'other'
const GroupOptions = ({ s, none = '(no group)' }) => <><option value="">{none}</option>{stockGroupTree(s).map(g => <option key={g.id} value={g.id}>{'\u00a0\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}</>

export default function Inventory() {
  const { state: s0, user } = useStore()
  const [tab, setTab] = useState(() => takeIntent('new-item') ? 'new' : takeIntent('stock-approvals') ? 'approvals' : 'items')
  const waiting = pendingFor(s0, user).length
  const can = EDIT.includes(user.role)
  return <div className="page">
    <div className="ph"><div><h1>Inventory</h1></div></div>
    {<Tabs value={tab === 'new' ? 'items' : tab} onChange={setTab} tabs={[['items', 'Stock items'], ...(can ? [['create', 'Stock creation'], ['multi', 'Multiple stock items']] : []), ['groups', 'Stock groups'], ['brands', 'Brands'], ['units', 'Units'], ['godowns', 'Godowns'], ['summary', 'Stock summary'], ...(STOCK_DECIDERS.includes(user.role) ? [['stockin', 'Stock in']] : []), ...([...STOCK_DECIDERS, 'Store'].includes(user.role) ? [['approvals', 'Stock approvals' + (waiting ? ` (${waiting})` : '')]] : [])]} />}
    {tab === 'stockin' && <StockIn />}
    {tab === 'approvals' && <StockApprovals />}
    {(tab === 'items' || tab === 'new') && <Items startNew={tab === 'new'} />}
    {tab === 'create' && can && <StockCreation />}
    {tab === 'multi' && can && <MultiItems />}
    {tab === 'groups' && <StockGroups />}
    {tab === 'brands' && <Brands />}
    {tab === 'units' && <Units />}
    {tab === 'godowns' && <Godowns />}
    {tab === 'summary' && <StockSummary />}
  </div>
}

// ---------------- Stock items ----------------
function Items({ startNew }) {
  const { state: s, user } = useStore()
  const [q, setQ] = useState(''), [brand, setBrand] = useState(''), [grp, setGrp] = useState(''), [onlyLow, setOnlyLow] = useState(() => takeIntent('low-stock'))
  const [open, setOpen] = useState(null), [create, setCreate] = useState(startNew)
  const G = godownList(s), brands = [...new Set(s.items.map(i => i.brand).filter(Boolean))].sort()
  const showCost = ['Owner', 'Store', 'Accountant'].includes(user.role)
  const inGrp = grp ? new Set(stockGroupSubtree(s, grp)) : null
  const rows = useMemo(() => s.items.filter(i =>
    (!q || (i.code + ' ' + i.name + ' ' + (i.fits || '') + ' ' + (i.brand || '')).toLowerCase().includes(q.toLowerCase())) &&
    (!brand || i.brand === brand) && (!inGrp || inGrp.has(i.groupId)) && (!onlyLow || totalStock(i) <= i.reorder)), [s.items, q, brand, grp, onlyLow])
  const low = s.items.filter(i => totalStock(i) <= i.reorder).length
  const inbound = itemId => sum(s.imports.filter(m => m.stage !== 'Received'), m => sum(m.lines.filter(l => l.itemId === itemId), l => l.qty))
  return <>
    <div className="row between"><span />{EDIT.includes(user.role) && <Btn kind="primary" onClick={() => setCreate(true)}>Create stock item</Btn>}</div>
    <div className="stats">
      <Stat label="Stock items" value={s.items.length} sub={groupList(s).length + ' groups · ' + brands.length + ' brands'} />
      {showCost && <Stat label="Stock value" value={short(stockValue(s))} sub="at landed cost" />}
      {G.map(g => <Stat key={g.id} label={g.name} value={num(sum(s.items, i => i.stock[g.id] || 0))} sub={showCost ? short(sum(s.items, i => (i.stock[g.id] || 0) * i.cost)) : ''} />)}
      <Stat label="At/below reorder" value={low} tone={low ? 'down' : ''} onClick={() => setOnlyLow(!onlyLow)} sub={onlyLow ? 'showing only these — tap to clear' : 'tap to filter'} />
    </div>
    <div className="filters">
      <Search value={q} onChange={setQ} placeholder="Part no., name or vehicle (e.g. Splendor)" />
      <select value={grp} onChange={e => setGrp(e.target.value)} aria-label="Filter by stock group"><GroupOptions s={s} none="All stock groups" /></select>
      <select value={brand} onChange={e => setBrand(e.target.value)} aria-label="Brand"><option value="">All brands</option>{brands.map(b => <option key={b}>{b}</option>)}</select>
    </div>
    <div className="scroll"><table className="tbl stack">
      <thead><tr><th>Part no.</th><th>Description</th><th>Brand</th><th>Fits</th>{G.map(g => <th key={g.id} className="r" title={g.name}>{g.name.length > 12 ? g.name.slice(0, 11) + '…' : g.name}</th>)}<th className="r">Inbound</th>{showCost && <th className="r">Cost</th>}<th className="r">Dealer price</th><th></th></tr></thead>
      <tbody>{rows.map(i => { const t = totalStock(i), inb = inbound(i.id); return <tr key={i.id} className="click" onClick={() => setOpen(i.id)}>
        <td><b>{i.code}</b></td><td>{i.name}<br /><small className="muted">{i.cat || 'No group'} · {unitOf(s, i).symbol}{i.vatRate != null ? ' · VAT ' + vatLabel(i) : ''}</small></td><td>{i.brand}</td><td>{i.fits}</td>
        {G.map(g => <td key={g.id} className={'r ' + negCls(i.stock[g.id])}>{i.stock[g.id] || 0}</td>)}
        <td className="r">{inb || '—'}</td>{showCost && <td className="r">{rs(i.cost)}</td>}<td className="r">{rs(i.price)}</td>
        <td>{t <= i.reorder ? <Badge tone="alert">Low</Badge> : null}</td></tr> })}</tbody>
    </table></div>
    {!rows.length && <Empty>No stock items match.</Empty>}
    {open && <ItemView id={open} onClose={() => setOpen(null)} showCost={showCost} />}
    {create && <ItemEdit onClose={() => setCreate(false)} />}
  </>
}

function ItemView({ id, onClose, showCost }) {
  const { state: s, user, actions } = useStore()
  const it = s.items.find(i => i.id === id)
  const G = godownList(s)
  const [tr, setTr] = useState({ from: G[0]?.id, to: G[1]?.id || G[0]?.id, qty: 1 }), [edit, setEdit] = useState(false)
  if (!it) return null
  const moves = s.moves.filter(m => m.itemId === id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40)
  const sold90 = -sum(s.moves.filter(m => m.itemId === id && m.qty < 0 && !String(m.ref).startsWith('TRF')), m => m.qty)
  const perMonth = sold90 / 3, cover = perMonth ? totalStock(it) / perMonth : Infinity
  if (edit) return <ItemEdit item={it} onClose={() => setEdit(false)} />
  return <Drawer wide title={`${it.code} · ${it.name}`} sub={[it.brand, it.cat || 'No group', unitOf(s, it).symbol, it.fits && 'fits ' + it.fits].filter(Boolean).join(' · ')} onClose={onClose}
    foot={EDIT.includes(user.role) && <Btn onClick={() => setEdit(true)}>Alter item</Btn>}>
    <div className="stats">
      {G.map(g => <Stat key={g.id} label={g.name} value={<span className={negCls(it.stock[g.id])}>{it.stock[g.id] || 0}</span>} />)}
      <Stat label="Sold last 90 days" value={sold90} sub={`≈ ${perMonth.toFixed(0)} a month`} />
      <Stat label="Stock cover" value={cover === Infinity ? '—' : cover.toFixed(1) + ' months'} tone={cover < 1 ? 'down' : ''} sub={`reorder at ${it.reorder}`} />
    </div>
    <div className="kv">
      {showCost && <span>Landed cost <b>{rs(it.cost)}</b></span>}<span>Dealer price <b>{rs(it.price)}</b></span><span>MRP <b>{rs(it.mrp)}</b></span>
      {showCost && it.price > 0 && <span>Margin <b>{((it.price - it.cost) / it.price * 100).toFixed(1)}%</b></span>}<span>Vendor rate <b>₹ {it.inr}</b></span>
      <span>VAT <b>{vatLabel(it)}</b></span><span>Sales count in <b>{it.salesLedger || 'Sales — Spare Parts'}</b></span>
      {it.opening && <span>Opening <b>{it.opening.qty} {unitOf(s, it).symbol} × {rs(it.opening.rate)}</b> in {godownName(s, it.opening.godown)}</span>}
    </div>
    {TRANSFER.includes(user.role) && G.length > 1 && <div className="transfer">
      <h4>Transfer between godowns</h4>
      <div className="row">
        <GodownSelect value={tr.from} onChange={v => setTr({ ...tr, from: v })} aria-label="From godown" />
        <span>→</span>
        <GodownSelect value={tr.to} onChange={v => setTr({ ...tr, to: v })} exclude={tr.from} aria-label="To godown" />
        <input type="number" min="1" value={tr.qty} onChange={e => setTr({ ...tr, qty: +e.target.value })} aria-label="Quantity" />
        <Btn kind="primary" onClick={() => actions.transfer(id, tr.from, tr.to === tr.from ? G.find(g => g.id !== tr.from).id : tr.to, tr.qty)}>Move</Btn>
      </div>
    </div>}
    <PriceHistory id={id} showCost={showCost} />
    <h4>Stock item vouchers</h4>
    <div className="scroll"><table className="tbl"><thead><tr><th>Date</th><th>Reference</th><th>Godown</th><th className="r">In</th><th className="r">Out</th></tr></thead>
      <tbody>{moves.map((m, i) => <tr key={i}><td>{fmtDate(m.date)}</td><td>{m.ref}</td><td>{godownName(s, m.godown)}</td><td className="r green">{m.qty > 0 ? m.qty : ''}</td><td className="r">{m.qty < 0 ? -m.qty : ''}</td></tr>)}</tbody></table></div>
  </Drawer>
}

function ItemEdit({ item, onClose }) {
  const { state: s, actions } = useStore()
  const used = item ? itemUsed(s, item.id) : false
  const [f, setF] = useState(() => ({ code: '', name: '', brand: '', company: '', hsn: '', fits: '', groupId: '', unit: 'pcs', inr: 0, price: 0, mrp: 0, reorder: 10, vatRate: null, salesLedger: '', ...item,
    opening: item?.opening ? { ...item.opening } : { qty: '', rate: '', godown: mainGodown(s).id } }))
  const [vm, setVm] = useState(vatModeOf(item?.vatRate))
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const setOp = (k, v) => setF(x => ({ ...x, opening: { ...x.opening, [k]: v } }))
  const F = (k, label, type = 'text') => <Field label={label}><input type={type} value={f[k] ?? ''} onChange={e => set(k, type === 'number' ? +e.target.value : e.target.value)} aria-label={label} /></Field>
  const vatRate = vm === 'std' ? null : vm === 'exempt' ? 0 : f.vatRate
  const save = () => { if (actions.saveItem({ ...f, vatRate, opening: +f.opening.qty ? f.opening : null })) onClose() }
  const del = () => { if (actions.deleteStockMaster('item', item.id)) onClose() }
  const why = item && stockDeleteBlock(s, 'item', item.id)
  return <Drawer wide title={item ? 'Alter ' + item.code : 'Create stock item'} onClose={onClose}
    foot={<>{item && <Btn onClick={del} title={why || ''} disabled={!!why}>Delete</Btn>}<Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save}>Save</Btn></>}>
    <div className="form2">
      {F('code', 'Part No')}{F('name', 'Description')}
      <Field label="Group"><StockGroupSelect value={f.groupId || ''} onChange={v => set('groupId', v)} aria-label="Stock group" /></Field>
      <Field label="Unit" hint={used ? 'Fixed once the item has stock movements' : ''}><UnitSelect value={f.unit} disabled={used} onChange={v => set('unit', v)} aria-label="Unit" /></Field>
      <Field label="Brand"><BrandSelect value={f.brand} onChange={(v, co) => setF(x => ({ ...x, brand: v, company: x.company || co }))} aria-label="Brand" /></Field>{F('company', 'Company')}{F('hsn', 'HSN code')}{F('fits', 'Fits vehicle')}
      {F('inr', 'Vendor rate (₹)', 'number')}{F('price', 'Dealer price (Rs)', 'number')}{F('mrp', 'MRP (Rs)', 'number')}{F('reorder', 'Reorder level', 'number')}
      <Field label="VAT"><div className="row">
        <select value={vm} onChange={e => setVm(e.target.value)} aria-label="VAT"><option value="std">Standard {STD_VAT}%</option><option value="exempt">Exempt</option><option value="other">Other</option></select>
        {vm === 'other' && <input type="number" min="0" max="100" step="0.01" value={f.vatRate ?? ''} onChange={e => set('vatRate', e.target.value)} placeholder="%" aria-label="VAT rate" style={{ width: 90 }} />}
      </div></Field>
      <Field label="Sales count in" hint="Optional: this item's sales in their own account"><select value={f.salesLedger} onChange={e => set('salesLedger', e.target.value)} aria-label="Sales count in">
        <option value="">Sales — Spare Parts (default)</option>{salesLedgers(s).filter(l => l !== 'Sales — Spare Parts').map(l => <option key={l}>{l}</option>)}</select></Field>
    </div>
    {/* stock normally comes in through Stock in or a purchase; opening stock is only for stock already held when the books start */}
    <details className="opening" open={!!item?.opening}>
      <summary>Opening stock <span className="muted small">(optional — stock you already hold when the books start; otherwise use Stock in)</span></summary>
      {used && <p className="muted small">This item already has stock movements, so its opening stock stays as it is.</p>}
      <div className="form2">
        <Field label="Quantity"><input type="number" min="0" value={f.opening.qty} disabled={used} onChange={e => setOp('qty', e.target.value)} aria-label="Opening quantity" /></Field>
        <Field label="Rate (Rs)"><input type="number" min="0" value={f.opening.rate} disabled={used} onChange={e => setOp('rate', e.target.value)} aria-label="Opening rate" /></Field>
        <Field label="In godown"><GodownSelect value={f.opening.godown} disabled={used} onChange={v => setOp('godown', v)} aria-label="Opening godown" /></Field>
        <Field label="Value"><input value={+f.opening.qty ? rs((+f.opening.qty) * (+f.opening.rate || 0)) : ''} disabled aria-label="Opening value" /></Field>
      </div>
    </details>
  </Drawer>
}

// ---------------- Multiple Stock Items ----------------
const MFIELDS = ['code', 'name', 'groupId', 'unit', 'oq', 'orate', 'vm', 'vo', 'salesLedger', 'price']
function MultiItems() {
  const { state: s, actions } = useStore()
  const [grp, setGrp] = useState('')
  const [gen, setGen] = useState(0)
  return <>
    <div className="filters">
      <Field label="Show items under"><select value={grp} onChange={e => setGrp(e.target.value)} aria-label="Show items under"><option value="">All stock groups</option><option value="-">(no group)</option>{stockGroupTree(s).map(g => <option key={g.id} value={g.id}>{'\u00a0\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}</select></Field>
      <span className="muted small">Type in the empty rows to add items. Only changed rows are saved, all together.</span>
    </div>
    <ItemGrid key={grp + ':' + gen} grp={grp} onSaved={() => setGen(n => n + 1)} actions={actions} />
  </>
}

function ItemGrid({ grp, onSaved, actions }) {
  const { state: s } = useStore()
  const ids = grp && grp !== '-' ? new Set(stockGroupSubtree(s, grp)) : null
  const toRow = it => ({ key: it.id, id: it.id, used: itemUsed(s, it.id), code: it.code, name: it.name, groupId: it.groupId || '', unit: it.unit,
    oq: it.opening?.qty ?? '', orate: it.opening?.rate ?? '', og: it.opening?.godown || mainGodown(s).id, vm: vatModeOf(it.vatRate), vo: it.vatRate > 0 ? String(it.vatRate) : '', salesLedger: it.salesLedger || '', price: it.price, item: it })
  const blank = k => ({ key: 'n' + k, id: null, used: false, code: '', name: '', groupId: ids ? grp : '', unit: 'pcs', oq: '', orate: '', og: mainGodown(s).id, vm: 'std', vo: '', salesLedger: '', price: '' })
  const [rows, setRows] = useState(() => {
    const r = s.items.filter(it => grp === '-' ? !it.groupId : !ids || ids.has(it.groupId)).sort((a, b) => a.code.localeCompare(b.code)).map(toRow)
    return [...r.map(x => ({ ...x, orig: { ...x } })), ...[0, 1, 2].map(blank)]
  })
  const [bulk, setBulk] = useState({ field: 'vm', value: 'std' })
  const changed = r => r.id ? MFIELDS.some(k => String(r[k] ?? '') !== String(r.orig[k] ?? '')) : !!(r.code.trim() || r.name.trim())
  const edit = (key, p) => setRows(rs => {
    const next = rs.map(r => r.key === key ? { ...r, ...p } : r)
    // keep a blank row at the end
    return next[next.length - 1].code || next[next.length - 1].name ? [...next, blank(Date.now())] : next
  })
  const pending = rows.filter(changed)
  const save = () => {
    const out = pending.map(r => ({ ...(r.item || {}), id: r.id || undefined, code: r.code, name: r.name, groupId: r.groupId || null, unit: r.unit,
      vatRate: r.vm === 'std' ? null : r.vm === 'exempt' ? 0 : (r.vo === '' ? -1 : r.vo), salesLedger: r.salesLedger, price: +r.price || r.item?.price || 0,
      opening: +r.oq ? { qty: +r.oq, rate: +r.orate || 0, godown: r.og } : null }))
    if (actions.saveItems(out)) onSaved()
  }
  const BULK = {
    groupId: { label: 'Stock group', options: [['', '(no group)'], ...stockGroupTree(s).map(g => [g.id, g.name])] },
    unit: { label: 'Unit', options: unitList(s).map(u => [u.id, u.symbol]) },
    vm: { label: 'VAT', options: [['std', `Standard (${STD_VAT}%)`], ['exempt', 'Exempt']] },
    salesLedger: { label: 'Sales count in', options: [['', 'Sales — Spare Parts'], ...salesLedgers(s).filter(l => l !== 'Sales — Spare Parts').map(l => [l, l])] },
  }
  const applyBulk = () => setRows(rs => rs.map(r => r.id ? { ...r, [bulk.field]: bulk.field === 'unit' && r.used ? r.unit : bulk.value, ...(bulk.field === 'vm' ? { vo: '' } : {}) } : r))
  const del = r => { if (actions.deleteStockMaster('item', r.id)) onSaved() }
  const SL = salesLedgers(s)
  return <>
    {rows.some(r => r.id) && <div className="filters bulk-bar">
      <span className="muted small">Set on every item shown:</span>
      <select value={bulk.field} onChange={e => setBulk({ field: e.target.value, value: BULK[e.target.value].options[0]?.[0] ?? '' })} aria-label="Field to set">{Object.entries(BULK).map(([k, b]) => <option key={k} value={k}>{b.label}</option>)}</select>
      <select value={bulk.value} onChange={e => setBulk({ ...bulk, value: e.target.value })} aria-label="Value to set">{BULK[bulk.field].options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <Btn onClick={applyBulk}>Apply</Btn>
    </div>}
    <div className="scroll"><table className="tbl grid-multi">
      <thead><tr><th>#</th><th>Part no.</th><th>Item name</th><th>Stock group</th><th>Unit</th><th className="r">Opening qty</th><th className="r">Rate</th><th className="r">Opening value</th><th>VAT</th><th>Sales count in</th><th className="r">Dealer price</th><th /></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.key} className={changed(r) ? 'edited' : ''}>
        <td className="muted">{r.id ? i + 1 : '+'}</td>
        <td><input value={r.code} onChange={e => edit(r.key, { code: e.target.value })} placeholder={r.id ? '' : 'New…'} aria-label={'Row ' + (i + 1) + ' part no'} /></td>
        <td><input value={r.name} onChange={e => edit(r.key, { name: e.target.value })} aria-label={'Row ' + (i + 1) + ' name'} /></td>
        <td><select value={r.groupId} onChange={e => edit(r.key, { groupId: e.target.value })} aria-label={'Row ' + (i + 1) + ' group'}><GroupOptions s={s} /></select></td>
        <td><select value={r.unit} disabled={r.used} onChange={e => edit(r.key, { unit: e.target.value })} aria-label={'Row ' + (i + 1) + ' unit'}>{unitList(s).map(u => <option key={u.id} value={u.id}>{u.symbol}</option>)}</select></td>
        <td className="r"><input type="number" min="0" value={r.oq} disabled={r.used} onChange={e => edit(r.key, { oq: e.target.value })} aria-label={'Row ' + (i + 1) + ' opening qty'} /></td>
        <td className="r"><input type="number" min="0" value={r.orate} disabled={r.used} onChange={e => edit(r.key, { orate: e.target.value })} aria-label={'Row ' + (i + 1) + ' rate'} /></td>
        <td className="r muted">{+r.oq ? rs(+r.oq * (+r.orate || 0)) : ''}</td>
        <td><div className="row nowrap"><select value={r.vm} onChange={e => edit(r.key, { vm: e.target.value })} aria-label={'Row ' + (i + 1) + ' VAT'}><option value="std">Std {STD_VAT}%</option><option value="exempt">Exempt</option><option value="other">Other</option></select>
          {r.vm === 'other' && <input type="number" value={r.vo} onChange={e => edit(r.key, { vo: e.target.value })} placeholder="%" aria-label={'Row ' + (i + 1) + ' VAT rate'} style={{ width: 60 }} />}</div></td>
        <td><select value={r.salesLedger} onChange={e => edit(r.key, { salesLedger: e.target.value })} aria-label={'Row ' + (i + 1) + ' sales count in'}><option value="">Sales — Spare Parts</option>{SL.filter(l => l !== 'Sales — Spare Parts').map(l => <option key={l}>{l}</option>)}</select></td>
        <td className="r"><input type="number" min="0" value={r.price} onChange={e => edit(r.key, { price: e.target.value })} aria-label={'Row ' + (i + 1) + ' dealer price'} /></td>
        <td>{r.id && <button type="button" className="linkbtn" title={stockDeleteBlock(s, 'item', r.id) || ''} disabled={!!stockDeleteBlock(s, 'item', r.id)} onClick={() => del(r)}>Delete</button>}</td>
      </tr>)}</tbody>
    </table></div>
    <div className="endbar"><span className="muted small">{rows.filter(r => r.id).length} items{pending.length ? ' · ' + pending.length + ' changed' : ''}</span>
      <Btn kind="primary" disabled={!pending.length} onClick={save}>Save {pending.length ? pending.length + ' row' + (pending.length === 1 ? '' : 's') : ''}</Btn></div>
  </>
}

// ---------------- Stock creation: part no, bought price, selling price ----------------
// Makes parts and keeps their prices. No quantity here: stock comes in through Stock in or a purchase entry.
const SC_FIELDS = ['code', 'name', 'groupId', 'unit', 'brand', 'inr', 'landRate', 'price', 'mrp']
const numStr = v => +v ? String(Math.round(+v * 100) / 100) : ''
export function StockCreation() {
  const { state: s, actions } = useStore()
  const [q, setQ] = useState(''), [gen, setGen] = useState(0)
  return <>
    <p className="muted small">Type a new part no in the empty rows at the top, or change the prices of existing parts below. INR rate is the vendor's ₹ price (it fills new purchase orders). Landing rate is the Rs cost per unit after duty, freight and clearing. The selling rate is what fills the rate on quotations, orders and invoices. Quantity comes in through Stock in or a purchase entry, not here.</p>
    <div className="filters"><Search value={q} onChange={setQ} placeholder="Find existing parts: part no, description or brand" /></div>
    <StockCreationGrid key={gen} q={q} onSaved={() => setGen(n => n + 1)} s={s} actions={actions} />
  </>
}

function StockCreationGrid({ q, onSaved, s, actions }) {
  const toRow = it => ({ key: it.id, id: it.id, used: itemUsed(s, it.id), code: it.code, name: it.name, groupId: it.groupId || '', unit: it.unit, brand: it.brand || '',
    held: Object.values(it.stock || {}).some(q => q > 0),
    inr: numStr(it.inr), landRate: numStr(+it.cost || it.buyPrice), price: numStr(it.price), mrp: numStr(it.mrp) })
  const blank = k => ({ key: 'n' + k, id: null, used: false, held: false, code: '', name: '', groupId: '', unit: 'pcs', brand: '', inr: '', landRate: '', price: '', mrp: '' })
  const peg = +s.company?.inrRate || 1.6
  const [fresh, setFresh] = useState(() => [0, 1, 2].map(blank))
  const [edits, setEdits] = useState({}) // existing parts: key → changed row
  const brands = brandList(s)
  const ql = q.trim().toLowerCase()
  const existing = s.items.filter(it => !ql || (it.code + ' ' + it.name + ' ' + (it.brand || '')).toLowerCase().includes(ql)).sort((a, b) => a.code.localeCompare(b.code))
  const shown = existing.slice(0, 100).map(it => edits[it.id] || toRow(it))
  const changedOld = Object.values(edits).filter(r => { const it = s.items.find(i => i.id === r.id); const o = it && toRow(it); return o && SC_FIELDS.some(k => String(r[k] ?? '') !== String(o[k] ?? '')) })
  const newRows = fresh.filter(r => r.code.trim() || r.name.trim())
  const pending = [...newRows, ...changedOld]
  const editFresh = (key, p) => setFresh(rs => { const next = rs.map(r => r.key === key ? { ...r, ...p } : r); const last = next[next.length - 1]; return last.code || last.name ? [...next, blank(Date.now())] : next })
  const editOld = (r, p) => setEdits(e => ({ ...e, [r.id]: { ...r, ...p } }))
  const margin = r => +r.price > 0 && +r.landRate > 0 ? (+r.price - +r.landRate) / +r.price * 100 : null
  const row = (r, i, edit, isNew) => { const m = margin(r), clash = isNew && r.code.trim() && s.items.some(it => it.code.toLowerCase() === r.code.trim().toLowerCase())
    return <tr key={r.key} className={(isNew ? r.code.trim() || r.name.trim() : edits[r.id]) ? 'edited' : ''}>
      <td className="muted">{isNew ? 'New' : i + 1}</td>
      <td><input value={r.code} onChange={e => edit(r.key, { code: e.target.value })} placeholder={isNew ? 'New part no…' : ''} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' part no'} className={clash ? 'invalid' : ''} title={clash ? 'This part no already exists — change it in the list below' : ''} />{clash && <><br /><small className="bad">already exists</small></>}</td>
      <td><input value={r.name} onChange={e => edit(r.key, { name: e.target.value })} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' description'} /></td>
      <td><select value={r.groupId} onChange={e => edit(r.key, { groupId: e.target.value })} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' group'}><GroupOptions s={s} /></select></td>
      <td><select value={r.unit} disabled={r.used} onChange={e => edit(r.key, { unit: e.target.value })} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' unit'}>{unitList(s).map(u => <option key={u.id} value={u.id}>{u.symbol}</option>)}</select></td>
      <td><input list="sc-brands" value={r.brand} onChange={e => edit(r.key, { brand: e.target.value })} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' brand'} /></td>
      <td className="r"><input type="number" min="0" step="0.01" value={r.inr} onChange={e => edit(r.key, { inr: e.target.value })} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' INR rate'} /></td>
      <td className="r"><input type="number" min="0" step="0.01" value={r.landRate} disabled={r.held} onChange={e => edit(r.key, { landRate: e.target.value })} placeholder={+r.inr ? '≈ ' + Math.round(+r.inr * peg * 100) / 100 : ''} title={r.held ? 'In stock: this is the weighted-average landed cost from purchases' : 'Rs per unit after duty, freight and clearing. Hint shows only ₹ × ' + peg} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' landing rate'} /></td>
      <td className="r"><input type="number" min="0" step="0.01" value={r.price} onChange={e => edit(r.key, { price: e.target.value })} className={+r.mrp > 0 && +r.price > +r.mrp ? 'invalid' : ''} title={+r.mrp > 0 && +r.price > +r.mrp ? 'Selling rate is above MRP' : ''} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' selling rate'} /></td>
      <td className="r"><input type="number" min="0" step="0.01" value={r.mrp} onChange={e => edit(r.key, { mrp: e.target.value })} aria-label={(isNew ? 'New row ' : 'Row ') + (i + 1) + ' MRP'} /></td>
      <td className={'r' + (m != null && m < 0 ? ' bad' : ' muted')}>{m == null ? '' : m.toFixed(1) + '%'}</td>
    </tr> }
  const save = () => { if (actions.saveStockCreation(pending.map(({ key, used, held, ...r }) => r))) onSaved() }
  return <>
    <datalist id="sc-brands">{brands.map(b => <option key={b.id || b.name} value={b.name} />)}</datalist>
    <div className="scroll"><table className="tbl grid-multi sc-grid">
      <thead><tr><th>#</th><th>Part no.</th><th>Description</th><th>Group</th><th>Unit</th><th>Brand</th><th className="r">INR rate ₹</th><th className="r">Landing rate</th><th className="r">Selling rate</th><th className="r">MRP</th><th className="r">Margin</th></tr></thead>
      <tbody>{fresh.map((r, i) => row(r, i, editFresh, true))}</tbody>
      <tbody>{shown.map((r, i) => row(r, i, (key, p) => editOld(r, p), false))}</tbody>
    </table></div>
    {existing.length > 100 && <p className="muted small">Showing the first 100 of {existing.length} parts. Search to find the rest.</p>}
    <div className="endbar"><span className="muted small">{s.items.length} parts{pending.length ? ' · ' + pending.length + ' to save' : ''} · Margin = (selling − landing) ÷ selling · landing rate locks once a part is in stock (it then comes from purchases)</span>
      <Btn kind="primary" disabled={!pending.length} onClick={save}>Save {pending.length ? pending.length + ' row' + (pending.length === 1 ? '' : 's') : ''}</Btn></div>
  </>
}

// ---------------- Stock groups, units, godowns (masters with a side form) ----------------
function MasterShell({ list, form, can }) {
  return <div className={can ? 'split' : ''}><div>{list}</div>{can && <div className="card side-form">{form}</div>}</div>
}

function StockGroups() {
  const { state: s, user, actions } = useStore()
  const can = EDIT.includes(user.role)
  const blank = { id: null, name: '', alias: '', parentId: '', addQty: true }
  const [f, setF] = useState(blank)
  const count = id => s.items.filter(i => i.groupId === id).length
  const qtyIn = id => { const ids = stockGroupSubtree(s, id); return sum(s.items.filter(i => ids.includes(i.groupId)), totalStock) }
  return <MasterShell can={can} list={<div className="scroll"><table className="tbl">
    <thead><tr><th>Stock group</th><th>Alias</th><th className="r">Items</th><th className="r">Qty on hand</th><th>Add up qty</th><th /></tr></thead>
    <tbody>{stockGroupTree(s).map(g => <tr key={g.id} className={f.id === g.id ? 'row-hi' : ''}><td style={{ paddingLeft: 12 + g.depth * 18 }}>{g.name}</td><td className="muted">{g.alias}</td>
      <td className="r">{count(g.id) || ''}</td><td className="r">{g.addQty ? num(qtyIn(g.id)) : '—'}</td><td>{g.addQty ? 'Yes' : 'No'}</td>
      <td>{can && <button type="button" className="linkbtn" onClick={() => setF({ ...g, parentId: g.parentId || '' })}>Alter</button>}</td></tr>)}</tbody>
  </table>{!groupList(s).length && <Empty>No stock groups yet.</Empty>}</div>}
    form={<>
      <h3>{f.id ? 'Alter stock group' : 'Create stock group'}</h3>
      <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} aria-label="Stock group name" /></Field>
      <Field label="Alias"><input value={f.alias} onChange={e => setF({ ...f, alias: e.target.value })} aria-label="Stock group alias" /></Field>
      <Field label="Under"><select value={f.parentId} onChange={e => setF({ ...f, parentId: e.target.value })} aria-label="Parent group"><option value="">(Primary)</option>{stockGroupTree(s).filter(g => !f.id || !stockGroupSubtree(s, f.id).includes(g.id)).map(g => <option key={g.id} value={g.id}>{'\u00a0\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}</select></Field>
      <label className="tog"><input type="checkbox" checked={!!f.addQty} onChange={e => setF({ ...f, addQty: e.target.checked })} />Add up quantities of items <span className="muted small">(only when they share a unit)</span></label>
      <div className="endbar">{f.id && <Btn onClick={() => { if (actions.deleteStockMaster('group', f.id)) setF(blank) }}>Delete</Btn>}{f.id && <Btn onClick={() => setF(blank)}>New instead</Btn>}<Btn kind="primary" onClick={() => { if (actions.saveStockGroup(f)) setF(blank) }}>Save</Btn></div>
    </>} />
}

function Brands() {
  const { state: s, user, actions } = useStore()
  const can = EDIT.includes(user.role)
  const blank = { id: null, name: '', company: '' }
  const [f, setF] = useState(blank)
  const rows = (s.brands || []).slice().sort((a, b) => a.name.localeCompare(b.name))
  const loose = brandList(s).filter(n => !rows.some(b => b.name === n)) // typed on items but not in the master
  const count = n => s.items.filter(i => i.brand === n).length
  return <MasterShell can={can} list={<div className="scroll"><table className="tbl">
    <thead><tr><th>Brand</th><th>Company</th><th className="r">Items</th><th /></tr></thead>
    <tbody>{rows.map(b => <tr key={b.id} className={f.id === b.id ? 'row-hi' : ''}><td><b>{b.name}</b></td><td>{b.company}</td><td className="r">{count(b.name) || ''}</td>
      <td>{can && <button type="button" className="linkbtn" onClick={() => setF({ ...b })}>Alter</button>}</td></tr>)}
      {loose.map(n => <tr key={n}><td>{n} <small className="muted">(only on items)</small></td><td /><td className="r">{count(n)}</td><td>{can && <button type="button" className="linkbtn" onClick={() => actions.saveBrand({ name: n })}>Add to list</button>}</td></tr>)}</tbody>
  </table>{!rows.length && !loose.length && <Empty>No brands yet.</Empty>}<p className="muted small">Pick "+ New brand", press the + button or Alt+C in any brand box to create one without leaving the form.</p></div>}
    form={<>
      <h3>{f.id ? 'Alter brand' : 'Create brand'}</h3>
      <Field label="Brand name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} aria-label="Brand name" /></Field>
      <Field label="Company" hint="Manufacturer"><input value={f.company} onChange={e => setF({ ...f, company: e.target.value })} aria-label="Brand company" /></Field>
      {f.id && <p className="muted small">Renaming changes it on every item with this brand.</p>}
      <div className="endbar">{f.id && <Btn onClick={() => { if (actions.deleteBrand(f.id)) setF(blank) }}>Delete</Btn>}{f.id && <Btn onClick={() => setF(blank)}>New instead</Btn>}<Btn kind="primary" onClick={() => { if (actions.saveBrand(f)) setF(blank) }}>Save</Btn></div>
    </>} />
}

function Units() {
  const { state: s, user, actions } = useStore()
  const can = EDIT.includes(user.role)
  const blank = { id: null, symbol: '', name: '', decimals: 0 }
  const [f, setF] = useState(blank)
  return <MasterShell can={can} list={<div className="scroll"><table className="tbl">
    <thead><tr><th>Symbol</th><th>Formal name</th><th className="r">Decimal places</th><th className="r">Items</th><th /></tr></thead>
    <tbody>{unitList(s).map(u => <tr key={u.id} className={f.id === u.id ? 'row-hi' : ''}><td><b>{u.symbol}</b></td><td>{u.name}</td><td className="r">{u.decimals}</td><td className="r">{s.items.filter(i => i.unit === u.id).length || ''}</td>
      <td>{can && <button type="button" className="linkbtn" onClick={() => setF({ ...u })}>Alter</button>}</td></tr>)}</tbody>
  </table></div>}
    form={<>
      <h3>{f.id ? 'Alter unit' : 'Create unit'}</h3>
      <Field label="Symbol"><input value={f.symbol} onChange={e => setF({ ...f, symbol: e.target.value })} placeholder="pcs, set, kg" aria-label="Unit symbol" /></Field>
      <Field label="Formal name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} aria-label="Unit formal name" /></Field>
      <Field label="Decimal places"><select value={f.decimals} onChange={e => setF({ ...f, decimals: +e.target.value })} aria-label="Decimal places">{[0, 1, 2, 3].map(n => <option key={n} value={n}>{n}</option>)}</select></Field>
      <div className="endbar">{f.id && <Btn onClick={() => { if (actions.deleteStockMaster('unit', f.id)) setF(blank) }}>Delete</Btn>}{f.id && <Btn onClick={() => setF(blank)}>New instead</Btn>}<Btn kind="primary" onClick={() => { if (actions.saveUnit(f)) setF(blank) }}>Save</Btn></div>
    </>} />
}

// Godowns and what is in them (LekhaKhata's Godown Summary): click a godown to see its items at cost.
// The main godown always stays; any other can be deleted only while no stock has ever been kept in it.
function Godowns() {
  const { state: s, user, actions } = useStore()
  const can = EDIT.includes(user.role)
  const blank = { id: null, name: '' }
  const [f, setF] = useState(blank), [open, setOpen] = useState(null)
  const rows = godownList(s).map(g => {
    const items = s.items.filter(i => i.stock[g.id]).map(i => ({ ...i, qty: i.stock[g.id], value: i.stock[g.id] * (i.cost || 0) })).sort((a, b) => a.code.localeCompare(b.code))
    return { ...g, items, value: sum(items, i => i.value), qty: sum(items, i => i.qty), block: stockDeleteBlock(s, 'godown', g.id) }
  })
  const del = g => { if (window.confirm(`Delete the godown "${g.name}"?`) && actions.deleteStockMaster('godown', g.id)) { if (f.id === g.id) setF(blank); setOpen(null) } }
  return <MasterShell can={can} list={<div className="scroll"><table className="tbl godowns">
    <thead><tr><th>Godown</th><th className="r">Items</th><th className="r">Qty</th><th className="r">Stock value</th><th /></tr></thead>
    <tbody>{rows.map(g => <Fragment key={g.id}>
      <tr className={(f.id === g.id ? 'row-hi ' : '') + (open === g.id ? 'gd-open' : '')}>
        <td><button type="button" className="linkbtn gd-name" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}>{open === g.id ? '▾' : '▸'} {g.name}</button> {g.system && <Badge tone="info">Main</Badge>}</td>
        <td className="r">{g.items.length || <span className="muted">none</span>}</td><td className="r">{g.items.length ? num(g.qty) : ''}</td><td className="r">{g.items.length ? rs(g.value) : ''}</td>
        <td className="nowrap">{can && <button type="button" className="linkbtn" onClick={() => setF({ id: g.id, name: g.name })}>Alter</button>}
          {can && !g.block && <> · <button type="button" className="linkbtn danger" onClick={() => del(g)} title="No stock has ever been kept here">Delete</button></>}</td></tr>
      {open === g.id && <tr className="gd-items-row"><td colSpan={5}>
        {g.items.length ? <table className="tbl gd-items"><thead><tr><th>Part no · description</th><th className="r">Qty</th><th className="r">Rate (avg cost)</th><th className="r">Value</th></tr></thead>
          <tbody>{g.items.map(it => <tr key={it.id} className={it.qty < 0 ? 'neg-row' : ''}><td><b>{it.code}</b> {it.name}</td><td className="r">{num(it.qty)} {unitOf(s, it).symbol}</td><td className="r">{rs(it.cost)}</td><td className="r">{rs(it.value)}</td></tr>)}</tbody></table>
          : <p className="muted small">Nothing in {g.name}.</p>}
        <p className="muted small">{g.system ? 'The main godown always stays.' : g.block ? `It can't be deleted: ${g.block.charAt(0).toLowerCase() + g.block.slice(1)}` : can ? 'No stock has ever been kept here, so it can be deleted.' : ''}</p>
      </td></tr>}
    </Fragment>)}</tbody>
    {rows.length > 1 && <tfoot><tr><td>Total</td><td /><td className="r">{num(sum(rows, g => g.qty))}</td><td className="r">{rs(sum(rows, g => g.value))}</td><td /></tr></tfoot>}
  </table><p className="muted small">Pick "+ New godown" (or press Alt+C) in any godown box to create one without leaving the form.</p></div>}
    form={<>
      <h3>{f.id ? 'Alter godown' : 'Create godown'}</h3>
      <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter' && actions.saveGodown(f)) setF(blank) }} placeholder="e.g. Itahari depot" aria-label="Godown name" /></Field>
      <div className="endbar">{f.id && <Btn onClick={() => { if (actions.deleteStockMaster('godown', f.id)) { setF(blank); setOpen(null) } }}>Delete</Btn>}{f.id && <Btn onClick={() => setF(blank)}>New instead</Btn>}<Btn kind="primary" onClick={() => { if (actions.saveGodown(f)) setF(blank) }}>Save</Btn></div>
    </>} />
}

// ---------------- Stock Summary ----------------
function StockSummary() {
  const { state: s, user } = useStore()
  const showCost = ['Owner', 'Store', 'Accountant'].includes(user.role)
  const [from, setFrom] = useState(FY_START), [to, setTo] = useState(todayISO()), [gd, setGd] = useState('')
  const [open, setOpen] = useState({})
  const rows = useMemo(() => stockSummary(s, from, to, gd), [s, from, to, gd])
  const groups = [...stockGroupTree(s), { id: null, name: 'Not in a group', depth: 0 }]
  const inG = id => { const ids = id ? stockGroupSubtree(s, id) : [null]; return rows.filter(r => ids.includes(r.groupId ?? null)) }
  const sameUnit = rs => new Set(rs.map(r => r.unit)).size === 1
  const q = (rs, k, g) => g.addQty === false || !sameUnit(rs) ? '' : num(sum(rs, r => r[k]))
  return <>
    <div className="filters">
      <Field label="From"><DateInput value={from} onChange={e => setFrom(e.target.value)} aria-label="From" /></Field>
      <Field label="To"><DateInput value={to} onChange={e => setTo(e.target.value)} aria-label="To" /></Field>
      <Field label="Godown"><select value={gd} onChange={e => setGd(e.target.value)} aria-label="Godown"><option value="">All godowns</option>{godownList(s).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
    </div>
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Particulars</th><th className="r">Opening</th><th className="r">Inwards</th><th className="r">Outwards</th><th className="r">Closing</th>{showCost && <><th className="r">Rate</th><th className="r">Value</th></>}</tr></thead>
      <tbody>{groups.filter(g => g.depth === 0 || true).flatMap(g => {
        const own = g.id ? rows.filter(r => r.groupId === g.id) : rows.filter(r => !r.groupId), all = inG(g.id)
        if (!all.length) return []
        const isOpen = open[g.id ?? 'none']
        return [<tr key={'g' + g.id} className="strong click" onClick={() => setOpen(o => ({ ...o, [g.id ?? 'none']: !isOpen }))}>
          <td style={{ paddingLeft: 12 + g.depth * 18 }}>{own.length ? (isOpen ? '▾ ' : '▸ ') : ''}{g.name}</td>
          <td className="r">{q(all, 'opening', g)}</td><td className="r">{q(all, 'inQ', g)}</td><td className="r">{q(all, 'outQ', g)}</td><td className="r">{q(all, 'closing', g)}</td>
          {showCost && <><td /><td className="r">{short(sum(all, r => r.value))}</td></>}</tr>,
        ...(isOpen ? own.map(r => <tr key={r.id} className={r.negative ? 'warnrow' : ''}><td style={{ paddingLeft: 30 + g.depth * 18 }}><i>{r.code}</i> <small className="muted">{r.name}</small> {r.reorder && <Badge tone="alert">Reorder</Badge>}</td>
          <td className="r muted">{r.opening}</td><td className="r muted">{r.inQ || ''}</td><td className="r muted">{r.outQ || ''}</td><td className={'r ' + negCls(r.closing)}>{r.closing}</td>
          {showCost && <><td className="r muted">{rs2(r.cost)}</td><td className="r">{rs(r.value)}</td></>}</tr>) : [])]
      })}</tbody>
      <tfoot><tr className="big"><td>Grand total</td><td /><td /><td /><td />{showCost && <><td /><td className="r">{rs(sum(rows, r => r.value))}</td></>}</tr></tfoot>
    </table></div>
    <p className="muted small">Quantities add up within a group only when it says so and every item uses the same unit. Values are at weighted-average landed cost. Transfers between godowns aren't counted as in or out across all godowns.</p>
  </>
}
const rs2 = v => 'Rs ' + (+v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })

// what we paid and what we sold this part at, newest first
function PriceHistory({ id, showCost }) {
  const { state: s } = useStore()
  const { buys, sells } = useMemo(() => priceHistory(s, id), [s, id])
  const it = s.items.find(i => i.id === id), recent = sells.filter(x => x.date >= addDaysISO(-90))
  const avg = recent.length ? sum(recent, x => x.net * x.qty) / sum(recent, x => x.qty) : 0
  const [all, setAll] = useState(false)
  return <>
    <h4>Price history</h4>
    <div className="stats">
      {showCost && <Stat label="Last bought" value={buys[0] ? '₹' + num(buys[0].inr) : '—'} sub={buys[0] ? `landed ${rs(buys[0].landed)} · ${fmtDate(buys[0].date)}` : 'not imported yet'} />}
      <Stat label="Last sold" value={sells[0] ? rs(sells[0].net) : '—'} sub={sells[0] ? `${sells[0].party} · ${fmtDate(sells[0].date)}` : 'no sales yet'} />
      <Stat label="Average selling, 90 days" value={avg ? rs(avg) : '—'} sub={recent.length ? `${recent.length} invoice line${recent.length === 1 ? '' : 's'} · dealer price ${rs(it.price)}` : ''} />
      {recent.length > 0 && <Stat label="Range, 90 days" value={`${rs(Math.min(...recent.map(x => x.net)))} – ${rs(Math.max(...recent.map(x => x.net)))}`} />}
    </div>
    <div className="grid g-2">
      {showCost && <div className="scroll"><table className="tbl"><thead><tr><th>Bought</th><th>PO · vendor</th><th className="r">Qty</th><th className="r">₹ rate</th><th className="r">Landed / pc</th></tr></thead>
        <tbody>{buys.slice(0, all ? 50 : 5).map(b => <tr key={b.ref}><td>{fmtDate(b.date)}</td><td>{b.ref}<br /><small className="muted">{b.party}</small></td><td className="r">{b.qty}</td><td className="r">{num(b.inr)}</td><td className="r">{rs(b.landed)}</td></tr>)}
          {!buys.length && <tr><td colSpan="5" className="muted">No received purchase orders for this part.</td></tr>}</tbody></table></div>}
      <div className="scroll"><table className="tbl"><thead><tr><th>Sold</th><th>Invoice · customer</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Disc</th><th className="r">Net / pc</th></tr></thead>
        <tbody>{sells.slice(0, all ? 50 : 5).map((x, i) => <tr key={x.ref + i}><td>{fmtDate(x.date)}</td><td>{x.ref}<br /><small className="muted">{x.party}</small></td><td className="r">{x.qty}</td><td className="r">{rs(x.list)}</td><td className="r">{x.disc ? x.disc + '%' : '—'}</td><td className="r">{rs(x.net)}</td></tr>)}
          {!sells.length && <tr><td colSpan="6" className="muted">Not sold yet.</td></tr>}</tbody></table></div>
    </div>
    {(buys.length > 5 || sells.length > 5) && <Btn className="sm" onClick={() => setAll(a => !a)}>{all ? 'Show fewer' : 'Show all'}</Btn>}
  </>
}
const addDaysISO = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
