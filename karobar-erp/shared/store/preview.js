// Before a sale or purchase posts, show the vouchers it will make (as Tally would show them): run the action on a copy
// of the data, then read off what it made. Nothing is saved here.
import { makeActions } from './store.jsx'
import { journal, docTotals, lineNet, partnerMap, itemMap, landed } from './calc.js'

/** run one action on a copy; returns the data after it and its message (throws what the action throws) */
export function simulate(state, user, name, args) {
  let draft = structuredClone(state), msg = ''
  const run = (_label, fn) => { const d = structuredClone(draft); msg = fn(d); draft = d; return true }
  makeActions(run, user)[name](...args)
  return { after: draft, msg: typeof msg === 'string' ? msg : '' }
}

const r2 = n => Math.round((+n || 0) * 100) / 100
const PARTY = /^Sundry (Debtors|Creditors)/

/**
 * the vouchers an action made, newest data vs before:
 * [{ type, no, date, party, text, lines: [{ ledger, dr, cr }], items: [{ part, name, qty, rate, amount }] }]
 * Sales and credit notes are shown as the cloud posts them (party, sales, VAT; stock moves on its own),
 * receipts and purchase-side vouchers as the books' journal has them, with the party's own name.
 */
export function previewVouchers(before, after) {
  const out = previewRaw(before, after), sys = after.cloudSystem
  if (!sys) return out
  // on the cloud, name each line by the ledger it really posts to (as the database maps the board's names)
  return out.map(v => ({ ...v, lines: v.lines.map(l => cloudLine(sys, v, l)) }))
}
const BASE = { 'Sales': 'sales', 'Receipt': 'receipt', 'Payment': 'payment', 'Credit Note (sales return)': 'credit_note', 'Purchase': 'purchase', 'Debit Note (purchase return)': 'debit_note', 'Journal (shortage claim)': 'journal' }
function cloudLine(sys, v, l) {
  const n = l.ledger
  if (v.base === 'sales' && l.cr && !/^VAT /.test(n)) return { ...l, ledger: sys.sales || n }       // sales go to the Sales ledger
  if (v.base === 'credit_note' && n === 'Sales Returns') return { ...l, ledger: sys.sales || n }   // a credit note reverses Sales
  if (/^VAT (Receivable|Payable)/.test(n)) return { ...l, ledger: sys.vat || n }
  if (n === 'Inventory') return { ...l, ledger: sys.purchase || n }
  if (n === 'Cash in Hand' || n === 'Cash') return { ...l, ledger: sys.cash || n }
  if (n.startsWith('Bank — ')) return { ...l, ledger: n.slice(7).trim(), bank: true }
  return l
}

function previewRaw(before, after) {
  const P = partnerMap(after), I = itemMap(after), vat = after.company.vat, out = []
  const isNew = (list, x) => !(list || []).some(y => y.id === x.id)
  const item = l => ({ part: I[l.itemId]?.code || '', name: I[l.itemId]?.name || '', qty: l.qty, rate: r2(l.price), amount: r2(lineNet(l)) })

  for (const d of after.docs.filter(x => (x.kind === 'INV' || x.kind === 'SR') && isNew(before.docs, x))) {
    const t = docTotals(d, vat), party = P[d.partnerId]?.name || 'Customer'
    if (d.kind === 'INV') {
      const by = {}; d.lines.forEach(l => { const a = I[l.itemId]?.salesLedger || 'Sales — Spare Parts'; by[a] = (by[a] || 0) + lineNet(l) })
      out.push({ type: 'Sales', no: d.no, date: d.date, party, text: `Sales to ${party}${d.payMode === 'cash' ? ' (cash)' : ''}`, items: d.lines.map(item),
        lines: [{ ledger: party, dr: r2(t.total), cr: 0 }, ...Object.entries(by).map(([a, v]) => ({ ledger: a, dr: 0, cr: r2(v) })), { ledger: 'VAT Payable (Output)', dr: 0, cr: r2(t.tax) }] })
    } else {
      out.push({ type: 'Credit Note (sales return)', no: d.no, date: d.date, party, text: `Sales return from ${party}`, items: d.lines.map(item),
        lines: [{ ledger: 'Sales Returns', dr: r2(t.sub), cr: 0 }, { ledger: 'VAT Payable (Output)', dr: r2(t.tax), cr: 0 }, { ledger: party, dr: 0, cr: r2(t.total) }] })
    }
  }

  // everything else from the journal: receipts with a cash sale, purchase entries, purchase returns, shortage claims
  const had = new Set(journal(before).map(r => r.ref)), shown = new Set(out.map(v => v.no))
  for (const r of journal(after).filter(x => !had.has(x.ref) && !shown.has(x.ref))) {
    const pay = after.payments.find(p => p.no === r.ref)
    const imp = after.imports.find(i => r.ref === 'GRN ' + i.no || (i.returns || []).some(x => x.no === r.ref))
    if (!pay && !imp) continue
    const party = pay ? P[pay.partnerId]?.name : P[imp.supplierId]?.name
    const ret = imp && (imp.returns || []).find(x => x.no === r.ref)
    const type = pay ? (pay.kind === 'in' ? 'Receipt' : 'Payment') : !ret ? 'Purchase' : /^Shortage claim/.test(r.text) ? 'Journal (shortage claim)' : 'Debit Note (purchase return)'
    let items = []
    if (imp && !ret) { const L = landed(after, imp); items = imp.lines.map(l => { const got = imp.entry?.received?.[l.itemId] ?? l.qty, u = L.rows.find(x => x.itemId === l.itemId)?.unit || 0; return { part: I[l.itemId]?.code || '', name: I[l.itemId]?.name || '', qty: got, rate: r2(u), amount: r2(got * u) } }).filter(x => x.qty) }
    if (ret) { const L = landed(after, imp); items = ret.lines.filter(l => l.qty > 0).map(l => { const u = L.rows.find(x => x.itemId === l.itemId)?.unit || 0; return { part: I[l.itemId]?.code || '', name: I[l.itemId]?.name || '', qty: l.qty, rate: r2(u), amount: r2(l.qty * u), note: l.reason } }) }
    out.push({ type, no: r.ref, date: r.date, party, text: r.text, items, named: !!imp, // posted by ledger name: may create ledgers
      lines: r.lines.filter(([, dr, cr]) => Math.abs(+dr || 0) > 0.004 || Math.abs(+cr || 0) > 0.004).map(([a, dr, cr]) => ({ ledger: PARTY.test(a) && party ? party : a, dr: r2(dr), cr: r2(cr) })) })
  }
  return out.map(v => ({ ...v, base: BASE[v.type] }))
}

/**
 * a journal line's ledger as the cloud posts it (by name), or null when it already exists / is a fixed one
 * (stock, VAT, cash, the vendor). Returns { name, group } for a ledger the post would create. Off the cloud: null.
 */
export function newLedgerOf(s, line) {
  if (!s.cloudLedgerNames) return null
  const [raw, dr, isBank] = line, n = String(raw || '').trim()
  if (!n || ['Inventory', 'VAT Receivable (Input)', 'VAT Payable (Output)', 'Cash', 'Cash in Hand'].includes(n) || PARTY.test(n)) return null
  const bank = isBank || n.startsWith('Bank — '), name = n.startsWith('Bank — ') ? n.slice(7).trim() : n
  if (!name || s.cloudLedgerNames.includes(name.toLowerCase())) return null
  return { name, group: bank ? 'Bank Accounts' : /^(loss|expense)/i.test(name) ? 'Indirect Expenses' : (+dr || 0) > 0 ? 'Current Assets' : 'Current Liabilities' }
}
