// Outstanding: who owes you and whom you owe, bill by bill; ageing; reminders on WhatsApp; one party in full.
import { useMemo, useState } from 'react'
import { View, Pressable, FlatList, ScrollView, Linking } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { bsLong } from '../../../shared/lib/bs.js'
import { todayISO, daysBetween } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Chip, Row, Input, Badge, Empty, useTheme, s as S } from '../ui.js'
import { useRpc, Loading, Amt, inr, drcr, waPhone, shareText } from './common.js'

const BUCKETS = [['Not due', -Infinity, 0], ['1-30 days', 1, 30], ['31-60 days', 31, 60], ['61-90 days', 61, 90], ['91-120 days', 91, 120], ['120+ days', 121, Infinity]]
const COLORS = ['#22a35a', '#e6b000', '#f08c00', '#e8590c', '#d9480f', '#b42318']

/** the outstanding figures, worked out on the phone from the bills */
export function summarise(data, kind, by = 'due') {
  const t = todayISO(), sg = kind === 'vendor' ? -1 : 1
  const parties = (data?.parties || []).map((p) => {
    const bills = (p.bills || []).map((b) => {
      const ref = by === 'bill' ? b.date : (b.due || b.date)
      const late = ref ? daysBetween(ref, t) : 0
      return { ...b, late: Math.max(0, late), lateRaw: late }
    })
    const pending = bills.reduce((s, b) => s + Number(b.pending || 0), 0)
    const overdue = bills.filter((b) => b.lateRaw > 0 && Number(b.pending) * sg > 0).reduce((s, b) => s + Number(b.pending), 0)
    const oldest = bills.filter((b) => Number(b.pending) * sg > 0).reduce((m, b) => Math.max(m, b.late), 0)
    return { ...p, bills, pending, overdue, oldest }
  }).filter((p) => p.pending * sg > 0)
  const total = parties.reduce((s, p) => s + p.pending, 0)
  const overdue = parties.reduce((s, p) => s + p.overdue, 0)
  const buckets = BUCKETS.map(([label, lo, hi], i) => {
    const amt = parties.flatMap((p) => p.bills).filter((b) => Number(b.pending) * sg > 0 && (lo === -Infinity ? b.lateRaw <= 0 : b.lateRaw >= lo && b.lateRaw <= hi)).reduce((s, b) => s + Number(b.pending), 0)
    return { label, amt, color: COLORS[i] }
  })
  return { parties, total, overdue, notDue: total - overdue, buckets }
}

const reminderText = (st, p) => `Namaste ${p.name},\nYour account with ${st.company?.name || 'us'} shows NPR ${inr(p.pending)} due` +
  (p.overdue ? `, of which NPR ${inr(p.overdue)} is overdue (oldest bill ${p.oldest} days).` : '.') + `\nKindly arrange the payment at the earliest. Thank you.`
export const remind = (st, p) => {
  const ph = waPhone(p.phone)
  const text = reminderText(st, p)
  if (ph) Linking.openURL('https://wa.me/' + ph + '?text=' + encodeURIComponent(text)).catch(() => shareText(text))
  else shareText(text)
}

