// Money helpers. All amounts inside the app are integer paisa.

const fmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** paisa -> '1,23,456.00' (absolute value) */
export function money(paisa) {
  return fmt.format(Math.abs(paisa || 0) / 100);
}

/** paisa -> '1,23,456.00 Dr' / 'Cr', or '' for zero */
export function drcr(paisa) {
  if (!paisa) return '';
  return `${money(paisa)} ${paisa > 0 ? 'Dr' : 'Cr'}`;
}

/** user text -> paisa. Accepts '1,234.5', '1234', '=100*3' (simple maths). null when invalid. */
export function toPaisa(text) {
  let t = String(text ?? '').replace(/,/g, '').trim();
  if (!t) return 0;
  if (t.startsWith('=')) t = t.slice(1);
  const v = calc(t);
  if (v === null || !Number.isFinite(v)) return null;
  return Math.round(v * 100);
}

/** Tiny calculator for + - * / and brackets. No eval. */
function calc(src) {
  const tokens = src.match(/\d+(?:\.\d*)?|\.\d+|[-+*/()]|\S/g) || [];
  let i = 0;
  const peek = () => tokens[i];
  const num = () => {
    const t = tokens[i++];
    if (t === '(') { const v = expr(); if (tokens[i++] !== ')') throw 0; return v; }
    if (t === '-') return -num();
    if (t === '+') return num();
    if (!/^[\d.]/.test(t || '')) throw 0;
    return parseFloat(t);
  };
  const term = () => {
    let v = num();
    while (peek() === '*' || peek() === '/') v = tokens[i++] === '*' ? v * num() : v / num();
    return v;
  };
  const expr = () => {
    let v = term();
    while (peek() === '+' || peek() === '-') v = tokens[i++] === '+' ? v + term() : v - term();
    return v;
  };
  try {
    const v = expr();
    return i === tokens.length ? v : null;
  } catch {
    return null;
  }
}

/** paisa -> '1234.50' for editing in an input */
export function paisaToInput(paisa) {
  if (!paisa) return '';
  const v = Math.abs(paisa) / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

/** VAT on a taxable amount, rounded to the paisa */
export function vatOn(taxablePaisa, rate) {
  return Math.round((taxablePaisa * rate) / 100);
}

// ---------- amount in words, Nepali scale ----------
// 1 lakh = 1,00,000 · 1 crore = 100 lakh · 1 arab = 100 crore · 1 kharab = 100 arab · then neel, padma, shankha
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
export const NEPALI_SCALE = [
  ['Shankha', 10n ** 17n], ['Padma', 10n ** 15n], ['Neel', 10n ** 13n], ['Kharab', 10n ** 11n],
  ['Arab', 10n ** 9n], ['Crore', 10n ** 7n], ['Lakh', 10n ** 5n], ['Thousand', 10n ** 3n],
];

function under100(n) {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
}
function under1000(n) {
  const h = Math.floor(n / 100), r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? under100(r) : ''].filter(Boolean).join(' ');
}

/** Whole number -> 'One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight' */
export function numberInWords(value) {
  let n = BigInt(value);
  if (n === 0n) return 'Zero';
  if (n < 0n) return `Minus ${numberInWords(-n)}`;
  const parts = [];
  for (const [name, size] of NEPALI_SCALE) {
    if (n >= size) {
      const q = n / size;
      // above shankha the count itself can pass 99, so it is spelled with the same scale
      parts.push(`${q < 1000n ? under1000(Number(q)) : numberInWords(q)} ${name}`);
      n %= size;
    }
  }
  if (n > 0n) parts.push(under1000(Number(n)));
  return parts.join(' ');
}

/** paisa -> 'Rupees One Lakh Twenty-Three Thousand Four Hundred Fifty-Six and Seventy-Eight Paisa Only' */
export function amountInWords(paisa) {
  const p = BigInt(Math.round(Math.abs(Number(paisa || 0))));
  const rupees = p / 100n, ps = Number(p % 100n);
  const r = rupees > 0n ? `Rupees ${numberInWords(rupees)}` : '';
  const pa = ps ? `${under100(ps)} Paisa` : '';
  if (!r && !pa) return 'Rupees Zero Only';
  return `${[r, pa].filter(Boolean).join(' and ')} Only`;
}

export const CURRENCY = {
  formalName: 'Nepalese Rupee', code: 'NPR', decimals: 2, fraction: 'paisa',
  symbols: ['Rs.', 'NRs', 'रु'],
};

/** paisa -> 'Rs. 1,23,456.00' using the company's symbol */
export function withSymbol(paisa, symbol = 'Rs.') {
  return `${paisa < 0 ? '−' : ''}${symbol} ${money(paisa)}`;
}
