// Karobar Khata mobile app (Expo / React Native) — for salesmen.
// A salesman signs in with the login the owner made for him (People on the office website). The app then works on the
// company's cloud data: his route, check-ins, orders and their approval, collections, expenses and stock all come from
// and go to the cloud, through the same code the website uses (web/src/sync). Owners, supervisors and the office use
// the website.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { NavCtx, useNav } from './src/nav.js'
import { View, Pressable, Text, TextInput, BackHandler, Modal, FlatList, useColorScheme, ActivityIndicator, Platform, KeyboardAvoidingView, Alert, AppState } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { StoreProvider, useStore, hydrate } from '../shared/store/store.jsx'
import { ThemeCtx, LIGHT, DARK, useTheme, T, Card, Btn, s as S } from './src/ui.js'
import * as cloud from './src/cloud.js'
import { loadSales, inject, cloudActions, watchSales, watchCompany } from '../web/src/sync/sales.js'
import MyDay from './src/screens/MyDay.js'
import Orders, { OrderView } from './src/screens/Orders.js'
import OrderEditor from './src/screens/OrderEditor.js'
import Customers, { CustomerView } from './src/screens/Customers.js'
import Stock from './src/screens/Stock.js'
import Money from './src/screens/Money.js'
import Reports, { Report, Earnings } from './src/screens/Reports.js'
import { Bills, Receipts, InactiveItems, ProductSales, PayDays } from './src/screens/Insight.js'
import { TodayOrders, TodayCollections } from './src/screens/Today.js'
import { NewShop, GoodsBack } from './src/screens/FieldExtras.js'
import OwnerHome from './src/owner/Home.js'
import { OwnerStatement, OwnerGroup, OwnerVoucher, OwnerCashflow } from './src/owner/Statement.js'
import { OwnerOutstanding, OwnerParty, OwnerReminders } from './src/owner/Outstanding.js'
import { OwnerPL } from './src/owner/PL.js'
import { OwnerList, OwnerItem, OwnerPOs } from './src/owner/Lists.js'
import { OwnerApprovals, waitingForOwner } from './src/owner/Approvals.js'
import { OwnerDaybook, OwnerMoney, OwnerSalesmen, OwnerSalesman, OwnerReports, OwnerSettings } from './src/owner/Tabs.js'
import { setOwnerCompany } from './src/owner/common.js'
import { feat } from '../shared/store/features.js'
import { OwnerPurchase } from './src/owner/Purchase.js'
import { SyncedLine } from './src/owner/Settings.js'
import { OwnerLedgers, OwnerGroups, OwnerGroupSummary, OwnerBS, OwnerRatios, OwnerFsn, OwnerFatbari, OwnerAnnex } from './src/owner/Reports.js'
import { OwnerCreate, OwnerPickParty, OwnerJournal, OwnerLedgerNew, OwnerGroupNew, OwnerConfirm } from './src/owner/Transactions.js'

const THEME_KEY = 'karobar-salesman:theme', CACHE_KEY = 'karobar-salesman:cloud-copy', LAST_CO = 'karobar-salesman:company', AUTH_KEY = 'kk.auth'
const TABS = [['day', 'My day', '◎'], ['orders', 'Orders', '▤'], ['money', 'Money', '₨'], ['customers', 'Shops', '◉'], ['reports', 'Reports', '▥'], ['stock', 'Stock', '▣']]
// the parts of the salesman app the owner can turn off (Settings → Salesman app on the owner's phone)
const TAB_NEEDS = { orders: ['orders'], money: ['collect', 'expenses'], reports: ['reports'], stock: ['stock'] }
const PAGE_NEEDS = { newOrder: ['orders'], todayOrders: ['orders'], money: ['collect', 'expenses'], receipts: ['collect'], todayCollections: ['collect'], bills: ['balances'], payDays: ['balances'],
  goodsBack: ['goods_back'], newShop: ['new_shop'], report: ['reports'], earnings: ['reports'], productSales: ['reports'], inactiveItems: ['reports'] }
