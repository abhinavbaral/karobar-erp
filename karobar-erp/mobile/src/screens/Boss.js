// Owner and supervisor screens: today at a glance, approvals, dues and the whole office app inside the app.
// The rules are the shared ones (../shared): approve, ask owner, reject and stock decisions run the same code as the office.
import { useMemo, useRef, useState, useEffect } from 'react'
import { FlatList, ScrollView, View, Platform, Linking, ActivityIndicator } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useStore, STOCK_DECIDERS } from '../../../shared/store/store.jsx'
import { docTotals, customerBalance, aging, needsOwner, userName, salesmen as salesmenOf } from '../../../shared/store/calc.js'
import { curStep, canActStep, stepTitle, sendTarget, routeOf, changeNote, enteredBy } from '../../../shared/store/route.js'
import { godownName, unitOf } from '../../../shared/store/stock.js'
import { rs, todayISO, fmtDate, sum } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Input, Chip, Row, Stat, Badge, Empty, Label, owes, useTheme, s as S } from '../ui.js'

const who = st => stepTitle(st).replace(/ (approves|packs|invoices)$/, '')

// what is waiting for this person: orders at an approval step and store keeper stock requests
export function waitingFor(s, user) {
  const orders = s.docs.filter(d => d.kind === 'SO' && d.opening == null).map(d => ({ d, st: curStep(s, d) }))
    .filter(x => x.st?.kind === 'review' && canActStep(user, x.st, x.d))
  const mine = orders.filter(x => x.st.role === user.role), others = orders.filter(x => x.st.role !== user.role)
  const reqs = (s.stockReqs || []).filter(q => (q.status === 'Pending Supervisor' && STOCK_DECIDERS.includes(user.role)) || (q.status === 'Pending Owner' && user.role === 'Owner'))
  return { mine, others, reqs, count: mine.length + reqs.length }
}

export function Home() {
  const { state: s, user } = useStore(), nav = useNav(), { c } = useTheme()
  const v = s.company.vat, today = todayISO()
  const inv = s.docs.filter(d => d.kind === 'INV' && d.opening == null && d.date === today)
  const so = s.docs.filter(d => d.kind === 'SO' && d.date === today)
  const pays = s.payments.filter(p => p.kind === 'in' && p.date === today && p.cheque?.status !== 'Bounced')
  const w = waitingFor(s, user)
  const custs = s.partners.filter(p => p.type === 'C')
  const dues = useMemo(() => custs.map(p => ({ p, bal: customerBalance(s, p.id), ag: aging(s, p.id) })), [s])
  const team = salesmenOf(s, true).map(m => {
    const vis = (s.visits || []).filter(x => x.salesmanId === m.id && x.date === today).sort((a, b) => String(b.in).localeCompare(String(a.in)))
    return { m, vis, orders: so.filter(d => d.salesmanId === m.id), coll: sum(pays.filter(p => p.salesmanId === m.id), p => p.amount) }
  })
  const hi = user.name === 'Owner' ? 'Good day' : 'Hello ' + user.name.split(' ')[0]
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>{hi}</T>
    <T mute>{fmtDate(today)} · {user.role}</T>
    {w.count > 0 && <Card onPress={() => nav.goTab('approve')} style={{ marginTop: 12, borderColor: c.warn, backgroundColor: c.warnBg }} accessibilityLabel={`${w.count} waiting for you`}>
      <T b color={c.warn}>{w.count} waiting for you</T>
      <T size={13}>{w.mine.length} order{w.mine.length === 1 ? '' : 's'} · {w.reqs.length} stock request{w.reqs.length === 1 ? '' : 's'} · tap to decide</T>
    </Card>}
    <T style={S.h2}>Today</T>
    <View style={[S.wrap, { marginHorizontal: -4 }]}>
      <Stat label={`Sales · ${inv.length} invoice${inv.length === 1 ? '' : 's'}`} value={rs(sum(inv, d => docTotals(d, v).total))} />
      <Stat label={`Collected · ${pays.length} receipt${pays.length === 1 ? '' : 's'}`} value={rs(sum(pays, p => p.amount))} />
      <Stat label="New orders" value={`${so.length} · ${rs(sum(so, d => docTotals(d, v).total))}`} />
      <Stat label="Waiting approval" value={String(w.mine.length + w.others.length)} tone={w.mine.length ? 'alert' : undefined} />
    </View>
    <T style={S.h2}>Money to collect</T>
    <View style={[S.wrap, { marginHorizontal: -4 }]}>
      <Stat label="Receivable" value={rs(sum(dues, x => Math.max(0, x.bal)))} />
      <Stat label="Over 60 days" value={rs(sum(dues, x => x.ag['61-90'] + x.ag['90+']))} tone="alert" />
    </View>
    <Btn small title="See dues by shop" onPress={() => nav.goTab('dues')} style={{ alignSelf: 'flex-start', marginTop: 6 }} />
    <T style={S.h2}>Team today</T>
    {team.map(({ m, vis, orders, coll }) => <Card key={m.id}>
      <View style={S.between}><T b>{m.name}</T><T mute size={13}>{vis.length} visit{vis.length === 1 ? '' : 's'}</T></View>
      <T size={13}>{orders.length} order{orders.length === 1 ? '' : 's'} · collected {rs(coll)}</T>
      <T mute size={13}>{vis[0] ? `Last: ${s.partners.find(p => p.id === vis[0].partnerId)?.name || '—'} at ${vis[0].in}${vis[0].out ? '' : ' (still there)'}` : 'No check-in yet'}</T>
    </Card>)}
    {!team.length && <Empty text="No salesmen set up yet." />}
  </ScrollView>
}

