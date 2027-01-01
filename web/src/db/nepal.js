// Reports the owner's phone has that the books didn't: a group's summary and its vouchers, FSN analysis,
// the four IRD registers (Fatbari), the Annex 13 party schedule, and a balance confirmation letter.
import { ledgerRows, fyStartOf, vatRegister, stockSummary } from './reports.js';

/** one group in full, Tally's Group Summary: its sub-groups and its own ledgers, opening / Dr / Cr / closing for the period */
export function groupSummary(book, groupId, from, to) {
  const rows = ledgerRows(book, from, to, fyStartOf(book, from));
  const groups = [...book.groups().values()];
  const kids = (pid) => groups.filter((g) => (g.parent_id ?? null) === (pid ?? null));
  const under = (gid) => new Set(book.groupSubtree(gid));
  const add = (list) => list.reduce((s, r) => ({ opening: s.opening + r.opening, dr: s.dr + r.dr, cr: s.cr + r.cr, closing: s.closing + r.closing }), { opening: 0, dr: 0, cr: 0, closing: 0 });
  const lines = [];
  for (const g of kids(groupId || null)) {
    const set = under(g.id);
    const t = add(rows.filter((r) => set.has(r.group_id)));
    if (t.opening || t.dr || t.cr || t.closing) lines.push({ kind: 'group', id: g.id, name: g.name, ...t });
  }
  if (groupId) for (const r of rows.filter((x) => x.group_id === groupId)) if (r.opening || r.dr || r.cr || r.closing) lines.push({ kind: 'ledger', id: r.id, name: r.name, opening: r.opening, dr: r.dr, cr: r.cr, closing: r.closing });
  return { group: groupId ? book.group(groupId) : null, from, to, lines, totals: add(lines) };
}

/** every voucher that touched a ledger under the group, with the amount that went to the group */
export function groupVouchers(book, groupId, from, to) {
  const ids = book.groupSubtree(groupId);
  const q = ids.map(() => '?').join(',');
  const lines = book.all(
    `SELECT v.id AS voucher_id, v.date, v.type, v.vtype_id, v.number, v.fy, v.narration, SUM(e.amount) AS amount,
       GROUP_CONCAT(DISTINCT l.name) AS ledgers
     FROM entries e JOIN vouchers v ON v.id = e.voucher_id JOIN ledgers l ON l.id = e.ledger_id
     WHERE v.cancelled = 0 AND v.date BETWEEN ? AND ? AND l.group_id IN (${q})
     GROUP BY v.id ORDER BY v.date, v.id`, [from, to, ...ids]);
  const out = lines.map((l) => ({ ...l, no: book.voucherNo(l), typeLabel: book.vtypeOf(l).name }));
  return { group: book.group(groupId), from, to, lines: out,
    dr: out.reduce((s, l) => s + Math.max(0, l.amount), 0), cr: out.reduce((s, l) => s + Math.max(0, -l.amount), 0) };
}

/**
 * FSN: Fast, Slow and Non-moving parts over a period. The parts that sold are ranked by what went out (value);
 * the ones that make up the first 70% of it are Fast, the rest Slow. Parts that did not go out at all but are
 * in stock are Non-moving.
 */
export function fsnAnalysis(book, from, to, fastShare = 0.7) {
  const s = stockSummary(book, from, to);
  const items = s.groups.flatMap((g) => g.items);
  const moved = items.filter((r) => r.outQ > 0).sort((a, b) => b.outV - a.outV);
  const total = moved.reduce((t, r) => t + r.outV, 0);
  let run = 0;
  const out = [];
  for (const r of moved) { const cls = total && run < total * fastShare ? 'F' : 'S'; run += r.outV; out.push({ ...r, cls }); }
  for (const r of items.filter((x) => !(x.outQ > 0) && x.closing.qty > 0)) out.push({ ...r, cls: 'N' });
  const count = (k) => out.filter((r) => r.cls === k).length, value = (k) => out.filter((r) => r.cls === k).reduce((t, r) => t + r.closing.value, 0);
  return { from, to, rows: out, summary: ['F', 'S', 'N'].map((k) => ({ cls: k, count: count(k), stock: value(k) })) };
}

