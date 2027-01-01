// Stock Items → Import: create or update many items from an Excel or CSV sheet, rates included.
// A row matches an existing item by part no., then by name. Empty cells leave the item's value as it is.
import { useMemo, useRef, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Modal } from './ui.jsx';
import { money } from '../lib/money.js';
import { RATE_SCALE } from '../lib/currencies.js';

const fxOf = (book, code) => (code === 'NPR' ? 1 : (book.rateOn(code, book.company().books_from) ?? 0) / RATE_SCALE || (code === 'INR' ? 1.6 : 0));

// sheet heading → field; headings are matched without case, spaces or punctuation
const HEADINGS = {
  name: ['name', 'itemname', 'item', 'description', 'stockitem', 'particulars'],
  alias: ['partno', 'partnumber', 'part', 'alias', 'code', 'itemcode'],
  group: ['group', 'stockgroup', 'category', 'under'],
  unit: ['unit', 'units', 'uom'],
  inr_rate: ['inrrate', 'inr', 'vendorrate', 'inrprice'],
  landing_rate: ['landingrate', 'landing', 'landedcost', 'landedrate', 'landingcost', 'cost'],
  selling_rate: ['sellingrate', 'selling', 'salesrate', 'sellingprice', 'price', 'rate', 'dealerprice'],
  mrp: ['mrp'],
  oqty: ['openingqty', 'openingquantity', 'opening', 'qty', 'quantity', 'openingstock', 'closingqty', 'stock'],
  orate: ['openingrate', 'openrate', 'stockrate'],
  ocur: ['currency', 'openingcurrency', 'cur'],
};
const RATES = [['inr_rate', 'INR rate'], ['landing_rate', 'Landing rate'], ['selling_rate', 'Selling rate'], ['mrp', 'MRP']];
const key = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** every sheet of the workbook that has a heading row with a Name or Part no. column */
async function readSheets(file) {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const sheets = [];
  for (const sheetName of wb.SheetNames) {
    const grid = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '', raw: true });
    // the heading row is the first row that has a name or part no. column
    const at = grid.findIndex((r) => r.some((c) => HEADINGS.name.includes(key(c)) || HEADINGS.alias.includes(key(c))));
    if (at < 0) continue;
    const cols = {};
    grid[at].forEach((c, i) => { for (const [f, names] of Object.entries(HEADINGS)) if (cols[f] == null && names.includes(key(c))) cols[f] = i; });
    const rows = grid.slice(at + 1).map((r, i) => ({ sheet: sheetName, line: at + i + 2, cells: r, cols })).filter((r) => r.cells.some((c) => String(c).trim() !== ''));
    if (rows.length) sheets.push({ name: sheetName, rows });
  }
  if (!sheets.length) throw new Error('No sheet has a heading row with a Name or Part no. column.');
  return sheets;
}

