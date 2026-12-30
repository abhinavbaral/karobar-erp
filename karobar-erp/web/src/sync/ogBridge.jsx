// The business screens (Cockpit, Sales board, Purchase, Salesmen, Field sales) keep one store for the whole app.
// This ties that store to the company that's open: each company has its own business data, a new company
// starts blank, and a cloud company's data is loaded from and saved to Karobar cloud.
import { useEffect, useRef, useState } from 'react';
import { useStore, makeDemo, STORE_KEY } from '@shared/store/store.jsx';
import { USERS } from '@shared/store/seed.js';
import { useApp } from '../state/app.jsx';
import * as cloud from './cloud.js';
import { syncPartners } from './ledgers.js';
import { loadSales, inject, stripCloud, cloudActions, watchSales } from './sales.js';
import { itemUsed } from '@shared/store/stock.js';

let current = null; // the company the store's data belongs to right now (null = none, nothing is saved)
let justLoaded = false; // the next save is the data we just loaded, not a change
const localKey = (id) => `kk.og:${id}`;
export const DEMO_FLAG = (id) => `kk.og.demo:${id}`;
const LEGACY_CLAIMED = 'kk.og.legacyClaimed';
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* full or blocked */ } };

/** passed to the store: every change goes to the open company only */
export const ogPersist = {
  save: (state) => {
    if (!current) return;
    if (cloud.isCloudId(current)) {
      state = stripCloud(state); // sales documents live in the cloud's sales tables, not in this copy
      write(localKey(current), JSON.stringify(state)); // offline copy on this device
      if (justLoaded) { justLoaded = false; cloud.markOgSynced(current, state); } else cloud.queueOg(current, state);
    }
    else write(localKey(current), JSON.stringify(state));
  },
  saveUser: (id) => write(STORE_KEY + ':user', id),
};

/** this device's data for a company that has nothing saved yet */
function firstData(id) {
  if (read(DEMO_FLAG(id)) === '1') return makeDemo(); // the sample company gets the sample business data
  // business data entered before companies had their own: it belongs to the first company opened after the update
  const legacy = read(STORE_KEY);
  if (!cloud.isCloudId(id) && legacy && read(LEGACY_CLAIMED) !== '1') {
    write(LEGACY_CLAIMED, '1');
    try { return JSON.parse(legacy); } catch { /* bad old data */ }
  }
  return null; // blank
}

const r2 = (n) => Math.round((+n || 0) * 100) / 100;
const same = (a, b) => Math.abs((+a || 0) - (+b || 0)) < 0.005;

/** the books' items as the business screens see them, keyed by part no. (or the description when there's none) */
function bookItems(book) {
  const units = new Map(book.units().map((u) => [u.id, u.symbol]));
  const groups = new Map(book.stockGroups().map((g) => [g.id, g.name]));
  return book.stockItems().map((it) => ({
    code: (it.alias || it.name).trim(), name: it.name, unit: units.get(it.unit_id) || 'pcs', group: it.group_id ? groups.get(it.group_id) || '' : '',
    price: r2(it.selling_rate / 100), mrp: r2(it.mrp / 100), inr: r2(it.inr_rate / 100), cost: r2(it.landing_rate / 100),
    openingQty: it.opening_qty / 1000, openingRate: it.opening_qty > 0 ? r2(it.opening_value / it.opening_qty * 10) : 0,
  }));
}

/**
 * One item master: Stock Items in the books and the parts on the Sales board and in Purchase stay matched by part no.
 *   books → business screens: new parts appear, names and rates follow the books
 *   business screens → books: a part made in Purchase or Sales is added to Stock Items
 */
function useItemSync(ready) {
  const { book, version, showToast } = useApp();
  const { state, actions } = useStore();
  const timer = useRef(null);
  useEffect(() => {
    if (!ready || !book) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const fromBooks = bookItems(book);
      const og = new Map(state.items.map((i) => [i.code.toLowerCase(), i]));
      const changed = fromBooks.filter((b) => {
        const it = og.get(b.code.toLowerCase());
        if (!it) return true;
        return it.name !== b.name || !same(it.price, b.price) || !same(it.mrp, b.mrp) || !same(it.inr, b.inr)
          || (!itemUsed(state, it.id) && b.cost > 0 && !same(it.cost, b.cost));
      });
      if (changed.length) actions.syncBookItems(changed);
      if (!book.can('stock.edit')) return;
      const inBooks = new Set(fromBooks.map((b) => b.code.toLowerCase()));
      const units = book.units(), pcs = units.find((u) => u.symbol === 'pcs') || units[0];
      const ogUnit = (it) => (state.units || []).find((u) => u.id === it.unit)?.symbol || it.unit;
      const missing = state.items.filter((i) => i.code && i.name && !inBooks.has(i.code.toLowerCase()));
      if (!missing.length) return;
      try {
        book.saveStockItems(missing.map((i) => ({
          name: i.name.trim(), alias: i.code.trim(), unit_id: (units.find((u) => u.symbol.toLowerCase() === String(ogUnit(i)).toLowerCase()) || pcs).id,
          selling_rate: Math.round((+i.price || 0) * 100), mrp: Math.round((+i.mrp || 0) * 100), inr_rate: Math.round((+i.inr || 0) * 100),
          landing_rate: Math.round((+i.cost || 0) * 100) || 0,
        })));
      } catch (e) {
        showToast(`Couldn’t add ${missing.length} part${missing.length > 1 ? 's' : ''} to Stock Items: ${e.rows?.[0]?.message || e.message}`, 'warn');
      }
    }, 700);
    return () => clearTimeout(timer.current);
  }, [ready, book, version, state.items]); // eslint-disable-line react-hooks/exhaustive-deps
}

