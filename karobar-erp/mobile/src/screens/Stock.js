// Stock: find a part by number, name, brand or vehicle and see what each godown has and the dealer price.
// Salesmen never see buying cost; the owner and supervisor also see the average cost.
import { useMemo, useState } from 'react'
import { FlatList, View, Pressable } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { totalStock } from '../../../shared/store/calc.js'
import { godownList, unitOf } from '../../../shared/store/stock.js'
import { rs } from '../../../shared/lib/format.js'
import { T, Card, Input, Chip, Empty, Badge, useTheme, s as S } from '../ui.js'

export default function Stock() {
  const { state: st, user } = useStore(), { c } = useTheme(), boss = user.role !== 'Salesman'
  const [q, setQ] = useState(''), [brand, setBrand] = useState(''), [open, setOpen] = useState(null)
  const brands = useMemo(() => [...new Set(st.items.map(i => i.brand).filter(Boolean))].sort(), [st.items])
  const gs = godownList(st)
  const list = st.items.filter(i => (!brand || i.brand === brand) && (!q || (i.code + ' ' + i.name + ' ' + i.brand + ' ' + i.fits).toLowerCase().includes(q.trim().toLowerCase())))
  return <FlatList contentContainerStyle={S.page} data={list} keyExtractor={i => i.id} keyboardShouldPersistTaps="handled" initialNumToRender={15}
    ListHeaderComponent={<View>
      <T style={S.h1}>Stock</T>
      <Input style={{ marginTop: 12 }} placeholder="Part no., name or vehicle (e.g. Splendor)" value={q} onChangeText={setQ} accessibilityLabel="Search stock" autoCorrect={false} />
      <FlatList horizontal data={['', ...brands]} keyExtractor={b => b || 'all'} style={{ marginTop: 10 }} showsHorizontalScrollIndicator={false}
        renderItem={({ item: b }) => <Chip text={b || 'All brands'} on={brand === b} onPress={() => setBrand(b)} />} />
    </View>}
    ListEmptyComponent={<Empty text="No part matches." />}
    renderItem={({ item: i }) => { const tot = totalStock(i), low = tot <= (i.reorder || 0), u = unitOf(st, i).symbol
      return <Card onPress={() => setOpen(open === i.id ? null : i.id)} accessibilityLabel={`${i.code}, ${i.name}, ${tot} ${u}`}>
        <View style={S.between}><T style={{ flex: 1 }}><T b>{i.code}</T> {i.name}</T>{tot < 0 ? <Badge tone="alert" text={`Negative · ${tot} ${u}`} /> : tot <= 0 ? <Badge tone="alert" text="Out of stock" /> : low ? <Badge tone="warn" text={`Low · ${tot} ${u}`} /> : <T b>{tot} {u}</T>}</View>
        <T mute size={13}>{[i.brand, i.fits].filter(Boolean).join(' · ')}</T>
        {open === i.id && <View style={{ marginTop: 8, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 8 }}>
          {gs.map(g => <View key={g.id} style={S.between}><T mute>{g.name}</T><T b={(i.stock[g.id] || 0) < 0} color={(i.stock[g.id] || 0) < 0 ? c.alert : undefined}>{i.stock[g.id] || 0} {u}</T></View>)}
          <View style={[S.between, { marginTop: 6 }]}><T mute>Dealer price</T><T b>{rs(i.price)}</T></View>
          {i.mrp ? <View style={S.between}><T mute>MRP</T><T>{rs(i.mrp)}</T></View> : null}
          {boss && i.cost ? <View style={S.between}><T mute>Average cost</T><T>{rs(i.cost)}</T></View> : null}
        </View>}
      </Card> }} />
}
