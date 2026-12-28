import { bsShort } from './bs.js'
const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
const nf2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const rs = n => 'Rs ' + nf.format(Math.round(n || 0))
export const rs2 = n => 'Rs ' + nf2.format(n || 0)
export const num = n => nf.format(n || 0)
export const inr = n => '₹ ' + nf.format(Math.round(n || 0))
// lakh / crore short form, never millions
export const short = n => {
  const a = Math.abs(n || 0), s = n < 0 ? '-' : ''
  if (a >= 1e7) return s + 'Rs ' + (a / 1e7).toFixed(2) + ' Cr'
  if (a >= 1e5) return s + 'Rs ' + (a / 1e5).toFixed(2) + ' L'
  return s + 'Rs ' + nf.format(a)
}

export const pad = n => String(n).padStart(2, '0')
export const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
export const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(y, m - 1, d + n); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()) }
export const daysBetween = (a, b) => { const p = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }; return Math.round((p(b) - p(a)) / 864e5) }
// dates show in Bikram Sambat or AD; the company setting sets this (setDateMode) — BS by default
let DATE_MODE = 'BS'
export const setDateMode = m => { DATE_MODE = m === 'AD' ? 'AD' : 'BS' }
export const dateMode = () => DATE_MODE
export const fmtAD = iso => { if (!iso) return '—'; const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) }
export const fmtDate = iso => { if (!iso) return '—'; return DATE_MODE === 'BS' ? (bsShort(iso) || fmtAD(iso)) : fmtAD(iso) }
export const nowHM = () => { const d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()) }

export function rng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

export const sum = (arr, f) => arr.reduce((s, x) => s + (f ? f(x) : x), 0)
