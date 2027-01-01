// The owner's screens: figures from the cloud (the whole books, 0029), read through a few calls, shown the Tally way.
import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Pressable, Modal, ScrollView, FlatList, Share, Animated, Easing } from 'react-native'
import { sb } from '../cloud.js'
import { toBS, fromBS, bsLong, fiscalYear, BS_MONTHS } from '../../../shared/lib/bs.js'
import { todayISO } from '../../../shared/lib/format.js'
import { T, Btn, Card, Chip, Row, useTheme, s as S } from '../ui.js'

// ---------- the calls ----------
let company = null, companyName = ''
export const setOwnerCompany = (id, name) => { company = id; if (name) companyName = name }
export const ownerCompanyName = () => companyName
export const ownerCompany = () => company
export async function rpc(fn, args) {
  const { data, error } = await sb().rpc(fn, { c: company, ...args })
  if (error) throw new Error(/Failed to fetch|Network request failed/i.test(error.message) ? 'No internet connection.' : error.message)
  return data
}

/** a call that takes one object, the company inside it (the saving calls: owner_voucher_save, owner_ledger_save…) */
export async function post(fn, p) {
  const { data, error } = await sb().rpc(fn, { p: { ...p, company } })
  if (error) throw new Error(/Failed to fetch|Network request failed/i.test(error.message) ? 'No internet connection.' : error.message)
  return data
}

// the last answer of each call, so a screen opens at once with what it showed before and then freshens
const memo = new Map()
/** run a call now and again whenever deps change; { data, error, loading, reload } */
export function useRpc(fn, args, deps = []) {
  const key = company + fn + JSON.stringify(args)
  const [st, setSt] = useState(() => ({ data: memo.get(key) ?? null, error: null, loading: true }))
  const seq = useRef(0)
  const load = useCallback(async () => {
    const n = ++seq.current
    setSt((x) => ({ ...x, loading: true, error: null }))
    try { const data = await rpc(fn, args); memo.set(key, data); if (n === seq.current) setSt({ data, error: null, loading: false }) }
    catch (e) { if (n === seq.current) setSt((x) => ({ ...x, error: e.message, loading: false })) }
  }, [key])
  useEffect(() => { setSt({ data: memo.get(key) ?? null, error: null, loading: true }); load() }, [key, ...deps])
  return { ...st, reload: load }
}

// ---------- money and dates ----------
/** Indian grouping, two decimals: 5,77,83,950.07 */
export function inr(paisa, dec = 2) {
  const n = Math.abs(Number(paisa) || 0) / 100
  const [i, f] = n.toFixed(dec).split('.')
  const last3 = i.slice(-3), rest = i.slice(0, -3)
  const g = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3
  return f ? `${g}.${f}` : g
}
export const drcr = (p) => (Number(p) < 0 ? 'Cr' : 'Dr')
/** "NPR 2,17,070.00 Dr" with the Dr / Cr coloured */
export function Amt({ p, size = 15, b = true, sign = true, color, style }) {
  const { c } = useTheme()
  const neg = Number(p) < 0
  return <T size={size} b={b} color={color || (neg ? c.alert : c.text)} style={style}>
    <T size={size * 0.72} mute b={false}>NPR </T>{inr(p)}{sign && Number(p) ? <T size={size * 0.75} b color={neg ? c.alert : c.ok}> {drcr(p)}</T> : null}
  </T>
}
export const qty = (thou, unit) => `${(Math.abs(Number(thou) || 0) / 1000).toLocaleString('en-IN')} ${unit || ''}`.trim()
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const bsDay = (ad) => (ad ? `${bsLong(ad)} ${WD[new Date(ad + 'T00:00:00').getDay()]}` : '')
export const BASE_LABEL = { sales: 'Sales', purchase: 'Purchase', receipt: 'Receipt', payment: 'Payment', contra: 'Contra', journal: 'Journal', credit_note: 'Credit Note',
  debit_note: 'Debit Note', delivery_note: 'Delivery Note', receipt_note: 'Receipt Note', stock_journal: 'Stock Journal', rejections_in: 'Rejections In',
  rejections_out: 'Rejections Out', material_in: 'Material In', material_out: 'Material Out', physical_stock: 'Physical Stock' }

