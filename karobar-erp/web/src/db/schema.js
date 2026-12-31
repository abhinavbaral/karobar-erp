// SQLite schema for one company. Every company is its own database file.
// Money is stored as INTEGER paisa (1 rupee = 100) so totals never drift.

export const SCHEMA_VERSION = 26;

// The app is Nepal-only for now; the country is still stored so another can be added later
export const COUNTRY = 'Nepal';

// Kinds of voucher. trade: which VAT register it belongs to; ret: a return that reverses that side.
export const VOUCHER_TYPES = {
  contra:      { label: 'Contra',      key: 'F4', prefix: 'CV' },
  payment:     { label: 'Payment',     key: 'F5', prefix: 'PV' },
  receipt:     { label: 'Receipt',     key: 'F6', prefix: 'RV' },
  journal:     { label: 'Journal',     key: 'F7', prefix: 'JV' },
  sales:       { label: 'Sales',       key: 'F8', prefix: 'SI', trade: 'sales' },
  credit_note: { label: 'Credit Note', key: 'Alt+F6', prefix: 'CN', trade: 'sales', ret: true },
  purchase:    { label: 'Purchase',    key: 'F9', prefix: 'PI', trade: 'purchase' },
  debit_note:  { label: 'Debit Note',  key: 'Alt+F5', prefix: 'DN', trade: 'purchase', ret: true },
  stock_journal: { label: 'Stock Journal', key: 'Alt+F7', prefix: 'SJ', stockOnly: true, group: 'Inventory', moves: 'signed' },
  manufacturing_journal: { label: 'Manufacturing Journal', prefix: 'MJ', stockOnly: true, group: 'Inventory', moves: 'signed', manufacture: true, optional: true },
  physical_stock: { label: 'Physical Stock', key: 'Ctrl+F7', prefix: 'PS', stockOnly: true, group: 'Inventory', moves: 'count', optional: true },
  delivery_note:  { label: 'Delivery Note', key: 'Alt+F8', prefix: 'DLN', stockOnly: true, group: 'Inventory', dir: -1, party: 'customer', optional: true },
  receipt_note:   { label: 'Receipt Note', key: 'Alt+F9', prefix: 'GRN', stockOnly: true, group: 'Inventory', dir: 1, party: 'supplier', ownCost: true, optional: true },
  rejections_in:  { label: 'Rejections In', key: 'Ctrl+F6', prefix: 'REJECTION-IN', stockOnly: true, group: 'Inventory', dir: 1, party: 'customer', against: 'delivery_note', optional: true },
  rejections_out: { label: 'Rejections Out', key: 'Ctrl+F5', prefix: 'REJECTION-OUT', stockOnly: true, group: 'Inventory', dir: -1, party: 'supplier', against: 'receipt_note', optional: true },
  material_in:    { label: 'Material In', prefix: 'MATERIAL-IN', stockOnly: true, group: 'Inventory', dir: 1, party: 'any', ownCost: true, optional: true },
  material_out:   { label: 'Material Out', prefix: 'MATERIAL-OUT', stockOnly: true, group: 'Inventory', dir: -1, party: 'any', optional: true },
  // orders: items promised, no stock or money moves; later notes / invoices are made against them
  sales_order:        { label: 'Sales Order', key: 'Ctrl+F8', prefix: 'SO', stockOnly: true, order: true, group: 'Order', party: 'customer', optional: true },
  purchase_order:     { label: 'Purchase Order', key: 'Ctrl+F9', prefix: 'PO', stockOnly: true, order: true, group: 'Order', party: 'supplier', optional: true },
  job_work_in_order:  { label: 'Job Work In Order', prefix: 'JWI', stockOnly: true, order: true, group: 'Order', party: 'any', optional: true },
  job_work_out_order: { label: 'Job Work Out Order', prefix: 'JWO', stockOnly: true, order: true, group: 'Order', party: 'any', optional: true },
  // kept apart from the books: a note of an entry (memorandum), or a provisional one that applies only
  // up to a date and is seen only when asked for (reversing journal)
  memorandum:        { label: 'Memorandum', prefix: 'MEMO', nonPosting: true, group: 'Other', optional: true },
  reversing_journal: { label: 'Reversing Journal', prefix: 'RVJ', nonPosting: true, reversing: true, group: 'Other', optional: true },
};
/** Which way stock moves on a trade voucher with items: +1 in, -1 out */
export const STOCK_DIRECTION = { purchase: 1, credit_note: 1, sales: -1, debit_note: -1,
  delivery_note: -1, receipt_note: 1, rejections_in: 1, rejections_out: -1, material_in: 1, material_out: -1 };
