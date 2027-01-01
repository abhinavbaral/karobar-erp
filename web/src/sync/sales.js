// Sales on Karobar cloud (Phase 2, step 3). For a cloud company the order flow runs in the database (0012):
// quotes, orders and their route, packing (challans), invoices, returns, the store keeper's stock requests and
// notifications all live in cloud tables. This file
//   · loads them and turns them into the shapes the Sales board already draws (ids, rupees, quantities), and
//   · gives the board's actions (approve, pack, invoice, return…) that call the database instead of changing local data.
// Stock on the board comes from the cloud too (stock_on_hand), so every screen shows the same numbers.
import { sb, postRpc } from './cloud.js';
import { loadPurchase, injectPurchase, stripPurchase, purchaseActions } from './purchase.js';
import { loadMoney, injectMoney, stripMoney, moneyActions } from './money.js';

export const SALES_KINDS = ['QT', 'SO', 'DC', 'INV', 'SR'];
const must = ({ data, error }) => { if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/, '')); return data; };
const low = (x) => String(x || '').trim().toLowerCase();
const Q = 1000; // quantities are thousandths in the cloud

async function all(table, cols, cid, extra = (q) => q, orderBy = 'id') {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await extra(sb().from(table).select(cols).eq('company_id', cid)).order(orderBy).range(from, from + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

/** everything the board needs, straight from the cloud */
export async function loadSales(cid) {
  const uid = (await sb().auth.getUser()).data.user?.id;
  const [docs, lines, reqs, notes, settings, items, ledgers, godowns, salesmen, stock] = await Promise.all([
    all('sales_docs', '*', cid),
    all('sales_lines', 'doc_id,line,item_id,qty,rate,discount_pct,vat_rate,restock', cid),
    all('stock_requests', '*', cid).catch(() => []), // a salesman can't see these
    sb().from('notifications').select('*').eq('company_id', cid).eq('to_user', uid).order('id', { ascending: false }).limit(200).then(must),
    sb().from('company_settings').select('*').eq('company_id', cid).maybeSingle().then(must),
    all('stock_items', 'id,part_no,description,selling_rate,mrp', cid),
    all('ledgers', 'id,name,og_id,kind,system_key,opening,town,phone,pan,address,details', cid),
    all('godowns', 'id,name,is_main', cid),
    all('salesmen', 'id,name,phone', cid),
    // the stock view has no id column: it pages by item, then godown (a failed read here showed every part as 0 on the board)
    all('stock_on_hand', 'item_id,godown_id,qty', cid, (q) => q.neq('qty', 0).order('item_id'), 'godown_id'),
  ]);
  const [purchase, money, bills, groups, books] = await Promise.all([loadPurchase(cid), loadMoney(cid), loadBills(cid), all('account_groups', 'id,name', cid).catch(() => []), loadBooksSent(cid)]);
  return { docs, lines, reqs, notes, settings, items, ledgers, godowns, salesmen, stock, purchase, money, bills, groups, books };
}

// what the books sent up (0027): F6 receipts and payments, and a year brought in from Tally. null before 0027 is run.
// The goods on those invoices are read on the office screens only; the phone needs just the amounts.
const onPhone = typeof navigator !== 'undefined' && navigator.product === 'ReactNative';
async function loadBooksSent(cid) {
  try {
    const party = await all('books_party_vouchers', 'voucher_id,base,no,books_no,date,narration,ledger_id,party_kind,amount,vat', cid, (q) => q.order('voucher_id'), 'ledger_id');
    const lines = onPhone ? [] : await all('books_doc_lines', 'voucher_id,line,item_id,godown_id,qty,rate,amount', cid, (q) => q.order('voucher_id'), 'line').catch(() => []);
    return { party, lines };
  } catch { return null; }
}

const BOOK_LABEL = { sales: 'Sales', purchase: 'Purchase', receipt: 'Receipt', payment: 'Payment', contra: 'Contra', journal: 'Journal', credit_note: 'Credit note', debit_note: 'Debit note' };
/**
 * The books' vouchers in the board's terms, so balances, ageing and the salesman app count them:
 *   a customer's sales and credit notes → invoices and returns (read-only, "Books"), everything else on a customer → money in,
 *   everything on a vendor → money out (a purchase is money out below zero: it adds to what we owe),
 *   a party's opening balance in the books → an opening invoice / opening money, unless the board already keeps one.
 */
function injectBooks(state, c, m) {
  const out = { docs: [], payments: [] };
  if (!c.books) return out;
  const linesOf = new Map();
  c.books.lines.forEach((l) => { if (!linesOf.has(l.voucher_id)) linesOf.set(l.voucher_id, []); linesOf.get(l.voucher_id).push(l); });
  for (const r of c.books.party) {
    const pid = m.partner(r.ledger_id), amt = Number(r.amount) / 100, vat = Number(r.vat) / 100;
    const base = { cloud: true, books: true, date: r.date, partnerId: pid, no: r.books_no || r.no };
    if (r.party_kind === 'customer' && (r.base === 'sales' || r.base === 'credit_note')) {
      const total = r.base === 'sales' ? amt : -amt;
      out.docs.push({ ...base, id: 'bk-' + r.voucher_id + '-' + r.ledger_id, kind: r.base === 'sales' ? 'INV' : 'SR', salesmanId: '', godown: m.godown(null), status: 'Posted',
        note: r.narration || '', approvals: [], fixed: { gross: total - vat, disc: 0, sub: total - vat, tax: vat, total },
        lines: (linesOf.get(r.voucher_id) || []).sort((a, b) => a.line - b.line).map((l) => ({ itemId: m.item(l.item_id), qty: Number(l.qty) / Q, price: Number(l.rate) / 100, disc: 0 })) });
    } else {
      out.payments.push({ ...base, id: 'bk-' + r.voucher_id + '-' + r.ledger_id, kind: r.party_kind === 'vendor' ? 'out' : 'in',
        amount: r.party_kind === 'vendor' ? amt : -amt, mode: BOOK_LABEL[r.base] || 'Books',
        // a purchase, journal or note counts in the balance but isn't money: kept off the money lists
        ...(['receipt', 'payment'].includes(r.base) ? {} : { notMoney: true }), ref: `${BOOK_LABEL[r.base] || r.base} ${r.books_no || r.no} (books)${r.narration ? ' — ' + r.narration : ''}`, auto: true });
    }
  }
  // opening balances kept in the books (Tally's included)
  const hasOpening = new Set(state.docs.filter((d) => d.opening != null && !d.cloud).map((d) => d.partnerId));
  for (const l of c.ledgers) {
    const o = Number(l.opening) || 0;
    if (!o || !['customer', 'vendor'].includes(l.kind)) continue;
    const pid = m.partner(l.id);
    if (l.kind === 'customer') {
      if (hasOpening.has(pid)) continue;
      out.docs.push({ id: 'bo-' + l.id, cloud: true, books: true, kind: 'INV', no: 'Opening', date: '2000-01-01', partnerId: pid, salesmanId: '', godown: m.godown(null), lines: [], opening: o / 100, status: 'Invoiced', approvals: [] });
    } else {
      if (+(state.partners.find((p) => p.id === pid)?.openingPayable || 0)) continue;
      out.payments.push({ id: 'bo-' + l.id, cloud: true, books: true, kind: 'out', no: 'Opening', date: '2000-01-01', partnerId: pid, amount: o / 100, mode: 'Opening', ref: 'Opening balance (books)', auto: true, notMoney: true });
    }
  }
  return out;
}

// bill by bill (0017): open bills and advances, and money left On Account. null before 0017 is run.
// 0023: the "gross" views leave out what an uncleared cheque (PDC) settled, so a bill stays open until the cheque clears
async function loadBills(cid) {
  const read = (suffix) => Promise.all([
    all('bill_outstanding' + suffix, 'ledger_id,ledger,party_kind,bill,bill_date,due,voucher_no,original,pending,advance', cid, (q) => q.order('ledger_id'), 'bill'),
    all('bill_on_account' + suffix, 'ledger_id,ledger,party_kind,amount,last_date', cid, (q) => q, 'ledger_id'),
  ]);
  try { const [bills, onAcc] = await read('_gross'); return { bills, onAcc }; } catch { /* before 0023 */ }
  try { const [bills, onAcc] = await read(''); return { bills, onAcc }; } catch { return null; }
}
/** cloud bills in the board's terms: rupees; open > 0 is still to be paid (by them or by us), < 0 is paid ahead */
function mapBills(c, m) {
  if (!c) return null;
  const side = (k) => (k === 'vendor' ? -1 : 1), type = (k) => (k === 'vendor' ? 'Vendor' : 'Customer');
  return {
    bills: c.bills.map((b) => ({ partnerId: m.partner(b.ledger_id), ledgerId: b.ledger_id, party: b.ledger, type: type(b.party_kind), bill: b.bill, date: b.bill_date, due: b.due || null,
      no: b.voucher_no, original: side(b.party_kind) * Number(b.original) / 100, open: side(b.party_kind) * Number(b.pending) / 100, advance: !!b.advance })),
    onAccount: c.onAcc.map((o) => ({ partnerId: m.partner(o.ledger_id), ledgerId: o.ledger_id, party: o.ledger, type: type(o.party_kind), amount: -side(o.party_kind) * Number(o.amount) / 100, lastDate: o.last_date })),
  };
}

/** id maps between the board's data and the cloud's, both ways */
function mapper(state0, c) {
  const state = { ...state0, items: state0.items.filter((i) => !i.cloudMade), partners: state0.partners.filter((p) => !p.cloudMade), godowns: state0.godowns.filter((g) => !g.cloudMade) };
  const itemByCode = new Map(state.items.map((i) => [low(i.code), i]));
  const partnerByOg = new Map(state.partners.map((p) => [p.id, p]));
  const partnerByName = new Map(state.partners.map((p) => [low(p.name), p]));
  const godownByName = new Map(state.godowns.map((g) => [low(g.name), g]));
  const mainGodown = state.godowns.find((g) => g.system) || state.godowns[0];
  const smByName = new Map((state.salesmen || []).map((m) => [low(m.name), m]));
  const cItem = new Map(c.items.map((i) => [i.id, i]));
  const cLedger = new Map(c.ledgers.map((l) => [l.id, l]));
  const cGodown = new Map(c.godowns.map((g) => [g.id, g]));
  const cSm = new Map(c.salesmen.map((m) => [m.id, m]));
  const extraItems = [], extraPartners = [], extraGodowns = [];
  const item = (id) => {
    const ci = cItem.get(id); if (!ci) return id;
    const it = itemByCode.get(low(ci.part_no || ci.description));
    if (it) return it.id;
    const made = { id, cloudMade: true, code: ci.part_no || ci.description, name: ci.description, unit: 'pcs', stock: {}, price: (Number(ci.selling_rate) || 0) / 100, mrp: (Number(ci.mrp) || 0) / 100, cost: 0, opening: null };
    itemByCode.set(low(made.code), made); extraItems.push(made); return id;
  };
  const partner = (id) => {
    const cl = cLedger.get(id); if (!cl) return id;
    const p = (cl.og_id && partnerByOg.get(cl.og_id)) || partnerByName.get(low(cl.name));
    if (p) return p.id;
    // a shop the cloud has and the board doesn't (one a salesman added on his phone, or one from the books): its details come along
    const dt = cl.details || {};
    const made = { id, cloudMade: true, type: cl.kind === 'vendor' ? 'S' : 'C', name: cl.name, town: cl.town || '', phone: cl.phone || '', pan: cl.pan || '', address: cl.address || '', active: true,
      ...(dt.salesman && smByName.get(low(dt.salesman)) ? { salesmanId: smByName.get(low(dt.salesman)).id } : {}),
      ...(dt.newShop ? { newShop: { by: dt.addedBy || '', on: dt.addedOn || '', note: dt.note || '' } } : {}),
      ...(dt.lat && dt.lng ? { geo: { lat: Number(dt.lat), lng: Number(dt.lng) } } : {}) };
    partnerByName.set(low(cl.name), made); extraPartners.push(made); return id;
  };
  const godown = (id) => {
    const cg = cGodown.get(id); if (!cg) return mainGodown?.id;
    if (cg.is_main) return mainGodown?.id;
    const g = godownByName.get(low(cg.name));
    if (g) return g.id;
    const made = { id, cloudMade: true, name: cg.name }; godownByName.set(low(cg.name), made); extraGodowns.push(made); return id;
  };
  const salesman = (id) => smByName.get(low(cSm.get(id)?.name))?.id || '';
  return { item, partner, godown, salesman, extraItems, extraPartners, extraGodowns };
}

/** the cloud's rows → the board's documents, stock requests, notifications and stock */
export function inject(state, c, userId) {
  const m = mapper(state, c);
  const linesOf = new Map();
  c.lines.forEach((l) => { if (!linesOf.has(l.doc_id)) linesOf.set(l.doc_id, []); linesOf.get(l.doc_id).push(l); });
  const vatStd = Number(c.settings?.vat_rate ?? 13);
  const docs = c.docs.map((d) => ({
    id: d.id, cloud: true, kind: d.kind, no: d.no, date: d.date, partnerId: m.partner(d.party_ledger_id), salesmanId: m.salesman(d.salesman_id),
    godown: m.godown(d.godown_id), status: d.status, note: d.note || '', by: d.entered_by, enteredBy: d.entered_by,
    lines: (linesOf.get(d.id) || []).sort((a, b) => a.line - b.line).map((l) => ({
      itemId: m.item(l.item_id), qty: l.qty / Q, price: l.rate / 100, disc: Number(l.discount_pct) || 0,
      ...(Number(l.vat_rate) !== vatStd ? { vat: Number(l.vat_rate) / 100 } : {}), ...(d.kind === 'SR' ? { restock: l.restock } : {}) })),
    approvals: d.trail || [],
    ...(d.kind === 'SO' ? { route: d.route, step: d.step, askOwner: d.ask_owner || undefined, packReq: d.pack_req || undefined,
      changes: (d.changes || []).map((x) => ({ ...x, itemId: m.item(x.item_id), from: x.from / Q, to: x.to / Q })) } : {}),
    ...(d.from_doc_id ? { baseId: d.from_doc_id } : {}), ...(d.so_id ? { soId: d.so_id } : {}),
    ...(d.kind === 'DC' ? { vehicle: d.vehicle, driver: d.driver } : {}),
    ...(d.pay_mode === 'cash' ? { payMode: 'cash' } : {}),
    ...(d.valid_till ? { validTill: d.valid_till } : {}), ...(d.direct ? { direct: true } : {}), ...(d.req_no ? { reqNo: d.req_no } : {}),
  }));
  const stockReqs = c.reqs.map((q) => ({
    id: q.id, cloud: true, no: q.no, kind: q.kind, docId: q.doc_id || undefined, invoiceId: q.invoice_id || undefined,
    partnerId: m.partner(q.party_ledger_id), godown: m.godown(q.godown_id),
    lines: (q.lines || []).map((l) => ({ itemId: m.item(l.item_id), qty: l.qty / Q, ...(q.kind === 'back' ? { restock: !!l.restock } : {}) })),
    extra: q.extra || {}, reason: q.reason, by: q.by_name, byRole: q.by_role, step: q.step_role,
    at: new Date(q.at).toLocaleString('sv-SE', { timeZone: 'Asia/Kathmandu' }).slice(0, 16), status: q.status, log: q.log || [], result: q.result,
  }));
  const notifications = c.notes.map((n) => ({ id: 'cn' + n.id, cloud: true, to: userId, event: n.event, text: n.text, docId: n.doc_id || undefined,
    at: new Date(n.at).toLocaleString('sv-SE', { timeZone: 'Asia/Kathmandu' }).slice(0, 16), read: n.read }));
  const purch = injectPurchase(state, c.purchase, m); // before the item list is made: its parts may add to it
  const money = injectMoney(state, c.money, m);
  const fromBooks = injectBooks(state, c, m); // before the partner list is made: it may add parties
  // shops a salesman added on his phone (0028) are on the list even before anything is billed to them
  c.ledgers.filter((l) => l.kind === 'customer' && l.details?.newShop).forEach((l) => m.partner(l.id));
  // stock per godown, from the cloud's vouchers
  const stockBy = new Map();
  c.stock.forEach((r) => { const it = m.item(r.item_id), g = m.godown(r.godown_id); if (!stockBy.has(it)) stockBy.set(it, {}); stockBy.get(it)[g] = (stockBy.get(it)[g] || 0) + r.qty / Q; });
  // stock this device took in on the business screens since the switch (purchase receipts, stock in) until those move too
  const since = state.salesCloudMoves ?? (state.moves || []).length;
  (state.moves || []).slice(since).filter((mv) => !/^(GRN |PR-)/.test(String(mv.ref || ''))).forEach((mv) => { if (!stockBy.has(mv.itemId)) stockBy.set(mv.itemId, {}); stockBy.get(mv.itemId)[mv.godown] = (stockBy.get(mv.itemId)[mv.godown] || 0) + mv.qty; });
  const godowns = [...state.godowns.filter((g) => !g.cloudMade), ...m.extraGodowns];
  const items = [...state.items.filter((i) => !i.cloudMade), ...m.extraItems].map((i) => ({ ...i, stock: Object.fromEntries(godowns.map((g) => [g.id, stockBy.get(i.id)?.[g.id] || 0])) }));
  // a cash invoice's receipt is posted in the cloud with it: show it among the receipts so the customer owes nothing on it
  const cashPaid = c.docs.filter((d) => d.kind === 'INV' && d.pay_mode === 'cash' && d.total > 0).map((d) => ({
    id: 'cp-' + d.id, no: d.no, cloud: true, kind: 'in', date: d.date, partnerId: m.partner(d.party_ledger_id), amount: d.total / 100, mode: 'Cash', ref: 'Cash sale ' + d.no, auto: true }));
  // the board's own sales documents from before the switch are kept aside, once
  const local = state.docs.filter((d) => SALES_KINDS.includes(d.kind) && !d.cloud && d.opening == null);
  const s = c.settings || {};
  return {
    ...state,
    salesArchive: state.salesArchive || (local.length ? local : undefined),
    docs: [...state.docs.filter((d) => !SALES_KINDS.includes(d.kind) || d.opening != null).filter((d) => !d.cloud), ...docs, ...fromBooks.docs],
    stockReqs: [...(state.stockReqs || []).filter((q) => !q.cloud && !['out', 'back'].includes(q.kind)), ...stockReqs],
    payments: [...(state.payments || []).filter((x) => !x.cloud), ...cashPaid, ...fromBooks.payments], // money.js replaces this when 0016 is in
    notifications: [...(state.notifications || []).filter((n) => !n.cloud), ...notifications],
    items, godowns, partners: [...state.partners.filter((p) => !p.cloudMade), ...m.extraPartners], salesCloudMoves: since,
    orderRoute: Array.isArray(s.order_route) && s.order_route[0]?.role && s.order_route[0].role !== 'supervisor' ? s.order_route : state.orderRoute,
    notifyOn: s.notify_on || state.notifyOn,
    appFeatures: s.app_features || {},
    company: { ...state.company, ownerDiscount: s.discount_limit != null ? Number(s.discount_limit) : state.company.ownerDiscount },
    salesCloud: true,
    cloudBills: mapBills(c.bills, m) || undefined,
    // the company's ledger names, so a journal can say which of its ledgers already exist and which it would create
    cloudLedgers: c.ledgers.filter((l) => !['customer', 'vendor'].includes(l.kind)).map((l) => l.name).sort((a, b) => a.localeCompare(b)),
    cloudLedgerNames: c.ledgers.map((l) => l.name.toLowerCase()),
    // the fixed ledgers the database posts sales to (Sales, VAT, Cash, Purchase), by their names here
    cloudSystem: Object.fromEntries(c.ledgers.filter((l) => l.system_key).map((l) => [l.system_key, l.name])),
    cloudParties: c.ledgers.filter((l) => ['customer', 'vendor'].includes(l.kind)).map((l) => l.name),
    cloudGroups: (c.groups || []).map((g) => g.name).sort((a, b) => a.localeCompare(b)),
    ...purch,
    ...money,
    seq: { ...state.seq, ...(purch.seq || {}), ...(money.seq || {}) },
    ...(money.moneyCloud ? { payments: [...money.payments, ...cashPaid, ...fromBooks.payments] } : {}),
  };
}

/** what goes into company_og: the business data without what now lives in the sales tables */
export function stripCloud(state) {
  if (!state?.salesCloud) return state;
  // the same every time for the same business data, so a refresh of the sales never counts as a change to save
  const { cloudBills, cloudLedgers, cloudLedgerNames, cloudSystem, cloudParties, cloudGroups, ...rest } = state;
  state = rest;
  return { ...state, docs: state.docs.filter((d) => !d.cloud), stockReqs: (state.stockReqs || []).filter((q) => !q.cloud),
    notifications: (state.notifications || []).filter((n) => !n.cloud), payments: (state.payments || []).filter((x) => !x.cloud),
    items: state.items.filter((i) => !i.cloudMade).map((i) => ({ ...i, stock: {} })),
    partners: state.partners.filter((p) => !p.cloudMade), godowns: state.godowns.filter((g) => !g.cloudMade) };
}

// ---------- the board's actions, on the cloud ----------
export function cloudActions(cid, reload) {
  // board id → cloud id, made on the spot when the cloud hasn't got it yet
  const cache = { items: null, itemIds: new Set(), ledgers: null };
  const fresh = async () => {
    const its = await all('stock_items', 'id,part_no,description', cid);
    cache.items = new Map(its.map((i) => [low(i.part_no || i.description), i.id])); cache.itemIds = new Set(its.map((i) => i.id));
    const ls = await all('ledgers', 'id,name,og_id', cid);
    cache.ledgers = { og: new Map(ls.filter((l) => l.og_id).map((l) => [l.og_id, l.id])), name: new Map(ls.map((l) => [low(l.name), l.id])), ids: new Set(ls.map((l) => l.id)) };
  };
  const itemId = async (s, id) => {
    if (!cache.items) await fresh();
    if (cache.itemIds.has(id)) return id;
    const it = s.items.find((i) => i.id === id);
    const code = low(it?.code);
    if (cache.items.has(code)) return cache.items.get(code);
    if (!it) throw new Error('That item is not in the cloud yet — open Stock Items once so the items go up');
    must(await sb().rpc('upsert_stock_items', { c: cid, rows: [{ part_no: it.code, description: it.name, unit: (s.units || []).find((u) => u.id === it.unit)?.symbol || it.unit || 'pcs', selling_rate: Math.round((+it.price || 0) * 100), mrp: Math.round((+it.mrp || 0) * 100) }] }));
    await fresh();
    return cache.items.get(code);
  };
  const ledgerId = async (s, pid) => {
    if (!cache.ledgers) await fresh();
    if (cache.ledgers.ids.has(pid)) return pid;
    const p = s.partners.find((x) => x.id === pid);
    if (!p) throw new Error('Pick a customer first');
    const got = cache.ledgers.og.get(p.id) || cache.ledgers.name.get(low(p.name));
    if (got) return got;
    must(await sb().rpc('merge_partners', { c: cid, rows: [{ og_id: p.id, name: p.name, kind: p.type === 'S' ? 'vendor' : 'customer', phone: p.phone || '', pan: p.pan || '', town: p.town || '', credit_limit: Math.round((+p.creditLimit || 0) * 100), credit_days: +p.terms || 0 }] }));
    await fresh();
    return cache.ledgers.og.get(p.id);
  };
  const godownId = async (s, gid) => {
    const g = s.godowns.find((x) => x.id === gid);
    return must(await sb().rpc('ensure_godown', { c: cid, gname: !g || g.system ? '' : g.name }));
  };
  const salesmanId = async (s, smId) => {
    const m = (s.salesmen || []).find((x) => x.id === smId);
    return m ? must(await sb().rpc('ensure_salesman', { c: cid, sname: m.name, phone: m.phone || '' })) : null;
  };
  const qtyMap = async (s, qty) => {
    if (!qty) return {};
    const out = {};
    for (const [k, v] of Object.entries(qty)) if (v !== '' && v != null) out[await itemId(s, k)] = Math.round(+v * Q);
    return out;
  };
  const done = async (msg) => { await reload(); return msg; };
  // posting steps go through postRpc, which adds any changes made on the confirm box
  const rpc = async (fn, args) => { try { return await postRpc(fn, args); } catch (e) { throw new Error(String(e.message).replace(/^.*?ERROR:\s*/, '')); } };

  return {
    ...purchaseActions(cid, reload, { itemId, ledgerId, godownId }),
    ...moneyActions(cid, reload, { ledgerId, salesmanCloudId: salesmanId }),
    // set an advance (from: its name) or money On Account (from: '') against an open bill
    adjustBills: async ({ state: s }, { partnerId, from, to, amount }) => {
      const r = await rpc('adjust_bills', { p: { company: cid, ledger: await ledgerId(s, partnerId), from: from || '', to, amount: +amount } });
      return done(`${r.no}: ${from || 'On Account'} set against ${to}`);
    },
    saveDoc: async ({ state: s }, doc) => {
      if (!doc.partnerId) throw new Error('Pick a customer first');
      if (!doc.lines.length) throw new Error('Add at least one item');
      const lines = [];
      for (const l of doc.lines) {
        const it = s.items.find((i) => i.id === l.itemId);
        if (!(+l.qty > 0)) throw new Error('Give a quantity for ' + (it?.code || 'a line'));
        if (l.price === '' || l.price == null || !(+l.price >= 0)) throw new Error('Give a rate for ' + (it?.code || 'a line') + ' (it has no selling price yet)');
        lines.push({ item_id: await itemId(s, l.itemId), qty: Math.round(+l.qty * Q), rate: Math.round(+l.price * 100), discount_pct: +l.disc || 0,
          ...(l.vat != null ? { vat_rate: Math.round(l.vat * 10000) / 100 } : {}) });
      }
      const r = await rpc('sales_save', { p: { company: cid, kind: doc.kind, ...(doc.id && /^[0-9a-f-]{36}$/.test(doc.id) ? { id: doc.id } : {}),
        party_ledger_id: await ledgerId(s, doc.partnerId), salesman_id: await salesmanId(s, doc.salesmanId), godown_id: await godownId(s, doc.godown),
        note: doc.note || '', pay_mode: doc.payMode === 'cash' ? 'cash' : 'credit', ...(doc.validTill ? { valid_till: doc.validTill } : {}), lines } });
      return done(r.message);
    },
    quoteToOrder: async (_, id) => done((await rpc('sales_quote_to_order', { qt: id })).message),
    approve: async ({ state: s }, id, extra = {}) => done(await rpc('sales_approve', { d: id, extra: { ...(extra.to ? { to: extra.to } : {}), vehicle: extra.vehicle || '', driver: extra.driver || '', qty: await qtyMap(s, extra.qty) } })),
    saveOrderQty: async ({ state: s }, id, qty) => done(await rpc('sales_save_qty', { d: id, qty: await qtyMap(s, qty) })),
    sendOrderTo: async (_, id, to, why) => done(await rpc('sales_send_to', { d: id, dest: to, why: why || '' })),
    reject: async (_, id, reason) => done(await rpc('sales_reject', { d: id, reason })),
    invoiceChallan: async (_, id) => done(await rpc('sales_invoice_challan', { dc_id: id })),
    salesReturn: async ({ state: s }, r) => {
      const lines = [];
      for (const l of r.lines || []) if (+l.qty > 0) lines.push({ item_id: await itemId(s, l.itemId), qty: Math.round(+l.qty * Q), restock: !!l.restock });
      return done(await rpc('sales_return_goods', { r: { invoice_id: r.invoiceId, reason: r.reason || '', lines } }));
    },
    // a salesman's new shop (0028): his straight away; the owner and supervisor are told
    newShop: async (_, shop) => {
      const r = await rpc('salesman_new_shop', { p: { company: cid, name: shop.name, phone: shop.phone, pan: shop.pan || '', town: shop.town || '', address: shop.address || '', lat: shop.lat ?? '', lng: shop.lng ?? '', note: shop.note || '' } });
      return done(`${r.name} added — it's on your list now; the office will put it on a route`);
    },
    decideStock: async (_, id, what, note) => done(await rpc('stock_decide', { q_id: id, what, note: note || '' })),
    readNote: async (_, id) => { if (String(id).startsWith('cn')) await rpc('read_note', { n: +String(id).slice(2) }); await reload(); return null; },
    readAllNotes: async () => { await rpc('read_all_notes', { c: cid }); await reload(); return null; },
    saveOrderRoute: async (_, route) => {
      const named = route.some((x) => x.userId);
      await rpc('save_order_route', { c: cid, route: route.map((x, i) => ({ id: x.id || 'r' + Date.now().toString(36) + i, kind: x.kind, role: x.role, userId: '',
        editQty: !!x.editQty && x.kind !== 'bill', when: x.kind === 'review' ? (x.when || 'always') : 'always' })) });
      return done('Approval route saved — new orders follow it' + (named ? '. Steps for one named person go to everyone with that role for now.' : ''));
    },
    saveNotifyOn: async (_, on) => { await rpc('save_sales_settings', { c: cid, p: { notify_on: on } }); return done('Notification settings saved'); },
  };
}

/** the board's [name, dr, cr] lines in rupees → paisa, any rounding put on one line so debit and credit match exactly */
function paisaLines(lines, absorb) {
  const out = lines.map(([name, dr, cr]) => ({ name, dr: Math.round((+dr || 0) * 100), cr: Math.round((+cr || 0) * 100) })).filter((l) => l.dr || l.cr);
  const diff = out.reduce((a, l) => a + l.dr - l.cr, 0);
  if (diff) { const l = out.find((x) => x.name === absorb) || out[0]; if (l.dr) l.dr -= diff; else l.cr += diff; }
  return out;
}

/** hear about changes other people make, and reload */
/** the phone: also the office's changes to what it shows — business data (routes, shops, salesmen), ledgers, prices, the books' vouchers */
export function watchCompany(cid, onChange) {
  let t = null;
  const kick = () => { clearTimeout(t); t = setTimeout(onChange, 800); };
  const ch = sb().channel('company-' + cid);
  for (const table of ['company_data', 'company_settings', 'ledgers', 'stock_items', 'vouchers', 'salesmen']) ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `company_id=eq.${cid}` }, kick);
  ch.subscribe();
  return () => { clearTimeout(t); sb().removeChannel(ch); };
}

export function watchSales(cid, uid, onChange) {
  let t = null;
  const kick = () => { clearTimeout(t); t = setTimeout(onChange, 400); };
  const ch = sb().channel('sales-' + cid)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sales_docs', filter: `company_id=eq.${cid}` }, kick)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_requests', filter: `company_id=eq.${cid}` }, kick)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `to_user=eq.${uid}` }, kick)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'imports', filter: `company_id=eq.${cid}` }, kick)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_requests', filter: `company_id=eq.${cid}` }, kick)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'money_records', filter: `company_id=eq.${cid}` }, kick)
    .subscribe();
  return () => { clearTimeout(t); sb().removeChannel(ch); };
}
