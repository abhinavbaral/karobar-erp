import { useEffect, useRef, useState } from 'react'

// type="button" unless a caller asks for submit, so buttons inside forms never submit by accident
export const Btn = ({ kind = 'ghost', className = '', type = 'button', ...p }) => <button type={type} className={`btn ${kind} ${className}`} {...p} />

const TONE = {
  'Pending Supervisor': 'warn', 'Pending Owner': 'alert', 'To Pick': 'info', 'To Bill': 'info', Invoiced: 'ok', Rejected: 'mute',
  Open: 'info', Converted: 'mute', Received: 'ok', Cleared: 'ok', 'At customs': 'warn', Dispatched: 'info', 'LC opened': 'info', Proforma: 'mute', 'PO sent': 'mute',
  Opened: 'info', Applied: 'warn', 'Docs received': 'warn', Retired: 'ok', 'Not applied': 'mute', Low: 'alert', OK: 'ok',
}
export const Badge = ({ children, tone }) => <span className={`badge ${tone || TONE[children] || 'mute'}`}>{children}</span>

export const Stat = ({ label, value, sub, tone, onClick }) => (
  <div className={`stat ${tone || ''} ${onClick ? 'click' : ''}`} onClick={onClick}>
    <span className="lab">{label}</span><b>{value}</b>{sub && <small>{sub}</small>}
  </div>
)

export const Card = ({ title, action, children, className = '' }) => (
  <section className={`card ${className}`}>
    {(title || action) && <header><h3>{title}</h3>{action}</header>}
    {children}
  </section>
)

export function Tabs({ tabs, value, onChange }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, label, n]) =>
    <button type="button" key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{label}{n != null && <i>{n}</i>}</button>)}</div>
}

export function Drawer({ title, sub, onClose, children, foot, wide }) {
  const ref = useRef()
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose(); addEventListener('keydown', k)
    ref.current?.focus(); return () => removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="veil" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <aside className={`drawer ${wide ? 'wide' : ''}`} ref={ref} tabIndex={-1} role="dialog" aria-label={title}>
        <header><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><button type="button" className="x" onClick={onClose} aria-label="Close">×</button></header>
        <div className="body">{children}</div>
        {foot && <footer>{foot}</footer>}
      </aside>
    </div>
  )
}

export const Field = ({ label, children, hint }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>

export function Search({ value, onChange, placeholder = 'Search…' }) {
  return <input className="search" type="search" value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
}

// horizontal bars: rows [{label, value, sub}]
export function Bars({ rows, fmt = v => v, accent }) {
  const max = Math.max(1, ...rows.map(r => r.value))
  return <div className="bars">{rows.map(r =>
    <div className="bar" key={r.label}>
      <span className="bl">{r.label}</span>
      <span className="track"><span className={accent ? 'fill acc' : 'fill'} style={{ width: (r.value / max * 100) + '%' }} /></span>
      <span className="bv">{fmt(r.value)}{r.sub && <small> {r.sub}</small>}</span>
    </div>)}</div>
}

// column chart sized to its container
export function Columns({ data, fmt = v => v, height = 180 }) {
  const ref = useRef(); const [w, setW] = useState(600); const [hover, setHover] = useState(null)
  useEffect(() => { const ro = new ResizeObserver(([e]) => setW(e.contentRect.width)); ro.observe(ref.current); return () => ro.disconnect() }, [])
  const max = Math.max(1, ...data.map(d => d.value)), bw = w / data.length, H = height - 22
  return (
    <div className="cols" ref={ref}>
      <svg width={w} height={height} role="img" aria-label="Daily sales chart">
        {[0.25, 0.5, 0.75, 1].map(f => <line key={f} x1="0" x2={w} y1={H - H * f} y2={H - H * f} className="grid" />)}
        {data.map((d, i) => {
          const h = d.value / max * (H - 6)
          return <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect x={i * bw} y="0" width={bw} height={H} fill="transparent" />
            <rect x={i * bw + bw * 0.18} y={H - h} width={Math.max(1, bw * 0.64)} height={h} rx="2" className={d.mark ? 'col mark' : hover === i ? 'col hov' : 'col'} />
            {d.tick && <text x={i * bw + bw / 2} y={height - 6} textAnchor="middle" className="tick">{d.tick}</text>}
          </g>
        })}
      </svg>
      {hover != null && <div className="tip" style={{ left: Math.min(w - 140, Math.max(0, hover * bw - 50)) }}><b>{fmt(data[hover].value)}</b> {data[hover].label}</div>}
    </div>
  )
}

export const Empty = ({ children }) => <p className="empty">{children}</p>

// pipeline of steps with the current one highlighted
export function Steps({ steps, current, compact }) {
  const at = steps.indexOf(current)
  return <ol className={`steps ${compact ? 'compact' : ''}`}>{steps.map((s, i) =>
    <li key={s} className={i < at ? 'done' : i === at ? 'now' : ''}><span>{s}</span></li>)}</ol>
}

// "Affects" strip: what a document does (or doesn't do) to stock, the party and the books
export const Affects = ({ rows }) => <div className="affects" aria-label="Affects"><span className="lbl">Affects</span>
  {rows.map(([what, effect, tone]) => <span key={what} className={'aff ' + (tone || 'none')}><b>{what}</b> {effect}</span>)}</div>
