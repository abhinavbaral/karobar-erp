// Karobar cloud screens: sign in, the sync chip in the top bar, the "someone else saved" choice, and People.
import { useEffect, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Modal } from '../components/ui.jsx';
import { Logo } from '../components/Logo.jsx';
import * as cloud from './cloud.js';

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
  const [mode, setMode] = useState('in'); // in | up
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      if (mode === 'in') await cloud.signIn(email, pw);
      else {
        if (pw.length < 8) throw new Error('Use at least 8 characters for the password.');
        const r = await cloud.signUp(email, pw);
        if (r.needsConfirm) setMsg({ ok: true, text: `Check ${email}: open the link in the email, then sign in here.` });
      }
    } catch (err) { setMsg({ ok: false, text: err.message }); } finally { setBusy(false); }
  };
  return (
    <div className="companies">
      <div className="brand-big">
        <Logo variant="tile" size={64} />
        <div><h1>Karobar Khata</h1><p className="muted">Sign in to open your companies on any device.</p></div>
      </div>
      <form className="card form cloud-login" onSubmit={submit}>
        <h2>{mode === 'in' ? 'Sign in' : 'Create an account'}</h2>
        <label>Email<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
        <label>Password<input type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
        {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
        <div className="actions">
          <button type="button" className="link" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg(null); }}>
            {mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in'}
          </button>
          <span className="grow" />
          <button className="primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
        </div>
        <p className="muted small">After you sign up, the company owner adds you from People, then the company shows up here.</p>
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

const ROLES = [['owner', 'Owner'], ['supervisor', 'Supervisor'], ['accountant', 'Accountant'], ['billing', 'Billing'], ['store', 'Store keeper'], ['salesman', 'Salesman (phone app only)']];

/** owners add the people who may open a company */
export function PeopleModal({ company, onClose }) {
  const [list, setList] = useState(null);
  const [f, setF] = useState({ email: '', role: 'billing' });
  const [err, setErr] = useState('');
  const load = () => cloud.members(company.id).then(setList).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const owner = company.role === 'owner';
  const add = async (e) => {
    e.preventDefault(); setErr('');
    try { await cloud.addMember(company.id, f.email, f.role); setF({ ...f, email: '' }); load(); } catch (x) { setErr(x.message); }
  };
  const remove = async (m) => { setErr(''); try { await cloud.removeMember(company.id, m.user_id); load(); } catch (x) { setErr(x.message); } };
  return (
    <Modal title={`People · ${company.name}`} onClose={onClose} width={620}>
      {!list ? <p className="muted">Loading…</p> : (
        <table className="grid">
          <thead><tr><th>Email</th><th>Role</th><th /></tr></thead>
          <tbody>{list.map((m) => (
            <tr key={m.user_id}><td>{m.email}</td><td>{ROLES.find((r) => r[0] === m.role)?.[1] || m.role}</td>
              <td>{owner && <button className="link small" onClick={() => remove(m)}>Remove</button>}</td></tr>
          ))}</tbody>
        </table>
      )}
      {owner && (
        <form className="form people-add" onSubmit={add}>
          <div className="row2">
            <label>Email<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="They sign up first with this email" required /></label>
            <label>Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </div>
          <div className="actions"><span className="grow" /><button className="primary">Add</button></div>
        </form>
      )}
      {err && <div className="error">{err}</div>}
    </Modal>
  );
}
