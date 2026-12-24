import { useEffect, useRef, useState } from 'react'
import { dateMode, fmtAD } from '../lib/format.js'
import { toBS, fromBS, bsISO, BS_MONTHS } from '../lib/bs.js'

// Date box that follows the company's BS / AD setting. The value is always an AD 'YYYY-MM-DD'
// (that is what the database stores); in BS mode the person types or picks a Bikram Sambat date.
// onChange gets { target: { value } } so it drops in where <input type="date"> was.
const pad = n => String(n).padStart(2, '0')
const todayAD = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const daysIn = (y, m) => { const a = fromBS(y, m, 1), b = m === 12 ? fromBS(y + 1, 1, 1) : fromBS(y, m + 1, 1); return a && b ? Math.round((new Date(b) - new Date(a)) / 86400000) : 30 }
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// '2083-09-09', '2083/9/9' or '2083.09.09' → AD; '' if not a real BS date
export function parseBS(text) {
  const m = String(text).trim().match(/^(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})$/)
  if (!m) return ''
  const [y, mo, d] = m.slice(1).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return ''
  return fromBS(y, mo, d)
}

export function DateInput({ value, onChange, disabled, min, max, ...rest }) {
  const label = rest['aria-label']
  if (dateMode() !== 'BS') return <input type="date" value={value || ''} onChange={onChange} disabled={disabled} min={min} max={max} {...rest} />
  return <BSPicker value={value} onChange={onChange} disabled={disabled} min={min} max={max} label={label} />
}

function BSPicker({ value, onChange, disabled, min, max, label }) {
  const [text, setText] = useState(value ? bsISO(value) : ''), [bad, setBad] = useState(false), [open, setOpen] = useState(false)
  const start = toBS(value || todayAD())
  const [view, setView] = useState({ y: start?.y || 2083, m: start?.m || 1 })
  const box = useRef(null)
  useEffect(() => { setText(value ? bsISO(value) : ''); setBad(false); const b = toBS(value || todayAD()); if (b) setView({ y: b.y, m: b.m }) }, [value])
  useEffect(() => { if (!open) return; const off = e => { if (box.current && !box.current.contains(e.target)) setOpen(false) }; document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off) }, [open])
  const ok = ad => (!min || ad >= min) && (!max || ad <= max)
  const emit = ad => { onChange?.({ target: { value: ad } }) }
  const commitText = t => { if (t.trim() === '') { setBad(false); return emit('') } const ad = parseBS(t); if (ad && ok(ad)) { setBad(false); emit(ad) } else setBad(true) }
  const pick = d => { const ad = fromBS(view.y, view.m, d); if (!ok(ad)) return; emit(ad); setOpen(false) }
  const move = n => setView(v => { let m = v.m + n, y = v.y; if (m < 1) { m = 12; y-- } if (m > 12) { m = 1; y++ } return { y, m } })
  const first = new Date(fromBS(view.y, view.m, 1) || todayAD()).getDay(), n = daysIn(view.y, view.m)
  const sel = toBS(value), now = toBS(todayAD())
  return <span className="bsdate" ref={box}>
    <span className="bsdate-row">
      <input type="text" inputMode="numeric" placeholder="YYYY-MM-DD (BS)" value={text} disabled={disabled} aria-label={label ? label + ' (BS)' : 'Date (BS)'} aria-invalid={bad || undefined}
        onChange={e => { setText(e.target.value); setBad(false) }} onBlur={e => commitText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitText(e.currentTarget.value) } if (e.key === 'Escape') setOpen(false) }} />
      <button type="button" className="bsdate-btn" disabled={disabled} aria-label="Open calendar" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </button>
    </span>
    <small className={bad ? 'bad' : 'muted'}>{bad ? 'Not a valid BS date' + (min || max ? ' in the allowed range' : '') : value ? fmtAD(value) + ' ' + value.slice(0, 4) + ' AD' : ''}</small>
    {open && <div className="bscal" role="dialog" aria-label="Bikram Sambat calendar">
      <div className="bscal-head">
        <button type="button" onClick={() => move(-1)} aria-label="Previous month">‹</button>
        <select value={view.m} onChange={e => setView({ ...view, m: +e.target.value })} aria-label="Month">{BS_MONTHS.map((x, i) => <option key={x} value={i + 1}>{x}</option>)}</select>
        <select value={view.y} onChange={e => setView({ ...view, y: +e.target.value })} aria-label="Year">{Array.from({ length: 21 }, (_, i) => (now?.y || 2083) - 15 + i).map(y => <option key={y}>{y}</option>)}</select>
        <button type="button" onClick={() => move(1)} aria-label="Next month">›</button>
      </div>
      <div className="bscal-grid">
        {WEEK.map(w => <b key={w} className={w === 'Sat' ? 'sat' : ''}>{w}</b>)}
        {Array.from({ length: first }, (_, i) => <span key={'e' + i} />)}
        {Array.from({ length: n }, (_, i) => { const d = i + 1, ad = fromBS(view.y, view.m, d), isSel = sel && sel.y === view.y && sel.m === view.m && sel.d === d, isNow = now && now.y === view.y && now.m === view.m && now.d === d
          return <button key={d} type="button" disabled={!ok(ad)} className={(isSel ? 'on ' : '') + (isNow ? 'today ' : '') + ((first + i) % 7 === 6 ? 'sat' : '')} aria-label={`${d} ${BS_MONTHS[view.m - 1]} ${view.y}`} aria-pressed={isSel} onClick={() => pick(d)}>{d}<small>{ad ? +ad.slice(8) : ''}</small></button> })}
      </div>
      <div className="bscal-foot"><button type="button" className="linkbtn" onClick={() => { const t = todayAD(); if (ok(t)) { emit(t); setOpen(false) } }}>Today</button>{value && <button type="button" className="linkbtn" onClick={() => { emit(''); setOpen(false) }}>Clear</button>}</div>
    </div>}
  </span>
}
