// Money: collect cash or a cheque (receipt + WhatsApp), enter the day's expenses, see what he holds and what he took.
import { useMemo, useState } from 'react'
import { ScrollView, View, Pressable, Modal, FlatList } from 'react-native'
import { useStore, ONLINE_VIA } from '../../../shared/store/store.jsx'
import { visibleCustomers } from '../../../shared/store/calc.js'
import { feat } from '../../../shared/store/features.js'
import { cashWith, chequesInHand, fieldCollections, fieldExpenses, stationName, stationOf, toCollect, receiptText, EXP_CATS, thisMonthKey, periodRange } from '../../../shared/store/field.js'
import { rs, fmtDate, sum, todayISO } from '../../../shared/lib/format.js'
import { bsISO, fromBS } from '../../../shared/lib/bs.js'
import { T, Btn, Card, Input, Chip, Row, Stat, Badge, Empty, Label, owes, useTheme, s as S } from '../ui.js'
import { open, phoneDigits } from '../helpers.js'

const TONE = { 'In hand': 'warn', Deposited: 'info', Cleared: 'ok', Bounced: 'alert', Pending: 'warn', Approved: 'ok', Rejected: 'alert' }

export default function Money({ partnerId, part = 'collect' }) {
  const { state: st, user } = useStore(), { c } = useTheme()
  const on = k => user.role !== 'Salesman' || feat(st, k)
  const segs = [['collect', 'Collect'], ['expense', 'Expenses'], ['history', 'History']].filter(([k]) => k === 'history' || on(k === 'expense' ? 'expenses' : 'collect'))
  const [seg0, setSeg] = useState(part), seg = segs.some(([k]) => k === seg0) ? seg0 : segs[0][0]
  const cw = cashWith(st, user.id), chq = chequesInHand(st, user.id)
  const waiting = fieldExpenses(st, user.id).filter(e => e.status === 'Pending')
  return <ScrollView contentContainerStyle={S.page} keyboardShouldPersistTaps="handled">
    <T style={S.h1}>Money</T>
    <View style={[S.wrap, { marginHorizontal: -4, marginTop: 8 }]}>
      <Stat label="Cash with you" value={rs(cw.holding)} tone={cw.holding < 0 ? 'alert' : undefined} />
      <Stat label={`Cheques in hand (${chq.length})`} value={rs(sum(chq, p => p.amount))} />
    </View>
    <T mute size={12} style={{ marginTop: 2 }}>Collected {rs(cw.got)} cash · handed over {rs(cw.gave)} · approved expenses {rs(cw.spent)}{waiting.length ? ` · ${waiting.length} expense${waiting.length > 1 ? 's' : ''} waiting` : ''}</T>
    <View style={[S.wrap, { marginTop: 14 }]}>
      {segs.map(([k, l]) => <Chip key={k} text={l} on={seg === k} onPress={() => setSeg(k)} />)}
    </View>
    {seg === 'collect' && <Collect partnerId={partnerId} />}
    {seg === 'expense' && <Expenses />}
    {seg === 'history' && <History />}
  </ScrollView>
}

