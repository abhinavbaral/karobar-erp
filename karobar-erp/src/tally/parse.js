// Reads Tally XML (live answers or files exported from Tally) into plain objects.
// Tolerant of the variations between Tally versions: UTF-16 files, LEDGERENTRIES vs ALLLEDGERENTRIES,
// names as attributes or child tags, control characters.
import { decodeTally, cleanXml } from '../../server/tally/requests.js'

export async function readFileText(file) { return cleanXml(decodeTally(new Uint8Array(await file.arrayBuffer()))) }

const kids = (el, ...tags) => [...el.children].filter(c => tags.includes(c.tagName))
const kid = (el, tag) => [...el.children].find(c => c.tagName === tag)
const text = (el, tag) => kid(el, tag)?.textContent.trim() ?? ''
function nameOf(el) {
  const a = el.getAttribute('NAME'); if (a) return a.trim()
  const n = kid(el, 'NAME'); if (n) return n.textContent.trim()
  const l = kid(el, 'NAME.LIST') || kid(el, 'LANGUAGENAME.LIST')?.getElementsByTagName('NAME.LIST')[0]
  return l?.getElementsByTagName('NAME')[0]?.textContent.trim() || ''
}
// "-12,345.00" · " 25 pcs" · "150.00/pcs" · "(-)500" → number
export function num(s) {
  if (!s) return 0
  const neg = /\(-\)/.test(s), m = String(s).replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  const v = m ? parseFloat(m[0]) : 0
  return neg ? -Math.abs(v) : v
}
const isoDate = d => d && d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : ''

export function parseTally(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml')
  const bad = doc.getElementsByTagName('parsererror')[0]
  if (bad) throw new Error('Not readable as Tally XML: ' + bad.textContent.slice(0, 160))
  const all = tag => [...doc.getElementsByTagName(tag)]
  const lineError = all('LINEERROR')[0]?.textContent
  if (lineError) throw new Error('Tally said: ' + lineError)

  const companies = all('COMPANY').map(c => ({ name: nameOf(c), startingFrom: isoDate(text(c, 'STARTINGFROM')) })).filter(c => c.name)
  const groups = all('GROUP').map(g => ({ name: nameOf(g), parent: text(g, 'PARENT') })).filter(g => g.name)
  const ledgers = all('LEDGER').map(l => ({
    name: nameOf(l), parent: text(l, 'PARENT'), opening: num(text(l, 'OPENINGBALANCE')), closing: num(text(l, 'CLOSINGBALANCE')),
    pan: text(l, 'INCOMETAXNUMBER') || text(l, 'VATTINNUMBER'), phone: text(l, 'LEDGERPHONE') || text(l, 'LEDGERMOBILE'),
  })).filter(l => l.name)
  const stock = all('STOCKITEM').map(s => ({
    name: nameOf(s), group: text(s, 'PARENT'), category: text(s, 'CATEGORY'), unit: text(s, 'BASEUNITS') || 'pcs',
    qty: num(text(s, 'CLOSINGBALANCE')), rate: num(text(s, 'CLOSINGRATE')), value: Math.abs(num(text(s, 'CLOSINGVALUE'))),
  })).filter(s => s.name)
  const vouchers = all('VOUCHER').filter(v => kid(v, 'DATE')).map(v => ({
    type: text(v, 'VOUCHERTYPENAME') || v.getAttribute('VCHTYPE') || '',
    date: isoDate(text(v, 'DATE')), no: text(v, 'VOUCHERNUMBER'), party: text(v, 'PARTYLEDGERNAME'), narration: text(v, 'NARRATION'),
    cancelled: text(v, 'ISCANCELLED') === 'Yes', optional: text(v, 'ISOPTIONAL') === 'Yes',
    ledgers: kids(v, 'ALLLEDGERENTRIES.LIST', 'LEDGERENTRIES.LIST').map(e => ({ ledger: text(e, 'LEDGERNAME'), amount: num(text(e, 'AMOUNT')) })),
    items: kids(v, 'ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIES.LIST').map(e => ({
      item: text(e, 'STOCKITEMNAME'), qty: Math.abs(num(text(e, 'BILLEDQTY') || text(e, 'ACTUALQTY'))), rate: num(text(e, 'RATE')),
      amount: Math.abs(num(text(e, 'AMOUNT'))), inward: text(e, 'ISDEEMEDPOSITIVE') === 'Yes',
      godown: e.getElementsByTagName('GODOWNNAME')[0]?.textContent.trim() || '',
    })),
  }))
  return { companies, groups, ledgers, stock, vouchers }
}

// combine several files/answers; later ones win on duplicate names
export function mergeTally(parts) {
  const by = (k, key = 'name') => Object.values(Object.fromEntries(parts.flatMap(p => p[k]).map(x => [x[key], x])))
  const seen = new Set()
  const vouchers = parts.flatMap(p => p.vouchers).filter(v => { const k = v.type + '|' + v.no + '|' + v.date; if (seen.has(k)) return false; seen.add(k); return true })
  return { companies: by('companies'), groups: by('groups'), ledgers: by('ledgers'), stock: by('stock'), vouchers }
}
