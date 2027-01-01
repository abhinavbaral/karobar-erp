import { createPortal } from 'react-dom';
// Karobar cloud screens: sign in, the sync chip in the top bar, the "someone else saved" choice, and People.
import { useEffect, useState } from 'react';
import { ThemeToggle } from '../og/components/Appearance.jsx';
import { useApp } from '../state/app.jsx';
import { Modal } from '../components/ui.jsx';
import { Logo } from '../components/Logo.jsx';
import * as cloud from './cloud.js';
import { useStore } from '@shared/store/store.jsx';
import { itemSyncStatus, onItemSync } from './items.js';
import { ledgerSyncStatus, onLedgerSync } from './ledgers.js';

export function useCloudSession() {
  const [s, setS] = useState(undefined); // undefined = still checking
  useEffect(() => {
    if (!cloud.CLOUD) { setS(null); return undefined; }
    cloud.session().then(setS).catch(() => setS(null));
    const sub = cloud.onAuth(setS);
    return () => sub.unsubscribe();
  }, []);
  return s;
}

export function CloudLogin() {
  // a new business's first owner makes their own account here; staff get a login from their owner (People)
  const canSignUp = true;
  const [mode, setMode] = useState(typeof location !== 'undefined' && new URLSearchParams(location.search).has('signup') ? 'up' : 'in'); // in | up
  const [login, setLogin] = useState('');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      if (mode === 'in') {
        try { await cloud.signIn(login, pw); } catch (err) {
          // "owner.example.com" looks like an email with the @ missing
          const l = login.trim();
          if (!l.includes('@') && /\.[a-z]{2,}$/i.test(l) && l.split('.').length > 2) {
            const [first, ...rest] = l.split('.');
            throw new Error(`${err.message} Did you mean ${first}@${rest.join('.')}? A new business makes its owner account with “New business? Create the owner’s account” below.`);
          }
          throw err;
        }
      } else {
        if (!login.includes('@')) throw new Error('Sign up with your email address.');
        if (login.trim().toLowerCase().endsWith('@' + cloud.STAFF_DOMAIN)) throw new Error('That is a staff login address. Use your own email.');
        if (pw.length < 8) throw new Error('Use at least 8 characters for the password.');
        const r = await cloud.signUp(login, pw);
        if (r.needsConfirm) { setMsg({ ok: true, text: `Check ${login}: open the link in the email, then sign in here.` }); setMode('in'); }
      }
    } catch (err) { setMsg({ ok: false, text: err.message }); } finally { setBusy(false); }
  };
  return (
    <div className="companies">
      <div className="brand-big">
        <Logo variant="tile" size={64} />
        <div><h1>Karobar Khata</h1><p className="muted">Sign in to open your companies on any device.</p></div>
        <span style={{ marginLeft: 'auto' }}><ThemeToggle /></span>
      </div>
      <form className="card form cloud-login" onSubmit={submit}>
        <h2>{mode === 'in' ? 'Sign in' : 'Create the owner’s account'}</h2>
        <label>{mode === 'in' ? 'Username or email' : 'Email'}<input autoComplete="username" autoCapitalize="none" spellCheck={false} value={login} onChange={(e) => setLogin(e.target.value)} required autoFocus /></label>
        <label>Password<input type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
        {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
        <div className="actions">
          {canSignUp && (
            <button type="button" className="link" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg(null); }}>
              {mode === 'in' ? 'New business? Create the owner’s account' : 'Have a login? Sign in'}
            </button>
          )}
          <span className="grow" />
          <button className="primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
        </div>
        <p className="muted small">{mode === 'in' ? 'Staff: your company’s owner makes your login under People. A new business: create the owner’s account with your email, then create the company.' : 'This is the owner’s own account. After signing in, create the company; then make logins for staff under People.'}</p>
      </form>
      <p className="muted small c">
        <button className="link" onClick={() => cloud.useCloudOnThisDevice(false)}>Use Karobar Khata on this device only, without signing in</button>
      </p>
    </div>
  );
}

