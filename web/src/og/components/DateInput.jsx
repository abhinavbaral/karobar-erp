import { useEffect, useRef, useState } from 'react'
import { dateMode, fmtAD } from '@shared/lib/format.js'
import { toBS, fromBS, bsISO, bsLong, BS_MONTHS } from '@shared/lib/bs.js'

// Date box with a BS | AD switch. It starts in the company's setting (Settings → Dates shown in);
// the switch beside the box, or in the calendar's header, flips that box between Bikram Sambat and English dates.
// Either kind can be typed: a year of 2070 or more is read as BS, 2060 or less as AD. The other calendar's date
// shows under the box. The value is always an AD 'YYYY-MM-DD' (that is what the database stores).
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

const AD_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const adDays = (y, m) => new Date(y, m, 0).getDate()
// '2026-12-27' (or / .) → AD ISO; '' if not a real date
export function parseAD(text) {
  const m = String(text).trim().match(/^(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})$/)
  if (!m) return ''
  const [y, mo, d] = m.slice(1).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > adDays(y, mo)) return ''
  return `${y}-${pad(mo)}-${pad(d)}`
}
// typed text in either calendar → AD; the year decides which one it is, the box's calendar decides in between
export function parseAny(text, cal) {
  const y = +(String(text).trim().match(/^(\d{4})/) || [])[1]
  const as = y >= 2070 ? 'BS' : y && y <= 2060 ? 'AD' : cal
  return as === 'BS' ? parseBS(text) : parseAD(text)
}
const show = (ad, cal) => !ad ? '' : cal === 'BS' ? bsISO(ad) : ad

export function DateInput({ value, onChange, disabled, min, max, ...rest }) {
  return <DatePicker value={value} onChange={onChange} disabled={disabled} min={min} max={max} label={rest['aria-label']} />
}