export const BASE_TYPES = Object.keys(VOUCHER_TYPES);
// Every kind the database accepts, including ones whose screens come in later steps, so adding
// them later needs no table rebuild
const ALL_KINDS = [...new Set([...BASE_TYPES, 'sales_order', 'purchase_order', 'job_work_in_order', 'job_work_out_order',
  'memorandum', 'reversing_journal', 'payroll', 'attendance'])];
/** Which group a kind sits in on the voucher screen */
export const groupOf = (type) => VOUCHER_TYPES[type]?.group || 'Accounting';
/** The note a sale / purchase can be made against (its goods already moved) */
export const TRACKS = { sales: 'delivery_note', purchase: 'receipt_note' };
/** The order a voucher can fulfil */
export const ORDER_FOR = { sales: 'sales_order', delivery_note: 'sales_order', purchase: 'purchase_order', receipt_note: 'purchase_order',
  material_out: 'job_work_out_order', material_in: 'job_work_in_order' };
/** Sales, purchase and their notes: a party, item lines and VAT */
export const isTrade = (type) => !!VOUCHER_TYPES[type]?.trade;
const BASE_CHECK = ALL_KINDS.map((t) => `'${t}'`).join(',');

/** The voucher types table; a function so a migration can rebuild it. */
function voucherTypesTable(name) {
  return `CREATE TABLE IF NOT EXISTS ${name} (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  base       TEXT NOT NULL CHECK (base IN (${BASE_CHECK})),
  prefix     TEXT NOT NULL UNIQUE COLLATE NOCASE,
  width      INTEGER NOT NULL DEFAULT 4,      -- digits in the number: 4 -> 0001
  start_no   INTEGER NOT NULL DEFAULT 1,      -- first number of each fiscal year
  narration  TEXT NOT NULL DEFAULT '',        -- filled in on new vouchers of this type
  active     INTEGER NOT NULL DEFAULT 1,
  system     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);`;
}
const VTCOLS = 'id, name, base, prefix, width, start_no, narration, active, system, created_at';

// Inventory (see inventory.js). Quantities are integer thousandths of a unit (2.5 pcs = 2500),
// so they add up exactly like paisa do; rates are paisa per whole unit.
const INVENTORY = `CREATE TABLE IF NOT EXISTS units (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol   TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name     TEXT NOT NULL DEFAULT '',
  decimals INTEGER NOT NULL DEFAULT 0 CHECK (decimals BETWEEN 0 AND 3)
);
CREATE TABLE IF NOT EXISTS stock_groups (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  parent_id INTEGER REFERENCES stock_groups(id),
  alias     TEXT NOT NULL DEFAULT '',
  add_qty   INTEGER NOT NULL DEFAULT 0   -- Tally's "Should quantities of items be added"
);
CREATE TABLE IF NOT EXISTS godowns (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL UNIQUE COLLATE NOCASE,
  system INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS stock_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL COLLATE NOCASE,          -- description: may repeat across part numbers
  alias         TEXT NOT NULL DEFAULT '',          -- part number / code
  group_id      INTEGER REFERENCES stock_groups(id),
  unit_id       INTEGER NOT NULL REFERENCES units(id),
  opening_qty   INTEGER NOT NULL DEFAULT 0,        -- thousandths
  opening_value INTEGER NOT NULL DEFAULT 0,        -- paisa
  opening_godown_id INTEGER REFERENCES godowns(id),
  reorder_qty   INTEGER NOT NULL DEFAULT 0,        -- thousandths, 0 = no reorder warning
  sales_ledger_id    INTEGER REFERENCES ledgers(id),  -- where this item's sales go (null = the voucher's ledger)
  purchase_ledger_id INTEGER REFERENCES ledgers(id),  -- where its purchases go (null = the voucher's ledger)
  vat_rate      REAL,                              -- null = the standard rate (13%), 0 = exempt
  inr_rate      INTEGER NOT NULL DEFAULT 0,        -- vendor price, Indian paise per unit
  landing_rate  INTEGER NOT NULL DEFAULT 0,        -- paisa per unit after duty, freight and clearing
  selling_rate  INTEGER NOT NULL DEFAULT 0,        -- paisa per unit, fills the rate on sales lines
  mrp           INTEGER NOT NULL DEFAULT 0,        -- paisa per unit
  opening_cur   TEXT NOT NULL DEFAULT 'NPR',       -- currency the opening rate was typed in: NPR, INR or USD
  opening_fx    REAL NOT NULL DEFAULT 1,           -- NPR per 1 unit of that currency, used for the value
  opening_frate INTEGER NOT NULL DEFAULT 0,        -- opening rate in that currency, x100 per unit
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS stock_moves (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id),
  item_id    INTEGER NOT NULL REFERENCES stock_items(id),
  godown_id  INTEGER NOT NULL REFERENCES godowns(id),
  qty        INTEGER NOT NULL,                    -- thousandths, + in / - out
  rate       INTEGER NOT NULL DEFAULT 0,          -- paisa per unit, as typed
  amount     INTEGER NOT NULL DEFAULT 0,          -- paisa, the line's value as typed (sale price, cost ...)
  line       INTEGER NOT NULL DEFAULT 0,
  against_id INTEGER,                            -- the note / order this line follows
  tracked    INTEGER NOT NULL DEFAULT 0,          -- 1: goods already moved by that note, value only here
  counted    INTEGER                             -- physical stock: quantity counted (thousandths)
);
CREATE INDEX IF NOT EXISTS ix_moves_item ON stock_moves(item_id);
CREATE INDEX IF NOT EXISTS ix_moves_against ON stock_moves(against_id);
CREATE INDEX IF NOT EXISTS ix_moves_voucher ON stock_moves(voucher_id);`;

