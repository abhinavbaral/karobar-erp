// The owner's other tabs: Transactions (the day book, and entering money), Salesmen, Reports, Settings.
import { useMemo, useState } from 'react'
import { View, FlatList, Pressable, ScrollView, Linking, Alert } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { customerBalance, supplierBalance, docTotals } from '../../../shared/store/calc.js'
import { cashWith, chequesInHand } from '../../../shared/store/field.js'
import { todayISO, fmtDate, sum } from '../../../shared/lib/format.js'
import { bsLong } from '../../../shared/lib/bs.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Chip, Row, Input, Label, Badge, Empty, useTheme, s as S } from '../ui.js'
import { useRpc, rpc, Loading, Amt, inr, bsDay, BASE_LABEL, periodOf, PeriodPick } from './common.js'

// ---------- Transactions: the day book ----------

/** money in from a customer, or out to a supplier, entered on the phone (the same as Record receipt on the website) */
export function OwnerMoney({ kind = 'in', partnerId: pid0 }) {
  const { state: st, actions } = useStore(), { c } = useTheme(), nav = useNav()
  const [p, setP] = useState({ partnerId: pid0 || '', amount: '', mode: 'Bank', bankId: (st.bankAccounts || [])[0]?.id || '', ref: '' })
  const [find, setFind] = useState(''), [busy, setBusy] = useState(false)
  const type = kind === 'in' ? 'C' : 'S'
  const parties = st.partners.filter((x) => x.type === type && x.active !== false && (!find || x.name.toLowerCase().includes(find.toLowerCase()))).slice(0, 40)
  const party = st.partners.find((x) => x.id === p.partnerId)
  const bal = party ? (kind === 'in' ? customerBalance(st, party.id) : supplierBalance(st, party.id)) : null
  const save = async () => {
    setBusy(true)
    const ok = await actions.receipt({ kind, partnerId: p.partnerId, amount: +p.amount, mode: p.mode, bankId: p.mode === 'Cash' ? '' : p.bankId, ref: p.ref })
    setBusy(false)
    if (ok) nav.pop()
  }
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T b size={22}>{kind === 'in' ? 'Record receipt' : 'Record payment'}</T>
    <T mute>{kind === 'in' ? 'Money in from a customer' : 'Money paid out to a supplier'}</T>
    <Label>{kind === 'in' ? 'From customer' : 'To supplier'}</Label>
    {party ? <Card onPress={() => setP({ ...p, partnerId: '' })}><View style={S.between}><T b style={{ flex: 1 }}>{party.name}</T><T mute>change</T></View>{bal != null ? <T mute size={13}>Balance: NPR {inr(Math.round(bal * 100))}</T> : null}</Card> : <>
      <Input value={find} onChangeText={setFind} placeholder="Search by name" accessibilityLabel="Search party" />
      {parties.map((x) => <Pressable key={x.id} onPress={() => setP({ ...p, partnerId: x.id })} style={{ paddingVertical: 10, borderBottomColor: c.line, borderBottomWidth: 1 }}><T>{x.name}</T>{x.town ? <T mute size={12}>{x.town}</T> : null}</Pressable>)}
    </>}
    <Label>Amount (NPR)</Label>
    <Input value={p.amount} onChangeText={(amount) => setP({ ...p, amount })} keyboardType="decimal-pad" accessibilityLabel="Amount" />
    <Label>Mode</Label>
    <View style={S.wrap}>{['Bank', 'Cash', 'Cheque', 'Fonepay'].map((m) => <Chip key={m} text={m} on={p.mode === m} onPress={() => setP({ ...p, mode: m })} />)}</View>
    {p.mode !== 'Cash' && (st.bankAccounts || []).length > 0 && <><Label>{kind === 'in' ? 'Into account' : 'From account'}</Label>
      <View style={S.wrap}>{st.bankAccounts.map((a) => <Chip key={a.id} text={a.name} on={p.bankId === a.id} onPress={() => setP({ ...p, bankId: a.id })} />)}</View></>}
    <Label>Reference</Label>
    <Input value={p.ref} onChangeText={(ref) => setP({ ...p, ref })} placeholder="Cheque no., bank ref…" accessibilityLabel="Reference" />
    <Btn kind="primary" title={busy ? 'Saving…' : kind === 'in' ? 'Save receipt' : 'Save payment'} disabled={busy || !p.partnerId || !(+p.amount > 0)} onPress={save} style={{ marginTop: 16 }} />
  </ScrollView>
}

