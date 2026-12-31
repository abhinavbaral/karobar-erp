// What the salesman sees about a shop when he checks in (and on its page): sales, payments, payment habit,
// items, items it stopped buying, visits — each tile opens the detail (bill-wise, receipt-wise, item-wise).
import { useState } from 'react'
import { ScrollView, View, Pressable } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { docTotals, itemMap } from '../../../shared/store/calc.js'
import { customerSummary, billsOf, receiptsList, inactiveItemsOf, INACTIVE_DAYS, productSales, stationName, billPayDays } from '../../../shared/store/field.js'
import { rs, rs2, fmtDate } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Card, Chip, Badge, Empty, owes, useTheme, s as S } from '../ui.js'

function Tile({ label, value, sub, onPress, tone }) {
  const { c } = useTheme()
  const body = <>
    <T mute size={12}>{label}</T>
    <T b size={16} color={tone === 'alert' ? c.alert : tone === 'warn' ? c.warn : undefined}>{value}</T>
    {sub ? <T mute size={11}>{sub}</T> : null}
    {onPress ? <T size={11} color={c.info} style={{ marginTop: 2 }}>View ›</T> : null}
  </>
  const st = { flex: 1, minWidth: '45%', backgroundColor: c.chip, borderRadius: 10, padding: 10, margin: 4 }
  return onPress ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label} ${value}. View details`} style={({ pressed }) => [st, pressed && { opacity: 0.7 }]}>{body}</Pressable> : <View style={st}>{body}</View>
}

export default function Insight({ pid }) {
  const { state: st } = useStore(), nav = useNav()
  const x = customerSummary(st, pid, 90)
  const pace = x.avgDays == null ? null : x.avgDays
  return <View style={[S.wrap, { marginHorizontal: -4 }]}>
    <Tile label="Total sales" value={rs(x.sales)} sub={`${x.bills} bills${x.lastBill ? ' · last ' + fmtDate(x.lastBill) : ''}`} onPress={() => nav.push('bills', { pid })} />
    <Tile label="Total payment" value={rs(x.paid)} sub={`${x.receipts} receipts${x.lastPaid ? ' · last ' + fmtDate(x.lastPaid) : ''}`} onPress={() => nav.push('receipts', { pid })} />
    <Tile label="Avg payment days" value={pace == null ? '—' : pace + ' days'} sub={pace == null ? 'no payments yet' : pace > 60 ? 'slow payer' : pace > 30 ? 'average' : 'pays quickly'} tone={pace > 60 ? 'alert' : pace > 30 ? 'warn' : undefined} onPress={x.bills ? () => nav.push('payDays', { pid }) : undefined} />
    <Tile label="Outstanding" value={owes(rs, x.balance)} sub={x.pdc.total ? 'PDC not counted' : undefined} />
    {x.pdc.total > 0 && <Tile label="PDC (not cleared)" value={rs(x.pdc.total)} sub={x.pdc.list.map(p => `${p.cheque.no || 'cheque'} · ${p.cheque.date ? fmtDate(p.cheque.date) : ''}`).join(', ')} tone="warn" />}
    <Tile label="Items sold" value={x.qty.toLocaleString('en-IN') + ' pcs'} sub={`${x.items} different parts`} onPress={() => nav.push('bills', { pid, items: true })} />
    <Tile label="Inactive items" value={String(x.inactive.length)} sub="not bought in 90+ days" onPress={x.inactive.length ? () => nav.push('inactiveItems', { pid }) : undefined} tone={x.inactive.length ? 'warn' : undefined} />
    <Tile label="Total visits" value={String(x.visits)} sub={x.lastVisit ? `last ${fmtDate(x.lastVisit.date)}${x.lastVisit.outcome ? ' · ' + x.lastVisit.outcome : ''}` : 'first visit'} />
  </View>
}

// bill-wise (or item-wise) sales of one shop
export function Bills({ pid, items }) {
  const { state: st } = useStore(), { c } = useTheme(), I = itemMap(st), v = st.company.vat
  const p = st.partners.find(x => x.id === pid), list = billsOf(st, pid)
  const [mode, setMode] = useState(items ? 'items' : 'bills'), [open, setOpen] = useState(null)
  const byItem = []
  list.forEach(d => d.lines.forEach(l => { const o = byItem.find(x => x.itemId === l.itemId); if (o) { o.qty += l.qty; o.value += l.qty * l.price * (1 - (l.disc || 0) / 100); if (d.date > o.last) o.last = d.date } else byItem.push({ itemId: l.itemId, qty: l.qty, value: l.qty * l.price * (1 - (l.disc || 0) / 100), last: d.date }) }))
  byItem.sort((a, b) => b.value - a.value)
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>{mode === 'bills' ? 'Sales — bill-wise' : 'Items sold'}</T>
    <T mute>{p?.name}</T>
    <View style={[S.wrap, { marginTop: 10 }]}><Chip text="Bill-wise" on={mode === 'bills'} onPress={() => setMode('bills')} /><Chip text="Item-wise" on={mode === 'items'} onPress={() => setMode('items')} /></View>
    {mode === 'bills' && list.map(d => { const t = docTotals(d, v), on = open === d.id
      return <Card key={d.id} onPress={() => setOpen(on ? null : d.id)} accessibilityLabel={`${d.no}, ${rs(t.total)}`}>
        <View style={S.between}><T b>{d.no}</T><T b>{rs2(t.total)}</T></View>
        <View style={S.between}><T mute size={13}>{fmtDate(d.date)} · {d.lines.length} part{d.lines.length === 1 ? '' : 's'}</T><Badge tone="ok" text="Invoiced" /></View>
        {on && <View style={{ marginTop: 8, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 6 }}>
          {d.lines.map((l, k) => <View key={k} style={[S.between, { marginBottom: 4 }]}><T size={13} style={{ flex: 1 }}><T size={13} b>{I[l.itemId]?.code}</T> {I[l.itemId]?.name} · {l.qty} × {rs(l.price)}{l.disc ? ` −${l.disc}%` : ''}</T><T size={13}>{rs(l.qty * l.price * (1 - (l.disc || 0) / 100))}</T></View>)}
        </View>}
      </Card> })}
    {mode === 'items' && byItem.map(x => <Card key={x.itemId}>
      <View style={S.between}><T style={{ flex: 1 }}><T b>{I[x.itemId]?.code}</T> {I[x.itemId]?.name}</T><T b>{rs(x.value)}</T></View>
      <T mute size={13}>{x.qty} pcs · last {fmtDate(x.last)}</T>
    </Card>)}
    {!list.length && <Empty text="No bills yet." />}
  </ScrollView>
}

// receipt-wise payments of one shop
export function Receipts({ pid }) {
  const { state: st } = useStore()
  const p = st.partners.find(x => x.id === pid), list = receiptsList(st, pid)
  const all = (st.payments || []).filter(x => x.kind === 'in' && x.partnerId === pid && x.cheque?.status === 'Bounced')
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>Payments — receipt-wise</T>
    <T mute>{p?.name}</T>
    {list.map(x => <Card key={x.id} style={{ marginTop: 10 }}>
      <View style={S.between}><T b>{x.no}</T><T b>{rs(x.amount)}</T></View>
      <View style={S.between}><T mute size={13}>{fmtDate(x.date)}{x.salesmanId ? '' : ' · at office'}</T>
        {x.cheque ? <Badge tone={x.cheque.status === 'Cleared' ? 'ok' : 'info'} text={`Cheque ${x.cheque.no} · ${x.cheque.status}`} /> : <Badge text={x.mode || 'Cash'} />}</View>
    </Card>)}
    {all.length > 0 && <><T style={S.h2}>Bounced cheques</T>{all.map(x => <Card key={x.id}><View style={S.between}><T>{x.cheque.no} · {x.cheque.bank}</T><T b>{rs(x.amount)}</T></View><Badge tone="alert" text="Bounced — not counted" /></Card>)}</>}
    {!list.length && <Empty text="No payments yet." />}
  </ScrollView>
}

// items this shop stopped buying
export function InactiveItems({ pid }) {
  const { state: st } = useStore()
  const [days, setDays] = useState(90)
  const p = st.partners.find(x => x.id === pid), list = inactiveItemsOf(st, pid, days)
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>Items not bought</T>
    <T mute>{p?.name} — parts it used to buy</T>
    <View style={[S.wrap, { marginTop: 10 }]}>{INACTIVE_DAYS.map(d => <Chip key={d} text={d + '+ days'} on={days === d} onPress={() => setDays(d)} />)}</View>
    {list.map(x => <Card key={x.item.id}>
      <View style={S.between}><T style={{ flex: 1 }}><T b>{x.item.code}</T> {x.item.name}</T><Badge tone={x.since > 180 ? 'alert' : 'warn'} text={x.since + ' days'} /></View>
      <T mute size={13}>Last bought {fmtDate(x.last)} at {rs(x.price)} · {x.qty} pcs in all</T>
    </Card>)}
    {!list.length && <Empty text={`Nothing it stopped buying for ${days}+ days.`} />}
  </ScrollView>
}

// every shop the company sold this part to: shop, bill no., rate, days since
export function ProductSales({ itemId }) {
  const { state: st, user } = useStore(), { c } = useTheme(), nav = useNav()
  const it = st.items.find(i => i.id === itemId), list = productSales(st, itemId)
  const [mine, setMine] = useState(false)
  const rows = mine ? list.filter(x => x.salesmanId === user.id) : list
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>{it?.code} <T size={18}>{it?.name}</T></T>
    <T mute>Dealer price {rs(it?.price || 0)}</T>
    <View style={[S.wrap, { marginTop: 10 }]}><Chip text={`All bills ${list.length}`} on={!mine} onPress={() => setMine(false)} /><Chip text={`My bills ${list.filter(x => x.salesmanId === user.id).length}`} on={mine} onPress={() => setMine(true)} /></View>
    {rows.map((x, k) => <Card key={x.no + k} onPress={x.p ? () => nav.push('customer', { id: x.p.id }) : undefined} accessibilityLabel={`${x.p?.name}, bill ${x.no}, rate ${x.net}, ${x.since} days ago`}>
      <View style={S.between}><T b style={{ flex: 1 }}>{x.p?.name}</T><Badge tone={x.since > 180 ? 'alert' : x.since > 60 ? 'warn' : 'ok'} text={x.since + ' days'} /></View>
      <View style={[S.between, { marginTop: 4 }]}><T size={13}>Bill {x.no} · {fmtDate(x.date)}</T><T b size={13}>{rs2(x.net)}{x.disc ? ` (${rs(x.rate)} −${x.disc}%)` : ''}</T></View>
      <T mute size={12}>{x.qty} pcs · {stationName(st, x.p)}</T>
    </Card>)}
    {!rows.length && <Empty text={mine ? 'You have never sold this part.' : 'Nobody has bought this part yet.'} />}
  </ScrollView>
}

// bill by bill: paid in how many days, or how old it is if still open
export function PayDays({ pid }) {
  const { state: st } = useStore(), { c } = useTheme()
  const p = st.partners.find(x => x.id === pid), list = billPayDays(st, pid), avg = customerSummary(st, pid).avgDays
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>Payment days</T>
    <T mute>{p?.name} · average {avg == null ? '—' : avg + ' days'}</T>
    {list.map(b => <Card key={b.id} style={{ marginTop: 10 }}>
      <View style={S.between}><T b>{b.no}</T>
        {b.paidOn ? <Badge tone={b.days > 60 ? 'alert' : b.days > 30 ? 'warn' : 'ok'} text={`paid in ${b.days} day${b.days === 1 ? '' : 's'}`} /> : <Badge tone={b.age > 60 ? 'alert' : 'warn'} text={`${b.part ? 'part paid' : 'unpaid'} · ${b.age} days`} />}</View>
      <View style={[S.between, { marginTop: 4 }]}><T mute size={13}>{fmtDate(b.date)}{b.paidOn ? ' → paid ' + fmtDate(b.paidOn) : ''}</T><T size={13}>{rs(b.total)}</T></View>
      {!b.paidOn && b.left > 0.5 ? <T size={12} color={c.alert}>{rs(b.left)} still due</T> : null}
    </Card>)}
    {!list.length && <Empty text="No bills yet." />}
  </ScrollView>
}
