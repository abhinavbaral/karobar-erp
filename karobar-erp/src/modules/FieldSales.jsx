import { useMemo, useState } from 'react'
import { SALESMAN_APP } from '../lib/app.js'
import { useStore } from '../store/store.jsx'
import { docTotals } from '../store/calc.js'
import { rs, todayISO, sum } from '../lib/format.js'
import { Btn, Badge, Card } from '../components/ui.jsx'
import { TOWNS } from '../store/seed.js'
import GoogleMap, { hasGoogleKey } from '../components/GoogleMap.jsx'
import { latLngOf, gmapsPlace, gmapsRoute } from '../lib/geo.js'
import { setOrderFor } from '../lib/intent.js'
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
  const today = todayISO(), sms = salesmen(s, true)
  const vis = s.visits.filter(v => v.date === today)
  const W = 100, H = 92
  const [gFail, setGFail] = useState(!hasGoogleKey)
  const P = id => s.partners.find(x => x.id === id)
  const pins = useMemo(() => s.partners.filter(p => p.type === 'C').map(p => { const v = vis.find(z => z.partnerId === p.id), pos = latLngOf(s, p); return pos && { id: p.id, pos, big: !!v, color: v ? smColor(s, v.salesmanId) : '#8a94a6', title: p.name + (v ? ` — in ${v.in}${v.out ? ', out ' + v.out : ', still there'}` : '') } }).filter(Boolean), [s])
  const lines = useMemo(() => sms.map(u => ({ id: u.id, color: smColor(s, u.id), path: vis.filter(v => v.salesmanId === u.id).sort((a, b) => a.in.localeCompare(b.in)).map(v => latLngOf(s, P(v.partnerId))).filter(Boolean) })).filter(l => l.path.length > 1), [s])

  return <div className="page">
    <div className="ph"><div><h1>Field sales</h1><p className="muted">Today's trips and check-ins. Routes are set up under each salesman's Territory.</p></div></div>
    <CommandCentre />
    <div className="grid g-main">
      <Card title="Jhapa & Ilam — visits today" className="mapcard">
        {!gFail ? <GoogleMap pins={pins} lines={lines} onFail={() => setGFail(true)} /> : <svg viewBox={`0 0 ${W} ${H}`} className="map" role="img" aria-label="Map of customer shops and today's visits">
          <path d="M2 60 Q20 40 40 46 T70 38 T98 30 L98 90 L2 90Z" className="land" />
          <path d="M44 0 Q46 30 40 60 T46 92" className="river" /><text x="47" y="8" className="rlab">Kankai</text>
          {Object.entries(TOWNS).map(([t, [x, y]]) => <text key={t} x={x} y={y - 4.5} className="town">{t}</text>)}
          {sms.map(u => { const pts = vis.filter(v => v.salesmanId === u.id).sort((a, b) => a.in.localeCompare(b.in)).map(v => pos(s, v.partnerId)); return pts.length > 1 && <polyline key={u.id} points={pts.map(p => p.join(',')).join(' ')} stroke={smColor(s, u.id)} className="trail" /> })}
          {s.partners.filter(p => p.type === 'C').map(p => { const [x, y] = pos(s, p.id), v = vis.find(z => z.partnerId === p.id); return <g key={p.id}>
            <circle cx={x} cy={y} r={v ? 1.9 : 1.2} fill={v ? smColor(s, v.salesmanId) : 'var(--mute)'} className={v && !v.out ? 'pulse' : ''}><title>{p.name}{v ? ` — in ${v.in}${v.out ? ', out ' + v.out : ', still there'}` : ''}</title></circle></g> })}
        </svg>}
        <div className="legend">{sms.map(u => <span key={u.id}><i style={{ background: smColor(s, u.id) }} />{u.name}</span>)}<span><i className="grey" />Not visited today</span></div>
        {gFail && <p className="muted small">{hasGoogleKey ? 'Google Maps could not load here — showing the simple map.' : 'Simple map. The hosted app shows Google Maps once VITE_GOOGLE_MAPS_KEY is set.'} Shop and route links below open in Google Maps.</p>}
      </Card>
      <Card title="Check-ins">
        {sms.map(u => { const vs = vis.filter(v => v.salesmanId === u.id).sort((a, b) => a.in.localeCompare(b.in)), orders = s.docs.filter(d => d.kind === 'SO' && d.salesmanId === u.id && d.date === today)
          const route = s.routes.find(r => r.salesmanId === u.id)
          return <div key={u.id} className="sm">
            <h4 style={{ color: smColor(s, u.id) }}>{u.name} <small className="muted">· {vs.length}/{route?.stops.length || 0} stops · {orders.length} order{orders.length === 1 ? '' : 's'} · {rs(sum(orders, o => docTotals(o, s.company.vat).sub))}</small></h4>
            {route && <a className="maplink" href={gmapsRoute(route.stops.map(id => latLngOf(s, P(id))))} target="_blank" rel="noreferrer">Route in Google Maps ↗</a>}
            <ul className="visits">{vs.map(v => <li key={v.id}><b>{v.in}–{v.out || '…'}</b> <a href={gmapsPlace(latLngOf(s, P(v.partnerId)), P(v.partnerId).name)} target="_blank" rel="noreferrer">{P(v.partnerId).name}</a> {v.out ? <small className="muted">· {mins(v.in, v.out)} min · {v.outcome}</small> : <Badge tone="info">on site</Badge>}</li>)}
              {!vs.length && <li className="muted">No check-ins yet.</li>}</ul>
          </div> })}
      </Card>
    </div>
  </div>
}

