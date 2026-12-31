// What Tally does that the books lacked: bank reconciliation, cost centres, TDS, interest on overdue bills, print
// formats and the VAT return summary. Mixed into Book (book.js).
import { BookError } from './errors.js';
import { addDays } from '../lib/nepdate.js';

const dayDiff = (a, b) => Math.round((new Date(`${b}T00:00`) - new Date(`${a}T00:00`)) / 86400000);

// documents a print format can be made for (Tally's "voucher class / print format")
export const PRINT_DOCS = [
  ['sales', 'Sales invoice (tax invoice)'],
  ['purchase', 'Purchase voucher'],
  ['receipt', 'Receipt'],
  ['payment', 'Payment voucher'],
  ['journal', 'Journal voucher'],
  ['contra', 'Contra voucher'],
  ['credit_note', 'Credit note (sales return)'],
  ['debit_note', 'Debit note (purchase return)'],
  ['sales_order', 'Sales order'],
  ['purchase_order', 'Purchase order'],
  ['delivery_note', 'Delivery challan'],
];
// what a template can show: {{name}}; {{#lines}} … {{/lines}} repeats a row per entry or item
export const PRINT_FIELDS = [
  ['company.name', 'Company name'], ['company.address', 'Company address'], ['company.pan', 'Company PAN / VAT no.'], ['company.phone', 'Company phone'],
  ['title', 'Document title'], ['number', 'Voucher no.'], ['date', 'Date (BS)'], ['date_ad', 'Date (AD)'], ['ref', 'Reference / bill no.'],
  ['party.name', 'Party name'], ['party.address', 'Party address'], ['party.pan', 'Party PAN'], ['party.phone', 'Party phone'],
  ['taxable', 'Taxable amount'], ['vat', 'VAT'], ['total', 'Total'], ['total_words', 'Total in words'], ['narration', 'Narration'],
  ['lines', 'Rows: {{#lines}} … {{/lines}} with {{sn}} {{particulars}} {{qty}} {{unit}} {{rate}} {{amount}} {{debit}} {{credit}}'],
  ['letterhead', 'Letterhead picture (as an <img>)'], ['copy', 'ORIGINAL / COPY label'],
];

