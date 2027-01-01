// The owner's Reports tab: Books (day book, ledgers, group vouchers, group summary, outstanding), Inventory (stock,
// FSN), Nepal (Fatbari, Annex 13, confirmation letter), Financials (trial balance, P&L, balance sheet, ratios).
import { useMemo, useState } from 'react'
import { View, Pressable, ScrollView, FlatList } from 'react-native'
import { useNav } from '../nav.js'
import { T, Btn, Card, Chip, Row, Input, Empty, useTheme, s as S } from '../ui.js'
import { useRpc, Loading, SkelRows, Amt, inr, qty, bsDay, periodOf, PeriodPick, shareText } from './common.js'

const LIST = [
  ['BOOKS', '#7a5a2e', [['📅', 'Day Book', 'Every transaction, by date', 'ownerDaybook', { base: '' }],
    ['📒', 'Ledgers', 'Statement of any party or account', 'ownerLedgers', {}],
    ['🗂', 'Group Vouchers', 'Everything posted under one group', 'ownerGroups', { mode: 'vouchers' }],
    ['📑', 'Group Summary', 'Balances group by group, as in Tally', 'ownerGroupSummary', {}],
    ['👛', 'Outstanding', 'Pending bills, party by party and bill by bill', 'ownerOutstanding', { kind: 'customer' }]]],
  ['INVENTORY', '#c7641a', [['📦', 'Stock', 'What is in each godown', 'stock', {}], ['⏱', 'FSN Analysis', 'Fast, slow and non-moving parts', 'ownerFsn', {}]]],
  ['NEPAL', '#b3262d', [['🏛', 'Nepal Fatbari', 'The four IRD registers', 'ownerFatbari', {}], ['🧾', 'Annex 13', 'Party schedule for the annexure (अनुसूची १३)', 'ownerAnnex', {}],
    ['✉', 'Confirmation Letter', 'Balance confirmation for a party', 'ownerConfirm', {}]]],
  ['FINANCIALS', '#2f5f8a', [['⚖', 'Trial Balance', 'Debit and credit of every group', 'ownerGroupSummary', { title: 'Trial Balance' }],
    ['📈', 'Profit & Loss', 'Income against expenses, and the net profit', 'ownerPL', {}], ['🏦', 'Balance Sheet', 'What the business owns and owes', 'ownerBS', {}],
    ['🧮', 'Ratio Analysis', 'The health of the business in ratios', 'ownerRatios', {}]]],
]
export function OwnerReports() {
  const { c } = useTheme(), nav = useNav()
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={26}>Reports</T>
    {LIST.map(([head, ink, rows]) => <View key={head}>
      <Row style={{ marginTop: 20, marginBottom: 8 }}><View style={{ width: 18, height: 4, borderRadius: 2, backgroundColor: ink, marginRight: 10 }} /><T b size={13} color={ink} style={{ letterSpacing: 2 }}>{head}</T>
        <View style={{ flex: 1, height: 1, backgroundColor: c.line, marginLeft: 10 }} /></Row>
      <View style={{ backgroundColor: c.card, borderRadius: 16, borderColor: c.line, borderWidth: 1, overflow: 'hidden' }}>
        {rows.map(([icon, title, sub, page, props], i) => <Pressable key={title} onPress={() => nav.push(page, props)} accessibilityRole="button" accessibilityLabel={title}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', padding: 14, borderTopColor: c.line, borderTopWidth: i ? 1 : 0, opacity: pressed ? 0.7 : 1 })}>
          <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: c.chip, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><T size={19} color={ink}>{icon}</T></View>
          <View style={{ flex: 1 }}><T b size={16}>{title}</T><T mute size={13}>{sub}</T></View><T mute size={18}>›</T>
        </Pressable>)}
      </View>
    </View>)}
    <T mute size={12} style={{ marginTop: 16 }}>⟳ Every figure here is the books' own, as they last sent them to the cloud.</T>
  </ScrollView>
}

