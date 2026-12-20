#!/usr/bin/env node
// FAKE Tally for development only — answers like TallyPrime's XML server on port 9000 with SAMPLE data,
// encoded UTF-16 LE like real Tally. Never point production at this.
import http from 'node:http'

const PORT = +(process.env.MOCK_PORT || 9000)
const COMPANY = 'SAMPLE Eastern Auto (mock Tally)'
const iso = d => d.toISOString().slice(0, 10), td = s => s.replace(/-/g, '')
const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const groups = [['Sundry Debtors', 'Current Assets'], ['Jhapa Debtors', 'Sundry Debtors'], ['Ilam Debtors', 'Sundry Debtors'], ['Sundry Creditors', 'Current Liabilities'], ['Sales Accounts', 'Primary'], ['Duties & Taxes', 'Current Liabilities'], ['Bank Accounts', 'Current Assets'], ['Cash-in-Hand', 'Current Assets'], ['Purchase Accounts', 'Primary']]
const customers = [['Sagarmatha Auto Parts', 'Jhapa Debtors'], ['Kanchan Motor Workshop', 'Jhapa Debtors'], ['Mechi Auto Traders', 'Jhapa Debtors'], ['Birta Tractor & Truck Parts', 'Sundry Debtors'], ['Ilam Hill Motors', 'Ilam Debtors'], ['Laxmi Bike Center', 'Sundry Debtors']]
const suppliers = ['Uno Minda Ltd', 'Gabriel India Ltd', 'Exide Industries Ltd']
const items = [['LMX Headlamp Bolero', 'Lighting', 5450, 40], ['Minda Horn 12V Pair', 'Electricals', 995, 120], ['Gabriel Shock Front Pulsar', 'Suspension', 2780, 35], ['TVS Brake Pad Swift', 'Brakes', 1880, 60], ['Exide Battery 65Ah', 'Batteries', 11520, 8], ['Rolon Chain Kit Splendor', 'Transmission', 1700, 50], ['Mahle Oil Filter Bolero', 'Filters', 470, 200], ['Setco Clutch Plate 280', 'Clutch', 8250, 3]]

// deterministic vouchers over the last 60 days
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const today = new Date(), vouchers = []
for (let d = 60; d >= 0; d--) {
  const date = iso(new Date(today - d * 864e5))
  for (let k = 0; k < 1 + Math.floor(rnd() * 2); k++) {
    const c = customers[Math.floor(rnd() * customers.length)][0], lines = []
    for (let j = 0; j < 1 + Math.floor(rnd() * 3); j++) { const it = items[Math.floor(rnd() * items.length)], q = 1 + Math.floor(rnd() * 6), rate = Math.round(it[2] * 1.3); lines.push({ item: it[0], qty: q, rate, amt: q * rate }) }
    vouchers.push({ type: 'Sales VAT', date, no: 'SV-' + (vouchers.length + 1), party: c, lines })
  }
  if (rnd() < 0.5) vouchers.push({ type: 'Receipt', date, no: 'RV-' + (vouchers.length + 1), party: customers[Math.floor(rnd() * customers.length)][0], amount: Math.round(5000 + rnd() * 60000), bank: rnd() < 0.5 ? 'NIC Asia Bank' : 'Cash' })
  if (d % 20 === 5) vouchers.push({ type: 'Payment', date, no: 'PV-' + (vouchers.length + 1), party: suppliers[d % 3], amount: 250000, bank: 'NIC Asia Bank' })
}