const allowed = (st, needs) => !needs || needs.some(k => feat(st, k))
const Off = () => { const { c } = useTheme(); return <View style={{ flex: 1, padding: 32, justifyContent: 'center' }}><Text style={{ color: c.text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>Turned off</Text>
  <Text style={{ color: c.mute, textAlign: 'center', marginTop: 8 }}>The owner has turned this part of the app off for salesmen.</Text></View> }
const ROOTS = { day: MyDay, orders: Orders, money: Money, customers: Customers, reports: Reports, stock: Stock }
// the owner: the whole company, the way that Tally companion apps show it, every figure opening the one behind it
const OWNER_TABS = [['home', 'Home', '⌂'], ['txn', 'Transactions', '▤'], ['salesmen', 'Salesmen', '◉'], ['reports', 'Reports', '▥'], ['settings', 'Settings', '⚙']]
const OWNER_PAGES = { ownerLedgers: OwnerLedgers, ownerGroups: OwnerGroups, ownerGroupSummary: OwnerGroupSummary, ownerBS: OwnerBS, ownerRatios: OwnerRatios, ownerFsn: OwnerFsn, ownerFatbari: OwnerFatbari, ownerAnnex: OwnerAnnex, ownerPurchase: OwnerPurchase, ownerDaybook: OwnerDaybook, ownerCreate: OwnerCreate, ownerPickParty: OwnerPickParty, ownerJournal: OwnerJournal, ownerLedgerNew: OwnerLedgerNew, ownerGroupNew: OwnerGroupNew, ownerConfirm: OwnerConfirm, ownerStatement: OwnerStatement, ownerGroup: OwnerGroup, ownerVoucher: OwnerVoucher, ownerCashflow: OwnerCashflow, ownerOutstanding: OwnerOutstanding,
  ownerParty: OwnerParty, ownerReminders: OwnerReminders, ownerPL: OwnerPL, ownerList: OwnerList, ownerItem: OwnerItem, ownerPOs: OwnerPOs, ownerApprovals: OwnerApprovals,
  ownerDaybook: OwnerDaybook, ownerMoney: OwnerMoney, ownerSalesman: OwnerSalesman, ownerOrders: Orders, stock: Stock }
const PAGES = { ...OWNER_PAGES, order: OrderView, newOrder: OrderEditor, customer: CustomerView, money: Money, bills: Bills, receipts: Receipts, inactiveItems: InactiveItems, report: Report, earnings: Earnings, productSales: ProductSales, payDays: PayDays, todayOrders: TodayOrders, todayCollections: TodayCollections, newShop: NewShop, goodsBack: GoodsBack }

// the phone keeps a copy of the last cloud data, only to show something when there's no internet (it is never sent back)
let saveTimer = null
const persist = {
  save: st => { clearTimeout(saveTimer); saveTimer = setTimeout(() => AsyncStorage.setItem(CACHE_KEY, JSON.stringify(st)).catch(() => {}), 1500) },
  saveUser: () => {},
}

export default function App() {
  const sys = useColorScheme()
  const [mode, setModeRaw] = useState('system')
  useEffect(() => { AsyncStorage.getItem(THEME_KEY).then(th => { if (th) setModeRaw(th) }).catch(() => {}) }, [])
  const setMode = m => { setModeRaw(m); AsyncStorage.setItem(THEME_KEY, m).catch(() => {}) }
  const c = (mode === 'system' ? sys === 'dark' : mode === 'dark') ? DARK : LIGHT
  const theme = useMemo(() => ({ c, mode, setMode }), [c, mode])
  return <SafeAreaProvider><ThemeCtx.Provider value={theme}>
    <StatusBar style={c.dark ? 'light' : 'dark'} backgroundColor={c.card} />
    <Gate />
  </ThemeCtx.Provider></SafeAreaProvider>
}

const Splash = ({ text }) => <View style={{ flex: 1, backgroundColor: '#012766', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
  <ActivityIndicator color="#fff" size="large" />{text ? <Text style={{ color: '#c7d3ee', marginTop: 14, textAlign: 'center' }}>{text}</Text> : null}</View>

/** signed in? → which company → the salesman this login is → his data from the cloud */
function Gate() {
  const [step, setStep] = useState({ name: 'boot' }) // boot | signin | pick | load | problem | ready
  const start = useCallback(async () => {
    setStep({ name: 'boot' })
    // Once signed in, a salesman stays signed in until he signs out himself: no internet, an expired token that
    // can't be refreshed right now, the app closed or the phone restarted never show the sign-in screen again.
    let ses = null, kept = null
    try { ses = await cloud.session() } catch { /* no internet */ }
    if (!ses) kept = await AsyncStorage.getItem(AUTH_KEY).catch(() => null)
    if (!ses && !kept) return setStep({ name: 'signin' })
    const last = await AsyncStorage.getItem(LAST_CO).then(x => x && JSON.parse(x)).catch(() => null)
    if (!ses) return last ? setStep({ name: 'load', co: last }) : setStep({ name: 'problem', text: 'No internet. Connect once to open the app.', retry: true })
    try {
      // salesmen, and owners (their own screens); the rest of the office works on the website
      const cos = (await cloud.myCompanies()).filter(x => x.role === 'salesman' || x.role === 'owner')
      if (!cos.length) return setStep({ name: 'problem', text: 'This login isn\'t a salesman or an owner in any company. The office (supervisor, store, billing, accounts) works on the website.', signOut: true })
      if (cos.length > 1) return setStep({ name: 'pick', cos })
      setStep({ name: 'load', co: cos[0] })
    } catch (e) { setStep(last ? { name: 'load', co: last } : { name: 'problem', text: e.message, retry: true }) }
  }, [])
  useEffect(() => { start() }, [start])
  const signOutNow = async () => { await cloud.signOut().catch(() => {}); await AsyncStorage.multiRemove([CACHE_KEY, LAST_CO]).catch(() => {}); start() }
  // signing out is for leaving the job or handing the phone over: asked first, so it isn't done by mistake
  const out = () => Alert.alert('Do you want to quit the job?', 'Sign out only if you are leaving the job or giving this phone to someone else. You stay signed in otherwise, even when the app is closed or the phone is off.',
    [{ text: 'No', style: 'cancel' }, { text: 'Yes, sign out', style: 'destructive', onPress: signOutNow }], { cancelable: true })
  useEffect(() => { if (step.name === 'load' && step.co) AsyncStorage.setItem(LAST_CO, JSON.stringify(step.co)).catch(() => {}) }, [step])

  if (step.name === 'boot') return <Splash />
  if (step.name === 'signin') return <SignIn onDone={start} />
  if (step.name === 'pick') return <PickCompany cos={step.cos} onPick={co => setStep({ name: 'load', co })} onOut={out} />
  if (step.name === 'problem') return <Problem text={step.text} onRetry={step.retry ? start : null} onOut={step.signOut ? signOutNow : out} />
  if (step.name === 'load') return <Loader co={step.co} onReady={r => setStep({ name: 'ready', ...r })} onProblem={(text, retry) => setStep({ name: 'problem', text, retry })} />
  return <StoreProvider initialState={step.state} initialUser={step.me} persist={persist}>
    <CloudLink co={step.co} me={step.me} />
    <Shell key={step.me + step.co.id} onSwitch={step.co.role === 'owner' ? signOutNow : out} co={step.co} onCompany={x => setStep({ name: 'load', co: x })} />
  </StoreProvider>
}

function SignIn({ onDone }) {
  const [login, setLogin] = useState(''), [pw, setPw] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const go = async () => {
    if (!login.trim() || !pw) { setErr('Enter your username and password.'); return }
    setBusy(true); setErr('')
    try { await cloud.signIn(login, pw); onDone() } catch (e) { setErr(e.message); setBusy(false) }
  }
  const box = { backgroundColor: '#fff', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, color: '#101828', marginTop: 6 }
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#012766' }}>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, padding: 24, justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 32 }}>
        <View style={{ width: 44, height: 44, borderRadius: 10, backgroundColor: '#c8102e', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }}>KK</Text></View>
        <View><Text style={{ color: '#fff', fontSize: 19, fontWeight: '700' }}>Karobar Khata</Text><Text style={{ color: '#c7d3ee' }}>For owners and salesmen</Text></View>
      </View>
      <Text style={{ color: '#fff', fontSize: 26, fontWeight: '700' }}>Sign in</Text>
      <Text style={{ color: '#c7d3ee', marginTop: 6, marginBottom: 18 }}>Salesmen: the username the owner made for you, with your company's code on the end (like shiva.ead), and your password. Owner: your email and password, as on the website.</Text>
      <Text style={{ color: '#c7d3ee' }}>Username or email</Text>
      <TextInput value={login} onChangeText={setLogin} autoCapitalize="none" autoCorrect={false} textContentType="username" autoComplete="username" style={box} accessibilityLabel="Username or email" returnKeyType="next" keyboardType="email-address" />
      <Text style={{ color: '#c7d3ee', marginTop: 14 }}>Password</Text>
      <TextInput value={pw} onChangeText={setPw} secureTextEntry textContentType="password" autoComplete="password" style={box} accessibilityLabel="Password" returnKeyType="go" onSubmitEditing={go} />
      {err ? <Text style={{ color: '#ffb4b4', marginTop: 12, fontWeight: '600' }} accessibilityLiveRegion="polite">{err}</Text> : null}
      <Pressable onPress={go} disabled={busy} accessibilityRole="button" accessibilityLabel="Sign in"
        style={{ backgroundColor: '#c8102e', borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 22, opacity: busy ? 0.6 : 1 }}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '700', fontSize: 17 }}>Sign in</Text>}
      </Pressable>
      <Text style={{ color: '#8fa3cc', marginTop: 18, fontSize: 13 }}>Forgot it? Ask the owner to set a new password for you (People, on the website).</Text>
    </KeyboardAvoidingView>
  </SafeAreaView>
}

function PickCompany({ cos, onPick, onOut }) {
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#012766' }}>
    <FlatList contentContainerStyle={{ padding: 20, paddingTop: 48 }} data={cos} keyExtractor={x => x.id}
      ListHeaderComponent={<Text style={{ color: '#fff', fontSize: 24, fontWeight: '700', marginBottom: 16 }}>Which company?</Text>}
      renderItem={({ item }) => <Card onPress={() => onPick(item)} accessibilityLabel={item.name}><T b size={17}>{item.name}</T></Card>}
      ListFooterComponent={<Btn title="Sign out" onPress={onOut} style={{ marginTop: 12 }} />} />
  </SafeAreaView>
}

function Problem({ text, onRetry, onOut }) {
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#012766', padding: 24, justifyContent: 'center' }}>
    <Text style={{ color: '#fff', fontSize: 20, fontWeight: '700', marginBottom: 10 }}>Can't open the app yet</Text>
    <Text style={{ color: '#c7d3ee', fontSize: 16, lineHeight: 22 }}>{text}</Text>
    {onRetry && <Pressable onPress={onRetry} accessibilityRole="button" style={{ backgroundColor: '#c8102e', borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 22 }}><Text style={{ color: '#fff', fontWeight: '700' }}>Try again</Text></Pressable>}
    <Pressable onPress={onOut} accessibilityRole="button" style={{ paddingVertical: 13, alignItems: 'center', marginTop: 10 }}><Text style={{ color: '#c7d3ee', fontWeight: '600' }}>Sign out</Text></Pressable>
  </SafeAreaView>
}

/** the company's data and this salesman's place in it; offline, the last copy on the phone */
function Loader({ co, onReady, onProblem }) {
  useEffect(() => {
    let gone = false
    ;(async () => {
      try {
        setOwnerCompany(co.id, co.name)
        if (co.role === 'owner') { // the owner: the board as the owner sees it on the website
          const [og, c] = await Promise.all([cloud.loadOg(co.id), loadSales(co.id)])
          if (gone) return
          return onReady({ co, me: 'u1', state: inject(hydrate(og ? JSON.stringify(og) : null), c, 'u1') })
        }
        const [og, link] = await Promise.all([cloud.loadOg(co.id), cloud.mySalesman(co.id)])
        const base = hydrate(og ? JSON.stringify(og) : null)
        const mine = link && (base.salesmen || []).find(m => m.name.trim().toLowerCase() === link.name.trim().toLowerCase())
        if (!link) return !gone && onProblem('This login isn\'t linked to a salesman yet. Ask the owner: on the website, People → your login → "Which salesman".', true)
        if (!mine) return !gone && onProblem(`The salesman "${link.name}" isn't on the Salesmen list of ${co.name}. Ask the owner to add him there with the same name.`, true)
        const c = await loadSales(co.id)
        if (gone) return
        onReady({ co, me: mine.id, state: inject(base, c, mine.id) })
      } catch (e) {
        const raw = await AsyncStorage.getItem(CACHE_KEY).catch(() => null)
        if (raw && !gone) {
          try { const st = JSON.parse(raw), me = st._me; if (me) { setOwnerCompany(co.id, co.name); return onReady({ co, me, state: st, offline: true }) } } catch { /* bad copy */ }
        }
        if (!gone) onProblem(e.message, true)
      }
    })()
    return () => { gone = true }
  }, [co.id])
  return <Splash text={`Opening ${co.name}…`} />
}

/** every action goes to the cloud; others' changes (approvals, invoices, stock) come in by themselves */
function CloudLink({ co, me }) {
  const { patch, setOverrides, setToast } = useStore()
  const meRef = useRef(me); meRef.current = me
  useEffect(() => {
    let gone = false, off = () => {}, offCo = () => {}, busy = null
    // the whole picture again, the office's business data included (routes, shops, salesmen, targets), so a change
    // made at the office reaches the phone in a moment — nothing in the app is fixed when it is built
    const reload = () => {
      if (busy) return busy
      busy = (async () => {
        const [og, c] = await Promise.all([cloud.loadOg(co.id), loadSales(co.id)])
        if (gone) return
        const base = hydrate(og ? JSON.stringify(og) : null)
        patch(() => ({ ...inject(base, c, meRef.current), _me: meRef.current }))
      })().finally(() => { busy = null })
      return busy
    }
    patch(st => ({ ...st, _me: me }))
    setOverrides(cloudActions(co.id, reload))
    const again = () => reload().catch(() => {})
    cloud.session().then(ses => { if (!gone) off = watchSales(co.id, ses?.user?.id, again) })
    offCo = watchCompany(co.id, again)
    // back to the front (from WhatsApp, the dialer, the lock screen): a fresh copy; and a slow refresh as a safety net
    const sub = AppState.addEventListener('change', st => { if (st === 'active') again() })
    const t = setInterval(again, 60000)
    return () => { gone = true; off(); offCo(); sub.remove(); clearInterval(t); setOverrides(null) }
  }, [co.id])
  return null
}

function Shell({ onSwitch, co, onCompany }) {
  const { c } = useTheme(), { state, user, toast, setToast } = useStore()
  const owner = user.role === 'Owner'
  const home = owner ? 'home' : 'day', tabs = owner ? OWNER_TABS : TABS.filter(([id]) => allowed(state, TAB_NEEDS[id]))
  const roots = useMemo(() => owner ? { home: OwnerHome, txn: OwnerDaybook, salesmen: OwnerSalesmen, reports: OwnerReports,
    settings: () => <OwnerSettings companyName={co?.name} companyId={co?.id} onSignOut={onSwitch} onCompany={onCompany} /> } : ROOTS, [owner, co?.name, co?.id])
  const badge = owner ? { home: waitingForOwner(state, user).total } : {}
  const [tab, setTab] = useState(home)
  const [stack, setStack] = useState([]) // pages opened on top of the tab: [{ name, props }]
  const [sheet, setSheet] = useState(null) // 'notes' | 'me'
  const push = useCallback((name, props = {}) => setStack(x => [...x, { name, props }]), [])
  const pop = useCallback(() => setStack(x => x.slice(0, -1)), [])
  const goTab = useCallback(t => { setTab(t); setStack([]) }, [])
  const nav = useMemo(() => ({ push, pop, goTab, tab }), [push, pop, goTab, tab])

  // Android back: close a sheet, then a page, then go to the first tab, then leave the app
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheet) { setSheet(null); return true }
      if (stack.length) { pop(); return true }
      if (tab !== home) { goTab(home); return true }
      return false
    })
    return () => sub.remove()
  }, [sheet, stack, tab])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t) }, [toast])

  const top = stack[stack.length - 1]
  const can = owner || (top ? allowed(state, PAGE_NEEDS[top.name]) : allowed(state, TAB_NEEDS[tab]))
  const Screen = !can ? Off : top ? PAGES[top.name] : roots[tab]
  return <NavCtx.Provider value={nav}>
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: c.bg }}>
      <Header onNotes={() => setSheet('notes')} onMe={() => owner ? goTab('settings') : setSheet('me')} back={top ? pop : null} title={owner ? co?.name : null} sub={owner ? <SyncedLine /> : null} />
      <View style={{ flex: 1 }}><Screen key={(top ? top.name + JSON.stringify(top.props) : tab) + stack.length} {...(top?.props || {})} /></View>
      {toast && <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, bottom: 86, backgroundColor: toast.ok ? '#101828' : c.alert, borderRadius: 10, padding: 12 }}>
        <Text style={{ color: '#fff', textAlign: 'center' }} accessibilityLiveRegion="polite">{toast.text}</Text></View>}
      <TabBar tabs={tabs} badge={badge} tab={tab} onTab={goTab} />
    </SafeAreaView>
    <Notes open={sheet === 'notes'} onClose={() => setSheet(null)} />
    <Me open={sheet === 'me'} onClose={() => setSheet(null)} onSwitch={() => { setSheet(null); onSwitch() }} name={user.name} />
  </NavCtx.Provider>
}

