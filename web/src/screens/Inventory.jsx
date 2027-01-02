import { openIntel } from '../inventory/open.js';
// Inventory Info (Tally's Stock Items, Stock Groups, Units of Measure, Godowns) and the Stock Summary.
import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useApp } from '../state/app.jsx';
import { Kbd, AmountInput, Empty, ModeSwitch, showForm, useRowNav } from '../components/ui.jsx';
import { useHotkeys, enterToNext } from '../components/keys.js';
import { qtyText, parseQty } from '../db/inventory.js';
import { stockSummary, itemVouchers, godownSummary } from '../db/reports.js';
import { money } from '../lib/money.js';
import { toBS } from '../lib/nepdate.js';
import { PeriodLine } from './Reports.jsx';
import { ItemImport } from '../components/ItemImport.jsx';
import { ItemSyncNote } from '../sync/CloudUI.jsx';
import { StockGroupSelect, StockGroupFields, UnitSelect, GodownSelect, itemAccountOptions, StockItemModal } from '../components/StockGroupSelect.jsx';

import { RATE_SCALE } from '../lib/currencies.js';

// NPR per 1 unit of a currency, from the books' rates as on the first day (INR is pegged at 1.6)
export const fxOf = (book, code) => (code === 'NPR' ? 1 : (book.rateOn(code, book.company().books_from) ?? 0) / RATE_SCALE || (code === 'INR' ? 1.6 : 0));
const CUR_SIGN = { NPR: 'Rs', INR: '₹', USD: '$' };

const TABS = [['items', 'Stock items'], ['groups', 'Stock groups'], ['units', 'Units'], ['godowns', 'Godowns']];

export function InventoryMasters({ params }) {
  const { mastersMode, setMastersMode, book } = useApp();
  const [tab, setTab] = useState(params.tab || 'items');
  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Inventory Info</h1>
        <ModeSwitch mode={mastersMode} setMode={setMastersMode} show={book.can('stock.edit')} />
      </div>
      <div className="toolbar">
        <div className="chips">
          {TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </div>
      </div>
      {tab === 'items' && <ItemsTab />}
      {tab === 'groups' && <SimpleTab kind="group" />}
      {tab === 'units' && <SimpleTab kind="unit" />}
      {tab === 'godowns' && <GodownsTab />}
    </div>
  );
}

/** Shared: list on the left, create/alter form on the right, delete when unused */
function useMasterForm(blank) {
  const [f, setF] = useState(blank);
  const [err, setErr] = useState('');
  const formRef = useRef(null);
  const alter = (row) => { flushSync(() => { setF(row); setErr(''); }); showForm(formRef.current); };
  const reset = () => { setF(blank); setErr(''); };
  return { f, setF, err, setErr, formRef, alter, reset };
}

