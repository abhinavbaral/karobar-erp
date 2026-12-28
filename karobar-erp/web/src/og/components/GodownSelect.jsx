// Godown dropdown with "+ New godown" (ported from LekhaKhata's GodownSelect): pick "+ New godown…"
// or press Alt+C on the dropdown to create one without leaving the form; the new godown is then chosen.
// Only the people who keep the stock masters (owner, supervisor) see the create option.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@shared/store/store.jsx'
import { godownList } from '@shared/store/stock.js'
import { Btn, Drawer, Field } from './ui.jsx'
import { portalRoot } from '../lib/portal.js'

const MAKERS = ['Owner', 'Supervisor']
const NEW = '__new_godown'

export default function GodownSelect({ value, onChange, disabled, exclude, label = 'Godown', allowNew = true, ...rest }) {
  const { state: s, user } = useStore()
  const [making, setMaking] = useState(false)
  const can = allowNew && MAKERS.includes(user.role) && !disabled
  const list = godownList(s).filter(g => g.id !== exclude)
  return <>
    <select value={value} disabled={disabled} aria-label={rest['aria-label'] || label} title={can ? 'Alt+C: create a godown' : undefined}
      onChange={e => e.target.value === NEW ? setMaking(true) : onChange(e.target.value)}
      onKeyDown={e => { if (can && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); setMaking(true) } }}>
      {list.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
      {can && <option value={NEW}>+ New godown…  (Alt+C)</option>}
    </select>
    {making && createPortal(<NewGodown onClose={() => setMaking(false)} onSaved={id => { setMaking(false); onChange(id) }} />, portalRoot())}
  </>
}

export function NewGodown({ onClose, onSaved }) {
  const { actions } = useStore()
  const [name, setName] = useState('')
  const save = () => { const id = 'G' + Date.now().toString(36).toUpperCase(); if (actions.saveGodown({ id: null, newId: id, name })) onSaved(id) }
  return <Drawer title="Create godown" sub="Every item gets it at 0 stock; you can use it straight away" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save}>Save</Btn></>}>
    <Field label="Name" hint="e.g. Itahari depot, Birtamode branch"><input autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save() }} aria-label="New godown name" /></Field>
  </Drawer>
}