function Header({ onNotes, onMe, back, title, sub }) {
  const { c } = useTheme(), { state, user } = useStore()
  const unread = (state.notifications || []).filter(n => n.to === user.id && !n.read).length
  const initials = user.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
  return <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.card, borderBottomColor: c.line, borderBottomWidth: 1 }}>
    {back ? <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" style={{ padding: 8, marginRight: 4 }}><Text style={{ color: c.text, fontSize: 22 }}>‹</Text></Pressable> : null}
    <View style={{ flex: 1 }}><Text style={{ color: c.text, fontWeight: '700', fontSize: 17 }} numberOfLines={1}>{title || 'Karobar Khata'}</Text>{sub}</View>
    <Pressable onPress={onNotes} accessibilityRole="button" accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'} style={{ padding: 8 }}>
      <Text style={{ fontSize: 20, color: c.text }}>🔔</Text>
      {unread > 0 && <View style={{ position: 'absolute', right: 2, top: 2, backgroundColor: c.red, borderRadius: 9, minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{unread}</Text></View>}
    </Pressable>
    <Pressable onPress={onMe} accessibilityRole="button" accessibilityLabel={'Signed in as ' + user.name} style={{ marginLeft: 6, width: 36, height: 36, borderRadius: 18, backgroundColor: c.navy, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '700' }}>{initials}</Text>
    </Pressable>
  </View>
}

function TabBar({ tabs, badge, tab, onTab }) {
  const { c } = useTheme()
  return <SafeAreaView edges={['bottom']} style={{ backgroundColor: c.card, borderTopColor: c.line, borderTopWidth: 1 }}>
    <View style={{ flexDirection: 'row' }} accessibilityRole="tablist">
      {tabs.map(([id, label, icon]) => { const on = tab === id, n = badge[id] || 0; return <Pressable key={id} onPress={() => onTab(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={n ? `${label}, ${n} waiting` : label}
        style={{ flex: 1, alignItems: 'center', paddingVertical: 8 }}>
        <Text style={{ fontSize: 18, color: on ? c.navy : c.mute }}>{icon}</Text>
        {n > 0 && <View style={{ position: 'absolute', top: 3, right: '24%', backgroundColor: c.red, borderRadius: 9, minWidth: 18, height: 18, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{n}</Text></View>}
        <Text numberOfLines={1} style={{ fontSize: 11, marginTop: 2, color: on ? c.navy : c.mute, fontWeight: on ? "700" : "400" }}>{label}</Text>
      </Pressable> })}
    </View>
  </SafeAreaView>
}

function Sheet({ open, onClose, title, children }) {
  const { c } = useTheme()
  return <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' }} onPress={onClose} accessibilityLabel="Close" />
    <View style={{ backgroundColor: c.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, maxHeight: '75%' }}>
      <View style={[S.between, { marginBottom: 10 }]}><T b size={18}>{title}</T><Btn small title="Close" onPress={onClose} /></View>
      {children}
    </View>
  </Modal>
}

function Notes({ open, onClose }) {
  const { state, user, actions } = useStore(), nav = useNav()
  const list = (state.notifications || []).filter(n => n.to === user.id).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return <Sheet open={open} onClose={onClose} title="Notifications">
    {list.some(n => !n.read) && <Btn small title="Mark all read" onPress={() => actions.readAllNotes()} style={{ alignSelf: 'flex-start', marginBottom: 10 }} />}
    <FlatList data={list} keyExtractor={n => n.id} ListEmptyComponent={<T mute>Nothing yet. You'll hear here when an order is rejected, its quantity changes or it's invoiced.</T>}
      renderItem={({ item: n }) => <Card onPress={() => { actions.readNote(n.id); onClose(); if (n.docId) { nav.goTab('orders'); nav.push('order', { id: n.docId }) } }} style={!n.read ? { borderLeftWidth: 4, borderLeftColor: '#c8102e' } : null}>
        <T b={!n.read}>{n.text}</T><T mute size={12} style={{ marginTop: 4 }}>{n.at}</T>
      </Card>} />
  </Sheet>
}

function Me({ open, onClose, onSwitch, name }) {
  const { mode, setMode } = useTheme()
  return <Sheet open={open} onClose={onClose} title={name}>
    <T mute style={{ marginBottom: 6 }}>Appearance</T>
    <View style={{ flexDirection: 'row', marginBottom: 16 }}>
      {[['system', 'Phone setting'], ['light', 'Light'], ['dark', 'Dark']].map(([m, l]) => <Btn key={m} small kind={mode === m ? 'primary' : 'plain'} title={l} onPress={() => setMode(m)} style={{ marginRight: 8 }} />)}
    </View>
    <Btn title="Sign out" onPress={onSwitch} />
    <T mute size={12} style={{ marginTop: 14 }}>Karobar Khata mobile app · {Platform.OS}</T>
  </Sheet>
}
