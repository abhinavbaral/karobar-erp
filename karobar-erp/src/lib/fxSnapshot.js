// Nepal Rastra Bank rates for 21 Dec 2026, saved so the cockpit has figures when the server can't reach NRB
// (for example in the hosted demo). The live rates come from /api/forex.
export const FX_SNAPSHOT = {
  source: 'Nepal Rastra Bank', date: '2026-12-21', snapshot: true,
  rates: [
    { iso3: 'INR', name: 'Indian Rupee', unit: 100, buy: 160.00, sell: 160.15 },
    { iso3: 'USD', name: 'U.S. Dollar', unit: 1, buy: 147.40, sell: 148.00 },
    { iso3: 'EUR', name: 'European Euro', unit: 1, buy: 157.22, sell: 157.86 },
    { iso3: 'GBP', name: 'UK Pound Sterling', unit: 1, buy: 188.25, sell: 189.02 },
    { iso3: 'AUD', name: 'Australian Dollar', unit: 1, buy: 95.23, sell: 95.62 },
    { iso3: 'CAD', name: 'Canadian Dollar', unit: 1, buy: 102.19, sell: 102.61 },
    { iso3: 'SGD', name: 'Singapore Dollar', unit: 1, buy: 113.15, sell: 113.61 },
    { iso3: 'JPY', name: 'Japanese Yen', unit: 10, buy: 9.11, sell: 9.15 },
    { iso3: 'CHF', name: 'Swiss Franc', unit: 1, buy: 169.57, sell: 170.26 },
  ],
}