function Collect({ partnerId }) {
  const { state: st, user, actions, setToast } = useStore(), { c } = useTheme()
  const [pid, setPid] = useState(partnerId || ''), [picking, setPicking] = useState(false)
  const [mode, setMode] = useState('Cash'), [amt, setAmt] = useState(''), [note, setNote] = useState('')
  const [chq, setChq] = useState({ bank: '', no: '', date: bsISO(todayISO()) })
  const accounts = st.bankAccounts || []
  const [onl, setOnl] = useState({ via: 'Fonepay', ref: '', bankId: accounts.find(a => a.isDefault)?.id || accounts[0]?.id || '' })
  const [done, setDone] = useState(null)
  const due = toCollect(st, user.id), row = due.find(x => x.p.id === pid), p = st.partners.find(x => x.id === pid)
  const chqAD = /^\d{4}-\d{1,2}-\d{1,2}$/.test(chq.date) ? fromBS(...chq.date.split('-').map(Number)) : ''
  const submit = () => {
    if (mode === 'Cheque' && !chqAD) { setToast({ ok: false, text: 'Type the cheque date in BS, like 2083-09-10' }); return }
    const before = st.seq.RC
    if (actions.collect({ partnerId: pid, mode, amount: amt, note, cheque: mode === 'Cheque' ? { ...chq, date: chqAD } : undefined, online: mode === 'Online' ? onl : undefined })) {
      setDone('RC-' + String(before).padStart(4, '0')); setAmt(''); setNote(''); setChq({ bank: '', no: '', date: bsISO(todayISO()) }); setOnl({ ...onl, ref: '' })
    }
  }
  if (done) { const rc = st.payments.find(x => x.no === done), cust = rc && st.partners.find(x => x.id === rc.partnerId)
    return <Card style={{ borderColor: c.ok, backgroundColor: c.okBg }}>
      <T b size={17}>Receipt {done}</T>
      {rc && <T style={{ marginTop: 4 }}>{rs(rc.amount)} {rc.mode === 'Cheque' ? `cheque ${rc.cheque.no}` : rc.mode === 'Online' ? `${rc.cheque.bank} ref ${rc.cheque.no}` : 'cash'} from {cust?.name}</T>}
      <Row style={{ marginTop: 12 }}>
        {rc && phoneDigits(cust) ? <Btn kind="primary" title="Send receipt on WhatsApp" style={{ flex: 1, marginRight: 8 }} onPress={() => open('https://wa.me/' + phoneDigits(cust) + '?text=' + encodeURIComponent(receiptText(st, rc)))} /> : null}
        <Btn title="Next collection" style={{ flex: 1 }} onPress={() => { setDone(null); setPid('') }} />
      </Row>
    </Card> }

  return <View>
    <Card onPress={() => setPicking(true)} accessibilityLabel={p ? 'Customer ' + p.name + '. Change' : 'Choose customer'}>
      <T mute size={13}>Customer</T>
      <T b size={16}>{p ? p.name : 'Choose customer…'}</T>
      {p && <T mute size={13}>{stationName(st, p)} station{feat(st, 'balances') || user.role !== 'Salesman' ? ` · outstanding ${owes(rs, row?.bal ?? 0)}` : ''}{row?.pdc ? ` · PDC ${rs(row.pdc)} not cleared` : ''}{row?.overdue ? ` · ${rs(row.overdue)} over 30 days` : ''}</T>}
    </Card>
    <Label>Paid by</Label>
    <View style={S.wrap}>{[['Cash', 'Cash'], ['Cheque', 'Cheque'], ['Online', 'QR / online']].map(([m, l]) => <Chip key={m} text={l} on={mode === m} onPress={() => setMode(m)} />)}</View>
    <Label>Amount (Rs)</Label>
    <Input keyboardType="decimal-pad" value={amt} onChangeText={setAmt} placeholder={row ? 'Balance ' + Math.round(row.bal).toLocaleString('en-IN') : '0'} accessibilityLabel="Amount collected" />
    {row && <View style={[S.wrap, { marginTop: 8 }]}>
      {row.overdue > 0 && row.overdue < row.bal && <Chip text={'Overdue ' + rs(row.overdue)} onPress={() => setAmt(String(Math.round(row.overdue)))} />}
      <Chip text={'Full ' + rs(row.bal)} onPress={() => setAmt(String(Math.round(row.bal)))} />
    </View>}
    {mode === 'Cheque' && <>
      <Label>Cheque bank</Label><Input value={chq.bank} onChangeText={bank => setChq({ ...chq, bank })} placeholder="e.g. Nabil Bank" accessibilityLabel="Cheque bank" />
      <Label>Cheque number</Label><Input value={chq.no} onChangeText={no => setChq({ ...chq, no })} keyboardType="number-pad" accessibilityLabel="Cheque number" />
      <Label>Cheque date (BS, YYYY-MM-DD)</Label><Input value={chq.date} onChangeText={date => setChq({ ...chq, date })} accessibilityLabel="Cheque date in BS" />
      {chq.date && !chqAD && <T size={12} color={c.alert}>Type the date like 2083-09-10</T>}
      {chqAD && chqAD > todayISO() && <T size={12} color={c.warn}>Post-dated — the office deposits it on {fmtDate(chqAD)}</T>}
    </>}
    {mode === 'Online' && <>
      <Label>Paid with</Label>
      <View style={S.wrap}>{ONLINE_VIA.map(v => <Chip key={v} text={v} on={onl.via === v} onPress={() => setOnl({ ...onl, via: v })} />)}</View>
      <Label>Transaction ID / reference (from their phone's payment screen)</Label>
      <Input value={onl.ref} onChangeText={ref => setOnl({ ...onl, ref })} autoCapitalize="characters" autoCorrect={false} accessibilityLabel="Transaction ID" />
      {accounts.length > 1 && <><Label>Into which account</Label>
        <View style={S.wrap}>{accounts.map(a => <Chip key={a.id} text={a.name} on={onl.bankId === a.id} onPress={() => setOnl({ ...onl, bankId: a.id })} />)}</View></>}
    </>}
    <Label>Note (optional)</Label>
    <Input value={note} onChangeText={setNote} placeholder="e.g. against Poush bills" accessibilityLabel="Note" />
    <Btn kind="primary" title={`Collect${amt ? ' Rs ' + (+amt || 0).toLocaleString('en-IN') : ''}`} onPress={submit} disabled={!pid} style={{ marginTop: 14 }} />
    <T mute size={12} style={{ marginTop: 8 }}>{mode === 'Cheque' ? 'A cheque is a PDC: the shop’s balance drops only when it clears at the bank. Hand it over at the office.' : mode === 'Online' ? 'The shop’s balance drops when the office sees the money in the account. Check the payment went through on their phone before you leave.' : 'The customer’s balance drops now. The money stays with you until you hand it over at the office.'}</T>

    <T style={S.h2}>To collect</T>
    {due.slice(0, 8).map(x => <Card key={x.p.id} onPress={() => setPid(x.p.id)} accessibilityLabel={'Collect from ' + x.p.name} style={x.p.id === pid ? { borderColor: c.navy } : null}>
      <View style={S.between}><T b style={{ flex: 1 }}>{x.p.name}</T><T b>{rs(x.bal)}</T></View>
      {x.pdc > 0 && <T mute size={12}>PDC {rs(x.pdc)} not cleared</T>}
      <View style={S.between}><T mute size={13}>{x.station}</T>{x.old > 0 ? <T size={13} color={c.alert}>{rs(x.old)} over 60 days</T> : x.overdue > 0 ? <T size={13} color={c.warn}>{rs(x.overdue)} over 30 days</T> : null}</View>
    </Card>)}
    {!due.length && <Empty text="Nobody on your routes owes anything." />}
    <ShopPicker open={picking} onClose={() => setPicking(false)} onPick={id => { setPid(id); setPicking(false) }} />
  </View>
}

function ShopPicker({ open: isOpen, onClose, onPick }) {
  const { state: st, user } = useStore(), { c } = useTheme()
  const [q, setQ] = useState(''), [stn, setStn] = useState('')
  const all = useMemo(() => visibleCustomers(st, user), [st, user])
  const stations = [...new Map(all.map(p => { const x = stationOf(st, p); return [x?.id || '', x?.name || p.town] })).entries()]
  const list = all.filter(p => (!stn || (stationOf(st, p)?.id || '') === stn) && (!q || (p.name + ' ' + p.town).toLowerCase().includes(q.toLowerCase())))
  return <Modal visible={isOpen} animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: c.bg, padding: 16, paddingTop: 40 }}>
      <View style={S.between}><T style={S.h1}>Choose customer</T><Btn small title="Close" onPress={onClose} /></View>
      <Input style={{ marginVertical: 12 }} placeholder="Search shop or town" value={q} onChangeText={setQ} accessibilityLabel="Search customers" />
      <View style={S.wrap}><Chip text="All stations" on={!stn} onPress={() => setStn('')} />{stations.map(([id, name]) => <Chip key={id} text={name} on={stn === id} onPress={() => setStn(id)} />)}</View>
      <FlatList data={list} keyExtractor={p => p.id} keyboardShouldPersistTaps="handled" ListEmptyComponent={<Empty text="No customer matches." />}
        renderItem={({ item: p }) => <Card onPress={() => onPick(p.id)} accessibilityLabel={p.name}><T b>{p.name}</T><T mute size={13}>{stationName(st, p)} station</T></Card>} />
    </View>
  </Modal>
}