/** every ledger, searchable; one opens its statement */
export function OwnerLedgers() {
  const { c } = useTheme(), nav = useNav()
  const m = useRpc('owner_masters', {}, [])
  const [q, setQ] = useState('')
  const list = (m.data?.ledgers || []).filter((l) => !q || (l.name + ' ' + l.group).toLowerCase().includes(q.toLowerCase()))
  return <View style={{ flex: 1 }}>
    <View style={{ padding: 16, paddingBottom: 6 }}><T b size={24}>Ledgers</T><Input value={q} onChangeText={setQ} placeholder="Search ledger or group" style={{ marginTop: 10 }} accessibilityLabel="Search ledgers" /></View>
    <Loading st={m}>
      <FlatList data={list} keyExtractor={(x) => x.id} ListEmptyComponent={<Empty text="No ledger by that name." />}
        renderItem={({ item: l }) => <Pressable onPress={() => nav.push('ownerStatement', { title: l.name, sub: l.group, sel: { ledgers: [l.id] }, period: periodOf('year') })} accessibilityRole="button" accessibilityLabel={l.name}
          style={[S.between, { paddingHorizontal: 16, paddingVertical: 12, borderBottomColor: c.line, borderBottomWidth: 1, backgroundColor: c.card }]}>
          <View style={{ flex: 1, marginRight: 8 }}><T b>{l.name}</T><T mute size={12}>{l.group}</T></View><Amt p={l.balance} size={14} /></Pressable>} />
    </Loading>
  </View>
}

/** pick a group; its vouchers (a statement of everything under it) */
export function OwnerGroups() {
  const { c } = useTheme(), nav = useNav()
  const m = useRpc('owner_masters', {}, [])
  const [q, setQ] = useState('')
  const list = (m.data?.groups || []).filter((g) => !q || g.name.toLowerCase().includes(q.toLowerCase()))
  return <View style={{ flex: 1 }}>
    <View style={{ padding: 16, paddingBottom: 6 }}><T b size={24}>Group Vouchers</T><T mute>Pick a group: every voucher posted to a ledger under it.</T>
      <Input value={q} onChangeText={setQ} placeholder="Search groups" style={{ marginTop: 10 }} accessibilityLabel="Search groups" /></View>
    <Loading st={m}>
      <FlatList data={list} keyExtractor={(x) => x.id}
        renderItem={({ item: g }) => <Pressable onPress={() => nav.push('ownerStatement', { title: g.name, sub: 'Group vouchers', sel: { group: g.name }, period: periodOf('year') })} accessibilityRole="button" accessibilityLabel={g.name}
          style={[S.between, { paddingHorizontal: 16, paddingVertical: 12, borderBottomColor: c.line, borderBottomWidth: 1, backgroundColor: c.card }]}>
          <View style={{ flex: 1 }}><T b>{g.name}</T>{g.parent ? <T mute size={12}>under {g.parent}</T> : null}</View><T mute>›</T></Pressable>} />
    </Loading>
  </View>
}

