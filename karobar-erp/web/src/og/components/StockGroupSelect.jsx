// Stock group dropdown with creation (ported from LekhaKhata's StockGroupSelect): pick "+ New stock group…",
// press Alt+C on the dropdown, or press the + button beside it to open Stock Group Creation; the new group is then chosen.
// Only the people who keep the stock masters (owner, supervisor) can create one.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@shared/store/store.jsx'
import { stockGroupTree, stockGroupSubtree } from '@shared/store/stock.js'
import { Btn, Drawer, Field } from './ui.jsx'
import { portalRoot } from '../lib/portal.js'

const MAKERS = ['Owner', 'Supervisor']
const NEW = '__new_group'

export default function StockGroupSelect({ value, onChange, disabled, noneLabel = '(no group)', exclude = null, allowNew = true, button = true, ...rest }) {
  const { state: s, user } = useStore()
  const [making, setMaking] = useState(false)
  const can = allowNew && MAKERS.includes(user.role) && !disabled
  const below = exclude ? new Set(stockGroupSubtree(s, exclude)) : new Set()
  const sel = <select value={value || ''} disabled={disabled} aria-label={rest['aria-label'] || 'Stock group'} title={can ? 'Alt+C: create a stock group' : undefined}
    onChange={e => e.target.value === NEW ? setMaking(true) : onChange(e.target.value)}
    onKeyDown={e => { if (can && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); e.stopPropagation(); setMaking(true) } }}>
    <option value="">{noneLabel}</option>
    {stockGroupTree(s).filter(g => !below.has(g.id)).map(g => <option key={g.id} value={g.id}>{'\u00a0\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}
    {can && <option value={NEW}>+ New stock group…  (Alt+C)</option>}
  </select>
  return <>
    {can && button ? <div className="sel-add">{sel}<button type="button" className="btn add-btn" onClick={() => setMaking(true)} title="Create a stock group (Alt+C)" aria-label="Create a stock group">+</button></div> : sel}
    {making && createPortal(<StockGroupModal onClose={() => setMaking(false)} onSaved={id => { setMaking(false); onChange(id) }} />, portalRoot())}
  </>
}

// "Stock Group Creation": name, alias, under, whether quantities add up
export function StockGroupModal({ initialName = '', parentId = '', onSaved, onClose }) {
  const { actions } = useStore()
  const [f, setF] = useState({ id: null, name: initialName, alias: '', parentId, addQty: true })
  const save = () => { const id = 'sg' + Date.now().toString(36); if (actions.saveStockGroup({ ...f, newId: id })) onSaved(id) }
  return <Drawer title="Stock Group Creation" sub="Ctrl+S or Enter saves" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save}>Create</Btn></>}>
    <div onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save() } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') save() }}>
      <div className="form2">
        <Field label="Name"><input autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} aria-label="New stock group name" /></Field>
        <Field label="Alias"><input value={f.alias} onChange={e => setF({ ...f, alias: e.target.value })} placeholder="optional" aria-label="New stock group alias" /></Field>
      </div>
      <Field label="Under"><StockGroupSelect value={f.parentId} onChange={v => setF({ ...f, parentId: v })} noneLabel="Primary" allowNew={false} aria-label="New stock group under" /></Field>
      <Field label="Should quantities of items be added?" hint={f.addQty ? 'Totals show only when every item in the group uses the same unit.' : ''}>
        <select value={f.addQty ? '1' : '0'} onChange={e => setF({ ...f, addQty: e.target.value === '1' })} aria-label="Add up quantities">
          <option value="1">Yes: show the group's total quantity in Stock Summary</option><option value="0">No</option></select></Field>
    </div>
  </Drawer>
}
