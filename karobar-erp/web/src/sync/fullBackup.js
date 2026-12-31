// Full backup: one file with the whole company — the books file and, for a cloud company, every row of its cloud data
// (sales, purchases, imports, collections, cheques, stock, salesmen, routes, the business screens' settings).
// Restoring makes a NEW company for whoever restores it, so a backup can be restored next to the original or by a new
// owner. Every id in the backup is swapped for a fresh one first, so nothing clashes with the original.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export const FULL_FORMAT = 'karobar-full-backup';

const newUuid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

/** every id the cloud dump owns: the company's and each row's */
function idsOf(dump) {
  const ids = new Set([String(dump.company.id).toLowerCase()]);
  for (const rows of Object.values(dump.tables || {})) for (const r of rows) if (typeof r.id === 'string' && UUID.test(r.id)) { UUID.lastIndex = 0; ids.add(r.id.toLowerCase()); }
  UUID.lastIndex = 0;
  return ids;
}

/** swap every id the dump owns for a new one, wherever it appears (columns, JSON data, arrays, text like "cloud:<id>") */
export function freshIds(dump, extra = []) {
  const map = new Map([...idsOf(dump)].map((id) => [id, newUuid()]));
  const swap = (v) => {
    if (typeof v === 'string') return v.replace(UUID, (m) => map.get(m.toLowerCase()) || m);
    if (Array.isArray(v)) return v.map(swap);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]));
    return v;
  };
  return { dump: swap(dump), extra: extra.map(swap), map };
}

const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** the backup file's bytes */
export function packFull({ name, books, cloud = null, og = null }) {
  const doc = { format: FULL_FORMAT, version: 1, made_at: new Date().toISOString(), name, books: b64(books), cloud, og };
  return new TextEncoder().encode(JSON.stringify(doc));
}

/** -> { name, books (Uint8Array), cloud, og } or null when the bytes are an old books-only backup */
export function unpackFull(bytes) {
  if (!bytes?.length || bytes[0] !== 0x7b) return null; // "{"
  let doc;
  try { doc = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  if (doc?.format !== FULL_FORMAT) return null;
  if (doc.version > 1) throw new Error('This backup was made by a newer Karobar Khata. Update the app to restore it.');
  return { name: doc.name, books: unb64(doc.books), cloud: doc.cloud || null, og: doc.og || null, madeAt: doc.made_at };
}
