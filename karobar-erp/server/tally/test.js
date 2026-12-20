#!/usr/bin/env node
// Checks that Tally answers and saves what it sends to server/tally/out/ so you can look at the raw XML.
// Usage:  npm run tally:test            (all companies, last 30 days)
//         npm run tally:test -- "Company Name" 2026-11-01 2026-12-20
import { mkdir, writeFile } from 'node:fs/promises'
import { REQ } from './requests.js'
import { askTally, TALLY_URL } from './handler.js'

const [, , comp = '', from, to] = process.argv
const iso = d => d.toISOString().slice(0, 10)
const toD = to || iso(new Date()), fromD = from || iso(new Date(Date.now() - 30 * 864e5))
const out = new URL('./out/', import.meta.url)
const count = (xml, tag) => (xml.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length

console.log(`Asking Tally at ${TALLY_URL} …`)
await mkdir(out, { recursive: true })
try {
  const companies = await askTally(REQ.companies(), 10000)
  await writeFile(new URL('companies.xml', out), companies)
  const names = [...companies.matchAll(/<COMPANY\b[^>]*\bNAME="([^"]*)"/g)].map(m => m[1])
  console.log(`✓ Tally answered. Open companies: ${names.join(', ') || '(none — open a company in Tally)'}`)
  const c = comp || names[0] || ''
  for (const [file, req, tag] of [['groups.xml', REQ.groups(c), 'GROUP'], ['ledgers.xml', REQ.ledgers(c), 'LEDGER'], ['stock-items.xml', REQ.stockItems(c), 'STOCKITEM'], ['day-book.xml', REQ.dayBook(c, fromD, toD), 'VOUCHER']]) {
    const t0 = Date.now(), xml = await askTally(req)
    await writeFile(new URL(file, out), xml)
    const err = xml.match(/<LINEERROR>(.*?)<\/LINEERROR>/)?.[1]
    console.log(`${err ? '✗' : '✓'} ${file.padEnd(16)} ${String(count(xml, tag)).padStart(6)} ${tag.toLowerCase()}s  ${(xml.length / 1024).toFixed(0)} KB  ${Date.now() - t0} ms${err ? '  Tally error: ' + err : ''}`)
  }
  console.log(`\nCompany: ${c}  ·  Day Book ${fromD} → ${toD}\nRaw XML saved in server/tally/out/ — send it to me if anything looks wrong.`)
} catch (e) { console.error('✗ ' + e.message); process.exit(1) }
