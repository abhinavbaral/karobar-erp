// My day: work the route shop by shop (check in, take order, collect, check out), targets, dues, collections by station, top customers.
import { useState } from 'react'
import { feat } from '../../../shared/store/features.js'
import { ScrollView, View, Pressable, Modal } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { docTotals } from '../../../shared/store/calc.js'
import { rs, todayISO, sum, fmtDate } from '../../../shared/lib/format.js'
import { bsLong } from '../../../shared/lib/bs.js'
import Insight from './Insight.js'
import { hereNow } from '../location.js'
import { visibleCustomers } from '../../../shared/store/calc.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Input, Chip, Badge, Stat, Row, useTheme, s as S } from '../ui.js'
import { OUTCOMES, todaysRoute } from '../helpers.js'
import { progress, thisMonthKey, thisFYKey, fieldCollections, byStation, topCustomers, toCollect, cashWith, periodRange, stationName, inactiveCustomers, inactiveProducts, INACTIVE_DAYS, earningsTotal, WEEKDAYS } from '../../../shared/store/field.js'
import Pie from '../Pie.js'

export default function MyDay() {
  const { state: st, user, actions } = useStore(), nav = useNav(), { c } = useTheme()
  const today = todayISO(), { route, scheduled } = todaysRoute(st, user)
  const vis = st.visits.filter(v => v.salesmanId === user.id && v.date === today), live = vis.find(v => !v.out)
  const orders = st.docs.filter(d => d.kind === 'SO' && d.salesmanId === user.id && d.date === today)
  const got = fieldCollections(st, user.id).filter(p => p.date === today)
  const [outcome, setOutcome] = useState(OUTCOMES[0]), [showVisited, setShowVisited] = useState(false), [picking, setPicking] = useState(false), [busy, setBusy] = useState('')
  // check in at any shop, in any order; the phone's location goes with it when the salesman allows it
  const checkIn = async pid => { setBusy(pid); const gps = await hereNow(); setBusy(''); actions.checkIn(user.id, pid, gps) }
  const P = id => st.partners.find(p => p.id === id)
  const first = user.name.split(' ')[0], hour = new Date().getHours()
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T mute>{bsLong(today)}</T>
    <T style={S.h1} accessibilityRole="header">Hello, {first} 👋</T>
    <T mute>{hello}. {route ? `Today's route: ${route.name}${scheduled ? '' : ' (not scheduled today)'}` : 'No route assigned yet — ask the office.'}</T>

    <View style={[S.wrap, { marginHorizontal: -4, marginTop: 10 }]}>
      <Pressable onPress={() => setShowVisited(true)} accessibilityRole="button" accessibilityLabel={`Shops visited ${vis.filter(v => v.out).length} of ${route?.stops.length || 0}. Show list`} style={({ pressed }) => [{ flex: 1, minWidth: '30%', backgroundColor: c.chip, borderRadius: 10, padding: 10, margin: 4 }, pressed && { opacity: 0.7 }]}>
        <T mute size={12}>Shops visited</T><T b size={16}>{vis.filter(v => v.out).length}/{route?.stops.length || 0}</T><T size={11} color={c.info}>View ›</T>
      </Pressable>
      <Tap label="Orders today" value={`${orders.length} · ${rs(sum(orders, o => docTotals(o, st.company.vat).sub))}`} onPress={() => nav.push('todayOrders', {})} />
      <Tap label="Collected today" value={rs(sum(got, p => p.amount))} onPress={() => nav.push('todayCollections', {})} />
      <Pressable onPress={() => nav.push('earnings', {})} accessibilityRole="button" accessibilityLabel="Total earnings. Open" style={({ pressed }) => [{ flex: 1, minWidth: '30%', backgroundColor: c.navy, borderRadius: 10, padding: 10, margin: 4 }, pressed && { opacity: 0.8 }]}>
        <T size={12} color="#dbe4ff">Total earnings</T><T b size={16} color="#fff">{rs(earningsTotal(st, user.id, thisMonthKey()).total)}</T><T size={11} color="#dbe4ff">this month · View ›</T>
      </Pressable>
    </View>

    {live && <Card style={{ borderColor: c.info, backgroundColor: c.infoBg, marginTop: 6 }}>
      <T>Checked in at <T b>{P(live.partnerId).name}</T> since {live.in}</T>
      <T mute size={12} style={{ marginBottom: 8 }}>{stationName(st, P(live.partnerId))} station{P(live.partnerId).weeklyOff ? ' · closed ' + P(live.partnerId).weeklyOff : ''}</T>
      <Insight pid={live.partnerId} />
      <T mute size={13} style={{ marginTop: 10, marginBottom: 6 }}>How did the visit go?</T>
      <View style={S.wrap}>{OUTCOMES.map(o => <Chip key={o} text={o} on={outcome === o} onPress={() => setOutcome(o)} />)}</View>
      <Row style={{ marginTop: 4 }}>
        {feat(st, 'orders') && <Btn title="Take order" style={{ flex: 1, marginRight: 8 }} onPress={() => nav.push('newOrder', { partnerId: live.partnerId })} />}
        {feat(st, 'collect') && <Btn title="Collect" style={{ flex: 1 }} onPress={() => nav.push('money', { partnerId: live.partnerId })} />}
      </Row>
      <Btn kind="primary" title="Check out" style={{ marginTop: 8 }} onPress={() => actions.checkOut(live.id, outcome)} />
    </Card>}

    <T style={S.h2}>Today's route</T>
    {(route?.stops || []).map((pid, i) => {
      const p = P(pid), v = vis.find(x => x.partnerId === pid)
      return <Card key={pid} style={v && !v.out ? { borderColor: c.info } : null}>
        <Row>
          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: v?.out ? c.ok : v ? c.info : c.chip, alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
            <T b size={13} color={v ? '#fff' : c.text}>{v?.out ? '✓' : i + 1}</T>
          </View>
          <Pressable style={{ flex: 1 }} onPress={() => nav.push('customer', { id: pid })} accessibilityRole="button" accessibilityLabel={'Open ' + p.name}>
            <T b>{p.name}</T>
            <T mute size={13}>{stationName(st, p)}{v ? ` · in ${v.in}${v.out ? ' · out ' + v.out + ' · ' + v.outcome : ''}` : p.weeklyOff === WEEKDAYS[new Date().getDay()] ? ' · closed today' : ''}</T>
          </Pressable>
          {v && !v.out ? <Badge tone="info" text="Here now" /> : !v && !live ? <Btn small kind="primary" title="Check in" busy={busy === pid} onPress={() => checkIn(pid)} /> : null}
        </Row>
      </Card>
    })}
    {!route && <T mute>No route yet.</T>}
    {!live && <Btn title="Check in at another shop" onPress={() => setPicking(true)} style={{ marginTop: 4 }} />}
    <T mute size={12} style={{ marginTop: 6 }}>Visit the shops in any order. Your location is saved at check-in so the office can see your visits on the map.</T>

    <TargetsCard />
    <CollectCard />
    <Inactive />
    <StationPie />
    <TopFive />
    <VisitedSheet open={showVisited} onClose={() => setShowVisited(false)} vis={vis} />
    <AnyShop open={picking} onClose={() => setPicking(false)} onPick={pid => { setPicking(false); checkIn(pid) }} />
  </ScrollView>
}

