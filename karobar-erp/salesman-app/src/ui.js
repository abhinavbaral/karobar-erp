// Small UI kit for the salesman app: colours for light and dark, and the few building blocks every screen uses.
import { createContext, useContext } from 'react'
import { Pressable, Text, TextInput, View, StyleSheet, ActivityIndicator } from 'react-native'

export const LIGHT = {
  dark: false, bg: '#f4f6fa', card: '#ffffff', text: '#101828', mute: '#667085', line: '#e4e7ec',
  navy: '#012766', navyText: '#ffffff', red: '#c8102e', ok: '#067647', okBg: '#ecfdf3', warn: '#b54708', warnBg: '#fffaeb',
  info: '#175cd3', infoBg: '#eff8ff', alert: '#b42318', alertBg: '#fef3f2', chip: '#eef1f6', input: '#ffffff',
}
export const DARK = {
  dark: true, bg: '#0b1220', card: '#141c2e', text: '#e6eaf2', mute: '#98a2b3', line: '#263045',
  navy: '#3b6fd8', navyText: '#ffffff', red: '#f0475f', ok: '#47cd89', okBg: '#0f2a1d', warn: '#fdb022', warnBg: '#2b2111',
  info: '#84caff', infoBg: '#10233f', alert: '#f97066', alertBg: '#33161a', chip: '#1d2740', input: '#0f1626',
}
export const ThemeCtx = createContext({ c: LIGHT, mode: 'system', setMode: () => {} })
export const useTheme = () => useContext(ThemeCtx)

export function T({ style, mute, b, size, color, ...p }) {
  const { c } = useTheme()
  return <Text {...p} style={[{ color: color || (mute ? c.mute : c.text), fontSize: size || 15, fontWeight: b ? '700' : '400' }, style]} />
}

export function Btn({ title, onPress, kind = 'plain', small, disabled, style, busy }) {
  const { c } = useTheme()
  const bg = kind === 'primary' ? c.navy : kind === 'danger' ? c.alert : c.card
  const fg = kind === 'plain' ? c.text : '#fff'
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled || busy} onPress={onPress}
    style={({ pressed }) => [{ backgroundColor: bg, borderColor: kind === 'plain' ? c.line : bg, borderWidth: 1, borderRadius: 10,
      paddingVertical: small ? 8 : 12, paddingHorizontal: small ? 12 : 16, alignItems: 'center', justifyContent: 'center', minHeight: small ? 36 : 46,
      opacity: disabled ? 0.45 : pressed ? 0.8 : 1 }, style]}>
    {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: '600', fontSize: small ? 14 : 15 }}>{title}</Text>}
  </Pressable>
}

export function Card({ children, style, onPress, accessibilityLabel }) {
  const { c } = useTheme()
  const st = [{ backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 10 }, style]
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => [st, pressed && { opacity: 0.8 }]}>{children}</Pressable> : <View style={st}>{children}</View>
}

export function Badge({ text, tone = 'mute' }) {
  const { c } = useTheme()
  const fg = { ok: c.ok, warn: c.warn, info: c.info, alert: c.alert, mute: c.mute }[tone], bg = { ok: c.okBg, warn: c.warnBg, info: c.infoBg, alert: c.alertBg, mute: c.chip }[tone]
  return <View style={{ backgroundColor: bg, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'flex-start' }}><Text style={{ color: fg, fontSize: 12, fontWeight: '600' }}>{text}</Text></View>
}

export function Chip({ text, on, onPress }) {
  const { c } = useTheme()
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress}
    style={{ backgroundColor: on ? c.navy : c.chip, borderRadius: 99, paddingHorizontal: 14, paddingVertical: 8, marginRight: 8, marginBottom: 8 }}>
    <Text style={{ color: on ? '#fff' : c.text, fontSize: 14, fontWeight: on ? '600' : '400' }}>{text}</Text>
  </Pressable>
}

export function Input({ style, ...p }) {
  const { c } = useTheme()
  return <TextInput placeholderTextColor={c.mute} {...p}
    style={[{ backgroundColor: c.input, color: c.text, borderColor: c.line, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, minHeight: 46, minWidth: 0 }, style]} />
}

export function Label({ children }) { return <T mute size={13} style={{ marginBottom: 4, marginTop: 10 }}>{children}</T> }

export function Row({ children, style }) { return <View style={[{ flexDirection: 'row', alignItems: 'center' }, style]}>{children}</View> }

export function Stat({ label, value, tone }) {
  const { c } = useTheme()
  return <View style={{ flex: 1, minWidth: '45%', backgroundColor: c.chip, borderRadius: 10, padding: 10, margin: 4 }}>
    <T mute size={12}>{label}</T><T b size={16} color={tone === 'alert' ? c.alert : undefined}>{value}</T>
  </View>
}

// balance: what the shop owes, or its advance when it has paid more than it owes
export const owes = (rs, n) => (n < 0 ? rs(-n) + ' advance' : rs(n))

export function Empty({ text }) { return <T mute style={{ textAlign: 'center', marginVertical: 24 }}>{text}</T> }

export const s = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40 },
  h1: { fontSize: 24, fontWeight: '700', marginBottom: 2 },
  h2: { fontSize: 17, fontWeight: '700', marginTop: 14, marginBottom: 8 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
})
