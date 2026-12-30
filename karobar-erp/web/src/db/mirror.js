// The cloud books, shown in this company's books (Phase 2, last step).
// For a cloud company, every voucher the business side posts in the cloud (sales, challans, returns, receipts and payments,
// purchase entries, L/C journals, field money) is copied into the open company here, so the books' own screens
// (Ledgers, Day Book, Journal, Trial Balance, Profit & Loss, Balance Sheet, Stock Summary) show them with the books' own.
// The copies are for showing only: they are never saved into the company file (export leaves them out), they can't be
// changed or deleted here (they're changed where they were made), and they're refreshed whenever the cloud changes.
// Masters the copies need but the books lack (a customer added on the Sales board, "Cash with salesmen"…) are added
// for showing too, and kept only once the books' own vouchers use them.
import { fyOf } from '../lib/nepdate.js';
import { BookError } from './errors.js';

export const CLOUD_KEY = 'cloud:';
const NATURE = { asset: 'A', liability: 'L', income: 'I', expense: 'E' };
const KIND_LABEL = { sales: 'Sales', purchase: 'Purchase', receipt: 'Receipt', payment: 'Payment', contra: 'Contra', journal: 'Journal',
  credit_note: 'Credit Note', debit_note: 'Debit Note', delivery_note: 'Delivery Note', receipt_note: 'Receipt Note', stock_journal: 'Stock Journal' };

