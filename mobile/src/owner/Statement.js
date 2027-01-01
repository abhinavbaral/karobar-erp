// Statements: a ledger, a group (Sales Accounts), cash and bank together, a cost centre; a voucher in full; cash flow by month.
import { useEffect, useMemo, useState } from 'react'
import { View, FlatList, Pressable, ScrollView } from 'react-native'
import { BS_MONTHS, fromBS, bsLong } from '../../../shared/lib/bs.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Row, Badge, Empty, useTheme, s as S } from '../ui.js'
import { useRpc, rpc, Loading, SkelRows, Amt, inr, drcr, qty, bsDay, BASE_LABEL, periodOf, PeriodPick, shareText } from './common.js'
import { Bars, monthsOf } from './Home.js'

const PAGE = 100
const monthPeriod = (x) => {
  const from = fromBS(x.y, x.m, 1), nextM = x.m === 12 ? { y: x.y + 1, m: 1 } : { y: x.y, m: x.m + 1 }
  const to = new Date(new Date(fromBS(nextM.y, nextM.m, 1) + 'T00:00:00').getTime() - 86400000)
  const iso = `${to.getFullYear()}-${String(to.getMonth() + 1).padStart(2, '0')}-${String(to.getDate()).padStart(2, '0')}`
  return { kind: 'custom', from, to: iso, label: `${BS_MONTHS[x.m - 1]} ${x.y}` }
}

/** sel: { ledgers | group | kinds | cost_centre } */
export function OwnerStatement({ title, sub, sel, period: p0 }) {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => p0 || periodOf('year'))
  const [more, setMore] = useState([]), [busy, setBusy] = useState(false)
  const q = useRpc('ledger_statement', { p: { ...sel, from: period.from, to: period.to, limit: PAGE } }, [])
  const d = q.data
  const rows = useMemo(() => [...(d?.rows || []), ...more], [d, more])
  const loadMore = async () => {
    if (busy || !d || rows.length >= d.count) return
    setBusy(true)
    try { const r = await rpc('ledger_statement', { p: { ...sel, from: period.from, to: period.to, limit: PAGE, offset: rows.length } }); setMore((m) => [...m, ...r.rows]) } catch { /* shown on the next try */ }
    setBusy(false)
  }
  const share = (withItems) => {
    if (!d) return
    const lines = rows.map((r) => `${bsLong(r.date)}  ${BASE_LABEL[r.base] || r.base} ${r.ref || r.no}  ${r.particulars}  ${inr(r.amount)} ${drcr(r.amount)}`)
    shareText(`${title}${sub ? ' · ' + sub : ''}\n${bsLong(period.from)} to ${bsLong(period.to)}\nOpening: ${inr(d.opening)} ${drcr(d.opening)}\n\n${lines.join('\n')}\n\nDebit ${inr(d.debit)} · Credit ${inr(d.credit)}\nClosing: ${inr(d.closing)} ${drcr(d.closing)}`)
  }
  return <View style={{ flex: 1 }}>
    <View style={{ padding: 16, paddingBottom: 8 }}>
      <View style={S.between}>
        <View style={{ flex: 1 }}><T b size={20} numberOfLines={2}>{title}</T>{sub ? <T mute size={13}>{sub}</T> : null}</View>
        <Btn small title="⇪ Share" onPress={() => share(false)} disabled={!d} />
      </View>
      <PeriodPick value={period} onChange={(p) => { setMore([]); setPeriod(p) }} style={{ marginTop: 10 }} />
      {d && <View style={[S.between, { marginTop: 10 }]}>
        <View><T mute size={12}>Closing balance</T><Amt p={d.closing} size={20} /></View>
        <View style={{ alignItems: 'flex-end' }}><T mute size={12}>{bsLong(d.from)} → {bsLong(d.to)}</T><T b size={13}>{d.count} entries</T></View>
      </View>}
    </View>
    <Loading st={q}>
      <Row style={{ backgroundColor: '#1f2030', paddingHorizontal: 16, paddingVertical: 10 }}><T color="#fff" b size={12} style={{ width: 28 }}>#</T><T color="#fff" b size={12} style={{ flex: 1 }}>Particulars</T><T color="#fff" b size={12}>Amount</T></Row>
      <FlatList data={rows} keyExtractor={(r) => r.id} onEndReached={loadMore} onEndReachedThreshold={0.4}
        ListEmptyComponent={<Empty text="No entries in this period." />}
        renderItem={({ item: r, index }) => <Pressable onPress={() => nav.push('ownerVoucher', { id: r.id })} accessibilityRole="button"
          style={{ flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 12, borderBottomColor: c.line, borderBottomWidth: 1, backgroundColor: c.card }}>
          <T mute size={12} style={{ width: 28 }}>{index + 1}</T>
          <View style={{ flex: 1, marginRight: 8 }}>
            <T b numberOfLines={2}>{r.particulars || '—'}</T>
            <Row style={{ marginTop: 4, flexWrap: 'wrap' }}><Badge tone={r.base === 'receipt' || r.base === 'sales' ? 'ok' : r.base === 'payment' || r.base === 'purchase' ? 'alert' : 'mute'} text={BASE_LABEL[r.base] || r.base} /><T mute size={12}>  No. {r.ref || r.no} · {bsDay(r.date)}</T></Row>
          </View>
          <View style={{ alignItems: 'flex-end' }}><Amt p={r.amount} size={14} /><T mute size={12}>›</T></View>
        </Pressable>}
        ListFooterComponent={d ? <View style={{ padding: 16, backgroundColor: c.chip }}>
          {busy ? <T mute style={{ textAlign: 'center', marginBottom: 8 }}>Loading more…</T> : rows.length < d.count ? <Btn small title={`Show more (${d.count - rows.length} left)`} onPress={loadMore} style={{ alignSelf: 'center', marginBottom: 10 }} /> : null}
          <View style={S.between}><T mute>Opening balance</T><Amt p={d.opening} size={14} /></View>
          <View style={[S.between, { marginTop: 8 }]}><View><T mute size={12}>Debit</T><T b>{inr(d.debit)}</T></View><View style={{ alignItems: 'flex-end' }}><T mute size={12} color={c.alert}>Credit</T><T b>{inr(d.credit)}</T></View></View>
          <View style={[S.between, { marginTop: 8 }]}><T b>Closing balance</T><Amt p={d.closing} size={15} /></View>
        </View> : null} />
    </Loading>
  </View>
}

