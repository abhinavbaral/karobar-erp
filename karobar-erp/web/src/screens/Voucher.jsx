import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useApp } from '../state/app.jsx';
import { DateInput, AmountInput, LedgerPicker, Modal, Kbd, Amount, Foreign } from '../components/ui.jsx';
import { LedgerForm, LedgerAlterModal } from '../components/LedgerForm.jsx';
import BillsModal from '../components/BillsModal.jsx';
import { ItemLines, newItemRow } from '../components/ItemLines.jsx';
import { HitModal } from '../components/HitModal.jsx';
import { qtyText } from '../db/inventory.js';
import { useHotkeys, enterToNext } from '../components/keys.js';
import { VOUCHER_TYPES, TRACKS, ORDER_FOR, groupOf } from '../db/schema.js';
import { fyOf, todayIso, toBSLong, toBS } from '../lib/nepdate.js';
import { money, amountInWords } from '../lib/money.js';
import { invoiceHtml, voucherHtml } from '../print/docs.js';
import { LedgerPeeks } from '../components/LedgerPeek.jsx';
import { printHtml, savePdf, canSavePdf } from '../print/printer.js';

// picking an item on these fills its selling rate
const SELLING_TYPES = ['sales', 'sales_order', 'delivery_note'];

const COPIES = {
  both: ['Original (for buyer)', 'Copy (for seller)'],
  original: ['Original (for buyer)'],
  copy: ['Copy of original'],
};

// The date of the last saved voucher carries to the next one, like Tally, until the
// Current Date is changed. { date, base } where base is the Current Date it was entered under.
let keySeq = 0;
const newLine = (over = {}) => ({ key: ++keySeq, ledgerId: null, amount: 0, side: 'Dr', ...over });

const STOCK_HELP = {
  stock_journal: 'Out lines leave at the average cost; In lines take the value you type (leave it 0 to bring them in at the average cost). Moving stock between godowns: the same item Out of one and In to the other.',
  manufacturing_journal: 'Used lines leave at the average cost; Made lines take that cost between them (by quantity) unless you type a value.',
  physical_stock: 'Type what you counted. The books take the count as the stock on this day; the difference goes in or out at the average cost.',
  delivery_note: 'Goods sent to the customer before the bill. Stock goes out now; the sales invoice made from this note won’t move it again.',
  receipt_note: 'Goods received before the supplier’s bill, at their cost. The purchase made from this note won’t add them again.',
  rejections_in: 'Goods the customer sent back from a delivery note. They come back in at the average cost.',
  rejections_out: 'Goods sent back to the supplier from a receipt note.',
  material_in: 'Goods received from a job worker or other party, at the cost you type (0 = average cost). No accounts are touched.',
  material_out: 'Goods sent to a job worker or other party. They leave at the average cost. No accounts are touched.',
  sales_order: 'What the customer ordered. Nothing moves yet; delivery notes and sales invoices are made against it, and Orders Outstanding shows what is left.',
  purchase_order: 'What you ordered from the supplier. Nothing moves yet; receipt notes and purchases are made against it.',
  job_work_in_order: 'Work a party has given you. Material In is made against it as their goods arrive.',
  job_work_out_order: 'Work you give to a job worker. Material Out is made against it as you send them goods.',
};

const ACCOUNT_LABEL = { payment: 'Paid from', receipt: 'Received into', contra: 'Transfer from' };
const LINES_LABEL = { payment: 'Paid to', receipt: 'Received from', contra: 'Transfer to', sales: 'Sales ledger', purchase: 'Purchase ledger', credit_note: 'Sales ledger', debit_note: 'Purchase ledger', journal: 'Ledger' };

/** The voucher type a new voucher starts with: the one asked for, else the last one used for this kind */
function startVtype(book, type, vtypeId) {
  const ok = (t) => t && t.base === type && t.active && !book.isCloudVtype?.(t); // never start a new voucher as "Karobar …"
  const asked = vtypeId && book.voucherType(Number(vtypeId));
  if (ok(asked)) return asked;
  const last = book.voucherType(Number(book.getMeta(`vtype_${type}`, 0)));
  return ok(last) ? last : book.baseVtype(type);
}

function blankForm(book, type, date, workDate = todayIso(), vtypeId = null) {
  const vt = startVtype(book, type, vtypeId);
  const f = { type, vtypeId: vt.id, date: date || workDate, partyId: null, refNo: '', narration: vt.narration || '', applyVat: !!book.company().vat_registered, lines: [newLine()], bills: {} };
  const trade = VOUCHER_TYPES[type].trade;
  const tradeLedger = trade ? book.systemLedger(trade === 'sales' ? 'Sales' : 'Purchase').id : null;
  if (trade) {
    // with stock items, an invoice lists items; without, it is an accounting invoice
    f.itemMode = book.hasInventory() && book.getMeta(`accounting_${type}`, '0') !== '1';
    f.items = [newItemRow()];
    f.itemLedgerId = tradeLedger;
    f.lines = f.itemMode ? [newLine()] : [newLine({ ledgerId: tradeLedger })];
  }
  if (VOUCHER_TYPES[type].stockOnly) { f.moves = [newItemRow({ dir: 'out' })]; f.lines = []; f.applyVat = false; }
  if (type === 'payment' || type === 'contra') f.partyId = book.systemLedger('Cash').id;
  if (type === 'journal' || VOUCHER_TYPES[type].nonPosting) f.lines = [newLine({ side: 'Dr' })];
  if (VOUCHER_TYPES[type].reversing) f.upto = f.date;
  // Double Entry / As Voucher, if that is the mode last used for this kind of voucher (Ctrl+H)
  if (AS_VOUCHER_OK(type) && book.getMeta(`vmode_${type}`, '') === 'voucher') {
    Object.assign(f, { asVoucher: true, itemMode: false, partyId: null, lines: [newLine({ side: 'Dr' })] });
  }
  return f;
}

/** Kinds that can be entered as plain Dr/Cr lines: TallyPrime's Double Entry and As Voucher */
const AS_VOUCHER_OK = (type) => ['payment', 'receipt', 'contra'].includes(type) || !!VOUCHER_TYPES[type].trade;

/** Can a saved voucher be shown as plain Dr/Cr lines? Not one with stock items. */
const asVoucherFits = (v) => AS_VOUCHER_OK(v.type) && !v.moves?.length && !VOUCHER_TYPES[v.type].stockOnly;

let noOf = () => '';
let itemLedgerOf = () => null;
let tradeLedgerOf = () => null;
function formFromVoucher(v, asVoucher = v.entry_mode === 'voucher') {
  if (asVoucher) {
    // every entry is a line, as the user typed it
    return {
      id: v.id, type: v.type, vtypeId: v.vtype_id, date: v.date, partyId: v.party_id, refNo: v.ref_no, narration: v.narration,
      applyVat: v.vat > 0, cancelled: v.cancelled, number: v.number, fy: v.fy, bills: billsByLedger(v.bills || []),
      asVoucher: true, itemMode: false, items: [newItemRow()],
      lines: v.entries.map((e) => newLine({ ledgerId: e.ledger_id, amount: Math.abs(e.amount), side: e.amount > 0 ? 'Dr' : 'Cr' })),
    };
  }
  // on an invoice, a line on the party's side came off the bill (a discount)
  const partySign = VOUCHER_TYPES[v.type].trade ? Math.sign(v.entries.find((e) => e.role === 'party')?.amount || 0) : 0;
  let lines = v.entries.filter((e) => (v.type === 'journal' || VOUCHER_TYPES[v.type].nonPosting ? true : e.role === 'line'))
    .map((e) => newLine({ ledgerId: e.ledger_id, amount: Math.abs(e.amount), side: e.amount > 0 ? 'Dr' : 'Cr', less: partySign !== 0 && Math.sign(e.amount) === partySign }));
  const stock = {};
  if (v.orderLines?.length) {
    stock.moves = [...v.orderLines.map((m) => newItemRow({ itemId: m.item_id, godownId: m.godown_id, qty: m.qty, rate: m.rate, amount: m.amount })), newItemRow()];
    stock.due = v.orderLines[0].due || null;
  }
  if (v.moves?.length) {
    const rows = v.moves.map((m) => newItemRow({
      itemId: m.item_id, godownId: m.godown_id, qty: m.counted != null ? m.counted : Math.abs(m.qty), rate: m.rate, amount: m.amount,
      dir: m.qty < 0 ? 'out' : 'in', againstId: m.against_id || null, againstNo: m.against_id ? noOf(m.against_id) : null,
    }));
    if (VOUCHER_TYPES[v.type].stockOnly) {
      stock.moves = [...rows, newItemRow({ dir: 'out' })];
    } else {
      stock.itemMode = true;
      stock.items = [...rows, newItemRow()];
      const itemEntries = v.entries.filter((e) => e.role === 'items');
      if (itemEntries.length) {
        // items with their own ledger went there; the voucher's ledger is the one that took the rest
        const own = new Set(v.moves.map((m) => itemLedgerOf(m.item_id, v.type)).filter(Boolean));
        stock.itemLedgerId = itemEntries.find((e) => !own.has(e.ledger_id))?.ledger_id || tradeLedgerOf(v.type);
      } else {
        // older vouchers: the first line is where the items' total went; the rest are other charges
        stock.itemLedgerId = lines[0]?.ledgerId;
        lines = lines.slice(1);
      }
      if (!lines.length) lines = [newLine()];
    }
  }
  return {
    id: v.id, type: v.type, vtypeId: v.vtype_id, date: v.date, partyId: v.party_id, refNo: v.ref_no, narration: v.narration,
    applyVat: v.vat > 0, lines: lines.length ? lines : [newLine()], cancelled: v.cancelled, number: v.number, fy: v.fy,
    bills: billsByLedger(v.bills || []),
    upto: v.upto || null,
    ...stock,
  };
}

