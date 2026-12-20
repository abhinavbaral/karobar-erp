import { useState } from 'react'
import { useStore } from '../store/store.jsx'
import { docTotals } from '../store/calc.js'
import { rs, todayISO, sum } from '../lib/format.js'
import { Btn, Badge, Card, Drawer, Field, Tabs } from '../components/ui.jsx'
import { TOWNS } from '../store/seed.js'
import { salesmen, userName, smColor } from '../store/calc.js'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const COLORS = { u3: '#C41C24', u4: '#1f6feb', u5: '#d97706' }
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
  const [tab, setTab] = useState('map'), [edit, setEdit] = useState(null)
  const today = todayISO(), sms = salesmen(s, true)
  const vis = s.visits.filter(v => v.date === today)
  const W = 100, H = 92

  return <div className="page">
    <div className="ph"><div><h1>Field sales</h1><p className="muted">Routes set by the owner, shop check-in and check-out times, and the orders each visit produced. In production the salesman's phone sends GPS with each check-in.</p></div></div>
    <Tabs value={tab} onChange={setTab} tabs={[['map', 'Today'], ['routes', 'Routes', s.routes.length]]} />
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
    {tab === 'routes' && <>
      {user.role === 'Owner' && <Btn kind="primary" onClick={() => setEdit({ name: '', salesmanId: 'u3', days: [], stops: [] })}>New route</Btn>}
      <div className="grid g-3">{s.routes.map(r => <Card key={r.id} title={r.name} action={user.role === 'Owner' && <Btn className="sm" onClick={() => setEdit(r)}>Edit</Btn>}>
        <p><b style={{ color: smColor(s, r.salesmanId) }}>{userName(s, r.salesmanId) || 'Unassigned'}</b> · {r.days.join(', ')}</p>
        <ol className="stops">{r.stops.map(id => <li key={id}>{s.partners.find(p => p.id === id)?.name} <small className="muted">{s.partners.find(p => p.id === id)?.town}</small></li>)}</ol>
      </Card>)}</div>
    </>}
    {edit && <RouteEdit route={edit} onClose={() => setEdit(null)} />}
  </div>
}

function RouteEdit({ route, onClose }) {
  const { state: s, actions } = useStore()
  const [r, setR] = useState(structuredClone(route))
  const toggle = (k, v) => setR({ ...r, [k]: r[k].includes(v) ? r[k].filter(x => x !== v) : [...r[k], v] })
  return <Drawer title={route.id ? 'Edit route' : 'New route'} onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={() => { actions.saveRoute(r); onClose() }}>Save route</Btn></>}>
    <Field label="Route name"><input value={r.name} onChange={e => setR({ ...r, name: e.target.value })} /></Field>
    <Field label="Salesman"><select value={r.salesmanId} onChange={e => setR({ ...r, salesmanId: e.target.value })}>{salesmen(s, true).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
    <p className="lab">Days</p><div className="chips">{DAYS.map(d => <button key={d} className={r.days.includes(d) ? 'on' : ''} onClick={() => toggle('days', d)}>{d}</button>)}</div>
    <p className="lab">Stops, in visiting order (tap to add/remove)</p>
    <div className="chips">{s.partners.filter(p => p.type === 'C').map(p => <button key={p.id} className={r.stops.includes(p.id) ? 'on' : ''} onClick={() => toggle('stops', p.id)}>{r.stops.includes(p.id) ? r.stops.indexOf(p.id) + 1 + '. ' : ''}{p.name}</button>)}</div>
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
        <Btn onClick={() => go('transactions', 'new-so')}>Take order</Btn><Btn kind="primary" onClick={() => actions.checkOut(live.id, outcome)}>Check out</Btn></div>
    </div>}
    <ol className="myroute">{(route?.stops || []).map((pid, i) => { const p = s.partners.find(x => x.id === pid), v = vis.find(x => x.partnerId === pid); return <li key={pid} className={v ? (v.out ? 'done' : 'now') : ''}>
      <span className="n">{i + 1}</span><div><b>{p.name}</b><small className="muted">{p.town}{v && ` · in ${v.in}${v.out ? ' · out ' + v.out + ' · ' + v.outcome : ''}`}</small></div>
      {!v && !live && <Btn kind="primary" className="sm" onClick={() => actions.checkIn(user.id, pid)}>Check in</Btn>}
    </li> })}</ol>
  </div>
}
