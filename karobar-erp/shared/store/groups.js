// Chart of accounts: groups and ledgers, ported from LekhaKhata (Tally's built-in tree).
// nature: A=Asset L=Liability I=Income E=Expense. gross = 1: Trading part of P&L (affects gross profit).
// Ledgers the app posts to by itself (Sales, VAT, banks, expenses ...) are "built in": they sit in a
// group worked out from their name, which the owner may move. Ledgers the owner creates live in s.ledgers.

// [name, parent, nature, gross, sort]
export const DEFAULT_GROUPS = [
  ['Capital Account', null, 'L', 0, 10],
  ['Reserves & Surplus', 'Capital Account', 'L', 0, 11],
  ['Loans (Liability)', null, 'L', 0, 20],
  ['Bank OD A/c', 'Loans (Liability)', 'L', 0, 21],
  ['Secured Loans', 'Loans (Liability)', 'L', 0, 22],
  ['Unsecured Loans', 'Loans (Liability)', 'L', 0, 23],
  ['Current Liabilities', null, 'L', 0, 30],
  ['Duties & Taxes', 'Current Liabilities', 'L', 0, 31],
  ['Provisions', 'Current Liabilities', 'L', 0, 32],
  ['Sundry Creditors', 'Current Liabilities', 'L', 0, 33],
  ['Suspense A/c', null, 'L', 0, 40],
  ['Fixed Assets', null, 'A', 0, 50],
  ['Investments', null, 'A', 0, 60],
  ['Current Assets', null, 'A', 0, 70],
  ['Bank Accounts', 'Current Assets', 'A', 0, 71],
  ['Cash-in-Hand', 'Current Assets', 'A', 0, 72],
  ['Deposits (Asset)', 'Current Assets', 'A', 0, 73],
  ['Loans & Advances (Asset)', 'Current Assets', 'A', 0, 74],
  ['Stock-in-Hand', 'Current Assets', 'A', 0, 75],
  ['Sundry Debtors', 'Current Assets', 'A', 0, 76],
  ['Sales Accounts', null, 'I', 1, 80],
  ['Direct Incomes', null, 'I', 1, 81],
  ['Indirect Incomes', null, 'I', 0, 82],
  ['Purchase Accounts', null, 'E', 1, 90],
  ['Direct Expenses', null, 'E', 1, 91],
  ['Indirect Expenses', null, 'E', 0, 92],
]

const slug = n => 'g-' + n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export function seedGroups() {
  return DEFAULT_GROUPS.map(([name, parent, nature, gross, sort]) => ({ id: slug(name), name, parentId: parent ? slug(parent) : null, nature, gross, sort, system: true }))
}

// where a ledger the app posts to belongs, from its name
const BY_NAME = {
  'Cash in Hand': 'Cash-in-Hand', 'Sundry Debtors': 'Sundry Debtors', 'Sundry Creditors (Import)': 'Sundry Creditors',
  Inventory: 'Stock-in-Hand', 'Cash with salesmen': 'Cash-in-Hand', 'Cheques in hand': 'Cash-in-Hand', 'L/C Margin Held': 'Deposits (Asset)', 'Shortage claim (supplier)': 'Loans & Advances (Asset)',
  'VAT Receivable (Input)': 'Duties & Taxes', 'VAT Payable (Output)': 'Duties & Taxes', 'Clearing & Duty Payable': 'Current Liabilities',
  'Bank — LC Margin / TR Loan': 'Secured Loans', 'Trust Receipt Loan': 'Secured Loans',
  'Opening Balance Equity': 'Capital Account', Capital: 'Capital Account', Drawings: 'Capital Account',
  'Sales — Spare Parts': 'Sales Accounts', 'Sales Returns': 'Sales Accounts', 'Cost of Goods Sold': 'Purchase Accounts',
  'Stock Adjustment': 'Indirect Incomes', 'Loss on purchase returns': 'Indirect Expenses', 'Bank Charges': 'Indirect Expenses', 'Interest on Import Loan': 'Indirect Expenses', 'IC/NC Exchange': 'Indirect Expenses', 'NRB Custom Margin': 'Indirect Expenses',
}
function defaultGroupName(s, name) {
  if (BY_NAME[name]) return BY_NAME[name]
  if (name.startsWith('Expense — ')) return 'Indirect Expenses'
  // L/C and TT references ("L/C 1002", "TT 88231", "TT/NIC/88231")
  if (/^(L\/C|LC|TT)\b.* Margin Held$/i.test(name)) return 'Deposits (Asset)'
  if (/^(L\/C|LC|TT)\b.* Bank Commission$/i.test(name)) return 'Loans & Advances (Asset)' // paid ahead, goes into stock cost at the purchase entry
  if (/^(L\/C|LC|TT)\b.* Insurance$/i.test(name)) return 'Loans & Advances (Asset)' // marine insurance, into stock cost at the purchase entry
  if (/ \(Insurance\)$/.test(name)) return 'Sundry Creditors' // insurance company (older entries), when the premium is on credit
  if ((s.partners || []).some(p => p.type === 'S' && p.name === name)) return 'Sundry Creditors' // a vendor's own account (e.g. the insurance company)
  if (name.startsWith('STDL — ')) return 'Secured Loans'
  if (name.startsWith('Bank — ')) {
    const b = (s.bankAccounts || []).find(x => 'Bank — ' + x.name === name)
    return b?.type === 'Overdraft' ? 'Bank OD A/c' : 'Bank Accounts'
  }
  return 'Suspense A/c'
}

