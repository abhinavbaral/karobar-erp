import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AmountInput, Kbd, Modal } from './ui.jsx';
import { enterToNext, useHotkeys } from './keys.js';
import { useApp } from '../state/app.jsx';
import { COUNTRIES, HOME_COUNTRY } from '../lib/countries.js';
import { currencyOfCountry, CURRENCIES } from '../lib/currencies.js';

/**
 * Type-to-filter group chooser. Empty, it lists the whole tree; type "s" and only groups starting with S show,
 * "sa" narrows to Sales Accounts, and so on. If nothing starts with it, later words are searched. ↑ ↓ to move,
 * Enter or Tab to choose, Esc to go back to what was chosen.
 * The list floats above the page so table cells and scrolling panels can't clip it.
 */
export function GroupSelect({ book, value, onChange, id, exclude = [], autoFocus }) {
  const all = useMemo(() => {
    const out = [];
    const walk = (g) => { out.push(g); g.children.forEach(walk); };
    [...book.groups().values()].filter((g) => !g.parent_id).forEach(walk);
    return out.filter((g) => !exclude.includes(g.id));
  }, [book, exclude.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = value ? book.group(value) : null;
  const [text, setText] = useState(selected?.name || '');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [box, setBox] = useState(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => { if (!open) setText(selected?.name || ''); }, [selected?.name, open]);

  const q = text.trim().toLowerCase();
  const typed = q && !(selected && q === selected.name.toLowerCase());
  const options = useMemo(() => {
    if (!typed) return all;
    const starts = all.filter((g) => g.name.toLowerCase().startsWith(q));
    if (starts.length) return starts;
    // nothing starts with it: look at later words instead ("debt" finds Sundry Debtors)
    return all.filter((g) => g.name.toLowerCase().split(/[\s(&/-]+/).some((w) => w && w.startsWith(q)));
  }, [all, q, typed]);

  // start on the chosen group when opening, on the first match while typing
  useEffect(() => {
    const i = !typed && selected ? options.findIndex((g) => g.id === selected.id) : 0;
    setHi(Math.max(i, 0));
  }, [q, open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { listRef.current?.children[hi]?.scrollIntoView({ block: 'nearest' }); }, [hi, open]);

  // place the floating list under the box; close it if the page scrolls away
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = inputRef.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 8;
      const up = below < 200 && r.top > below;
      setBox({ left: r.left, width: Math.max(r.width, 240), ...(up ? { bottom: window.innerHeight - r.top + 2, maxHeight: Math.min(320, r.top - 8) } : { top: r.bottom + 2, maxHeight: Math.min(320, below) }) });
    };
    place();
    const onScroll = (e) => { if (!listRef.current?.contains(e.target)) place(); };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', place); };
  }, [open]);

  const choose = (g) => {
    if (g && g.id !== value) onChange(g.id);
    setText(g ? g.name : selected?.name || '');
    setOpen(false);
  };

  return (
    <div className="picker group-picker">
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-label="Under group"
        autoComplete="off"
        autoFocus={autoFocus}
        value={text}
        placeholder="Type to find a group…"
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onFocus={(e) => { setOpen(true); e.target.select(); }}
        onClick={() => setOpen(true)}
        onBlur={() => {
          const exact = all.find((g) => g.name.toLowerCase() === q);
          choose(exact || null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else setHi((h) => Math.min(h + 1, options.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Escape' && open) { e.stopPropagation(); e.preventDefault(); setOpen(false); setText(selected?.name || ''); }
          else if (e.key === 'Enter') {
            if (open && options[hi]) choose(options[hi]); // and let the form move to the next field
            else if (!selected) { e.preventDefault(); e.stopPropagation(); }
          } else if (e.key === 'Tab' && open && typed && options[hi]) choose(options[hi]);
        }}
      />
      {open && box && (
        <div className="picker-list floating" ref={listRef} style={{ position: 'fixed', ...box }} onMouseDown={(e) => e.preventDefault()}>
          {options.length === 0 && <div className="picker-empty">No group matches “{text.trim()}”.</div>}
          {options.map((g, i) => (
            <div key={g.id} role="option" aria-selected={i === hi}
              className={`picker-item ${i === hi ? 'hi' : ''} ${g.id === value ? 'chosen' : ''}`}
              onMouseEnter={() => setHi(i)} onClick={() => choose(g)}>
              <span style={{ paddingLeft: typed ? 0 : g.depth * 14 }}>{g.name}</span>
              {typed && g.parent_id ? <span className="muted small">{book.group(g.parent_id).name}</span> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const PROVINCES = ['Koshi', 'Madhesh', 'Bagmati', 'Gandaki', 'Lumbini', 'Karnali', 'Sudurpashchim'];

/** Create or alter a ledger. Used as a full screen and inside the Alt+C popup. */
export function LedgerForm({ book, initial = {}, onSaved, onCancel, showToast }) {
  const HOME = book.company().country || HOME_COUNTRY; // the company's own country
  const [f, setF] = useState({
    id: initial.id, name: initial.name || '', group_id: initial.group_id || null,
    pan: initial.pan || '', phone: initial.phone || '', address: initial.address || '',
    billwise: initial.id ? !!initial.billwise : null, // null: decided by the group (on for parties)
    credit_days: initial.credit_days ? String(initial.credit_days) : '',
    check_credit: !!initial.check_credit,
    country: initial.country || HOME,
    province: initial.province || '', mailing_name: initial.mailing_name || '',
    active: initial.id ? initial.active !== 0 : true,
    tds_rate: initial.tds_rate ? String(initial.tds_rate) : '', tds_nature: initial.tds_nature || '',
    interest_pct: initial.interest_pct ? String(initial.interest_pct) : '',
  });
  const nature = f.group_id ? book.group(f.group_id)?.nature : 'A';
  const [amt, setAmt] = useState(Math.abs(initial.opening || 0));
  const [side, setSide] = useState(initial.opening ? (initial.opening > 0 ? 'Dr' : 'Cr') : null);
  const effSide = side || (nature === 'A' || nature === 'E' ? 'Dr' : 'Cr');
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? e.target.value : e });
  const billwiseOn = f.billwise ?? true;
  // the overdue warning is about selling to someone, so it only applies to customers (debtors)
  const isDebtor = !!f.group_id && book.groupSubtree(book.groupByName('Sundry Debtors').id).includes(f.group_id);
  const abroad = f.country.trim() && f.country.trim().toLowerCase() !== HOME.toLowerCase();
  const [rate, setRate] = useState('');
  const [skipRate, setSkipRate] = useState(false);
  const countryRef = useRef(null);
  const isPartyGroup = f.group_id && ['Sundry Debtors', 'Sundry Creditors'].some((n) => book.groupSubtree(book.groupByName(n).id).includes(f.group_id));
  // a party abroad: if its currency has no rate yet, ask for one here (never for Nepal)
  const code = isPartyGroup ? currencyOfCountry(f.country.trim()) : null;
  const needsRate = !!code && !book.rateOn(code, book.company().books_from);

  const save = () => {
    if (needsRate && !skipRate) {
      const r = Number(rate);
      if (!rate || !(r > 0)) { setErr(`Enter the rate for ${code} (NPR for 1 ${code}), or choose “Set it later”.`); return; }
    }
    try {
      if (needsRate && !skipRate) book.saveRate(code, book.company().books_from, Number(rate));
      const id = book.saveLedger({
        ...f, opening: effSide === 'Dr' ? amt : -amt,
        check_credit: isDebtor && f.check_credit,
        billwise: isPartyGroup ? billwiseOn : (initial.id ? !!initial.billwise : false),
        credit_days: f.credit_days === '' ? 0 : Number(f.credit_days),
      });
      showToast?.(`Ledger “${f.name.trim()}” saved`);
      onSaved(id);
    } catch (e) {
      setErr(e.message);
    }
  };
  // handled on the container (not globally) so it also works inside a popup
  const saveRef = useRef(save);
  saveRef.current = save;
  const onKeyDown = (e) => {
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'a' || k === 'enter')) {
      e.preventDefault(); e.stopPropagation();
      const el = document.activeElement;
      if (el?.tagName === 'INPUT') { flushSync(() => el.blur()); el.focus(); } // commit the field being typed in
      saveRef.current();
      return;
    }
    enterToNext(e);
  };

  return (
    <div className="form" data-nav onKeyDown={onKeyDown}>
      <label>Name<input autoFocus value={f.name} onChange={set('name')} /></label>
      <label>Under<GroupSelect book={book} value={f.group_id} onChange={(v) => setF({ ...f, group_id: v })} /></label>
      <div className="row2">
        <label>Opening balance<AmountInput value={amt} onChange={setAmt} /></label>
        <label className="narrow">Dr / Cr
          <select value={effSide} onChange={(e) => setSide(e.target.value)}>
            <option>Dr</option><option>Cr</option>
          </select>
        </label>
      </div>
      {isPartyGroup && (
        <>
          <div className="row2">
            <label>Address<input value={f.address} onChange={set('address')} /></label>
            <label>Country
              <input ref={countryRef} list="kk-countries" value={f.country} onChange={set('country')} onFocus={(e) => e.target.select()}
                onBlur={() => { const t = f.country.trim(); const hit = COUNTRIES.find((c) => c.toLowerCase() === t.toLowerCase()); setF((x) => ({ ...x, country: hit || t || HOME })); }} />
              <datalist id="kk-countries">{COUNTRIES.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
          </div>
          {needsRate && !skipRate && (
            <div className="rate-ask">
              <div><b>{f.country.trim()}</b> uses {CURRENCIES[code].name} ({code}), and no {code} rate is set yet. Amounts for this party will show in {code} too.</div>
              <div className="rate-ask-row">
                <label>1 {code} =<span className="with-unit"><input className="num" inputMode="decimal" autoFocus value={rate} placeholder={code === 'INR' ? '1.60' : 'e.g. 136.50'} onChange={(e) => { setErr(''); setRate(e.target.value.replace(/[^\d.]/g, '')); }} /><span>NPR</span></span></label>
                <button type="button" className="link small" onClick={() => { setSkipRate(true); setErr(''); requestAnimationFrame(() => countryRef.current?.focus()); }}>Set it later</button>
              </div>
              <span className="muted small">Saved in Currencies &amp; rates from the first day of the books; add newer rates there any time.</span>
            </div>
          )}
          <div className="row2">
            <label>Mailing name<input value={f.mailing_name} placeholder={f.name || 'Name on letters and bills'} onChange={set('mailing_name')} /></label>
            {abroad ? <span /> : <label>Province<select value={f.province} onChange={set('province')}>
              <option value="">Not applicable</option>{PROVINCES.map((p) => <option key={p}>{p}</option>)}</select></label>}
          </div>
          <div className="row2">
            <label>{abroad ? 'Tax ID (their country)' : 'PAN / VAT no.'}<input value={f.pan} onChange={set('pan')} /></label>
            <label>Phone<input value={f.phone} onChange={set('phone')} /></label>
          </div>
          <fieldset className="billwise-box">
            <label className="check"><input type="checkbox" checked={billwiseOn} onChange={(e) => setF({ ...f, billwise: e.target.checked })} /> Keep track bill by bill</label>
            {billwiseOn && (
              <>
                <div className="row2">
                  <label>Default credit period
                    <span className="with-unit"><input inputMode="numeric" value={f.credit_days} placeholder="0" onChange={(e) => setF({ ...f, credit_days: e.target.value.replace(/\D/g, '').slice(0, 4) })} /><span>days</span></span>
                  </label>
                  {isDebtor
                    ? <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.check_credit} onChange={(e) => setF({ ...f, check_credit: e.target.checked })} /> Warn on a new sale if bills are overdue</label>
                    : <span />}
                </div>
                <p className="muted small" style={{ margin: 0 }}>{isDebtor
                  ? 'Each sale becomes its own bill, due after the credit period. Receipts settle chosen bills; Outstandings shows what is overdue.'
                  : 'Each purchase becomes its own bill (by the supplier’s bill no.), due after the credit period. Payments settle chosen bills; Outstandings shows what you owe and when.'}</p>
              </>
            )}
            {initial.id && !initial.billwise && billwiseOn && <p className="note small">Bills will be built from this ledger’s past vouchers, oldest first.</p>}
            {initial.id && initial.billwise && !billwiseOn && <p className="note small">Its bill details will be removed. Balances don’t change.</p>}
          </fieldset>
        </>
      )}
      {f.group_id && (nature === 'E' || isPartyGroup) && (
        <div className="row2">
          {nature === 'E' || !isDebtor ? <label>TDS rate (when paying this)
            <span className="with-unit"><input className="num" inputMode="decimal" value={f.tds_rate} placeholder="0" onChange={(e) => setF({ ...f, tds_rate: e.target.value.replace(/[^\d.]/g, '') })} /><span>%</span></span></label> : <span />}
          {nature === 'E' || !isDebtor ? <label>TDS for<select value={f.tds_nature} onChange={set('tds_nature')}><option value="">—</option>{['Rent', 'Service fee', 'Commission', 'Contract', 'Interest', 'Salary', 'Transport', 'Other'].map((x) => <option key={x}>{x}</option>)}</select></label> : null}
          {isDebtor && <label>Interest on overdue bills
            <span className="with-unit"><input className="num" inputMode="decimal" value={f.interest_pct} placeholder="0" onChange={(e) => setF({ ...f, interest_pct: e.target.value.replace(/[^\d.]/g, '') })} /><span>% a year</span></span></label>}
        </div>
      )}
      {initial.id && !initial.system && (
        <label className="check in-use">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
          In use <span className="muted small">— untick to hide it from new vouchers; its history stays in every report</span>
        </label>
      )}
      {err && <div className="error">{err}</div>}
      <div className="actions">
        {onCancel && <button className="ghost" onClick={onCancel}>Cancel</button>}
        <button className="primary" onClick={save} data-focus>Save <Kbd>Ctrl+S</Kbd></button>
      </div>
    </div>
  );
}

/**
 * "Ledger Alteration" popup, opened with Ctrl+Enter (or ✎ Alter) from a ledger dropdown on a voucher.
 * Alt+D deletes it, if no voucher uses it. onClose(result): 'saved', 'deleted' or nothing.
 */
export function LedgerAlterModal({ id, onClose }) {
  const { book, showToast, confirm } = useApp();
  const initial = book.ledger(id);
  const block = initial ? book.ledgerDeleteBlock(id) : null;
  const remove = async () => {
    if (block) { showToast(block, 'warn'); return; }
    if (!(await confirm(`Delete the ledger “${initial.name}”?`, 'Delete ledger'))) return;
    try {
      book.deleteLedger(id);
      showToast(`Ledger “${initial.name}” deleted`);
      onClose('deleted');
    } catch (e) { showToast(e.message, 'warn'); }
  };
  useHotkeys({ 'Alt+d': remove }, { prio: 11 });
  if (!initial) return null;
  return (
    <Modal title="Ledger Alteration" onClose={() => onClose()}>
      <LedgerForm book={book} initial={initial} showToast={showToast} onSaved={() => onClose('saved')} onCancel={() => onClose()} />
      <div className="ledger-delete">
        {block
          ? <p className="muted small">{block}</p>
          : <><p className="muted small">No voucher uses this ledger, so it can be deleted.</p>
              <button className="ghost danger-ghost" onClick={remove}>Delete ledger <Kbd>Alt+D</Kbd></button></>}
      </div>
    </Modal>
  );
}
