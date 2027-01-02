/**
 * Inventory intelligence: calculation engine.
 * Pure function, no database and no dependencies: compute(rawInput) -> report JSON that the
 * web page (web/public/inventory-intelligence) renders. See docs/DATA_CONTRACT.md for both shapes.
 * The order/liquidate decision itself runs in the page, because it depends on the vendor
 * ordering schedule the user can change there.
 */
'use strict';

const BUCKETS = ['0–30', '31–60', '61–90', '91–180', '181–365', '365+'];
const BEDGE = [30, 60, 90, 180, 365, 1e9];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);
const mean = (a) => sum(a) / a.length;
const pstdev = (a) => { const m = mean(a); return Math.sqrt(sum(a, (x) => (x - m) ** 2) / a.length); };
const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
/** round to d decimals; exact ties go to the even digit (banker's rounding, as in Python and most accounting tools) */
function rnd(x, d = 0) {
  const full = Math.abs(x).toFixed(40), dot = full.indexOf('.'), rest = full.slice(dot + 1 + d);
  if (/^50*$/.test(rest)) {                                  // an exact tie
    const kept = full.slice(0, dot + 1 + d).replace('.', ''), even = Number(kept[kept.length - 1]) % 2 === 0;
    const base = Number(full.slice(0, dot + 1 + d)) + (even ? 0 : 10 ** -d);
    return Number((Math.sign(x) * base).toFixed(d));
  }
  return Number(x.toFixed(d));
}
const roundUp = (q, pack) => Math.ceil(q / pack - 1e-12) * pack;
const dstr = (d) => `${String(d.getDate()).padStart(2, '0')} ${MON[d.getMonth()]} ${d.getFullYear()}`;

/** inverse of the standard normal CDF (Acklam's approximation, error under 1.2e-9) */
function invNorm(p) {
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const lo = 0.02425; let q, r;
  if (p < lo) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - lo) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  q = p - 0.5; r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** simple exponential smoothing: steady demand */
function ses(x, alpha = 0.3) { let f = x[0]; for (let i = 1; i < x.length; i++) f = alpha * x[i] + (1 - alpha) * f; return f; }
/** Croston: smooth the size of a sale and the gap between sales separately. sba=true removes Croston's upward bias. */
function croston(x, alpha = 0.1, sba = false) {
  let z = null, p = null, q = 1;
  for (const v of x) {
    if (v > 0) {
      if (z === null) { const nz = x.filter((u) => u > 0); z = mean(nz); p = Math.max(1, x.length / nz.length); }
      else { z = alpha * v + (1 - alpha) * z; p = alpha * q + (1 - alpha) * p; }
      q = 1;
    } else q += 1;
  }
  if (z === null) return 0;
  const f = z / p;
  return sba ? f * (1 - alpha / 2) : f;
}
function backtest(x, fn, start) {
  const errs = []; for (let t = start; t < x.length; t++) errs.push(fn(x.slice(0, t)) - x[t]);
  return [mean(errs.map(Math.abs)), mean(errs)];
}

/**
 * @param {object} raw  see docs/DATA_CONTRACT.md ("Raw input")
 * @returns {object}    report JSON for the page ("Report output")
 */