export function Approvals() {
  const { state: s, user } = useStore(), nav = useNav(), v = s.company.vat, { c } = useTheme()
  const w = waitingFor(s, user)
  const OrderCard = ({ d, st }) => { const flags = needsOwner(s, d)
    return <Card onPress={() => nav.push('approveOrder', { id: d.id })} accessibilityLabel={`${d.no}, ${s.partners.find(p => p.id === d.partnerId)?.name}`}>
      <View style={S.between}><T b>{d.no}</T><T b>{rs(docTotals(d, v).total)}</T></View>
      <T>{s.partners.find(p => p.id === d.partnerId)?.name}</T>
      <T mute size={13}>{enteredBy(s, d)} · {fmtDate(d.date)} · {d.lines.length} line{d.lines.length === 1 ? '' : 's'} · waiting for {who(st)}</T>
      {flags.length > 0 && <T size={13} color={c.alert} style={{ marginTop: 4 }}>{flags.join(' · ')}</T>}
    </Card> }
  return <ScrollView contentContainerStyle={S.page}>
    <T style={S.h1}>Approve</T>
    <T mute>{w.count ? `${w.count} waiting for you` : 'Nothing waiting for you'}</T>
    <T style={S.h2}>Orders for you ({w.mine.length})</T>
    {w.mine.map(x => <OrderCard key={x.d.id} {...x} />)}
    {!w.mine.length && <Empty text="No orders waiting for you." />}
    <T style={S.h2}>Stock out and stock back ({w.reqs.length})</T>
    {w.reqs.map(q => <Card key={q.id} onPress={() => nav.push('stockReq', { id: q.id })} accessibilityLabel={q.no}>
      <View style={S.between}><T b>{q.no}</T><Badge tone="warn" text={q.status} /></View>
      <T>{q.kind === 'out' ? 'Stock out · packing ' + (s.docs.find(d => d.id === q.docId)?.no || '') : 'Stock back · return'}</T>
      <T mute size={13}>{s.partners.find(p => p.id === q.partnerId)?.name} · by {q.by} · {q.at}</T>
    </Card>)}
    {!w.reqs.length && <Empty text="No stock requests waiting." />}
    {w.others.length > 0 && <>
      <T style={S.h2}>Waiting on others ({w.others.length})</T>
      <T mute size={13} style={{ marginBottom: 8 }}>As owner you can decide these too.</T>
      {w.others.map(x => <OrderCard key={x.d.id} {...x} />)}
    </>}
  </ScrollView>
}

