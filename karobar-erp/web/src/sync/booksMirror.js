// The cloud's vouchers, read for the books' screens (db/mirror.js shows them in the open company).
import { sb } from './cloud.js';

const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
async function all(table, cols, cid, extra = (q) => q) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await extra(sb().from(table).select(cols).eq('company_id', cid)).order('id').range(from, from + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

/** everything the books need to show the cloud's vouchers (those the books didn't make themselves) */
export async function loadCloudBooks(cid) {
  const [vouchers, entries, moves, ledgers, groups, items, units, godowns] = await Promise.all([
    all('vouchers', 'id,base,no,date,narration,ref,party_ledger_id,cancelled,source', cid, (q) => q.neq('source', 'books')),
    all('entries', 'voucher_id,ledger_id,amount,role,line', cid),
    all('stock_moves', 'voucher_id,item_id,godown_id,qty,rate,amount,line', cid),
    all('ledgers', 'id,name,group_id,pan,phone,address', cid),
    all('account_groups', 'id,name,parent_id,nature', cid),
    all('stock_items', 'id,part_no,description,unit_id', cid),
    all('units', 'id,symbol', cid),
    all('godowns', 'id,name,is_main', cid),
  ]);
  // bills set on each voucher (0017); none before that is run
  const bills = await all('bill_allocs', 'voucher_id,ledger_id,kind,bill,amount,due', cid).catch(() => []);
  const ids = new Set(vouchers.map((v) => v.id));
  return { vouchers, entries: entries.filter((e) => ids.has(e.voucher_id)), moves: moves.filter((x) => ids.has(x.voucher_id)), bills: bills.filter((b) => ids.has(b.voucher_id)), ledgers, groups, items, units, godowns };
}
