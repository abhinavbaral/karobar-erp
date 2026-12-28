// Bikram Sambat helpers. Dates are stored as AD ISO (yyyy-mm-dd) and shown in BS.
// Nepal's fiscal year runs Shrawan 1 to Ashadh end.
import NepaliDate from 'nepali-date-converter';

export const BS_MONTHS = [
  'Baisakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
];

const pad = (n) => String(n).padStart(2, '0');

export function isoFromJs(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function jsFromIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function todayIso() {
  return isoFromJs(new Date());
}

/** AD ISO -> { y, m (1-12), d } in BS */
export function bsParts(iso) {
  const n = new NepaliDate(jsFromIso(iso));
  return { y: n.getYear(), m: n.getMonth() + 1, d: n.getDate() };
}

/** AD ISO -> 'YYYY-MM-DD' (BS) */
export function toBS(iso) {
  if (!iso) return '';
  const { y, m, d } = bsParts(iso);
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** AD ISO -> '4 Poush 2083' */
export function toBSLong(iso) {
  if (!iso) return '';
  const { y, m, d } = bsParts(iso);
  return `${d} ${BS_MONTHS[m - 1]} ${y}`;
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** AD ISO -> 'Saturday' (short: 'Sat') */
export function weekday(iso, short = false) {
  const w = WEEKDAYS[jsFromIso(iso).getDay()];
  return short ? w.slice(0, 3) : w;
}

/** AD ISO -> 'Saturday, 4 Poush 2083' */
export function toBSDay(iso, short = false) {
  return iso ? `${weekday(iso, short)}, ${toBSLong(iso)}` : '';
}

/** BS y,m(1-12),d -> AD ISO, or null if that day does not exist */
export function fromBSParts(y, m, d) {
  try {
    const n = new NepaliDate(y, m - 1, d);
    // round-trip check: the library rolls invalid days over instead of failing
    if (n.getYear() !== y || n.getMonth() !== m - 1 || n.getDate() !== d) return null;
    return isoFromJs(n.toJsDate());
  } catch {
    return null;
  }
}

/**
 * Lenient BS input like Tally's date field.
 *   '2083-09-04', '2083/9/4', '2083.9.4' -> full date
 *   '9-4' or '9/4'                     -> month-day in the year of `base`
 *   '4'                                -> day in the month of `base`
 * Returns AD ISO or null.
 */
export function parseBS(text, baseIso = todayIso()) {
  const t = String(text || '').trim();
  if (!t) return null;
  const parts = t.split(/[-/. ]+/).map((p) => parseInt(p, 10));
  if (parts.some((p) => Number.isNaN(p))) return null;
  const base = bsParts(baseIso);
  let y = base.y, m = base.m, d;
  if (parts.length === 3) [y, m, d] = parts;
  else if (parts.length === 2) [m, d] = parts;
  else if (parts.length === 1) [d] = parts;
  else return null;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 32) return null;
  return fromBSParts(y, m, d);
}

/** Fiscal year label for an AD date, e.g. '2083/84' */
export function fyOf(iso) {
  const { y, m } = bsParts(iso);
  const start = m >= 4 ? y : y - 1;
  return `${start}/${String((start + 1) % 100).padStart(2, '0')}`;
}

/** '2083/84' -> { from, to } as AD ISO */
export function fyRange(fy) {
  const start = parseInt(fy.split('/')[0], 10);
  const from = fromBSParts(start, 4, 1);
  const nextFrom = fromBSParts(start + 1, 4, 1);
  const to = isoFromJs(new Date(jsFromIso(nextFrom).getTime() - 86400000));
  return { from, to };
}

/** First and last AD date of the BS month containing iso */
export function bsMonthRange(iso) {
  const { y, m } = bsParts(iso);
  const from = fromBSParts(y, m, 1);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const to = isoFromJs(new Date(jsFromIso(fromBSParts(ny, nm, 1)).getTime() - 86400000));
  return { from, to };
}

export function addDays(iso, n) {
  return isoFromJs(new Date(jsFromIso(iso).getTime() + n * 86400000));
}