/** a group's ledgers with their balances (Cash Summary, Bank Summary); one tap opens a ledger's statement */
export function OwnerGroup({ title, sel, period }) {
  const { c } = useTheme(), nav = useNav()
  const q = useRpc('ledger_balances_of', { p: { ...sel } }, [])
  const d = q.data
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={22}>{title}</T>
    <Loading st={q}>
      {d && <>
        <Card style={{ marginTop: 12, borderTopColor: '#e9b308', borderTopWidth: 3 }}>
          <T mute size={12}>{title.toUpperCase()} — NET</T>
          <Amt p={d.net} size={28} />
          <Row style={{ marginTop: 10 }}><View style={{ flex: 1 }}><T mute size={12}>Total Dr</T><T b>NPR {inr(d.dr)}</T></View><View style={{ flex: 1 }}><T mute size={12}>Total Cr</T><T b color={c.alert}>NPR {inr(d.cr)}</T></View></Row>
        </Card>
        <Card>
          <View style={[S.between, { marginBottom: 6 }]}><T b>{d.ledgers[0]?.group || 'Ledgers'}</T><T mute size={12}>{d.ledgers.length} ledgers</T></View>
          <Pressable onPress={() => nav.push('ownerStatement', { title, sub: 'all ledgers together', sel, period })} style={{ paddingVertical: 10 }} accessibilityRole="button"><T color={c.red} b>All of them, one statement ›</T></Pressable>
          {d.ledgers.map((l) => <Pressable key={l.id} onPress={() => nav.push('ownerStatement', { title: l.name, sub: l.group, sel: { ledgers: [l.id] }, period })} accessibilityRole="button"
            style={[S.between, { paddingVertical: 12, borderTopColor: c.line, borderTopWidth: 1 }]}>
            <T style={{ flex: 1, marginRight: 8 }}>{l.name}</T><Amt p={l.balance} size={14} /><T mute> ›</T>
          </Pressable>)}
        </Card>
      </>}
    </Loading>
  </ScrollView>
}