const amt = n => n.toFixed(2)
function ledgerXml() {
  const bal = {}
  vouchers.forEach(v => { if (v.lines) bal[v.party] = (bal[v.party] || 0) + v.lines.reduce((a, l) => a + l.amt, 0) * 1.13; if (v.type === 'Receipt') bal[v.party] = (bal[v.party] || 0) - v.amount })
  const L = [
    ...customers.map(([n, g], i) => ({ n, g, open: -(50000 + i * 15000), close: -((bal[n] || 0) + 50000 + i * 15000), pan: String(601234560 + i) })),
    ...suppliers.map((n, i) => ({ n, g: 'Sundry Creditors', open: 400000, close: 400000 + i * 125000 })),
    { n: 'Sales VAT 13%', g: 'Sales Accounts', open: 0, close: 0 }, { n: 'VAT 13% Output', g: 'Duties & Taxes', open: 0, close: 0 },
    { n: 'NIC Asia Bank', g: 'Bank Accounts', open: -900000, close: -1200000 }, { n: 'Cash', g: 'Cash-in-Hand', open: -40000, close: -85000 },
  ]
  return L.map(l => `<LEDGER NAME="${x(l.n)}" RESERVEDNAME=""><PARENT TYPE="String">${x(l.g)}</PARENT><OPENINGBALANCE TYPE="Amount">${amt(l.open)}</OPENINGBALANCE><CLOSINGBALANCE TYPE="Amount">${amt(l.close)}</CLOSINGBALANCE>${l.pan ? `<INCOMETAXNUMBER TYPE="String">${l.pan}</INCOMETAXNUMBER>` : ''}</LEDGER>`).join('')
}
const stockXml = () => items.map(([n, g, cost, q]) => `<STOCKITEM NAME="${x(n)}" RESERVEDNAME=""><PARENT TYPE="String">${x(g)}</PARENT><BASEUNITS TYPE="String">pcs</BASEUNITS><CLOSINGBALANCE TYPE="Quantity"> ${q} pcs</CLOSINGBALANCE><CLOSINGRATE TYPE="Rate">${amt(cost)}/pcs</CLOSINGRATE><CLOSINGVALUE TYPE="Amount">${amt(-cost * q)}</CLOSINGVALUE></STOCKITEM>`).join('')
function voucherXml(from, to) {
  return vouchers.filter(v => td(v.date) >= from && td(v.date) <= to).map(v => {
    const head = `<VOUCHER REMOTEID="${v.no}" VCHTYPE="${x(v.type)}" ACTION="Create"><DATE>${td(v.date)}</DATE><VOUCHERTYPENAME>${x(v.type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${v.no}</VOUCHERNUMBER><PARTYLEDGERNAME>${x(v.party)}</PARTYLEDGERNAME><NARRATION>Sample&#4; voucher</NARRATION>`
    if (v.lines) {
      const sub = v.lines.reduce((a, l) => a + l.amt, 0), vat = Math.round(sub * 13) / 100
      return head + v.lines.map(l => `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${x(l.item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><RATE>${amt(l.rate)}/pcs</RATE><AMOUNT>${amt(l.amt)}</AMOUNT><ACTUALQTY> ${l.qty} pcs</ACTUALQTY><BILLEDQTY> ${l.qty} pcs</BILLEDQTY><BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME></BATCHALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`).join('')
        + `<LEDGERENTRIES.LIST><LEDGERNAME>${x(v.party)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>${amt(-(sub + vat))}</AMOUNT></LEDGERENTRIES.LIST><LEDGERENTRIES.LIST><LEDGERNAME>VAT 13% Output</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${amt(vat)}</AMOUNT></LEDGERENTRIES.LIST></VOUCHER>`
    }
    const out = v.type === 'Payment'
    return head + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${x(v.party)}</LEDGERNAME><ISDEEMEDPOSITIVE>${out ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amt(out ? -v.amount : v.amount)}</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>${x(v.bank)}</LEDGERNAME><ISDEEMEDPOSITIVE>${out ? 'No' : 'Yes'}</ISDEEMEDPOSITIVE><AMOUNT>${amt(out ? v.amount : -v.amount)}</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>`
  }).join('')
}

const wrapColl = inner => `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION>${inner}</COLLECTION></DATA></BODY></ENVELOPE>`
const wrapData = inner => `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF">${inner}</TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`

http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c
  let xml
  if (/<TYPE>Company<\/TYPE>/.test(body)) xml = wrapColl(`<COMPANY NAME="${x(COMPANY)}"><STARTINGFROM TYPE="Date">20260717</STARTINGFROM></COMPANY>`)
  else if (/<TYPE>Group<\/TYPE>/.test(body)) xml = wrapColl(groups.map(([n, p]) => `<GROUP NAME="${x(n)}"><PARENT TYPE="String">${x(p === 'Primary' ? '' : p)}</PARENT></GROUP>`).join(''))
  else if (/<TYPE>Ledger<\/TYPE>/.test(body)) xml = wrapColl(ledgerXml())
  else if (/<TYPE>StockItem<\/TYPE>/.test(body)) xml = wrapColl(stockXml())
  else if (/Day Book/.test(body)) xml = wrapData(voucherXml(body.match(/<SVFROMDATE>(\d+)/)?.[1] || '0', body.match(/<SVTODATE>(\d+)/)?.[1] || '99999999'))
  else xml = '<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>0</STATUS></HEADER><BODY><DATA><LINEERROR>Unknown request (mock)</LINEERROR></DATA></BODY></ENVELOPE>'
  res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-16' })
  res.end(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]))
}).listen(PORT, () => console.log(`MOCK Tally (sample data) on http://localhost:${PORT} — ${vouchers.length} vouchers`))