/** Rebuild voucher_types and vouchers so their kind lists match VOUCHER_TYPES (SQLite can't alter a CHECK) */
const rebuildVoucherTables = () => [
  voucherTypesTable('voucher_types_new'),
  `INSERT INTO voucher_types_new (${VTCOLS}) SELECT ${VTCOLS} FROM voucher_types`,
  'DROP TABLE voucher_types',
  'ALTER TABLE voucher_types_new RENAME TO voucher_types',
  vouchersTable('vouchers_new'),
  `INSERT INTO vouchers_new (${VCOLS}, vtype_id) SELECT ${VCOLS}, vtype_id FROM vouchers`,
  'DROP TABLE vouchers',
  'ALTER TABLE vouchers_new RENAME TO vouchers',
  'CREATE INDEX IF NOT EXISTS ix_vouchers_date ON vouchers(date)',
  'CREATE INDEX IF NOT EXISTS ix_vouchers_import ON vouchers(import_key)',
  'CREATE INDEX IF NOT EXISTS ix_vouchers_vtype ON vouchers(vtype_id)',
];

// the stock_items table as written in INVENTORY, for rebuilding it
const DDL_ITEMS = (() => { const a = INVENTORY.indexOf('CREATE TABLE IF NOT EXISTS stock_items ('); return INVENTORY.slice(a, INVENTORY.indexOf('\n);', a) + 3); })();
// stock items without the unique name: the description may repeat, the part no. (alias) is what's unique
const ITEM_COLS = 'id, name, alias, group_id, unit_id, opening_qty, opening_value, opening_godown_id, reorder_qty, sales_ledger_id, purchase_ledger_id, vat_rate, inr_rate, landing_rate, selling_rate, mrp, opening_cur, opening_fx, opening_frate, created_at';
const rebuildStockItems = () => {
  const ddl = DDL_ITEMS.replace('CREATE TABLE IF NOT EXISTS stock_items (', 'CREATE TABLE stock_items_new (');
  return [
    ddl,
    `INSERT INTO stock_items_new (${ITEM_COLS}) SELECT ${ITEM_COLS} FROM stock_items`,
    'DROP TABLE stock_items',
    'ALTER TABLE stock_items_new RENAME TO stock_items',
    "CREATE UNIQUE INDEX IF NOT EXISTS ux_items_part_no ON stock_items(alias COLLATE NOCASE) WHERE alias <> ''",
    'CREATE INDEX IF NOT EXISTS ix_items_name ON stock_items(name COLLATE NOCASE)',
  ];
};

const rebuildBillAllocs = () => [
  BILL_ALLOCS.split(';')[0].replace('CREATE TABLE IF NOT EXISTS bill_allocs (', 'CREATE TABLE bill_allocs_new ('),
  'INSERT INTO bill_allocs_new (id, voucher_id, ledger_id, kind, bill, amount, due) SELECT id, voucher_id, ledger_id, kind, bill, amount, due FROM bill_allocs',
  'DROP TABLE bill_allocs',
  'ALTER TABLE bill_allocs_new RENAME TO bill_allocs',
  'CREATE INDEX IF NOT EXISTS ix_bills_ledger ON bill_allocs(ledger_id, bill)',
  'CREATE INDEX IF NOT EXISTS ix_bills_voucher ON bill_allocs(voucher_id)',
];

