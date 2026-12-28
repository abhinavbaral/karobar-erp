import { useMemo, useState } from 'react';
import { useApp, MIN_PASSWORD } from '../state/app.jsx';
import { Modal, Kbd } from '../components/ui.jsx';
import { enterToNext } from '../components/keys.js';
import { ROLES, GRANTABLE, ACTION_TEXT, DEFAULT_ALLOW, allowedFor } from '../db/security.js';

const LOCK_CHOICES = [['0', 'Never'], ['5', '5 minutes'], ['10', '10 minutes'], ['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour']];

function useAction() {
  const { showToast } = useApp();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn, ok) => {
    setErr('');
    setBusy(true);
    try {
      const r = await fn();
      if (ok) showToast(ok);
      return r ?? true;
    } catch (e) {
      setErr(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { err, busy, run, setErr };
}

/** Shown once when security is turned on (or the key is replaced). */
function RecoveryKeyModal({ rk, onDone }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(rk); setCopied(true); } catch { setCopied(false); }
  };
  return (
    <Modal title="Your recovery key" onClose={() => saved && onDone()} width={560}>
      <div className="form">
        <p style={{ margin: 0 }}>
          If every owner forgets their password, this key is the <strong>only</strong> way to open the company.
          Without it the books cannot be recovered by anyone, including the developer.
        </p>
        <div className="rk">{rk}</div>
        <p className="muted small" style={{ margin: 0 }}>Write it on paper and keep it with your important documents. Don’t keep it on this computer. It won’t be shown again.</p>
        <div className="actions">
          <button className="ghost" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
          <label className="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have written it down</label>
          <button className="primary" disabled={!saved} onClick={onDone}>Done</button>
        </div>
      </div>
    </Modal>
  );
}

function PasswordPair({ value, onChange, labels = ['Password', 'Repeat password'] }) {
  return (
    <div className="row2">
      <label>{labels[0]}<input type="password" autoComplete="new-password" value={value.p1} onChange={(e) => onChange({ ...value, p1: e.target.value })} /></label>
      <label>{labels[1]}<input type="password" autoComplete="new-password" value={value.p2} onChange={(e) => onChange({ ...value, p2: e.target.value })} /></label>
    </div>
  );
}
const samePair = (p) => {
  if (p.p1 !== p.p2) throw new Error('The two passwords are different.');
  return p.p1;
};

function TurnOn({ showKey }) {
  const { security } = useApp();
  const [owner, setOwner] = useState('');
  const [pw, setPw] = useState({ p1: '', p2: '' });
  const a = useAction();
  return (
    <div className="card form" data-nav onKeyDown={enterToNext}>
      <h3>Security is off</h3>
      <p className="muted small" style={{ margin: 0 }}>
        Anyone with this computer, or a copy of the company file, can read and change these books.
        Turning security on encrypts the file and asks for a username and password to open it.
        You become the owner and can add your accountant and staff with limited roles.
      </p>
      <p className="muted small" style={{ margin: 0 }}>
        Backups you downloaded before turning this on are not encrypted. Delete them once it’s on.
        The company name and last entry date stay visible on the company list.
      </p>
      <label>Your username (owner)<input autoComplete="off" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="e.g. baral" /></label>
      <PasswordPair value={pw} onChange={setPw} />
      <p className="muted small" style={{ margin: 0 }}>At least {MIN_PASSWORD} characters. A short sentence is easier to remember and harder to guess.</p>
      {a.err && <div className="error">{a.err}</div>}
      <div className="actions">
        <button className="primary" disabled={a.busy} onClick={async () => {
          const key = await a.run(() => security.enable(owner, samePair(pw)));
          if (key) showKey(key);
        }}>{a.busy ? 'Encrypting…' : 'Turn on security'}</button>
      </div>
    </div>
  );
}

