// Receipts (F6) and payments (F5) typed in the books go to the cloud too (0022), with their bill-wise choices, so the
// business side — Outstanding Bills, advances, balances, the salesman app — sees the money. The books keep their own
// voucher; the cloud keeps a copy, replaced when it is altered and cancelled when it is cancelled or deleted here.
// The cloud's own vouchers shown in the books (Karobar …) are never sent back.
import { sb, isCloudId } from './cloud.js';
import { CLOUD_KEY } from '../db/mirror.js';

const KINDS = new Set(['receipt', 'payment']);
let cur = { book: null, cid: null };
let dirty = new Set(), timer = null, busy = false, retry = null;
const listeners = new Set();
let status = { state: 'idle' };
const set = (s) => { status = { ...status, ...s }; listeners.forEach((f) => f(status)); };
export const booksMoneyStatus = () => status;
export function onBooksMoney(fn) { listeners.add(fn); return () => listeners.delete(fn); }

const must = ({ data, error }) => { if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/, '')); return data; };

/** the books' own key for this company file, so a voucher's copy is found again after an alteration */
function bookKey(b) {
  let k = b.getMeta('books_uid', '');
  if (!k) { k = (crypto.randomUUID?.() || String(Date.now()) + Math.random().toString(36).slice(2)); b.setMeta('books_uid', k); }
  return k;
}

export function attachBooksMoney(book, cid) {
  cur.book?.auditHooks?.delete(onAudit);
  clearTimeout(timer); clearTimeout(retry);
  if (!book || !isCloudId(cid)) { cur = { book: null, cid: null }; dirty = new Set(); set({ state: 'idle' }); return; }
  if (cur.cid !== cid) dirty = new Set();
  cur = { book, cid };
  (book.auditHooks ||= new Set()).add(onAudit);
}


function onAudit(action, entity, id, before, after) {
  if (entity !== 'voucher' || !id) return;
  if (cur.book?._bulk) return; // an import: sent together afterwards (booksHistory.js)
  const kind = after?.type || before?.type;
  // every posting voucher goes up (0029): the cloud holds the whole books, so the owner app reads real figures
  if (!GOES.has(kind)) return;
  if (String(after?.import_key || before?.import_key || '').startsWith(CLOUD_KEY)) return; // a cloud voucher shown here
  dirty.add(id);
  clearTimeout(timer);
  set({ state: 'pending' });
  timer = setTimeout(flush, 800);
}

// every kind the cloud keeps (0027 added the rejections and material ones). Orders, physical stock and memos stay in the books.
const GOES = new Set(['sales', 'purchase', 'receipt', 'payment', 'contra', 'journal', 'credit_note', 'debit_note', 'delivery_note', 'receipt_note',
  'stock_journal', 'rejections_in', 'rejections_out', 'material_in', 'material_out']);

/** what the cloud is sent for one books voucher (null: this kind doesn't go up) */
export function payload(b, v) {
  const base = v.type;
  if (!GOES.has(base)) return null;
  const name = (id) => b.ledger(id)?.name || '';
  let centres = null;
  const centre = (id) => { centres ||= new Map((b.costCentres ? b.costCentres() : []).map((c) => [c.id, c.name])); return centres.get(id) || ''; };
  const items = new Map(), godowns = new Map();
  const item = (id) => { if (!items.has(id)) items.set(id, b.stockItem(id)); return items.get(id); };
  const godown = (id) => { if (!godowns.has(id)) godowns.set(id, b.godown(id)); return godowns.get(id); };
  return {
    base, date: v.date, no: b.voucherNo(v), narration: v.narration || '', party: v.party_id ? name(v.party_id) : '',
    entries: v.entries.filter((e) => e.amount).map((e) => ({ name: name(e.ledger_id), amount: e.amount, role: e.role, ...(e.cost_centre_id ? { costCentre: centre(e.cost_centre_id) } : {}) })),
    bills: (v.bills || []).map((a) => ({ name: name(a.ledger_id), kind: a.kind, bill: a.bill || '', amount: a.amount, due: a.due || null })),
    // goods that moved with this voucher (not a sale against a delivery note: those moved with the note)
    moves: (v.moves || []).filter((m) => !m.tracked && m.counted == null && m.qty).map((m) => {
      const it = item(m.item_id), g = godown(m.godown_id);
      return { part_no: it?.alias || '', description: it?.name || '', godown: g?.system ? '' : g?.name || '', qty: m.qty, rate: m.rate, amount: m.amount };
    }),
  };
}

export async function flush() {
  const { book: b, cid } = cur;
  if (!b || busy || !dirty.size) return;
  busy = true;
  const ids = [...dirty];
  dirty = new Set();
  const failed = [];
  set({ state: 'saving' });
  for (const id of ids) {
    try {
      const v = b.voucher(id);
      const voucher = v && !v.cancelled && GOES.has(v.type) ? payload(b, v) : null;
      must(await sb().rpc('books_money_sync', { p: { company: cid, ref: `${bookKey(b)}:${id}`, voucher } }));
    } catch (e) { failed.push([id, e.message]); }
  }
  busy = false;
  if (failed.length) {
    failed.forEach(([id]) => dirty.add(id));
    set({ state: 'error', error: failed[0][1] });
    retry = setTimeout(flush, 20000); // a ledger made a moment ago may not be in the cloud yet: try again
  } else {
    set({ state: 'synced', at: new Date(), error: null });
    window.dispatchEvent(new Event('kk-cloud-sales')); // the business side reloads its bills
  }
  if (dirty.size && !failed.length) flush();
}
