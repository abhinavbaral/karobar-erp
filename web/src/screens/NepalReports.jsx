// Group Summary, Group Vouchers, FSN Analysis, Nepal Fatbari (the four IRD registers), Annex 13 and the
// balance confirmation letter: the reports the owner's phone has, in the books too.
import { useMemo, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Amount, Empty, LedgerPicker, useRowNav } from '../components/ui.jsx';
import { groupSummary, groupVouchers, fsnAnalysis, fatbari, FATBARI, annex13, confirmationLetter } from '../db/nepal.js';
import { money } from '../lib/money.js';
import { toBS, toBSLong } from '../lib/nepdate.js';
import { printHtml } from '../print/printer.js';
import { PeriodLine } from './Reports.jsx';
import { qtyText } from '../db/inventory.js';

const sMoney = (p) => (p < 0 ? `−${money(-p)}` : money(p));
const dc = (p) => (p ? `${money(Math.abs(p))} ${p < 0 ? 'Cr' : 'Dr'}` : '');
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const csvOf = (head, rows) => [head, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
function download(name, text) {
  const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function GroupPick({ book, value, onChange }) {
  const groups = [...book.groups().values()].sort((a, b) => a.name.localeCompare(b.name));
  return <select value={value || ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} aria-label="Group">
    <option value="">All primary groups</option>
    {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
  </select>;
}

// ---------------- Group Summary ----------------
export function GroupSummary({ params }) {
  const { book, version, period, nav } = useApp();
  const [gid, setGid] = useState(params.group || null);
  const r = useMemo(() => groupSummary(book, gid, period.from, period.to), [book, version, period, gid]);
  const open = (l) => (l.kind === 'group' ? setGid(l.id) : nav.go('ledger', { ledgerId: l.id }));
  const [row, setRow] = useRowNav(r.lines.length, (i) => open(r.lines[i]), [gid, period]);
  return <div className="screen">
    <div className="screen-head"><h1>Group Summary{r.group ? ` — ${r.group.name}` : ''}</h1><PeriodLine /></div>
    <div className="toolbar"><GroupPick book={book} value={gid} onChange={setGid} />
      {r.group && <button className="ghost small" onClick={() => setGid(r.group.parent_id || null)}>↑ Up a level</button>}
      {r.group && <button className="ghost small" onClick={() => nav.go('groupvouchers', { group: r.group.id })}>Its vouchers</button>}</div>
    {!r.lines.length ? <Empty>Nothing under this group in the period.</Empty> : <table className="grid">
      <thead><tr><th>Particulars</th><th className="num">Opening</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Closing</th></tr></thead>
      <tbody>{r.lines.map((l, i) => <tr key={l.kind + l.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => open(l)}>
        <td>{l.kind === 'group' ? <strong>{l.name}</strong> : l.name}</td><td className="num">{dc(l.opening)}</td><td className="num"><Amount value={l.dr} /></td><td className="num"><Amount value={l.cr} /></td><td className="num">{dc(l.closing)}</td></tr>)}</tbody>
      <tfoot><tr className="total"><td>Total</td><td className="num">{dc(r.totals.opening)}</td><td className="num">{money(r.totals.dr)}</td><td className="num">{money(r.totals.cr)}</td><td className="num">{dc(r.totals.closing)}</td></tr></tfoot>
    </table>}
    <p className="muted small">Enter on a group opens it; on a ledger, its statement.</p>
  </div>;
}

// ---------------- Group Vouchers ----------------
export function GroupVouchers({ params }) {
  const { book, version, period, nav } = useApp();
  const first = [...book.groups().values()].find((g) => g.name === 'Sundry Debtors')?.id || [...book.groups().values()][0]?.id;
  const [gid, setGid] = useState(params.group || first);
  const r = useMemo(() => (gid ? groupVouchers(book, gid, period.from, period.to) : null), [book, version, period, gid]);
  const [row, setRow] = useRowNav(r?.lines.length || 0, (i) => nav.go('voucher', { id: r.lines[i].voucher_id }), [gid, period]);
  return <div className="screen">
    <div className="screen-head"><h1>Group Vouchers{r ? ` — ${r.group.name}` : ''}</h1><PeriodLine /></div>
    <div className="toolbar"><select value={gid || ''} onChange={(e) => setGid(Number(e.target.value))} aria-label="Group">{[...book.groups().values()].sort((a, b) => a.name.localeCompare(b.name)).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
    {!r?.lines.length ? <Empty>No vouchers touched this group in the period.</Empty> : <table className="grid">
      <thead><tr><th>Miti</th><th>Type</th><th>No.</th><th>Ledgers</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
      <tbody>{r.lines.map((l, i) => <tr key={l.voucher_id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('voucher', { id: l.voucher_id })}>
        <td className="nowrap">{toBS(l.date)}</td><td>{l.typeLabel}</td><td className="nowrap">{l.no}</td><td className="ellipsis">{l.ledgers}{l.narration ? <span className="muted small"> · {l.narration}</span> : null}</td>
        <td className="num">{l.amount > 0 ? money(l.amount) : ''}</td><td className="num">{l.amount < 0 ? money(-l.amount) : ''}</td></tr>)}</tbody>
      <tfoot><tr className="total"><td colSpan={4}>Total · {r.lines.length} vouchers</td><td className="num">{money(r.dr)}</td><td className="num">{money(r.cr)}</td></tr></tfoot>
    </table>}
  </div>;
}

// ---------------- FSN Analysis ----------------
const CLS = { F: ['Fast-moving', 'ok'], S: ['Slow-moving', 'warn'], N: ['Non-moving', 'bad'] };
export function FsnAnalysis() {
  const { book, version, period, nav } = useApp();
  const [only, setOnly] = useState('');
  const r = useMemo(() => fsnAnalysis(book, period.from, period.to), [book, version, period]);
  const rows = r.rows.filter((x) => !only || x.cls === only);
  const [row, setRow] = useRowNav(rows.length, (i) => nav.go('itemvouchers', { itemId: rows[i].id }), [only, period]);
  return <div className="screen">
    <div className="screen-head"><h1>FSN Analysis</h1><PeriodLine /></div>
    <div className="kpis">{r.summary.map((s) => <div key={s.cls} className="kpi" onClick={() => setOnly(only === s.cls ? '' : s.cls)} role="button"><span>{CLS[s.cls][0]}</span><strong>{s.count} parts</strong><em>Stock {money(s.stock)}</em></div>)}</div>
    {!rows.length ? <Empty>No parts.</Empty> : <table className="grid">
      <thead><tr><th>Part</th><th>Class</th><th className="num">Sold qty</th><th className="num">Sold value</th><th className="num">In stock</th><th className="num">Stock value</th></tr></thead>
      <tbody>{rows.map((x, i) => <tr key={x.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('itemvouchers', { itemId: x.id })}>
        <td className="ellipsis">{x.alias ? <strong>{x.alias} </strong> : null}{x.name}</td><td><span className={'badge ' + CLS[x.cls][1]}>{CLS[x.cls][0]}</span></td>
        <td className="num">{qtyText(x.outQ, x.decimals)} {x.unit}</td><td className="num">{money(x.outV)}</td><td className={'num' + (x.closing.qty < 0 ? ' negqty' : '')}>{qtyText(x.closing.qty, x.decimals)} {x.unit}</td><td className="num">{money(x.closing.value)}</td></tr>)}</tbody>
    </table>}
    <p className="muted small">The parts that sold, ranked by what went out: the ones making the first 70% of it are fast, the rest slow. In stock and not sold in the period: non-moving.</p>
  </div>;
}

// ---------------- Nepal Fatbari: the four IRD registers ----------------
export function Fatbari({ params }) {
  const { book, version, period, nav } = useApp();
  const [kind, setKind] = useState(params.kind || 'sales');
  const r = useMemo(() => fatbari(book, kind, period.from, period.to), [book, version, period, kind]);
  const [title, , np] = FATBARI.find((x) => x[0] === kind);
  const party = kind.startsWith('sales') ? 'Buyer' : 'Supplier';
  const [row, setRow] = useRowNav(r.bills.length, (i) => nav.go('voucher', { id: r.bills[i].id }), [kind, period]);
  const csv = () => download(`${title} ${toBS(period.from)} to ${toBS(period.to)}.csv`, csvOf(['Miti (BS)', 'Bill No', `${party}'s Name`, `${party}'s PAN`, 'Total', 'Non-taxable', 'Taxable', 'VAT'],
    [...r.bills.map((b) => [toBS(b.date), b.ref ? `${b.ref} (${b.no})` : b.no, b.party, b.pan, (b.total / 100).toFixed(2), (b.nonTaxable / 100).toFixed(2), (b.taxable / 100).toFixed(2), (b.vat / 100).toFixed(2)]),
      ['Total', '', '', '', (r.totals.total / 100).toFixed(2), (r.totals.nonTaxable / 100).toFixed(2), (r.totals.taxable / 100).toFixed(2), (r.totals.vat / 100).toFixed(2)]]));
  return <div className="screen">
    <div className="screen-head"><h1>Nepal Fatbari — {title} <span className="muted">({np})</span></h1><PeriodLine /></div>
    <div className="toolbar"><div className="chips">{FATBARI.map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{l.replace(' Register', '')}</button>)}</div>
      <span className="grow" /><button className="ghost small" onClick={csv}>Download CSV</button></div>
    {!r.bills.length ? <Empty>Nothing in this register for the period.</Empty> : <table className="grid">
      <thead><tr><th>Miti (BS)</th><th>Bill no.</th><th>{party}’s name</th><th>{party}’s PAN</th><th className="num">Total</th><th className="num">Non-taxable</th><th className="num">Taxable</th><th className="num">VAT</th></tr></thead>
      <tbody>{r.bills.map((b, i) => <tr key={b.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('voucher', { id: b.id })}>
        <td className="nowrap">{toBS(b.date)}</td><td className="nowrap">{b.ref ? <>{b.ref} <span className="muted small">{b.no}</span></> : b.no}</td><td className="ellipsis">{b.party}</td><td>{b.pan || <span className="muted">—</span>}</td>
        <td className="num">{money(b.total)}</td><td className="num">{b.nonTaxable ? money(b.nonTaxable) : ''}</td><td className="num">{b.taxable ? money(b.taxable) : ''}</td><td className="num">{b.vat ? money(b.vat) : ''}</td></tr>)}</tbody>
      <tfoot><tr className="total"><td colSpan={4}>Total · {r.totals.count}</td><td className="num">{money(r.totals.total)}</td><td className="num">{money(r.totals.nonTaxable)}</td><td className="num">{money(r.totals.taxable)}</td><td className="num">{money(r.totals.vat)}</td></tr></tfoot>
    </table>}
    <p className="muted small">The four registers IRD asks for (sales, sales return, purchase, purchase return), each on its own, in the columns of the IRD format.</p>
  </div>;
}

// ---------------- Annex 13 ----------------
export function Annex13() {
  const { book, version, period } = useApp();
  const [min, setMin] = useState(100000);
  const r = useMemo(() => annex13(book, period.from, period.to, Math.round(min * 100)), [book, version, period, min]);
  const csv = () => download(`Annex 13 ${toBS(period.from)} to ${toBS(period.to)}.csv`, csvOf(['S.N.', 'PAN', 'Name', 'Taxable purchase', 'Non-taxable purchase', 'Taxable sales', 'Non-taxable sales'],
    r.rows.map((x, i) => [i + 1, x.pan, x.party, (x.pTaxable / 100).toFixed(2), (x.pNon / 100).toFixed(2), (x.sTaxable / 100).toFixed(2), (x.sNon / 100).toFixed(2)])));
  return <div className="screen">
    <div className="screen-head"><h1>Annex 13 — party schedule <span className="muted">(अनुसूची १३)</span></h1><PeriodLine /></div>
    <div className="toolbar"><label>Parties above NPR <input type="number" value={min} onChange={(e) => setMin(Math.max(0, +e.target.value || 0))} style={{ width: 120 }} /></label>
      <span className="grow" /><button className="ghost small" onClick={csv}>Download CSV</button></div>
    {!r.rows.length ? <Empty>No party above the limit in the period.</Empty> : <table className="grid">
      <thead><tr><th>#</th><th>PAN</th><th>Name</th><th className="num">Taxable purchase</th><th className="num">Non-taxable purchase</th><th className="num">Taxable sales</th><th className="num">Non-taxable sales</th></tr></thead>
      <tbody>{r.rows.map((x, i) => <tr key={x.pan + x.party}><td>{i + 1}</td><td>{x.pan || <span className="badge bad">no PAN</span>}</td><td className="ellipsis">{x.party}</td>
        <td className="num">{x.pTaxable ? money(x.pTaxable) : ''}</td><td className="num">{x.pNon ? money(x.pNon) : ''}</td><td className="num">{x.sTaxable ? money(x.sTaxable) : ''}</td><td className="num">{x.sNon ? money(x.sNon) : ''}</td></tr>)}</tbody>
    </table>}
    <p className="muted small">Returns are taken off. {r.noPan ? `${r.noPan} part${r.noPan === 1 ? 'y has' : 'ies have'} no PAN: add it on the ledger before filing. ` : ''}The limit is set to the usual Rs 1 lakh: check this year's figure with your auditor.</p>
  </div>;
}

// ---------------- Confirmation letter ----------------
export function ConfirmationLetter({ params }) {
  const { book, version, period } = useApp();
  const [lid, setLid] = useState(params.id || null);
  const r = useMemo(() => (lid ? confirmationLetter(book, lid, period.to, money, toBSLong) : null), [book, version, period, lid]);
  const print = () => printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Balance confirmation</title></head><body><pre style="font: 14px/1.6 system-ui, sans-serif; white-space: pre-wrap; margin: 48px">${esc(r.text)}</pre></body></html>`).catch((e) => alert(e.message));
  return <div className="screen">
    <div className="screen-head"><h1>Confirmation Letter</h1><PeriodLine asOf /></div>
    <div className="toolbar"><div style={{ minWidth: 320 }}><LedgerPicker book={book} version={version} value={lid} onChange={setLid} filter={(l) => book.ledgerIn(l.id, 'Sundry Debtors', 'Sundry Creditors')} placeholder="Customer or supplier…" /></div>
      {r && <><span className="grow" /><button className="ghost small" onClick={() => navigator.clipboard?.writeText(r.text)}>Copy</button><button className="small" onClick={print}>Print</button></>}</div>
    {!r ? <Empty>Pick a customer or supplier: the letter asks them to confirm the balance in your books as on the period's end.</Empty>
      : <pre className="letter" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', background: 'var(--card, #fff)', padding: 24, borderRadius: 8, maxWidth: 720 }}>{r.text}</pre>}
  </div>;
}
