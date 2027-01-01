// Buying on the owner's phone: a purchase order, a purchase bill (goods in, against an order or not), a debit note (goods back).
import { useMemo, useState } from 'react'
import { View, Pressable, ScrollView } from 'react-native'
import { useStore } from '../../../shared/store/store.jsx'
import { todayISO } from '../../../shared/lib/format.js'
import { useNav } from '../nav.js'
import { T, Btn, Card, Chip, Row, Input, Label, Empty, useTheme, s as S } from '../ui.js'
import { useRpc, rpc, post, Loading, SkelRows, inr, qty as fq } from './common.js'
import { LedgerPick } from './Transactions.js'

const WHAT = {
  PO: ['Purchase order', 'Order parts from a supplier — nothing goes into the books until they arrive.', 'Save order'],
  PI: ['Purchase bill', 'A supplier\'s bill: the parts come into the godown and the bill goes into the books.', 'Post bill'],
  CN: ['Credit note', 'Parts a shop sent back: they come into the godown and the shop\'s account is credited.', 'Post credit note'],
  DN: ['Debit note', 'Parts going back to a supplier: they leave the godown and the supplier owes you for them.', 'Post debit note'],
}
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => { const r = Math.random() * 16 | 0; return (ch === 'x' ? r : (r & 3 | 8)).toString(16) })
const num = (v) => String(v).replace(/[^0-9.]/g, '')

