// Foreign currencies for parties abroad. Books stay in NPR; these only show the same amount
// in the party's own currency, at a rate the company enters (Tally's "Rates of Exchange").

export const CURRENCIES = {
  INR: { name: 'Indian Rupee', symbol: '₹', locale: 'en-IN' },
  USD: { name: 'US Dollar', symbol: '$', locale: 'en-US' },
  EUR: { name: 'Euro', symbol: '€', locale: 'en-IE' },
  GBP: { name: 'Pound Sterling', symbol: '£', locale: 'en-GB' },
  CNY: { name: 'Chinese Yuan', symbol: '¥', locale: 'zh-CN' },
  JPY: { name: 'Japanese Yen', symbol: '¥', locale: 'ja-JP', decimals: 0 },
  KRW: { name: 'South Korean Won', symbol: '₩', locale: 'ko-KR', decimals: 0 },
  BDT: { name: 'Bangladeshi Taka', symbol: '৳', locale: 'en-IN' },
  BTN: { name: 'Bhutanese Ngultrum', symbol: 'Nu.', locale: 'en-IN' },
  LKR: { name: 'Sri Lankan Rupee', symbol: 'Rs', locale: 'en-IN' },
  PKR: { name: 'Pakistani Rupee', symbol: 'Rs', locale: 'en-IN' },
  AED: { name: 'UAE Dirham', symbol: 'AED', locale: 'en-US' },
  SAR: { name: 'Saudi Riyal', symbol: 'SAR', locale: 'en-US' },
  QAR: { name: 'Qatari Riyal', symbol: 'QAR', locale: 'en-US' },
  KWD: { name: 'Kuwaiti Dinar', symbol: 'KWD', locale: 'en-US', decimals: 3 },
  MYR: { name: 'Malaysian Ringgit', symbol: 'RM', locale: 'en-US' },
  SGD: { name: 'Singapore Dollar', symbol: 'S$', locale: 'en-US' },
  THB: { name: 'Thai Baht', symbol: '฿', locale: 'en-US' },
  HKD: { name: 'Hong Kong Dollar', symbol: 'HK$', locale: 'en-US' },
  AUD: { name: 'Australian Dollar', symbol: 'A$', locale: 'en-AU' },
  CAD: { name: 'Canadian Dollar', symbol: 'C$', locale: 'en-CA' },
  CHF: { name: 'Swiss Franc', symbol: 'CHF', locale: 'en-US' },
  RUB: { name: 'Russian Ruble', symbol: '₽', locale: 'en-US' },
};

const EURO = ['Austria', 'Belgium', 'Croatia', 'Cyprus', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Ireland', 'Italy',
  'Latvia', 'Lithuania', 'Luxembourg', 'Malta', 'Netherlands', 'Portugal', 'Slovakia', 'Slovenia', 'Spain', 'Andorra', 'Monaco',
  'San Marino', 'Vatican City', 'Montenegro'];

const BY_COUNTRY = {
  India: 'INR', 'United States': 'USD', 'United Kingdom': 'GBP', China: 'CNY', Japan: 'JPY', 'South Korea': 'KRW',
  Bangladesh: 'BDT', Bhutan: 'BTN', 'Sri Lanka': 'LKR', Pakistan: 'PKR', 'United Arab Emirates': 'AED', 'Saudi Arabia': 'SAR',
  Qatar: 'QAR', Kuwait: 'KWD', Malaysia: 'MYR', Singapore: 'SGD', Thailand: 'THB', 'Hong Kong': 'HKD', Australia: 'AUD',
  Canada: 'CAD', Switzerland: 'CHF', Russia: 'RUB', Liechtenstein: 'CHF',
  ...Object.fromEntries(EURO.map((c) => [c, 'EUR'])),
};

/** A country's currency code, or null for Nepal and for countries without one listed here */
export function currencyOfCountry(country) {
  if (!country || country === 'Nepal') return null;
  return BY_COUNTRY[country] || null;
}

/** NRB keeps the Indian rupee fixed at 1.60; it is filled in so INR works from the start */
export const PRESET_RATES = { INR: 1.6 };

/** "₹ 12,345.67" in the currency's own way of grouping digits */
export function formatForeign(units, code) {
  const c = CURRENCIES[code];
  const d = c?.decimals ?? 2;
  const n = new Intl.NumberFormat(c?.locale || 'en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Math.abs(units));
  return `${c?.symbol || code} ${n}`;
}

/** rates are kept as NPR per 1 unit × 10,000 (four decimals, as banks quote them) */
export const RATE_SCALE = 10000;
export const rateText = (r) => (r / RATE_SCALE).toFixed(4).replace(/(\.\d\d)00$/, '$1');