// list of shops visited today
function VisitedSheet({ open, onClose, vis }) {
  const { state: st } = useStore(), { c } = useTheme(), nav = useNav()
  return <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' }} onPress={onClose} accessibilityLabel="Close" />
    <View style={{ backgroundColor: c.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, maxHeight: '70%' }}>
      <View style={[S.between, { marginBottom: 10 }]}><T b size={18}>Shops visited today</T><Btn small title="Close" onPress={onClose} /></View>
      <ScrollView>{vis.slice().sort((a, b) => a.in.localeCompare(b.in)).map(v => { const p = st.partners.find(x => x.id === v.partnerId)
        return <Card key={v.id} onPress={() => { onClose(); nav.push('customer', { id: p.id }) }} accessibilityLabel={p.name}>
          <View style={S.between}><T b style={{ flex: 1 }}>{p.name}</T>{v.out ? <Badge tone="ok" text="Done" /> : <Badge tone="info" text="Here now" />}</View>
          <T mute size={13}>{stationName(st, p)} · in {v.in}{v.out ? ' · out ' + v.out : ''}</T>
          {v.outcome ? <T size={13}>{v.outcome}</T> : null}
        </Card> })}
        {!vis.length && <T mute>No visits yet today.</T>}</ScrollView>
    </View>
  </Modal>
}

