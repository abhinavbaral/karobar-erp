// Hit: for every entry on the business side (invoice, challan, return, receipt, payment, goods received…),
// what it changed and where: each account's balance before and after, the customer's balance before and after,
// and each part's stock before and after in its godown. Newest first.
import { journal, docTotals, partnerMap, itemMap } from './calc.js'
import { godownName, unitOf } from './stock.js'

const r2 = n => Math.round((+n || 0) * 100) / 100

export function hitLog(s) {
  const P = partnerMap(s), I = itemMap(s), v = s.company.vat
  const byRef = new Map()
  const ev = (ref, date, text) => {
    if (!byRef.has(ref)) byRef.set(ref, { ref, date, text, accounts: [], parties: [], stock: [], order: byRef.size })
    const e = byRef.get(ref)
    if (!e.text && text) e.text = text
    if (date > e.date) e.date = date
    return e
  }

  // accounts: run every posting in date order, keeping each account's balance (Dr +, Cr −)
  const bal = new Map()
  journal(s).map((j, k) => ({ ...j, k })).sort((a, b) => a.date.localeCompare(b.date) || a.k - b.k).forEach(j => {
    const e = ev(j.ref || '—', j.date, j.text)
    const net = new Map()
    j.lines.forEach(([a, dr, cr]) => { if (dr || cr) net.set(a, (net.get(a) || 0) + (dr || 0) - (cr || 0)) })
    net.forEach((chg, a) => {
      if (!r2(chg)) return
      const before = bal.get(a) || 0, after = before + chg
      bal.set(a, after)
      e.accounts.push({ name: a, before: r2(before), change: r2(chg), after: r2(after) })
    })
  })

  // customers: what each one owes, through invoices, returns and receipts (the same rule as their balance)
  const owes = new Map()
  const partyEvents = [
    ...s.docs.filter(d => d.kind === 'INV' || d.kind === 'SR').map(d => ({ date: d.date, ref: d.no, pid: d.partnerId, amt: (d.kind === 'INV' ? 1 : -1) * docTotals(d, v).total, kind: d.kind })),
    ...s.payments.filter(p => p.kind === 'in' && p.cheque?.status !== 'Bounced').map(p => ({ date: p.date, ref: p.no, pid: p.partnerId, amt: -p.amount, kind: 'RC' })),
  ].sort((a, b) => a.date.localeCompare(b.date))
  partyEvents.forEach(x => {
    const before = owes.get(x.pid) || 0, after = before + x.amt
    owes.set(x.pid, after)
    if (!P[x.pid]) return
    ev(x.ref, x.date).parties.push({ name: P[x.pid].name, before: r2(before), change: r2(x.amt), after: r2(after) })
  })

  // stock: every move in order, keeping each part's quantity per godown
  const qty = new Map()
  ;(s.moves || []).map((m, k) => ({ ...m, k })).sort((a, b) => (b.ref === 'OPENING') - (a.ref === 'OPENING') || a.date.localeCompare(b.date) || a.k - b.k).forEach(m => {
    const key = m.itemId + '|' + m.godown, before = qty.get(key) || 0, after = before + m.qty
    qty.set(key, after)
    const it = I[m.itemId]
    if (!it || m.ref === 'OPENING') return
    const e = ev(m.ref || '—', m.date)
    const same = e.stock.find(x => x.itemId === m.itemId && x.godown === m.godown)
    if (same) { same.change += m.qty; same.after = after }
    else e.stock.push({ itemId: m.itemId, code: it.code, name: it.name, unit: unitOf(s, it).symbol, godown: godownName(s, m.godown), before, change: m.qty, after })
  })

  return [...byRef.values()].filter(e => e.accounts.length || e.parties.length || e.stock.length)
    .sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order)
}