// ---------- periods ----------
const monthOf = (ad) => { const b = toBS(ad); return { from: fromBS(b.y, b.m, 1), to: ad, label: `${BS_MONTHS[b.m - 1]} ${b.y}` } }
export function periodOf(kind, custom) {
  const t = todayISO(), fy = fiscalYear(t)
  if (kind === 'month') return { kind, ...monthOf(t), label: 'This month' }
  if (kind === 'last_year') { const p = fiscalYear(new Date(new Date(fy.from).getTime() - 86400000).toISOString().slice(0, 10)); return { kind, from: p.from, to: p.to, label: 'Last year ' + p.label } }
  if (kind === 'custom' && custom) return { kind, ...custom, label: `${bsLong(custom.from)} → ${bsLong(custom.to)}` }
  return { kind: 'year', from: fy.from, to: fy.to, label: 'This year ' + fy.label }
}

/** the period chip and its picker (This month, This year, Last year, or BS dates) */
export function PeriodPick({ value, onChange, style }) {
  const { c } = useTheme()
  const [open, setOpen] = useState(false)
  return <>
    <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={'Period: ' + value.label}
      style={[{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.chip, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 }, style]}>
      <T style={{ flex: 1 }}>🗓  {value.label}</T><T mute>▾</T>
    </Pressable>
    <PeriodSheet open={open} value={value} onClose={() => setOpen(false)} onPick={(p) => { setOpen(false); onChange(p) }} />
  </>
}