/** A saved voucher as a new one (TallyPrime's Alt+2, duplicate): same lines, no number, no bill or note links */
function copyOf(f) {
  const strip = (rows) => rows?.map(({ key, ...r }) => newItemRow({ ...r, againstId: null, againstNo: null })); // eslint-disable-line no-unused-vars
  return {
    ...f, id: undefined, number: undefined, cancelled: 0, bills: {},
    lines: f.lines.map((l) => newLine({ ledgerId: l.ledgerId, amount: l.amount, side: l.side, less: l.less, pct: l.pct })),
    ...(f.items ? { items: strip(f.items) } : {}), ...(f.moves ? { moves: strip(f.moves) } : {}),
  };
}

/** The voucher as the engine takes it */
function inputOf(f) {
  return {
    id: f.id, type: f.type, vtypeId: f.vtypeId, date: f.date, partyId: f.partyId, refNo: f.refNo, narration: f.narration, due: f.due || null, upto: f.upto || null,
    applyVat: f.applyVat, lines: f.lines.map((l) => ({ ledgerId: l.ledgerId, amount: l.amount, side: l.side, ...(l.less && !f.asVoucher ? { less: true } : {}) })),
    ...(f.costCentres && Object.keys(f.costCentres).length ? { costCentres: f.costCentres } : {}),
    ...(f.asVoucher ? { asVoucher: true } : {}),
    ...(f.itemMode && !f.asVoucher ? { items: f.items.filter((r) => r.itemId), itemLedgerId: f.itemLedgerId } : {}),
    ...(f.moves ? { moves: f.moves.filter((r) => r.itemId).map((r) => (VOUCHER_TYPES[f.type].moves === 'signed'
      ? { ...r, qty: r.dir === 'out' ? -r.qty : r.qty, rate: r.dir === 'out' ? 0 : r.rate, amount: r.dir === 'out' ? 0 : r.amount }
      : r)) } : {}),
  };
}

/** Stored allocations -> { ledgerId: [{ kind, bill, amount, due }] } with positive amounts, as the form keeps them */
function billsByLedger(rows) {
  const out = {};
  for (const a of rows) (out[a.ledger_id] ||= []).push({ kind: a.kind, bill: a.bill, amount: Math.abs(a.amount), due: a.due });
  return out;
}