function Expenses() {
  const { state: st, user, actions } = useStore(), { c } = useTheme()
  const [cat, setCat] = useState(EXP_CATS[0]), [amt, setAmt] = useState(''), [note, setNote] = useState('')
  const r = periodRange(thisMonthKey()), list = fieldExpenses(st, user.id).filter(e => e.date >= r.from).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const today = list.filter(e => e.date === todayISO())
  const add = () => { if (actions.addFieldExpense({ category: cat, amount: amt, note })) { setAmt(''); setNote('') } }
  return <View>
    <Label>What for</Label>
    <View style={S.wrap}>{EXP_CATS.map(x => <Chip key={x} text={x} on={cat === x} onPress={() => setCat(x)} />)}</View>
    <Label>Amount (Rs)</Label>
    <Input keyboardType="decimal-pad" value={amt} onChangeText={setAmt} accessibilityLabel="Amount spent" />
    <Label>Note (optional)</Label>
    <Input value={note} onChangeText={setNote} placeholder={cat === 'Fuel' ? 'e.g. 5 litres, Itahari pump' : 'e.g. lunch at Urlabari'} accessibilityLabel="Expense note" />
    <Btn kind="primary" title="Add expense" onPress={add} style={{ marginTop: 14 }} />
    <T mute size={12} style={{ marginTop: 8 }}>The supervisor approves it; approved expenses come off the cash you hand over. No bill to submit.</T>
    <View style={[S.between, { marginTop: 16 }]}><T b>This month</T><T mute size={13}>Today {rs(sum(today, e => e.amount))} · month {rs(sum(list, e => e.amount))}</T></View>
    {list.map(e => <Card key={e.id} style={{ marginTop: 8 }}>
      <View style={S.between}><T b>{e.category}</T><T b>{rs(e.amount)}</T></View>
      <View style={[S.between, { marginTop: 2 }]}><T mute size={13}>{fmtDate(e.date)} · {e.no}{e.note ? ' · ' + e.note : ''}</T><Badge tone={TONE[e.status]} text={e.status} /></View>
      {e.reason ? <T size={13} color={c.alert}>{e.reason}</T> : null}
    </Card>)}
    {!list.length && <Empty text="No expenses this month." />}
  </View>
}

