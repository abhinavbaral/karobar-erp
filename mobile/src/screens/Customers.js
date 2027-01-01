// Customers: the shops on the salesman's routes — what each owes, how overdue, and quick call / WhatsApp / map.
import { useMemo, useState } from 'react'
import { FlatList, ScrollView, View } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { feat } from '../../../shared/store/features.js'
import { customerBalance, visibleCustomers, aging, docTotals } from '../../../shared/store/calc.js'
import { rs, fmtDate } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Input, Chip, Row, Stat, Badge, Empty, owes, useTheme, s as S } from '../ui.js'
import { call, whatsapp, waitingApproval, statusTone } from '../helpers.js'
import Insight from './Insight.js'
import { bsLong } from '../../../shared/lib/bs.js'
import { stationName, stationOf } from '../../../shared/store/field.js'

export default function Customers() {
  const { state: st, user } = useStore(), nav = useNav(), { c } = useTheme()
  const [q, setQ] = useState(''), [f, setF] = useState('all')
  const on = k => user.role !== 'Salesman' || feat(st, k), money = on('balances')
  const rows = useMemo(() => visibleCustomers(st, user).map(p => { const ag = aging(st, p.id); return { p, bal: customerBalance(st, p.id), old: ag['61-90'] + ag['90+'] } }), [st, user])
  const list = rows.filter(r => f === 'all' || (f === 'due' ? r.old > 0 : r.p.creditLimit && r.bal > r.p.creditLimit))
    .filter(r => !q || (r.p.name + ' ' + r.p.town).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.old - a.old || b.bal - a.bal)
  return <FlatList contentContainerStyle={S.page} data={list} keyExtractor={r => r.p.id} keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View>
      <View style={S.between}><T style={S.h1}>Customers</T>{user.role === 'Salesman' && on('new_shop') && <Btn kind="primary" title="New shop" onPress={() => nav.push('newShop', {})} />}</View>
      <T mute>{rows.length} shops on your routes</T>
      <Input style={{ marginTop: 12 }} placeholder="Search shop or town" value={q} onChangeText={setQ} accessibilityLabel="Search customers" />
      {money && <View style={[S.wrap, { marginTop: 10 }]}>
        <Chip text="All" on={f === 'all'} onPress={() => setF('all')} />
        <Chip text={`Over 60 days ${rows.filter(r => r.old > 0).length}`} on={f === 'due'} onPress={() => setF('due')} />
        <Chip text={`Over limit ${rows.filter(r => r.p.creditLimit && r.bal > r.p.creditLimit).length}`} on={f === 'over'} onPress={() => setF('over')} />
      </View>}
    </View>}
    ListEmptyComponent={<Empty text="No shops match." />}
    renderItem={({ item: { p, bal, old } }) => <Card onPress={() => nav.push('customer', { id: p.id })} accessibilityLabel={p.name}>
      <View style={S.between}><T b style={{ flex: 1 }}>{p.name}</T>{money ? <T b>{owes(rs, bal)}</T> : null}</View>
      {p.newShop && <Badge tone="info" text="New — the office still has to put it on a route" />}
      <View style={[S.between, { marginTop: 2 }]}><T mute size={13}>{stationName(st, p)}{p.creditLimit ? ` · limit ${rs(p.creditLimit)}` : ''}</T>{money && old > 0 && <T size={13} color={c.alert}>{rs(old)} over 60 days</T>}</View>
    </Card>} />
}

