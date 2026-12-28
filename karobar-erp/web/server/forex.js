// Official exchange rates from Nepal Rastra Bank, fetched by the server (browsers can't call NRB directly).
// GET /api/forex → { ok, date, published, rates: [{ iso3, name, unit, buy, sell, prevBuy }] }, cached for an hour.
const WANT = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'JPY', 'CHF']
let cache = null
const iso = d => d.toISOString().slice(0, 10)

async function load() {
  const to = new Date(), from = new Date(Date.now() - 7 * 864e5)
  const url = `https://www.nrb.org.np/api/forex/v1/rates?page=1&per_page=10&from=${iso(from)}&to=${iso(to)}`
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!r.ok) throw new Error('NRB answered ' + r.status)
  const days = ((await r.json())?.data?.payload || []).sort((a, b) => b.date.localeCompare(a.date))
  if (!days.length) throw new Error('NRB returned no rates')
  const [today, prev] = days
  const pick = day => Object.fromEntries((day?.rates || []).map(x => [x.currency.iso3, x]))
  const t = pick(today), p = pick(prev)
  return { ok: true, source: 'Nepal Rastra Bank', date: today.date, published: today.published_on,
    rates: WANT.filter(c => t[c]).map(c => ({ iso3: c, name: t[c].currency.name, unit: +t[c].currency.unit, buy: +t[c].buy, sell: +t[c].sell, prevBuy: p[c] ? +p[c].buy : null })) }
}

export async function forexHandler(req, res) {
  if (!req.url.startsWith('/api/forex')) return false
  try {
    if (!cache || Date.now() - cache.at > 36e5) cache = { at: Date.now(), data: await load() }
    res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'max-age=600'); res.end(JSON.stringify(cache.data))
  } catch (e) {
    res.statusCode = cache ? 200 : 502; res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(cache ? { ...cache.data, stale: true } : { ok: false, error: e.message }))
  }
  return true
}
