// Orders: the salesman's own sales orders and where each one is on the approval route.
import { useMemo, useState } from 'react'
import { feat } from '../../../shared/store/features.js'
import { FlatList, ScrollView, View } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { docTotals, lineNet, itemMap } from '../../../shared/store/calc.js'
import { routeOf, stepTitle, changeNote, fmtQty } from '../../../shared/store/route.js'
import { unitOf } from '../../../shared/store/stock.js'
import { rs, rs2, fmtDate } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Chip, Badge, Input, Row, Empty, useTheme, s as S } from '../ui.js'
import { statusTone, orderText, phoneDigits, open } from '../helpers.js'

const FILTERS = [['all', 'All'], ['moving', 'In progress'], ['Invoiced', 'Invoiced'], ['Rejected', 'Rejected']]

export default function Orders() {
  const { state: st, user } = useStore(), nav = useNav()
  const [f, setF] = useState('all'), [q, setQ] = useState('')
  const P = id => st.partners.find(p => p.id === id)
  const mine = useMemo(() => st.docs.filter(d => d.kind === 'SO' && d.salesmanId === user.id).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no)), [st, user])
  const list = mine.filter(d => f === 'all' || (f === 'moving' ? !['Invoiced', 'Rejected'].includes(d.status) : d.status === f))
    .filter(d => !q || (d.no + ' ' + P(d.partnerId)?.name).toLowerCase().includes(q.toLowerCase()))
  const count = k => mine.filter(d => k === 'all' || (k === 'moving' ? !['Invoiced', 'Rejected'].includes(d.status) : d.status === k)).length

  return <FlatList contentContainerStyle={S.page} data={list} keyExtractor={d => d.id} keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View>
      <View style={S.between}><T style={S.h1}>Orders</T>{(user.role !== 'Salesman' || feat(st, 'orders')) && <Btn kind="primary" title="New order" onPress={() => nav.push('newOrder', {})} />}</View>
      <Input style={{ marginTop: 12 }} placeholder="Search order no. or shop" value={q} onChangeText={setQ} accessibilityLabel="Search orders" />
      <View style={[S.wrap, { marginTop: 10 }]}>{FILTERS.map(([k, l]) => <Chip key={k} text={`${l} ${count(k)}`} on={f === k} onPress={() => setF(k)} />)}</View>
    </View>}
    ListEmptyComponent={<Empty text={mine.length ? 'No orders match.' : 'No orders yet. Take one from My day or tap New order.'} />}
    renderItem={({ item: d }) => <Card onPress={() => nav.push('order', { id: d.id })} accessibilityLabel={`${d.no}, ${P(d.partnerId)?.name}, ${d.status}`}>
      <View style={S.between}><T b>{d.no}</T><Badge tone={statusTone(d.status)} text={d.status} /></View>
      <T style={{ marginTop: 4 }}>{P(d.partnerId)?.name}</T>
      <View style={[S.between, { marginTop: 4 }]}><T mute size={13}>{fmtDate(d.date)} · {d.lines.length} part{d.lines.length === 1 ? '' : 's'}</T><T b>{rs(docTotals(d, st.company.vat).total)}</T></View>
    </Card>} />
}

export function OrderView({ id }) {
  const { state: st, user } = useStore(), { c } = useTheme(), nav = useNav()
  const d = st.docs.find(x => x.id === id)
  if (!d) return <View style={S.page}><Empty text="This order is no longer on this phone." /></View>
  const I = itemMap(st), t = docTotals(d, st.company.vat), cust = st.partners.find(p => p.id === d.partnerId)
  const route = routeOf(st, d) || []
  const at = i => d.step == null ? (d.status === 'Invoiced' ? 'done' : 'stop') : i < d.step ? 'done' : i === d.step ? 'now' : 'next'
  return <ScrollView contentContainerStyle={S.page}>
    <View style={S.between}><T style={S.h1}>{d.no}</T><Badge tone={statusTone(d.status)} text={d.status} /></View>
    <T mute>{cust?.name} · {cust?.town} · {fmtDate(d.date)}</T>
    <Row style={{ marginTop: 10 }}>
      {cust && phoneDigits(cust) ? <Btn kind="primary" title="Send to shop on WhatsApp" style={{ flex: 1, marginRight: 8 }} onPress={() => open('https://wa.me/' + phoneDigits(cust) + '?text=' + encodeURIComponent(orderText(st, d, I, t)))} /> : null}
      {(user.role !== 'Salesman' || feat(st, 'orders')) && <Btn title="Order again" style={{ flex: 1 }} onPress={() => nav.push('newOrder', { partnerId: d.partnerId, copyFrom: d.id })} />}
    </Row>

    <T style={S.h2}>Parts</T>
    {d.lines.map((l, i) => { const it = I[l.itemId]; return <Card key={i}>
      <View style={S.between}><T style={{ flex: 1 }}><T b>{it?.code}</T> {it?.name}</T><T b>{rs2(lineNet(l))}</T></View>
      <T mute size={13}>{fmtQty(l.qty)} {unitOf(st, it)?.symbol || 'pcs'} × {rs2(l.price)}{l.disc ? ` − ${l.disc}%` : ''}</T>
    </Card> })}
    <Card>
      <View style={S.between}><T mute>Subtotal</T><T>{rs2(t.sub)}</T></View>
      <View style={S.between}><T mute>VAT</T><T>{rs2(t.tax)}</T></View>
      <View style={[S.between, { marginTop: 4 }]}><T b>Total</T><T b>{rs2(t.total)}</T></View>
    </Card>

    {d.status === 'Rejected' && <Card style={{ borderColor: c.alert, backgroundColor: c.alertBg }}>
      <T b color={c.alert}>Rejected</T><T>{[...(d.approvals || [])].reverse().find(a => a.action === 'Rejected')?.note || d.note || 'No reason given'}</T>
    </Card>}

    {route.length > 0 && <><T style={S.h2}>Approval route</T>
      {route.map((step, i) => { const w = at(i); return <Row key={step.id || i} style={{ marginBottom: 8 }}>
        <View style={{ width: 22, height: 22, borderRadius: 11, marginRight: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: w === 'done' ? c.ok : w === 'now' ? c.warn : c.chip }}>
          <T size={12} b color={w === 'done' || w === 'now' ? '#fff' : c.mute}>{w === 'done' ? '✓' : i + 1}</T>
        </View>
        <T b={w === 'now'} mute={w === 'next' || w === 'stop'}>{stepTitle(step)}{w === 'now' ? ' — waiting' : ''}</T>
      </Row> })}</>}

    {(d.changes || []).length > 0 && <><T style={S.h2}>Quantity changes</T>{d.changes.map((ch, i) => <Card key={i}><T size={14}>{changeNote(ch)}</T></Card>)}</>}

    {(d.approvals || []).length > 0 && <><T style={S.h2}>History</T>{d.approvals.map((a, i) => <T key={i} mute size={13} style={{ marginBottom: 4 }}>{a.at} · {a.by} ({a.role}) · {a.action || a.step}{a.note ? ' — ' + a.note : ''}</T>)}</>}
  </ScrollView>
}
