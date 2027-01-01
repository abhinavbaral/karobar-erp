// Checks parsed vouchers against this company and turns them into an import plan:
// each voucher is ready, a duplicate of one imported before, or has an error.
import { mapVoucherType } from '../lib/importers.js';
import { VOUCHER_TYPES, isTrade } from './schema.js';
import { addDays } from '../lib/nepdate.js';

// Tally's bill types -> ours (an Advance is a bill of its own, settled later Agst Ref)
const BILL_KIND = { 'new ref': 'new', advance: 'adv', 'agst ref': 'agst', 'on account': 'onacc' };

const key = (s) => String(s || '').trim().toLowerCase();

export function planVoucherImport(book, parsed) {
  const ledgers = new Map(book.ledgers().map((l) => [key(l.name), l]));
  const imported = book.importedKeys();
  const books = book.company().books_from;
  const missing = new Map(); // ledger name -> count
  const need = (name) => {
    const l = ledgers.get(key(name));
    if (!l && name) missing.set(name, (missing.get(name) || 0) + 1);
    return l;
  };
  const vouchers = parsed.kind === 'tally' ? fromTally(parsed, need, book) : fromTable(parsed, need);

  const seen = new Set();
  for (const v of vouchers) {
    if (v.status === 'error') continue;
    if (!v.date) { v.status = 'error'; v.message = 'Date not understood'; continue; }
    if (v.date < books) { v.status = 'error'; v.message = 'Before the books begin'; continue; }
    if (imported.has(v.key) || seen.has(v.key)) { v.status = 'duplicate'; v.message = 'Imported before'; continue; }
    seen.add(v.key);
    try {
      // check it fully without saving anything
      if (v.item.raw) {
        const r = v.item.raw;
        if (r.entries.reduce((s, e) => s + e.amount, 0) !== 0) throw new Error('Debit and credit do not match');
        if (r.entries.length < 2 && !(r.moves?.length && VOUCHER_TYPES[r.type]?.stockOnly)) throw new Error('Needs at least two entries');
      } else {
        v.total = book.buildEntries(v.item.input).total; // VAT included
      }
      v.status = 'ok';
    } catch (e) {
      v.status = 'error';
      v.message = e.message;
    }
  }
  const count = (s) => vouchers.filter((v) => v.status === s).length;
  return {
    source: parsed.source,
    vouchers,
    items: vouchers.filter((v) => v.status === 'ok').map((v) => v.item),
    missing: [...missing.entries()].sort((a, b) => b[1] - a[1]),
    counts: { ok: count('ok'), duplicate: count('duplicate'), error: count('error') },
    total: vouchers.filter((v) => v.status === 'ok').reduce((s, v) => s + v.total, 0),
  };
}

// ---------- Tally: exact entries ----------
function fromTally(parsed, need, book) {
  const items = new Map(book.stockItems().map((it) => [key(it.name), it]));
  for (const it of book.stockItems()) if (it.alias && !items.has(key(it.alias))) items.set(key(it.alias), it);
  const godowns = new Map(book.godowns().map((g) => [key(g.name), g]));
  const main = book.mainGodown().id;
  const centres = new Map(book.costCentres().map((c) => [key(c.name), c]));
  return parsed.vouchers.filter((x) => !x.cancelled && !x.optional).map((x, i) => {
    const type = mapVoucherType(x.typeName) || 'journal';
    const v = {
      date: x.date, typeName: x.typeName, type, number: x.number, party: x.party,
      total: x.entries.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0),
      // a sheet row has no GUID: its contents make the key, so the same sheet imported again is skipped
      key: parsed.wide
        ? `sheet:${x.typeName}|${x.number}|${x.date}|${x.entries.map((e) => `${e.ledger.toLowerCase()}:${e.amount}`).join(',')}`
        : `tally:${x.guid || `${x.typeName}:${x.number}:${x.date}:${i}`}`,
      rows: x.row ? [x.row] : undefined,
      status: 'pending', message: '',
    };
    if (x.bad) { v.status = 'error'; v.message = 'An amount is not a number'; return v; }
    if (VOUCHER_TYPES[type]?.order || type === 'physical_stock') { v.status = 'error'; v.message = `${x.typeName} is not brought in (orders and physical stock counts move no books)`; return v; }
    // stock lines: every item must be here (import the masters first); godown by name, else the main one
    const xs = x.items || [];
    const badItems = [...new Set(xs.filter((m) => !items.get(key(m.item))).map((m) => m.item))];
    if (badItems.length) { v.status = 'error'; v.message = `Stock item not here: ${badItems.slice(0, 3).join(', ')}${badItems.length > 3 ? ` +${badItems.length - 3}` : ''}`; return v; }
    const moves = xs.map((m) => ({ item_id: items.get(key(m.item)).id, godown_id: godowns.get(key(m.godown))?.id || main,
      qty: Math.round(m.qty * 1000), rate: Math.round(m.rate * 100), amount: Math.round(m.amount), tracked: m.tracked && isTrade(type) ? 1 : 0 }));
    if (!x.entries.length && !(moves.length && VOUCHER_TYPES[type]?.stockOnly)) { v.status = 'error'; v.message = 'No ledgers on this row'; return v; }
    const bad = x.entries.filter((e) => !need(e.ledger));
    if (bad.length) { v.status = 'error'; v.message = `Ledger not here: ${bad.map((e) => e.ledger).join(', ')}`; return v; }
    let entries = x.entries.map((e) => ({ ledgerId: need(e.ledger).id, amount: e.amount }));
    // sheets made for some Excel-to-Tally tools put a receipt's party under Dr and the bank under Cr: turn it the right way
    if (parsed.wide && type === 'receipt') {
      const cb = (e) => book.isCashOrBank(e.ledgerId);
      if (entries.some((e) => e.amount < 0 && cb(e)) && !entries.some((e) => e.amount > 0 && cb(e))) {
        entries = entries.map((e) => ({ ...e, amount: -e.amount }));
        v.message = 'Dr and Cr were the wrong way round for a receipt; turned';
      }
    }
    // Tally's bill references, per ledger, to keep its own bill names instead of matching oldest first
    const bills = {};
    for (const e of x.entries) {
      for (const b of e.bills || []) {
        const kind = BILL_KIND[String(b.type).trim().toLowerCase()];
        if (!kind) continue;
        const id = need(e.ledger).id;
        (bills[id] ||= []).push({ kind, bill: kind === 'onacc' ? '' : b.name, amount: Math.abs(b.amount), due: kind === 'new' && b.days != null && x.date ? addDays(x.date, b.days) : undefined });
      }
    }
    v.bills = Object.values(bills).reduce((s, a) => s + a.length, 0);
    // a sheet row names no party: on a sale or purchase it is the debtor/creditor among its ledgers
    const partyLedger = x.party ? need(x.party)
      : parsed.wide && isTrade(type) ? entries.map((e) => book.ledger(e.ledgerId)).find((l) => book.isPartyLedger(l.id)) || null : null;
    const partyId = isTrade(type) && partyLedger && entries.some((e) => e.ledgerId === partyLedger.id) ? partyLedger.id : null;
    // a note Tally kept without its party can only come in as a journal
    const asType = isTrade(type) && !partyId && VOUCHER_TYPES[type].ret ? 'journal' : type;
    const note = asType !== type ? `[${x.typeName}] ` : '';
    v.item = {
      key: v.key,
      raw: { type: asType, date: x.date, partyId: partyId || (VOUCHER_TYPES[type]?.stockOnly && x.party ? need(x.party)?.id || null : null), narration: note + (x.narration || ''), refNo: x.ref || (x.number ? `Tally ${x.typeName} ${x.number}` : ''), entries, bills: v.bills ? bills : null,
        moves: moves.length ? moves : null,
        costCentres: Object.fromEntries(x.entries.filter((e) => e.costCentre && centres.get(key(e.costCentre))).map((e) => [need(e.ledger).id, centres.get(key(e.costCentre)).id])) },
    };
    return v;
  });
}