function DatePicker({ value, onChange, disabled, min, max, label }) {
  const [cal, setCal] = useState(() => dateMode() === 'BS' ? 'BS' : 'AD')
  const [text, setText] = useState(show(value, cal)), [bad, setBad] = useState(false), [open, setOpen] = useState(false)
  const viewOf = (ad, c) => { if (c === 'BS') { const b = toBS(ad || todayAD()); return { y: b?.y || 2083, m: b?.m || 1 } } const d = (ad || todayAD()).split('-').map(Number); return { y: d[0], m: d[1] } }
  const [view, setView] = useState(() => viewOf(value, cal))
  const box = useRef(null)
  useEffect(() => { setText(show(value, cal)); setBad(false); setView(viewOf(value, cal)) }, [value, cal]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) return; const off = e => { if (box.current && !box.current.contains(e.target)) setOpen(false) }; document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off) }, [open])
  const ok = ad => (!min || ad >= min) && (!max || ad <= max)
  const emit = ad => { onChange?.({ target: { value: ad } }) }
  const commitText = t => { if (t.trim() === '') { setBad(false); return emit('') } const ad = parseAny(t, cal); if (ad && ok(ad)) { setBad(false); emit(ad); setText(show(ad, cal)) } else setBad(true) }
  const flip = () => { const c = cal === 'BS' ? 'AD' : 'BS'; const typed = text.trim() && parseAny(text, cal); setCal(c); if (typed && typed !== value && ok(typed)) emit(typed) }
  const bs = cal === 'BS'
  const dayAD = d => bs ? fromBS(view.y, view.m, d) : `${view.y}-${pad(view.m)}-${pad(d)}`
  const pick = d => { const ad = dayAD(d); if (!ad || !ok(ad)) return; emit(ad); setOpen(false) }
  const move = n => setView(v => { let m = v.m + n, y = v.y; if (m < 1) { m = 12; y-- } if (m > 12) { m = 1; y++ } return { y, m } })
  const first = new Date(dayAD(1) || todayAD()).getDay(), n = bs ? daysIn(view.y, view.m) : adDays(view.y, view.m)
  const selAD = value || '', nowAD = todayAD()
  const other = ad => { if (!ad) return ''; if (bs) return +ad.slice(8); const b = toBS(ad); return b ? b.d : '' }
  const nowY = bs ? (toBS(nowAD)?.y || 2083) : +nowAD.slice(0, 4)
  const seg = <span className="calswitch" role="group" aria-label="Calendar">{['BS', 'AD'].map(c => <button key={c} type="button" disabled={disabled} className={cal === c ? 'on' : ''} aria-pressed={cal === c} onClick={() => cal !== c && flip()}>{c}</button>)}</span>
  return <span className="bsdate" ref={box}>
    <span className="bsdate-row">
      <input type="text" inputMode="numeric" placeholder={`YYYY-MM-DD (${cal})`} value={text} disabled={disabled} aria-label={(label || 'Date') + ` (${cal})`} aria-invalid={bad || undefined}
        onChange={e => { setText(e.target.value); setBad(false) }} onBlur={e => commitText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitText(e.currentTarget.value) } if (e.key === 'Escape') setOpen(false) }} />
      <button type="button" className="bsdate-btn" disabled={disabled} aria-label="Open calendar" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </button>
    </span>
    <small className={bad ? 'bad' : 'muted'}>{bad ? `Not a valid ${cal} date` + (min || max ? ' in the allowed range' : '') : value ? (bs ? fmtAD(value) + ' ' + value.slice(0, 4) + ' AD' : bsLong(value) + ' BS') : ''}
      {!bad && !disabled && <button type="button" className="calflip" onClick={flip} title={`Type and pick in ${bs ? 'AD' : 'BS'} instead`}>{bs ? 'use AD' : 'use BS'}</button>}</small>
    {open && <div className="bscal" role="dialog" aria-label={bs ? 'Bikram Sambat calendar' : 'English calendar'}>
      <div className="bscal-head">
        <button type="button" onClick={() => move(-1)} aria-label="Previous month">‹</button>
        <select value={view.m} onChange={e => setView({ ...view, m: +e.target.value })} aria-label="Month">{(bs ? BS_MONTHS : AD_MONTHS).map((x, i) => <option key={x} value={i + 1}>{x}</option>)}</select>
        <select value={view.y} onChange={e => setView({ ...view, y: +e.target.value })} aria-label="Year">{Array.from({ length: 21 }, (_, i) => nowY - 15 + i).map(y => <option key={y}>{y}</option>)}</select>
        <button type="button" onClick={() => move(1)} aria-label="Next month">›</button>
      </div>
      <div className="bscal-switch">{seg}<small className="muted">{bs ? 'Small numbers: English (AD) day' : 'Small numbers: Nepali (BS) day'}</small></div>
      <div className="bscal-grid">
        {WEEK.map(w => <b key={w} className={w === 'Sat' ? 'sat' : ''}>{w}</b>)}
        {Array.from({ length: first }, (_, i) => <span key={'e' + i} />)}
        {Array.from({ length: n }, (_, i) => { const d = i + 1, ad = dayAD(d), isSel = ad && ad === selAD, isNow = ad === nowAD
          return <button key={d} type="button" disabled={!ad || !ok(ad)} className={(isSel ? 'on ' : '') + (isNow ? 'today ' : '') + ((first + i) % 7 === 6 ? 'sat' : '')} aria-label={`${d} ${(bs ? BS_MONTHS : AD_MONTHS)[view.m - 1]} ${view.y}`} aria-pressed={!!isSel} onClick={() => pick(d)}>{d}<small>{other(ad)}</small></button> })}
      </div>
      <div className="bscal-foot"><button type="button" className="linkbtn" onClick={() => { const t = todayAD(); if (ok(t)) { emit(t); setOpen(false) } }}>Today</button>{value && <button type="button" className="linkbtn" onClick={() => { emit(''); setOpen(false) }}>Clear</button>}</div>
    </div>}
  </span>
}
