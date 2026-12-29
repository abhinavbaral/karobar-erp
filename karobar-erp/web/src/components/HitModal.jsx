// Hit: what one voucher changed, and where — each ledger's balance before and after, the reports it shows in,
// and each stock item's quantity and value before and after.
import { useMemo } from 'react';
import { useApp } from '../state/app.jsx';
import { Modal, Amount } from './ui.jsx';
import { voucherHits } from '../db/reports.js';
import { qtyText } from '../db/inventory.js';
import { money } from '../lib/money.js';
import { toBSLong } from '../lib/nepdate.js';

const signedQty = (q, unit) => (q == null ? '—' : `${q > 0 ? '+' : q < 0 ? '−' : ''}${qtyText(Math.abs(q))} ${unit}`);
const plainQty = (q, unit) => (q == null ? '—' : `${q < 0 ? '−' : ''}${qtyText(Math.abs(q))} ${unit}`);

export function HitModal({ voucherId, onClose, onOpenVoucher }) {
  const { book, version, nav } = useApp();
  const h = useMemo(() => voucherHits(book, voucherId), [book, version, voucherId]);
  if (!h) return null;
  const go = (screen, params) => { onClose(); nav.go(screen, params); };
  return (
    <Modal title={`What ${h.typeLabel} ${h.no} hit`} onClose={onClose} width={860}>
      <p className="muted small">{toBSLong(h.voucher.date)}{h.voucher.narration ? ` · ${h.voucher.narration}` : ''}
        {h.voucher.cancelled ? <> · <b className="neg">Cancelled: it changes nothing now</b></> : null}
        {onOpenVoucher && <> · <button className="link small" onClick={() => { onClose(); onOpenVoucher(); }}>Open the voucher</button></>}</p>

      <h3>Ledgers</h3>
      <table className="grid hit-table">
        <thead><tr><th>Ledger</th><th>Shows in</th><th className="num">Before</th><th className="num">This voucher</th><th className="num">After</th></tr></thead>
        <tbody>
          {h.ledgers.map((l) => (
            <tr key={l.id}>
              <td><button className="link" onClick={() => go('ledger', { ledgerId: l.id })}>{l.name}</button><div className="muted small">{l.group}</div></td>
              <td className="small">{l.reports.join(' · ')}</td>
              <td className="num">{l.before ? <Amount value={l.before} dc /> : <span className="muted">0.00</span>}</td>
              <td className={`num hit-change ${l.change > 0 ? 'dr' : 'cr'}`}>{money(Math.abs(l.change))} {l.change > 0 ? 'Dr' : 'Cr'}</td>
              <td className="num"><b>{l.after ? <Amount value={l.after} dc /> : '0.00'}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Dr on a customer means they owe more; Cr on Sales means income went up. The balances are as on this voucher, counting the vouchers entered before it on the same day.</p>

      {h.items.length > 0 && (
        <>
          <h3>Stock</h3>
          <table className="grid hit-table">
            <thead><tr><th>Item</th><th className="num">Qty before</th><th className="num">This voucher</th><th className="num">Qty after</th><th className="num">Value before</th><th className="num">Value after</th></tr></thead>
            <tbody>
              {h.items.map((it) => (
                <tr key={it.id}>
                  <td><button className="link" onClick={() => go('itemvouchers', { itemId: it.id })}>{it.alias ? <b>{it.alias}</b> : null} {it.name}</button>{it.note && <div className="muted small">{it.note}</div>}</td>
                  <td className="num">{plainQty(it.qtyBefore, it.unit)}</td>
                  <td className={`num hit-change ${it.qty < 0 ? 'cr' : 'dr'}`}>{signedQty(it.qty, it.unit)}</td>
                  <td className="num"><b>{plainQty(it.qtyAfter, it.unit)}</b></td>
                  <td className="num">{it.valueBefore == null ? '—' : money(it.valueBefore)}</td>
                  <td className="num">{it.valueAfter == null ? '—' : money(it.valueAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">Stock goes out at its average cost, so the value falls by cost, not by the selling price. The difference is the profit in Profit &amp; Loss.</p>
        </>
      )}
      <div className="actions">
        <button className="ghost" onClick={() => go('pl', {})}>Profit &amp; Loss</button>
        <button className="ghost" onClick={() => go('bs', {})}>Balance Sheet</button>
        {h.items.length > 0 && <button className="ghost" onClick={() => go('stocksummary', {})}>Stock Summary</button>}
        <span className="grow" />
        <button className="primary" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
