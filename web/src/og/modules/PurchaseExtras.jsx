// Purchase order helpers: the item master form (+ New item) and the Excel import of PO lines.
// Excel columns can be in any order — they are matched by their headings and shown in the standard order.
import { useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import StockGroupSelect from '../components/StockGroupSelect.jsx'
import BrandSelect from '../components/BrandSelect.jsx'
import UnitSelect from '../components/UnitSelect.jsx'
import { Btn, Badge, Drawer, Field, Empty } from '../components/ui.jsx'
import { rs, inr } from '@shared/lib/format.js'

export const ITEM_COLS = [
  ['code', 'Part no'], ['name', 'Description'], ['qty', 'Qty'], ['group', 'Group'], ['company', 'Company'], ['brand', 'Brand'],
  ['hsn', 'HSN code'], ['inr', 'INR rate'], ['cost', 'Cost rate (NPR)'], ['price', 'Sales rate'], ['mrp', 'MRP'],
]
const ALIAS = {
  code: ['part no', 'partno', 'part number', 'part', 'code', 'item code', 'part code', 'sku'],
  name: ['description', 'desc', 'name', 'item', 'item name', 'particulars', 'product'],
  qty: ['qty', 'quantity', 'order qty', 'pcs', 'nos'],
  group: ['group', 'stock group', 'category', 'cat'],
  company: ['company', 'manufacturer', 'make', 'mfg'],
  brand: ['brand'],
  hsn: ['hsn', 'hsn code', 'hs code', 'hs'],
  inr: ['inr rate', 'inr', 'rate inr', 'rate (inr)', 'price inr', 'rate', 'unit price', 'fob rate'],
  cost: ['cost rate', 'cost rate (npr)', 'cost', 'cost npr', 'npr cost', 'landed cost'],
  price: ['sales rate', 'sale rate', 'selling rate', 'dealer price', 'sales price', 'selling price'],
  mrp: ['mrp', 'm.r.p', 'max retail price'],
}
const norm = h => String(h || '').toLowerCase().replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim()
const keyOf = h => { const n = norm(h); return Object.keys(ALIAS).find(k => ALIAS[k].includes(n)) || Object.keys(ALIAS).find(k => ALIAS[k].some(a => a.length > 3 && n.includes(a))) }

// + New item: the item master, with qty and INR rate for this order.
// Part No + Description are enough to store the part as a stock item; with a quantity it also goes on the order.
// Company starts as the order's vendor (the vendor is the manufacturer) and can be changed; the brand is picked or created like the group.
// A part no. that is already stored fills the form from the master.
export function ItemMaster({ vendor, initialCode = '', onClose, onSave }) {
  const { state: s } = useStore()
  const vName = vendor?.name || ''
  const [f, setF] = useState({ code: initialCode, name: '', groupId: '', qty: '', unit: 'pcs', brand: '', company: vName, hsn: '', inr: '', cost: '', price: '', mrp: '' })
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const find = c => s.items.find(i => i.code.toLowerCase() === String(c).trim().toLowerCase())
  const known = find(f.code)
  const fill = code => { const it = find(code); if (!it) return
    setF(x => ({ ...x, name: x.name || it.name, groupId: x.groupId || it.groupId || '', unit: it.unit || x.unit, hsn: x.hsn || it.hsn || '',
      brand: x.brand || it.brand || '', company: x.company && x.company !== vName ? x.company : it.company || x.company,
      inr: x.inr || (+it.inr ? String(it.inr) : ''), cost: x.cost || (+it.cost ? String(Math.round(it.cost * 100) / 100) : ''), price: x.price || (+it.price ? String(it.price) : ''), mrp: x.mrp || (+it.mrp ? String(it.mrp) : '') })) }
  const withQty = +f.qty > 0
  const box = (k, label, type = 'text', hint, extra = {}) => <Field label={label} hint={hint}><input type={type} inputMode={type === 'number' ? 'decimal' : undefined} value={f[k]} onChange={e => set(k, e.target.value)} aria-label={label} {...extra} /></Field>
  return <Drawer wide title="New item" sub="Item master — Part No and Description store it as a stock item; add a quantity to put it on this order" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => onSave([{ ...f, group: '', storeOnly: true }])}>{withQty ? (known ? 'Add to order' : 'Save item and add') : (known ? 'Save item' : 'Save item (no qty)')}</Btn></>}>
    {known && <div className="info">{known.code} is already a stock item — its details are filled in from the item master. Empty fields in the master get what you type here; what's there stays.</div>}
    <div className="form3">
      {box('code', 'Part No', 'text', known ? 'Stored part' : '', { onBlur: e => fill(e.target.value) })}{box('name', 'Description')}
      <Field label="Group"><StockGroupSelect value={f.groupId} onChange={v => set('groupId', v)} noneLabel="—" aria-label="Group" /></Field>
      {box('qty', 'Quantity', 'number', 'For this order — leave empty to only store the item')}
      <Field label="Unit"><UnitSelect value={f.unit} onChange={v => set('unit', v)} disabled={!!known} aria-label="Unit" /></Field>
      <Field label="Brand"><BrandSelect value={f.brand} onChange={v => set('brand', v)} aria-label="Brand" /></Field>
      {box('company', 'Company', 'text', f.company === vName && vName ? 'From the vendor — change if needed' : 'Manufacturer')}
      {box('hsn', 'HSN code')}{box('inr', 'INR rate', 'number', 'Vendor price per piece')}{box('cost', 'Cost rate (NPR)', 'number', 'Expected landed cost')}
      {box('price', 'Sales rate', 'number')}{box('mrp', 'MRP', 'number')}
    </div>
  </Drawer>
}

