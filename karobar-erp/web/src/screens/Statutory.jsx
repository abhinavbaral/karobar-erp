// Tally's banking and statutory screens: Bank Reconciliation, VAT Return, TDS Register, Cost Centres, Interest on
// overdue bills.
import { useMemo, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Amount, Empty, LedgerPicker, DateInput } from '../components/ui.jsx';
import { money, drcr } from '../lib/money.js';
import { toBS, toBSLong } from '../lib/nepdate.js';
import { PeriodLine } from './Reports.jsx';
import { Figures } from '../components/Charts.jsx';

const vno = (book, r) => { try { return book.formatNo(book.voucherType(r.vtype_id), r.number); } catch { return r.number; } };

// ---------------- Bank Reconciliation ----------------
export function BankReco({ params }) {
  const { book, version, period, nav, showToast } = useApp();
  const banks = useMemo(() => book.ledgers().filter((l) => book.ledgerIn(l.id, 'Bank Accounts', 'Bank OD A/c')), [book, version]);
  const [ledgerId, setLedgerId] = useState(params?.ledgerId || banks[0]?.id || null);
  const [only, setOnly] = useState('open');
  const [err, setErr] = useState('');
  const rc = useMemo(() => { try { return ledgerId ? book.bankReco(ledgerId, period.from, period.to) : null; } catch (e) { return { error: e.message }; } }, [book, version, ledgerId, period]);
  const set = (r, d) => { try { book.setBankDate(r.vkey, ledgerId, d); setErr(''); } catch (e) { setErr(e.message); } };
  const rows = rc?.rows ? rc.rows.filter((r) => only === 'all' || !r.bankDate || r.bankDate > period.to) : [];
  return (
    <div className="screen">
      <div className="screen-head"><h1>Bank Reconciliation</h1><PeriodLine /></div>
      <div className="toolbar">
        <label className="grow">Bank<select value={ledgerId || ''} onChange={(e) => setLedgerId(Number(e.target.value))}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <div className="chips"><button className={only === 'open' ? 'on' : ''} onClick={() => setOnly('open')}>Not yet in the bank</button><button className={only === 'all' ? 'on' : ''} onClick={() => setOnly('all')}>All entries</button></div>
      </div>
      {!banks.length ? <Empty>No bank ledgers yet. Make one under Bank Accounts.</Empty> : rc?.error ? <div className="error">{rc.error}</div> : rc && <>
        <Figures items={[
          { label: 'Balance as per books', value: rc.books, kind: 'drcr' },
          { label: 'Deposits not yet credited by the bank', value: rc.notCredited },
          { label: 'Cheques issued, not yet paid by the bank', value: rc.notPresented },
          { label: 'Balance as per bank', value: rc.bank, kind: 'drcr' },
        ]} />
        <table className="grid">
          <thead><tr><th>Date</th><th>Particulars</th><th>Vch type</th><th>Vch no.</th><th>Ref / cheque</th><th className="num">Deposit (Dr)</th><th className="num">Withdrawal (Cr)</th><th>Bank date (BS)</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.vkey} className={r.bankDate && r.bankDate <= period.to ? 'muted' : ''}>
              <td>{toBS(r.date)}</td><td>{r.other || '—'}{r.narration && <div className="muted small">{r.narration}</div>}</td>
              <td>{book.voucherType(r.vtype_id)?.name || r.type}</td><td><button className="link" onClick={() => nav.go('voucher', { id: r.id })}>{vno(book, r)}</button></td><td>{r.ref_no}</td>
              <td className="num">{r.amount > 0 ? money(r.amount) : ''}</td><td className="num">{r.amount < 0 ? money(-r.amount) : ''}</td>
              <td className="bankdate"><DateInput value={r.bankDate} onChange={(d) => set(r, d)} label={`Bank date for ${vno(book, r)}`} />{r.bankDate && <button className="icon-btn" title="Clear the bank date" onClick={() => set(r, '')}>×</button>}</td>
            </tr>))}
          </tbody>
        </table>
        {!rows.length && <Empty>Every entry up to {toBSLong(period.to)} is in the bank.</Empty>}
        <p className="muted small">Type the date each entry shows on the bank statement. Entries without one are what makes the bank's balance differ from the books'. A PDC deposited shows here until the bank clears it.</p>
        {err && <div className="error">{err}</div>}
      </>}
    </div>
  );
}

