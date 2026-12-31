// Printable documents as standalone HTML (A4): tax invoice, voucher, ledger statements.
// Every value from the books is escaped before it goes into the page.
import { money, amountInWords } from '../lib/money.js';
import { toBS, toBSLong, toBSDay } from '../lib/nepdate.js';
import { ledgerStatement } from '../db/reports.js';
import { qtyText } from '../db/inventory.js';
import { formatForeign, rateText } from '../lib/currencies.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const adLong = (iso) => new Date(`${iso}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const CSS = `
@page { size: A4; margin: 14mm 14mm 16mm; }
* { box-sizing: border-box; }
body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11pt; color: #111; margin: 0; }
.page { page-break-after: always; }
.page:last-child { page-break-after: auto; }
.head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 10px; }
.co { font-size: 16pt; font-weight: 700; }
.small { font-size: 9pt; color: #444; }
.title { text-align: center; font-size: 14pt; font-weight: 700; letter-spacing: .08em; margin: 6px 0 2px; }
.copy { text-align: center; font-size: 9pt; color: #444; margin-bottom: 10px; }
.meta { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; margin: 8px 0 12px; }
.meta div span { color: #555; display: inline-block; min-width: 92px; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #999; padding: 5px 7px; vertical-align: top; }
th { background: #eee; font-weight: 600; text-align: left; font-size: 10pt; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
tfoot td { font-weight: 700; }
.words { margin: 10px 0; padding: 7px 9px; border: 1px solid #999; }
.sign { display: flex; justify-content: space-between; margin-top: 48px; gap: 16px; }
.sign div { flex: 1; border-top: 1px solid #333; padding-top: 4px; text-align: center; font-size: 9.5pt; }
.foot { margin-top: 14px; font-size: 8.5pt; color: #555; text-align: center; }
.cancel { color: #b42318; border: 2px solid #b42318; display: inline-block; padding: 2px 10px; font-weight: 700; transform: rotate(-4deg); }
`;

function shell(title, pages) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${pages.join('')}</body></html>`;
}

function companyHead(c, right = '') {
  const lines = [c.address, c.postal_code && `Postal code ${c.postal_code}`, c.country].filter(Boolean).join(', ');
  return `<div class="head"><div><div class="co">${esc(c.name)}</div>
    <div class="small">${esc(lines)}</div>
    <div class="small">${c.pan ? `PAN / VAT No. <b>${esc(c.pan)}</b>` : ''}${c.phone ? ` · Phone ${esc(c.phone)}` : ''}${c.email ? ` · ${esc(c.email)}` : ''}</div></div>
    <div class="small" style="text-align:right">${right}</div></div>`;
}

const sym = (c) => c.currency_symbol || 'Rs.';

// ---------- the company's own print formats (Import of Data → Import format) ----------
/** what a format can show, for one voucher */
export function printData(book, v, copy = '') {
  const c = book.company(), party = v.party_id ? book.ledger(v.party_id) : null;
  const pe = v.entries.find((e) => e.role === 'party');
  const total = pe ? Math.abs(pe.amount) : v.entries.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
  const items = ((v.moves || []).length ? v.moves : (v.orderLines || [])).map((m) => ({ m, it: book.stockItem(m.item_id) }));
  const lines = items.length
    ? items.map(({ m, it }, i) => ({ sn: i + 1, particulars: it.name + (it.alias ? ` (${it.alias})` : ''), qty: qtyText(Math.abs(m.qty)), unit: book.unit(it.unit_id).symbol, rate: money(m.rate), amount: money(Math.abs(m.amount)), debit: '', credit: '' }))
    : [...v.entries].filter((e) => e.role !== 'party' || !['sales', 'purchase', 'credit_note', 'debit_note'].includes(v.type)).sort((a, b) => (b.amount > 0) - (a.amount > 0))
      .map((e, i) => ({ sn: i + 1, particulars: book.ledger(e.ledger_id).name, qty: '', unit: '', rate: '', amount: money(Math.abs(e.amount)), debit: e.amount > 0 ? money(e.amount) : '', credit: e.amount < 0 ? money(-e.amount) : '' }));
  return {
    company: { name: c.name, address: [c.address, c.country].filter(Boolean).join(', '), pan: c.pan, phone: c.phone, email: c.email },
    title: book.vtypeOf(v).name, number: book.voucherNo(v), date: toBSDay(v.date), date_ad: adLong(v.date), ref: v.ref_no,
    party: { name: party?.name || (v.type === 'sales' ? 'Cash' : ''), address: party?.address || '', pan: party?.pan || '', phone: party?.phone || '' },
    taxable: money(v.vat ? v.taxable : 0), vat: money(v.vat), total: money(total), total_words: amountInWords(total), narration: v.narration, copy, lines,
    cancelled: v.cancelled ? 'CANCELLED' : '',
  };
}
const pick = (o, path) => path.split('.').reduce((x, k) => (x == null ? x : x[k]), o);
/** {{field}} (escaped), {{{field}}} (as is), {{#lines}} … {{/lines}} once per row; {{letterhead}} is the picture */
export function fillTemplate(tpl, data, letterhead = '') {
  const one = (t, ctx) => t
    .replace(/\{\{\{\s*([\w.]+)\s*\}\}\}/g, (_, k) => String(pick(ctx, k) ?? pick(data, k) ?? ''))
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => (k === 'letterhead' ? (letterhead ? `<img src="${esc(letterhead)}" style="max-width:100%">` : '') : esc(pick(ctx, k) ?? pick(data, k) ?? '')));
  return one(tpl.replace(/\{\{#lines\}\}([\s\S]*?)\{\{\/lines\}\}/g, (_, row) => data.lines.map((l) => one(row, l)).join('')), data);
}
function customPage(book, v, copy) {
  const fmt = book.printFormat?.(v.type);
  if (!fmt?.template) return null;
  const body = fillTemplate(fmt.template.replace(/<script[\s\S]*?<\/script>/gi, ""), printData(book, v, copy), fmt.letterhead);
  // a full HTML page: its own body; a fragment: our A4 page around it
  const m = body.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const style = (body.match(/<style[^>]*>[\s\S]*?<\/style>/gi) || []).join('');
  return `<div class="page">${style}${m ? m[1] : body}</div>`;
}
const letterheadOf = (book, v) => { const f = book.printFormat?.(v.type); return f?.letterhead && !f.template ? `<img src="${esc(f.letterhead)}" style="max-width:100%;max-height:40mm;display:block;margin:0 auto 8px">` : ''; };

/**
 * Tax invoice for a sales voucher, in the layout Nepal's VAT rules ask for:
 * seller and buyer PAN, invoice number, date, taxable amount, VAT, total, amount in words.
 * copy: 'Original (for buyer)' | 'Copy of original' | 'Office copy'
 */
export function invoiceHtml(book, id, copies = ['Original (for buyer)']) {
  const c = book.company();
  const v = book.voucher(id);
  if (book.printFormat?.(v.type)?.template) return shell(`${book.vtypeOf(v).name} ${book.voucherNo(v)}`, copies.map((cp) => customPage(book, v, cp)));
  const lh = letterheadOf(book, v);
  const party = v.party_id ? book.ledger(v.party_id) : null;
  const partyWord = v.type === 'debit_note' ? 'Supplier' : 'Buyer';
  const fx = v.party_id ? book.foreignOf(v.party_id, Math.abs(v.entries.find((e) => e.role === 'party')?.amount || 0), v.date) : null;
  const lines = v.entries.filter((e) => e.role === 'line');
  const partyEntry = v.entries.find((e) => e.role === 'party');
  const grand = partyEntry ? Math.abs(partyEntry.amount) : v.taxable + v.vat;
  const others = v.entries.filter((e) => !['line', 'items', 'party', 'vat'].includes(e.role));
  // an item invoice lists the items (qty × rate); its first line is where their total went
  const items = v.moves.map((m) => ({ m, it: book.stockItem(m.item_id) }));
  const hasItems = items.length > 0;
  // older item invoices kept the items' total as the first 'line'; newer ones mark it 'items'
  const chargeLines = hasItems && !v.entries.some((e) => e.role === 'items') ? lines.slice(1) : lines;
  const exemptAmt = Math.max(0, grand - (v.vat ? v.taxable : 0) - v.vat);
  // a discount line (on the party's side) prints as (−)
  const lessMark = (e) => (partyEntry && Math.sign(e.amount) === Math.sign(partyEntry.amount) ? '(−) ' : '');
  const cols = hasItems ? 5 : 3;
  const pad = (n) => '<td></td>'.repeat(n);
  const bodyRows = hasItems
    ? [
      ...items.map(({ m, it }, i) => `<tr><td>${i + 1}</td><td>${esc(it.name)}${it.alias ? ` <span class="small">(${esc(it.alias)})</span>` : ''}${v.vat && book.itemVatRate(it) === 0 ? ' <span class="small">(exempt)</span>' : ''}</td><td class="num">${esc(qtyText(Math.abs(m.qty)))} ${esc(book.unit(it.unit_id).symbol)}</td><td class="num">${money(m.rate)}</td><td class="num">${money(m.amount)}</td></tr>`),
      ...chargeLines.map((e) => `<tr><td></td><td>${esc(book.ledger(e.ledger_id).name)}</td><td></td><td></td><td class="num">${lessMark(e)}${money(Math.abs(e.amount))}</td></tr>`),
    ].join('')
    : chargeLines.map((e, i) => `<tr><td>${i + 1}</td><td>${esc(book.ledger(e.ledger_id).name)}${i === 0 && v.narration ? `<div class="small">${esc(v.narration)}</div>` : ''}</td><td class="num">${lessMark(e)}${money(Math.abs(e.amount))}</td></tr>`).join('');
  const foot = (label, value) => `<tr>${pad(cols - 2)}<td class="num">${label}</td><td class="num">${value}</td></tr>`;
  const page = (copy) => `<div class="page">
    ${lh || companyHead(c, v.cancelled ? '<span class="cancel">CANCELLED</span>' : '')}
    <div class="title">${v.type === 'credit_note' ? 'CREDIT NOTE' : v.type === 'debit_note' ? 'DEBIT NOTE' : c.vat_registered ? 'TAX INVOICE' : 'INVOICE'}</div>
    <div class="copy">${esc(copy)}</div>
    <div class="meta">
      <div><span>${v.type === 'sales' ? 'Invoice No.' : 'Note No.'}</span> <b>${esc(book.voucherNo(v))}</b></div>
      <div><span>Date (BS)</span> <b>${esc(toBSDay(v.date))}</b></div>
      <div><span>${partyWord}</span> <b>${esc(party?.name || 'Cash')}</b></div>
      <div><span>Date (AD)</span> ${esc(adLong(v.date))}</div>
      <div><span>${partyWord} address</span> ${esc([party?.address, party && party.country !== 'Nepal' ? party.country : ''].filter(Boolean).join(', '))}</div>
      <div><span>${party && party.country !== 'Nepal' ? `${partyWord} tax ID` : `${partyWord} PAN`}</span> ${esc(party?.pan || '')}</div>
      ${v.ref_no ? `<div><span>${v.type === 'sales' ? 'Reference' : 'Against bill no.'}</span> ${esc(v.ref_no)}</div>` : ''}
      <div><span>Fiscal year</span> ${esc(v.fy)}</div>
    </div>
    <table>
      <thead><tr><th style="width:36px">S.N.</th><th>Particulars</th>${hasItems ? '<th class="num" style="width:90px">Qty</th><th class="num" style="width:110px">Rate</th>' : ''}<th class="num" style="width:150px">Amount (${esc(sym(c))})</th></tr></thead>
      <tbody>
        ${bodyRows}
        ${others.map((e) => `<tr><td></td><td>${esc(book.ledger(e.ledger_id).name)}</td>${hasItems ? '<td></td><td></td>' : ''}<td class="num">${partyEntry && Math.sign(e.amount) === Math.sign(partyEntry.amount) ? '(−) ' : ''}${money(Math.abs(e.amount))}</td></tr>`).join('')}
      </tbody>
      <tfoot>
        ${foot('Taxable amount', money(v.vat ? v.taxable : 0))}
        ${v.vat ? foot(Math.round((v.taxable * c.vat_rate) / 100) === v.vat ? `VAT ${esc(c.vat_rate)}%` : 'VAT', money(v.vat)) : ''}
        ${exemptAmt ? foot('Non-taxable (exempt) amount', money(exemptAmt)) : ''}
        ${foot('Grand total', `${esc(sym(c))} ${money(grand)}`)}
      </tfoot>
    </table>
    ${hasItems && v.narration ? `<div class="small" style="margin-top:6px">${esc(v.narration)}</div>` : ''}
    <div class="words"><b>In words:</b> ${esc(amountInWords(grand))}</div>
    ${fx && fx.rate ? `<div class="small" style="margin-top:4px">Equivalent: <b>${esc(formatForeign(fx.units, fx.code))}</b> at 1 ${esc(fx.code)} = ${esc(rateText(fx.rate))} NPR (for reference; this invoice is in NPR).</div>` : ''}
    <div class="sign"><div>Received by</div><div>Prepared by</div><div>For ${esc(c.name)}<br>Authorised signature</div></div>
    <div class="foot">Printed ${esc(toBSLong(isoToday()))} · Karobar Khata</div>
  </div>`;
  return shell(`${v.type === 'sales' ? 'Invoice' : book.vtypeOf(v).name} ${book.voucherNo(v)}`, copies.map(page));
}

/** Any voucher (payment, receipt, contra, journal, purchase) as a voucher slip */
export function voucherHtml(book, id) {
  const c = book.company();
  const v = book.voucher(id);
  const label = book.vtypeOf(v).name;
  if (book.printFormat?.(v.type)?.template) return shell(`${label} ${book.voucherNo(v)}`, [customPage(book, v, '')]);
  if (v.moves.length && !v.entries.length) return stockJournalHtml(book, v, label);
  const lh = letterheadOf(book, v);
  // debits first, then credits ("To …"), the usual voucher order
  const rows = [...v.entries].sort((a, b) => (b.amount > 0) - (a.amount > 0))
    .map((e) => ({ name: book.ledger(e.ledger_id).name, dr: e.amount > 0 ? e.amount : 0, cr: e.amount < 0 ? -e.amount : 0 }));
  const dr = rows.reduce((s, r) => s + r.dr, 0);
  return shell(`${label} ${book.voucherNo(v)}`, [`<div class="page">
    ${lh || companyHead(c, v.cancelled ? '<span class="cancel">CANCELLED</span>' : '')}
    <div class="title">${esc(label.toUpperCase())} VOUCHER</div>
    <div class="meta">
      <div><span>Voucher No.</span> <b>${esc(book.voucherNo(v))}</b></div>
      <div><span>Date (BS)</span> <b>${esc(toBSDay(v.date))}</b> <span class="small">(${esc(adLong(v.date))})</span></div>
      ${v.ref_no ? `<div><span>Reference</span> ${esc(v.ref_no)}</div>` : ''}
    </div>
    <table>
      <thead><tr><th>Particulars</th><th class="num" style="width:140px">Debit</th><th class="num" style="width:140px">Credit</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${r.dr ? '' : '&nbsp;&nbsp;&nbsp;&nbsp;To '}${esc(r.name)}</td><td class="num">${r.dr ? money(r.dr) : ''}</td><td class="num">${r.cr ? money(r.cr) : ''}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Total</td><td class="num">${money(dr)}</td><td class="num">${money(dr)}</td></tr></tfoot>
    </table>
    <div class="words"><b>In words:</b> ${esc(amountInWords(dr))}</div>
    ${v.narration ? `<div><b>Narration:</b> ${esc(v.narration)}</div>` : ''}
    <div class="sign"><div>Prepared by</div><div>Checked by</div><div>Approved by</div><div>${v.type === 'payment' ? 'Received by' : v.type === 'receipt' ? 'Paid by' : 'Signature'}</div></div>
  </div>`]);
}

/** Ledger statements for several ledgers, one page each (Tally's Multi Account Printing) */
export function ledgerStatementsHtml(book, ledgerIds, from, to) {
  const c = book.company();
  const pages = ledgerIds.map((id) => {
    const st = ledgerStatement(book, id, from, to);
    const bal = (p) => (p ? `${money(p)} ${p > 0 ? 'Dr' : 'Cr'}` : '0.00');
    return `<div class="page">
      ${companyHead(c, `Ledger statement<br>${esc(toBSLong(from))} to ${esc(toBSLong(to))}`)}
      <div class="title" style="text-align:left;letter-spacing:0">${esc(st.ledger.name)}</div>
      <div class="small" style="margin-bottom:8px">${esc(st.group.name)}${st.ledger.address ? ` · ${esc(st.ledger.address)}` : ''}${st.ledger.pan ? ` · PAN ${esc(st.ledger.pan)}` : ''}</div>
      <table>
        <thead><tr><th style="width:92px;white-space:nowrap">Date (BS)</th><th>Particulars</th><th style="width:90px">Voucher</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
        <tbody>
          <tr><td></td><td><i>Opening balance</i></td><td></td><td></td><td></td><td class="num">${bal(st.opening)}</td></tr>
          ${st.lines.map((l) => `<tr><td style="white-space:nowrap">${esc(toBS(l.date))}</td><td>${esc(l.particulars)}${l.narration ? `<div class="small">${esc(l.narration)}</div>` : ''}</td><td>${esc(l.no)}</td><td class="num">${l.amount > 0 ? money(l.amount) : ''}</td><td class="num">${l.amount < 0 ? money(l.amount) : ''}</td><td class="num">${bal(l.balance)}</td></tr>`).join('')}
        </tbody>
        <tfoot><tr><td colspan="3">Closing balance</td><td class="num">${money(st.dr)}</td><td class="num">${money(st.cr)}</td><td class="num">${bal(st.closing)}</td></tr></tfoot>
      </table>
    </div>`;
  });
  return shell('Ledger statements', pages.length ? pages : ['<p>No ledgers chosen.</p>']);
}

function isoToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A stock journal: items out and in, with godowns, quantities and values */
function stockJournalHtml(book, v, label) {
  const c = book.company();
  const row = (m) => {
    const it = book.stockItem(m.item_id);
    return `<tr><td>${esc(it.name)}${it.alias ? ` <span class="small">(${esc(it.alias)})</span>` : ''}</td><td>${esc(book.godown(m.godown_id).name)}</td><td class="num">${esc(qtyText(Math.abs(m.qty)))} ${esc(book.unit(it.unit_id).symbol)}</td><td class="num">${m.amount ? money(m.amount) : ''}</td></tr>`;
  };
  const part = (title, ms) => (ms.length ? `<h3 style="margin:12px 0 4px;font-size:11pt">${title}</h3><table><thead><tr><th>Item</th><th style="width:150px">Godown</th><th class="num" style="width:110px">Quantity</th><th class="num" style="width:130px">Value</th></tr></thead><tbody>${ms.map(row).join('')}</tbody></table>` : '');
  return shell(`${label} ${book.voucherNo(v)}`, [`<div class="page">
    ${companyHead(c, v.cancelled ? '<span class="cancel">CANCELLED</span>' : '')}
    <div class="title">${esc(label.toUpperCase())}</div>
    <div class="meta">
      <div><span>Voucher No.</span> <b>${esc(book.voucherNo(v))}</b></div>
      <div><span>Date (BS)</span> <b>${esc(toBSDay(v.date))}</b> <span class="small">(${esc(adLong(v.date))})</span></div>
    </div>
    ${part('Out (consumed / moved from)', v.moves.filter((m) => m.qty < 0))}
    ${part('In (produced / moved to)', v.moves.filter((m) => m.qty > 0))}
    ${v.narration ? `<div style="margin-top:10px"><b>Narration:</b> ${esc(v.narration)}</div>` : ''}
    <div class="sign"><div>Prepared by</div><div>Checked by</div><div>Store in-charge</div></div>
  </div>`]);
}
