// Bikram Sambat dates and the Nepali fiscal year (1 Shrawan to the last day of Asar).
// Month lengths come from the published BS calendar via nepali-date-converter (MIT).
import NepaliDate from 'nepali-date-converter'

export const BS_MONTHS_NE = ['बैशाख', 'जेठ', 'असार', 'साउन', 'भदौ', 'असोज', 'कात्तिक', 'मंसिर', 'पुस', 'माघ', 'फागुन', 'चैत']
const NE_DIGITS = '०१२३४५६७८९'
export const neDigits = x => String(x).replace(/[0-9]/g, d => NE_DIGITS[d])
export const BS_MONTHS = ['Baisakh', 'Jestha', 'Asar', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra']
const asDate = iso => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d) }
const iso = dt => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`

// AD 'YYYY-MM-DD' → { y, m (1-12), d } in BS; null outside the calendar's range
export function toBS(ad) {
  if (!ad) return null
  try { const n = new NepaliDate(asDate(ad)); return { y: n.getYear(), m: n.getMonth() + 1, d: n.getDate() } } catch { return null }
}
// BS year, month (1-12), day → AD 'YYYY-MM-DD'
export function fromBS(y, m, d) { try { return iso(new NepaliDate(y, m - 1, d).toJsDate()) } catch { return '' } }
export const bsISO = ad => { const b = toBS(ad); return b ? `${b.y}-${String(b.m).padStart(2, '0')}-${String(b.d).padStart(2, '0')}` : '' }
export const bsLong = ad => { const b = toBS(ad); return b ? `${b.d} ${BS_MONTHS[b.m - 1]} ${b.y}` : '' }
export const bsLongNe = ad => { const b = toBS(ad); return b ? `${neDigits(b.y)} ${BS_MONTHS_NE[b.m - 1]} ${neDigits(b.d)}` : '' }
export const bsShort = ad => { const b = toBS(ad); return b ? `${String(b.d).padStart(2, '0')} ${BS_MONTHS[b.m - 1].slice(0, 3)}` : '' }
export const bsMonthKey = ad => { const b = toBS(ad); return b ? `${b.y}-${String(b.m).padStart(2, '0')}` : '' }
export const bsMonthLabel = key => { const [y, m] = key.split('-').map(Number); return `${BS_MONTHS[m - 1]} ${y}` }

// fiscal year that contains an AD date: starts 1 Shrawan (BS month 4)
export function fiscalYear(ad) {
  const b = toBS(ad); if (!b) return null
  const y = b.m >= 4 ? b.y : b.y - 1
  return { label: `${y}/${String((y + 1) % 100).padStart(2, '0')}`, from: fromBS(y, 4, 1), to: iso(new Date(asDate(fromBS(y + 1, 4, 1)).getTime() - 86400000)) }
}
// the current fiscal year's first day (AD), used for opening balances and "this year" ranges
export const fyStart = () => fiscalYear(iso(new Date()))?.from || '2026-07-17'