/** Tally's Group Summary: no group = the primary groups (the trial balance); a group opens to its sub-groups and ledgers */
export function OwnerGroupSummary({ group, title, period: p0 }) {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => p0 || periodOf('year'))
  const q = useRpc('owner_group_summary', { p: { group: group || '', from: period.from, to: period.to } }, [])
  const d = q.data
  const tb = !group
  const dr = (d?.lines || []).reduce((s, l) => s + Math.max(0, Number(l.closing)), 0), cr = (d?.lines || []).reduce((s, l) => s + Math.max(0, -Number(l.closing)), 0)
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={24}>{group || title || 'Group Summary'}</T>{d?.parent ? <T mute>under {d.parent}</T> : tb ? <T mute>Closing balance of each primary group</T> : null}
    <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
    <Loading st={q} skeleton={<SkelRows />}>{d && <Card style={{ marginTop: 10, paddingVertical: 4 }}>
      <Row style={{ paddingVertical: 8, borderBottomColor: c.line, borderBottomWidth: 1 }}><T mute b size={12} style={{ flex: 1 }}>PARTICULARS</T><T mute b size={12} style={{ width: 110, textAlign: 'right' }}>DEBIT</T><T mute b size={12} style={{ width: 110, textAlign: 'right' }}>CREDIT</T></Row>
      {d.lines.length ? d.lines.map((l, i) => <Pressable key={l.kind + l.name} accessibilityRole="button" accessibilityLabel={l.name}
        onPress={() => l.kind === 'group' ? nav.push('ownerGroupSummary', { group: l.name, period }) : nav.push('ownerStatement', { title: l.name, sub: group, sel: { ledgers: [l.ledger] }, period })}
        style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderTopColor: c.line, borderTopWidth: i ? 1 : 0 }}>
        <View style={{ flex: 1, marginRight: 6 }}><T b={l.kind === 'group'}>{l.name}</T><T mute size={11}>{l.kind === 'group' ? 'group' : 'ledger'}{Number(l.opening) ? ` · opening ${inr(l.opening)} ${Number(l.opening) < 0 ? 'Cr' : 'Dr'}` : ''}</T></View>
        <T style={{ width: 110, textAlign: 'right' }} b>{Number(l.closing) > 0 ? inr(l.closing) : ''}</T><T style={{ width: 110, textAlign: 'right' }} b color={c.alert}>{Number(l.closing) < 0 ? inr(l.closing) : ''}</T>
      </Pressable>) : <Empty text="Nothing under this group in the period." />}
      <Row style={{ paddingVertical: 10, borderTopColor: c.text, borderTopWidth: 1 }}><T b style={{ flex: 1 }}>Total</T><T b style={{ width: 110, textAlign: 'right' }}>{inr(dr)}</T><T b style={{ width: 110, textAlign: 'right' }}>{inr(cr)}</T></Row>
      {tb && dr !== cr ? <T size={12} color={c.warn} style={{ paddingBottom: 8 }}>Differs by NPR {inr(Math.abs(dr - cr))}: the opening balances don't tally, or the opening stock is not on a ledger.</T> : null}
    </Card>}</Loading>
  </ScrollView>
}

export function OwnerBS() {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => periodOf('year'))
  const q = useRpc('owner_balance_sheet', { d_to: period.to }, [])
  const d = q.data
  const Side = ({ title, rows, extra, total }) => <Card style={{ marginTop: 10 }}>
    <T b size={17} style={{ marginBottom: 6 }}>{title}</T>
    {rows.map((r) => <Pressable key={r.name} onPress={() => nav.push('ownerGroupSummary', { group: r.name, period })} accessibilityRole="button" accessibilityLabel={r.name} style={[S.between, { paddingVertical: 9, borderTopColor: c.line, borderTopWidth: 1 }]}>
      <T style={{ flex: 1 }}>{r.name} <T mute>›</T></T><T b>{inr(r.amount)}</T></Pressable>)}
    {extra.filter(Boolean).map(([l, v, onPress]) => <Pressable key={l} onPress={onPress} disabled={!onPress} style={[S.between, { paddingVertical: 9, borderTopColor: c.line, borderTopWidth: 1 }]}><T style={{ flex: 1 }}>{l}{onPress ? <T mute> ›</T> : null}</T><T b color={v < 0 ? c.alert : c.text}>{v < 0 ? '−' : ''}{inr(v)}</T></Pressable>)}
    <View style={[S.between, { paddingVertical: 10, borderTopColor: c.text, borderTopWidth: 1 }]}><T b>Total</T><T b size={16}>NPR {inr(total)}</T></View>
  </Card>
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={24}>Balance Sheet</T><T mute>As on {period.to ? bsDay(period.to) : ''}</T>
    <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
    <Loading st={q} skeleton={<SkelRows />}>{d && <>
      <Side title="Liabilities" rows={d.liabilities} total={d.liabilities_total}
        extra={[[Number(d.profit) >= 0 ? 'Profit & Loss A/c (profit)' : 'Profit & Loss A/c (loss)', Number(d.profit), () => nav.push('ownerPL', { period })], Number(d.opening_difference) > 0 ? ['Difference in opening balances', Number(d.opening_difference)] : null]} />
      <Side title="Assets" rows={d.assets} total={d.assets_total}
        extra={[['Closing stock', Number(d.closing_stock), () => nav.push('stock', {})], Number(d.opening_difference) < 0 ? ['Difference in opening balances', -Number(d.opening_difference)] : null]} />
      {Number(d.opening_difference) ? <T size={12} color={c.warn} style={{ marginTop: 6 }}>The opening balances in the books don't tally by NPR {inr(Math.abs(d.opening_difference))}; Tally shows it the same way. Ask your accountant to fix the openings.</T> : null}
    </>}</Loading>
  </ScrollView>
}