const stamp = (d) => (d ? new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

/** top bar: Synced · Saving… · Offline, and the choice after a refused save */
export function CloudChip() {
  const { meta, takeTheirs, setError } = useApp();
  const [s, setS] = useState(cloud.getStatus());
  useEffect(() => cloud.onStatus(setS), []);
  if (!meta || !cloud.isCloudId(meta.id)) return null;
  const label = { saved: `Synced${s.at ? ' · ' + stamp(s.at) : ''}`, pending: 'Saving…', saving: 'Saving…', offline: 'Offline · will sync', conflict: 'Not saved', idle: 'Synced' }[s.state] || 'Synced';
  const c = s.conflict;
  const what = c?.kind === 'books' ? 'the books' : 'the sales, purchase and stock screens';
  return (
    <>
      <span className={`cloud-chip ${s.state}`} title={s.error || 'Karobar cloud'}>☁ {label}</span>
      {c && c.company === meta.id && (
        <Modal title="Someone else saved this company" onClose={() => {}} width={480}>
          <p><b>{c.by || 'Another device'}</b> saved {what}{c.at ? ` at ${stamp(c.at)}` : ''}, after you opened it. Your last change here isn’t saved yet.</p>
          <p className="muted small">Load theirs to see their work (your unsaved change here is dropped), or keep yours to save it over theirs.</p>
          <div className="actions">
            <button className="ghost" onClick={() => cloud.keepMine().catch((e) => setError(e.message))}>Keep mine</button>
            <span className="grow" />
            <button className="primary" onClick={() => takeTheirs().catch((e) => setError(e.message))}>Load theirs</button>
          </div>
        </Modal>
      )}
    </>
  );
}

const ROLES = [['supervisor', 'Supervisor'], ['accountant', 'Accountant'], ['billing', 'Billing'], ['store', 'Store keeper'], ['salesman', 'Salesman (phone app)'], ['owner', 'Owner']];
const roleName = (r) => ROLES.find((x) => x[0] === r)?.[1] || r;

/** owners make the logins of the people who may open a company */
export function PeopleModal({ company, onClose, preset }) {
  // a company on this device only (the demo): same screen, the logins stay here and aren't real
  const preview = !company.cloud;
  const [list, setList] = useState(preview ? [{ user_id: 'me', email: 'you', role: 'owner' }] : null);
  const [f, setF] = useState({ login: '', password: '', role: 'billing', salesman: '', ...preset });
  const field = (useStore()?.state?.salesmen || []).filter((m) => m.active !== false); // the field team on the Salesmen screen
  const [existing, setExisting] = useState(false);
  const [reset, setReset] = useState(null); // { user_id, name, password }
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => (preview ? null : cloud.members(company.id).then(setList).catch((e) => setErr(e.message)));
  // the company's code: staff usernames end with it (shiva.ead), so two companies can both have a "shiva"
  const [code, setCode] = useState(preview ? 'demo' : null), [newCode, setNewCode] = useState(null)
  useEffect(() => { load(); if (!preview) cloud.companyCode(company.id).then(setCode); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const bare = (login) => (code && login.endsWith('.' + code) ? login : login.includes('@') || !code ? login : `${login}.${code}`)
  const untagged = code && (list || []).some((m) => m.role !== 'owner' && m.email.endsWith('@' + cloud.STAFF_DOMAIN) && !cloud.loginName(m.email).endsWith('.' + code))
  const saveCode = (k) => act(async () => {
    const r = await cloud.setCompanyCode(company.id, k)
    setCode(r.code); setNewCode(null)
    setOk(`Code ${r.code}. ${r.renamed.length ? 'Renamed: ' + r.renamed.join(', ') + '.' : 'No login needed renaming.'}${r.kept.length ? ` Kept as they are (also in another company): ${r.kept.join(', ')}.` : ''}`)
  }, null)
  const owner = preview || company.role === 'owner';
  // the demo's stand-ins for the cloud calls
  const demo = {
    createStaff: async (_c, login, password, role) => {
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(login) && !login.includes('@')) throw new Error('Username: 3 to 32 letters or numbers (dot, dash and underscore allowed), no spaces.');
      if (password.length < 8) throw new Error('Use at least 8 characters for the password.');
      if (list.some((m) => m.email === login)) throw new Error(`The login “${login}” is already used.`);
      setList((l) => [...l, { user_id: 'd' + Date.now(), email: login, role }]);
    },
    addMember: async (_c, login, role) => setList((l) => [...l, { user_id: 'd' + Date.now(), email: login.trim().toLowerCase(), role }]),
    removeMember: async (_c, id) => setList((l) => l.filter((m) => m.user_id !== id)),
    setStaffPassword: async (_c, _id, password) => { if (password.length < 8) throw new Error('Use at least 8 characters for the password.'); },
  };
  const api = preview ? demo : cloud;
  const act = async (fn, done) => { setErr(''); setOk(''); setBusy(true); try { await fn(); if (done) setOk(done); load(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const create = (e) => {
    e.preventDefault();
    const login = f.login.trim().toLowerCase();
    act(async () => {
      const sm = f.role === 'salesman' ? field.find((m) => m.id === f.salesman) : null;
      if (f.role === 'salesman' && !sm) throw new Error('Pick which salesman this login is for (Salesmen screen lists the field team).');
      let email = cloud.loginEmail(f.login);
      if (existing) await api.addMember(company.id, f.login, f.role);
      else email = (await api.createStaff(company.id, login, f.password, f.role))?.email || cloud.loginEmail(bare(login));
      // the login is that salesman: his collections, visits and expenses are his own
      if (sm && !preview) await cloud.linkSalesman(company.id, sm.name, email, sm.phone || '');
      setF({ login: '', password: '', role: f.role, salesman: '' });
    }, existing ? `${f.login} added as ${roleName(f.role)}.` : `Login made: ${bare(login)}. Give them this username (with .${code || ''}) and the password; they can sign in now.`);
  };
  return (
    <Modal title={`People · ${company.name}`} onClose={onClose} width={680}>
      {preview && <div className="notice">Demo: you can try this screen, but these logins only exist here. On easterngroupholdings.com, Make login creates a real login that works on any device.</div>}
      {!list ? <p className="muted">Loading…</p> : (
        <table className="grid">
          <thead><tr><th>Login</th><th>Role</th><th /></tr></thead>
          <tbody>{list.map((m) => (
            <tr key={m.user_id}>
              <td><b>{cloud.loginName(m.email)}</b></td><td>{roleName(m.role)}</td>
              <td className="nowrap">{owner && m.role !== 'owner' && <>
                <button className="link small" onClick={() => setReset({ user_id: m.user_id, name: cloud.loginName(m.email), password: '' })}>New password</button>
                {' · '}<button className="link small" onClick={() => act(() => api.removeMember(company.id, m.user_id), `${cloud.loginName(m.email)} removed.`)}>Remove</button>
              </>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {owner && !preview && code && (
        <div className="notice">
          Company code <b>{code}</b>: staff sign in as <b>name.{code}</b> (e.g. shiva.{code}), so another company can have its own "shiva".
          {' '}{newCode == null ? <button className="link small" onClick={() => setNewCode(code)}>Change code</button> : <>
            <input value={newCode} onChange={(e) => setNewCode(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))} maxLength={10} style={{ width: 90, marginLeft: 6 }} aria-label="New code" />
            <button className="primary small" disabled={busy || !newCode} onClick={() => saveCode(newCode)}>Save and rename logins</button>
            <button className="link small" onClick={() => setNewCode(null)}>Cancel</button>
            <div className="muted small">Every staff login of this company is renamed: tell them their new username. Passwords stay the same, and phones already signed in stay signed in.</div></>}
          {untagged && newCode == null && <div style={{ marginTop: 6 }}>Some logins don't have the code yet. <button className="primary small" disabled={busy} onClick={() => saveCode(code)}>Add .{code} to them</button> <span className="muted small">(tell each person their new username)</span></div>}
        </div>
      )}
      {owner && reset && (
        <form className="form people-add" onSubmit={(e) => { e.preventDefault(); act(() => api.setStaffPassword(company.id, reset.user_id, reset.password), `New password set for ${reset.name}.`).then(() => setReset(null)); }}>
          <div className="row2">
            <label>New password for {reset.name}<input type="text" autoComplete="new-password" value={reset.password} onChange={(e) => setReset({ ...reset, password: e.target.value })} required minLength={8} /></label>
            <div className="actions"><button type="button" className="ghost" onClick={() => setReset(null)}>Cancel</button><button className="primary" disabled={busy}>Set</button></div>
          </div>
        </form>
      )}
      {owner && (
        <form className="form people-add" onSubmit={create}>
          <h3>{existing ? 'Add someone who already has a login' : 'Make a login'}</h3>
          {!existing && code && f.login.trim() && <div className="muted small">They will sign in as <b>{bare(f.login.trim().toLowerCase())}</b></div>}
          <div className="row3">
            <label>{existing ? 'Their username or email' : 'Username'}<input value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} placeholder={existing ? 'e.g. ram.emco' : 'e.g. ramesh'} autoCapitalize="none" spellCheck={false} required /></label>
            {!existing && <label>Password<input type="text" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder="8 or more characters" required minLength={8} /></label>}
            <label>Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </div>
          {f.role === 'salesman' && <label>Which salesman<select value={f.salesman} onChange={(e) => setF({ ...f, salesman: e.target.value })} required>
            <option value="">Choose…</option>{field.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
          <div className="actions">
            <button type="button" className="link small" onClick={() => setExisting(!existing)}>{existing ? 'Make a new login instead' : 'They already have a login (another company)'}</button>
            <span className="grow" />
            <button className="primary" disabled={busy}>{busy ? 'Please wait…' : existing ? 'Add' : 'Make login'}</button>
          </div>
        </form>
      )}
      {ok && <div className="notice">{ok}</div>}
      {err && <div className="error">{err}</div>}
    </Modal>
  );
}

/** top bar: People for the open company (owners and managers; the demo shows it to try) */
/** Who can open this company: whether this person may manage it, and the window to do it in */
export function usePeople(preset) {
  const { meta, book } = useApp();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState(null);
  const isCloud = !!meta && cloud.isCloudId(meta.id);
  useEffect(() => {
    setRole(null);
    if (isCloud) cloud.myRole(meta.id).then(setRole).catch(() => setRole(''));
  }, [meta?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const can = !!meta && (!isCloud || role === 'owner');
  return {
    can,
    open: () => setOpen(true),
    modal: can && open ? <PeopleModal preset={preset} company={{ id: meta.id, name: book?.company().name || meta.name, cloud: isCloud, role: isCloud ? role : 'owner' }} onClose={() => setOpen(false)} /> : null,
  };
}

export function PeopleButton() {
  const p = usePeople();
  if (!p.can) return null;
  return (
    <>
      <button className="ghost small" onClick={p.open} title="Who can open this company">People</button>
      {p.modal}
    </>
  );
}

/** Salesmen screen: make this salesman's phone-app login right there (the People window, set to him) */
export function SalesmanLoginButton({ salesmanId, className = 'linkbtn' }) {
  const p = usePeople({ role: 'salesman', salesman: salesmanId });
  if (!p.can) return null;
  return (
    <>
      <button type="button" className={className} onClick={(e) => { e.stopPropagation(); p.open(); }} title="Make the username and password he signs in to the phone app with">Phone login</button>
      {p.modal && createPortal(<div className="kk-root-modal" onClick={(e) => e.stopPropagation()}>{p.modal}</div>, document.body)}
    </>
  );
}

/** one line in Stock Items: are the items in the cloud yet */
export function ItemSyncNote() {
  const { meta } = useApp();
  const [s, setS] = useState(itemSyncStatus());
  useEffect(() => onItemSync(setS), []);
  if (!cloud.isCloudId(meta?.id) || s.state === 'idle') return null;
  const n = (x) => Number(x || 0).toLocaleString('en-IN');
  const text = s.state === 'checking' ? 'Checking cloud items…'
    : s.state === 'saving' && s.sending ? `Sending items to the cloud: ${n(s.sent)} of ${n(s.sending)}`
    : s.state === 'saving' || s.state === 'pending' ? 'Saving items to the cloud…'
    : s.state === 'error' ? `Items not in the cloud yet: ${s.error}. Trying again shortly.`
    : `☁ ${n(s.total)} items in the cloud`;
  return <span className={'small ' + (s.state === 'error' ? 'err-text' : 'muted')} title={s.at ? 'Last sent ' + s.at.toLocaleTimeString() : ''} style={{ whiteSpace: 'nowrap' }}>{text}</span>;
}

/** one line in Ledgers: are the ledgers in the cloud yet */
export function LedgerSyncNote() {
  const { meta } = useApp();
  const [s, setS] = useState(ledgerSyncStatus());
  useEffect(() => onLedgerSync(setS), []);
  if (!cloud.isCloudId(meta?.id) || s.state === 'idle') return null;
  const n = (x) => Number(x || 0).toLocaleString('en-IN');
  const text = s.state === 'checking' ? 'Checking cloud ledgers…'
    : s.state === 'saving' && s.sending ? `Sending ${n(s.sending)} ledgers to the cloud…`
    : s.state === 'saving' || s.state === 'pending' ? 'Saving ledgers to the cloud…'
    : s.state === 'error' ? `Ledgers not in the cloud yet: ${s.error}. Trying again shortly.`
    : `☁ ${n(s.total)} ledgers in the cloud`;
  return <span className={'small ' + (s.state === 'error' ? 'err-text' : 'muted')} title={s.at ? 'Last sent ' + s.at.toLocaleTimeString() : ''} style={{ whiteSpace: 'nowrap' }}>{text}</span>;
}
