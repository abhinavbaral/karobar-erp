import { useState } from 'react';
import { useApp } from '../state/app.jsx';
import { DateInput } from '../components/ui.jsx';
import { collect, excelSheets, tallyXml, busySheets, workbook } from '../lib/exporters.js';
import { todayIso } from '../lib/nepdate.js';

function save(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
const safe = (s) => String(s || 'company').replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'company';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The books out again: Excel, Tally XML, or Excel for Busy */
export function ExportPanel() {
  const { book, showToast } = useApp();
  const company = book.company();
  const [from, setFrom] = useState(company.books_from);
  const [to, setTo] = useState(todayIso());
  const [cloud, setCloud] = useState(true);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const name = safe(company.name);

  const go = async (what) => {
    setErr('');
    if (from > to) { setErr('The “from” date is after the “to” date.'); return; }
    setBusy(what);
    try {
      await new Promise((ok) => setTimeout(ok, 20));
      const d = collect(book, { from, to, cloud });
      if (what === 'excel') save(`${name} - Karobar Khata.xlsx`, await workbook(excelSheets(d)), XLSX_TYPE);
      if (what === 'tally') save(`${name} - 1 Tally masters.xml`, tallyXml(d).masters, 'application/xml');
      if (what === 'tally2') save(`${name} - 2 Tally vouchers.xml`, tallyXml(d).vouchers, 'application/xml');
      if (what === 'busy') save(`${name} - for Busy.xlsx`, await workbook(busySheets(d)), XLSX_TYPE);
      showToast(`${d.ledgers.length} ledgers, ${d.items.length} items, ${d.vouchers.length} vouchers exported`);
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  return (
    <div className="card form" style={{ marginTop: 12 }}>
      <p style={{ margin: 0 }}>Everything in these books: groups, ledgers with opening balances and bills, units, stock groups, godowns, stock items with opening stock, cost centres, and the vouchers between these dates with their stock lines.</p>
      <div className="row3">
        <label>From (BS)<DateInput value={from} onChange={setFrom} label="From" /></label>
        <label>To (BS)<DateInput value={to} onChange={setTo} label="To" /></label>
        <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={cloud} onChange={(e) => setCloud(e.target.checked)} /> Include sales, purchases and money from the business screens</label>
      </div>
      <div className="import-how">
        <div><strong>Excel</strong><span className="muted small">One workbook, a sheet each for Ledgers, Stock Items, Vouchers, Stock Lines, Bills and the rest. Its Ledgers and Vouchers sheets come back in through Import of Data.</span>
          <button className="primary" disabled={!!busy} onClick={() => go('excel')}>{busy === 'excel' ? 'Making…' : 'Export to Excel'}</button></div>
        <div><strong>Tally</strong><span className="muted small">Two XML files. In TallyPrime: open (or create) the company, Alt+O Import → Masters → file 1, then Import → Transactions → file 2. Ledgers, items, godowns, opening stock, bills and stock lines all go across.</span>
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            <button className="primary" disabled={!!busy} onClick={() => go('tally')}>{busy === 'tally' ? 'Making…' : '1. Tally masters'}</button>
            <button className="primary" disabled={!!busy} onClick={() => go('tally2')}>{busy === 'tally2' ? 'Making…' : '2. Tally vouchers'}</button>
          </div></div>
        <div><strong>Busy</strong><span className="muted small">An Excel workbook in Busy’s layout: Accounts, Items, Units, Material Centres, and a sheet per voucher type. In Busy: Administration → Data Export/Import → Import Masters from Excel (accounts and items first), then Import Vouchers from Excel. Busy asks you to map the columns once per voucher type.</span>
          <button className="primary" disabled={!!busy} onClick={() => go('busy')}>{busy === 'busy' ? 'Making…' : 'Export for Busy'}</button></div>
      </div>
      {err && <div className="error" role="alert">{err}</div>}
    </div>
  );
}