// lines of memorandum and reversing journals: never read by the books
const MEMO = `CREATE TABLE IF NOT EXISTS memo_entries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id),
  ledger_id  INTEGER NOT NULL REFERENCES ledgers(id),
  amount     INTEGER NOT NULL,
  line       INTEGER NOT NULL DEFAULT 0,
  role       TEXT NOT NULL DEFAULT 'line'
);
CREATE TABLE IF NOT EXISTS memo_info (
  voucher_id INTEGER PRIMARY KEY REFERENCES vouchers(id),
  upto       TEXT                   -- reversing journal: applies up to this date
);
CREATE INDEX IF NOT EXISTS ix_memo_voucher ON memo_entries(voucher_id)`;

const ORDER_LINES = `CREATE TABLE IF NOT EXISTS order_lines (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id),
  item_id    INTEGER NOT NULL REFERENCES stock_items(id),
  godown_id  INTEGER REFERENCES godowns(id),
  qty        INTEGER NOT NULL,      -- thousandths, always positive
  rate       INTEGER NOT NULL DEFAULT 0,
  amount     INTEGER NOT NULL DEFAULT 0,
  due        TEXT,                  -- when the goods are due
  line       INTEGER NOT NULL DEFAULT 0
)`;

// NPR per 1 unit of a foreign currency, x 10000, from a date on (the latest on or before a day applies)
const RATES_TABLE = `CREATE TABLE IF NOT EXISTS currency_rates (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  code  TEXT NOT NULL,
  date  TEXT NOT NULL,
  rate  INTEGER NOT NULL CHECK (rate > 0),
  UNIQUE (code, date)
)`;

// How each voucher entry on a bill-by-bill ledger splits into bills (see bills.js)
const BILL_ALLOCS = `CREATE TABLE IF NOT EXISTS bill_allocs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id),
  ledger_id  INTEGER NOT NULL REFERENCES ledgers(id),
  kind       TEXT NOT NULL CHECK (kind IN ('new','agst','onacc','adv')), -- adv: money paid ahead, kept by name
  bill       TEXT NOT NULL DEFAULT '',
  amount     INTEGER NOT NULL,              -- signed paisa, like the entry
  due        TEXT                           -- for a new bill: when it falls due
);
CREATE INDEX IF NOT EXISTS ix_bills_ledger ON bill_allocs(ledger_id, bill);
CREATE INDEX IF NOT EXISTS ix_bills_voucher ON bill_allocs(voucher_id);`;

// bills a party already owed (or had paid ahead) when the books began, by name, as Tally keeps them
const OPENING_BILLS = `CREATE TABLE IF NOT EXISTS opening_bills (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ledger_id INTEGER NOT NULL REFERENCES ledgers(id),
  bill      TEXT NOT NULL,
  date      TEXT NOT NULL,                  -- the bill's own date (AD ISO), before the books began
  due       TEXT NOT NULL,
  amount    INTEGER NOT NULL                -- signed paisa, + Dr, like the ledger's opening balance
);
CREATE INDEX IF NOT EXISTS ix_opening_bills ON opening_bills(ledger_id)`;

