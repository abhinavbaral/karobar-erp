// Karobar cloud (Phase 1): each company's books file and business-screens data live in Supabase,
// so the same company opens on any device after signing in.
//
//   books  the accounting file, uploaded whole to the private "books" bucket, then committed with a version check
//   og     the business screens' state, saved as JSON with a version check
//
// A save says which version it started from. If another device saved since, the save is refused and the
// person chooses: load theirs, or keep mine. Other devices hear about every save through realtime and,
// when they have nothing unsaved, load it by themselves.
import { createClient } from '@supabase/supabase-js';

export const CLOUD_URL = 'https://ppzmnugsqxuruaihmyxk.supabase.co';
// the publishable key is meant to be in the app: row-level security decides what each person can see
export const CLOUD_KEY = 'sb_publishable_gX7uIic2IgbECETI9x8Xpg_jmREDzNn';

const flag = () => { try { return localStorage.getItem('kk.cloud') === '1'; } catch { return false; } };
const host = typeof location !== 'undefined' ? location.hostname : '';
/** Cloud mode: the company website, ?cloud in the address, or after "Sign in to Karobar cloud" on this device */
export const CLOUD = import.meta.env.VITE_CLOUD === 'true' || /(^|\.)easterngroupholdings\.com$/.test(host)
  || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('cloud')) || flag();
export function useCloudOnThisDevice(on) {
  try { if (on) localStorage.setItem('kk.cloud', '1'); else localStorage.removeItem('kk.cloud'); } catch { /* ignore */ }
  location.href = location.pathname + (on ? '?cloud' : '');
}

let client = null;
export function sb() {
  if (!client) client = createClient(CLOUD_URL, CLOUD_KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'kk.auth' } });
  return client;
}

export const isCloudId = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));
const friendly = (e) => {
  const m = e?.message || String(e);
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'No internet connection.';
  if (/Invalid login credentials/i.test(m)) return 'Wrong email or password.';
  if (/Email not confirmed/i.test(m)) return 'Confirm your email first: open the link Supabase sent you.';
  return m;
};
const must = ({ data, error }) => { if (error) throw new Error(friendly(error)); return data; };

// ---------- sign in ----------
// staff logins made by an owner are usernames with the company's code (shiva.ead), stored as <username>@staff.easterngroupholdings.com (no mail goes there)
export const STAFF_DOMAIN = 'staff.easterngroupholdings.com';
export const loginEmail = (login) => { const l = String(login || '').trim().toLowerCase(); return l.includes('@') ? l : `${l}@${STAFF_DOMAIN}`; };
export const loginName = (email) => String(email || '').replace(`@${STAFF_DOMAIN}`, '');
export async function session() { return (await sb().auth.getSession()).data.session; }
export async function signIn(login, password) {
  try { return must(await sb().auth.signInWithPassword({ email: loginEmail(login), password })).session; } catch (e) {
    throw new Error(e.message === 'Wrong email or password.' ? 'Wrong username or password.' : e.message);
  }
}
export async function changeMyPassword(password) {
  if (String(password).length < 8) throw new Error('Use at least 8 characters for the password.');
  must(await sb().auth.updateUser({ password }));
}
export async function signUp(email, password) {
  const d = must(await sb().auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: location.origin + location.pathname } }));
  return { session: d.session, needsConfirm: !d.session };
}
/**
 * Owner only: delete a cloud company (typed = its exact name). By default it waits 30 days in "Deleted companies"
 * and can be restored; forever removes it now; dropAccount also removes the owner's own login (no other company).
 */
export async function deleteCloudCompany(cid, typed, { forever = false, dropAccount = false } = {}) {
  return must(await sb().rpc('delete_company', { c: cid, typed, forever, drop_account: dropAccount }));
}
export async function deletedCompanies() { return must(await sb().rpc('deleted_companies', {})) || []; }
export async function restoreCompany(cid) { return must(await sb().rpc('restore_company', { c: cid })); }
/** every row of the company (full backup) */
export async function exportCloud(cid) { return must(await sb().rpc('export_company', { c: cid })); }
/** a new company from a full backup's cloud part (ids already swapped); returns its id */
export async function importCloud(dump) { return must(await sb().rpc('import_company', { dump })); }
export async function signOut() { stopWatching(); await sb().auth.signOut(); }
export const onAuth = (fn) => sb().auth.onAuthStateChange((_e, s) => fn(s)).data.subscription;

