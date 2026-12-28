// Currencies and rates of exchange. Books stay in NPR; a rate here only lets amounts for parties
// abroad show in their own currency too. The rate on or before a voucher's date is used.
import { useMemo, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { DateInput, Kbd, Empty } from '../components/ui.jsx';
import { useHotkeys, enterToNext } from '../components/keys.js';
import { CURRENCIES, currencyOfCountry, rateText, formatForeign } from '../lib/currencies.js';
import { toBS, toBSLong } from '../lib/nepdate.js';

export default function Currencies({ params }) {
  const { book, version, showToast, workDate, confirm } = useApp();
  const mayEdit = book.can('ledger.alter');
  // which currencies matter here: those of parties abroad, plus any that already have rates
  const used = useMemo(() => {
    const m = new Map();
    for (const l of book.ledgers()) {
      const code = currencyOfCountry(l.country);
      if (code) m.set(code, [...(m.get(code) || []), l.name]);
    }
    return m;
  }, [book, version]);
  const rates = useMemo(() => book.rates(), [book, version]);
  const codes = [...new Set([...used.keys(), ...rates.map((r) => r.code)])].sort((a, b) => (a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b)));
  const unknown = useMemo(() => [...new Set(book.ledgers().filter((l) => l.country !== 'Nepal' && !currencyOfCountry(l.country)).map((l) => l.country))], [book, version]);

  const [code, setCode] = useState(params.code || codes.find((c) => !book.rateOn(c, workDate)) || codes[0] || 'USD');
  const [date, setDate] = useState(workDate);
  const [rate, setRate] = useState('');
  const [err, setErr] = useState('');
  const save = () => {
    try {
      book.saveRate(code, date, rate);
      showToast(`1 ${code} = ${Number(rate)} NPR from ${toBS(date)}`);
      setRate(''); setErr('');
    } catch (e) { setErr(e.message); }
  };
  useHotkeys(mayEdit ? { 'Ctrl+s': save, 'Ctrl+a': save } : {});

  return (
    <div className="screen">
      <div className="screen-head"><h1>Currencies &amp; rates</h1></div>
      <p className="muted">Your books stay in Nepali rupees. For a party in another country (set on its ledger), Karobar Khata also shows amounts in that country’s currency, using the rate below on or before each date. INR starts at 1.60, Nepal Rastra Bank’s fixed rate; enter the others yourself, as often as you like.</p>
      <div className={mayEdit ? 'split' : ''}>
        <div>
          {codes.length === 0 ? <Empty>No party abroad yet. Set a country on a party ledger to see its currency here.</Empty> : (
            <table className="grid">
              <thead><tr><th>Currency</th><th>Used by</th><th className="num">Rate today</th><th className="num">1,000 NPR is</th></tr></thead>
              <tbody>
                {codes.map((c) => {
                  const r = book.rateOn(c, workDate);
                  const names = used.get(c) || [];
                  return (
                    <tr key={c} className={c === code ? 'row-hi' : ''} onClick={() => setCode(c)}>
                      <td><b>{c}</b> <span className="muted small">{CURRENCIES[c].name}</span></td>
                      <td className="muted small ellipsis">{names.length ? `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}` : '—'}</td>
                      <td className="num">{r ? <>1 {c} = <b>{rateText(r)}</b> NPR</> : <span className="badge warn">no rate</span>}</td>
                      <td className="num muted">{r ? formatForeign(1000 / (r / 10000), c) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {unknown.length > 0 && <p className="muted small">No currency is listed for {unknown.join(', ')}; amounts for those parties show in NPR only.</p>}
          {rates.filter((r) => r.code === code).length > 0 && (
            <>
              <h3 style={{ marginTop: 20 }}>{code} rate history</h3>
              <table className="grid compact">
                <thead><tr><th>From (BS)</th><th className="num">NPR for 1 {code}</th><th /></tr></thead>
                <tbody>
                  {rates.filter((r) => r.code === code).map((r) => (
                    <tr key={r.id}>
                      <td>{toBSLong(r.date)}</td>
                      <td className="num">{rateText(r.rate)}</td>
                      <td>{mayEdit && <button className="link small danger-link" onClick={async () => {
                        if (await confirm(`Remove the ${code} rate from ${toBS(r.date)}?`, 'Remove')) { book.deleteRate(r.id); showToast('Rate removed'); }
                      }}>Remove</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
        {mayEdit && (
          <div className="card form side-form" data-nav onKeyDown={enterToNext}>
            <h3>Set a rate</h3>
            <label>Currency
              <select value={code} onChange={(e) => setCode(e.target.value)}>
                {Object.entries(CURRENCIES).map(([c, x]) => <option key={c} value={c}>{c} · {x.name}</option>)}
              </select>
            </label>
            <div className="row2">
              <label>From (BS)<DateInput value={date} onChange={setDate} /></label>
              <label>NPR for 1 {code}<input className="num" inputMode="decimal" value={rate} placeholder={code === 'INR' ? '1.60' : 'e.g. 136.25'} autoFocus onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} /></label>
            </div>
            <p className="muted small" style={{ margin: 0 }}>Used from this date until a newer rate is set. Setting the same date again replaces it.</p>
            {err && <div className="error">{err}</div>}
            <div className="actions"><button className="primary" onClick={save}>Save rate <Kbd>Ctrl+S</Kbd></button></div>
          </div>
        )}
      </div>
    </div>
  );
}
