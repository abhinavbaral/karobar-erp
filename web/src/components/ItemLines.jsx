// Item lines in vouchers: an item invoice (sales, purchase, notes) or a stock journal.
// Each row: item (type to find, by name or part no.), godown, quantity, rate, amount.
// Amount follows quantity × rate; typing an amount works the rate back out, as in Tally.
import { GodownSelect, StockItemModal } from './StockGroupSelect.jsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AmountInput } from './ui.jsx';
import { qtyText, parseQty, lineAmount } from '../db/inventory.js';
import { money } from '../lib/money.js';

let seq = 0;
export const newItemRow = (over = {}) => ({ key: `i${++seq}`, itemId: null, godownId: null, qty: 0, rate: 0, amount: 0, dir: 'out', ...over });

/** Type-ahead stock item chooser: name or part number; shows what is on hand */
export function ItemPicker({ book, version, value, onChange, onDeleted, onEmptyEnter, autoFocus, date, label = 'Item', inputRef }) {
  const all = useMemo(() => book.stockItems().map((it) => ({ ...it, unit: book.unit(it.unit_id).symbol })), [book, version]);
  const selected = value ? all.find((i) => i.id === value) : null;
  const [text, setText] = useState(selected?.name || '');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [box, setBox] = useState(null);
  const ref = useRef(null);
  const listRef = useRef(null);
  useEffect(() => { if (!open) setText(selected?.name || ''); }, [selected?.name, open]);

  const q = text.trim().toLowerCase();
  const typed = q && !(selected && q === selected.name.toLowerCase());
  const options = useMemo(() => {
    // not searching: the list opens on the chosen item (kept in the list even past the first 80)
    if (!typed) { const top = all.slice(0, 80); return selected && !top.some((i) => i.id === selected.id) ? [selected, ...top.slice(0, 79)] : top; }
    const starts = all.filter((i) => i.name.toLowerCase().startsWith(q) || i.alias.toLowerCase().startsWith(q));
    const has = all.filter((i) => !starts.includes(i) && (i.name.toLowerCase().includes(q) || i.alias.toLowerCase().includes(q)));
    return [...starts, ...has].slice(0, 80);
  }, [all, q, typed, selected]);
  const onHand = useMemo(() => {
    if (!open) return new Map();
    return new Map(options.map((i) => [i.id, book.itemHistory(i.id, { to: date }).qty]));
  }, [open, options, book, date, version]);

  useEffect(() => {
    const i = !typed && selected ? options.findIndex((o) => o.id === selected.id) : -1;
    setHi(i > 0 ? i : 0);
  }, [q, open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { listRef.current?.children[hi]?.scrollIntoView({ block: 'nearest' }); }, [hi, open]);
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 8;
      const up = below < 220 && r.top > below;
      setBox({ left: r.left, width: Math.max(r.width, 360), ...(up ? { bottom: window.innerHeight - r.top + 2, maxHeight: Math.min(340, r.top - 8) } : { top: r.bottom + 2, maxHeight: Math.min(340, below) }) });
    };
    place();
    const onScroll = (e) => { if (!listRef.current?.contains(e.target)) place(); };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', place); };
  }, [open]);

  const choose = (it) => {
    if ((it?.id ?? null) !== (value ?? null)) onChange(it ? it.id : null);
    setText(it ? it.name : '');
    setOpen(false);
  };
  // the last row of the list: "+ Create new item" (Alt+C), as for ledgers
  const mayCreate = book.can('stock.edit');
  const createAt = mayCreate ? options.length : -1;
  const [creating, setCreating] = useState(null); // the name typed, while the popup is open
  const create = () => { setOpen(false); setCreating(typed ? text.trim() : ''); };
  // TallyPrime: Ctrl+Enter alters the highlighted item (✎ Alter with the mouse); Alt+D in the popup deletes it
  const [altering, setAltering] = useState(null);
  const alter = (id) => { if (!id || !mayCreate) return; setOpen(false); setAltering(book.stockItem(id)); };
  const back = () => requestAnimationFrame(() => ref.current?.focus());
  return (
    <div className="picker">
      <input
        ref={(el) => { ref.current = el; if (inputRef) inputRef(el); }}
        role="combobox" aria-expanded={open} aria-label={label} autoComplete="off" autoFocus={autoFocus}
        value={text} placeholder="Type item name or part no.…"
        onChange={(e) => { setText(e.target.value); setOpen(true); }}
        onFocus={(e) => e.target.select()} // the list opens on typing, ↓ or a click
        onMouseDown={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          if (!q) { if (value) onChange(null); return; }
          const exact = all.find((i) => i.name.toLowerCase() === q || (i.alias && i.alias.toLowerCase() === q));
          if (exact) choose(exact); else setText(selected?.name || '');
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else setHi((h) => Math.min(h + 1, mayCreate ? options.length : options.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); setText(selected?.name || ''); }
          else if (e.altKey && e.key.toLowerCase() === 'c' && mayCreate) { e.preventDefault(); e.stopPropagation(); create(); }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && mayCreate) {
            e.preventDefault(); e.stopPropagation();
            alter(open && hi < options.length && options[hi] ? options[hi].id : selected?.id);
          }
          else if (e.key === 'Enter') {
            if (open && hi === createAt) { e.preventDefault(); e.stopPropagation(); create(); return; }
            if (!q) { if (onEmptyEnter) { e.preventDefault(); e.stopPropagation(); onEmptyEnter(); } return; }
            if (typed && open && options[hi]) choose(options[hi]);
            else if (!selected) { e.preventDefault(); e.stopPropagation(); }
            else setOpen(false);
          } else if (e.key === 'Tab' && open && typed && options[hi]) choose(options[hi]);
        }}
      />
      {open && box && (
        <div className="picker-list floating" ref={listRef} style={{ position: 'fixed', ...box }} onMouseDown={(e) => e.preventDefault()}>
          {options.length === 0 && <div className="picker-empty">No item matches “{text.trim()}”.</div>}
          {options.map((it, i) => {
            const qh = onHand.get(it.id) ?? 0;
            return (
              <div key={it.id} className={`picker-item ${i === hi ? 'hi' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => choose(it)}>
                <span>{it.name}{it.alias && <span className="muted small"> · {it.alias}</span>}</span>
                <span className="picker-right">
                  <span className={`small ${qh <= 0 ? 'neg' : 'muted'}`}>{qtyText(qh)} {it.unit}</span>
                  {mayCreate && <button type="button" tabIndex={-1} className="picker-alter" title="Alter this item (Ctrl+Enter)" onClick={(e) => { e.stopPropagation(); alter(it.id); }}>✎ Alter</button>}
                </span>
              </div>
            );
          })}
          {mayCreate && (
            <div className={`picker-item picker-create ${hi === createAt ? 'hi' : ''}`} onMouseEnter={() => setHi(createAt)} onClick={create}>
              <span>+ Create new item{typed && !options.some((o) => o.name.toLowerCase() === q) ? <> “{text.trim()}”</> : ''}</span>
              <span className="kbd">Alt+C</span>
            </div>
          )}
        </div>
      )}
      {altering && (
        <StockItemModal item={altering} onClose={() => { setAltering(null); back(); }}
          onSaved={() => { setAltering(null); back(); }}
          onDeleted={(id) => {
            setAltering(null);
            if (onDeleted) onDeleted(id); else if (id === value) onChange(null);
            setText('');
            back();
          }} />
      )}
      {creating !== null && (
        <StockItemModal initialName={creating} onClose={() => { setCreating(null); requestAnimationFrame(() => ref.current?.focus()); }}
          onSaved={(id) => {
            setCreating(null);
            const it = book.stockItem(id);
            onChange(id);
            setText(it.name);
            requestAnimationFrame(() => ref.current?.focus());
          }} />
      )}
    </div>
  );
}

/**
 * The item table. mode 'trade': quantities are positive, the voucher type decides in or out.
 * mode 'journal': each row says Out (consumed / moved from) or In (produced / moved to).
 */
export function ItemLines({ book, version, rows, onChange, date, mode = 'trade', autoFocus, onDone, disabled, voucherId = null, dirLabels = ['Out', 'In'], rateLabel = 'Rate', priceFor = null }) {
  const godowns = useMemo(() => book.godowns(), [book, version]);
  const many = godowns.length > 1;
  const main = godowns.find((g) => g.system)?.id;
  const firstRef = useRef(null);
  // an item deleted from its dropdown (Alt+D in the alter popup) comes off every line of this voucher
  const dropItem = (id) => onChange(rows.map((r) => (r.itemId === id ? { ...r, itemId: null, qty: 0, rate: 0, amount: 0 } : r)));
  const set = (key, patch) => {
    const next = rows.map((r) => {
      if (r.key !== key) return r;
      const n = { ...r, ...patch };
      if ('qty' in patch || 'rate' in patch) n.amount = lineAmount(n.qty, n.rate);
      if ('amount' in patch && n.qty) n.rate = Math.round((n.amount * 1000) / Math.abs(n.qty));
      return n;
    });
    // keep one empty row at the end
    const last = next[next.length - 1];
    if (last.itemId) next.push(newItemRow({ dir: last.dir, godownId: last.godownId }));
    onChange(next);
  };
  const remove = (key) => {
    const next = rows.filter((r) => r.key !== key);
    onChange(next.length ? next : [newItemRow()]);
  };
  const bookQty = (r) => (r.itemId ? book.stockQty(r.itemId, { asOf: date, godownId: r.godownId || main, exceptVoucher: voucherId }) : 0);
  const avgRate = (itemId) => {
    const h = book.itemHistory(itemId, { to: date });
    return h.qty > 0 ? Math.round((h.value * 1000) / h.qty) : 0;
  };
  return (
    <table className="v-lines v-items">
      <thead>
        {mode === 'count' ? (
          <tr>
            <th>Name of Item</th>
            {many && <th style={{ width: 150 }}>Godown</th>}
            <th className="num" style={{ width: 120 }}>In the books</th>
            <th className="num" style={{ width: 130 }}>Counted</th>
            <th className="num" style={{ width: 120 }}>Difference</th>
            <th className="w-x" />
          </tr>
        ) : (
          <tr>
            {mode === 'journal' && <th style={{ width: 96 }}>{dirLabels.join(' / ')}</th>}
            <th>Name of Item</th>
            {many && <th style={{ width: 150 }}>Godown</th>}
            <th className="num" style={{ width: 120 }}>Quantity</th>
            <th className="num" style={{ width: 130 }}>{rateLabel}</th>
            <th className="num w-amt">Amount</th>
            <th className="w-x" />
          </tr>
        )}
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const it = r.itemId ? book.stockItem(r.itemId) : null;
          const unit = it ? book.unit(it.unit_id).symbol : '';
          const out = mode === 'journal' && r.dir === 'out';
          const fixed = !!r.againstId; // a line taken from a note keeps its item and godown
          if (mode === 'count') {
            const have = bookQty(r);
            const diff = r.itemId ? r.qty - have : 0;
            return (
              <tr key={r.key} data-item={r.key}>
                <td>
                  {disabled ? (it?.name || '') : (
                    <ItemPicker book={book} version={version} value={r.itemId} date={date} autoFocus={autoFocus && i === 0} label={`Item line ${i + 1}`}
                      onChange={(id) => set(r.key, { itemId: id, godownId: r.godownId || main })} onDeleted={dropItem}
                      onEmptyEnter={() => { if (!r.itemId && rows.length > 1) remove(r.key); onDone?.(); }} />
                  )}
                </td>
                {many && (
                  <td><GodownSelect aria-label="Godown" value={String(r.godownId || main)} disabled={disabled} onChange={(v) => set(r.key, { godownId: Number(v) })} /></td>
                )}
                <td className="num muted">{r.itemId ? `${qtyText(have)} ${unit}` : ''}</td>
                <td><QtyInput value={r.qty} unit={unit} disabled={disabled || !r.itemId} onChange={(q) => set(r.key, { qty: q })} /></td>
                <td className={`num ${diff < 0 ? 'neg' : ''}`}>{r.itemId && diff ? `${diff > 0 ? '+' : '−'}${qtyText(Math.abs(diff))} ${unit}` : ''}</td>
                <td>{rows.length > 1 && r.itemId && !disabled && <button className="icon-btn" tabIndex={-1} onClick={() => remove(r.key)} aria-label="Remove item line">×</button>}</td>
              </tr>
            );
          }
          return (
            <tr key={r.key} data-item={r.key}>
              {mode === 'journal' && (
                <td>
                  <select aria-label="Out or in" value={r.dir} disabled={disabled} onChange={(e) => set(r.key, { dir: e.target.value, ...(e.target.value === 'out' ? { rate: 0, amount: 0 } : {}) })}>
                    <option value="out">{dirLabels[0]}</option><option value="in">{dirLabels[1]}</option>
                  </select>
                </td>
              )}
              <td>
                {disabled || fixed ? <span className="fixed-item">{it?.name || ''}</span> : (
                  <ItemPicker book={book} version={version} value={r.itemId} date={date} autoFocus={autoFocus && i === 0}
                    inputRef={i === 0 ? (el) => { firstRef.current = el; } : undefined}
                    label={`Item line ${i + 1}`}
                    onChange={(id) => set(r.key, { itemId: id, godownId: r.godownId || main, ...(priceFor && id && id !== r.itemId && !(r.dir === 'out' && mode === 'journal') ? { rate: priceFor(book.stockItem(id)) || r.rate || 0 } : {}) })} onDeleted={dropItem}
                    onEmptyEnter={i > 0 || rows.length > 1 ? () => { if (!r.itemId && rows.length > 1) remove(r.key); onDone?.(); } : onDone}
                  />
                )}
                {r.againstNo && <span className="badge against">from {r.againstNo}</span>}
              </td>
              {many && (
                <td>
                  <GodownSelect aria-label="Godown" value={String(r.godownId || main)} disabled={disabled || fixed} onChange={(v) => set(r.key, { godownId: Number(v) })} />
                </td>
              )}
              <td><QtyInput value={r.qty} unit={unit} disabled={disabled || !r.itemId} onChange={(q) => set(r.key, { qty: q })} /></td>
              <td>
                {out
                  ? <span className="muted small num-text" title="Stock going out is valued at the average cost">{r.itemId ? `avg ${money(avgRate(r.itemId))}` : ''}</span>
                  : <AmountInput aria-label="Rate" value={r.rate} disabled={disabled || !r.itemId} onChange={(v) => set(r.key, { rate: v })} />}
              </td>
              <td>
                {out ? null : <AmountInput aria-label="Item amount" value={r.amount} disabled={disabled || !r.itemId} onChange={(v) => set(r.key, { amount: v })} />}
              </td>
              <td>{rows.length > 1 && r.itemId && !disabled && <button className="icon-btn" tabIndex={-1} onClick={() => remove(r.key)} aria-label="Remove item line">×</button>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function QtyInput({ value, unit, onChange, disabled }) {
  const [text, setText] = useState(value ? qtyText(value) : '');
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(value ? qtyText(value) : ''); }, [value]);
  const commit = () => {
    const q = parseQty(text);
    if (q === null || q < 0) { setBad(true); return; }
    setBad(false);
    if (q !== value) onChange(q);
  };
  return (
    <span className="with-unit qty">
      <input aria-label="Quantity" inputMode="decimal" className={`num ${bad ? 'bad' : ''}`} disabled={disabled} value={text}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onFocus={(e) => e.target.select()}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
      <span className="muted small">{unit}</span>
    </span>
  );
}
