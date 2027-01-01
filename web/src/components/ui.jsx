import { formatForeign, rateText } from '../lib/currencies.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useHotkeys } from './keys.js';
import { toBS, parseBS, todayIso, addDays } from '../lib/nepdate.js';
import { money, drcr, toPaisa, paisaToInput } from '../lib/money.js';

export function Modal({ title, onClose, children, width = 520 }) {
  useHotkeys({ Escape: () => onClose() }, { block: true });
  const ref = useRef(null);
  useEffect(() => {
    const body = ref.current?.querySelector('.modal-body');
    if (body?.contains(document.activeElement)) return; // a field already took focus (autoFocus)
    (body?.querySelector('input, select, textarea, button') || ref.current?.querySelector('button'))?.focus();
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }} ref={ref} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">Esc</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Kbd({ children }) {
  return <kbd>{children}</kbd>;
}

export function Amount({ value, dc = false, blankZero = true }) {
  if (!value && blankZero) return <span className="muted" />;
  return <span className={value < 0 ? 'cr' : ''}>{dc ? drcr(value) : money(value)}</span>;
}

/** Bikram Sambat date field. value / onChange use AD ISO. Up/Down arrows move a day. */
export function DateInput({ value, onChange, autoFocus, id, label }) {
  const [text, setText] = useState(toBS(value));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(toBS(value)); setBad(false); }, [value]);

  const commit = () => {
    const iso = parseBS(text, value || todayIso());
    if (iso) { setBad(false); if (iso !== value) onChange(iso); else setText(toBS(iso)); return true; }
    setBad(true);
    return false;
  };
  const shift = (n) => onChange(addDays(value || todayIso(), n));
  const ad = value ? new Date(`${value}T00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return (
    <div className="date-input">
      <input
        id={id}
        aria-label={label || 'Date (BS)'}
        className={bad ? 'bad' : ''}
        value={text}
        autoFocus={autoFocus}
        placeholder="2083-09-04"
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !commit()) { e.preventDefault(); e.stopPropagation(); }
          if (e.key === 'ArrowUp') { e.preventDefault(); shift(1); }
          if (e.key === 'ArrowDown') { e.preventDefault(); shift(-1); }
        }}
      />
      <span className="hint">{bad ? 'Not a valid BS date' : ad}</span>
    </div>
  );
}

/** Rupee amount field. value / onChange use paisa. Accepts =maths like =1200*3. */
export function AmountInput({ value, onChange, ...rest }) {
  const [text, setText] = useState(paisaToInput(value));
  const [focused, setFocused] = useState(false);
  const ref = useRef(null);
  const typed = useRef(false);
  // follow the value until the user types here: Enter from Rate lands on Amount before the new amount arrives
  useEffect(() => {
    if (!focused || !typed.current) {
      setText(paisaToInput(value));
      if (focused) requestAnimationFrame(() => { if (document.activeElement === ref.current) ref.current.select(); });
    }
  }, [value, focused]);
  // select right after the raw number replaces the formatted one, before the next keystroke
  useLayoutEffect(() => { if (focused && document.activeElement === ref.current) ref.current.select(); }, [focused]);
  const commit = () => {
    const p = toPaisa(text);
    if (p === null) { setText(paisaToInput(value)); return; }
    if (p !== value) onChange(Math.abs(p));
    setText(paisaToInput(Math.abs(p)));
  };
  return (
    <input
      {...rest}
      ref={ref}
      className={`num ${rest.className || ''}`}
      inputMode="decimal"
      value={focused ? text : value ? money(value) : ''}
      onChange={(e) => { typed.current = true; setText(e.target.value); }}
      onFocus={() => { typed.current = false; setFocused(true); setText(paisaToInput(value)); }}
      onBlur={() => { if (typed.current) commit(); setFocused(false); typed.current = false; }}
      onKeyDown={(e) => { if (e.key === 'Enter' && typed.current) commit(); rest.onKeyDown?.(e); }}
    />
  );
}

/**
 * Type-ahead ledger chooser, like Tally's "List of Ledger Accounts".
 * Alt+C inside it creates a ledger without leaving the screen.
 */
export function LedgerPicker({
  book, version, value, onChange, filter, placeholder = 'Type to search ledger…', autoFocus,
  onEmptyEnter, onCreate, onAlter, inputRef, label, includeInactive = false,
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const ref = useRef(null);
  const setRef = (el) => {
    ref.current = el;
    if (typeof inputRef === 'function') inputRef(el);
    else if (inputRef) inputRef.current = el;
  };
  const listRef = useRef(null);

  const all = useMemo(() => {
    const groups = book.groups();
    // ledgers marked not in use stay out of entry (reports pass includeInactive to find them)
    return book.ledgers().filter((l) => (includeInactive || l.active !== 0 || l.id === value) && (!filter || filter(l)))
      .map((l) => ({ ...l, groupName: groups.get(l.group_id)?.name }));
  }, [book, version, filter, includeInactive]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = all.find((l) => l.id === value) || (value ? book.ledger(value) : null);
  useEffect(() => { if (!open) setText(selected?.name || ''); }, [selected?.name, open]); // eslint-disable-line

  const options = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q || (selected && q === selected.name.toLowerCase())) {
      const top = all.slice(0, 60);
      return selected && !top.some((l) => l.id === selected.id) ? [selected, ...top.slice(0, 59)] : top;
    }
    const starts = all.filter((l) => l.name.toLowerCase().startsWith(q));
    const words = all.filter((l) => !starts.includes(l) && l.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)));
    const has = all.filter((l) => !starts.includes(l) && !words.includes(l) && l.name.toLowerCase().includes(q));
    return [...starts, ...words, ...has].slice(0, 60);
  }, [all, text, selected]);

  useEffect(() => {
    const i = selected ? options.findIndex((o) => o.id === selected.id) : -1;
    setHi(i > 0 ? i : 0);
  }, [text, open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    listRef.current?.children[hi]?.scrollIntoView({ block: 'nearest' });
  }, [hi, open]);

  const choose = (l) => {
    onChange(l ? l.id : null);
    setText(l ? l.name : '');
    setOpen(false);
  };
  // the last row of the list: "+ Create new ledger" (same as Alt+C), for those who use the mouse
  const createAt = onCreate ? options.length : -1;
  const create = () => {
    setOpen(false);
    onCreate(text.trim() === (selected?.name || '') ? '' : text.trim(), (id) => { onChange(id); requestAnimationFrame(() => ref.current?.focus()); });
  };

  // TallyPrime: Ctrl+Enter alters the highlighted master; the popup has Alt+D to delete it
  const alter = (id) => {
    if (!id || !onAlter) return;
    setOpen(false);
    onAlter(id, (result) => {
      if (result === 'deleted' && id === value) { onChange(null); setText(''); }
      requestAnimationFrame(() => ref.current?.focus());
    });
  };
  const alterTarget = () => (open && hi < options.length && options[hi] ? options[hi].id : selected?.id);

  return (
    <div className="picker">
      <input
        ref={setRef}
        aria-label={label || placeholder}
        value={text}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        // the list stays shut on arriving in the box: it opens on typing, ↓ or a click
        onFocus={(e) => e.target.select()}
        onMouseDown={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          const exact = all.find((l) => l.name.toLowerCase() === text.trim().toLowerCase());
          if (exact && exact.id !== value) choose(exact);
          else if (!text.trim() && value) onChange(null);
          else setText(selected?.name || '');
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else setHi((h) => Math.min(h + 1, onCreate ? options.length : options.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Escape' && open && text === (selected?.name || '')) { e.stopPropagation(); setOpen(false); }
          else if (e.key === 'Escape' && open && text !== (selected?.name || '')) { e.stopPropagation(); setOpen(false); setText(selected?.name || ''); }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onAlter) { e.preventDefault(); e.stopPropagation(); alter(alterTarget()); }
          else if (e.key === 'Enter') {
            if (!text.trim()) {
              if (onEmptyEnter) { e.preventDefault(); e.stopPropagation(); onChange(null); onEmptyEnter(); }
              return; // let the form move on
            }
            const unchanged = selected && text.trim().toLowerCase() === selected.name.toLowerCase();
            if (open && hi === createAt) { e.preventDefault(); e.stopPropagation(); create(); return; }
            if (unchanged) setOpen(false); // keep what is already chosen
            else if (open && options[hi]) choose(options[hi]);
            else if (!selected) { e.preventDefault(); e.stopPropagation(); }
          } else if (e.key === 'Tab' && open && text.trim() && options[hi]) choose(options[hi]);
          else if (e.altKey && e.key.toLowerCase() === 'c' && onCreate) {
            e.preventDefault(); e.stopPropagation();
            create();
          }
        }}
      />
      {open && (
        <div className="picker-list" ref={listRef} onMouseDown={(e) => e.preventDefault()}>
          {options.length === 0 && <div className="picker-empty">No match.</div>}
          {options.map((l, i) => (
            <div key={l.id} className={`picker-item ${i === hi ? 'hi' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => choose(l)}>
              <span>{l.name}</span>
              <span className="picker-right">
                <span className="muted small">{l.active === 0 ? 'not in use · ' : ''}{l.groupName}</span>
                {onAlter && <button type="button" tabIndex={-1} className="picker-alter" title="Alter this ledger (Ctrl+Enter)" onClick={(e) => { e.stopPropagation(); alter(l.id); }}>✎ Alter</button>}
              </span>
            </div>
          ))}
          {onCreate && (
            <div className={`picker-item picker-create ${hi === createAt ? 'hi' : ''}`} onMouseEnter={() => setHi(createAt)} onClick={create}>
              <span>+ Create new ledger{text.trim() && text.trim() !== selected?.name && !options.some((o) => o.name.toLowerCase() === text.trim().toLowerCase()) ? <> “{text.trim()}”</> : ''}</span>
              <Kbd>Alt+C</Kbd>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A table whose rows can be walked with arrow keys and opened with Enter. */
// a search box marked data-rownav still lets arrows/Enter drive the table
const busy = (e) => e.target.matches('input:not([data-rownav]), select, textarea');

export function useRowNav(count, onOpen, deps = []) {
  const [row, setRow] = useState(0);
  useEffect(() => { setRow(0); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useHotkeys({
    ArrowDown: (e) => { if (busy(e)) return false; setRow((r) => Math.min(r + 1, count - 1)); },
    ArrowUp: (e) => { if (busy(e)) return false; setRow((r) => Math.max(r - 1, 0)); },
    Enter: (e) => { if (busy(e) || e.target.matches('button')) return false; if (count) onOpen(row); },
  });
  // follow the highlight when the user moves it, but don't jump the page on first load
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) { moved.current = true; return; }
    document.querySelector('tr.row-hi')?.scrollIntoView({ block: 'nearest' });
  }, [row]);
  return [row, setRow];
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

/** Bring a side form into view (it sits below the list on narrow windows) and put the cursor in its first field */
export function showForm(el) {
  if (!el) return;
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const first = el.querySelector('input:not(:disabled), select:not(:disabled)');
  first?.focus({ preventScroll: true });
  first?.select?.();
}

/**
 * Display / Alter switch for master screens. Display is Tally's safe view: nothing can be changed by accident.
 * Shown only to someone who could alter on this screen; returns whether the screen is in Alter mode.
 */
export function ModeSwitch({ mode, setMode, show = true }) {
  if (!show) return null;
  return (
    <div className="mode-switch" role="group" aria-label="Display or alter">
      <button className={mode === 'display' ? 'on' : ''} aria-pressed={mode === 'display'} onClick={() => setMode('display')} title="Look only: nothing can be changed">Display</button>
      <button className={mode === 'alter' ? 'on' : ''} aria-pressed={mode === 'alter'} onClick={() => setMode('alter')} title="Create, alter and delete">Alter</button>
    </div>
  );
}

/**
 * The same amount in a foreign party's own currency, next to NPR: "≈ ₹ 12,005.00".
 * Shows nothing for a party in Nepal; a link to Currencies when that currency has no rate yet.
 */
export function Foreign({ book, ledgerId, paisa, date, onSetRate, prefix = '≈ ', withRate = false }) {
  const fx = ledgerId ? book.foreignOf(ledgerId, Math.abs(paisa || 0), date) : null;
  if (!fx) return null;
  if (!fx.rate) {
    return <span className="fx muted small">{onSetRate ? <button className="link small" onClick={onSetRate}>Set {fx.code} rate</button> : `No ${fx.code} rate`}</span>;
  }
  return (
    <span className="fx small" title={`1 ${fx.code} = ${rateText(fx.rate)} NPR`}>
      {prefix}{formatForeign(fx.units, fx.code)}{withRate && <span className="muted"> @ {rateText(fx.rate)}</span>}
    </span>
  );
}
