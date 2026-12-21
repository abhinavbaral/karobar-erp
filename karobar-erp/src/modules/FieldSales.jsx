import { useState } from 'react'
import { useStore } from '../store/store.jsx'
import { docTotals } from '../store/calc.js'
import { rs, todayISO, sum } from '../lib/format.js'
import { Btn, Badge, Card, Drawer, Field, Tabs, Empty } from '../components/ui.jsx'
import { RegionDrawer, regionCustomers } from './Regions.jsx'
import { TOWNS } from '../store/seed.js'
import { salesmen, userName, smColor } from '../store/calc.js'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const mins = (a, b) => { const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); return h2 * 60 + m2 - h1 * 60 - m1 }

function pos(s, pid) {
  const p = s.partners.find(x => x.id === pid), base = TOWNS[p.town] || [50, 50]
  const sameTown = s.partners.filter(x => x.type === 'C' && x.town === p.town), k = sameTown.findIndex(x => x.id === pid)
  return [base[0] + Math.cos(k * 2.1) * 3.2 * (k > 0), base[1] + Math.sin(k * 2.1) * 3.2 * (k > 0)]
}

export default function FieldSales({ go }) {
  const { user } = useStore()
  return user.role === 'Salesman' ? <MyDay go={go} /> : <Control />
}

function Control() {
  const { state: s, user } = useStore()
  const [tab, setTab] = useState('map')
  const today = todayISO(), sms = salesmen(s, true)
  const vis = s.visits.filter(v => v.date === today)
  const W = 100, H = 92

  return <div className="page">
    <div className="ph"><div><h1>Field sales</h1><p className="muted">Routes set by the owner, shop check-in and check-out times, and the orders each visit produced. In production the salesman's phone sends GPS with each check-in.</p></div></div>
    <Tabs value={tab} onChange={setTab} tabs={[['map', 'Today'], ['beats', 'Beat management']]} />
    {tab === 'map' && <div className="grid g-main">
      <Card title="Jhapa & Ilam — visits today" className="mapcard">
        <svg viewBox={`0 0 ${W} ${H}`} className="map" role="img" aria-label="Map of customer shops and today's visits">
          <path d="M2 60 Q20 40 40 46 T70 38 T98 30 L98 90 L2 90Z" className="land" />
          <path d="M44 0 Q46 30 40 60 T46 92" className="river" /><text x="47" y="8" className="rlab">Kankai</text>
          {Object.entries(TOWNS).map(([t, [x, y]]) => <text key={t} x={x} y={y - 4.5} className="town">{t}</text>)}
          {sms.map(u => { const pts = vis.filter(v => v.salesmanId === u.id).sort((a, b) => a.in.localeCompare(b.in)).map(v => pos(s, v.partnerId)); return pts.length > 1 && <polyline key={u.id} points={pts.map(p => p.join(',')).join(' ')} stroke={smColor(s, u.id)} className="trail" /> })}
          {s.partners.filter(p => p.type === 'C').map(p => { const [x, y] = pos(s, p.id), v = vis.find(z => z.partnerId === p.id); return <g key={p.id}>
            <circle cx={x} cy={y} r={v ? 1.9 : 1.2} fill={v ? smColor(s, v.salesmanId) : 'var(--mute)'} className={v && !v.out ? 'pulse' : ''}><title>{p.name}{v ? ` — in ${v.in}${v.out ? ', out ' + v.out : ', still there'}` : ''}</title></circle></g> })}
        </svg>
        <div className="legend">{sms.map(u => <span key={u.id}><i style={{ background: smColor(s, u.id) }} />{u.name}</span>)}<span><i className="grey" />Not visited today</span></div>
      </Card>
      <Card title="Check-ins">
        {sms.map(u => { const vs = vis.filter(v => v.salesmanId === u.id).sort((a, b) => a.in.localeCompare(b.in)), orders = s.docs.filter(d => d.kind === 'SO' && d.salesmanId === u.id && d.date === today)
          const route = s.routes.find(r => r.salesmanId === u.id)
          return <div key={u.id} className="sm">
            <h4 style={{ color: smColor(s, u.id) }}>{u.name} <small className="muted">· {vs.length}/{route?.stops.length || 0} stops · {orders.length} order{orders.length === 1 ? '' : 's'} · {rs(sum(orders, o => docTotals(o, s.company.vat).sub))}</small></h4>
            <ul className="visits">{vs.map(v => <li key={v.id}><b>{v.in}–{v.out || '…'}</b> {s.partners.find(p => p.id === v.partnerId).name} {v.out ? <small className="muted">· {mins(v.in, v.out)} min · {v.outcome}</small> : <Badge tone="info">on site</Badge>}</li>)}
              {!vs.length && <li className="muted">No check-ins yet.</li>}</ul>
          </div> })}
      </Card>
    </div>}
    {tab === 'beats' && <BeatManagement />}
  </div>
}