// ---------- status other parts of the app can show ----------
const listeners = new Set();
let status = { state: 'idle', at: null, conflict: null, company: null };
export const getStatus = () => status;
export function onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function setStatus(patch) { status = { ...status, ...patch }; listeners.forEach((f) => f(status)); }

// per company: the version this device has, and what's waiting to go up
const st = new Map();
const S = (cid) => { if (!st.has(cid)) st.set(cid, { books: 0, og: 0, booksPending: null, ogPending: null, booksBusy: false, ogBusy: false, lastOg: null, timer: null, ogTimer: null }); return st.get(cid); };

// ---------- companies ----------
export async function listCompanies() {
  const me = (await session())?.user?.id;
  const rows = must(await sb().from('companies').select('id, name, company_data(books_version, updated_at, updated_by_email), company_members(user_id, role)').order('name'));
  return rows.map((c) => {
    const d = Array.isArray(c.company_data) ? c.company_data[0] : c.company_data;
    return { id: c.id, name: c.name, cloud: true, role: c.company_members?.find((m) => m.user_id === me)?.role || '',
      openedAt: d?.updated_at, savedBy: d?.updated_by_email, empty: !d?.books_version, lastEntry: null };
  });
}
export async function myRole(cid) { return must(await sb().rpc('my_role', { c: cid })); }
export async function createCompany(name) { return must(await sb().rpc('create_company', { company_name: name })); }
export async function members(cid) { return must(await sb().rpc('list_members', { c: cid })); }
export async function addMember(cid, email, role) { must(await sb().rpc('add_member', { c: cid, member_email: email, member_role: role })); }
export async function linkSalesman(cid, name, email, phone) { return must(await sb().rpc('link_salesman', { c: cid, sname: name, login_email: email, phone })); }
export async function removeMember(cid, uid) { must(await sb().rpc('remove_member', { c: cid, member: uid })); }
// owner-made logins go through the "staff" edge function (it holds the service key, the app never does)
async function staffCall(body) {
  const { data, error } = await sb().functions.invoke('staff', { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep the generic message */ }
    throw new Error(friendly({ message: msg }));
  }
  if (data?.error) throw new Error(data.error);
  return data;
}
export const createStaff = (cid, login, password, role) => staffCall({ action: 'create', company: cid, login, password, role });
export const setStaffPassword = (cid, userId, password) => staffCall({ action: 'password', company: cid, user_id: userId, password });
/** the company's code (staff usernames end with it: shiva.ead); null before migration 0034 is in */
export async function companyCode(cid) { const { data, error } = await sb().from('companies').select('code').eq('id', cid).maybeSingle(); return error ? null : data?.code || null; }
/** a new code: the company's staff logins are renamed with it. -> { code, renamed: ['shiva → shiva.ead'], kept } */
export const setCompanyCode = (cid, code) => staffCall({ action: 'code', company: cid, code });

// ---------- books file ----------
/** -> Uint8Array, or null when the company has never been saved */
export async function loadBooks(cid) {
  const d = must(await sb().from('company_data').select('books_version, books_path').eq('company_id', cid).single());
  const s = S(cid);
  if (!d.books_path) { s.books = d.books_version; return null; }
  const blob = must(await sb().storage.from('books').download(d.books_path));
  s.books = d.books_version;
  s.booksPending = null;
  return new Uint8Array(await blob.arrayBuffer());
}

/** called on every local save: the upload waits for a quiet moment */
export function queueBooks(cid, bytes) {
  const s = S(cid);
  s.booksPending = bytes;
  setStatus({ state: 'pending', company: cid });
  clearTimeout(s.timer);
  s.timer = setTimeout(() => pushBooks(cid), 1500);
}