/** the four IRD registers, each on its own: sales, sales return, purchase, purchase return (amounts positive) */
export const FATBARI = [['sales', 'Sales Register', 'बिक्री खाता'], ['sales_return', 'Sales Return Register', 'बिक्री फिर्ता खाता'],
  ['purchase', 'Purchase Register', 'खरिद खाता'], ['purchase_return', 'Purchase Return Register', 'खरिद फिर्ता खाता']];
export function fatbari(book, kind, from, to) {
  const reg = vatRegister(book, kind.startsWith('sales') ? 'sales' : 'purchase', from, to);
  const ret = kind.endsWith('_return');
  const bills = reg.bills.filter((b) => b.ret === ret).map((b) => ({ ...b, total: Math.abs(b.total), taxable: Math.abs(b.taxable), vat: Math.abs(b.vat), nonTaxable: Math.abs(b.nonTaxable) }));
  const sum = (k) => bills.reduce((s, b) => s + b[k], 0);
  return { kind, from, to, bills, totals: { count: bills.length, total: sum('total'), taxable: sum('taxable'), nonTaxable: sum('nonTaxable'), vat: sum('vat') } };
}

/**
 * Annex 13 (अनुसूची १३): the parties you bought from or sold to above a limit in the year, with their PAN,
 * taxable and non-taxable amounts, returns taken off. The limit is the rule's (Rs 1 lakh by default; check the
 * year's figure with your auditor).
 */
export function annex13(book, from, to, min = 10000000) {
  const by = new Map();
  for (const [type, side] of [['sales', 's'], ['purchase', 'p']]) {
    for (const b of vatRegister(book, type, from, to).bills) {
      const k = (b.pan || '') + '|' + b.party;
      const x = by.get(k) || { party: b.party, pan: b.pan, sTaxable: 0, sNon: 0, sVat: 0, pTaxable: 0, pNon: 0, pVat: 0 };
      x[side + 'Taxable'] += b.taxable; x[side + 'Non'] += b.nonTaxable; x[side + 'Vat'] += b.vat;
      by.set(k, x);
    }
  }
  const rows = [...by.values()].map((x) => ({ ...x, sales: x.sTaxable + x.sNon, purchase: x.pTaxable + x.pNon }))
    .filter((x) => x.party && (x.sales >= min || x.purchase >= min)).sort((a, b) => Math.max(b.sales, b.purchase) - Math.max(a.sales, a.purchase));
  return { from, to, min, rows, noPan: rows.filter((r) => !r.pan).length };
}

/** a balance confirmation letter for one party, as of a date */
export function confirmationLetter(book, ledgerId, asOf, fmtMoney, fmtDate) {
  const l = book.ledger(ledgerId);
  const bal = book.balanceOf(ledgerId, asOf);
  const co = book.company();
  const side = bal < 0 ? 'Cr (payable by us to you)' : 'Dr (receivable by us from you)';
  return {
    party: l, balance: bal,
    text: `${co.name}${co.address ? '\n' + co.address : ''}${co.pan ? '\nPAN ' + co.pan : ''}\n\nDate: ${fmtDate(asOf)}\n\nTo,\n${l.name}${l.address ? '\n' + l.address : ''}${l.pan ? '\nPAN ' + l.pan : ''}\n\n` +
      `Subject: Confirmation of balance\n\nAs per our books of account, your account shows a balance of NPR ${fmtMoney(Math.abs(bal))} ${side} as on ${fmtDate(asOf)}.\n\n` +
      `Please confirm this balance by signing and returning a copy of this letter. If it does not agree with your books, please send us your statement of account so that we can reconcile it.\n\n` +
      `Yours faithfully,\n\n\nFor ${co.name}\n\n\n--------------------------------\nConfirmed / Not confirmed (please attach your statement)\n\nFor ${l.name}\n\nSignature & stamp: ____________________   Date: __________`,
  };
}