// customers who haven't bought, or parts that haven't sold on his routes, for N days
function Inactive() {
  const { state: st, user } = useStore(), nav = useNav(), { c } = useTheme()
  const [what, setWhat] = useState('customers'), [days, setDays] = useState(60), [all, setAll] = useState(false)
  const list = what === 'customers' ? inactiveCustomers(st, user.id, days) : inactiveProducts(st, user.id, days)
  const shown = all ? list : list.slice(0, 6)
  const since = x => x.since == null ? 'never' : x.since + ' days'
  return <Card style={{ marginTop: 6 }}>
    <View style={S.between}><T b size={16}>Inactive</T><T mute size={12}>{list.length} {what}</T></View>
    <View style={[S.wrap, { marginTop: 8 }]}><Chip text="Customers" on={what === 'customers'} onPress={() => setWhat('customers')} /><Chip text="Products" on={what === 'products'} onPress={() => setWhat('products')} /></View>
    <View style={S.wrap}>{INACTIVE_DAYS.map(d => <Chip key={d} text={d + 'd'} on={days === d} onPress={() => setDays(d)} />)}</View>
    <T mute size={12} style={{ marginBottom: 6 }}>{what === 'customers' ? `Shops you go to with no bill for ${days}+ days` : `Parts in stock you haven't sold for ${days}+ days — tap one to see where the company sold it`}</T>
    {shown.map(x => what === 'customers'
      ? <Pressable key={x.p.id} onPress={() => nav.push('customer', { id: x.p.id })} accessibilityRole="button" accessibilityLabel={`${x.p.name}, no bill for ${since(x)}`} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line }}>
          <View style={S.between}><T style={{ flex: 1 }}>{x.p.name}</T><Badge tone={x.since == null || x.since > 180 ? 'alert' : 'warn'} text={since(x)} /></View>
          <T mute size={12}>{x.station}{x.last ? ' · last bill ' + fmtDate(x.last) : ' · never billed'}{x.lastVisit ? ' · you visited ' + fmtDate(x.lastVisit) : ''}</T>
        </Pressable>
      : <Pressable key={x.item.id} onPress={() => nav.push('productSales', { itemId: x.item.id })} accessibilityRole="button" accessibilityLabel={`${x.item.code}, not sold by you for ${since(x)}. Show where it sold`} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line }}>
          <View style={S.between}><T style={{ flex: 1 }}><T b>{x.item.code}</T> {x.item.name}</T><Badge tone={x.since == null || x.since > 180 ? 'alert' : 'warn'} text={since(x)} /></View>
          <T mute size={12}>{x.stock} in stock{x.last ? ' · you last sold it ' + fmtDate(x.last) : ' · you have never sold it'} · <T size={12} color={c.info}>where it sold ›</T></T>
        </Pressable>)}
    {!list.length && <T mute>Nothing inactive for {days}+ days.</T>}
    {list.length > 6 && <Btn small title={all ? 'Show less' : `Show all ${list.length}`} onPress={() => setAll(!all)} style={{ marginTop: 8 }} />}
  </Card>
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
  if (!feat(st, 'collect') || !feat(st, 'balances')) return null // the owner turned it off
  return <Card>
    <View style={S.between}><T b size={16}>To collect</T><T b>{rs(sum(due, x => x.bal))}</T></View>
    <T mute size={12} style={{ marginBottom: 8 }}>{due.length} shops · {rs(sum(due, x => x.overdue))} over 30 days · cash with you {rs(cw.holding)}</T>
    {due.slice(0, 5).map(x => <Pressable key={x.p.id} onPress={() => nav.push('money', { partnerId: x.p.id })} accessibilityRole="button" accessibilityLabel={'Collect from ' + x.p.name}
      style={({ pressed }) => [{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line }, pressed && { opacity: 0.6 }]}>
      <View style={S.between}><T style={{ flex: 1 }}>{x.p.name}</T><T b>{rs(x.bal)}</T></View>
      {x.pdc > 0 && <T mute size={12}>PDC {rs(x.pdc)} not cleared</T>}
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

function Tap({ label, value, onPress }) {
  const { c } = useTheme()
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label} ${value}. Show list`} style={({ pressed }) => [{ flex: 1, minWidth: '30%', backgroundColor: c.chip, borderRadius: 10, padding: 10, margin: 4 }, pressed && { opacity: 0.7 }]}>
    <T mute size={12}>{label}</T><T b size={16}>{value}</T><T size={11} color={c.info}>View ›</T>
  </Pressable>
}

// any of his shops, not only today's route
function AnyShop({ open, onClose, onPick }) {
  const { state: st, user } = useStore(), { c } = useTheme()
  const [q, setQ] = useState('')
  const list = visibleCustomers(st, user).filter(p => !q || (p.name + ' ' + p.town).toLowerCase().includes(q.toLowerCase()))
  return <Modal visible={open} animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: c.bg, padding: 16, paddingTop: 40 }}>
      <View style={S.between}><T style={S.h1}>Check in at…</T><Btn small title="Close" onPress={onClose} /></View>
      <Input style={{ marginVertical: 12 }} placeholder="Search shop or town" value={q} onChangeText={setQ} accessibilityLabel="Search shops" />
      <ScrollView keyboardShouldPersistTaps="handled">{list.map(p => <Card key={p.id} onPress={() => onPick(p.id)} accessibilityLabel={'Check in at ' + p.name}>
        <T b>{p.name}</T><T mute size={13}>{stationName(st, p)} station</T></Card>)}
        {!list.length && <T mute>No shop matches.</T>}</ScrollView>
    </View>
  </Modal>
}