export async function downloadItemTemplate(book) {
  const XLSX = await import('xlsx');
  const sample = book.stockItems().slice(0, 2).map((it) => [it.name, it.alias, it.group_id ? book.stockGroup(it.group_id).name : '', book.unit(it.unit_id).symbol, it.inr_rate / 100, it.landing_rate / 100, it.selling_rate / 100, it.mrp / 100]);
  const ws = XLSX.utils.aoa_to_sheet([['Name', 'Part no', 'Group', 'Unit', 'INR rate', 'Landing rate', 'Selling rate', 'MRP', 'Opening qty', 'Opening rate', 'Currency'], ...(sample.length ? sample.map((r) => [...r, '', '', 'INR']) : [['Kit Sliding Pin', '29932007', 'Brake Parts', 'pcs', 90.35, 164, 195, 230, 20, 90.35, 'INR']])]);
  ws['!cols'] = [{ wch: 30 }, { wch: 14 }, { wch: 16 }, { wch: 6 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 11 }, { wch: 12 }, { wch: 9 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Stock items');
  XLSX.writeFile(wb, 'stock-items-template.xlsx');
}

// turn the sheet into rows saveStockItems takes, each with what it will do or why it can't
function plan(book, rows, opt, manySheets) {
  const items = book.stockItems();
  const byAlias = new Map(items.filter((i) => i.alias).map((i) => [i.alias.toLowerCase(), i]));
  const byName = new Map(items.map((i) => [i.name.toLowerCase(), i]));
  const units = book.units();
  const groups = new Map(book.stockGroups().map((g) => [g.name.toLowerCase(), g]));
  const pcs = units.find((u) => u.symbol === 'pcs') || units[0];
  const seen = new Map();
  // the description may repeat across part numbers; an item without a part no. needs a description nobody else has
  const noPartNo = new Map(items.filter((i) => !i.alias).map((i) => [i.name.toLowerCase(), 'an item already in the books']));
  const anyName = new Map(items.map((i) => [i.name.toLowerCase(), 'an item already in the books']));
  const newGroups = new Set();
  const out = rows.map(({ sheet, line: n, cells, cols }) => {
    const get = (f) => (cols[f] == null ? '' : String(cells[cols[f]] ?? '').trim());
    const line = manySheets ? `${sheet} · ${n}` : String(n);
    const r = { line, problems: [] };
    const alias = get('alias');
    const name = get('name') || alias;
    // a part no. decides which item a row is; only a row without one is matched by its name
    const was = alias ? byAlias.get(alias.toLowerCase()) || null : (name && byName.get(name.toLowerCase())) || null;
    if (!name) r.problems.push('no name or part no.');
    const dup = (alias || name).toLowerCase();
    if (dup && seen.has(dup)) r.problems.push(`same ${alias ? 'part no.' : 'item'} as ${manySheets ? '' : 'line '}${seen.get(dup)}`); else if (dup) seen.set(dup, line);
    if (name && !was) {
      const key = name.toLowerCase();
      if (!alias && anyName.has(key)) r.problems.push(`no part no., and the description is already used by ${anyName.get(key)}`);
      else if (alias && noPartNo.has(key)) r.problems.push(`${noPartNo.get(key)} has this description and no part no.`);
    }
    if (name && !r.problems.length) { anyName.set(name.toLowerCase(), `line ${line}`); if (!alias) noPartNo.set(name.toLowerCase(), `line ${line}`); }
    r.label = name || alias || '(blank)';
    // an existing part keeps its name unless the sheet gives a new one nobody else has
    let keepName = was?.name;
    if (was && get('name') && get('name').toLowerCase() !== was.name.toLowerCase()) {
      keepName = get('name');
    }
    const row = { id: was?.id, name: was ? keepName : name, alias: alias || was?.alias || '' };
    if (!was) Object.assign(row, { unit_id: pcs?.id });
    const u = get('unit');
    if (u) {
      const unit = units.find((x) => x.symbol.toLowerCase() === u.toLowerCase() || (x.name || '').toLowerCase() === u.toLowerCase());
      if (unit) row.unit_id = unit.id; else r.problems.push(`unknown unit “${u}”`);
    }
    const g = get('group');
    if (g) { const grp = groups.get(g.toLowerCase()); if (grp) row.group_id = grp.id; else { row.groupName = g; newGroups.add(g); } }
    for (const [f, what] of RATES) {
      const v = get(f);
      if (v === '') continue;
      const n = Number(v.replace(/[,₹]|rs\.?/gi, ''));
      if (!Number.isFinite(n) || n < 0) { r.problems.push(`${what} “${v}” is not a number`); continue; }
      row[f] = Math.round(n * 100);
    }
    // opening stock: qty × rate in the row's currency (or the one chosen above), valued in NPR for the books
    const oq = get('oqty');
    if (oq !== '') {
      const unit = units.find((x) => x.id === (row.unit_id ?? was?.unit_id));
      const n = Number(oq.replace(/,/g, ''));
      if (!Number.isFinite(n) || n < 0) r.problems.push(`opening qty “${oq}” is not a number`);
      else if (unit && Math.round(n * 10 ** unit.decimals) !== n * 10 ** unit.decimals) r.problems.push(`${unit.symbol} allows ${unit.decimals} decimal places`);
      else {
        const cur = (get('ocur') || opt.cur).toUpperCase().replace('RS', 'NPR');
        const fx = cur === opt.cur ? Number(opt.fx) : fxOf(book, cur);
        if (!['NPR', 'INR', 'USD'].includes(cur)) r.problems.push(`currency “${cur}” — use INR, NPR or USD`);
        else if (!(fx > 0)) r.problems.push(`no ${cur} exchange rate`);
        else {
          const rv = get('orate') || (cur === 'INR' && row.inr_rate != null ? String(row.inr_rate / 100) : '');
          const rate = rv === '' ? 0 : Number(rv.replace(/[,₹$]|rs\.?/gi, ''));
          if (!Number.isFinite(rate) || rate < 0) r.problems.push(`opening rate “${rv}” is not a number`);
          else {
            const qty = Math.round(n * 1000), frate = Math.round(rate * 100);
            Object.assign(row, { opening_qty: qty, opening_cur: cur, opening_fx: fx, opening_frate: qty ? frate : 0, opening_value: qty ? Math.round((qty * frate * fx) / 1000) : 0 });
            r.opening = qty ? `${n} × ${cur} ${rate}` : '';
          }
        }
      }
    }
    const sell = row.selling_rate ?? was?.selling_rate ?? 0, mrp = row.mrp ?? was?.mrp ?? 0;
    if (mrp && sell > mrp) r.problems.push('selling rate is above the MRP');
    r.row = row;
    // a row that matches what's already in the books (a sheet imported before) changes nothing
    const same = was && !r.problems.length && Object.entries(row).every(([k, v]) => k === 'groupName' ? false : v === undefined || (k === 'opening_fx' ? Number(was[k]) === Number(v) : was[k] === v || (was[k] ?? '') === v));
    r.action = r.problems.length ? 'skip' : same ? 'same' : was ? 'update' : 'new';
    r.show = { inr: row.inr_rate ?? was?.inr_rate, landing: row.landing_rate ?? was?.landing_rate, selling: sell, mrp };
    return r;
  });
  return { rows: out, newGroups: [...newGroups] };
}

export function ItemImport({ onClose }) {
  return <Modal title="Import stock items from Excel" onClose={onClose} width={960}><ItemImportBody onDone={onClose} onCancel={onClose} /></Modal>;
}

export function ItemImportBody({ onDone, onCancel }) {
  const { book, showToast } = useApp();
  const [opt, setOpt] = useState(() => ({ cur: 'INR', fx: fxOf(book, 'INR') }));
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [use, setUse] = useState({}); // sheet name -> ticked
  const chosen = file ? file.sheets.filter((s) => use[s.name] !== false) : [];
  const p = useMemo(() => (file ? plan(book, chosen.flatMap((s) => s.rows), opt, file.sheets.length > 1) : null), [book, file, opt, use]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (a) => (p ? p.rows.filter((r) => r.action === a).length : 0);
  const missing = false;
  const pick = async (f) => {
    if (!f) return;
    setErr(''); setBusy(true);
    try {
      const sheets = await readSheets(f);
      setUse({});
      setFile({ name: f.name, sheets });
    } catch (e) { setFile(null); setErr(e.message); } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const run = () => {
    setErr('');
    const ok = p.rows.filter((r) => r.action === 'new' || r.action === 'update');
    try {
      // groups the sheet names that don't exist yet are made first, at the top level
      const made = new Map();
      for (const g of p.newGroups) if (ok.some((r) => r.row.groupName === g)) made.set(g.toLowerCase(), book.saveStockGroup({ name: g }));
      const rows = ok.map(({ row: { groupName, ...row } }) => (groupName ? { ...row, group_id: made.get(groupName.toLowerCase()) } : row));
      const res = book.saveStockItems(rows);
      showToast(`Imported: ${res.created} new, ${res.altered} updated${made.size ? `, ${made.size} group${made.size > 1 ? 's' : ''} made` : ''}`);
      setFile(null);
      onDone?.(res);
    } catch (e) {
      const lines = e.rows?.map((x) => `${file.sheets.length > 1 ? '' : 'Line '}${ok[x.row].line}: ${x.message}`);
      setErr(lines ? `${e.message} ${lines.slice(0, 5).join(' · ')}` : e.message);
    }
  };
  const m = (v) => (v ? money(v) : '');
  return (
    <div className="item-import">
      <p className="muted small">An Excel (.xlsx) or CSV file; every sheet with a heading row is read (untick any you don't want). Columns: <b>Name</b>, <b>Part no</b>, Group, Unit, INR rate, Landing rate, Selling rate, MRP. Only Name or Part no is needed. A row with a part no. or name that already exists updates that item; an empty cell leaves its value as it is. Opening qty and Opening rate (with a Currency column, or the currency picked here) bring in opening stock; the value goes into the books in NPR. 5,000 rows import in one go.</p>
      <div className="toolbar">
        <button className="ghost" onClick={() => input.current?.click()} disabled={busy}>{busy ? 'Reading…' : file ? 'Choose another file' : 'Choose file'}</button>
        <button className="ghost" onClick={() => downloadItemTemplate(book)}>Download template</button>
        {file && <span className="muted small">{file.name}</span>}
        <span className="grow" />
        <label className="inline small">Opening rate in
          <select aria-label="Opening rate currency" value={opt.cur} onChange={(e) => setOpt({ cur: e.target.value, fx: fxOf(book, e.target.value) })}>{['INR', 'NPR', 'USD'].map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        {opt.cur !== 'NPR' && <label className="inline small">1 {opt.cur} = <input aria-label="Import exchange rate" inputMode="decimal" style={{ width: 70 }} value={opt.fx} onChange={(e) => setOpt({ ...opt, fx: e.target.value })} /> NPR</label>}
        <input ref={input} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => pick(e.target.files?.[0])} aria-label="Stock items file" />
      </div>
      {missing && <p className="error">The sheet needs a Name or Part no. column.</p>}
      {file && file.sheets.length > 1 && (
        <div className="sheet-ticks small">
          <span className="muted">Sheets:</span>
          {file.sheets.map((s) => (
            <label key={s.name} className="inline"><input type="checkbox" checked={use[s.name] !== false} onChange={(e) => setUse({ ...use, [s.name]: e.target.checked })} /> {s.name} <span className="muted">({s.rows.length} rows)</span></label>
          ))}
        </div>
      )}
      {p && !missing && (
        <>
          <p className="small"><b>{count('new')}</b> new · <b>{count('update')}</b> to update{count('same') ? <> · <b>{count('same')}</b> already up to date</> : null}{count('skip') ? <> · <b className="neg">{count('skip')}</b> skipped</> : null}
            {p.newGroups.length > 0 && <span className="muted"> · new groups: {p.newGroups.join(', ')}</span>}</p>
          <div className="import-preview" style={{ maxHeight: 360, overflow: 'auto' }}>
            <table className="grid">
              <thead><tr><th>Line</th><th>Item</th><th /><th className="num">INR ₹</th><th className="num">Landing</th><th className="num">Selling</th><th className="num">MRP</th><th>Opening</th></tr></thead>
              <tbody>
                {p.rows.slice(0, 300).map((r) => (
                  <tr key={r.line} className={r.action === 'skip' || r.action === 'same' ? 'muted' : ''}>
                    <td className="muted">{r.line}</td>
                    <td>{r.label}{r.row.alias && r.row.alias !== r.label && <span className="muted small"> · {r.row.alias}</span>}</td>
                    <td>{r.action === 'skip' ? <span className="neg small">{r.problems.join('; ')}</span> : r.action === 'same' ? <span className="small">up to date</span> : <span className={`badge ${r.action === 'new' ? '' : 'warn'}`}>{r.action === 'new' ? 'new' : 'update'}</span>}</td>
                    <td className="num">{m(r.show.inr)}</td><td className="num">{m(r.show.landing)}</td><td className="num">{m(r.show.selling)}</td><td className="num">{m(r.show.mrp)}</td><td className="small muted">{r.opening || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {p.rows.length > 300 && <p className="muted small">Showing the first 300 of {p.rows.length} rows; all of them are imported.</p>}
          </div>
        </>
      )}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        {onCancel && <button className="ghost" onClick={onCancel}>Cancel</button>}
        <button className="primary" disabled={!p || missing || !(count('new') + count('update'))} onClick={run}>
          {p && !(count('new') + count('update')) ? 'Nothing new to import' : <>Import {p ? count('new') + count('update') : ''} item{p && count('new') + count('update') === 1 ? '' : 's'}{count('skip') ? ` (skip ${count('skip')})` : ''}</>}
        </button>
      </div>
    </div>
  );
}