export function OwnerOutstanding({ kind: k0 = 'customer', filter: f0, focus }) {
  const { c } = useTheme(), nav = useNav(), { state: st } = useStore()
  const [kind, setKind] = useState(k0)
  const [by, setBy] = useState('due'), [view, setView] = useState(focus === 'attention' ? 'parties' : 'parties')
  const [q, setQ] = useState(''), [filter, setFilter] = useState(f0 === 'overdue' ? '60' : 'all'), [sort, setSort] = useState('amount')
  const r = useRpc('outstanding', { p: { kind } }, [])
  const S2 = useMemo(() => summarise(r.data, kind, by), [r.data, kind, by])
  const sg = kind === 'vendor' ? -1 : 1
  const list = S2.parties.filter((p) => (!q || p.name.toLowerCase().includes(q.toLowerCase())) && (filter === 'all' || (filter === '60' ? p.oldest > 60 : p.estimated)))
    .sort((a, b) => sort === 'days' ? b.oldest - a.oldest : sort === 'name' ? a.name.localeCompare(b.name) : (b.pending - a.pending) * sg)
  const attention = S2.parties.filter((p) => p.overdue * sg > 0).sort((a, b) => (b.overdue - a.overdue) * sg).slice(0, 3)
  const groups = useMemo(() => {
    const m = new Map()
    for (const p of S2.parties) { const g = m.get(p.group || '—') || { name: p.group || '—', amount: 0, n: 0, oldest: 0, est: false }; g.amount += p.pending; g.n++; g.oldest = Math.max(g.oldest, p.oldest); g.est ||= p.estimated; m.set(g.name, g) }
    return [...m.values()].sort((a, b) => (b.amount - a.amount) * sg)
  }, [S2])
  const bills = useMemo(() => S2.parties.flatMap((p) => p.bills.filter((b) => Number(b.pending) * sg > 0).map((b) => ({ ...b, party: p.name, pid: p.id }))).sort((a, b) => String(a.date).localeCompare(String(b.date))), [S2])

  const header = <View>
    <Row style={{ marginBottom: 10 }}>
      {[['customer', 'Receivable'], ['vendor', 'Payable']].map(([k, l]) => <Pressable key={k} onPress={() => setKind(k)} accessibilityRole="tab" accessibilityState={{ selected: kind === k }}
        style={{ flex: 1, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 3, borderBottomColor: kind === k ? c.red : 'transparent' }}><T b color={kind === k ? c.red : c.mute}>{l}</T></Pressable>)}
    </Row>
    <View style={{ backgroundColor: '#1f2030', borderRadius: 16, padding: 16 }}>
      <T color="#c9cad6">Total {kind === 'vendor' ? 'payable' : 'receivable'}</T>
      <T b color="#fff" size={30}>NPR {inr(S2.total)}</T>
      <Row style={{ marginTop: 10 }}>
        <View style={{ flex: 1, backgroundColor: '#2b2d40', borderRadius: 10, padding: 10, marginRight: 6 }}><T color="#c9cad6" size={12}>Overdue</T><T b color="#fff">NPR {inr(S2.overdue)}</T></View>
        <View style={{ flex: 1, backgroundColor: '#2b2d40', borderRadius: 10, padding: 10, marginLeft: 6 }}><T color="#c9cad6" size={12}>Not due yet</T><T b color="#fff">NPR {inr(S2.notDue)}</T></View>
      </Row>
      <Row style={{ marginTop: 12, backgroundColor: '#2b2d40', borderRadius: 10, padding: 4 }}>
        {[['due', 'By Due Date'], ['bill', 'By Bill Date']].map(([k, l]) => <Pressable key={k} onPress={() => setBy(k)} style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 8, backgroundColor: by === k ? '#fff' : 'transparent' }}><T b size={13} color={by === k ? '#101828' : '#c9cad6'}>{l}</T></Pressable>)}
      </Row>
      <Row style={{ marginTop: 12, height: 10, borderRadius: 5, overflow: 'hidden' }}>
        {S2.buckets.map((b) => <View key={b.label} style={{ flex: S2.total ? Math.max(0, (b.amt * sg) / Math.abs(S2.total)) : 0, height: 10, backgroundColor: b.color }} />)}
      </Row>
      <View style={[S.wrap, { marginTop: 8 }]}>
        {S2.buckets.map((b) => <T key={b.label} size={11} color="#e4e5ee" style={{ width: '50%', marginTop: 3 }}><T color={b.color}>● </T>{b.label} {inr(b.amt, 0)} {S2.total ? Math.round((b.amt / S2.total) * 100) + '%' : ''}</T>)}
      </View>
      {Number(r.data?.on_account) ? <T size={12} color="#c9cad6" style={{ marginTop: 10 }}>NPR {inr(r.data.on_account)} is "On Account", paid with no bill. Ask your accountant to match it to bills.</T> : null}
      {S2.parties.some((p) => p.estimated) ? <T size={12} color="#c9cad6" style={{ marginTop: 6 }}>Parties with bill-by-bill off have estimated bills: payments are taken to clear the oldest first.</T> : null}
    </View>
    {attention.length > 0 && <>
      <View style={[S.between, { marginTop: 16, marginBottom: 6 }]}><T mute b size={12}>NEEDS ATTENTION</T><T mute size={12}>big and old</T></View>
      <Card>{attention.map((p, i) => <View key={p.id} style={[S.between, { paddingVertical: 10, borderTopColor: c.line, borderTopWidth: i ? 1 : 0 }]}>
        <Pressable style={{ flex: 1, marginRight: 8 }} onPress={() => nav.push('ownerParty', { id: p.id, name: p.name })}><T b numberOfLines={1}>{p.name}</T><T mute size={12}>NPR {inr(p.overdue)} · {p.oldest} days overdue</T></Pressable>
        <Btn small kind="primary" title="Remind" onPress={() => remind(st, p)} />
      </View>)}</Card>
      {kind === 'customer' && <Btn kind="primary" title={`Send reminders (${S2.parties.filter((p) => p.overdue > 0).length})`} onPress={() => nav.push('ownerReminders', { parties: S2.parties.filter((p) => p.overdue > 0).sort((a, b) => b.overdue - a.overdue) })} />}
    </>}
    <Row style={{ marginTop: 14, backgroundColor: c.chip, borderRadius: 10, padding: 4 }}>
      {[['parties', 'Parties'], ['groups', 'Groups'], ['bills', 'Bills']].map(([k, l]) => <Pressable key={k} onPress={() => setView(k)} style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 8, backgroundColor: view === k ? c.card : 'transparent' }}><T b={view === k}>{l}</T></Pressable>)}
    </Row>
    {view === 'parties' && <>
      <Input value={q} onChangeText={setQ} placeholder={kind === 'vendor' ? 'Search a supplier' : 'Search a customer'} style={{ marginTop: 10 }} accessibilityLabel="Search" />
      <View style={[S.wrap, { marginTop: 8 }]}>
        {[['all', 'All'], ['60', '60+ days'], ['est', 'Estimated']].map(([k, l]) => <Chip key={k} text={l} on={filter === k} onPress={() => setFilter(k)} />)}
        <Chip text={'Sort: ' + { amount: 'Amount', days: 'Oldest', name: 'Name' }[sort]} on={false} onPress={() => setSort(sort === 'amount' ? 'days' : sort === 'days' ? 'name' : 'amount')} />
      </View>
    </>}
  </View>

  const data = view === 'parties' ? list : view === 'groups' ? groups : bills
  return <Loading st={r}>
    <FlatList contentContainerStyle={S.page} data={data} keyExtractor={(x, i) => (x.id || x.name || '') + i} ListHeaderComponent={header} ListEmptyComponent={<Empty text="Nothing outstanding." />}
      renderItem={({ item: x }) => view === 'parties'
        ? <Card onPress={() => nav.push('ownerParty', { id: x.id, name: x.name })} accessibilityLabel={x.name}>
            <View style={S.between}><T b style={{ flex: 1, marginRight: 8 }}>{x.name}</T><T b>NPR {inr(x.pending)}</T></View>
            <Row style={{ marginTop: 6, flexWrap: 'wrap' }}>
              {x.oldest > 0 && <Badge tone="alert" text={`${x.oldest} days late`} />}
              {x.estimated && <Badge text="Estimated" />}
              {x.group ? <T mute size={12}>  {x.group}</T> : null}
            </Row>
          </Card>
        : view === 'groups'
          ? <Card><View style={S.between}><T b style={{ flex: 1 }}>{x.name}</T><T b>NPR {inr(x.amount)}</T></View>
              <Row style={{ marginTop: 6 }}><Badge text={`${x.n} parties`} /><Badge text={`Oldest ${x.oldest} days`} />{x.est && <Badge tone="warn" text="Some estimated" />}</Row></Card>
          : <Pressable onPress={() => nav.push('ownerParty', { id: x.pid, name: x.party })} style={{ flexDirection: 'row', paddingVertical: 10, borderBottomColor: c.line, borderBottomWidth: 1 }}>
              <T size={12} style={{ width: 92 }}>{bsLong(x.date)}</T><T size={12} style={{ width: 64 }}>{x.bill || '—'}</T><T size={12} style={{ flex: 1 }} numberOfLines={2}>{x.party}</T><T size={12} b>{inr(x.pending)}</T>
            </Pressable>}
      ListFooterComponent={view === 'bills' ? <View style={[S.between, { paddingVertical: 12 }]}><T b>Total ({bills.length} bills)</T><T b>NPR {inr(S2.total)}</T></View> : null} />
  </Loading>
}