const ICON = {
  region: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 15V9a3 3 0 0 1 3-3h7M18 9v6a3 3 0 0 1-3 3H8',
  plan: 'M5 5h14v15H5zM5 9h14M9 3v4M15 3v4M9 14l2 2 4-4',
}
const Ico = ({ d }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>

function BeatManagement() {
  const { state: s, user } = useStore()
  const [region, setRegion] = useState(null), [route, setRoute] = useState(null), [plan, setPlan] = useState(null)
  const owner = ['Owner', 'Supervisor'].includes(user.role)
  const regionName = id => s.regions.find(r => r.id === id)?.name
  return <>
    <div className="beatcards">
      <div className="beatcard"><span className="bi"><Ico d={ICON.region} /></span><h3>Map Sales by Region</h3><p>Create sales regions to organize towns into clearly defined territories for better coverage.</p>
        {owner && <Btn onClick={() => setRegion({})}>+ Create Sales Region</Btn>}</div>
      <div className="beatcard"><span className="bi"><Ico d={ICON.route} /></span><h3>Manage Routes</h3><p>Create sales and delivery routes that put each region's shops in visiting order.</p>
        {owner && <Btn onClick={() => setRoute({ name: '', regionId: s.regions[0]?.id || '', salesmanId: '', days: [], stops: [] })}>+ New Route</Btn>}</div>
      <div className="beatcard"><span className="bi"><Ico d={ICON.plan} /></span><h3>Organize Customer Beats</h3><p>Set each salesman's week — which route on which day — so every shop gets visited on time.</p>
        {owner && <Btn onClick={() => setPlan({ salesmanId: '' })}>+ New Journey Plan</Btn>}</div>
    </div>

    <section className="howbeat"><h3>How beat management works</h3>
      <ol>{[['Create regions', 'Group towns into territories and give each salesman one.'], ['Build routes', 'List the shops in a region in the order they are visited.'], ['Plan the week', 'Give each salesman a route for each working day.'], ['Visit and check in', 'Salesmen see today\'s route on My day, check in at each shop and take orders.']].map(([t, d], i) =>
        <li key={t}><span>{i + 1}</span><b>{t}</b><small>{d}</small></li>)}</ol></section>

    <Card title={`Sales regions (${s.regions.length})`}>
      <div className="scroll"><table className="tbl stack"><thead><tr><th>Region</th><th>Towns</th><th className="r">Customers</th><th>Salesmen</th><th className="r">Routes</th><th></th></tr></thead>
        <tbody>{s.regions.map(r => <tr key={r.id}><td><b>{r.name}</b>{r.note && <><br /><small className="muted">{r.note}</small></>}</td><td>{r.towns.join(', ')}</td><td className="r">{regionCustomers(s, r).length}</td>
          <td>{s.salesmen.filter(m => m.regionId === r.id).map(m => m.name).join(', ') || '—'}</td><td className="r">{s.routes.filter(x => x.regionId === r.id).length}</td>
          <td className="r">{owner && <Btn className="sm" onClick={() => setRegion(r)}>Edit</Btn>}</td></tr>)}</tbody></table></div>
    </Card>

    <Card title={`Routes (${s.routes.length})`}>
      <div className="grid g-3">{s.routes.map(r => <div key={r.id} className="routecard">
        <header><b>{r.name}</b>{owner && <Btn className="sm" onClick={() => setRoute(r)}>Edit</Btn>}</header>
        <small className="muted">{regionName(r.regionId) || 'No region'} · <b style={{ color: smColor(s, r.salesmanId) }}>{userName(s, r.salesmanId) || 'Unassigned'}</b>{r.days.length ? ' · ' + r.days.join(', ') : ' · no days planned'}</small>
        <ol className="stops">{r.stops.map(id => <li key={id}>{s.partners.find(p => p.id === id)?.name} <small className="muted">{s.partners.find(p => p.id === id)?.town}</small></li>)}</ol>
      </div>)}</div>
      {!s.routes.length && <Empty>No routes yet.</Empty>}
    </Card>

    <Card title="Journey plans">
      <div className="scroll"><table className="tbl jp"><thead><tr><th>Salesman</th>{DAYS.map(d => <th key={d}>{d}</th>)}<th></th></tr></thead>
        <tbody>{salesmen(s, true).map(m => <tr key={m.id}><td><b style={{ color: smColor(s, m.id) }}>{m.name}</b><br /><small className="muted">{regionName(m.regionId) || 'No territory'}</small></td>
          {DAYS.map(d => { const r = s.routes.find(x => x.salesmanId === m.id && x.days.includes(d)); return <td key={d} className={r ? 'has' : ''}>{r ? r.name : d === 'Sat' ? <small className="muted">off</small> : '—'}</td> })}
          <td className="r">{owner && <Btn className="sm" onClick={() => setPlan({ salesmanId: m.id })}>Edit</Btn>}</td></tr>)}</tbody></table></div>
    </Card>

    {region && <RegionDrawer region={region.id ? region : null} onClose={() => setRegion(null)} />}
    {route && <RouteEdit route={route} onClose={() => setRoute(null)} />}
    {plan && <JourneyPlan salesmanId={plan.salesmanId} onClose={() => setPlan(null)} />}
  </>
}

function RouteEdit({ route, onClose }) {
  const { state: s, actions } = useStore()
  const [r, setR] = useState(structuredClone({ regionId: '', ...route }))
  const [all, setAll] = useState(false)
  const reg = s.regions.find(x => x.id === r.regionId)
  const shops = s.partners.filter(p => p.type === 'C' && (all || !reg || reg.towns.includes(p.town) || r.stops.includes(p.id)))
  const toggle = (k, v) => setR({ ...r, [k]: r[k].includes(v) ? r[k].filter(x => x !== v) : [...r[k], v] })
  return <Drawer title={route.id ? 'Edit route' : 'New route'} onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => { if (!r.name.trim()) return; actions.saveRoute(r); onClose() }}>Save route</Btn></>}>
    <Field label="Route name"><input value={r.name} onChange={e => setR({ ...r, name: e.target.value })} placeholder="e.g. Damak bazaar loop" /></Field>
    <Field label="Sales region"><select value={r.regionId} onChange={e => setR({ ...r, regionId: e.target.value })}><option value="">No region</option>{s.regions.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    <p className="lab">Shops, in visiting order (tap to add/remove){reg && <> · showing {reg.name}{' '}<button className="linkbtn" onClick={() => setAll(!all)}>{all ? 'only this region' : 'show all shops'}</button></>}</p>
    <div className="chips">{shops.map(p => <button key={p.id} className={r.stops.includes(p.id) ? 'on' : ''} onClick={() => toggle('stops', p.id)}>{r.stops.includes(p.id) ? r.stops.indexOf(p.id) + 1 + '. ' : ''}{p.name}<small> {p.town}</small></button>)}</div>
    <p className="muted small">Who drives this route on which day is set in the journey plan.</p>
  </Drawer>
}

