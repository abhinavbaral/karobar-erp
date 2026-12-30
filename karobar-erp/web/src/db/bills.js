// Bill-wise details, as in Tally: a party ledger set to "maintain balances bill-by-bill" keeps each
// bill apart. Every voucher entry on such a ledger is split into allocations:
//   new   (New Ref)    opens a bill: a sale to a customer, a purchase from a supplier
//   agst  (Agst Ref)   settles an open bill: a receipt, a payment, a credit/debit note
//   onacc (On Account) money not tied to any bill yet
// A bill's pending amount is the sum of its allocations. Amounts are signed paisa like entries (+ Dr).
// The ledger's opening balance is one bill of its own, "Opening balance", dated the first day of the books.
//
// When the user picks nothing, sensible defaults are made (so imports and quick entry need no extra work):
// an entry that adds to what is owed opens a new bill named after the voucher (or the supplier's bill no.);
// one that reduces it settles the bill named in "Against bill no." first, then the oldest bills, and
// puts any rest on account. Switching bill-by-bill on for a ledger with history replays every voucher
// this way, which gives exactly the oldest-first outstanding the books showed before.

import { BookError } from './errors.js';
import { addDays } from '../lib/nepdate.js';

export const OPENING_BILL = 'Opening balance';
export const KINDS = { new: 'New Ref', agst: 'Agst Ref', onacc: 'On Account', adv: 'Advance' };

const key = (s) => String(s || '').trim().toLowerCase();

