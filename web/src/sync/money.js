// Money and the field team on Karobar cloud (0016): receipts and payments, salesmen's collections and cheques, field
// expenses, cash handed over, and shop visits are cloud rows. Like purchase, the board's own rules run first on a copy;
// the records they change and the entries they make (the board's journal lines) are saved by the database in one go,
// and the database keeps the rules: numbers, a salesman only his own, who decides, never more cash than he holds.
import { sb } from './cloud.js';
import { makeActions } from '@shared/store/store.jsx';
import { journal } from '@shared/store/calc.js';

const must = ({ data, error }) => { if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/, '')); return data; };
const isUuid = (x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x || ''));
const LISTS = { payment: 'payments', expense: 'fieldExpenses', handover: 'handovers', visit: 'visits' };

export async function loadMoney(cid) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb().from('money_records').select('id,kind,no,version,data').eq('company_id', cid).order('id').range(from, from + 999);
    if (error) return null; // before 0016: money stays on this device
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

/** cloud rows → the board's payments, field expenses, handovers and visits (m: id mapper from sales.js) */
export function injectMoney(state, rows, m) {
  if (!rows) return {};
  const back = (r) => {
    const d = { ...r.data, id: r.id, no: r.kind === 'visit' ? undefined : r.no, cloud: true, _v: r.version };
    if (d.partnerId) d.partnerId = m.partner(d.partnerId);
    if (d.salesmanId) d.salesmanId = m.salesman(d.salesmanId) || d.salesmanId;
    if (d.no === undefined) delete d.no;
    return d;
  };
  const by = (k) => rows.filter((r) => r.kind === k).map(back);
  const local = Object.fromEntries(Object.entries(LISTS).map(([, key]) => [key, (state[key] || []).filter((x) => !x.cloud && !String(x.id).startsWith('cp-'))]));
  return {
    moneyArchive: state.moneyArchive || (Object.values(local).some((l) => l.length) ? local : undefined),
    payments: by('payment'), // sales.js adds the cash-sale receipts
    fieldExpenses: by('expense'), handovers: by('handover'), visits: by('visit'),
    moneyCloud: true,
    // the next numbers follow the cloud's, so a new record's entries are told apart from the last one's
    seq: { ...state.seq, ...Object.fromEntries(['RC', 'PV', 'FE', 'HO'].map((k) => [k, Math.max(state.seq?.[k] || 1, 1 + Math.max(0, ...rows.filter((r) => String(r.no).startsWith(k + '-')).map((r) => +String(r.no).slice(k.length + 1) || 0)))])) },
  };
}
export function stripMoney(state) {
  if (!state?.moneyCloud) return state;
  return { ...state, ...Object.fromEntries(Object.values(LISTS).map((key) => [key, (state[key] || []).filter((x) => !x.cloud && !String(x.id).startsWith('cp-'))])) };
}

function simulate(state, user, name, args) {
  let draft = structuredClone(state), msg = '';
  makeActions((_l, fn) => { const d = structuredClone(draft); msg = fn(d); draft = d; return true; }, user)[name](...args);
  return { after: draft, msg: typeof msg === 'string' ? msg : '' };
}
const paisa = (lines) => {
  const out = lines.map(([name, dr, cr]) => ({ name, dr: Math.round((+dr || 0) * 100), cr: Math.round((+cr || 0) * 100) })).filter((l) => l.dr || l.cr);
  const diff = out.reduce((a, l) => a + l.dr - l.cr, 0);
  if (diff && out[0]) { if (out[0].dr) out[0].dr -= diff; else out[0].cr += diff; }
  return out;
};

/** ids: { ledgerId, salesmanCloudId } resolvers */
export function moneyActions(cid, reload, ids) {
  const rpc = async (fn, args) => must(await sb().rpc(fn, args));
  const viaSim = (name) => async ({ state: s, user }, ...args) => {
    const { after, msg } = simulate(s, user, name, args);
    // the entries this step adds: what the journal has after it, less what it had before (counted, not just matched)
    const key = (r) => r.ref + '|' + r.text + '|' + JSON.stringify(r.lines);
    const had = new Map();
    journal(s).forEach((r) => had.set(key(r), (had.get(key(r)) || 0) + 1));
    const fresh = journal(after).filter((r) => { const n = had.get(key(r)) || 0; if (n) { had.set(key(r), n - 1); return false; } return true; });
    let message = msg;
    for (const [kind, list] of Object.entries(LISTS)) {
      for (const rec of after[list] || []) {
        const before = (s[list] || []).find((x) => x.id === rec.id);
        if (before && JSON.stringify(before) === JSON.stringify(rec)) continue;
        // checking in closes old open visits of everyone; a salesman saves only his own
        if (kind === 'visit' && user.role === 'Salesman' && rec.salesmanId !== user.id) continue;
        const data = structuredClone(rec);
        delete data._v; delete data.cloud;
        let party = null;
        if (data.partnerId) { party = await ids.ledgerId(s, data.partnerId); data.partnerId = party; }
        if (data.salesmanId && !isUuid(data.salesmanId)) data.salesmanId = await ids.salesmanCloudId(s, data.salesmanId);
        const no = rec.no;
        const posts = no ? fresh.filter((r) => r.ref === no || r.ref.startsWith(no + '-')).map((r) => ({
          base: kind === 'payment' && r.ref === no ? (rec.kind === 'out' ? 'payment' : 'receipt') : 'journal', date: r.date, narration: r.text, ref: r.ref, lines: paisa(r.lines) })) : [];
        const res = await rpc('money_save', { p: { company: cid, kind, ...(before?.cloud ? { id: rec.id, version: before._v } : {}), data, posts, party_ledger_id: party } });
        if (no && res.no !== no) message = message.split(no).join(res.no);
      }
    }
    await reload();
    return message;
  };
  const out = {};
  for (const n of ['receipt', 'collect', 'addFieldExpense', 'decideFieldExpense', 'receiveCash', 'chequeStatus', 'checkIn', 'checkOut']) out[n] = viaSim(n);
  return out;
}
