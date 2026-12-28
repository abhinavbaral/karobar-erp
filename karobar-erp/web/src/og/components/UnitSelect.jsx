// Unit of measure dropdown with creation (ported from LekhaKhata's UnitSelect / Unit Creation):
// pick "+ New unit…", press Alt+C or the + button; the new unit is then chosen.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@shared/store/store.jsx'
import { unitList } from '@shared/store/stock.js'
import { Btn, Drawer, Field } from './ui.jsx'
import { portalRoot } from '../lib/portal.js'

const MAKERS = ['Owner', 'Supervisor']
const NEW = '__new_unit'

export default function UnitSelect({ value, onChange, disabled, long = true, allowNew = true, button = true, ...rest }) {
  const { state: s, user } = useStore()
  const [making, setMaking] = useState(false)
  const can = allowNew && MAKERS.includes(user.role) && !disabled
  const sel = <select value={value || ''} disabled={disabled} aria-label={rest['aria-label'] || 'Unit'} title={can ? 'Alt+C: create a unit' : undefined}
    onChange={e => e.target.value === NEW ? setMaking(true) : onChange(e.target.value)}
    onKeyDown={e => { if (can && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); e.stopPropagation(); setMaking(true) } }}>
    {unitList(s).map(u => <option key={u.id} value={u.id}>{long && u.name ? `${u.symbol} — ${u.name}` : u.symbol}</option>)}
    {can && <option value={NEW}>+ New unit…  (Alt+C)</option>}
  </select>
  return <>
    {can && button ? <div className="sel-add">{sel}<button type="button" className="btn add-btn" onClick={() => setMaking(true)} title="Create a unit (Alt+C)" aria-label="Create a unit">+</button></div> : sel}
    {making && createPortal(<UnitModal onClose={() => setMaking(false)} onSaved={id => { setMaking(false); onChange(id) }} />, portalRoot())}
  </>
}

// "Unit Creation": symbol, formal name, decimal places
export function UnitModal({ onSaved, onClose }) {
  const { actions } = useStore()
  const [f, setF] = useState({ id: null, symbol: '', name: '', decimals: 0 })
  const save = () => { const id = 'u' + Date.now().toString(36); if (actions.saveUnit({ ...f, newId: id })) onSaved(id) }
  return <Drawer title="Unit Creation" sub="Enter or Ctrl+S saves" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save}>Create</Btn></>}>
    <div onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save() } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') save() }}>
      <div className="form2">
        <Field label="Symbol"><input autoFocus value={f.symbol} onChange={e => setF({ ...f, symbol: e.target.value })} placeholder="box, doz, mtr…" aria-label="New unit symbol" /></Field>
        <Field label="Formal name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="optional" aria-label="New unit name" /></Field>
      </div>
      <Field label="Decimal places"><select value={f.decimals} onChange={e => setF({ ...f, decimals: +e.target.value })} aria-label="New unit decimal places">
        {[0, 1, 2, 3].map(n => <option key={n} value={n}>{n === 0 ? '0 (whole numbers only)' : n}</option>)}</select></Field>
    </div>
  </Drawer>
}
