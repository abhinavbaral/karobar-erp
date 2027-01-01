// "See all" lists, one part in full, open purchase orders.
import { useState } from 'react'
import { View, FlatList, Pressable, ScrollView } from 'react-native'
import { bsLong } from '../../../shared/lib/bs.js'
import { useNav } from '../nav.js'
import { T, Card, Row, Badge, Empty, useTheme, s as S } from '../ui.js'
import { useRpc, Loading, Amt, inr, qty, bsDay, BASE_LABEL, periodOf, PeriodPick } from './common.js'

const PARTY_KEYS = ['top_customers', 'top_suppliers', 'os_customers', 'os_suppliers', 'overdue_customers', 'overdue_suppliers']
const ITEM_KEYS = ['sold_qty', 'sold_value', 'bought_qty', 'bought_value', 'non_moving', 'slow_moving']

export function OwnerList({ listKey, title, kind, period: p0 }) {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => p0 || periodOf('year'))
  const q = useRpc('owner_dashboard', { d_from: period.from, d_to: period.to, lim: 1000 }, [])
  const rows = q.data?.[listKey] || []
  const P = { from: period.from, to: period.to, label: period.label, kind: period.kind }
  const sign = listKey === 'sold_value' ? -1 : 1
  const total = rows.reduce((s, r) => s + Number(kind === 'qty' ? r.qty : r.amount) || 0, 0)
  const open = (r) => PARTY_KEYS.includes(listKey) ? nav.push('ownerParty', { id: r.id, name: r.name })
    : ITEM_KEYS.includes(listKey) ? nav.push('ownerItem', { id: r.id, name: r.name, period: P })
    : nav.push('ownerStatement', { title: r.name, sub: 'Cost centre', sel: { cost_centre: r.name }, period: P })
  return <View style={{ flex: 1 }}>
    <View style={{ padding: 16, paddingBottom: 6 }}>
      <T b size={20}>{title}</T>
      <T mute size={13}>{rows.length} entries, highest first</T>
      <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 8 }} />
    </View>
    <Loading st={q}>
      <Row style={{ backgroundColor: '#1f2030', paddingHorizontal: 16, paddingVertical: 10 }}><T color="#fff" b size={12} style={{ width: 40 }}>S.No.</T><T color="#fff" b size={12} style={{ flex: 1 }}>Particulars</T><T color="#fff" b size={12}>{kind === 'qty' ? 'Quantity' : 'Amount'}</T></Row>
      <FlatList data={rows} keyExtractor={(r, i) => (r.id || r.name) + i} ListEmptyComponent={<Empty text="Nothing in this period." />}
        renderItem={({ item: r, index }) => <Pressable onPress={() => open(r)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomColor: c.line, borderBottomWidth: 1, backgroundColor: index === 0 ? (c.dark ? '#1b2437' : '#faf7f2') : c.card }}>
          <T mute style={{ width: 40 }}>{index + 1}</T>
          <T style={{ flex: 1, marginRight: 8 }}>{r.name}</T>
          {kind === 'qty' ? <T b>{qty(r.qty, r.unit)}</T> : <Amt p={sign * r.amount} size={14} />}<T mute> ›</T>
        </Pressable>}
        ListFooterComponent={rows.length ? <View style={[S.between, { padding: 16, backgroundColor: c.chip }]}><T b>Total</T>{kind === 'qty' ? <T b>{qty(total)}</T> : <T b>NPR {inr(total)}</T>}</View> : null} />
    </Loading>
  </View>
}

export function OwnerItem({ id, name, period: p0 }) {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => p0 || periodOf('year'))
  const q = useRpc('item_card', { iid: id, d_from: period.from, d_to: period.to }, [])
  const d = q.data
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={20}>{name}</T>
    <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
    <Loading st={q}>{d && <>
      <Card style={{ marginTop: 12 }}>
        <T mute size={12}>In stock</T>
        <T b size={24} color={Number(d.stock) < 0 ? c.alert : c.text}>{Number(d.stock) < 0 ? '−' : ''}{qty(d.stock, d.unit)}</T>
        {d.godowns.map((g) => <View key={g.godown} style={[S.between, { marginTop: 4 }]}><T mute>{g.godown}</T><T b color={Number(g.qty) < 0 ? c.alert : c.text}>{Number(g.qty) < 0 ? '−' : ''}{qty(g.qty, d.unit)}</T></View>)}
        <Row style={{ marginTop: 10, flexWrap: 'wrap' }}>
          {d.selling_rate ? <Badge text={'Rate ' + inr(d.selling_rate)} /> : null}{d.mrp ? <Badge text={'MRP ' + inr(d.mrp)} /> : null}{d.landing_rate ? <Badge text={'Landing ' + inr(d.landing_rate)} /> : null}
        </Row>
        {d.fits ? <T mute size={12} style={{ marginTop: 6 }}>Fits {d.fits}</T> : null}
      </Card>
      <Row style={{ marginHorizontal: -4 }}>
        <Card style={{ flex: 1, marginHorizontal: 4 }}><T mute size={12}>Sold</T><T b>{qty(d.sold_qty, d.unit)}</T><T mute size={12}>NPR {inr(d.sold_value)}</T></Card>
        <Card style={{ flex: 1, marginHorizontal: 4 }}><T mute size={12}>Bought</T><T b>{qty(d.bought_qty, d.unit)}</T><T mute size={12}>NPR {inr(d.bought_value)}</T></Card>
      </Row>
      <T mute b size={12} style={{ marginTop: 12, marginBottom: 6 }}>MOVEMENTS IN THIS PERIOD</T>
      <Card>
        {d.moves.map((m, i) => <Pressable key={i} onPress={() => nav.push('ownerVoucher', { id: m.voucher })} style={[S.between, { paddingVertical: 9, borderTopColor: c.line, borderTopWidth: i ? 1 : 0 }]}>
          <View style={{ flex: 1, marginRight: 8 }}><T b numberOfLines={1}>{m.party || BASE_LABEL[m.base] || m.base}</T><T mute size={12}>{BASE_LABEL[m.base] || m.base} {m.no} · {bsDay(m.date)} · {m.godown}</T></View>
          <View style={{ alignItems: 'flex-end' }}><T b color={Number(m.qty) < 0 ? c.alert : c.ok}>{Number(m.qty) < 0 ? 'Out ' : 'In '}{qty(m.qty, d.unit)}</T>{m.amount ? <T mute size={12}>{inr(m.amount)}</T> : null}</View>
        </Pressable>)}
        {!d.moves.length && <Empty text="No movement in this period." />}
      </Card>
    </>}</Loading>
  </ScrollView>
}

export function OwnerPOs() {
  const { c } = useTheme()
  const q = useRpc('open_purchase_orders', {}, [])
  return <Loading st={q}>
    <FlatList contentContainerStyle={S.page} data={q.data || []} keyExtractor={(x) => x.id}
      ListHeaderComponent={<T b size={22} style={{ marginBottom: 8 }}>Open purchase orders</T>} ListEmptyComponent={<Empty text="No purchase order is open." />}
      renderItem={({ item: x }) => <Card><View style={S.between}><T b style={{ flex: 1 }}>{x.vendor}</T><T b>NPR {inr(x.total)}</T></View>
        <T mute size={12}>{x.no} · {bsLong(x.date)} · {x.status === 'part_received' ? 'part received' : 'open'}</T></Card>} />
  </Loading>
}
