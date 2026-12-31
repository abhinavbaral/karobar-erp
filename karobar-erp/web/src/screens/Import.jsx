import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { readMastersFile, readVouchersFile, readTrialBalanceFile, VOUCHER_TEMPLATE, parseTallyXml, parseTallyInventoryXml, parseTallyVouchersXml, decodeText } from '../lib/importers.js';
import { ExportPanel } from './ExportData.jsx';
import { queueHistory, onHistory, historyStatus } from '../sync/booksHistory.js';
import { isCloudId } from '../sync/cloud.js';
import { tallyAvailable, tallyCompanies, tallyMasters, tallyVouchers, tallyTrialBalance } from '../lib/tallyGateway.js';
import { compareTrialBalance } from '../db/tallyCheck.js';
import { DateInput } from '../components/ui.jsx';
import { ItemImportBody } from '../components/ItemImport.jsx';
import { planImport } from '../db/importPlan.js';
import { planVoucherImport } from '../db/voucherPlan.js';
import { VOUCHER_TYPES } from '../db/schema.js';
import { money, drcr } from '../lib/money.js';
import { toBSLong, toBS, todayIso } from '../lib/nepdate.js';
import { PRINT_DOCS, PRINT_FIELDS } from '../db/extras.js';
import { Modal } from '../components/ui.jsx';

const STATUS = { new: 'New', exists: 'Already here', error: 'Error' };

/** Import from Tally / Busy / spreadsheets: masters (ledgers, groups) and vouchers. */
export default function Import({ params }) {
  const { book } = useApp();
  const [tab, setTab] = useState(params?.tab || 'masters');
  useEffect(() => { if (params?.tab) setTab(params.tab); }, [params?.tab]);
  const [fmt, setFmt] = useState(!!params?.format);
  return (
    <div className="screen">
      <div className="screen-head"><h1>Import of Data</h1>
        {book.can('company.edit') && <div className="actions"><button className="primary" onClick={() => setFmt(true)}>Import format</button></div>}</div>
      {fmt && <FormatImport onClose={() => setFmt(false)} />}
      <div className="chips" role="tablist">
        {book.can('voucher.create') && book.can('ledger.create') && <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>Everything from Tally</button>}
        <button role="tab" aria-selected={tab === 'masters'} className={tab === 'masters' ? 'on' : ''} onClick={() => setTab('masters')}>Ledgers &amp; groups</button>
        {book.can('stock.edit') && <button role="tab" aria-selected={tab === 'items'} className={tab === 'items' ? 'on' : ''} onClick={() => setTab('items')}>Stock items (Excel)</button>}
        {book.can('voucher.create') && <button role="tab" aria-selected={tab === 'vouchers'} className={tab === 'vouchers' ? 'on' : ''} onClick={() => setTab('vouchers')}>Vouchers</button>}
        <button role="tab" aria-selected={tab === 'check'} className={tab === 'check' ? 'on' : ''} onClick={() => setTab('check')}>Check against Tally</button>
        {book.can('company.edit') && <button role="tab" aria-selected={tab === 'export'} className={tab === 'export' ? 'on' : ''} onClick={() => setTab('export')}>Export (Excel, Tally, Busy)</button>}
      </div>
      {tab === 'all' ? <TallyAll goTab={setTab} /> : tab === 'export' ? <ExportPanel /> : tab === 'items' ? <div className="card" style={{ marginTop: 12 }}><ItemImportBody /></div> : tab === 'masters' ? <MastersImport /> : tab === 'vouchers' ? <VouchersImport /> : <TallyCheck />}
    </div>
  );
}