// ---------- spreadsheet: rows grouped into vouchers, saved through the normal rules ----------
function fromTable(parsed, need) {
  const groups = new Map();
  const occurrences = new Map();
  for (const l of parsed.lines) {
    // same type + number = one voucher; rows without a number are a voucher each
    const g = l.number ? `${key(l.typeName)}|${key(l.number)}|${l.date}` : `row${l.row}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(l);
  }
  return [...groups.values()].map((ls) => {
    const f = ls[0];
    const type = mapVoucherType(f.typeName);
    const v = {
      date: f.date, typeName: f.typeName, type, number: f.number, party: f.party, rows: ls.map((l) => l.row),
      total: 0, status: 'pending', message: '',
    };
    // a stable key: the same file imported again gives the same keys
    const sig = `${key(f.typeName)}|${f.number || ''}|${f.date}|${key(f.party)}|${ls.map((l) => `${key(l.ledger)}:${l.amount}:${l.side}`).join(',')}`;
    const n = (occurrences.get(sig) || 0) + 1;
    occurrences.set(sig, n);
    v.key = `sheet:${sig}#${n}`;

    if (!f.date) return { ...v, status: 'error', message: 'Date not understood' };
    if (!f.typeName) return { ...v, status: 'error', message: 'No voucher type' };
    if (!type || !VOUCHER_TYPES[type]) return { ...v, status: 'error', message: `Voucher type “${f.typeName}” is not supported` };
    if (ls.some((l) => l.amount === null)) return { ...v, status: 'error', message: 'An amount is not a number' };
    const missingLedger = ls.map((l) => l.ledger).find((n2) => !n2);
    if (missingLedger !== undefined) return { ...v, status: 'error', message: 'A row has no ledger' };
    const lineLedgers = ls.map((l) => need(l.ledger));
    const partyLedger = type === 'journal' ? null : need(f.party);
    const lost = [...ls.filter((l, i) => !lineLedgers[i]).map((l) => l.ledger), ...(type !== 'journal' && !partyLedger ? [f.party || '(no party)'] : [])];
    if (lost.length) return { ...v, status: 'error', message: `Ledger not here: ${[...new Set(lost)].join(', ')}` };

    const input = {
      type, date: f.date, partyId: partyLedger?.id ?? null,
      refNo: f.ref || f.number || '', narration: ls.map((l) => l.narration).filter(Boolean).join('; '),
      applyVat: isTrade(type) && ls.some((l) => l.vat),
      lines: ls.map((l, i) => ({ ledgerId: lineLedgers[i].id, amount: l.amount, side: l.side || 'Dr' })),
    };
    v.total = ls.reduce((s, l) => s + (type === 'journal' ? (l.side === 'Cr' ? 0 : l.amount) : l.amount), 0);
    v.item = { key: v.key, input };
    return v;
  });
}
