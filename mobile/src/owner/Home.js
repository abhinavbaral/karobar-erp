// The owner's home: the whole company on one scroll, each card opening the figures behind it.
import { useMemo, useState } from 'react'
import { View, Pressable, ScrollView, RefreshControl } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { toBS, BS_MONTHS } from '../../../shared/lib/bs.js'
import { useNav } from '../nav.js'
import { T, Card, Row, useTheme, s as S } from '../ui.js'
import { useRpc, Loading, SkelHome, Amt, inr, qty, periodOf, PeriodPick, CardHead, RankRow, Tile, Section } from './common.js'
import { docTotals } from '../../../shared/store/calc.js'
import { cashWith, chequesInHand } from '../../../shared/store/field.js'
import { todayISO, sum } from '../../../shared/lib/format.js'
import { waitingForOwner } from './Approvals.js'
import { useTiles } from './tiles.js'

const FY_MONTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3] // Shrawan … Asar

/** money in and out per BS month of the period, for the bars */
export function monthsOf(cashflow, period) {
  const by = new Map()
  for (const r of cashflow || []) {
    const b = toBS(r.date); if (!b) continue
    const k = `${b.y}-${b.m}`
    const x = by.get(k) || { y: b.y, m: b.m, in: 0, out: 0 }
    x.in += Number(r.in) || 0; x.out += Number(r.out) || 0
    by.set(k, x)
  }
  const s = toBS(period.from), e = toBS(period.to)
  const out = []
  let y = s.y, m = s.m
  for (let i = 0; i < 24 && (y < e.y || (y === e.y && m <= e.m)); i++) {
    out.push(by.get(`${y}-${m}`) || { y, m, in: 0, out: 0 })
    m++; if (m > 12) { m = 1; y++ }
  }
  return out
}

