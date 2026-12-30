import { Fragment, useMemo, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Amount, Kbd, Empty, LedgerPicker, useRowNav, Foreign } from '../components/ui.jsx';
import { cashBankBook, monthlySummary, dayWise, ratioAnalysis, vatRegister, vatPosition, registerCsv, outstandings, AGE_BUCKETS, ledgerRows, ordersOutstanding } from '../db/reports.js';
import { ledgerStatementsHtml } from '../print/docs.js';
import { qtyText } from '../db/inventory.js';
import { printHtml, savePdf, canSavePdf } from '../print/printer.js';
import { money } from '../lib/money.js';
import { toBS, toBSLong, weekday } from '../lib/nepdate.js';
import { PeriodLine } from './Reports.jsx';
import { Figures, HBars, DrCrBars, ChartRow } from '../components/Charts.jsx';
import { useHotkeys } from '../components/keys.js';

// ---------------- Cash / Bank Book ----------------
export function CashBankBook() {
  const { book, version, period, nav } = useApp();
  const rows = useMemo(() => cashBankBook(book, period.from, period.to), [book, version, period]);
  const [row, setRow] = useRowNav(rows.length, (i) => nav.go('monthly', { ledgerId: rows[i].id }), [period]);
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  return (
    <div className="screen">
      <div className="screen-head"><h1>Cash / Bank Book</h1><PeriodLine /></div>
      {rows.length > 0 && <>
        <Figures items={[{ label: 'Cash and bank, closing', value: sum('closing'), kind: 'drcr' }, { label: 'Money in (debit)', value: sum('dr') }, { label: 'Money out (credit)', value: sum('cr') }]} />
        <ChartRow>
          <HBars title="Closing balance by account" rows={rows.map((r) => ({ label: r.name, value: r.closing, note: r.closing < 0 ? 'Cr (overdrawn)' : '' }))} />
          <DrCrBars title="In and out this period" rows={rows.map((r) => ({ label: r.name, dr: r.dr, cr: r.cr }))} />
        </ChartRow>
      </>}
      {rows.length === 0 ? <Empty>No cash or bank ledgers.</Empty> : (
        <table className="grid">
          <thead><tr><th>Ledger</th><th>Under</th><th className="num">Opening</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Closing</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('monthly', { ledgerId: r.id })}>
                <td><button className="link" onClick={() => nav.go('monthly', { ledgerId: r.id })}>{r.name}</button></td>
                <td className="muted">{r.groupName}</td>
                <td className="num"><Amount value={r.opening} dc /></td>
                <td className="num">{money(r.dr)}</td>
                <td className="num">{money(r.cr)}</td>
                <td className="num"><Amount value={r.closing} dc blankZero={false} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="total"><td colSpan={2}>Total</td><td className="num"><Amount value={sum('opening')} dc /></td><td className="num">{money(sum('dr'))}</td><td className="num">{money(sum('cr'))}</td><td className="num"><Amount value={sum('closing')} dc blankZero={false} /></td></tr></tfoot>
        </table>
      )}
      <div className="keys muted small"><Kbd>↑</Kbd><Kbd>↓</Kbd> move · <Kbd>Enter</Kbd> monthly summary · <Kbd>Esc</Kbd> back</div>
    </div>
  );
}