export function ApproveOrder({ id }) {
  const { state: s, user, actions } = useStore(), nav = useNav(), { c } = useTheme()
  const d = s.docs.find(x => x.id === id)
  const [qty, setQty] = useState({}), [why, setWhy] = useState('')
  if (!d) return <View style={S.page}><Empty text="Order not found." /></View>
  const st = curStep(s, d), v = s.company.vat, t = docTotals(d, v), p = s.partners.find(x => x.id === d.partnerId)
  const may = st?.kind === 'review' && canActStep(user, st, d)
  const flags = needsOwner(s, d), ownerOk = d.approvals?.some(a => a.role === 'Owner' && a.action === 'Approved')
  const sup = may && user.role === 'Supervisor', target = sup ? sendTarget(s, d) : null, R = routeOf(s, d)
  const edited = Object.entries(qty).filter(([k, x]) => x !== '' && +x !== d.lines.find(l => l.itemId === k)?.qty)
  const after = ok => { if (ok) nav.pop() }
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T style={S.h1}>{d.no}</T>
    <T>{p?.name}</T>
    <T mute size={13}>{enteredBy(s, d)} · {fmtDate(d.date)} · {godownName(s, d.godown)}</T>
    <Row style={{ marginTop: 8 }}><Badge tone={may ? 'warn' : 'mute'} text={st ? 'Waiting for ' + who(st) : d.status} /></Row>
    {flags.length > 0 && <Card style={{ marginTop: 12, borderColor: c.alert, backgroundColor: c.alertBg }}>
      <T b color={c.alert}>Needs the owner's eye</T>{flags.map(f => <T key={f} size={13}>• {f}</T>)}</Card>}
    {d.changes?.length > 0 && <Card style={{ marginTop: 8 }}><T b>Quantity changes</T>{d.changes.map((x, i) => <T key={i} size={13}>{changeNote(x)}</T>)}</Card>}
    <T style={S.h2}>Parts</T>
    {d.lines.map(l => { const it = s.items.find(i => i.id === l.itemId), have = it?.stock?.[d.godown] || 0, want = qty[l.itemId] !== undefined && qty[l.itemId] !== '' ? +qty[l.itemId] : l.qty
      return <Card key={l.itemId}>
        <T><T b>{it?.code}</T> {it?.name}</T>
        <View style={[S.between, { marginTop: 6 }]}>
          <T mute size={13}>{rs(l.price)}{l.disc ? ` less ${l.disc}%` : ''} · in stock {have}{have < want ? ' · short ' + (want - have) : ''}</T>
          {may ? <Input value={String(qty[l.itemId] ?? l.qty)} onChangeText={x => setQty(q => ({ ...q, [l.itemId]: x.replace(/[^0-9.]/g, '') }))} keyboardType="numeric" accessibilityLabel={'Quantity ' + it?.code} style={{ width: 80, textAlign: 'right' }} />
            : <T b>{l.qty} {unitOf(s, it).symbol}</T>}
        </View>
      </Card> })}
    <View style={[S.between, { marginTop: 4 }]}><T mute>Total incl. VAT</T><T b size={17}>{rs(t.total)}</T></View>
    {d.approvals?.length > 0 && <><T style={S.h2}>Trail</T>{d.approvals.map((a, i) => <T key={i} size={13} color={a.action === 'Rejected' ? c.alert : undefined}>{a.step} {a.action.toLowerCase()} by {a.by} · {a.at}{a.note ? ' · ' + a.note : ''}</T>)}</>}
    {may && <View style={{ marginTop: 16 }}>
      <Label>Note (needed to reject)</Label>
      <Input value={why} onChangeText={setWhy} placeholder="Reason" accessibilityLabel="Reason" />
      <Row style={{ marginTop: 12, flexWrap: 'wrap', rowGap: 8 }}>
        <Btn kind="danger" title="Reject" onPress={() => { if (!why.trim()) return actions.reject(d.id, ''); after(actions.reject(d.id, why.trim())) }} style={{ marginRight: 8 }} />
        {sup && <Btn title="Ask owner" onPress={() => after(actions.approve(d.id, { qty, to: 'owner' }))} style={{ marginRight: 8 }} />}
        {sup ? (target != null && <Btn kind="primary" disabled={flags.length > 0 && !ownerOk} title={'Approve → ' + who(R[target]) + (edited.length ? ` · ${edited.length} change${edited.length > 1 ? 's' : ''}` : '')} onPress={() => after(actions.approve(d.id, { qty }))} />)
          : <Btn kind="primary" title={(st.role === 'Owner' ? 'Approve as owner' : 'Approve') + (edited.length ? ` · ${edited.length} change${edited.length > 1 ? 's' : ''}` : '')} onPress={() => after(actions.approve(d.id, { qty }))} />}
      </Row>
      {sup && flags.length > 0 && !ownerOk && <T mute size={13} style={{ marginTop: 8 }}>Over a limit: only the owner can approve this. Use Ask owner.</T>}
    </View>}
  </ScrollView>
}

export function StockReq({ id }) {
  const { state: s, user, actions } = useStore(), nav = useNav(), { c } = useTheme()
  const [why, setWhy] = useState('')
  const q = (s.stockReqs || []).find(x => x.id === id)
  if (!q) return <View style={S.page}><Empty text="Request not found." /></View>
  const d = q.kind === 'out' ? s.docs.find(x => x.id === q.docId) : s.docs.find(x => x.id === q.invoiceId)
  const may = (q.status === 'Pending Supervisor' && STOCK_DECIDERS.includes(user.role)) || (q.status === 'Pending Owner' && user.role === 'Owner')
  const lines = q.kind === 'out' && d && q.status.startsWith('Pending') ? d.lines : q.lines
  const after = ok => { if (ok) nav.pop() }
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T style={S.h1}>{q.no}</T>
    <T>{q.kind === 'out' ? 'Stock out · packing ' + (d?.no || '') : 'Stock back · return on ' + (d?.no || '')}</T>
    <T mute size={13}>{s.partners.find(p => p.id === q.partnerId)?.name} · {godownName(s, q.godown)} · by {q.by} ({q.byRole}) · {q.at}</T>
    <Row style={{ marginTop: 8 }}><Badge tone={q.status.startsWith('Pending') ? 'warn' : q.status === 'Rejected' ? 'alert' : 'ok'} text={q.status} /></Row>
    <T style={S.h2}>Parts</T>
    {lines.map((l, k) => { const it = s.items.find(i => i.id === l.itemId), have = it?.stock?.[q.godown] || 0, short = q.kind === 'out' && q.status.startsWith('Pending') && have < l.qty
      return <Card key={k}><T><T b>{it?.code}</T> {it?.name}</T>
        <T mute size={13}>{q.kind === 'out' ? 'Out' : 'Back'} {l.qty} {unitOf(s, it).symbol} · in stock {have}{short ? ' · short' : ''}{q.kind === 'back' ? (l.restock ? ' · good, back to stock' : ' · damaged') : ''}</T></Card> })}
    {q.kind === 'out' && (q.extra?.vehicle || q.extra?.driver) ? <T mute size={13}>Vehicle {q.extra.vehicle || '—'} · driver {q.extra.driver || '—'}</T> : null}
    {q.reason ? <T size={13}>Reason: {q.reason}</T> : null}
    {q.log.map((x, k) => <T key={k} size={13} color={x.action === 'Rejected' ? c.alert : undefined}>{x.action} by {x.by} · {x.at}{x.note ? ' · ' + x.note : ''}</T>)}
    {may && <View style={{ marginTop: 16 }}>
      <Label>Note (needed to reject)</Label>
      <Input value={why} onChangeText={setWhy} placeholder="Note" accessibilityLabel="Note" />
      <Row style={{ marginTop: 12, flexWrap: 'wrap', rowGap: 8 }}>
        <Btn kind="danger" title="Reject" onPress={() => after(actions.decideStock(q.id, 'reject', why))} style={{ marginRight: 8 }} />
        {q.status === 'Pending Supervisor' && user.role !== 'Owner' && <Btn title="Ask owner" onPress={() => after(actions.decideStock(q.id, 'owner', why))} style={{ marginRight: 8 }} />}
        <Btn kind="primary" title={'Approve ' + (q.kind === 'out' ? 'stock out' : 'stock back')} onPress={() => after(actions.decideStock(q.id, 'approve', why))} />
      </Row>
    </View>}
  </ScrollView>
}

export function Dues() {
  const { state: s } = useStore(), nav = useNav(), { c } = useTheme()
  const [q, setQ] = useState(''), [f, setF] = useState('due'), [sm, setSm] = useState('')
  const rows = useMemo(() => s.partners.filter(p => p.type === 'C').map(p => { const ag = aging(s, p.id); return { p, bal: customerBalance(s, p.id), old: ag['61-90'] + ag['90+'] } }), [s])
  const list = rows.filter(r => (f === 'all' ? true : f === 'due' ? r.old > 0 : r.p.creditLimit && r.bal > r.p.creditLimit) && (!sm || r.p.salesmanId === sm))
    .filter(r => !q || (r.p.name + ' ' + r.p.town).toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.old - a.old || b.bal - a.bal)
  const team = salesmenOf(s, true)
  return <FlatList contentContainerStyle={S.page} data={list} keyExtractor={r => r.p.id} keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View>
      <T style={S.h1}>Dues</T>
      <T mute>{rs(sum(rows, r => Math.max(0, r.bal)))} receivable · {rs(sum(rows, r => r.old))} over 60 days</T>
      <Input style={{ marginTop: 12 }} placeholder="Search shop or town" value={q} onChangeText={setQ} accessibilityLabel="Search customers" />
      <View style={[S.wrap, { marginTop: 10 }]}>
        <Chip text={`Over 60 days ${rows.filter(r => r.old > 0).length}`} on={f === 'due'} onPress={() => setF('due')} />
        <Chip text={`Over limit ${rows.filter(r => r.p.creditLimit && r.bal > r.p.creditLimit).length}`} on={f === 'over'} onPress={() => setF('over')} />
        <Chip text="All shops" on={f === 'all'} onPress={() => setF('all')} />
      </View>
      <FlatList horizontal data={[{ id: '', name: 'All salesmen' }, ...team]} keyExtractor={m => m.id || 'all'} showsHorizontalScrollIndicator={false}
        renderItem={({ item: m }) => <Chip text={m.name} on={sm === m.id} onPress={() => setSm(m.id)} />} />
    </View>}
    ListEmptyComponent={<Empty text="No shops here." />}
    renderItem={({ item: { p, bal, old } }) => <Card onPress={() => nav.push('customer', { id: p.id })} accessibilityLabel={p.name}>
      <View style={S.between}><T b style={{ flex: 1 }}>{p.name}</T><T b>{owes(rs, bal)}</T></View>
      <View style={[S.between, { marginTop: 2 }]}><T mute size={13}>{p.town}{p.salesmanId ? ' · ' + (userName(s, p.salesmanId) || '') : ''}</T>{old > 0 && <T size={13} color={c.alert}>{rs(old)} over 60 days</T>}</View>
    </Card>} />
}

