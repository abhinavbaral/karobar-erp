// Inventory: units, stock groups, godowns, stock items, and the stock moves that vouchers make.
// Quantities are integer thousandths of a unit (QTY = 1000 per unit); money is paisa.
//
// Valuation is weighted average, kept running in date order (Tally's default "Avg. Cost"):
//   - purchases, item openings and Stock Journal "in" lines with a value bring stock in at their own cost;
//   - every outward (sales, debit notes, Stock Journal "out") leaves at the average cost at that moment;
//   - inwards that are not purchases (sales returns on a credit note, a transfer "in" left at 0) come in at
//     the current average, so a return never changes the cost of what is on the shelf.
// The average is per item across all godowns; quantities are also kept per godown.

import { BookError } from './errors.js';
import { STOCK_DIRECTION, VOUCHER_TYPES, TRACKS, ORDER_FOR } from './schema.js';

export const QTY = 1000;
export const MAIN_GODOWN = 'Main Location';

const clean = (s) => String(s || '').trim().replace(/\s+/g, ' ');
/** thousandths -> "2.5" (no trailing zeros) */
export const qtyText = (q, decimals = 3) => {
  const v = q / QTY;
  return Number.isInteger(v) ? String(v) : v.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');
};
/** "2.5" -> 2500, or null when it isn't a number */
export const parseQty = (s) => {
  const t = String(s ?? '').replace(/,/g, '').trim();
  if (!t) return 0;
  if (!/^-?\d+(\.\d{0,3})?$/.test(t)) return null;
  return Math.round(Number(t) * QTY);
};
/** amount of qty (thousandths) at a rate (paisa per unit) */
export const lineAmount = (qty, rate) => Math.round((Math.abs(qty) * rate) / QTY);

