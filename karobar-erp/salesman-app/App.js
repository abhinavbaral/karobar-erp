// Karobar Khata — salesman app (Expo / React Native).
// One app, one role: the salesman picks his name once, then works his route, takes orders and checks stock.
// Business rules come from the shared store in ../src, the same code the office web app runs.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { NavCtx, useNav } from './src/nav.js'
import { View, Pressable, Text, BackHandler, Modal, FlatList, useColorScheme, ActivityIndicator, Platform } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { StoreProvider, useStore, hydrate, STORE_KEY } from '../src/store/store.jsx'
import { users } from '../src/store/calc.js'
import { ThemeCtx, LIGHT, DARK, useTheme, T, Card, Btn, s as S } from './src/ui.js'
import MyDay from './src/screens/MyDay.js'
import Orders, { OrderView } from './src/screens/Orders.js'
import OrderEditor from './src/screens/OrderEditor.js'
import Customers, { CustomerView } from './src/screens/Customers.js'
import Stock from './src/screens/Stock.js'
import Money from './src/screens/Money.js'
import Reports, { Report, Earnings } from './src/screens/Reports.js'
import { Bills, Receipts, InactiveItems, ProductSales, PayDays } from './src/screens/Insight.js'
import { TodayOrders, TodayCollections } from './src/screens/Today.js'

const ME_KEY = 'karobar-salesman:me', THEME_KEY = 'karobar-salesman:theme'
const TABS = [['day', 'My day', '◎'], ['orders', 'Orders', '▤'], ['money', 'Money', '₨'], ['customers', 'Shops', '◉'], ['reports', 'Reports', '▥'], ['stock', 'Stock', '▣']]
const ROOTS = { day: MyDay, orders: Orders, money: Money, customers: Customers, reports: Reports, stock: Stock }
const PAGES = { order: OrderView, newOrder: OrderEditor, customer: CustomerView, money: Money, bills: Bills, receipts: Receipts, inactiveItems: InactiveItems, report: Report, earnings: Earnings, productSales: ProductSales, payDays: PayDays, todayOrders: TodayOrders, todayCollections: TodayCollections }

// saving: the whole state as JSON, written a moment after the last change so typing stays smooth
let saveTimer = null
const persist = {
  save: st => { clearTimeout(saveTimer); saveTimer = setTimeout(() => AsyncStorage.setItem(STORE_KEY, JSON.stringify(st)).catch(() => {}), 400) },
  saveUser: () => {},
}


