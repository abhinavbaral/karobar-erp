import { useEffect, useState } from 'react'
import { THEMES, getTheme, setTheme, shownTheme } from '../lib/theme.js'

// Light / Dark / Match device — the sidebar shows a compact version, Settings the full one
export function Appearance({ compact }) {
  const [t, setT] = useState(getTheme)
  useEffect(() => { const on = () => setT(getTheme()); window.addEventListener('karobar-theme', on); return () => window.removeEventListener('karobar-theme', on) }, [])
  const pick = v => { setTheme(v); setT(v) }
  return <div className={compact ? 'appear' : 'appear-set'} role="group" aria-label="Appearance">
    {THEMES.map(([k, l]) => compact
      ? <button key={k} type="button" className={t === k ? 'on' : ''} aria-pressed={t === k} onClick={() => pick(k)}>{k === 'light' ? '☀ Light' : k === 'dark' ? '☾ Dark' : 'Auto'}</button>
      : <button key={k} type="button" className={'btn' + (t === k ? ' primary' : '')} aria-pressed={t === k} onClick={() => pick(k)}>{l}</button>)}
  </div>
}

// top-right symbol: one press switches between light and dark
export function ThemeToggle() {
  const [, bump] = useState(0)
  useEffect(() => { const on = () => bump(n => n + 1); window.addEventListener('karobar-theme', on); const mq = window.matchMedia?.('(prefers-color-scheme: dark)'); mq?.addEventListener?.('change', on)
    return () => { window.removeEventListener('karobar-theme', on); mq?.removeEventListener?.('change', on) } }, [])
  const dark = shownTheme() === 'dark'
  return <button type="button" className="themebtn" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
    {dark ? <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" /><g stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></g></svg>
      : <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>}
  </button>
}