export const InventoryMethods = {
  // ---------- masters ----------
  units() { return this.all('SELECT * FROM units ORDER BY symbol'); },
  unit(id) { return this.get('SELECT * FROM units WHERE id = ?', [id]); },
  godowns() { return this.all('SELECT * FROM godowns ORDER BY system DESC, name'); },
  godown(id) { return this.get('SELECT * FROM godowns WHERE id = ?', [id]); },
  mainGodown() { return this.get('SELECT * FROM godowns WHERE system = 1 ORDER BY id LIMIT 1'); },
  stockGroups() { return this.all('SELECT * FROM stock_groups ORDER BY name'); },
  stockGroup(id) { return this.get('SELECT * FROM stock_groups WHERE id = ?', [id]); },
  stockItems() { return this.all('SELECT * FROM stock_items ORDER BY name'); },
  stockItem(id) { return this.get('SELECT * FROM stock_items WHERE id = ?', [id]); },
  hasInventory() { return !!this.get('SELECT 1 FROM stock_items LIMIT 1'); },
  /** A stock group and every group under it */
  stockGroupSubtree(id) {
    const all = this.stockGroups();
    const out = [id];
    for (let i = 0; i < out.length; i++) all.filter((g) => g.parent_id === out[i]).forEach((g) => out.push(g.id));
    return out;
  },
  /** Create or alter many items at once (Tally's Multiple Stock Items); all or nothing. Fields left out keep their values. */
  saveStockItems(rows) {
    this.require('stock.edit');
    return this.saveMany(rows, (r) => {
      const before = r.id ? this.stockItem(r.id) : null;
      if (r.id && !before) throw new BookError('Item not found.');
      const merged = { ...(before || {}) };
      for (const [k, v] of Object.entries(r)) if (v !== undefined) merged[k] = v;
      return this.saveStockItem(merged);
    });
  },
  /**
   * Tally's Copy Allocation Details: copy one item's sales ledger, purchase ledger and/or VAT rate to other items.
   * what: { sales, purchase, vat } (booleans). Returns how many items changed.
   */
  copyItemDefaults(fromId, toIds, what) {
    this.require('stock.edit');
    const src = this.stockItem(fromId);
    if (!src) throw new BookError('Choose the item to copy from.');
    if (!what.sales && !what.purchase && !what.vat) throw new BookError('Tick at least one thing to copy.');
    const targets = [...new Set(toIds.map(Number))].filter((id) => id !== src.id);
    if (!targets.length) throw new BookError('Choose at least one item to copy to.');
    let n = 0;
    this.tx(() => {
      for (const id of targets) {
        const it = this.stockItem(id);
        if (!it) throw new BookError('An item to copy to no longer exists.');
        const next = {
          sales_ledger_id: what.sales ? src.sales_ledger_id : it.sales_ledger_id,
          purchase_ledger_id: what.purchase ? src.purchase_ledger_id : it.purchase_ledger_id,
          vat_rate: what.vat ? src.vat_rate : it.vat_rate,
        };
        if (next.sales_ledger_id === it.sales_ledger_id && next.purchase_ledger_id === it.purchase_ledger_id && next.vat_rate === it.vat_rate) continue;
        this.run('UPDATE stock_items SET sales_ledger_id = ?, purchase_ledger_id = ?, vat_rate = ? WHERE id = ?', [next.sales_ledger_id, next.purchase_ledger_id, next.vat_rate, id]);
        n++;
      }
      if (n) this.audit('copy', 'stock_item', src.id, null, { to: n, what: Object.keys(what).filter((k) => what[k]).join(',') });
    });
    return n;
  },

  /** The item's VAT rate: its own, or the company's standard rate */
  itemVatRate(item) { return item.vat_rate == null ? Number(this.company().vat_rate) : Number(item.vat_rate); },
  /** The item's own sales / purchase ledger for this kind of voucher, or null */
  itemLedgerFor(item, type) {
    const t = VOUCHER_TYPES[type]?.trade;
    return (t === 'sales' ? item.sales_ledger_id : t === 'purchase' ? item.purchase_ledger_id : null) || null;
  },
  /**
   * VAT on an invoice: each item at its own rate, other charges at the standard rate.
   * items: [{ itemId, amount }]. Rounded once per rate, so a plain 13% bill is the same as before.
   */
  invoiceTax(items, otherTotal, applyVat, less = 0) {
    const c = this.company();
    const total = items.reduce((s, r) => s + (r.amount || 0), 0) + otherTotal - less;
    if (!applyVat || !c.vat_registered) return { taxable: total, exempt: 0, vat: 0, rates: [] };
    const byRate = new Map();
    const add = (rate, amt) => amt && byRate.set(rate, (byRate.get(rate) || 0) + amt);
    add(Number(c.vat_rate), otherTotal);
    for (const r of items) {
      const it = r.itemId ? this.stockItem(Number(r.itemId)) : null;
      if (it) add(this.itemVatRate(it), r.amount || 0);
    }
    // a discount (less) comes off each rate in proportion, so exempt items keep their share of it
    if (less > 0) {
      const base = [...byRate.values()].reduce((s, a) => s + a, 0);
      if (base <= 0) add(Number(c.vat_rate), -less);
      else {
        let left = less;
        const keys = [...byRate.keys()];
        keys.forEach((k, i) => {
          const cut = i === keys.length - 1 ? left : Math.round((less * byRate.get(k)) / base);
          left -= cut;
          byRate.set(k, byRate.get(k) - cut);
        });
      }
    }
    let vat = 0, taxable = 0;
    const rates = [];
    for (const [rate, amt] of [...byRate].sort((a, b) => b[0] - a[0])) {
      const v = Math.round((amt * rate) / 100);
      if (rate > 0) { taxable += amt; vat += v; }
      rates.push({ rate, amount: amt, vat: rate > 0 ? v : 0 });
    }
    return { taxable, exempt: total - taxable, vat, rates };
  },

  seedMainGodown() {
    if (!this.mainGodown()) this.run('INSERT OR IGNORE INTO godowns (name, system) VALUES (?, 1)', [MAIN_GODOWN]);
  },

  saveUnit({ id, symbol, name = '', decimals = 0 }) {
    this.require('stock.edit');
    symbol = clean(symbol);
    if (!symbol) throw new BookError('Give the unit a symbol, like pcs, set or kg.');
    if (symbol.length > 12) throw new BookError('Keep the symbol short (12 letters at most).');
    decimals = Number(decimals);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 3) throw new BookError('Decimal places are 0 to 3.');
    if (this.get('SELECT 1 FROM units WHERE symbol = ? COLLATE NOCASE AND id IS NOT ?', [symbol, id ?? null])) throw new BookError(`There is already a unit ${symbol}.`);
    return this.tx(() => {
      if (id) {
        const before = this.unit(id);
        if (decimals < before.decimals && this.get('SELECT 1 FROM stock_items i LEFT JOIN stock_moves m ON m.item_id = i.id WHERE i.unit_id = ? AND ((m.qty % ?) != 0 OR (i.opening_qty % ?) != 0) LIMIT 1', [id, 10 ** (3 - decimals), 10 ** (3 - decimals)])) {
          throw new BookError(`Some quantities in ${before.symbol} already use more decimal places.`);
        }
        this.run('UPDATE units SET symbol=?, name=?, decimals=? WHERE id=?', [symbol, clean(name), decimals, id]);
        this.audit('update', 'unit', id, before, this.unit(id));
        return id;
      }
      const nid = this.run('INSERT INTO units (symbol, name, decimals) VALUES (?,?,?)', [symbol, clean(name), decimals]);
      this.audit('create', 'unit', nid, null, this.unit(nid));
      return nid;
    });
  },

  saveGodown({ id, name }) {
    this.require('stock.edit');
    name = clean(name);
    if (!name) throw new BookError('Give the godown a name.');
    if (this.get('SELECT 1 FROM godowns WHERE name = ? COLLATE NOCASE AND id IS NOT ?', [name, id ?? null])) throw new BookError(`There is already a godown called ${name}.`);
    return this.tx(() => {
      if (id) {
        const before = this.godown(id);
        this.run('UPDATE godowns SET name=? WHERE id=?', [name, id]);
        this.audit('update', 'godown', id, before, this.godown(id));
        return id;
      }
      const nid = this.run('INSERT INTO godowns (name) VALUES (?)', [name]);
      this.audit('create', 'godown', nid, null, this.godown(nid));
      return nid;
    });
  },

  saveStockGroup({ id, name, parent_id = null, alias, add_qty }) {
    this.require('stock.edit');
    name = clean(name);
    if (!name) throw new BookError('Give the stock group a name.');
    const had = id ? this.stockGroup(id) : null;
    alias = clean(alias ?? had?.alias ?? '');
    add_qty = (add_qty ?? had?.add_qty) ? 1 : 0;
    if (this.get('SELECT 1 FROM stock_groups WHERE (name = ? COLLATE NOCASE OR alias = ? COLLATE NOCASE) AND id IS NOT ?', [name, name, id ?? null])) throw new BookError(`There is already a stock group called ${name}.`);
    if (alias && alias.toLowerCase() === name.toLowerCase()) alias = '';
    if (alias && this.get("SELECT 1 FROM stock_groups WHERE (name = ? COLLATE NOCASE OR (alias <> '' AND alias = ? COLLATE NOCASE)) AND id IS NOT ?", [alias, alias, id ?? null])) throw new BookError(`The alias ${alias} is already used by another stock group.`);
    parent_id = parent_id ? Number(parent_id) : null;
    if (parent_id && !this.stockGroup(parent_id)) throw new BookError('That parent group does not exist.');
    if (id && parent_id) {
      for (let p = parent_id; p; p = this.stockGroup(p).parent_id) if (p === id) throw new BookError('A group can’t sit under itself.');
    }
    return this.tx(() => {
      if (id) {
        const before = this.stockGroup(id);
        this.run('UPDATE stock_groups SET name=?, parent_id=?, alias=?, add_qty=? WHERE id=?', [name, parent_id, alias, add_qty, id]);
        this.audit('update', 'stock_group', id, before, this.stockGroup(id));
        return id;
      }
      const nid = this.run('INSERT INTO stock_groups (name, parent_id, alias, add_qty) VALUES (?,?,?,?)', [name, parent_id, alias, add_qty]);
      this.audit('create', 'stock_group', nid, null, this.stockGroup(nid));
      return nid;
    });
  },

  /** opening_qty in thousandths, opening_value in paisa */
  saveStockItem({ id, name, alias = '', group_id = null, unit_id, opening_qty = 0, opening_value = 0, opening_godown_id = null, reorder_qty = 0, sales_ledger_id, purchase_ledger_id, vat_rate, inr_rate, landing_rate, selling_rate, mrp, opening_cur, opening_fx, opening_frate }) {
    this.require('stock.edit');
    // left out on an alter = keep what the item has
    const had = id ? this.stockItem(id) : null;
    // rates are paise / paisa per unit; left out = keep
    const rates = { inr_rate, landing_rate, selling_rate, mrp };
    for (const [k, what] of [['inr_rate', 'INR rate'], ['landing_rate', 'Landing rate'], ['selling_rate', 'Selling rate'], ['mrp', 'MRP']]) {
      if (rates[k] === undefined || rates[k] === null || rates[k] === '') rates[k] = rates[k] === undefined ? (had?.[k] ?? 0) : 0;
      rates[k] = Number(rates[k]);
      if (!Number.isInteger(rates[k]) || rates[k] < 0) throw new BookError(`${what} can’t be negative.`);
    }
    if (rates.mrp && rates.selling_rate > rates.mrp) throw new BookError('Selling rate is above the MRP.');
    // opening rate typed in INR / NPR / USD: the value (paisa) is what the books use; these keep how it was typed.
    // A save that sends only opening_value (the quick popup, older screens) records it as NPR.
    let ocur = opening_cur ?? (opening_frate === undefined && had && opening_value === had.opening_value && opening_qty === had.opening_qty ? had.opening_cur : 'NPR');
    if (!['NPR', 'INR', 'USD'].includes(ocur)) throw new BookError('Opening rate currency must be NPR, INR or USD.');
    let ofx = ocur === 'NPR' ? 1 : Number(opening_fx ?? (ocur === had?.opening_cur ? had.opening_fx : 0));
    if (!(ofx > 0)) throw new BookError(`Give the ${ocur} exchange rate for the opening stock.`);
    let ofrate = opening_frate ?? (ocur === had?.opening_cur && opening_value === had?.opening_value ? had.opening_frate : (opening_qty > 0 ? Math.round((opening_value * 1000) / opening_qty) : 0));
    ofrate = Math.round(Number(ofrate) || 0);
    if (ofrate < 0) throw new BookError('Opening rate can’t be negative.');
    if (sales_ledger_id === undefined) sales_ledger_id = had?.sales_ledger_id ?? null;
    if (purchase_ledger_id === undefined) purchase_ledger_id = had?.purchase_ledger_id ?? null;
    if (vat_rate === undefined) vat_rate = had ? had.vat_rate : null;
    for (const [lid, what] of [[sales_ledger_id, 'sales'], [purchase_ledger_id, 'purchase']]) {
      if (lid == null || lid === '') continue;
      const l = this.ledger(Number(lid));
      if (!l) throw new BookError(`The ${what} ledger does not exist.`);
      if (this.isPartyLedger(l.id) || this.isCashOrBank(l.id)) throw new BookError(`${l.name} is a party, cash or bank ledger; choose a ${what} account.`);
    }
    sales_ledger_id = sales_ledger_id ? Number(sales_ledger_id) : null;
    purchase_ledger_id = purchase_ledger_id ? Number(purchase_ledger_id) : null;
    if (vat_rate === '' ) vat_rate = null;
    if (vat_rate != null) {
      vat_rate = Number(vat_rate);
      if (!Number.isFinite(vat_rate) || vat_rate < 0 || vat_rate > 100) throw new BookError('VAT rate must be between 0 and 100.');
    }
    name = clean(name);
    alias = clean(alias);
    if (!name) throw new BookError('Give the item a name.');
    // the description may repeat across part numbers; without a part no. it has to tell the item apart by itself
    if (!alias && this.get('SELECT 1 FROM stock_items WHERE name = ? COLLATE NOCASE AND id IS NOT ?', [name, id ?? null])) {
      throw new BookError(`There is already an item called ${name}. Give this one a part no., or a different name.`);
    }
    if (alias && this.get("SELECT 1 FROM stock_items WHERE name = ? COLLATE NOCASE AND alias = '' AND id IS NOT ?", [name, id ?? null])) {
      throw new BookError(`${name} already exists without a part no. Give that item its part no. first.`);
    }
    if (alias && this.get("SELECT name FROM stock_items WHERE alias = ? COLLATE NOCASE AND alias != '' AND id IS NOT ?", [alias, id ?? null])) {
      throw new BookError(`Part no. ${alias} is already used by another item.`);
    }
    const unit = this.unit(Number(unit_id));
    if (!unit) throw new BookError('Choose a unit for the item.');
    group_id = group_id ? Number(group_id) : null;
    if (group_id && !this.stockGroup(group_id)) throw new BookError('That stock group does not exist.');
    for (const [v, what] of [[opening_qty, 'Opening quantity'], [opening_value, 'Opening value'], [reorder_qty, 'Reorder level']]) {
      if (!Number.isInteger(v) || v < 0) throw new BookError(`${what} can’t be negative.`);
    }
    if (opening_qty % 10 ** (3 - unit.decimals)) throw new BookError(`${unit.symbol} allows ${unit.decimals} decimal place${unit.decimals === 1 ? '' : 's'}.`);
    if (opening_value && !opening_qty) throw new BookError('An opening value needs an opening quantity.');
    const godown = opening_godown_id ? Number(opening_godown_id) : this.mainGodown().id;
    if (!this.godown(godown)) throw new BookError('That godown does not exist.');
    const row = [name, alias, group_id, unit.id, opening_qty, opening_value, godown, reorder_qty, sales_ledger_id, purchase_ledger_id, vat_rate, rates.inr_rate, rates.landing_rate, rates.selling_rate, rates.mrp, ocur, ofx, ofrate];
    return this.tx(() => {
      if (id) {
        const before = this.stockItem(id);
        if (before.unit_id !== unit.id && this.get('SELECT 1 FROM stock_moves WHERE item_id = ? LIMIT 1', [id])) {
          throw new BookError(`${before.name} is already used in vouchers, so its unit can’t change.`);
        }
        this.run('UPDATE stock_items SET name=?, alias=?, group_id=?, unit_id=?, opening_qty=?, opening_value=?, opening_godown_id=?, reorder_qty=?, sales_ledger_id=?, purchase_ledger_id=?, vat_rate=?, inr_rate=?, landing_rate=?, selling_rate=?, mrp=?, opening_cur=?, opening_fx=?, opening_frate=? WHERE id=?', [...row, id]);
        this.audit('update', 'stock_item', id, before, this.stockItem(id));
        return id;
      }
      const nid = this.run('INSERT INTO stock_items (name, alias, group_id, unit_id, opening_qty, opening_value, opening_godown_id, reorder_qty, sales_ledger_id, purchase_ledger_id, vat_rate, inr_rate, landing_rate, selling_rate, mrp, opening_cur, opening_fx, opening_frate) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', row);
      this.audit('create', 'stock_item', nid, null, this.stockItem(nid));
      return nid;
    });
  },

  /** Why a master can't be deleted, or null. kind: item | group | unit | godown */
  inventoryDeleteBlock(kind, id) {
    const n = (sql, args) => this.get(sql, args).n;
    if (kind === 'item') {
      const used = n('SELECT COUNT(DISTINCT m.voucher_id) AS n FROM stock_moves m WHERE m.item_id = ?', [id])
        + n('SELECT COUNT(DISTINCT voucher_id) AS n FROM order_lines WHERE item_id = ?', [id]);
      if (used) return `It is used in ${used} voucher${used === 1 ? '' : 's'}.`;
      if (this.stockItem(id).opening_qty) return 'It has an opening quantity. Set it to zero first.';
    } else if (kind === 'group') {
      const sub = n('SELECT COUNT(*) AS n FROM stock_groups WHERE parent_id = ?', [id]);
      const items = n('SELECT COUNT(*) AS n FROM stock_items WHERE group_id = ?', [id]);
      if (sub || items) return `It has ${items} item${items === 1 ? '' : 's'} and ${sub} group${sub === 1 ? '' : 's'} under it.`;
    } else if (kind === 'unit') {
      const items = n('SELECT COUNT(*) AS n FROM stock_items WHERE unit_id = ?', [id]);
      if (items) return `${items} item${items === 1 ? ' uses' : 's use'} it.`;
    } else if (kind === 'godown') {
      if (this.godown(id).system) return 'The main godown always stays.';
      const used = n('SELECT COUNT(*) AS n FROM stock_moves WHERE godown_id = ?', [id]) + n('SELECT COUNT(*) AS n FROM stock_items WHERE opening_godown_id = ? AND opening_qty != 0', [id]);
      if (used) return 'Stock has been kept in it.';
    }
    return null;
  },
  deleteInventoryMaster(kind, id) {
    this.require('stock.edit');
    const why = this.inventoryDeleteBlock(kind, id);
    if (why) throw new BookError(why);
    const table = { item: 'stock_items', group: 'stock_groups', unit: 'units', godown: 'godowns' }[kind];
    this.tx(() => {
      const before = this.get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
      if (kind === 'godown') this.run('UPDATE stock_items SET opening_godown_id = NULL WHERE opening_godown_id = ?', [id]);
      this.run(`DELETE FROM ${table} WHERE id = ?`, [id]);
      this.audit('delete', table.replace(/s$/, ''), id, before, null);
    });
  },

  // ---------- stock in vouchers ----------
  /**
   * Check item lines typed on a trade voucher or a stock journal and return the moves to store.
   * Trade: lines [{ itemId, godownId, qty, rate, amount }] with qty > 0; the voucher type decides in or out.
   * Stock journal: qty is signed (+ in, - out).
   */
  checkMoves(type, rows, { partyId = null, voucherId = null, date = null } = {}) {
    const kind = VOUCHER_TYPES[type] || {};
    const dir = STOCK_DIRECTION[type];
    const counting = kind.moves === 'count';
    const moves = [];
    rows.filter((r) => r.itemId).forEach((r, i) => {
      const item = this.stockItem(Number(r.itemId));
      if (!item) throw new BookError('An item line uses an item that does not exist.');
      const unit = this.unit(item.unit_id);
      const godown = r.godownId ? this.godown(Number(r.godownId)) : this.mainGodown();
      if (!godown) throw new BookError(`${item.name}: that godown does not exist.`);
      if (!Number.isInteger(r.qty) || (r.qty === 0 && !counting)) throw new BookError(`${item.name}: enter a quantity.`);
      if ((dir || counting || kind.order) && r.qty < 0) throw new BookError(`${item.name}: quantity can’t be below zero.`);
      if (r.qty % 10 ** (3 - unit.decimals)) throw new BookError(`${item.name}: ${unit.symbol} allows ${unit.decimals} decimal place${unit.decimals === 1 ? '' : 's'}.`);
      if (counting) {
        // physical stock: what was counted; the difference from the books is worked out when reports run
        moves.push({ item_id: item.id, godown_id: godown.id, qty: 0, counted: r.qty, rate: 0, amount: 0, line: i, against_id: null, tracked: 0 });
        return;
      }
      const rate = Number(r.rate || 0);
      if (!Number.isInteger(rate) || rate < 0) throw new BookError(`${item.name}: the rate is not valid.`);
      const amount = r.amount != null && r.amount !== '' ? Number(r.amount) : lineAmount(r.qty, rate);
      if (!Number.isInteger(amount) || amount < 0) throw new BookError(`${item.name}: the amount is not valid.`);
      if (kind.trade && !amount) throw new BookError(`${item.name}: enter a rate or an amount.`);
      // a line made against a note (or a rejection against one): check it is that party's and still pending
      let against = null, tracked = 0;
      if (r.againstId) {
        const note = this.get('SELECT * FROM vouchers WHERE id = ?', [Number(r.againstId)]);
        const want = TRACKS[type] || kind.against;
        const fromOrder = note && note.type === ORDER_FOR[type];
        if (!note || note.cancelled || !(note.type === want || fromOrder)) throw new BookError(`${item.name}: that ${VOUCHER_TYPES[note?.type]?.label || VOUCHER_TYPES[want]?.label || 'note'} is not available.`);
        if (partyId && note.party_id !== partyId) throw new BookError(`${item.name}: ${this.voucherNo(note)} is for another party.`);
        const left = this.pendingOn(note.id, { exceptVoucher: voucherId }).get(item.id) || 0;
        if (r.qty > left) throw new BookError(`${item.name}: only ${qtyText(left)} ${unit.symbol} left on ${this.voucherNo(note)}.`);
        against = note.id;
        tracked = TRACKS[type] && note.type === TRACKS[type] ? 1 : 0; // a sale/purchase against a note: the goods already moved
      }
      moves.push({ item_id: item.id, godown_id: godown.id, qty: dir ? dir * r.qty : r.qty, rate, amount, line: i, against_id: against, tracked, counted: null });
    });
    return moves;
  },

  /** What is still pending on a delivery / receipt note: Map(itemId -> qty in thousandths) */
  pendingOn(noteId, { exceptVoucher = null } = {}) {
    const left = new Map();
    const isOrder = VOUCHER_TYPES[this.get('SELECT type FROM vouchers WHERE id = ?', [noteId])?.type]?.order;
    for (const m of this.all(`SELECT item_id, qty FROM ${isOrder ? 'order_lines' : 'stock_moves'} WHERE voucher_id = ?`, [noteId])) {
      left.set(m.item_id, (left.get(m.item_id) || 0) + Math.abs(m.qty));
    }
    const used = this.all(
      `SELECT m.item_id, m.qty FROM stock_moves m JOIN vouchers v ON v.id = m.voucher_id
       WHERE m.against_id = ? AND v.cancelled = 0 ${exceptVoucher ? 'AND v.id != ?' : ''}`,
      [noteId, ...(exceptVoucher ? [exceptVoucher] : [])],
    );
    for (const m of used) left.set(m.item_id, (left.get(m.item_id) || 0) - Math.abs(m.qty));
    return left;
  },

  /**
   * Notes of a party with something still pending, for "make the invoice from the delivery notes".
   * kind: delivery_note | receipt_note. Returns [{ id, no, date, lines: [{ itemId, godownId, qty, rate }] }]
   */
  pendingNotes(kind, partyId, { exceptVoucher = null } = {}) {
    const notes = this.all('SELECT * FROM vouchers WHERE type = ? AND party_id = ? AND cancelled = 0 ORDER BY date, id', [kind, partyId]);
    const out = [];
    for (const n of notes) {
      const left = this.pendingOn(n.id, { exceptVoucher });
      const lines = (VOUCHER_TYPES[kind].order ? this.voucherOrderLines(n.id) : this.voucherMoves(n.id))
        .map((m) => ({ itemId: m.item_id, godownId: m.godown_id, rate: m.rate, due: m.due || null, qty: Math.min(Math.abs(m.qty), left.get(m.item_id) || 0) }))
        .filter((l) => l.qty > 0);
      // the same item twice on one note: share what is left between its lines
      const seen = new Map();
      for (const l of lines) {
        const rest = (left.get(l.itemId) || 0) - (seen.get(l.itemId) || 0);
        l.qty = Math.max(0, Math.min(l.qty, rest));
        seen.set(l.itemId, (seen.get(l.itemId) || 0) + l.qty);
      }
      const keep = lines.filter((l) => l.qty > 0);
      if (keep.length) out.push({ id: n.id, no: this.voucherNo(n), date: n.date, lines: keep });
    }
    return out;
  },

  /**
   * Manufacturing: give produced lines with no value the cost of what was used up (average cost on the day),
   * shared by quantity. Called when the voucher is saved.
   */
  costProduction(moves, { date, voucherId = null }) {
    const used = moves.filter((m) => m.qty < 0).reduce((s, m) => {
      const h = this.itemHistory(m.item_id, { to: date, exceptVoucher: voucherId });
      return s + (h.qty > 0 ? Math.round((h.value * -m.qty) / h.qty) : 0);
    }, 0);
    const open = moves.filter((m) => m.qty > 0 && !m.amount);
    const totalQty = open.reduce((s, m) => s + m.qty, 0);
    const given = moves.filter((m) => m.qty > 0 && m.amount).reduce((s, m) => s + m.amount, 0);
    let left = Math.max(0, used - given);
    open.forEach((m, i) => {
      const share = i === open.length - 1 ? left : Math.round((used - given) * m.qty / totalQty);
      m.amount = Math.max(0, share);
      m.rate = m.qty ? Math.round((m.amount * QTY) / m.qty) : 0;
      left -= share;
    });
    return used;
  },

  writeMoves(voucherId, moves) {
    this.run('DELETE FROM stock_moves WHERE voucher_id = ?', [voucherId]);
    for (const m of moves) {
      this.run('INSERT INTO stock_moves (voucher_id, item_id, godown_id, qty, rate, amount, line, against_id, tracked, counted) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [voucherId, m.item_id, m.godown_id, m.qty, m.rate, m.amount, m.line, m.against_id ?? null, m.tracked ? 1 : 0, m.counted ?? null]);
    }
  },
  voucherMoves(voucherId) {
    return this.all('SELECT * FROM stock_moves WHERE voucher_id = ? ORDER BY line, id', [voucherId]);
  },
  writeOrderLines(voucherId, lines) {
    this.run('DELETE FROM order_lines WHERE voucher_id = ?', [voucherId]);
    for (const m of lines) {
      this.run('INSERT INTO order_lines (voucher_id, item_id, godown_id, qty, rate, amount, due, line) VALUES (?,?,?,?,?,?,?,?)',
        [voucherId, m.item_id, m.godown_id, m.qty, m.rate, m.amount, m.due || null, m.line]);
    }
  },
  voucherOrderLines(voucherId) {
    return this.all('SELECT * FROM order_lines WHERE voucher_id = ? ORDER BY line, id', [voucherId]);
  },

  // ---------- quantities and valuation ----------
  /**
   * An item's history with running weighted-average cost.
   * Returns { opening: {qty, value}, rows: [{ voucher_id, date, type, qty, value, inQty, outQty, balQty, balValue }], qty, value }
   * up to `to`; rows only from `from` (earlier ones roll into opening).
   */
  itemHistory(itemId, { from = null, to = null, godownId = null, exceptVoucher = null } = {}) {
    const item = this.stockItem(itemId);
    let qty = item.opening_qty, value = item.opening_value;
    const gq = new Map(); // godown -> qty
    if (item.opening_qty) gq.set(item.opening_godown_id || this.mainGodown().id, item.opening_qty);
    const snap = () => (godownId
      ? { qty: gq.get(godownId) || 0, value: avgOf(qty, value, gq.get(godownId) || 0) }
      : { qty, value });
    const moves = this.all(
      `SELECT m.*, v.date, v.type, v.id AS vid FROM stock_moves m JOIN vouchers v ON v.id = m.voucher_id
       WHERE m.item_id = ? AND v.cancelled = 0 ${to ? 'AND v.date <= ?' : ''} ${exceptVoucher ? 'AND v.id != ?' : ''}
       ORDER BY v.date, v.id, m.id`,
      [itemId, ...(to ? [to] : []), ...(exceptVoucher ? [exceptVoucher] : [])],
    );
    let opening = from ? null : snap();
    const rows = [];
    for (const m of moves) {
      if (m.tracked) continue; // a sale/purchase against a note: its goods moved with the note
      if (from && !opening && m.date >= from) opening = snap();
      const avg = qty > 0 ? value / qty : 0;
      // physical stock: the count replaces what the books say for that godown on that day
      const mq = m.counted != null ? m.counted - (gq.get(m.godown_id) || 0) : m.qty;
      if (m.counted != null && mq === 0) continue;
      let v;
      if (mq > 0) {
        // own cost for purchases, receipt notes and valued stock / manufacturing / material-in lines;
        // the current average for returns, rejections and count differences
        const ownCost = m.type === 'purchase' || m.type === 'receipt_note'
          || (['stock_journal', 'manufacturing_journal', 'material_in'].includes(m.type) && m.amount > 0);
        v = ownCost && m.counted == null ? m.amount : Math.round(avg * mq);
      } else {
        v = Math.round(avg * mq); // negative: goes out at the average
      }
      qty += mq;
      value = qty === 0 ? 0 : value + v;
      gq.set(m.godown_id, (gq.get(m.godown_id) || 0) + mq);
      if (from && m.date < from) continue;
      if (godownId && m.godown_id !== godownId) continue;
      const bal = snap();
      rows.push({ id: m.id, voucher_id: m.vid, date: m.date, type: m.type, godown_id: m.godown_id, qty: mq, value: v, counted: m.counted,
        rate: m.rate, amount: m.amount, balQty: bal.qty, balValue: bal.value });
    }
    if (!opening) opening = snap();
    const end = snap();
    return { item, opening, rows, qty: end.qty, value: end.value, godowns: gq };
  },

  /** Quantity of an item on hand (in one godown, or all), leaving out one voucher (when altering it) */
  stockQty(itemId, { asOf = null, godownId = null, exceptVoucher = null } = {}) {
    const h = this.itemHistory(itemId, { to: asOf, exceptVoucher });
    return godownId ? (h.godowns.get(godownId) || 0) : h.qty;
  },

  /** Value of all stock on a day: the closing stock when the company keeps inventory */
  stockValue(asOf) {
    return this.stockItems().reduce((s, it) => s + this.itemHistory(it.id, { to: asOf }).value, 0);
  },
  /** Total of the items' opening values (should match the Stock-in-Hand ledgers' opening) */
  itemOpeningValue() {
    return this.get('SELECT COALESCE(SUM(opening_value), 0) AS s FROM stock_items').s;
  },

  /** Items a voucher would take below zero: [{ item, godown, have, need }] */
  shortages(type, rows, { date, voucherId = null }) {
    const moves = this.checkMoves(type, rows, { voucherId }).filter((m) => m.qty < 0 && !m.tracked);
    const need = new Map();
    for (const m of moves) {
      const k = `${m.item_id}:${m.godown_id}`;
      need.set(k, (need.get(k) || 0) - m.qty);
    }
    const out = [];
    for (const [k, q] of need) {
      const [itemId, godownId] = k.split(':').map(Number);
      const have = this.stockQty(itemId, { asOf: date, godownId, exceptVoucher: voucherId });
      if (q > have) out.push({ item: this.stockItem(itemId), godown: this.godown(godownId), have, need: q });
    }
    return out;
  },
};

function avgOf(qty, value, part) {
  return qty > 0 ? Math.round((value * part) / qty) : 0;
}