export function OwnerRatios() {
  const { c } = useTheme()
  const [period, setPeriod] = useState(() => periodOf('year'))
  const q = useRpc('owner_ratios', { d_from: period.from, d_to: period.to }, [])
  const d = q.data
  const R = ({ label, value, unit = '', sub, good }) => <View style={{ width: '50%', padding: 5 }}><Card style={{ minHeight: 98, marginBottom: 0 }}>
    <T mute size={12}>{label}</T><T b size={22} color={good == null ? c.text : good ? c.ok : c.alert}>{value == null ? '—' : value}{value == null ? '' : unit}</T>{sub ? <T mute size={11}>{sub}</T> : null}</Card></View>
  return <ScrollView contentContainerStyle={S.page}>
    <T b size={24}>Ratio Analysis</T>
    <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
    <Loading st={q} skeleton={<SkelRows />}>{d && <>
      <View style={[S.wrap, { marginHorizontal: -5, marginTop: 8 }]}>
        <R label="Current ratio" value={d.current_ratio} sub="current assets ÷ current liabilities; 1.5+ is comfortable" good={d.current_ratio == null ? null : d.current_ratio >= 1.5} />
        <R label="Quick ratio" value={d.quick_ratio} sub="without the stock; 1+ means bills can be paid" good={d.quick_ratio == null ? null : d.quick_ratio >= 1} />
        <R label="Gross margin" value={d.gross_margin} unit="%" sub={`gross profit NPR ${inr(d.gross_profit, 0)}`} />
        <R label="Net margin" value={d.net_margin} unit="%" sub={`net profit NPR ${inr(d.net_profit, 0)}`} good={d.net_margin == null ? null : d.net_margin > 0} />
        <R label="Debtor days" value={d.debtor_days} unit=" days" sub={`shops take this long to pay · NPR ${inr(d.debtors, 0)} out`} />
        <R label="Creditor days" value={d.creditor_days} unit=" days" sub={`you take this long to pay · NPR ${inr(d.creditors, 0)} owed`} />
        <R label="Stock days" value={d.stock_days} unit=" days" sub="how long stock sits before it sells" />
        <R label="Stock turnover" value={d.stock_turnover} unit="×" sub="times the stock sold over in the period" />
      </View>
      <Card style={{ marginTop: 10 }}>
        {[['Sales', d.sales], ['Purchase', d.purchase], ['Current assets (with stock)', d.current_assets], ['Current liabilities', d.current_liabilities], ['Cash and bank', d.cash_bank], ['Closing stock', d.stock]].map(([l, v]) =>
          <View key={l} style={[S.between, { paddingVertical: 5 }]}><T mute>{l}</T><T b>NPR {inr(v, 0)}</T></View>)}
      </Card>
    </>}</Loading>
  </ScrollView>
}