// The whole office app, running inside this app from where it is hosted
const URL_KEY = 'karobar:office-url'
export function Office() {
  const { c } = useTheme()
  const [url, setUrl] = useState(null), [draft, setDraft] = useState(''), [edit, setEdit] = useState(false), [busy, setBusy] = useState(true)
  const web = useRef(null)
  useEffect(() => { AsyncStorage.getItem(URL_KEY).then(u => { setUrl(u || ''); setDraft(u || '') }).catch(() => setUrl('')) }, [])
  const save = () => { let u = draft.trim(); if (u && !/^https?:\/\//.test(u)) u = 'https://' + u; setUrl(u); setEdit(false); AsyncStorage.setItem(URL_KEY, u).catch(() => {}) }
  if (url === null) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator /></View>
  if (!url || edit) return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T style={S.h1}>Office</T>
    <T mute>The full office app: purchase and L/C, accounts, reports, settings. Enter where it is hosted once.</T>
    <Label>Office address</Label>
    <Input value={draft} onChangeText={setDraft} placeholder="karobar-khata.onrender.com" autoCapitalize="none" autoCorrect={false} keyboardType="url" accessibilityLabel="Office address" />
    <Row style={{ marginTop: 12 }}><Btn kind="primary" title="Open office" onPress={save} disabled={!draft.trim()} style={{ marginRight: 8 }} />{url ? <Btn title="Cancel" onPress={() => setEdit(false)} /> : null}</Row>
    <T mute size={13} style={{ marginTop: 16 }}>Until the backend is live, the office tab keeps its own data, like a separate PC. Once it is live, everything here and in the other tabs is the same data.</T>
  </ScrollView>
  if (Platform.OS === 'web') return <View style={S.page}><T>Open the office app in the browser:</T><Btn title={url} onPress={() => Linking.openURL(url)} style={{ marginTop: 8 }} /></View>
  const { WebView } = require('react-native-webview')
  return <View style={{ flex: 1 }}>
    <Row style={{ paddingHorizontal: 10, paddingVertical: 6, backgroundColor: c.card, borderBottomColor: c.line, borderBottomWidth: 1 }}>
      <Btn small title="‹ Back" onPress={() => web.current?.goBack()} style={{ marginRight: 6 }} />
      <Btn small title="Reload" onPress={() => web.current?.reload()} style={{ marginRight: 6 }} />
      <T mute size={12} numberOfLines={1} style={{ flex: 1 }}>{url.replace(/^https?:\/\//, '')}</T>
      <Btn small title="Change" onPress={() => setEdit(true)} />
    </Row>
    <WebView ref={web} source={{ uri: url }} onLoadEnd={() => setBusy(false)} domStorageEnabled javaScriptEnabled setSupportMultipleWindows={false}
      style={{ flex: 1, backgroundColor: c.bg }} />
    {busy && <View pointerEvents="none" style={{ position: 'absolute', top: 60, left: 0, right: 0, alignItems: 'center' }}><ActivityIndicator /></View>}
  </View>
}
