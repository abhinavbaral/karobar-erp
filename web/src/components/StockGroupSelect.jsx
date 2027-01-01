// Stock group chooser with Tally's create-on-the-fly: the last option, or Alt+C on the field,
// opens "Stock Group Creation" in a popup and picks the new group when it is saved.
import { useMemo, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Modal, Kbd, AmountInput } from './ui.jsx';
import { useHotkeys, enterToNext } from './keys.js';

const NEW = '__new';

/** Stock groups in tree order with their depth */
export function stockGroupTree(book) {
  const all = book.stockGroups();
  const out = [];
  const walk = (g, depth) => { out.push({ ...g, depth }); all.filter((c) => c.parent_id === g.id).forEach((c) => walk(c, depth + 1)); };
  all.filter((g) => !g.parent_id).forEach((g) => walk(g, 0));
  return out;
}

/** The fields of a stock group, as in Tally: Name, alias, Under, Should quantities of items be added */
export function StockGroupFields({ book, f, setF, exclude = null }) {
  return (
    <>
      <div className="row2">
        <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></label>
        <label>Alias<input value={f.alias || ''} onChange={(e) => setF({ ...f, alias: e.target.value })} placeholder="optional" /></label>
      </div>
      {/* a group can't go under itself or anything below it */}
      <label>Under<StockGroupSelect value={f.parent_id ? String(f.parent_id) : ''} onChange={(v) => setF({ ...f, parent_id: v })} noneLabel="Primary" exclude={exclude} /></label>
      <label>Should quantities of items be added?
        <select value={f.add_qty ? '1' : '0'} onChange={(e) => setF({ ...f, add_qty: e.target.value === '1' })}>
          <option value="0">No</option>
          <option value="1">Yes: show the group’s total quantity in Stock Summary</option>
        </select>
      </label>
      {f.add_qty && <span className="muted small">Totals show only when every item in the group uses the same unit.</span>}
    </>
  );
}