function JourneyPlan({ salesmanId, onClose }) {
  const { state: s, actions } = useStore()
  const [sm, setSm] = useState(salesmanId || salesmen(s, true)[0]?.id || '')
  const plan = id => Object.fromEntries(DAYS.map(d => [d, s.routes.find(r => r.salesmanId === id && r.days.includes(d))?.id || '']))
  const [days, setDays] = useState(() => plan(sm))
  const m = s.salesmen.find(x => x.id === sm), mine = s.routes.filter(r => !m?.regionId || r.regionId === m.regionId || !r.regionId)
  const others = s.routes.filter(r => !mine.includes(r))
  const visits = Object.values(days).filter(Boolean).reduce((a, id) => a + (s.routes.find(r => r.id === id)?.stops.length || 0), 0)
  return <Drawer title="Journey plan" sub="A salesman's week: which route on which day" onClose={onClose}
    foot={<><span className="tot">{visits} shop visits a week</span><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => actions.saveJourneyPlan(sm, days) && onClose()}>Save journey plan</Btn></>}>
    <Field label="Salesman"><select value={sm} onChange={e => { setSm(e.target.value); setDays(plan(e.target.value)) }}>{salesmen(s, true).map(x => <option key={x.id} value={x.id}>{x.name}{x.regionId ? ' — ' + s.regions.find(r => r.id === x.regionId)?.name : ''}</option>)}</select></Field>
    <div className="jpform">{DAYS.map(d => <label key={d} className="field"><span>{d}</span>
      <select value={days[d]} onChange={e => setDays({ ...days, [d]: e.target.value })}><option value="">— No route —</option>
        <optgroup label={m?.regionId ? 'In ' + (s.regions.find(r => r.id === m.regionId)?.name) : 'Routes'}>{mine.map(r => <option key={r.id} value={r.id}>{r.name} ({r.stops.length} shops)</option>)}</optgroup>
        {others.length > 0 && <optgroup label="Other regions">{others.map(r => <option key={r.id} value={r.id}>{r.name} ({r.stops.length} shops)</option>)}</optgroup>}
      </select></label>)}</div>
  </Drawer>
}