const HERO = { sales: '#b3262d', credit_note: '#b3262d', order: '#b3262d', quotation: '#b3262d', receipt: '#1f2030', payment: '#1f2030', contra: '#1f2030',
  purchase: '#2c3a52', debit_note: '#2c3a52', journal: '#5a4327' }
const KIND = { new: 'New Ref', agst: 'Agst Ref', adv: 'Advance', on_account: 'On Account' }
const bal = (p) => `NPR ${inr(p)} ${Number(p) < 0 ? 'Cr' : 'Dr'}`

/** one voucher the way it reads in Tally: the party, goods, By / To with balances, bills with their dates and days */
export function OwnerVoucher({ id }) {
  const { c } = useTheme()
  const q = useRpc('voucher_detail', { vid: id }, [])
  const v = q.data
  const name = v ? (BASE_LABEL[v.base] || { order: 'Sales Order', quotation: 'Quotation' }[v.base] || v.base) : ''
  const share = () => {
    if (!v) return
    const lines = [`${name} ${v.ref || v.no}`, `${party?.ledger || v.party || ''}`, `${bsDay(v.date)} (${v.date})`, '']
    v.items.forEach((m, i) => lines.push(`${i + 1}. ${m.item}  ${qty(m.qty, m.unit)} @ ${inr(m.rate)} = ${inr(Math.abs(m.amount))}`))
    if (v.items.length) lines.push('')
    v.entries.forEach((e) => lines.push(`${e.amount > 0 ? 'Dr' : 'Cr'} ${e.ledger}  ${inr(e.amount)}`))
    lines.push('', `Total: NPR ${inr(v.total)}`)
    if (v.narration) lines.push('', v.narration)
    shareText(lines.join('\n'))
  }
  const cashy = (e) => ['cash', 'bank'].includes(e.kind)
  // a receipt or payment: the party is whoever paid or was paid, not the cash or bank it went through
  const party = v && (['receipt', 'payment'].includes(v.base) ? v.entries.find((e) => !cashy(e)) : v.entries.find((e) => e.role === 'party'))
  const book = v && ['sales', 'purchase', 'credit_note', 'debit_note'].includes(v.base) ? v.entries.find((e) => e.role !== 'party' && !/vat|round|discount/i.test(e.ledger)) : null
  const money = v && ['receipt', 'payment'].includes(v.base) ? v.entries.find(cashy) : null
  const billsOf = (ledger) => v.bills.filter((b) => b.ledger === ledger)
  const Head = ({ children }) => <T b size={17} style={{ marginTop: 18, marginBottom: 8 }}>{children}</T>
  return <ScrollView contentContainerStyle={S.page}>
    <Loading st={q} skeleton={<View><View style={{ height: 190, borderRadius: 18, backgroundColor: c.chip }} /><SkelRows n={4} /></View>}>{v && <>
      <Row style={{ justifyContent: 'flex-end', marginBottom: 6 }}><Pressable onPress={share} accessibilityRole="button" accessibilityLabel="Share" hitSlop={10}><T b color={c.red}>⇪ Share</T></Pressable></Row>
      <View style={{ backgroundColor: HERO[v.base] || '#1f2030', borderRadius: 18, padding: 20 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 }}><T b size={12} color="#fff" style={{ letterSpacing: 1.5 }}>{name.toUpperCase()}</T></View>
          <T color="#e8e8ee" size={14}>{v.ref || v.no}</T>
        </Row>
        <T b size={21} color="#fff" style={{ marginTop: 14 }}>{party?.ledger || v.party || v.entries[0]?.ledger || ''}</T>
        <T color="#f1f1f5" size={14} style={{ marginTop: 4 }}>🗓 {bsDay(v.date)}   <T color="#c9cad6" size={13}>{v.date}</T></T>
        <T b size={32} color="#fff" style={{ marginTop: 16 }}>NPR {inr(v.total)}</T>
        <T color="#e3e3ea" size={13}>Total amount{v.status ? ' · ' + v.status : ''}{v.cancelled ? ' · cancelled' : ''}</T>
      </View>

      {(party || book) && <><Head>Party</Head><Card>
        {party && <><T mute size={13}>Party A/c name</T><T b size={16}>{party.ledger}</T><T b size={13} style={{ marginTop: 2 }}>Current balance: {bal(party.balance)}</T></>}
        {book && <View style={{ marginTop: party ? 12 : 0 }}><T mute size={13}>{v.base === 'sales' || v.base === 'credit_note' ? 'Sales ledger' : 'Purchase ledger'}</T><T b size={16}>{book.ledger}</T>
          <T b size={13} color={Number(book.balance) < 0 ? c.alert : c.text}>Current balance: {bal(book.balance)}</T></View>}
      </Card></>}
      {!party && v.doc && v.party ? <><Head>Party</Head><Card><T b size={16}>{v.party}</T><T b size={13}>Current balance: {bal(v.party_balance)}</T></Card></> : null}
      {money && <><Head>Account</Head><Card><T b size={16}>{money.ledger}</T><T b size={13} color={Number(money.balance) < 0 ? c.alert : c.text}>Current balance: {bal(money.balance)}</T></Card></>}

      {v.items.length > 0 && <><Head>Items</Head><Card style={{ paddingBottom: 0, overflow: 'hidden' }}>
        {v.items.map((m, i) => <View key={i} style={{ flexDirection: 'row', paddingVertical: 10, borderTopColor: c.line, borderTopWidth: i ? 1 : 0 }}>
          <T mute style={{ width: 22 }}>{i + 1}</T>
          <View style={{ flex: 1 }}><T b>{m.item}</T>
            <View style={S.between}><T mute size={13} style={{ flex: 1 }}>{qty(m.qty, (m.unit || '').toUpperCase())}  @  NPR {inr(m.rate)}/{(m.unit || '').toUpperCase()}{Number(m.disc) ? `   −${m.disc}%` : ''}{m.godown ? ` · ${m.godown}` : ''}</T>
              <T b>NPR {inr(Math.abs(m.amount))}</T></View></View>
        </View>)}
        <View style={[S.between, { backgroundColor: c.chip, marginHorizontal: -16, paddingHorizontal: 16, paddingVertical: 12 }]}>
          <T b>{qty(v.items.reduce((s2, m) => s2 + Math.abs(m.qty), 0), (v.items[0].unit || '').toUpperCase())}</T><T b>NPR {inr(v.items.reduce((s2, m) => s2 + Math.abs(m.amount), 0))}</T></View>
      </Card></>}

      {v.entries.length > 0 && <><Head>Particulars</Head><Card>
        {v.entries.map((e, i) => <View key={i} style={{ paddingVertical: 10, borderTopColor: c.line, borderTopWidth: i ? 1 : 0 }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <T mute b style={{ width: 28 }}>{e.amount > 0 ? 'By' : 'To'}</T>
            <View style={{ flex: 1, marginRight: 8 }}><T>{e.ledger}</T><T mute size={12}>Cur Bal: {bal(e.balance)}</T>{e.cost_centre ? <T mute size={12}>Cost centre: {e.cost_centre}</T> : null}</View>
            <T b size={12} color={e.amount > 0 ? c.ok : c.alert} style={{ marginRight: 6, marginTop: 2 }}>{e.amount > 0 ? 'Dr' : 'Cr'}</T><T b>{inr(e.amount)}</T>
          </Row>
          {billsOf(e.ledger).length > 0 && <View style={{ marginLeft: 28, marginTop: 8 }}>
            <T mute b size={11} style={{ letterSpacing: 1.5, marginBottom: 4 }}>BILL-WISE DETAILS</T>
            {billsOf(e.ledger).map((b, j) => <View key={j} style={[S.between, { paddingVertical: 4 }]}>
              <View style={{ flex: 1 }}><T b size={13}>{KIND[b.kind] || b.kind}  {b.bill}</T>{b.bill_date ? <T mute size={12}>( {bsDay(b.bill_date)} )</T> : null}</View>
              {b.days != null && b.kind === 'agst' ? <T mute size={13} style={{ marginRight: 10 }}>{b.days} Days</T> : null}
              <T b size={13} color={b.amount < 0 ? c.alert : c.text}>NPR {inr(b.amount)} {b.amount < 0 ? 'Cr' : 'Dr'}</T>
            </View>)}
          </View>}
        </View>)}
      </Card>
      <View style={[S.between, { backgroundColor: c.chip, borderRadius: 14, padding: 16 }]}><T b size={16}>Total</T><T b size={16}>NPR {inr(v.total)}</T></View></>}

      {v.narration ? <><Head>Narration</Head><Card><T>{v.narration}</T></Card></> : null}
      <T mute size={12} style={{ marginTop: 14, textAlign: 'center' }}>{v.source === 'books' ? 'Typed in the books' : v.source === 'phone' ? 'Made on the phone' : 'Made on the website'} · No. {v.no}</T>
    </>}</Loading>
  </ScrollView>
}

/** money in and out of cash and bank, month by month; a month opens its entries */
export function OwnerCashflow({ period: p0, month }) {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => p0 || periodOf('year'))
  const q = useRpc('owner_dashboard', { d_from: period.from, d_to: period.to, lim: 1 }, [])
  const months = useMemo(() => monthsOf(q.data?.cashflow, period), [q.data, period.from, period.to])
  const open = (x) => nav.push('ownerStatement', { title: 'Cash & Bank', sub: `${BS_MONTHS[x.m - 1]} ${x.y}`, sel: { kinds: ['cash', 'bank'] }, period: monthPeriod(x) })
  useEffect(() => { if (month) open(month) }, []) // a month tapped on the home screen: its entries straight away
  const tin = months.reduce((s, x) => s + x.in, 0), tout = months.reduce((s, x) => s + x.out, 0)
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={22}>Cash Flow</T>
    <T mute>Money into and out of cash and bank (transfers between them left out)</T>
    <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
    <Loading st={q}>
      <Card style={{ marginTop: 12 }}>
        <T mute size={12}>{tin - tout >= 0 ? 'NET IN' : 'NET OUT'}</T>
        <Amt p={tin - tout} size={26} sign={false} />
        <Row style={{ marginTop: 8 }}><View style={{ flex: 1 }}><T mute size={12} color={c.ok}>Money in</T><T b>NPR {inr(tin)}</T></View><View style={{ flex: 1 }}><T mute size={12} color={c.alert}>Money out</T><T b>NPR {inr(tout)}</T></View></Row>
        <View style={{ marginTop: 14 }}><Bars months={months} onMonth={open} height={140} /></View>
      </Card>
      <Card>
        <Row style={{ paddingBottom: 6 }}><T mute size={12} style={{ flex: 1 }}>Month</T><T mute size={12} style={{ width: 96, textAlign: 'right' }}>In</T><T mute size={12} style={{ width: 96, textAlign: 'right' }}>Out</T></Row>
        {months.map((x) => <Pressable key={x.y + '-' + x.m} onPress={() => open(x)} accessibilityRole="button" style={{ flexDirection: 'row', paddingVertical: 11, borderTopColor: c.line, borderTopWidth: 1 }}>
          <T style={{ flex: 1 }}>{BS_MONTHS[x.m - 1]} {x.y}</T>
          <T style={{ width: 96, textAlign: 'right' }} color={c.ok}>{inr(x.in, 0)}</T>
          <T style={{ width: 96, textAlign: 'right' }} color={c.alert}>{inr(x.out, 0)}</T><T mute> ›</T>
        </Pressable>)}
      </Card>
      <Btn title="Cash & bank statement for the whole period" onPress={() => nav.push('ownerStatement', { title: 'Cash & Bank', sel: { kinds: ['cash', 'bank'] }, period })} />
    </Loading>
  </ScrollView>
}