// ---------------- Monthly summary, with each month opening day by day ----------------
export function MonthlySummary({ params }) {
  const { book, version, period, nav } = useApp();
  const [ledgerId, setLedgerId] = useState(params.ledgerId || null);
  const [openMonth, setOpenMonth] = useState(null); // index of month shown day-wise
  const ms = useMemo(() => (ledgerId ? monthlySummary(book, ledgerId, period.to) : null), [book, version, period, ledgerId]);
  const days = useMemo(() => (ms && openMonth !== null ? dayWise(book, ledgerId, ms.rows[openMonth].from, ms.rows[openMonth].to) : null), [book, version, ms, openMonth, ledgerId]);
  const [row, setRow] = useRowNav(ms?.rows.length || 0, (i) => setOpenMonth(openMonth === i ? null : i), [ledgerId]);

  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Monthly summary</h1>
        {ms && <div className="muted">{ms.group.name} · fiscal year to {toBSLong(ms.rows[ms.rows.length - 1].to)}</div>}
      </div>
      <div className="toolbar">
        <div className="grow"><LedgerPicker includeInactive book={book} version={version} value={ledgerId} onChange={(id) => { if (id) { setLedgerId(id); setOpenMonth(null); } }} autoFocus={!ledgerId} label="Ledger" /></div>
        {ledgerId && <button className="ghost" onClick={() => nav.go('ledger', { ledgerId })}>Ledger statement</button>}
      </div>
      {!ms ? <Empty>Choose a ledger.</Empty> : (
        <table className="grid">
          <thead><tr><th>Month</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Closing balance</th><th /></tr></thead>
          <tbody>
            <tr className="sub"><td>Opening balance</td><td /><td /><td className="num"><Amount value={ms.opening} dc blankZero={false} /></td><td /></tr>
            {ms.rows.map((m, i) => [
              <tr key={m.label} className={`${i === row ? 'row-hi' : ''} ${m.count ? '' : 'quiet'}`} onClick={() => { setRow(i); setOpenMonth(openMonth === i ? null : i); }}>
                <td><span className="caret">{openMonth === i ? '▾' : '▸'}</span>{m.label}</td>
                <td className="num">{m.dr ? money(m.dr) : ''}</td>
                <td className="num">{m.cr ? money(m.cr) : ''}</td>
                <td className="num"><Amount value={m.closing} dc blankZero={false} /></td>
                <td className="muted small">{m.count ? `${m.count} entr${m.count === 1 ? 'y' : 'ies'}` : 'no entries'}</td>
              </tr>,
              openMonth === i && days && days.rows.map((dd) => (
                <tr key={dd.date} className={`day ${dd.count ? '' : 'quiet'}`} onDoubleClick={() => dd.count && nav.go('ledger', { ledgerId, from: dd.date, to: dd.date })}>
                  <td style={{ paddingLeft: 36 }}>{toBS(dd.date)} <span className="muted small">{weekday(dd.date, true)}</span></td>
                  <td className="num">{dd.dr ? money(dd.dr) : ''}</td>
                  <td className="num">{dd.cr ? money(dd.cr) : ''}</td>
                  <td className="num"><Amount value={dd.closing} dc blankZero={false} /></td>
                  <td className="muted small">{dd.count ? <button className="link small" onClick={() => nav.go('ledger', { ledgerId, from: dd.date, to: dd.date })}>{dd.count} entr{dd.count === 1 ? 'y' : 'ies'}</button> : 'no entries'}</td>
                </tr>
              )),
            ])}
          </tbody>
          <tfoot><tr className="total"><td>Total</td><td className="num">{money(ms.dr)}</td><td className="num">{money(ms.cr)}</td><td className="num"><Amount value={ms.closing} dc blankZero={false} /></td><td /></tr></tfoot>
        </table>
      )}
      <div className="keys muted small"><Kbd>↑</Kbd><Kbd>↓</Kbd> move · <Kbd>Enter</Kbd> open the month day by day, holidays included · <Kbd>Esc</Kbd> back</div>
    </div>
  );
}

// ---------------- Ratio Analysis ----------------
const fmtRatio = (x) => {
  if (x.ratio === null || x.ratio === undefined) return '—';
  const v = x.unit === 'days' ? Math.round(x.ratio) : Math.round(x.ratio * 100) / 100;
  return x.unit === '%' ? `${v.toFixed(2)} %` : x.unit === ': 1' ? `${v.toFixed(2)} : 1` : `${v.toLocaleString('en-IN')} ${x.unit}`;
};

