// The owner's Transactions tab: every voucher, order and quotation over a period, and the Create page for making them.
import { useEffect, useMemo, useState } from 'react'
import { View, Pressable, ScrollView, FlatList, RefreshControl } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { todayISO } from '../../../shared/lib/format.js'
import { fiscalYear } from '../../../shared/lib/bs.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Chip, Row, Input, Label, Empty, useTheme, s as S } from '../ui.js'
import { useRpc, rpc, post, ownerCompanyName, Loading, SkelRows, inr, bsDay, BASE_LABEL, periodOf, PeriodSheet, shareText, Amt } from './common.js'

// how each kind looks in the list: icon, tint and the word on its chip
export const LOOK = {
  sales: ['🧾', '#fbe9ea', '#b3262d'], purchase: ['🛍', '#eceef2', '#344054'], receipt: ['💵', '#e7f4ea', '#1d7a3a'], payment: ['👛', '#e7f4ea', '#1d7a3a'],
  contra: ['⇄', '#eceef2', '#344054'], journal: ['✎', '#f3ede6', '#7a5a2e'], credit_note: ['↩', '#fbe9ea', '#b3262d'], debit_note: ['↪', '#eceef2', '#344054'],
  order: ['📦', '#fbe9ea', '#b3262d'], quotation: ['💬', '#fbe9ea', '#b3262d'], purchase_order: ['🛒', '#eceef2', '#344054'],
}
const NAMES = { ...BASE_LABEL, order: 'Sales Order', quotation: 'Quotation', purchase_order: 'Purchase Order' }
const FILTERS = [['', 'All'], ['sales', 'Sales'], ['receipt', 'Receipts'], ['payment', 'Payments'], ['order', 'Orders'], ['quotation', 'Quotations'], ['purchase', 'Purchases'],
  ['credit_note', 'Credit Notes'], ['debit_note', 'Debit Notes'], ['contra', 'Contra'], ['journal', 'Journal'], ['purchase_order', 'Purchase Orders']]

/** where a row came from, in a word: typed in the books, made on the phone or the website, or an order's stage */
function Where({ x }) {
  const { c } = useTheme()
  const [t, tone] = x.doc ? [x.status || 'Open', /Invoiced|Converted|Approved|received/i.test(x.status) ? 'ok' : /Reject|Cancel/i.test(x.status) ? 'alert' : 'warn']
    : x.source === 'books' ? ['✓ In books', 'ok'] : ['phone', 'field'].includes(x.source) ? ['App → books', 'mute'] : ['Website → books', 'mute']
  const col = { ok: c.ok, alert: c.alert, warn: c.warn, mute: c.mute }[tone]
  return <View style={{ borderColor: col, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, marginTop: 6, backgroundColor: tone === 'ok' ? (c.dark ? '#12301f' : '#eef8f1') : 'transparent' }}>
    <T size={11} b color={col}>{t}</T></View>
}

