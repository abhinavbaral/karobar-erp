// Reading straight from Tally running on this computer (desktop app only), through Tally's XML gateway.
// What comes back is the same XML as Tally's own exports, so the usual readers handle it.
import { parseTallyXml, parseTallyVouchersXml, parseTallyTrialBalanceXml, parseTallyInventoryXml } from './importers.js';
import { addDays } from './nepdate.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ymd = (iso) => iso.replace(/-/g, '');

/** Is there a Tally bridge here? (the desktop app; not the web demo) */
export const tallyAvailable = () => typeof window !== 'undefined' && typeof window.karobar?.tally === 'function';

function exportData(report, company, vars = {}) {
  const sv = Object.entries({ SVEXPORTFORMAT: '$$SysName:XML', ...(company ? { SVCURRENTCOMPANY: esc(company) } : {}), ...vars })
    .map(([k, v]) => `<${k}>${v}</${k}>`).join('');
  return `<ENVELOPE><HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER><BODY><EXPORTDATA><REQUESTDESC><REPORTNAME>${esc(report)}</REPORTNAME><STATICVARIABLES>${sv}</STATICVARIABLES></REQUESTDESC></EXPORTDATA></BODY></ENVELOPE>`;
}

const COMPANIES = '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>LKCompanies</ID></HEADER>'
  + '<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>'
  + '<TDL><TDLMESSAGE><COLLECTION NAME="LKCompanies" ISMODIFY="No"><TYPE>Company</TYPE>'
  + '<NATIVEMETHOD>Name</NATIVEMETHOD><NATIVEMETHOD>BooksFrom</NATIVEMETHOD></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>';

/** Tally's own error messages come back inside the reply */
function check(text) {
  const err = text.match(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/i)?.[1];
  if (err) throw new Error(`Tally says: ${err.trim()}`);
  return text;
}

/** The companies open in Tally: [{ name }] */
export async function tallyCompanies(port) {
  const text = check(await window.karobar.tally(port, COMPANIES));
  const names = [...text.matchAll(/<COMPANY\s+NAME="([^"]*)"/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
  if (!names.length) throw new Error('Tally answered, but no company is open in it. Open the company in Tally first.');
  return [...new Set(names)].map((name) => ({ name }));
}

/** Groups and ledgers with opening balances (and bills), like Export → Masters */
export async function tallyMasters(port, company) {
  const text = check(await window.karobar.tally(port, exportData('List of Accounts', company, { ACCOUNTTYPE: 'All Masters' })));
  // the same "All Masters" answer carries units, stock groups, godowns, items and cost centres
  return { ...parseTallyXml(text), inventory: parseTallyInventoryXml(text), source: 'Tally (live)' };
}

/** Month by month, so a big company doesn't time out: [{from, to}] */
export function monthWindows(from, to) {
  const out = [];
  let start = from;
  while (start <= to) {
    const [y, m] = start.split('-').map(Number);
    const nextMonth = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`;
    const end = addDays(nextMonth, -1);
    out.push({ from: start, to: end < to ? end : to });
    start = nextMonth;
  }
  return out;
}

/** Vouchers between two dates (AD ISO), like Export → Day Book. onProgress(done, total). */
export async function tallyVouchers(port, company, from, to, onProgress = () => {}) {
  const windows = monthWindows(from, to);
  const vouchers = [];
  for (let i = 0; i < windows.length; i++) {
    onProgress(i, windows.length);
    const w = windows[i];
    const text = check(await window.karobar.tally(port, exportData('Day Book', company, { SVFROMDATE: ymd(w.from), SVTODATE: ymd(w.to), EXPLODEFLAG: 'Yes' })));
    if (/<VOUCHER\b/i.test(text)) vouchers.push(...parseTallyVouchersXml(text).vouchers);
  }
  onProgress(windows.length, windows.length);
  return { source: 'Tally (live)', kind: 'tally', vouchers };
}

/** Trial Balance as on a date, for the import check */
export async function tallyTrialBalance(port, company, asOf, from) {
  const text = check(await window.karobar.tally(port, exportData('Trial Balance', company, { ...(from ? { SVFROMDATE: ymd(from) } : {}), SVTODATE: ymd(asOf), EXPLODEFLAG: 'Yes' })));
  return { source: 'Tally (live)', rows: parseTallyTrialBalanceXml(text) };
}