export function CustomerView({ id }) {
  const { state: st, user } = useStore(), nav = useNav(), field = user.role === 'Salesman'
  const p = st.partners.find(x => x.id === id)
  if (!p) return <View style={S.page}><Empty text="Shop not found." /></View>
  const on = k => user.role !== 'Salesman' || feat(st, k)
  const bal = customerBalance(st, p.id), ag = aging(st, p.id), v = st.company.vat
  const docs = st.docs.filter(d => d.partnerId === p.id && d.opening == null && ['SO', 'INV', 'SR'].includes(d.kind) && !waitingApproval(st, d)).sort((a, b) => b.date.localeCompare(a.date))
  const pays = st.payments.filter(x => x.kind === 'in' && x.partnerId === p.id).sort((a, b) => b.date.localeCompare(a.date))
  const NAME = { SO: 'Order', INV: 'Invoice', SR: 'Return' }
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>{p.name}</T>
    <T mute>{[p.shopType, p.town, stationName(st, p) + ' station'].filter(Boolean).join(' · ')}</T>
    <Row style={{ marginTop: 12, flexWrap: 'wrap', rowGap: 8 }}>
      <Btn small title="Call" onPress={() => call(p)} disabled={!p.phone} style={{ marginRight: 8 }} />
      <Btn small title="WhatsApp" onPress={() => whatsapp(p)} disabled={!p.phone} style={{ marginRight: 8 }} />
      {field && on('orders') && <Btn small kind="primary" title="New order" onPress={() => nav.push('newOrder', { partnerId: p.id })} style={{ marginRight: 8 }} />}
      {field && on('collect') && <Btn small kind="primary" title="Collect" onPress={() => nav.push('money', { partnerId: p.id })} style={{ marginRight: 8 }} />}
      {field && on('goods_back') && <Btn small title="Goods back" onPress={() => nav.push('goodsBack', { pid: p.id })} />}
    </Row>
    <T style={S.h2}>At a glance</T>
    <Insight pid={p.id} />
    <Details p={p} />
    {on('balances') && <><T style={S.h2}>Dues by age</T>
    <View style={[S.wrap, { marginHorizontal: -4 }]}>
      <Stat label="Balance" value={owes(rs, bal)} />
      <Stat label="Credit limit" value={p.creditLimit ? rs(p.creditLimit) : 'None'} />
      <Stat label="0–30 days" value={rs(ag['0-30'])} />
      <Stat label="31–60 days" value={rs(ag['31-60'])} />
      <Stat label="61–90 days" value={rs(ag['61-90'])} tone={ag['61-90'] ? 'alert' : undefined} />
      <Stat label="Over 90 days" value={rs(ag['90+'])} tone={ag['90+'] ? 'alert' : undefined} />
    </View></>}
    <T style={S.h2}>Recent orders and invoices</T>
    {docs.slice(0, 10).map(d => <Card key={d.id} onPress={d.kind === 'SO' ? () => nav.push('order', { id: d.id }) : undefined} accessibilityLabel={d.no}>
      <View style={S.between}><T b>{NAME[d.kind]} {d.no}</T><T b>{rs(docTotals(d, v).total)}</T></View>
      <View style={[S.between, { marginTop: 4 }]}><T mute size={13}>{fmtDate(d.date)}</T><Badge tone={d.kind === 'SR' ? 'warn' : statusTone(d.status)} text={d.kind === 'INV' ? 'Invoiced' : d.kind === 'SR' ? 'Return' : d.status} /></View>
    </Card>)}
    {!docs.length && <Empty text="No orders or invoices yet." />}
    <T style={S.h2}>Payments received</T>
    {pays.slice(0, 6).map((x, i) => <View key={i} style={[S.between, { marginBottom: 6 }]}><T>{fmtDate(x.date)}</T><T b>{rs(x.amount)}</T></View>)}
    {!pays.length && <T mute>No payments yet.</T>}
  </ScrollView>
}

// everything the salesman should know about the shop before he walks in
function Details({ p }) {
  const { state: st } = useStore(), { c } = useTheme()
  const routes = (st.routes || []).filter(r => r.stops.includes(p.id))
  const contact = [p.salutation, p.first, p.last].filter(Boolean).join(' ')
  const rows = [
    ['Owner / contact', contact], ['Phone', p.phone], ["Owner's mobile", p.ownerPhone], ['Shop type', p.shopType], ['Deals in', (p.segments || []).join(', ')],
    ['Station', stationName(st, p)], ['On route', routes.map(r => r.name + ' (' + r.days.join(', ') + ')').join('; ')],
    ['Weekly off', p.weeklyOff], ['Best time to visit', p.visitTime], ['Landmark', p.landmark],
    ['Customer since', p.since ? bsLong(p.since) : ''], ['Credit days', p.terms ? p.terms + ' days' : ''], ['PAN / VAT', p.pan], ['Remarks', p.remarks],
  ].filter(([, v]) => v)
  return <Card style={{ marginTop: 6 }}>
    <T b size={16} style={{ marginBottom: 6 }}>Shop details</T>
    {rows.map(([k, v]) => <View key={k} style={{ flexDirection: 'row', paddingVertical: 5, borderTopWidth: 1, borderTopColor: c.line }}>
      <T mute size={13} style={{ width: 128 }}>{k}</T><T size={13} style={{ flex: 1 }}>{v}</T></View>)}
  </Card>
}
