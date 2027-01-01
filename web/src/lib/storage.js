// Where company files live.
//   Desktop (Electron): window.karobar bridge -> .kkdb files in the user's data folder
//   Web demo: IndexedDB in this browser
//   Karobar cloud (signed in): Supabase, with this device's copy kept as an offline cache (see ../sync/cloud.js)
import * as cloud from '../sync/cloud.js';

export const isDesktop = typeof window !== 'undefined' && !!window.karobar;
export const cloudOn = async () => cloud.CLOUD && !!(await cloud.session());

// ---------- IndexedDB (web) ----------
const DB_NAME = 'karobar-khata';
let idbPromise;
function idb() {
  if (!idbPromise) {
    idbPromise = new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        req.result.createObjectStore('companies', { keyPath: 'id' });
        req.result.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return idbPromise;
}
const mem = { companies: new Map(), files: new Map() }; // used when the browser refuses IndexedDB
let memOnly = false;
async function idbDo(store, mode, fn) {
  let db;
  if (!memOnly) {
    try { db = await idb(); } catch { memOnly = true; }
  }
  if (memOnly) {
    const m = mem[store];
    const fake = {
      getAll: () => ({ result: [...m.values()] }), get: (k) => ({ result: m.get(k) }),
      put: (v, k) => { m.set(k ?? v.id, v); return {}; }, delete: (k) => { m.delete(k); return {}; },
    };
    return fn(fake)?.result;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

// ---------- public API ----------
export async function listCompanies() {
  if (await cloudOn()) return cloud.listCompanies();
  const list = isDesktop ? await window.karobar.list() : await idbDo('companies', 'readonly', (s) => s.getAll());
  return list.sort((a, b) => (b.openedAt || '').localeCompare(a.openedAt || ''));
}

export async function loadCompany(id) {
  if (cloud.isCloudId(id)) {
    try {
      const bytes = await cloud.loadBooks(id);
      if (bytes) await idbDo('files', 'readwrite', (s) => s.put(bytes, id)); // offline copy
      return bytes;
    } catch (e) {
      const cached = await idbDo('files', 'readonly', (s) => s.get(id));
      if (cached) return new Uint8Array(cached);
      throw e;
    }
  }
  if (isDesktop) return window.karobar.read(id);
  const bytes = await idbDo('files', 'readonly', (s) => s.get(id));
  return bytes ? new Uint8Array(bytes) : null;
}

/** meta: { id, name } */
export async function saveCompany(meta, bytes) {
  const rec = { ...meta, openedAt: new Date().toISOString() };
  if (cloud.isCloudId(meta.id)) {
    await idbDo('files', 'readwrite', (s) => s.put(bytes, meta.id)); // offline copy on this device
    cloud.queueBooks(meta.id, bytes);
    return;
  }
  if (isDesktop) return window.karobar.write(rec, bytes);
  await idbDo('files', 'readwrite', (s) => s.put(bytes, meta.id));
  await idbDo('companies', 'readwrite', (s) => s.put(rec));
}

export async function removeCompany(id, typed, opts) {
  if (cloud.isCloudId(id)) {
    await cloud.deleteCloudCompany(id, typed, opts);
    try { for (const k of Object.keys(localStorage)) if (k.includes(id)) localStorage.removeItem(k); } catch { /* nothing kept here */ }
    return;
  }
  if (isDesktop) return window.karobar.remove(id);
  await idbDo('files', 'readwrite', (s) => s.delete(id));
  await idbDo('companies', 'readwrite', (s) => s.delete(id));
}

export async function exportBackup(name, bytes, full = false) {
  const file = `${name.replace(/[^\w\- ]+/g, '').trim() || 'company'} ${full ? 'full ' : ''}${new Date().toISOString().slice(0, 10)}.kkdb`;
  if (isDesktop) return window.karobar.exportBackup(file, bytes);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: file });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** -> Uint8Array or null if the user cancelled */
export async function pickBackup() {
  if (isDesktop) return window.karobar.importBackup();
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.kkdb' });
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? new Uint8Array(await f.arrayBuffer()) : null);
    };
    input.click();
  });
}

/** a new company's id: made in Karobar cloud when signed in, else on this device */
export async function newCompanyId(name) {
  if (await cloudOn()) return cloud.createCompany(name || 'Company');
  return newId();
}

export function newId() {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