export const ExtraMethods = {
  // ---------- bank reconciliation ----------
  vkeyOf(v) { return v.import_key || `v:${v.id}`; },
  /**
   * A bank ledger's entries with the date each showed on the bank statement.
   * rows: the period's entries, plus older ones not yet in the bank. summary: balance as per books and as per bank.
   */
  bankReco(ledgerId, from, to) {
    if (!this.isCashOrBank(ledgerId) || this.ledgerIn(ledgerId, 'Cash-in-Hand')) throw new BookError('Pick a bank ledger.');
    const rows = this.all(
      `SELECT v.id, v.import_key, v.date, v.number, v.vtype_id, v.type, v.ref_no, v.narration, SUM(e.amount) AS amount,
         (SELECT l2.name FROM entries e2 JOIN ledgers l2 ON l2.id = e2.ledger_id WHERE e2.voucher_id = v.id AND e2.ledger_id <> ? ORDER BY ABS(e2.amount) DESC LIMIT 1) AS other
       FROM entries e JOIN vouchers v ON v.id = e.voucher_id
       WHERE e.ledger_id = ? AND v.cancelled = 0 AND v.date <= ?
       GROUP BY v.id ORDER BY v.date, v.id`, [ledgerId, ledgerId, to],
    );
    const dates = new Map(this.all('SELECT vkey, bank_date FROM bank_recon WHERE ledger_id = ?', [ledgerId]).map((r) => [r.vkey, r.bank_date]));
    const out = rows.map((r) => ({ ...r, vkey: this.vkeyOf(r), bankDate: dates.get(this.vkeyOf(r)) || '' }))
      .filter((r) => r.date >= from || !r.bankDate || r.bankDate > to);
    const books = this.balanceOf(ledgerId, to);
    const open = out.filter((r) => !r.bankDate || r.bankDate > to);
    const notCredited = open.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0); // deposited, not yet in the bank
    const notPresented = -open.filter((r) => r.amount < 0).reduce((s, r) => s + r.amount, 0); // cheques issued, not yet paid by the bank
    return { rows: out, books, notCredited, notPresented, bank: books - notCredited + notPresented };
  },
  setBankDate(vkey, ledgerId, date) {
    this.require('voucher.alter');
    this.tx(() => {
      if (date) this.run('INSERT OR REPLACE INTO bank_recon (vkey, ledger_id, bank_date) VALUES (?, ?, ?)', [vkey, ledgerId, date]);
      else this.run('DELETE FROM bank_recon WHERE vkey = ? AND ledger_id = ?', [vkey, ledgerId]);
    });
  },

  // ---------- cost centres ----------
  costCentres() { return this.all('SELECT * FROM cost_centres ORDER BY name'); },
  /**
   * Tally's inventory masters and cost centres -> this book. Names already here are kept as they are,
   * so the same file can be brought in again. Returns counts, and a note for anything it had to change.
   */
  importTallyInventory({ units = [], stockGroups = [], godowns = [], items = [], costCentres = [] }) {
    const k = (x) => String(x || '').trim().toLowerCase();
    const made = { units: 0, stockGroups: 0, godowns: 0, items: 0, costCentres: 0 };
    const notes = [];
    const errors = [];
    const tryIt = (what, fn) => { try { return fn(); } catch (e) { errors.push(`${what}: ${e.message}`); return null; } };
    // units
    const unitBy = new Map(this.units().map((u) => [k(u.symbol), u]));
    for (const u of units) {
      if (unitBy.has(k(u.symbol))) continue;
      const id = tryIt(`Unit ${u.symbol}`, () => this.saveUnit({ symbol: u.symbol.slice(0, 12), name: u.name === u.symbol ? '' : u.name, decimals: Math.min(3, u.decimals) }));
      if (id) { made.units++; unitBy.set(k(u.symbol), this.unit(id)); }
    }
    // stock groups, parents first (a few passes, since Tally lists them in any order)
    const groupBy = new Map(this.stockGroups().map((g) => [k(g.name), g]));
    let left = stockGroups.filter((g) => g.name && !groupBy.has(k(g.name)));
    for (let pass = 0; left.length && pass < 12; pass++) {
      left = left.filter((g) => {
        const top = !g.parent || /^primary$/i.test(g.parent);
        if (!top && !groupBy.has(k(g.parent)) && left.some((o) => k(o.name) === k(g.parent))) return true; // its parent comes later
        const id = tryIt(`Stock group ${g.name}`, () => this.saveStockGroup({ name: g.name, parent_id: top ? null : groupBy.get(k(g.parent))?.id || null }));
        if (id) { made.stockGroups++; groupBy.set(k(g.name), this.stockGroup(id)); }
        return false;
      });
    }
    // godowns (this book has no godown under godown: they come in side by side)
    const godownBy = new Map(this.godowns().map((g) => [k(g.name), g]));
    const main = this.mainGodown();
    for (const g of godowns) {
      if (godownBy.has(k(g.name))) continue;
      const id = tryIt(`Godown ${g.name}`, () => this.saveGodown({ name: g.name }));
      if (id) { made.godowns++; godownBy.set(k(g.name), this.godown(id)); }
    }
    if (godowns.some((g) => g.parent && !/^primary$/i.test(g.parent))) notes.push('Godowns inside other godowns came in side by side.');
    // items
    const itemBy = new Map(this.stockItems().map((it) => [k(it.name), it]));
    const fallbackUnit = () => unitBy.get('pcs') || unitBy.get('nos') || this.units()[0];
    for (const it of items) {
      if (!it.name || itemBy.has(k(it.name))) continue;
      let unit = unitBy.get(k(it.unit));
      if (!unit && it.unit) { const id = tryIt(`Unit ${it.unit}`, () => this.saveUnit({ symbol: it.unit.slice(0, 12), decimals: 0 })); if (id) { unit = this.unit(id); unitBy.set(k(it.unit), unit); made.units++; } }
      unit ||= fallbackUnit();
      const step = 10 ** (3 - unit.decimals);
      let qty = Math.round(it.openingQty * 1000);
      if (qty % step) { qty = Math.round(qty / step) * step; notes.push(`${it.name}: opening quantity rounded to ${unit.decimals} decimal places for ${unit.symbol}.`); }
      let value = Math.round(it.openingValue);
      if (!value && qty && it.openingRate) value = Math.round((qty / 1000) * it.openingRate * 100);
      if (!qty) value = 0;
      // one opening godown per item here: the one holding most of it
      const where = [...(it.byGodown || [])].sort((a, b) => b.qty - a.qty);
      const godown = where.length ? godownBy.get(k(where[0].godown)) || main : main;
      if (where.length > 1) notes.push(`${it.name}: opening stock was in ${where.length} godowns; all of it is in ${godown.name} here. Move the rest with a Stock Journal.`);
      const id = tryIt(`Item ${it.name}`, () => this.saveStockItem({
        name: it.name, alias: it.alias && !itemBy.has(k(it.alias)) ? it.alias : '',
        group_id: groupBy.get(k(it.group))?.id || null, unit_id: unit.id, opening_qty: qty, opening_value: value, opening_godown_id: godown.id,
      }));
      if (id) { made.items++; itemBy.set(k(it.name), this.stockItem(id)); }
    }
    // cost centres
    const ccBy = new Map(this.costCentres().map((c) => [k(c.name), c]));
    let ccLeft = costCentres.filter((c) => c.name && !ccBy.has(k(c.name)));
    for (let pass = 0; ccLeft.length && pass < 12; pass++) {
      ccLeft = ccLeft.filter((c) => {
        const top = !c.parent || /^primary$/i.test(c.parent);
        if (!top && !ccBy.has(k(c.parent)) && ccLeft.some((o) => k(o.name) === k(c.parent))) return true;
        const id = tryIt(`Cost centre ${c.name}`, () => this.saveCostCentre({ name: c.name, parent_id: top ? null : ccBy.get(k(c.parent))?.id || null }));
        if (id) { made.costCentres++; ccBy.set(k(c.name), { id, name: c.name }); }
        return false;
      });
    }
    return { made, notes, errors };
  },

  saveCostCentre({ id, name, parent_id = null }) {
    this.require(id ? 'ledger.alter' : 'ledger.create');
    name = String(name || '').trim();
    if (!name) throw new BookError('Give the cost centre a name.');
    if (this.get('SELECT id FROM cost_centres WHERE name = ? COLLATE NOCASE AND id <> ?', [name, id || 0])) throw new BookError(`Cost centre "${name}" already exists.`);
    if (id && parent_id && Number(parent_id) === Number(id)) throw new BookError('A cost centre cannot be under itself.');
    return this.tx(() => {
      if (id) { this.run('UPDATE cost_centres SET name = ?, parent_id = ? WHERE id = ?', [name, parent_id || null, id]); this.audit('update', 'cost_centre', id, null, { name }); return id; }
      const nid = this.run('INSERT INTO cost_centres (name, parent_id) VALUES (?, ?)', [name, parent_id || null]);
      this.audit('create', 'cost_centre', nid, null, { name });
      return nid;
    });
  },
  deleteCostCentre(id) {
    this.require('ledger.alter');
    if (this.get('SELECT 1 FROM entries WHERE cost_centre_id = ? LIMIT 1', [id])) throw new BookError('This cost centre is used on vouchers.');
    if (this.get('SELECT 1 FROM cost_centres WHERE parent_id = ? LIMIT 1', [id])) throw new BookError('Other cost centres are under it.');
    this.tx(() => this.run('DELETE FROM cost_centres WHERE id = ?', [id]));
  },
  /** income and expense by cost centre for a period: { centres: [{ id, name, income, expense, net, ledgers }], unallocated } */
  costCentreReport(from, to) {
    const rows = this.all(
      `SELECT e.cost_centre_id AS cc, e.ledger_id, SUM(e.amount) AS amount FROM entries e JOIN vouchers v ON v.id = e.voucher_id
       WHERE v.cancelled = 0 AND v.date BETWEEN ? AND ? GROUP BY e.cost_centre_id, e.ledger_id`, [from, to],
    ).filter((r) => this.ledgerIn(r.ledger_id, 'Sales Accounts', 'Direct Incomes', 'Indirect Incomes', 'Purchase Accounts', 'Direct Expenses', 'Indirect Expenses'));
    const by = new Map();
    for (const r of rows) {
      const k = r.cc || 0, o = by.get(k) || { id: k, name: k ? this.get('SELECT name FROM cost_centres WHERE id = ?', [k])?.name || '?' : 'Not allocated', income: 0, expense: 0, ledgers: [] };
      const inc = this.ledgerIn(r.ledger_id, 'Sales Accounts', 'Direct Incomes', 'Indirect Incomes');
      if (inc) o.income += -r.amount; else o.expense += r.amount;
      o.ledgers.push({ name: this.ledger(r.ledger_id).name, amount: inc ? -r.amount : r.amount, income: inc });
      by.set(k, o);
    }
    return [...by.values()].map((o) => ({ ...o, net: o.income - o.expense })).sort((a, b) => (a.id === 0) - (b.id === 0) || a.name.localeCompare(b.name));
  },

  // ---------- TDS ----------
  setLedgerTds(id, rate, nature) {
    this.require('ledger.alter');
    const r = Number(rate) || 0;
    if (r < 0 || r > 50) throw new BookError('TDS rate should be between 0 and 50%.');
    this.tx(() => { this.run('UPDATE ledgers SET tds_rate = ?, tds_nature = ? WHERE id = ?', [r, String(nature || '').trim(), id]); this.audit('update', 'ledger', id, null, { tds_rate: r, tds_nature: nature }); });
  },
  tdsLedger() {
    const have = this.ledgerByName('TDS Payable');
    if (have) return have.id;
    return this.saveLedger({ name: 'TDS Payable', group_id: this.groupByName('Duties & Taxes').id });
  },
  /** TDS deducted in a period: every Cr to TDS Payable, with the party paid and the head it was for */
  tdsRegister(from, to) {
    const tds = this.ledgerByName('TDS Payable');
    if (!tds) return { rows: [], total: 0, paid: 0 };
    const rows = this.all(
      `SELECT v.id, v.date, v.type, v.number, v.vtype_id, v.narration, v.party_id, -e.amount AS tds FROM entries e JOIN vouchers v ON v.id = e.voucher_id
       WHERE e.ledger_id = ? AND v.cancelled = 0 AND v.date BETWEEN ? AND ? ORDER BY v.date, v.id`, [tds.id, from, to],
    ).map((r) => {
      const lines = this.all('SELECT e.ledger_id, e.amount FROM entries e WHERE e.voucher_id = ? AND e.ledger_id <> ?', [r.id, tds.id]);
      const head = lines.filter((l) => l.amount > 0).sort((a, b) => b.amount - a.amount)[0];
      const party = lines.find((l) => l.amount < 0 && this.isPartyLedger?.(l.ledger_id)) || lines.find((l) => l.amount < 0);
      const hl = head && this.ledger(head.ledger_id);
      return { ...r, head: hl?.name || '', nature: hl?.tds_nature || '', base: head?.amount || 0, party: party ? this.ledger(party.ledger_id)?.name : '', pan: party ? this.ledger(party.ledger_id)?.pan : '' };
    });
    const deducted = rows.filter((r) => r.tds > 0).reduce((s, r) => s + r.tds, 0);
    const paid = -rows.filter((r) => r.tds < 0).reduce((s, r) => s + r.tds, 0);
    return { rows, total: deducted, paid, due: this.balanceOf(tds.id, to) };
  },

  // ---------- interest on overdue bills ----------
  setLedgerInterest(id, pct) {
    this.require('ledger.alter');
    const r = Number(pct) || 0;
    if (r < 0 || r > 60) throw new BookError('Interest should be between 0 and 60% a year.');
    this.tx(() => this.run('UPDATE ledgers SET interest_pct = ? WHERE id = ?', [r, id]));
  },
  /** interest on each overdue bill up to a date, at the party's rate (or the rate given): simple interest a year */
  interestOn(asOf, { rate = null, ledgerId = null } = {}) {
    const parties = this.all('SELECT * FROM ledgers WHERE billwise = 1 AND active = 1' + (ledgerId ? ' AND id = ?' : ''), ledgerId ? [ledgerId] : [])
      .filter((l) => this.ledgerIn(l.id, 'Sundry Debtors'));
    const out = [];
    for (const l of parties) {
      const pct = rate != null ? Number(rate) : Number(l.interest_pct) || 0;
      if (!pct) continue;
      for (const b of this.billsOf(l.id, { asOf }).bills || []) {
        if (!(b.pending > 0) || !b.due || b.due >= asOf) continue;
        const days = dayDiff(b.due, asOf);
        out.push({ ledgerId: l.id, party: l.name, bill: b.bill, due: b.due, pending: b.pending, days, pct, interest: Math.round(b.pending * pct / 100 * days / 365) });
      }
    }
    return out.sort((a, b) => a.party.localeCompare(b.party) || b.days - a.days);
  },
  /** post the interest as a journal: Dr the customer, Cr "Interest Received" */
  postInterest(rows, date) {
    const by = new Map();
    for (const r of rows) by.set(r.ledgerId, (by.get(r.ledgerId) || 0) + r.interest);
    const inc = this.ledgerByName('Interest Received')?.id || this.saveLedger({ name: 'Interest Received', group_id: this.groupByName('Indirect Incomes').id });
    const ids = [];
    for (const [lid, amt] of by) {
      if (amt <= 0) continue;
      ids.push(this.saveVoucher({ type: 'journal', date, narration: `Interest on overdue bills up to ${date}`, lines: [{ ledgerId: lid, amount: amt, side: 'Dr' }, { ledgerId: inc, amount: amt, side: 'Cr' }] }));
    }
    return ids;
  },

  // ---------- print formats ----------
  printFormats() { return this.all('SELECT * FROM print_formats ORDER BY doc'); },
  printFormat(doc) { return this.get('SELECT * FROM print_formats WHERE doc = ?', [doc]) || null; },
  savePrintFormat({ doc, name = '', template = '', letterhead = '' }) {
    this.require('company.edit');
    if (!PRINT_DOCS.some(([d]) => d === doc)) throw new BookError('Choose which document this format is for.');
    if (template && template.length > 400000) throw new BookError('That format file is too big (keep it under 400 KB).');
    if (letterhead && letterhead.length > 1500000) throw new BookError('That picture is too big (keep it under about 1 MB).');
    const old = this.printFormat(doc);
    this.tx(() => {
      this.run(`INSERT OR REPLACE INTO print_formats (doc, name, template, letterhead, updated_at) VALUES (?, ?, ?, ?, datetime('now'))`,
        [doc, name || old?.name || '', template ?? old?.template ?? '', letterhead ?? old?.letterhead ?? '']);
      this.audit(old ? 'update' : 'create', 'print_format', null, null, { doc, name });
    });
  },
  deletePrintFormat(doc) {
    this.require('company.edit');
    this.tx(() => this.run('DELETE FROM print_formats WHERE doc = ?', [doc]));
  },

  // ---------- VAT return ----------
  /** the month's VAT return figures (IRD): sales and purchases split taxable / exempt, imports apart, VAT payable or credit */
  vatReturn(from, to) {
    const vatId = this.systemLedger('VAT').id;
    const q = (types) => this.all(`SELECT v.type, v.taxable, v.vat, v.total, v.party_id FROM vouchers v WHERE v.cancelled = 0 AND v.date BETWEEN ? AND ? AND v.type IN (${types.map(() => '?').join(',')})`, [from, to, ...types]);
    const sum = (rows, f) => rows.reduce((s, r) => s + (f(r) || 0), 0);
    const sales = q(['sales']), cn = q(['credit_note']), pur = q(['purchase']), dn = q(['debit_note']);
    const foreign = (r) => { const p = r.party_id && this.ledger(r.party_id); return p && p.country && p.country !== 'Nepal'; };
    const salesTaxable = sum(sales, (r) => r.vat ? r.taxable : 0) - sum(cn, (r) => r.vat ? r.taxable : 0);
    const salesExempt = sum(sales, (r) => r.vat ? 0 : r.total) - sum(cn, (r) => r.vat ? 0 : r.total);
    const outVat = sum(sales, (r) => r.vat) - sum(cn, (r) => r.vat);
    const purT = pur.filter((r) => !foreign(r)), imp = pur.filter(foreign);
    const purchaseTaxable = sum(purT, (r) => r.vat ? r.taxable : 0) - sum(dn, (r) => r.vat ? r.taxable : 0);
    const purchaseExempt = sum(purT, (r) => r.vat ? 0 : r.total) - sum(dn, (r) => r.vat ? 0 : r.total);
    const importTaxable = sum(imp, (r) => r.vat ? r.taxable : 0), importExempt = sum(imp, (r) => r.vat ? 0 : r.total);
    // input VAT: every Dr to VAT in the month that isn't on a sales-side voucher (purchases, imports through customs, expenses)
    const allIn = this.all(`SELECT v.type, e.amount FROM entries e JOIN vouchers v ON v.id = e.voucher_id WHERE e.ledger_id = ? AND v.cancelled = 0 AND v.date BETWEEN ? AND ?`, [vatId, from, to]);
    const inVat = allIn.filter((r) => !['sales', 'credit_note'].includes(r.type)).reduce((s, r) => s + r.amount, 0);
    const otherInVat = inVat - (sum(pur, (r) => r.vat) - sum(dn, (r) => r.vat));
    const prev = this.balanceOf(vatId, addDays(from, -1)); // − = payable carried, + = credit carried
    const net = outVat - inVat;
    return {
      from, to, salesTaxable, salesExempt, outVat, purchaseTaxable, purchaseExempt, importTaxable, importExempt,
      purchaseVat: sum(purT, (r) => r.vat) - sum(dn, (r) => r.vat), importVat: sum(imp, (r) => r.vat), otherInVat, inVat,
      net, creditBroughtForward: prev > 0 ? prev : 0, payable: Math.max(0, net - (prev > 0 ? prev : 0)), creditCarried: Math.max(0, (prev > 0 ? prev : 0) - net),
    };
  },
};
