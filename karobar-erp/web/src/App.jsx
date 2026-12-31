import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getSQL } from '../db/sql.js';
import { Book, BookError } from '../db/book.js';
import { Vault, VaultError, isVault, userKeyId, RECOVERY_ID, newRecoveryKey } from '../lib/vault.js';
import { createDemoBook } from '../db/demo.js';
import * as storage from '../lib/storage.js';
import { fyOf, fyRange, todayIso } from '../lib/nepdate.js';
import * as cloud from '../sync/cloud.js';
import { attachItems } from '../sync/items.js';
import { attachLedgers } from '../sync/ledgers.js';
import { attachBooksMoney } from '../sync/booksMoney.js';
import { attachHistory } from '../sync/booksHistory.js';
import { loadCloudBooks } from '../sync/booksMirror.js';
import { packFull, unpackFull, freshIds } from '../sync/fullBackup.js';

// the sample-company web demo; never on the company website, which signs in to Karobar cloud instead
export const IS_DEMO = import.meta.env.VITE_DEMO === 'true' && !cloud.CLOUD;

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

/** Re-render whenever the open book changes. */
export function useBookVersion() {
  return useApp().version;
}

/** What the company list shows without opening the file. */
const metaOf = (b, id, secured = false) => ({ id, name: b.company().name, lastEntry: b.lastEntryDate(), secured });

export const MIN_PASSWORD = 8;
function checkPassword(pw) {
  if (String(pw || '').length < MIN_PASSWORD) throw new BookError(`Password must be at least ${MIN_PASSWORD} characters.`);
}

function defaultPeriod(book) {
  const today = todayIso();
  const { from, to } = fyRange(fyOf(today));
  const books = book ? book.company().books_from : from;
  return { from: books > from ? books : from, to: today < to ? today : to };
}

