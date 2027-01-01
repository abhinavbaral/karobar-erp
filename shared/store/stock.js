// Stock masters, ported from LekhaKhata (Tally's Inventory Info): stock groups, units, godowns,
// and the rules for creating, altering and deleting them. Items themselves live in s.items.
import { sum } from '../lib/format.js'
import { GODOWNS } from './seed.js'

export const STD_VAT = 13 // percent; an item's vatRate null = standard, 0 = exempt, other = its own rate

export const seedUnits = () => [
  { id: 'pcs', symbol: 'pcs', name: 'Pieces', decimals: 0 },
  { id: 'set', symbol: 'set', name: 'Sets', decimals: 0 },
  { id: 'pair', symbol: 'pair', name: 'Pairs', decimals: 0 },
  { id: 'ltr', symbol: 'ltr', name: 'Litres', decimals: 1 },
  { id: 'kg', symbol: 'kg', name: 'Kilograms', decimals: 3 },
]
export const seedGodowns = () => GODOWNS.map((g, i) => ({ ...g, system: i === 0 }))
const slug = n => 'sg-' + n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
// the demo's categories become stock groups, with quantities added up (all in pcs)
export const seedStockGroups = items => [...new Set(items.map(i => i.cat).filter(Boolean))].sort().map(c => ({ id: slug(c), name: c, parentId: null, alias: '', addQty: true }))

// bring older saved data up to the masters: every item gets a group, unit, VAT and opening record
export function migrateStock(st) {
  const units = st.units || seedUnits(), godowns = st.godowns || seedGodowns(), groups = st.stockGroups || seedStockGroups(st.items || [])
  const items = (st.items || []).map(i => ({
    vatRate: null, salesLedger: '', opening: null,
    ...i,
    unit: units.some(u => u.id === i.unit) ? i.unit : (units.find(u => u.symbol === i.unit)?.id || 'pcs'),
    groupId: i.groupId !== undefined ? i.groupId : (groups.find(g => g.name === i.cat)?.id || null),
    stock: Object.fromEntries(godowns.map(g => [g.id, i.stock?.[g.id] || 0])),
  }))
  return { units, godowns, stockGroups: groups, items }
}

export const godownList = s => s.godowns || seedGodowns()
export const mainGodown = s => godownList(s).find(g => g.system) || godownList(s)[0]
export const godownName = (s, id) => godownList(s).find(g => g.id === id)?.name || id
export const unitList = s => s.units || seedUnits()
export const unitOf = (s, it) => unitList(s).find(u => u.id === it.unit) || { symbol: it.unit || 'pcs', decimals: 0 }
export const groupList = s => s.stockGroups || []
export const itemVat = it => it.vatRate == null ? STD_VAT : +it.vatRate // percent
export const vatLabel = it => it.vatRate == null ? 'Standard ' + STD_VAT + '%' : +it.vatRate === 0 ? 'Exempt' : it.vatRate + '%'

// stock groups in tree order, with depth
export function stockGroupTree(s) {
  const all = groupList(s), out = []
  const walk = (g, d) => { out.push({ ...g, depth: d }); all.filter(c => c.parentId === g.id).sort((a, b) => a.name.localeCompare(b.name)).forEach(c => walk(c, d + 1)) }
  all.filter(g => !g.parentId).sort((a, b) => a.name.localeCompare(b.name)).forEach(g => walk(g, 0))
  return out
}
export function stockGroupSubtree(s, id) {
  const all = groupList(s), out = [id]
  for (let i = 0; i < out.length; i++) all.filter(g => g.parentId === out[i]).forEach(g => out.push(g.id))
  return out
}

// has this item ever moved (sold, bought, transferred) or been on a document?
export const itemUsed = (s, id) => s.moves.some(m => m.itemId === id && !String(m.ref).startsWith('OPENING')) ||
  s.docs.some(d => d.lines.some(l => l.itemId === id)) || s.imports.some(i => i.lines.some(l => l.itemId === id))

// why a master can't be deleted, or null (LekhaKhata's rules)
export function stockDeleteBlock(s, kind, id) {
  if (kind === 'item') {
    const n = s.docs.filter(d => d.lines.some(l => l.itemId === id)).length + s.imports.filter(i => i.lines.some(l => l.itemId === id)).length
    if (n) return `It is used in ${n} document${n === 1 ? '' : 's'}.`
    const it = s.items.find(i => i.id === id)
    if (sum(Object.values(it.stock), v => v)) return 'It has stock. Set its opening quantity to zero first.'
  } else if (kind === 'group') {
    const sub = groupList(s).filter(g => g.parentId === id).length, items = s.items.filter(i => i.groupId === id).length
    if (sub || items) return `It has ${items} item${items === 1 ? '' : 's'} and ${sub} group${sub === 1 ? '' : 's'} under it.`
  } else if (kind === 'unit') {
    const items = s.items.filter(i => i.unit === id).length
    if (items) return `${items} item${items === 1 ? ' uses' : 's use'} it.`
  } else if (kind === 'godown') {
    const g = godownList(s).find(x => x.id === id)
    if (g?.system) return 'The main godown always stays.'
    if (s.items.some(i => i.stock[id]) || s.moves.some(m => m.godown === id)) return 'Stock has been kept in it.'
    if (s.imports.some(i => i.godown === id && i.stage !== 'Received')) return 'An open purchase order is set to arrive there.'
  }
  return null
}

// Stock Summary for a period: opening, inwards, outwards and closing per item, at landed cost.
// Transfers between godowns are not stock coming or going, so they stay out of in and out.
export function stockSummary(s, from, to, godownId = '') {
  const inG = m => !godownId || m.godown === godownId
  const transfer = m => String(m.ref).startsWith('TRF')
  const qNow = it => godownId ? (it.stock[godownId] || 0) : sum(Object.values(it.stock), v => v)
  return s.items.map(it => {
    const mv = s.moves.filter(m => m.itemId === it.id && inG(m) && (godownId || !transfer(m)))
    const after = sum(mv.filter(m => m.date > to), m => m.qty)
    // an item's opening stock is opening, not stock coming in
    const during = mv.filter(m => m.date >= from && m.date <= to && !String(m.ref).startsWith('OPENING'))
    const closing = qNow(it) - after
    const inQ = sum(during.filter(m => m.qty > 0), m => m.qty), outQ = -sum(during.filter(m => m.qty < 0), m => m.qty)
    const opening = closing - inQ + outQ
    return { id: it.id, code: it.code, name: it.name, groupId: it.groupId, unit: it.unit, cost: it.cost, opening, inQ, outQ, closing,
      value: closing * it.cost, reorder: it.reorder > 0 && closing <= it.reorder, negative: closing < 0 }
  })
}
