// Reports for the salesman — only his own figures: sales and collection by month, shop-wise, item-wise,
// dues, visits, expenses and targets. Plus his earnings page (entered by the owner / supervisor).
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { monthlySales, customerWise, itemWise, duesAging, visitReport, expenseReport, progress, thisMonthKey, thisFYKey, periodRange, lastMonths, earningsOf, earningsTotal, signed } from '../../../shared/store/field.js'
import { rs, sum } from '../../../shared/lib/format.js'
import { bsMonthLabel } from '../../../shared/lib/bs.js'
import { useNav } from '../nav.js'
import { T, Card, Chip, Badge, Empty, useTheme, s as S } from '../ui.js'

const REPORTS = [
  ['monthly', 'Sales & collection by month', 'Last 6 months'],
  ['shops', 'Shop-wise sales', 'Sales, collection and balance per shop'],
  ['items', 'Item-wise sales', 'Which parts you sold most'],
  ['dues', 'Dues by age', 'What your shops owe, how old'],
  ['visits', 'Visits', 'Last 30 days — shops covered and outcomes'],
  ['expenses', 'My expenses', 'By category'],
  ['targets', 'Target vs achieved', 'Month and year'],
]
const short = n => Math.abs(n) >= 1e7 ? (n / 1e7).toFixed(1) + ' cr' : Math.abs(n) >= 1e5 ? (n / 1e5).toFixed(1) + ' L' : Math.round(n).toLocaleString('en-IN')

export default function Reports() {
  const nav = useNav()
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>Reports</T>
    <T mute style={{ marginBottom: 10 }}>Your own figures only.</T>
    {REPORTS.map(([id, name, sub]) => <Card key={id} onPress={() => nav.push('report', { id })} accessibilityLabel={name}>
      <View style={S.between}><T b>{name}</T><T mute>›</T></View><T mute size={13}>{sub}</T>
    </Card>)}
  </ScrollView>
}

function Bar({ value, max, color }) {
  const { c } = useTheme()
  return <View style={{ height: 8, backgroundColor: c.chip, borderRadius: 99, overflow: 'hidden', marginTop: 4 }}><View style={{ width: (max ? Math.min(100, (value / max) * 100) : 0) + '%', height: '100%', backgroundColor: color || c.navy }} /></View>
}
function PeriodChips({ value, onChange }) {
  const ms = lastMonths(3).reverse()
  return <View style={[S.wrap, { marginVertical: 10 }]}>{[...ms.map(k => [k, bsMonthLabel(k)]), [thisFYKey(), 'This year']].map(([k, l]) => <Chip key={k} text={l} on={value === k} onPress={() => onChange(k)} />)}</View>
}