export function RatioAnalysis() {
  const { book, version, period } = useApp();
  const ra = useMemo(() => ratioAnalysis(book, period.from, period.to), [book, version, period]);
  return (
    <div className="screen">
      <div className="screen-head"><h1>Ratio Analysis</h1><PeriodLine /></div>
      <div className="t-form">
        <div className="side">
          <table className="grid">
            <thead><tr><th>Principal groups</th><th className="num">Value</th></tr></thead>
            <tbody>
              {ra.groups.map((g) => (
                <tr key={g.name}>
                  <td>{g.name}{g.note && <div className="muted small">{g.note}</div>}</td>
                  <td className="num">{g.value === undefined ? fmtRatio(g) : g.dc ? <Amount value={g.value} dc blankZero={false} /> : `${g.value < 0 ? '−' : ''}${money(g.value)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="side">
          <table className="grid">
            <thead><tr><th>Principal ratios</th><th className="num">Ratio</th></tr></thead>
            <tbody>
              {ra.ratios.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}<div className="muted small">{r.note}</div></td>
                  <td className={`num ${r.good && r.ratio !== null ? (r.good(r.ratio) ? 'good' : 'neg') : ''}`}>{fmtRatio(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="muted small">Balance figures as on {toBSLong(period.to)}; profit and sales for the period. Ratios in green or red are against common rules of thumb (current ratio 1.5 or more, quick ratio 1 or more, debt/equity 1 or less), not targets for every business.</p>
    </div>
  );
}

// ---------------- Sales / Purchase Register (VAT books) ----------------
/** Money with a minus sign for returns (money() shows size only) */
const sMoney = (p) => (p < 0 ? `−${money(-p)}` : money(p));

export function Registers({ params }) {
  const { book, version, period, nav } = useApp();
  const [type, setType] = useState(params.type || 'sales');
  const [view, setView] = useState('bills');
  const [copied, setCopied] = useState(false);
  const reg = useMemo(() => vatRegister(book, type, period.from, period.to), [book, version, period, type]);
  const vp = useMemo(() => vatPosition(book, period.from, period.to), [book, version, period]);
  const csv = () => registerCsv(reg, book.company());
  const download = () => {
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv()], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `${type === 'sales' ? 'Sales' : 'Purchase'} Book ${toBS(period.from)} to ${toBS(period.to)}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(csv()); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* blocked */ } };
  const party = type === 'sales' ? 'Buyer' : 'Supplier';
  const [row, setRow] = useRowNav(view === 'bills' ? reg.bills.length : 0, (i) => nav.go('voucher', { id: reg.bills[i].id }), [type, view, period]);

  return (
    <div className="screen">
      <div className="screen-head"><h1>{type === 'sales' ? 'Sales' : 'Purchase'} Register</h1><PeriodLine /></div>
      <div className="kpis four">
        <div className="kpi"><span>Taxable sales</span><strong>{sMoney(vp.salesTaxable)}</strong><em>Output VAT {sMoney(vp.outputVat)}</em></div>
        <div className="kpi"><span>Taxable purchases</span><strong>{sMoney(vp.purchaseTaxable)}</strong><em>Input VAT {sMoney(vp.inputVat)}</em></div>
        <div className="kpi"><span>{vp.payable >= 0 ? 'VAT payable' : 'VAT to carry forward'}</span><strong className={vp.payable < 0 ? 'neg' : ''}>{sMoney(vp.payable)}</strong><em>Output − input, this period</em></div>
        <div className="kpi"><span>Bills in this book</span><strong>{reg.totals.count}</strong><em>Returns (credit/debit notes) are minus rows</em></div>
      </div>
      <div className="toolbar">
        <div className="chips">
          <button className={type === 'sales' ? 'on' : ''} onClick={() => setType('sales')}>Sales Book</button>
          <button className={type === 'purchase' ? 'on' : ''} onClick={() => setType('purchase')}>Purchase Book</button>
        </div>
        <div className="chips">
          <button className={view === 'bills' ? 'on' : ''} onClick={() => setView('bills')}>Bill by bill</button>
          <button className={view === 'months' ? 'on' : ''} onClick={() => setView('months')}>Month by month</button>
        </div>
        <span className="grow" />
        <button className="ghost small" onClick={copy}>{copied ? 'Copied' : 'Copy for Excel'}</button>
        <button className="ghost small" onClick={download}>Download CSV</button>
      </div>
      {reg.bills.length === 0 ? <Empty>No {type} bills in this period.</Empty> : view === 'bills' ? (
        <table className="grid">
          <thead><tr><th>Miti (BS)</th><th>Bill no.</th><th>{party}’s name</th><th>{party}’s PAN</th><th className="num">Total</th><th className="num">Non-taxable</th><th className="num">Taxable</th><th className="num">VAT</th></tr></thead>
          <tbody>
            {reg.bills.map((b, i) => (
              <tr key={b.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('voucher', { id: b.id })}>
                <td className="nowrap">{toBS(b.date)}</td>
                <td className="nowrap">{type === 'purchase' && b.ref ? <>{b.ref} <span className="muted small">{b.no}</span></> : b.no}{b.ret && <span className="badge warn">{type === 'sales' ? 'Credit note' : 'Debit note'}</span>}</td>
                <td className="ellipsis">{b.party}</td>
                <td className="nowrap">{b.pan || <span className="muted">—</span>}</td>
                <td className="num">{sMoney(b.total)}</td>
                <td className="num">{b.nonTaxable ? sMoney(b.nonTaxable) : ''}</td>
                <td className="num">{b.taxable ? sMoney(b.taxable) : ''}</td>
                <td className="num">{b.vat ? sMoney(b.vat) : ''}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="total"><td colSpan={4}>Total · {reg.totals.count} bills</td><td className="num">{sMoney(reg.totals.total)}</td><td className="num">{sMoney(reg.totals.nonTaxable)}</td><td className="num">{sMoney(reg.totals.taxable)}</td><td className="num">{sMoney(reg.totals.vat)}</td></tr></tfoot>
        </table>
      ) : (
        <table className="grid">
          <thead><tr><th>Month</th><th className="num">Bills</th><th className="num">Total</th><th className="num">Non-taxable</th><th className="num">Taxable</th><th className="num">VAT</th></tr></thead>
          <tbody>
            {reg.months.map((m) => (
              <tr key={m.from}><td>{m.label}</td><td className="num">{m.count}</td><td className="num">{sMoney(m.total)}</td><td className="num">{sMoney(m.nonTaxable)}</td><td className="num">{sMoney(m.taxable)}</td><td className="num">{sMoney(m.vat)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr className="total"><td>Total</td><td className="num">{reg.totals.count}</td><td className="num">{sMoney(reg.totals.total)}</td><td className="num">{sMoney(reg.totals.nonTaxable)}</td><td className="num">{sMoney(reg.totals.taxable)}</td><td className="num">{sMoney(reg.totals.vat)}</td></tr></tfoot>
        </table>
      )}
      <p className="muted small">Columns follow the IRD sales/purchase book. {reg.bills.some((b) => !b.pan && b.total >= 1000000) ? 'Some bills of Rs. 10,000 or more have no party PAN: add it on the ledger.' : ''}</p>
    </div>
  );
}

// ---------------- Outstandings ----------------
export function Outstandings({ params }) {
  const { book, version, period, nav } = useApp();
  const [kind, setKind] = useState(params.kind || 'receivable');
  const o = useMemo(() => outstandings(book, kind, period.to), [book, version, period, kind]);
  const [row, setRow] = useRowNav(o.rows.length, (i) => nav.go('ledger', { ledgerId: o.rows[i].id }), [kind, period]);
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const anyBillwise = o.rows.some((r) => r.billwise);
  return (
    <div className="screen">
      <div className="screen-head"><h1>Outstandings</h1><PeriodLine asOf /></div>
      <div className="toolbar">
        <div className="chips">
          <button className={kind === 'receivable' ? 'on' : ''} onClick={() => setKind('receivable')}>Receivable (debtors)</button>
          <button className={kind === 'payable' ? 'on' : ''} onClick={() => setKind('payable')}>Payable (creditors)</button>
        </div>
        <span className="grow" />
        {o.overdue > 0 && <span className="badge warn">Overdue {money(o.overdue)}</span>}
        <strong>{kind === 'receivable' ? 'To receive' : 'To pay'}: {money(o.total)}</strong>
      </div>
      {o.rows.length === 0 ? <Empty>Nothing outstanding.</Empty> : (
        <table className="grid">
          <thead><tr><th>Party</th><th>Oldest unpaid</th>{AGE_BUCKETS.map(([, , l]) => <th key={l} className="num">{l}</th>)}{anyBillwise && <th className="num">Overdue</th>}<th className="num">Balance</th></tr></thead>
          <tbody>
            {o.rows.map((r, i) => (
              <Fragment key={r.id}>
                <tr className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('ledger', { ledgerId: r.id })}>
                  <td>
                    {r.billwise && <button className="link small twisty" aria-expanded={open.has(r.id)} aria-label={`Bills of ${r.name}`} onClick={(e) => { e.stopPropagation(); toggle(r.id); }}>{open.has(r.id) ? '▾' : '▸'}</button>}
                    {r.name}{r.phone && <div className="muted small">{r.phone}</div>}
                  </td>
                  <td className="nowrap muted">{r.advance ? 'advance' : r.oldest ? toBS(r.oldest) : ''}</td>
                  {r.buckets.map((v, j) => <td key={j} className={`num ${j >= 3 && v ? 'neg' : ''}`}>{v && !r.advance ? money(v) : ''}</td>)}
                  {anyBillwise && <td className="num">{r.overdue ? <span className="neg" title={`Oldest ${r.maxLate} days past due`}>{money(r.overdue)}</span> : r.billwise ? '' : <span className="muted small">—</span>}</td>}
                  <td className="num"><strong>{r.advance ? `(${money(r.balance)}) advance` : money(r.balance)}</strong>
                    {book.currencyOf(r.id) && <div><Foreign book={book} ledgerId={r.id} paisa={r.balance} date={period.to} /></div>}</td>
                </tr>
                {r.billwise && open.has(r.id) && [
                  ...r.bills.map((b) => (
                    <tr key={`${r.id}:${b.bill}`} className="bill-sub">
                      <td>{b.bill}</td>
                      <td className="nowrap">{toBS(b.date)}</td>
                      <td colSpan={AGE_BUCKETS.length} className={b.late ? 'neg' : ''}>{b.advance ? 'Advance' : <>due {toBS(b.due)}</>}{b.late ? ` · ${b.late} days overdue` : ''}{b.pending < 0 && !b.advance ? ' · advance' : ''}</td>
                      <td className="num">{b.late ? money(b.pending) : ''}</td>
                      <td className="num">{b.pending < 0 ? `(${money(-b.pending)})` : money(b.pending)}</td>
                    </tr>
                  )),
                  r.onAccount ? (
                    <tr key={`${r.id}:onacc`} className="bill-sub">
                      <td>On account</td><td /><td colSpan={AGE_BUCKETS.length} className="muted">not tied to a bill</td><td />
                      <td className="num">{r.onAccount < 0 ? `(${money(-r.onAccount)})` : money(r.onAccount)}</td>
                    </tr>
                  ) : null,
                ]}
              </Fragment>
            ))}
          </tbody>
          <tfoot><tr className="total"><td colSpan={2}>Total · {o.rows.length} parties</td>{o.totals.map((v, j) => <td key={j} className="num">{money(v)}</td>)}{anyBillwise && <td className="num">{money(o.overdue)}</td>}<td className="num">{money(o.total)}</td></tr></tfoot>
        </table>
      )}
      <p className="muted small">Ageing counts from each bill’s date; overdue counts from its due date (bill date + the party’s credit period). Click ▸ to see a party’s bills. Parties not kept bill by bill take payments against the oldest amounts first.</p>
    </div>
  );
}

// ---------------- Multi Account Printing ----------------
export function MultiPrint() {
  const { book, version, period, showToast } = useApp();
  const groups = useMemo(() => {
    const out = [];
    const walk = (g) => { out.push(g); g.children.forEach(walk); };
    [...book.groups().values()].filter((g) => !g.parent_id).forEach(walk);
    return out;
  }, [book, version]);
  const [groupId, setGroupId] = useState(() => book.groupByName('Sundry Debtors').id);
  const ledgers = useMemo(() => {
    const ids = new Set(book.groupSubtree(groupId));
    const rows = ledgerRowsFor(book, period);
    return rows.filter((r) => ids.has(r.group_id));
  }, [book, version, groupId, period]);
  const [picked, setPicked] = useState(null); // Set of ids; null = default (those with activity)
  const chosen = picked ?? new Set(ledgers.filter((l) => l.opening || l.dr || l.cr).map((l) => l.id));
  const toggle = (id) => { const s = new Set(chosen); s.has(id) ? s.delete(id) : s.add(id); setPicked(s); };
  const doc = () => ledgerStatementsHtml(book, ledgers.filter((l) => chosen.has(l.id)).map((l) => l.id), period.from, period.to);
  const print = async () => { try { await printHtml(doc()); } catch (e) { showToast(e.message, 'warn'); } };
  useHotkeys({ 'Ctrl+p': () => (chosen.size ? print() : showToast('Choose at least one ledger', 'warn')) });
  const pdf = async () => { try { if (await savePdf(doc(), `Ledger statements ${toBS(period.from)} to ${toBS(period.to)}`)) showToast('PDF saved'); } catch (e) { showToast(e.message, 'warn'); } };

  return (
    <div className="screen">
      <div className="screen-head"><h1>Multi Account Printing</h1><PeriodLine /></div>
      <div className="toolbar">
        <label className="inline">Group
          <select value={groupId} onChange={(e) => { setGroupId(Number(e.target.value)); setPicked(null); }}>
            {groups.map((g) => <option key={g.id} value={g.id}>{'\u00a0\u00a0'.repeat(g.depth)}{g.name}</option>)}
          </select>
        </label>
        <button className="ghost small" onClick={() => setPicked(new Set(ledgers.map((l) => l.id)))}>All</button>
        <button className="ghost small" onClick={() => setPicked(new Set())}>None</button>
        <span className="grow" />
        <span className="muted small">{chosen.size} of {ledgers.length} chosen · one page each</span>
        {canSavePdf() && <button className="ghost" disabled={!chosen.size} onClick={pdf}>Save PDF</button>}
        <button className="primary" disabled={!chosen.size} onClick={print}>Print <Kbd>Ctrl+P</Kbd></button>
      </div>
      {ledgers.length === 0 ? <Empty>No ledgers in this group.</Empty> : (
        <table className="grid">
          <thead><tr><th style={{ width: 40 }} /><th>Ledger</th><th className="num">Opening</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Closing</th></tr></thead>
          <tbody>
            {ledgers.map((l) => (
              <tr key={l.id} onClick={() => toggle(l.id)} className={chosen.has(l.id) ? '' : 'quiet'}>
                <td><input type="checkbox" aria-label={`Print ${l.name}`} checked={chosen.has(l.id)} onChange={() => toggle(l.id)} onClick={(e) => e.stopPropagation()} /></td>
                <td>{l.name}</td>
                <td className="num"><Amount value={l.opening} dc /></td>
                <td className="num">{l.dr ? money(l.dr) : ''}</td>
                <td className="num">{l.cr ? money(l.cr) : ''}</td>
                <td className="num"><Amount value={l.closing} dc blankZero={false} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
const ledgerRowsFor = (book, period) => ledgerRows(book, period.from, period.to);

// ---------------- Orders Outstanding ----------------
const ORDER_KINDS = [['sales_order', 'Sales orders'], ['purchase_order', 'Purchase orders'], ['job_work_in_order', 'Job work in'], ['job_work_out_order', 'Job work out']];

export function OrdersOutstanding({ params }) {
  const { book, version, period, nav } = useApp();
  const kinds = ORDER_KINDS.filter(([k]) => book.kindsInUse().includes(k));
  const [kind, setKind] = useState(params.kind || kinds[0]?.[0] || 'sales_order');
  const o = useMemo(() => ordersOutstanding(book, kind, period.to), [book, version, kind, period]);
  const [row, setRow] = useRowNav(o.rows.length, (i) => nav.go('voucher', { id: o.rows[i].orderId }), [kind, period]);
  return (
    <div className="screen">
      <div className="screen-head"><h1>Orders Outstanding</h1><PeriodLine asOf /></div>
      <div className="toolbar">
        <div className="chips">{kinds.map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{l}</button>)}</div>
        <span className="grow" />
        <strong>Pending value: {money(o.value)}</strong>
      </div>
      {o.rows.length === 0 ? <Empty>Nothing pending.</Empty> : (
        <table className="grid">
          <thead><tr><th>Order</th><th>Party</th><th>Item</th><th className="num">Ordered</th><th className="num">Done</th><th className="num">Pending</th><th className="num">Rate</th><th className="num">Value</th><th>Due</th></tr></thead>
          <tbody>
            {o.rows.map((r, i) => (
              <tr key={`${r.orderId}:${r.itemId}:${i}`} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('voucher', { id: r.orderId })}>
                <td className="nowrap">{r.no} <span className="muted small">{toBS(r.date)}</span>{r.ref && <div className="muted small">{r.ref}</div>}</td>
                <td className="ellipsis">{r.party}</td>
                <td>{r.item}</td>
                <td className="num">{qtyText(r.ordered)} {r.unit}</td>
                <td className="num muted">{r.done ? `${qtyText(r.done)} ${r.unit}` : ''}</td>
                <td className="num"><strong>{qtyText(r.pending)} {r.unit}</strong></td>
                <td className="num muted">{r.rate ? money(r.rate) : ''}</td>
                <td className="num">{r.value ? money(r.value) : ''}</td>
                <td className={`nowrap ${r.late ? 'neg' : 'muted'}`}>{r.due ? toBS(r.due) : ''}{r.late ? <span className="badge warn">{r.late} days late</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small">Done counts delivery/receipt notes, invoices and material in/out made against each order. Cancelling one of them puts its quantity back.</p>
    </div>
  );
}
