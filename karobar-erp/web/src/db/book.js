// A Book is one company's set of accounts, held in an in-memory SQLite (sql.js)
// database. The caller persists `book.export()` bytes wherever it likes
// (IndexedDB in the browser, a .kkdb file on desktop).
import { DDL, SCHEMA_VERSION, MIGRATIONS, COUNTRY, DEFAULT_GROUPS, DEFAULT_LEDGERS, VOUCHER_TYPES, isTrade } from './schema.js';
import { CURRENCY, money } from '../lib/money.js';
import { can, ROLES, ACTION_TEXT, GRANTABLE, allowedFor } from './security.js';
import { fyOf, addDays, toBS } from '../lib/nepdate.js';

import { BookError } from './errors.js';
import { BillMethods } from './bills.js';
import { InventoryMethods } from './inventory.js';
import { MirrorMethods } from './mirror.js';
import { ExtraMethods } from './extras.js';
import { currencyOfCountry, CURRENCIES, PRESET_RATES, RATE_SCALE } from '../lib/currencies.js';

export { BookError };

/** Checks company details; returns them trimmed. Country is always Nepal. */
export function cleanCompany(c) {
  const t = (v) => String(v ?? '').trim();
  const out = {
    name: t(c.name), address: t(c.address), postal_code: t(c.postal_code ?? c.postalCode),
    pan: t(c.pan), phone: t(c.phone), email: t(c.email).toLowerCase(), country: t(c.country).replace(/\s+/g, ' ') || COUNTRY,
  };
  if (!out.name) throw new BookError('Company name is required.');
  if (out.country.length > 60) throw new BookError('Country name is too long.');
  const nepal = out.country.toLowerCase() === 'nepal';
  // Nepal's rules: 5-digit postal code, 9-digit PAN. Elsewhere tax IDs and postcodes take many shapes.
  if (nepal && out.postal_code && !/^\d{5}$/.test(out.postal_code)) throw new BookError('Postal code is 5 digits.');
  if (nepal && out.pan && !/^\d{9}$/.test(out.pan)) throw new BookError('PAN / VAT number is 9 digits.');
  if (!nepal && out.postal_code.length > 12) throw new BookError('Postal code is too long.');
  if (!nepal && out.pan.length > 30) throw new BookError('Tax number is too long.');
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new BookError('That email address doesn’t look right.');
  return out;
}

export class Book {
  constructor(SQL, bytes, onChange) {
    this.db = bytes ? new SQL.Database(bytes) : new SQL.Database();
    this._SQL = SQL; // to write a copy without the cloud's vouchers (mirror.js)
    this.db.run('PRAGMA foreign_keys = ON;');
    this.onChange = onChange || (() => {});
    this._groups = null;
    this.user = null; // { username, role } when security is on
  }