/** every overdue party, one tap each to send the reminder */
export function OwnerReminders({ parties }) {
  const { state: st } = useStore(), { c } = useTheme()
  const [sent, setSent] = useState({})
  return <FlatList contentContainerStyle={S.page} data={parties} keyExtractor={(p) => p.id}
    ListHeaderComponent={<><T b size={22}>Send reminders</T><T mute style={{ marginBottom: 10 }}>Each opens WhatsApp with the message ready; come back here for the next.</T></>}
    renderItem={({ item: p }) => <Card><View style={S.between}>
      <View style={{ flex: 1, marginRight: 8 }}><T b>{p.name}</T><T mute size={12}>NPR {inr(p.overdue)} overdue · {p.oldest} days{waPhone(p.phone) ? '' : ' · no phone: shares instead'}</T></View>
      <Btn small kind={sent[p.id] ? 'plain' : 'primary'} title={sent[p.id] ? 'Sent ✓' : 'Remind'} onPress={() => { remind(st, p); setSent((x) => ({ ...x, [p.id]: true })) }} />
    </View></Card>} />
}

/** one party: balance, overdue, how they pay, the open bills */
export function OwnerParty({ id, name }) {
  const { c } = useTheme(), nav = useNav(), { state: st } = useStore()
  const card = useRpc('party_card', { lid: id }, [])
  const kind = card.data?.kind === 'vendor' ? 'vendor' : 'customer'
  const os = useRpc('outstanding', { p: { kind } }, [kind])
  const p = useMemo(() => summarise(os.data, kind).parties.find((x) => x.id === id), [os.data, id, kind])
  const d = card.data
  const sg = kind === 'vendor' ? -1 : 1
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={22}>{name}</T>
    <Loading st={card}>{d && <>
      <View style={{ backgroundColor: '#1f2030', borderRadius: 16, padding: 16, marginTop: 10 }}>
        <T color="#c9cad6">{p?.group || (kind === 'vendor' ? 'Supplier' : 'Customer')}</T>
        <T color="#c9cad6">{kind === 'vendor' ? 'You owe' : 'Owes you'}</T>
        <T b color="#fff" size={28}>NPR {inr(p?.pending || 0)}</T>
        {p?.overdue ? <T color="#ff8a80" size={13}>NPR {inr(p.overdue)} overdue · oldest {p.oldest} days late</T> : <T color="#9be7b4" size={13}>Nothing overdue</T>}
        <Row style={{ marginTop: 12 }}>
          <View style={{ flex: 1, backgroundColor: '#2b2d40', borderRadius: 10, padding: 10, marginRight: 6 }}><T color="#c9cad6" size={12}>Credit days</T><T b color="#fff">{d.credit_days ? d.credit_days + ' days' : '—'}</T></View>
          <View style={{ flex: 1, backgroundColor: '#2b2d40', borderRadius: 10, padding: 10, marginLeft: 6 }}><T color="#c9cad6" size={12}>Last paid</T><T b color="#fff">{d.last_paid ? 'NPR ' + inr(d.last_paid.amount) : '—'}</T>{d.last_paid ? <T color="#c9cad6" size={11}>{bsLong(d.last_paid.date)} · {daysBetween(d.last_paid.date, todayISO())} days ago</T> : null}</View>
        </Row>
        <Row style={{ marginTop: 8 }}>
          <View style={{ flex: 1, backgroundColor: '#2b2d40', borderRadius: 10, padding: 10, marginRight: 6 }}><T color="#c9cad6" size={12}>{kind === 'vendor' ? 'Last purchase' : 'Last sale'}</T><T b color="#fff">{d.last_bill ? 'NPR ' + inr(d.last_bill.amount) : '—'}</T>{d.last_bill ? <T color="#c9cad6" size={11}>{bsLong(d.last_bill.date)}</T> : null}</View>
          <View style={{ flex: 1, backgroundColor: '#2b2d40', borderRadius: 10, padding: 10, marginLeft: 6 }}><T color="#c9cad6" size={12}>Takes to pay</T><T b color="#fff">{d.takes_days != null ? `about ${d.takes_days} days` : '—'}</T><T color="#c9cad6" size={11}>{d.takes_days != null ? 'bills settled in the last year' : ''}</T></View>
        </Row>
      </View>
      <Row style={{ marginTop: 12 }}>
        <Btn title="Statement" onPress={() => nav.push('ownerStatement', { title: name, sub: p?.group, sel: { ledgers: [id] } })} style={{ flex: 1, marginRight: 6 }} />
        {kind === 'customer' && p ? <Btn kind="primary" title="Remind" onPress={() => remind(st, { ...p, phone: p.phone || d.phone })} style={{ flex: 1, marginRight: 6 }} /> : null}
        {d.phone ? <Btn title="Call" onPress={() => Linking.openURL('tel:' + d.phone).catch(() => {})} style={{ flex: 1 }} /> : null}
      </Row>
      <View style={[S.between, { marginTop: 16, marginBottom: 6 }]}><T mute b size={12}>{p?.estimated ? 'ESTIMATED OPEN BILLS' : 'OPEN BILLS'}</T>{p?.estimated ? <Badge tone="warn" text="Estimated" /> : null}</View>
      <Loading st={os}>
        <Card>
          <Row style={{ paddingBottom: 6 }}><T mute size={12} style={{ width: 70 }}>Bill</T><T mute size={12} style={{ flex: 1 }}>Date</T><T mute size={12} style={{ width: 56, textAlign: 'right' }}>Late</T><T mute size={12} style={{ width: 92, textAlign: 'right' }}>Unpaid</T></Row>
          {(p?.bills || []).filter((b) => Number(b.pending) * sg > 0).map((b, i) => <Row key={i} style={{ paddingVertical: 9, borderTopColor: c.line, borderTopWidth: 1 }}>
            <T size={13} style={{ width: 70 }} numberOfLines={1}>{b.bill || '—'}</T><T size={13} style={{ flex: 1 }}>{bsLong(b.date)}</T>
            <T size={13} b color={b.lateRaw > 0 ? c.alert : c.ok} style={{ width: 56, textAlign: 'right' }}>{b.lateRaw > 0 ? b.late + ' d' : 'due'}</T>
            <T size={13} b style={{ width: 92, textAlign: 'right' }}>{inr(b.pending)}</T>
          </Row>)}
          {!p?.bills?.length && <Empty text="No open bills." />}
        </Card>
        {p?.estimated ? <T mute size={12}>No bills are kept for this party, so each payment is taken to clear the oldest bills first.</T> : null}
      </Loading>
    </>}</Loading>
  </ScrollView>
}
