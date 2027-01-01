// New sales order: pick the shop, add parts, set qty / rate / discount, submit for approval.
// Credit limit, discount limit and the approval route are the shared store's rules (saveDoc, needsOwner).
import { useMemo, useState } from 'react'
import { ScrollView, View, Pressable, Modal, FlatList, KeyboardAvoidingView, Platform } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { docTotals, lineNet, needsOwner, customerBalance, visibleCustomers, lastSoldTo, itemMap, aging } from '../../../shared/store/calc.js'
import { feat } from '../../../shared/store/features.js'
import { godownList, godownName } from '../../../shared/store/stock.js'
import { rs, rs2, fmtDate, sum, daysBetween, todayISO } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Input, Chip, Row, Stat, Empty, owes, useTheme, s as S } from '../ui.js'
import { lastOrderLines, withCustomer, blankOrder, waitingApproval } from '../helpers.js'

const TITLE = { SO: 'New order', QT: 'New quotation', INV: 'New sales invoice' }
export default function OrderEditor({ partnerId, copyFrom, kind }) {
  const { state: st, user, actions } = useStore(), nav = useNav(), { c } = useTheme()
  const [doc, setDoc] = useState(() => {
    const d = { ...withCustomer(st, blankOrder(st, user), partnerId || ''), ...(kind ? { kind } : {}) }
    const src = copyFrom && st.docs.find(x => x.id === copyFrom) // "Order again" from an old order
    return src ? { ...d, lines: src.lines.filter(l => st.items.some(i => i.id === l.itemId)).map(l => { const it = st.items.find(i => i.id === l.itemId); return { itemId: l.itemId, qty: l.qty, price: +it.price > 0 ? it.price : l.price, disc: l.disc || 0, ...(l.vat != null ? { vat: l.vat } : {}) } }) } : d
  })
  const [q, setQ] = useState(''), [picking, setPicking] = useState(!partnerId)
  const on = k => user.role !== 'Salesman' || feat(st, k), rateOk = on('edit_rate')
  const I = itemMap(st), v = st.company.vat
  const cust = st.partners.find(p => p.id === doc.partnerId)
  const bal = cust ? customerBalance(st, cust.id) : 0
  const t = docTotals(doc, v), warn = doc.partnerId && doc.lines.length ? needsOwner(st, doc) : []
  const set = p => setDoc(d => ({ ...d, ...p }))
  const setLine = (i, p) => setDoc(d => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) }))
  const found = q.trim().length > 1 ? st.items.filter(i => (i.code + ' ' + i.name + ' ' + i.brand + ' ' + i.fits).toLowerCase().includes(q.trim().toLowerCase())).slice(0, 12) : []
  const add = it => { if (!doc.lines.some(l => l.itemId === it.id)) set({ lines: [...doc.lines, { itemId: it.id, qty: 1, price: +it.price > 0 ? it.price : '', disc: 0, ...(it.vatRate != null ? { vat: +it.vatRate / 100 } : {}) }] }); setQ('') }
  const [busy, setBusy] = useState(false)
  // the cloud answers later: leave the screen only once it has said yes
  const submit = async () => { setBusy(true); const ok = await actions.saveDoc(rateOk ? doc : { ...doc, lines: doc.lines.map(l => ({ ...l, price: +I[l.itemId]?.price > 0 ? I[l.itemId].price : l.price, disc: 0 })) }); setBusy(false); if (ok) nav.pop() }

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
      <T style={S.h1}>{TITLE[doc.kind] || 'New order'}</T>
      {doc.kind === 'QT' ? <T mute>A price for the shop — nothing goes into the books.</T> : doc.kind === 'INV' ? <T mute>Goods leave the godown now and the bill goes into the books.</T> : null}

      <Card onPress={() => setPicking(true)} accessibilityLabel={cust ? 'Shop: ' + cust.name + '. Change' : 'Choose shop'} style={{ marginTop: 10 }}>
        <T mute size={13}>Shop</T>
        <T b size={16}>{cust ? `${cust.name} — ${cust.town}` : 'Choose shop…'}</T>
      </Card>

      <T mute size={13}>Dispatch from</T>
      <View style={[S.wrap, { marginTop: 6 }]}>{godownList(st).map(g => <Chip key={g.id} text={g.name} on={doc.godown === g.id} onPress={() => set({ godown: g.id })} />)}</View>

      {cust && on('balances') && <Credit cust={cust} bal={bal} total={t.total} />}
      {cust && !doc.lines.length && (() => { const last = lastOrderLines(st, cust.id); return last ? <Btn title={`Same as last time (${last.from.no}, ${last.lines.length} part${last.lines.length === 1 ? '' : 's'})`} style={{ marginTop: 10 }}
        onPress={() => set({ lines: last.lines.filter(l => I[l.itemId]).map(l => ({ ...l, price: +I[l.itemId].price > 0 ? I[l.itemId].price : l.price })) })} /> : null })()}
      {cust && on('balances') && <History cust={cust} />}

      <T style={S.h2}>Parts</T>
      <Input placeholder="Part no., name, brand or vehicle (e.g. Bolero)" value={q} onChangeText={setQ} accessibilityLabel="Search parts to add" autoCorrect={false} />
      {found.map(it => <Pressable key={it.id} onPress={() => add(it)} accessibilityRole="button" accessibilityLabel={'Add ' + it.code}
        style={({ pressed }) => ({ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line, opacity: pressed ? 0.6 : 1 })}>
        <T><T b>{it.code}</T> {it.name}</T>
        <T mute size={13}>{it.brand} · {it.fits} · <T size={13} b={(it.stock[doc.godown] || 0) < 0} color={(it.stock[doc.godown] || 0) < 0 ? c.alert : undefined}>{it.stock[doc.godown] || 0}</T> in {doc.godown} · {rs(it.price)}</T>
      </Pressable>)}
      {q.trim().length > 1 && !found.length && <T mute style={{ marginTop: 8 }}>No part matches “{q}”.</T>}

      {doc.lines.map((l, i) => { const it = I[l.itemId], last = cust && lastSoldTo(st, cust.id, l.itemId), have = it.stock[doc.godown] || 0
        return <Card key={l.itemId} style={{ marginTop: 10 }}>
          <View style={S.between}><T style={{ flex: 1 }}><T b>{it.code}</T> {it.name}</T>
            <Pressable onPress={() => set({ lines: doc.lines.filter((_, j) => j !== i) })} accessibilityRole="button" accessibilityLabel={'Remove ' + it.code} style={{ padding: 4 }}><T color={c.alert} b>Remove</T></Pressable></View>
          <T mute size={13} color={have < l.qty ? c.warn : undefined}>{have} in {godownName(st, doc.godown)}{have < l.qty ? ' — not enough, store will be told' : ''}</T>
          <Row style={{ marginTop: 8 }}>
            <Num label="Qty" value={l.qty} onChange={n => setLine(i, { qty: n })} />
            <Num label="Rate" value={l.price} onChange={n => setLine(i, { price: n })} locked={!rateOk} />
            <Num label="Disc %" value={l.disc} onChange={n => setLine(i, { disc: n })} last locked={!rateOk} />
          </Row>
          {last && <T mute size={12} style={{ marginTop: 6 }}>Last sold to this shop: {rs(last.list)}{last.disc ? ` − ${last.disc}%` : ''} on {fmtDate(last.date)}</T>}
          <T b style={{ marginTop: 6, textAlign: 'right' }}>{rs2(lineNet(l))}</T>
        </Card> })}
      {!doc.lines.length && <Empty text="Search above and tap a part to add it." />}

      {warn.length > 0 && <Card style={{ borderColor: c.warn, backgroundColor: c.warnBg, marginTop: 10 }}>
        <T b color={c.warn}>Owner will need to approve</T>{warn.map(w => <T key={w} size={14}>• {w}</T>)}
      </Card>}

      <Card style={{ marginTop: 10 }}>
        <View style={S.between}><T mute>Subtotal</T><T>{rs2(t.sub)}</T></View>
        <View style={S.between}><T mute>VAT</T><T>{rs2(t.tax)}</T></View>
        <View style={[S.between, { marginTop: 4 }]}><T b>Total incl. VAT</T><T b size={17}>{rs2(t.total)}</T></View>
      </Card>
      <Input placeholder="Note for the office (optional)" value={doc.note} onChangeText={note => set({ note })} multiline style={{ minHeight: 60, textAlignVertical: 'top' }} accessibilityLabel="Note" />
      <Row style={{ marginTop: 12 }}>
        <Btn title="Cancel" onPress={nav.pop} style={{ flex: 1, marginRight: 8 }} />
        <Btn kind="primary" busy={busy} title={doc.kind === 'QT' ? 'Save quotation' : doc.kind === 'INV' ? 'Raise invoice' : user.role === 'Owner' ? 'Save order' : 'Submit for approval'} onPress={submit} style={{ flex: 2 }} />
      </Row>
    </ScrollView>
    <ShopPicker open={picking} onClose={() => setPicking(false)} onPick={pid => { setDoc(d => withCustomer(st, d, pid)); setPicking(false) }} />
  </KeyboardAvoidingView>
}

