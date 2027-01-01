import { useMemo, useState } from 'react'
import { takeIntent } from '../lib/intent.js'
import { useStore } from '@shared/store/store.jsx'
import { docTotals } from '@shared/store/calc.js'
import { rs, todayISO, sum } from '@shared/lib/format.js'
import { Btn, Badge, Card, Tabs } from '../components/ui.jsx'
import { Collections, CashWithSalesmen, Cheques, FieldExpenses, Targets, Stations, Earnings, VisitMap } from './FieldMoney.jsx'
import { TOWNS } from '@shared/store/seed.js'
import GoogleMap, { hasGoogleKey } from '../components/GoogleMap.jsx'
import { latLngOf, gmapsPlace, gmapsRoute } from '../lib/geo.js'
import { setOrderFor } from '../lib/intent.js'
import { salesmen, userName, smColor } from '@shared/store/calc.js'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const mins = (a, b) => { const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); return h2 * 60 + m2 - h1 * 60 - m1 }

function pos(s, pid) {
  const p = s.partners.find(x => x.id === pid), base = TOWNS[p.town] || [50, 50]
  const sameTown = s.partners.filter(x => x.type === 'C' && x.town === p.town), k = sameTown.findIndex(x => x.id === pid)
  return [base[0] + Math.cos(k * 2.1) * 3.2 * (k > 0), base[1] + Math.sin(k * 2.1) * 3.2 * (k > 0)]
}

// office view of the field team. Salesmen themselves work in the phone app (salesman-app/).
export default function FieldSales() {
  return <Control />
}

function Control() {
  const { state: s, user } = useStore()
  const [tab, setTab] = useState(() => takeIntent('field-expenses') ? 'expenses' : 'today')
  const waitExp = (s.fieldExpenses || []).filter(e => e.status === 'Pending').length, openChq = (s.payments || []).filter(p => p.cheque && p.cheque.status === 'In hand').length
  const today = todayISO(), sms = salesmen(s, true)
  const vis = s.visits.filter(v => v.date === today)
  const W = 100, H = 92
  const [gFail, setGFail] = useState(!hasGoogleKey)
  const P = id => s.partners.find(x => x.id === id)
  const pins = useMemo(() => s.partners.filter(p => p.type === 'C').map(p => { const v = vis.find(z => z.partnerId === p.id), pos = latLngOf(s, p); return pos && { id: p.id, pos, big: !!v, color: v ? smColor(s, v.salesmanId) : '#8a94a6', title: p.name + (v ? ` — in ${v.in}${v.out ? ', out ' + v.out : ', still there'}` : '') } }).filter(Boolean), [s])
  const lines = useMemo(() => sms.map(u => ({ id: u.id, color: smColor(s, u.id), path: vis.filter(v => v.salesmanId === u.id).sort((a, b) => a.in.localeCompare(b.in)).map(v => latLngOf(s, P(v.partnerId))).filter(Boolean) })).filter(l => l.path.length > 1), [s])

  return <div className="page">
    <div className="ph"><div><h1>Field sales</h1><p className="muted">Check-ins on the map and the salesmen's money — collections by station, cash they hold, cheques, expenses, targets and earnings.</p></div></div>
    <Tabs value={tab} onChange={setTab} tabs={[['today', 'Today'], ['collections', 'Collections'], ['cash', 'Cash with salesmen'], ['cheques', 'Cheques' + (openChq ? ` (${openChq})` : '')], ['expenses', 'Field expenses' + (waitExp ? ` (${waitExp})` : '')], ['targets', 'Targets'], ['earnings', 'Earnings'], ['stations', 'Stations']]} />
    {tab === 'collections' && <Collections />}{tab === 'cash' && <CashWithSalesmen />}{tab === 'cheques' && <Cheques />}{tab === 'expenses' && <FieldExpenses />}{tab === 'targets' && <Targets />}{tab === 'stations' && <Stations />}{tab === 'earnings' && <Earnings />}
    {tab === 'today' && <>
    <CommandCentre />
    <VisitMap />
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
  </>}
  </div>
}


// owner / supervisor: where every salesman is right now, and today's activity as it happens
function CommandCentre() {
  const { state: s } = useStore()
  const today = todayISO(), sms = salesmen(s, true), P = id => s.partners.find(x => x.id === id)
  const vis = s.visits.filter(v => v.date === today)
  const coll = (s.payments || []).filter(p => p.salesmanId && p.date === today)
  const orders = s.docs.filter(d => d.kind === 'SO' && d.date === today)
  const cards = sms.map(u => {
    const vs = vis.filter(v => v.salesmanId === u.id).sort((a, b) => a.in.localeCompare(b.in)), live = vs.find(v => !v.out), os = orders.filter(o => o.salesmanId === u.id), cs = coll.filter(p => p.salesmanId === u.id), last = vs[vs.length - 1]
    const route = s.routes.find(r => r.salesmanId === u.id)
    const status = live ? `At ${P(live.partnerId)?.name} since ${live.in}` : last ? `Last out ${last.out} — ${P(last.partnerId)?.name}` : 'No visit yet'
    const tone = live ? 'ok' : last ? 'info' : 'warn'
    return { u, vs, os, cs, status, tone, planned: route?.stops.length || 0 } })
  const feed = [
    ...coll.map(p => ({ t: (p.at || '').slice(11), sid: p.salesmanId, text: `collected ${rs(p.amount)} ${p.mode === 'Cheque' ? 'cheque' : 'cash'} from ${P(p.partnerId)?.name} · ${p.no}` })),
    ...vis.flatMap(v => [{ t: v.in, sid: v.salesmanId, text: `checked in at ${P(v.partnerId)?.name}` }, ...(v.out ? [{ t: v.out, sid: v.salesmanId, text: `checked out of ${P(v.partnerId)?.name} — ${v.outcome}` }] : [])]),
    ...orders.filter(o => o.salesmanId).map(o => ({ t: o.approvals?.[0]?.at?.slice(11) || '', sid: o.salesmanId, text: `took order ${o.no} for ${P(o.partnerId)?.name} · ${rs(docTotals(o, s.company.vat).total)}` })),
  ].filter(e => e.t).sort((a, b) => b.t.localeCompare(a.t))
  return <Card title="Command centre" action={<span className="muted small">Today · {vis.length} visits · {orders.length} orders · {rs(sum(coll, p => p.amount))} collected</span>}>
    <div className="cc-grid">{cards.map(({ u, vs, os, cs, status, tone, planned }) => <div key={u.id} className="cc" style={{ borderLeftColor: smColor(s, u.id) }}>
      <b>{u.name}</b> <Badge tone={tone}>{status}</Badge>
      <small className="muted">{vs.length}/{planned} shops · collected {rs(sum(cs, p => p.amount))} · {os.length} order{os.length === 1 ? '' : 's'} {os.length ? rs(sum(os, o => docTotals(o, s.company.vat).sub)) : ''}</small>
    </div>)}</div>
    <h4>Live feed</h4>
    <ul className="feed">{feed.slice(0, 30).map((e, i) => <li key={i}><span className="t">{e.t}</span><i style={{ background: smColor(s, e.sid) }} /><b>{userName(s, e.sid)}</b> {e.text}</li>)}
      {!feed.length && <li className="muted">Nothing yet today.</li>}</ul>
  </Card>
}