export function AppProvider({ children }) {
  const [SQL, setSQL] = useState(null);
  const [book, setBook] = useState(null);
  const [meta, setMeta] = useState(null); // { id, name }
  const [version, setVersion] = useState(0);
  const [stack, setStack] = useState([{ screen: 'home' }]);
  // Current Period and Current Date follow today by themselves ("auto") until the user changes one
  const [period, setPeriodState] = useState(defaultPeriod(null));
  const [periodAuto, setPeriodAuto] = useState(true);
  // Display (locked) or Alter on the master screens: a habit of the person at this computer, so it is kept here, not in the company
  const [mastersMode, setMastersModeState] = useState(() => {
    try { return localStorage.getItem('kk.mastersMode') === 'display' ? 'display' : 'alter'; } catch { return 'alter'; }
  });
  const setMastersMode = useCallback((m) => {
    setMastersModeState(m);
    try { localStorage.setItem('kk.mastersMode', m); } catch { /* storage may be unavailable */ }
  }, []);
  const [dateAuto, setDateAuto] = useState(true);
  // Tally's "Current Date": the date every new voucher starts on. Defaults to today.
  const [workDate, setWorkDateState] = useState(todayIso());
  const [toast, setToast] = useState(null);
  const [error, setError] = useState(null);
  const [ask, setAsk] = useState(null); // { message, ok, resolve }
  const [pendingLogin, setPendingLogin] = useState(null); // { id, name, bytes } of a locked company
  const saveTimer = useRef(null);
  const vaultRef = useRef(null); // the open company's data key, when security is on
  const bookRef = useRef(null);
  const metaRef = useRef(null);
  bookRef.current = book;
  metaRef.current = meta;

  useEffect(() => {
    getSQL().then(setSQL).catch((e) => setError(`Could not load the database engine: ${e.message}`));
  }, []);

  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const b = bookRef.current, m = metaRef.current;
    if (!b || !m) return;
    try {
      const v = vaultRef.current;
      const plain = b.export();
      await storage.saveCompany(metaOf(b, m.id, !!v), v ? await v.seal(plain) : plain);
    } catch (e) {
      setError(`Saving failed: ${e.message}`);
    }
  }, []);

  const onChange = useCallback(() => {
    setVersion((v) => v + 1);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 300);
  }, [flush]);

  // save before the window closes
  useEffect(() => {
    const h = (e) => {
      if (saveTimer.current) flush();
      const m = metaRef.current;
      if (m && cloud.isCloudId(m.id) && cloud.hasUnsaved(m.id)) { cloud.flushNow(m.id); e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', h);
    const off = window.karobar?.onFlushRequest?.(async () => { await flush(); window.karobar.flushed(); });
    return () => { window.removeEventListener('beforeunload', h); off?.(); };
  }, [flush]);

  // in-app replacement for window.confirm (blocked in sandboxed frames, ugly in Electron)
  const confirm = useCallback((message, ok = 'Yes') => new Promise((resolve) => setAsk({ message, ok, resolve })), []);

  const showToast = useCallback((msg, kind = 'ok') => {
    setToast({ msg, kind, at: Date.now() });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const adopt = useCallback((b, m, vault = null, startScreen = 'home') => {
    vaultRef.current = vault;
    setPendingLogin(null);
    b.onChange = onChange;
    bookRef.current?.close?.();
    setBook(b);
    setMeta(m);
    setStack(startScreen === 'home' ? [{ screen: 'home' }] : [{ screen: 'home' }, { screen: startScreen, params: {} }]);
    setPeriodState(defaultPeriod(b));
    setPeriodAuto(true);
    setWorkDateState(todayIso());
    setDateAuto(true);
    setVersion((v) => v + 1);
  }, [onChange]);

  /** Another device saved this company: load its copy and stay on the same screen. */
  const reloadBooks = useCallback(async (by) => {
    const m = metaRef.current;
    if (!m) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const bytes = await storage.loadCompany(m.id);
    if (!bytes) return;
    const v = vaultRef.current;
    const plain = isVault(bytes) ? (v ? await v.open(bytes) : null) : bytes;
    if (!plain) return;
    const was = bookRef.current;
    const b = Book.open(SQL, plain);
    if (was?.user) { try { b.signIn(was.user.username); } catch { /* user removed on the other device */ } }
    b.onChange = onChange;
    bookRef.current = b;
    setBook(b);
    setVersion((x) => x + 1);
    was?.close?.();
    if (by) showToast(`Updated: ${by} saved on another device`);
  }, [SQL, onChange, showToast]);

  // a cloud company: its stock items and ledgers go to the cloud's masters. Opening it compares the two; a copy loaded
  // from another device (same company) just carries on, that device already sent its changes.
  const itemsCid = useRef(null);
  useEffect(() => {
    const id = meta?.id && cloud.isCloudId(meta.id) ? meta.id : null;
    attachItems(id ? book : null, id, { reconcile: itemsCid.current !== id });
    attachLedgers(id ? book : null, id, { reconcile: itemsCid.current !== id });
    attachBooksMoney(id ? book : null, id); // F5 / F6 vouchers go to the cloud too
    attachHistory(id ? book : null, id); // imported vouchers still to go up carry on
    itemsCid.current = id;
  }, [book, meta?.id]);

  // a cloud company: the cloud's vouchers (sales, purchase, money) shown in the books' screens; refreshed when the cloud changes
  useEffect(() => {
    const id = meta?.id && cloud.isCloudId(meta.id) ? meta.id : null;
    if (!id || !book) return undefined;
    let gone = false, t = null;
    const refresh = () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        try {
          const c = await loadCloudBooks(id);
          if (gone || bookRef.current !== book) return;
          book.mirrorCloud(c);
          setVersion((v) => v + 1);
        } catch { /* before the cloud's books exist (0005/0006), or offline: the books show their own */ }
      }, 300);
    };
    refresh();
    window.addEventListener('kk-cloud-books', refresh);
    return () => { gone = true; clearTimeout(t); window.removeEventListener('kk-cloud-books', refresh); };
  }, [book, meta?.id]);

  // a cloud company: hear about saves from other devices while it's open
  useEffect(() => {
    const id = meta?.id;
    if (!id || !cloud.isCloudId(id)) return undefined;
    cloud.watch(id, (kind, by) => {
      if (kind === 'books') reloadBooks(by).catch((e) => setError(`Couldn’t load the other device’s save: ${e.message}`));
      else window.dispatchEvent(new CustomEvent('kk-cloud-remote', { detail: { kind, company: id, by } }));
    });
    return () => cloud.stopWatching();
  }, [meta?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** after a refused save, drop this device's change and load the latest */
  const takeTheirs = useCallback(async () => {
    const c = cloud.takeTheirs();
    if (!c) return;
    if (c.kind === 'books') await reloadBooks(c.by);
    else window.dispatchEvent(new CustomEvent('kk-cloud-remote', { detail: { kind: 'og', company: c.company, by: c.by } }));
  }, [reloadBooks]);

  /** startScreen 'company' = Tally's Alter Company: open straight on the company details */
  const openCompany = useCallback(async (id, name = '', startScreen = 'home') => {
    const bytes = await storage.loadCompany(id);
    if (!bytes) throw new Error(cloud.isCloudId(id) ? 'This company has no books yet. Create it again from this device.' : 'Company file not found.');
    if (isVault(bytes)) { setPendingLogin({ id, name, bytes, startScreen }); return; } // needs a login first
    const b = Book.open(SQL, bytes);
    const m = metaOf(b, id);
    adopt(b, m, null, startScreen);
    await storage.saveCompany(m, bytes); // bumps "last opened"
  }, [SQL, adopt]);

  /** Log in to a locked company. The password itself is what decrypts the file. */
  const login = useCallback(async (username, password) => {
    const p = pendingLogin;
    let opened;
    try {
      opened = await Vault.unlock(p.bytes, userKeyId(username), password);
    } catch (e) {
      throw new Error(e instanceof VaultError && e.message === 'wrong' ? 'Wrong username or password.' : e.message);
    }
    const b = Book.open(SQL, opened.plain);
    b.signIn(username);
    const m = metaOf(b, p.id, true);
    adopt(b, m, opened.vault, p.startScreen || 'home');
    await storage.saveCompany(m, p.bytes);
  }, [SQL, adopt, pendingLogin]);

  /** Forgot password: the recovery key opens the file and sets a new password for an owner. */
  const recover = useCallback(async (recoveryKey, ownerName, newPassword) => {
    checkPassword(newPassword);
    const p = pendingLogin;
    let opened;
    try {
      opened = await Vault.unlock(p.bytes, RECOVERY_ID, recoveryKey);
    } catch (e) {
      throw new Error(e instanceof VaultError && e.message === 'wrong' ? 'That recovery key is not right.' : e.message);
    }
    const b = Book.open(SQL, opened.plain);
    const u = b.userByName(ownerName);
    if (!u || u.role !== 'owner' || !u.active) throw new Error('Enter the username of an owner.');
    await opened.vault.addKey(userKeyId(u.username), newPassword);
    b.signIn(u.username);
    b.noteAudit('update', 'password', { username: u.username, via: 'recovery key' });
    const m = metaOf(b, p.id, true);
    adopt(b, m, opened.vault);
    await flushNow(b, m, opened.vault);
  }, [SQL, adopt, pendingLogin]); // eslint-disable-line react-hooks/exhaustive-deps

  const createCompany = useCallback(async (form) => {
    const b = Book.create(SQL, form);
    const m = metaOf(b, await storage.newCompanyId(form.name));
    await storage.saveCompany(m, b.export());
    adopt(b, m);
  }, [SQL, adopt]);

  const createDemo = useCallback(async () => {
    const b = createDemoBook(SQL);
    const m = metaOf(b, await storage.newCompanyId(b.company().name));
    try { localStorage.setItem(`kk.og.demo:${m.id}`, '1'); } catch { /* the business screens then start blank */ }
    await storage.saveCompany(m, b.export());
    adopt(b, m);
  }, [SQL, adopt]);

  const importCompany = useCallback(async () => {
    const picked = await storage.pickBackup();
    if (!picked) return false;
    // a full backup: the books file plus the cloud data (or this device's business screens)
    const full = unpackFull(picked);
    const bytes = full ? full.books : picked;
    let id = null;
    if (full?.cloud) {
      if (!(await storage.cloudOn())) throw new BookError('This full backup holds cloud data (sales, purchases, collections…). Sign in to Karobar cloud first, then restore it, so everything comes back.');
      id = await cloud.importCloud(freshIds(full.cloud).dump); // a new company, you its owner; fresh ids so it can sit next to the original
    }
    if (isVault(bytes)) {
      id = id || storage.newId();
      await storage.saveCompany({ id, name: 'Restored company (locked)', lastEntry: null, secured: true }, bytes);
      setPendingLogin({ id, name: 'Restored company', bytes });
      return true;
    }
    const b = Book.open(SQL, bytes);
    id = id || await storage.newCompanyId(b.company().name);
    if (full?.og && !full.cloud) { try { localStorage.setItem(`kk.og:${id}`, typeof full.og === 'string' ? full.og : JSON.stringify(full.og)); } catch { /* too big for this browser */ } }
    const m = metaOf(b, id);
    await storage.saveCompany(m, bytes);
    adopt(b, m);
    return true;
  }, [SQL, adopt]);

  const closeCompany = useCallback(async () => {
    await flush();
    const m = metaRef.current;
    if (m && cloud.isCloudId(m.id)) { await cloud.flushNow(m.id); cloud.stopWatching(); }
    bookRef.current?.close();
    vaultRef.current = null;
    setBook(null);
    setMeta(null);
    setPendingLogin(null);
  }, [flush]);

  /** Save, close, and ask for a password again (manual lock or idle timeout). */
  const lock = useCallback(async () => {
    const m = metaRef.current;
    if (!m || !vaultRef.current) return;
    await flush();
    const bytes = await storage.loadCompany(m.id);
    bookRef.current?.close();
    vaultRef.current = null;
    setBook(null);
    setMeta(null);
    setPendingLogin({ id: m.id, name: m.name, bytes });
  }, [flush]);

  // auto-lock after the owner's chosen idle minutes (0 = never)
  useEffect(() => {
    if (!book || !vaultRef.current) return;
    const mins = Number(book.getMeta('lock_minutes', '10'));
    if (!mins) return;
    let t;
    const reset = () => { clearTimeout(t); t = setTimeout(lock, mins * 60000); };
    const events = ['keydown', 'mousedown', 'wheel', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, reset, true));
    reset();
    return () => { clearTimeout(t); events.forEach((e) => window.removeEventListener(e, reset, true)); };
  }, [book, version, lock]);

  /** Delete the open company (owners only when security is on). The screen asks "Are you sure?" first. */
  const deleteCompany = useCallback(async (typed, opts) => {
    const b = bookRef.current, m = metaRef.current;
    if (!b || !m) return;
    if (vaultRef.current) b.require('users.manage');
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    await storage.removeCompany(m.id, typed, opts);
    b.close();
    vaultRef.current = null;
    setBook(null);
    setMeta(null);
    setPendingLogin(null);
    return m.name;
  }, []);

  // ---------- security management (Company screen) ----------
  async function flushNow(b = bookRef.current, m = metaRef.current, v = vaultRef.current) {
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const plain = b.export();
    await storage.saveCompany(metaOf(b, m.id, !!v), v ? await v.seal(plain) : plain);
  }

  const security = useMemo(() => ({
    /** -> recovery key, shown to the owner once */
    async enable(ownerName, password) {
      checkPassword(password);
      const b = bookRef.current;
      b.require('users.manage');
      const name = Book.checkUsername(ownerName);
      const v = Vault.create();
      await v.addKey(userKeyId(name), password);
      const rk = newRecoveryKey();
      await v.addKey(RECOVERY_ID, rk);
      b.enableSecurity(name);
      vaultRef.current = v;
      await flushNow();
      return rk;
    },
    async disable() {
      bookRef.current.disableSecurity();
      vaultRef.current = null;
      await flushNow();
    },
    async addUser(username, role, password) {
      checkPassword(password);
      const name = bookRef.current.addUser(username, role);
      await vaultRef.current.addKey(userKeyId(name), password);
      await flushNow();
    },
    async resetPassword(username, password) {
      checkPassword(password);
      const b = bookRef.current;
      b.require('users.manage');
      const u = b.userByName(username);
      if (!u || !u.active) throw new BookError('No such user.');
      await vaultRef.current.addKey(userKeyId(u.username), password);
      b.noteAudit('update', 'password', { username: u.username, by: b.user.username });
      await flushNow();
    },
    async changeOwnPassword(current, next) {
      checkPassword(next);
      const b = bookRef.current;
      const id = userKeyId(b.user.username);
      if (!(await vaultRef.current.checkKey(id, current))) throw new BookError('Current password is wrong.');
      await vaultRef.current.addKey(id, next);
      b.noteAudit('update', 'password', { username: b.user.username });
      await flushNow();
    },
    async newRecoveryKey() {
      bookRef.current.require('users.manage');
      const rk = newRecoveryKey();
      await vaultRef.current.addKey(RECOVERY_ID, rk); // the old key stops working
      bookRef.current.noteAudit('update', 'recovery key', { replaced: true });
      await flushNow();
      return rk;
    },
    async switchOff(username) {
      const b = bookRef.current;
      b.deactivateUser(username);
      vaultRef.current.removeKey(userKeyId(username));
      await flushNow();
    },
    async setRole(username, role) {
      bookRef.current.setUserRole(username, role);
      await flushNow();
    },
    setLockMinutes(m) {
      bookRef.current.require('users.manage');
      bookRef.current.setMeta('lock_minutes', m);
    },
    /** what a backup file should contain: encrypted if security is on */
    async backupBytes() {
      const b = bookRef.current;
      b.require('backup');
      const plain = b.export();
      return vaultRef.current ? vaultRef.current.seal(plain) : plain;
    },
    /** one file with everything: the books and the cloud rows (or, on this device only, the business screens' data) */
    async fullBackupBytes() {
      const b = bookRef.current, m = metaRef.current;
      b.require('backup');
      const plain = b.export();
      const books = vaultRef.current ? vaultRef.current.seal(plain) : plain;
      const onCloud = m && cloud.isCloudId(m.id);
      const cloudDump = onCloud ? await cloud.exportCloud(m.id) : null;
      let og = null;
      if (!onCloud) { try { og = localStorage.getItem(`kk.og:${m.id}`); } catch { /* none */ } }
      return packFull({ name: b.company().name, books, cloud: cloudDump, og });
    },
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Current Period / Current Date ----------
  const setPeriod = useCallback((p) => { setPeriodState(p); setPeriodAuto(false); }, []);
  const setWorkDate = useCallback((d) => { setWorkDateState(d); setDateAuto(d === todayIso()); }, []);
  const autoPeriod = useCallback(() => { setPeriodState(defaultPeriod(bookRef.current)); setPeriodAuto(true); }, []);
  const autoDate = useCallback(() => { setWorkDateState(todayIso()); setDateAuto(true); }, []);
  // keep automatic values on today: past midnight, and into a new fiscal year after Ashadh
  useEffect(() => {
    if (!book) return;
    const tick = () => {
      const today = todayIso();
      if (dateAuto) setWorkDateState((d) => (d === today ? d : today));
      if (periodAuto) {
        const p = defaultPeriod(bookRef.current);
        setPeriodState((cur) => (cur.from === p.from && cur.to === p.to ? cur : p));
      }
    };
    tick();
    const t = setInterval(tick, 60000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(t); window.removeEventListener('focus', tick); document.removeEventListener('visibilitychange', tick); };
  }, [book, dateAuto, periodAuto]);

  const nav = useMemo(() => ({
    go: (screen, params = {}) => setStack((s) => [...s, { screen, params }]),
    replace: (screen, params = {}) => setStack((s) => [...s.slice(0, -1), { screen, params }]),
    home: () => setStack([{ screen: 'home' }]),
    back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
  }), []);

  const value = {
    SQL, book, meta, version, period, setPeriod, workDate, setWorkDate, periodAuto, dateAuto, autoPeriod, autoDate, stack, current: stack[stack.length - 1], nav,
    toast, showToast, error, setError, confirm, ask, setAsk, mastersMode, setMastersMode,
    openCompany, createCompany, createDemo, importCompany, closeCompany, flush, reloadBooks, takeTheirs,
    pendingLogin, setPendingLogin, login, recover, lock, security, secured: !!vaultRef.current, deleteCompany,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