export function Report({ id }) {
  const { state: st, user } = useStore(), { c } = useTheme()
  const [per, setPer] = useState(thisMonthKey())
  const title = REPORTS.find(r => r[0] === id)?.[1]
  let body = null
  if (id === 'monthly') {
    const rows = monthlySales(st, user.id, 6), max = Math.max(1, ...rows.map(r => Math.max(r.sales, r.collected)))
    body = <>{rows.slice().reverse().map(r => <Card key={r.key}>
      <View style={S.between}><T b>{bsMonthLabel(r.key)}</T><T mute size={12}>{r.qty} pcs</T></View>
      <View style={[S.between, { marginTop: 6 }]}><T size={13}>Sales</T><T size={13} b>{rs(r.sales)}</T></View><Bar value={r.sales} max={max} />
      <View style={[S.between, { marginTop: 6 }]}><T size={13}>Collected</T><T size={13} b>{rs(r.collected)}</T></View><Bar value={r.collected} max={max} color={c.ok} />
    </Card>)}<T mute size={12}>Sales are invoiced value before VAT.</T></>
  }
  if (id === 'shops') {
    const rows = customerWise(st, user.id, per), max = Math.max(1, ...rows.map(r => r.sales))
    body = <><PeriodChips value={per} onChange={setPer} />
      <T mute size={12} style={{ marginBottom: 6 }}>{periodRange(per).label} · sales {rs(sum(rows, r => r.sales))} · collected {rs(sum(rows, r => r.collected))}</T>
      {rows.map(r => <Card key={r.p.id}><View style={S.between}><T b style={{ flex: 1 }}>{r.p.name}</T><T b>{rs(r.sales)}</T></View><Bar value={r.sales} max={max} />
        <T mute size={12} style={{ marginTop: 4 }}>{r.bills} bills · collected {rs(r.collected)} · balance {rs(r.balance)}</T></Card>)}</>
  }
  if (id === 'items') {
    const rows = itemWise(st, user.id, per), max = Math.max(1, ...rows.map(r => r.value))
    body = <><PeriodChips value={per} onChange={setPer} />
      {rows.slice(0, 30).map(r => <Card key={r.item.id}><View style={S.between}><T style={{ flex: 1 }}><T b>{r.item.code}</T> {r.item.name}</T><T b>{rs(r.value)}</T></View><Bar value={r.value} max={max} />
        <T mute size={12} style={{ marginTop: 4 }}>{r.qty} pcs · {r.shops} shop{r.shops === 1 ? '' : 's'}</T></Card>)}
      {!rows.length && <Empty text="Nothing sold in this period." />}</>
  }
  if (id === 'dues') {
    const b = duesAging(st, user.id), tot = sum(Object.values(b), x => x), max = Math.max(1, ...Object.values(b))
    body = <><T b size={18} style={{ marginVertical: 10 }}>Total due {rs(tot)}</T>
      {[['0-30', '0–30 days'], ['31-60', '31–60 days'], ['61-90', '61–90 days'], ['90+', 'Over 90 days']].map(([k, l]) => <Card key={k}>
        <View style={S.between}><T>{l}</T><T b color={k === '61-90' || k === '90+' ? c.alert : undefined}>{rs(b[k])}</T></View><Bar value={b[k]} max={max} color={k === '61-90' || k === '90+' ? c.alert : c.navy} /></Card>)}</>
  }
  if (id === 'visits') {
    const r = visitReport(st, user.id, 30), max = Math.max(1, ...r.outcomes.map(o => o[1]))
    body = <><View style={[S.wrap, { marginHorizontal: -4, marginVertical: 10 }]}>
      {[['Visits', r.visits], ['Shops covered', r.shops], ['Days worked', r.days]].map(([l, v]) => <View key={l} style={{ flex: 1, minWidth: '30%', backgroundColor: c.chip, borderRadius: 10, padding: 10, margin: 4 }}><T mute size={12}>{l}</T><T b size={18}>{v}</T></View>)}</View>
      <T b style={{ marginBottom: 6 }}>Outcomes</T>
      {r.outcomes.map(([o, n]) => <View key={o} style={{ marginBottom: 10 }}><View style={S.between}><T size={14}>{o}</T><T b size={14}>{n}</T></View><Bar value={n} max={max} /></View>)}</>
  }
  if (id === 'expenses') {
    const r = expenseReport(st, user.id, per), max = Math.max(1, ...r.rows.map(x => x[1]))
    body = <><PeriodChips value={per} onChange={setPer} />
      <T mute size={12} style={{ marginBottom: 8 }}>{periodRange(per).label} · {rs(r.total)} spent · {rs(r.approved)} approved</T>
      {r.rows.map(([k, v]) => <View key={k} style={{ marginBottom: 10 }}><View style={S.between}><T size={14}>{k}</T><T b size={14}>{rs(v)}</T></View><Bar value={v} max={max} /></View>)}
      {!r.rows.length && <Empty text="No expenses in this period." />}</>
  }
  if (id === 'targets') {
    body = <>{[thisMonthKey(), thisFYKey()].map(k => { const pr = progress(st, user.id, k)
      return <Card key={k} style={{ marginTop: 10 }}><T b>{pr.label}</T>
        {pr.rows.map(r => <View key={r.label} style={{ marginTop: 8 }}><View style={S.between}><T size={14}>{r.label}</T><T b size={14}>{r.target ? r.pct + '%' : 'no target'}</T></View>
          {r.target ? <><Bar value={r.done} max={r.target} color={r.pct >= 100 ? c.ok : undefined} /><T mute size={12}>{r.money ? 'Rs ' + short(r.done) + ' of Rs ' + short(r.target) : r.done + ' of ' + r.target + ' pcs'}</T></> : null}</View>)}
      </Card> })}</>
  }
  return <ScrollView contentContainerStyle={S.page}><T style={S.h1}>{title}</T>{body}</ScrollView>
}

export function Earnings() {
  const { state: st, user } = useStore(), { c } = useTheme()
  const list = earningsOf(st, user.id), months = [...new Set(list.map(e => e.period))]
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>My earnings</T>
    <T mute>Entered by the owner or supervisor</T>
    <View style={[S.wrap, { marginHorizontal: -4, marginVertical: 10 }]}>
      {[['This month', earningsTotal(st, user.id, thisMonthKey()).total], ['This year', earningsTotal(st, user.id, thisFYKey()).total]].map(([l, v]) =>
        <View key={l} style={{ flex: 1, minWidth: '45%', backgroundColor: c.navy, borderRadius: 10, padding: 12, margin: 4 }}><T size={12} color="#dbe4ff">{l}</T><T b size={18} color="#fff">{rs(v)}</T></View>)}
    </View>
    {months.map(k => { const rows = list.filter(e => e.period === k)
      return <Card key={k}><View style={S.between}><T b>{bsMonthLabel(k)}</T><T b>{rs(sum(rows, signed))}</T></View>
        {rows.map(e => <View key={e.id} style={[S.between, { marginTop: 6 }]}><View style={{ flex: 1 }}><T size={14}>{e.type}</T>{e.note ? <T mute size={12}>{e.note}</T> : null}</View>
          <T size={14} color={e.type === 'Deduction' ? c.alert : undefined}>{e.type === 'Deduction' ? '− ' : ''}{rs(e.amount)}</T></View>)}
      </Card> })}
    {!list.length && <Empty text="Nothing entered yet." />}
  </ScrollView>
}