export const MirrorMethods = {
  isCloudVoucher(id) { return String(this.get('SELECT import_key FROM vouchers WHERE id = ?', [id])?.import_key || '').startsWith(CLOUD_KEY); },
  /** a voucher type the cloud's copies use ("Karobar Sales", K-SI): shown in reports, never picked for a new voucher */
  isCloudVtype(t) { return !!t && (!!this._mirror?.vtypes?.has(t.id) || (/^Karobar /.test(t.name) && /^K-/.test(t.prefix || ''))); },
  refuseCloud(id) {
    if (id && this.isCloudVoucher(id)) throw new BookError('This voucher came from Karobar cloud (the Sales board, purchase or the field). Change or cancel it there.');
  },

  /**
   * Show the cloud's vouchers. c: { vouchers, entries, moves, ledgers, groups, items, units, godowns } as read from the cloud.
   * Returns how many vouchers are shown.
   */
  mirrorCloud(c) {
    const m = this._mirror || (this._mirror = { groups: new Set(), ledgers: new Set(), items: new Set(), godowns: new Set(), vtypes: new Set() });
    const was = this._txDepth;
    this.db.run('BEGIN');
    try {
      // the previous copies go first
      const old = `SELECT id FROM vouchers WHERE import_key LIKE '${CLOUD_KEY}%'`;
      for (const t of ['entries', 'stock_moves', 'bill_allocs', 'order_lines']) this.db.run(`DELETE FROM ${t} WHERE voucher_id IN (${old})`);
      this.db.run(`DELETE FROM vouchers WHERE import_key LIKE '${CLOUD_KEY}%'`);

      const cGroup = new Map(c.groups.map((g) => [g.id, g]));
      const groupId = (gid) => { // the cloud group (and its parents) by name in the books
        const g = cGroup.get(gid);
        if (!g) return this.get("SELECT id FROM groups WHERE name = 'Suspense A/c'")?.id || this.get('SELECT id FROM groups ORDER BY id LIMIT 1').id;
        const have = this.get('SELECT id FROM groups WHERE name = ? COLLATE NOCASE', [g.name]);
        if (have) return have.id;
        const parent = g.parent_id ? groupId(g.parent_id) : null;
        const nature = NATURE[g.nature] || (parent ? this.get('SELECT nature FROM groups WHERE id = ?', [parent]).nature : 'A');
        const id = this.run('INSERT INTO groups (name, parent_id, nature) VALUES (?,?,?)', [g.name, parent, nature]);
        m.groups.add(id); this._groups = null;
        return id;
      };
      const cLedger = new Map(c.ledgers.map((l) => [l.id, l]));
      const ledgerCache = new Map();
      const ledgerId = (lid) => {
        if (ledgerCache.has(lid)) return ledgerCache.get(lid);
        const l = cLedger.get(lid);
        let id = l && this.get('SELECT id FROM ledgers WHERE name = ? COLLATE NOCASE', [l.name])?.id;
        if (!id && l) { id = this.run('INSERT INTO ledgers (name, group_id, pan, phone, address) VALUES (?,?,?,?,?)', [l.name, groupId(l.group_id), l.pan || '', l.phone || '', l.address || '']); m.ledgers.add(id); }
        ledgerCache.set(lid, id || null);
        return id || null;
      };
      const cItem = new Map(c.items.map((i) => [i.id, i]));
      const cUnit = new Map(c.units.map((u) => [u.id, u]));
      const itemCache = new Map();
      const itemId = (iid) => {
        if (itemCache.has(iid)) return itemCache.get(iid);
        const i = cItem.get(iid);
        if (!i) return null;
        let id = i.part_no ? this.get("SELECT id FROM stock_items WHERE alias = ? COLLATE NOCASE AND alias != ''", [i.part_no])?.id
          : this.get("SELECT id FROM stock_items WHERE name = ? COLLATE NOCASE AND alias = ''", [i.description])?.id;
        if (!id) {
          const sym = cUnit.get(i.unit_id)?.symbol;
          const unit = (sym && this.get('SELECT id FROM units WHERE symbol = ? COLLATE NOCASE', [sym])) || this.get('SELECT id FROM units ORDER BY id LIMIT 1');
          id = this.run('INSERT INTO stock_items (name, alias, unit_id, opening_godown_id) VALUES (?,?,?,?)', [i.description, i.part_no || '', unit.id, this.mainGodown().id]);
          m.items.add(id);
        }
        itemCache.set(iid, id);
        return id;
      };
      const cGodown = new Map(c.godowns.map((g) => [g.id, g]));
      const godownId = (gid) => {
        const g = cGodown.get(gid);
        if (!g || g.is_main) return this.mainGodown().id;
        let id = this.get('SELECT id FROM godowns WHERE name = ? COLLATE NOCASE', [g.name])?.id;
        if (!id) { id = this.run('INSERT INTO godowns (name) VALUES (?)', [g.name]); m.godowns.add(id); }
        return id;
      };
      const vtypeId = (base, prefix) => { // the cloud's vouchers number apart from the books' own: "Karobar Sales", K-SI…
        const name = 'Karobar ' + (KIND_LABEL[base] || base);
        let id = this.get('SELECT id FROM voucher_types WHERE name = ? COLLATE NOCASE', [name])?.id;
        if (!id) { id = this.run('INSERT INTO voucher_types (name, base, prefix, system) VALUES (?,?,?,0)', [name, base, 'K-' + prefix]); m.vtypes.add(id); }
        return id;
      };

      const byV = (rows) => { const out = new Map(); rows.forEach((r) => { if (!out.has(r.voucher_id)) out.set(r.voucher_id, []); out.get(r.voucher_id).push(r); }); return out; };
      const E = byV(c.entries), M = byV(c.moves), B = byV(c.bills || []);
      let n = 0;
      for (const v of c.vouchers) {
        const types = this.get('SELECT 1 FROM voucher_types WHERE base = ? LIMIT 1', [v.base]);
        if (!types && !KIND_LABEL[v.base]) continue;
        const es = (E.get(v.id) || []).sort((a, b) => a.line - b.line);
        const ms = (M.get(v.id) || []).sort((a, b) => a.line - b.line);
        const total = es.reduce((a, e) => a + Math.max(0, +e.amount), 0);
        const vat = Math.abs(es.filter((e) => e.role === 'vat').reduce((a, e) => a + +e.amount, 0));
        const taxable = Math.abs(es.filter((e) => e.role === 'items').reduce((a, e) => a + +e.amount, 0));
        const prefix = (String(v.no).match(/^([A-Z]+)-/) || [, 'V'])[1];
        const vid = this.run(
          `INSERT INTO vouchers (type, vtype_id, fy, number, date, narration, party_id, ref_no, taxable, vat, total, cancelled, import_key, entry_mode)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'voucher')`,
          [v.base, vtypeId(v.base, prefix), fyOf(v.date), +(String(v.no).replace(/\D/g, '')) || 1, v.date,
            [v.narration, v.ref && !String(v.narration || '').includes(v.ref) ? v.ref : ''].filter(Boolean).join(' · '),
            v.party_ledger_id ? ledgerId(v.party_ledger_id) : null, v.no, taxable, vat, total, v.cancelled ? 1 : 0, CLOUD_KEY + v.id]);
        es.forEach((e, k) => { const lid = ledgerId(e.ledger_id); if (lid) this.db.run('INSERT INTO entries (voucher_id, ledger_id, amount, line, role) VALUES (?,?,?,?,?)', [vid, lid, +e.amount, k, e.role === 'party' ? 'party' : e.role === 'vat' ? 'vat' : 'line']); });
        // the cloud's bill-wise details; a cloud settlement of its "Opening balance" shows here On Account,
        // because the books keep their own opening bills under their own names
        (B.get(v.id) || []).forEach((b) => { const lid = ledgerId(b.ledger_id); if (lid && +b.amount) this.db.run('INSERT INTO bill_allocs (voucher_id, ledger_id, kind, bill, amount, due) VALUES (?,?,?,?,?,?)',
          b.kind === 'agst' && b.bill === 'Opening balance' ? [vid, lid, 'onacc', '', +b.amount, null] : [vid, lid, b.kind, b.bill, +b.amount, b.kind === 'new' ? b.due : null]); });
        ms.forEach((x, k) => { const iid = itemId(x.item_id); if (iid) this.db.run('INSERT INTO stock_moves (voucher_id, item_id, godown_id, qty, rate, amount, line) VALUES (?,?,?,?,?,?,?)', [vid, iid, godownId(x.godown_id), +x.qty, +x.rate, +x.amount, k]); });
        n++;
      }
      this.db.run('COMMIT');
      this._groups = null;
      this._mirrorCount = n;
      return n;
    } catch (e) {
      this.db.run('ROLLBACK');
      throw e;
    } finally {
      this._txDepth = was;
    }
  },

  /** the company file without the cloud's copies (and the masters only they used) */
  exportPlain() {
    const bytes = this.db.export();
    this.db.run('PRAGMA foreign_keys = ON;');
    if (!this._mirror || !this._SQL) return bytes;
    const t = new this._SQL.Database(bytes);
    try {
      const old = `SELECT id FROM vouchers WHERE import_key LIKE '${CLOUD_KEY}%'`;
      for (const tb of ['entries', 'stock_moves', 'bill_allocs', 'order_lines']) t.run(`DELETE FROM ${tb} WHERE voucher_id IN (${old})`);
      t.run(`DELETE FROM vouchers WHERE import_key LIKE '${CLOUD_KEY}%'`);
      const drop = (table, ids, used) => { for (const id of ids) { const r = t.exec(used, [id]); if (!(r[0]?.values?.[0]?.[0] > 0)) t.run(`DELETE FROM ${table} WHERE id = ?`, [id]); } };
      drop('stock_items', this._mirror.items, 'SELECT COUNT(*) FROM stock_moves WHERE item_id = ?');
      drop('ledgers', this._mirror.ledgers, 'SELECT (SELECT COUNT(*) FROM entries WHERE ledger_id = ?1) + (SELECT COUNT(*) FROM vouchers WHERE party_id = ?1)');
      drop('godowns', this._mirror.godowns, 'SELECT (SELECT COUNT(*) FROM stock_moves WHERE godown_id = ?1) + (SELECT COUNT(*) FROM stock_items WHERE opening_godown_id = ?1)');
      drop('voucher_types', this._mirror.vtypes, 'SELECT COUNT(*) FROM vouchers WHERE vtype_id = ?');
      drop('groups', [...this._mirror.groups].reverse(), 'SELECT (SELECT COUNT(*) FROM ledgers WHERE group_id = ?1) + (SELECT COUNT(*) FROM groups WHERE parent_id = ?1)');
      return t.export();
    } finally { t.close(); }
  },
};