// number box that lets the salesman clear it while typing
function Num({ label, value, onChange, last, locked }) {
  const [text, setText] = useState(String(value ?? ''))
  return <View style={{ flex: 1, marginRight: last ? 0 : 8 }}>
    <T mute size={12}>{label}</T>
    <Input keyboardType="decimal-pad" value={locked ? String(value ?? '') : text} accessibilityLabel={label + (locked ? ' (the owner has fixed it)' : '')} selectTextOnFocus editable={!locked} style={locked ? { opacity: 0.55 } : undefined}
      onChangeText={x => { setText(x); const n = parseFloat(x); onChange(Number.isFinite(n) ? n : 0) }} />
  </View>
}

function Credit({ cust, bal, total }) {
  const { c } = useTheme(), lim = cust.creditLimit || 0, avail = lim - bal - total
  return <View style={[S.wrap, { marginHorizontal: -4, marginTop: 10 }]}>
    <Stat label="Balance" value={owes(rs, bal)} />
    {lim > 0 ? <><Stat label="Limit" value={rs(lim)} /><Stat label="Available after order" value={rs(avail)} tone={avail < 0 ? 'alert' : undefined} /></>
      : <View style={{ flex: 1, minWidth: '45%', margin: 4, justifyContent: 'center' }}><T mute size={13}>No credit limit set</T></View>}
  </View>
}