// Steps that bring an older company file up to SCHEMA_VERSION. Key = version it moves the file to.
// One statement each; an ADD COLUMN whose column already exists is skipped.
export const MIGRATIONS = {
  2: ["ALTER TABLE company ADD COLUMN country TEXT NOT NULL DEFAULT 'Nepal'",
      "ALTER TABLE company ADD COLUMN postal_code TEXT NOT NULL DEFAULT ''"],
  3: ["ALTER TABLE company ADD COLUMN currency_symbol TEXT NOT NULL DEFAULT 'Rs.'"],
  4: [`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        role TEXT NOT NULL CHECK (role IN ('owner','accountant','entry','viewer')),
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
      'ALTER TABLE audit_log ADD COLUMN user TEXT'],
  5: ['ALTER TABLE vouchers ADD COLUMN import_key TEXT',
      'CREATE INDEX IF NOT EXISTS ix_vouchers_import ON vouchers(import_key)'],
  // Voucher types. Numbering moves from (base type, FY) to (voucher type, FY), so the vouchers
  // table is rebuilt; Book.migrate turns foreign keys off around this step.
  6: { rebuild: true, sql: () => [
    `CREATE TABLE IF NOT EXISTS voucher_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      base TEXT NOT NULL CHECK (base IN ('payment','receipt','contra','journal','sales','purchase')),
      prefix TEXT NOT NULL UNIQUE COLLATE NOCASE, width INTEGER NOT NULL DEFAULT 4, start_no INTEGER NOT NULL DEFAULT 1,
      narration TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    ...Object.entries(VOUCHER_TYPES).filter(([, t]) => !t.ret).map(([base, t]) =>
      `INSERT OR IGNORE INTO voucher_types (name, base, prefix, system) VALUES ('${t.label}', '${base}', '${t.prefix}', 1)`),
    vouchersTable('vouchers_new'),
    `INSERT INTO vouchers_new (${VCOLS}, vtype_id)
     SELECT ${VCOLS}, (SELECT t.id FROM voucher_types t WHERE t.base = vouchers.type AND t.system = 1) FROM vouchers`,
    'DROP TABLE vouchers',
    'ALTER TABLE vouchers_new RENAME TO vouchers',
    'CREATE INDEX IF NOT EXISTS ix_vouchers_date ON vouchers(date)',
    'CREATE INDEX IF NOT EXISTS ix_vouchers_import ON vouchers(import_key)',
    'CREATE INDEX IF NOT EXISTS ix_vouchers_vtype ON vouchers(vtype_id)',
  ] },
  // Credit Note and Debit Note become kinds of voucher: both tables are rebuilt with the wider list,
  // then Book.migrate adds their built-in voucher types.
  7: { rebuild: true, seedVoucherTypes: true, sql: rebuildVoucherTables },
  // Bill-wise details with credit days. Party ledgers get bill-by-bill on, their bills rebuilt from history.
  8: { billwiseParties: true, sql: () => [
    'ALTER TABLE ledgers ADD COLUMN billwise INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE ledgers ADD COLUMN credit_days INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE ledgers ADD COLUMN check_credit INTEGER NOT NULL DEFAULT 0',
    ...BILL_ALLOCS.split(';').map((x) => x.trim()).filter(Boolean),
  ] },
  // Inventory: items, units, godowns, stock moves, and the Stock Journal voucher
  9: { rebuild: true, seedVoucherTypes: true, seedGodown: true, sql: () => [
    ...INVENTORY.split(';').map((x) => x.trim()).filter(Boolean),
    ...rebuildVoucherTables(),
  ] },
  // Parties can be from any country (Indian suppliers, a buyer abroad); existing ones are in Nepal
  10: ["ALTER TABLE ledgers ADD COLUMN country TEXT NOT NULL DEFAULT 'Nepal'"],
  // Rates of exchange for showing foreign parties' amounts in their own currency
  11: { seedRates: true, sql: () => [RATES_TABLE] },
  // Ledgers can be marked "not in use" instead of deleted
  12: ['ALTER TABLE ledgers ADD COLUMN active INTEGER NOT NULL DEFAULT 1'],
  // More voucher kinds (notes, physical stock, manufacturing, orders, memorandum, payroll ...):
  // the kind lists widen, and stock lines can follow a note or order
  // memorandum and reversing journal lines, kept out of the books
  // Double Entry (payment, receipt, contra) and As Voucher (sales, purchase, notes): kept as Dr/Cr lines
  19: ['ALTER TABLE vouchers ADD COLUMN entry_mode TEXT'],
  // item rates: INR rate, landing rate, selling rate, MRP
  20: ['ALTER TABLE stock_items ADD COLUMN inr_rate INTEGER NOT NULL DEFAULT 0',
       'ALTER TABLE stock_items ADD COLUMN landing_rate INTEGER NOT NULL DEFAULT 0',
       'ALTER TABLE stock_items ADD COLUMN selling_rate INTEGER NOT NULL DEFAULT 0',
       'ALTER TABLE stock_items ADD COLUMN mrp INTEGER NOT NULL DEFAULT 0'],
  // opening stock rate in INR, NPR or USD
  21: ["ALTER TABLE stock_items ADD COLUMN opening_cur TEXT NOT NULL DEFAULT 'NPR'",
       'ALTER TABLE stock_items ADD COLUMN opening_fx REAL NOT NULL DEFAULT 1',
       'ALTER TABLE stock_items ADD COLUMN opening_frate INTEGER NOT NULL DEFAULT 0'],
  // the description may repeat across part numbers; the part no. is unique
  22: { rebuild: true, sql: rebuildStockItems },
  // Advance as its own bill-wise reference (Tally's "Advance")
  23: { rebuild: true, sql: rebuildBillAllocs },
  // province and the name to print on letters (Tally's mailing details)
  // TDS, interest on overdue bills, cost centres, bank reconciliation, print formats
  // the stock vouchers' prefixes in full words (only where no voucher has been numbered with the short one yet)
  26: [
    "UPDATE voucher_types SET prefix = 'REJECTION-IN' WHERE system = 1 AND base = 'rejections_in' AND prefix = 'RJI' AND NOT EXISTS (SELECT 1 FROM vouchers WHERE vtype_id = voucher_types.id) AND NOT EXISTS (SELECT 1 FROM voucher_types x WHERE x.prefix = 'REJECTION-IN' COLLATE NOCASE)",
    "UPDATE voucher_types SET prefix = 'REJECTION-OUT' WHERE system = 1 AND base = 'rejections_out' AND prefix = 'RJO' AND NOT EXISTS (SELECT 1 FROM vouchers WHERE vtype_id = voucher_types.id) AND NOT EXISTS (SELECT 1 FROM voucher_types x WHERE x.prefix = 'REJECTION-OUT' COLLATE NOCASE)",
    "UPDATE voucher_types SET prefix = 'MATERIAL-IN' WHERE system = 1 AND base = 'material_in' AND prefix = 'MIN' AND NOT EXISTS (SELECT 1 FROM vouchers WHERE vtype_id = voucher_types.id) AND NOT EXISTS (SELECT 1 FROM voucher_types x WHERE x.prefix = 'MATERIAL-IN' COLLATE NOCASE)",
    "UPDATE voucher_types SET prefix = 'MATERIAL-OUT' WHERE system = 1 AND base = 'material_out' AND prefix = 'MOUT' AND NOT EXISTS (SELECT 1 FROM vouchers WHERE vtype_id = voucher_types.id) AND NOT EXISTS (SELECT 1 FROM voucher_types x WHERE x.prefix = 'MATERIAL-OUT' COLLATE NOCASE)",
  ],
  25: { sql: () => [
    'ALTER TABLE ledgers ADD COLUMN tds_rate REAL NOT NULL DEFAULT 0',
    "ALTER TABLE ledgers ADD COLUMN tds_nature TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE ledgers ADD COLUMN interest_pct REAL NOT NULL DEFAULT 0',
    'ALTER TABLE entries ADD COLUMN cost_centre_id INTEGER',
    ...RECON_COST.split(';').map((x) => x.trim()).filter(Boolean),
  ] },
  24: ["ALTER TABLE ledgers ADD COLUMN province TEXT NOT NULL DEFAULT ''",
       "ALTER TABLE ledgers ADD COLUMN mailing_name TEXT NOT NULL DEFAULT ''"],
  // opening bills by name (from Tally)
  18: { sql: () => OPENING_BILLS.split(';').map((x) => x.trim()).filter(Boolean) },
  // stock group alias and "add up quantities"
  17: { sql: () => [
    "ALTER TABLE stock_groups ADD COLUMN alias TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE stock_groups ADD COLUMN add_qty INTEGER NOT NULL DEFAULT 0',
  ] },
  // per-item default ledgers and VAT rate
  16: { sql: () => [
    'ALTER TABLE stock_items ADD COLUMN sales_ledger_id INTEGER REFERENCES ledgers(id)',
    'ALTER TABLE stock_items ADD COLUMN purchase_ledger_id INTEGER REFERENCES ledgers(id)',
    'ALTER TABLE stock_items ADD COLUMN vat_rate REAL',
  ] },
  15: { seedVoucherTypes: true, sql: () => MEMO.split(';').map((x) => x.trim()).filter(Boolean) },
  // order lines: what was ordered (stock moves only when goods are delivered or received)
  14: { seedVoucherTypes: true, sql: () => [ORDER_LINES, 'CREATE INDEX IF NOT EXISTS ix_order_lines ON order_lines(voucher_id)'] },
  13: { rebuild: true, seedVoucherTypes: true, sql: () => [
    ...rebuildVoucherTables(),
    'ALTER TABLE stock_moves ADD COLUMN against_id INTEGER',
    'ALTER TABLE stock_moves ADD COLUMN tracked INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE stock_moves ADD COLUMN counted INTEGER',
    'CREATE INDEX IF NOT EXISTS ix_moves_against ON stock_moves(against_id)',
  ] },
};