export async function itemTemplate(s) {
  const XLSX = await import('xlsx')
  const ws = XLSX.utils.aoa_to_sheet([ITEM_COLS.map(c => c[1]), ...s.items.slice(0, 2).map(i => [i.code, i.name, 10, i.cat, i.company || '', i.brand, i.hsn || '', i.inr || 0, Math.round(i.cost || 0), i.price, i.mrp])])
  ws['!cols'] = ITEM_COLS.map(([k]) => ({ wch: k === 'name' ? 34 : 14 }))
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'PO lines'); XLSX.writeFile(wb, 'karobar-po-lines-template.xlsx')
}

export async function readItemSheet(s, file) {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer())
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
  const hi = rows.findIndex(r => r.some(c => keyOf(c) === 'code'))
  if (hi < 0) throw new Error('no "Part no" column found')
  const map = rows[hi].map(keyOf), found = [...new Set(map.filter(Boolean))], unknown = rows[hi].filter((h, j) => String(h).trim() && !map[j])
  const out = rows.slice(hi + 1).filter(r => r.some(c => String(c).trim())).map((r, k) => {
    const o = { line: hi + k + 2 }
    map.forEach((key, j) => { if (key && o[key] === undefined) o[key] = typeof r[j] === 'string' ? r[j].trim() : r[j] })
    const it = s.items.find(i => i.code.toLowerCase() === String(o.code || '').trim().toLowerCase()), errs = []
    if (!String(o.code || '').trim()) errs.push('no part no.')
    if (!(+o.qty > 0)) errs.push('qty missing')
    if (!it && !String(o.name || '').trim()) errs.push('new part needs a description')
    ;['inr', 'cost', 'price', 'mrp'].forEach(k => { if (o[k] !== undefined && o[k] !== '' && !(+o[k] >= 0)) errs.push(k + ' is not a number') })
    return { ...o, isNew: !it, errs }
  })
  const seen = {}; out.forEach(r => { const c = String(r.code).toLowerCase(); if (seen[c]) r.errs.push('same part no. as line ' + seen[c]); else seen[c] = r.line })
  return { name: file.name, rows: out, found, unknown }
}

export function ImportLines({ data, onClose, onSave }) {
  const bad = data.rows.filter(r => r.errs.length), fresh = data.rows.filter(r => r.isNew && !r.errs.length)
  const cols = ITEM_COLS.filter(([k]) => k === 'code' || data.found.includes(k))
  return <Drawer wide title="Import order lines" sub={`${data.name} · ${data.rows.length} rows`} onClose={onClose}
    foot={<><span className="tot">{data.rows.length - bad.length} ready{fresh.length ? ` · ${fresh.length} new stock item${fresh.length > 1 ? 's' : ''}` : ''}</span><Btn onClick={onClose}>Cancel</Btn>
      <Btn kind="primary" disabled={!data.rows.length || bad.length > 0} onClick={() => onSave(data.rows)}>Add {data.rows.length} to the order</Btn></>}>
    <p className="muted small">Columns found: {cols.map(c => c[1]).join(' · ')}. They're shown in the standard order whatever order the sheet uses.{data.unknown.length ? ` Ignored: ${data.unknown.join(', ')}.` : ''}</p>
    {bad.length > 0 && <div className="warn">{bad.length} row{bad.length > 1 ? 's have' : ' has'} problems — fix them in the sheet and import again. Nothing is added until every row is right.</div>}
    <div className="scroll"><table className="tbl">
      <thead><tr><th>Line</th>{cols.map(([k, l]) => <th key={k} className={['qty', 'inr', 'cost', 'price', 'mrp'].includes(k) ? 'r' : ''}>{l}</th>)}<th>Check</th></tr></thead>
      <tbody>{data.rows.map(r => <tr key={r.line} className={r.errs.length ? 'bad' : ''}><td>{r.line}</td>
        {cols.map(([k]) => <td key={k} className={['qty', 'inr', 'cost', 'price', 'mrp'].includes(k) ? 'r' : ''}>{k === 'code' ? <b>{r[k]}</b> : k === 'inr' && r[k] !== '' && r[k] != null ? inr(+r[k]) : ['cost', 'price', 'mrp'].includes(k) && r[k] !== '' && r[k] != null ? rs(+r[k]) : r[k]}</td>)}
        <td>{r.errs.length ? <Badge tone="alert">{r.errs.join(', ')}</Badge> : r.isNew ? <Badge tone="info">New item</Badge> : <Badge tone="ok">Known part</Badge>}</td></tr>)}</tbody>
    </table></div>
    {!data.rows.length && <Empty>No rows under the headings.</Empty>}
  </Drawer>
}
