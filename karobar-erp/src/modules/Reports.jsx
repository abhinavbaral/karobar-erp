import { useMemo, useState } from 'react'
import { useStore } from '../store/store.jsx'
import { docTotals, lineNet, itemMap, partnerMap } from '../store/calc.js'
import { short, addDays, todayISO, sum } from '../lib/format.js'
import { Card, Bars, Tabs } from '../components/ui.jsx'
import { USERS } from '../store/seed.js'

export default function Reports() {
  const { state: s } = useStore()
  const [range, setRange] = useState('30')
  const r = useMemo(() => {
    const from = addDays(todayISO(), -Number(range)), I = itemMap(s), P = partnerMap(s)
    const inv = s.docs.filter(d => d.kind === 'INV' && d.opening == null && d.date >= from)
    const lines = inv.flatMap(d => d.lines.map(l => ({ ...l, d, it: I[l.itemId], net: lineNet(l), cogs: l.qty * I[l.itemId].cost })))
    const group = (key, val = x => x.net) => Object.entries(lines.reduce((a, x) => { const k = key(x); a[k] = (a[k] || 0) + val(x); return a }, {})).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
    const brandGM = group(x => x.it.brand).map(b => { const ls = lines.filter(x => x.it.brand === b.label), gm = sum(ls, x => x.net - x.cogs); return { ...b, sub: (gm / b.value * 100).toFixed(0) + '% GM' } })
    return {
      total: sum(inv, d => docTotals(d, s.company.vat).sub), gm: sum(lines, x => x.net - x.cogs), count: inv.length,
      brand: brandGM, cat: group(x => x.it.cat),
      sm: group(x => USERS.find(u => u.id === x.d.salesmanId)?.name || 'Counter'),
      town: group(x => P[x.d.partnerId]?.town), items: group(x => x.it.code + ' ' + x.it.name).slice(0, 10),
      cust: group(x => P[x.d.partnerId]?.name).slice(0, 10),
      disc: sum(lines, x => x.qty * x.price - x.net),
    }
  }, [s, range])

  return <div className="page">
    <div className="ph"><div><h1>Reports</h1><p className="muted">{short(r.total)} sold across {r.count} invoices, gross margin {(r.gm / r.total * 100).toFixed(1)}%, {short(r.disc)} given away in discounts.</p></div>
      <Tabs value={range} onChange={setRange} tabs={[['7', '7 days'], ['30', '30 days'], ['90', '90 days']]} /></div>
    <div className="grid g-2">
      <Card title="Sales by brand (with gross margin)"><Bars rows={r.brand} fmt={short} /></Card>
      <Card title="Sales by salesman"><Bars rows={r.sm} fmt={short} accent /></Card>
      <Card title="Sales by town"><Bars rows={r.town} fmt={short} /></Card>
      <Card title="Sales by category"><Bars rows={r.cat} fmt={short} /></Card>
      <Card title="Top 10 parts"><Bars rows={r.items} fmt={short} /></Card>
      <Card title="Top 10 customers"><Bars rows={r.cust} fmt={short} accent /></Card>
    </div>
  </div>
}
