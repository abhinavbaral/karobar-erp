// Bill-wise details for one ledger in a voucher (Tally's "Bill-wise Details for: ...").
// Settling (a receipt from a customer, a payment to a supplier, a note): type how much goes against each
// open bill; whatever is left goes On Account. Adding (a sale or a purchase): the amount opens a new bill
// (name and due date can change), or settles an advance the party paid earlier. On a receipt or payment the rest can
// stay On Account or be kept as a named Advance (Tally's "Advance"), to set against a later bill.
import { useMemo, useState } from 'react';
import { Modal, AmountInput, DateInput, Kbd } from './ui.jsx';
import { useHotkeys, enterToNext } from './keys.js';
import { money } from '../lib/money.js';
import { toBS, addDays } from '../lib/nepdate.js';

export default function BillsModal({ book, plan, date, voucherId, onSave, onClose }) {
  const { ledgerId, name, increasing, total } = plan;
  const ledger = book.ledger(ledgerId);
  // bills that this entry can settle: owed bills when settling, advances when adding
  const open = useMemo(() => book.billsOf(ledgerId, { asOf: date, exceptVoucher: voucherId }).bills
    .map((b) => ({ ...b, left: increasing ? -b.pending : b.pending }))
    .filter((b) => b.left > 0), [book, ledgerId, date, voucherId, increasing]);

  const start = Object.fromEntries(plan.allocs.filter((a) => a.kind === 'agst').map((a) => [a.bill.toLowerCase(), a.amount]));
  const [amounts, setAmounts] = useState(() => Object.fromEntries(open.map((b) => [b.bill, start[b.bill.toLowerCase()] || 0])));
  const newAlloc = plan.allocs.find((a) => a.kind === 'new');
  const [newName, setNewName] = useState(newAlloc?.bill || '');
  const [newDue, setNewDue] = useState(newAlloc?.due || addDays(date, ledger.credit_days || 0));
  const [err, setErr] = useState('');
  const advAlloc = plan.allocs.find((a) => a.kind === 'adv');
  const [restAs, setRestAs] = useState(advAlloc ? 'adv' : 'onacc'); // settling: what the rest becomes
  const [advName, setAdvName] = useState(advAlloc?.bill || '');

  const against = Object.values(amounts).reduce((s, a) => s + a, 0);
  const rest = total - against;
  const oldestFirst = () => {
    let left = total;
    setAmounts(Object.fromEntries(open.map((b) => { const take = Math.min(left, b.left); left -= take; return [b.bill, take]; })));
  };
  const clear = () => setAmounts(Object.fromEntries(open.map((b) => [b.bill, 0])));

  const save = () => {
    for (const b of open) {
      if (amounts[b.bill] > b.left) { setErr(`${b.bill} has only ${money(b.left)} ${increasing ? 'advance left' : 'pending'}.`); return; }
    }
    if (rest < 0) { setErr(`That is ${money(-rest)} more than the entry (${money(total)}).`); return; }
    if (increasing && rest > 0 && !newName.trim()) { setErr('Give the new bill a name.'); return; }
    if (!increasing && rest > 0 && restAs === 'adv' && !advName.trim()) { setErr('Give the advance a name (an order no., or "Advance" with the date).'); return; }
    const allocs = open.filter((b) => amounts[b.bill]).map((b) => ({ kind: 'agst', bill: b.bill, amount: amounts[b.bill] }));
    if (rest > 0) {
      allocs.push(increasing ? { kind: 'new', bill: newName.trim(), amount: rest, due: newDue }
        : restAs === 'adv' ? { kind: 'adv', bill: advName.trim(), amount: rest } : { kind: 'onacc', bill: '', amount: rest });
    }
    onSave(allocs);
  };
  useHotkeys({ 'Ctrl+s': save, 'Ctrl+a': save, Escape: onClose }, { block: true });

  const today = date;
  return (
    <Modal title={`Bills · ${name}`} onClose={onClose} width={720}>
      <div className="bills-modal" data-nav onKeyDown={enterToNext}>
        <p className="muted small" style={{ marginTop: 0 }}>
          {increasing
            ? <>This entry adds <b>{money(total)}</b> to what {name} owes. It opens a new bill{open.length ? ', or settles an advance they paid earlier' : ''}.</>
            : <>This entry settles <b>{money(total)}</b>. Put it against the bills it pays; anything left goes <b>On Account</b>, or is kept as an <b>Advance</b> by name.</>}
        </p>
        {open.length > 0 && (
          <>
            <table className="grid compact multi">
              <thead><tr><th>{increasing ? 'Advance' : 'Bill'}</th><th>Date</th><th>Due</th><th className="num">{increasing ? 'Advance left' : 'Pending'}</th><th className="num" style={{ width: 160 }}>Against this bill</th></tr></thead>
              <tbody>
                {open.map((b, i) => {
                  const late = !increasing && b.due < today;
                  return (
                    <tr key={b.bill}>
                      <td>{b.bill}</td>
                      <td className="nowrap muted">{toBS(b.date)}</td>
                      <td className={`nowrap ${late ? 'neg' : 'muted'}`}>{toBS(b.due)}{late && <span className="badge warn">overdue</span>}</td>
                      <td className="num">{money(b.left)}</td>
                      <td><AmountInput aria-label={`Against ${b.bill}`} autoFocus={i === 0} value={amounts[b.bill] || 0} onChange={(p) => { setErr(''); setAmounts((m) => ({ ...m, [b.bill]: p })); }} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="actions" style={{ justifyContent: 'flex-start' }}>
              <button className="ghost small" onClick={oldestFirst}>Oldest first</button>
              <button className="ghost small" onClick={clear}>Clear</button>
            </div>
          </>
        )}
        {!open.length && !increasing && <p className="note small">{name} has no open bills on this date: keep it On Account, or as an Advance.</p>}
        <div className="bills-rest">
          {increasing ? (
            rest > 0 ? (
              <div className="row2">
                <label>New bill name<input value={newName} onChange={(e) => { setErr(''); setNewName(e.target.value); }} autoFocus={!open.length} /></label>
                <label>Due date (BS)<DateInput value={newDue} onChange={setNewDue} label="Due date" /></label>
              </div>
            ) : null
          ) : rest > 0 ? (
            <div className="row2">
              <label>The rest ({money(rest)})
                <span className="seg" role="group" aria-label="What the rest becomes">
                  <button type="button" className={restAs === 'onacc' ? 'on' : ''} onClick={() => setRestAs('onacc')}>On Account</button>
                  <button type="button" className={restAs === 'adv' ? 'on' : ''} onClick={() => setRestAs('adv')}>Advance</button>
                </span>
              </label>
              {restAs === 'adv' && <label>Advance name<input value={advName} placeholder="e.g. Advance for SO-0012" onChange={(e) => { setErr(''); setAdvName(e.target.value); }} /></label>}
            </div>
          ) : null}
          <div className="bills-sum">
            <span>Against bills <b>{money(against)}</b></span>
            <span>{increasing ? 'New bill' : restAs === 'adv' ? 'Advance' : 'On Account'} <b className={rest < 0 ? 'neg' : ''}>{rest < 0 ? `−${money(-rest)}` : money(rest)}</b></span>
            <span>Entry <b>{money(total)}</b></span>
          </div>
        </div>
        {err && <div className="error">{err}</div>}
        <div className="actions">
          <button className="ghost" onClick={onClose}>Cancel <Kbd>Esc</Kbd></button>
          <button className="primary" onClick={save}>Done <Kbd>Ctrl+S</Kbd></button>
        </div>
      </div>
    </Modal>
  );
}
