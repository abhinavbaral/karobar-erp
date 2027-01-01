// Accounts Info, as in Tally: Voucher Types, Multiple Ledgers, Multiple Groups.
import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useApp } from '../state/app.jsx';
import { Kbd, AmountInput, Empty, showForm, ModeSwitch } from '../components/ui.jsx';
import { GroupSelect } from '../components/LedgerForm.jsx';
import { useHotkeys, enterToNext } from '../components/keys.js';
import { VOUCHER_TYPES } from '../db/schema.js';
import { fyOf } from '../lib/nepdate.js';
import { money } from '../lib/money.js';

// ---------------- Voucher Types ----------------
const BLANK_VT = { id: null, name: '', base: 'sales', prefix: '', width: 4, startNo: 1, narration: '', active: true };
const vtForm = (t) => ({ id: t.id, name: t.name, base: t.base, prefix: t.prefix, width: t.width, startNo: t.start_no, narration: t.narration, active: !!t.active, system: !!t.system });

export function VoucherTypes() {
  const { book, version, showToast, workDate, mastersMode, setMastersMode } = useApp();
  const [f, setF] = useState(BLANK_VT);
  const [err, setErr] = useState('');
  const nameRef = useRef(null);
  const formRef = useRef(null);
  const types = useMemo(() => book.voucherTypes().map((t) => ({ ...t, used: book.vtypeUsage(t.id) })), [book, version]);
  const mayEdit = book.can('vtype.edit') && mastersMode === 'alter';
  const used = f.id ? types.find((t) => t.id === f.id)?.used || 0 : 0;
  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setErr(''); };
  const fresh = () => { setF(BLANK_VT); setErr(''); nameRef.current?.focus(); };
  const save = () => {
    try {
      book.saveVoucherType({ ...f, width: Number(f.width), startNo: Number(f.startNo) });
      showToast(`Voucher type “${f.name.trim()}” saved`);
      fresh();
    } catch (e) { setErr(e.message); }
  };
  useHotkeys({ 'Ctrl+s': () => mayEdit && save(), 'Ctrl+a': () => mayEdit && save() });

  const preview = (() => {
    const w = Number(f.width), s = Number(f.startNo);
    if (!f.prefix.trim() || !(w >= 1 && w <= 8) || !(s >= 1)) return '—';
    const t = { prefix: f.prefix.trim().toUpperCase(), width: w, start_no: s };
    const n = f.id && used ? book.nextNumber(f.id, fyOf(workDate)) : s;
    return book.formatNo(t, n);
  })();

  return (
    <div className="screen">
      <div className="screen-head"><h1>Voucher Types</h1><ModeSwitch mode={mastersMode} setMode={setMastersMode} show={book.can('vtype.edit')} /></div>
      <p className="muted">Switch off any kind you don’t use (Delivery Note, Physical Stock …) and it disappears from voucher entry. Make your own types on top of the built-in ones, such as <b>Cash Sales</b> or <b>Branch Sales</b>. Each type numbers its own vouchers with its own prefix, starting again every fiscal year. Pick the type at the top of the voucher screen.</p>
      <div className={mayEdit ? 'split' : ''}>
        <table className="grid">
          <thead><tr><th>Voucher type</th><th>Kind</th><th>Numbers</th><th className="num">Vouchers</th><th /></tr></thead>
          <tbody>
            {types.map((t) => (
              <tr key={t.id} className={`${t.active ? (t.system ? 'strong' : '') : 'quiet'} ${f.id === t.id ? 'row-hi' : ''}`}>
                <td style={{ paddingLeft: t.system ? 12 : 30 }}>{t.name}{!t.active && <span className="badge">Off</span>}</td>
                <td><span className={`tag t-${t.base}`}>{VOUCHER_TYPES[t.base].label}</span></td>
                <td className="mono">{book.formatNo(t, t.start_no)}</td>
                <td className="num">{t.used || ''}</td>
                <td>{mayEdit && <button className="link small" onClick={() => { flushSync(() => { setF(vtForm(t)); setErr(''); }); showForm(formRef.current); }}>Alter</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {mayEdit ? (
          <div ref={formRef} className="card form side-form" data-nav onKeyDown={enterToNext}>
            <h3>{f.id ? `Alter ${f.system ? 'predefined type' : 'voucher type'}` : 'Create voucher type'}</h3>
            <label>Name<input ref={nameRef} value={f.name} disabled={f.system} onChange={(e) => set({ name: e.target.value })} autoFocus placeholder="e.g. Branch Sales" /></label>
            <label>Kind of voucher
              <select value={f.base} disabled={!!f.id} onChange={(e) => set({ base: e.target.value })}>
                {Object.entries(VOUCHER_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <div className="row3">
              <label>Prefix<input value={f.prefix} disabled={!!used} maxLength={14} onChange={(e) => set({ prefix: e.target.value.toUpperCase() })} placeholder="BR-SI" /></label>
              <label>Digits<input type="number" min="1" max="8" value={f.width} disabled={!!used} onChange={(e) => set({ width: e.target.value })} /></label>
              <label>Starts at<input type="number" min="1" value={f.startNo} disabled={!!used} onChange={(e) => set({ startNo: e.target.value })} /></label>
            </div>
            <div className="muted small">{f.id && used ? 'Next number' : 'First number'}: <b className="mono">{preview}</b></div>
            {!!used && <p className="note small">This type has {used} voucher{used === 1 ? '' : 's'}, so its prefix, digits and starting number are locked. Numbers already printed on bills never change.</p>}
            <label>Default narration<input value={f.narration} onChange={(e) => set({ narration: e.target.value })} placeholder="Filled in on each new voucher (optional)" /></label>
            {(!f.system || VOUCHER_TYPES[f.base]?.optional) && (
              <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> In use (switched-off types are hidden when entering vouchers)</label>
            )}
            {err && <div className="error">{err}</div>}
            <div className="actions">
              {f.id && <button className="ghost" onClick={fresh}>New instead</button>}
              <button className="primary" onClick={save}>Save <Kbd>Ctrl+S</Kbd></button>
            </div>
          </div>
        ) : !book.can('vtype.edit') && (
          <div className="card"><p className="muted">Your role can see voucher types but not change them.</p></div>
        )}
      </div>
    </div>
  );
}

// ---------------- Multiple Ledgers / Groups: shared grid helpers ----------------
let rowSeq = 0;
const nextKey = () => `r${++rowSeq}`;

/** Grid state: existing rows (with their original values) plus blank rows; one blank row is always kept at the end. */
export function useGridRows(initial, blank) {
  const [rows, setRows] = useState(() => [...initial.map((r) => ({ ...r, key: nextKey(), orig: r })), { ...blank(), key: nextKey() }]);
  const setRow = (key, patch) => setRows((rs) => {
    const out = rs.map((r) => (r.key === key ? { ...r, ...patch } : r));
    const last = out[out.length - 1];
    if (!last.id && last.name.trim()) out.push({ ...blank(), key: nextKey() });
    return out;
  });
  return [rows, setRows, setRow];
}

export const changed = (r, fields) => !r.orig || fields.some((k) => (r[k] ?? '') !== (r.orig[k] ?? ''));

export function useGridSave(rowsRef, fields, saveAll, after) {
  const { showToast } = useApp();
  const [bad, setBad] = useState({}); // key -> message
  const [err, setErr] = useState('');
  const save = () => {
    const el = document.activeElement;
    if (el?.tagName === 'INPUT') { flushSync(() => el.blur()); el.focus(); }
    const send = rowsRef.current.filter((r) => (r.id || r.name.trim()) && changed(r, fields));
    if (!send.length) { showToast('Nothing changed', 'warn'); return; }
    try {
      const res = saveAll(send);
      setBad({}); setErr('');
      showToast([res.created && `${res.created} created`, res.altered && `${res.altered} altered`].filter(Boolean).join(', '));
      after();
    } catch (e) {
      const n = e.rows?.length || 0;
      setErr(n === 1 ? 'Fix the highlighted row. Nothing was saved.' : n > 1 ? `Fix the ${n} highlighted rows. Nothing was saved.` : e.message);
      setBad(Object.fromEntries((e.rows || []).map((x) => [send[x.row].key, x.message])));
    }
  };
  return { save, bad, err, clear: (key) => setBad((b) => { if (!b[key]) return b; const c = { ...b }; delete c[key]; return c; }) };
}

// ---------------- Multiple Ledgers ----------------
const LEDGER_FIELDS = ['name', 'group_id', 'opening', 'pan', 'address', 'phone'];

export function MultiLedgers() {
  const { book, version, mastersMode, setMastersMode } = useApp();
  const display = mastersMode === 'display';
  const [more, setMore] = useState(() => { try { return localStorage.getItem('kk.multiLedgerMore') === '1'; } catch { return false; } });
  const toggleMore = (on) => { setMore(on); try { localStorage.setItem('kk.multiLedgerMore', on ? '1' : '0'); } catch { /* not kept */ } };
  const ordered = useMemo(() => {
    const out = [];
    const walk = (g) => { out.push(g); g.children.forEach(walk); };
    [...book.groups().values()].filter((g) => !g.parent_id).forEach(walk);
    return out;
  }, [book, version]);
  const [groupId, setGroupId] = useState(() => book.groupByName('Sundry Debtors').id);
  const [gen, setGen] = useState(0); // bump to reload the grid
  return (
    <div className="screen">
      <div className="screen-head"><h1>Multiple Ledgers</h1><ModeSwitch mode={mastersMode} setMode={setMastersMode} /></div>
      <div className="toolbar">
        <label className="inline">Show ledgers under
          <select value={groupId} onChange={(e) => setGroupId(Number(e.target.value))}>
            <option value={0}>All groups</option>
            {ordered.map((g) => <option key={g.id} value={g.id}>{'\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}
          </select>
        </label>
        <label className="check small"><input type="checkbox" checked={more} onChange={(e) => toggleMore(e.target.checked)} /> Address &amp; phone</label>
        <span className="grow" />
        {!display && <span className="muted small">Type in the empty row to add more. Only changed rows are saved, all together.</span>}
      </div>
      <LedgerGrid key={`${groupId}:${gen}:${display}`} groupId={groupId} display={display} more={more} onSaved={() => setGen((n) => n + 1)} />
    </div>
  );
}

function LedgerGrid({ groupId, onSaved, display, more }) {
  const { book, confirm, showToast } = useApp();
  const mayAlter = book.can('ledger.alter') && !display;
  const mayCreate = book.can('ledger.create') && !display;
  const natureOf = (gid) => book.group(gid)?.nature;
  const defaultSide = (gid) => (['A', 'E'].includes(natureOf(gid)) ? 'Dr' : 'Cr');
  const initial = useMemo(() => {
    const ids = groupId ? new Set(book.groupSubtree(groupId)) : null;
    return book.ledgers().filter((l) => !ids || ids.has(l.group_id))
      .map((l) => ({ id: l.id, name: l.name, group_id: l.group_id, opening: l.opening, pan: l.pan || '', address: l.address || '', phone: l.phone || '', system: !!l.system }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const newGroup = groupId || book.groupByName('Sundry Debtors').id;
  const blank = () => ({ id: null, name: '', group_id: newGroup, opening: 0, pan: '', address: '', phone: '', side: defaultSide(newGroup) });
  const [rows, , setRow] = useGridRows(initial.map((r) => ({ ...r, side: r.opening > 0 ? 'Dr' : r.opening < 0 ? 'Cr' : defaultSide(r.group_id) })), blank);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const { save, bad, err, clear } = useGridSave(rowsRef, LEDGER_FIELDS, (send) => book.saveLedgers(send.map(({ id, name, group_id, opening, pan, address, phone }) => ({ id, name, group_id, opening, pan, address, phone }))), onSaved);
  useHotkeys(display ? {} : { 'Ctrl+s': save, 'Ctrl+a': save });
  const shownRows = rows.filter((r) => r.id || mayCreate);

  const edit = (r, patch) => { clear(r.key); setRow(r.key, patch); };
  const remove = async (r) => {
    const why = book.ledgerDeleteBlock(r.id);
    if (why) { showToast(why, 'warn'); return; }
    const extra = pending ? ' Unsaved changes on this page will be lost.' : '';
    if (!(await confirm(`Delete the ledger “${r.orig.name}”?${extra}`, 'Delete ledger'))) return;
    try {
      book.deleteLedger(r.id);
      showToast(`Ledger “${r.orig.name}” deleted`);
      onSaved();
    } catch (e) { showToast(e.message, 'warn'); }
  };
  const setAmount = (r, paisa, side = r.side) => edit(r, { opening: side === 'Dr' ? paisa : -paisa, side });

  // opening difference across the whole company, with this grid's edits applied
  const shown = new Map(rows.filter((r) => r.id).map((r) => [r.id, r.opening]));
  const diff = book.ledgers().reduce((s, l) => s + (shown.has(l.id) ? shown.get(l.id) : l.opening), 0)
    + rows.filter((r) => !r.id && r.name.trim()).reduce((s, r) => s + r.opening, 0);
  const pending = rows.filter((r) => (r.id || r.name.trim()) && changed(r, LEDGER_FIELDS)).length;

  return (
    <>
      <div className="grid-scroll">
      <table className={`grid compact multi ${more ? 'wide' : ''}`} data-nav onKeyDown={enterToNext}>
        <thead><tr><th style={{ width: 40 }}>#</th><th style={{ minWidth: 220 }}>Ledger name</th><th style={{ width: 230 }}>Under</th><th className="num" style={{ width: 150 }}>Opening balance</th><th style={{ width: 78 }}>Dr/Cr</th><th style={{ width: 120 }}>PAN</th>{more && <><th style={{ width: 200 }}>Address</th><th style={{ width: 130 }}>Phone</th></>}{!display && <th style={{ width: 70 }} />}</tr></thead>
        <tbody>
          {shownRows.map((r, i) => {
            const locked = r.id && !mayAlter;
            return (
              <tr key={r.key} className={`${bad[r.key] ? 'bad' : ''} ${changed(r, LEDGER_FIELDS) && (r.id || r.name.trim()) ? 'edited' : ''}`} title={bad[r.key] || ''}>
                <td className="muted">{r.id ? i + 1 : '+'}</td>
                <td><input aria-label="Ledger name" value={r.name} disabled={locked} onChange={(e) => edit(r, { name: e.target.value })} placeholder={r.id ? '' : 'New ledger…'} autoFocus={i === 0 && !r.id} />
                  {bad[r.key] && <div className="row-err">{bad[r.key]}</div>}</td>
                <td>{r.system ? <span className="muted">{book.group(r.group_id).name}</span>
                  : <GroupSelect book={book} value={r.group_id} onChange={(g) => edit(r, { group_id: g, ...(r.opening ? {} : { side: defaultSide(g) }) })} />}</td>
                <td>{locked ? <span className="num-text">{money(Math.abs(r.opening))}</span>
                  : <AmountInput aria-label="Opening balance" value={Math.abs(r.opening)} onChange={(p) => setAmount(r, p)} />}</td>
                <td><select aria-label="Debit or credit" value={r.side} disabled={locked} onChange={(e) => setAmount(r, Math.abs(r.opening), e.target.value)}><option>Dr</option><option>Cr</option></select></td>
                <td><input aria-label="PAN" value={r.pan} disabled={locked} maxLength={9} inputMode="numeric" onChange={(e) => edit(r, { pan: e.target.value.replace(/\D/g, '') })} /></td>
                {more && <>
                  <td><input aria-label="Address" value={r.address} disabled={locked} onChange={(e) => edit(r, { address: e.target.value })} /></td>
                  <td><input aria-label="Phone" value={r.phone} disabled={locked} inputMode="tel" onChange={(e) => edit(r, { phone: e.target.value })} /></td>
                </>}
                {!display && <td>{r.id && !r.system && mayAlter && <button className="link small danger-link" onClick={() => remove(r)}>Delete</button>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      <div className="grid-foot">
        <span className={diff ? 'warn-text' : 'muted'}>Opening balance difference (whole company): <b>{diff ? `${money(Math.abs(diff))} ${diff > 0 ? 'Dr' : 'Cr'}` : 'none'}</b></span>
        <span className="grow" />
        {err && <span className="error inline-err">{err}</span>}
        {!display && <button className="primary" onClick={save} disabled={!pending}>Save {pending ? `${pending} row${pending === 1 ? '' : 's'}` : ''} <Kbd>Ctrl+S</Kbd></button>}
      </div>
    </>
  );
}

// ---------------- Multiple Groups ----------------
const GROUP_FIELDS = ['name', 'parent_id'];

/** Groups in tree order with their depth, optionally only those under one group */
function groupsInOrder(book, underId) {
  const out = [];
  const walk = (g) => { out.push(g); g.children.forEach(walk); };
  if (underId) book.group(underId).children.forEach(walk);
  else [...book.groups().values()].filter((g) => !g.parent_id).forEach(walk);
  return out;
}

export function MultiGroups() {
  const { book, version, mastersMode, setMastersMode } = useApp();
  const display = mastersMode === 'display';
  const [underId, setUnderId] = useState(0);
  const [gen, setGen] = useState(0);
  const all = useMemo(() => groupsInOrder(book, 0), [book, version]);
  return (
    <div className="screen">
      <div className="screen-head"><h1>Multiple Groups</h1><ModeSwitch mode={mastersMode} setMode={setMastersMode} /></div>
      <div className="toolbar">
        <label className="inline">Show groups under
          <select value={underId} onChange={(e) => setUnderId(Number(e.target.value))}>
            <option value={0}>All groups</option>
            {all.map((g) => <option key={g.id} value={g.id}>{'\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}
          </select>
        </label>
        <span className="grow" />
        <span className="muted small">Built-in groups are shown but can’t change. A new group takes its nature from the group it sits under.</span>
      </div>
      <GroupGrid key={`${underId}:${gen}:${display}`} underId={underId} display={display} reload={() => setGen((n) => n + 1)} />
    </div>
  );
}

function GroupGrid({ underId, reload, display }) {
  const { book, confirm, showToast } = useApp();
  const mayEdit = book.can('group.edit') && !display;
  const list = useMemo(() => groupsInOrder(book, underId), []); // eslint-disable-line react-hooks/exhaustive-deps
  const depth0 = underId ? book.group(underId).depth + 1 : 0;
  const newParent = underId || book.groupByName('Sundry Debtors').id;
  const [rows, , setRow] = useGridRows(
    list.map((g) => ({ id: g.id, name: g.name, parent_id: g.parent_id, system: !!g.system, depth: g.depth - depth0 })),
    () => ({ id: null, name: '', parent_id: newParent, depth: 0 }),
  );
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const { save, bad, err, clear } = useGridSave(rowsRef, GROUP_FIELDS, (send) => book.saveGroups(send.map(({ id, name, parent_id }) => ({ id, name, parent_id }))), reload);
  useHotkeys(mayEdit ? { 'Ctrl+s': save, 'Ctrl+a': save } : {});
  const edit = (r, patch) => { clear(r.key); setRow(r.key, patch); };
  const pending = rows.filter((r) => (r.id || r.name.trim()) && changed(r, GROUP_FIELDS)).length;

  const remove = async (r) => {
    const why = book.groupDeleteBlock(r.id);
    if (why) { showToast(why, 'warn'); return; }
    const extra = pending ? ' Unsaved changes on this page will be lost.' : '';
    if (!(await confirm(`Delete the group “${r.orig.name}”?${extra}`, 'Delete group'))) return;
    try {
      book.deleteGroup(r.id);
      showToast(`Group “${r.orig.name}” deleted`);
      reload();
    } catch (e) { showToast(e.message, 'warn'); }
  };

  return (
    <>
      {underId > 0 && list.length === 0 && <Empty>No groups under {book.group(underId).name} yet. Type in the row below to make some.</Empty>}
      <table className="grid compact multi" data-nav onKeyDown={enterToNext}>
        <thead><tr><th style={{ width: 40 }}>#</th><th style={{ minWidth: 220 }}>Group name</th><th style={{ width: 280 }}>Under</th><th style={{ width: 96 }} /></tr></thead>
        <tbody>
          {rows.filter((r) => r.id || mayEdit).map((r, i) => {
            if (r.system) {
              return (
                <tr key={r.key} className="builtin">
                  <td className="muted">{i + 1}</td>
                  <td style={{ paddingLeft: 13 + r.depth * 16 }}>{r.name}</td>
                  <td className="muted">{r.parent_id ? book.group(r.parent_id).name : 'Primary'}</td>
                  <td><span className="badge">Built-in</span></td>
                </tr>
              );
            }
            const locked = !mayEdit;
            return (
              <tr key={r.key} className={`${bad[r.key] ? 'bad' : ''} ${changed(r, GROUP_FIELDS) && (r.id || r.name.trim()) ? 'edited' : ''}`}>
                <td className="muted">{r.id ? i + 1 : '+'}</td>
                <td style={{ paddingLeft: 6 + r.depth * 16 }}>
                  {locked ? <span className="num-text" style={{ textAlign: 'left' }}>{r.name}</span>
                    : <input aria-label="Group name" value={r.name} onChange={(e) => edit(r, { name: e.target.value })} placeholder={r.id ? '' : 'New group…'} />}
                  {bad[r.key] && <div className="row-err">{bad[r.key]}</div>}
                </td>
                <td>{locked ? <span className="muted">{book.group(r.parent_id).name}</span>
                  : <GroupSelect book={book} value={r.parent_id} onChange={(g) => edit(r, { parent_id: g })} exclude={r.id ? book.groupSubtree(r.id) : []} />}</td>
                <td>{r.id && mayEdit && <button className="link small danger-link" onClick={() => remove(r)}>Delete</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {mayEdit && (
        <div className="grid-foot">
          <span className="grow" />
          {err && <span className="error inline-err">{err}</span>}
          <button className="primary" onClick={save} disabled={!pending}>Save {pending ? `${pending} row${pending === 1 ? '' : 's'}` : ''} <Kbd>Ctrl+S</Kbd></button>
        </div>
      )}
    </>
  );
}