function ItemsTab() {
  const { book, version, showToast, confirm, mastersMode, workDate } = useApp();
  const editing = mastersMode === 'alter' && book.can('stock.edit');
  const units = useMemo(() => book.units(), [book, version]);
  const groups = useMemo(() => book.stockGroups(), [book, version]);
  const godowns = useMemo(() => book.godowns(), [book, version]);
  const mainGodown = godowns.find((g) => g.system)?.id;
  const [q, setQ] = useState('');
  const [importing, setImporting] = useState(false);
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return book.stockItems()
      .filter((it) => !needle || it.name.toLowerCase().includes(needle) || it.alias.toLowerCase().includes(needle))
      .map((it) => ({ ...it, unit: book.unit(it.unit_id), group: it.group_id ? book.stockGroup(it.group_id).name : '', onHand: book.itemHistory(it.id, { to: workDate }).qty }));
  }, [book, version, q, workDate]);
  const pcs = units.find((u) => u.symbol === 'pcs') || units[0];
  const blank = { id: null, name: '', alias: '', group_id: '', unit_id: pcs?.id || '', openingQty: '', openingRate: 0, opening_value: 0, opening_godown_id: '', reorderQty: '', sales_ledger_id: '', purchase_ledger_id: '', vatMode: 'std', vatOther: '', inr_rate: 0, landing_rate: 0, selling_rate: 0, mrp: 0, opening_cur: 'INR', opening_fx: fxOf(book, 'INR') };
  const stdRate = Number(book.company().vat_rate);
  const tradeLedgers = useMemo(() => {
    const all = book.ledgers();
    return {
      sales: all.filter((l) => book.ledgerIn(l.id, 'Sales Accounts')),
      purchase: all.filter((l) => book.ledgerIn(l.id, 'Purchase Accounts')),
    };
  }, [book, version]);
  // the form's VAT choice from a stored rate: null = standard, 0 = exempt, anything else = other
  const vatForm = (r) => (r == null ? { vatMode: 'std', vatOther: '' } : Number(r) === 0 ? { vatMode: 'exempt', vatOther: '' } : { vatMode: 'other', vatOther: String(r) });
  const vatLabel = (r) => (r == null ? '' : Number(r) === 0 ? 'VAT exempt' : `VAT ${r}%`);
  const { f, setF, err, setErr, formRef, alter, reset } = useMasterForm(blank);
  const unitOf = units.find((u) => u.id === Number(f.unit_id));
  const save = () => {
    const oq = parseQty(f.openingQty), rq = parseQty(f.reorderQty);
    if (oq === null || rq === null) { setErr('Quantities must be numbers.'); return; }
    try {
      if (f.vatMode === 'other' && !(Number(f.vatOther) > 0)) { setErr('Enter the VAT rate, or choose Exempt.'); return; }
      book.saveStockItem({
        ...f, opening_qty: oq, reorder_qty: rq, opening_frate: oq ? f.openingRate || 0 : 0,
        inr_rate: f.opening_cur === 'INR' && f.openingRate > 0 ? f.openingRate : f.inr_rate, opening_fx: f.opening_cur === 'NPR' ? 1 : Number(f.opening_fx), group_id: f.group_id || null, opening_godown_id: f.opening_godown_id || null,
        sales_ledger_id: f.sales_ledger_id || null, purchase_ledger_id: f.purchase_ledger_id || null,
        vat_rate: f.vatMode === 'std' ? null : f.vatMode === 'exempt' ? 0 : Number(f.vatOther),
      });
      showToast(`Item “${f.name.trim()}” saved`);
      reset();
    } catch (e) { setErr(e.message); }
  };
  const remove = async () => {
    const why = book.inventoryDeleteBlock('item', f.id);
    if (why) { setErr(`Can’t delete: ${why}`); return; }
    if (!(await confirm(`Delete the item “${f.name}”?`, 'Delete item'))) return;
    book.deleteInventoryMaster('item', f.id);
    showToast('Item deleted');
    reset();
  };
  useHotkeys(editing ? { 'Ctrl+s': save, 'Ctrl+a': save, ...(f.id ? { 'Alt+d': remove } : {}) } : {});
  // opening stock is typed as quantity × rate, like a bill line; the value is worked out
  const setOpening = (patch) => {
    const next = { ...f, ...patch };
    const q = parseQty(next.openingQty);
    const fx = next.opening_cur === 'NPR' ? 1 : Number(next.opening_fx) || 0;
    setF({ ...next, opening_value: q > 0 ? Math.round((q * (next.openingRate || 0) * fx) / 1000) : 0 });
  };

  return (
    <div className={editing ? 'split' : ''}>
      <div>
        <div className="toolbar"><input className="grow" placeholder="Search by name or part no.…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search items" /><span className="muted small">{items.length} items</span><ItemSyncNote />{book.can('stock.edit') && <button className="primary" onClick={() => setImporting(true)}>⇪ Import Excel</button>}</div>
        {importing && <ItemImport onClose={() => setImporting(false)} />}
        {items.length === 0 ? <Empty>{q ? 'No item matches.' : 'No stock items yet. Create the first one on the right.'}</Empty> : (
          <div className="items-scroll"><table className="grid">
            <thead><tr><th>Part no.</th><th>Item</th><th>Group</th><th className="num">INR ₹</th><th className="num">Landing</th><th className="num">Selling</th><th className="num">MRP</th><th className="num">On hand</th><th /></tr></thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id} className={f.id === it.id ? 'row-hi' : ''}>
                  <td className="nowrap"><b>{it.alias}</b></td>
                  <td>{it.name}{it.vat_rate != null && <span className="badge">{vatLabel(it.vat_rate)}</span>}</td>
                  <td className="muted">{it.group}</td>
                  <td className="num">{it.inr_rate ? money(it.inr_rate) : ''}</td>
                  <td className="num">{it.landing_rate ? money(it.landing_rate) : ''}</td>
                  <td className="num">{it.selling_rate ? money(it.selling_rate) : ''}</td>
                  <td className="num">{it.mrp ? money(it.mrp) : ''}</td>
                  <td className={`num ${it.onHand < 0 ? 'neg' : ''}`}>{qtyText(it.onHand)} {it.unit.symbol}{it.reorder_qty > 0 && it.onHand <= it.reorder_qty && <span className="badge warn">reorder</span>}</td>
                  <td>{editing && <button className="link small" onClick={() => alter({ ...it, group_id: it.group_id || '', openingQty: it.opening_qty ? qtyText(it.opening_qty) : '', openingRate: it.opening_frate || (it.opening_qty > 0 ? Math.round((it.opening_value * 1000) / it.opening_qty) : 0), opening_cur: it.opening_qty > 0 ? it.opening_cur : 'INR', opening_fx: it.opening_qty > 0 ? it.opening_fx : fxOf(book, 'INR'), reorderQty: it.reorder_qty ? qtyText(it.reorder_qty) : '', opening_godown_id: it.opening_godown_id || '', sales_ledger_id: it.sales_ledger_id || '', purchase_ledger_id: it.purchase_ledger_id || '', ...vatForm(it.vat_rate), inr_rate: it.inr_rate || 0, landing_rate: it.landing_rate || 0, selling_rate: it.selling_rate || 0, mrp: it.mrp || 0 })}>Alter</button>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {editing && (
        <div ref={formRef} className="card form side-form" data-nav onKeyDown={enterToNext}>
          <h3>{f.id ? 'Alter item' : 'Create item'}</h3>
          <div className="row2">
            <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Brake Pad Pulsar 150" /></label>
            <label>Part no. / code<input value={f.alias} onChange={(e) => setF({ ...f, alias: e.target.value })} placeholder="optional" /></label>
          </div>
          <div className="row2">
            <label>Stock group<StockGroupSelect value={f.group_id ? String(f.group_id) : ''} onChange={(v) => setF({ ...f, group_id: v })} /></label>
            <label>Unit<UnitSelect long value={String(f.unit_id)} onChange={(v) => setF({ ...f, unit_id: Number(v) })} /></label>
          </div>
          <fieldset className="billwise-box">
            <legend className="muted small">Opening stock (as on the first day of the books)</legend>
            <div className="row3">
              <label>Quantity<span className="with-unit"><input inputMode="decimal" value={f.openingQty} onChange={(e) => setOpening({ openingQty: e.target.value })} /><span>{unitOf?.symbol}</span></span></label>
              <label>Rate<span className="with-unit"><span>{CUR_SIGN[f.opening_cur]}</span><AmountInput aria-label="Opening rate" value={f.openingRate} onChange={(v) => setOpening({ openingRate: v })} /><span>/{unitOf?.symbol}</span></span></label>
              {/* the main godown is stored as "none" */}
              <label>Godown<GodownSelect value={String(f.opening_godown_id || mainGodown)} onChange={(v) => setF({ ...f, opening_godown_id: Number(v) === mainGodown ? '' : v })} /></label>
            </div>
            <div className="fx-line">
              <span className="muted small">Rate in</span>
              <select aria-label="Opening rate currency" className="cur-pick" value={f.opening_cur} onChange={(e) => setOpening({ opening_cur: e.target.value, opening_fx: fxOf(book, e.target.value) })}>
                {['INR', 'NPR', 'USD'].map((c) => <option key={c} value={c}>{CUR_SIGN[c]} {c}</option>)}
              </select>
              {f.opening_cur !== 'NPR' && <><span className="muted small">1 {f.opening_cur} =</span><input inputMode="decimal" aria-label="Opening exchange rate" value={f.opening_fx} onChange={(e) => setOpening({ opening_fx: e.target.value })} /><span className="muted small">NPR</span></>}
            </div>
            {f.opening_value > 0 && <span className="muted small">Value in the books Rs {money(f.opening_value)} ({f.openingQty} {unitOf?.symbol} × {CUR_SIGN[f.opening_cur]} {money(f.openingRate)}{f.opening_cur !== 'NPR' ? ` × ${f.opening_fx}` : ''})</span>}
          </fieldset>
          <fieldset className="billwise-box">
            <legend className="muted small">Rates (per {unitOf?.symbol || 'unit'})</legend>
            <div className="row3">
              <label>Landing rate<span className="with-unit"><AmountInput aria-label="Landing rate" value={f.landing_rate} onChange={(v) => setF({ ...f, landing_rate: v })} /><span>Rs</span></span></label>
              <label>Selling rate<span className="with-unit"><AmountInput aria-label="Selling rate" value={f.selling_rate} onChange={(v) => setF({ ...f, selling_rate: v })} /><span>Rs</span></span></label>
              <label>MRP<span className="with-unit"><AmountInput aria-label="MRP" value={f.mrp} onChange={(v) => setF({ ...f, mrp: v })} /><span>Rs</span></span></label>
            </div>
            <span className="muted small">
              {f.selling_rate > 0 && f.landing_rate > 0 && <>Margin <b className={f.selling_rate < f.landing_rate ? 'neg' : ''}>{(((f.selling_rate - f.landing_rate) / f.selling_rate) * 100).toFixed(1)}%</b> on landing. </>}
              {f.mrp > 0 && f.selling_rate > f.mrp && <b className="neg">Selling rate is above the MRP.</b>}
              {!f.selling_rate && 'The selling rate fills the rate when you pick this item on a sales voucher.'}
            </span>
          </fieldset>
          <div className="row2">
            <label>VAT
              <select value={f.vatMode} onChange={(e) => setF({ ...f, vatMode: e.target.value })}>
                <option value="std">Standard ({stdRate}%)</option>
                <option value="exempt">Exempt (no VAT)</option>
                <option value="other">Other rate…</option>
              </select>
            </label>
            {f.vatMode === 'other' && (
              <label>Rate<span className="with-unit"><input inputMode="decimal" value={f.vatOther} onChange={(e) => setF({ ...f, vatOther: e.target.value })} placeholder="e.g. 5" /><span>%</span></span></label>
            )}
          </div>
          {/* most items never need this, so it stays closed unless the item uses it */}
          <details className="optional-box" key={f.id || 'new'} open={!!(f.sales_ledger_id || f.purchase_ledger_id)}>
            <summary>
              <b>Accounts</b> <span className="muted small">(optional)</span>
              <span className="muted small summary-line"> · {f.sales_ledger_id || f.purchase_ledger_id
                ? [f.sales_ledger_id && `sales in ${book.ledger(Number(f.sales_ledger_id))?.name}`, f.purchase_ledger_id && `purchases in ${book.ledger(Number(f.purchase_ledger_id))?.name}`].filter(Boolean).join(', ')
                : 'uses the bill’s sales and purchase accounts'}</span>
            </summary>
            <p className="muted small">Only needed to see sales or purchases of different products separately in Profit &amp; Loss, such as Sales – Tyres and Sales – Oil.</p>
            <label>Count sales of this item in
              <select value={f.sales_ledger_id} onChange={(e) => setF({ ...f, sales_ledger_id: e.target.value })}>
                {itemAccountOptions(book, 'sales', f.sales_ledger_id).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label>Count purchases of this item in
              <select value={f.purchase_ledger_id} onChange={(e) => setF({ ...f, purchase_ledger_id: e.target.value })}>
                {itemAccountOptions(book, 'purchase', f.purchase_ledger_id).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            {tradeLedgers.sales.length + tradeLedgers.purchase.length <= 2 && (
              <p className="muted small">To use one, first create a ledger such as “Sales – Tyres” under Sales Accounts.</p>
            )}
          </details>
          <label>Reorder level <span className="muted small">(warn when stock falls to this)</span><span className="with-unit"><input inputMode="decimal" value={f.reorderQty} onChange={(e) => setF({ ...f, reorderQty: e.target.value })} placeholder="0" /><span>{unitOf?.symbol}</span></span></label>
          {err && <div className="error">{err}</div>}
          <div className="actions">
            {f.id && <button className="ghost danger-ghost" onClick={remove}>Delete</button>}
            <span className="grow" />
            {f.id && <button className="ghost" onClick={reset}>New instead</button>}
            <button className="primary" onClick={save}>Save <Kbd>Ctrl+S</Kbd></button>
          </div>
        </div>
      )}
    </div>
  );
}

const SIMPLE = {
  group: { title: 'stock group', list: (b) => b.stockGroups(), save: (b, f) => b.saveStockGroup({ ...f, parent_id: f.parent_id || null }), blank: { id: null, name: '', alias: '', parent_id: '', add_qty: false } },
  unit: { title: 'unit', list: (b) => b.units(), save: (b, f) => b.saveUnit({ ...f, decimals: Number(f.decimals) }), blank: { id: null, symbol: '', name: '', decimals: 0 } },
  godown: { title: 'godown', list: (b) => b.godowns(), save: (b, f) => b.saveGodown(f), blank: { id: null, name: '' } },
};

function SimpleTab({ kind }) {
  const { book, version, showToast, confirm, mastersMode } = useApp();
  const editing = mastersMode === 'alter' && book.can('stock.edit');
  const spec = SIMPLE[kind];
  const rows = useMemo(() => spec.list(book), [book, version, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const { f, setF, err, setErr, formRef, alter, reset } = useMasterForm(spec.blank);
  const label = (r) => (kind === 'unit' ? r.symbol : r.name);
  const save = () => {
    try { spec.save(book, f); showToast(`${spec.title[0].toUpperCase()}${spec.title.slice(1)} saved`); reset(); } catch (e) { setErr(e.message); }
  };
  const remove = async () => {
    const why = book.inventoryDeleteBlock(kind, f.id);
    if (why) { setErr(`Can’t delete: ${why}`); return; }
    if (!(await confirm(`Delete the ${spec.title} “${label(f)}”?`, 'Delete'))) return;
    book.deleteInventoryMaster(kind, f.id);
    showToast('Deleted');
    reset();
  };
  useHotkeys(editing ? { 'Ctrl+s': save, 'Ctrl+a': save, ...(f.id ? { 'Alt+d': remove } : {}) } : {});
  const countItems = (r) => book.get(`SELECT COUNT(*) AS n FROM stock_items WHERE ${kind === 'group' ? 'group_id' : kind === 'unit' ? 'unit_id' : 'opening_godown_id'} = ?`, [r.id]).n;
  return (
    <div className={editing ? 'split' : ''}>
      <table className="grid">
        <thead><tr><th>{kind === 'unit' ? 'Symbol' : 'Name'}</th><th>{kind === 'unit' ? 'Name' : kind === 'group' ? 'Under' : ''}</th>{kind === 'unit' && <th>Decimals</th>}<th className="num">{kind === 'godown' ? '' : 'Items'}</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={f.id === r.id ? 'row-hi' : ''}>
              <td>{label(r)}{r.alias ? <span className="muted small"> · {r.alias}</span> : null}{r.system ? <span className="badge">main</span> : null}{r.add_qty ? <span className="badge">qty added</span> : null}</td>
              <td className="muted">{kind === 'unit' ? r.name : kind === 'group' ? (r.parent_id ? book.stockGroup(r.parent_id).name : 'Primary') : ''}</td>
              {kind === 'unit' && <td className="muted">{r.decimals}</td>}
              <td className="num muted">{kind === 'godown' ? '' : countItems(r) || ''}</td>
              <td>{editing && <button className="link small" onClick={() => alter({ ...r, parent_id: r.parent_id || '', add_qty: !!r.add_qty })}>Alter</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <div ref={formRef} className="card form side-form" data-nav onKeyDown={enterToNext}>
          <h3>{f.id ? `Alter ${spec.title}` : `Create ${spec.title}`}</h3>
          {kind === 'unit' ? (
            <>
              <div className="row2">
                <label>Symbol<input value={f.symbol} onChange={(e) => setF({ ...f, symbol: e.target.value })} placeholder="pcs, set, ltr, box…" /></label>
                <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="optional" /></label>
              </div>
              <label>Decimal places
                <select value={f.decimals} onChange={(e) => setF({ ...f, decimals: Number(e.target.value) })}>
                  {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? '0 (whole numbers only)' : n}</option>)}
                </select>
              </label>
            </>
          ) : kind === 'group' ? (
            <StockGroupFields book={book} f={f} setF={setF} exclude={f.id} />
          ) : (
            <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          )}
          {err && <div className="error">{err}</div>}
          <div className="actions">
            {f.id && <button className="ghost danger-ghost" onClick={remove}>Delete</button>}
            <span className="grow" />
            {f.id && <button className="ghost" onClick={reset}>New instead</button>}
            <button className="primary" onClick={save}>Save <Kbd>Ctrl+S</Kbd></button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- Godowns and what is in them (Tally's Godown Summary) ----------------
/**
 * Each godown with its item count and stock value; open one (click its name, or ↑/↓ and Enter) to see its items,
 * alter or delete an item there, or see an item's movements in that godown.
 * A godown can be deleted only while no stock has ever been kept in it.
 */
export function GodownsTab({ report = false }) {
  const { book, version, period, showToast, confirm, mastersMode, nav } = useApp();
  const mayEdit = book.can('stock.edit');
  const editing = !report && mastersMode === 'alter' && mayEdit;
  const asOf = period.to;
  const rows = useMemo(() => godownSummary(book, asOf), [book, version, asOf]);
  const [openId, setOpenId] = useState(() => (rows.length === 1 ? rows[0].id : null));
  const [altering, setAltering] = useState(null); // stock item open in its popup
  const toggle = (id) => setOpenId((cur) => (cur === id ? null : id));
  const [row, setRow] = useRowNav(rows.length, (i) => toggle(rows[i].id), [asOf]);
  const { f, setF, err, setErr, formRef, alter, reset } = useMasterForm({ id: null, name: '' });
  const save = () => {
    try { book.saveGodown(f); showToast('Godown saved'); reset(); } catch (e) { setErr(e.message); }
  };
  const removeGodown = async (g) => {
    const why = book.inventoryDeleteBlock('godown', g.id);
    if (why) { (editing && f.id === g.id ? setErr : (m) => showToast(m, 'warn'))(`Can’t delete ${g.name}: ${why}`); return; }
    if (!(await confirm(`Delete the godown “${g.name}”?`, 'Delete'))) return;
    try {
      book.deleteInventoryMaster('godown', g.id);
      showToast(`Godown “${g.name}” deleted`);
      if (f.id === g.id) reset();
      if (openId === g.id) setOpenId(null);
    } catch (e) { showToast(e.message, 'warn'); }
  };
  const removeItem = async (it) => {
    const why = book.inventoryDeleteBlock('item', it.id);
    if (why) { showToast(`Can’t delete ${it.name}: ${why}`, 'warn'); return; }
    if (!(await confirm(`Delete the item “${it.name}”?`, 'Delete item'))) return;
    try { book.deleteInventoryMaster('item', it.id); showToast(`Item “${it.name}” deleted`); } catch (e) { showToast(e.message, 'warn'); }
  };
  useHotkeys(editing ? { 'Ctrl+s': save, 'Ctrl+a': save, ...(f.id ? { 'Alt+d': () => removeGodown(f) } : {}) } : {});
  const total = rows.reduce((t, g) => t + g.value, 0);
  return (
    <div className={editing ? 'split' : ''}>
      <div>
        <p className="muted small">Stock as on {toBS(asOf)} (end of the Current Period). Click a godown, or press Enter on it, to see what is in it.</p>
        <table className="grid godowns">
          <thead><tr><th>Godown</th><th className="num">Items</th><th className="num">Stock value</th><th /></tr></thead>
          <tbody>
            {rows.map((g, i) => (
              <GodownRows key={g.id} g={g} hi={i === row} open={openId === g.id} onPick={() => { setRow(i); toggle(g.id); }}
                editing={editing} mayEdit={mayEdit} book={book}
                onAlterGodown={() => alter({ id: g.id, name: g.name })} onDeleteGodown={() => removeGodown(g)}
                onAlterItem={(it) => setAltering(book.stockItem(it.id))} onDeleteItem={removeItem}
                onMovements={(it) => nav.go('itemvouchers', { itemId: it.id, godownId: g.id })} />
            ))}
          </tbody>
          <tfoot><tr className="total"><td>Total</td><td /><td className="num">{money(total)}</td><td /></tr></tfoot>
        </table>
      </div>
      {editing && (
        <div ref={formRef} className="card form side-form" data-nav onKeyDown={enterToNext}>
          <h3>{f.id ? 'Alter godown' : 'Create godown'}</h3>
          <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          {err && <div className="error">{err}</div>}
          <div className="actions">
            {f.id && <button className="ghost danger-ghost" onClick={() => removeGodown(f)}>Delete <Kbd>Alt+D</Kbd></button>}
            <span className="grow" />
            {f.id && <button className="ghost" onClick={reset}>New instead</button>}
            <button className="primary" onClick={save}>Save <Kbd>Ctrl+S</Kbd></button>
          </div>
        </div>
      )}
      {altering && <StockItemModal item={altering} onClose={() => setAltering(null)} onSaved={() => setAltering(null)} onDeleted={() => setAltering(null)} />}
    </div>
  );
}

function GodownRows({ g, hi, open, onPick, editing, mayEdit, book, onAlterGodown, onDeleteGodown, onAlterItem, onDeleteItem, onMovements }) {
  const block = mayEdit ? book.inventoryDeleteBlock('godown', g.id) : 'no';
  return (
    <>
      <tr className={`${hi ? 'row-hi' : ''} ${open ? 'gd-open' : ''}`}>
        <td>
          <button className="link gd-name" onClick={onPick} aria-expanded={open}>{open ? '▾' : '▸'} {g.name}</button>
          {g.system ? <span className="badge">main</span> : null}
        </td>
        <td className="num">{g.count || <span className="muted">none</span>}</td>
        <td className="num">{g.count ? money(g.value) : ''}</td>
        <td className="gd-acts">
          {editing && <button className="link small" onClick={onAlterGodown}>Alter</button>}
          {mayEdit && !block && <button className="link small danger-link" onClick={onDeleteGodown} title="No stock has ever been kept here">Delete</button>}
        </td>
      </tr>
      {open && (
        <tr className="gd-items-row">
          <td colSpan={4}>
            {g.items.length === 0 ? (
              <div className="muted small gd-empty">
                No items in {g.name}.{' '}
                {g.system ? 'The main godown always stays.' : block ? `It can’t be deleted: ${block.toLowerCase()}` : mayEdit ? 'It can be deleted.' : ''}
              </div>
            ) : (
              <table className="grid gd-items">
                <thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Rate</th><th className="num">Value</th><th /></tr></thead>
                <tbody>
                  {g.items.map((it) => (
                    <tr key={it.id} className={it.negative ? 'neg-row' : ''}>
                      <td>{it.name}{it.alias ? <span className="muted small"> · {it.alias}</span> : null}</td>
                      <td className={`num ${it.negative ? 'neg' : ''}`}>{qtyText(it.qty)} {it.unit}</td>
                      <td className="num">{it.rate ? money(it.rate) : ''}</td>
                      <td className="num">{money(it.value)}</td>
                      <td className="gd-acts">
                        <button className="link small" onClick={() => onMovements(it)}>Movements</button>
                        {mayEdit && <button className="link small" onClick={() => onAlterItem(it)}>Alter</button>}
                        {mayEdit && <button className="link small danger-link" onClick={() => onDeleteItem(it)}>Delete</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {g.items.length > 0 && block && <div className="muted small gd-empty">{g.system ? 'The main godown always stays.' : 'A godown with stock (or past stock) can’t be deleted.'}</div>}
          </td>
        </tr>
      )}
    </>
  );
}

/** Display › Godown Summary: the same list, read and drill down */
export function GodownSummary() {
  return (
    <div className="screen">
      <div className="screen-head"><h1>Godown Summary</h1><PeriodLine /></div>
      <GodownsTab report />
    </div>
  );
}

// ---------------- Stock Summary ----------------
export function StockSummary() {
  const { book, version, period, nav } = useApp();
  const godowns = useMemo(() => book.godowns(), [book, version]);
  const [godownId, setGodownId] = useState(0);
  const s = useMemo(() => stockSummary(book, period.from, period.to, { godownId: godownId || null }), [book, version, period, godownId]);
  const flat = s.groups.flatMap((g) => g.items);
  const [row, setRow] = useRowNav(flat.length, (i) => nav.go('itemvouchers', { itemId: flat[i].id, godownId }), [godownId, period]);
  const q = (r, qty) => `${qtyText(qty)} ${r.unit}`;
  const mismatch = s.openingCheck.items !== s.openingCheck.ledgers && !godownId;
  let idx = -1;
  return (
    <div className="screen">
      <div className="screen-head"><h1>Stock Summary</h1><PeriodLine /><button className="ghost small" title="Reorder points, what to order today, ageing" onClick={() => openIntel({ view: 'rop' })}>Inventory Intelligence</button></div>
      <div className="toolbar">
        <label className="inline">Godown
          <select value={godownId} onChange={(e) => setGodownId(Number(e.target.value))}>
            <option value={0}>All godowns</option>
            {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
        <span className="grow" />
        <strong>Closing value: {money(s.totals.closing)}</strong>
      </div>
      {mismatch && (
        <div className="warn-box">Item opening values add up to <b>{money(s.openingCheck.items)}</b>, but the Stock-in-Hand ledgers’ opening is <b>{money(s.openingCheck.ledgers)}</b>. Make them match (Alter the Opening Stock ledger or the items), or the Balance Sheet will show a difference.</div>
      )}
      {flat.length === 0 ? <Empty>No stock items yet. Create them in Inventory Info → Stock Items.</Empty> : (
        <table className="grid stock-summary">
          <thead>
            <tr><th rowSpan={2}>Item</th><th colSpan={2} className="c">Opening</th><th colSpan={2} className="c">Inwards</th><th colSpan={2} className="c">Outwards</th><th colSpan={3} className="c">Closing</th></tr>
            <tr><th className="num">Qty</th><th className="num">Value</th><th className="num">Qty</th><th className="num">Value</th><th className="num">Qty</th><th className="num">Value</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Value</th></tr>
          </thead>
          <tbody>
            {s.groups.map((g) => [
              g.qty ? (
                <tr key={`g${g.id}`} className="strong group-row"><td>{g.name}</td>
                  <td className="num">{g.qty.opening ? `${qtyText(g.qty.opening)} ${g.qty.unit}` : ''}</td><td className="num">{g.opening ? money(g.opening) : ''}</td>
                  <td className="num">{g.qty.inQ ? `${qtyText(g.qty.inQ)} ${g.qty.unit}` : ''}</td><td className="num">{g.inV ? money(g.inV) : ''}</td>
                  <td className="num">{g.qty.outQ ? `${qtyText(g.qty.outQ)} ${g.qty.unit}` : ''}</td><td className="num">{g.outV ? money(g.outV) : ''}</td>
                  <td className="num">{qtyText(g.qty.closing)} {g.qty.unit}</td><td /><td className="num">{money(g.closing)}</td></tr>
              ) : (
                <tr key={`g${g.id}`} className="strong group-row"><td colSpan={2}>{g.name}</td><td className="num">{g.opening ? money(g.opening) : ''}</td><td /><td className="num">{g.inV ? money(g.inV) : ''}</td><td /><td className="num">{g.outV ? money(g.outV) : ''}</td><td /><td /><td className="num">{money(g.closing)}</td></tr>
              ),
              ...g.items.map((r) => {
                idx++;
                const i = idx;
                return (
                  <tr key={r.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('itemvouchers', { itemId: r.id, godownId })}>
                    <td style={{ paddingLeft: 26 }}>{r.name}{r.alias && <span className="muted small"> · {r.alias}</span>}{r.reorder ? <span className="badge warn">reorder</span> : null}</td>
                    <td className="num">{r.opening.qty ? q(r, r.opening.qty) : ''}</td><td className="num">{r.opening.value ? money(r.opening.value) : ''}</td>
                    <td className="num">{r.inQ ? q(r, r.inQ) : ''}</td><td className="num">{r.inV ? money(r.inV) : ''}</td>
                    <td className="num">{r.outQ ? q(r, r.outQ) : ''}</td><td className="num">{r.outV ? money(r.outV) : ''}</td>
                    <td className={`num ${r.negative ? 'neg' : ''}`}><strong>{q(r, r.closing.qty)}</strong></td>
                    <td className="num muted">{r.rate ? money(r.rate) : ''}</td>
                    <td className="num"><strong>{money(r.closing.value)}</strong></td>
                  </tr>
                );
              }),
            ])}
          </tbody>
          <tfoot><tr className="total"><td colSpan={2}>Grand total</td><td className="num">{money(s.totals.opening)}</td><td /><td className="num">{money(s.totals.inV)}</td><td /><td className="num">{money(s.totals.outV)}</td><td /><td /><td className="num">{money(s.totals.closing)}</td></tr></tfoot>
        </table>
      )}
      <p className="muted small">Valued at weighted average cost. Outwards are shown at cost, not at the sale price. Double-click an item for its vouchers. Closing value is the closing stock in Profit &amp; Loss and the Balance Sheet.</p>
    </div>
  );
}

/** One item's vouchers in the period, with running balance (Tally's Stock Item Vouchers) */
export function ItemVouchers({ params }) {
  const { book, version, period, nav } = useApp();
  const r = useMemo(() => itemVouchers(book, params.itemId, period.from, period.to, { godownId: params.godownId || null }), [book, version, period, params]);
  const [row, setRow] = useRowNav(r.rows.length, (i) => nav.go('voucher', { id: r.rows[i].voucher_id }), [period]);
  const u = r.unit.symbol;
  return (
    <div className="screen">
      <div className="screen-head"><h1>{r.item.name}</h1><PeriodLine /><button className="ghost small" title="This part's vendor in Inventory Intelligence" onClick={() => { const v = [...r.rows].reverse().find((m) => m.qty > 0 && m.party)?.party; openIntel(v ? { vendor: v } : { filter: 'Today' }); }}>Reorder view</button></div>
      <p className="muted">{r.item.alias && <>Part no. {r.item.alias} · </>}Opening {qtyText(r.opening.qty)} {u} ({money(r.opening.value)}) · Closing {qtyText(r.closing.qty)} {u} ({money(r.closing.value)})</p>
      {r.rows.length === 0 ? <Empty>No movement in this period.</Empty> : (
        <table className="grid">
          <thead><tr><th>Date (BS)</th><th>Voucher</th><th>Party</th><th>Godown</th><th className="num">In</th><th className="num">Out</th><th className="num">Value</th><th className="num">Balance</th></tr></thead>
          <tbody>
            {r.rows.map((m, i) => (
              <tr key={m.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('voucher', { id: m.voucher_id })}>
                <td className="nowrap">{toBS(m.date)}</td>
                <td className="nowrap">{m.typeLabel} <span className="muted small">{m.no}</span></td>
                <td className="ellipsis">{m.party}</td>
                <td className="muted">{m.godown}</td>
                <td className="num">{m.qty > 0 ? `${qtyText(m.qty)} ${u}` : ''}</td>
                <td className="num">{m.qty < 0 ? `${qtyText(-m.qty)} ${u}` : ''}</td>
                <td className="num">{money(Math.abs(m.value))}</td>
                <td className={`num ${m.balQty < 0 ? 'neg' : ''}`}>{qtyText(m.balQty)} {u}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
