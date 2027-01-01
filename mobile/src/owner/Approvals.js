// What is waiting for the owner: orders, stock requests and goods back, field expenses, new shops.
import { useState } from 'react'
import { View, ScrollView, Alert, Platform } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { docTotals, needsOwner } from '../../../shared/store/calc.js'
import { fmtDate } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Row, Badge, Empty, Input, useTheme, s as S } from '../ui.js'
import { inr } from './common.js'

export function waitingForOwner(st, user) {
  const orders = (st.docs || []).filter((d) => d.cloud && !d.books && d.status === 'Pending Owner')
  const stock = (st.stockReqs || []).filter((q) => ['Pending Owner', 'Pending Supervisor'].includes(q.status))
  const expenses = (st.fieldExpenses || []).filter((e) => e.status === 'Pending')
  const shops = (st.partners || []).filter((p) => p.newShop && !(st.routes || []).some((r) => r.stops.includes(p.id)))
  const total = orders.length + stock.length + expenses.length + shops.length
  const parts = [[orders.length, 'order'], [stock.length, 'stock request'], [expenses.length, 'expense'], [shops.length, 'new shop']].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`)
  return { orders, stock, expenses, shops, total, summary: parts.join(' · ') }
}

export function OwnerApprovals() {
  const { state: st, user, actions } = useStore(), { c } = useTheme(), nav = useNav()
  const w = waitingForOwner(st, user)
  const [busy, setBusy] = useState(null)
  const run = async (key, fn) => { setBusy(key); await fn(); setBusy(null) }
  // a reason on iPhone; on Android a plain yes / no (the reason is then "Rejected by the owner")
  const ask = (title, onText) => Platform.OS === 'ios' ? Alert.prompt(title, '', onText) : Alert.alert(title, 'It goes back with "Rejected by the owner".', [{ text: 'No', style: 'cancel' }, { text: 'Reject', style: 'destructive', onPress: () => onText('') }])
  const name = (pid) => st.partners.find((p) => p.id === pid)?.name || ''
  const sm = (id) => (st.salesmen || []).find((m) => m.id === id)?.name || ''
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={22}>Waiting for you</T>
    {!w.total && <Empty text="Nothing is waiting. You'll see orders, stock requests, expenses and new shops here." />}
    {w.orders.length > 0 && <T mute b size={12} style={{ marginTop: 14 }}>ORDERS</T>}
    {w.orders.map((d) => { const why = needsOwner(st, d); return <Card key={d.id} onPress={() => nav.push('order', { id: d.id })}>
      <View style={S.between}><T b style={{ flex: 1 }}>{name(d.partnerId)}</T><T b>NPR {inr(Math.round(docTotals(d, st.company.vat).total * 100))}</T></View>
      <T mute size={12}>{d.no} · {fmtDate(d.date)} · {sm(d.salesmanId) || 'office'}</T>
      {why.map((x) => <T key={x} size={12} color={c.warn}>⚠ {x}</T>)}
      <Row style={{ marginTop: 10 }}>
        <Btn small kind="primary" title={busy === d.id ? '…' : 'Approve'} disabled={!!busy} onPress={() => run(d.id, () => actions.approve(d.id))} style={{ marginRight: 8 }} />
        <Btn small title="Reject" disabled={!!busy} onPress={() => ask('Why reject?', (r) => run(d.id, () => actions.reject(d.id, r || 'Rejected by the owner')))} />
      </Row>
    </Card> })}
    {w.stock.length > 0 && <T mute b size={12} style={{ marginTop: 14 }}>STOCK REQUESTS AND GOODS BACK</T>}
    {w.stock.map((q) => <Card key={q.id}>
      <View style={S.between}><T b style={{ flex: 1 }}>{q.no} · {q.kind === 'back' ? 'Goods back' : 'Stock out'}</T><Badge tone="warn" text={q.status} /></View>
      <T mute size={12}>{q.at}{q.note ? ' · ' + q.note : ''}</T>
      {(q.lines || []).slice(0, 6).map((l, i) => <T key={i} size={13}>{st.items.find((x) => x.id === l.itemId)?.code || ''} {st.items.find((x) => x.id === l.itemId)?.name || ''} × {l.qty}</T>)}
      <Row style={{ marginTop: 10 }}>
        <Btn small kind="primary" title={busy === q.id ? '…' : 'Approve'} disabled={!!busy} onPress={() => run(q.id, () => actions.decideStock(q.id, 'approve', ''))} style={{ marginRight: 8 }} />
        <Btn small title="Reject" disabled={!!busy} onPress={() => ask('Why reject?', (r) => run(q.id, () => actions.decideStock(q.id, 'reject', r || 'Rejected by the owner')))} />
      </Row>
    </Card>)}
    {w.expenses.length > 0 && <T mute b size={12} style={{ marginTop: 14 }}>FIELD EXPENSES</T>}
    {w.expenses.map((e) => <Card key={e.id}>
      <View style={S.between}><T b style={{ flex: 1 }}>{sm(e.salesmanId)} · {e.category}</T><T b>NPR {inr(Math.round(e.amount * 100))}</T></View>
      <T mute size={12}>{e.no} · {fmtDate(e.date)}{e.note ? ' · ' + e.note : ''}</T>
      <Row style={{ marginTop: 10 }}>
        <Btn small kind="primary" title="Approve" disabled={!!busy} onPress={() => run(e.id, () => actions.decideFieldExpense(e.id, 'approve'))} style={{ marginRight: 8 }} />
        <Btn small title="Reject" disabled={!!busy} onPress={() => run(e.id, () => actions.decideFieldExpense(e.id, 'reject'))} />
      </Row>
    </Card>)}
    {w.shops.length > 0 && <T mute b size={12} style={{ marginTop: 14 }}>NEW SHOPS (NOT ON A ROUTE YET)</T>}
    {w.shops.map((p) => <Card key={p.id}>
      <T b>{p.name}</T>
      <T mute size={12}>{[p.town, p.phone, p.pan && 'PAN ' + p.pan, p.newShop?.by && 'added by ' + p.newShop.by, p.newShop?.on].filter(Boolean).join(' · ')}</T>
      {p.newShop?.note ? <T size={13}>{p.newShop.note}</T> : null}
      <T mute size={12} style={{ marginTop: 6 }}>Put it on a route on the website (Regions & routes), so it shows on the salesman's day.</T>
    </Card>)}
  </ScrollView>
}
