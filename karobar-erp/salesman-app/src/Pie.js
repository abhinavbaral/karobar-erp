// Small pie (donut) chart with a legend, drawn with react-native-svg.
import { View } from 'react-native'
import Svg, { Path, Circle, G } from 'react-native-svg'
import { T, useTheme } from './ui.js'

export const PIE_COLORS = ['#1f4fb8', '#c8102e', '#d97706', '#14946a', '#7a4bd1', '#0891b2', '#d4477a', '#65a30d', '#667085']

function arc(cx, cy, r, a0, a1) {
  const p = a => [cx + r * Math.sin(a), cy - r * Math.cos(a)]
  const [x0, y0] = p(a0), [x1, y1] = p(a1), big = a1 - a0 > Math.PI ? 1 : 0
  return `M ${cx} ${cy} L ${x0} ${y0} A ${r} ${r} 0 ${big} 1 ${x1} ${y1} Z`
}

// data: [{ label, value }]; fmt formats values for the legend
export default function Pie({ data, fmt = v => String(v), size = 150, center }) {
  const { c } = useTheme()
  const rows = data.filter(d => d.value > 0), total = rows.reduce((a, d) => a + d.value, 0)
  let a = 0
  const slices = rows.map((d, k) => { const a0 = a, a1 = a + (d.value / total) * Math.PI * 2; a = a1; return { ...d, a0, a1, color: PIE_COLORS[k % PIE_COLORS.length] } })
  const r = size / 2
  return <View style={{ flexDirection: 'row', alignItems: 'center' }}>
    <View accessible accessibilityLabel={rows.map(d => `${d.label} ${fmt(d.value)}`).join(', ')}>
      <Svg width={size} height={size}>
        <G>{slices.length === 1 ? <Circle cx={r} cy={r} r={r} fill={slices[0].color} />
          : slices.map(sl => <Path key={sl.label} d={arc(r, r, r, sl.a0, sl.a1)} fill={sl.color} stroke={c.card} strokeWidth={1.5} />)}</G>
        <Circle cx={r} cy={r} r={r * 0.56} fill={c.card} />
      </Svg>
      {center && <View style={{ position: 'absolute', inset: 0, top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>{center}</View>}
    </View>
    <View style={{ flex: 1, marginLeft: 14 }}>
      {slices.map(sl => <View key={sl.label} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: sl.color, marginRight: 8 }} />
        <T size={13} style={{ flex: 1 }} numberOfLines={1}>{sl.label}</T>
        <T size={13} b>{fmt(sl.value)}</T>
      </View>)}
    </View>
  </View>
}
