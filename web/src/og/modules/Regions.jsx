// Sales regions (territories): a named group of towns, and the routes salesmen run inside it.
// Opened from the Territory button on the salesman form.
import { useState } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { TOWNS } from '@shared/store/seed.js'
import { Btn, Drawer, Field, Badge } from '../components/ui.jsx'
import { salesmen } from '@shared/store/calc.js'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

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
    <div className="endbar">{onCancel && <Btn type="button" onClick={onCancel}>{r.id ? 'Back' : 'Cancel'}</Btn>}<Btn type="button" kind="primary" onClick={() => { if (actions.saveRegion(r)) onSaved?.(r) }}>{r.id ? 'Save region' : 'Create sales region'}</Btn></div>
    {r.id ? <RegionRoutes region={r} /> : <p className="muted small">Create the region first, then add its routes.</p>}
  </div>
}

// the routes inside one region: shops in visiting order, who runs it and on which days
function RegionRoutes({ region }) {
  const { state: s } = useStore()
  const [edit, setEdit] = useState(null)
  const routes = s.routes.filter(x => x.regionId === region.id)
  const name = id => s.salesmen.find(m => m.id === id)?.name
  if (edit) return <RouteForm route={edit} region={region} onDone={() => setEdit(null)} />
  return <div className="regionroutes">
    <div className="row between"><h4>Routes in {region.name || 'this region'}</h4><Btn type="button" onClick={() => setEdit({ name: '', regionId: region.id, stops: [], salesmanId: '', days: [] })}>+ New route</Btn></div>
    {routes.length ? <ul className="routelist">{routes.map(x => <li key={x.id}><button type="button" onClick={() => setEdit(structuredClone(x))}>
      <b>{x.name}</b><small>{x.stops.length} shops · {name(x.salesmanId) || 'no salesman'} · {x.days.length ? x.days.join(', ') : 'no days set'}</small>
      <small className="muted">{x.stops.map(id => s.partners.find(p => p.id === id)?.name).filter(Boolean).join(' → ')}</small></button></li>)}</ul>
      : <p className="muted small">No routes yet.</p>}
  </div>
}

function RouteForm({ route, region, onDone }) {
  const { state: s, actions } = useStore()
  const [r, setR] = useState(route)
  const shops = s.partners.filter(p => p.type === 'C' && (region.towns.includes(p.town) || r.stops.includes(p.id)))
  const toggle = (k, v) => setR({ ...r, [k]: r[k].includes(v) ? r[k].filter(x => x !== v) : [...r[k], v] })
  const clash = r.salesmanId && r.days.filter(d => s.routes.some(x => x.id !== r.id && x.salesmanId === r.salesmanId && x.days.includes(d)))
  const save = () => { if (!r.name.trim()) return; actions.saveRoute({ ...r, name: r.name.trim() }); onDone() }
  return <div className="regionroutes">
    <h4>{r.id ? 'Edit route' : 'New route'} · {region.name}</h4>
    <Field label="Route name"><input value={r.name} onChange={e => setR({ ...r, name: e.target.value })} placeholder="e.g. Damak bazaar loop" aria-label="Route name" autoFocus /></Field>
    <p className="lab">Shops, in visiting order (tap to add or remove)</p>
    <div className="chips">{shops.map(p => <button type="button" key={p.id} className={r.stops.includes(p.id) ? 'on' : ''} onClick={() => toggle('stops', p.id)}>{r.stops.includes(p.id) ? r.stops.indexOf(p.id) + 1 + '. ' : ''}{p.name}<small> {p.town}</small></button>)}</div>
    {!shops.length && <p className="muted small">No customers in {region.towns.join(', ') || 'these towns'} yet.</p>}
    <div className="form2">
      <Field label="Salesman"><select value={r.salesmanId || ''} onChange={e => setR({ ...r, salesmanId: e.target.value })} aria-label="Route salesman"><option value="">Not assigned</option>{salesmen(s, true).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
    </div>
    <p className="lab">Days</p>
    <div className="chips">{DAYS.map(d => <button type="button" key={d} className={r.days.includes(d) ? 'on' : ''} onClick={() => toggle('days', d)}>{d}</button>)}</div>
    {clash?.length > 0 && <p className="warn">{s.salesmen.find(m => m.id === r.salesmanId)?.name} already has a route on {clash.join(', ')}.</p>}
    <div className="endbar"><Btn type="button" onClick={onDone}>Cancel</Btn><Btn type="button" kind="primary" onClick={save}>Save route</Btn></div>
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
  const [creating, setCreating] = useState(!s.regions.length), [editing, setEditing] = useState(null)
  const ed = editing && s.regions.find(x => x.id === editing)
  return <Drawer wide title="Territory" sub="Choose the sales region this salesman covers, and set up its routes" onClose={onClose}>
    {ed ? <RegionForm key={ed.id} region={structuredClone(ed)} onCancel={() => setEditing(null)} onSaved={() => setEditing(null)} /> : creating ? <RegionForm onCancel={s.regions.length ? () => setCreating(false) : onClose} onSaved={r => onPick({ newName: r.name.trim() })} />
      : <>
        <ul className="regionlist">{s.regions.map(r => { const sm = s.salesmen.filter(m => m.regionId === r.id); return <li key={r.id}>
          <button type="button" className={value === r.id ? 'on' : ''} onClick={() => onPick({ id: r.id })}>
            <b>{r.name}</b><small>{r.towns.join(', ') || 'No towns yet'}</small>
            <small className="muted">{regionCustomers(s, r).length} customers · {s.routes.filter(x => x.regionId === r.id).length} routes{sm.length ? ' · ' + sm.map(m => m.name).join(', ') : ''}</small>
          </button><button type="button" className="linkbtn" onClick={() => setEditing(r.id)}>Edit & routes</button></li> })}</ul>
        <div className="endbar">{value && <Btn type="button" onClick={() => onPick({ id: '' })}>Clear territory</Btn>}<Btn type="button" kind="primary" onClick={() => setCreating(true)}>+ Create sales region</Btn></div>
      </>}
  </Drawer>
}
