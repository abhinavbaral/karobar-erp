import { BooksPdc } from '../components/BooksPdc.jsx';
import { useMemo, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Amount, Kbd, LedgerPicker, Empty, useRowNav, Foreign } from '../components/ui.jsx';
import { dayBook, ledgerStatement, trialBalance, profitLoss, balanceSheet, hitSummary } from '../db/reports.js';
import { HitModal } from '../components/HitModal.jsx';
import { qtyText } from '../db/inventory.js';
import { VOUCHER_TYPES } from '../db/schema.js';
import { toBS, toBSLong } from '../lib/nepdate.js';
import { money, drcr } from '../lib/money.js';
import { Figures, BalanceTrend, HBars, DrCrBars, ChartRow } from '../components/Charts.jsx';
import { useHotkeys } from '../components/keys.js';

export function PeriodLine({ asOf = false }) {
  const { period } = useApp();
  return (
    <div className="period muted">
      {asOf ? <>As on <strong>{toBSLong(period.to)}</strong></> : <><strong>{toBSLong(period.from)}</strong> to <strong>{toBSLong(period.to)}</strong></>}
      {' '}<Kbd>Alt+F2</Kbd> change
    </div>
  );
}

// ---------------- Day Book ----------------
export function DayBook() {
  const { book, version, period, nav } = useApp();
  const [type, setType] = useState(null);
  const rows = useMemo(() => dayBook(book, period.from, period.to, { type }), [book, version, period, type]);
  const [row, setRow] = useRowNav(rows.length, (i) => nav.go('voucher', { id: rows[i].id }), [type, period]);
  const total = rows.filter((r) => !r.cancelled).reduce((s, r) => s + r.total, 0);
  const hits = useMemo(() => hitSummary(book, rows.map((r) => r.id)), [book, version, rows]);
  const [hitOf, setHitOf] = useState(null);
  useHotkeys({ h: () => rows[row] && setHitOf(rows[row].id) }, { enabled: !hitOf });

  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Day Book</h1>
        <PeriodLine />
      </div>
      <div className="chips" role="group" aria-label="Filter by voucher type">
        <button className={!type ? 'on' : ''} onClick={() => setType(null)}>All</button>
        {Object.entries(VOUCHER_TYPES).map(([k, v]) => (
          <button key={k} className={type === k ? 'on' : ''} onClick={() => setType(k)}>{v.label}</button>
        ))}
      </div>
      {rows.length === 0 ? <Empty>No vouchers in this period. Press <Kbd>F8</Kbd> for a sales voucher.</Empty> : (
        <table className="grid">
          <thead><tr><th>Date (BS)</th><th>Particulars</th><th>Type</th><th>No.</th><th>Narration</th><th className="num">Amount</th><th>Hit</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className={`${i === row ? 'row-hi' : ''} ${r.cancelled ? 'cancelled' : ''}`} onClick={() => setRow(i)} onDoubleClick={() => nav.go('voucher', { id: r.id })}>
                <td className="nowrap">{toBS(r.date)}</td>
                <td>{r.particulars}{r.cancelled ? <span className="badge warn">Cancelled</span> : null}</td>
                <td><span className={`tag t-${r.type}`}>{r.typeLabel}</span></td>
                <td className="nowrap">{r.no}</td>
                <td className="muted ellipsis">{r.narration}</td>
                <td className="num">{money(r.total)}</td>
                <td className="hit-cell">
                  <button className="link small" onClick={(e) => { e.stopPropagation(); setHitOf(r.id); }} title="What this voucher changed: balances and stock before and after (H)">
                    {(hits.get(r.id)?.ledgers || []).map((l) => `${l.name} ${l.amount > 0 ? 'Dr' : 'Cr'}`).join(' · ')}
                    {(hits.get(r.id)?.items || []).map((it) => ` · ${it.name} ${it.qty > 0 ? '+' : '−'}${qtyText(Math.abs(it.qty))}`).join('')}
                    {!(hits.get(r.id)?.ledgers.length || hits.get(r.id)?.items.length) && 'nothing'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="total"><td colSpan={5}>{rows.length} vouchers</td><td className="num">{money(total)}</td><td /></tr></tfoot>
        </table>
      )}
      <div className="keys muted small"><Kbd>↑</Kbd><Kbd>↓</Kbd> move · <Kbd>Enter</Kbd> open / alter · <Kbd>H</Kbd> what it hit · <Kbd>Esc</Kbd> back</div>
      {hitOf && <HitModal voucherId={hitOf} onClose={() => setHitOf(null)} onOpenVoucher={() => nav.go('voucher', { id: hitOf })} />}
    </div>
  );
}

