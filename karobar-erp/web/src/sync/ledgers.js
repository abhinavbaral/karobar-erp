// Ledgers → the cloud's ledgers table (Phase 2, step 2), the same way as stock items (items.js):
//   the books' ledgers (every one: customers, vendors, banks, expenses…) are sent when a company opens and on every change;
//   the business screens' customers and vendors add their details (town, salesman, route, shop, credit limit) to the same rows.
// Each row carries a short fingerprint, so opening a company sends only what the cloud has differently.
import { sb, isCloudId } from './cloud.js';

const CHUNK = 500;
let cur = { book: null, cid: null };
let dirty = new Set(), gone = new Map(), sentName = new Map();
let timer = null, busy = false;
let status = { state: 'idle' };
const listeners = new Set();
export const ledgerSyncStatus = () => status;
export function onLedgerSync(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const set = (p) => { status = { ...status, ...p }; listeners.forEach((f) => f(status)); };
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

/** a short fingerprint of a row (FNV-1a) */
export function hashOf(o) {
  const s = JSON.stringify(o);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

const KIND = { 'Sundry Debtors': 'customer', 'Sundry Creditors': 'vendor', 'Bank Accounts': 'bank', 'Bank OD A/c': 'bank', 'Cash-in-Hand': 'cash', 'Duties & Taxes': 'tax' };

function rowOf(b, l, groups) {
  const chain = [];
  for (let g = groups.get(l.group_id); g; g = groups.get(g.parent_id)) chain.unshift([g.name, g.nature]);
  const kind = chain.map(([n]) => KIND[n]).filter(Boolean).pop() || 'other';
  const old = sentName.get(l.id);
  const row = { name: l.name.trim(), chain, kind, opening: l.opening || 0, pan: l.pan || '', phone: l.phone || '', address: l.address || '',
    country: l.country || 'Nepal', credit_days: l.credit_days || 0, active: l.active !== 0 };
  // newer fields go only when set, so ledgers already in the cloud aren't all sent again
  if (l.check_credit) row.credit_check = true;
  if (l.province) row.province = l.province;
  if (l.mailing_name) row.mailing_name = l.mailing_name;
  // a party's opening balance bill by bill (from Tally): only when there are some, so other ledgers' fingerprints stay as they were
  if (kind === 'customer' || kind === 'vendor') {
    const bills = b.openingBills ? b.openingBills(l.id) : [];
    if (bills.length) row.bills = bills.map((x) => ({ bill: x.bill, date: x.date || null, due: x.due || null, amount: x.amount }));
  }
  return { ...row, h: hashOf(row), ...(old && old.toLowerCase() !== row.name.toLowerCase() ? { old_name: old } : {}) };
}
const groupMap = (b) => new Map(b.all('SELECT id, name, parent_id, nature FROM groups').map((g) => [g.id, g]));

async function cloudHashes(cid, col) {
  const out = new Map();
  for (let from = 0; ; from += 1000) {
    const page = must(await sb().from('ledgers').select(`name,${col}`).eq('company_id', cid).order('id').range(from, from + 999));
    page.forEach((r) => out.set(r.name.toLowerCase(), r[col]));
    if (page.length < 1000) return out;
  }
}
async function rpcChunks(fn, cid, rows) {
  for (let i = 0; i < rows.length; i += CHUNK) must(await sb().rpc(fn, { c: cid, rows: rows.slice(i, i + CHUNK) }));
}
/** after the ledgers: each party's opening bills (none clears them). A cloud without 0026 just keeps one opening line. */
async function sendBills(cid, rows) {
  const parties = rows.filter((r) => r.kind === 'customer' || r.kind === 'vendor').map((r) => ({ name: r.name, bills: r.bills || [] }));
  if (!parties.length || (!parties.some((r) => r.bills.length) && noBills)) return;
  try { await rpcChunks('set_opening_bills', cid, parties); } catch (e) {
    if (/set_opening_bills|function/i.test(e.message) && !parties.some((r) => r.bills.length)) { noBills = true; return; }
    throw e;
  }
}
let noBills = false;

// ---------- the books' ledgers ----------
export function attachLedgers(book, cid, { reconcile = true } = {}) {
  cur.book?.auditHooks?.delete(onAudit);
  if (!book || !isCloudId(cid)) { cur = { book: null, cid: null }; clearTimeout(timer); dirty = new Set(); gone = new Map(); set({ state: 'idle' }); return; }
  if (cur.cid !== cid) { dirty = new Set(); gone = new Map(); }
  cur = { book, cid };
  sentName = new Map(book.ledgers().map((l) => [l.id, l.name]));
  (book.auditHooks ||= new Set()).add(onAudit);
  if (reconcile) compare().catch((e) => set({ state: 'error', error: e.message }));
}

function onAudit(action, entity, id, before) {
  const b = cur.book;
  if (!b) return;
  if (entity === 'ledger') {
    if (action === 'delete' && before) { gone.set(id, before.name); dirty.delete(id); } else if (id) dirty.add(id);
  } else if (entity === 'group' && action === 'update') {
    const under = new Set([id]); // a renamed or moved group: its ledgers carry the new chain
    const gs = b.all('SELECT id, parent_id FROM groups');
    for (let grew = true; grew;) { grew = false; gs.forEach((g) => { if (under.has(g.parent_id) && !under.has(g.id)) { under.add(g.id); grew = true; } }); }
    b.ledgers().filter((l) => under.has(l.group_id)).forEach((l) => dirty.add(l.id));
  } else return;
  clearTimeout(timer);
  set({ state: 'pending' });
  timer = setTimeout(flush, 1200);
}

export async function flush() {
  const { book: b, cid } = cur;
  if (!b || busy || (!dirty.size && !gone.size)) return;
  busy = true;
  const ids = [...dirty], del = [...gone];
  dirty = new Set(); gone = new Map();
  try {
    set({ state: 'saving' });
    const groups = groupMap(b);
    const ls = ids.map((id) => b.ledger(id)).filter(Boolean);
    if (ls.length) { const rows = ls.map((l) => rowOf(b, l, groups)); await rpcChunks('upsert_ledgers', cid, rows); await sendBills(cid, rows); }
    ls.forEach((l) => sentName.set(l.id, l.name));
    const names = del.filter(([id]) => !b.ledger(id)).map(([, n]) => n);
    if (names.length) must(await sb().rpc('remove_ledgers', { c: cid, names }));
    del.forEach(([id]) => sentName.delete(id));
    set({ state: 'synced', at: new Date(), error: null, total: b.ledgers().length });
  } catch (e) {
    ids.forEach((id) => dirty.add(id)); del.forEach(([id, n]) => gone.set(id, n));
    set({ state: 'error', error: e.message });
    clearTimeout(timer); timer = setTimeout(flush, 15000);
  } finally { busy = false; }
  if (dirty.size || gone.size) { clearTimeout(timer); timer = setTimeout(flush, 1200); }
}

export async function compare() {
  const { book: b, cid } = cur;
  if (!b) return;
  busy = true;
  set({ state: 'checking', error: null });
  try {
    const have = await cloudHashes(cid, 'sync_hash');
    if (cur.book !== b) return;
    const groups = groupMap(b);
    const rows = b.ledgers().filter((l) => !b._mirror?.ledgers.has(l.id)).map((l) => rowOf(b, l, groups)).filter((r) => have.get(r.name.toLowerCase()) !== r.h);
    if (rows.length) { set({ state: 'saving', sending: rows.length }); await rpcChunks('upsert_ledgers', cid, rows); await sendBills(cid, rows); }
    set({ state: 'synced', at: new Date(), total: b.ledgers().length, sending: 0 });
  } finally { busy = false; }
  if (dirty.size || gone.size) flush();
}

// ---------- the business screens' customers and vendors ----------
const pState = { cid: null, sent: new Map(), timer: null, busy: false, latest: null, checked: false };

function partnerRow(p, s) {
  const route = (s.routes || []).find((r) => (r.stops || []).includes(p.id));
  const station = (s.stations || []).find((x) => x.id === p.stationId);
  const salesman = (s.salesmen || []).find((m) => m.id === p.salesmanId);
  const { id, type, name, town, phone, pan, address, creditLimit, terms, currency, active, creditCheck, province, ...rest } = p;
  const details = { ...rest, salesman: salesman?.name || '', route: route?.name || '', station: station?.name || '' };
  delete details.salesmanId; delete details.stationId;
  const row = { og_id: id, name: (name || '').trim(), kind: type === 'S' ? 'vendor' : 'customer', phone: phone || '', pan: pan || '', town: town || '',
    address: address || '', credit_limit: Math.round((Number(creditLimit) || 0) * 100), credit_days: Number(terms) || 0,
    currency: currency || 'NPR', active: active !== false, details };
  if (creditCheck) row.credit_check = true;
  if (province) row.province = province;
  return { ...row, h: hashOf(row) };
}

/** called whenever the business data changes (and once when it loads) */
export function syncPartners(cid, state) {
  if (!isCloudId(cid) || !state?.partners) return;
  if (pState.cid !== cid) { pState.cid = cid; pState.sent = new Map(); pState.checked = false; }
  pState.latest = state;
  clearTimeout(pState.timer);
  pState.timer = setTimeout(pushPartners, pState.checked ? 1500 : 300);
}

async function pushPartners() {
  const cid = pState.cid, s = pState.latest;
  if (!s || pState.busy) return;
  pState.busy = true;
  try {
    const rows = s.partners.filter((p) => (p.name || '').trim()).map((p) => partnerRow(p, s));
    if (!pState.checked) { // first time for this company: ask the cloud what it already has
      const have = await cloudHashes(cid, 'og_hash');
      rows.forEach((r) => { if (have.get(r.name.toLowerCase()) === r.h) pState.sent.set(r.og_id, r.h); });
      pState.checked = true;
    }
    const todo = rows.filter((r) => pState.sent.get(r.og_id) !== r.h);
    if (todo.length) {
      await rpcChunks('merge_partners', cid, todo);
      todo.forEach((r) => pState.sent.set(r.og_id, r.h));
    }
  } catch (e) {
    set({ state: 'error', error: 'Customers: ' + e.message });
    clearTimeout(pState.timer); pState.timer = setTimeout(pushPartners, 15000);
  } finally { pState.busy = false; }
}
