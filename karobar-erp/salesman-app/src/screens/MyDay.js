// My day: start the trip, work the route shop by shop (check in, take order, check out), end the trip.
import { useState } from 'react'
import { ScrollView, View, Pressable } from 'react-native'
import { useStore } from '../../../src/store/store.jsx'
import { docTotals } from '../../../src/store/calc.js'
import { rs, todayISO, sum } from '../../../src/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Input, Chip, Badge, Stat, Row, useTheme, s as S } from '../ui.js'
import { OUTCOMES, todaysRoute, mapTo, mapRoute } from '../helpers.js'

export default function MyDay() {
  const { state: st, user, actions } = useStore(), nav = useNav(), { c } = useTheme()
  const today = todayISO(), { route, scheduled } = todaysRoute(st, user)
  const vis = st.visits.filter(v => v.salesmanId === user.id && v.date === today), live = vis.find(v => !v.out)
  const trip = (st.trips || []).filter(x => x.salesmanId === user.id && x.date === today).slice(-1)[0], onTrip = trip && !trip.end
  const orders = st.docs.filter(d => d.kind === 'SO' && d.salesmanId === user.id && d.date === today)
  const [km, setKm] = useState(''), [outcome, setOutcome] = useState(OUTCOMES[0])
  const P = id => st.partners.find(p => p.id === id)
  const left = (route?.stops || []).filter(id => !vis.some(v => v.partnerId === id && v.out))

  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T style={S.h1}>My day</T>
    <T mute>{route ? `${route.name} · ${scheduled ? 'scheduled today' : 'not scheduled today'}` : 'No route assigned yet — ask the office.'}</T>

    <View style={[S.wrap, { marginHorizontal: -4, marginTop: 10 }]}>
      <Stat label="Shops visited" value={`${vis.filter(v => v.out).length}/${route?.stops.length || 0}`} />
      <Stat label="Orders today" value={`${orders.length} · ${rs(sum(orders, o => docTotals(o, st.company.vat).sub))}`} />
    </View>

    <Card style={{ marginTop: 10, borderColor: onTrip ? c.ok : c.line, backgroundColor: onTrip ? c.okBg : c.card }}>
      {onTrip ? <>
        <T><T b>On trip</T> since {trip.start}{trip.startKm != null ? ` · start ${trip.startKm.toLocaleString('en-IN')} km` : ''}</T>
        <Row style={{ marginTop: 10 }}>
          <Input style={{ flex: 1, width: 0, marginRight: 8 }} keyboardType="number-pad" placeholder="End km" value={km} onChangeText={setKm} accessibilityLabel="Odometer at end" />
          <Btn title="End trip" onPress={() => actions.endTrip(trip.id, km) && setKm('')} />
        </Row>
      </> : <>
        <T>{trip ? `Trip ended at ${trip.end}${trip.endKm != null && trip.startKm != null ? ` · ${trip.endKm - trip.startKm} km` : ''}` : 'Start your trip before the first shop.'}</T>
        <Row style={{ marginTop: 10 }}>
          <Input style={{ flex: 1, width: 0, marginRight: 8 }} keyboardType="number-pad" placeholder="Start km" value={km} onChangeText={setKm} accessibilityLabel="Odometer at start" />
          <Btn kind="primary" title={trip ? 'Start another trip' : 'Start trip'} onPress={() => actions.startTrip(user.id, km) && setKm('')} />
        </Row>
      </>}
    </Card>

    {live && <Card style={{ borderColor: c.info, backgroundColor: c.infoBg }}>
      <T>Checked in at <T b>{P(live.partnerId).name}</T> since {live.in}</T>
      <T mute size={13} style={{ marginTop: 10, marginBottom: 6 }}>How did the visit go?</T>
      <View style={S.wrap}>{OUTCOMES.map(o => <Chip key={o} text={o} on={outcome === o} onPress={() => setOutcome(o)} />)}</View>
      <Row style={{ marginTop: 4 }}>
        <Btn title="Take order" style={{ flex: 1, marginRight: 8 }} onPress={() => nav.push('newOrder', { partnerId: live.partnerId })} />
        <Btn kind="primary" title="Check out" style={{ flex: 1 }} onPress={() => actions.checkOut(live.id, outcome)} />
      </Row>
    </Card>}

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
          {onTrip && !live && <Btn small kind="primary" title="Check in" onPress={() => actions.checkIn(user.id, pid)} />}
        </Row>}
      </Card>
    })}
    {route && !onTrip && !trip && <T mute size={13}>Check-in opens once your trip has started.</T>}
  </ScrollView>
}
