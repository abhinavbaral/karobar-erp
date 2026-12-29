// The business screens (Cockpit, Sales board, Purchase, Salesmen, Field sales) keep one store for the whole app.
// This ties that store to the company that's open: each company has its own business data, a new company
// starts blank, and a cloud company's data is loaded from and saved to Karobar cloud.
import { useEffect } from 'react';
import { useStore, makeDemo, STORE_KEY } from '@shared/store/store.jsx';
import { useApp } from '../state/app.jsx';
import * as cloud from './cloud.js';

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

export function OgCompanyBridge() {
  const { meta, showToast } = useApp();
  const { replace } = useStore();
  const id = meta?.id || null;

  useEffect(() => {
    let gone = false;
    current = null;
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
    })();
    return () => { gone = true; current = null; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // another device saved the business data: load it (only reached when nothing here is waiting to go up)
  useEffect(() => {
    if (!id || !cloud.isCloudId(id)) return undefined;
    const h = async (e) => {
      if (e.detail?.kind !== 'og' || e.detail.company !== id) return;
      try { const data = await cloud.loadOg(id); if (current === id) { justLoaded = true; replace(data); } } catch { /* next notice will try again */ }
    };
    window.addEventListener('kk-cloud-remote', h);
    return () => window.removeEventListener('kk-cloud-remote', h);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
