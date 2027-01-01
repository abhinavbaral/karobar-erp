// The owner's Settings: who he is, when the books last sent, the company, his other companies, who has a login,
// how orders are approved, which parts of the salesman app the salesmen get, the home screen's cards, appearance.
import { useEffect, useState } from 'react'
import { View, Pressable, ScrollView, Switch, Alert, Linking } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { FEATURES } from '../../../shared/store/features.js'
import * as cloud from '../cloud.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Chip, Row, useTheme, s as S } from '../ui.js'
import { useRpc, rpc, Loading, SkelRows, inr, bsDay, ownerCompanyName } from './common.js'
import { TILES, useTiles, setTile, resetTiles } from './tiles.js'
import app from '../../app.json'

/** "5 minutes ago", "3 days ago" */
export function ago(at) {
  if (!at) return 'never'
  const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60); if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.round(h / 24); return `${d} day${d === 1 ? '' : 's'} ago`
}

/** the line under the company name in the header: when the books last sent anything */
export function SyncedLine() {
  const { c } = useTheme()
  const q = useRpc('owner_settings_info', {}, [])
  useEffect(() => { const t = setInterval(q.reload, 120000); return () => clearInterval(t) }, [])
  const at = q.data?.books_at
  if (!q.data) return null
  const old = !at || Date.now() - new Date(at).getTime() > 2 * 86400000
  return <T size={12} color={old ? c.warn : c.ok}>● <T size={12} mute>Books synced {ago(at)}</T></T>
}

const ROLE = { owner: 'Owner', supervisor: 'Supervisor', accountant: 'Accountant', billing: 'Billing', store: 'Store', salesman: 'Salesman' }
const STEP = { review: 'approves', pack: 'packs', bill: 'bills', deliver: 'delivers' }

function Head({ children }) { return <T mute b size={12} style={{ letterSpacing: 1.5, marginTop: 22, marginBottom: 8 }}>{children}</T> }
function Line({ icon, label, value, onPress, right, last }) {
  const { c } = useTheme()
  return <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={label + (value ? ': ' + value : '')}
    style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomColor: c.line, borderBottomWidth: last ? 0 : 1 }}>
    {icon ? <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><T size={17}>{icon}</T></View> : null}
    <View style={{ flex: 1 }}><T mute size={12}>{label}</T>{value ? <T b size={15}>{value}</T> : null}</View>
    {right}{onPress && !right ? <T mute size={18}>›</T> : null}
  </Pressable>
}
function Box({ children }) { const { c } = useTheme(); return <View style={{ backgroundColor: c.card, borderRadius: 16, borderColor: c.line, borderWidth: 1, paddingHorizontal: 14 }}>{children}</View> }
function Fold({ icon, title, sub, children, open: o0 = false }) {
  const [open, setOpen] = useState(o0)
  return <Box>
    <Line icon={icon} label={title} value={sub} onPress={() => setOpen(!open)} right={<T mute size={18}>{open ? '⌃' : '⌄'}</T>} last={!open} />
    {open ? <View style={{ paddingBottom: 6 }}>{children}</View> : null}
  </Box>
}
function Toggle({ label, sub, on, onChange, last }) {
  const { c } = useTheme()
  return <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomColor: c.line, borderBottomWidth: last ? 0 : 1 }}>
    <View style={{ flex: 1, marginRight: 8 }}><T>{label}</T>{sub ? <T mute size={12}>{sub}</T> : null}</View>
    <Switch value={on} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: '#f3b7bc', false: c.line }} thumbColor={on ? c.red : '#f4f4f4'} />
  </View>
}