  // ---------- security ----------
  securityOn() {
    return this.get("SELECT value FROM meta WHERE key = 'security'")?.value === 'on';
  }
  can(action) {
    return can(this.user, action, this.roleRules());
  }
  /** Permissions the owner changed for this company: { accountant: [...], entry: [...], viewer: [...] } */
  roleRules() {
    if (this._rules === undefined) {
      try {
        const raw = JSON.parse(this.getMeta('role_rules', '{}'));
        this._rules = Object.fromEntries(Object.entries(raw)
          .filter(([role, list]) => ROLES[role] && role !== 'owner' && Array.isArray(list))
          .map(([role, list]) => [role, list.filter((a) => GRANTABLE.includes(a))]));
      } catch {
        this._rules = {};
      }
    }
    return this._rules;
  }
  /** Owner only: set what a role may do. actions = null puts the role back to its default. */
  setRoleRules(role, actions) {
    this.require('users.manage');
    if (!ROLES[role] || role === 'owner') throw new BookError('The owner can always do everything.');
    const before = allowedFor(role, this.roleRules());
    const next = { ...this.roleRules() };
    if (actions === null) delete next[role];
    else {
      const bad = actions.find((a) => !GRANTABLE.includes(a));
      if (bad) throw new BookError(`Only the owner can ${ACTION_TEXT[bad] || bad}.`);
      next[role] = GRANTABLE.filter((a) => actions.includes(a)); // fixed order, no repeats
    }
    this.tx(() => {
      this.setMeta('role_rules', JSON.stringify(next));
      this._rules = undefined;
      this.audit('update', 'role', null, { role, can: before }, { role, can: allowedFor(role, next) });
    });
  }
  require(action) {
    if (!this.securityOn()) return;
    if (!this.user) throw new BookError('Log in first.');
    if (!this.can(action)) {
      throw new BookError(`${ROLES[this.user.role].label} users can’t ${ACTION_TEXT[action] || action}.`);
    }
  }
  users() {
    return this.all('SELECT * FROM users ORDER BY active DESC, role, username COLLATE NOCASE');
  }
  userByName(name) {
    return this.get('SELECT * FROM users WHERE username = ? COLLATE NOCASE', [String(name).trim()]);
  }
  /** Sign in as a user already unlocked by the vault. */
  signIn(username) {
    const u = this.userByName(username);
    if (!u || !u.active) throw new BookError('This user is switched off.');
    this.user = { username: u.username, role: u.role };
    return this.user;
  }
  static checkUsername(name) {
    const n = String(name || '').trim();
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(n)) throw new BookError('Username: 3 to 30 letters, numbers, dot, dash or underscore.');
    return n;
  }
  /** Turn security on: the first user is the owner. The caller encrypts the file. */
  enableSecurity(ownerName) {
    if (this.securityOn()) throw new BookError('Security is already on.');
    const name = Book.checkUsername(ownerName);
    this.tx(() => {
      const ex = this.userByName(name);
      if (ex) this.run("UPDATE users SET role='owner', active=1 WHERE id=?", [ex.id]);
      else this.run("INSERT INTO users (username, role) VALUES (?, 'owner')", [name]);
      this.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('security', 'on')");
      this.user = { username: name, role: 'owner' };
      this.audit('create', 'security', null, null, { owner: name });
    });
  }
  disableSecurity() {
    this.require('users.manage');
    this.tx(() => {
      this.run("UPDATE meta SET value = 'off' WHERE key = 'security'");
      this.audit('update', 'security', null, { security: 'on' }, { security: 'off' });
    });
    this.user = null;
  }
  addUser(username, role) {
    this.require('users.manage');
    const name = Book.checkUsername(username);
    if (!ROLES[role]) throw new BookError('Choose a role.');
    const ex = this.userByName(name);
    if (ex && ex.active) throw new BookError(`User “${name}” already exists.`);
    this.tx(() => {
      if (ex) this.run('UPDATE users SET role=?, active=1 WHERE id=?', [role, ex.id]);
      else this.run('INSERT INTO users (username, role) VALUES (?, ?)', [name, role]);
      this.audit('create', 'user', null, null, { username: name, role });
    });
    return name;
  }
  setUserRole(username, role) {
    this.require('users.manage');
    const u = this.userByName(username);
    if (!u) throw new BookError('No such user.');
    if (!ROLES[role]) throw new BookError('Choose a role.');
    if (u.role === 'owner' && role !== 'owner' && this.ownerCount() < 2) throw new BookError('There must always be at least one owner.');
    this.tx(() => {
      this.run('UPDATE users SET role=? WHERE id=?', [role, u.id]);
      this.audit('update', 'user', u.id, { role: u.role }, { role });
    });
  }
  /** Switch a user off (they keep their history in the audit trail). The caller removes their key. */
  deactivateUser(username) {
    this.require('users.manage');
    const u = this.userByName(username);
    if (!u) throw new BookError('No such user.');
    if (u.role === 'owner' && this.ownerCount() < 2) throw new BookError('There must always be at least one owner.');
    if (this.user && u.username.toLowerCase() === this.user.username.toLowerCase()) throw new BookError('You can’t switch yourself off.');
    this.tx(() => {
      this.run('UPDATE users SET active=0 WHERE id=?', [u.id]);
      this.audit('update', 'user', u.id, { active: 1 }, { active: 0 });
    });
  }
  ownerCount() {
    return this.get("SELECT COUNT(*) AS n FROM users WHERE role='owner' AND active=1").n;
  }
  noteAudit(action, entity, after) {
    this.tx(() => this.audit(action, entity, null, null, after));
  }

  // ---------- low level ----------
  all(sql, params = []) {
    const st = this.db.prepare(sql);
    try {
      st.bind(params);
      const rows = [];
      while (st.step()) rows.push(st.getAsObject());
      return rows;
    } finally {
      st.free();
    }
  }
  get(sql, params = []) {
    return this.all(sql, params)[0] || null;
  }
  run(sql, params = []) {
    this.db.run(sql, params);
    return this.get('SELECT last_insert_rowid() AS id').id;
  }
  /** Run fn in one transaction. Nested calls join the outer one, so a batch is all-or-nothing. */
  tx(fn) {
    if (this._txDepth) {
      this._txDepth++;
      try { return fn(); } finally { this._txDepth--; }
    }
    this.db.run('BEGIN');
    this._txDepth = 1;
    let out;
    try {
      out = fn();
      this.db.run('COMMIT');
    } catch (e) {
      this.db.run('ROLLBACK');
      this._groups = null;
      this._vtypes = null;
      this._rules = undefined;
      throw e;
    } finally {
      this._txDepth = 0;
    }
    this._groups = null;
    this.onChange();
    return out;
  }
  audit(action, entity, id, before, after) {
    this.run('INSERT INTO audit_log (action, entity, entity_id, before, after, user) VALUES (?,?,?,?,?,?)', [
      action, entity, id,
      before == null ? null : JSON.stringify(before),
      after == null ? null : JSON.stringify(after),
      this.user?.username || null,
    ]);
    this.auditHooks?.forEach((f) => f(action, entity, id, before, after)); // the cloud item and ledger syncs listen here
  }
  export() {
    return this._mirror ? this.exportPlain() : this.db.export(); // the cloud's copies are never saved into the file
  }
  close() {
    this.db.close();
  }

  // ---------- setup ----------
  static create(SQL, company, onChange) {
    const c = cleanCompany(company);
    const b = new Book(SQL, null, onChange);
    b.db.run(DDL);
    b.tx(() => {
      b.run('INSERT INTO meta (key, value) VALUES (?, ?)', ['schema_version', String(SCHEMA_VERSION)]);
      b.run(
        `INSERT INTO company (id, name, country, address, postal_code, pan, phone, email, vat_registered, vat_rate, books_from)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [c.name, c.country, c.address, c.postal_code, c.pan, c.phone, c.email,
          company.vatRegistered === false ? 0 : 1, company.vatRate ?? 13, company.booksFrom],
      );
      if (c.country !== 'Nepal') { // the money symbol of the company's own country
        const code = currencyOfCountry(c.country);
        b.run('UPDATE company SET currency_symbol = ? WHERE id = 1', [(code && CURRENCIES[code]?.symbol) || code || '¤']);
      }
      const ids = {};
      for (const [name, parent, nature, gross, sort] of DEFAULT_GROUPS) {
        ids[name] = b.run('INSERT INTO groups (name, parent_id, nature, gross, sort, system) VALUES (?,?,?,?,?,1)', [
          name, parent ? ids[parent] : null, nature, gross, sort,
        ]);
      }
      for (const [name, group] of DEFAULT_LEDGERS) {
        b.run('INSERT INTO ledgers (name, group_id, system) VALUES (?,?,1)', [name, ids[group]]);
      }
      for (const [base, t] of Object.entries(VOUCHER_TYPES)) {
        b.run('INSERT INTO voucher_types (name, base, prefix, system) VALUES (?,?,?,1)', [t.label, base, t.prefix]);
      }
      b.seedMainGodown();
      b.seedUnits();
      b.seedRates();
      b.audit('create', 'company', 1, null, company);
    });
    return b;
  }

  static open(SQL, bytes, onChange) {
    const b = new Book(SQL, bytes, onChange);
    const v = b.get("SELECT value FROM meta WHERE key='schema_version'");
    if (!v) throw new BookError('This file is not a Karobar Khata company.');
    const ver = Number(v.value);
    if (ver > SCHEMA_VERSION) throw new BookError('This company was made by a newer version of Karobar Khata. Update the app to open it.');
    if (ver < SCHEMA_VERSION) b.migrate(ver);
    return b;
  }

  /** Upgrade an older company file in place, one version at a time. */
  migrate(from) {
    // a step that rebuilds a table needs foreign keys off, and that can only change outside a transaction
    const rebuild = Object.entries(MIGRATIONS).some(([v, m]) => Number(v) > from && m.rebuild);
    if (rebuild) this.db.run('PRAGMA foreign_keys = OFF;');
    try {
      this.migrateSteps(from);
      if (rebuild && this.all('PRAGMA foreign_key_check').length) throw new BookError('This company file could not be upgraded: its links do not check out.');
    } finally {
      if (rebuild) this.db.run('PRAGMA foreign_keys = ON;');
    }
  }
  migrateSteps(from) {
    this.tx(() => {
      for (let v = from + 1; v <= SCHEMA_VERSION; v++) {
        const m = MIGRATIONS[v] || [];
        for (const sql of (Array.isArray(m) ? m : m.sql())) {
          const add = sql.match(/^ALTER TABLE (\w+) ADD COLUMN (\w+)/i);
          if (add && this.all(`PRAGMA table_info(${add[1]})`).some((c) => c.name === add[2])) continue;
          this.db.exec(sql);
        }
        if (m.seedVoucherTypes) this.seedBaseVoucherTypes();
        if (m.seedGodown) { this.seedMainGodown(); this.seedUnits(); }
        if (m.seedRates) this.seedRates();
        if (m.billwiseParties) {
          for (const l of this.all('SELECT id FROM ledgers')) {
            if (!this.isPartyLedger(l.id)) continue;
            this.run('UPDATE ledgers SET billwise = 1 WHERE id = ?', [l.id]);
            this.rebuildBills(l.id);
          }
        }
        this.run("UPDATE meta SET value = ? WHERE key = 'schema_version'", [String(v)]);
      }
      this.audit('update', 'schema', null, { version: from }, { version: SCHEMA_VERSION });
    });
  }

  /** Give every kind of voucher its built-in type. If the company already used the name or prefix
   *  for a type of its own, the built-in one gets a free variant instead (CN2, Credit Note 2 ...). */
  seedBaseVoucherTypes() {
    for (const [base, t] of Object.entries(VOUCHER_TYPES)) {
      if (this.get('SELECT 1 FROM voucher_types WHERE base = ? AND system = 1', [base])) continue;
      const free = (col, v) => !this.get(`SELECT 1 FROM voucher_types WHERE ${col} = ? COLLATE NOCASE`, [v]);
      let n = 1, name = t.label, prefix = t.prefix;
      while (!free('name', name) || !free('prefix', prefix)) { n++; name = `${t.label} ${n}`; prefix = `${t.prefix}${n}`; }
      this.run('INSERT INTO voucher_types (name, base, prefix, system) VALUES (?,?,?,1)', [name, base, prefix]);
    }
    this._vtypes = null;
  }

  /** Known fixed rates (INR) from the first day of the books */
  seedRates() {
    const from = this.company().books_from;
    for (const [code, r] of Object.entries(PRESET_RATES)) {
      this.run('INSERT OR IGNORE INTO currency_rates (code, date, rate) VALUES (?,?,?)', [code, from, Math.round(r * RATE_SCALE)]);
    }
  }

  // ---------- foreign currency (shown beside NPR for parties abroad) ----------
  /** The currency a ledger's party uses, or null when it is in Nepal */
  currencyOf(ledgerId) {
    const l = ledgerId ? this.ledger(ledgerId) : null;
    return l ? currencyOfCountry(l.country) : null;
  }
  /** NPR per unit (x 10000) on a day: the latest rate on or before it, else the earliest one set */
  rateOn(code, date) {
    return (this.get('SELECT rate FROM currency_rates WHERE code = ? AND date <= ? ORDER BY date DESC LIMIT 1', [code, date])
      || this.get('SELECT rate FROM currency_rates WHERE code = ? ORDER BY date LIMIT 1', [code]))?.rate ?? null;
  }
  /** A paisa amount in a ledger's foreign currency on a day: { code, units, rate } or null */
  foreignOf(ledgerId, paisa, date) {
    const code = this.currencyOf(ledgerId);
    if (!code) return null;
    const rate = this.rateOn(code, date);
    return { code, rate, units: rate ? (paisa / 100) / (rate / RATE_SCALE) : null };
  }
  rates() {
    return this.all('SELECT * FROM currency_rates ORDER BY code, date DESC');
  }
  /** rate: NPR per 1 unit, as a number (1.6) */
  saveRate(code, date, rate) {
    this.require('ledger.alter');
    if (!CURRENCIES[code]) throw new BookError('Choose a currency.');
    if (!date) throw new BookError('Enter a valid date.');
    const r = Math.round(Number(rate) * RATE_SCALE);
    if (!Number.isFinite(r) || r <= 0) throw new BookError('The rate is NPR for 1 unit, more than zero (like 1.60 for INR).');
    if (r > 100000 * RATE_SCALE) throw new BookError('That rate looks too big.');
    this.tx(() => {
      const before = this.get('SELECT * FROM currency_rates WHERE code = ? AND date = ?', [code, date]);
      this.run('INSERT OR REPLACE INTO currency_rates (code, date, rate) VALUES (?,?,?)', [code, date, r]);
      this.audit(before ? 'update' : 'create', 'rate', null, before, { code, date, rate: r });
    });
  }
  deleteRate(id) {
    this.require('ledger.alter');
    this.tx(() => {
      const before = this.get('SELECT * FROM currency_rates WHERE id = ?', [id]);
      this.run('DELETE FROM currency_rates WHERE id = ?', [id]);
      this.audit('delete', 'rate', id, before, null);
    });
  }

  /** A few common units so the first item needs no setup */
  seedUnits() {
    for (const [symbol, name, decimals] of [['pcs', 'Pieces', 0], ['set', 'Sets', 0], ['ltr', 'Litres', 2], ['kg', 'Kilograms', 3]]) {
      this.run('INSERT OR IGNORE INTO units (symbol, name, decimals) VALUES (?,?,?)', [symbol, name, decimals]);
    }
  }

  // ---------- company ----------
  company() {
    return this.get('SELECT * FROM company WHERE id = 1');
  }
  updateCompany(patch) {
    this.require('company.edit');
    const before = this.company();
    const merged = { ...before, ...patch };
    const c = { ...merged, ...cleanCompany(merged) };
    const rate = Number(c.vat_rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new BookError('VAT rate must be between 0 and 100.');
    const symbol = String(c.currency_symbol || 'Rs.').trim();
    if (c.country === 'Nepal' && !CURRENCY.symbols.includes(symbol)) throw new BookError('Choose Rs., NRs or रु as the currency symbol.');
    if (!symbol || symbol.length > 6) throw new BookError('The currency symbol is 1 to 6 characters.');
    this.tx(() => {
      this.run(
        'UPDATE company SET name=?, country=?, address=?, postal_code=?, pan=?, phone=?, email=?, vat_registered=?, vat_rate=?, currency_symbol=? WHERE id=1',
        [c.name, c.country, c.address, c.postal_code, c.pan, c.phone, c.email, c.vat_registered ? 1 : 0, rate, symbol],
      );
      this.audit('update', 'company', 1, before, c);
    });
  }

  // ---------- groups ----------
  groups() {
    if (!this._groups) {
      const rows = this.all('SELECT * FROM groups ORDER BY sort, name');
      const byId = new Map(rows.map((g) => [g.id, { ...g, children: [] }]));
      for (const g of byId.values()) {
        if (g.parent_id) byId.get(g.parent_id).children.push(g);
      }
      for (const g of byId.values()) {
        let r = g;
        while (r.parent_id) r = byId.get(r.parent_id);
        g.root_id = r.id;
        g.depth = 0;
        for (let p = g; p.parent_id; p = byId.get(p.parent_id)) g.depth++;
      }
      this._groups = byId;
    }
    return this._groups;
  }
  group(id) {
    return this.groups().get(id) || null;
  }
  groupByName(name) {
    return [...this.groups().values()].find((g) => g.name.toLowerCase() === name.toLowerCase()) || null;
  }
  /** ids of a group and every group under it */
  groupSubtree(id) {
    const out = [];
    const walk = (g) => { out.push(g.id); g.children.forEach(walk); };
    walk(this.group(id));
    return out;
  }
  /** true when ledger's group is `name` or below it */
  ledgerIn(ledgerId, ...groupNames) {
    const l = this.ledger(ledgerId);
    if (!l) return false;
    for (const name of groupNames) {
      const g = this.groupByName(name);
      if (g && this.groupSubtree(g.id).includes(l.group_id)) return true;
    }
    return false;
  }
  /** Why a group can't be deleted, or null if it can. Like Tally: only an empty group of your own. */
  groupDeleteBlock(id) {
    const g = this.group(id);
    if (!g) return 'Group not found.';
    if (g.system) return `${g.name} is a built-in group and can’t be deleted.`;
    if (g.children.length) return `${g.name} has ${g.children.length} group${g.children.length === 1 ? '' : 's'} under it (${g.children.map((c) => c.name).join(', ')}). Delete or move ${g.children.length === 1 ? 'it' : 'them'} first.`;
    const n = this.get('SELECT COUNT(*) AS n FROM ledgers WHERE group_id = ?', [id]).n;
    if (n) return `${g.name} has ${n} ledger${n === 1 ? '' : 's'} in it. Move ${n === 1 ? 'it' : 'them'} to another group first.`;
    return null;
  }
  deleteGroup(id) {
    this.require('group.edit');
    const why = this.groupDeleteBlock(id);
    if (why) throw new BookError(why);
    return this.tx(() => {
      const before = this.get('SELECT * FROM groups WHERE id = ?', [id]);
      this.run('DELETE FROM groups WHERE id = ?', [id]);
      this._groups = null;
      this.audit('delete', 'group', id, before, null);
    });
  }
  saveGroup({ id, name, parent_id }) {
    this.require('group.edit');
    name = String(name || '').trim();
    if (!name) throw new BookError('Group name is required.');
    const parent = this.group(Number(parent_id));
    if (!parent) throw new BookError('Choose the group this one sits under.');
    const clash = this.get('SELECT id FROM groups WHERE name = ? COLLATE NOCASE AND id IS NOT ?', [name, id ?? null]);
    if (clash) throw new BookError(`A group named "${name}" already exists.`);
    return this.tx(() => {
      if (id) {
        const before = this.group(id);
        if (before.system) throw new BookError('Built-in groups cannot be changed.');
        if (this.groupSubtree(id).includes(parent.id)) throw new BookError('A group cannot sit under itself.');
        this.run('UPDATE groups SET name=?, parent_id=?, nature=?, gross=? WHERE id=?', [name, parent.id, parent.nature, parent.gross, id]);
        this.audit('update', 'group', id, { name: before.name, parent_id: before.parent_id }, { name, parent_id: parent.id });
        return id;
      }
      const nid = this.run('INSERT INTO groups (name, parent_id, nature, gross, sort) VALUES (?,?,?,?,?)', [
        name, parent.id, parent.nature, parent.gross, parent.sort,
      ]);
      this.audit('create', 'group', nid, null, { name, parent_id: parent.id });
      return nid;
    });
  }

  // ---------- ledgers ----------
  ledgers() {
    return this.all('SELECT * FROM ledgers ORDER BY name COLLATE NOCASE');
  }
  ledger(id) {
    return this.get('SELECT * FROM ledgers WHERE id = ?', [id]);
  }
  ledgerByName(name) {
    return this.get('SELECT * FROM ledgers WHERE name = ? COLLATE NOCASE', [name]);
  }
  systemLedger(name) {
    const l = this.get('SELECT * FROM ledgers WHERE name = ? AND system = 1', [name]);
    if (l) return l;
    // a built-in ledger may have been renamed (Purchase -> "Purchase A/c", as Tally users do): find it by its group
    const group = DEFAULT_LEDGERS.find(([n]) => n === name)?.[1];
    const byGroup = group && this.get(
      'SELECT l.* FROM ledgers l JOIN groups g ON g.id = l.group_id WHERE l.system = 1 AND g.name = ? ORDER BY l.id LIMIT 1', [group]);
    if (byGroup) return byGroup;
    throw new BookError(`Built-in ledger "${name}" is missing.`);
  }
  isCashOrBank(ledgerId) {
    return this.ledgerIn(ledgerId, 'Cash-in-Hand', 'Bank Accounts', 'Bank OD A/c');
  }
  /**
   * billwise / credit_days / check_credit: Tally's "maintain balances bill-by-bill", "default credit period"
   * and "check for credit days during voucher entry". A new party ledger keeps bills by default.
   */
  saveLedger({ id, name, group_id, opening = 0, pan = '', address = '', phone = '', billwise, credit_days, check_credit, country, active, province, mailing_name, tds_rate, tds_nature, interest_pct }) {
    this.require(id ? 'ledger.alter' : 'ledger.create');
    name = String(name || '').trim();
    if (!name) throw new BookError('Ledger name is required.');
    if (!this.group(Number(group_id))) throw new BookError('Choose a group for the ledger.');
    if (!Number.isInteger(opening)) throw new BookError('Opening balance is not a valid amount.');
    const clash = this.get('SELECT id FROM ledgers WHERE name = ? COLLATE NOCASE AND id IS NOT ?', [name, id ?? null]);
    if (clash) throw new BookError(`A ledger named "${name}" already exists.`);
    const before = id ? this.ledger(id) : null;
    const partyGroup = ['Sundry Debtors', 'Sundry Creditors'].some((g) => this.groupSubtree(this.groupByName(g).id).includes(Number(group_id)));
    const bw = billwise === undefined ? (before ? !!before.billwise : partyGroup) : !!billwise;
    const days = credit_days === undefined || credit_days === '' || credit_days === null ? (before?.credit_days || 0) : Number(credit_days);
    if (!Number.isInteger(days) || days < 0 || days > 3650) throw new BookError('Credit period is a number of days, 0 to 3650.');
    const check = check_credit === undefined ? !!before?.check_credit : !!check_credit;
    const ctry = String(country ?? before?.country ?? 'Nepal').trim().replace(/\s+/g, ' ') || 'Nepal';
    if (ctry.length > 60) throw new BookError('Country name is too long.');
    const inUse = active === undefined ? (before ? !!before.active : true) : !!active;
    if (!inUse && (!before || before.active)) {
      // switching off: only a ledger of your own with nothing left on it
      if (!before) throw new BookError('A new ledger starts in use.');
      if (before.system) throw new BookError(`${before.name} is a built-in ledger and stays in use.`);
      const bal = this.balanceOf(id, '9999-12-31') - before.opening + opening;
      if (bal) throw new BookError(`${name} still has a balance of ${money(Math.abs(bal))} ${bal > 0 ? 'Dr' : 'Cr'}. Clear it first, then mark it not in use.`);
    }
    const prov = String(province ?? before?.province ?? '').trim().slice(0, 60);
    const mail = String(mailing_name ?? before?.mailing_name ?? '').trim().slice(0, 120);
    const tds = tds_rate === undefined || tds_rate === '' ? (before?.tds_rate || 0) : Number(tds_rate);
    if (!(tds >= 0 && tds <= 50)) throw new BookError('TDS rate should be between 0 and 50%.');
    const tdsNat = String(tds_nature ?? before?.tds_nature ?? '').trim().slice(0, 60);
    const intr = interest_pct === undefined || interest_pct === '' ? (before?.interest_pct || 0) : Number(interest_pct);
    if (!(intr >= 0 && intr <= 60)) throw new BookError('Interest should be between 0 and 60% a year.');
    const row = { name, group_id: Number(group_id), opening, pan, address, phone, billwise: bw ? 1 : 0, credit_days: days, check_credit: check ? 1 : 0, country: ctry, active: inUse ? 1 : 0, province: prov, mailing_name: mail, tds_rate: tds, tds_nature: tdsNat, interest_pct: intr };
    return this.tx(() => {
      if (id) {
        if (before.system && before.group_id !== row.group_id) throw new BookError('Built-in ledgers cannot move to another group.');
        this.run('UPDATE ledgers SET name=?, group_id=?, opening=?, pan=?, address=?, phone=?, billwise=?, credit_days=?, check_credit=?, country=?, active=?, province=?, mailing_name=?, tds_rate=?, tds_nature=?, interest_pct=? WHERE id=?', [
          name, row.group_id, opening, pan, address, phone, row.billwise, days, row.check_credit, ctry, row.active, prov, mail, tds, tdsNat, intr, id,
        ]);
        // switched on: rebuild its bills from history; switched off: its bills go
        if (row.billwise && !before.billwise) this.rebuildBills(id);
        if (!row.billwise && before.billwise) this.run('DELETE FROM bill_allocs WHERE ledger_id = ?', [id]);
        this.audit('update', 'ledger', id, before, row);
        return id;
      }
      const nid = this.run('INSERT INTO ledgers (name, group_id, opening, pan, address, phone, billwise, credit_days, check_credit, country, province, mailing_name, tds_rate, tds_nature, interest_pct) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
        name, row.group_id, opening, pan, address, phone, row.billwise, days, row.check_credit, ctry, prov, mail, tds, tdsNat, intr,
      ]);
      this.audit('create', 'ledger', nid, null, row);
      return nid;
    });
  }
  /**
   * Create or alter many ledgers at once (Tally's Multiple Ledgers). All or nothing:
   * if any row is wrong nothing is saved, and the error lists every bad row.
   * rows: [{ id?, name, group_id, opening, pan }] ; untouched rows can be left out.
   */
  saveLedgers(rows) {
    return this.saveMany(rows, (r) => {
      const before = r.id ? this.ledger(r.id) : null;
      if (r.id && !before) throw new BookError('Ledger not found.');
      return this.saveLedger({ ...(before || {}), ...r, pan: String(r.pan ?? before?.pan ?? '').trim() });
    });
  }
  /** Create or alter many groups at once (Tally's Multiple Groups). rows: [{ id?, name, parent_id }] */
  saveGroups(rows) {
    return this.saveMany(rows, (r) => this.saveGroup(r));
  }
  saveMany(rows, saveOne) {
    const errors = [];
    let created = 0, altered = 0;
    this.tx(() => {
      rows.forEach((r, i) => {
        try {
          saveOne(r);
          if (r.id) altered++; else created++;
        } catch (e) {
          if (!(e instanceof BookError)) throw e;
          errors.push({ row: i, key: r.key, message: e.message });
        }
      });
      if (errors.length) {
        const err = new BookError(errors.length === 1 ? `Row ${errors[0].row + 1}: ${errors[0].message}` : `${errors.length} rows need fixing. Nothing was saved.`);
        err.rows = errors;
        throw err;
      }
    });
    return { created, altered };
  }
  /** Running balance of a ledger up to and including a date (signed paisa). */
  balanceOf(id, asOf) {
    const l = this.ledger(id);
    if (!l) return 0;
    const m = this.get(
      `SELECT COALESCE(SUM(e.amount),0) AS s FROM entries e JOIN vouchers v ON v.id = e.voucher_id
       WHERE e.ledger_id = ? AND v.cancelled = 0 AND v.date <= ?`, [id, asOf],
    ).s;
    return l.opening + m;
  }
  /** Why a ledger can't be deleted, or null if it can. Like Tally: only a ledger no voucher has ever used. */
  ledgerDeleteBlock(id) {
    const l = this.ledger(id);
    if (!l) return 'Ledger not found.';
    if (l.system) return `${l.name} is a built-in ledger and can’t be deleted.`;
    const used = this.get(
      `SELECT COUNT(DISTINCT v.id) AS n, SUM(v.cancelled) AS c FROM vouchers v
       WHERE v.party_id = ? OR v.id IN (SELECT voucher_id FROM entries WHERE ledger_id = ?)`, [id, id]);
    if (used.n) return `${l.name} is used in ${used.n} voucher${used.n === 1 ? '' : 's'}${used.c ? ` (${used.c} cancelled)` : ''}, so it stays to keep your history intact. You can mark it not in use instead.`;
    if (l.opening) return `${l.name} has an opening balance. Set it to zero first, so your opening balances still match.`;
    const it = this.get('SELECT COUNT(*) AS n, MIN(name) AS name FROM stock_items WHERE sales_ledger_id = ? OR purchase_ledger_id = ?', [id, id]);
    if (it.n) return `${l.name} is the default ledger of ${it.n === 1 ? it.name : `${it.n} stock items`}. Change ${it.n === 1 ? 'that item' : 'them'} first.`;
    return null;
  }
  deleteLedger(id) {
    this.require('ledger.alter');
    const why = this.ledgerDeleteBlock(id);
    if (why) throw new BookError(why);
    return this.tx(() => {
      const before = this.ledger(id);
      this.run('DELETE FROM opening_bills WHERE ledger_id = ?', [id]);
      this.run('DELETE FROM ledgers WHERE id = ?', [id]);
      this.audit('delete', 'ledger', id, before, null);
    });
  }
  ledgerUsage(id) {
    return this.get(
      `SELECT COUNT(DISTINCT e.voucher_id) AS n FROM entries e JOIN vouchers v ON v.id = e.voucher_id
       WHERE e.ledger_id = ? AND v.cancelled = 0`, [id],
    ).n;
  }

  // ---------- voucher types ----------
  /** All voucher types, base order (Contra, Payment ... Purchase), the base's own type first */
  voucherTypes({ base = null, activeOnly = false } = {}) {
    if (!this._vtypes) {
      const order = Object.keys(VOUCHER_TYPES);
      this._vtypes = this.all('SELECT * FROM voucher_types')
        .sort((a, b) => order.indexOf(a.base) - order.indexOf(b.base) || b.system - a.system || a.name.localeCompare(b.name));
    }
    return this._vtypes.filter((t) => (!base || t.base === base) && (!activeOnly || t.active));
  }
  voucherType(id) {
    return this.voucherTypes().find((t) => t.id === id) || null;
  }
  /** Kinds of voucher offered for entry: a switched-off optional kind with no type of its own in use is left out */
  kindsInUse() {
    return Object.keys(VOUCHER_TYPES).filter((k) => this.voucherTypes({ base: k, activeOnly: true }).length > 0);
  }
  /** The predefined type of a base (Sales for 'sales') */
  baseVtype(base) {
    return this.voucherTypes().find((t) => t.base === base && t.system);
  }
  vtypeOf(v) {
    return (v.vtype_id && this.voucherType(v.vtype_id)) || this.baseVtype(v.type);
  }
  vtypeUsage(id) {
    return this.get('SELECT COUNT(*) AS n FROM vouchers WHERE vtype_id = ?', [id]).n;
  }
  /** Save a voucher type. Prefix, digits and starting number lock once the type has vouchers,
   *  so numbers already printed on bills never change. */
  saveVoucherType(input) {
    this.require('vtype.edit');
    const name = String(input.name || '').trim().replace(/\s+/g, ' ');
    const prefix = String(input.prefix || '').trim().toUpperCase();
    const width = Number(input.width ?? 4);
    const startNo = Number(input.startNo ?? 1);
    const narration = String(input.narration || '').trim();
    if (!name) throw new BookError('Give the voucher type a name.');
    if (name.length > 40) throw new BookError('Keep the name under 40 characters.');
    if (!/^[A-Z0-9][A-Z0-9/-]{0,13}$/.test(prefix)) throw new BookError('Prefix is 1–14 letters or digits (/ and - allowed), like CS or BR-SI.');
    if (!Number.isInteger(width) || width < 1 || width > 8) throw new BookError('Digits must be between 1 and 8.');
    if (!Number.isInteger(startNo) || startNo < 1 || startNo > 99999999) throw new BookError('Starting number must be 1 or more.');
    const clash = this.get('SELECT name FROM voucher_types WHERE (name = ? OR prefix = ?) AND id != ?', [name, prefix, input.id || 0]);
    if (clash) throw new BookError(clash.name.toLowerCase() === name.toLowerCase() ? `There is already a voucher type called ${clash.name}.` : `${clash.name} already uses the prefix ${prefix}.`);
    return this.tx(() => {
      let id = input.id;
      if (id) {
        const before = this.voucherType(id);
        if (!before) throw new BookError('Voucher type not found.');
        if (before.system && name.toLowerCase() !== before.name.toLowerCase()) throw new BookError(`${before.name} is a predefined type; its name can’t change.`);
        if (before.system && input.active === false && !VOUCHER_TYPES[before.base].optional) throw new BookError(`${before.name} is a predefined type and can’t be switched off.`);
        if (input.base && input.base !== before.base) throw new BookError('The kind of voucher can’t change after the type is made.');
        const used = this.vtypeUsage(id);
        if (used && (prefix !== before.prefix || width !== before.width || startNo !== before.start_no)) {
          throw new BookError(`${before.name} already has ${used} voucher${used === 1 ? '' : 's'}, so its prefix, digits and starting number are locked.`);
        }
        this.run('UPDATE voucher_types SET name=?, prefix=?, width=?, start_no=?, narration=?, active=? WHERE id=?',
          [name, prefix, width, startNo, narration, input.active === false ? 0 : 1, id]);
        this._vtypes = null;
        this.audit('update', 'voucher_type', id, before, this.voucherType(id));
      } else {
        if (!VOUCHER_TYPES[input.base]) throw new BookError('Choose what kind of voucher this is.');
        id = this.run('INSERT INTO voucher_types (name, base, prefix, width, start_no, narration, active) VALUES (?,?,?,?,?,?,?)',
          [name, input.base, prefix, width, startNo, narration, input.active === false ? 0 : 1]);
        this._vtypes = null;
        this.audit('create', 'voucher_type', id, null, this.voucherType(id));
      }
      return id;
    });
  }

  // ---------- vouchers ----------
  /** Next number for a voucher type in a fiscal year. Accepts a type id or a base ('sales'). */
  nextNumber(vtype, fy) {
    const t = typeof vtype === 'number' ? this.voucherType(vtype) : this.baseVtype(vtype);
    const max = this.get('SELECT MAX(number) AS n FROM vouchers WHERE vtype_id = ? AND fy = ?', [t.id, fy]).n;
    return max ? max + 1 : t.start_no;
  }
  formatNo(t, n) {
    return `${t.prefix}-${String(n).padStart(t.width, '0')}`;
  }
  voucherNo(v) {
    return this.formatNo(this.vtypeOf(v), v.number);
  }
  /** Which voucher type a new voucher uses: the one asked for, else the base's own */
  resolveVtype(type, vtypeId) {
    const t = vtypeId ? this.voucherType(vtypeId) : this.baseVtype(type);
    if (!t) throw new BookError('Voucher type not found.');
    if (t.base !== type) throw new BookError(`${t.name} is not a ${VOUCHER_TYPES[type].label.toLowerCase()} voucher type.`);
    return t;
  }
  voucher(id) {
    const v = this.get('SELECT * FROM vouchers WHERE id = ?', [id]);
    if (!v) return null;
    const apart = VOUCHER_TYPES[v.type].nonPosting;
    v.entries = this.all(`SELECT * FROM ${apart ? 'memo_entries' : 'entries'} WHERE voucher_id = ? ORDER BY line, id`, [id]);
    if (apart) v.upto = this.get('SELECT upto FROM memo_info WHERE voucher_id = ?', [id])?.upto || null;
    v.bills = this.voucherBills(id);
    v.moves = this.voucherMoves(id);
    v.orderLines = this.voucherOrderLines(id);
    return v;
  }

  /**
   * Turn what the user typed into balanced double entries, validating per voucher type.
   * input: { type, date, narration, refNo, partyId, applyVat, lines: [{ ledgerId, amount, side }] }
   *   - payment/receipt/contra: partyId is the cash/bank account; lines are the other side
   *   - sales/purchase: partyId is the customer/supplier (or Cash); lines are sales/purchase ledgers
   *   - journal: lines carry side 'Dr' | 'Cr'
   * amounts are positive paisa.
   */
  buildEntries(input) {
    const { type } = input;
    if (!VOUCHER_TYPES[type]) throw new BookError('Unknown voucher type.');
    if (!input.date) throw new BookError('Enter a valid date.');
    const books = this.company().books_from;
    if (input.date < books) throw new BookError('Date is before the books begin.');

    // a stock journal moves stock only: no money entries
    const kind = VOUCHER_TYPES[type];
    if (kind.stockOnly) {
      if (kind.party && !(input.partyId && this.ledger(input.partyId))) throw new BookError(kind.party === 'supplier' ? 'Choose the supplier.' : kind.party === 'customer' ? 'Choose the customer.' : 'Choose the party.');
      const moves = this.checkMoves(type, input.moves || [], { partyId: kind.party ? input.partyId : null, voucherId: input.id || null, date: input.date });
      if (!moves.length) throw new BookError('Add at least one item line.');
      if (kind.order) {
        // an order moves nothing: its lines are kept apart, to be delivered / received against later
        if (input.due && input.due < input.date) throw new BookError('The due date is before the order date.');
        return { entries: [], taxable: 0, vat: 0, total: moves.reduce((s, m) => s + m.amount, 0), moves: [], orderLines: moves.map((m) => ({ ...m, due: input.due || null })) };
      }
      if (kind.manufacture) {
        if (!moves.some((m) => m.qty < 0) || !moves.some((m) => m.qty > 0)) throw new BookError('A manufacturing journal uses up at least one item and produces at least one.');
        this.costProduction(moves, { date: input.date, voucherId: input.id || null });
      }
      const total = moves.reduce((s, m) => s + (m.qty > 0 || kind.dir ? m.amount : 0), 0);
      return { entries: [], taxable: 0, vat: 0, total, moves };
    }

    // Double Entry (payment, receipt, contra) and As Voucher (sales, purchase, notes): plain Dr/Cr lines
    if (input.asVoucher && type !== 'journal' && !kind.nonPosting) return this.buildAsVoucher(input);

    // an item invoice: the items' total goes to one sales/purchase ledger, other lines are extra charges
    let moves = [];
    let itemLines = [];
    let lineInput = input.lines || [];
    if ((input.items || []).some((r) => r.itemId)) {
      if (!isTrade(type)) throw new BookError('Only sales, purchase and their notes take items.');
      moves = this.checkMoves(type, input.items, { partyId: input.partyId, voucherId: input.id || null, date: input.date });
      // each item goes to its own sales/purchase ledger if it has one, else to the voucher's
      const fallback = input.itemLedgerId || this.systemLedger(VOUCHER_TYPES[type].trade === 'sales' ? 'Sales' : 'Purchase').id;
      const byLedger = new Map();
      for (const m of moves) {
        const lid = this.itemLedgerFor(this.stockItem(m.item_id), type) || fallback;
        byLedger.set(lid, (byLedger.get(lid) || 0) + m.amount);
      }
      itemLines = [...byLedger].map(([ledgerId, amount]) => ({ ledgerId, amount, side: 'Dr', items: true }));
      lineInput = [...itemLines, ...lineInput];
    }

    const lines = lineInput.filter((l) => l.ledgerId && l.amount);
    for (const l of lines) {
      if (!Number.isInteger(l.amount) || l.amount <= 0) throw new BookError('Amounts must be more than zero.');
      if (!this.ledger(l.ledgerId)) throw new BookError('A line uses a ledger that does not exist.');
    }
    // a ledger marked not in use can't go on a new voucher (an old one being altered keeps what it had)
    if (!input.id) {
      for (const lid of [input.partyId, ...lines.map((l) => l.ledgerId)]) {
        const l = lid ? this.ledger(lid) : null;
        if (l && !l.active) throw new BookError(`${l.name} is marked not in use. Switch it back on in Alter Ledger to use it.`);
      }
    }
    if (!lines.length) throw new BookError('Add at least one line with an amount.');

    const entries = [];
    let taxable = 0, vat = 0;
    const sum = (arr) => arr.reduce((s, l) => s + l.amount, 0);

    if (type === 'journal' || kind.nonPosting) {
      lines.forEach((l, i) => entries.push({ ledger_id: l.ledgerId, amount: l.side === 'Cr' ? -l.amount : l.amount, line: i, role: 'line' }));
      const dr = sum(lines.filter((l) => l.side !== 'Cr'));
      const cr = sum(lines.filter((l) => l.side === 'Cr'));
      if (dr !== cr) throw new BookError(`Debit and credit do not match (difference ${((dr - cr) / 100).toFixed(2)}).`);
      if (new Set(lines.map((l) => l.ledgerId)).size < 2) throw new BookError('A journal needs at least two different ledgers.');
    } else {
      const party = this.ledger(input.partyId);
      if (!party) throw new BookError(isTrade(type) ? 'Choose the party.' : 'Choose the cash or bank account.');
      if (lines.some((l) => l.ledgerId === party.id)) throw new BookError(`"${party.name}" cannot be on both sides.`);
      const total = sum(lines);

      if (type === 'payment' || type === 'receipt' || type === 'contra') {
        if (!this.isCashOrBank(party.id)) throw new BookError('The account must be a cash or bank ledger.');
        if (type === 'contra' && lines.some((l) => !this.isCashOrBank(l.ledgerId))) {
          throw new BookError('Contra moves money between cash and bank ledgers only.');
        }
        // payment & contra: money leaves the account (Cr), lines Dr. receipt: the reverse.
        const out = type !== 'receipt';
        entries.push({ ledger_id: party.id, amount: out ? -total : total, line: -1, role: 'account' });
        lines.forEach((l, i) => entries.push({ ledger_id: l.ledgerId, amount: out ? l.amount : -l.amount, line: i, role: 'line' }));
      } else {
        // sales, purchase and their returns. The party is debited on a sale and on a debit note
        // (the supplier owes us back); credited on a purchase and on a credit note (we owe the customer back).
        // each item at its own VAT rate (exempt items at 0); other charges at the standard rate
        // a line marked "less" comes off the bill (a discount); every other line adds to it (freight, charges)
        const less = (l) => !l.items && !!l.less;
        const lessTotal = sum(lines.filter(less));
        const net = total - 2 * lessTotal;
        if (net <= 0) throw new BookError('The discount is more than the bill.');
        const tax = this.invoiceTax(moves.map((m) => ({ itemId: m.item_id, amount: m.amount })), total - lessTotal - sum(itemLines), input.applyVat, lessTotal);
        taxable = tax.taxable;
        vat = tax.vat;
        const grand = net + vat;
        const partyDr = type === 'sales' || type === 'debit_note';
        const s = partyDr ? 1 : -1;
        entries.push({ ledger_id: party.id, amount: s * grand, line: -1, role: 'party' });
        lines.forEach((l, i) => entries.push({ ledger_id: l.ledgerId, amount: (less(l) ? s : -s) * l.amount, line: i, role: l.items ? 'items' : 'line' }));
        if (vat) {
          const vatLedger = this.systemLedger('VAT');
          entries.push({ ledger_id: vatLedger.id, amount: -s * vat, line: 999, role: 'vat' });
        }
      }
    }

    const net = entries.reduce((s, e) => s + e.amount, 0);
    if (net !== 0) throw new BookError('Voucher does not balance.');
    const totalDr = entries.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
    return { entries, taxable, vat, total: totalDr, moves };
  }

  /** Should a new invoice line for this ledger come off the bill by default? Discount and rebate ledgers do. */
  isDiscountLedger(ledgerId) {
    return /discount|rebate|छुट/i.test(this.ledger(ledgerId)?.name || '');
  }

  /**
   * A voucher entered as Dr/Cr lines, like a journal, but of its own kind: TallyPrime's Double Entry
   * for payment, receipt and contra, and As Voucher for sales, purchase and their notes.
   * The cash/bank account (or the party) is found among the lines; VAT is whatever goes to the VAT ledger.
   */
  buildAsVoucher(input) {
    const { type } = input;
    if ((input.items || []).some((r) => r.itemId)) throw new BookError('This mode takes ledgers only. Use Item Invoice for stock items.');
    const lines = (input.lines || []).filter((l) => l.ledgerId && l.amount);
    for (const l of lines) {
      if (!Number.isInteger(l.amount) || l.amount <= 0) throw new BookError('Amounts must be more than zero.');
      if (!this.ledger(l.ledgerId)) throw new BookError('A line uses a ledger that does not exist.');
      if (!input.id && !this.ledger(l.ledgerId).active) throw new BookError(`${this.ledger(l.ledgerId).name} is marked not in use. Switch it back on in Alter Ledger to use it.`);
    }
    if (!lines.length) throw new BookError('Add at least one line with an amount.');
    const signed = lines.map((l) => ({ ledgerId: l.ledgerId, amount: l.side === 'Cr' ? -l.amount : l.amount }));
    const dr = signed.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
    const cr = -signed.filter((e) => e.amount < 0).reduce((s, e) => s + e.amount, 0);
    if (dr !== cr) throw new BookError(`Debit and credit do not match (difference ${((dr - cr) / 100).toFixed(2)}).`);
    if (new Set(signed.map((e) => e.ledgerId)).size < 2) throw new BookError('Use at least two different ledgers.');
    if (type === 'contra' && signed.some((e) => !this.isCashOrBank(e.ledgerId))) throw new BookError('Contra moves money between cash and bank ledgers only.');
    if (['payment', 'receipt', 'contra'].includes(type)) {
      const side = type === 'receipt' ? 'debit' : 'credit';
      const ok = signed.some((e) => this.isCashOrBank(e.ledgerId) && (type === 'receipt' ? e.amount > 0 : e.amount < 0));
      if (!ok) throw new BookError(`A ${VOUCHER_TYPES[type].label.toLowerCase()} needs a cash or bank ledger on the ${side} side.`);
    }
    // the party of a sale/purchase entered this way: the first customer/supplier (or cash/bank) on the party's side
    let partyId = null;
    if (VOUCHER_TYPES[type].trade) {
      const partyDr = type === 'sales' || type === 'debit_note';
      const vatId = this.systemLedger('VAT').id;
      const p = signed.find((e) => (partyDr ? e.amount > 0 : e.amount < 0) && e.ledgerId !== vatId
        && (this.isPartyLedger(e.ledgerId) || this.isCashOrBank(e.ledgerId)));
      partyId = p ? p.ledgerId : null;
    }
    const m = this.rawMeta(type, signed, partyId);
    const entries = signed.map((e, i) => ({ ledger_id: e.ledgerId, amount: e.amount, line: i, role: m.role(e) }));
    return { entries, taxable: m.taxable, vat: m.vat, total: dr, moves: [], partyId: type === 'journal' ? null : m.party, entryMode: 'voucher' };
  }

  /**
   * For a voucher given as plain entries ({ ledgerId, amount } signed): its cash/bank account or party,
   * each entry's role, and the VAT and taxable value the registers show.
   */
  rawMeta(type, lines, partyId = null) {
    const vatId = this.systemLedger('VAT').id;
    let party = partyId;
    // cash/bank side of payment, receipt and contra
    if (['payment', 'receipt', 'contra'].includes(type) && !party) {
      const cb = lines.filter((e) => this.isCashOrBank(e.ledgerId) && (type === 'receipt' ? e.amount > 0 : e.amount < 0));
      party = cb[0]?.ledgerId ?? null;
    }
    const role = (e) => (e.ledgerId === party ? (isTrade(type) ? 'party' : 'account') : e.ledgerId === vatId ? 'vat' : 'line');
    const vat = Math.abs(lines.filter((e) => e.ledgerId === vatId).reduce((s, e) => s + e.amount, 0));
    const inGroup = (e, ...g) => this.ledgerIn(e.ledgerId, ...g);
    // taxable value: the income (sales side) or expense/asset (purchase side) lines; a return has them on the other side
    const tradeSide = VOUCHER_TYPES[type].trade;
    const flip = VOUCHER_TYPES[type].ret ? -1 : 1;
    const pick = (sign, ...groups) => lines.filter((e) => Math.sign(e.amount) === sign && e.ledgerId !== vatId && e.ledgerId !== party && inGroup(e, ...groups));
    const taxable = tradeSide === 'sales'
      ? Math.abs(pick(-flip, 'Sales Accounts', 'Direct Incomes', 'Indirect Incomes').reduce((s, e) => s + e.amount, 0))
      : tradeSide === 'purchase'
        ? Math.abs(pick(flip, 'Purchase Accounts', 'Direct Expenses', 'Indirect Expenses', 'Fixed Assets').reduce((s, e) => s + e.amount, 0))
        : 0;
    return { party, role, vat, taxable };
  }

  saveVoucher(input) {
    this.require(input.id ? 'voucher.alter' : 'voucher.create');
    this.refuseCloud(input.id);
    this.refuseLocked(input.date, input.id ? this.voucher(input.id)?.date : null);
    const built = this.buildEntries(input);
    if (VOUCHER_TYPES[input.type].reversing && (!input.upto || input.upto < input.date)) {
      throw new BookError('Give the date this reversing journal applies up to (on or after its own date).');
    }
    const fy = fyOf(input.date);
    const row = {
      type: input.type, fy, date: input.date, narration: (input.narration || '').trim(),
      party_id: built.partyId !== undefined ? built.partyId : input.type === 'journal' || VOUCHER_TYPES[input.type].nonPosting || (VOUCHER_TYPES[input.type].stockOnly && !VOUCHER_TYPES[input.type].party) ? null : input.partyId, ref_no: (input.refNo || '').trim(),
      taxable: built.taxable, vat: built.vat, total: built.total, entry_mode: built.entryMode || null,
    };
    return this.tx(() => {
      let id = input.id;
      if (id) {
        const before = this.voucher(id);
        if (!before) throw new BookError('Voucher not found.');
        if (before.cancelled) throw new BookError('A cancelled voucher cannot be edited.');
        if (before.type !== input.type || (input.vtypeId && input.vtypeId !== before.vtype_id)) throw new BookError('Voucher type cannot change.');
        const number = before.fy === fy ? before.number : this.nextNumber(before.vtype_id, fy);
        this.run(
          `UPDATE vouchers SET fy=?, number=?, date=?, narration=?, party_id=?, ref_no=?, taxable=?, vat=?, total=?, entry_mode=?,
           updated_at=datetime('now') WHERE id=?`,
          [fy, number, row.date, row.narration, row.party_id, row.ref_no, row.taxable, row.vat, row.total, row.entry_mode, id],
        );
        this.run('DELETE FROM entries WHERE voucher_id = ?', [id]); // previous lines are kept in audit_log
        this.postEntries(id, input, built);
        this.writeMoves(id, built.moves);
        if (built.orderLines) this.writeOrderLines(id, built.orderLines);
        this.audit('update', 'voucher', id, before, this.voucher(id));
      } else {
        const vt = this.resolveVtype(input.type, input.vtypeId);
        if (!vt.active) throw new BookError(`${vt.name} is switched off. Switch it on in Voucher Types to use it.`);
        const number = this.nextNumber(vt.id, fy);
        id = this.run(
          `INSERT INTO vouchers (type, vtype_id, fy, number, date, narration, party_id, ref_no, taxable, vat, total, entry_mode)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [row.type, vt.id, fy, number, row.date, row.narration, row.party_id, row.ref_no, row.taxable, row.vat, row.total, row.entry_mode],
        );
        this.postEntries(id, input, built);
        this.writeMoves(id, built.moves);
        if (built.orderLines) this.writeOrderLines(id, built.orderLines);
        this.audit('create', 'voucher', id, null, this.voucher(id));
      }
      return id;
    });
  }
  /**
   * Can this voucher be altered in the normal form without changing it? Imported vouchers
   * (discounts, round-off, extra taxes) may not fit the form's layout.
   */
  formFits(v) {
    if (v.moves?.length || VOUCHER_TYPES[v.type].stockOnly) return true; // item vouchers only come from the form
    if (v.entry_mode === 'voucher') return true;
    const lines = v.entries.filter((e) => (v.type === 'journal' ? true : e.role === 'line'));
    const partySign = Math.sign(v.entries.find((e) => e.role === 'party')?.amount || 0);
    const input = {
      type: v.type, date: v.date, partyId: v.party_id, applyVat: v.vat > 0,
      // on an invoice, a line on the party's side is a discount (it comes off the bill)
      lines: lines.map((e) => ({ ledgerId: e.ledger_id, amount: Math.abs(e.amount), side: e.amount > 0 ? 'Dr' : 'Cr', less: isTrade(v.type) && partySign !== 0 && Math.sign(e.amount) === partySign })),
    };
    try {
      const built = this.buildEntries(input).entries.map((e) => `${e.ledger_id}:${e.amount}`).sort().join();
      const actual = v.entries.map((e) => `${e.ledger_id}:${e.amount}`).sort().join();
      return built === actual;
    } catch {
      return false;
    }
  }

  /** Keys of vouchers brought in by import, to skip them when the same file is imported again */
  importedKeys() {
    return new Set(this.all('SELECT import_key FROM vouchers WHERE import_key IS NOT NULL').map((r) => r.import_key));
  }

  /**
   * Import a batch of vouchers in one transaction.
   * Each item: { key, input }      -> saved through the normal voucher rules (Excel / CSV)
   *        or: { key, raw: { type, date, partyId, narration, refNo, entries: [{ ledgerId, amount }] } }
   *            -> stored with exactly these entries (Tally, which may have discounts, round-off, several taxes)
   */
  importVouchers(items) {
    this.require('voucher.create');
    const keys = this.importedKeys();
    const done = { created: 0, duplicates: 0, billsKept: 0, billsRematched: 0, ids: [] };
    this._bulk = true; // the cloud copies go up together afterwards (sync/booksHistory.js), not one by one
    try { this.tx(() => {
      for (const it of items) {
        if (it.key && keys.has(it.key)) { done.duplicates++; continue; }
        const id = it.raw ? this.insertRawVoucher(it.raw) : this.saveVoucher(it.input);
        if (it.raw && this._billsKept === true) done.billsKept++;
        if (it.raw && this._billsKept === false) done.billsRematched++;
        if (it.key) { this.run('UPDATE vouchers SET import_key = ? WHERE id = ?', [it.key, id]); keys.add(it.key); }
        done.created++;
        done.ids.push(id);
      }
      this.audit('create', 'import', null, null, { vouchers: done.created, duplicates: done.duplicates });
    }); } finally { this._bulk = false; }
    return done;
  }

  insertRawVoucher({ type, vtypeId = null, date, partyId = null, narration = '', refNo = '', entries, bills = null, moves = null, costCentres = null }) {
    if (!VOUCHER_TYPES[type]) throw new BookError('Unknown voucher type.');
    const vt = this.resolveVtype(type, vtypeId);
    if (!date || date < this.company().books_from) throw new BookError('Date is before the books begin.');
    this.refuseLocked(date);
    const lines = entries.filter((e) => e.amount);
    const stockOnly = !lines.length && moves?.length && VOUCHER_TYPES[type].stockOnly; // a stock journal / note: goods only
    if (lines.length < 2 && !stockOnly) throw new BookError('A voucher needs at least two entries.');
    if (lines.reduce((s, e) => s + e.amount, 0) !== 0) throw new BookError('Debit and credit do not match.');
    for (const e of lines) if (!this.ledger(e.ledgerId)) throw new BookError('A ledger is missing.');
    const { party, role, vat, taxable } = stockOnly ? { party: partyId, role: () => 'line', vat: 0, taxable: 0 } : this.rawMeta(type, lines, partyId);
    const total = lines.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
    const fy = fyOf(date);
    return this.tx(() => {
      const id = this.run(
        `INSERT INTO vouchers (type, vtype_id, fy, number, date, narration, party_id, ref_no, taxable, vat, total)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [type, vt.id, fy, this.nextNumber(vt.id, fy), date, String(narration || '').trim(), type === 'journal' ? null : party, String(refNo || '').trim(), taxable, vat, total],
      );
      const entries = lines.map((e, i) => ({ ledger_id: e.ledgerId, amount: e.amount, line: i, role: role(e) }));
      this._cc = costCentres || null;
      try { this.insertEntries(id, entries); } finally { this._cc = null; }
      if (moves?.length) this.writeMoves(id, moves.map((m, i) => ({ line: i, ...m })));
      // Tally's own bill references (New Ref / Agst Ref / Advance) when they fit; otherwise the usual oldest-first
      this._billsKept = null;
      if (bills && Object.keys(bills).length) {
        try { this.writeBills(id, { bills }, entries); this._billsKept = true; } catch (e) {
          if (!(e instanceof BookError)) throw e;
          this.writeBills(id, {}, entries);
          this._billsKept = false;
        }
      } else this.writeBills(id, {}, entries);
      this.audit('create', 'voucher', id, null, this.voucher(id));
      return id;
    });
  }

  /** Turn a memorandum into a real journal (same date, lines and narration); the memorandum is cancelled */
  convertMemorandum(id) {
    this.require('voucher.create');
    const v = this.voucher(id);
    if (!v || v.type !== 'memorandum') throw new BookError('Only a memorandum can be converted.');
    if (v.cancelled) throw new BookError('This memorandum was already cancelled or converted.');
    return this.tx(() => {
      const jid = this.saveVoucher({
        type: 'journal', date: v.date, narration: v.narration, refNo: v.ref_no,
        lines: v.entries.map((e) => ({ ledgerId: e.ledger_id, amount: Math.abs(e.amount), side: e.amount > 0 ? 'Dr' : 'Cr' })),
      });
      this.run("UPDATE vouchers SET cancelled = 1, updated_at = datetime('now') WHERE id = ?", [id]);
      this.audit('convert', 'voucher', id, { type: 'memorandum' }, { journal: this.voucherNo(this.voucher(jid)) });
      return jid;
    });
  }
  /** Store a voucher's lines: in the books, or (memorandum / reversing) kept apart */
  postEntries(id, input, built) {
    if (VOUCHER_TYPES[input.type].nonPosting) {
      this.run('DELETE FROM memo_entries WHERE voucher_id = ?', [id]);
      for (const e of built.entries) {
        this.run('INSERT INTO memo_entries (voucher_id, ledger_id, amount, line, role) VALUES (?,?,?,?,?)', [id, e.ledger_id, e.amount, e.line, e.role]);
      }
      this.run('INSERT OR REPLACE INTO memo_info (voucher_id, upto) VALUES (?, ?)', [id, VOUCHER_TYPES[input.type].reversing ? input.upto : null]);
      return;
    }
    this._cc = input.costCentres || null; // { ledgerId: costCentreId } chosen on the voucher
    try { this.insertEntries(id, built.entries); } finally { this._cc = null; }
    this.writeBills(id, input, built.entries);
  }
  insertEntries(voucherId, entries) {
    for (const e of entries) {
      const cc = this._cc?.[e.ledger_id] ? Number(this._cc[e.ledger_id]) : null;
      this.run('INSERT INTO entries (voucher_id, ledger_id, amount, line, role, cost_centre_id) VALUES (?,?,?,?,?,?)', [
        voucherId, e.ledger_id, e.amount, e.line, e.role, cc,
      ]);
    }
  }
  cancelVoucher(id) {
    this.require('voucher.cancel');
    this.refuseCloud(id);
    const before = this.voucher(id);
    if (!before) throw new BookError('Voucher not found.');
    if (before.cancelled) return;
    this.refuseLocked(before.date);
    this.tx(() => {
      this.run("UPDATE vouchers SET cancelled = 1, updated_at = datetime('now') WHERE id = ?", [id]);
      this.audit('cancel', 'voucher', id, before, { cancelled: 1 });
    });
  }

  /** Why a voucher can't be deleted (other vouchers lean on it), or null */
  voucherDeleteBlock(id) {
    const v = this.get('SELECT * FROM vouchers WHERE id = ?', [id]);
    if (!v) return 'Voucher not found.';
    const follows = this.get('SELECT COUNT(DISTINCT voucher_id) AS n FROM stock_moves WHERE against_id = ? AND voucher_id != ?', [id, id]).n;
    if (follows) return `${follows} other voucher${follows === 1 ? ' follows' : 's follow'} this one (filled from it). Cancel it instead, or delete ${follows === 1 ? 'that' : 'those'} first.`;
    const settled = this.get(
      `SELECT COUNT(DISTINCT o.voucher_id) AS n FROM bill_allocs mine JOIN bill_allocs o
       ON o.ledger_id = mine.ledger_id AND lower(o.bill) = lower(mine.bill) AND o.voucher_id != mine.voucher_id AND o.kind = 'agst'
       WHERE mine.voucher_id = ? AND mine.kind IN ('new','adv')`, [id]).n;
    if (settled) return `Its bill is settled by ${settled} other voucher${settled === 1 ? '' : 's'}. Cancel it instead, or delete ${settled === 1 ? 'that' : 'those'} first.`;
    return null;
  }
  /** Delete a voucher outright, as Tally's Alt+D (cancelling keeps it in the Day Book; this doesn't) */
  deleteVoucher(id) {
    this.require('voucher.cancel');
    this.refuseCloud(id);
    this.refuseLocked(this.voucher(id)?.date);
    const why = this.voucherDeleteBlock(id);
    if (why) throw new BookError(why);
    const before = this.voucher(id);
    this.tx(() => {
      for (const t of ['entries', 'memo_entries', 'memo_info', 'bill_allocs', 'stock_moves', 'order_lines']) this.run(`DELETE FROM ${t} WHERE voucher_id = ?`, [id]);
      this.run('DELETE FROM vouchers WHERE id = ?', [id]);
      this.audit('delete', 'voucher', id, before, null);
    });
  }
  /** The voucher of the same type before / after this one, in date order (Page Up / Page Down, as in Tally) */
  neighbourVoucher(id, dir) {
    const v = this.get('SELECT id, date, type FROM vouchers WHERE id = ?', [id]);
    if (!v) return null;
    return dir < 0
      ? this.get('SELECT id FROM vouchers WHERE type = ? AND ((date < ?) OR (date = ? AND id < ?)) ORDER BY date DESC, id DESC LIMIT 1', [v.type, v.date, v.date, v.id])?.id ?? null
      : this.get('SELECT id FROM vouchers WHERE type = ? AND ((date > ?) OR (date = ? AND id > ?)) ORDER BY date, id LIMIT 1', [v.type, v.date, v.date, v.id])?.id ?? null;
  }
  /** The newest voucher of a type (Page Up from a new one) */
  lastVoucherId(type) {
    return this.get('SELECT id FROM vouchers WHERE type = ? ORDER BY date DESC, id DESC LIMIT 1', [type])?.id ?? null;
  }
  /** Narration of the last voucher of this type (Ctrl+R), or of this type for this party (Alt+R) */
  lastNarration(type, partyId = null) {
    const r = partyId
      ? this.get("SELECT narration FROM vouchers WHERE type = ? AND party_id = ? AND narration != '' ORDER BY date DESC, id DESC LIMIT 1", [type, partyId])
      : this.get("SELECT narration FROM vouchers WHERE type = ? AND narration != '' ORDER BY date DESC, id DESC LIMIT 1", [type]);
    return r?.narration ?? null;
  }

  // ---------- closing stock (no inventory in v1, so stock value is entered by hand like Tally) ----------
  stockValues() {
    return this.all('SELECT * FROM stock_values ORDER BY date DESC');
  }
  saveStockValue(date, amount) {
    this.require('stock.edit');
    if (!date) throw new BookError('Enter a valid date.');
    if (!Number.isInteger(amount) || amount < 0) throw new BookError('Stock value cannot be negative.');
    this.tx(() => {
      const before = this.get('SELECT * FROM stock_values WHERE date = ?', [date]);
      if (before) this.run('UPDATE stock_values SET amount = ? WHERE date = ?', [amount, date]);
      else this.run('INSERT INTO stock_values (date, amount) VALUES (?, ?)', [date, amount]);
      this.audit(before ? 'update' : 'create', 'stock_value', null, before, { date, amount });
    });
  }

  /** Date of the latest voucher that counts (Tally's "Date of Last Entry"), or null. */
  lastEntryDate() {
    return this.get('SELECT MAX(date) AS d FROM vouchers WHERE cancelled = 0').d || null;
  }

  /**
   * Apply a checked import plan in one transaction: create groups (parents first),
   * add new ledgers, and optionally update ones that already exist.
   * opts: { updateExisting: bool, flip: bool (swap Dr/Cr), skip: Set of row indexes not to import }
   */
  importMasters(plan, { updateExisting = false, flip = false, skip = new Set() } = {}) {
    if (plan.toCreate.length) this.require('group.edit');
    this.require('ledger.create');
    if (updateExisting) this.require('ledger.alter');
    const sign = flip ? -1 : 1;
    const done = { groups: 0, created: 0, updated: 0, skipped: 0 };
    this.tx(() => {
      for (const g of plan.toCreate) {
        if (this.groupByName(g.our)) continue;
        const parent = this.groupByName(g.parent);
        if (!parent) throw new BookError(`Group “${g.parent}” is missing.`);
        this.run('INSERT INTO groups (name, parent_id, nature, gross, sort) VALUES (?,?,?,?,?)', [
          g.our, parent.id, parent.nature, parent.gross, parent.sort,
        ]);
        this._groups = null;
        done.groups++;
      }
      plan.rows.forEach((r, i) => {
        if (r.status === 'error' || skip.has(i)) { done.skipped++; return; }
        const group = this.groupByName(r.groupOur);
        if (!group) throw new BookError(`Group “${r.groupOur}” is missing.`);
        const opening = (r.opening || 0) * sign;
        const name = String(r.name).trim().slice(0, 120);
        if (r.status === 'exists') {
          if (!updateExisting) { done.skipped++; return; }
          const l = this.ledgerByName(name);
          this.run('UPDATE ledgers SET group_id=?, opening=?, pan=COALESCE(NULLIF(?,\'\'), pan), address=COALESCE(NULLIF(?,\'\'), address), phone=COALESCE(NULLIF(?,\'\'), phone) WHERE id=?', [
            l.system ? l.group_id : group.id, opening, r.pan || '', r.address || '', r.phone || '', l.id,
          ]);
          this.importBillwise(l.id, r, sign, done);
          done.updated++;
          return;
        }
        const id = this.run('INSERT INTO ledgers (name, group_id, opening, pan, address, phone) VALUES (?,?,?,?,?,?)', [
          name, group.id, opening, r.pan || '', r.address || '', r.phone || '',
        ]);
        this.importBillwise(id, r, sign, done);
        done.created++;
      });
      this.audit('create', 'import', null, null, { source: plan.source, ...done });
    });
    return done;
  }

  /** From a Tally ledger: bill-by-bill on, its credit period, and the bills open when the books began */
  importBillwise(id, r, sign, done) {
    if (!r.billwise || !this.isPartyLedger(id)) return;
    this.run('UPDATE ledgers SET billwise = 1, credit_days = COALESCE(?, credit_days) WHERE id = ?', [r.creditDays ?? null, id]);
    const bills = (r.openingBills || []).map((b) => ({ bill: b.name, date: b.date, due: b.date && b.days != null ? addDays(b.date, b.days) : null, amount: b.amount * sign }));
    if (bills.length) {
      this.setOpeningBills(id, bills);
      done.openingBills = (done.openingBills || 0) + bills.length;
    }
  }

  /** Period lock (Tally's "Disallow entries before"): no voucher on or before this date can be made, changed or cancelled */
  lockUntil() { return this.getMeta('lock_until', '') || ''; }
  setLockUntil(date) {
    if (this.securityOn() && this.user?.role !== 'owner') throw new BookError('Only the owner can lock or unlock the books.');
    const before = this.lockUntil();
    this.setMeta('lock_until', date || '');
    this.audit('update', 'lock', null, { lock_until: before }, { lock_until: date || '' });
  }
  refuseLocked(...dates) {
    const lock = this.lockUntil();
    if (lock && dates.some((d) => d && d <= lock)) throw new BookError(`The books are locked up to ${toBS(lock)}. Ask the owner to change the lock date in Company to enter or change vouchers in that period.`);
  }
  getMeta(key, fallback = null) {
    return this.get('SELECT value FROM meta WHERE key = ?', [key])?.value ?? fallback;
  }
  setMeta(key, value) {
    this.tx(() => this.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, String(value)]));
  }

  auditLog(limit = 200) {
    return this.all('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?', [limit]);
  }
}

// bill-wise details live in bills.js
Object.assign(Book.prototype, BillMethods, InventoryMethods, MirrorMethods, ExtraMethods);