export function OwnerPurchase({ kind = 'PI' }) {
  const { c } = useTheme(), nav = useNav(), { setToast } = useStore()
  const m = useRpc('owner_masters', {}, []), it = useRpc('owner_items', {}, []), pos = useRpc('open_purchase_orders', {}, [])
  const [vendor, setVendor] = useState(''), [po, setPo] = useState(''), [godown, setGodown] = useState('')
  const [lines, setLines] = useState([]), [q, setQ] = useState(''), [vat, setVat] = useState(true)
  const [ref, setRef] = useState(''), [date, setDate] = useState(todayISO()), [note, setNote] = useState('')
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [client] = useState(uuid)
  const [title, sub, go] = WHAT[kind]
  const items = it.data?.items || [], I = useMemo(() => new Map(items.map((x) => [x.id, x])), [items])
  const gds = it.data?.godowns || [], gd = godown || gds[0]?.id || ''
  const found = q.trim().length > 1 ? items.filter((x) => (x.part_no + ' ' + x.name).toLowerCase().includes(q.trim().toLowerCase())).slice(0, 12) : []
  const rateOf = (x) => kind === 'CN' ? (x.selling_rate ? x.selling_rate / 100 : '') : x.landing_rate ? x.landing_rate / 100 : ''
  const add = (x) => { if (!lines.some((l) => l.item_id === x.id)) setLines((ls) => [...ls, { item_id: x.id, qty: '1', rate: String(rateOf(x)) }]); setQ('') }
  const set = (i, p) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)))
  const sub0 = lines.reduce((s, l) => s + Math.round((+l.qty || 0) * (+l.rate || 0) * 100), 0)
  const vatAmt = vat ? Math.round(sub0 * (Number(it.data?.vat_rate) || 13) / 100) : 0
  const vendorPOs = (pos.data || []).filter((x) => !vendor || (m.data?.ledgers || []).find((l) => l.id === vendor)?.name === x.vendor)
  const fromPO = async (id) => {
    setErr('')
    if (po === id) { setPo(''); return }
    try {
      const d = await rpc('owner_po_lines', { po: id })
      setPo(id); setVendor(d.vendor_ledger_id); if (d.godown_id) setGodown(d.godown_id)
      setLines(d.lines.map((l) => ({ item_id: l.item_id, qty: String(l.qty / 1000), rate: String(l.rate / 100) })))
    } catch (e) { setErr(e.message) }
  }
  const save = async () => {
    setErr('')
    if (!vendor) return setErr(kind === 'CN' ? 'Pick the shop.' : 'Pick the supplier.')
    if (!lines.length) return setErr('Add at least one part.')
    if (lines.some((l) => !(+l.qty > 0) || l.rate === '' || !(+l.rate >= 0))) return setErr('Every part needs a quantity and a rate.')
    const L = lines.map((l) => ({ item_id: l.item_id, qty: Math.round(+l.qty * 1000), rate: Math.round(+l.rate * 100) }))
    setBusy(true)
    try {
      if (kind === 'PO') {
        await post('save_purchase_order', { vendor_ledger_id: vendor, godown_id: gd, currency: 'NPR', fx: 1, vendor_ref: ref, note, client_id: client, date, lines: L.map((l) => ({ item_id: l.item_id, qty: l.qty, frate: l.rate })) })
        setToast?.({ ok: true, text: 'Purchase order saved' })
      } else {
        const r = await post('owner_purchase_save', { kind, vendor_ledger_id: vendor, godown_id: gd, vendor_ref: ref, narration: note, date, vat, po_id: po || undefined, client_id: client, lines: L })
        setToast?.({ ok: true, text: `${{ PI: 'Purchase', DN: 'Debit note', CN: 'Credit note' }[kind]} ${r.no} posted · NPR ${inr(r.total)}` })
      }
      nav.pop()
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T b size={24}>{title}</T><T mute>{sub}</T>
    <Loading st={{ data: m.data && it.data ? true : null, loading: m.loading || it.loading, error: m.error || it.error, reload: () => { m.reload(); it.reload() } }} skeleton={<SkelRows n={4} />}>
      <Label>{kind === 'CN' ? 'Shop' : 'Supplier'}</Label>
      <LedgerPick ledgers={m.data?.ledgers || []} value={vendor} onPick={(id) => { setVendor(id); setPo('') }} label={kind === 'CN' ? 'Pick the shop' : 'Pick the supplier'} only={kind === 'CN' ? ['customer'] : ['vendor']} />
      {kind === 'PI' && vendorPOs.length > 0 && <>
        <Label>Against an open purchase order? (optional)</Label>
        <View style={S.wrap}>{vendorPOs.slice(0, 8).map((x) => <Chip key={x.id} text={`${x.no} · ${x.vendor}`} on={po === x.id} onPress={() => fromPO(x.id)} />)}</View>
      </>}
      {gds.length > 1 && <><Label>{kind === 'DN' ? 'Going out of' : 'Into godown'}</Label>
        <View style={S.wrap}>{gds.map((g) => <Chip key={g.id} text={g.name} on={gd === g.id} onPress={() => setGodown(g.id)} />)}</View></>}

      <T b size={17} style={{ marginTop: 16 }}>Parts</T>
      <Input placeholder="Search part no. or name" value={q} onChangeText={setQ} autoCorrect={false} accessibilityLabel="Search parts to add" style={{ marginTop: 6 }} />
      {found.map((x) => <Pressable key={x.id} onPress={() => add(x)} accessibilityRole="button" accessibilityLabel={'Add ' + x.part_no}
        style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line }}>
        <T><T b>{x.part_no}</T> {x.name}</T>
        <T mute size={13}>In stock <T size={13} b={x.stock < 0} color={x.stock < 0 ? c.alert : undefined}>{fq(x.stock, x.unit)}</T>{x.landing_rate ? ` · landing NPR ${inr(x.landing_rate)}` : ''}</T>
      </Pressable>)}
      {q.trim().length > 1 && !found.length && <T mute style={{ marginTop: 8 }}>No part matches “{q}”.</T>}
      {lines.map((l, i) => { const x = I.get(l.item_id) || { part_no: '?', name: '', unit: '' }
        return <Card key={l.item_id} style={{ marginTop: 10 }}>
          <View style={S.between}><T style={{ flex: 1 }}><T b>{x.part_no}</T> {x.name}</T>
            <Pressable onPress={() => setLines((ls) => ls.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel={'Remove ' + x.part_no} style={{ padding: 4 }}><T color={c.alert} b>Remove</T></Pressable></View>
          <Row style={{ marginTop: 8 }}>
            <View style={{ flex: 1, marginRight: 8 }}><T mute size={12}>Qty ({x.unit || 'pcs'})</T><Input value={l.qty} onChangeText={(v) => set(i, { qty: num(v) })} keyboardType="decimal-pad" accessibilityLabel={'Quantity of ' + x.part_no} /></View>
            <View style={{ flex: 1 }}><T mute size={12}>Rate (NPR)</T><Input value={l.rate} onChangeText={(v) => set(i, { rate: num(v) })} keyboardType="decimal-pad" accessibilityLabel={'Rate of ' + x.part_no} /></View>
          </Row>
          <T b style={{ marginTop: 6, textAlign: 'right' }}>NPR {inr(Math.round((+l.qty || 0) * (+l.rate || 0) * 100))}</T>
        </Card> })}
      {!lines.length && <Empty text={kind === 'PI' ? 'Search above, or pick an open purchase order.' : 'Search above and tap a part to add it.'} />}

      {kind !== 'PO' && <Row style={{ marginTop: 12 }}><Chip text="With VAT" on={vat} onPress={() => setVat(true)} /><Chip text="No VAT" on={!vat} onPress={() => setVat(false)} /></Row>}
      <Card style={{ marginTop: 10 }}>
        <View style={S.between}><T mute>Parts</T><T>NPR {inr(sub0)}</T></View>
        {kind !== 'PO' && <View style={S.between}><T mute>VAT {vat ? (Number(it.data?.vat_rate) || 13) + '%' : ''}</T><T>NPR {inr(vatAmt)}</T></View>}
        <View style={[S.between, { marginTop: 4 }]}><T b>Total</T><T b size={17}>NPR {inr(sub0 + (kind === 'PO' ? 0 : vatAmt))}</T></View>
      </Card>
      <Label>{kind === 'PO' ? 'Their quotation no. (optional)' : kind === 'PI' ? 'Supplier\'s bill no.' : kind === 'CN' ? 'Against bill no. (optional)' : 'Debit note / their credit note no. (optional)'}</Label>
      <Input value={ref} onChangeText={setRef} accessibilityLabel="Bill number" />
      <Label>Date (YYYY-MM-DD)</Label><Input value={date} onChangeText={setDate} accessibilityLabel="Date" />
      <Label>{kind === 'PO' ? 'Note' : 'Narration'}</Label>
      <Input value={note} onChangeText={setNote} multiline style={{ minHeight: 56, textAlignVertical: 'top' }} accessibilityLabel="Narration" />
      {err ? <T color={c.alert} style={{ marginTop: 10 }} accessibilityLiveRegion="polite">{err}</T> : null}
      <Row style={{ marginTop: 14 }}><Btn title="Cancel" onPress={nav.pop} style={{ flex: 1, marginRight: 8 }} /><Btn kind="primary" busy={busy} title={go} onPress={save} style={{ flex: 2 }} /></Row>
    </Loading>
  </ScrollView>
}