// ---------------- Ledger statement ----------------
export function LedgerStatement({ params }) {
  const { book, version, period: globalPeriod, nav } = useApp();
  // a day or month opened from the monthly summary uses its own dates
  const period = params.from ? { from: params.from, to: params.to } : globalPeriod;
  const [ledgerId, setLedgerId] = useState(params.ledgerId || null);
  const st = useMemo(() => (ledgerId ? ledgerStatement(book, ledgerId, period.from, period.to) : null), [book, version, period.from, period.to, ledgerId]);
  const lines = st?.lines || [];
  const [row, setRow] = useRowNav(lines.length, (i) => nav.go('voucher', { id: lines[i].voucher_id }), [ledgerId, period]);

  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Ledger statement</h1>
        {params.from ? <div className="period muted">{params.from === params.to ? toBSLong(params.from) : `${toBSLong(params.from)} to ${toBSLong(params.to)}`}</div> : <PeriodLine />}
      </div>
      <div className="toolbar">
        <div className="grow">
          <LedgerPicker includeInactive book={book} version={version} value={ledgerId} onChange={(id) => id && setLedgerId(id)} autoFocus={!ledgerId} label="Ledger" />
        </div>
        {st && <span className="muted">{st.group.name}</span>}
        {st && <button className="ghost" onClick={() => nav.go('monthly', { ledgerId })}>Monthly summary</button>}
        {st && book.can('ledger.alter') && <button className="ghost" onClick={() => nav.go('ledger-edit', { id: ledgerId })}>Alter ledger</button>}
      </div>
      {st && <>
        <Figures items={[{ label: 'Opening', value: st.opening, kind: 'drcr' }, { label: 'Debit', value: st.dr }, { label: 'Credit', value: st.cr }, { label: 'Closing', value: st.closing, kind: 'drcr' }]} />
        <BooksPdc ledgerName={book.ledger(ledgerId)?.name} balance={st.closing} />
        {lines.length > 1 && <BalanceTrend title="Balance over the period" points={(() => { const step = Math.max(1, Math.ceil(lines.length / 60)); const pts = [{ label: toBS(st.from), value: st.opening }];
          lines.forEach((l, i) => { if (i % step === 0 || i === lines.length - 1) pts.push({ label: toBS(l.date), value: l.balance, tip: `${toBS(l.date)} · ${l.particulars} · ${l.no} · balance ${drcr(l.balance) || '0.00'}` }); }); return pts; })()} />}
      </>}
      {!st ? <Empty>Choose a ledger.</Empty> : (
        <table className="grid">
          <thead><tr><th>Date (BS)</th><th>Particulars</th><th>Type</th><th>No.</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
          <tbody>
            <tr className="sub"><td /><td colSpan={5}>Opening balance</td><td className="num"><Amount value={st.opening} dc blankZero={false} /></td></tr>
            {lines.map((l, i) => (
              <tr key={l.id} className={i === row ? 'row-hi' : ''} onClick={() => setRow(i)} onDoubleClick={() => nav.go('voucher', { id: l.voucher_id })}>
                <td className="nowrap">{toBS(l.date)}</td>
                <td>{l.particulars}<div className="muted small ellipsis">{l.narration}</div></td>
                <td><span className={`tag t-${l.type}`}>{l.typeLabel}</span></td>
                <td className="nowrap">{l.no}</td>
                <td className="num">{l.amount > 0 ? money(l.amount) : ''}</td>
                <td className="num">{l.amount < 0 ? money(l.amount) : ''}</td>
                <td className="num"><Amount value={l.balance} dc blankZero={false} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="sub"><td colSpan={4}>Period total</td><td className="num">{money(st.dr)}</td><td className="num">{money(st.cr)}</td><td /></tr>
            <tr className="total"><td colSpan={6}>Closing balance</td><td className="num"><Amount value={st.closing} dc blankZero={false} /></td></tr>
            {book.currencyOf(ledgerId) && (
              <tr className="sub fx-row"><td colSpan={6}>Closing balance in {book.currencyOf(ledgerId)}</td>
                <td className="num"><Foreign book={book} ledgerId={ledgerId} paisa={st.closing} date={params.to || period.to} prefix="" withRate onSetRate={() => nav.go('currencies', { code: book.currencyOf(ledgerId) })} /></td></tr>
            )}
          </tfoot>
        </table>
      )}
    </div>
  );
}

// ---------------- shared tree for TB / P&L / BS ----------------
function TreeRows({ nodes, depth = 0, open, toggle, cols, onLedger }) {
  return nodes.map((n) => {
    const isGroup = n.kind === 'group';
    const key = `${n.kind}-${n.id}`;
    const expanded = open.has(key);
    return [
      <tr key={key} className={`tree d${depth} ${isGroup ? 'grp' : 'led'}`}
        onClick={() => (isGroup ? toggle(key) : n.kind === 'ledger' && onLedger(n.id))}>
        <td style={{ paddingLeft: 12 + depth * 18 }}>
          {isGroup && <span className="caret" aria-hidden>{expanded ? '▾' : '▸'}</span>}
          {isGroup || n.kind === 'ledger' ? (
            <button className="link" onClick={(e) => { e.stopPropagation(); isGroup ? toggle(key) : onLedger(n.id); }} aria-expanded={isGroup ? expanded : undefined}>
              {n.name}
            </button>
          ) : <span className="muted">{n.name}</span>}
        </td>
        {cols(n)}
      </tr>,
      isGroup && expanded ? <TreeRows key={`${key}-c`} nodes={n.children} depth={depth + 1} open={open} toggle={toggle} cols={cols} onLedger={onLedger} /> : null,
    ];
  });
}

function useTreeOpen() {
  const [open, setOpen] = useState(new Set());
  const toggle = (k) => setOpen((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const all = (nodes) => {
    const s = new Set();
    const walk = (ns) => ns.forEach((n) => { if (n.kind === 'group') { s.add(`group-${n.id}`); walk(n.children); } });
    walk(nodes);
    setOpen(s);
  };
  return { open, toggle, expandAll: all, collapseAll: () => setOpen(new Set()) };
}

/** TallyPrime's Alt+F1 / Alt+F5 on a report: detailed (every group open) or condensed */
function useDetailedKeys(t, nodes) {
  const flip = () => (t.open.size ? t.collapseAll() : t.expandAll(nodes()));
  useHotkeys({ 'Alt+F1': flip, 'Alt+F5': flip });
}

function OpeningDiff({ diff }) {
  if (!diff) return null;
  return (
    <div className="warn-box">
      Opening balances don’t tally: difference of <strong>{money(diff)} {diff > 0 ? 'Dr' : 'Cr'}</strong>. Check the opening balances in your ledgers.
    </div>
  );
}

// ---------------- Trial Balance ----------------
export function TrialBalance() {
  const { book, version, period, nav } = useApp();
  const [prov, setProv] = useState(false);
  const tb = useMemo(() => trialBalance(book, period.to, { provisional: prov }), [book, version, period, prov]);
  const t = useTreeOpen();
  useDetailedKeys(t, () => tb.tree);
  const onLedger = (id) => nav.go('ledger', { ledgerId: id });
  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Trial Balance</h1>
        <ProvisionalToggle book={book} value={prov} onChange={setProv} />
        <PeriodLine asOf />
      </div>
      <ChartRow>
        <HBars title="Biggest balances (groups)" rows={tb.tree.map((g) => ({ label: g.name, value: Math.abs(g.value), note: g.value > 0 ? 'Dr' : g.value < 0 ? 'Cr' : '' }))} />
        <DrCrBars title="Debit and credit" rows={[{ label: 'Total', dr: tb.dr, cr: tb.cr }]} />
      </ChartRow>
      <OpeningDiff diff={tb.diff} />
      <div className="toolbar">
        <button className="ghost" onClick={() => t.expandAll(tb.tree)}>Detailed <Kbd>Alt+F1</Kbd></button>
        <button className="ghost" onClick={t.collapseAll}>Condensed</button>
      </div>
      <table className="grid tree-table">
        <thead><tr><th>Particulars</th><th className="num w-amt">Debit</th><th className="num w-amt">Credit</th></tr></thead>
        <tbody>
          <TreeRows nodes={tb.tree} open={t.open} toggle={t.toggle} onLedger={onLedger}
            cols={(n) => [<td key="d" className="num">{n.value > 0 ? money(n.value) : ''}</td>, <td key="c" className="num">{n.value < 0 ? money(n.value) : ''}</td>]} />
        </tbody>
        <tfoot><tr className={`total ${tb.dr !== tb.cr ? 'off' : ''}`}><td>Grand total</td><td className="num">{money(tb.dr)}</td><td className="num">{money(tb.cr)}</td></tr></tfoot>
      </table>
    </div>
  );
}

// ---------------- two-sided (T) statements ----------------
function Side({ title, items, open, toggle, onLedger, total }) {
  // header + rows at the top, total pinned to the bottom so both sides' totals line up
  return (
    <div className="side">
      <table className="grid tree-table">
        <thead><tr><th>{title}</th><th className="num w-amt">Amount</th></tr></thead>
        <tbody>
          {items.map((it, i) => (it.kind === 'line'
            ? <tr key={`l${i}`} className={`tree d0 ${it.strong ? 'strong' : ''}`} onClick={it.onClick}><td style={{ paddingLeft: 12 }}>{it.onClick ? <button className="link">{it.name}</button> : it.name}</td><td className="num">{money(it.value)}</td></tr>
            : <TreeRows key={`t${i}`} nodes={[it]} open={open} toggle={toggle} onLedger={onLedger} cols={(n) => <td className="num">{n.value < 0 ? `(${money(n.value)})` : money(n.value)}</td>} />))}
        </tbody>
      </table>
      <div className="side-total"><span>Total</span><span className="num">{money(total)}</span></div>
    </div>
  );
}

export function ProfitLoss() {
  const { book, version, period, nav } = useApp();
  const [prov, setProv] = useState(false);
  const pl = useMemo(() => profitLoss(book, period.from, period.to, { provisional: prov }), [book, version, period, prov]);
  const t = useTreeOpen();
  useDetailedKeys(t, () => [...pl.tradingDr, ...pl.tradingCr, ...pl.indirectExp, ...pl.indirectInc].filter((n) => n.kind === 'group'));
  const onLedger = (id) => nav.go('ledger', { ledgerId: id });
  const stockLine = (name, value) => ({ kind: 'line', name, value, onClick: () => nav.go('stock') });
  const gp = pl.grossProfit;
  const sum = (a) => a.reduce((s, g) => s + g.value, 0);

  const tradingL = [stockLine('Opening Stock', pl.openingStock), ...pl.tradingDr];
  const tradingR = [...pl.tradingCr, stockLine('Closing Stock', pl.closingStock)];
  if (gp >= 0) tradingL.push({ kind: 'line', name: 'Gross Profit c/o', value: gp, strong: true });
  else tradingR.push({ kind: 'line', name: 'Gross Loss c/o', value: -gp, strong: true });
  const tradingTotal = Math.max(pl.openingStock + sum(pl.tradingDr) + Math.max(gp, 0), sum(pl.tradingCr) + pl.closingStock + Math.max(-gp, 0));

  const plL = [...(gp < 0 ? [{ kind: 'line', name: 'Gross Loss b/f', value: -gp }] : []), ...pl.indirectExp];
  const plR = [...(gp >= 0 ? [{ kind: 'line', name: 'Gross Profit b/f', value: gp }] : []), ...pl.indirectInc];
  const np = pl.netProfit;
  if (np >= 0) plL.push({ kind: 'line', name: 'Net Profit', value: np, strong: true });
  else plR.push({ kind: 'line', name: 'Net Loss', value: -np, strong: true });
  const plTotal = Math.max(Math.max(-gp, 0) + sum(pl.indirectExp) + Math.max(np, 0), Math.max(gp, 0) + sum(pl.indirectInc) + Math.max(-np, 0));

  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Profit &amp; Loss A/c</h1>
        <ProvisionalToggle book={book} value={prov} onChange={setProv} />
        <PeriodLine />
      </div>
      <ChartRow>
        <HBars title="Where the money went (expenses)" rows={[...pl.tradingDr, ...pl.indirectExp].map((g) => ({ label: g.name, value: g.value }))} />
        <HBars title="Where it came from (income)" rows={[...pl.tradingCr, ...pl.indirectInc].map((g) => ({ label: g.name, value: g.value }))} color="#f47230" />
      </ChartRow>
      <div className="kpis three">
        <div className="kpi"><span>Gross {gp >= 0 ? 'profit' : 'loss'}</span><strong className={gp < 0 ? 'neg' : ''}>{money(gp)}</strong></div>
        <div className="kpi"><span>Net {np >= 0 ? 'profit' : 'loss'}</span><strong className={np < 0 ? 'neg' : ''}>{money(np)}</strong></div>
        <div className="kpi"><span>Closing stock</span><strong>{money(pl.closingStock)}</strong><button className="link small" onClick={() => nav.go(book.hasInventory() ? 'stocksummary' : 'stock')}>{book.hasInventory() ? 'Stock Summary' : 'Set value'}</button></div>
      </div>
      <h3 className="section">Trading account</h3>
      <div className="t-form">
        <Side title="Particulars (Dr)" items={tradingL} total={tradingTotal} open={t.open} toggle={t.toggle} onLedger={onLedger} />
        <Side title="Particulars (Cr)" items={tradingR} total={tradingTotal} open={t.open} toggle={t.toggle} onLedger={onLedger} />
      </div>
      <h3 className="section">Profit &amp; Loss account</h3>
      <div className="t-form">
        <Side title="Particulars (Dr)" items={plL} total={plTotal} open={t.open} toggle={t.toggle} onLedger={onLedger} />
        <Side title="Particulars (Cr)" items={plR} total={plTotal} open={t.open} toggle={t.toggle} onLedger={onLedger} />
      </div>
    </div>
  );
}

export function BalanceSheet() {
  const { book, version, period, nav } = useApp();
  const [prov, setProv] = useState(false);
  const bs = useMemo(() => balanceSheet(book, period.to, { provisional: prov }), [book, version, period, prov]);
  const t = useTreeOpen();
  const onLedger = (id) => nav.go('ledger', { ledgerId: id });

  const plTotal = bs.plOpening + bs.plCurrent;
  const plNode = {
    kind: 'group', id: 'pl', name: 'Profit & Loss A/c', value: plTotal,
    children: [
      { kind: 'pl', id: 'open', name: 'Opening balance', value: bs.plOpening },
      { kind: 'pl', id: 'cur', name: 'Current period', value: bs.plCurrent },
    ],
  };
  const liab = [...bs.liabilities, plNode];
  const assets = [...bs.assets];
  useDetailedKeys(t, () => [...liab, ...assets].filter((n) => n.kind === 'group'));
  let totL = bs.totalL, totA = bs.totalA;
  if (bs.diff > 0) { liab.push({ kind: 'line', name: 'Diff. in opening balances', value: bs.diff }); totL += bs.diff; }
  if (bs.diff < 0) { assets.push({ kind: 'line', name: 'Diff. in opening balances', value: -bs.diff }); totA -= bs.diff; }

  return (
    <div className="screen">
      <div className="screen-head">
        <h1>Balance Sheet</h1>
        <ProvisionalToggle book={book} value={prov} onChange={setProv} />
        <PeriodLine asOf />
      </div>
      <Figures items={[{ label: 'Total assets', value: bs.totalA }, { label: 'Liabilities & capital', value: bs.totalL }, { label: bs.plCurrent >= 0 ? 'Profit this year' : 'Loss this year', value: Math.abs(bs.plCurrent) }]} />
      <ChartRow>
        <HBars title="Assets" rows={bs.assets.map((g) => ({ label: g.name, value: g.value }))} />
        <HBars title="Liabilities & capital" rows={bs.liabilities.map((g) => ({ label: g.name, value: g.value })).concat([{ label: 'Profit & Loss A/c', value: bs.plOpening + bs.plCurrent, note: bs.plOpening + bs.plCurrent < 0 ? '(loss)' : '' }])} color="#f47230" />
      </ChartRow>
      <OpeningDiff diff={bs.diff} />
      <div className="toolbar">
        <button className="ghost" onClick={() => t.expandAll([...liab, ...assets].filter((n) => n.kind === 'group'))}>Detailed <Kbd>Alt+F1</Kbd></button>
        <button className="ghost" onClick={t.collapseAll}>Condensed</button>
        <button className="ghost" onClick={() => nav.go('pl')}>Profit &amp; Loss</button>
      </div>
      <div className="t-form">
        <Side title="Liabilities" items={liab} total={totL} open={t.open} toggle={t.toggle} onLedger={onLedger} />
        <Side title="Assets" items={assets} total={totA} open={t.open} toggle={t.toggle} onLedger={onLedger} />
      </div>
      {totL !== totA && <div className="error">Balance Sheet does not tally by {money(totL - totA)}. Please report this.</div>}
    </div>
  );
}

/** "Include reversing journals" for TB / P&L / BS, shown only when the company has any */
export function ProvisionalToggle({ book, value, onChange }) {
  const any = book.get("SELECT 1 FROM vouchers WHERE type = 'reversing_journal' AND cancelled = 0 LIMIT 1");
  if (!any) return null;
  return (
    <label className="check small prov-toggle"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> Include reversing journals (provisional)</label>
  );
}