export function TxnRow({ x, onPress }) {
  const { c } = useTheme()
  const [icon, tint, ink] = LOOK[x.base] || ['•', c.chip, c.text]
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${NAMES[x.base] || x.base} ${x.party}, ${inr(x.amount)}`}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', backgroundColor: c.card, borderRadius: 16, borderColor: c.line, borderWidth: 1, padding: 14, marginHorizontal: 16, marginBottom: 10, opacity: pressed ? 0.7 : 1 })}>
    <View style={{ width: 46, height: 46, borderRadius: 12, backgroundColor: c.dark ? c.chip : tint, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><T size={20} color={ink}>{icon}</T></View>
    <View style={{ flex: 1, marginRight: 8 }}>
      <Row><T b size={15} numberOfLines={1} style={{ flexShrink: 1 }}>{x.party || x.narration || '—'}</T>
        <View style={{ backgroundColor: c.dark ? c.chip : tint, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1, marginLeft: 6 }}><T size={11} b color={ink}>{NAMES[x.base] || x.base}</T></View></Row>
      <T mute size={13} style={{ marginTop: 3 }}>{bsDay(x.date)} · {x.ref || x.no}</T>
    </View>
    <View style={{ alignItems: 'flex-end' }}><T b size={15}>NPR {inr(x.amount)}</T><Where x={x} /></View>
  </Pressable>
}

export function OwnerDaybook({ base: b0 = '', period: p0 }) {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => p0 || periodOf('month'))
  const [base, setBase] = useState(b0), [q, setQ] = useState(''), [term, setTerm] = useState(''), [cal, setCal] = useState(false)
  const [more, setMore] = useState([]), [busy, setBusy] = useState(false)
  useEffect(() => { const t = setTimeout(() => { setMore([]); setTerm(q.trim()) }, 400); return () => clearTimeout(t) }, [q])
  const r = useRpc('day_book', { p: { from: period.from, to: period.to, base, q: term, limit: 60 } }, [])
  const d = r.data
  const rows = useMemo(() => [...(d?.rows || []), ...more], [d, more])
  const loadMore = async () => {
    if (busy || !d || rows.length >= d.count) return
    setBusy(true)
    try { const x = await rpc('day_book', { p: { from: period.from, to: period.to, base, q: term, limit: 60, offset: rows.length } }); setMore((m) => [...m, ...x.rows]) } catch { /* next scroll tries again */ }
    setBusy(false)
  }
  const count = (k) => { const b = d?.by_base || {}; if (k) return b[k] || 0; return Object.entries(b).filter(([x]) => !['order', 'quotation', 'purchase_order'].includes(x)).reduce((s, [, n]) => s + n, 0) }
  const open = (x) => nav.push('ownerVoucher', { id: x.id })
  return <View style={{ flex: 1 }}>
    <View style={{ paddingHorizontal: 16, paddingTop: 14 }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}><T b size={26}>Transactions</T><T mute size={13}>{period.label}{d ? ` · ${d.count} · NPR ${inr(d.total, 0)}` : ''}</T></View>
        <Pressable onPress={() => setCal(true)} accessibilityRole="button" accessibilityLabel={'Dates: ' + period.label}
          style={{ width: 46, height: 46, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center' }}><T size={20}>📅</T></Pressable>
      </Row>
      <Input value={q} onChangeText={setQ} returnKeyType="search" placeholder="🔍  Search by party, number or narration…" style={{ marginTop: 12 }} accessibilityLabel="Search" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10, marginBottom: 8 }}>
        {FILTERS.map(([k, l]) => <Chip key={k} text={d ? `${l} ${count(k)}` : l} on={base === k} onPress={() => { setMore([]); setBase(k) }} />)}
      </ScrollView>
    </View>
    <Loading st={r} skeleton={<SkelRows card />}>
      <FlatList data={rows} keyExtractor={(x) => x.id} onEndReached={loadMore} onEndReachedThreshold={0.5}
        refreshControl={<RefreshControl refreshing={!!d && r.loading} onRefresh={() => { setMore([]); r.reload() }} />}
        ListEmptyComponent={<Empty text={term ? `Nothing matches “${term}”.` : 'Nothing in these dates.'} />}
        renderItem={({ item: x }) => <TxnRow x={x} onPress={() => open(x)} />}
        ListFooterComponent={<View style={{ height: 90, alignItems: 'center', paddingTop: 6 }}>{busy ? <T mute>Loading more…</T> : d && rows.length < d.count ? <T mute>Scroll for more ({d.count - rows.length})</T> : null}</View>} />
    </Loading>
    <Pressable onPress={() => nav.push('ownerCreate', {})} accessibilityRole="button" accessibilityLabel="Create"
      style={{ position: 'absolute', right: 16, bottom: 16, backgroundColor: c.red, borderRadius: 18, paddingHorizontal: 22, paddingVertical: 14, flexDirection: 'row', alignItems: 'center',
        elevation: 6, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } }}>
      <T color="#fff" b size={20} style={{ marginRight: 8 }}>+</T><T color="#fff" b size={17}>Create</T>
    </Pressable>
    <PeriodSheet open={cal} value={period} onClose={() => setCal(false)} onPick={(p) => { setCal(false); setMore([]); setPeriod(p) }} />
  </View>
}

// ---------- Create ----------
const MAKE = [
  ['CONFIRM', '#3b5b75', [['✉', 'Confirmation Letter', 'Ask a party to confirm your balance', 'ownerConfirm', {}]]],
  ['SELL', '#b3262d', [['💬', 'Sales Quotation', 'Quote a price — nothing goes into the books', 'newOrder', { kind: 'QT' }],
    ['📦', 'Sales Order', 'Order parts for a shop', 'newOrder', { kind: 'SO' }],
    ['🧾', 'Sales Invoice', 'Bill a shop for goods delivered', 'newOrder', { kind: 'INV' }],
    ['↩', 'Credit Note', 'Take back goods a shop returned', 'ownerPurchase', { kind: 'CN' }]]],
  ['MONEY', '#1d7a3a', [['💵', 'Receipt', 'Money received from a customer', 'ownerMoney', { kind: 'in' }],
    ['👛', 'Payment', 'Money paid out to a supplier', 'ownerMoney', { kind: 'out' }],
    ['⇄', 'Contra', 'Move money between cash and bank', 'ownerJournal', { base: 'contra' }]]],
  ['BUY', '#344054', [['🛒', 'Purchase Order', 'Order parts from a supplier', 'ownerPurchase', { kind: 'PO' }],
    ['🛍', 'Purchase Invoice', 'Record a supplier\'s bill — parts come in', 'ownerPurchase', { kind: 'PI' }],
    ['↪', 'Debit Note', 'Send parts back to a supplier', 'ownerPurchase', { kind: 'DN' }]]],
  ['ACCOUNTS', '#7a5a2e', [['✎', 'Journal', 'Adjust the books by hand', 'ownerJournal', { base: 'journal' }],
    ['📒', 'Ledger', 'Add a party or an account', 'ownerLedgerNew', {}], ['🗂', 'Group', 'Add a group to the chart of accounts', 'ownerGroupNew', {}]]],
]
export function OwnerCreate() {
  const { c } = useTheme(), nav = useNav()
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={28}>Create</T>
    <T mute>Record a transaction, or add to your chart of accounts.</T>
    {MAKE.map(([head, ink, rows]) => <View key={head}>
      <Row style={{ marginTop: 20, marginBottom: 8 }}><View style={{ width: 18, height: 4, borderRadius: 2, backgroundColor: ink, marginRight: 10 }} /><T b size={13} color={ink} style={{ letterSpacing: 2 }}>{head}</T>
        <View style={{ flex: 1, height: 1, backgroundColor: c.line, marginLeft: 10 }} /></Row>
      <View style={{ backgroundColor: c.card, borderRadius: 16, borderColor: c.line, borderWidth: 1, overflow: 'hidden' }}>
        {rows.map(([icon, title, sub, page, props], i) => <Pressable key={title} disabled={!page} onPress={() => nav.push(page, props)} accessibilityRole="button" accessibilityLabel={title}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', padding: 14, borderTopColor: c.line, borderTopWidth: i ? 1 : 0, opacity: !page ? 0.45 : pressed ? 0.7 : 1 })}>
          <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><T size={19} color={ink}>{icon}</T></View>
          <View style={{ flex: 1 }}><T b size={16}>{title}</T><T mute size={13}>{sub}</T></View>{page ? <T mute size={18}>›</T> : null}
        </Pressable>)}
      </View>
    </View>)}
    <T mute size={12} style={{ marginTop: 16 }}>⟳ What you make here goes to the cloud at once; the books on the computer show it the next time they open the company.</T>
  </ScrollView>
}

/** pick a customer or supplier, then open the next page for them */
export function OwnerPickParty({ next, type = 'C', title }) {
  const { state: st } = useStore(), { c } = useTheme(), nav = useNav()
  const [q, setQ] = useState('')
  const list = st.partners.filter((p) => p.type === type && p.active !== false && (!q || p.name.toLowerCase().includes(q.toLowerCase()))).slice(0, 60)
  return <FlatList contentContainerStyle={S.page} data={list} keyExtractor={(x) => x.id} keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<><T b size={22}>{title}</T><Input value={q} onChangeText={setQ} placeholder="Search by name" style={{ marginTop: 10 }} accessibilityLabel="Search" /></>}
    ListEmptyComponent={<Empty text="No one by that name." />}
    renderItem={({ item: x }) => <Pressable onPress={() => { nav.pop(); nav.push(next, { pid: x.id, partnerId: x.id }) }} accessibilityRole="button"
      style={{ paddingVertical: 12, borderBottomColor: c.line, borderBottomWidth: 1 }}><T b>{x.name}</T>{x.town ? <T mute size={12}>{x.town}</T> : null}</Pressable>} />
}

/** pick one ledger from the company's list */
export function LedgerPick({ ledgers, value, onPick, label, only }) {
  const { c } = useTheme()
  const [open, setOpen] = useState(false), [q, setQ] = useState('')
  const l = ledgers.find((x) => x.id === value)
  const list = ledgers.filter((x) => (!only || only.includes(x.kind)) && (!q || x.name.toLowerCase().includes(q.toLowerCase()))).slice(0, 40)
  if (!open) return <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={label + (l ? ': ' + l.name : '')}
    style={{ borderColor: c.line, borderWidth: 1, borderRadius: 10, padding: 12, backgroundColor: c.card }}>
    {l ? <><T b>{l.name}</T><T mute size={12}>{l.group} · balance NPR {inr(l.balance)} {Number(l.balance) < 0 ? 'Cr' : 'Dr'}</T></> : <T mute>{label}…</T>}
  </Pressable>
  return <View style={{ borderColor: c.line, borderWidth: 1, borderRadius: 10, padding: 8, backgroundColor: c.card }}>
    <Input value={q} onChangeText={setQ} placeholder="Search ledgers" autoFocus accessibilityLabel="Search ledgers" />
    {list.map((x) => <Pressable key={x.id} onPress={() => { onPick(x.id); setOpen(false); setQ('') }} accessibilityRole="button" style={{ paddingVertical: 9, borderBottomColor: c.line, borderBottomWidth: 1 }}>
      <T>{x.name}</T><T mute size={11}>{x.group}</T></Pressable>)}
    <Btn small title="Close" onPress={() => setOpen(false)} style={{ marginTop: 6, alignSelf: 'flex-end' }} />
  </View>
}

/** a journal or contra: Dr and Cr lines that add up */
export function OwnerJournal({ base = 'journal' }) {
  const { c } = useTheme(), nav = useNav(), { setToast } = useStore()
  const m = useRpc('owner_masters', {}, [])
  const contra = base === 'contra'
  const [lines, setLines] = useState([{ side: 'Dr', ledger: '', amount: '' }, { side: 'Cr', ledger: '', amount: '' }])
  const [date, setDate] = useState(todayISO()), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const [client] = useState(() => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => { const r = Math.random() * 16 | 0; return (ch === 'x' ? r : (r & 3 | 8)).toString(16) }))
  const dr = lines.filter((l) => l.side === 'Dr').reduce((s, l) => s + (+l.amount || 0), 0), cr = lines.filter((l) => l.side === 'Cr').reduce((s, l) => s + (+l.amount || 0), 0)
  const set = (i, p) => setLines((x) => x.map((l, j) => (j === i ? { ...l, ...p } : l)))
  const save = async () => {
    setErr('')
    if (lines.some((l) => !l.ledger || !(+l.amount > 0))) return setErr('Every line needs a ledger and an amount.')
    if (Math.round(dr * 100) !== Math.round(cr * 100)) return setErr(`Debit and credit differ by NPR ${inr(Math.round(Math.abs(dr - cr) * 100))}.`)
    setBusy(true)
    try {
      const r = await post('owner_voucher_save', { base, date, narration: note, client_id: client, lines: lines.map((l) => ({ ledger_id: l.ledger, amount: Math.round(+l.amount * 100) * (l.side === 'Dr' ? 1 : -1) })) })
      setToast?.({ ok: true, text: `${contra ? 'Contra' : 'Journal'} ${r.no} saved` }); nav.pop()
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const L = m.data?.ledgers || []
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T b size={24}>{contra ? 'Contra' : 'Journal'}</T>
    <T mute>{contra ? 'Money moved between cash and bank: the one it goes into is Dr, the one it leaves is Cr.' : 'Dr the account that gets, Cr the one that gives. They must add up.'}</T>
    <Loading st={m} skeleton={<SkelRows n={3} />}>
      {lines.map((l, i) => <Card key={i} style={{ marginTop: 10 }}>
        <Row style={{ marginBottom: 8 }}>
          {['Dr', 'Cr'].map((sd) => <Chip key={sd} text={sd === 'Dr' ? (contra ? 'Dr · into' : 'Dr · By') : (contra ? 'Cr · out of' : 'Cr · To')} on={l.side === sd} onPress={() => set(i, { side: sd })} />)}
          <View style={{ flex: 1 }} />
          {lines.length > 2 && <Pressable onPress={() => setLines((x) => x.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel="Remove line"><T color={c.alert} b>Remove</T></Pressable>}
        </Row>
        <LedgerPick ledgers={L} value={l.ledger} onPick={(id) => set(i, { ledger: id })} label={contra ? 'Cash or bank' : 'Ledger'} only={contra ? ['cash', 'bank'] : null} />
        <Input value={String(l.amount)} onChangeText={(v) => set(i, { amount: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" placeholder="Amount (NPR)" style={{ marginTop: 8 }} accessibilityLabel="Amount" />
      </Card>)}
      {!contra && <Btn small title="+ Add a line" onPress={() => setLines((x) => [...x, { side: dr > cr ? 'Cr' : 'Dr', ledger: '', amount: dr !== cr ? String(Math.abs(dr - cr)) : '' }])} style={{ marginTop: 10, alignSelf: 'flex-start' }} />}
      <Card style={{ marginTop: 10 }}><View style={S.between}><T mute>Dr</T><T b>NPR {inr(Math.round(dr * 100))}</T></View><View style={S.between}><T mute>Cr</T><T b>NPR {inr(Math.round(cr * 100))}</T></View>
        {Math.round(dr * 100) !== Math.round(cr * 100) ? <T color={c.alert} size={13}>Off by NPR {inr(Math.round(Math.abs(dr - cr) * 100))}</T> : <T color={c.ok} size={13}>Adds up ✓</T>}</Card>
      <Label>Date (today, unless you change it: YYYY-MM-DD)</Label>
      <Input value={date} onChangeText={setDate} accessibilityLabel="Date" />
      <Label>Narration</Label>
      <Input value={note} onChangeText={setNote} multiline style={{ minHeight: 60, textAlignVertical: 'top' }} accessibilityLabel="Narration" />
      {err ? <T color={c.alert} style={{ marginTop: 10 }} accessibilityLiveRegion="polite">{err}</T> : null}
      <Row style={{ marginTop: 14 }}><Btn title="Cancel" onPress={nav.pop} style={{ flex: 1, marginRight: 8 }} /><Btn kind="primary" busy={busy} title="Save" onPress={save} style={{ flex: 2 }} /></Row>
    </Loading>
  </ScrollView>
}

/** a new ledger: a shop, a supplier, a bank or any account */
export function OwnerLedgerNew() {
  const { c } = useTheme(), nav = useNav(), { setToast } = useStore()
  const m = useRpc('owner_masters', {}, [])
  const [f, setF] = useState({ name: '', group_id: '', phone: '', pan: '', town: '', credit_days: '', opening: '', side: 'Dr' })
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [gq, setGq] = useState('')
  const set = (p) => setF((x) => ({ ...x, ...p }))
  const groups = (m.data?.groups || [])
  const common = ['Sundry Debtors', 'Sundry Creditors', 'Bank Accounts', 'Indirect Expenses', 'Direct Expenses', 'Indirect Incomes']
  const shown = gq ? groups.filter((g) => g.name.toLowerCase().includes(gq.toLowerCase())) : groups.filter((g) => common.includes(g.name))
  const save = async () => {
    setErr(''); setBusy(true)
    try {
      await post('owner_ledger_save', { name: f.name, group_id: f.group_id, phone: f.phone, pan: f.pan, town: f.town, credit_days: +f.credit_days || 0, opening: Math.round((+f.opening || 0) * 100) * (f.side === 'Dr' ? 1 : -1) })
      setToast?.({ ok: true, text: `Ledger “${f.name.trim()}” added` }); nav.pop()
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const g = groups.find((x) => x.id === f.group_id)
  const party = g && /Debtors|Creditors/.test(g.name + ' ' + (g.parent || ''))
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T b size={24}>New ledger</T><T mute>A shop, a supplier, a bank or any account.</T>
    <Loading st={m} skeleton={<SkelRows n={3} />}>
      <Label>Name</Label><Input value={f.name} onChangeText={(name) => set({ name })} accessibilityLabel="Name" />
      <Label>Under group</Label>
      <View style={S.wrap}>{shown.map((x) => <Chip key={x.id} text={x.name} on={f.group_id === x.id} onPress={() => set({ group_id: x.id })} />)}</View>
      <Input value={gq} onChangeText={setGq} placeholder="Another group? Search" accessibilityLabel="Search groups" style={{ marginTop: 6 }} />
      {party && <>
        <Label>Phone</Label><Input value={f.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" accessibilityLabel="Phone" />
        <Label>Town</Label><Input value={f.town} onChangeText={(town) => set({ town })} accessibilityLabel="Town" />
        <Label>PAN</Label><Input value={f.pan} onChangeText={(pan) => set({ pan })} keyboardType="number-pad" accessibilityLabel="PAN" />
        <Label>Credit days</Label><Input value={f.credit_days} onChangeText={(v) => set({ credit_days: v.replace(/\D/g, '') })} keyboardType="number-pad" accessibilityLabel="Credit days" />
      </>}
      <Label>Opening balance (NPR, optional)</Label>
      <Row><Input value={f.opening} onChangeText={(v) => set({ opening: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" style={{ flex: 1, marginRight: 8 }} accessibilityLabel="Opening balance" />
        {['Dr', 'Cr'].map((sd) => <Chip key={sd} text={sd} on={f.side === sd} onPress={() => set({ side: sd })} />)}</Row>
      {err ? <T color={c.alert} style={{ marginTop: 10 }}>{err}</T> : null}
      <Row style={{ marginTop: 14 }}><Btn title="Cancel" onPress={nav.pop} style={{ flex: 1, marginRight: 8 }} /><Btn kind="primary" busy={busy} disabled={!f.name.trim() || !f.group_id} title="Add ledger" onPress={save} style={{ flex: 2 }} /></Row>
    </Loading>
  </ScrollView>
}

export function OwnerGroupNew() {
  const { c } = useTheme(), nav = useNav(), { setToast } = useStore()
  const m = useRpc('owner_masters', {}, [])
  const [name, setName] = useState(''), [parent, setParent] = useState(''), [gq, setGq] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const groups = (m.data?.groups || []).filter((g) => !gq || g.name.toLowerCase().includes(gq.toLowerCase())).slice(0, 30)
  const save = async () => {
    setErr(''); setBusy(true)
    try { await post('owner_group_save', { name, parent_id: parent }); setToast?.({ ok: true, text: `Group “${name.trim()}” added` }); nav.pop() } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T b size={24}>New group</T><T mute>It goes under another group and takes its nature (asset, liability, income or expense).</T>
    <Loading st={m} skeleton={<SkelRows n={3} />}>
      <Label>Name</Label><Input value={name} onChangeText={setName} placeholder="e.g. Ilam Dealers" accessibilityLabel="Name" />
      <Label>Under</Label><Input value={gq} onChangeText={setGq} placeholder="Search groups" accessibilityLabel="Search groups" />
      <View style={[S.wrap, { marginTop: 6 }]}>{groups.map((g) => <Chip key={g.id} text={g.name} on={parent === g.id} onPress={() => setParent(g.id)} />)}</View>
      {err ? <T color={c.alert} style={{ marginTop: 10 }}>{err}</T> : null}
      <Row style={{ marginTop: 14 }}><Btn title="Cancel" onPress={nav.pop} style={{ flex: 1, marginRight: 8 }} /><Btn kind="primary" busy={busy} disabled={!name.trim() || !parent} title="Add group" onPress={save} style={{ flex: 2 }} /></Row>
    </Loading>
  </ScrollView>
}

/** a balance confirmation letter for a party, shared on WhatsApp or anywhere */
export function OwnerConfirm() {
  const { c } = useTheme(), { state: st } = useStore()
  const m = useRpc('owner_masters', {}, [])
  const [q, setQ] = useState(''), [id, setId] = useState('')
  const parties = (m.data?.ledgers || []).filter((l) => ['customer', 'vendor'].includes(l.kind) && (!q || l.name.toLowerCase().includes(q.toLowerCase()))).slice(0, 40)
  const l = (m.data?.ledgers || []).find((x) => x.id === id)
  const t = todayISO(), fy = fiscalYear(t), co = st.company?.name || ownerCompanyName() || 'us'
  const text = l ? `Dear ${l.name},\n\nAs per our books, your account with ${co} shows a balance of NPR ${inr(l.balance)} ${Number(l.balance) < 0 ? 'Cr (payable by us)' : 'Dr (receivable from you)'} as on ${bsDay(t)} (fiscal year ${fy.label}).\n\nPlease confirm this balance, or send us your statement if it differs.\n\nThank you,\n${co === 'us' ? '' : co}` : ''
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T b size={24}>Confirmation letter</T><T mute>Ask a party to confirm the balance in your books.</T>
    <Loading st={m} skeleton={<SkelRows n={4} />}>
      {l ? <>
        <Card style={{ marginTop: 12 }} onPress={() => setId('')} accessibilityLabel="Change party"><View style={S.between}><T b style={{ flex: 1 }}>{l.name}</T><T mute>change</T></View><Amt p={l.balance} size={16} /></Card>
        <Card><T>{text}</T></Card>
        <Btn kind="primary" title="Share" onPress={() => shareText(text)} />
      </> : <>
        <Input value={q} onChangeText={setQ} placeholder="Search customer or supplier" style={{ marginTop: 12 }} accessibilityLabel="Search party" />
        {parties.map((x) => <Pressable key={x.id} onPress={() => setId(x.id)} accessibilityRole="button" style={[S.between, { paddingVertical: 11, borderBottomColor: c.line, borderBottomWidth: 1 }]}>
          <T style={{ flex: 1 }}>{x.name}</T><Amt p={x.balance} size={13} /></Pressable>)}
      </>}
    </Loading>
  </ScrollView>
}