export function Bars({ months, onMonth, height = 120 }) {
  const { c } = useTheme()
  const max = Math.max(1, ...months.map((x) => Math.max(x.in, x.out)))
  const half = height / 2
  return <View>
    <Row style={{ height, alignItems: 'stretch' }}>
      {months.map((x) => <Pressable key={x.y + '-' + x.m} onPress={() => onMonth?.(x)} accessibilityRole="button"
        accessibilityLabel={`${BS_MONTHS[x.m - 1]} ${x.y}: in ${inr(x.in, 0)}, out ${inr(x.out, 0)}`} style={{ flex: 1, alignItems: 'center' }}>
        <View style={{ height: half, justifyContent: 'flex-end' }}><View style={{ width: 14, height: Math.max(x.in ? 2 : 0, (x.in / max) * (half - 2)), backgroundColor: c.ok, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} /></View>
        <View style={{ height: 1, alignSelf: 'stretch', backgroundColor: c.line }} />
        <View style={{ height: half - 1 }}><View style={{ width: 14, height: Math.max(x.out ? 2 : 0, (x.out / max) * (half - 2)), backgroundColor: c.alert, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 }} /></View>
      </Pressable>)}
    </Row>
    <Row style={{ marginTop: 6 }}>{months.map((x) => <T key={x.y + '-' + x.m} mute size={10} style={{ flex: 1, textAlign: 'center' }}>{BS_MONTHS[x.m - 1].slice(0, 3)}</T>)}</Row>
  </View>
}

function Rank({ rows, value, onRow, empty = 'Nothing in this period.' }) {
  if (!rows?.length) return <T mute style={{ paddingVertical: 8 }}>{empty}</T>
  return rows.map((r, i) => <RankRow key={r.id || r.name} n={i + 1} first={i === 0} name={r.name} right={value(r)} onPress={onRow ? () => onRow(r) : undefined} />)
}


/** the business side, from the app itself: today's field work and where the orders stand */
function Today({ st }) {
  const { c } = useTheme(), nav = useNav()
  const t = todayISO(), v = st.company?.vat
  const men = (st.salesmen || []).filter((m) => m.active !== false)
  const orders = (st.docs || []).filter((d) => d.kind === 'SO' && d.date === t && !d.books)
  const coll = (st.payments || []).filter((p) => p.kind === 'in' && p.salesmanId && p.date === t)
  const out = men.filter((m) => (st.visits || []).some((x) => x.salesmanId === m.id && x.date === t))
  const holding = sum(men, (m) => cashWith(st, m.id).holding), cheques = sum(men, (m) => chequesInHand(st, m.id).length)
  const open = (st.docs || []).filter((d) => d.kind === 'SO' && d.cloud && !d.books && !['Invoiced', 'Rejected', 'Converted', 'Cancelled'].includes(d.status))
  const stages = Object.entries(open.reduce((a, d) => ({ ...a, [d.status]: (a[d.status] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1])
  const today = { from: t, to: t, label: 'Today', kind: 'custom' }
  return <>
    <Section icon="🛵" title="Today in the Field" sub={`${out.length} of ${men.length} salesmen out · from the app`} />
    <Row style={{ marginHorizontal: -4 }}>
      <Tile icon="📦" label="Orders today" note={`NPR ${inr(Math.round(sum(orders, (d) => docTotals(d, v).total) * 100), 0)}`} onPress={() => nav.push('ownerDaybook', { base: 'order', period: today })}><T b size={22}>{orders.length}</T></Tile>
      <Tile icon="💵" label="Collected today" note={`${coll.length} receipt${coll.length === 1 ? '' : 's'}`} onPress={() => nav.goTab('salesmen')}><T b size={18}>NPR {inr(Math.round(sum(coll, (p) => p.amount) * 100), 0)}</T></Tile>
    </Row>
    <Row style={{ marginHorizontal: -4 }}>
      <Tile icon="👜" label="Cash with salesmen" note={cheques ? `${cheques} cheque${cheques === 1 ? '' : 's'} in hand too` : 'not yet handed over'} onPress={() => nav.goTab('salesmen')}><T b size={18}>NPR {inr(Math.round(holding * 100), 0)}</T></Tile>
      <Tile icon="🚦" label="Orders on the way" note={stages.length ? stages.slice(0, 2).map(([k, n]) => `${n} ${k}`).join(' · ') : 'none open'} onPress={() => nav.push('ownerDaybook', { base: 'order', period: periodOf('year') })}><T b size={22}>{open.length}</T></Tile>
    </Row>
  </>
}

export default function OwnerHome() {
  const { c } = useTheme(), nav = useNav(), { state: st, user } = useStore()
  const [period, setPeriod] = useState(() => periodOf('year'))
  const q = useRpc('owner_dashboard', { d_from: period.from, d_to: period.to, lim: 5 }, [])
  const d = q.data || {}
  const months = useMemo(() => monthsOf(d.cashflow, period), [d.cashflow, period.from, period.to])
  const mIn = months.reduce((s, x) => s + x.in, 0), mOut = months.reduce((s, x) => s + x.out, 0)
  const waiting = waitingForOwner(st, user)
  const { on } = useTiles()
  const P = { from: period.from, to: period.to, label: period.label, kind: period.kind }
  const all = (listKey, title, kind) => () => nav.push('ownerList', { listKey, title, kind, period: P })
  const party = (r) => nav.push('ownerParty', { id: r.id, name: r.name })
  const item = (r) => nav.push('ownerItem', { id: r.id, name: r.name, period: P })
  const net = (Number(d.receivable_bills) || 0) + (Number(d.payable_bills) || 0)

  return <ScrollView contentContainerStyle={S.page} refreshControl={<RefreshControl refreshing={!!q.data && q.loading} onRefresh={q.reload} />}>
    {waiting.total > 0 && <Pressable onPress={() => nav.push('ownerApprovals', {})} accessibilityRole="button"
      style={{ backgroundColor: c.navy, borderRadius: 16, padding: 16, marginBottom: 12, flexDirection: 'row', alignItems: 'center' }}>
      <T size={24} style={{ marginRight: 12 }}>✅</T>
      <View style={{ flex: 1 }}><T b color="#fff" size={16}>{waiting.total} waiting for you</T><T color="#c7d3ee" size={13}>{waiting.summary}</T></View>
      <T color="#fff" size={20}>›</T>
    </Pressable>}
    {Number(d.remind_count) > 0 && <Pressable onPress={() => nav.push('ownerOutstanding', { kind: 'customer', focus: 'attention' })} accessibilityRole="button"
      style={{ backgroundColor: '#1f2030', borderRadius: 16, padding: 16, marginBottom: 12, flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: '#1a8f4a', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><T size={20}>📣</T></View>
      <View style={{ flex: 1 }}><T b color="#fff" size={16}>{d.remind_count} {Number(d.remind_count) === 1 ? 'party needs' : 'parties need'} a reminder</T><T color="#c9cad6" size={13}>NPR {inr(d.remind_amount)} overdue · tap to send</T></View>
      <T color="#fff" size={20}>›</T>
    </Pressable>}

    {on('field') && <Today st={st} />}
    <Section icon="📒" title="From the Books" sub="Everything the books sent to the cloud" />
    <PeriodPick value={period} onChange={setPeriod} />
    <Loading st={q} skeleton={<SkelHome />}>
      {/* cash flow */}
      {on('cashflow') && <Card onPress={() => nav.push('ownerCashflow', { period: P })} accessibilityLabel="Cash flow" style={{ marginTop: 12 }}>
        <CardHead icon="💵" title="Cash Flow" sub={(mIn - mOut >= 0 ? 'Net in' : 'Net out') + ' · ' + period.label} />
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <Amt p={(mIn - mOut)} size={26} sign={false} color={c.text} />
          <View style={{ alignItems: 'flex-end' }}>
            <T size={12}><T color={c.ok}>● </T>In <T b>{inr(mIn)}</T></T>
            <T size={12}><T color={c.alert}>● </T>Out <T b>{inr(mOut)}</T></T>
          </View>
        </Row>
        <View style={{ marginTop: 12 }}><Bars months={months} onMonth={(x) => nav.push('ownerCashflow', { period: P, month: x })} /></View>
        <T mute size={12} style={{ marginTop: 8, textAlign: 'right' }}>Tap a month, or the card, for the entries ›</T>
      </Card>}

      <Section icon="📊" title="Financial Overview" />
      {on('cashbank') && <Row style={{ marginHorizontal: -4 }}>
        <Tile icon="💰" label="Cash Balance" onPress={() => nav.push('ownerGroup', { title: 'Cash Summary', sel: { kinds: ['cash'] }, period: P })}><Amt p={d.cash} size={18} /></Tile>
        <Tile icon="🏦" label="Bank Balance" onPress={() => nav.push('ownerGroup', { title: 'Bank Summary', sel: { kinds: ['bank'] }, period: P })}><Amt p={d.bank} size={18} /></Tile>
      </Row>}
      {on('outstanding') && <>
      <Row style={{ marginHorizontal: -4 }}>
        <Tile icon="↙" label="Receivable" note="as the bill list has it" onPress={() => nav.push('ownerOutstanding', { kind: 'customer' })}><Amt p={d.receivable_bills} size={17} /></Tile>
        <Tile icon="↗" label="Payable" note="as the bill list has it" onPress={() => nav.push('ownerOutstanding', { kind: 'vendor' })}><Amt p={d.payable_bills} size={17} /></Tile>
      </Row>
      <Row style={{ marginHorizontal: -4 }}>
        <Tile icon="⚖" label="Net Outstanding" note={net >= 0 ? 'owed to you, less what you owe' : 'you owe more than is owed to you'} onPress={() => nav.push('ownerOutstanding', { kind: net >= 0 ? 'customer' : 'vendor' })}><Amt p={net} size={20} /></Tile>
      </Row></>}
      {on('turnover') && <Row style={{ marginHorizontal: -4 }}>
        <Tile icon="🔁" label="Sales Accounts" onPress={() => nav.push('ownerStatement', { title: 'Sales Accounts', sel: { group: 'Sales Accounts' }, period: P })}><Amt p={d.sales_accounts} size={17} /></Tile>
        <Tile icon="🛒" label="Purchase Accounts" onPress={() => nav.push('ownerStatement', { title: 'Purchase Accounts', sel: { group: 'Purchase Accounts' }, period: P })}><Amt p={d.purchase_accounts} size={17} /></Tile>
      </Row>}
      {on('stock') && <Row style={{ marginHorizontal: -4 }}>
        <Tile icon="📦" label="Opening Stock" onPress={() => nav.push('stock', {})}><Amt p={d.opening_stock} size={17} sign={false} /></Tile>
        <Tile icon="🗃" label="Closing Stock" note="at average cost" onPress={() => nav.push('stock', {})}><Amt p={d.closing_stock} size={17} sign={false} /></Tile>
      </Row>}
      {on('pl') && <Card onPress={() => nav.push('ownerPL', { period: P })} accessibilityLabel="Profit and loss" style={{ marginTop: 4 }}>
        <Row><T size={20} style={{ marginRight: 10 }}>📈</T><View style={{ flex: 1 }}><T b>Profit & Loss</T><T mute size={12}>Trading and profit & loss account for {period.label}</T></View><T mute>›</T></Row>
      </Card>}

      <Section icon="🏪" title="Trading Activity" sub="Your top customers, suppliers and parts" />
      {on('top_customers') && <Card><CardHead icon="👥" title="Top 5 Customers" onAll={all('top_customers', 'Customers')} />
        <Rank rows={d.top_customers} value={(r) => <Amt p={r.amount} size={14} />} onRow={party} /></Card>}
      {on('top_suppliers') && <Card><CardHead icon="🚚" title="Top 5 Suppliers" onAll={all('top_suppliers', 'Suppliers')} />
        <Rank rows={d.top_suppliers} value={(r) => <Amt p={r.amount} size={14} />} onRow={party} /></Card>}
      {on('sold_qty') && <Card><CardHead icon="🗂" title="Top 5 Parts (Sold · Quantity)" onAll={all('sold_qty', 'Parts sold (quantity)', 'qty')} />
        <Rank rows={d.sold_qty} value={(r) => <T b>{qty(r.qty, r.unit)}</T>} onRow={item} /></Card>}
      {on('sold_value') && <Card><CardHead icon="🏷" title="Top 5 Parts (Sold · Value)" onAll={all('sold_value', 'Parts sold (value)')} />
        <Rank rows={d.sold_value} value={(r) => <Amt p={-r.amount} size={14} />} onRow={item} /></Card>}
      {on('bought_qty') && <Card><CardHead icon="📥" title="Top 5 Parts (Bought · Quantity)" onAll={all('bought_qty', 'Parts bought (quantity)', 'qty')} />
        <Rank rows={d.bought_qty} value={(r) => <T b>{qty(r.qty, r.unit)}</T>} onRow={item} /></Card>}
      {on('bought_value') && <Card><CardHead icon="🛍" title="Top 5 Parts (Bought · Value)" onAll={all('bought_value', 'Parts bought (value)')} />
        <Rank rows={d.bought_value} value={(r) => <Amt p={r.amount} size={14} />} onRow={item} /></Card>}
      {on('orders') && <Row style={{ marginHorizontal: -4 }}>
        <Tile icon="🧾" label="Sales Orders (open)" onPress={() => nav.push('ownerOrders', {})}><Amt p={d.sales_orders} size={17} sign={false} /></Tile>
        <Tile icon="📋" label="Purchase Orders (open)" onPress={() => nav.push('ownerPOs', {})}><Amt p={d.purchase_orders} size={17} sign={false} /></Tile>
      </Row>}

      <Section icon="🔔" title="Outstanding Alerts" sub="Who owes you, whom you owe, and what is overdue" />
      {on('os_customers') && <Card><CardHead icon="↙" title="Top 5 Customers (Receivable)" onAll={() => nav.push('ownerOutstanding', { kind: 'customer' })} />
        <Rank rows={d.os_customers} value={(r) => <Amt p={r.amount} size={14} />} onRow={party} empty="Nobody owes you." /></Card>}
      {on('os_suppliers') && <Card><CardHead icon="↗" title="Top 5 Suppliers (Payable)" onAll={() => nav.push('ownerOutstanding', { kind: 'vendor' })} />
        <Rank rows={d.os_suppliers} value={(r) => <Amt p={r.amount} size={14} />} onRow={party} empty="You owe nobody." /></Card>}
      {on('overdue_customers') && <Card style={{ borderColor: c.alert, borderWidth: 1 }}><CardHead icon="⚠" title="Top 3 Overdue · Customers" onAll={() => nav.push('ownerOutstanding', { kind: 'customer', filter: 'overdue' })} />
        <Rank rows={d.overdue_customers} value={(r) => <Amt p={r.amount} size={14} color={c.alert} />} onRow={party} empty="Nothing overdue." /></Card>}
      {on('overdue_suppliers') && <Card style={{ borderColor: c.alert, borderWidth: 1 }}><CardHead icon="⚠" title="Top 3 Overdue · Suppliers" onAll={() => nav.push('ownerOutstanding', { kind: 'vendor', filter: 'overdue' })} />
        <Rank rows={d.overdue_suppliers} value={(r) => <Amt p={r.amount} size={14} color={c.alert} />} onRow={party} empty="Nothing overdue." /></Card>}

      <Section icon="🏬" title="Inventory Health" sub="Stock that is not moving, and where the money goes" />
      {on('non_moving') && <Card><CardHead icon="⏸" title="Top 5 Non-Moving Parts" sub="in stock, not sold in this period" onAll={all('non_moving', 'Non-moving parts', 'qty')} />
        <Rank rows={d.non_moving} value={(r) => <T b>{qty(r.qty, r.unit)}</T>} onRow={item} empty="Everything in stock sold something." /></Card>}
      {on('slow_moving') && <Card><CardHead icon="🐢" title="Top 5 Slow-Moving Parts" sub="sold least for what is held" onAll={all('slow_moving', 'Slow-moving parts', 'qty')} />
        <Rank rows={d.slow_moving} value={(r) => <View style={{ alignItems: 'flex-end' }}><T b>{qty(r.qty, r.unit)}</T><T mute size={11}>sold {qty(r.sold)}</T></View>} onRow={item} /></Card>}
      {on('cc_expense') && <Card><CardHead icon="💸" title="Top 5 Cost Centres (Expenses)" onAll={all('cc_expense', 'Cost centres · expenses')} />
        <Rank rows={d.cc_expense} value={(r) => <Amt p={r.amount} size={14} />} onRow={(r) => nav.push('ownerStatement', { title: r.name, sub: 'Cost centre', sel: { cost_centre: r.name }, period: P })} empty="No cost centres on expenses in this period." /></Card>}
      {on('cc_income') && <Card><CardHead icon="🐷" title="Top 5 Cost Centres (Income)" onAll={all('cc_income', 'Cost centres · income')} />
        <Rank rows={d.cc_income} value={(r) => <Amt p={r.amount} size={14} />} onRow={(r) => nav.push('ownerStatement', { title: r.name, sub: 'Cost centre', sel: { cost_centre: r.name }, period: P })} empty="No cost centres on income in this period." /></Card>}
      <T mute size={12} style={{ marginTop: 12, textAlign: 'center' }}>{d.at ? 'Figures as of ' + new Date(d.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) + ' · pull down to refresh' : ''}</T>
    </Loading>
  </ScrollView>
}