export function OwnerSettings({ onSignOut, onCompany, companyName, companyId }) {
  const { mode, setMode, c } = useTheme(), { state: st, setToast } = useStore(), nav = useNav()
  const q = useRpc('owner_settings_info', {}, [])
  const d = q.data || {}
  const [cos, setCos] = useState([])
  useEffect(() => { cloud.myCompanies().then((x) => setCos(x.filter((y) => y.role === 'owner' || y.role === 'salesman'))).catch(() => {}) }, [])
  const tiles = useTiles()
  const [feats, setFeats] = useState(null)
  const F = feats || d.app_features || st.appFeatures || {}
  const setFeat = async (k, on) => {
    const next = { ...F }; if (on) delete next[k]; else next[k] = false
    setFeats(next)
    try { await rpc('save_app_features', { f: next }); setToast?.({ ok: true, text: `${FEATURES.find((x) => x[0] === k)[1]} ${on ? 'on' : 'off'} for salesmen` }) }
    catch (e) { setFeats(null); setToast?.({ ok: false, text: e.message }) }
  }
  const co = st.company || {}
  const name = co.name || companyName || ownerCompanyName()
  const offCount = FEATURES.filter(([k]) => F[k] === false).length
  const route = Array.isArray(d.order_route) ? d.order_route : (st.orderRoute || [])
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={26}>Settings</T>
    <Head>PROFILE</Head>
    <Box>
      <Line icon="👤" label="Signed in as" value={d.me?.email || '…'} />
      <Line icon="🛡" label="Role" value={ROLE[d.me?.role] || 'Owner'} last />
    </Box>

    <Head>DATA SYNC</Head>
    <Box>
      <Line icon="⟳" label="Books last sent" value={d.books_at ? `${ago(d.books_at)} · ${bsDay(String(d.books_at).slice(0, 10))}` : q.loading ? '…' : 'Nothing from the books yet'} />
      <Line icon="📒" label="In the cloud" value={d.ledgers != null ? `${d.books_vouchers} vouchers from the books · ${d.ledgers} ledgers · ${d.items} parts` : '…'} />
      <Line icon="📱" label="Made in the app and on the website" value={d.app_at ? 'last ' + ago(d.app_at) : 'none yet'}
        right={<Btn small kind="primary" title="Refresh" onPress={q.reload} />} last />
    </Box>
    <T mute size={12} style={{ marginTop: 6 }}>The books send each voucher the moment it is saved on the computer. If this is old, the books haven't been opened there, or that computer has no internet.</T>

    <Head>COMPANY INFORMATION</Head>
    <Box>
      <Line icon="🏢" label="Company name" value={name} />
      {co.address ? <Line icon="📍" label="Address" value={co.address} /> : null}
      {co.phone ? <Line icon="📞" label="Telephone" value={co.phone} onPress={() => Linking.openURL('tel:' + co.phone)} /> : null}
      {co.email ? <Line icon="✉" label="Email" value={co.email} /> : null}
      {co.pan ? <Line icon="🧾" label="PAN / VAT no." value={co.pan} /> : null}
      {d.company?.code ? <Line icon="🔤" label="Company code" value={`${d.company.code} · staff sign in as name.${d.company.code}`} /> : null}
      <Line icon="#" label="Company ID" value={(companyId || d.company?.id || '').slice(0, 8).toUpperCase()} last />
    </Box>
    <T mute size={12} style={{ marginTop: 6 }}>Change these on the website: Company → Company profile.</T>

    {cos.length > 0 && <><Head>LINKED COMPANIES</Head>
      <Box>{cos.map((x, i) => <Line key={x.id} icon="🏬" label={x.role === 'owner' ? 'Owner' : 'Salesman'} value={x.name} last={i === cos.length - 1}
        onPress={x.id === companyId ? undefined : () => Alert.alert('Open ' + x.name + '?', 'The app switches to that company.', [{ text: 'No', style: 'cancel' }, { text: 'Open', onPress: () => onCompany?.(x) }])}
        right={x.id === companyId ? <T b color={c.ok}>✓ open</T> : undefined} />)}</Box></>}

    <Head>TEAM</Head>
    <View style={{ gap: 10 }}>
      <Fold icon="👥" title="Company access" sub={d.members ? `${d.members.length} logins` : '…'}>
        <Loading st={q} skeleton={<SkelRows n={3} />}>{(d.members || []).map((m, i) => <View key={m.login} style={[S.between, { paddingVertical: 8, borderTopColor: c.line, borderTopWidth: i ? 1 : 0 }]}>
          <View style={{ flex: 1 }}><T b>{m.login}</T>{m.salesman ? <T mute size={12}>Salesman {m.salesman}</T> : null}</View><T mute>{ROLE[m.role] || m.role}</T></View>)}</Loading>
        <T mute size={12} style={{ marginTop: 6 }}>Add a login, change a role or a password on the website: People.</T>
      </Fold>
      <Fold icon="✅" title="Approvals" sub={route.length ? route.map((r) => ROLE[r.role] || r.role).join(' → ') : 'how an order moves'}>
        {route.map((r, i) => <View key={r.id || i} style={{ paddingVertical: 6 }}><T>{i + 1}. {ROLE[r.role] || r.role} {STEP[r.kind] || r.kind}{r.when && r.when !== 'always' ? ` (only ${r.when})` : ''}</T></View>)}
        {d.discount_limit != null ? <T mute size={12} style={{ marginTop: 4 }}>A discount above {Number(d.discount_limit)}% needs you.</T> : null}
        <T mute size={12} style={{ marginTop: 4 }}>Change the route on the website: Sales → Settings.</T>
      </Fold>
      <Fold icon="📲" title="Salesman app" sub={offCount ? `${offCount} part${offCount === 1 ? '' : 's'} turned off` : 'Everything on'}>
        <T mute size={12} style={{ marginBottom: 4 }}>Turn off what the salesmen should not use or see. It changes on their phones in a moment.</T>
        {FEATURES.map(([k, l, sub], i) => <Toggle key={k} label={l} sub={sub} on={F[k] !== false} onChange={(on) => setFeat(k, on)} last={i === FEATURES.length - 1} />)}
      </Fold>
    </View>

    <Head>HOME SCREEN</Head>
    <Fold icon="🏠" title="Home screen cards" sub={tiles.hidden.size ? `${tiles.hidden.size} hidden` : 'All cards visible'}>
      {TILES.map(([k, l], i) => <Toggle key={k} label={l} on={tiles.on(k)} onChange={(on) => setTile(k, on)} last={i === TILES.length - 1} />)}
      <Btn title="Reset to default" onPress={resetTiles} style={{ marginTop: 10, marginBottom: 6 }} />
    </Fold>

    <Head>APPEARANCE</Head>
    <Box><View style={[S.wrap, { paddingVertical: 12 }]}>{[['system', 'Phone setting'], ['light', 'Light'], ['dark', 'Dark']].map(([m, l]) => <Chip key={m} text={l} on={mode === m} onPress={() => setMode(m)} />)}</View></Box>

    <Pressable onPress={() => Alert.alert('Sign out?', 'You will need your email and password to open the app again.', [{ text: 'No', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: onSignOut }])}
      accessibilityRole="button" style={{ marginTop: 26, borderColor: c.red, borderWidth: 1.5, borderRadius: 14, paddingVertical: 14, alignItems: 'center' }}>
      <T b color={c.red} size={16}>⇥  Sign out</T>
    </Pressable>
    <T mute size={12} style={{ textAlign: 'center', marginTop: 14 }}>Karobar Khata v{app.expo.version}</T>
  </ScrollView>
}