export default function Voucher({ params }) {
  const { book, version, nav, showToast, confirm, workDate, closeCompany } = useApp();
  noOf = (id) => { const v = book.get('SELECT * FROM vouchers WHERE id = ?', [id]); return v ? book.voucherNo(v) : ''; };
  itemLedgerOf = (itemId, type) => book.itemLedgerFor(book.stockItem(itemId), type);
  tradeLedgerOf = (type) => book.systemLedger(VOUCHER_TYPES[type].trade === 'sales' ? 'Sales' : 'Purchase').id;
  // a saved voucher the invoice layout can't hold (an import with discounts, round-off…) opens As Voucher, as Dr/Cr lines
  const openForm = (v) => {
    const f = formFromVoucher(v, v.entry_mode === 'voucher' || (asVoucherFits(v) && !book.formFits(v)));
    const cc = Object.fromEntries((v.entries || []).filter((e) => e.cost_centre_id).map((e) => [e.ledger_id, e.cost_centre_id]));
    return Object.keys(cc).length ? { ...f, costCentres: cc } : f;
  };
  const [form, setForm] = useState(() => (params.id ? openForm(book.voucher(params.id))
    : params.copyFrom ? copyOf(openForm(book.voucher(params.copyFrom)))
      : blankForm(book, params.type || 'sales', null, workDate, params.vtypeId)));
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState('');
  const [hitOpen, setHitOpen] = useState(false);
  const [creating, setCreating] = useState(null);
  const [altering, setAltering] = useState(null); // { id, done } while a ledger is open to alter (Ctrl+Enter in a list)
  const refs = useRef({});
  const partyRef = useRef(null);
  const narrRef = useRef(null);
  const rootRef = useRef(null);

  const { type } = form;
  const meta = VOUCHER_TYPES[type];
  // a sale/purchase (or a rejection) can be filled from the party's pending delivery/receipt notes
  const fromKinds = [TRACKS[type] || meta.against, ORDER_FOR[type]].filter((k) => k && book.kindsInUse().includes(k));
  const sources = useMemo(
    () => (form.partyId ? fromKinds.map((k) => ({ kind: k, notes: book.pendingNotes(k, form.partyId, { exceptVoucher: form.id || null }) })).filter((x) => x.notes.length) : []),
    [book, version, fromKinds.join(), form.partyId, form.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [picking, setPicking] = useState(null); // the kind being picked from
  const fromButtons = sources.length > 0 && !form.cancelled && (
    <div className="from-notes">
      {sources.map((x) => <button key={x.kind} className="ghost small" onClick={() => setPicking(x.kind)}>Fill from {VOUCHER_TYPES[x.kind].label.toLowerCase()}s ({x.notes.length} pending)</button>)}
      <span className="muted small">{sources.some((x) => !VOUCHER_TYPES[x.kind].order) && (TRACKS[type] ? 'Goods already sent or received on a note are billed here without moving stock again.' : '')}</span>
    </div>
  );
  const kinds = book.kindsInUse();
  const acctKinds = kinds.filter((k) => groupOf(k) === 'Accounting');
  const moreKinds = kinds.filter((k) => groupOf(k) !== 'Accounting');
  const vt = book.voucherType(form.vtypeId) || book.baseVtype(type);
  const series = book.voucherTypes({ base: type, activeOnly: true }).filter((t) => !book.isCloudVtype?.(t) || t.id === form.vtypeId); // one Sales, not Sales + Karobar Sales
  const company = book.company();
  const trade = VOUCHER_TYPES[type].trade;
  const isInvoice = !!trade;
  const isReturn = !!VOUCHER_TYPES[type].ret;
  const stockOnly = !!VOUCHER_TYPES[type].stockOnly;
  const canItems = isInvoice && book.hasInventory();
  // TallyPrime's Ctrl+H, Change Mode: Item Invoice / Accounting Invoice / As Voucher, or Single / Double Entry
  const modes = trade
    ? [...(book.hasInventory() ? [['item', 'Item Invoice']] : []), ['accounting', 'Accounting Invoice'], ['voucher', 'As Voucher']]
    : ['payment', 'receipt', 'contra'].includes(type) ? [['single', 'Single Entry'], ['voucher', 'Double Entry']] : [];
  const modeNow = form.asVoucher ? 'voucher' : trade ? (form.itemMode ? 'item' : 'accounting') : 'single';
  const [choosingMode, setChoosingMode] = useState(false);
  // the key buttons: opened from the arrow at the bottom right, the voucher narrows beside them; remembered
  const [keysPop, setKeysPopRaw] = useState(() => { try { return localStorage.getItem('kk.keysPinned') === '1'; } catch { return false; } });
  const setKeysPop = (fn) => setKeysPopRaw((x) => { const v = typeof fn === 'function' ? fn(x) : fn; try { localStorage.setItem('kk.keysPinned', v ? '1' : '0'); } catch { /* not kept */ } return v; });
  // the ledgers picked on this voucher, newest first, for the reports under it
  const [peekIds, setPeekIds] = useState([]);
  const pickedIds = [form.partyId, ...(form.lines || []).map((l) => l.ledgerId)].filter(Boolean).map(Number);
  const pickedKey = [...new Set(pickedIds)].join(',');
  useEffect(() => {
    setPeekIds((was) => { const now = new Set(pickedIds); const added = [...now].filter((id) => !was.includes(id)).reverse(); return [...added, ...was.filter((id) => now.has(id))]; });
  }, [pickedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const setMode = (m) => {
    setChoosingMode(false);
    if (editing || m === modeNow || !modes.some(([k]) => k === m)) return;
    book.setMeta(`vmode_${type}`, m === 'voucher' ? 'voucher' : ''); // remembered per kind of voucher
    if (trade && m !== 'voucher') book.setMeta(`accounting_${type}`, m === 'item' ? '0' : '1');
    const tradeLedger = trade ? book.systemLedger(trade === 'sales' ? 'Sales' : 'Purchase').id : null;
    if (m === 'voucher') {
      // what is typed so far becomes Dr/Cr lines (an invoice's party, items' ledger, VAT…)
      let lines = [];
      try { lines = book.buildEntries(inputOf(formRef.current)).entries.map((e) => newLine({ ledgerId: e.ledger_id, amount: Math.abs(e.amount), side: e.amount > 0 ? 'Dr' : 'Cr' })); } catch { lines = []; }
      if (form.itemMode && (form.items || []).some((r) => r.itemId)) lines = []; // items can't come along: start clean
      update({ asVoucher: true, itemMode: false, items: [newItemRow()], partyId: null, lines: lines.length ? lines : [newLine({ side: 'Dr' })] });
    } else if (m === 'single') {
      update({ asVoucher: false, partyId: type === 'receipt' ? null : book.systemLedger('Cash').id, lines: [newLine()] });
    } else {
      update({ asVoucher: false, itemMode: m === 'item', partyId: form.asVoucher ? null : form.partyId, lines: m === 'item' ? [newLine()] : [newLine({ ledgerId: tradeLedger })], items: [newItemRow()], itemLedgerId: tradeLedger });
    }
    requestAnimationFrame(() => (rootRef.current?.querySelector('[data-first]') || rootRef.current?.querySelector('.picker input'))?.focus());
  };
  const changeMode = () => {
    if (!modes.length) return showToast('This voucher has one mode');
    if (editing) return showToast('The mode is fixed once a voucher is saved. Duplicate it (Alt+2) to enter it another way.');
    setChoosingMode(true);
  };
  const isJournal = type === 'journal' || !!VOUCHER_TYPES[type].nonPosting;
  const asV = !!form.asVoucher; // Double Entry / As Voucher
  const drcr = isJournal || asV; // lines carry Dr/Cr
  const editing = !!form.id;
  // a new voucher follows the Current Date, so one left open past midnight moves to the new day,
  // unless its date was typed in by hand (a back-dated bill)
  const seenWorkDate = useRef(workDate);
  useEffect(() => {
    if (seenWorkDate.current === workDate) return; // only when the day changes, not on opening (a duplicate keeps its date)
    seenWorkDate.current = workDate;
    if (!editing) setForm((f) => (f.id || f.dateSet || f.date === workDate ? f : { ...f, date: workDate }));
  }, [workDate]); // eslint-disable-line react-hooks/exhaustive-deps
  // an imported voucher whose layout the form can't hold is shown read-only, so saving can't change it
  const [fits] = useState(() => (params.id ? book.formFits(book.voucher(params.id)) || asVoucherFits(book.voucher(params.id)) : true));
  const mayEdit = fits && book.can(editing ? 'voucher.alter' : 'voucher.create');
  const mayCancel = book.can('voucher.cancel');

  const formRef = useRef(form);
  formRef.current = form;
  // functional updates: several edits can land in one keypress (amount commit + new line)
  const update = (patch) => {
    setForm((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }));
    setDirty(true);
    setErr('');
  };
  const setLine = (key, patch) => update((f) => ({ lines: f.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));

  // ---------- ledger filters (stable so the pickers don't rebuild every render) ----------
  const asVLines = !!form.asVoucher && type !== 'contra'; // Double Entry / As Voucher lines take any ledger (contra: cash and bank)
  const filters = useMemo(() => {
    const nat = (l) => book.group(l.group_id)?.nature;
    const cashBank = (l) => book.isCashOrBank(l.id);
    return {
      account: cashBank,
      // a sale's or purchase's party: cash, bank (Bank OD too), customers and suppliers, nothing else (not VAT, not P&L)
      party: (l) => cashBank(l) || book.ledgerIn(l.id, 'Sundry Debtors', 'Sundry Creditors', 'Bank OD A/c'),
      line: asVLines ? null
        : type === 'contra' ? cashBank
        // a sale's lines: income, or an expense such as Discount Allowed or freight recovered; a purchase's: expense,
        // fixed asset, or an income such as Discount Received
        : trade === 'sales' ? (l) => nat(l) === 'I' || nat(l) === 'E'
        : trade === 'purchase' ? (l) => nat(l) === 'E' || nat(l) === 'I' || book.ledgerIn(l.id, 'Fixed Assets')
        : null,
    };
  }, [book, version, type, asVLines]); // eslint-disable-line react-hooks/exhaustive-deps

  const defaultGroup = (where) => {
    const n = where === 'party'
      ? (trade === 'purchase' ? 'Sundry Creditors' : 'Sundry Debtors')
      : where === 'account' ? 'Bank Accounts'
      : trade === 'sales' ? 'Sales Accounts' : trade === 'purchase' ? 'Purchase Accounts' : null;
    return n ? book.groupByName(n).id : null;
  };
  // a new discount ledger made from an invoice line goes under Indirect Expenses (a sale) or Indirect Incomes (a purchase)
  const discountGroup = () => book.groupByName(trade === 'purchase' ? 'Indirect Incomes' : 'Indirect Expenses').id;
  const onCreate = (where) => (name, done) => setCreating({ name, group_id: where === 'line' && trade && /discount|rebate/i.test(name || '') ? discountGroup() : defaultGroup(where), done });
  const onAlter = book.can('ledger.alter') ? (id, done) => setAltering({ id, done }) : undefined;

  // ---------- totals ----------
  const itemsTotal = form.itemMode ? form.items.reduce((s, r) => s + (r.itemId ? r.amount : 0), 0) : 0;
  const pctCol = isInvoice && !form.asVoucher; // invoice lines: % column, and lines that come off the bill
  const isLess = (l) => pctCol && !!l.less;
  const addsTotal = form.lines.reduce((s, l) => s + (l.ledgerId && !isLess(l) ? l.amount : 0), 0);
  const lessTotal = form.lines.reduce((s, l) => s + (l.ledgerId && isLess(l) ? l.amount : 0), 0);
  const lineTotal = itemsTotal + addsTotal - lessTotal;
  // the amount a line's % is taken of: the items and every line above it
  const pctBase = (idx) => itemsTotal + form.lines.slice(0, idx).reduce((s, l) => s + (l.ledgerId ? (isLess(l) ? -l.amount : l.amount) : 0), 0);
  const dr = form.lines.filter((l) => l.side === 'Dr' && l.ledgerId).reduce((s, l) => s + l.amount, 0);
  const cr = form.lines.filter((l) => l.side === 'Cr' && l.ledgerId).reduce((s, l) => s + l.amount, 0);
  const vatOn = isInvoice && !asV && form.applyVat && company.vat_registered;
  const tax = isInvoice && !asV
    ? book.invoiceTax(form.itemMode ? form.items.filter((r) => r.itemId) : [], addsTotal, vatOn, lessTotal)
    : { taxable: lineTotal, exempt: 0, vat: 0, rates: [] };
  const vat = tax.vat;
  const grand = lineTotal + vat;
  // a line given as a % follows the amount it is taken of (items change, a line above changes)
  useEffect(() => {
    if (!pctCol) return;
    let base = itemsTotal;
    let changed = false;
    const lines = form.lines.map((l) => {
      let { amount } = l;
      const p = l.pct != null && l.pct !== '' ? Number(String(l.pct).replace('%', '')) : NaN;
      if (l.ledgerId && Number.isFinite(p)) amount = Math.max(0, Math.round((base * p) / 100));
      if (l.ledgerId) base += l.less ? -amount : amount;
      if (amount === l.amount) return l;
      changed = true;
      return { ...l, amount };
    });
    if (changed) setForm((f) => ({ ...f, lines }));
  }, [itemsTotal, form.lines, pctCol]); // eslint-disable-line react-hooks/exhaustive-deps
  const oddRates = tax.rates.filter((r) => r.rate > 0 && r.rate !== Number(company.vat_rate));
  // items that go to their own ledger, not the one chosen below
  const ownLedgerItems = form.itemMode ? form.items.filter((r) => r.itemId && book.itemLedgerFor(book.stockItem(r.itemId), type)) : [];

  const number = book.formatNo(vt, editing && form.fy === fyOf(form.date) ? form.number : book.nextNumber(vt.id, fyOf(form.date)));

  // ---------- bill-wise ----------
  // What each bill-by-bill ledger in this voucher will do to its bills. The user's own picks are kept
  // while they still add up to the entry; otherwise the defaults (new bill / oldest first) show.
  const [billsFor, setBillsFor] = useState(null); // ledgerId being changed
  const billPlanRef = useRef([]);
  const billPlan = useMemo(() => {
    let built;
    try { built = book.buildEntries(inputOf(form)); } catch { return []; }
    const nets = new Map();
    for (const e of built.entries) nets.set(e.ledger_id, (nets.get(e.ledger_id) || 0) + e.amount);
    const picks = {};
    for (const [lid, allocs] of Object.entries(form.bills || {})) {
      if (allocs.reduce((s, a) => s + a.amount, 0) === Math.abs(nets.get(Number(lid)) || 0)) picks[lid] = allocs;
    }
    const billName = type === 'purchase' && form.refNo.trim() ? form.refNo.trim() : number;
    const plan = (bills) => book.planBills({ ...inputOf(form), bills }, built.entries, { voucherId: form.id || null, billName });
    try { return plan(picks); } catch { try { return plan({}); } catch { return []; } }
  }, [form, book, version, number]); // eslint-disable-line react-hooks/exhaustive-deps
  billPlanRef.current = billPlan;

  const partyBal = form.partyId ? book.balanceOf(form.partyId, form.date) : null;

  // ---------- line flow ----------
  // Enter on the last amount opens a new line (a journal only while it is unbalanced),
  // otherwise jumps to narration. flushSync renders the new row at once so the next
  // keystroke lands in it, however fast the user types.
  const amountKeyDown = (idx) => (e) => {
    if (e.key !== 'Enter' || e.ctrlKey || e.altKey) return;
    if (idx !== formRef.current.lines.length - 1) return; // enterToNext handles it
    e.preventDefault();
    e.stopPropagation();
    const hasValue = !!e.target.value.trim();
    const fresh = newLine();
    let added = false;
    flushSync(() => update((f) => {
      if (drcr) {
        const diff = f.lines.filter((x) => x.ledgerId).reduce((s, x) => s + (x.side === 'Dr' ? x.amount : -x.amount), 0);
        if (!diff) return {};
        added = true;
        return { lines: [...f.lines, { ...fresh, side: diff > 0 ? 'Cr' : 'Dr', amount: Math.abs(diff) }] };
      }
      if (!hasValue) return {};
      added = true;
      return { lines: [...f.lines, fresh] };
    }));
    const target = added ? (drcr ? rootRef.current?.querySelector('.v-lines tbody tr:last-child select') : refs.current[fresh.key]) : narrRef.current;
    target?.focus();
  };

  const removeLine = (key) => update((f) => {
    const lines = f.lines.filter((l) => l.key !== key);
    return { lines: lines.length ? lines : [newLine()] };
  });

  // ---------- save / cancel / leave ----------
  const reset = useCallback((t = type, keepDate = true, vtypeId = null) => {
    flushSync(() => {
      setForm(blankForm(book, t, keepDate ? form.date : null, workDate, vtypeId));
      setDirty(false);
      setErr('');
    });
    const first = rootRef.current?.querySelector('[data-first]') || rootRef.current?.querySelector('.picker input');
    first?.focus();
    first?.select?.();
  }, [book, type, form.date, workDate]);

  // Ctrl+A while still typing in a field: commit that field first, then save the latest form
  const saveRef = useRef(null);
  // ---------- printing ----------
  const [printAfter, setPrintAfter] = useState(() => book.getMeta('print_after_save', '0') === '1');
  const [copies, setCopies] = useState(() => book.getMeta('invoice_copies', 'both'));
  const hasDoc = (type === 'sales' || isReturn) && !asV; // documents that go to the other party (an As Voucher entry prints as a voucher)
  const docFor = (id) => (hasDoc ? invoiceHtml(book, id, COPIES[copies] || COPIES.both) : voucherHtml(book, id));
  const doPrint = async (id = form.id) => {
    if (!id) return;
    try { await printHtml(docFor(id)); } catch (e) { showToast(e.message, 'warn'); }
  };
  const doPdf = async () => {
    try {
      const v = book.voucher(form.id);
      if (await savePdf(docFor(form.id), `${vt.name} ${book.voucherNo(v)}`)) showToast('PDF saved');
    } catch (e) { showToast(e.message, 'warn'); }
  };

  const save = () => {
    const el = document.activeElement;
    if (el && rootRef.current?.contains(el) && el.tagName === 'INPUT') {
      flushSync(() => el.blur());
      el.focus();
    }
    saveRef.current();
  };
  const warnedRef = useRef(null);
  const setRate = () => nav.go('currencies', { code: book.currencyOf(form.partyId) || undefined });
  saveRef.current = async () => {
    const form = formRef.current;
    // selling or moving out more than is in stock: Tally warns, and so do we
    const stockRows = stockOnly ? inputOf(form).moves : form.itemMode ? form.items.filter((r) => r.itemId) : [];
    if (stockRows.length) {
      let short = [];
      try { short = book.shortages(type, stockRows, { date: form.date, voucherId: form.id || null }); } catch { short = []; }
      if (short.length) {
        const list = short.map((s) => `${s.item.name}: ${qtyText(s.have)} in ${s.godown.name}, ${qtyText(s.need)} going out`).join('; ');
        if (!(await confirm(`Not enough stock. ${list}. Save anyway? Stock will go below zero.`, 'Save anyway'))) return;
      }
    }
    // Tally's "check for credit days": a new sale to a party with overdue bills asks first
    if (!editing) {
      for (const p of billPlanRef.current.filter((x) => x.increasing)) {
        const l = book.ledger(p.ledgerId);
        if (!l.check_credit || !book.isPartyLedger(l.id) || book.billSign(l.id) !== 1) continue;
        const late = book.overdueBills(l.id, form.date);
        if (!late.length) continue;
        const sig = `${l.id}:${form.date}`;
        if (warnedRef.current === sig) continue;
        const sum = late.reduce((s, b) => s + b.pending, 0);
        const ok = await confirm(`${l.name} has ${late.length} overdue bill${late.length === 1 ? '' : 's'} (${money(sum)}, oldest ${late[0].days} days past due). Save this sale anyway?`, 'Save anyway');
        if (!ok) return;
        warnedRef.current = sig;
      }
    }
    try {
      const id = book.saveVoucher({ ...inputOf(form), type, bills: form.bills || {} });
      const v = book.voucher(id);
      showToast(`${vt.name} ${book.voucherNo(v)} saved`);
      if (!editing && String(book.getMeta(`vtype_${type}`, '')) !== String(form.vtypeId)) book.setMeta(`vtype_${type}`, form.vtypeId);
      if (printAfter && type === 'sales' && !editing) doPrint(id);
      if (editing) nav.back();
      else reset(type, false, form.vtypeId); // the next voucher starts on the Current Date again
    } catch (e) {
      setErr(e.message);
    }
  };

  const cancelVoucher = async () => {
    if (!editing || form.cancelled || !mayCancel) return;
    if (!(await confirm(`Cancel ${number}? It stays in the Day Book marked cancelled and stops counting in every report.`, 'Cancel voucher'))) return;
    book.cancelVoucher(form.id);
    showToast(`${number} cancelled`, 'warn');
    nav.back();
  };

  const leave = async () => {
    if (dirty && !(await confirm('Leave without saving this voucher?', 'Leave'))) return;
    nav.back();
  };

  const switchType = async (t, vtypeId = null) => {
    if (editing || (t === type && (!vtypeId || vtypeId === form.vtypeId))) return;
    if (dirty && !(await confirm('Discard this voucher and switch type?', 'Discard'))) return;
    // if the new kind can't be set up (a missing built-in ledger, a broken voucher type…), say why instead of doing nothing
    try { reset(t, true, vtypeId); } catch (e) {
      console.error('Karobar Khata switch voucher type', e); // eslint-disable-line no-console
      showToast(`Couldn’t open ${VOUCHER_TYPES[t].label}: ${e.message}`, 'warn');
    }
  };
  // a different type of the same kind keeps what is typed; only the series (and an empty narration) change
  const switchSeries = (id) => {
    const next = book.voucherType(id);
    update((f) => ({ vtypeId: id, narration: !f.narration || f.narration === vt.narration ? next.narration : f.narration }));
  };

  // F10 from another screen lands here with the list of other vouchers open
  useEffect(() => {
    if (params.more) setTimeout(() => rootRef.current?.querySelector('select.v-more')?.focus(), 0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- TallyPrime keys on a voucher ----------
  const deleteVoucher = async () => {
    if (!editing || !mayCancel) return;
    const why = book.voucherDeleteBlock(form.id);
    if (why) { showToast(why, 'warn'); return; }
    if (!(await confirm(`Delete ${number}? It is removed completely, not kept as cancelled. This can’t be undone.`, 'Delete voucher'))) return;
    try { book.deleteVoucher(form.id); showToast(`${number} deleted`, 'warn'); nav.back(); } catch (e) { setErr(e.message); }
  };
  const openNeighbour = async (dir) => {
    const to = editing ? book.neighbourVoucher(form.id, dir) : dir < 0 ? book.lastVoucherId(type) : null;
    if (!to) { showToast(dir < 0 ? `No earlier ${VOUCHER_TYPES[type].label} voucher` : `No later ${VOUCHER_TYPES[type].label} voucher`); return; }
    if (dirty && !(await confirm('Leave without saving this voucher?', 'Leave'))) return;
    const v = book.voucher(to);
    nav.replace('voucher', { id: to, type: v.type });
  };
  const removeFocusedLine = () => {
    const row = document.activeElement?.closest?.('tr[data-line], tr[data-item]');
    if (!row) { showToast('Put the cursor on the line to remove'); return; }
    if (row.dataset.line) {
      if (form.lines.length > 1) removeLine(Number(row.dataset.line));
    } else row.querySelector('button.icon-btn')?.click();
  };
  const pullNarration = (forParty) => {
    if (forParty && !form.partyId) { showToast('Choose the party first'); return; }
    const n = book.lastNarration(type, forParty ? form.partyId : null);
    if (!n) { showToast(forParty ? 'No earlier narration for this party' : 'No earlier narration of this type'); return; }
    update({ narration: n });
    narrRef.current?.focus();
  };
  const stockQuery = () => {
    const row = document.activeElement?.closest?.('tr[data-item]');
    const itemId = row ? (form.items || form.moves || []).find((r) => String(r.key) === row.dataset.item)?.itemId : null;
    if (itemId) nav.go('itemvouchers', { itemId });
    else nav.go('stocksummary');
  };
  const keyFor = Object.fromEntries(Object.entries(VOUCHER_TYPES).filter(([, v]) => v.key).map(([k, v]) => [v.key,
    () => (kinds.includes(k) ? switchType(k) : showToast(`${v.label} is switched off in Voucher Types`, 'warn'))]));

  useHotkeys({
    ...keyFor,
    'Ctrl+s': save, 'Ctrl+a': save,
    F2: () => { const el = document.getElementById('v-date'); if (el) { el.focus(); el.select?.(); } },
    'Ctrl+h': changeMode,
    'Alt+d': deleteVoucher,
    'Ctrl+d': removeFocusedLine,
    'Ctrl+r': () => pullNarration(false),
    'Alt+r': () => pullNarration(true),
    PageUp: () => openNeighbour(-1),
    PageDown: () => openNeighbour(1),
    'Alt+2': () => (editing ? nav.go('voucher', { copyFrom: form.id, type }) : showToast('Open a saved voucher to duplicate it')),
    'Alt+s': stockQuery,
    F10: () => { const el = rootRef.current?.querySelector('select.v-more'); if (el && !el.disabled) el.focus(); },
    'Alt+b': () => (billPlan.length ? setBillsFor(billPlan.find((p) => !p.increasing)?.ledgerId ?? billPlan[0].ledgerId) : showToast('No bill-by-bill ledger in this voucher', 'warn')),
    'Ctrl+p': () => (editing ? doPrint() : showToast('Save the voucher first, then print it', 'warn')),
    Escape: leave,
    'Alt+x': cancelVoucher,
    'Alt+v': () => isInvoice && !asV && update({ applyVat: !form.applyVat }),
  });

  // ---------- render ----------
  // Laid out like TallyPrime's voucher screen: a title bar, type / No. / date, "label : value" fields,
  // the lines, narration at the foot, and the key buttons down the right. Karobar Khata's colours.
  const modeName = (modes.find(([k]) => k === modeNow) || [])[1] || '';
  const keyBtn = (key, label, run, { on = false, disabled = false, title } = {}) => (
    <button key={key + label} className={`tk ${on ? 'on' : ''}`} onClick={run} disabled={disabled} title={title || `${label} (${key})`}>
      <kbd>{key}</kbd><span>{label}</span>
    </button>
  );
  const typeBtn = (k) => VOUCHER_TYPES[k].key && kinds.includes(k) && keyBtn(VOUCHER_TYPES[k].key, VOUCHER_TYPES[k].label, () => switchType(k), { on: k === type, disabled: editing && k !== type });
  return (
    <div className={`screen voucher tv v-${type}`} ref={rootRef}>
      <div className={'tv-wrap' + (keysPop ? ' keys-open' : ' keys-shut')}>
      <div className="tv-main">
      <div className="tv-title">
        <span>Accounting Voucher {editing ? 'Alteration' : 'Creation'}</span>
        <span className="tv-company">{company.name}
          <button className="tv-hint-key" onClick={closeCompany} title="Change company (F3)"><kbd>F3</kbd> Change</button>
        </span>
      </div>

      <div className="v-card" data-nav onKeyDown={enterToNext}>
        <div className="tv-head">
          <div className="tv-typeline">
            <span className="tv-type">{vt.name}</span>
            {!editing && series.length > 1 && (
              <select id="v-series" aria-label="Voucher type" className="tv-series" value={form.vtypeId} onChange={(e) => switchSeries(Number(e.target.value))}>
                {series.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.prefix})</option>)}
              </select>
            )}
            <span className="tv-no">No. <strong>{number}</strong></span>
            {modeName && <span className="tv-mode">({modeName})</span>}
            {form.cancelled ? <span className="badge warn">Cancelled</span> : null}
          </div>
          <div className="tv-date">
            <DateInput id="v-date" value={form.date} onChange={(d) => update({ date: d, dateSet: true })} label="Date" />
            <button className="tv-hint-key" tabIndex={-1} onClick={() => { const el = document.getElementById('v-date'); el?.focus(); el?.select?.(); }} title="Change the date (F2)"><kbd>F2</kbd> Change date</button>
          </div>
        </div>
        {meta.nonPosting && <div className="muted small v-hint">{meta.reversing
          ? 'Provisional: not in the books. Seen in Trial Balance, P&L and Balance Sheet only when you tick “Include reversing journals”, up to the date below.'
          : 'A note of an entry, kept out of the books and every report. Convert it to a journal when it becomes real.'}</div>}
        {isReturn && <div className="muted small v-hint">{type === 'credit_note'
          ? 'Goods back from a customer, or an allowance: they owe less, and output VAT comes down.'
          : 'Goods back to a supplier, or an allowance: you owe less, and input VAT comes down.'}</div>}

        {!isJournal && (!stockOnly || meta.party) && !(asV && !isInvoice) && (
          <div className="tv-fields">
            {(isInvoice || (stockOnly && meta.party)) && (
              <div className="tv-row">
                <label htmlFor="v-ref">{type === 'purchase' ? 'Supplier invoice no.' : isReturn ? 'Original invoice no.' : type === 'sales_order' ? 'Order no.' : meta.order ? 'Order ref.' : 'Reference no.'}</label>
                <span className="tv-colon">:</span>
                <input id="v-ref" className="tv-short" value={form.refNo} onChange={(e) => update({ refNo: e.target.value })} />
                {meta.order && <><label className="tv-inline">Due on</label><DateInput value={form.due || form.date} onChange={(d) => update({ due: d })} label="Due date" /></>}
              </div>
            )}
            {!asV && <>
            <div className="tv-row v-party">
              <label>{isInvoice || stockOnly ? 'Party A/c name' : 'Account'}</label>
              <span className="tv-colon">:</span>
              <LedgerPicker
                book={book} version={version} value={form.partyId} inputRef={partyRef} autoFocus={!editing}
                onChange={(id) => update({ partyId: id })}
                filter={isInvoice || stockOnly ? filters.party : filters.account}
                onAlter={onAlter} onCreate={onCreate(isInvoice || stockOnly ? 'party' : 'account')}
                label={isInvoice || stockOnly ? 'Party' : ACCOUNT_LABEL[type]}
              />
            </div>
            <div className="tv-row tv-bal">
              <label>Current balance</label>
              <span className="tv-colon">:</span>
              <span className="v-bal">{partyBal !== null ? <><Amount value={partyBal} dc blankZero={false} /><Foreign book={book} ledgerId={form.partyId} paisa={partyBal} date={form.date} onSetRate={setRate} /></> : ''}</span>
            </div>
            </>}
            {form.itemMode && !asV && !stockOnly && (
              <>
                <div className="tv-row">
                  <label>{trade === 'sales' ? 'Sales ledger' : 'Purchase ledger'}</label>
                  <span className="tv-colon">:</span>
                  <LedgerPicker book={book} version={version} value={form.itemLedgerId} filter={filters.line}
                    onChange={(id) => update({ itemLedgerId: id })} onAlter={onAlter} onCreate={onCreate('line')} label="Ledger for items" />
                </div>
                {ownLedgerItems.length > 0 && (
                  <div className="tv-row"><span /><span /><span className="muted small">{ownLedgerItems.length === form.items.filter((r) => r.itemId).length ? 'Every item counts' : `${ownLedgerItems.length} item${ownLedgerItems.length === 1 ? ' counts' : 's count'}`} in {ownLedgerItems.length === 1 ? 'its' : 'their'} own account (set on the item)</span></div>
                )}
              </>
            )}
          </div>
        )}

        {stockOnly && (
          <>
            {fromButtons}
            <ItemLines book={book} version={version} rows={form.moves} voucherId={form.id || null} date={form.date} autoFocus={!editing && !meta.party} disabled={!!form.cancelled}
              mode={meta.moves === 'count' ? 'count' : meta.moves === 'signed' ? 'journal' : 'trade'}
              dirLabels={meta.manufacture ? ['Used', 'Made'] : ['Out', 'In']}
              rateLabel={type === 'receipt_note' || type === 'material_in' ? 'Cost rate' : 'Rate'}
              priceFor={SELLING_TYPES.includes(type) ? (it) => it?.selling_rate : null}
              onChange={(moves) => update({ moves })} onDone={() => narrRef.current?.focus()} />
            <p className="muted small">{STOCK_HELP[type]}</p>
          </>
        )}

        {asV && (
          <div className="muted small v-hint">{isInvoice
            ? 'As Voucher: enter it as Dr/Cr lines. The party is the first customer or supplier on its side; add VAT as its own line if it applies. Prints as a voucher, not an invoice.'
            : `Double Entry: any number of Dr/Cr lines. Put the cash or bank account on the ${type === 'receipt' ? 'debit' : 'credit'} side.`}</div>
        )}
        {form.itemMode && !asV && !stockOnly && (
          <>
            {fromButtons}
            <ItemLines book={book} version={version} rows={form.items} voucherId={form.id || null} date={form.date} disabled={!!form.cancelled} priceFor={SELLING_TYPES.includes(type) ? (it) => it?.selling_rate : null}
              onChange={(items) => update({ items })} onDone={() => refs.current[form.lines[0]?.key]?.focus()} />
            <div className="tv-subtotal"><span className="muted small">Items</span><b>{money(itemsTotal)}</b></div>
          </>
        )}

        {!stockOnly && (
                <table className="v-lines">
          <thead>
            <tr>
              {drcr && <th className="w-side">Dr/Cr</th>}
              <th>{form.itemMode && !asV ? 'Other ledgers (freight, discount…)' : 'Particulars'}</th>
              {pctCol && <th className="num w-pct">%</th>}
              {drcr ? <><th className="num w-amt">Debit</th><th className="num w-amt">Credit</th></> : <th className="num w-amt">Amount</th>}
              <th className="w-x" />
            </tr>
          </thead>
          <tbody>
            {form.lines.map((l, i) => (
              <tr key={l.key} data-line={l.key}>
                {drcr && (
                  <td>
                    <select aria-label="Debit or credit" value={l.side} onChange={(e) => setLine(l.key, { side: e.target.value })} data-first={i === 0 ? true : undefined} autoFocus={i === 0 && !editing}>
                      <option value="Dr">Dr</option><option value="Cr">Cr</option>
                    </select>
                  </td>
                )}
                <td>
                  <LedgerPicker
                    book={book} version={version} value={l.ledgerId}
                    inputRef={(el) => { refs.current[l.key] = el; }}
                    onChange={(id) => setLine(l.key, { ledgerId: id, ...(pctCol && id && id !== l.ledgerId ? { less: book.isDiscountLedger(id) } : {}) })}
                    filter={filters.line}
                    onAlter={onAlter} onCreate={onCreate('line')}
                    onEmptyEnter={i > 0 ? () => { removeLine(l.key); narrRef.current?.focus(); } : form.itemMode ? () => narrRef.current?.focus() : undefined}
                    label={`${asV ? 'Particulars' : LINES_LABEL[type]} line ${i + 1}`}
                  />
                  {l.ledgerId && (
                    <div className="tv-curbal">
                      {pctCol && (
                        <button type="button" tabIndex={-1} className={`less-tog ${l.less ? 'on' : ''}`} onClick={() => setLine(l.key, { less: !l.less })}
                          title={l.less ? 'Comes off the bill (a discount). Click to add it instead.' : 'Adds to the bill. Click to take it off (a discount).'}>
                          {l.less ? '− Less' : '+ Add'}
                        </button>
                      )}
                      Cur Bal: <Amount value={book.balanceOf(l.ledgerId, form.date)} dc blankZero={false} />
                    </div>
                  )}
                </td>
                {pctCol && (() => {
                  const base = pctBase(i);
                  const shown = l.pct != null && l.pct !== '' ? l.pct : l.amount > 0 && base > 0 ? String(Math.round((l.amount * 10000) / base) / 100) : '';
                  return (
                    <td className="num">
                      <span className="pct-in">
                        <input aria-label="Percent" inputMode="decimal" value={shown} placeholder="%"
                          onChange={(e) => {
                            const raw = e.target.value.replace('%', '').trim();
                            const minus = raw.startsWith('-');
                            const v = minus ? raw.slice(1) : raw;
                            const p = Number(v);
                            setLine(l.key, { pct: v, ...(minus ? { less: true } : {}), ...(v !== '' && Number.isFinite(p) ? { amount: Math.max(0, Math.round((base * p) / 100)) } : v === '' ? { amount: 0 } : {}) });
                          }}
                          onFocus={(e) => e.target.select()} />
                        <span>%</span>
                      </span>
                    </td>
                  );
                })()}
                {drcr ? (
                  <>
                    <td>{l.side === 'Dr' ? <AmountInput aria-label="Debit" value={l.amount} onChange={(a) => setLine(l.key, { amount: a })} onKeyDown={amountKeyDown(i)} /> : null}</td>
                    <td>{l.side === 'Cr' ? <AmountInput aria-label="Credit" value={l.amount} onChange={(a) => setLine(l.key, { amount: a })} onKeyDown={amountKeyDown(i)} /> : null}</td>
                  </>
                ) : (
                  <td>
                    <AmountInput aria-label="Amount" value={l.amount} onChange={(a) => setLine(l.key, { amount: a, pct: null })} onKeyDown={amountKeyDown(i)} />
                    {isLess(l) && l.amount > 0 && <div className="less-note">(−) off the bill</div>}
                    {!isInvoice && l.amount > 0 && <div className="fx-under"><Foreign book={book} ledgerId={l.ledgerId} paisa={l.amount} date={form.date} onSetRate={setRate} /></div>}
                  </td>
                )}
                <td>
                  {form.lines.length > 1 && <button className="icon-btn" tabIndex={-1} onClick={() => removeLine(l.key)} aria-label="Remove line">×</button>}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {isInvoice && !asV && (
              <>
                <tr className="sub">
                  <td colSpan={pctCol ? 2 : 1}>Taxable amount</td><td className="num">{money(vatOn ? tax.taxable : lineTotal)}</td><td />
                </tr>
                {vatOn && tax.exempt > 0 && (
                  <tr className="sub">
                    <td colSpan={pctCol ? 2 : 1}>Exempt (no VAT)</td><td className="num">{money(tax.exempt)}</td><td />
                  </tr>
                )}
                <tr className="sub">
                  <td colSpan={pctCol ? 2 : 1}>
                    <label className="check">
                      <input type="checkbox" checked={vatOn} disabled={!company.vat_registered} onChange={(e) => update({ applyVat: e.target.checked })} />
                      VAT {company.vat_rate}%{oddRates.map((r) => ` · ${r.rate}% on ${money(r.amount)}`).join('')} <Kbd>Alt+V</Kbd>
                    </label>
                  </td>
                  <td className="num">{money(vat)}</td><td />
                </tr>
              </>
            )}
            <tr className="total">
              {drcr ? (
                <>
                  <td /><td>Total{dr !== cr && <span className="error-inline"> · difference {money(dr - cr)}</span>}</td>
                  <td className="num">{money(dr)}</td><td className="num">{money(cr)}</td><td />
                </>
              ) : (
                <><td colSpan={pctCol ? 2 : 1}>Total</td><td className="num">{company.currency_symbol || 'Rs.'} {money(isInvoice ? grand : lineTotal)}</td><td /></>
              )}
            </tr>
            {isInvoice && !asV && book.currencyOf(form.partyId) && grand > 0 && (
              <tr className="sub fx-row">
                <td colSpan={pctCol ? 2 : 1}>In {book.currencyOf(form.partyId)}, the party’s currency</td>
                <td className="num"><Foreign book={book} ledgerId={form.partyId} paisa={grand} date={form.date} prefix="" withRate onSetRate={setRate} /></td><td />
              </tr>
            )}
          </tfoot>
        </table>
        )}

        <VoucherExtras book={book} version={version} form={form} type={type} update={update} disabled={!mayEdit || !!form.cancelled} />

        {meta.reversing && (
          <div className="v-upto">
            <label>Applies up to (BS)<DateInput value={form.upto || form.date} onChange={(d) => update({ upto: d })} label="Applies up to" /></label>
          </div>
        )}
        {type === 'memorandum' && editing && !form.cancelled && book.can('voucher.create') && (
          <div className="v-upto">
            <button className="ghost" onClick={async () => {
              if (!(await confirm('Make this memorandum a real journal? A journal with the same lines is entered in the books and this memorandum is cancelled.', 'Convert'))) return;
              try { const jid = book.convertMemorandum(form.id); showToast(`Converted to ${book.voucherNo(book.voucher(jid))}`); nav.back(); } catch (e) { setErr(e.message); }
            }}>Convert to journal</button>
          </div>
        )}

        {billPlan.length > 0 && !stockOnly && (
          <div className="v-bills" aria-label="Bill-wise details">
            {billPlan.map((p) => (
              <div key={p.ledgerId} className="v-bill-row">
                <span className="v-bill-who">Bills · {p.name}</span>
                <span className="v-bill-what">
                  {p.allocs.map((a, i) => (
                    <span key={i} className={`bill-chip ${a.kind}`}>
                      {a.kind === 'adv' ? <>Advance <b>{a.bill}</b></> : a.kind === 'new' ? <>New bill <b>{a.bill}</b> · due {toBS(a.due)}</>
                        : a.kind === 'agst' ? <>Agst <b>{a.bill}</b> {money(a.amount)}</>
                        : <>On account {money(a.amount)}</>}
                    </span>
                  ))}
                </span>
                {mayEdit && !form.cancelled && <button className="link small" onClick={() => setBillsFor(p.ledgerId)}>Change <Kbd>Alt+B</Kbd></button>}
              </div>
            ))}
          </div>
        )}

        <div className="tv-row tv-narr v-narr">
          <label htmlFor="v-narr">Narration</label>
          <span className="tv-colon">:</span>
          <input id="v-narr" ref={narrRef} value={form.narration} onChange={(e) => update({ narration: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); save(); } }}
            placeholder="Enter here accepts the voucher" />
        </div>

        {!fits && !asV && (
          <div className="warn-box">
            This voucher was imported with entries this form can’t show exactly (for example a discount or round-off line).
            It’s shown for reference and can’t be altered here. To change it, cancel it and enter it again.
            Entries: {book.voucher(params.id).entries.map((e) => `${book.ledger(e.ledger_id).name} ${e.amount > 0 ? 'Dr' : 'Cr'} ${money(e.amount)}`).join(' · ')}
          </div>
        )}
        {fits && !mayEdit && <div className="warn-box">You can look at this voucher but your role can’t {editing ? 'alter' : 'enter'} vouchers.</div>}
        {err && <div className="error" role="alert">{err}</div>}

        <div className="v-foot">
          <div className="muted small">
            {!isJournal && (asV ? dr : isInvoice ? grand : lineTotal) > 0 && <div className="in-words">{amountInWords(asV ? dr : isInvoice ? grand : lineTotal)}</div>}
            Enter moves on · a blank ledger line jumps to narration · Esc goes back
          </div>
          <div className="actions">
            {hasDoc && (
              <select className="copies" aria-label="Invoice copies" value={copies} onChange={(e) => { setCopies(e.target.value); book.setMeta('invoice_copies', e.target.value); }}>
                <option value="both">Original + copy</option>
                <option value="original">Original only</option>
                <option value="copy">Copy only</option>
              </select>
            )}
            {type === 'sales' && !editing && mayEdit && (
              <label className="check small"><input type="checkbox" checked={printAfter} onChange={(e) => { setPrintAfter(e.target.checked); book.setMeta('print_after_save', e.target.checked ? '1' : '0'); }} /> Print after saving</label>
            )}
            {editing && canSavePdf() && <button className="ghost" onClick={doPdf}>Save PDF</button>}
            {mayEdit && <button className="primary" onClick={save} disabled={!!form.cancelled}>Accept <Kbd>Ctrl+A</Kbd></button>}
          </div>
        </div>
      </div>
      <LedgerPeeks ledgerIds={peekIds} asOf={form.date} />
      </div>

      {/* the key buttons pop out from the arrow at the right edge; their keys work either way */}
      <button className={'keys-tab no-print' + (keysPop ? ' open' : '')} onClick={() => setKeysPop((x) => !x)} aria-expanded={keysPop} aria-label={keysPop ? 'Hide the voucher keys' : 'Show the voucher keys'} title="Voucher keys (F4–F10, Ctrl+H, Ctrl+A…)"><span>‹</span></button>
      <aside className="tv-keys no-print" aria-label="Voucher keys">
        {['contra', 'payment', 'receipt', 'journal', 'sales', 'purchase'].map(typeBtn)}
        <div className="tk-more">
          <kbd>F10</kbd>
          {moreKinds.length > 0 && (
            <select aria-label="More voucher types" className={`v-more ${!['contra', 'payment', 'receipt', 'journal', 'sales', 'purchase'].includes(type) ? 'on' : ''}`} disabled={editing}
              value={['contra', 'payment', 'receipt', 'journal', 'sales', 'purchase'].includes(type) ? '' : type} onChange={(e) => switchType(e.target.value)}>
              <option value="" disabled>Other Vouchers</option>
              {[...new Set([...acctKinds.filter((k) => !['contra', 'payment', 'receipt', 'journal', 'sales', 'purchase'].includes(k)), ...moreKinds].map(groupOf))].map((g) => (
                <optgroup key={g} label={g}>
                  {[...acctKinds.filter((k) => !['contra', 'payment', 'receipt', 'journal', 'sales', 'purchase'].includes(k)), ...moreKinds].filter((k) => groupOf(k) === g)
                    .map((k) => <option key={k} value={k}>{VOUCHER_TYPES[k].label}{VOUCHER_TYPES[k].key ? `  (${VOUCHER_TYPES[k].key})` : ''}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </div>
        <div className="tk-gap" />
        {modes.length > 0 && keyBtn('Ctrl+H', 'Change Mode', changeMode, { disabled: editing, title: modes.map(([, l]) => l).join(' / ') })}
        {billPlan.length > 0 && keyBtn('Alt+B', 'Bill-wise', () => setBillsFor(billPlan.find((p) => !p.increasing)?.ledgerId ?? billPlan[0].ledgerId))}
        {isInvoice && !asV && keyBtn('Alt+V', vatOn ? 'VAT: on' : 'VAT: off', () => update({ applyVat: !form.applyVat }), { disabled: !company.vat_registered })}
        {keyBtn('Ctrl+R', 'Narration', () => pullNarration(false), { title: 'Narration from the last voucher of this type' })}
        {editing && keyBtn('Alt+2', 'Duplicate', () => nav.go('voucher', { copyFrom: form.id, type }))}
        {editing && mayCancel && !form.cancelled && keyBtn('Alt+X', 'Cancel Vch', cancelVoucher)}
        {editing && mayCancel && keyBtn('Alt+D', 'Delete', deleteVoucher)}
        {editing && keyBtn('Ctrl+P', 'Print', () => doPrint())}
        {editing && keyBtn('Hit', 'What it hit', () => setHitOpen(true), { title: 'Balances and stock before and after this voucher' })}
        <div className="tk-gap" />
        {keyBtn('PgUp', 'Previous', () => openNeighbour(-1))}
        {keyBtn('PgDn', 'Next', () => openNeighbour(1), { disabled: !editing })}
        {mayEdit && keyBtn('Ctrl+A', 'Accept', save, { disabled: !!form.cancelled })}
        <div className="tk-gap" />
        {keyBtn('Alt+G', 'Go To', () => window.dispatchEvent(new Event('kk:goto')))}
        {keyBtn('Alt+E', 'Shortcuts', () => window.dispatchEvent(new Event('kk:shortcuts')), { title: 'Print, export, import, Control Centre, keyboard' })}
        {keyBtn('F1', 'Help', () => window.dispatchEvent(new CustomEvent('kk:help', { detail: 'help' })))}
      </aside>
      </div>
      {hitOpen && form.id && <HitModal voucherId={form.id} onClose={() => setHitOpen(false)} />}

      {choosingMode && <ModeModal modes={modes} current={modeNow} onPick={setMode} onClose={() => setChoosingMode(false)} />}
      {picking && (
        <FromNotesModal book={book} notes={sources.find((x) => x.kind === picking)?.notes || []} kindLabel={VOUCHER_TYPES[picking].label} onClose={() => setPicking(null)}
          onAdd={(rows) => {
            setPicking(null);
            const key = stockOnly ? 'moves' : 'items';
            update((f) => {
              const kept = f[key].filter((r) => r.itemId);
              return { [key]: [...kept, ...rows.map((r) => newItemRow({ ...r, dir: 'in' })), newItemRow()] };
            });
          }} />
      )}
      {billsFor && billPlan.find((p) => p.ledgerId === billsFor) && (
        <BillsModal
          book={book} plan={billPlan.find((p) => p.ledgerId === billsFor)} date={form.date} voucherId={form.id || null}
          onClose={() => setBillsFor(null)}
          onSave={(allocs) => { update((f) => ({ bills: { ...(f.bills || {}), [billsFor]: allocs } })); setBillsFor(null); }}
        />
      )}
      {altering && (
        <LedgerAlterModal id={altering.id}
          onClose={(result) => {
            const { id, done } = altering;
            setAltering(null);
            // a deleted ledger comes off this voucher too
            if (result === 'deleted') update((f) => ({
              partyId: f.partyId === id ? null : f.partyId,
              itemLedgerId: f.itemLedgerId === id ? null : f.itemLedgerId,
              lines: f.lines.map((l) => (l.ledgerId === id ? { ...l, ledgerId: null } : l)),
            }));
            done(result);
          }} />
      )}
      {creating && (
        <Modal title="Create ledger" onClose={() => setCreating(null)}>
          <LedgerForm
            book={book} showToast={showToast}
            initial={{ name: creating.name, group_id: creating.group_id }}
            onCancel={() => setCreating(null)}
            onSaved={(id) => { const done = creating.done; setCreating(null); done(id); }}
          />
        </Modal>
      )}
    </div>
  );
}

/** Pick lines from a party's pending delivery / receipt notes */
function FromNotesModal({ book, notes, kindLabel, onAdd, onClose }) {
  const [pick, setPick] = useState(() => Object.fromEntries(notes.flatMap((n) => n.lines.map((l, i) => [`${n.id}:${i}`, true]))));
  const add = () => onAdd(notes.flatMap((n) => n.lines.filter((l, i) => pick[`${n.id}:${i}`])
    .map((l) => ({ itemId: l.itemId, godownId: l.godownId, qty: l.qty, rate: l.rate, amount: Math.round((l.qty * l.rate) / 1000), againstId: n.id, againstNo: n.no }))));
  useHotkeys({ 'Ctrl+s': add, 'Ctrl+a': add }, { block: true });
  return (
    <Modal title={`Pending ${kindLabel.toLowerCase()}s`} onClose={onClose} width={640}>
      <table className="grid compact">
        <thead><tr><th style={{ width: 30 }} /><th>Note</th><th>Item</th><th className="num">Pending</th><th className="num">Rate</th></tr></thead>
        <tbody>
          {notes.flatMap((n) => n.lines.map((l, i) => {
            const it = book.stockItem(l.itemId);
            const k = `${n.id}:${i}`;
            return (
              <tr key={k} onClick={() => setPick((p) => ({ ...p, [k]: !p[k] }))}>
                <td><input type="checkbox" aria-label={`Take ${it.name} from ${n.no}`} checked={!!pick[k]} onChange={() => {}} /></td>
                <td className="nowrap">{n.no} <span className="muted small">{toBS(n.date)}</span></td>
                <td>{it.name}</td>
                <td className="num">{qtyText(l.qty)} {book.unit(it.unit_id).symbol}</td>
                <td className="num">{l.rate ? money(l.rate) : ''}</td>
              </tr>
            );
          }))}
        </tbody>
      </table>
      <p className="muted small">Quantities can be lowered on the voucher afterwards (part billing).</p>
      <div className="actions">
        <button className="ghost" onClick={onClose}>Cancel <Kbd>Esc</Kbd></button>
        <button className="primary" onClick={add} disabled={!Object.values(pick).some(Boolean)}>Add to voucher <Kbd>Ctrl+S</Kbd></button>
      </div>
    </Modal>
  );
}

/** TallyPrime's Change Mode list (Ctrl+H): ↑/↓ and Enter, or a click */
function ModeModal({ modes, current, onPick, onClose }) {
  const ref = useRef(null);
  const HELP = {
    item: 'Items with quantity and rate',
    accounting: 'Party and ledger amounts, no items',
    voucher: 'Plain Dr/Cr lines, any number of ledgers',
    single: 'One cash or bank account, the other ledgers against it',
  };
  const move = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...ref.current.querySelectorAll('button')];
    const i = list.indexOf(document.activeElement);
    list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
  };
  return (
    <Modal title="Change Mode" onClose={onClose} width={420}>
      <div className="mode-list" ref={ref} onKeyDown={move}>
        {modes.map(([k, label]) => (
          <button key={k} className={`mode-opt ${k === current ? 'on' : ''}`} autoFocus={k === current} onClick={() => onPick(k)}>
            <b>{label}</b><span className="muted small">{k === 'voucher' && label === 'Double Entry' ? 'Several cash/bank and other ledgers, as Dr/Cr lines' : HELP[k]}</span>
            {k === current && <span className="badge">now</span>}
          </button>
        ))}
      </div>
      <p className="muted small">The choice is remembered for this kind of voucher.</p>
    </Modal>
  );
}


/**
 * Below the lines: a cost centre for each income or expense line (when the company has cost centres), and on a journal a
 * "Deduct TDS" button for a head with a TDS rate (adds Cr TDS Payable and takes it off the party's credit).
 */
function VoucherExtras({ book, version, form, type, update, disabled }) {
  const centres = useMemo(() => book.costCentres(), [book, version]);
  const ids = [...new Set([...(form.lines || []).map((l) => l.ledgerId), form.itemLedgerId].filter(Boolean).map(Number))];
  const pl = ids.filter((id) => book.ledgerIn(id, 'Sales Accounts', 'Direct Incomes', 'Indirect Incomes', 'Purchase Accounts', 'Direct Expenses', 'Indirect Expenses'));
  const cc = form.costCentres || {};
  // TDS on a journal: the head (Dr) with a rate, the party (Cr) it is paid to
  const tdsId = book.ledgerByName('TDS Payable')?.id;
  const hasTds = (form.lines || []).some((l) => l.ledgerId && Number(l.ledgerId) === tdsId);
  const head = type === 'journal' && !hasTds ? (form.lines || []).find((l) => l.side === 'Dr' && l.ledgerId && book.ledger(l.ledgerId)?.tds_rate > 0) : null;
  const party = head && (form.lines || []).find((l) => l.side === 'Cr' && l.ledgerId && Number(l.ledgerId) !== tdsId);
  const hl = head && book.ledger(head.ledgerId);
  const tds = head ? Math.round((head.amount * hl.tds_rate) / 100) : 0;
  const deduct = () => {
    const tid = book.tdsLedger();
    update({ lines: [...form.lines.map((l) => (l === party ? { ...l, amount: Math.max(0, l.amount - tds) } : l)).filter((l) => l.ledgerId || l.amount), { key: Date.now(), ledgerId: tid, amount: tds, side: 'Cr' }, { key: Date.now() + 1, ledgerId: null, amount: 0, side: 'Dr' }] });
  };
  if (!(centres.length && pl.length) && !(head && party && tds > 0)) return null;
  return (
    <div className="v-extras no-print">
      {centres.length > 0 && pl.map((id) => (
        <label key={id} className="v-cc">Cost centre · {book.ledger(id)?.name}
          <select value={cc[id] || ''} disabled={disabled} onChange={(e) => update({ costCentres: { ...cc, [id]: e.target.value ? Number(e.target.value) : undefined } })}>
            <option value="">Not allocated</option>{centres.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
      ))}
      {head && party && tds > 0 && !disabled && (
        <button type="button" className="ghost" onClick={deduct}>Deduct TDS {hl.tds_rate}% on {hl.name}: {money(tds)} (Cr TDS Payable, {book.ledger(party.ledgerId)?.name} gets {money(party.amount - tds)})</button>
      )}
    </div>
  );
}
