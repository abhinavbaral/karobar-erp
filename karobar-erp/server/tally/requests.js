// XML requests sent to Tally's built-in HTTP server. Shared by the connector's test script and the web app.
// Masters use TDL collections; vouchers use the Day Book report (same format as Tally's own XML export).

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const company = c => (c ? `<SVCURRENTCOMPANY>${esc(c)}</SVCURRENTCOMPANY>` : '')
export const tallyDate = iso => iso.replace(/-/g, '') // 2026-12-20 -> 20261220

function collection(id, type, fetch, comp) {
  return `<ENVELOPE>
 <HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER>
 <BODY><DESC>
  <STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${company(comp)}</STATICVARIABLES>
  <TDL><TDLMESSAGE>
   <COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch}</FETCH></COLLECTION>
  </TDLMESSAGE></TDL>
 </DESC></BODY>
</ENVELOPE>`
}

export const REQ = {
  companies: () => collection('KKCompanies', 'Company', 'NAME,STARTINGFROM,BOOKSFROM'),
  groups: comp => collection('KKGroups', 'Group', 'NAME,PARENT', comp),
  ledgers: comp => collection('KKLedgers', 'Ledger', 'NAME,PARENT,OPENINGBALANCE,CLOSINGBALANCE,INCOMETAXNUMBER,LEDGERPHONE', comp),
  stockItems: comp => collection('KKStock', 'StockItem', 'NAME,PARENT,CATEGORY,BASEUNITS,CLOSINGBALANCE,CLOSINGRATE,CLOSINGVALUE', comp),
  dayBook: (comp, fromISO, toISO) => `<ENVELOPE>
 <HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
 <BODY><EXPORTDATA><REQUESTDESC>
  <REPORTNAME>Day Book</REPORTNAME>
  <STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${company(comp)}<SVFROMDATE>${tallyDate(fromISO)}</SVFROMDATE><SVTODATE>${tallyDate(toISO)}</SVTODATE></STATICVARIABLES>
 </REQUESTDESC></EXPORTDATA></BODY>
</ENVELOPE>`,
}

// Tally answers in UTF-16 LE (with or without BOM) or UTF-8 depending on version/settings.
export function decodeTally(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2))
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2))
  let zeros = 0; for (let i = 1; i < Math.min(b.length, 400); i += 2) if (b[i] === 0) zeros++
  if (zeros > 50) return new TextDecoder('utf-16le').decode(b)
  return new TextDecoder('utf-8').decode(b)
}

// Tally sometimes emits control-character references (&#4;) that make XML parsers fail.
export const cleanXml = t => t
  .replace(/&#(?:x0*(?:[0-8bcef]|1[0-9a-f])|0*(?:[0-8]|1[124-9]|2\d|3[01]));/gi, '')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