/** The vouchers table. A function so migration 6 can rebuild it under another name. */
function vouchersTable(name) {
  return `CREATE TABLE IF NOT EXISTS ${name} (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL CHECK (type IN (${BASE_CHECK})),  -- base type
  vtype_id   INTEGER NOT NULL REFERENCES voucher_types(id),
  fy         TEXT NOT NULL,                -- e.g. 2083/84
  number     INTEGER NOT NULL,             -- per voucher type and fiscal year
  date       TEXT NOT NULL,                -- AD ISO yyyy-mm-dd
  narration  TEXT DEFAULT '',
  party_id   INTEGER REFERENCES ledgers(id),   -- sales/purchase party, or cash/bank account for P/R/C
  ref_no     TEXT DEFAULT '',              -- supplier bill no. etc.
  taxable    INTEGER NOT NULL DEFAULT 0,   -- paisa, sales/purchase only
  vat        INTEGER NOT NULL DEFAULT 0,   -- paisa, sales/purchase only
  total      INTEGER NOT NULL DEFAULT 0,   -- paisa, sum of Dr side
  cancelled  INTEGER NOT NULL DEFAULT 0,
  import_key TEXT,                         -- set when imported, so re-importing a file skips it
  entry_mode TEXT,                         -- 'voucher': entered as plain Dr/Cr lines (Double Entry / As Voucher)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (vtype_id, fy, number)
);`;
}

