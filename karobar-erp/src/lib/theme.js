// Appearance: light, dark, or match the device. Kept per browser.
const KEY = 'karobar-theme'
export const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match device']]
export function getTheme() { try { return localStorage.getItem(KEY) || 'system' } catch { return 'system' } }
export function applyTheme(t) {
  const root = document.documentElement
  // set inline with top priority so a host page's own colour-scheme can't override the choice
  if (t === 'light' || t === 'dark') { root.dataset.theme = t; root.style.setProperty('color-scheme', t, 'important') }
  else { delete root.dataset.theme; root.style.removeProperty('color-scheme') }
}
export function setTheme(t) { try { localStorage.setItem(KEY, t) } catch { /* private mode: still applies for this visit */ } applyTheme(t); window.dispatchEvent(new Event('karobar-theme')) }
// what is showing now (Match device resolves to the device's setting)
export const shownTheme = () => { const t = getTheme(); return t === 'system' ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t }
