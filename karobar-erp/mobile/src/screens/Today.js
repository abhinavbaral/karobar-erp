// Today's orders and today's collections, opened from the My day tiles.
import { ScrollView, View } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { docTotals } from '../../../shared/store/calc.js'
import { fieldCollections, stationName } from '../../../shared/store/field.js'
import { rs, todayISO, sum } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Card, Badge, Empty, s as S } from '../ui.js'
import { statusTone } from '../helpers.js'

export function TodayOrders() {
  const { state: st, user } = useStore(), nav = useNav(), v = st.company.vat
  const list = st.docs.filter(d => d.kind === 'SO' && d.salesmanId === user.id && d.date === todayISO()).sort((a, b) => b.no.localeCompare(a.no))
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>Orders today</T>
    <T mute>{list.length} order{list.length === 1 ? '' : 's'} · {rs(sum(list, d => docTotals(d, v).sub))} before VAT</T>
    {list.map(d => { const p = st.partners.find(x => x.id === d.partnerId)
      return <Card key={d.id} onPress={() => nav.push('order', { id: d.id })} accessibilityLabel={`${d.no}, ${p?.name}, ${d.status}`} style={{ marginTop: 10 }}>
        <View style={S.between}><T b>{d.no}</T><Badge tone={statusTone(d.status)} text={d.status} /></View>
        <T>{p?.name}</T>
        <View style={S.between}><T mute size={13}>{stationName(st, p)} · {d.lines.length} part{d.lines.length === 1 ? '' : 's'}</T><T b>{rs(docTotals(d, v).total)}</T></View>
      </Card> })}
    {!list.length && <Empty text="No orders taken today yet." />}
  </ScrollView>
}

export function TodayCollections() {
  const { state: st, user } = useStore(), nav = useNav()
  const list = fieldCollections(st, user.id).filter(p => p.date === todayISO()).sort((a, b) => b.no.localeCompare(a.no))
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>Collected today</T>
    <T mute>{list.length} receipt{list.length === 1 ? '' : 's'} · cash {rs(sum(list.filter(p => p.mode === 'Cash'), p => p.amount))} · cheques {rs(sum(list.filter(p => p.mode === 'Cheque'), p => p.amount))}{list.some(p => p.mode === 'Online') ? ` · online ${rs(sum(list.filter(p => p.mode === 'Online'), p => p.amount))}` : ''}</T>
    {list.map(p => { const c = st.partners.find(x => x.id === p.partnerId)
      return <Card key={p.id} onPress={() => nav.push('receipts', { pid: p.partnerId })} accessibilityLabel={`${p.no}, ${c?.name}, ${rs(p.amount)}`} style={{ marginTop: 10 }}>
        <View style={S.between}><T b style={{ flex: 1 }}>{c?.name}</T><T b>{rs(p.amount)}</T></View>
        <View style={S.between}><T mute size={13}>{p.no} · {(p.at || '').slice(11)} · {stationName(st, c)}</T>{p.mode === 'Cheque' ? <Badge tone="info" text={'Cheque ' + p.cheque.no} /> : p.mode === 'Online' ? <Badge tone="info" text={p.cheque.bank} /> : <Badge text="Cash" />}</View>
      </Card> })}
    {!list.length && <Empty text="Nothing collected today yet." />}
  </ScrollView>
}