function MyDay({ go }) {
  const { state: s, user, actions } = useStore()
  const today = todayISO(), dow = DAYS[new Date().getDay()]
  const routes = s.routes.filter(r => r.salesmanId === user.id), route = routes.find(r => r.days.includes(dow)) || routes[0]
  const vis = s.visits.filter(v => v.salesmanId === user.id && v.date === today), live = vis.find(v => !v.out)
  const [outcome, setOutcome] = useState('Order taken'), [km, setKm] = useState('')
  const trip = (s.trips || []).filter(x => x.salesmanId === user.id && x.date === today).slice(-1)[0], onTrip = trip && !trip.end
  return <div className="page narrow">
    <div className="ph"><div><h1>My day</h1><p className="muted">{route ? `${route.name} · ${route.days.includes(dow) ? 'scheduled today' : 'not scheduled today'}` : 'No route assigned'}{SALESMAN_APP ? '' : '. This is the screen the salesman sees on his phone.'}</p></div></div>
    <div className={'tripbar' + (onTrip ? ' on' : '')}>
      {onTrip ? <><span><b>On trip</b> since {trip.start}{trip.startKm != null && ` · start ${trip.startKm.toLocaleString('en-IN')} km`} · {vis.length} visit{vis.length === 1 ? '' : 's'}</span>
          <input type="number" min="0" placeholder="End km" value={km} onChange={e => setKm(e.target.value)} aria-label="Odometer at end" />
          <Btn onClick={() => actions.endTrip(trip.id, km) && setKm('')}>End trip</Btn></>
        : <><span>{trip ? <>Trip ended at {trip.end}{trip.endKm != null && trip.startKm != null && ` · ${trip.endKm - trip.startKm} km`}</> : 'Start your trip before the first shop.'}</span>
          <input type="number" min="0" placeholder="Start km" value={km} onChange={e => setKm(e.target.value)} aria-label="Odometer at start" />
          <Btn kind="primary" onClick={() => actions.startTrip(user.id, km) && setKm('')}>{trip ? 'Start another trip' : 'Start trip'}</Btn></>}
    </div>
    {live && <div className="live">
      <p>Checked in at <b>{s.partners.find(p => p.id === live.partnerId).name}</b> since {live.in}</p>
      <div className="row"><select value={outcome} onChange={e => setOutcome(e.target.value)} aria-label="Visit outcome">{['Order taken', 'Collected payment', 'No order — stock full', 'Shop closed', 'Complaint / return'].map(o => <option key={o}>{o}</option>)}</select>
        <Btn onClick={() => { setOrderFor(live.partnerId); go('sales', 'new-so') }}>Take order</Btn><Btn kind="primary" onClick={() => actions.checkOut(live.id, outcome)}>Check out</Btn></div>
    </div>}
    {route && <p><a className="maplink" href={gmapsRoute(route.stops.filter(id => !vis.some(v => v.partnerId === id && v.out)).map(id => latLngOf(s, s.partners.find(x => x.id === id))))} target="_blank" rel="noreferrer">Open the rest of today's route in Google Maps ↗</a></p>}
    <ol className="myroute">{(route?.stops || []).map((pid, i) => { const p = s.partners.find(x => x.id === pid), v = vis.find(x => x.partnerId === pid); return <li key={pid} className={v ? (v.out ? 'done' : 'now') : ''}>
      <span className="n">{i + 1}</span><div><b>{p.name}</b><small className="muted">{p.town}{v && ` · in ${v.in}${v.out ? ' · out ' + v.out + ' · ' + v.outcome : ''}`}</small></div>
      {!v && <a className="maplink sm" href={gmapsPlace(latLngOf(s, p), p.name)} target="_blank" rel="noreferrer" aria-label={'Directions to ' + p.name}>Map ↗</a>}
      {!v && !live && onTrip && <Btn kind="primary" className="sm" onClick={() => actions.checkIn(user.id, pid)}>Check in</Btn>}
    </li> })}</ol>
  </div>
}

// owner / supervisor: where every salesman is right now, and today's activity as it happens
function CommandCentre() {
  const { state: s } = useStore()
  const today = todayISO(), sms = salesmen(s, true), P = id => s.partners.find(x => x.id === id)
  const trips = (s.trips || []).filter(x => x.date === today), vis = s.visits.filter(v => v.date === today)
  const orders = s.docs.filter(d => d.kind === 'SO' && d.date === today)
  const cards = sms.map(u => {
    const tr = trips.filter(x => x.salesmanId === u.id).slice(-1)[0], vs = vis.filter(v => v.salesmanId === u.id), live = vs.find(v => !v.out), os = orders.filter(o => o.salesmanId === u.id)
    const route = s.routes.find(r => r.salesmanId === u.id)
    const status = live ? `At ${P(live.partnerId)?.name} since ${live.in}` : tr && !tr.end ? 'On the road' : tr ? `Trip ended ${tr.end}` : 'Not started'
    const tone = live ? 'ok' : tr && !tr.end ? 'info' : tr ? 'mute' : 'warn'
    return { u, tr, vs, os, status, tone, planned: route?.stops.length || 0 } })
  const feed = [
    ...trips.flatMap(x => [{ t: x.start, sid: x.salesmanId, text: 'started the trip' + (x.startKm != null ? ` at ${x.startKm.toLocaleString('en-IN')} km` : '') }, ...(x.end ? [{ t: x.end, sid: x.salesmanId, text: 'ended the trip' + (x.endKm != null && x.startKm != null ? ` · ${x.endKm - x.startKm} km` : '') }] : [])]),
    ...vis.flatMap(v => [{ t: v.in, sid: v.salesmanId, text: `checked in at ${P(v.partnerId)?.name}` }, ...(v.out ? [{ t: v.out, sid: v.salesmanId, text: `checked out of ${P(v.partnerId)?.name} — ${v.outcome}` }] : [])]),
    ...orders.filter(o => o.salesmanId).map(o => ({ t: o.approvals?.[0]?.at?.slice(11) || '', sid: o.salesmanId, text: `took order ${o.no} for ${P(o.partnerId)?.name} · ${rs(docTotals(o, s.company.vat).total)}` })),
  ].filter(e => e.t).sort((a, b) => b.t.localeCompare(a.t))
  return <Card title="Command centre" action={<span className="muted small">Today · {cards.filter(c => c.tr && !c.tr.end).length} on the road · {vis.length} visits · {orders.length} orders</span>}>
    <div className="cc-grid">{cards.map(({ u, tr, vs, os, status, tone, planned }) => <div key={u.id} className="cc" style={{ borderLeftColor: smColor(s, u.id) }}>
      <b>{u.name}</b> <Badge tone={tone}>{status}</Badge>
      <small className="muted">{tr ? `Trip ${tr.start}${tr.end ? '–' + tr.end : ''}${tr.endKm != null && tr.startKm != null ? ` · ${tr.endKm - tr.startKm} km` : ''}` : 'No trip today'} · {vs.length}/{planned} shops · {os.length} order{os.length === 1 ? '' : 's'} {os.length ? rs(sum(os, o => docTotals(o, s.company.vat).sub)) : ''}</small>
    </div>)}</div>
    <h4>Live feed</h4>
    <ul className="feed">{feed.slice(0, 30).map((e, i) => <li key={i}><span className="t">{e.t}</span><i style={{ background: smColor(s, e.sid) }} /><b>{userName(s, e.sid)}</b> {e.text}</li>)}
      {!feed.length && <li className="muted">Nothing yet today.</li>}</ul>
  </Card>
}
