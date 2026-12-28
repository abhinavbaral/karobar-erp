// Brand dropdown with creation, like the stock group and godown ones: pick "+ New brand…", press Alt+C,
// or press the + button to open Brand Creation; the new brand is then chosen. Items keep the brand's name.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@shared/store/store.jsx'
import { Btn, Drawer, Field } from './ui.jsx'
import { portalRoot } from '../lib/portal.js'

const MAKERS = ['Owner', 'Supervisor']
const NEW = '__new_brand'
// every brand: the brand master plus any brand typed on an item before the master existed
export const brandList = s => [...new Set([...(s.brands || []).map(b => b.name), ...s.items.map(i => i.brand).filter(Boolean)])].sort((a, b) => a.localeCompare(b))
export const brandCompany = (s, name) => (s.brands || []).find(b => b.name.toLowerCase() === String(name || '').toLowerCase())?.company || ''

export default function BrandSelect({ value, onChange, disabled, noneLabel = '—', allowNew = true, button = true, ...rest }) {
  const { state: s, user } = useStore()
  const [making, setMaking] = useState(false)
  const can = allowNew && MAKERS.includes(user.role) && !disabled
  const list = brandList(s)
  const sel = <select value={value || ''} disabled={disabled} aria-label={rest['aria-label'] || 'Brand'} title={can ? 'Alt+C: create a brand' : undefined}
    onChange={e => e.target.value === NEW ? setMaking(true) : onChange(e.target.value, brandCompany(s, e.target.value))}
    onKeyDown={e => { if (can && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); e.stopPropagation(); setMaking(true) } }}>
    <option value="">{noneLabel}</option>
    {value && !list.includes(value) && <option value={value}>{value}</option>}
    {list.map(b => <option key={b} value={b}>{b}</option>)}
    {can && <option value={NEW}>+ New brand…  (Alt+C)</option>}
  </select>
  return <>
    {can && button ? <div className="sel-add">{sel}<button type="button" className="btn add-btn" onClick={() => setMaking(true)} title="Create a brand (Alt+C)" aria-label="Create a brand">+</button></div> : sel}
    {making && createPortal(<BrandModal onClose={() => setMaking(false)} onSaved={(name, company) => { setMaking(false); onChange(name, company) }} />, portalRoot())}
  </>
}

export function BrandModal({ onSaved, onClose }) {
  const { actions } = useStore()
  const [f, setF] = useState({ id: null, name: '', company: '' })
  const save = () => { if (actions.saveBrand(f)) onSaved(f.name.trim(), f.company.trim()) }
  return <Drawer title="Brand Creation" sub="Enter or Ctrl+S saves" onClose={onClose}
    foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save}>Create</Btn></>}>
    <div onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save() } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') save() }}>
      <Field label="Brand name"><input autoFocus value={f.name} onChange={e => setF({ ...f, name: e.target.value })} aria-label="New brand name" placeholder="e.g. Lumax, Minda, Brakes India" /></Field>
      <Field label="Company" hint="Manufacturer — filled in on the item when you pick this brand"><input value={f.company} onChange={e => setF({ ...f, company: e.target.value })} aria-label="New brand company" /></Field>
    </div>
  </Drawer>
}