/** "Stock Group Creation" popup. onSaved(newId). */
export function StockGroupModal({ initialName = '', parentId = '', onSaved, onClose }) {
  const { book, showToast } = useApp();
  const [f, setF] = useState({ id: null, name: initialName, alias: '', parent_id: parentId, add_qty: false });
  const [err, setErr] = useState('');
  const save = () => {
    try {
      const id = book.saveStockGroup({ ...f, parent_id: f.parent_id || null });
      showToast(`Stock group “${f.name.trim()}” created`);
      onSaved(id);
    } catch (e) { setErr(e.message); }
  };
  useHotkeys({ 'Ctrl+s': save, 'Ctrl+a': save }, { prio: 11 });
  return (
    <Modal title="Stock Group Creation" onClose={onClose} width={480}>
      <div className="form" data-nav onKeyDown={enterToNext}>
        <StockGroupFields book={book} f={f} setF={setF} />
        {err && <div className="error">{err}</div>}
        <div className="actions">
          <button className="ghost" onClick={onClose}>Cancel</button>
          <span className="grow" />
          <button className="primary" onClick={save}>Create <Kbd>Ctrl+S</Kbd></button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * A <select> whose last option creates a new master in a popup (Alt+C on the field does the same),
 * then picks it. options: [[value, label]]; modal(onSaved, onClose) renders the creation popup.
 */
export function CreatableSelect({ value, onChange, options, disabled, noun, modal, ...rest }) {
  const { book } = useApp();
  const [creating, setCreating] = useState(false);
  const may = book.can('stock.edit') && !disabled;
  return (
    <>
      <select {...rest} value={value ?? ''} disabled={disabled}
        title={may ? `Alt+C: create a ${noun}` : undefined}
        onChange={(e) => (e.target.value === NEW ? setCreating(true) : onChange(e.target.value))}
        onKeyDown={(e) => {
          if (may && e.altKey && e.key.toLowerCase() === 'c') { e.preventDefault(); e.stopPropagation(); setCreating(true); }
        }}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        {may && <option value={NEW}>+ New {noun}… (Alt+C)</option>}
      </select>
      {creating && modal((id) => { setCreating(false); onChange(String(id)); }, () => setCreating(false))}
    </>
  );
}

/** Stock groups, with "+ New stock group". value: '' (none) or an id as a string. */
export function StockGroupSelect({ value, onChange, disabled, noneLabel = '(none)', exclude = null, ...rest }) {
  const { book, version } = useApp();
  const groups = useMemo(() => stockGroupTree(book), [book, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const below = exclude ? new Set(book.stockGroupSubtree(exclude)) : new Set();
  const options = [['', noneLabel], ...groups.filter((g) => !below.has(g.id)).map((g) => [String(g.id), `${'\u00a0\u00a0'.repeat(g.depth)}${g.name}`])];
  return <CreatableSelect {...rest} value={value} onChange={onChange} disabled={disabled} options={options} noun="stock group"
    modal={(onSaved, onClose) => <StockGroupModal onSaved={onSaved} onClose={onClose} />} />;
}

/** "Unit Creation" popup: symbol, name, decimal places */
export function UnitModal({ onSaved, onClose }) {
  const { book, showToast } = useApp();
  const [f, setF] = useState({ id: null, symbol: '', name: '', decimals: 0 });
  const [err, setErr] = useState('');
  const save = () => {
    try { const id = book.saveUnit({ ...f, decimals: Number(f.decimals) }); showToast(`Unit “${f.symbol.trim()}” created`); onSaved(id); } catch (e) { setErr(e.message); }
  };
  useHotkeys({ 'Ctrl+s': save, 'Ctrl+a': save }, { prio: 11 });
  return (
    <Modal title="Unit Creation" onClose={onClose} width={440}>
      <div className="form" data-nav onKeyDown={enterToNext}>
        <div className="row2">
          <label>Symbol<input value={f.symbol} onChange={(e) => setF({ ...f, symbol: e.target.value })} placeholder="box, doz, mtr…" autoFocus /></label>
          <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="optional" /></label>
        </div>
        <label>Decimal places
          <select value={f.decimals} onChange={(e) => setF({ ...f, decimals: Number(e.target.value) })}>
            {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? '0 (whole numbers only)' : n}</option>)}
          </select>
        </label>
        {err && <div className="error">{err}</div>}
        <div className="actions"><button className="ghost" onClick={onClose}>Cancel</button><span className="grow" /><button className="primary" onClick={save}>Create <Kbd>Ctrl+S</Kbd></button></div>
      </div>
    </Modal>
  );
}

/** Units, with "+ New unit". value: an id as a string. long: show the name too. */
export function UnitSelect({ value, onChange, disabled, long = false, ...rest }) {
  const { book, version } = useApp();
  const units = useMemo(() => book.units(), [book, version]);
  const options = units.map((u) => [String(u.id), long && u.name ? `${u.symbol} (${u.name})` : u.symbol]);
  return <CreatableSelect {...rest} value={value} onChange={onChange} disabled={disabled} options={options} noun="unit"
    modal={(onSaved, onClose) => <UnitModal onSaved={onSaved} onClose={onClose} />} />;
}

/** "Godown Creation" popup */
export function GodownModal({ onSaved, onClose }) {
  const { book, showToast } = useApp();
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const save = () => {
    try { const id = book.saveGodown({ name }); showToast(`Godown “${name.trim()}” created`); onSaved(id); } catch (e) { setErr(e.message); }
  };
  useHotkeys({ 'Ctrl+s': save, 'Ctrl+a': save }, { prio: 11 });
  return (
    <Modal title="Godown Creation" onClose={onClose} width={400}>
      <div className="form" data-nav onKeyDown={enterToNext}>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Damak Branch" autoFocus /></label>
        {err && <div className="error">{err}</div>}
        <div className="actions"><button className="ghost" onClick={onClose}>Cancel</button><span className="grow" /><button className="primary" onClick={save}>Create <Kbd>Ctrl+S</Kbd></button></div>
      </div>
    </Modal>
  );
}

/** Godowns, with "+ New godown". value: an id as a string. */
export function GodownSelect({ value, onChange, disabled, ...rest }) {
  const { book, version } = useApp();
  const godowns = useMemo(() => book.godowns(), [book, version]);
  const options = godowns.map((g) => [String(g.id), g.name]);
  return <CreatableSelect {...rest} value={value} onChange={onChange} disabled={disabled} options={options} noun="godown"
    modal={(onSaved, onClose) => <GodownModal onSaved={onSaved} onClose={onClose} />} />;
}

/**
 * Choices for "Count sales / purchases of this item in": the bill's account first, then only the
 * accounts that would make a difference (plain Sales / Purchase is left out unless already chosen).
 * kind: 'sales' | 'purchase'. short: for narrow grid cells.
 */
export function itemAccountOptions(book, kind, current = '', short = false) {
  const plain = book.systemLedger(kind === 'sales' ? 'Sales' : 'Purchase').id;
  const group = kind === 'sales' ? 'Sales Accounts' : 'Purchase Accounts';
  const list = book.ledgers().filter((l) => book.ledgerIn(l.id, group) && (l.id !== plain || String(l.id) === String(current)));
  return [
    ['', short ? 'As on the bill' : `Whatever the bill says (usually ${kind === 'sales' ? 'Sales' : 'Purchase'})`],
    ...list.map((l) => [String(l.id), short ? l.name : `Always: ${l.name}`]),
  ];
}

/**
 * "Stock Item Creation" popup, from an item dropdown on a voucher (Alt+C): the essentials, opening stock optional.
 * Given an item, it is "Stock Item Alteration" (Ctrl+Enter or ✎ Alter in the dropdown), with Alt+D to delete.
 * What the popup doesn't show (accounts, opening godown, reorder level) is kept as it is.
 */
export function StockItemModal({ initialName = '', item = null, onSaved, onDeleted, onClose }) {
  const { book, showToast, confirm } = useApp();
  const units = book.units();
  const pcs = units.find((u) => u.symbol === 'pcs') || units[0];
  const stdRate = Number(book.company().vat_rate);
  const [f, setF] = useState(() => (item
    ? {
      name: item.name, alias: item.alias || '', group_id: item.group_id ? String(item.group_id) : '', unit_id: String(item.unit_id),
      vatMode: item.vat_rate == null ? 'std' : Number(item.vat_rate) === 0 ? 'exempt' : 'other', vatOther: item.vat_rate > 0 ? String(item.vat_rate) : '',
      qty: item.opening_qty ? String(item.opening_qty / 1000) : '', rate: item.opening_qty > 0 ? Math.round((item.opening_value * 1000) / item.opening_qty) : 0,
    }
    : { name: initialName, alias: '', group_id: '', unit_id: String(pcs?.id || ''), vatMode: 'std', vatOther: '', qty: '', rate: 0 }));
  const [err, setErr] = useState('');
  const block = item ? book.inventoryDeleteBlock('item', item.id) : null;
  const remove = async () => {
    if (!item) return false;
    if (block) { setErr(`Can’t delete: ${block}`); return undefined; }
    if (!(await confirm(`Delete the item “${item.name}”?`, 'Delete item'))) return undefined;
    try {
      book.deleteInventoryMaster('item', item.id);
      showToast(`Item “${item.name}” deleted`);
      onDeleted(item.id);
    } catch (e) { setErr(e.message); }
    return undefined;
  };
  const save = () => {
    try {
      const q = String(f.qty).trim() ? Number(String(f.qty).replace(/,/g, '')) : 0;
      if (!Number.isFinite(q) || q < 0) throw new Error('Opening quantity must be a number.');
      if (f.vatMode === 'other' && !(Number(f.vatOther) > 0)) throw new Error('Enter the VAT rate, or choose Exempt.');
      const opening_qty = Math.round(q * 1000);
      const id = book.saveStockItem({
        ...(item ? { id: item.id, opening_godown_id: item.opening_godown_id, reorder_qty: item.reorder_qty } : {}),
        name: f.name, alias: f.alias, group_id: f.group_id ? Number(f.group_id) : null, unit_id: Number(f.unit_id),
        opening_qty, opening_value: opening_qty ? Math.round((opening_qty * (f.rate || 0)) / 1000) : 0,
        vat_rate: f.vatMode === 'std' ? null : f.vatMode === 'exempt' ? 0 : Number(f.vatOther),
      });
      showToast(`Stock item “${f.name.trim()}” ${item ? 'saved' : 'created'}`);
      onSaved(item ? item.id : id);
    } catch (e) { setErr(e.message); }
  };
  useHotkeys({ 'Ctrl+s': save, 'Ctrl+a': save, ...(item ? { 'Alt+d': remove } : {}) }, { prio: 11 });
  const unit = units.find((u) => String(u.id) === String(f.unit_id))?.symbol || '';
  return (
    <Modal title={item ? 'Stock Item Alteration' : 'Stock Item Creation'} onClose={onClose} width={560}>
      <div className="form" data-nav onKeyDown={enterToNext}>
        <div className="row2">
          <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></label>
          <label>Part no. / code<input value={f.alias} onChange={(e) => setF({ ...f, alias: e.target.value })} placeholder="optional" /></label>
        </div>
        <div className="row2">
          <label>Under (stock group)<StockGroupSelect value={f.group_id} onChange={(v) => setF({ ...f, group_id: v })} noneLabel="Primary" /></label>
          <label>Unit<UnitSelect long value={f.unit_id} onChange={(v) => setF({ ...f, unit_id: v })} /></label>
        </div>
        <div className="row2">
          <label>VAT
            <select value={f.vatMode} onChange={(e) => setF({ ...f, vatMode: e.target.value })}>
              <option value="std">Standard ({stdRate}%)</option><option value="exempt">Exempt (no VAT)</option><option value="other">Other rate…</option>
            </select>
          </label>
          {f.vatMode === 'other' && <label>Rate<span className="with-unit"><input inputMode="decimal" value={f.vatOther} onChange={(e) => setF({ ...f, vatOther: e.target.value })} /><span>%</span></span></label>}
        </div>
        <fieldset className="billwise-box">
          <legend className="muted small">Opening stock (optional)</legend>
          <div className="row2">
            <label>Quantity<span className="with-unit"><input inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} placeholder="0" /><span>{unit}</span></span></label>
            <label>Rate<span className="with-unit"><AmountInput aria-label="Opening rate" value={f.rate} onChange={(v) => setF({ ...f, rate: v })} /><span>/{unit}</span></span></label>
          </div>
        </fieldset>
        <span className="muted small">Accounts, godown and reorder level {item ? 'are kept; change them' : 'can be set later'} in Inventory Info → Stock Items.</span>
        {err && <div className="error">{err}</div>}
        <div className="actions">
          <button className="ghost" onClick={onClose}>Cancel</button>
          {item && (block
            ? <span className="muted small" title={block}>Can’t be deleted: it’s in use</span>
            : <button className="ghost danger-ghost" onClick={remove}>Delete item <Kbd>Alt+D</Kbd></button>)}
          <span className="grow" />
          <button className="primary" onClick={save}>{item ? 'Save' : 'Create'} <Kbd>Ctrl+A</Kbd></button>
        </div>
      </div>
    </Modal>
  );
}