const FSN = { F: ['Fast', '#1d7a3a'], S: ['Slow', '#b7791f'], N: ['Non-moving', '#b42318'] }
export function OwnerFsn() {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => periodOf('year')), [only, setOnly] = useState('')
  const q = useRpc('owner_fsn', { d_from: period.from, d_to: period.to }, [])
  const rows = (q.data?.rows || []).filter((r) => !only || r.cls === only)
  return <View style={{ flex: 1 }}>
    <View style={{ padding: 16, paddingBottom: 4 }}><T b size={24}>FSN Analysis</T>
      <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
      <Row style={{ marginTop: 8 }}>{['F', 'S', 'N'].map((k) => <Chip key={k} text={`${FSN[k][0]} ${q.data?.summary?.[k] ?? ''}`} on={only === k} onPress={() => setOnly(only === k ? '' : k)} />)}</Row></View>
    <Loading st={q}>
      <FlatList data={rows} keyExtractor={(x) => x.id} ListEmptyComponent={<Empty text="No parts." />}
        ListFooterComponent={<T mute size={12} style={{ padding: 16 }}>The parts that sold are ranked by what went out: the first 70% of it is fast, the rest slow. In stock and not sold in the period: non-moving.</T>}
        renderItem={({ item: x }) => <Pressable onPress={() => nav.push('ownerItem', { id: x.id, name: x.name, period })} accessibilityRole="button" accessibilityLabel={x.name}
          style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 11, borderBottomColor: c.line, borderBottomWidth: 1, backgroundColor: c.card }}>
          <View style={{ width: 8, height: 36, borderRadius: 4, backgroundColor: FSN[x.cls][1], marginRight: 10 }} />
          <View style={{ flex: 1, marginRight: 8 }}><T b numberOfLines={2}>{x.name}</T><T mute size={12}>{FSN[x.cls][0]} · sold {qty(x.sold_qty, x.unit)}{Number(x.sold_value) ? ` · NPR ${inr(x.sold_value, 0)}` : ''}</T></View>
          <View style={{ alignItems: 'flex-end' }}><T b color={Number(x.stock) < 0 ? c.alert : c.text}>{Number(x.stock) < 0 ? '−' : ''}{qty(x.stock, x.unit)}</T><T mute size={11}>in stock</T></View>
        </Pressable>} />
    </Loading>
  </View>
}

const REG = [['sales', 'Sales', 'बिक्री खाता'], ['sales_return', 'Sales Return', 'बिक्री फिर्ता'], ['purchase', 'Purchase', 'खरिद खाता'], ['purchase_return', 'Purchase Return', 'खरिद फिर्ता']]
export function OwnerFatbari() {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => periodOf('month')), [kind, setKind] = useState('sales')
  const q = useRpc('owner_fatbari', { kind, d_from: period.from, d_to: period.to }, [])
  const d = q.data, party = kind.startsWith('sales') ? 'Buyer' : 'Supplier'
  const share = () => d && shareText([`${REG.find((r) => r[0] === kind)[1]} Register, ${period.label}`, 'Miti, Bill, Name, PAN, Total, Non-taxable, Taxable, VAT',
    ...d.bills.map((b) => [bsDay(b.date), b.ref || b.no, b.party, b.pan || '-', inr(b.total), inr(b.non_taxable), inr(b.taxable), inr(b.vat)].join(', ')),
    `Total: ${inr(d.totals.total)} · taxable ${inr(d.totals.taxable)} · VAT ${inr(d.totals.vat)}`].join('\n'))
  return <View style={{ flex: 1 }}>
    <View style={{ padding: 16, paddingBottom: 4 }}>
      <View style={S.between}><T b size={24}>Nepal Fatbari</T><Pressable onPress={share} accessibilityRole="button" accessibilityLabel="Share" hitSlop={10}><T b color={c.red}>⇪ Share</T></Pressable></View>
      <T mute>The four registers IRD asks for</T>
      <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>{REG.map(([k, l, np]) => <Chip key={k} text={`${l} · ${np}`} on={kind === k} onPress={() => setKind(k)} />)}</ScrollView>
      {d && <Card style={{ marginTop: 8 }}><View style={S.between}><T mute>{d.totals.count} bills · total</T><T b>NPR {inr(d.totals.total)}</T></View>
        <View style={S.between}><T mute>Taxable</T><T>NPR {inr(d.totals.taxable)}</T></View><View style={S.between}><T mute>Non-taxable</T><T>NPR {inr(d.totals.non_taxable)}</T></View>
        <View style={S.between}><T mute>VAT</T><T b>NPR {inr(d.totals.vat)}</T></View></Card>}
    </View>
    <Loading st={q}>
      <FlatList data={d?.bills || []} keyExtractor={(x) => x.id} ListEmptyComponent={<Empty text="Nothing in this register for the period." />}
        renderItem={({ item: b }) => <Pressable onPress={() => nav.push('ownerVoucher', { id: b.id })} accessibilityRole="button" accessibilityLabel={b.party}
          style={{ paddingHorizontal: 16, paddingVertical: 10, borderBottomColor: c.line, borderBottomWidth: 1, backgroundColor: c.card }}>
          <View style={S.between}><T b style={{ flex: 1 }} numberOfLines={1}>{b.party || '—'}</T><T b>NPR {inr(b.total)}</T></View>
          <View style={S.between}><T mute size={12}>{bsDay(b.date)} · {b.ref || b.no} · {party} PAN {b.pan || '—'}</T><T mute size={12}>{Number(b.vat) ? `VAT ${inr(b.vat)}` : 'non-taxable'}</T></View>
        </Pressable>} />
    </Loading>
  </View>
}