// ---------------- VAT Return ----------------
export function VatReturn() {
  const { book, version, period } = useApp();
  const v = useMemo(() => book.vatReturn(period.from, period.to), [book, version, period]);
  const row = (label, amt, strong) => <tr className={strong ? 'total' : ''}><td>{label}</td><td className="num">{money(amt)}</td></tr>;
  return (
    <div className="screen">
      <div className="screen-head"><h1>VAT Return</h1><PeriodLine /></div>
      <p className="muted small">Figures for the IRD VAT return (filed by the 25th of the next month). Set the period to the month. Taxable and exempt amounts come from the Sales and Purchase Books; VAT from the VAT ledger.</p>
      <div className="t-form">
        <div className="side"><table className="grid"><thead><tr><th>Sales (output)</th><th className="num">Amount</th></tr></thead><tbody>
          {row('Taxable sales (less returns)', v.salesTaxable)}{row('Exempt sales', v.salesExempt)}{row('Output VAT', v.outVat, true)}
        </tbody></table></div>
        <div className="side"><table className="grid"><thead><tr><th>Purchases (input)</th><th className="num">Amount</th></tr></thead><tbody>
          {row('Taxable purchases in Nepal (less returns)', v.purchaseTaxable)}{row('VAT on them', v.purchaseVat)}
          {row('Taxable imports', v.importTaxable)}{row('VAT on imports', v.importVat)}
          {row('Exempt purchases and imports', v.purchaseExempt + v.importExempt)}
          {row('Other input VAT (customs, expenses)', v.otherInVat)}{row('Input VAT', v.inVat, true)}
        </tbody></table></div>
      </div>
      <Figures items={[
        { label: 'Output VAT − input VAT', value: v.net },
        { label: 'Credit brought forward', value: v.creditBroughtForward },
        { label: v.payable ? 'VAT to pay' : 'Credit carried forward', value: v.payable || v.creditCarried },
      ]} />
    </div>
  );
}

// ---------------- TDS Register ----------------
export function TdsRegister() {
  const { book, version, period, nav } = useApp();
  const t = useMemo(() => book.tdsRegister(period.from, period.to), [book, version, period]);
  const heads = useMemo(() => book.ledgers().filter((l) => l.tds_rate > 0), [book, version]);
  return (
    <div className="screen">
      <div className="screen-head"><h1>TDS Register</h1><PeriodLine /></div>
      <Figures items={[{ label: 'TDS deducted', value: t.total }, { label: 'TDS deposited', value: t.paid }, { label: 'TDS Payable now', value: -(t.due || 0) }]} />
      {t.rows.length ? <table className="grid">
        <thead><tr><th>Date</th><th>Vch no.</th><th>Paid to</th><th>PAN</th><th>For (head)</th><th>Nature</th><th className="num">Amount</th><th className="num">TDS</th></tr></thead>
        <tbody>{t.rows.map((r) => <tr key={r.id}><td>{toBS(r.date)}</td><td><button className="link" onClick={() => nav.go('voucher', { id: r.id })}>{vno(book, r)}</button></td><td>{r.party}</td><td>{r.pan}</td><td>{r.head}</td><td>{r.nature}</td><td className="num">{money(r.base)}</td><td className="num">{r.tds < 0 ? `(paid) ${money(-r.tds)}` : money(r.tds)}</td></tr>)}</tbody>
      </table> : <Empty>No TDS in this period. On a journal, a head with a TDS rate shows a "Deduct TDS" button.</Empty>}
      <p className="muted small">Heads with TDS: {heads.length ? heads.map((l) => `${l.name} ${l.tds_rate}%${l.tds_nature ? ` (${l.tds_nature})` : ''}`).join(' · ') : 'none yet — set the rate on the ledger (Alter ledger → TDS).'} Deposit TDS to the tax office by the 25th of the next month with a payment voucher Dr TDS Payable.</p>
    </div>
  );
}