async function pushBooks(cid) {
  const s = S(cid);
  if (s.booksBusy || !s.booksPending || status.conflict) return;
  s.booksBusy = true;
  const bytes = s.booksPending;
  s.booksPending = null;
  const path = `${cid}/books-v${s.books + 1}-${Math.random().toString(36).slice(2, 8)}.kkdb`;
  setStatus({ state: 'saving', company: cid });
  try {
    must(await sb().storage.from('books').upload(path, new Blob([bytes], { type: 'application/octet-stream' }), { upsert: false, contentType: 'application/octet-stream' }));
    const r = must(await sb().rpc('commit_books', { c: cid, expected: s.books, file_path: path, file_size: bytes.length }));
    if (r.ok) {
      s.books = r.version;
      if (r.drop_path) sb().storage.from('books').remove([r.drop_path]).catch(() => {});
      setStatus({ state: s.booksPending || s.ogPending ? 'pending' : 'saved', at: new Date() });
    } else {
      sb().storage.from('books').remove([path]).catch(() => {});
      s.booksPending = s.booksPending || bytes;
      setStatus({ state: 'conflict', conflict: { kind: 'books', version: r.version, by: r.by, at: r.at, company: cid } });
    }
  } catch (e) {
    s.booksPending = s.booksPending || bytes;
    setStatus({ state: 'offline', error: friendly(e) });
    retrySoon(cid);
  } finally {
    s.booksBusy = false;
  }
  checkNotice();
  if (s.booksPending && !status.conflict && status.state !== 'offline') pushBooks(cid);
}

// ---------- business screens ----------
export async function loadOg(cid) {
  const d = must(await sb().from('company_data').select('og_version').eq('company_id', cid).single());
  const row = must(await sb().from('company_og').select('data').eq('company_id', cid).maybeSingle());
  const s = S(cid);
  s.og = d.og_version;
  s.ogPending = null;
  s.lastOg = row ? JSON.stringify(row.data) : null;
  return row?.data || null;
}

/** the store now holds exactly what's in the cloud (just loaded): remember it so it isn't sent back */
export function markOgSynced(cid, state) { const s = S(cid); s.lastOg = JSON.stringify(state); s.ogPending = null; }

export function queueOg(cid, state) {
  const s = S(cid);
  s.ogPending = state;
  clearTimeout(s.ogTimer);
  s.ogTimer = setTimeout(() => pushOg(cid), 1500);
}

async function pushOg(cid) {
  const s = S(cid);
  if (s.ogBusy || !s.ogPending || status.conflict) return;
  const data = s.ogPending;
  const json = JSON.stringify(data);
  if (json === s.lastOg) { s.ogPending = null; return; } // nothing changed (e.g. just loaded from another device)
  s.ogBusy = true;
  s.ogPending = null;
  setStatus({ state: 'saving', company: cid });
  try {
    const r = must(await sb().rpc('save_og', { c: cid, expected: s.og, data }));
    if (r.ok) {
      s.og = r.version;
      s.lastOg = json;
      setStatus({ state: s.booksPending || s.ogPending ? 'pending' : 'saved', at: new Date() });
    } else {
      s.ogPending = s.ogPending || data;
      setStatus({ state: 'conflict', conflict: { kind: 'og', version: r.version, by: r.by, at: r.at, company: cid } });
    }
  } catch (e) {
    s.ogPending = s.ogPending || data;
    setStatus({ state: 'offline', error: friendly(e) });
    retrySoon(cid);
  } finally {
    s.ogBusy = false;
  }
  checkNotice();
  if (s.ogPending && !status.conflict && status.state !== 'offline') pushOg(cid);
}

