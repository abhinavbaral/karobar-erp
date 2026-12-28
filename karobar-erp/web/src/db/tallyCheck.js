// "Import check": compares a trial balance from Tally (or Busy) with Karobar Khata's, line by line,
// so an accountant can see that the books came across whole. Ledgers and groups are matched by name.
import { ledgerRows, fyStartOf } from './reports.js';
import { matchGroup } from '../lib/importers.js';

const key = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * theirs: [{ name, balance (+ Dr) }] as read from the file. asOf: the date it was taken on.
 * -> { rows: [{ name, kind: 'ledger'|'group'|null, theirs, ours, diff, status: 'match'|'differs'|'missing' }], counts, totals }
 */
export function compareTrialBalance(book, theirs, asOf) {
  const from = fyStartOf(book, asOf);
  const lines = ledgerRows(book, from, asOf, from);
  const byLedger = new Map(lines.map((r) => [key(r.name), r]));
  const groups = new Map([...book.groups().values()].map((g) => [key(g.name), g]));
  const ledgerGroup = new Map(lines.map((r) => [r.id, r.group_id]));
  const groupTotal = (g) => {
    const ids = new Set(book.groupSubtree(g.id));
    return lines.filter((r) => ids.has(ledgerGroup.get(r.id))).reduce((s, r) => s + r.closing, 0);
  };
  const rows = theirs.map((t) => {
    const l = byLedger.get(key(t.name));
    // a group by its own name, or Tally's name for it ("Bank OD A/c" for "Bank OCC A/c" and the like)
    const g = !l ? groups.get(key(t.name)) || groups.get(key(matchGroup(t.name, [...book.groups().values()].map((x) => x.name)))) : null;
    if (!l && !g) return { name: t.name, kind: null, theirs: t.balance, ours: null, diff: null, status: t.balance ? 'missing' : 'match' };
    const ours = l ? l.closing : groupTotal(g);
    const diff = ours - t.balance;
    return { name: t.name, kind: l ? 'ledger' : 'group', ledgerId: l?.id ?? null, theirs: t.balance, ours, diff, status: diff === 0 ? 'match' : 'differs' };
  });
  const count = (s) => rows.filter((r) => r.status === s).length;
  const sum = (f) => rows.reduce((s, r) => s + (f(r) || 0), 0);
  return {
    asOf, rows,
    counts: { match: count('match'), differs: count('differs'), missing: count('missing') },
    totals: { theirs: sum((r) => r.theirs), ours: sum((r) => r.ours), diff: sum((r) => (r.status === 'differs' ? r.diff : 0)) },
  };
}