function compute(raw) {
  const P = raw.params, today = new Date(raw.today + 'T00:00:00');
  const addDays = (n) => new Date(today.getTime() + n * 864e5);
  const NM = raw.months.length;                       // months of history supplied, oldest first (24 expected)
  const H12 = NM - 12, H6 = NM - 6;

  // ---- vendors: lead-time statistics from purchase history
  const vendors = raw.vendors.map((v) => {
    const acts = v.actualLeadDays, L = rnd(mean(acts), 1), sdL = rnd(pstdev(acts), 1), sorted = [...acts].sort((a, b) => a - b);
    return { id: v.id, name: v.name, city: v.city || '', prom: v.promisedLeadDays, n: acts.length, L, sdL, cv: rnd(sdL / L, 2),
      ontime: rnd(100 * acts.filter((a) => a <= v.promisedLeadDays + 2).length / acts.length),
      maxLate: Math.max(...acts.map((a) => a - v.promisedLeadDays)), p90: sorted[Math.floor(0.9 * (acts.length - 1))], acts };
  });
  const V = Object.fromEntries(vendors.map((v) => [v.id, v]));

  // ---- pass 1: demand shape, lifecycle, forecast
  const items = raw.items.map((r) => {
    const d = r.monthlySales, l12 = d.slice(H12), p12 = d.slice(H12 - 12, H12);
    const it = { sku: r.sku, name: r.name, cat: r.category, vendor: r.vendorId, cost: r.cost, price: r.price, ved: r.ved, pack: r.pack || 1, dem: d,
      idle: r.daysSinceLastSale, curq: r.usualOrderQty, oh: r.onHand, avgval: r.avgStockValue, oos: r.monthsOutOfStock || 0 };
    it.d12 = sum(l12); it.dp12 = sum(p12);
    it.cogs = it.d12 * it.cost; it.rev = it.d12 * it.price; it.gm = it.rev - it.cogs;
    const mu = mean(l12);
    it.cv = mu > 0 ? rnd(pstdev(l12) / mu, 2) : null;
    it.xyz = it.cv === null || it.cv > 1 ? 'Z' : it.cv > 0.5 ? 'Y' : 'X';
    const first = d.findIndex((v) => v > 0), hist = first >= 0 ? d.slice(first) : [], nz = hist.filter((v) => v > 0);
    it.adi = nz.length ? rnd(hist.length / nz.length, 2) : null;
    it.cv2 = nz.length > 1 ? rnd((pstdev(nz) / mean(nz)) ** 2, 2) : 0;
    it.dclass = !nz.length ? 'No demand' : it.adi < 1.32 ? (it.cv2 < 0.49 ? 'Smooth' : 'Erratic') : (it.cv2 < 0.49 ? 'Intermittent' : 'Lumpy');
    const l6 = sum(d.slice(H6)), m6 = sum(d.slice(H12, H6));
    it.agem = first >= 0 ? NM - first : 0;
    let stage;
    if (l6 === 0) stage = 'Obsolete';
    else if (it.agem <= 6) stage = 'Introduction';
    else if (it.dp12 > 0 && it.d12 < 0.3 * it.dp12 && l6 <= m6) stage = 'Obsolete';
    else if (it.dp12 > 0 && it.d12 < 0.75 * it.dp12) stage = 'Decline';
    else if (it.dp12 === 0 || it.d12 > 1.25 * it.dp12) stage = 'Growth';
    else stage = 'Mature';
    it.stage = stage;
    it.trend = it.dp12 ? rnd(100 * (it.d12 / it.dp12 - 1)) : null;
    const x = hist.length ? hist : [0];
    let fc;
    if (it.dclass === 'Intermittent' || it.dclass === 'Lumpy') { it.method = 'SBA (Croston)'; fc = croston(x, 0.1, true); }
    else { it.method = 'SES α0.3'; fc = ses(x, 0.3); if (stage === 'Growth' && x.length >= 6) fc = Math.max(fc, mean(x.slice(-3))); }
    if (stage === 'Obsolete') { fc = 0; it.method = 'None (obsolete)'; }
    it.fc = rnd(fc, 1);
    if (hist.length >= 18) {
      const st = hist.length - 8;
      it._bt = { ses: backtest(hist, (s) => ses(s, 0.3), st), cro: backtest(hist, (s) => croston(s, 0.1), st), sba: backtest(hist, (s) => croston(s, 0.1, true), st) };
    }
    it._lots = r.lots || [];
    return it;
  });

  // ---- ABC on yearly consumption value
  const totCogs = sum(items, (i) => i.cogs) || 1;
  let cum = 0;
  [...items].sort((a, b) => b.cogs - a.cogs).forEach((it) => {
    const prev = cum / totCogs; cum += it.cogs;
    it.cum = rnd(100 * cum / totCogs, 1);
    it.abc = prev < 0.8 ? 'A' : prev < 0.95 ? 'B' : 'C';
  });

  // ---- open purchase orders (goods in transit)
  const bySku = Object.fromEntries(items.map((i) => [i.sku, i]));
  const pos = (raw.openPOs || []).filter((p) => bySku[p.sku]).map((p) => {
    const it = bySku[p.sku], v = V[it.vendor], placed = p.placedDaysAgo, etaDays = v.prom - placed, prog = placed / v.prom;
    const status = etaDays < -2 ? 'Overdue' : prog > 0.8 ? 'Customs / border' : prog > 0.45 ? 'In transit' : 'Vendor processing';
    return { po: p.po, sku: p.sku, name: it.name, vendor: v.name, qty: p.qty, val: p.qty * it.cost, placed: dstr(addDays(-placed)), eta: dstr(addDays(etaDays)), etaDays, status, age: placed };
  });

  // ---- pass 2: safety stock, reorder point, EOQ, ageing, ratios
  for (const it of items) {
    const v = V[it.vendor], L = v.L, sdL = v.sdL, dday = it.fc / 30.4;
    const sdm = pstdev(it.dem.slice(H12)), sdd = sdm / Math.sqrt(30.4);
    it.sl = P.sl[it.ved][it.abc];
    const z = invNorm(it.sl);
    it.z = rnd(z, 3); it.sdm = rnd(sdm, 2);
    const ssD = z * Math.sqrt(L) * sdd;
    const ss = it.fc > 0 ? z * Math.sqrt(L * sdd ** 2 + (dday * sdL) ** 2) : 0;
    it.ss = Math.ceil(ss); it.ss_lt = it.fc > 0 ? Math.max(0, it.ss - Math.ceil(ssD)) : 0;
    it.ltd = rnd(dday * L, 1);
    it.rop = it.fc > 0 ? Math.ceil(dday * L + ss) : 0;
    const D = it.fc * 12, Hc = P.h * it.cost;
    it.eoq = D > 0 ? roundUp(Math.max(Math.sqrt(2 * D * P.S / Hc), it.pack), it.pack) : 0;
    const tc = (q) => (q > 0 && D > 0 ? D / q * P.S + q / 2 * Hc : 0);
    it.tc_cur = rnd(tc(it.curq)); it.tc_eoq = rnd(tc(it.eoq));
    it.orders_yr = it.eoq ? rnd(D / it.eoq, 1) : 0;
    it.age = [0, 0, 0, 0, 0, 0];
    for (const l of it._lots) it.age[BEDGE.findIndex((e) => l.ageDays <= e)] += l.qty * it.cost;
    it.oldest = it._lots.length ? Math.max(...it._lots.map((l) => l.ageDays)) : 0;
    it.wage = it.oh ? rnd(sum(it._lots, (l) => l.ageDays * l.qty) / it.oh) : 0;
    it.prov = rnd(sum(it.age.map((a, k) => a * P.prov[k])));
    it.git = sum(pos.filter((p) => p.sku === it.sku), (p) => p.qty);
    it.ip = it.oh + it.git; it.val = it.oh * it.cost;
    it.itr = rnd(it.cogs / it.avgval, 2);
    it.dio = it.itr > 0 ? rnd(365 / it.itr) : null;
    it.gmroi = rnd(it.gm / it.avgval, 2);
    it.gmp = rnd(100 * (it.price - it.cost) / it.price, 1);
    it.cover = it.fc > 0 ? rnd(it.oh / it.fc, 1) : null;
    const sc = Math.min(40, it.idle / 365 * 40) + Math.min(30, (it.cover !== null ? it.cover : 36) / 24 * 30)
      + (it.stage === 'Obsolete' ? 20 : it.stage === 'Decline' ? 12 : 0) + Math.min(10, it.oldest / 730 * 10);
    it.risk = rnd(Math.min(100, sc));
    it.sell30 = rnd(it.fc);
    it.daysLeft = dday > 0 ? rnd(it.oh / dday) : null;
    it.cls = `${it.abc}${it.xyz}-${it.ved}`;
    // FSN by selling frequency, with months out of stock removed
    it.avail = it.agem > 0 ? Math.max(1, Math.min(12, it.agem) - it.oos) : 12;
    it.msold = it.dem.slice(H12).filter((x) => x > 0).length;
    it.frate = rnd(Math.min(1, it.msold / it.avail), 2);
  }
  const cats = [...new Set(items.map((i) => i.cat))];
  const fsnCut = {};
  for (const c of cats) {
    const ms = items.filter((i) => i.cat === c && i.agem > 6).map((i) => i.msold), med = ms.length ? median(ms) : 12;
    fsnCut[c] = { med, f: med >= 9 ? 9 : 7, s: med >= 9 ? 4 : 3 };
  }
  for (const it of items) {
    const c = fsnCut[it.cat];
    it.fsn = it.agem > 0 && it.agem <= 6 ? 'New' : (it.agem === 0 || it.idle > 180 || it.msold * 12 < c.s * it.avail) ? 'N' : it.msold * 12 >= c.f * it.avail ? 'F' : 'S';
  }

  // ---- aggregates
  const agg = (list) => {
    const o = { n: list.length, val: sum(list, (i) => i.val), cogs: sum(list, (i) => i.cogs), gm: sum(list, (i) => i.gm), rev: sum(list, (i) => i.rev), avgval: sum(list, (i) => i.avgval) };
    o.itr = rnd(o.cogs / o.avgval, 2); o.dio = o.itr ? rnd(365 / o.itr) : null; o.gmroi = rnd(o.gm / o.avgval, 2); o.gmp = o.rev ? rnd(100 * o.gm / o.rev, 1) : 0;
    return o;
  };
  const cat = Object.fromEntries(cats.map((c) => [c, agg(items.filter((i) => i.cat === c))]));
  const bt = {};
  for (const cl of ['Smooth', 'Erratic', 'Intermittent', 'Lumpy']) {
    const rows = items.filter((i) => i.dclass === cl && i._bt).map((i) => i._bt);
    if (rows.length) { bt[cl] = { n: rows.length }; for (const k of ['ses', 'cro', 'sba']) bt[cl][k] = [rnd(mean(rows.map((r) => r[k][0])), 2), rnd(mean(rows.map((r) => r[k][1])), 2)]; }
  }
  for (const v of vendors) {
    const mine = items.filter((i) => i.vendor === v.id);
    v.skus = mine.length; v.ssval = sum(mine, (i) => i.ss * i.cost); v.ssltval = sum(mine, (i) => i.ss_lt * i.cost);
  }
  const a = agg(items);
  const tot = { val: a.val, cogs: a.cogs, gm: a.gm, rev: a.rev, avgval: a.avgval, git: sum(pos, (p) => p.val), prov: sum(items, (i) => i.prov),
    ss: sum(items, (i) => i.ss * i.cost), sslt: sum(items, (i) => i.ss_lt * i.cost), tc_cur: sum(items, (i) => i.tc_cur), tc_eoq: sum(items, (i) => i.tc_eoq),
    itr: a.itr, dio: a.dio, gmroi: a.gmroi };
  for (const it of items) { delete it._bt; delete it._lots; }
  return { today: dstr(today), todayIso: raw.today, months: raw.months, buckets: BUCKETS, params: P, items, vendors, pos, tot, bt, cat, fsnCut,
    schedules: raw.schedules || undefined };
}

module.exports = { compute, ses, croston, invNorm };