function MyDay({ go }) {
  const { state: s, user, actions } = useStore()
  const today = todayISO(), dow = DAYS[new Date().getDay()]
  const routes = s.routes.filter(r => r.salesmanId === user.id), route = routes.find(r => r.days.includes(dow)) || routes[0]
  const vis = s.visits.filter(v => v.salesmanId === user.id && v.date === today), live = vis.find(v => !v.out)
  const [outcome, setOutcome] = useState('Order taken')
  return <div className="page narrow">
    <div className="ph"><div><h1>My day</h1><p className="muted">{route ? `${route.name} · ${route.days.includes(dow) ? 'scheduled today' : 'not scheduled today'}` : 'No route assigned'}. This is the screen the salesman sees on his phone.</p></div></div>
    {live && <div className="live">
      <p>Checked in at <b>{s.partners.find(p => p.id === live.partnerId).name}</b> since {live.in}</p>
      <div className="row"><select value={outcome} onChange={e => setOutcome(e.target.value)} aria-label="Visit outcome">{['Order taken', 'Collected payment', 'No order — stock full', 'Shop closed', 'Complaint / return'].map(o => <option key={o}>{o}</option>)}</select>
        <Btn onClick={() => go('sales', 'new-so')}>Take order</Btn><Btn kind="primary" onClick={() => actions.checkOut(live.id, outcome)}>Check out</Btn></div>
    </div>}
    <ol className="myroute">{(route?.stops || []).map((pid, i) => { const p = s.partners.find(x => x.id === pid), v = vis.find(x => x.partnerId === pid); return <li key={pid} className={v ? (v.out ? 'done' : 'now') : ''}>
      <span className="n">{i + 1}</span><div><b>{p.name}</b><small className="muted">{p.town}{v && ` · in ${v.in}${v.out ? ' · out ' + v.out + ' · ' + v.outcome : ''}`}</small></div>
      {!v && !live && <Btn kind="primary" className="sm" onClick={() => actions.checkIn(user.id, pid)}>Check in</Btn>}
    </li> })}</ol>
  </div>
}
