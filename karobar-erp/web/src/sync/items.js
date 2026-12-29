// Stock items → the cloud's stock_items table (Phase 2, step 1).
// The books file stays where items are edited. Every item the books create, change or delete is sent to
// stock_items a moment later, so sales, purchase and the salesman app have one item master in the cloud.
// When a cloud company opens, the two are compared and whatever the cloud is missing or has differently is sent.
import { sb, isCloudId } from './cloud.js';

const CHUNK = 500;
const FIELDS = 'part_no,description,group_id,unit_id,vat_rate,inr_rate,landing_rate,selling_rate,mrp,reorder_qty,opening_qty,opening_value,opening_godown_id,opening_cur,opening_fx,opening_frate,active';

let cur = { book: null, cid: null };
let dirty = new Set();            // books item ids to send
let gone = new Map();             // books item id → its key when it was deleted
let sentKey = new Map();          // books item id → { part_no, description } the cloud knows it by (for renames)
let timer = null, busy = false;
let status = { state: 'idle' };
const listeners = new Set();
export const itemSyncStatus = () => status;
export function onItemSync(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const set = (p) => { status = { ...status, ...p }; listeners.forEach((f) => f(status)); };
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

const keyOf = (it) => ({ part_no: (it.alias || '').trim(), description: (it.name || '').trim() });
const keyStr = (k) => (k.part_no ? 'p:' + k.part_no.toLowerCase() : 'd:' + k.description.toLowerCase());

/** what the cloud is sent for one books item */
function rowOf(b, it, look) {
  const u = look.units.get(it.unit_id), g = look.groups.get(it.group_id), gp = g ? look.groups.get(g.parent_id) : null;
  const k = keyOf(it), old = sentKey.get(it.id);
  return {
    ...k,
    ...(old && keyStr(old) !== keyStr(k) ? { old_part_no: old.part_no, old_description: old.description } : {}),
    unit: u?.symbol || 'pcs', unit_decimals: u?.decimals ?? 0,
    grp: g?.name || '', grp_parent: gp?.name || '',
    godown: look.godowns.get(it.opening_godown_id)?.system ? '' : look.godowns.get(it.opening_godown_id)?.name || '',
    vat_rate: it.vat_rate ?? null,
    inr_rate: it.inr_rate || 0, landing_rate: it.landing_rate || 0, selling_rate: it.selling_rate || 0, mrp: it.mrp || 0,
    reorder_qty: it.reorder_qty || 0, opening_qty: it.opening_qty || 0, opening_value: it.opening_value || 0,
    opening_cur: it.opening_cur || 'NPR', opening_fx: Number(it.opening_fx) || 1, opening_frate: it.opening_frate || 0,
  };
}
const lookups = (b) => ({
  units: new Map(b.units().map((x) => [x.id, x])),
  groups: new Map(b.stockGroups().map((x) => [x.id, x])),
  godowns: new Map(b.godowns().map((x) => [x.id, x])),
});

/** Start (or stop, with no book) sending a company's items. reconcile: compare with the cloud first. */
export function attachItems(book, cid, { reconcile = true } = {}) {
  cur.book?.auditHooks?.delete(onAudit);
  if (!book || !isCloudId(cid)) { cur = { book: null, cid: null }; clearTimeout(timer); dirty = new Set(); gone = new Map(); set({ state: 'idle' }); return; }
  const sameCompany = cur.cid === cid;
  cur = { book, cid };
  if (!sameCompany) { dirty = new Set(); gone = new Map(); }
  sentKey = new Map(book.stockItems().map((it) => [it.id, keyOf(it)]));
  (book.auditHooks ||= new Set()).add(onAudit);
  if (reconcile) compare().catch((e) => set({ state: 'error', error: e.message }));
}

function onAudit(action, entity, id, before) {
  const b = cur.book;
  if (!b) return;
  if (entity === 'stock_item') {
    if (action === 'delete' && before) { gone.set(id, keyOf(before)); dirty.delete(id); } else if (id) dirty.add(id);
  } else if (entity === 'stock_group' && action === 'update') {
    const ids = b.stockGroupSubtree(id);
    b.stockItems().filter((it) => ids.includes(it.group_id)).forEach((it) => dirty.add(it.id));
  } else if (entity === 'unit' && action === 'update') {
    b.stockItems().filter((it) => it.unit_id === id).forEach((it) => dirty.add(it.id));
  } else if (entity === 'godown' && action === 'update') {
    b.stockItems().filter((it) => it.opening_godown_id === id).forEach((it) => dirty.add(it.id));
  } else return;
  clearTimeout(timer);
  set({ state: 'pending' });
  timer = setTimeout(flush, 1200);
}

async function send(cid, rows, onPart) {
  let added = 0, changed = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const r = must(await sb().rpc('upsert_stock_items', { c: cid, rows: rows.slice(i, i + CHUNK) }));
    added += r.added; changed += r.changed;
    onPart?.(Math.min(i + CHUNK, rows.length));
  }
  return { added, changed };
}

