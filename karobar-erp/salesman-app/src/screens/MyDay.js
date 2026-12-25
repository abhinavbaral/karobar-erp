// My day: work the route shop by shop (check in, take order, collect, check out), targets, dues, collections by station, top customers.
import { useState } from 'react'
import { ScrollView, View, Pressable } from 'react-native'
import { useStore } from '../../../src/store/store.jsx'
import { docTotals } from '../../../src/store/calc.js'
import { rs, todayISO, sum } from '../../../src/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Input, Chip, Badge, Stat, Row, useTheme, s as S } from '../ui.js'
import { OUTCOMES, todaysRoute, mapTo, mapRoute } from '../helpers.js'
import { progress, thisMonthKey, thisFYKey, fieldCollections, byStation, topCustomers, toCollect, cashWith, periodRange } from '../../../src/store/field.js'
import Pie from '../Pie.js'

export default function MyDay() {
  const { state: st, user, actions } = useStore(), nav = useNav(), { c } = useTheme()
  const today = todayISO(), { route, scheduled } = todaysRoute(st, user)
  const vis = st.visits.filter(v => v.salesmanId === user.id && v.date === today), live = vis.find(v => !v.out)
  const orders = st.docs.filter(d => d.kind === 'SO' && d.salesmanId === user.id && d.date === today)
  const [outcome, setOutcome] = useState(OUTCOMES[0])
  const P = id => st.partners.find(p => p.id === id)
  const left = (route?.stops || []).filter(id => !vis.some(v => v.partnerId === id && v.out))

  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T style={S.h1}>My day</T>
    <T mute>{route ? `${route.name} · ${scheduled ? 'scheduled today' : 'not scheduled today'}` : 'No route assigned yet — ask the office.'}</T>

    <View style={[S.wrap, { marginHorizontal: -4, marginTop: 10 }]}>
      <Stat label="Shops visited" value={`${vis.filter(v => v.out).length}/${route?.stops.length || 0}`} />
      <Stat label="Orders today" value={`${orders.length} · ${rs(sum(orders, o => docTotals(o, st.company.vat).sub))}`} />
    </View>


    {live && <Card style={{ borderColor: c.info, backgroundColor: c.infoBg }}>
      <T>Checked in at <T b>{P(live.partnerId).name}</T> since {live.in}</T>
      <T mute size={13} style={{ marginTop: 10, marginBottom: 6 }}>How did the visit go?</T>
      <View style={S.wrap}>{OUTCOMES.map(o => <Chip key={o} text={o} on={outcome === o} onPress={() => setOutcome(o)} />)}</View>
      <Row style={{ marginTop: 4 }}>
        <Btn title="Take order" style={{ flex: 1, marginRight: 8 }} onPress={() => nav.push('newOrder', { partnerId: live.partnerId })} />
        <Btn kind="primary" title="Check out" style={{ flex: 1 }} onPress={() => actions.checkOut(live.id, outcome)} />
      </Row>
    </Card>}

    <TargetsCard />
    <CollectCard />

    {route && left.length > 0 && <Pressable onPress={() => mapRoute(st, left)} accessibilityRole="link" style={{ marginVertical: 6 }}>
      <T color={c.info} b>Open the rest of today's route in Google Maps ↗</T></Pressable>}

    <T style={S.h2}>Route</T>
    {(route?.stops || []).map((pid, i) => {
      const p = P(pid), v = vis.find(x => x.partnerId === pid)
      return <Card key={pid} style={v && !v.out ? { borderColor: c.info } : null}>
        <Row>
          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: v?.out ? c.ok : v ? c.info : c.chip, alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
            <T b size={13} color={v ? '#fff' : c.text}>{v?.out ? '✓' : i + 1}</T>
          </View>
          <Pressable style={{ flex: 1 }} onPress={() => nav.push('customer', { id: pid })} accessibilityRole="button" accessibilityLabel={'Open ' + p.name}>
            <T b>{p.name}</T>
            <T mute size={13}>{p.town}{v ? ` · in ${v.in}${v.out ? ' · out ' + v.out + ' · ' + v.outcome : ''}` : ''}</T>
          </Pressable>
          {v && !v.out && <Badge tone="info" text="Here now" />}
        </Row>
        {!v && <Row style={{ marginTop: 10, justifyContent: 'flex-end' }}>
          <Btn small title="Map ↗" onPress={() => mapTo(st, p)} style={{ marginRight: 8 }} />
          {!live && <Btn small kind="primary" title="Check in" onPress={() => actions.checkIn(user.id, pid)} />}
        </Row>}
      </Card>
    })}

    <StationPie />
    <TopFive />
  </ScrollView>
}

const short = n => n >= 1e7 ? (n / 1e7).toFixed(n >= 1e8 ? 0 : 1) + ' cr' : n >= 1e5 ? (n / 1e5).toFixed(n >= 1e6 ? 0 : 1) + ' L' : Math.round(n).toLocaleString('en-IN')

// how close he is to the targets the owner set, this month or this year
function TargetsCard() {
  const { state: st, user } = useStore(), { c } = useTheme()
  const [key, setKey] = useState(thisMonthKey())
  const pr = progress(st, user.id, key), any = pr.rows.some(r => r.target)
  return <Card style={{ marginTop: 6 }}>
    <View style={S.between}><T b size={16}>Targets</T>
      <Row>{[[thisMonthKey(), 'Month'], [thisFYKey(), 'Year']].map(([k, l]) => <Chip key={k} text={l} on={key === k} onPress={() => setKey(k)} />)}</Row></View>
    <T mute size={12} style={{ marginBottom: 6 }}>{pr.label}</T>
    {!any && <T mute>No target set for {pr.label} yet — the owner sets it.</T>}
    {pr.rows.filter(r => r.target).map(r => { const pct = r.pct, col = pct >= 100 ? c.ok : pct >= 60 ? c.navy : c.warn
      return <View key={r.label} style={{ marginBottom: 12 }} accessible accessibilityLabel={`${r.label}: ${pct} percent of target`}>
        <View style={S.between}><T size={14}>{r.label}</T><T b size={14} color={col}>{pct}%</T></View>
        <View style={{ height: 10, backgroundColor: c.chip, borderRadius: 99, overflow: 'hidden', marginTop: 4 }}><View style={{ width: Math.min(100, pct) + '%', height: '100%', backgroundColor: col, borderRadius: 99 }} /></View>
        <T mute size={12} style={{ marginTop: 3 }}>{r.money ? 'Rs ' + short(r.done) : r.done.toLocaleString('en-IN') + ' pcs'} of {r.money ? 'Rs ' + short(r.target) : r.target.toLocaleString('en-IN') + ' pcs'}{r.done < r.target ? ` · ${r.money ? 'Rs ' + short(r.target - r.done) : (r.target - r.done).toLocaleString('en-IN') + ' pcs'} to go` : ' · done'}</T>
      </View> })}
  </Card>
}

// what he has to collect, oldest money first, and the cash he is holding
function CollectCard() {
  const { state: st, user } = useStore(), nav = useNav(), { c } = useTheme()
  const due = toCollect(st, user.id), cw = cashWith(st, user.id)
  return <Card>
    <View style={S.between}><T b size={16}>To collect</T><T b>{rs(sum(due, x => x.bal))}</T></View>
    <T mute size={12} style={{ marginBottom: 8 }}>{due.length} shops · {rs(sum(due, x => x.overdue))} over 30 days · cash with you {rs(cw.holding)}</T>
    {due.slice(0, 5).map(x => <Pressable key={x.p.id} onPress={() => nav.push('money', { partnerId: x.p.id })} accessibilityRole="button" accessibilityLabel={'Collect from ' + x.p.name}
      style={({ pressed }) => [{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line }, pressed && { opacity: 0.6 }]}>
      <View style={S.between}><T style={{ flex: 1 }}>{x.p.name}</T><T b>{rs(x.bal)}</T></View>
      <View style={S.between}><T mute size={12}>{x.station}</T>{x.old > 0 ? <T size={12} color={c.alert}>{rs(x.old)} over 60 days</T> : x.overdue > 0 ? <T size={12} color={c.warn}>{rs(x.overdue)} over 30 days</T> : null}</View>
    </Pressable>)}
    {!due.length ? <T mute>Nothing to collect.</T> : <Btn small title="Collect payment" kind="primary" onPress={() => nav.push('money', {})} style={{ marginTop: 8 }} />}
  </Card>
}

function StationPie() {
  const { state: st, user } = useStore()
  const r = periodRange(thisMonthKey())
  const list = fieldCollections(st, user.id).filter(p => p.date >= r.from && p.date <= r.to && p.cheque?.status !== 'Bounced')
  const rows = byStation(st, list), tot = sum(rows, x => x.total)
  return <Card style={{ marginTop: 6 }}>
    <T b size={16}>Collected by station</T>
    <T mute size={12} style={{ marginBottom: 10 }}>{r.label} · cash {rs(sum(rows, x => x.cash))} · cheques {rs(sum(rows, x => x.cheque))}</T>
    {tot ? <Pie data={rows.map(x => ({ label: x.name, value: x.total }))} fmt={v => 'Rs ' + short(v)} size={140} center={<><T mute size={11}>Total</T><T b size={14}>{'Rs ' + short(tot)}</T></>} />
      : <T mute>Nothing collected this month yet.</T>}
  </Card>
}

function TopFive() {
  const { state: st, user } = useStore(), nav = useNav(), { c } = useTheme()
  const top = topCustomers(st, user.id, 5), max = top[0]?.sales || 1
  return <Card>
    <T b size={16}>Top 5 customers</T>
    <T mute size={12} style={{ marginBottom: 8 }}>On your routes, by sales in the last 90 days</T>
    {top.map((x, k) => <Pressable key={x.p.id} onPress={() => nav.push('customer', { id: x.p.id })} accessibilityRole="button" accessibilityLabel={`${k + 1}. ${x.p.name}, ${rs(x.sales)}`} style={{ marginBottom: 10 }}>
      <View style={S.between}><T style={{ flex: 1 }}><T b>{k + 1}.</T> {x.p.name}</T><T b>{rs(x.sales)}</T></View>
      <View style={{ height: 6, backgroundColor: c.chip, borderRadius: 99, marginTop: 4, overflow: 'hidden' }}><View style={{ width: (x.sales / max) * 100 + '%', height: '100%', backgroundColor: c.navy }} /></View>
      <T mute size={12}>{x.invoices} invoice{x.invoices === 1 ? '' : 's'}</T>
    </Pressable>)}
    {!top.length && <T mute>No sales on your routes yet.</T>}
  </Card>
}