function MastersImport() {
  const { book, version, nav, showToast } = useApp();
  const [file, setFile] = useState(null); // { name, parsed }
  const [choices, setChoices] = useState({});
  const [updateExisting, setUpdateExisting] = useState(true);
  const [flip, setFlip] = useState(false);
  const [filter, setFilter] = useState('all');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const input = useRef(null);
  const company = book.company();

  const plan = useMemo(() => (file ? planImport(book, file.parsed, choices) : null), [book, version, file, choices]);
  const ourGroups = useMemo(() => {
    const out = [];
    const walk = (g) => { out.push(g); g.children.forEach(walk); };
    [...book.groups().values()].filter((g) => !g.parent_id).forEach(walk);
    return out;
  }, [book, version]);

  const pick = async (f) => {
    if (!f) return;
    setErr(''); setDone(null); setChoices({}); setFlip(false); setBusy(true);
    try {
      const parsed = await readMastersFile(f.name, await f.arrayBuffer());
      if (!parsed.ledgers.length) throw new Error('No ledgers found in this file.');
      setFile({ name: f.name, parsed });
    } catch (e) {
      setFile(null);
      setErr(e.message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const run = () => {
    setErr('');
    try {
      const r = book.importMasters(plan, { updateExisting, flip });
      setDone(r);
      setFile(null);
      showToast(`Imported ${r.created} new ledgers${r.updated ? `, updated ${r.updated}` : ''}`);
    } catch (e) { setErr(e.message); }
  };

  const willImport = plan ? plan.counts.new + (updateExisting ? plan.counts.exists : 0) : 0;
  const rows = plan ? plan.rows.map((r, i) => ({ ...r, i })).filter((r) => filter === 'all' || r.status === filter) : [];
  const sign = flip ? -1 : 1;
  const cash = plan?.rows.find((r) => /^cash$/i.test(r.name) && r.opening);

  return (
    <>
      {!file && (
        <div className="card form">
          <p style={{ margin: 0 }}>Bring in groups, ledgers and opening balances, so nothing has to be typed again.</p>
          <div className="import-how">
            <div><strong>From Tally</strong><span className="muted small">Gateway → Export → Masters, format XML. A ledger list exported to Excel also works.</span></div>
            <div><strong>From Busy</strong><span className="muted small">Export the list of accounts with group and opening balance to Excel (.xlsx) or CSV.</span></div>
            <div><strong>Any Excel / CSV</strong><span className="muted small">Columns named Name and Group, plus Opening Balance (with Dr/Cr), or Debit and Credit. PAN, Address and Phone are picked up too.</span></div>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Opening balances are taken as on <strong>{toBSLong(company.books_from)}</strong>, when these books begin.
            Switching mid-year? Use the balances on the day before that, income and expenses included: they count as this year’s figures to date.
          </p>
          <TallyLive what="masters" onData={(parsed, label) => { setErr(''); setDone(null); setChoices({}); setFlip(false); setFile({ name: label, parsed }); }} />
          <input ref={input} type="file" accept=".xml,.xlsx,.csv,.txt" hidden onChange={(e) => pick(e.target.files?.[0])} />
          {err && <div className="error" role="alert">{err}</div>}
          {done && (
            <div className="ok-box">
              Imported: <strong>{done.created}</strong> new ledgers, <strong>{done.updated}</strong> updated, <strong>{done.groups}</strong> new groups, {done.skipped} skipped.
              {done.openingBills ? <> Opening bills kept by name: <strong>{done.openingBills}</strong>.</> : null}
              {' '}<button className="link" onClick={() => nav.go('tb')}>Check the Trial Balance</button>
            </div>
          )}
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading…' : done ? 'Import another file' : 'Choose file'}</button>
          </div>
        </div>
      )}

      {plan && (
        <>
          <div className="card">
            <div className="screen-head">
              <div>
                <strong>{file.name}</strong> <span className="badge">{plan.source}</span>
                {file.parsed.columns && <div className="muted small">Columns found: name, group{file.parsed.columns.length ? `, ${file.parsed.columns.join(', ')}` : ''}</div>}
              </div>
              <button className="ghost small" onClick={() => setFile(null)}>Choose another file</button>
            </div>
            <div className="kpis four">
              <div className="kpi"><span>New ledgers</span><strong>{plan.counts.new}</strong></div>
              <div className="kpi"><span>Already here</span><strong>{plan.counts.exists}</strong></div>
              <div className="kpi"><span>New groups</span><strong>{plan.counts.groups}</strong></div>
              <div className={`kpi ${plan.counts.error ? 'bad' : ''}`}><span>Errors (skipped)</span><strong>{plan.counts.error}</strong></div>
            </div>
            <div className={`totals-line ${plan.totals.diff ? 'warn-box' : 'ok-box'}`}>
              Opening balances: Dr {money(plan.totals.dr)} · Cr {money(plan.totals.cr)} ·{' '}
              {plan.totals.diff ? <>difference <strong>{money(plan.totals.diff)} {plan.totals.diff * sign > 0 ? 'Dr' : 'Cr'}</strong>. Fine if this file is only part of the books; otherwise check the file.</> : <strong>they tally</strong>}
            </div>
          </div>

          {plan.groups.length > 0 && (
            <div className="card">
              <h3>Groups</h3>
              <p className="muted small" style={{ margin: 0 }}>How their groups fit into Karobar Khata’s. Change any that look wrong.</p>
              <table className="grid compact">
                <thead><tr><th>Their group</th><th>Goes to</th></tr></thead>
                <tbody>
                  {plan.groups.map((g) => (
                    <tr key={g.name} className={g.action === 'unresolved' ? 'row-bad' : ''}>
                      <td>{g.name}{g.guessed && <span className="badge warn">guessed</span>}</td>
                      <td>
                        <select aria-label={`Where ${g.name} goes`}
                          value={g.action === 'create' ? `create:${g.parent}` : g.action === 'map' ? `map:${g.our}` : ''}
                          onChange={(e) => setChoices({ ...choices, [g.name]: e.target.value })}>
                          {g.action === 'unresolved' && <option value="">Choose…</option>}
                          <optgroup label="New group under…">
                            {ourGroups.map((o) => <option key={`c${o.id}`} value={`create:${o.name}`}>{'\u00a0\u00a0'.repeat(o.depth)}New “{g.name}” under {o.name}</option>)}
                            {/* parents that are new themselves, created in the same import */}
                            {plan.toCreate.filter((n) => n.our !== g.name).map((n) => (
                              <option key={`n${n.our}`} value={`create:${n.our}`}>New “{g.name}” under {n.our} (new)</option>
                            ))}
                          </optgroup>
                          <optgroup label="Put into existing group…">
                            {ourGroups.map((o) => <option key={`m${o.id}`} value={`map:${o.name}`}>{'\u00a0\u00a0'.repeat(o.depth)}{o.name}</option>)}
                          </optgroup>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="card form">
            <div className="row2">
              <fieldset className="bare">
                <strong className="small">Ledgers that already exist here</strong>
                <label className="check"><input type="radio" checked={updateExisting} onChange={() => setUpdateExisting(true)} /> Update their opening balance and details</label>
                <label className="check"><input type="radio" checked={!updateExisting} onChange={() => setUpdateExisting(false)} /> Leave them as they are</label>
              </fieldset>
              <fieldset className="bare">
                <strong className="small">Dr / Cr</strong>
                <label className="check"><input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} /> Swap Dr and Cr for every ledger</label>
                <span className="muted small">
                  {cash ? <>Check: Cash shows <strong>{drcr(cash.opening * sign)}</strong>. Cash should be Dr.</> : 'Only if the whole file came out reversed: assets should be Dr, liabilities and capital Cr.'}
                </span>
              </fieldset>
            </div>
          </div>

          <div className="card">
            <div className="chips">
              {['all', 'new', 'exists', 'error'].map((f) => (
                <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                  {f === 'all' ? `All ${plan.rows.length}` : `${STATUS[f]} ${plan.counts[f]}`}
                </button>
              ))}
            </div>
            <table className="grid compact">
              <thead><tr><th>Ledger</th><th>Group</th><th className="num">Opening</th><th>Status</th></tr></thead>
              <tbody>
                {rows.slice(0, 500).map((r) => (
                  <tr key={r.i} className={r.status === 'error' ? 'row-bad' : ''}>
                    <td>{r.name}{r.pan && <div className="muted small">PAN {r.pan}</div>}</td>
                    <td>{r.groupOur || <span className="muted">{r.group || '—'}</span>}</td>
                    <td className="num">{r.opening ? drcr(r.opening * sign) : ''}</td>
                    <td><span className={`badge ${r.status === 'error' ? 'warn' : ''}`}>{STATUS[r.status]}</span> <span className="muted small">{r.status === 'error' ? r.message : r.status === 'exists' ? (updateExisting ? 'will be updated' : 'left as is') : ''}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 500 && <p className="muted small">Showing the first 500 of {rows.length}.</p>}
          </div>

          {err && <div className="error" role="alert">{err}</div>}
          <div className="actions sticky-actions">
            <span className="muted small">{plan.counts.error ? `${plan.counts.error} rows with errors will be skipped.` : 'No errors.'}</span>
            <button className="ghost" onClick={() => setFile(null)}>Cancel</button>
            <button className="primary" disabled={!willImport} onClick={run}>Import {willImport} ledger{willImport === 1 ? '' : 's'}</button>
          </div>
        </>
      )}
    </>
  );
}

const VSTATUS = { ok: 'Ready', duplicate: 'Imported before', error: 'Error' };

function VouchersImport() {
  const { book, version, nav, showToast } = useApp();
  const [file, setFile] = useState(null);
  const [filter, setFilter] = useState('all');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [copied, setCopied] = useState(false);
  const input = useRef(null);
  const plan = useMemo(() => (file ? planVoucherImport(book, file.parsed) : null), [book, version, file]);

  const pick = async (f) => {
    if (!f) return;
    setErr(''); setDone(null); setBusy(true);
    try {
      setFile({ name: f.name, parsed: await readVouchersFile(f.name, await f.arrayBuffer()) });
    } catch (e) { setFile(null); setErr(e.message); } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const run = () => {
    setErr('');
    try {
      const r = book.importVouchers(plan.items);
      setDone(r); setFile(null);
      showToast(`Imported ${r.created} vouchers`);
    } catch (e) { setErr(`Nothing was imported: ${e.message}`); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(VOUCHER_TEMPLATE); setCopied(true); } catch { setCopied(false); } };
  const download = () => {
    const url = URL.createObjectURL(new Blob([VOUCHER_TEMPLATE], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: 'Karobar Khata voucher template.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const rows = plan ? plan.vouchers.filter((v) => filter === 'all' || v.status === filter) : [];

  return (
    <>
      {!file && (
        <div className="card form">
          <p style={{ margin: 0 }}>Bring in sales, purchases, receipts, payments, contras and journals. Run it as often as you like: vouchers already imported are skipped.</p>
          <div className="import-how">
            <div><strong>From Tally</strong><span className="muted small">Export → Transactions (Day Book), format XML. Every entry comes across exactly, discounts and round-off included, and bill-by-bill references keep Tally’s bill names.</span></div>
            <div><strong>From a spreadsheet</strong><span className="muted small">One row per line: rows with the same Voucher Type and Voucher No become one voucher. Or one voucher per row with Dr_Ledger_1, Dr_amt_1, Cr_Ledger_1, Cr_amt_1… columns. Dates in BS (2083-09-04) or AD. VAT “Yes” adds {book.company().vat_rate}%.</span></div>
            <div><strong>Ledgers first</strong><span className="muted small">Every ledger a voucher uses must already exist. Import ledgers on the other tab first.</span></div>
          </div>
          <details>
            <summary className="small">Spreadsheet template</summary>
            <pre className="template">{VOUCHER_TEMPLATE}</pre>
            <div className="actions" style={{ justifyContent: 'flex-start' }}>
              <button className="ghost small" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
              <button className="ghost small" onClick={download}>Download CSV</button>
            </div>
          </details>
          <TallyLive what="vouchers" onData={(parsed, label) => { setErr(''); setDone(null); setFile({ name: label, parsed }); }} />
          <input ref={input} type="file" accept=".xml,.xlsx,.csv,.txt" hidden onChange={(e) => pick(e.target.files?.[0])} />
          {err && <div className="error" role="alert">{err}</div>}
          {done && (
            <div className="ok-box">
              Imported <strong>{done.created}</strong> vouchers{done.duplicates ? `, ${done.duplicates} skipped as already imported` : ''}.
              {done.billsKept || done.billsRematched ? <> Tally’s bill references kept on <strong>{done.billsKept}</strong>{done.billsRematched ? <>; <strong>{done.billsRematched}</strong> named a bill that isn’t here, so those were matched oldest-first</> : null}.</> : null}
              {' '}<button className="link" onClick={() => nav.go('daybook')}>Open the Day Book</button>
            </div>
          )}
          <div className="actions"><button className="primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading…' : done ? 'Import another file' : 'Choose file'}</button></div>
        </div>
      )}

      {plan && (
        <>
          <div className="card">
            <div className="screen-head">
              <div><strong>{file.name}</strong> <span className="badge">{plan.source}</span></div>
              <button className="ghost small" onClick={() => setFile(null)}>Choose another file</button>
            </div>
            <div className="kpis four">
              <div className="kpi"><span>Ready to import</span><strong>{plan.counts.ok}</strong></div>
              <div className="kpi"><span>Imported before (skipped)</span><strong>{plan.counts.duplicate}</strong></div>
              <div className={`kpi ${plan.counts.error ? 'bad' : ''}`}><span>Errors (skipped)</span><strong>{plan.counts.error}</strong></div>
              <div className="kpi"><span>Total of ready vouchers</span><strong>{money(plan.total)}</strong></div>
            </div>
          </div>

          {plan.missing.length > 0 && (
            <div className="card">
              <h3>Ledgers that don’t exist here yet</h3>
              <p className="muted small" style={{ margin: 0 }}>Vouchers using them are skipped. Import or create these ledgers, then choose the file again: what’s already in is skipped, the rest comes in.</p>
              <div className="missing">
                {plan.missing.slice(0, 40).map(([name, n]) => <span key={name} className="badge warn">{name} · {n}</span>)}
                {plan.missing.length > 40 && <span className="muted small">and {plan.missing.length - 40} more</span>}
              </div>
            </div>
          )}

          <div className="card">
            <div className="chips">
              {['all', 'ok', 'duplicate', 'error'].map((f) => (
                <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                  {f === 'all' ? `All ${plan.vouchers.length}` : `${VSTATUS[f]} ${plan.counts[f]}`}
                </button>
              ))}
            </div>
            <table className="grid compact">
              <thead><tr><th>Date (BS)</th><th>Type</th><th>No.</th><th>Party</th><th className="num">Amount</th><th>Status</th></tr></thead>
              <tbody>
                {rows.slice(0, 500).map((v, i) => (
                  <tr key={v.key + i} className={v.status === 'error' ? 'row-bad' : v.status === 'duplicate' ? 'cancelled' : ''}>
                    <td className="nowrap">{v.date ? toBS(v.date) : '—'}</td>
                    <td>{v.type ? <span className={`tag t-${v.type}`}>{VOUCHER_TYPES[v.type].label}</span> : ''} <span className="muted small">{v.typeName && v.typeName.toLowerCase() !== v.type ? v.typeName : ''}</span></td>
                    <td className="nowrap">{v.number}</td>
                    <td className="ellipsis">{v.party}</td>
                    <td className="num">{v.total ? money(v.total) : ''}</td>
                    <td><span className={`badge ${v.status === 'error' ? 'warn' : ''}`}>{VSTATUS[v.status]}</span> <span className="muted small">{v.message}{v.rows ? ` (row ${v.rows.join(', ')})` : ''}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 500 && <p className="muted small">Showing the first 500 of {rows.length}.</p>}
          </div>

          {err && <div className="error" role="alert">{err}</div>}
          <div className="actions sticky-actions">
            <span className="muted small">All ready vouchers go in together, or none do.</span>
            <button className="ghost" onClick={() => setFile(null)}>Cancel</button>
            <button className="primary" disabled={!plan.counts.ok} onClick={run}>Import {plan.counts.ok} voucher{plan.counts.ok === 1 ? '' : 's'}</button>
          </div>
        </>
      )}
    </>
  );
}

// ---------------- Tally running on this computer (desktop app) ----------------

const PORT_KEY = 'kk.tallyPort';

/** "From Tally on this computer": connect, pick the company, fetch. Shown only in the desktop app. */
function TallyLive({ what, onData }) {
  const { book } = useApp();
  const [open, setOpen] = useState(false);
  const [port, setPort] = useState(() => { try { return localStorage.getItem(PORT_KEY) || '9000'; } catch { return '9000'; } });
  const [companies, setCompanies] = useState(null);
  const [company, setCompany] = useState('');
  const [from, setFrom] = useState(book.company().books_from);
  const [to, setTo] = useState(todayIso());
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!tallyAvailable()) return null;
  const connect = async () => {
    setErr(''); setBusy('Connecting…');
    try {
      try { localStorage.setItem(PORT_KEY, port); } catch { /* not kept */ }
      const list = await tallyCompanies(port);
      setCompanies(list);
      // the company with this name, if Tally has it open
      setCompany((list.find((c) => c.name.toLowerCase() === book.company().name.toLowerCase()) || list[0]).name);
    } catch (e) { setErr(e.message); setCompanies(null); } finally { setBusy(''); }
  };
  const fetch = async () => {
    setErr('');
    try {
      if (what === 'masters') {
        setBusy('Reading ledgers and groups…');
        const parsed = await tallyMasters(port, company);
        if (!parsed.ledgers.length) throw new Error('Tally sent no ledgers for this company.');
        onData(parsed, `Tally: ${company}`);
      } else {
        if (from > to) throw new Error('The “from” date is after the “to” date.');
        const parsed = await tallyVouchers(port, company, from, to, (d, n) => setBusy(`Reading vouchers… month ${Math.min(d + 1, n)} of ${n}`));
        if (!parsed.vouchers.length) throw new Error('Tally has no vouchers in these dates.');
        onData(parsed, `Tally: ${company}, ${toBS(from)} to ${toBS(to)}`);
      }
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  return (
    <details className="optional-box tally-live" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><b>From Tally on this computer</b> <span className="muted small">· no export needed</span></summary>
      <p className="muted small">Open the company in Tally. In Tally: F1 Help → Settings → Connectivity, set “TallyPrime acts as” to Server (or Both) and note the port.</p>
      <div className="row3">
        <label>Port<input value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} /></label>
        {companies && (
          <label>Company in Tally
            <select value={company} onChange={(e) => setCompany(e.target.value)}>{companies.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}</select>
          </label>
        )}
        <div className="actions" style={{ alignSelf: 'end' }}>
          <button className="ghost" disabled={!!busy} onClick={connect}>{companies ? 'Reconnect' : 'Connect'}</button>
        </div>
      </div>
      {companies && what === 'vouchers' && (
        <div className="row2">
          <label>From (BS)<DateInput value={from} onChange={setFrom} label="From" /></label>
          <label>To (BS)<DateInput value={to} onChange={setTo} label="To" /></label>
        </div>
      )}
      {err && <div className="error" role="alert">{err}</div>}
      {companies && (
        <div className="actions">
          {busy && <span className="muted small">{busy}</span>}
          <button className="primary" disabled={!!busy || !company} onClick={fetch}>{what === 'masters' ? 'Get ledgers & groups' : 'Get vouchers'}</button>
        </div>
      )}
      {!companies && busy && <span className="muted small">{busy}</span>}
    </details>
  );
}

// ---------------- Everything from Tally ----------------

/** What is in one Tally XML file: ledgers and groups, inventory masters, vouchers (any of them) */
function readTallyFile(text) {
  if (!/<ENVELOPE/i.test(text)) throw new Error('This is not a Tally XML export.');
  const out = {};
  if (/<(LEDGER|GROUP)\s+NAME=/i.test(text)) out.masters = parseTallyXml(text);
  if (/<(STOCKITEM|UNIT|GODOWN|STOCKGROUP|COSTCENTRE)\s+NAME=/i.test(text)) out.inventory = parseTallyInventoryXml(text);
  if (/<VOUCHER\b/i.test(text)) out.vouchers = parseTallyVouchersXml(text);
  if (!Object.keys(out).length) throw new Error('Nothing Karobar Khata can read in this file.');
  return out;
}
const joinVouchers = (a, b) => (a ? { ...a, vouchers: [...a.vouchers, ...(b?.vouchers || [])] } : b);
const joinInv = (a, b) => (a ? Object.fromEntries(Object.keys(a).map((k) => [k, Array.isArray(a[k]) ? [...a[k], ...(b?.[k] || [])] : a[k]])) : b);

/**
 * One go: ledgers and groups, then units, stock groups, godowns, items and cost centres,
 * then every voucher with its stock lines. Each step reads the ones before it.
 */
function TallyAll({ goTab }) {
  const { book, version, nav, showToast, meta } = useApp();
  const cloud = !!meta?.id && isCloudId(meta.id);
  const [hist, setHist] = useState(historyStatus());
  useEffect(() => onHistory(setHist), []);
  const [got, setGot] = useState(null); // { names: [], masters, inventory, vouchers }
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState(null);
  const input = useRef(null);
  const company = book.company();

  const add = (part, label) => setGot((g) => ({
    names: [...(g?.names || []), label],
    masters: part.masters ? (g?.masters ? { ...g.masters, groups: [...g.masters.groups, ...part.masters.groups], ledgers: [...g.masters.ledgers, ...part.masters.ledgers] } : part.masters) : g?.masters,
    inventory: part.inventory ? joinInv(g?.inventory, part.inventory) : g?.inventory,
    vouchers: part.vouchers ? joinVouchers(g?.vouchers, part.vouchers) : g?.vouchers,
  }));

  const pick = async (files) => {
    setErr(''); setDone(null); setBusy('Reading…');
    try {
      for (const f of files) add(readTallyFile(decodeText(await f.arrayBuffer())), f.name);
    } catch (e) { setErr(e.message); } finally { setBusy(''); if (input.current) input.current.value = ''; }
  };

  const plan = useMemo(() => (got?.masters ? planImport(book, got.masters, {}) : null), [book, version, got]);
  const inv = got?.inventory;
  const vcount = got?.vouchers?.vouchers.filter((v) => !v.cancelled && !v.optional).length || 0;

  const run = async () => {
    setErr(''); setBusy('Bringing in…');
    const r = { ledgers: null, inventory: null, vouchers: null, voucherErrors: [], missing: [] };
    try {
      await new Promise((ok) => setTimeout(ok, 30)); // let "Bringing in…" show
      if (plan && (plan.counts.new || plan.counts.exists)) r.ledgers = book.importMasters(plan, { updateExisting: false });
      if (inv) r.inventory = book.importTallyInventory(inv);
      if (got.vouchers) {
        const vp = planVoucherImport(book, got.vouchers);
        r.voucherErrors = vp.vouchers.filter((v) => v.status === 'error');
        r.duplicates = vp.vouchers.filter((v) => v.status === 'duplicate').length;
        r.missing = vp.missing || [];
        if (vp.items.length) r.vouchers = book.importVouchers(vp.items);
      }
      setDone(r); setGot(null);
      showToast('Brought in from Tally');
      // a cloud company: the vouchers go up as well, so the business screens and the salesman app match
      if (cloud && r.vouchers?.ids.length) queueHistory(book, r.vouchers.ids).catch(() => {});
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  return (
    <div className="card form" style={{ marginTop: 12 }}>
      <p style={{ margin: 0 }}>Everything in one go: groups and ledgers with opening balances and bills, units, stock groups, godowns, stock items with opening stock, cost centres, and every voucher with its stock lines.</p>
      <div className="import-how">
        <div><strong>1. All masters</strong><span className="muted small">In Tally: Display More Reports → List of Accounts → Alt+E Export, Type of Masters “All Masters”, File Format XML.</span></div>
        <div><strong>2. Day Book</strong><span className="muted small">In Tally: Day Book, Alt+F2 for the whole period, Alt+E Export, format XML, “Show inventory details” Yes.</span></div>
        <div><strong>Then</strong><span className="muted small">Choose both files together (or one after the other). Opening balances are as on {toBSLong(company.books_from)}. Run it again later: what is here already is left alone.</span></div>
      </div>
      <TallyLiveAll onData={(part, label) => { setDone(null); add(part, label); }} />
      <input ref={input} type="file" accept=".xml" multiple hidden onChange={(e) => pick([...(e.target.files || [])])} />
      {got && (
        <table className="grid compact">
          <thead><tr><th>From {got.names.join(', ')}</th><th className="num">In the files</th><th>Note</th></tr></thead>
          <tbody>
            <tr><td>Groups</td><td className="num">{got.masters?.groups.filter((g) => !g.reserved).length || 0}</td><td className="muted small">{plan?.counts.groups ? `${plan.counts.groups} new` : ''}</td></tr>
            <tr><td>Ledgers</td><td className="num">{got.masters?.ledgers.length || 0}</td><td className="muted small">{plan ? `${plan.counts.new} new, ${plan.counts.exists} already here${plan.counts.error ? `, ${plan.counts.error} with an error` : ''}` : 'none'}</td></tr>
            <tr><td>Units</td><td className="num">{inv?.units.length || 0}</td><td /></tr>
            <tr><td>Stock groups</td><td className="num">{inv?.stockGroups.length || 0}</td><td /></tr>
            <tr><td>Godowns</td><td className="num">{inv?.godowns.length || 0}</td><td /></tr>
            <tr><td>Stock items</td><td className="num">{inv?.items.length || 0}</td><td className="muted small">{inv ? `${inv.items.filter((i) => i.openingQty).length} with opening stock` : ''}</td></tr>
            <tr><td>Cost centres</td><td className="num">{inv?.costCentres.length || 0}</td><td /></tr>
            <tr><td>Vouchers</td><td className="num">{vcount}</td><td className="muted small">{got.vouchers ? `${got.vouchers.vouchers.filter((v) => v.items?.length).length} with stock lines` : 'no Day Book yet'}</td></tr>
          </tbody>
        </table>
      )}
      {plan?.unresolved?.length > 0 && (
        <div className="error" role="alert">Some Tally groups need a place here first: {plan.unresolved.slice(0, 4).map((g) => g.name).join(', ')}{plan.unresolved.length > 4 ? '…' : ''}. <button className="link" onClick={() => goTab('masters')}>Place them under Ledgers &amp; groups</button>, then come back.</div>
      )}
      {err && <div className="error" role="alert">{err}</div>}
      {cloud && got?.vouchers && <p className="muted small" style={{ margin: 0 }}>This is a cloud company: the vouchers also go to the cloud, with their bills and stock, so Outstanding, stock in hand and the salesman app match. Best done on a new, empty company, before anyone starts entering.</p>}
      {cloud && hist.state !== 'idle' && (
        <div className={hist.state === 'error' ? 'error' : 'ok-box'} role="status">
          {hist.state === 'saving' || hist.state === 'pending' ? <>Sending vouchers to the cloud… {hist.left} left. Keep this open; if it closes, it carries on the next time this company opens.</>
            : hist.state === 'error' ? <>Sending to the cloud stopped: {hist.error} ({hist.left} left; it tries again when the company opens).</>
            : <>Cloud: {hist.sent} vouchers sent{hist.skipped ? `, ${hist.skipped} were there already` : ''}.</>}
        </div>
      )}
      {done && (
        <div className="ok-box">
          {done.ledgers && <div>Ledgers: <strong>{done.ledgers.created}</strong> new, {done.ledgers.groups} new groups.</div>}
          {done.inventory && <div>Stock: <strong>{done.inventory.made.items}</strong> items, {done.inventory.made.units} units, {done.inventory.made.stockGroups} stock groups, {done.inventory.made.godowns} godowns, {done.inventory.made.costCentres} cost centres.</div>}
          {done.vouchers && <div>Vouchers: <strong>{done.vouchers.created}</strong> brought in{done.duplicates ? `, ${done.duplicates} were here already` : ''}.</div>}
          {[...(done.inventory?.notes || []), ...(done.inventory?.errors || [])].slice(0, 8).map((n) => <div key={n} className="muted small">{n}</div>)}
          {done.missing.length > 0 && <div className="muted small">Ledgers the vouchers name that are not here: {done.missing.slice(0, 6).map(([n, c]) => `${n} (${c})`).join(', ')}{done.missing.length > 6 ? '…' : ''}. Bring in the All Masters file too.</div>}
          {done.voucherErrors.length > 0 && (
            <details><summary>{done.voucherErrors.length} vouchers not brought in</summary>
              {done.voucherErrors.slice(0, 50).map((v, i) => <div key={i} className="muted small">{v.date ? toBS(v.date) : '?'} · {v.typeName} {v.number || ''}: {v.message}</div>)}
            </details>
          )}
          <button className="link" onClick={() => goTab('check')}>Check against Tally’s Trial Balance</button> · <button className="link" onClick={() => nav.go('tb')}>Trial Balance</button>
        </div>
      )}
      <div className="actions">
        {busy && <span className="muted small">{busy}</span>}
        {got && <button className="ghost" disabled={!!busy} onClick={() => setGot(null)}>Clear</button>}
        <button className={got ? 'ghost' : 'primary'} disabled={!!busy} onClick={() => input.current?.click()}>{got ? 'Add another file' : 'Choose Tally XML files'}</button>
        {got && <button className="primary" disabled={!!busy || plan?.unresolved?.length > 0} onClick={run}>Bring in everything</button>}
      </div>
    </div>
  );
}

/** The live gateway, both parts at once */
function TallyLiveAll({ onData }) {
  return (
    <>
      <TallyLive what="masters" onData={(parsed, label) => { const { inventory, ...masters } = parsed; onData({ masters, inventory }, label); }} />
      <TallyLive what="vouchers" onData={(parsed, label) => onData({ vouchers: parsed }, label)} />
    </>
  );
}

// ---------------- Check against Tally ----------------

const CHECK_STATUS = { match: 'Matches', differs: 'Differs', missing: 'Not in Karobar Khata' };

/** Compare Tally's Trial Balance with ours, line by line, after an import */
function TallyCheck() {
  const { book, version, nav } = useApp();
  const [asOf, setAsOf] = useState(todayIso());
  const [file, setFile] = useState(null); // { name, rows }
  const [filter, setFilter] = useState('problems');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [port] = useState(() => { try { return localStorage.getItem(PORT_KEY) || '9000'; } catch { return '9000'; } });
  const input = useRef(null);
  const result = useMemo(() => (file ? compareTrialBalance(book, file.rows, asOf) : null), [book, version, file, asOf]);

  const pick = async (f) => {
    if (!f) return;
    setErr(''); setBusy(true);
    try { setFile({ name: f.name, ...(await readTrialBalanceFile(f.name, await f.arrayBuffer())) }); } catch (e) { setFile(null); setErr(e.message); } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const live = async () => {
    setErr(''); setBusy(true);
    try {
      const list = await tallyCompanies(port);
      const name = (list.find((c) => c.name.toLowerCase() === book.company().name.toLowerCase()) || list[0]).name;
      setFile({ name: `Tally: ${name}`, ...(await tallyTrialBalance(port, name, asOf)) });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const rows = result ? result.rows.filter((r) => (filter === 'all' ? true : filter === 'problems' ? r.status !== 'match' : r.status === filter)) : [];
  const allGood = result && !result.counts.differs && !result.counts.missing;

  return (
    <>
      <div className="card form">
        <p style={{ margin: 0 }}>After importing, compare Tally’s Trial Balance with Karobar Khata’s, ledger by ledger and group by group, so you know nothing was lost on the way.</p>
        <div className="import-how">
          <div><strong>1. In Tally</strong><span className="muted small">Display → Trial Balance, as on the same date. Press F12 (or Alt+F5) to show ledgers if you want each one checked, then Export as XML or Excel.</span></div>
          <div><strong>2. Here</strong><span className="muted small">Set the same date and choose the file. Busy’s trial balance in Excel works too.</span></div>
        </div>
        <div className="row2">
          <label>As on (BS)<DateInput value={asOf} onChange={setAsOf} label="As on" /></label>
        </div>
        <input ref={input} type="file" accept=".xml,.xlsx,.csv,.txt" hidden onChange={(e) => pick(e.target.files?.[0])} />
        {err && <div className="error" role="alert">{err}</div>}
        <div className="actions">
          {tallyAvailable() && <button className="ghost" disabled={busy} onClick={live}>Get it from Tally on this computer</button>}
          <button className="primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading…' : file ? 'Choose another file' : 'Choose trial balance file'}</button>
        </div>
      </div>

      {result && (
        <>
          <div className="card">
            <div className="screen-head">
              <div><strong>{file.name}</strong> <span className="badge">{file.source}</span> <span className="muted small">as on {toBSLong(asOf)}</span></div>
            </div>
            <div className="kpis four">
              <div className="kpi good"><span>Match</span><strong>{result.counts.match}</strong></div>
              <div className={`kpi ${result.counts.differs ? 'bad' : ''}`}><span>Differ</span><strong>{result.counts.differs}</strong></div>
              <div className={`kpi ${result.counts.missing ? 'bad' : ''}`}><span>Not in Karobar Khata</span><strong>{result.counts.missing}</strong></div>
              <div className={`kpi ${result.totals.diff ? 'bad' : ''}`}><span>Total difference</span><strong>{money(Math.abs(result.totals.diff))}</strong></div>
            </div>
            {allGood && <div className="ok-box">Every line matches Tally as on {toBSLong(asOf)}. <button className="link" onClick={() => nav.go('tb')}>Open the Trial Balance</button></div>}
          </div>
          <div className="card">
            <div className="chips">
              {['problems', 'all', 'match', 'differs', 'missing'].map((f) => (
                <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                  {f === 'problems' ? `Needs a look ${result.counts.differs + result.counts.missing}` : f === 'all' ? `All ${result.rows.length}` : `${CHECK_STATUS[f]} ${result.counts[f]}`}
                </button>
              ))}
            </div>
            {rows.length === 0 ? <p className="muted">Nothing here.</p> : (
              <table className="grid compact">
                <thead><tr><th>Name in Tally</th><th>Is a</th><th className="num">Tally</th><th className="num">Karobar Khata</th><th className="num">Difference</th><th>Status</th></tr></thead>
                <tbody>
                  {rows.slice(0, 1000).map((r, i) => (
                    <tr key={r.name + i} className={r.status !== 'match' ? 'row-bad' : ''}>
                      <td>{r.name}</td>
                      <td className="muted small">{r.kind || '—'}</td>
                      <td className="num">{drcr(r.theirs) || '0.00'}</td>
                      <td className="num">{r.ours == null ? '—' : drcr(r.ours) || '0.00'}</td>
                      <td className="num">{r.status === 'differs' ? drcr(r.diff) : ''}</td>
                      <td><span className={`badge ${r.status === 'match' ? '' : 'warn'}`}>{CHECK_STATUS[r.status]}</span>
                        {r.status === 'differs' && r.kind === 'ledger' && <> <button className="link small" onClick={() => nav.go('ledger', { ledgerId: r.ledgerId, to: asOf })}>Statement</button></>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </>
  );
}


// ---------- Import format: the company's own print layout for a document ----------
const SAMPLE = `<style>
  .inv h1 { margin: 0; font-size: 20pt } .inv table { width: 100%; border-collapse: collapse; margin-top: 10px }
  .inv th, .inv td { border: 1px solid #888; padding: 5px } .inv .r { text-align: right }
</style>
<div class="inv">
  {{letterhead}}
  <h1>{{company.name}}</h1>
  <div>{{company.address}} · PAN {{company.pan}} · {{company.phone}}</div>
  <h2 style="text-align:center">{{title}} <small>{{copy}}</small></h2>
  <p>No. <b>{{number}}</b> &nbsp; Date {{date}} ({{date_ad}}) &nbsp; Ref {{ref}}</p>
  <p>Party: <b>{{party.name}}</b>, {{party.address}} · PAN {{party.pan}}</p>
  <table>
    <tr><th>S.N.</th><th>Particulars</th><th>Qty</th><th>Rate</th><th class="r">Amount</th></tr>
    {{#lines}}<tr><td>{{sn}}</td><td>{{particulars}}</td><td>{{qty}} {{unit}}</td><td>{{rate}}</td><td class="r">{{amount}}</td></tr>{{/lines}}
    <tr><td colspan="4" class="r">Taxable</td><td class="r">{{taxable}}</td></tr>
    <tr><td colspan="4" class="r">VAT</td><td class="r">{{vat}}</td></tr>
    <tr><td colspan="4" class="r"><b>Total</b></td><td class="r"><b>{{total}}</b></td></tr>
  </table>
  <p>In words: {{total_words}}</p>
  <p>{{narration}}</p>
</div>`;

function FormatImport({ onClose }) {
  const { book, version, showToast } = useApp();
  const saved = useMemo(() => book.printFormats(), [book, version]);
  const [doc, setDoc] = useState('');
  const [name, setName] = useState('');
  const [template, setTemplate] = useState(null); // text, or null = keep
  const [letterhead, setLetterhead] = useState(null);
  const [err, setErr] = useState('');
  const file = useRef(null);
  const docName = Object.fromEntries(PRINT_DOCS);
  const read = async (f) => {
    if (!f) return;
    setErr('');
    try {
      if (/^image\//.test(f.type)) {
        if (f.size > 1000000) throw new Error('That picture is over 1 MB. Save it smaller (a letterhead needs about 1500 px wide).');
        setLetterhead(await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); }));
      } else if (/\.(html?|txt)$/i.test(f.name)) {
        const t = await f.text();
        if (!/\{\{/.test(t)) throw new Error('This file has no {{fields}}. Download the sample to see how a format is written.');
        setTemplate(t);
        if (!name) setName(f.name.replace(/\.[^.]+$/, ''));
      } else throw new Error('Pick an HTML format file (.html) or a letterhead picture (.png, .jpg).');
    } catch (e) { setErr(e.message); }
  };
  const save = () => {
    try {
      if (!doc) throw new Error('Choose which document this format is for.');
      if (template == null && letterhead == null) throw new Error('Pick the format file or a letterhead picture.');
      const old = book.printFormat(doc);
      book.savePrintFormat({ doc, name: name || docName[doc], template: template ?? old?.template ?? '', letterhead: letterhead ?? old?.letterhead ?? '' });
      showToast(`${docName[doc]} will print in “${name || docName[doc]}”`);
      setDoc(''); setName(''); setTemplate(null); setLetterhead(null);
    } catch (e) { setErr(e.message); }
  };
  const sample = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([SAMPLE], { type: 'text/html' }));
    a.download = 'karobar-print-format-sample.html';
    a.click();
  };
  return (
    <Modal title="Import format" onClose={onClose} width={720}>
      {!doc ? <>
        <p><b>Which format?</b> Pick the document whose printed layout you want to change.</p>
        <div className="fmt-docs">{PRINT_DOCS.map(([d, l]) => {
          const f = saved.find((x) => x.doc === d);
          return <button key={d} className={'fmt-doc' + (f ? ' set' : '')} onClick={() => { setDoc(d); setName(f?.name || ''); }}>
            <b>{l}</b><small>{f ? `Own format: ${f.name || 'unnamed'}${f.letterhead ? ' · letterhead' : ''}` : 'Built-in layout'}</small></button>;
        })}</div>
        <p className="muted small">A format is an HTML file with fields like {'{{party.name}}'}. A letterhead picture alone keeps the built-in layout with your letterhead on top. <button className="link" onClick={sample}>Download a sample format</button></p>
      </> : <>
        <p><button className="link" onClick={() => { setDoc(''); setTemplate(null); setLetterhead(null); setErr(''); }}>← Which format</button> · <b>{docName[doc]}</b></p>
        <label>Format name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. EAD tax invoice" /></label>
        <div className="actions" style={{ justifyContent: 'flex-start' }}>
          <button className="primary" onClick={() => file.current?.click()}>Choose file…</button>
          <input ref={file} type="file" hidden accept=".html,.htm,.txt,image/png,image/jpeg" onChange={(e) => { read(e.target.files[0]); e.target.value = ''; }} />
          <button className="ghost" onClick={sample}>Sample format</button>
          {book.printFormat(doc) && <button className="ghost" onClick={() => { book.deletePrintFormat(doc); showToast(`${docName[doc]}: back to the built-in layout`); setDoc(''); }}>Use built-in layout</button>}
        </div>
        {template != null && <p className="ok-text small">Format file read ({Math.round(template.length / 1024)} KB).</p>}
        {letterhead != null && <div><p className="ok-text small">Letterhead picture:</p><img src={letterhead} alt="Letterhead" style={{ maxWidth: '100%', maxHeight: 120, border: '1px solid var(--line)' }} /></div>}
        <details className="small"><summary>Fields a format can use</summary>
          <table className="data mini"><tbody>{PRINT_FIELDS.map(([k, l]) => <tr key={k}><td><code>{`{{${k}}}`}</code></td><td>{l}</td></tr>)}</tbody></table>
        </details>
        <div className="actions"><button className="ghost" onClick={onClose}>Close</button><button className="primary" onClick={save}>Save format</button></div>
      </>}
      {err && <div className="error">{err}</div>}
    </Modal>
  );
}
