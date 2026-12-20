#!/usr/bin/env node
// Karobar Khata server: serves the built web app (dist/) and the Tally link at /api/tally.
// Run on the Tally PC or any PC on the same network:  npm run build && npm start
import http from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { join, extname, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tallyHandler, TALLY_URL } from './tally/handler.js'

const PORT = +(process.env.PORT || 8080)
const DIST = fileURLToPath(new URL('../dist/', import.meta.url))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' }

http.createServer(async (req, res) => {
  if (await tallyHandler(req, res)) return
  const path = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^([/\\])+/, '').replace(/\.\.[/\\]/g, '')
  let file = join(DIST, path || 'index.html')
  try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html') } catch { file = join(DIST, 'index.html') }
  try { res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream'); res.end(await readFile(file)) }
  catch { res.statusCode = 404; res.end('Run "npm run build" first') }
}).listen(PORT, () => console.log(`Karobar Khata on http://localhost:${PORT}  (Tally: ${TALLY_URL})`))
