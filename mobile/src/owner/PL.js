// Profit & Loss the way Tally lays it out: the Trading Account, then the Profit & Loss Account. Every line opens its statement.
import { useState } from 'react'
import { View, Pressable, ScrollView } from 'react-native'
import { useNav } from '../nav.js'
import { T, Card, Row, useTheme, s as S } from '../ui.js'
import { useRpc, Loading, inr, periodOf, PeriodPick, shareText } from './common.js'

const TRADING = ['Sales Accounts', 'Purchase Accounts', 'Direct Expenses', 'Direct Incomes']

export function plFigures(d) {
  const g = (n) => (d?.groups || []).find((x) => x.name === n) || { name: n, amount: 0, lines: [] }
  const sales = -Number(g('Sales Accounts').amount)
  const purchases = Number(g('Purchase Accounts').amount)
  const directExp = Number(g('Direct Expenses').amount), directInc = -Number(g('Direct Incomes').amount)
  const opening = Number(d?.opening_stock || 0), closing = Number(d?.closing_stock || 0)
  const costOfSales = opening + purchases - closing
  const gross = sales + directInc - costOfSales - directExp
  const others = (d?.groups || []).filter((x) => !TRADING.includes(x.name))
  const indirectExp = others.filter((x) => x.nature === 'expense'), indirectInc = others.filter((x) => x.nature === 'income')
  const ie = indirectExp.reduce((s, x) => s + Number(x.amount), 0), ii = -indirectInc.reduce((s, x) => s + Number(x.amount), 0)
  const net = gross - ie + ii
  return { g, sales, purchases, directExp, directInc, opening, closing, costOfSales, gross, indirectExp, indirectInc, ie, ii, net }
}

const pct = (x, sales) => (sales ? ((x / sales) * 100).toFixed(2) + ' %' : '—')

function Block({ title, amount, sales, tone, lines, open, onToggle, onLine, note }) {
  const { c } = useTheme()
  return <Card style={{ borderLeftWidth: 4, borderLeftColor: tone }}>
    <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }} style={S.between}>
      <Row style={{ flex: 1 }}><T color={tone}>● </T><T b>{title}</T><T mute>  {lines?.length ? (open ? '▴' : '▾') : ''}</T></Row>
      <View style={{ alignItems: 'flex-end' }}><T b>{inr(amount)}</T><T size={11} color={tone}>{pct(amount, sales)}</T></View>
    </Pressable>
    {open && (lines || []).map((l, i) => <Pressable key={i} onPress={() => onLine?.(l)} disabled={!onLine || l.fixed} style={[S.between, { paddingVertical: 7, paddingLeft: l.indent ? 14 : 0 }]}>
      <T mute style={{ flex: 1 }}>{l.name}</T><T color={l.amount < 0 ? c.alert : c.text}>{l.amount < 0 ? '(−)' : ''}{inr(l.amount)}</T>{onLine && !l.fixed ? <T mute> ›</T> : null}
    </Pressable>)}
    {open && note ? <T mute size={12} style={{ marginTop: 4 }}>{note}</T> : null}
  </Card>
}

