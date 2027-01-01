// What a distributor's salesman also does at the shop: add a new shop, and bring goods back (damaged, wrong part, expired).
import { useState } from 'react'
import { ScrollView, View, KeyboardAvoidingView, Platform } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { itemMap, docTotals } from '../../../shared/store/calc.js'
import { unitOf } from '../../../shared/store/stock.js'
import { rs, fmtDate, sum } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Input, Chip, Row, Empty, Label, useTheme, s as S } from '../ui.js'
import { hereNow } from '../location.js'

/** a shop that isn't in the company yet: it is his straight away, the office checks it and puts it on a route */
export function NewShop() {
  const { actions } = useStore(), nav = useNav(), { c } = useTheme()
  const [f, setF] = useState({ name: '', phone: '', pan: '', town: '', address: '', note: '' })
  const [geo, setGeo] = useState(null), [busy, setBusy] = useState(false), [locating, setLocating] = useState(false)
  const set = p => setF(x => ({ ...x, ...p }))
  const pin = async () => { setLocating(true); setGeo(await hereNow()); setLocating(false) }
  const save = async () => {
    setBusy(true)
    const ok = await actions.newShop({ ...f, lat: geo?.lat ?? '', lng: geo?.lng ?? '' })
    setBusy(false)
    if (ok) nav.pop()
  }
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
      <T style={S.h1}>New shop</T>
      <T mute>It's yours as soon as it's saved — you can take its first order today. The office checks it and puts it on a route.</T>
      <Label>Shop name *</Label><Input value={f.name} onChangeText={name => set({ name })} accessibilityLabel="Shop name" />
      <Label>Phone *</Label><Input value={f.phone} onChangeText={phone => set({ phone })} keyboardType="phone-pad" accessibilityLabel="Phone" />
      <Label>PAN / VAT no.</Label><Input value={f.pan} onChangeText={pan => set({ pan })} keyboardType="number-pad" accessibilityLabel="PAN" />
      <Label>Town</Label><Input value={f.town} onChangeText={town => set({ town })} accessibilityLabel="Town" />
      <Label>Address / landmark</Label><Input value={f.address} onChangeText={address => set({ address })} accessibilityLabel="Address" />
      <Label>Note for the office</Label><Input value={f.note} onChangeText={note => set({ note })} placeholder="e.g. owner's name, what they deal in" accessibilityLabel="Note" />
      <Row style={{ marginTop: 12, alignItems: 'center' }}>
        <Btn small title={locating ? 'Finding…' : geo ? 'Pin again' : 'Pin the shop here'} onPress={pin} disabled={locating} style={{ marginRight: 10 }} />
        <T mute size={13} style={{ flex: 1 }}>{geo ? `Pinned (within ${geo.acc || '?'} m)` : 'Stand at the shop and pin it, so the office sees it on the map.'}</T>
      </Row>
      <Btn kind="primary" title={busy ? 'Saving…' : 'Add shop'} onPress={save} disabled={busy || f.name.trim().length < 2 || !f.phone.trim()} style={{ marginTop: 16 }} />
      <T mute size={12} style={{ marginTop: 8 }} color={c.mute}>Check the name with the board outside, so it isn't added twice.</T>
    </ScrollView>
  </KeyboardAvoidingView>
}

/** goods coming back from a shop, against one of his invoices; the supervisor approves, then the credit note is made */
export function GoodsBack({ pid }) {
  const { state: st, user, actions } = useStore(), nav = useNav(), { c } = useTheme()
  const I = itemMap(st), v = st.company.vat
  const shop = st.partners.find(p => p.id === pid)
  const invs = st.docs.filter(d => d.kind === 'INV' && d.partnerId === pid && !d.books && d.opening == null && d.lines.length && (user.role === 'Owner' || d.salesmanId === user.id))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20)
  const [invId, setInvId] = useState(invs[0]?.id || ''), [qty, setQty] = useState({}), [good, setGood] = useState({}), [why, setWhy] = useState(''), [busy, setBusy] = useState(false)
  const inv = invs.find(d => d.id === invId)
  // what already came back against this invoice
  const back = id => sum(st.docs.filter(x => x.kind === 'SR' && x.baseId === invId).flatMap(x => x.lines).filter(l => l.itemId === id), l => l.qty)
  const lines = inv ? inv.lines.map(l => ({ ...l, left: l.qty - back(l.itemId) })).filter(l => l.left > 0) : []
  const picked = lines.filter(l => +qty[l.itemId] > 0)
  const bad = picked.find(l => +qty[l.itemId] > l.left)
  const send = async () => {
    setBusy(true)
    const ok = await actions.salesReturn({ invoiceId: invId, reason: why.trim() || 'Brought back by the salesman', lines: picked.map(l => ({ itemId: l.itemId, qty: +qty[l.itemId], restock: good[l.itemId] !== false })) })
    setBusy(false)
    if (ok) nav.pop()
  }
  if (!shop) return <View style={S.page}><Empty text="Shop not found." /></View>
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T style={S.h1}>Goods back</T>
    <T mute>{shop.name}. Bring the goods to the godown; the supervisor approves, then the credit note goes on the shop's account.</T>
    {!invs.length ? <Empty text="No invoice of yours for this shop to take goods back against." /> : <>
      <Label>Against invoice</Label>
      <View style={S.wrap}>{invs.map(d => <Chip key={d.id} text={`${d.no} · ${fmtDate(d.date)}`} on={invId === d.id} onPress={() => { setInvId(d.id); setQty({}); setGood({}) }} />)}</View>
      {inv && <T mute size={13} style={{ marginTop: 4 }}>{rs(docTotals(inv, v).total)} · {inv.lines.length} part{inv.lines.length === 1 ? '' : 's'}</T>}
      {lines.map(l => { const it = I[l.itemId]; return <Card key={l.itemId} style={{ marginTop: 10 }}>
        <T><T b>{it?.code}</T> {it?.name}</T>
        <T mute size={13}>Billed {l.qty} {unitOf(st, it)?.symbol || 'pcs'} · up to {l.left} can come back</T>
        <Row style={{ marginTop: 8, alignItems: 'center' }}>
          <Input style={{ width: 90, marginRight: 10 }} keyboardType="decimal-pad" value={qty[l.itemId] ?? ''} onChangeText={n => setQty(q => ({ ...q, [l.itemId]: n }))} placeholder="0" accessibilityLabel={'Quantity back of ' + it?.code} />
          <Chip text="Good — back to stock" on={good[l.itemId] !== false} onPress={() => setGood(g => ({ ...g, [l.itemId]: true }))} />
          <Chip text="Damaged" on={good[l.itemId] === false} onPress={() => setGood(g => ({ ...g, [l.itemId]: false }))} />
        </Row>
        {+qty[l.itemId] > l.left && <T size={12} color={c.alert}>Only {l.left} can come back</T>}
      </Card> })}
      {inv && !lines.length && <Empty text="Everything on this invoice has already come back." />}
      <Label>Why</Label><Input value={why} onChangeText={setWhy} placeholder="e.g. wrong part, damaged in transit, not selling" accessibilityLabel="Reason" />
      <Btn kind="primary" title={busy ? 'Sending…' : `Send for approval${picked.length ? ` (${picked.length} part${picked.length === 1 ? '' : 's'})` : ''}`} onPress={send} disabled={busy || !picked.length || !!bad} style={{ marginTop: 14 }} />
    </>}
  </ScrollView>
}