const VCOLS = 'id, type, fy, number, date, narration, party_id, ref_no, taxable, vat, total, cancelled, import_key, created_at, updated_at';

// bank reconciliation (the date a bank entry shows on the statement) and cost centres
const RECON_COST = `CREATE TABLE IF NOT EXISTS bank_recon (
  vkey      TEXT NOT NULL,      -- the voucher: its import key (cloud / imported) or v:<id>
  ledger_id INTEGER NOT NULL REFERENCES ledgers(id),
  bank_date TEXT NOT NULL,
  PRIMARY KEY (vkey, ledger_id)
);
CREATE TABLE IF NOT EXISTS cost_centres (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  parent_id INTEGER REFERENCES cost_centres(id)
);
CREATE TABLE IF NOT EXISTS print_formats (
  doc       TEXT PRIMARY KEY,   -- sales | purchase | receipt | payment | journal | contra | sales_order | ...
  name      TEXT NOT NULL DEFAULT '',
  template  TEXT NOT NULL DEFAULT '',  -- HTML with {{placeholders}}, empty = the built-in layout
  letterhead TEXT NOT NULL DEFAULT '', -- a picture (data URL) printed at the top
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;

export const DDL = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS company (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  name           TEXT NOT NULL,
  country        TEXT NOT NULL DEFAULT 'Nepal',
  address        TEXT DEFAULT '',
  postal_code    TEXT NOT NULL DEFAULT '',
  currency_symbol TEXT NOT NULL DEFAULT 'Rs.',   -- currency is always Nepalese Rupee; only the printed symbol varies
  pan            TEXT DEFAULT '',
  phone          TEXT DEFAULT '',
  email          TEXT DEFAULT '',
  vat_registered INTEGER NOT NULL DEFAULT 1,
  vat_rate       REAL    NOT NULL DEFAULT 13,
  books_from     TEXT NOT NULL            -- AD ISO date, first day of books
);

-- Chart of accounts. nature: A=Asset L=Liability I=Income E=Expense
-- gross = 1 means the group sits in the Trading part of P&L (affects gross profit)
CREATE TABLE IF NOT EXISTS groups (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  parent_id INTEGER REFERENCES groups(id),
  nature    TEXT NOT NULL CHECK (nature IN ('A','L','I','E')),
  gross     INTEGER NOT NULL DEFAULT 0,
  sort      INTEGER NOT NULL DEFAULT 100,
  system    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ledgers (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  group_id     INTEGER NOT NULL REFERENCES groups(id),
  opening      INTEGER NOT NULL DEFAULT 0,  -- paisa, signed: + Dr, - Cr
  pan          TEXT DEFAULT '',
  address      TEXT DEFAULT '',
  phone        TEXT DEFAULT '',
  system       INTEGER NOT NULL DEFAULT 0,
  billwise     INTEGER NOT NULL DEFAULT 0,  -- maintain balances bill-by-bill
  credit_days  INTEGER NOT NULL DEFAULT 0,  -- default credit period
  province     TEXT NOT NULL DEFAULT '',
  mailing_name TEXT NOT NULL DEFAULT '',
  check_credit INTEGER NOT NULL DEFAULT 0,  -- warn about overdue bills when entering a sale
  country      TEXT NOT NULL DEFAULT 'Nepal', -- a party's country, Nepal unless changed
  active       INTEGER NOT NULL DEFAULT 1,  -- 0 = not in use: hidden from voucher entry, history kept
  tds_rate     REAL NOT NULL DEFAULT 0,     -- TDS deducted on payments to this head / party (%), 0 = none
  tds_nature   TEXT NOT NULL DEFAULT '',    -- what the TDS is for (rent, service, commission …)
  interest_pct REAL NOT NULL DEFAULT 0,     -- interest a year on this party's overdue bills (%)
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Voucher types: the six base types plus any the company makes (Cash Sales, Branch Sales ...).
-- Each type numbers its own vouchers, per fiscal year, as PREFIX-0001.
${voucherTypesTable('voucher_types')}

${vouchersTable('vouchers')}
-- amount is signed paisa: + Dr, - Cr. Each voucher's entries sum to zero.
CREATE TABLE IF NOT EXISTS entries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id),
  ledger_id  INTEGER NOT NULL REFERENCES ledgers(id),
  amount     INTEGER NOT NULL,
  line       INTEGER NOT NULL DEFAULT 0,
  role       TEXT NOT NULL DEFAULT 'line',  -- line | party | vat | account
  cost_centre_id INTEGER                    -- which cost centre this line belongs to (optional)
);

CREATE INDEX IF NOT EXISTS ix_entries_voucher ON entries(voucher_id);
CREATE INDEX IF NOT EXISTS ix_entries_ledger  ON entries(ledger_id);
CREATE INDEX IF NOT EXISTS ix_vouchers_date   ON vouchers(date);
CREATE INDEX IF NOT EXISTS ix_vouchers_import ON vouchers(import_key);
CREATE INDEX IF NOT EXISTS ix_vouchers_vtype  ON vouchers(vtype_id);

-- Closing stock value as on a date (entered by hand while inventory is off).
${BILL_ALLOCS}
${OPENING_BILLS};

${INVENTORY}
CREATE UNIQUE INDEX IF NOT EXISTS ux_items_part_no ON stock_items(alias COLLATE NOCASE) WHERE alias <> '';
CREATE INDEX IF NOT EXISTS ix_items_name ON stock_items(name COLLATE NOCASE);

${RATES_TABLE};

${ORDER_LINES};
CREATE INDEX IF NOT EXISTS ix_order_lines ON order_lines(voucher_id);

${MEMO};
${RECON_COST};

CREATE TABLE IF NOT EXISTS stock_values (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  date   TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL
);

-- Users when security is on. No passwords here: a password unlocks the encrypted file itself.
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role       TEXT NOT NULL CHECK (role IN ('owner','accountant','entry','viewer')),
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Nothing is hard-deleted. Every change is logged here (IRD-style audit trail).
CREATE TABLE IF NOT EXISTS audit_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        TEXT NOT NULL DEFAULT (datetime('now')),
  action    TEXT NOT NULL,       -- create | update | cancel
  entity    TEXT NOT NULL,       -- voucher | ledger | group | company
  entity_id INTEGER,
  before    TEXT,
  after     TEXT,
  user      TEXT                 -- who did it, when security is on
);
`;