// the signed-in person's Karobar cloud role → who the business screens act as
const ROLE_OF = { owner: 'Owner', supervisor: 'Supervisor', accountant: 'Accountant', billing: 'Billing', store: 'Store', salesman: 'Salesman' };

export function OgCompanyBridge() {
  const { meta, showToast } = useApp();
  const { state, user, replace, patch, setOverrides, setUserId } = useStore();
  const latest = useRef(state); latest.current = state;
  const id = meta?.id || null;
  const [ready, setReady] = useState(false);
  useItemSync(ready);
  // customers and vendors: their details go to the cloud's ledgers (only what changed is sent)
  useEffect(() => { if (ready && id) syncPartners(id, state); }, [ready, id, state.partners, state.routes, state.salesmen, state.stations]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let gone = false;
    current = null;
    setReady(false);
    if (!id) return undefined;
    (async () => {
      let data;
      if (cloud.isCloudId(id)) {
        try { data = await cloud.loadOg(id); } catch (e) {
          const cached = read(localKey(id));
          data = cached ? JSON.parse(cached) : null;
          showToast(`Offline: showing this device's last copy (${e.message})`, 'warn');
        }
      } else {
        const saved = read(localKey(id));
        data = saved ? JSON.parse(saved) : firstData(id);
      }
      if (gone) return;
      current = id;
      justLoaded = cloud.isCloudId(id) && !!data;
      replace(data);
      setReady(true);
      if (cloud.isCloudId(id)) {
        cloud.myRole(id).then(async (r) => {
          if (r === 'salesman') { // the salesman this login was linked to, by name on the Salesmen screen
            const uid = (await cloud.session())?.user?.id;
            const { data } = await cloud.sb().from('salesmen').select('name').eq('company_id', id).eq('user_id', uid).maybeSingle();
            const mine = data && (latest.current?.salesmen || []).find((m) => m.name.trim().toLowerCase() === data.name.trim().toLowerCase());
            if (mine && !gone) { setUserId(mine.id); return; }
          }
          const u = USERS.find((x) => x.role === ROLE_OF[r]);
          if (u && !gone) setUserId(u.id);
        }).catch(() => { /* offline: keeps the last person */ });
      }
    })();
    return () => { gone = true; current = null; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // a cloud company's sales run in the database: load them into the board, act through the database, hear others' changes
  const userRef = useRef(user?.id); userRef.current = user?.id;
  const salesOn = useRef(false);
  const reloadSales = useRef(async () => {});
  useEffect(() => {
    salesOn.current = false;
    if (!ready || !id || !cloud.isCloudId(id)) { setOverrides(null); return undefined; }
    let gone = false, off = () => {};
    const reload = async () => {
      const c = await loadSales(id);
      if (gone || current !== id) return;
      patch((st) => inject(st, c, userRef.current));
      window.dispatchEvent(new Event('kk-cloud-books')); // the books' screens show the cloud's vouchers too
    };
    reloadSales.current = () => reload().catch((e) => showToast(`Couldn’t refresh sales: ${e.message}`, 'warn'));
    reload().then(async () => {
      if (gone) return;
      salesOn.current = true;
      setOverrides(cloudActions(id, reload));
      const uid = (await cloud.session())?.user?.id;
      if (!gone) off = watchSales(id, uid, reloadSales.current);
    }).catch((e) => showToast(`Sales are still on this device only: ${e.message}`, 'warn')); // before 0012 is run
    return () => { gone = true; off(); setOverrides(null); };
  }, [ready, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // another device saved the business data: load it (only reached when nothing here is waiting to go up)
  useEffect(() => {
    if (!id || !cloud.isCloudId(id)) return undefined;
    const h = async (e) => {
      if (e.detail?.kind !== 'og' || e.detail.company !== id) return;
      try {
        const data = await cloud.loadOg(id);
        if (current === id) { justLoaded = true; replace(data); if (salesOn.current) reloadSales.current(); }
      } catch { /* next notice will try again */ }
    };
    window.addEventListener('kk-cloud-remote', h);
    return () => window.removeEventListener('kk-cloud-remote', h);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // a receipt or payment from the books reached the cloud: the board reloads (its bills and balances changed)
  useEffect(() => {
    const h = () => { if (salesOn.current) reloadSales.current(); };
    window.addEventListener('kk-cloud-sales', h);
    return () => window.removeEventListener('kk-cloud-sales', h);
  }, []);
  return null;
}
