// Under a voucher: a short report for each ledger picked on it — Cash book for cash, Bank book for a bank account,
// the ledger's own report for the rest. The newest ledger picked comes first; each shows its last 10 entries (oldest
// of them at the top, as a ledger reads) and the balance, with a link to the full report.
import { useMemo } from 'react';
import { useApp } from '../state/app.jsx';
import { money, drcr } from '../lib/money.js';
import { toBS } from '../lib/nepdate.js';
import { VOUCHER_TYPES } from '../db/schema.js';
import { Figures, BalanceTrend } from './Charts.jsx';
import { BooksPdc } from './BooksPdc.jsx';

const LAST = 10;

export function LedgerPeeks({ ledgerIds, asOf }) {
  const { book, version, nav } = useApp();
  const peeks = useMemo(() => ledgerIds.map((id) => {
    const l = book.ledger(id);
    if (!l) return null;
    const kind = book.ledgerIn(id, 'Cash-in-Hand') ? 'Cash book' : book.ledgerIn(id, 'Bank Accounts', 'Bank OD A/c') ? 'Bank book' : 'Ledger';
    const rows = book.all(
      `SELECT v.id, v.date, v.number, v.type, v.vtype_id, v.narration, e.amount,
         (SELECT l2.name FROM entries e2 JOIN ledgers l2 ON l2.id = e2.ledger_id
           WHERE e2.voucher_id = v.id AND e2.ledger_id <> e.ledger_id ORDER BY ABS(e2.amount) DESC LIMIT 1) AS other
       FROM entries e JOIN vouchers v ON v.id = e.voucher_id
       WHERE e.ledger_id = ? AND v.cancelled = 0 AND v.date <= ?
       ORDER BY v.date DESC, v.id DESC LIMIT ${LAST}`, [id, asOf],
    ).reverse();
    return { l, kind, rows, balance: book.balanceOf(id, asOf), count: book.get('SELECT COUNT(*) AS n FROM entries e JOIN vouchers v ON v.id = e.voucher_id WHERE e.ledger_id = ? AND v.cancelled = 0 AND v.date <= ?', [id, asOf]).n };
  }).filter(Boolean), [book, version, ledgerIds.join(','), asOf]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!peeks.length) return null;
  return (
    <div className="peeks no-print" aria-label="Reports of the ledgers on this voucher">
      {peeks.map(({ l, kind, rows, balance, count }) => (
        <section key={l.id} className="peek">
          <header>
            <b>{kind} — {l.name}</b>
            <span className="muted small">{count > LAST ? `last ${LAST} of ${count} entries` : `${count} entr${count === 1 ? 'y' : 'ies'}`} · up to {toBS(asOf)}</span>
            <span className="peek-bal">Balance <b>{drcr(balance) || '0.00'}</b></span>
            <button className="ghost small" onClick={() => nav.go(kind === 'Ledger' ? 'ledger' : 'cashbank', { ledgerId: l.id })}>Full report</button>
          </header>
          {kind === 'Ledger' && <BooksPdc ledgerName={l.name} balance={balance} />}
          {rows.length > 0 && (() => {
            // figures and the balance over these entries, beside the list
            const dr = rows.reduce((t, r) => t + Math.max(0, r.amount), 0), cr = rows.reduce((t, r) => t - Math.min(0, r.amount), 0);
            let run = balance - rows.reduce((t, r) => t + r.amount, 0);
            const pts = [{ label: 'before', value: run }, ...rows.map((r) => { run += r.amount; return { label: toBS(r.date), value: run, tip: `${toBS(r.date)} · ${r.other || ''} · balance ${drcr(run) || '0.00'}` }; })];
            return <Figures items={[{ label: `Debit (last ${rows.length})`, value: dr }, { label: `Credit (last ${rows.length})`, value: cr }, { label: 'Balance', value: balance, kind: 'drcr' }]} />;
          })()}
          {rows.length ? (<div className="peek-body">
            <table className="data mini">
              <thead><tr><th>Date</th><th>Particulars</th><th>Vch type</th><th>Vch no.</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} className="peek-row" onDoubleClick={() => nav.go('voucher', { id: r.id })} title={r.narration || ''}>
                  <td>{toBS(r.date)}</td><td>{r.other || '—'}</td><td>{book.voucherType(r.vtype_id)?.name || VOUCHER_TYPES[r.type]?.label || r.type}</td><td>{(() => { try { return book.formatNo(book.voucherType(r.vtype_id), r.number); } catch { return r.number; } })()}</td>
                  <td className="num">{r.amount > 0 ? money(r.amount) : ''}</td><td className="num">{r.amount < 0 ? money(-r.amount) : ''}</td>
                </tr>))}
              </tbody>
            </table>
            {(() => { let run = balance - rows.reduce((t, r) => t + r.amount, 0); const pts = [{ label: 'Before', value: run }, ...rows.map((r) => { run += r.amount; return { label: toBS(r.date), value: run, tip: `${toBS(r.date)} · ${r.other || ''} · balance ${drcr(run) || '0.00'}` }; })]; return <BalanceTrend points={pts} title={kind === 'Cash book' ? 'Cash in hand' : kind === 'Bank book' ? 'Bank balance' : 'Balance'} />; })()}
          </div>) : <p className="muted small">No entries yet{l.opening ? ` — opening balance ${drcr(l.opening)}` : ''}.</p>}
        </section>
      ))}
    </div>
  );
}