export default function App() {
  const sys = useColorScheme()
  const [boot, setBoot] = useState(null)
  const [mode, setModeRaw] = useState('system')
  useEffect(() => {
    AsyncStorage.multiGet([STORE_KEY, ME_KEY, THEME_KEY]).then(([[, raw], [, me], [, th]]) => {
      if (th) setModeRaw(th)
      setBoot({ state: hydrate(raw), me: me || '' })
    }).catch(() => setBoot({ state: hydrate(null), me: '' }))
  }, [])
  const setMode = m => { setModeRaw(m); AsyncStorage.setItem(THEME_KEY, m).catch(() => {}) }
  const c = (mode === 'system' ? sys === 'dark' : mode === 'dark') ? DARK : LIGHT
  const theme = useMemo(() => ({ c, mode, setMode }), [c, mode])

  return <SafeAreaProvider><ThemeCtx.Provider value={theme}>
    <StatusBar style={c.dark ? 'light' : 'dark'} backgroundColor={c.card} />
    {!boot ? <View style={{ flex: 1, backgroundColor: '#012766', alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color="#fff" size="large" /></View>
      : <StoreProvider initialState={boot.state} initialUser={boot.me || 'u3'} persist={persist}><Root me={boot.me} /></StoreProvider>}
  </ThemeCtx.Provider></SafeAreaProvider>
}

function Root({ me: saved }) {
  const { state, setUserId } = useStore()
  const [me, setMe] = useState(() => (saved && users(state).some(u => u.id === saved && u.role === 'Salesman') ? saved : ''))
  const pick = id => { setMe(id); setUserId(id); AsyncStorage.setItem(ME_KEY, id).catch(() => {}) }
  return me ? <Shell key={me} onSwitch={() => pick('')} /> : <PickSalesman onPick={pick} />
}

function PickSalesman({ onPick }) {
  const { state } = useStore(), { c } = useTheme()
  const list = (state.salesmen || []).filter(m => m.active !== false)
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#012766' }}>
    <FlatList contentContainerStyle={{ padding: 20, paddingTop: 48 }} data={list} keyExtractor={m => m.id}
      ListHeaderComponent={<View style={{ marginBottom: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 28 }}>
          <View style={{ width: 44, height: 44, borderRadius: 10, backgroundColor: '#c8102e', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }}>KK</Text></View>
          <View><Text style={{ color: '#fff', fontSize: 19, fontWeight: '700' }}>Karobar Khata</Text><Text style={{ color: '#c7d3ee' }}>Salesman app</Text></View>
        </View>
        <Text style={{ color: '#fff', fontSize: 26, fontWeight: '700' }}>Who are you?</Text>
        <Text style={{ color: '#c7d3ee', marginTop: 6 }}>Pick your name to see your route for today.</Text>
      </View>}
      renderItem={({ item: m }) => <Card onPress={() => onPick(m.id)} accessibilityLabel={m.name}>
        <T b size={17}>{m.name}</T>
        <T mute>{(state.routes || []).filter(r => r.salesmanId === m.id).map(r => r.name).join(' · ') || 'No route yet'}</T>
      </Card>}
      ListEmptyComponent={<Text style={{ color: '#fff' }}>No salesmen are set up yet. The office adds them under Field sales.</Text>} />
  </SafeAreaView>
}

function Shell({ onSwitch }) {
  const { c } = useTheme(), { user, toast, setToast } = useStore()
  const [tab, setTab] = useState('day')
  const [stack, setStack] = useState([]) // pages opened on top of the tab: [{ name, props }]
  const [sheet, setSheet] = useState(null) // 'notes' | 'me'
  const push = useCallback((name, props = {}) => setStack(x => [...x, { name, props }]), [])
  const pop = useCallback(() => setStack(x => x.slice(0, -1)), [])
  const goTab = useCallback(t => { setTab(t); setStack([]) }, [])
  const nav = useMemo(() => ({ push, pop, goTab, tab }), [push, pop, goTab, tab])

  // Android back: close a sheet, then a page, then go to My day, then leave the app
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheet) { setSheet(null); return true }
      if (stack.length) { pop(); return true }
      if (tab !== 'day') { goTab('day'); return true }
      return false
    })
    return () => sub.remove()
  }, [sheet, stack, tab])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t) }, [toast])

  const top = stack[stack.length - 1]
  const Screen = top ? PAGES[top.name] : ROOTS[tab]
  return <NavCtx.Provider value={nav}>
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: c.bg }}>
      <Header onNotes={() => setSheet('notes')} onMe={() => setSheet('me')} back={top ? pop : null} />
      <View style={{ flex: 1 }}><Screen key={(top ? top.name + JSON.stringify(top.props) : tab) + stack.length} {...(top?.props || {})} /></View>
      {toast && <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, bottom: 86, backgroundColor: toast.ok ? '#101828' : c.alert, borderRadius: 10, padding: 12 }}>
        <Text style={{ color: '#fff', textAlign: 'center' }} accessibilityLiveRegion="polite">{toast.text}</Text></View>}
      <TabBar tab={tab} onTab={goTab} />
    </SafeAreaView>
    <Notes open={sheet === 'notes'} onClose={() => setSheet(null)} />
    <Me open={sheet === 'me'} onClose={() => setSheet(null)} onSwitch={() => { setSheet(null); onSwitch() }} name={user.name} />
  </NavCtx.Provider>
}

function Header({ onNotes, onMe, back }) {
  const { c } = useTheme(), { state, user } = useStore()
  const unread = (state.notifications || []).filter(n => n.to === user.id && !n.read).length
  const initials = user.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
  return <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.card, borderBottomColor: c.line, borderBottomWidth: 1 }}>
    {back ? <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" style={{ padding: 8, marginRight: 4 }}><Text style={{ color: c.text, fontSize: 22 }}>‹</Text></Pressable> : null}
    <Text style={{ flex: 1, color: c.text, fontWeight: '700', fontSize: 17 }}>Karobar Khata</Text>
    <Pressable onPress={onNotes} accessibilityRole="button" accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'} style={{ padding: 8 }}>
      <Text style={{ fontSize: 20, color: c.text }}>🔔</Text>
      {unread > 0 && <View style={{ position: 'absolute', right: 2, top: 2, backgroundColor: c.red, borderRadius: 9, minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{unread}</Text></View>}
    </Pressable>
    <Pressable onPress={onMe} accessibilityRole="button" accessibilityLabel={'Signed in as ' + user.name} style={{ marginLeft: 6, width: 36, height: 36, borderRadius: 18, backgroundColor: c.navy, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '700' }}>{initials}</Text>
    </Pressable>
  </View>
}

function TabBar({ tab, onTab }) {
  const { c } = useTheme()
  return <SafeAreaView edges={['bottom']} style={{ backgroundColor: c.card, borderTopColor: c.line, borderTopWidth: 1 }}>
    <View style={{ flexDirection: 'row' }} accessibilityRole="tablist">
      {TABS.map(([id, label, icon]) => { const on = tab === id; return <Pressable key={id} onPress={() => onTab(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={label}
        style={{ flex: 1, alignItems: 'center', paddingVertical: 8 }}>
        <Text style={{ fontSize: 18, color: on ? c.navy : c.mute }}>{icon}</Text>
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
    <Btn title="Not you? Switch salesman" onPress={onSwitch} />
    <T mute size={12} style={{ marginTop: 14 }}>Karobar Khata salesman app · {Platform.OS}</T>
  </Sheet>
}
