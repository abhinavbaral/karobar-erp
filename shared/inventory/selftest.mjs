/* Run:  node shared/inventory/selftest.mjs
   Computes the report from the example input and prints the headline numbers. No database needed. */
import { readFileSync } from 'node:fs';
import { compute } from './compute.js';
const r = compute(JSON.parse(readFileSync(new URL('./rawInput.example.json', import.meta.url), 'utf8')));
const count = (k) => r.items.reduce((o, i) => ((o[i[k]] = (o[i[k]] || 0) + 1), o), {});
console.log('items', r.items.length, '| vendors', r.vendors.length, '| open PO lines', r.pos.length);
console.log('stock value', r.tot.val, '| turnover', r.tot.itr, '| DIO', r.tot.dio, '| GMROI', r.tot.gmroi);
console.log('ABC', count('abc'), '| XYZ', count('xyz'), '| FSN', count('fsn'), '| stage', count('stage'));
const expect = { items: 146, val: 34487350, itr: 1.95, dio: 187, gmroi: 0.59 };
const ok = r.items.length === expect.items && r.tot.val === expect.val && r.tot.itr === expect.itr && r.tot.dio === expect.dio && r.tot.gmroi === expect.gmroi;
console.log(ok ? 'SELFTEST PASS' : 'SELFTEST FAIL: numbers differ from the reference');
process.exit(ok ? 0 : 1);