/** send what changed since the last send */
export async function flush() {
  const { book: b, cid } = cur;
  if (!b || busy) return;
  if (!dirty.size && !gone.size) return;
  busy = true;
  const ids = [...dirty], del = [...gone];
  dirty = new Set(); gone = new Map();
  try {
    set({ state: 'saving' });
    const look = lookups(b);
    const items = ids.map((id) => b.stockItem(id)).filter(Boolean); // a save that was undone leaves nothing to send
    if (items.length) await send(cid, items.map((it) => rowOf(b, it, look)));
    items.forEach((it) => sentKey.set(it.id, keyOf(it)));
    const removed = del.filter(([id]) => !b.stockItem(id)).map(([, k]) => k);
    if (removed.length) must(await sb().rpc('remove_stock_items', { c: cid, keys: removed }));
    del.forEach(([id]) => sentKey.delete(id));
    set({ state: 'synced', at: new Date(), error: null, total: b.stockItems().length });
  } catch (e) {
    ids.forEach((id) => dirty.add(id)); del.forEach(([id, k]) => gone.set(id, k)); // try again
    set({ state: 'error', error: e.message });
    clearTimeout(timer); timer = setTimeout(flush, 15000);
  } finally {
    busy = false;
  }
  if (dirty.size || gone.size) { clearTimeout(timer); timer = setTimeout(flush, 1200); }
}

/** the cloud's items for a company, every page */
async function cloudItems(cid) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await sb().from('stock_items').select(FIELDS).eq('company_id', cid).order('id').range(from, from + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

/** when a company opens: send every item the cloud is missing or has differently */
export async function compare() {
  const { book: b, cid } = cur;
  if (!b) return;
  busy = true;
  set({ state: 'checking', error: null });
  try {
    const [cloud, units, groups, godowns] = await Promise.all([
      cloudItems(cid),
      sb().from('units').select('id,symbol').eq('company_id', cid).then(must),
      sb().from('stock_groups').select('id,name').eq('company_id', cid).then(must),
      sb().from('godowns').select('id,name,is_main').eq('company_id', cid).then(must),
    ]);
    if (cur.book !== b) return;
    const U = new Map(units.map((x) => [x.id, x.symbol])), G = new Map(groups.map((x) => [x.id, x.name])), D = new Map(godowns.map((x) => [x.id, x.is_main ? '' : x.name]));
    const have = new Map(cloud.map((c) => [keyStr(c), c]));
    const look = lookups(b);
    const same = (r, c) => c && c.active && c.description === r.description && c.part_no === r.part_no && U.get(c.unit_id) === r.unit
      && (G.get(c.group_id) || '') === r.grp && (c.opening_godown_id ? D.get(c.opening_godown_id) || '' : '') === r.godown
      && (c.vat_rate == null ? null : Number(c.vat_rate)) === (r.vat_rate == null ? null : Number(r.vat_rate))
      && +c.inr_rate === r.inr_rate && +c.landing_rate === r.landing_rate && +c.selling_rate === r.selling_rate && +c.mrp === r.mrp
      && +c.reorder_qty === r.reorder_qty && +c.opening_qty === r.opening_qty && +c.opening_value === r.opening_value
      && c.opening_cur === r.opening_cur && Number(c.opening_fx) === r.opening_fx && +c.opening_frate === r.opening_frate;
    const rows = b.stockItems().filter((it) => !b._mirror?.items.has(it.id)).map((it) => rowOf(b, it, look)).filter((r) => !same(r, have.get(keyStr(r))));
    const total = b.stockItems().length;
    if (rows.length) {
      set({ state: 'saving', sending: rows.length, sent: 0 });
      await send(cid, rows, (n) => set({ sent: n }));
    }
    set({ state: 'synced', at: new Date(), total, sending: 0, cloudOnly: Math.max(0, cloud.length + rows.filter((r) => !have.has(keyStr(r))).length - total) });
  } finally {
    busy = false;
  }
  if (dirty.size || gone.size) flush();
}