/** a box that shows its value and opens a list to pick from (year, month, day) */
export function Pick({ value, options, onPick, label, style }) {
  const { c } = useTheme()
  const [open, setOpen] = useState(false)
  const shown = options.find((o) => o[0] === value)?.[1] ?? String(value)
  return <>
    <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: ${shown}`}
      style={[{ flexDirection: 'row', alignItems: 'center', borderColor: c.line, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: c.card }, style]}>
      <T style={{ flex: 1 }} numberOfLines={1}>{shown}</T><T mute>⌄</T>
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={() => setOpen(false)} accessibilityLabel="Close" />
      <View style={{ position: 'absolute', left: 40, right: 40, top: '20%', maxHeight: '60%', backgroundColor: c.card, borderRadius: 14, paddingVertical: 6 }}>
        <T b style={{ paddingHorizontal: 16, paddingVertical: 10 }}>{label}</T>
        <FlatList data={options} keyExtractor={(o) => String(o[0])} initialScrollIndex={Math.max(0, options.findIndex((o) => o[0] === value))}
          getItemLayout={(_, i) => ({ length: 46, offset: 46 * i, index: i })}
          renderItem={({ item: o }) => <Pressable onPress={() => { setOpen(false); onPick(o[0]) }} accessibilityRole="button"
            style={{ height: 46, justifyContent: 'center', paddingHorizontal: 16, backgroundColor: o[0] === value ? c.chip : 'transparent' }}>
            <T b={o[0] === value}>{o[1]}</T></Pressable>} />
      </View>
    </Modal>
  </>
}

const YEARS = Array.from({ length: 12 }, (_, i) => 2078 + i)
function BsDate({ label, value, onChange }) {
  const b = toBS(value) || { y: 2083, m: 1, d: 1 }
  const set = (y, m, d) => { for (let dd = d; dd >= 28; dd--) { const ad = fromBS(y, m, dd); if (ad) return onChange(ad) } const ad = fromBS(y, m, d); if (ad) onChange(ad) }
  const days = Array.from({ length: 32 }, (_, i) => i + 1).filter((d) => d < 29 || fromBS(b.y, b.m, d))
  return <View style={{ marginTop: 12 }}>
    <T mute size={13}>{label}</T>
    <Row style={{ marginTop: 6 }}>
      <Pick label="Year" value={b.y} options={YEARS.map((y) => [y, String(y)])} onPick={(y) => set(y, b.m, b.d)} style={{ flex: 1.1, marginRight: 8 }} />
      <Pick label="Month" value={b.m} options={BS_MONTHS.map((m, i) => [i + 1, m])} onPick={(m) => set(b.y, m, b.d)} style={{ flex: 1.5, marginRight: 8 }} />
      <Pick label="Day" value={b.d} options={days.map((d) => [d, String(d)])} onPick={(d) => set(b.y, b.m, d)} style={{ flex: 0.9 }} />
    </Row>
  </View>
}

export function PeriodSheet({ open, value, onClose, onPick }) {
  const { c } = useTheme()
  const [from, setFrom] = useState(value.from), [to, setTo] = useState(value.to)
  useEffect(() => { if (open) { setFrom(value.from); setTo(value.to) } }, [open])
  return <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
    <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' }} onPress={onClose} accessibilityLabel="Close" />
    <View style={{ position: 'absolute', left: 16, right: 16, top: '18%', backgroundColor: c.card, borderRadius: 16, padding: 18 }}>
      <T b size={18}>Period</T>
      <View style={[S.wrap, { marginTop: 10 }]}>
        {['month', 'year', 'last_year'].map((k) => { const p = periodOf(k); return <Chip key={k} text={p.label} on={value.kind === k} onPress={() => onPick(p)} /> })}
      </View>
      <T b size={17} style={{ marginTop: 16 }}>Filter by BS date</T>
      <BsDate label="From" value={from} onChange={setFrom} />
      <BsDate label="To" value={to} onChange={setTo} />
      <Row style={{ justifyContent: 'flex-end', marginTop: 16 }}>
        <Btn title="Cancel" onPress={onClose} style={{ marginRight: 8 }} />
        <Btn kind="primary" title="Apply" disabled={from > to} onPress={() => onPick(periodOf('custom', { from, to }))} />
      </Row>
    </View>
  </Modal>
}

// ---------- pieces ----------
/** a grey block that pulses while the figures load */
const pulse = new Animated.Value(0.45)
let pulsing = false
function startPulse() {
  if (pulsing) return; pulsing = true
  Animated.loop(Animated.sequence([
    Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    Animated.timing(pulse, { toValue: 0.45, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true })])).start()
}
export function Skel({ w = '100%', h = 14, r = 6, style }) {
  const { c } = useTheme()
  useEffect(startPulse, [])
  return <Animated.View style={[{ width: w, height: h, borderRadius: r, backgroundColor: c.dark ? '#2a3346' : '#e3e7ee', opacity: pulse }, style]} />
}
/** the shape of a list while it loads: rows of name, line under it, figure on the right */
export function SkelRows({ n = 7, card }) {
  const { c } = useTheme()
  return <View accessibilityLabel="Loading" style={{ paddingHorizontal: 16 }}>{Array.from({ length: n }, (_, i) =>
    <View key={i} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, ...(card ? { backgroundColor: c.card, borderRadius: 14, paddingHorizontal: 14, marginBottom: 10 } : { borderBottomColor: c.line, borderBottomWidth: 1 }) }}>
      {card ? <Skel w={44} h={44} r={12} style={{ marginRight: 12 }} /> : null}
      <View style={{ flex: 1 }}><Skel w={`${55 + ((i * 17) % 30)}%`} h={15} /><Skel w="40%" h={11} style={{ marginTop: 8 }} /></View>
      <View style={{ alignItems: 'flex-end' }}><Skel w={80} h={15} /><Skel w={50} h={11} style={{ marginTop: 8 }} /></View>
    </View>)}</View>
}
/** the shape of the home screen while it loads */
export function SkelHome() {
  const { c } = useTheme()
  const box = { backgroundColor: c.card, borderRadius: 16, padding: 16, marginTop: 12 }
  return <View accessibilityLabel="Loading">
    <View style={box}><Row><Skel w={40} h={40} r={20} style={{ marginRight: 10 }} /><View style={{ flex: 1 }}><Skel w="45%" h={16} /><Skel w="60%" h={11} style={{ marginTop: 6 }} /></View></Row>
      <Skel w="55%" h={28} style={{ marginTop: 14 }} />
      <Row style={{ height: 110, alignItems: 'flex-end', marginTop: 14 }}>{[60, 90, 75, 100, 85, 40, 20, 20, 20, 20, 20, 20].map((h, i) => <View key={i} style={{ flex: 1, alignItems: 'center' }}><Skel w={14} h={h} r={4} /></View>)}</Row>
    </View>
    <Skel w="50%" h={20} style={{ marginTop: 24 }} />
    {[0, 1, 2].map((i) => <Row key={i} style={{ marginTop: 10 }}>{[0, 1].map((j) => <View key={j} style={[box, { flex: 1, marginTop: 0, marginHorizontal: 4, height: 100 }]}>
      <Row><Skel w={32} h={32} r={16} style={{ marginRight: 8 }} /><Skel w="55%" h={12} /></Row><Skel w="75%" h={18} style={{ marginTop: 16 }} /></View>)}</Row>)}
  </View>
}

export function Loading({ st, children, skeleton }) {
  const { c } = useTheme()
  if (st.data == null && st.loading) return skeleton === undefined ? <View style={{ paddingTop: 8 }}><SkelRows /></View> : skeleton
  if (st.data == null && st.error) return <View style={{ padding: 24 }}><T color={c.alert}>{st.error}</T><Btn title="Try again" onPress={st.reload} style={{ marginTop: 12 }} /></View>
  return <>
    {st.error ? <T size={12} color={c.alert} style={{ paddingHorizontal: 16, paddingTop: 6 }}>Couldn't refresh: {st.error}</T> : null}
    {children}
  </>
}

/** a card's title row, with its icon, a subtitle and "See all" */
export function CardHead({ icon, title, sub, onAll, tone }) {
  const { c } = useTheme()
  return <View style={[S.between, { marginBottom: 10 }]}>
    <Row style={{ flex: 1 }}>
      {icon ? <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: tone || c.chip, alignItems: 'center', justifyContent: 'center', marginRight: 10 }}><T size={18}>{icon}</T></View> : null}
      <View style={{ flex: 1 }}><T b size={17}>{title}</T>{sub ? <T mute size={12}>{sub}</T> : null}</View>
    </Row>
    {onAll ? <Pressable onPress={onAll} accessibilityRole="button" accessibilityLabel={'See all ' + title} hitSlop={10}><T b color={c.red}>See all →</T></Pressable> : null}
  </View>
}

/** a numbered row: 01 Name ……… amount › */
export function RankRow({ n, name, right, onPress, first }) {
  const { c } = useTheme()
  const tint = ['#fdf0b3', '#e8ecf3', '#f6e1cf'][n - 1] || c.chip
  return <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={name}
    style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 6, borderRadius: 10, backgroundColor: first ? (c.dark ? '#1b2437' : '#faf7f2') : 'transparent' }}>
    <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c.dark ? c.chip : tint, alignItems: 'center', justifyContent: 'center', marginRight: 10 }}><T b size={12}>{String(n).padStart(2, '0')}</T></View>
    <T style={{ flex: 1, marginRight: 8 }} numberOfLines={2}>{name}</T>
    {right}
    {onPress ? <T mute style={{ marginLeft: 6 }}>›</T> : null}
  </Pressable>
}

/** a tappable tile: label, figure, a line under it */
export function Tile({ icon, label, children, note, onPress, tone, style }) {
  const { c } = useTheme()
  return <Card onPress={onPress} accessibilityLabel={label} style={[{ flex: 1, marginHorizontal: 4, minHeight: 104 }, style]}>
    <Row style={{ marginBottom: 8 }}>
      {icon ? <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: tone || c.chip, alignItems: 'center', justifyContent: 'center', marginRight: 8 }}><T>{icon}</T></View> : null}
      <T mute size={13} style={{ flex: 1 }} numberOfLines={2}>{label}</T>{onPress ? <T mute>›</T> : null}
    </Row>
    {children}
    {note ? <T mute size={12} style={{ marginTop: 4 }}>{note}</T> : null}
  </Card>
}

export function Section({ icon, title, sub }) {
  return <Row style={{ marginTop: 22, marginBottom: 8 }}>
    {icon ? <T size={22} style={{ marginRight: 10 }}>{icon}</T> : null}
    <View style={{ flex: 1 }}><T b size={20}>{title}</T>{sub ? <T mute size={13}>{sub}</T> : null}</View>
  </Row>
}

export const shareText = (message) => Share.share({ message }).catch(() => {})
export const waPhone = (phone) => {
  const raw = String(phone || '').trim(), d = raw.replace(/\D/g, '')
  if (!d) return ''
  if (raw.startsWith('+') || d.startsWith('977')) return d
  return d.length === 10 ? '977' + d : d
}
export function Scroll({ children, onRefresh, refreshing }) {
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">{children}</ScrollView>
}