// ---------------- Cost Centres ----------------
export function CostCentres() {
  const { book, version, period, showToast } = useApp();
  const list = useMemo(() => book.costCentres(), [book, version]);
  const rep = useMemo(() => book.costCentreReport(period.from, period.to), [book, version, period]);
  const [f, setF] = useState({ name: '', parent_id: '' });
  const [err, setErr] = useState('');
  const can = book.can('ledger.create');
  const save = () => { try { book.saveCostCentre({ ...f, parent_id: f.parent_id ? Number(f.parent_id) : null }); showToast(`Cost centre ${f.name} saved`); setF({ name: '', parent_id: '' }); setErr(''); } catch (e) { setErr(e.message); } };
  const del = (c) => { try { book.deleteCostCentre(c.id); showToast(`${c.name} deleted`); } catch (e) { setErr(e.message); } };
  return (
    <div className="screen">
      <div className="screen-head"><h1>Cost Centres</h1><PeriodLine /></div>
      <div className="split">
        <div>
          <table className="grid"><thead><tr><th>Cost centre</th><th className="num">Income</th><th className="num">Expense</th><th className="num">Net</th></tr></thead>
            <tbody>{rep.map((r) => <tr key={r.id} title={r.ledgers.map((l) => `${l.name} ${money(l.amount)}`).join(' · ')}><td>{r.name}</td><td className="num">{money(r.income)}</td><td className="num">{money(r.expense)}</td><td className={`num ${r.net < 0 ? 'neg' : ''}`}>{r.net < 0 ? '−' : ''}{money(Math.abs(r.net))}</td></tr>)}</tbody></table>
          {!rep.length && <Empty>No income or expense in this period.</Empty>}
          <p className="muted small">Pick a cost centre for income and expense lines on a voucher (below the lines). "Not allocated" is what has none.</p>
        </div>
        <div className="card form">
          <h3>{list.length} cost centre{list.length === 1 ? '' : 's'}</h3>
          <ul className="plain">{list.map((c) => <li key={c.id}>{c.name}{c.parent_id ? <span className="muted small"> · under {list.find((x) => x.id === c.parent_id)?.name}</span> : ''}{can && <button className="link small" onClick={() => del(c)}> delete</button>}</li>)}</ul>
          {can && <>
            <label>New cost centre<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. EMCO, Damak branch, Salesman Ram" /></label>
            <label>Under<select value={f.parent_id} onChange={(e) => setF({ ...f, parent_id: e.target.value })}><option value="">(primary)</option>{list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <div className="actions"><button className="primary" onClick={save}>Save</button></div>
          </>}
          {err && <div className="error">{err}</div>}
        </div>
      </div>
    </div>
  );
}

// ---------------- Interest on overdue bills ----------------
export function InterestCalc() {
  const { book, version, period, showToast, confirm } = useApp();
  const [rate, setRate] = useState('');
  const [asOf, setAsOf] = useState(period.to);
  const rows = useMemo(() => book.interestOn(asOf, { rate: rate === '' ? null : Number(rate) }), [book, version, asOf, rate]);
  const total = rows.reduce((s, r) => s + r.interest, 0);
  const post = async () => {
    if (!(await confirm(`Post interest of ${money(total)} on ${new Set(rows.map((r) => r.ledgerId)).size} customer(s) as journals dated ${toBS(asOf)}?`, 'Post interest'))) return;
    try { const ids = book.postInterest(rows, asOf); showToast(`${ids.length} interest journal${ids.length === 1 ? '' : 's'} posted`); } catch (e) { showToast(e.message, 'warn'); }
  };
  return (
    <div className="screen">
      <div className="screen-head"><h1>Interest on overdue bills</h1></div>
      <div className="toolbar">
        <label>Up to (BS)<DateInput value={asOf} onChange={setAsOf} label="Interest up to" /></label>
        <label>Rate % a year<input className="num" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="each customer's own" /></label>
      </div>
      {rows.length ? <table className="grid">
        <thead><tr><th>Customer</th><th>Bill</th><th>Due (BS)</th><th className="num">Days late</th><th className="num">Pending</th><th className="num">Rate</th><th className="num">Interest</th></tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}><td>{r.party}</td><td>{r.bill}</td><td>{toBS(r.due)}</td><td className="num">{r.days}</td><td className="num">{money(r.pending)}</td><td className="num">{r.pct}%</td><td className="num">{money(r.interest)}</td></tr>)}</tbody>
        <tfoot><tr className="total"><td colSpan={6}>Total</td><td className="num">{money(total)}</td></tr></tfoot>
      </table> : <Empty>No interest due. Set an interest rate on a customer (Alter ledger → Interest), or type a rate above. Only bill-by-bill customers with bills past due count.</Empty>}
      {rows.length > 0 && book.can('voucher.create') && <div className="actions"><button className="primary" onClick={post}>Post as journals (Dr customer, Cr Interest Received)</button></div>}
      <p className="muted small">Simple interest: pending × rate × days late ÷ 365, from each bill's due date (bill date + credit days).</p>
    </div>
  );
}
