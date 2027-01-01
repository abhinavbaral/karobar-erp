import { useMemo } from 'react'
import { useStore } from '@shared/store/store.jsx'
import { docTotals, aging, stockValue, totalStock, IMPORT_STAGES, partnerMap, itemMap, landed } from '@shared/store/calc.js'
import { short, rs, sum, addDays, todayISO, daysBetween, fmtDate } from '@shared/lib/format.js'
import { orderStatuses } from '@shared/store/route.js'
import { Card, Stat, Columns, Badge, Steps, Bars, Btn } from '../components/ui.jsx'
import { salesmen } from '@shared/store/calc.js'
import { Attention, QuickLinks, RecentActivity, ForexCard, ApprovalDesk } from './CockpitPanels.jsx'

export default function Dashboard({ go }) {
  const { state: s, user } = useStore()
  const today = todayISO()
  const d = useMemo(() => {
    const v = s.company.vat, P = partnerMap(s)
    const inv = s.docs.filter(x => x.kind === 'INV' && x.opening == null)
    const month = today.slice(0, 7), last = addDays(today.slice(0, 8) + '01', -1).slice(0, 7)
    const mtd = sum(inv.filter(x => x.date.startsWith(month)), x => docTotals(x, v).sub)
    const dayOfMonth = Number(today.slice(8))
    const lastSame = sum(inv.filter(x => x.date.startsWith(last) && Number(x.date.slice(8)) <= dayOfMonth), x => docTotals(x, v).sub)
    const days = Array.from({ length: 30 }, (_, i) => addDays(today, i - 29))
    const daily = days.map((dt, i) => ({ label: fmtDate(dt), value: sum(inv.filter(x => x.date === dt), x => docTotals(x, v).sub), tick: i % 5 === 0 ? fmtDate(dt) : '', mark: dt === today }))
    const custs = s.partners.filter(p => p.type === 'C')
    const ag = custs.map(c => ({ c, a: aging(s, c.id) }))
    const recv = sum(ag, x => sum(Object.values(x.a)))
    const overdue = sum(ag, x => x.a['61-90'] + x.a['90+'])
    const worst = ag.map(x => ({ label: x.c.name, value: x.a['61-90'] + x.a['90+'] })).filter(x => x.value > 0).sort((a, b) => b.value - a.value).slice(0, 5)
    const openLC = s.imports.filter(i => i.stage !== 'Received' && ['Opened', 'Amended', 'Applied'].includes(i.lc.status))
    const lcExposure = sum(openLC, i => i.lc.amountInr * s.company.inrRate)
    const loans = sum(s.imports.filter(i => i.lc.loanAmt && i.lc.status !== 'Retired'), i => i.lc.loanAmt)
    const pending = s.docs.filter(x => x.kind === 'SO' && x.step != null)
    const low = s.items.filter(i => totalStock(i) <= i.reorder).map(i => ({ ...i, have: totalStock(i), inbound: sum(s.imports.filter(m => m.stage !== 'Received'), m => sum(m.lines.filter(l => l.itemId === i.id), l => l.qty)) }))
    const smToday = salesmen(s, true).map(u => {
      const vs = s.visits.filter(x => x.salesmanId === u.id && x.date === today)
      const orders = s.docs.filter(x => x.kind === 'SO' && x.salesmanId === u.id && x.date === today)
      return { u, vs, orders, value: sum(orders, o => docTotals(o, v).sub), live: vs.find(x => !x.out) }
    })
    return { P, mtd, lastSame, daily, recv, overdue, worst, openLC, lcExposure, loans, pending, low, smToday }
  }, [s, today])

  const change = d.lastSame ? (d.mtd - d.lastSame) / d.lastSame * 100 : 0
  const ownerQ = d.pending.filter(x => x.status === 'Pending Owner')
  const empty = !s.items.length && !s.docs.length && !s.partners.length
  const setup = [['Company details', !!s.company.name, 'settings'], ['Bank accounts', s.bankAccounts.length > 0, 'settings'], ['Items (stock)', s.items.length > 0, 'inventory'],
    ['Customers', s.partners.some(p => p.type === 'C'), 'partners'], ['Vendors', s.partners.some(p => p.type === 'S'), 'imports'], ['Salesmen', (s.salesmen || []).length > 0, 'salesmen']]
  const todo = setup.filter(x => !x[1]).length
  const headline = empty ? 'Blank books — set up your company to start.' : ownerQ.length
    ? `${ownerQ.length} order${ownerQ.length > 1 ? 's' : ''} waiting for your approval, and ${short(d.overdue)} is more than 60 days overdue.`
    : `Sales are ${change >= 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(0)}% on last month; ${short(d.overdue)} is more than 60 days overdue.`

  return (
    <div className="page">
      <div className="hero">
        <p className="eyebrow">Good {new Date().getHours() < 12 ? 'morning' : 'afternoon'}, {user.role === 'Owner' ? 'owner' : user.name.split(' ')[0]} · {fmtDate(today)}</p>
        <h1>{headline}</h1>
        {!s.blank && <p className="sample">Sample data for the demo — clear it or load it again from Settings.</p>}
      </div>

      <div className="stats">
        <Stat label="Sales this month (ex-VAT)" value={short(d.mtd)} sub={`${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}% vs same days last month`} tone={change >= 0 ? 'up' : 'down'} onClick={() => go('reports')} />
        <Stat label="Receivables" value={short(d.recv)} sub={`${short(d.overdue)} over 60 days`} tone={d.overdue > 0 ? 'down' : ''} onClick={() => go('partners')} />
        <Stat label="Stock value at cost" value={short(stockValue(s))} sub={`${d.low.length} parts at or below reorder level`} onClick={() => go('inventory')} />
        <Stat label="Open LC exposure" value={short(d.lcExposure)} sub={`${d.openLC.length} LCs · TR loans ${short(d.loans)}`} onClick={() => go('imports')} />
      </div>

      {s.blank && todo > 0 && ['Owner', 'Supervisor', 'Accountant'].includes(user.role) && <Card title={`Getting started · ${setup.length - todo} of ${setup.length} done`}>
        <ol className="setup">{setup.map(([l, done, to]) => <li key={l} className={done ? 'done' : ''}><span className="tick" aria-hidden="true">{done ? '✓' : ''}</span>
          <span>{l}</span>{!done && <Btn className="sm" onClick={() => go(to)}>Add</Btn>}</li>)}</ol>
        <p className="muted small">Opening balances go in with each ledger, item or party. Nothing here is sample data.</p>
      </Card>}

      <div className="grid g-main">
        {['Owner', 'Supervisor'].includes(user.role) && <ApprovalDesk go={go} />}
        <Attention go={go} />
        <ForexCard />
      </div>

      <div className="grid g-main">
        <RecentActivity go={go} />
        <QuickLinks go={go} />
      </div>

      <div className="grid g-main">
        <Card title="Daily sales, last 30 days" action={<span className="muted">today in red</span>}>
          <Columns data={d.daily} fmt={rs} />
        </Card>
        <Card title="Approvals inbox" action={<Btn onClick={() => go('sales')}>Open orders</Btn>}>
          {orderStatuses(s).filter(st => st !== 'Invoiced').map(st => {
            const list = d.pending.filter(x => x.status === st)
            return <div className="inbox" key={st}>
              <Badge>{st}</Badge><b>{list.length}</b>
              <span className="muted">{list.slice(0, 2).map(x => d.P[x.partnerId]?.name).join(', ')}{list.length > 2 ? '…' : ''}</span>
            </div>
          })}
          <p className="muted small">Orders over the {s.company.ownerDiscount}% discount limit or a customer's credit limit go to the owner after the supervisor.</p>
        </Card>
      </div>

      <Card title="Imports in the pipeline" action={<Btn onClick={() => go('imports')}>Imports & LC</Btn>}>
        <div className="pipe">{s.imports.filter(i => i.stage !== 'Received').map(i => {
          const L = landed(s, i), lcLeft = i.lc.expiry ? daysBetween(today, i.lc.expiry) : null
          return <div className="pipe-row" key={i.id}>
            <div><b>{i.no}</b> <span className="muted">{d.P[i.supplierId]?.name}</span><br /><small className="muted">{short(L.goods)} goods · via {i.border}{lcLeft != null && <> · LC expires in <b className={lcLeft < 30 ? 'red' : ''}>{lcLeft} days</b></>}</small></div>
            <Steps steps={IMPORT_STAGES} current={i.stage} compact />
          </div>
        })}</div>
      </Card>

      <div className="grid g-3">
        <Card title="Field team today" action={<Btn onClick={() => go('field')}>Map</Btn>}>
          {d.smToday.map(x => <div className="person" key={x.u.id}>
            <span className={`dot ${x.live ? 'live' : ''}`} />
            <div><b>{x.u.name}</b><small className="muted">{x.vs.length} visits · {x.orders.length} orders · {rs(x.value)}{x.live && <> · now at {d.P[x.live.partnerId]?.name}</>}</small></div>
          </div>)}
        </Card>
        <Card title="Oldest dues (61+ days)" action={<Btn onClick={() => go('partners')}>Aging</Btn>}>
          {d.worst.length ? <Bars rows={d.worst} fmt={short} accent /> : <p className="muted">Nothing overdue.</p>}
        </Card>
        <Card title="Reorder now" action={<Btn onClick={() => go('inventory')}>Stock</Btn>}>
          <table className="mini"><tbody>{d.low.slice(0, 6).map(i => <tr key={i.id}><td><b>{i.code}</b><br /><small className="muted">{i.name}</small></td><td className="r">{i.have} / {i.reorder}</td><td className="r">{i.inbound ? <Badge tone="info">{i.inbound} inbound</Badge> : <Badge tone="alert">none inbound</Badge>}</td></tr>)}</tbody></table>
        </Card>
      </div>

    </div>
  )
}