// what the shop bought, owes and paid. Orders still waiting for approval are left out.
function History({ cust }) {
  const { state: st } = useStore(), v = st.company.vat, I = itemMap(st)
  const docs = st.docs.filter(d => d.partnerId === cust.id && d.opening == null && ['SO', 'INV', 'SR'].includes(d.kind) && !waitingApproval(st, d)).sort((a, b) => b.date.localeCompare(a.date))
  const ag = aging(st, cust.id), old = ag['61-90'] + ag['90+']
  const lastPay = st.payments.filter(p => p.kind === 'in' && p.partnerId === cust.id).sort((a, b) => b.date.localeCompare(a.date))[0]
  const bought = []; docs.filter(d => d.kind === 'INV').forEach(d => d.lines.forEach(l => { if (!bought.some(b => b.itemId === l.itemId)) bought.push({ ...l, date: d.date }) }))
  const inv90 = sum(docs.filter(d => d.kind === 'INV' && daysBetween(d.date, todayISO()) <= 90), d => docTotals(d, v).total)
  const [more, setMore] = useState(false)
  return <Card style={{ marginTop: 6 }}>
    <Pressable onPress={() => setMore(m => !m)} accessibilityRole="button" accessibilityState={{ expanded: more }} style={S.between}>
      <T b>Shop history</T><T mute>{more ? 'Hide' : 'Show'}</T>
    </Pressable>
    <View style={[S.wrap, { marginHorizontal: -4, marginTop: 6 }]}>
      <Stat label="Bought (90 days)" value={rs(inv90)} />
      <Stat label="Over 60 days due" value={rs(old)} tone={old ? 'alert' : undefined} />
    </View>
    {more && <>
      <T mute size={13} style={{ marginTop: 8 }}>Last payment: {lastPay ? rs(lastPay.amount) + ' · ' + fmtDate(lastPay.date) : 'none'}</T>
      <T b size={14} style={{ marginTop: 10 }}>Last bought</T>
      {bought.slice(0, 6).map(b => <T key={b.itemId} size={14}><T size={14} b>{I[b.itemId]?.code}</T> {I[b.itemId]?.name} · {b.qty} × {rs(b.price)}{b.disc ? ' −' + b.disc + '%' : ''} · {fmtDate(b.date)}</T>)}
      {!bought.length && <T mute size={14}>Nothing invoiced yet.</T>}
      <T b size={14} style={{ marginTop: 10 }}>Recent</T>
      {docs.slice(0, 5).map(d => <T key={d.id} size={14}>{d.no} · {fmtDate(d.date)} · {rs(docTotals(d, v).total)}</T>)}
    </>}
  </Card>
}

function ShopPicker({ open, onClose, onPick }) {
  const { state: st, user } = useStore(), { c } = useTheme()
  const [q, setQ] = useState('')
  const list = useMemo(() => visibleCustomers(st, user).filter(p => !q || (p.name + ' ' + p.town).toLowerCase().includes(q.toLowerCase())), [st, user, q])
  return <Modal visible={open} animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: c.bg, padding: 16, paddingTop: 40 }}>
      <View style={S.between}><T style={S.h1}>Choose shop</T><Btn small title="Close" onPress={onClose} /></View>
      <Input style={{ marginVertical: 12 }} placeholder="Search shop or town" value={q} onChangeText={setQ} accessibilityLabel="Search shops" />
      <FlatList data={list} keyExtractor={p => p.id} keyboardShouldPersistTaps="handled" ListEmptyComponent={<Empty text="No shop matches." />}
        renderItem={({ item: p }) => <Card onPress={() => onPick(p.id)} accessibilityLabel={p.name}><T b>{p.name}</T><T mute size={13}>{p.town}</T></Card>} />
    </View>
  </Modal>
}
