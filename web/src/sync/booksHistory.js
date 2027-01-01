// The books' history → the cloud, all at once (0026). Made for a year brought in from Tally: every imported voucher
// (sales, purchases, returns, journals, contras, receipts, payments, stock vouchers) goes up as a copy with its stock
// lines and bill names, so the business screens, stock in hand and the salesman app match the books.
// What is still to go is kept in the books file ("cloud_pending"), so a closed tab or a lost connection carries on
// the next time the company opens. The cloud skips anything it already has, so sending twice is safe.
import { sb, isCloudId } from './cloud.js';
import { payload } from './booksMoney.js';
import { flush as flushLedgers, ledgerSyncStatus } from './ledgers.js';
import { flush as flushItems, itemSyncStatus } from './items.js';

const CHUNK = 100;
const KEY = 'cloud_pending';
let cur = { book: null, cid: null }, running = null;
let status = { state: 'idle', left: 0 };
const listeners = new Set();
const set = (p) => { status = { ...status, ...p }; listeners.forEach((f) => f(status)); };
export const historyStatus = () => status;
export function onHistory(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const must = ({ data, error }) => { if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/, '')); return data; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function bookKey(b) {
  let k = b.getMeta('books_uid', '');
  if (!k) { k = (crypto.randomUUID?.() || String(Date.now()) + Math.random().toString(36).slice(2)); b.setMeta('books_uid', k); }
  return k;
}
export const pendingIds = (b) => { try { return JSON.parse(b.getMeta(KEY, '[]')) || []; } catch { return []; } };
const setPending = (b, ids) => b.setMeta(KEY, JSON.stringify(ids));

/** mark vouchers to go up (an import calls this), then send them */
export function queueHistory(b, ids) {
  setPending(b, [...new Set([...pendingIds(b), ...ids])]);
  if (cur.book === b) return sendHistory();
  return Promise.resolve(null);
}

export function attachHistory(book, cid) {
  if (!book || !isCloudId(cid)) { cur = { book: null, cid: null }; set({ state: 'idle', left: 0 }); return; }
  cur = { book, cid };
  // once per books file: everything typed before the books sent every voucher (0029) goes up too
  if (book.getMeta('cloud_all', '') !== '1') {
    const ids = book.all("SELECT id FROM vouchers WHERE cancelled = 0 AND (import_key IS NULL OR import_key NOT LIKE 'cloud:%')").map((r) => r.id);
    if (ids.length) setPending(book, [...new Set([...pendingIds(book), ...ids])]);
    book.setMeta('cloud_all', '1');
  }
  const left = pendingIds(book).length;
  set({ state: left ? 'pending' : 'idle', left, error: null });
  if (left) setTimeout(() => { if (cur.book === book) sendHistory().catch(() => {}); }, 4000); // after the masters have been compared
}

/** the ledgers and items these vouchers name must be in the cloud first */
async function mastersUp() {
  for (let i = 0; i < 40; i++) {
    await flushLedgers(); await flushItems();
    const l = ledgerSyncStatus().state, it = itemSyncStatus().state;
    if (!['pending', 'saving', 'checking'].includes(l) && !['pending', 'saving', 'checking'].includes(it)) return;
    await wait(500);
  }
}

export function sendHistory() {
  if (running) return running;
  running = (async () => {
    const { book: b, cid } = cur;
    if (!b) return null;
    let ids = pendingIds(b);
    if (!ids.length) return { sent: 0 };
    set({ state: 'saving', left: ids.length, error: null });
    await mastersUp();
    // date order, so a receipt finds the sale it settles
    const rows = ids.map((id) => b.voucher(id)).filter((v) => v && !v.cancelled).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.id - y.id));
    const key = bookKey(b);
    let sent = 0, skipped = 0, tries = 0;
    for (let i = 0; i < rows.length;) {
      const part = rows.slice(i, i + CHUNK);
      const items = part.map((v) => ({ ref: `${key}:${v.id}`, voucher: payload(b, v) })).filter((x) => x.voucher);
      try {
        const r = items.length ? must(await sb().rpc('books_import_sync', { p: { company: cid, items } })) : { sent: 0, skipped: 0 };
        sent += r.sent || 0; skipped += r.skipped || 0; tries = 0;
        const done = new Set(part.map((v) => v.id));
        ids = ids.filter((id) => !done.has(id));
        setPending(b, ids);
        i += CHUNK;
        set({ left: ids.length });
      } catch (e) {
        // a ledger or item made a moment ago may still be on its way up
        if (/isn't in the cloud yet/.test(e.message) && tries < 6) { tries++; await mastersUp(); await wait(2000); continue; }
        set({ state: 'error', error: e.message });
        throw e;
      }
    }
    setPending(b, []); // gone, cancelled or not a kind the cloud keeps: nothing left to send
    set({ state: 'synced', left: 0, at: new Date(), sent, skipped });
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('kk-cloud-sales')); // the business side reloads
    return { sent, skipped };
  })().finally(() => { running = null; });
  return running;
}
