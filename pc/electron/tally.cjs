// Talks to Tally Prime / ERP 9 running on this computer, through its XML gateway
// (Tally: F1 Help → Settings → Connectivity → "TallyPrime acts as Server", port 9000 by default).
// Only this computer: the host is fixed, so the page can't use this to reach anything else.
const http = require('node:http');

const MAX_BYTES = 300 * 1024 * 1024;

/** Tally answers in UTF-8, or UTF-16 on some versions */
function decode(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 4 && buf[1] === 0 && buf[3] === 0) return buf.toString('utf16le');
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

/** POST one request envelope to Tally; resolves to its reply as text */
function tallyRequest(port, xml, { timeout = 120000 } = {}) {
  port = Number(port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return Promise.reject(new Error('The port must be a number like 9000.'));
  if (typeof xml !== 'string' || !xml.startsWith('<ENVELOPE>') || xml.length > 100000) return Promise.reject(new Error('Not a Tally request.'));
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/', headers: { 'Content-Type': 'text/xml;charset=utf-8', 'Content-Length': Buffer.byteLength(xml) } }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) { req.destroy(new Error('Tally sent more than 300 MB. Ask for a shorter period.')); return; }
        parts.push(c);
      });
      res.on('end', () => resolve(decode(Buffer.concat(parts))));
      res.on('error', reject);
    });
    req.setTimeout(timeout, () => req.destroy(new Error('Tally took too long to answer.')));
    req.on('error', (e) => reject(new Error(e.code === 'ECONNREFUSED'
      ? `Tally is not answering on port ${port}. Open Tally with the company, and in F1 Help → Settings → Connectivity set “TallyPrime acts as” to Server (or Both) on this port.`
      : e.message)));
    req.end(xml);
  });
}

module.exports = { tallyRequest, decode };
