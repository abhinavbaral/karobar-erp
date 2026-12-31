// Office and recurring expenses (the business screens) → the books, as payment vouchers.
// Each expense is one payment voucher: Dr the expense head (a ledger under Indirect Expenses, named as the category),
// Dr VAT when the bill had VAT, Cr Cash or the bank it was paid from. The voucher carries the expense's key
// (import_key "exp:<id>"), so a changed expense replaces its voucher and a deleted one cancels it. On a cloud company the
// books' payment vouchers go to the cloud too (booksMoney), so the expense reaches every device's books.
import { BookError } from '../db/errors.js';

export const expenseKey = (e) => 'exp:' + e.id;
const paisa = (x) => Math.round((+x || 0) * 100);

function ledgerUnder(book, name, groupName) {
  const have = book.ledgerByName(name);
  if (have) return have.id;
  const g = book.groupByName(groupName);
  if (!g) throw new BookError(`The group "${groupName}" is missing in the books.`);
  return book.saveLedger({ name, group_id: g.id });
}
function payFrom(book, s, e) {
  if (e.mode === 'Cash' || !e.mode) return book.systemLedger('Cash').id;
  const b = (s.bankAccounts || []).find((x) => x.id === e.bankId) || (s.bankAccounts || []).find((x) => x.isDefault) || (s.bankAccounts || [])[0];
  return ledgerUnder(book, b?.name || 'Bank', 'Bank Accounts');
}
const vouchersByKey = (book) => new Map(book.all("SELECT id, import_key, date, total, cancelled FROM vouchers WHERE import_key LIKE 'exp:%' AND cancelled = 0").map((v) => [v.import_key, v]));

/** the entries one expense posts (paisa, Dr +) */
function linesOf(book, s, e) {
  const amt = paisa(e.amount), vat = paisa(e.vat), from = payFrom(book, s, e);
  const head = ledgerUnder(book, String(e.category || 'Office expenses').trim(), 'Indirect Expenses');
  return [{ ledgerId: head, amount: amt }, ...(vat ? [{ ledgerId: book.systemLedger('VAT').id, amount: vat }] : []), { ledgerId: from, amount: -(amt + vat) }];
}
const sameLines = (book, vid, lines) => {
  const have = book.all('SELECT ledger_id, amount FROM entries WHERE voucher_id = ? ORDER BY ledger_id, amount', [vid]).map((r) => r.ledger_id + ':' + r.amount).join();
  return have === lines.map((l) => ({ ledger_id: l.ledgerId, amount: l.amount })).sort((a, b) => a.ledger_id - b.ledger_id || a.amount - b.amount).map((r) => r.ledger_id + ':' + r.amount).join();
};

/** expenses that have no voucher in the books (or a different one) */
export function expensesNotInBooks(book, s) {
  if (!book) return [];
  const have = vouchersByKey(book);
  return (s.expenses || []).filter((e) => { const v = have.get(expenseKey(e)); return !v || v.date !== e.date || v.total !== paisa(e.amount) + paisa(e.vat); });
}

/**
 * Make the books match the expenses: post the missing ones, replace changed ones, cancel those deleted.
 * Returns { posted, replaced, cancelled, errors: [text] }.
 */
export function postExpenses(book, s) {
  const out = { posted: 0, replaced: 0, cancelled: 0, errors: [] };
  if (!book) return out;
  const have = vouchersByKey(book), keys = new Set();
  for (const e of s.expenses || []) {
    const key = expenseKey(e); keys.add(key);
    try {
      if (!(paisa(e.amount) > 0) || !e.date) continue;
      const lines = linesOf(book, s, e), old = have.get(key);
      if (old && old.date === e.date && sameLines(book, old.id, lines)) continue;
      if (old) { book.cancelVoucher(old.id); book.run('UPDATE vouchers SET import_key = ? WHERE id = ?', [key + ':was:' + old.id, old.id]); }
      const id = book.insertRawVoucher({ type: 'payment', date: e.date, partyId: lines[lines.length - 1].ledgerId,
        narration: `${e.no} · ${e.category}${e.paidTo ? ' — ' + e.paidTo : ''}${e.ref ? ' · ' + e.ref : ''}${e.recurringId ? ' (recurring)' : ''}`, refNo: e.no, entries: lines });
      book.run('UPDATE vouchers SET import_key = ? WHERE id = ?', [key, id]);
      if (old) out.replaced++; else out.posted++;
    } catch (err) { out.errors.push(`${e.no}: ${err.message}`); }
  }
  for (const [key, v] of have) {
    if (keys.has(key)) continue;
    try { book.cancelVoucher(v.id); book.run('UPDATE vouchers SET import_key = ? WHERE id = ?', [key + ':was:' + v.id, v.id]); out.cancelled++; } catch (err) { out.errors.push(err.message); }
  }
  return out;
}
