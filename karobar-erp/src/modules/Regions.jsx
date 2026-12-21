// Sales regions (territories): a named group of towns. Used by the salesman form and Beat management.
import { useState } from 'react'
import { useStore } from '../store/store.jsx'
import { TOWNS } from '../store/seed.js'
import { Btn, Drawer, Field } from '../components/ui.jsx'

export const allTowns = s => [...new Set([...Object.keys(TOWNS), ...s.partners.filter(p => p.type === 'C' && p.town).map(p => p.town), ...(s.regions || []).flatMap(r => r.towns)])].sort()
export const regionCustomers = (s, r) => s.partners.filter(p => p.type === 'C' && r?.towns.includes(p.town))

// create or edit one region
export function RegionForm({ region, onSaved, onCancel }) {
  const { state: s, actions } = useStore()
  const [r, setR] = useState(region || { name: '', towns: [], note: '' })
  const [extra, setExtra] = useState('')
  const towns = allTowns(s), owner = t => s.regions.find(x => x.id !== r.id && x.towns.includes(t))
  const toggle = t => setR({ ...r, towns: r.towns.includes(t) ? r.towns.filter(x => x !== t) : [...r.towns, t] })
  const addTown = () => { const t = extra.trim(); if (t && !r.towns.includes(t)) setR({ ...r, towns: [...r.towns, t] }); setExtra('') }
  const custs = regionCustomers(s, r)
  return <div className="regionform">
    <Field label="Region name"><input id="rg-name" value={r.name} onChange={e => setR({ ...r, name: e.target.value })} placeholder="e.g. Jhapa West" autoFocus /></Field>
    <p className="lab">Towns in this region</p>
    <div className="chips">{towns.map(t => { const o = owner(t); return <button type="button" key={t} className={r.towns.includes(t) ? 'on' : ''} onClick={() => toggle(t)} title={o ? 'Also in ' + o.name : ''}>{t}{o && !r.towns.includes(t) ? <small> · {o.name}</small> : ''}</button> })}</div>
    <div className="row"><input value={extra} onChange={e => setExtra(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTown() } }} placeholder="Add another town or area" style={{ maxWidth: 260 }} aria-label="New town" /><Btn type="button" onClick={addTown}>Add town</Btn></div>
    <Field label="Note"><input value={r.note || ''} onChange={e => setR({ ...r, note: e.target.value })} placeholder="Optional — e.g. border area, weekly market day" /></Field>
    <p className="muted small">{custs.length} customer{custs.length === 1 ? '' : 's'} in these towns{custs.length ? ': ' + custs.slice(0, 5).map(c => c.name).join(', ') + (custs.length > 5 ? '…' : '') : ''}</p>
    <div className="endbar">{onCancel && <Btn type="button" onClick={onCancel}>Cancel</Btn>}<Btn type="button" kind="primary" onClick={() => { if (actions.saveRegion(r)) onSaved?.(r) }}>{r.id ? 'Save region' : 'Create sales region'}</Btn></div>
  </div>
}

export function RegionDrawer({ region, onClose }) {
  return <Drawer title={region ? 'Edit sales region' : 'Create sales region'} sub="A territory is a group of towns your salesmen cover" onClose={onClose}>
    <RegionForm region={region} onSaved={onClose} onCancel={onClose} />
  </Drawer>
}

// opened by the Territory button on the salesman form: pick a region, or make a new one
export function RegionPicker({ value, onPick, onClose }) {
  const { state: s } = useStore()
  const [creating, setCreating] = useState(!s.regions.length)
  return <Drawer title="Territory" sub="Choose the sales region this salesman covers" onClose={onClose}>
    {creating ? <RegionForm onCancel={s.regions.length ? () => setCreating(false) : onClose} onSaved={r => onPick({ newName: r.name.trim() })} />
      : <>
        <ul className="regionlist">{s.regions.map(r => { const sm = s.salesmen.filter(m => m.regionId === r.id); return <li key={r.id}>
          <button type="button" className={value === r.id ? 'on' : ''} onClick={() => onPick({ id: r.id })}>
            <b>{r.name}</b><small>{r.towns.join(', ') || 'No towns yet'}</small>
            <small className="muted">{regionCustomers(s, r).length} customers{sm.length ? ' · ' + sm.map(m => m.name).join(', ') : ''}</small>
          </button></li> })}</ul>
        <div className="endbar">{value && <Btn type="button" onClick={() => onPick({ id: '' })}>Clear territory</Btn>}<Btn type="button" kind="primary" onClick={() => setCreating(true)}>+ Create sales region</Btn></div>
      </>}
  </Drawer>
}