// ---------- offline: try again when the connection comes back ----------
let retryTimer = null;
function retrySoon(cid) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => flushNow(cid), 15000);
}
if (typeof window !== 'undefined') window.addEventListener('online', () => { if (status.company) flushNow(status.company); });
export async function flushNow(cid) {
  const s = S(cid);
  clearTimeout(s.timer); clearTimeout(s.ogTimer);
  setStatus({ state: 'pending', error: null });
  await pushBooks(cid);
  await pushOg(cid);
}
export const hasUnsaved = (cid) => { const s = st.get(cid); return !!(s && (s.booksPending || s.ogPending || s.booksBusy || s.ogBusy)); };

// ---------- after a refused save ----------
/** keep what's on this device: save it over the other device's version */
export async function keepMine() {
  const c = status.conflict;
  if (!c) return;
  const s = S(c.company);
  if (c.kind === 'books') s.books = c.version; else s.og = c.version;
  setStatus({ state: 'pending', conflict: null });
  await flushNow(c.company);
}
/** drop this device's unsaved change; the caller then loads the latest */
export function takeTheirs() {
  const c = status.conflict;
  if (!c) return null;
  const s = S(c.company);
  if (c.kind === 'books') s.booksPending = null; else s.ogPending = null;
  setStatus({ state: 'saved', conflict: null });
  return c;
}

// ---------- hear about saves from other devices ----------
let channel = null, notice = null, onRemoteCb = null, watched = null;
/** onRemote(kind) is called when another device saved and this one has nothing waiting to go up */
export function watch(cid, onRemote) {
  stopWatching();
  watched = cid; onRemoteCb = onRemote; notice = null;
  setStatus({ company: cid, state: 'saved', at: new Date(), conflict: null });
  channel = sb().channel(`company-${cid}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'company_data', filter: `company_id=eq.${cid}` }, (p) => {
      notice = p.new || {};
      checkNotice();
    })
    .subscribe();
}
// a save of this device's own can be announced before its reply arrives: decide only once nothing is in flight
function checkNotice() {
  const cid = watched, n = notice;
  if (!cid || !n) return;
  const s = S(cid);
  if (s.booksBusy || s.ogBusy) return; // asked again when the save finishes
  notice = null;
  for (const kind of ['books', 'og']) {
    const theirs = n[`${kind}_version`];
    if (!(theirs > s[kind])) continue;
    const waiting = kind === 'books' ? s.booksPending : s.ogPending;
    if (waiting) setStatus({ state: 'conflict', conflict: { kind, version: theirs, by: n.updated_by_email, at: n.updated_at, company: cid } });
    else { s[kind] = theirs; onRemoteCb?.(kind, n.updated_by_email); }
  }
}
export function stopWatching() {
  if (channel) { sb().removeChannel(channel); channel = null; }
  watched = null; notice = null; onRemoteCb = null;
}

// ---------- vouchers changed on the confirm box before they post ----------
// The confirm box puts the changed vouchers here just before it runs the step; the step's posting call takes them
// (post_with in the database) and they're cleared when the step ends. vouchers: [{ base, date, narration,
// lines: [{ name, bank, amount (paisa, Dr + / Cr −) }] }]
const POSTS = { saveDoc: 'sales_save', approve: 'sales_approve', invoiceChallan: 'sales_invoice_challan', salesReturn: 'sales_return_goods', postEntry: 'import_save', postReturn: 'import_save' };
let edits = null; // { action, vouchers }
export function setVoucherEdits(action, vouchers) { edits = vouchers && vouchers.length ? { action, vouchers } : null; }
export function clearVoucherEdits() { edits = null; }
/** a posting call, with the waiting changes when this is the step they were made for. pick: which of them this call posts */
export async function postRpc(fn, args, pick) {
  if (edits && POSTS[edits.action] === fn) {
    const vouchers = pick ? edits.vouchers.filter(pick) : edits.vouchers;
    if (vouchers.length) {
      if (!pick) edits = null; else edits = { ...edits, vouchers: edits.vouchers.filter((v) => !vouchers.includes(v)) };
      return must(await sb().rpc('post_with', { fn, args, vouchers }));
    }
  }
  return must(await sb().rpc(fn, args));
}
