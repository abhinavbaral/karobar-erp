// Tally "Transactions" XML export sample (UTF-16LE with BOM), dates in AD as Tally stores them
import fs from 'node:fs';
const v = (type, no, date, party, entries, extra = '') => `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="x" VCHTYPE="${type}" ACTION="Create"><DATE>${date}</DATE><GUID>guid-${type}-${no}</GUID><NARRATION>${type} ${no}</NARRATION><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${no}</VOUCHERNUMBER><PARTYLEDGERNAME>${party}</PARTYLEDGERNAME>${extra}${entries.map(([l, a]) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${l}</LEDGERNAME><ISDEEMEDPOSITIVE>${a < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${a.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`).join('')}</VOUCHER></TALLYMESSAGE>`;
const xml = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDATA>
${v('Sales', '1', '20260720', 'Shrestha &amp; Sons', [['Shrestha &amp; Sons', -113000], ['Sales', 100000], ['VAT', 13000]])}
${v('Sales', '2', '20260801', 'Shrestha &amp; Sons', [['Shrestha &amp; Sons', -55370], ['Discount Allowed', -1000], ['Sales', 50000], ['VAT', 6370]])}
${v('Purchase', '1', '20260725', 'Hero MotoCorp', [['Purchase', -200000], ['VAT', -26000], ['Hero MotoCorp', 226000]])}
${v('Receipt', '1', '20260810', 'Shrestha &amp; Sons', [['Everest Bank', -100000], ['Shrestha &amp; Sons', 100000]])}
${v('Payment', '1', '20260815', 'Ncell Bill', [['Ncell Bill', -2500], ['Cash', 2500]])}
${v('Contra', '1', '20260816', '', [['Everest Bank', -30000], ['Cash', 30000]])}
${v('Journal', '1', '20260820', '', [['Ncell Bill', -500], ['Hero MotoCorp', 500]])}
${v('Credit Note', '1', '20260825', 'Shrestha &amp; Sons', [['Sales', -10000], ['VAT', -1300], ['Shrestha &amp; Sons', 11300]])}
${v('Sales', '3', '20260826', 'Shrestha &amp; Sons', [['Shrestha &amp; Sons', -1130], ['Sales', 1000], ['VAT', 130]], '<ISCANCELLED>Yes</ISCANCELLED>')}
${v('Sales', '4', '20260827', 'Shrestha &amp; Sons', [['Shrestha &amp; Sons', -1130], ['Sales', 1000], ['VAT', 130]], '<ISOPTIONAL>Yes</ISOPTIONAL>')}
${v('Payment', '2', '20260828', 'Mystery Vendor', [['Mystery Vendor', -900], ['Cash', 900]])}
</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
fs.writeFileSync(new URL('./tally-vouchers.xml', import.meta.url), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]));