// Tally-style predefined groups. [name, parent, nature, gross, sort]
export const DEFAULT_GROUPS = [
  ['Capital Account', null, 'L', 0, 10],
  ['Reserves & Surplus', 'Capital Account', 'L', 0, 11],
  ['Loans (Liability)', null, 'L', 0, 20],
  ['Bank OD A/c', 'Loans (Liability)', 'L', 0, 21],
  ['Secured Loans', 'Loans (Liability)', 'L', 0, 22],
  ['Unsecured Loans', 'Loans (Liability)', 'L', 0, 23],
  ['Current Liabilities', null, 'L', 0, 30],
  ['Duties & Taxes', 'Current Liabilities', 'L', 0, 31],
  ['Provisions', 'Current Liabilities', 'L', 0, 32],
  ['Sundry Creditors', 'Current Liabilities', 'L', 0, 33],
  ['Suspense A/c', null, 'L', 0, 40],

  ['Fixed Assets', null, 'A', 0, 50],
  ['Investments', null, 'A', 0, 60],
  ['Current Assets', null, 'A', 0, 70],
  ['Bank Accounts', 'Current Assets', 'A', 0, 71],
  ['Cash-in-Hand', 'Current Assets', 'A', 0, 72],
  ['Deposits (Asset)', 'Current Assets', 'A', 0, 73],
  ['Loans & Advances (Asset)', 'Current Assets', 'A', 0, 74],
  ['Stock-in-Hand', 'Current Assets', 'A', 0, 75],
  ['Sundry Debtors', 'Current Assets', 'A', 0, 76],

  ['Sales Accounts', null, 'I', 1, 80],
  ['Direct Incomes', null, 'I', 1, 81],
  ['Indirect Incomes', null, 'I', 0, 82],
  ['Purchase Accounts', null, 'E', 1, 90],
  ['Direct Expenses', null, 'E', 1, 91],
  ['Indirect Expenses', null, 'E', 0, 92],
];

// [name, group]
export const DEFAULT_LEDGERS = [
  ['Cash', 'Cash-in-Hand'],
  ['Profit & Loss A/c', 'Reserves & Surplus'],
  ['VAT', 'Duties & Taxes'],
  ['Sales', 'Sales Accounts'],
  ['Purchase', 'Purchase Accounts'],
];