export function OwnerAnnex() {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => periodOf('year')), [min, setMin] = useState('100000')
  const q = useRpc('owner_annex13', { d_from: period.from, d_to: period.to, lim: Math.round((+min || 0) * 100) }, [])
  const rows = q.data?.rows || [], noPan = rows.filter((r) => !r.pan).length
  return <View style={{ flex: 1 }}>
    <View style={{ padding: 16, paddingBottom: 4 }}><T b size={24}>Annex 13</T><T mute>Parties you bought from or sold to above the limit (अनुसूची १३)</T>
      <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
      <Row style={{ marginTop: 8 }}><T mute style={{ marginRight: 8 }}>Above NPR</T><Input value={min} onChangeText={(v) => setMin(v.replace(/\D/g, ''))} keyboardType="number-pad" style={{ flex: 1 }} accessibilityLabel="Limit" /></Row>
      {noPan ? <T size={12} color={c.warn} style={{ marginTop: 6 }}>{noPan} of them {noPan === 1 ? 'has' : 'have'} no PAN on the ledger: add it before filing.</T> : null}</View>
    <Loading st={q}>
      <FlatList data={rows} keyExtractor={(x) => x.id} ListEmptyComponent={<Empty text="No party above the limit in the period." />}
        ListFooterComponent={<T mute size={12} style={{ padding: 16 }}>Returns are taken off. The limit is set to the usual Rs 1 lakh: check this year's figure with your auditor.</T>}
        renderItem={({ item: x }) => <Pressable onPress={() => nav.push('ownerParty', { id: x.id, name: x.party })} accessibilityRole="button" accessibilityLabel={x.party}
          style={{ paddingHorizontal: 16, paddingVertical: 10, borderBottomColor: c.line, borderBottomWidth: 1, backgroundColor: c.card }}>
          <View style={S.between}><T b style={{ flex: 1 }}>{x.party}</T><T mute size={12} color={x.pan ? c.mute : c.alert}>{x.pan ? 'PAN ' + x.pan : 'no PAN'}</T></View>
          {Number(x.s_taxable) + Number(x.s_non) ? <T size={13}>Sales · {[Number(x.s_taxable) ? `taxable ${inr(x.s_taxable, 0)}` : '', Number(x.s_non) ? `non-taxable ${inr(x.s_non, 0)}` : ''].filter(Boolean).join(' · ')}</T> : null}
          {Number(x.p_taxable) + Number(x.p_non) ? <T size={13}>Purchase · {[Number(x.p_taxable) ? `taxable ${inr(x.p_taxable, 0)}` : '', Number(x.p_non) ? `non-taxable ${inr(x.p_non, 0)}` : ''].filter(Boolean).join(' · ')}</T> : null}
        </Pressable>} />
    </Loading>
  </View>
}
