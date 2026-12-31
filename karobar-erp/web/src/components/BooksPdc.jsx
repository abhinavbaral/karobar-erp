// In the books a customer's cheque is entered when it is taken (Cheques in hand Dr, customer Cr), so the ledger's
// balance already has it off. The business side counts it only once it clears: this line shows both under a ledger.
import { useStore } from '@shared/store/store.jsx';
import { pdcOf } from '@shared/store/calc.js';
import { money, drcr } from '../lib/money.js';

export function BooksPdc({ ledgerName, balance }) {
  const s = useStore()?.state;
  if (!s || !ledgerName) return null;
  const p = s.partners?.find((x) => x.type === 'C' && x.name.trim().toLowerCase() === ledgerName.trim().toLowerCase());
  if (!p) return null;
  const { list, total } = pdcOf(s, p.id);
  if (!list.length) return null;
  const pdc = Math.round(total * 100);
  return (
    <p className="books-pdc small">
      <b>PDC {money(pdc)}</b> · {list.length} cheque{list.length === 1 ? '' : 's'} not cleared ({list.map((x) => x.cheque.no || 'cheque').join(', ')}).
      {balance != null && <> Outstanding counting PDC as unpaid: <b>{drcr(balance + pdc) || '0.00'}</b>.</>}
    </p>
  );
}
