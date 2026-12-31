import { ThemeToggle } from '../og/components/Appearance.jsx';
import { Logo } from '../components/Logo.jsx';
import { toBSDay } from '../lib/nepdate.js';
import { useEffect, useState } from 'react';
import { useApp, IS_DEMO } from '../state/app.jsx';
import { DateInput, Kbd, useRowNav } from '../components/ui.jsx';
import { enterToNext, useHotkeys } from '../components/keys.js';
import { listCompanies, isDesktop } from '../lib/storage.js';
import { fyOf, fyRange, todayIso, toBSLong } from '../lib/nepdate.js';
import { cleanCompany } from '../db/book.js';
import { COUNTRY } from '../db/schema.js';
import * as cloud from '../sync/cloud.js';
import { CloudLogin, PeopleModal, useCloudSession } from '../sync/CloudUI.jsx';

let demoOpened = false;
const localIso = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** "Select company" — the first screen, like Tally's company list. */
export default function Companies() {
  const { SQL, openCompany, createCompany, createDemo, importCompany, error, setError, pendingLogin } = useApp();
  const [list, setList] = useState(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState(null);
  const signedIn = useCloudSession(); // undefined while checking; null = not signed in (or not cloud)

  useEffect(() => {
    if (cloud.CLOUD && !signedIn) return;
    listCompanies().then(setList).catch((e) => setError(e.message));
  }, [setError, signedIn]);

  // web demo: open (or make) the sample company straight away, but only on first load,
  // so "Switch company" stays on this list instead of reopening the same company
  useEffect(() => {
    if (!IS_DEMO || !SQL || !list || demoOpened) return;
    demoOpened = true;
    if (list.length) openCompany(list[0].id).catch((e) => setError(e.message));
    else createDemo().catch((e) => setError(e.message));
  }, [SQL, list]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (fn) => async () => {
    setBusy(true);
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const [row, setRow] = useRowNav(list?.length || 0, (i) => run(() => openCompany(list[i].id, list[i].name))(), [list]);
  useHotkeys({ 'Alt+c': () => setCreating(true) }, { enabled: !creating });

  if (cloud.CLOUD && signedIn === null) return <CloudLogin />;
  if (!SQL || !list) return <div className="center muted">Loading…</div>;
  if (pendingLogin) return <Login />;

  return (
    <div className="companies">
      <div className="brand-big">
        <Logo variant="tile" size={64} />
        <div>
          <h1>Karobar Khata</h1>
          <p className="muted">Accounts for Nepali businesses. Double-entry, VAT, Bikram Sambat.</p>
        </div>
        <span style={{ marginLeft: 'auto' }}><ThemeToggle /></span>
      </div>

      {error && <div className="error" role="alert">{error} <button className="link" onClick={() => setError(null)}>dismiss</button></div>}

      {creating ? (
        <CreateCompany onCancel={() => setCreating(false)} onCreate={(f) => run(() => createCompany(f))()} busy={busy} />
      ) : (
        <div className="card">
          <div className="screen-head">
            <h2>Select company</h2>
            <div className="actions">
              <button className="ghost" onClick={run(importCompany)} disabled={busy}>Restore backup</button>
              {(!cloud.CLOUD || !list.length || list.some((c) => c.role === 'owner')) && <button className="primary" onClick={() => setCreating(true)}>Create company <Kbd>Alt+C</Kbd></button>}
            </div>
          </div>
          {list.length === 0 ? (
            <div className="empty">
              <p>No companies yet.</p>
              <button className="link" onClick={run(createDemo)} disabled={busy}>Try with a sample company</button>
            </div>
          ) : (
            <table className="grid">
              <tbody>
                {list.map((c, i) => (
                  <tr key={c.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={run(() => openCompany(c.id, c.name))}>
                    <td><strong>{c.name}</strong>{c.secured && <span className="badge">locked · password</span>}{c.cloud && <span className="badge">☁ {c.role}</span>}</td>
                    <td className="small">{c.lastEntry ? <>Last entry <strong>{toBSLong(c.lastEntry)}</strong></> : <span className="muted">No vouchers yet</span>}</td>
                    <td className="muted small">opened {c.openedAt ? toBSDay(localIso(c.openedAt)) : '—'}</td>
                    <td className="num nowrap">
                      <button className="link" onClick={run(() => openCompany(c.id, c.name, 'company'))}>Alter</button>
                      {' · '}
                      <button className="link" onClick={run(() => openCompany(c.id, c.name))}>Open</button>
                      {' · '}<button className="link" onClick={() => setPeople(c)}>People</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {cloud.CLOUD ? (
            <p className="muted small">
              Karobar cloud: signed in as <b>{cloud.loginName(signedIn?.user?.email)}</b>. Companies here open on any device you sign in on; a backup is kept for every day you save.
              {' '}<button className="link" onClick={() => cloud.signOut().then(() => setList(null))}>Sign out</button>
            </p>
          ) : (
            <p className="muted small">
              {isDesktop ? 'Company files are saved on this computer. Use Company → Download backup regularly.' : 'Web version: data is kept in this browser only.'}
              {' '}<button className="link" onClick={() => cloud.useCloudOnThisDevice(true)}>Sign in to Karobar cloud</button> to use companies on several devices.
            </p>
          )}
          {people && <PeopleModal company={people} onClose={() => setPeople(null)} />}
        </div>
      )}
    </div>
  );
}

function CreateCompany({ onCancel, onCreate, busy }) {
  const fyStart = fyRange(fyOf(todayIso())).from;
  const [f, setF] = useState({ name: '', address: '', postalCode: '', pan: '', phone: '', email: '', vatRegistered: true, vatRate: 13, booksFrom: fyStart });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const submit = () => {
    try {
      const c = cleanCompany(f); // same checks the database uses, shown here before anything is made
      onCreate({ ...f, ...c, postalCode: c.postal_code, vatRate: Number(f.vatRate) || 13 });
    } catch (e) {
      setErr(e.message);
    }
  };
  useHotkeys({ Escape: onCancel, 'Ctrl+s': submit, 'Ctrl+a': submit });
  return (
    <div className="card form" data-nav onKeyDown={enterToNext}>
      <h2>Create company</h2>
      <CountryField />
      <label>Company name<input autoFocus value={f.name} onChange={set('name')} /></label>
      <div className="row-addr">
        <label>Address<input value={f.address} onChange={set('address')} placeholder="Tole, municipality, district" /></label>
        <label>Postal code<input className="num-left" inputMode="numeric" maxLength={5} value={f.postalCode} onChange={set('postalCode')} /></label>
      </div>
      <div className="row2">
        <label>PAN / VAT no.<input inputMode="numeric" maxLength={9} value={f.pan} onChange={set('pan')} placeholder="9 digits" /></label>
        <label>Phone<input type="tel" value={f.phone} onChange={set('phone')} /></label>
      </div>
      <label>Email<input type="email" value={f.email} onChange={set('email')} placeholder="accounts@yourcompany.com.np" /></label>
      <div className="row2">
        <label>Books begin from (BS)
          <DateInput value={f.booksFrom} onChange={(v) => setF({ ...f, booksFrom: v })} />
        </label>
        <label className="check"><input type="checkbox" checked={f.vatRegistered} onChange={set('vatRegistered')} /> VAT registered ({f.vatRate}%)</label>
      </div>
      <p className="muted small">Fiscal year runs Shrawan to Ashadh. Default start: {toBSLong(fyStart)}. Opening balances go on each ledger.</p>
      {err && <div className="error">{err}</div>}
      <div className="actions">
        <button className="ghost" onClick={onCancel}>Cancel <Kbd>Esc</Kbd></button>
        <button className="primary" onClick={submit} disabled={busy} data-focus>Create <Kbd>Ctrl+S</Kbd></button>
      </div>
    </div>
  );
}

/** Country is fixed to Nepal in this build: shown, never editable, skipped by Enter/Tab. */
export function CountryField() {
  return (
    <label>Country
      <div className="locked" aria-readonly="true">
        <span>{COUNTRY}</span>
        <span className="muted small">Nepal build · fixed</span>
      </div>
    </label>
  );
}

/** Login to an encrypted company. The password is what decrypts the file, so nothing opens without it. */
function Login() {
  const { pendingLogin, setPendingLogin, login, recover } = useApp();
  const [mode, setMode] = useState('login'); // login | recover
  const [f, setF] = useState({ username: '', password: '', key: '', owner: '', p1: '', p2: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const [, tick] = useState(0);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const waiting = Math.max(0, Math.ceil((waitUntil - Date.now()) / 1000));
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [waiting]);

  const go = async () => {
    if (busy || waiting) return;
    setErr('');
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(f.username.trim(), f.password);
      } else {
        if (f.p1 !== f.p2) throw new Error('The two new passwords are different.');
        await recover(f.key, f.owner.trim(), f.p1);
      }
    } catch (e) {
      const n = fails + 1;
      setFails(n);
      // slow down guessing: after 5 wrong tries, wait 30 seconds each time
      if (n >= 5) setWaitUntil(Date.now() + 30000);
      setErr(e.message);
      setF((x) => ({ ...x, password: '' }));
    } finally {
      setBusy(false);
    }
  };
  useHotkeys({ Escape: () => setPendingLogin(null) });

  return (
    <div className="card form login" data-nav onKeyDown={(e) => {
      // Enter moves through the fields; on the last one it logs in
      if (e.key === 'Enter' && e.target.matches('input')) {
        const inputs = [...e.currentTarget.querySelectorAll('input')];
        if (inputs.indexOf(e.target) === inputs.length - 1) { e.preventDefault(); go(); return; }
      }
      enterToNext(e);
    }}>
      <div>
        <h2>{pendingLogin.name || 'Company'}</h2>
        <p className="muted small">This company is protected. {mode === 'login' ? 'Log in to open it.' : 'Use the recovery key to set a new owner password.'}</p>
      </div>
      {mode === 'login' ? (
        <>
          <label>Username<input autoFocus autoComplete="username" value={f.username} onChange={set('username')} /></label>
          <label>Password<input type="password" autoComplete="current-password" value={f.password} onChange={set('password')} /></label>
        </>
      ) : (
        <>
          <label>Recovery key<input autoFocus value={f.key} onChange={set('key')} placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" className="mono" /></label>
          <label>Owner username<input value={f.owner} onChange={set('owner')} /></label>
          <div className="row2">
            <label>New password<input type="password" autoComplete="new-password" value={f.p1} onChange={set('p1')} /></label>
            <label>Repeat new password<input type="password" autoComplete="new-password" value={f.p2} onChange={set('p2')} /></label>
          </div>
        </>
      )}
      {err && <div className="error" role="alert">{err}</div>}
      {waiting > 0 && <div className="warn-box">Too many wrong tries. Wait {waiting} seconds.</div>}
      <div className="actions">
        <button className="link small" onClick={() => { setMode(mode === 'login' ? 'recover' : 'login'); setErr(''); }}>
          {mode === 'login' ? 'Forgot password? Use recovery key' : 'Back to login'}
        </button>
        <span className="grow" />
        <button className="ghost" onClick={() => setPendingLogin(null)}>Other company <Kbd>Esc</Kbd></button>
        <button className="primary" onClick={go} disabled={busy || waiting > 0}>{busy ? 'Opening…' : mode === 'login' ? 'Log in' : 'Reset and open'}</button>
      </div>
    </div>
  );
}