export const groupList = s => s.groups || seedGroups()
export const groupById = (s, id) => groupList(s).find(g => g.id === id)
export const groupByName = (s, n) => groupList(s).find(g => g.name.toLowerCase() === String(n).toLowerCase())

// tree in display order: [{ ...group, depth }]
export function groupTree(s) {
  const all = groupList(s), out = []
  const walk = (g, depth) => { out.push({ ...g, depth }); all.filter(c => c.parentId === g.id).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)).forEach(c => walk(c, depth + 1)) }
  all.filter(g => !g.parentId).sort((a, b) => a.sort - b.sort).forEach(g => walk(g, 0))
  return out
}
export function groupSubtree(s, id) {
  const all = groupList(s), out = []
  const walk = gid => { out.push(gid); all.filter(c => c.parentId === gid).forEach(c => walk(c.id)) }
  walk(id); return out
}
export const rootOf = (s, g) => { while (g?.parentId) g = groupById(s, g.parentId); return g }

// the group a ledger is in: the owner's own ledgers, then any move of a built-in one, then the default
export function groupOfLedger(s, name) {
  const own = (s.ledgers || []).find(l => l.name === name)
  if (own) return groupById(s, own.groupId)
  const moved = s.ledgerGroups?.[name]
  return (moved && groupById(s, moved)) || groupByName(s, defaultGroupName(s, name)) || groupByName(s, 'Suspense A/c')
}
// Asset / Liability / Equity / Income / Expense, from the group's nature (Capital Account counts as equity)
export function natureType(s, name) {
  const g = groupOfLedger(s, name)
  if (!g) return 'Other'
  if (g.nature === 'L') return rootOf(s, g)?.name === 'Capital Account' ? 'Equity' : 'Liability'
  return { A: 'Asset', I: 'Income', E: 'Expense' }[g.nature]
}
export const isGross = (s, name) => !!groupOfLedger(s, name)?.gross

// why a group can't be deleted (Tally rule: only an empty group of your own)
export function groupDeleteBlock(s, id, usedNames) {
  const g = groupById(s, id)
  if (!g) return 'Group not found.'
  if (g.system) return `${g.name} is a built-in group and can't be deleted.`
  const kids = groupList(s).filter(c => c.parentId === id)
  if (kids.length) return `${g.name} has ${kids.length} group${kids.length === 1 ? '' : 's'} under it (${kids.map(c => c.name).join(', ')}). Delete or move ${kids.length === 1 ? 'it' : 'them'} first.`
  const n = usedNames.filter(nm => groupOfLedger(s, nm)?.id === id).length
  if (n) return `${g.name} has ${n} ledger${n === 1 ? '' : 's'} in it. Move ${n === 1 ? 'it' : 'them'} to another group first.`
  return null
}
