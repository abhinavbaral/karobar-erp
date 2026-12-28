// Inventory Info, the rest of Tally's menu: Multiple Stock Items and Copy Allocation Details.
import { useMemo, useRef, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Kbd, AmountInput, Empty, ModeSwitch } from '../components/ui.jsx';
import { ItemPicker } from '../components/ItemLines.jsx';
import { useHotkeys, enterToNext } from '../components/keys.js';
import { qtyText, parseQty } from '../db/inventory.js';
import { useGridRows, useGridSave, changed } from './AccountsInfo.jsx';
import { StockGroupSelect, UnitSelect, itemAccountOptions } from '../components/StockGroupSelect.jsx';

const ITEM_FIELDS = ['name', 'alias', 'group_id', 'unit_id', 'openingQty', 'openingRate', 'opening_value', 'vatMode', 'vatOther', 'sales_ledger_id', 'purchase_ledger_id'];

/** VAT as the grid holds it: 'std' (company rate), 'exempt', or 'other' with a number */
const vatOf = (rate) => (rate == null ? { vatMode: 'std', vatOther: '' } : Number(rate) === 0 ? { vatMode: 'exempt', vatOther: '' } : { vatMode: 'other', vatOther: String(rate) });
const rateOf = (r) => (r.vatMode === 'std' ? null : r.vatMode === 'exempt' ? 0 : Number(r.vatOther));

/** Stock groups in tree order with depth */
function stockGroupsInOrder(book) {
  const all = book.stockGroups();
  const out = [];
  const walk = (g, depth) => { out.push({ ...g, depth }); all.filter((c) => c.parent_id === g.id).forEach((c) => walk(c, depth + 1)); };
  all.filter((g) => !g.parent_id).forEach((g) => walk(g, 0));
  return out;
}

function useTradeLedgers(book, version) {
  return useMemo(() => {
    const all = book.ledgers();
    return {
      sales: all.filter((l) => book.ledgerIn(l.id, 'Sales Accounts')),
      purchase: all.filter((l) => book.ledgerIn(l.id, 'Purchase Accounts')),
    };
  }, [book, version]);
}