function ChangeMine() {
  const { security, book } = useApp();
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState({ p1: '', p2: '' });
  const a = useAction();
  return (
    <div className="card form" data-nav onKeyDown={enterToNext}>
      <h3>My password <span className="muted small">{book.user.username} · {ROLES[book.user.role].label}</span></h3>
      <label>Current password<input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></label>
      <PasswordPair value={pw} onChange={setPw} labels={['New password', 'Repeat new password']} />
      {a.err && <div className="error">{a.err}</div>}
      <div className="actions">
        <button className="primary" disabled={a.busy} onClick={async () => {
          if (await a.run(() => security.changeOwnPassword(cur, samePair(pw)), 'Password changed')) { setCur(''); setPw({ p1: '', p2: '' }); }
        }}>Change password</button>
      </div>
    </div>
  );
}

function Users({ showKey }) {
  const { book, version, security, confirm } = useApp();
  const users = useMemo(() => book.users(), [book, version]);
  const [nu, setNu] = useState({ username: '', role: 'accountant' });
  const [pw, setPw] = useState({ p1: '', p2: '' });
  const [reset, setReset] = useState(null); // username
  const [rpw, setRpw] = useState({ p1: '', p2: '' });
  const [lockMins, setLockMins] = useState(book.getMeta('lock_minutes', '10'));
  const a = useAction();
  const me = book.user.username.toLowerCase();

  return (
    <>
      <div className="card">
        <h3>Users</h3>
        <table className="grid compact">
          <thead><tr><th>Username</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={u.active ? '' : 'cancelled'}>
                <td>{u.username}{u.username.toLowerCase() === me && <span className="badge">you</span>}</td>
                <td>
                  {u.active && u.username.toLowerCase() !== me ? (
                    <select aria-label={`Role of ${u.username}`} value={u.role} onChange={(e) => a.run(() => security.setRole(u.username, e.target.value), 'Role changed')}>
                      {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
                    </select>
                  ) : ROLES[u.role].label}
                </td>
                <td className="muted">{u.active ? 'Active' : 'Switched off'}</td>
                <td className="nowrap">
                  {u.active && u.username.toLowerCase() !== me && (
                    <>
                      <button className="link small" onClick={() => { setReset(u.username); setRpw({ p1: '', p2: '' }); }}>Reset password</button>
                      {' · '}
                      <button className="link small danger-text" onClick={async () => {
                        if (await confirm(`Switch off ${u.username}? They won’t be able to open the company. Their past entries stay in the audit trail.`, 'Switch off')) {
                          a.run(() => security.switchOff(u.username), `${u.username} switched off`);
                        }
                      }}>Switch off</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="roles">
          {Object.entries(ROLES).map(([k, r]) => <div key={k}><strong>{r.label}</strong> <span className="muted small">{r.about}</span></div>)}
        </div>
      </div>

      <div className="card form" data-nav onKeyDown={enterToNext}>
        <h3>Add user</h3>
        <div className="row2">
          <label>Username<input autoComplete="off" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} /></label>
          <label>Role
            <select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
              {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
            </select>
          </label>
        </div>
        <PasswordPair value={pw} onChange={setPw} />
        <p className="muted small" style={{ margin: 0 }}>Give them this password in person. They can change it from their own Company screen.</p>
        {a.err && <div className="error">{a.err}</div>}
        <div className="actions">
          <button className="primary" disabled={a.busy} onClick={async () => {
            if (await a.run(() => security.addUser(nu.username, nu.role, samePair(pw)), `User ${nu.username} added`)) {
              setNu({ username: '', role: 'accountant' }); setPw({ p1: '', p2: '' });
            }
          }}>Add user</button>
        </div>
      </div>

      <div className="card form">
        <h3>Lock and recovery</h3>
        <label>Lock automatically when nobody uses it for
          <select value={lockMins} onChange={(e) => { setLockMins(e.target.value); a.run(() => security.setLockMinutes(e.target.value), 'Auto-lock saved'); }}>
            {LOCK_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <button className="ghost" onClick={async () => {
            if (await confirm('Make a new recovery key? The old one stops working.', 'New key')) {
              const key = await a.run(() => security.newRecoveryKey());
              if (key) showKey(key);
            }
          }}>New recovery key</button>
          <button className="danger ghost" onClick={async () => {
            if (await confirm('Turn security off? The company file will no longer be encrypted and anyone at this computer can open it. Users are kept for if you turn it back on.', 'Turn off')) {
              a.run(() => security.disable(), 'Security turned off');
            }
          }}>Turn off security</button>
        </div>
      </div>

      {reset && (
        <Modal title={`New password for ${reset}`} onClose={() => setReset(null)} width={460}>
          <div className="form" data-nav onKeyDown={enterToNext}>
            <PasswordPair value={rpw} onChange={setRpw} />
            {a.err && <div className="error">{a.err}</div>}
            <div className="actions">
              <button className="primary" disabled={a.busy} onClick={async () => {
                if (await a.run(() => security.resetPassword(reset, samePair(rpw)), `Password reset for ${reset}`)) setReset(null);
              }}>Set password</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Owner sets what each role may do in this company. Changes apply at once and are kept in the company file. */
export function RoleRules() {
  const { book, version, showToast } = useApp();
  const rules = useMemo(() => book.roleRules(), [book, version]);
  const roles = Object.keys(ROLES).filter((r) => r !== 'owner');
  const [err, setErr] = useState('');
  const toggle = (role, action, on) => {
    const now = allowedFor(role, rules);
    const next = on ? [...now, action] : now.filter((a) => a !== action);
    try {
      book.setRoleRules(role, next);
      setErr('');
      showToast(`${ROLES[role].label} ${on ? 'can now' : 'can no longer'} ${ACTION_TEXT[action]}`);
    } catch (e) { setErr(e.message); }
  };
  const reset = (role) => {
    try { book.setRoleRules(role, null); showToast(`${ROLES[role].label} is back to the default`); } catch (e) { setErr(e.message); }
  };
  const cap = (t) => t[0].toUpperCase() + t.slice(1);
  return (
    <div className="card">
      <h3>What each role can do</h3>
      <p className="muted small" style={{ marginTop: 0 }}>Tick to allow. Changes apply straight away and are kept in this company’s file, so the branch can have its own rules. Changing company details and managing users stay with the owner.</p>
      <table className="grid compact role-rules">
        <thead>
          <tr><th>Can…</th><th className="c">Owner</th>{roles.map((r) => <th key={r} className="c">{ROLES[r].label}</th>)}</tr>
        </thead>
        <tbody>
          {GRANTABLE.map((action) => (
            <tr key={action}>
              <td>{cap(ACTION_TEXT[action])}</td>
              <td className="c"><input type="checkbox" checked disabled aria-label={`Owner can ${ACTION_TEXT[action]}`} /></td>
              {roles.map((r) => {
                const on = allowedFor(r, rules).includes(action);
                const changed = on !== DEFAULT_ALLOW[r].includes(action);
                return (
                  <td key={r} className={`c ${changed ? 'changed' : ''}`} title={changed ? 'Changed from the default' : ''}>
                    <input type="checkbox" checked={on} aria-label={`${ROLES[r].label} can ${ACTION_TEXT[action]}`} onChange={(e) => toggle(r, action, e.target.checked)} />
                  </td>
                );
              })}
            </tr>
          ))}
          <tr className="quiet">
            <td>Change company details, manage users and security</td>
            <td className="c"><input type="checkbox" checked disabled aria-label="Owner only" /></td>
            {roles.map((r) => <td key={r} className="c muted small">owner only</td>)}
          </tr>
        </tbody>
        <tfoot>
          <tr><td /><td />{roles.map((r) => <td key={r} className="c">{rules[r] ? <button className="link small" onClick={() => reset(r)}>Back to default</button> : <span className="muted small">default</span>}</td>)}</tr>
        </tfoot>
      </table>
      {err && <div className="error">{err}</div>}
    </div>
  );
}

export default function Security() {
  const { book, version } = useApp();
  const on = useMemo(() => book.securityOn(), [book, version]);
  // kept here so the key stays on screen when "Security is off" turns into the users panel
  const [rk, setRk] = useState(null);
  return (
    <div className="security">
      {!on && book.can('users.manage') && <TurnOn showKey={setRk} />}
      {on && book.user && <ChangeMine />}
      {on && book.can('users.manage') && <Users showKey={setRk} />}
      {rk && <RecoveryKeyModal rk={rk} onDone={() => setRk(null)} />}
    </div>
  );
}