// ---------- Salesmen ----------
export function OwnerSalesmen() {
  const { state: st } = useStore(), nav = useNav()
  const t = todayISO(), v = st.company.vat
  const list = (st.salesmen || []).filter((m) => m.active !== false).map((m) => {
    const visits = (st.visits || []).filter((x) => x.salesmanId === m.id && x.date === t)
    const orders = st.docs.filter((d) => d.kind === 'SO' && d.salesmanId === m.id && d.date === t)
    const coll = (st.payments || []).filter((p) => p.kind === 'in' && p.salesmanId === m.id && p.date === t)
    const open = visits.find((x) => !x.out)
    return { m, visits, orders, coll, open, cash: cashWith(st, m.id).holding, cheques: chequesInHand(st, m.id).length, orderValue: sum(orders, (d) => docTotals(d, v).total) }
  })
  return <FlatList contentContainerStyle={S.page} data={list} keyExtractor={(x) => x.m.id}
    ListHeaderComponent={<><T b size={22}>Salesmen</T><T mute style={{ marginBottom: 8 }}>Today, {bsLong(t)}</T></>}
    ListEmptyComponent={<Empty text="No salesmen yet. Add them under Salesmen on the website." />}
    renderItem={({ item: x }) => <Card onPress={() => nav.push('ownerSalesman', { id: x.m.id })} accessibilityLabel={x.m.name}>
      <View style={S.between}><T b size={17}>{x.m.name}</T>{x.open ? <Badge tone="ok" text={'At ' + (st.partners.find((p) => p.id === x.open.partnerId)?.name || 'a shop')} /> : x.visits.length ? <Badge text="Between shops" /> : <Badge tone="warn" text="No visit yet" />}</View>
      <Row style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <Badge text={`${x.visits.length} visits`} /><Badge text={`${x.orders.length} orders · NPR ${inr(Math.round(x.orderValue * 100), 0)}`} /><Badge text={`Collected NPR ${inr(Math.round(sum(x.coll, (p) => p.amount) * 100), 0)}`} />
      </Row>
      <T mute size={12} style={{ marginTop: 6 }}>Cash with him NPR {inr(Math.round(x.cash * 100), 0)}{x.cheques ? ` · ${x.cheques} cheque${x.cheques === 1 ? '' : 's'} in hand` : ''}</T>
    </Card>} />
}

export function OwnerSalesman({ id }) {
  const { state: st } = useStore(), { c } = useTheme(), nav = useNav()
  const [day, setDay] = useState(todayISO())
  const m = (st.salesmen || []).find((x) => x.id === id)
  const name = (pid) => st.partners.find((p) => p.id === pid)?.name || ''
  const visits = (st.visits || []).filter((x) => x.salesmanId === id && x.date === day).sort((a, b) => String(a.in).localeCompare(String(b.in)))
  const orders = st.docs.filter((d) => d.kind === 'SO' && d.salesmanId === id && d.date === day)
  const coll = (st.payments || []).filter((p) => p.kind === 'in' && p.salesmanId === id && p.date === day)
  const exp = (st.fieldExpenses || []).filter((e) => e.salesmanId === id && e.date === day)
  const cw = cashWith(st, id)
  const shift = (n) => { const d = new Date(day + 'T00:00:00'); d.setDate(d.getDate() + n); setDay(d.toISOString().slice(0, 10)) }
  if (!m) return <View style={S.page}><Empty text="Salesman not found." /></View>
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={22}>{m.name}</T>
    <Row style={{ marginTop: 8 }}><Btn small title="‹" onPress={() => shift(-1)} /><T b style={{ flex: 1, textAlign: 'center' }}>{bsDay(day)}</T><Btn small title="›" onPress={() => shift(1)} disabled={day >= todayISO()} /></Row>
    <Card style={{ marginTop: 10 }}><T mute size={12}>Cash with him now</T><T b size={22}>NPR {inr(Math.round(cw.holding * 100))}</T><T mute size={12}>collected {inr(Math.round(cw.got * 100), 0)} · handed over {inr(Math.round(cw.gave * 100), 0)} · spent {inr(Math.round(cw.spent * 100), 0)}</T></Card>
    <T mute b size={12} style={{ marginTop: 12 }}>VISITS ({visits.length})</T>
    {visits.map((x) => <Card key={x.id}>
      <View style={S.between}><T b style={{ flex: 1 }}>{name(x.partnerId)}</T><T mute>{x.in}{x.out ? '–' + x.out : ' · still there'}</T></View>
      {x.outcome ? <T size={13}>{x.outcome}</T> : null}
      {x.gps?.lat ? <Pressable onPress={() => Linking.openURL(`https://maps.google.com/?q=${x.gps.lat},${x.gps.lng}`).catch(() => {})}><T size={12} color={c.info}>📍 Where he checked in</T></Pressable> : null}
    </Card>)}
    {!visits.length && <Empty text="No visits on this day." />}
    <T mute b size={12} style={{ marginTop: 12 }}>ORDERS ({orders.length})</T>
    {orders.map((d) => <Card key={d.id} onPress={() => nav.push('order', { id: d.id })}><View style={S.between}><T b style={{ flex: 1 }}>{name(d.partnerId)}</T><T b>NPR {inr(Math.round(docTotals(d, st.company.vat).total * 100))}</T></View><T mute size={12}>{d.no} · {d.status}</T></Card>)}
    <T mute b size={12} style={{ marginTop: 12 }}>COLLECTIONS ({coll.length})</T>
    {coll.map((p) => <Card key={p.id}><View style={S.between}><T b style={{ flex: 1 }}>{name(p.partnerId)}</T><T b>NPR {inr(Math.round(p.amount * 100))}</T></View><T mute size={12}>{p.no} · {p.mode}{p.cheque ? ` ${p.cheque.bank} ${p.cheque.no} · ${p.cheque.status}` : ''}</T></Card>)}
    {exp.length > 0 && <T mute b size={12} style={{ marginTop: 12 }}>EXPENSES</T>}
    {exp.map((e) => <Card key={e.id}><View style={S.between}><T b style={{ flex: 1 }}>{e.category}</T><T b>NPR {inr(Math.round(e.amount * 100))}</T></View><T mute size={12}>{e.no} · {e.status}</T></Card>)}
  </ScrollView>
}

// ---------- Reports ----------
export { OwnerReports } from './Reports.js'

// ---------- Settings ----------
export { OwnerSettings } from './Settings.js'
export { OwnerDaybook } from './Transactions.js'
