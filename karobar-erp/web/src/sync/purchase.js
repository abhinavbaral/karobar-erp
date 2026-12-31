// Purchase on Karobar cloud (Phase 2): purchase requests, RFQs and the whole import flow live in cloud rows (0015),
// one row per import, saved with a version number. The board's own rules still run here first (the same actions the
// local app uses, run on a copy), and what they change is sent to the database, which keeps the rules that protect money
// and stock (numbers, locks after posting, L/C posts as real journals, stock in at landed rates, who may do what).
import { sb, postRpc } from './cloud.js';
import { makeActions } from '@shared/store/store.jsx';
import { journal, landed, isClaim } from '@shared/store/calc.js';

const must = ({ data, error }) => { if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/, '')); return data; };
const Q = 1000;
const isUuid = (x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x || ''));

async function all(table, cols, cid, extra = (q) => q) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await extra(sb().from(table).select(cols).eq('company_id', cid)).order('id').range(from, from + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

/** the purchase rows a company has (a salesman can't see them: empty) */
export async function loadPurchase(cid) {
  const [imports, prs, jvs] = await Promise.all([
    all('imports', 'id,no,version,data', cid).catch(() => []),
    all('purchase_requests', 'id,kind,no,version,data', cid).catch(() => []),
    all('vouchers', 'id,no,date,tag,meta,source_id,cancelled', cid, (q) => q.eq('source', 'purchase').eq('base', 'journal').eq('cancelled', false)).catch(() => []),
  ]);
  return { imports, prs, jvs };
}

// ---------- ids: the board's ↔ the cloud's, deep inside an import ----------
function mapImport(imp, f) { // f: { item(id), partner(id), godown(id) } → the other side's id
  const im = structuredClone(imp);
  if (im.supplierId) im.supplierId = f.partner(im.supplierId);
  if (im.godown) im.godown = f.godown(im.godown);
  for (const k of ['lines', 'poLines']) im[k] = (im[k] || []).map((l) => ({ ...l, itemId: f.item(l.itemId) }));
  im.expenses = (im.expenses || []).map((e) => (e.only ? { ...e, only: Object.fromEntries(Object.entries(e.only).map(([k, v]) => [f.item(k), v])) } : e));
  if (im.entry) {
    im.entry = { ...im.entry, ...(im.entry.godown ? { godown: f.godown(im.entry.godown) } : {}),
      received: Object.fromEntries(Object.entries(im.entry.received || {}).map(([k, v]) => [f.item(k), v])) };
  }
  im.returns = (im.returns || []).map((r) => ({ ...r, lines: (r.lines || []).map((l) => ({ ...l, itemId: f.item(l.itemId) })) }));
  return im;
}
function mapRequest(r, f) {
  const x = structuredClone(r);
  x.lines = (x.lines || []).map((l) => ({ ...l, itemId: f.item(l.itemId) }));
  if (x.supplierIds) x.supplierIds = x.supplierIds.map(f.partner);
  if (x.awardedTo) x.awardedTo = f.partner(x.awardedTo);
  if (x.supplierId) x.supplierId = f.partner(x.supplierId);
  if (x.quotes) x.quotes = Object.fromEntries(Object.entries(x.quotes).map(([sid, q]) => [f.partner(sid), { ...q, rates: Object.fromEntries(Object.entries(q.rates || {}).map(([k, v]) => [f.item(k), v])) }]));
  return x;
}

/** cloud rows → the board's imports, requests, RFQs and L/C journals (m: the id mapper from sales.js) */
export function injectPurchase(state, p, m) {
  const f = { item: m.item, partner: m.partner, godown: m.godown };
  const imports = p.imports.map((r) => ({ ...mapImport(r.data, f), id: r.id, no: r.no, cloud: true, _v: r.version }));
  const reqs = p.prs.map((r) => ({ ...mapRequest(r.data, f), id: r.id, no: r.no, cloud: true, _v: r.version, _kind: r.kind }));
  const journals = p.jvs.filter((v) => v.meta && v.tag && !['entry', 'return', 'claim'].includes(v.tag)).map((v) => ({
    id: 'cj-' + v.id, no: v.no, date: v.date, text: v.meta.text || '', lines: v.meta.lines || [], importId: v.source_id, kind: v.tag, cloud: true }));
  const localImports = state.imports.filter((i) => !i.cloud), maxNo = (rows, re) => Math.max(0, ...rows.map((r) => +(String(r.no).match(re)?.[1] || 0)));
  const returnNos = imports.flatMap((i) => (i.returns || []).map((r) => ({ no: r.no })));
  return {
    importsArchive: state.importsArchive || (localImports.length ? localImports : undefined),
    imports,
    purchaseRequests: reqs.filter((r) => r._kind === 'PRQ'),
    rfqs: reqs.filter((r) => r._kind === 'RFQ'),
    journals: [...(state.journals || []).filter((j) => !j.cloud && !(j.importId && localImports.some((i) => i.id === j.importId))), ...journals],
    seq: { ...state.seq, IMP: maxNo(imports, /(\d+)/) + 1, PRQ: maxNo(reqs.filter((r) => r._kind === 'PRQ'), /(\d+)/) + 1, RFQ: maxNo(reqs.filter((r) => r._kind === 'RFQ'), /(\d+)/) + 1, PR: Math.max(state.seq.PR || 1, maxNo(returnNos, /PR-(\d+)/) + 1),
      CLM: Math.max(state.seq.CLM || 1, maxNo(returnNos, /CLM-(\d+)/) + 1) },
    purchaseCloud: true,
  };
}
export function stripPurchase(state) {
  if (!state?.purchaseCloud) return state;
  return { ...state, imports: state.imports.filter((i) => !i.cloud), purchaseRequests: (state.purchaseRequests || []).filter((r) => !r.cloud),
    rfqs: (state.rfqs || []).filter((r) => !r.cloud), journals: (state.journals || []).filter((j) => !j.cloud) };
}

/** run one of the board's actions on a copy: the result, or its error */
function simulate(state, user, name, args) {
  let draft = structuredClone(state), msg = '';
  const run = (_label, fn) => { const d = structuredClone(draft); msg = fn(d); draft = d; return true; };
  makeActions(run, user)[name](...args);
  return { after: draft, msg: typeof msg === 'string' ? msg : '' };
}

const paisaLines = (lines, absorb) => {
  const out = lines.map(([name, dr, cr]) => ({ name, dr: Math.round((+dr || 0) * 100), cr: Math.round((+cr || 0) * 100) })).filter((l) => l.dr || l.cr);
  const diff = out.reduce((a, l) => a + l.dr - l.cr, 0);
  if (diff) { const l = out.find((x) => x.name === absorb) || out[0]; if (l.dr) l.dr -= diff; else l.cr += diff; }
  return out;
};

/** the board's purchase actions on the cloud. ids: { itemId, ledgerId, godownId } resolvers from sales.js */
export function purchaseActions(cid, reload, ids) {
  // the purchase entry and a return / claim take the changes made on the confirm box (each call only its own voucher)
  const rpc = async (fn, args) => (fn === 'import_save'
    ? postRpc(fn, args, (v) => (args.p.entry && v.base === 'purchase') || (args.p.ret && v.base === (args.p.ret.kind === 'claim' ? 'journal' : 'debit_note')))
    : must(await sb().rpc(fn, args)));

  async function toCloudImport(s, imp) {
    const items = new Map(), parts = new Map(), gds = new Map();
    mapImport(imp, { item: (id) => (items.set(id, null), id), partner: (id) => (parts.set(id, null), id), godown: (id) => (gds.set(id, null), id) });
    for (const k of items.keys()) items.set(k, isUuid(k) ? k : await ids.itemId(s, k));
    for (const k of parts.keys()) parts.set(k, isUuid(k) ? k : await ids.ledgerId(s, k));
    for (const k of gds.keys()) gds.set(k, isUuid(k) ? k : await ids.godownId(s, k));
    const out = mapImport(imp, { item: (id) => items.get(id), partner: (id) => parts.get(id), godown: (id) => gds.get(id) });
    delete out._v; delete out.cloud;
    return out;
  }
  async function toCloudRequest(s, r) {
    const items = new Map(), parts = new Map();
    mapRequest(r, { item: (id) => (items.set(id, null), id), partner: (id) => (parts.set(id, null), id) });
    for (const k of items.keys()) items.set(k, isUuid(k) ? k : await ids.itemId(s, k));
    for (const k of parts.keys()) parts.set(k, isUuid(k) ? k : await ids.ledgerId(s, k));
    const out = mapRequest(r, { item: (id) => items.get(id), partner: (id) => parts.get(id) });
    delete out._v; delete out.cloud; delete out._kind;
    return out;
  }

  const viaSim = (name) => async ({ state: s, user, patch }, ...args) => {
    const { after, msg } = simulate(s, user, name, args);
    // parts the action made (a PO's new part nos): into the item master here, the books and the cloud follow
    const newItems = after.items.filter((i) => !s.items.some((x) => x.id === i.id));
    const costs = after.items.filter((i) => { const b = s.items.find((x) => x.id === i.id); return b && b.cost !== i.cost; });
    const sx = { ...s, items: after.items }; // resolvers see the new parts too
    const idMap = new Map(), noMap = new Map();
    const swap = (o) => { let j = JSON.stringify(o); for (const [a, b] of [...idMap, ...noMap]) j = j.split(JSON.stringify(a)).join(JSON.stringify(b)); return JSON.parse(j); };
    let message = msg;

    // imports
    const changed = after.imports.filter((i) => { const b = s.imports.find((x) => x.id === i.id); return !b || JSON.stringify(b) !== JSON.stringify(i); });
    const addedJ = (after.journals || []).filter((j) => j.importId && !(s.journals || []).some((x) => x.id === j.id));
    const goneJ = (s.journals || []).filter((j) => j.importId && j.cloud && !(after.journals || []).some((x) => x.id === j.id));
    for (const imp of changed.filter((i) => !s.imports.some((x) => x.id === i.id))) { // new first: other rows may point at them
      const r = await rpc('import_save', { p: { company: cid, data: await toCloudImport(sx, imp) } });
      idMap.set(imp.id, r.id); noMap.set(imp.no, r.no); message = r.message;
    }
    for (const imp of changed.filter((i) => s.imports.some((x) => x.id === i.id))) {
      const before = s.imports.find((x) => x.id === imp.id);
      const p = { company: cid, id: imp.id, version: before._v, data: await toCloudImport(sx, imp) };
      const j = addedJ.find((x) => x.importId === imp.id);
      if (j) p.journal = { kind: j.kind || null, date: j.date, text: j.text, lines: paisaLines(j.lines, j.lines[0]?.[0]), shown: j.lines };
      const g = goneJ.find((x) => x.importId === imp.id);
      if (g) p.unjournal = g.no;
      if (before.stage !== 'Received' && imp.stage === 'Received') { // the purchase entry
        const row = journal(after).find((r) => r.ref === 'GRN ' + imp.no), L = landed(s, before), e = imp.entry, gid = await ids.godownId(sx, e.godown), moves = [];
        for (const r of L.rows) {
          const q = Math.max(0, +e.received[r.itemId] || 0);
          if (q) moves.push({ item_id: await ids.itemId(sx, r.itemId), godown_id: gid, qty: Math.round(q * Q), rate: Math.round(r.unit * 100), amount: Math.round(q * r.unit * 100) });
        }
        p.entry = { date: e.date, narration: `Purchase entry ${imp.no} · bill ${e.billNo}`, lines: paisaLines(row.lines, 'Inventory'), shown: row.lines, moves };
      }
      // a return (stock goes back, a debit note) and a shortage claim (no stock, a journal) post one by one
      const rets = [];
      for (const r of (imp.returns || []).filter((x) => !(before.returns || []).some((y) => y.no === x.no))) {
        const row = journal(after).find((x) => x.ref === r.no), L = landed(s, before), gid = await ids.godownId(sx, imp.godown), moves = [], claim = isClaim(r);
        if (!claim) for (const l of r.lines.filter((x) => x.reason !== 'Short received')) {
          const unit = L.rows.find((x) => x.itemId === l.itemId)?.unit || 0;
          moves.push({ item_id: await ids.itemId(sx, l.itemId), godown_id: gid, qty: -Math.round(l.qty * Q), rate: Math.round(unit * 100), amount: Math.round(l.qty * unit * 100) });
        }
        rets.push({ kind: claim ? 'claim' : 'return', ref: r.no, narration: `${claim ? 'Shortage claim' : 'Purchase return'} ${r.no} against ${imp.no}${r.note ? ' · ' + r.note : ''}`,
          lines: paisaLines(row.lines, claim ? 'Shortage claim (supplier)' : 'Inventory'), shown: row.lines, moves });
      }
      if (rets.length) p.ret = rets[0];
      let res = await rpc('import_save', { p });
      for (const ret of rets.slice(1)) res = await rpc('import_save', { p: { company: cid, id: imp.id, version: res.version, data: p.data, ret } });
      if (j && res.journal_no) message = (msg || '').replace(/JV-\d+/, res.journal_no);
    }
    // a journal reversed on an import that otherwise didn't change
    for (const g of goneJ.filter((x) => !changed.some((i) => i.id === x.importId))) {
      const imp = s.imports.find((i) => i.id === g.importId);
      await rpc('import_save', { p: { company: cid, id: imp.id, version: imp._v, data: await toCloudImport(sx, imp), unjournal: g.no } });
    }

    // purchase requests and RFQs
    for (const [key, kind] of [['purchaseRequests', 'PRQ'], ['rfqs', 'RFQ']]) {
      const ch = (after[key] || []).filter((r) => { const b = (s[key] || []).find((x) => x.id === r.id); return !b || JSON.stringify(b) !== JSON.stringify(r); });
      for (const r of ch.filter((x) => !(s[key] || []).some((y) => y.id === x.id))) {
        const res = await rpc('purchase_request_save', { p: { company: cid, kind, data: await toCloudRequest(sx, swap(r)) } });
        idMap.set(r.id, res.id); noMap.set(r.no, res.no);
      }
    }
    for (const [key, kind] of [['purchaseRequests', 'PRQ'], ['rfqs', 'RFQ']]) {
      const ch = (after[key] || []).filter((r) => { const b = (s[key] || []).find((x) => x.id === r.id); return b && JSON.stringify(b) !== JSON.stringify(r); });
      for (const r of ch) await rpc('purchase_request_save', { p: { company: cid, kind, id: r.id, version: (s[key] || []).find((x) => x.id === r.id)._v, data: await toCloudRequest(sx, swap(r)) } });
      // a new row that points at another new one (a request's RFQ made in the same step)
      for (const r of (after[key] || []).filter((x) => idMap.has(x.id) && JSON.stringify(swap(x)) !== JSON.stringify(x))) {
        const fresh = swap(r);
        await rpc('purchase_request_save', { p: { company: cid, kind, id: idMap.get(r.id), data: await toCloudRequest(sx, fresh) } });
      }
    }

    if (newItems.length || costs.length) patch((st) => ({ ...st, items: [...st.items.map((i) => { const c = costs.find((x) => x.id === i.id); return c ? { ...i, cost: c.cost } : i; }), ...newItems.filter((n) => !st.items.some((i) => i.id === n.id))] }));
    await reload();
    for (const [a, b] of noMap) message = message.split(a).join(b);
    return message;
  };

  const out = {};
  for (const n of ['updateImport', 'poAddItems', 'newImport', 'sendPO', 'acceptPI', 'recordGRN', 'postEntry', 'postReturn', 'settleReturn',
    'savePR', 'decidePR', 'prToRfq', 'prToPO', 'saveRfq', 'saveQuote', 'awardRfq']) out[n] = viaSim(n);
  // journals: the L/C posts of an import go to the cloud; other journals stay where they were
  out.postJournal = async (ctx, j) => (j.importId ? viaSim('postJournal')(ctx, j) : (ctx.local.postJournal(j), null));
  out.reverseJournal = async (ctx, no) => ((ctx.state.journals || []).find((x) => x.no === no && x.cloud) ? viaSim('reverseJournal')(ctx, no) : (ctx.local.reverseJournal(no), null));
  return out;
}