export const BillMethods = {
  /** Sundry Debtors / Sundry Creditors (or a group under them) */
  isPartyLedger(id) {
    return this.ledgerIn(id, 'Sundry Debtors', 'Sundry Creditors');
  },
  isBillwise(id) {
    return !!this.ledger(id)?.billwise;
  },
  /** +1 if a debit adds to what is owed on this ledger (debtors), −1 if a credit does (creditors) */
  billSign(id) {
    const n = this.group(this.ledger(id).group_id).nature;
    return n === 'A' || n === 'E' ? 1 : -1;
  },

  /**
   * The bills of a ledger: [{ bill, date, due, original, pending }] with amounts in the ledger's own
   * direction (positive = still owed), oldest first, plus the on-account amount.
   * asOf: count vouchers up to this date; exceptVoucher: leave one voucher out (when altering it).
   */
  billsOf(ledgerId, { asOf = null, exceptVoucher = null, all = false } = {}) {
    const l = this.ledger(ledgerId);
    const sign = this.billSign(ledgerId);
    const books = this.company().books_from;
    const bills = new Map();
    const touch = (name, date, due) => {
      const k = key(name);
      if (!bills.has(k)) bills.set(k, { bill: name, date, due: due || date, original: 0, pending: 0 });
      return bills.get(k);
    };
    // the opening balance: its named bills (from Tally), and whatever is left as one "Opening balance" bill
    const named = this.all('SELECT * FROM opening_bills WHERE ledger_id = ? ORDER BY date, id', [ledgerId]);
    for (const ob of named) {
      const b = touch(ob.bill, ob.date, ob.due);
      b.original += ob.amount * sign;
      b.pending += ob.amount * sign;
    }
    const rest = l.opening - named.reduce((s, ob) => s + ob.amount, 0);
    if (rest) {
      const b = touch(OPENING_BILL, books, addDays(books, l.credit_days || 0));
      b.original += rest * sign;
      b.pending += rest * sign;
    }
    let onAccount = 0;
    const rows = this.all(
      `SELECT a.kind, a.bill, a.amount, a.due, v.date, v.id AS voucher_id FROM bill_allocs a JOIN vouchers v ON v.id = a.voucher_id
       WHERE a.ledger_id = ? AND v.cancelled = 0 ${asOf ? 'AND v.date <= ?' : ''} ${exceptVoucher ? 'AND v.id != ?' : ''}
       ORDER BY v.date, v.id, a.id`,
      [ledgerId, ...(asOf ? [asOf] : []), ...(exceptVoucher ? [exceptVoucher] : [])],
    );
    for (const r of rows) {
      const amt = r.amount * sign;
      if (r.kind === 'onacc') { onAccount += amt; continue; }
      const b = touch(r.bill, r.date, r.due);
      if (r.kind === 'new' || r.kind === 'adv') { // an advance is a bill on the other side: paid ahead, settled by a later sale
        b.original += amt;
        if (r.kind === 'adv') b.advance = true;
        if (!b.opened) { b.opened = true; b.date = r.date; b.due = r.due || r.date; } // a bill dates from its first New Ref
      }
      b.pending += amt;
    }
    const list = [...bills.values()].filter((b) => all || b.pending !== 0).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    list.forEach((b) => delete b.opened);
    return { bills: list, onAccount };
  },

  /** Open bills past their due date on a day: [{ bill, due, pending, days }] */
  overdueBills(ledgerId, asOf) {
    return this.billsOf(ledgerId, { asOf }).bills
      .filter((b) => b.pending > 0 && b.due < asOf)
      .map((b) => ({ ...b, days: Math.round((new Date(`${asOf}T00:00`) - new Date(`${b.due}T00:00`)) / 86400000) }));
  },

  /**
   * The allocations a voucher will get, without saving anything.
   * input: the voucher as typed (input.bills = { [ledgerId]: [{ kind, bill, amount, due }] } picked by the user,
   * amounts positive). Returns [{ ledgerId, name, increasing, total, allocs: [{ kind, bill, amount, due }] }].
   */
  planBills(input, entries, { voucherId = null, billName = null } = {}) {
    const byLedger = new Map();
    for (const e of entries) {
      if (!this.isBillwise(e.ledger_id)) continue;
      byLedger.set(e.ledger_id, (byLedger.get(e.ledger_id) || 0) + e.amount);
    }
    const out = [];
    for (const [ledgerId, net] of byLedger) {
      if (!net) continue;
      const l = this.ledger(ledgerId);
      const sign = this.billSign(ledgerId);
      const increasing = Math.sign(net) === sign;
      const total = Math.abs(net);
      const picked = input.bills?.[ledgerId];
      let allocs;
      if (picked && picked.length) {
        allocs = this.checkPicked(ledgerId, picked, total, increasing, { voucherId, date: input.date });
      } else if (increasing) {
        allocs = [{ kind: 'new', bill: this.freeBillName(ledgerId, billName || 'New bill', voucherId), amount: total, due: addDays(input.date, l.credit_days || 0) }];
      } else {
        allocs = this.settleDefault(ledgerId, total, { voucherId, date: input.date, prefer: input.refNo });
      }
      out.push({ ledgerId, name: l.name, increasing, total, allocs });
    }
    return out;
  },

  /** A bill name not already used on this ledger (supplier bill numbers can repeat across years) */
  freeBillName(ledgerId, name, voucherId) {
    const used = new Set(this.billsOf(ledgerId, { exceptVoucher: voucherId, all: true }).bills.map((b) => key(b.bill)));
    if (!used.has(key(name))) return name;
    for (let n = 2; ; n++) if (!used.has(key(`${name} (${n})`))) return `${name} (${n})`;
  },

  /** Settle `amount`: the bill named in prefer first, then oldest open bills, the rest on account */
  settleDefault(ledgerId, amount, { voucherId, date, prefer }) {
    const open = this.billsOf(ledgerId, { asOf: date, exceptVoucher: voucherId }).bills.filter((b) => b.pending > 0);
    const first = prefer ? open.find((b) => key(b.bill) === key(prefer)) : null;
    const order = first ? [first, ...open.filter((b) => b !== first)] : open;
    const allocs = [];
    let left = amount;
    for (const b of order) {
      if (!left) break;
      const take = Math.min(left, b.pending);
      allocs.push({ kind: 'agst', bill: b.bill, amount: take });
      left -= take;
    }
    if (left) allocs.push({ kind: 'onacc', bill: '', amount: left });
    return allocs;
  },

  /** Check what the user picked: adds up, names real bills, doesn't settle more than is pending */
  checkPicked(ledgerId, picked, total, increasing, { voucherId, date }) {
    const name = this.ledger(ledgerId).name;
    const allocs = picked.filter((a) => a.amount).map((a) => ({ kind: a.kind, bill: String(a.bill || '').trim(), amount: a.amount, due: a.due || null }));
    for (const a of allocs) {
      if (!KINDS[a.kind]) throw new BookError('Unknown bill reference type.');
      if (!Number.isInteger(a.amount) || a.amount <= 0) throw new BookError(`${name}: bill amounts must be more than zero.`);
      if (a.kind !== 'onacc' && !a.bill) throw new BookError(`${name}: give the bill a name.`);
    }
    const sum = allocs.reduce((s, a) => s + a.amount, 0);
    if (sum !== total) throw new BookError(`${name}: the bills add up to ${(sum / 100).toFixed(2)}, but the entry is ${(total / 100).toFixed(2)}.`);
    const open = new Map(this.billsOf(ledgerId, { asOf: date, exceptVoucher: voucherId }).bills.map((b) => [key(b.bill), b]));
    const all = new Set(this.billsOf(ledgerId, { exceptVoucher: voucherId, all: true }).bills.map((b) => key(b.bill)));
    const seen = new Set();
    for (const a of allocs) {
      if (a.kind === 'onacc') continue;
      if (seen.has(`${a.kind}:${key(a.bill)}`)) throw new BookError(`${name}: ${a.bill} is listed twice.`);
      seen.add(`${a.kind}:${key(a.bill)}`);
      if (a.kind === 'agst') {
        // a payment settles a bill that is owed (pending > 0); a sale can settle an advance (pending < 0)
        const b = open.get(key(a.bill));
        const left = b ? (increasing ? -b.pending : b.pending) : 0;
        if (left <= 0) throw new BookError(`${name}: there is no open ${increasing ? 'advance' : 'bill'} ${a.bill}.`);
        if (a.amount > left) throw new BookError(`${name}: ${a.bill} has only ${(left / 100).toFixed(2)} pending.`);
      } else if ((a.kind === 'new' || a.kind === 'adv') && all.has(key(a.bill))) {
        throw new BookError(`${name}: a bill called ${a.bill} already exists. Use Agst Ref, or another name.`);
      }
      if (a.kind === 'adv' && increasing) a.kind = 'new'; // an "advance" on a sale or purchase (some Tally data has it) is a new bill
      if (a.kind === 'new' && !a.due) a.due = addDays(date, this.ledger(ledgerId).credit_days || 0);
    }
    return allocs;
  },

  /** Opening bills of a ledger, by name */
  openingBills(ledgerId) {
    return this.all('SELECT * FROM opening_bills WHERE ledger_id = ? ORDER BY date, id', [ledgerId]);
  },
  /**
   * Replace a ledger's named opening bills: [{ bill, date, due, amount (+ Dr) }].
   * They may add up to less than the opening balance; the rest stays one "Opening balance" bill.
   */
  setOpeningBills(ledgerId, bills) {
    const l = this.ledger(ledgerId);
    const books = this.company().books_from;
    this.run('DELETE FROM opening_bills WHERE ledger_id = ?', [ledgerId]);
    for (const b of bills) {
      if (!b.amount || !String(b.bill || '').trim()) continue;
      const date = b.date && b.date < books ? b.date : addDays(books, -1);
      this.run('INSERT INTO opening_bills (ledger_id, bill, date, due, amount) VALUES (?,?,?,?,?)',
        [ledgerId, String(b.bill).trim().slice(0, 80), date, b.due || addDays(date, l.credit_days || 0), b.amount]);
    }
  },

  /** Store a voucher's allocations (replacing any it had) */
  writeBills(voucherId, input, entries) {
    this.run('DELETE FROM bill_allocs WHERE voucher_id = ?', [voucherId]);
    const v = this.get('SELECT * FROM vouchers WHERE id = ?', [voucherId]);
    // name of a new bill: the supplier's bill number on a purchase, else our voucher number
    const own = this.voucherNo(v);
    const billName = v.type === 'purchase' && v.ref_no ? v.ref_no : own;
    const plan = this.planBills({ ...input, date: v.date, refNo: v.ref_no }, entries, { voucherId, billName });
    for (const p of plan) {
      const sign = Math.sign(entries.filter((e) => e.ledger_id === p.ledgerId).reduce((s, e) => s + e.amount, 0));
      for (const a of p.allocs) {
        this.run('INSERT INTO bill_allocs (voucher_id, ledger_id, kind, bill, amount, due) VALUES (?,?,?,?,?,?)',
          [voucherId, p.ledgerId, a.kind, a.bill, sign * a.amount, a.kind === 'new' ? a.due : null]);
      }
    }
  },

  /** Allocations stored for a voucher, for showing and altering */
  voucherBills(voucherId) {
    return this.all('SELECT * FROM bill_allocs WHERE voucher_id = ? ORDER BY id', [voucherId]);
  },

  /**
   * Rebuild a ledger's allocations from its history, oldest voucher first, with the default rules.
   * Used when bill-by-bill is switched on, so nothing has to be entered again.
   */
  rebuildBills(ledgerId) {
    this.run('DELETE FROM bill_allocs WHERE ledger_id = ?', [ledgerId]);
    const vs = this.all(
      `SELECT DISTINCT v.id FROM vouchers v JOIN entries e ON e.voucher_id = v.id
       WHERE e.ledger_id = ? AND v.cancelled = 0 ORDER BY v.date, v.id`, [ledgerId],
    );
    for (const { id } of vs) {
      const v = this.get('SELECT * FROM vouchers WHERE id = ?', [id]);
      const entries = this.all('SELECT * FROM entries WHERE voucher_id = ? AND ledger_id = ?', [id, ledgerId]);
      const own = this.voucherNo(v);
      const billName = v.type === 'purchase' && v.ref_no ? v.ref_no : own;
      const plan = this.planBills({ date: v.date, refNo: v.ref_no }, entries, { voucherId: id, billName });
      const sign = Math.sign(entries.reduce((s, e) => s + e.amount, 0));
      for (const p of plan) {
        for (const a of p.allocs) {
          this.run('INSERT INTO bill_allocs (voucher_id, ledger_id, kind, bill, amount, due) VALUES (?,?,?,?,?,?)',
            [id, ledgerId, a.kind, a.bill, sign * a.amount, a.kind === 'new' ? a.due : null]);
        }
      }
    }
  },
};