// ---------------- Multiple Stock Items ----------------
export function MultiItems() {
  const { book, version, mastersMode, setMastersMode } = useApp();
  const display = mastersMode === 'display' || !book.can('stock.edit');
  const groups = useMemo(() => stockGroupsInOrder(book), [book, version]);
  const [groupId, setGroupId] = useState(0); // 0 all, -1 no group
  const [gen, setGen] = useState(0);
  return (
    <div className="screen">
      <div className="screen-head"><h1>Multiple Stock Items</h1><ModeSwitch mode={mastersMode} setMode={setMastersMode} show={book.can('stock.edit')} /></div>
      <div className="toolbar">
        <label className="inline">Show items under
          <select value={groupId} onChange={(e) => setGroupId(Number(e.target.value))}>
            <option value={0}>All stock groups</option>
            <option value={-1}>(no group)</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{'\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}
          </select>
        </label>
        <span className="grow" />
        {!display && <span className="muted small">Type in the empty row to add more. Only changed rows are saved, all together.</span>}
      </div>
      <ItemGrid key={`${groupId}:${gen}:${display}`} groupId={groupId} display={display} groups={groups} onSaved={() => setGen((n) => n + 1)} />
    </div>
  );
}

function ItemGrid({ groupId, display, groups, onSaved }) {
  const { book, version, confirm, showToast } = useApp();
  const units = useMemo(() => book.units(), [book, version]);
  const ledgers = useTradeLedgers(book, version);
  const stdRate = Number(book.company().vat_rate);
  const pcs = units.find((u) => u.symbol === 'pcs') || units[0];
  const initial = useMemo(() => {
    const ids = groupId > 0 ? new Set(book.stockGroupSubtree(groupId)) : null;
    return book.stockItems()
      .filter((it) => (groupId === -1 ? !it.group_id : !ids || ids.has(it.group_id)))
      .map((it) => ({
        id: it.id, name: it.name, alias: it.alias || '', group_id: it.group_id ? String(it.group_id) : '', unit_id: String(it.unit_id),
        openingQty: it.opening_qty ? qtyText(it.opening_qty) : '', opening_value: it.opening_value,
        openingRate: it.opening_qty > 0 ? Math.round((it.opening_value * 1000) / it.opening_qty) : 0,
        sales_ledger_id: it.sales_ledger_id ? String(it.sales_ledger_id) : '', purchase_ledger_id: it.purchase_ledger_id ? String(it.purchase_ledger_id) : '',
        ...vatOf(it.vat_rate),
      }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const blank = () => ({
    id: null, name: '', alias: '', group_id: groupId > 0 ? String(groupId) : '', unit_id: String(pcs?.id || ''),
    openingQty: '', openingRate: 0, opening_value: 0, sales_ledger_id: '', purchase_ledger_id: '', vatMode: 'std', vatOther: '',
  });
  const [rows, setRows, setRow] = useGridRows(initial, blank);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const saveAll = (send) => {
    // check what the engine can't see: quantities and the "other" VAT rate typed as text
    const bad = [];
    const out = send.map((r, i) => {
      const q = parseQty(r.openingQty);
      if (q === null) bad.push({ row: i, message: 'Opening quantity must be a number.' });
      if (r.vatMode === 'other' && !(Number(r.vatOther) > 0)) bad.push({ row: i, message: 'Enter the VAT rate, or choose Exempt.' });
      return {
        id: r.id || undefined, name: r.name, alias: r.alias, group_id: r.group_id ? Number(r.group_id) : null, unit_id: Number(r.unit_id),
        opening_qty: q ?? 0, opening_value: r.opening_value,
        sales_ledger_id: r.sales_ledger_id ? Number(r.sales_ledger_id) : null, purchase_ledger_id: r.purchase_ledger_id ? Number(r.purchase_ledger_id) : null,
        vat_rate: rateOf(r),
      };
    });
    if (bad.length) throw Object.assign(new Error('Fix the highlighted rows.'), { rows: bad });
    return book.saveStockItems(out);
  };
  const { save, bad, err, clear } = useGridSave(rowsRef, ITEM_FIELDS, saveAll, onSaved);
  useHotkeys(display ? {} : { 'Ctrl+s': save, 'Ctrl+a': save });

  const edit = (r, patch) => {
    clear(r.key);
    // opening stock is quantity × rate; the value follows
    if ('openingQty' in patch || 'openingRate' in patch) {
      const next = { ...r, ...patch };
      const q = parseQty(next.openingQty);
      patch = { ...patch, opening_value: q > 0 ? Math.round((q * (next.openingRate || 0)) / 1000) : 0 };
    }
    setRow(r.key, patch);
  };
  const pending = rows.filter((r) => (r.id || r.name.trim()) && changed(r, ITEM_FIELDS)).length;
  const remove = async (r) => {
    const why = book.inventoryDeleteBlock('item', r.id);
    if (why) { showToast(why, 'warn'); return; }
    const extra = pending ? ' Unsaved changes on this page will be lost.' : '';
    if (!(await confirm(`Delete the item “${r.orig.name}”?${extra}`, 'Delete item'))) return;
    book.deleteInventoryMaster('item', r.id);
    showToast(`Item “${r.orig.name}” deleted`);
    onSaved();
  };

  // "Set on every row shown": the grid's own Copy Allocation
  const [bulk, setBulk] = useState({ field: 'vat', value: 'std' });
  const BULK = {
    group_id: { label: 'Stock group', options: [['', '(no group)'], ...groups.map((g) => [String(g.id), g.name])] },
    unit_id: { label: 'Unit', options: units.map((u) => [String(u.id), u.symbol]) },
    vat: { label: 'VAT', options: [['std', `Standard (${stdRate}%)`], ['exempt', 'Exempt']] },
    sales_ledger_id: { label: 'Sales count in', options: itemAccountOptions(book, 'sales') },
    purchase_ledger_id: { label: 'Purchases count in', options: itemAccountOptions(book, 'purchase') },
  };
  const applyBulk = () => {
    const patch = bulk.field === 'vat' ? { vatMode: bulk.value, vatOther: '' } : { [bulk.field]: bulk.value };
    const n = rows.filter((r) => r.id).length;
    setRows((rs) => rs.map((r) => (r.id ? { ...r, ...patch } : r)));
    showToast(`${BULK[bulk.field].label} set on ${n} row${n === 1 ? '' : 's'}. Press Ctrl+S to save.`);
  };

  const shownRows = rows.filter((r) => r.id || !display);
  if (display && !shownRows.length) return <Empty>No stock items here.</Empty>;
  return (
    <>
      {!display && rows.some((r) => r.id) && (
        <div className="toolbar bulk-bar">
          <span className="muted small">Set on every item shown:</span>
          <select aria-label="Field to set" value={bulk.field} onChange={(e) => setBulk({ field: e.target.value, value: BULK[e.target.value].options[0]?.[0] ?? '' })}>
            {Object.entries(BULK).map(([k, b]) => <option key={k} value={k}>{b.label}</option>)}
          </select>
          <select aria-label="Value to set" value={bulk.value} onChange={(e) => setBulk({ ...bulk, value: e.target.value })}>
            {BULK[bulk.field].options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button className="ghost" onClick={applyBulk}>Apply</button>
        </div>
      )}
      <div className="grid-scroll">
        <table className="grid compact multi wide" data-nav onKeyDown={enterToNext}>
          <thead><tr>
            <th style={{ width: 40 }}>#</th><th style={{ minWidth: 200 }}>Item name</th><th style={{ width: 110 }}>Part no.</th>
            <th style={{ width: 150 }}>Stock group</th><th style={{ width: 80 }}>Unit</th>
            <th className="num" style={{ width: 100 }}>Opening qty</th><th className="num" style={{ width: 120 }}>Rate</th><th className="num" style={{ width: 120 }}>Opening value</th>
            <th style={{ width: 170 }}>VAT</th><th style={{ width: 160 }} title="Optional: count this item’s sales in its own account">Sales count in</th><th style={{ width: 160 }} title="Optional: count this item’s purchases in its own account">Purchases count in</th>
            {!display && <th style={{ width: 60 }} />}
          </tr></thead>
          <tbody>
            {shownRows.map((r, i) => (
              <tr key={r.key} className={`${bad[r.key] ? 'bad' : ''} ${changed(r, ITEM_FIELDS) && (r.id || r.name.trim()) ? 'edited' : ''}`} title={bad[r.key] || ''}>
                <td className="muted">{r.id ? i + 1 : '+'}</td>
                <td><input aria-label="Item name" value={r.name} disabled={display} onChange={(e) => edit(r, { name: e.target.value })} placeholder={r.id ? '' : 'New item…'} />
                  {bad[r.key] && <div className="row-err">{bad[r.key]}</div>}</td>
                <td><input aria-label="Part no." value={r.alias} disabled={display} onChange={(e) => edit(r, { alias: e.target.value })} /></td>
                <td><StockGroupSelect aria-label="Stock group" value={r.group_id} disabled={display} onChange={(v) => edit(r, { group_id: v })} /></td>
                <td><UnitSelect aria-label="Unit" value={r.unit_id} disabled={display} onChange={(v) => edit(r, { unit_id: v })} /></td>
                <td><input aria-label="Opening quantity" className="num" inputMode="decimal" value={r.openingQty} disabled={display} onChange={(e) => edit(r, { openingQty: e.target.value })} /></td>
                <td>{display ? <span className="num-text">{r.openingRate ? (r.openingRate / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : ''}</span>
                  : <AmountInput aria-label="Opening rate" value={r.openingRate} onChange={(v) => edit(r, { openingRate: v })} />}</td>
                <td className="num muted">{r.opening_value ? (r.opening_value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : ''}</td>
                <td><div className="vat-cell">
                  <select aria-label="VAT" value={r.vatMode} disabled={display} onChange={(e) => edit(r, { vatMode: e.target.value })}>
                    <option value="std">Standard {stdRate}%</option><option value="exempt">Exempt</option><option value="other">Other</option>
                  </select>
                  {r.vatMode === 'other' && <input aria-label="VAT rate" className="num" inputMode="decimal" value={r.vatOther} disabled={display} onChange={(e) => edit(r, { vatOther: e.target.value })} placeholder="%" />}
                </div></td>
                <td><select aria-label="Sales count in" value={r.sales_ledger_id} disabled={display} onChange={(e) => edit(r, { sales_ledger_id: e.target.value })}>
                  {itemAccountOptions(book, 'sales', r.sales_ledger_id, true).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select></td>
                <td><select aria-label="Purchases count in" value={r.purchase_ledger_id} disabled={display} onChange={(e) => edit(r, { purchase_ledger_id: e.target.value })}>
                  {itemAccountOptions(book, 'purchase', r.purchase_ledger_id, true).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select></td>
                {!display && <td>{r.id && <button className="link small danger-link" onClick={() => remove(r)}>Delete</button>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid-foot">
        <span className="muted small">{rows.filter((r) => r.id).length} items</span>
        <span className="grow" />
        {err && <span className="error inline-err">{err}</span>}
        {!display && <button className="primary" onClick={save} disabled={!pending}>Save {pending ? `${pending} row${pending === 1 ? '' : 's'}` : ''} <Kbd>Ctrl+S</Kbd></button>}
      </div>
    </>
  );
}

// ---------------- Copy Allocation Details ----------------
export function CopyAllocation() {
  const { book, version, confirm, showToast } = useApp();
  const groups = useMemo(() => stockGroupsInOrder(book), [book, version]);
  const stdRate = Number(book.company().vat_rate);
  const [fromId, setFromId] = useState(null);
  const [what, setWhat] = useState({ sales: true, purchase: true, vat: true });
  const [groupId, setGroupId] = useState(0);
  const [skip, setSkip] = useState(() => new Set()); // items unticked by hand
  const [err, setErr] = useState('');
  const name = (id) => (id ? book.ledger(id)?.name : 'As on the bill');
  const vatText = (r) => (r == null ? `Standard (${stdRate}%)` : Number(r) === 0 ? 'Exempt' : `${r}%`);
  const src = fromId ? book.stockItem(fromId) : null;

  const candidates = useMemo(() => {
    const ids = groupId > 0 ? new Set(book.stockGroupSubtree(groupId)) : null;
    return book.stockItems().filter((it) => it.id !== fromId && (groupId === -1 ? !it.group_id : !ids || ids.has(it.group_id)));
  }, [book, version, groupId, fromId]);
  const chosen = candidates.filter((it) => !skip.has(it.id));
  const differs = (it) => (what.sales && it.sales_ledger_id !== src?.sales_ledger_id)
    || (what.purchase && it.purchase_ledger_id !== src?.purchase_ledger_id) || (what.vat && it.vat_rate !== src?.vat_rate);
  const willChange = src ? chosen.filter(differs).length : 0;

  const run = async () => {
    setErr('');
    if (!src) { setErr('Choose the item to copy from.'); return; }
    if (!willChange) { setErr('Nothing to change: the chosen items already match.'); return; }
    const parts = [what.sales && 'sales account', what.purchase && 'purchase account', what.vat && 'VAT rate'].filter(Boolean).join(', ');
    if (!(await confirm(`Copy the ${parts} of “${src.name}” to ${willChange} item${willChange === 1 ? '' : 's'}?`, 'Copy'))) return;
    try {
      const n = book.copyItemDefaults(src.id, chosen.map((it) => it.id), what);
      showToast(`Copied to ${n} item${n === 1 ? '' : 's'}`);
      setSkip(new Set());
    } catch (e) { setErr(e.message); }
  };
  useHotkeys(book.can('stock.edit') ? { 'Ctrl+s': run, 'Ctrl+a': run } : {});

  if (!book.can('stock.edit')) return <div className="screen"><h1>Copy Allocation Details</h1><Empty>Only users who can change stock items can copy their details.</Empty></div>;
  return (
    <div className="screen">
      <div className="screen-head"><h1>Copy Allocation Details</h1></div>
      <p className="muted small">Copy one item’s VAT rate and the accounts its sales and purchases count in to other items, such as every item in a stock group.</p>
      <div className="copy-alloc">
        <div className="card form">
          <label>Copy from item<ItemPicker book={book} version={version} value={fromId} onChange={(id) => { setFromId(id); setSkip(new Set()); }} autoFocus /></label>
          {src && (
            <table className="kv small">
              <tbody>
                <tr><td>Sales count in</td><td>{name(src.sales_ledger_id)}</td></tr>
                <tr><td>Purchases count in</td><td>{name(src.purchase_ledger_id)}</td></tr>
                <tr><td>VAT</td><td>{vatText(src.vat_rate)}</td></tr>
              </tbody>
            </table>
          )}
          <fieldset className="billwise-box">
            <legend className="muted small">What to copy</legend>
            <label className="check"><input type="checkbox" checked={what.sales} onChange={(e) => setWhat({ ...what, sales: e.target.checked })} /> Sales account</label>
            <label className="check"><input type="checkbox" checked={what.purchase} onChange={(e) => setWhat({ ...what, purchase: e.target.checked })} /> Purchase account</label>
            <label className="check"><input type="checkbox" checked={what.vat} onChange={(e) => setWhat({ ...what, vat: e.target.checked })} /> VAT rate</label>
          </fieldset>
          <label>To items under
            <select value={groupId} onChange={(e) => { setGroupId(Number(e.target.value)); setSkip(new Set()); }}>
              <option value={0}>All stock groups</option>
              <option value={-1}>(no group)</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{'\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}
            </select>
          </label>
          {err && <div className="error">{err}</div>}
          <div className="actions">
            <button className="primary" onClick={run} disabled={!src}>Copy to {willChange} item{willChange === 1 ? '' : 's'} <Kbd>Ctrl+S</Kbd></button>
          </div>
        </div>
        <div>
          {candidates.length === 0 ? <Empty>No other items here.</Empty> : (
            <table className="grid compact copy-list">
              <thead><tr>
                <th style={{ width: 36 }}><input type="checkbox" aria-label="Tick all" checked={!skip.size} onChange={(e) => setSkip(e.target.checked ? new Set() : new Set(candidates.map((it) => it.id)))} /></th>
                <th>Item</th><th>Sales count in</th><th>Purchases count in</th><th>VAT</th>
              </tr></thead>
              <tbody>
                {candidates.map((it) => (
                  <tr key={it.id} className={src && !skip.has(it.id) && differs(it) ? 'edited' : ''}>
                    <td><input type="checkbox" aria-label={`Copy to ${it.name}`} checked={!skip.has(it.id)} onChange={(e) => setSkip((s) => { const c = new Set(s); if (e.target.checked) c.delete(it.id); else c.add(it.id); return c; })} /></td>
                    <td>{it.name}</td>
                    <td className="muted">{name(it.sales_ledger_id)}</td>
                    <td className="muted">{name(it.purchase_ledger_id)}</td>
                    <td className="muted">{vatText(it.vat_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {src && <p className="muted small">Highlighted rows will change.</p>}
        </div>
      </div>
    </div>
  );
}
