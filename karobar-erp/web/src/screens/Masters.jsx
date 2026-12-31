import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { showForm, ModeSwitch } from '../components/ui.jsx';
import { useApp } from '../state/app.jsx';
import { Amount, Kbd, Empty, DateInput, AmountInput, useRowNav, Modal } from '../components/ui.jsx';
import { LedgerForm, GroupSelect } from '../components/LedgerForm.jsx';
import { useHotkeys, enterToNext } from '../components/keys.js';
import { ledgerRows } from '../db/reports.js';
import { toBS, toBSLong, isoFromJs } from '../lib/nepdate.js';
import { money, amountInWords, CURRENCY, toPaisa } from '../lib/money.js';
import { exportBackup } from '../lib/storage.js';
import { CountryField } from './Companies.jsx';
import Security, { RoleRules } from './Security.jsx';
import { LedgerSyncNote } from '../sync/CloudUI.jsx';
import { isCloudId } from '../sync/cloud.js';

// SQLite stores audit times in UTC ('2026-12-19 14:43:00'); show them in the computer's own time, BS date
function localStamp(at) {
  const t = new Date(`${at.replace(' ', 'T')}Z`);
  const pad = (n) => String(n).padStart(2, '0');
  return `${toBS(isoFromJs(t))} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
}

const NATURE = { A: 'Asset', L: 'Liability', I: 'Income', E: 'Expense' };

// ---------------- Ledgers ----------------
export function Ledgers() {
  const { book, version, period, nav, mastersMode, setMastersMode } = useApp();
  const mayAlter = book.can('ledger.alter') && mastersMode === 'alter';
  const [q, setQ] = useState('');
  const [showOff, setShowOff] = useState(false);
  const offCount = useMemo(() => book.ledgers().filter((l) => l.active === 0).length, [book, version]);
  const rows = useMemo(() => {
    const groups = book.groups();
    const bal = ledgerRows(book, period.from, period.to);
    const needle = q.trim().toLowerCase();
    return bal
      .map((r) => ({ ...r, groupName: groups.get(r.group_id).name, off: book.ledger(r.id).active === 0 }))
      .filter((r) => (showOff || !r.off) && (!needle || r.name.toLowerCase().includes(needle) || r.groupName.toLowerCase().includes(needle)));
  }, [book, version, period, q, showOff]);
  const [row, setRow] = useRowNav(rows.length, (i) => book.can('reports.view') && nav.go('ledger', { ledgerId: rows[i].id }), [q]);
  useHotkeys({
    'Alt+c': () => book.can('ledger.create') && nav.go('ledger-edit', {}),
    'Ctrl+e': () => mayAlter && rows[row] && nav.go('ledger-edit', { id: rows[row].id }),
  });

  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Ledgers</h1>
        <ModeSwitch mode={mastersMode} setMode={setMastersMode} show={book.can('ledger.alter')} />
        <div className="actions">
          {book.can('ledger.create') && <button className="primary" onClick={() => nav.go('ledger-edit', {})}>Create ledger <Kbd>Alt+C</Kbd></button>}
        </div>
      </div>
      <div className="toolbar">
        <input className="grow" data-rownav autoFocus placeholder="Search ledgers or groups…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search ledgers" />
        {offCount > 0 && <label className="check small"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show {offCount} not in use</label>}
        <span className="muted small">{rows.length} ledgers · closing as on {toBS(period.to)}</span>
        <LedgerSyncNote />
      </div>
      {rows.length === 0 ? <Empty>No ledgers match.</Empty> : (
        <table className="grid">
          <thead><tr><th>Name</th><th>Under</th><th className="num">Opening</th><th className="num">Closing</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className={`${i === row ? 'row-hi' : ''} ${r.off ? 'quiet' : ''}`} onClick={() => setRow(i)} onDoubleClick={() => nav.go('ledger', { ledgerId: r.id })}>
                <td>{r.name}{r.system ? <span className="badge">built-in</span> : null}{r.off ? <span className="badge">not in use</span> : null}</td>
                <td className="muted">{r.groupName}</td>
                <td className="num"><Amount value={r.opening} dc /></td>
                <td className="num"><Amount value={r.closing} dc /></td>
                <td className="nowrap">{mayAlter && <button className="link small" onClick={(e) => { e.stopPropagation(); nav.go('ledger-edit', { id: r.id }); }}>Alter</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="keys muted small"><Kbd>↑</Kbd><Kbd>↓</Kbd> move · <Kbd>Enter</Kbd> statement{mayAlter && <> · <Kbd>Ctrl+E</Kbd> alter</>} · <Kbd>Alt+C</Kbd> create</div>
    </div>
  );
}

export function LedgerEdit({ params }) {
  const { book, nav, showToast, confirm } = useApp();
  const initial = params.id ? book.ledger(params.id) : {};
  const block = params.id ? book.ledgerDeleteBlock(params.id) : null;
  // TallyPrime: Alt+D deletes the master being altered
  useHotkeys({ Escape: () => nav.back(), 'Alt+d': () => (params.id ? (block ? showToast(block, 'warn') : remove()) : false) });
  const remove = async () => {
    if (!(await confirm(`Delete the ledger “${initial.name}”?`, 'Delete ledger'))) return;
    try {
      book.deleteLedger(params.id);
      showToast(`Ledger “${initial.name}” deleted`);
      nav.back();
    } catch (e) { showToast(e.message, 'warn'); }
  };
  return (
    <div className="screen narrow-screen">
      <div className="screen-head"><h1>{params.id ? `Alter ledger` : 'Create ledger'}</h1></div>
      <div className="card">
        <LedgerForm book={book} initial={initial} showToast={showToast} onSaved={() => nav.back()} onCancel={() => nav.back()} />
        {params.id && (
          <div className="ledger-delete">
            {block
              ? <p className="muted small">Can’t be deleted: {block.replace(`${initial.name} `, 'it ').replace(/^it is/, 'it’s')}</p>
              : <><p className="muted small">No voucher uses this ledger, so it can be deleted.</p>
                  <button className="ghost danger-ghost" onClick={remove}>Delete ledger</button></>}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- Groups ----------------
export function Groups() {
  const { book, version, nav, showToast, confirm, mastersMode, setMastersMode } = useApp();
  const editing = mastersMode === 'alter';
  const [f, setF] = useState({ id: null, name: '', parent_id: null });
  const [err, setErr] = useState('');
  const formRef = useRef(null);
  // the form can sit below a long list (narrow windows), so bring it into view and put the cursor in Name
  const alter = (g) => {
    flushSync(() => { setF({ id: g.id, name: g.name, parent_id: g.parent_id }); setErr(''); });
    showForm(formRef.current);
  };
  const ordered = useMemo(() => {
    const out = [];
    const walk = (g) => { out.push(g); g.children.forEach(walk); };
    [...book.groups().values()].filter((g) => !g.parent_id).forEach(walk);
    return out;
  }, [book, version]);
  const removeGroup = async () => {
    const why = book.groupDeleteBlock(f.id);
    if (why) { setErr(why); return; }
    const name = book.group(f.id).name;
    if (!(await confirm(`Delete the group “${name}”?`, 'Delete group'))) return;
    try {
      book.deleteGroup(f.id);
      showToast(`Group “${name}” deleted`);
      setF({ id: null, name: '', parent_id: null });
      setErr('');
    } catch (e) { setErr(e.message); }
  };
  useHotkeys(f.id ? { 'Alt+d': removeGroup } : {});
  const save = () => {
    try {
      book.saveGroup(f);
      showToast(`Group “${f.name.trim()}” saved`);
      setF({ id: null, name: '', parent_id: null });
      setErr('');
    } catch (e) { setErr(e.message); }
  };
  return (
    <div className="screen">
      <div className="screen-head"><h1>Groups</h1><ModeSwitch mode={mastersMode} setMode={setMastersMode} /></div>
      <div className={editing ? 'split' : ''}>
        <table className="grid">
          <thead><tr><th>Group</th><th>Nature</th><th>In P&amp;L</th><th /></tr></thead>
          <tbody>
            {ordered.map((g) => (
              <tr key={g.id} className={`${g.parent_id ? '' : 'strong'} ${f.id === g.id ? 'row-hi' : ''}`}>
                <td style={{ paddingLeft: 12 + g.depth * 18 }}>{g.name}</td>
                <td className="muted">{NATURE[g.nature]}</td>
                <td className="muted">{g.nature === 'I' || g.nature === 'E' ? (g.gross ? 'Trading (gross)' : 'Net') : '—'}</td>
                <td>{editing && !g.system && <button className="link small" onClick={() => alter(g)}>Alter</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {editing && <div ref={formRef} className="card form side-form" data-nav onKeyDown={(e) => { if (e.ctrlKey && (e.key === 's' || e.key === 'a')) { e.preventDefault(); save(); } else enterToNext(e); }}>
          <h3>{f.id ? 'Alter group' : 'Create group'}</h3>
          <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label>Under<GroupSelect book={book} value={f.parent_id} onChange={(v) => setF({ ...f, parent_id: v })} exclude={f.id ? book.groupSubtree(f.id) : []} /></label>
          <p className="muted small">A new group takes its nature (asset, liability, income, expense) from the group it sits under.</p>
          {err && <div className="error">{err}</div>}
          <div className="actions">
            {f.id && <button className="ghost danger-ghost" onClick={removeGroup}>Delete</button>}
            <span className="grow" />
            {f.id && <button className="ghost" onClick={() => setF({ id: null, name: '', parent_id: null })}>New instead</button>}
            <button className="primary" onClick={save} data-focus>Save <Kbd>Ctrl+S</Kbd></button>
          </div>
        </div>}
      </div>
    </div>
  );
}

// ---------------- Closing stock ----------------
export function Stock() {
  const { book, version, period, showToast, nav } = useApp();
  if (book.hasInventory()) {
    return (
      <div className="screen narrow-screen">
        <div className="screen-head"><h1>Closing stock</h1></div>
        <div className="card">
          <p>This company keeps stock items, so closing stock is worked out from them: <b>{money(book.stockValue(period.to))}</b> as on {toBSLong(period.to)}, at weighted average cost.</p>
          <p className="muted small">Values typed here earlier are kept but no longer used.</p>
          <div className="actions"><button className="primary" onClick={() => nav.go('stocksummary')}>Open Stock Summary</button></div>
        </div>
      </div>
    );
  }
  const [date, setDate] = useState(period.to);
  const [amount, setAmount] = useState(0);
  const [err, setErr] = useState('');
  const list = useMemo(() => book.stockValues(), [book, version]);
  const save = () => {
    try { book.saveStockValue(date, amount); showToast('Closing stock saved'); setErr(''); } catch (e) { setErr(e.message); }
  };
  return (
    <div className="screen narrow-screen">
      <div className="screen-head"><h1>Closing stock</h1></div>
      <p className="muted">This company has no stock items, so enter the value of stock on hand (at cost) as on a date, the way Tally does when inventory is off. Profit &amp; Loss and the Balance Sheet use the latest value on or before their date. Once you create stock items, closing stock comes from them instead.</p>
      <div className="card form" data-nav onKeyDown={(e) => { if (e.key === 'Enter' && e.target.matches('.num')) { e.preventDefault(); e.target.blur(); save(); } else enterToNext(e); }}>
        <div className="row2">
          <label>As on (BS)<DateInput value={date} onChange={setDate} /></label>
          <label>Stock value<AmountInput value={amount} onChange={setAmount} autoFocus /></label>
        </div>
        {err && <div className="error">{err}</div>}
        <div className="actions"><button className="primary" onClick={save}>Save</button></div>
      </div>
      {list.length > 0 && (
        <table className="grid">
          <thead><tr><th>As on</th><th className="num">Value</th></tr></thead>
          <tbody>{list.map((s) => <tr key={s.id}><td>{toBSLong(s.date)}</td><td className="num">{money(s.amount)}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}

// ---------------- Company ----------------
/** Lock the books up to a date (after the month is audited or the VAT return is filed): nothing on or before it can change */
function LockPanel() {
  const { book, version, showToast } = useApp();
  const lock = useMemo(() => book.lockUntil(), [book, version]);
  const [d, setD] = useState(lock || '');
  const [err, setErr] = useState('');
  const owner = !book.securityOn() || book.user?.role === 'owner';
  const apply = (v) => { try { book.setLockUntil(v); setErr(''); showToast(v ? `Books locked up to ${toBS(v)}` : 'Books unlocked'); } catch (e) { setErr(e.message); } };
  return (
    <div className="lock-panel">
      <strong>Lock the books</strong>
      <p className="muted small">{lock ? <>Locked up to <b>{toBSLong(lock)}</b>: no voucher on or before that date can be entered, changed or cancelled.</> : 'Not locked. Lock a period once its VAT return is filed or it is audited, so nobody changes it by mistake.'}</p>
      {owner ? <div className="row2">
        <label>Lock up to (BS)<DateInput value={d} onChange={setD} label="Lock up to" /></label>
        <div className="actions"><button className="primary" onClick={() => apply(d)} disabled={!d || d === lock}>Lock</button>{lock && <button className="ghost" onClick={() => { setD(''); apply(''); }}>Unlock</button>}</div>
      </div> : <p className="muted small">Only the owner can change the lock.</p>}
      {err && <div className="error">{err}</div>}
    </div>
  );
}

export function Company() {
  const { book, version, showToast, closeCompany, security, secured } = useApp();
  const c = useMemo(() => book.company(), [book, version]);
  const editable = book.can('company.edit');
  const [deleting, setDeleting] = useState(false);
  const [f, setF] = useState(c);
  const [err, setErr] = useState('');
  const log = useMemo(() => book.auditLog(100), [book, version]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value });
  const save = () => {
    try { book.updateCompany(f); showToast('Company details saved'); setErr(''); } catch (e) { setErr(e.message); }
  };
  const backup = async () => {
    try {
      // everything: the books (encrypted when security is on) and the cloud data — sales, purchases, imports, collections, stock
      const ok = await exportBackup(c.name, await security.fullBackupBytes(), true);
      if (ok) showToast('Full backup saved — Restore backup brings back the whole company');
    } catch (e) { setErr(e.message); }
  };
  const describe = (a) => {
    try {
      const after = a.after ? JSON.parse(a.after) : null;
      const before = a.before ? JSON.parse(a.before) : null;
      const v = after?.type ? after : before;
      if (a.entity === 'voucher' && v?.type) return `${v.type} #${v.number} · ${toBS(v.date)} · ${money(v.total)}`;
      if (a.entity === 'user' || a.entity === 'password') return after?.username ? `${after.username}${after.role ? ` · ${after.role}` : ''}` : '';
      if (a.entity === 'lock') return after?.lock_until ? `locked up to ${toBS(after.lock_until)}` : 'unlocked';
      if (a.entity === 'security') return after?.owner ? `on · owner ${after.owner}` : after?.security ? `turned ${after.security}` : '';
      return after?.name || before?.name || (after?.date ? `${toBS(after.date)} · ${money(after.amount)}` : '');
    } catch { return ''; }
  };
  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Alter Company</h1>
        <div className="actions">
          {book.can('backup') && <button className="ghost" onClick={backup}>Download full backup (.kkdb)</button>}
          <button className="ghost" onClick={closeCompany}>Close company</button>
        </div>
      </div>
      <div className="split">
        <div className="card form" data-nav onKeyDown={enterToNext}>
          {!editable && <div className="warn-box">Only an owner can change company details.</div>}
          <fieldset className="bare" disabled={!editable}>
          <CountryField value={f.country || 'Nepal'} onChange={editable ? (v) => setF({ ...f, country: v }) : undefined} />
          <label>Name<input value={f.name} onChange={set('name')} /></label>
          <div className="row-addr">
            <label>Address<input value={f.address} onChange={set('address')} /></label>
            <label>Postal code<input inputMode={f.country === 'Nepal' ? 'numeric' : 'text'} maxLength={f.country === 'Nepal' ? 5 : 12} value={f.postal_code || ''} onChange={set('postal_code')} /></label>
          </div>
          <div className="row2">
            <label>{f.country === 'Nepal' ? 'PAN / VAT no.' : 'Tax / VAT no.'}<input inputMode={f.country === 'Nepal' ? 'numeric' : 'text'} maxLength={f.country === 'Nepal' ? 9 : 30} value={f.pan} onChange={set('pan')} /></label>
            <label>Phone<input type="tel" value={f.phone} onChange={set('phone')} /></label>
          </div>
          <label>Email<input type="email" value={f.email} onChange={set('email')} /></label>
          <div className="row2">
            <label className="check"><input type="checkbox" checked={!!f.vat_registered} onChange={set('vat_registered')} /> VAT registered</label>
            <label>VAT rate %<input className="num" value={f.vat_rate} onChange={set('vat_rate')} /></label>
          </div>
          <CurrencyPanel symbol={f.currency_symbol || 'Rs.'} onSymbol={(v) => setF({ ...f, currency_symbol: v })} nepal={(f.country || 'Nepal') === 'Nepal'} />
          <p className="muted small">Books begin {toBSLong(c.books_from)}.</p>
          </fieldset>
          <LockPanel />
          {err && <div className="error">{err}</div>}
          {editable && <div className="actions"><button className="primary" onClick={save}>Save</button></div>}
          {(!secured || book.can('users.manage')) && (
            <div className="danger-zone">
              <div>
                <strong>Delete company</strong>
                <div className="muted small">Removes these books from this computer.</div>
              </div>
              <button className="danger ghost" onClick={() => setDeleting(true)}>Delete company…</button>
            </div>
          )}
        </div>
        <div className="stack-col">
          <Security />
          {book.can('reports.view') && <>
          <h3>Audit trail</h3>
          <p className="muted small">Every create, alteration and cancellation is recorded and can’t be edited.</p>
          <table className="grid compact">
            <thead><tr><th>When</th><th>By</th><th>Action</th><th>What</th></tr></thead>
            <tbody>
              {log.map((a) => (
                <tr key={a.id}>
                  <td className="nowrap muted">{localStamp(a.at)}</td>
                  <td className="muted">{a.user || '—'}</td>
                  <td><span className={`badge ${a.action === 'cancel' ? 'warn' : ''}`}>{a.action}</span> {a.entity}</td>
                  <td className="ellipsis">{describe(a)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </>}
        </div>
      </div>
      {secured && book.can('users.manage') && <div style={{ marginTop: 20 }}><RoleRules /></div>}
      {deleting && <DeleteCompany onClose={() => setDeleting(false)} />}
    </div>
  );
}


/** Delete company: "Are you sure?" -> Yes -> "Delete permanently" unlocks after 2 seconds. */
function DeleteCompany({ onClose }) {
  const { book, deleteCompany, showToast, meta } = useApp();
  const c = book.company();
  const onCloud = !!meta && isCloudId(meta.id);
  const [typed, setTyped] = useState('');
  const [forever, setForever] = useState(false);
  const [dropAccount, setDropAccount] = useState(false);
  const vouchers = useMemo(() => book.get('SELECT COUNT(*) AS n FROM vouchers WHERE cancelled = 0').n, [book]);
  const [sure, setSure] = useState(false);
  const [wait, setWait] = useState(2);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sure) return;
    setWait(2);
    const t = setInterval(() => setWait((w) => (w > 0 ? w - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [sure]);

  const finish = async () => {
    setBusy(true); setErr('');
    try {
      const gone = await deleteCompany(onCloud ? typed : undefined, onCloud ? { forever, dropAccount } : undefined);
      if (onCloud && dropAccount) { showToast(`${gone} and your login deleted`, 'warn'); setTimeout(() => location.reload(), 800); return; }
      showToast(`${gone} deleted`, 'warn');
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title="Delete company" onClose={onClose} width={480}>
      <div className="form">
        <p style={{ margin: 0 }}>
          Are you sure you want to delete <strong>{c.name}</strong>
          {vouchers ? <> and its <strong>{vouchers}</strong> vouchers</> : ''}?
        </p>
        <p className="muted small" style={{ margin: 0 }}>
          {onCloud ? (forever || dropAccount ? 'It is removed from Karobar cloud for everyone, with its daily backups, now. This can’t be undone — download a full backup first if you may need it.' : 'Everyone loses access now. It waits 30 days under “Deleted companies” on the company list, where you can restore it; after that it is removed for good.') : window.karobar ? 'The file goes to the Recycle Bin, so it can be restored from there.' : 'This can’t be undone.'}
        </p>
        {onCloud && <label className="check"><input type="checkbox" checked={forever} onChange={(e) => setForever(e.target.checked)} /> Delete forever now (no 30 days to restore it)</label>}
        {onCloud && <label className="check"><input type="checkbox" checked={dropAccount} onChange={(e) => setDropAccount(e.target.checked)} /> Also delete my login ({'I have no other company'}) — the company can’t be restored then</label>}
        {onCloud && sure && <label>Type <b>{meta.name}</b> to confirm<input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></label>}
        {err && <div className="error">{err}</div>}
        <div className="actions">
          {!sure ? (
            <>
              <button className="ghost" autoFocus onClick={onClose}>No</button>
              <button className="danger ghost" onClick={() => setSure(true)}>Yes</button>
            </>
          ) : (
            <>
              <button className="ghost" onClick={onClose}>Keep company</button>
              <button className="danger solid" disabled={wait > 0 || busy || (onCloud && typed.trim().toLowerCase() !== meta.name.trim().toLowerCase())} onClick={finish}>
                {busy ? 'Deleting…' : wait > 0 ? `Delete permanently (${wait})` : 'Delete permanently'}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** Tally's Base Currency Information. Fixed for the Nepal build; only the printed symbol can change. */
function CurrencyPanel({ symbol, onSymbol, nepal = true }) {
  const [sample, setSample] = useState('1,23,45,67,890.50');
  const p = toPaisa(sample);
  const rows = [
    ['Formal name', CURRENCY.formalName],
    ['Number of decimal places', CURRENCY.decimals],
    ['Word after decimal', CURRENCY.fraction],
    ['Amounts grouped in', 'thousand, lakh, crore, arab, kharab'],
  ];
  return (
    <fieldset className="currency">
      <legend>Base currency</legend>
      <div className="cur-grid">
        <label>Symbol
          {nepal ? <select value={symbol} onChange={(e) => onSymbol(e.target.value)}>
            {CURRENCY.symbols.map((s) => <option key={s} value={s}>{s}</option>)}
          </select> : <input value={symbol} maxLength={6} onChange={(e) => onSymbol(e.target.value)} />}
        </label>
        {rows.map(([k, v]) => <div key={k} className="cur-fixed"><span>{k}</span><strong>{v}</strong></div>)}
      </div>
      <label>Try an amount
        <input value={sample} onChange={(e) => setSample(e.target.value)} />
      </label>
      <div className="cur-preview">
        {p === null ? <span className="muted">Not a number</span> : (
          <>
            <strong>{symbol} {money(p)}</strong>
            <span>{amountInWords(p)}</span>
          </>
        )}
      </div>
    </fieldset>
  );
}