export function OwnerPL({ period: p0 }) {
  const { c } = useTheme(), nav = useNav()
  const [period, setPeriod] = useState(() => p0 || periodOf('year'))
  const [open, setOpen] = useState({ sales: true, cos: true })
  const q = useRpc('profit_loss', { d_from: period.from, d_to: period.to }, [])
  const F = plFigures(q.data)
  const tog = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }))
  const P = { from: period.from, to: period.to, label: period.label, kind: period.kind }
  const line = (l) => l.ledger ? nav.push('ownerStatement', { title: l.name, sel: { ledgers: [l.ledger] }, period: P }) : l.group ? nav.push('ownerStatement', { title: l.group, sel: { group: l.group }, period: P }) : null
  const flip = (ls) => (ls || []).map((l) => ({ ...l, amount: -Number(l.amount) }))
  const share = () => shareText(`Profit & Loss · ${period.label}\nSales ${inr(F.sales)}\nCost of sales ${inr(F.costOfSales)}\nGross profit ${inr(F.gross)} (${pct(F.gross, F.sales)})\nIndirect expenses ${inr(F.ie)}\nIndirect incomes ${inr(F.ii)}\nNet ${F.net >= 0 ? 'profit' : 'loss'} ${inr(F.net)} (${pct(F.net, F.sales)})`)
  return <ScrollView contentContainerStyle={S.page}>
    <View style={S.between}><T b size={22}>Profit & Loss</T><Pressable onPress={share} accessibilityRole="button" accessibilityLabel="Share"><T size={20}>⇪</T></Pressable></View>
    <PeriodPick value={period} onChange={setPeriod} style={{ marginTop: 10 }} />
    <Loading st={q}>{q.data && <>
      <View style={{ backgroundColor: '#1f2030', borderRadius: 16, padding: 16, marginTop: 12 }}>
        <T color={F.net >= 0 ? '#5fd38d' : '#ff8a80'} b size={12}>● NET {F.net >= 0 ? 'PROFIT' : 'LOSS'}</T>
        <T b color="#fff" size={28}>NPR {inr(F.net)}</T>
        <T color="#c9cad6" size={13}>{pct(F.net, F.sales)} of sales</T>
        <Row style={{ marginTop: 12 }}>
          {[['SALES', F.sales, '#5fd38d'], ['GROSS', F.gross, '#f7c948'], ['COST OF SALES', F.costOfSales, '#ff8a65']].map(([l, v, col]) => <View key={l} style={{ flex: 1, backgroundColor: '#2b2d40', borderRadius: 10, padding: 8, marginHorizontal: 3 }}>
            <T size={10} b color={col}>{l}</T><T b color="#fff" size={13}>{inr(v)}</T><T size={10} color="#c9cad6">{pct(v, F.sales)}</T></View>)}
        </Row>
      </View>

      <T b size={17} style={{ marginTop: 18, marginBottom: 6, textDecorationLine: 'underline' }}>Trading Account:</T>
      <Block title="Sales Accounts" amount={F.sales} sales={F.sales} tone={c.ok} open={open.sales} onToggle={() => tog('sales')} lines={flip(F.g('Sales Accounts').lines)} onLine={line} />
      <Block title="Cost of Sales" amount={F.costOfSales} sales={F.sales} tone="#f08c00" open={open.cos} onToggle={() => tog('cos')} onLine={line}
        lines={[{ name: 'Opening Stock', amount: F.opening, fixed: true }, { name: 'Add: Purchase Accounts', amount: F.purchases, group: 'Purchase Accounts' },
          ...(F.g('Purchase Accounts').lines || []).map((l) => ({ ...l, indent: true })), { name: 'Less: Closing Stock', amount: F.closing, fixed: true }]}
        note="Stock is valued at average cost." />
      <Block title="Direct Expenses" amount={F.directExp} sales={F.sales} tone="#8e3b46" open={open.de} onToggle={() => tog('de')} lines={F.g('Direct Expenses').lines} onLine={line} />
      {F.directInc ? <Block title="Direct Incomes" amount={F.directInc} sales={F.sales} tone={c.ok} open={open.di} onToggle={() => tog('di')} lines={flip(F.g('Direct Incomes').lines)} onLine={line} /> : null}
      <Card style={{ backgroundColor: c.dark ? '#2b2611' : '#fff8e1' }}><View style={S.between}><T b color="#b7791f">Gross {F.gross >= 0 ? 'Profit' : 'Loss'}</T><View style={{ alignItems: 'flex-end' }}><T b color="#b7791f">{inr(F.gross)}</T><T size={11} color="#b7791f">{pct(F.gross, F.sales)}</T></View></View></Card>

      <T b size={17} style={{ marginTop: 18, marginBottom: 6, textDecorationLine: 'underline' }}>Profit & Loss Account:</T>
      <Block title={`Gross ${F.gross >= 0 ? 'Profit' : 'Loss'} b/f`} amount={F.gross} sales={F.sales} tone="#e6b000" lines={[]} />
      {F.indirectExp.map((g) => <Block key={g.name} title={g.name} amount={Number(g.amount)} sales={F.sales} tone={c.alert} open={open[g.name]} onToggle={() => tog(g.name)} lines={g.lines} onLine={line} />)}
      {F.indirectInc.map((g) => <Block key={g.name} title={g.name} amount={-Number(g.amount)} sales={F.sales} tone={c.ok} open={open[g.name]} onToggle={() => tog(g.name)} lines={flip(g.lines)} onLine={line} />)}
      <Card style={{ backgroundColor: F.net >= 0 ? c.okBg : c.alertBg }}><View style={S.between}><T b color={F.net >= 0 ? c.ok : c.alert}>Net {F.net >= 0 ? 'Profit' : 'Loss'}</T><View style={{ alignItems: 'flex-end' }}><T b color={F.net >= 0 ? c.ok : c.alert}>{inr(F.net)}</T><T size={11} color={F.net >= 0 ? c.ok : c.alert}>{pct(F.net, F.sales)}</T></View></View></Card>
      <T mute size={12} style={{ marginTop: 8 }}>Percentages are of sales. A figure shown (−) sits on the other side of its section: an expense group that earned more than it cost.</T>
    </>}</Loading>
  </ScrollView>
}