function History() {
  const { state: st, user } = useStore()
  const r = periodRange(thisMonthKey())
  const list = fieldCollections(st, user.id).filter(p => p.date >= r.from).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const ho = (st.handovers || []).filter(h => h.salesmanId === user.id).slice(0, 6)
  return <View>
    <View style={S.between}><T b>{r.label}</T><T mute size={13}>{list.length} receipts · {rs(sum(list.filter(p => p.cheque?.status !== 'Bounced'), p => p.amount))}</T></View>
    {list.map(p => { const cust = st.partners.find(x => x.id === p.partnerId)
      return <Card key={p.id} style={{ marginTop: 8 }}>
        <View style={S.between}><T b style={{ flex: 1 }}>{cust?.name}</T><T b>{rs(p.amount)}</T></View>
        <View style={[S.between, { marginTop: 2 }]}><T mute size={13}>{p.no} · {fmtDate(p.date)} · {stationName(st, cust)}</T>
          {p.mode === 'Online' ? <Badge tone={p.cheque.status === 'Cleared' ? 'ok' : p.cheque.status === 'Bounced' ? 'alert' : 'info'} text={p.cheque.bank + ' · ' + (p.cheque.status === 'Cleared' ? 'received' : p.cheque.status === 'Bounced' ? 'not received' : 'office to check')} />
          : p.mode === 'Cheque' ? <Badge tone={TONE[p.cheque.status]} text={(['In hand', 'Deposited'].includes(p.cheque.status) ? 'PDC · ' : 'Cheque · ') + p.cheque.status} /> : <Badge text="Cash" />}</View>
      </Card> })}
    {!list.length && <Empty text="No collections this month yet." />}
    <T style={S.h2}>Cash handed over</T>
    {ho.map(h => <View key={h.id} style={[S.between, { marginBottom: 6 }]}><T>{fmtDate(h.date)} · {h.no} · to {h.by}</T><T b>{rs(h.amount)}</T></View>)}
    {!ho.length && <T mute>Nothing handed over yet.</T>}
  </View>
}
