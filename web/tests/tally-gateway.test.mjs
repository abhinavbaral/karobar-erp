// The live Tally import, against a pretend Tally on a local port.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { tallyRequest } = require('../../pc/electron/tally.cjs') // the Tally link lives in the PC app's Electron side;
const gw = await import('../src/lib/tallyGateway.js');

function fakeTally(handler) {
  return new Promise((resolve) => {
    const seen = [];
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => { seen.push(body); const out = handler(body); res.end(typeof out === 'string' ? out : out); });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, seen, close: () => srv.close() }));
  });
}

test('live Tally: companies, masters, vouchers month by month, trial balance, errors', async () => {
  const t = await fakeTally((body) => {
    if (body.includes('LKCompanies')) return '<ENVELOPE><COLLECTION><COMPANY NAME="Koshi &amp; Sons"><BOOKSFROM>20250401</BOOKSFROM></COMPANY></COLLECTION></ENVELOPE>';
    if (body.includes('List of Accounts')) return '<ENVELOPE><BODY><DATA><TALLYMESSAGE><GROUP NAME="Retail Debtors"><PARENT>Sundry Debtors</PARENT></GROUP><LEDGER NAME="Ram Store"><PARENT>Retail Debtors</PARENT><OPENINGBALANCE>-100.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE></DATA></BODY></ENVELOPE>';
    if (body.includes('Day Book')) {
      const from = body.match(/<SVFROMDATE>(\d+)/)[1];
      if (from === '20260801') return '<ENVELOPE><BODY><DATA></DATA></BODY></ENVELOPE>'; // a quiet month
      return `<ENVELOPE><BODY><DATA><TALLYMESSAGE><VOUCHER VCHTYPE="Journal"><DATE>${from}</DATE><GUID>g-${from}</GUID><VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Rent</LEDGERNAME><AMOUNT>-10.00</AMOUNT></ALLLEDGERENTRIES.LIST>
        <ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>10.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE></DATA></BODY></ENVELOPE>`;
    }
    if (body.includes('Trial Balance')) return '<ENVELOPE><DSPACCNAME><DSPDISPNAME>Cash</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA>-50.00</DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA></DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO></ENVELOPE>';
    return '<ENVELOPE><LINEERROR>Could not find Report</LINEERROR></ENVELOPE>';
  });
  globalThis.window = { karobar: { tally: (port, xml) => tallyRequest(port, xml) } };
  try {
    assert.equal(gw.tallyAvailable(), true);
    assert.deepEqual(await gw.tallyCompanies(t.port), [{ name: 'Koshi & Sons' }]);
    const m = await gw.tallyMasters(t.port, 'Koshi & Sons');
    assert.equal(m.ledgers[0].name, 'Ram Store');
    assert.match(t.seen[1], /<SVCURRENTCOMPANY>Koshi &amp; Sons<\/SVCURRENTCOMPANY>/, 'company name escaped in the request');
    const steps = [];
    const v = await gw.tallyVouchers(t.port, 'Koshi & Sons', '2026-07-17', '2026-09-03', (d, n) => steps.push(`${d}/${n}`));
    assert.deepEqual(v.vouchers.map((x) => x.guid), ['g-20260717', 'g-20260901']);
    assert.deepEqual(steps, ['0/3', '1/3', '2/3', '3/3']);
    const tb = await gw.tallyTrialBalance(t.port, 'Koshi & Sons', '2026-09-03');
    assert.deepEqual(tb.rows, [{ name: 'Cash', balance: 5000 }]);
    await assert.rejects(tallyRequest(t.port, '<ENVELOPE><X/></ENVELOPE>').then((x) => { if (/LINEERROR/.test(x)) throw new Error('lineerror'); }), /lineerror/);
    await assert.rejects(tallyRequest(t.port, 'GET /etc/passwd'), /Not a Tally request/);
    await assert.rejects(tallyRequest(1, '<ENVELOPE></ENVELOPE>'), /not answering on port 1/);
  } finally {
    t.close();
    delete globalThis.window;
  }
});
