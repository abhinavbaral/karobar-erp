// Turns what was read from a Tally/Busy file into a checked plan for this company:
// which groups to map or create, which ledgers are new, already here, or have errors.
import { matchGroup, guessParent } from '../lib/importers.js';

const key = (s) => String(s || '').trim().toLowerCase();

/**
 * parsed: { source, groups: [{ name, parent }], ledgers: [{ name, group, opening, pan, address, phone, badAmount }] }
 * choices: { [sourceGroupName]: 'map:<our group>' | 'create:<our parent group>' } from the preview screen
 * -> { groups: [...], rows: [...], counts, totals }
 */
export function planImport(book, parsed, choices = {}) {
  const ourNames = [...book.groups().values()].map((g) => g.name);
  const srcGroups = new Map(parsed.groups.map((g) => [key(g.name), g]));
  const resolved = new Map(); // key(source group) -> { name, our, action, parent, guessed }
  const toCreate = []; // in parent-first order

  const resolve = (name, seen = new Set()) => {
    const k = key(name);
    if (!k) return null;
    if (resolved.has(k)) return resolved.get(k);
    // the user's choice wins
    const pick = choices[name] ?? choices[k];
    if (pick?.startsWith('map:')) {
      const r = { name, our: pick.slice(4), action: 'map' };
      resolved.set(k, r);
      return r;
    }
    const direct = matchGroup(name, ourNames);
    if (direct && !pick) {
      const r = { name, our: direct, action: 'map' };
      resolved.set(k, r);
      return r;
    }
    // a group of their own: create it under its parent (from Tally) or a chosen/guessed one
    let parent = null, guessed = false;
    if (pick?.startsWith('create:')) parent = pick.slice(7);
    else {
      const src = srcGroups.get(k);
      if (src?.parent && !seen.has(k)) {
        seen.add(k);
        parent = resolve(src.parent, seen)?.our || null;
      }
      if (!parent) { parent = guessParent(name); guessed = !!parent; }
    }
    if (!parent) {
      const r = { name, our: null, action: 'unresolved' };
      resolved.set(k, r);
      return r;
    }
    const existing = ourNames.find((n) => key(n) === k);
    const r = existing ? { name, our: existing, action: 'map' } : { name, our: name, action: 'create', parent, guessed };
    resolved.set(k, r);
    if (r.action === 'create') toCreate.push(r);
    return r;
  };

  // groups used by ledgers, plus every custom group in a Tally file
  for (const g of parsed.groups) if (!g.reserved) resolve(g.name);
  const existing = new Map(book.ledgers().map((l) => [key(l.name), l]));
  for (const l of parsed.ledgers) if (!(existing.has(key(l.name)) && key(l.group) === 'primary')) resolve(l.group);

  const seenNames = new Set();
  const rows = parsed.ledgers.map((l) => {
    const row = { ...l, status: 'new', message: '' };
    const k = key(l.name);
    const here = existing.get(k);
    // Tally puts Profit & Loss A/c under "Primary"; a ledger already here keeps its own group
    const g = here && (!l.group || key(l.group) === 'primary') ? { our: book.group(here.group_id).name } : resolve(l.group);
    row.groupOur = g?.our || null;
    if (!k) Object.assign(row, { status: 'error', message: 'No name' });
    else if (seenNames.has(k)) Object.assign(row, { status: 'error', message: 'Same name twice in the file' });
    else if (l.badAmount) Object.assign(row, { status: 'error', message: 'Opening balance is not a number' });
    else if (!l.group && !here) Object.assign(row, { status: 'error', message: 'No group' });
    else if (!g?.our) Object.assign(row, { status: 'error', message: `Choose where “${l.group}” goes` });
    else if (here) Object.assign(row, { status: 'exists', existing: here, message: 'Already here' });
    seenNames.add(k);
    return row;
  });

  const ok = rows.filter((r) => r.status !== 'error');
  const dr = ok.reduce((s, r) => s + (r.opening > 0 ? r.opening : 0), 0);
  const cr = ok.reduce((s, r) => s + (r.opening < 0 ? -r.opening : 0), 0);
  return {
    source: parsed.source,
    groups: [...resolved.values()].filter((g) => g.action !== 'map' || g.name !== g.our),
    toCreate,
    unresolved: [...resolved.values()].filter((g) => g.action === 'unresolved'),
    rows,
    counts: {
      new: rows.filter((r) => r.status === 'new').length,
      exists: rows.filter((r) => r.status === 'exists').length,
      error: rows.filter((r) => r.status === 'error').length,
      groups: toCreate.length,
    },
    totals: { dr, cr, diff: dr - cr },
  };
}
