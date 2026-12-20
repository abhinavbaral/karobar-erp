// Karobar Khata's Tally link. Mounted at /api/tally by both the Vite dev server and the production server,
// so the web app talks to its own origin and this code talks to Tally's XML server on the office network.
import { decodeTally, cleanXml, REQ } from './requests.js'

export const TALLY_URL = process.env.TALLY_URL || 'http://localhost:9000'

export async function askTally(xml, timeoutMs = 60000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetch(TALLY_URL, { method: 'POST', body: xml, headers: { 'Content-Type': 'text/xml; charset=utf-8' }, signal: ctl.signal })
    return cleanXml(decodeTally(new Uint8Array(await r.arrayBuffer())))
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Tally did not answer in time')
    if (e.cause?.code === 'ECONNREFUSED') throw new Error(`Tally is not answering at ${TALLY_URL}. Open TallyPrime and turn on its XML server (port 9000).`)
    throw e
  } finally { clearTimeout(t) }
}

const send = (res, code, type, body) => { res.statusCode = code; res.setHeader('Content-Type', type); res.end(body) }

// returns true when it handled the request
export async function tallyHandler(req, res) {
  const url = req.url.split('?')[0]
  if (!url.startsWith('/api/tally')) return false
  try {
    if (req.method === 'GET' && url === '/api/tally/health') {
      const xml = await askTally(REQ.companies(), 8000)
      const companies = [...xml.matchAll(/<COMPANY\b[^>]*\bNAME="([^"]*)"/g)].map(m => m[1].replace(/&amp;/g, '&'))
      send(res, 200, 'application/json', JSON.stringify({ ok: true, tally: TALLY_URL, companies }))
    } else if (req.method === 'POST' && url === '/api/tally/request') {
      const chunks = []; for await (const c of req) chunks.push(c)
      const body = Buffer.concat(chunks).toString('utf8')
      if (!body.trim().startsWith('<ENVELOPE')) return send(res, 400, 'application/json', JSON.stringify({ ok: false, error: 'Expected a Tally XML envelope' })), true
      send(res, 200, 'text/xml; charset=utf-8', await askTally(body))
    } else send(res, 404, 'application/json', JSON.stringify({ ok: false, error: 'Unknown Tally route' }))
  } catch (e) { send(res, 502, 'application/json', JSON.stringify({ ok: false, error: e.message })) }
  return true
}
