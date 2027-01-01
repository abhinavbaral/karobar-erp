// Dependency-free SVG charts sized to their container. data = { labels: [...], series: [{ name, values: [...] }] }
import { useEffect, useRef, useState } from 'react'

export const PALETTE = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)']

function useWidth() {
  const ref = useRef(), [w, setW] = useState(640)
  useEffect(() => { const ro = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width))); ro.observe(ref.current); return () => ro.disconnect() }, [])
  return [ref, w]
}
function scale(vals) {
  const mn = Math.min(0, ...vals), mx = Math.max(0, ...vals), raw = (mx - mn) / 4 || 1, p = 10 ** Math.floor(Math.log10(raw)), n = raw / p
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p, lo = Math.floor(mn / step) * step, hi = Math.ceil(mx / step) * step || step
  return { lo, hi, ticks: Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step) }
}
const niceMax = v => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p }
const clip = (s, n) => { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s }

function Legend({ series }) {
  if (series.length < 2) return null
  return <div className="clegend">{series.map((s, i) => <span key={s.name}><i style={{ background: PALETTE[i % 8] }} />{s.name}</span>)}</div>
}
function Tip({ x, y, w, children }) {
  return <div className="ctip" style={{ left: Math.min(Math.max(0, x - 70), w - 180), top: Math.max(0, y - 10) }}>{children}</div>
}

// vertical bars (grouped when several series)
export function BarChart({ data, fmt, short }) {
  const [ref, w] = useWidth(), [hov, setHov] = useState(null)
  const H = 280, L = 64, B = 54, T = 12, ih = H - B - T, iw = w - L - 8
  const { lo, hi: max, ticks } = scale(data.series.flatMap(s => s.values))
  const y = v => T + ih - (v - lo) / (max - lo) * ih, n = data.labels.length, gw = iw / n, k = data.series.length, bw = Math.min(42, gw * 0.75 / k)
  return <div className="chart" ref={ref}>
    <svg width={w} height={H} role="img" aria-label="Bar chart">
      {ticks.map(v => { return <g key={v}><line x1={L} x2={w - 8} y1={y(v)} y2={y(v)} className="cgrid" /><text x={L - 8} y={y(v) + 4} className="cax" textAnchor="end">{short(v)}</text></g> })}
      {lo < 0 && <line x1={L} x2={w - 8} y1={y(0)} y2={y(0)} className="czero" />}
      {data.labels.map((lab, i) => <g key={i} onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)}>
        <rect x={L + i * gw} y={T} width={gw} height={ih} fill={hov === i ? 'var(--hov)' : 'transparent'} />
        {data.series.map((s, j) => { const v = s.values[i] || 0, x = L + i * gw + (gw - bw * k) / 2 + j * bw; return <rect key={j} x={x} y={Math.min(y(v), y(0))} width={Math.max(1, bw - 2)} height={Math.abs(y(v) - y(0))} rx="2" fill={PALETTE[j % 8]} /> })}
        <text x={L + i * gw + gw / 2} y={H - B + 16} className="cax" textAnchor={n > 8 ? 'end' : 'middle'} transform={n > 8 ? `rotate(-35 ${L + i * gw + gw / 2} ${H - B + 16})` : undefined}>{clip(lab, n > 8 ? 14 : 18)}</text>
      </g>)}
    </svg>
    {hov != null && <Tip x={L + hov * gw + gw / 2} y={T} w={w}><b>{data.labels[hov]}</b>{data.series.map((s, j) => <span key={j}><i style={{ background: PALETTE[j % 8] }} />{s.name}: {fmt(s.values[hov])}</span>)}</Tip>}
    <Legend series={data.series} />
  </div>
}

// horizontal bars — best for long names (customers, parts)
export function HBarChart({ data, fmt, short }) {
  const [ref, w] = useWidth()
  const k = data.series.length, rowH = 12 * k + 14, labW = Math.min(200, w * 0.34), valW = 92, iw = w - labW - valW - 12
  const { lo, hi: max, ticks } = scale(data.series.flatMap(s => s.values))
  const x = v => labW + (v - lo) / (max - lo) * iw, H = data.labels.length * rowH + 8
  return <div className="chart" ref={ref}>
    <svg width={w} height={H} role="img" aria-label="Horizontal bar chart">
      {data.labels.map((lab, i) => <g key={i}>
        <title>{lab + ': ' + data.series.map(s => s.name + ' ' + fmt(s.values[i])).join(', ')}</title>
        <text x={labW - 8} y={i * rowH + rowH / 2 + 4} className="clab" textAnchor="end">{clip(lab, Math.floor(labW / 7))}</text>
        {data.series.map((s, j) => { const v = s.values[i] || 0; return <rect key={j} x={Math.min(x(v), x(0))} y={i * rowH + 7 + j * 12} width={Math.max(1, Math.abs(x(v) - x(0)))} height="10" rx="2" fill={PALETTE[j % 8]} /> })}
        <text x={w - 4} y={i * rowH + rowH / 2 + 4} className="cval" textAnchor="end">{short(data.series[0].values[i])}</text>
      </g>)}
    </svg>
    <Legend series={data.series} />
  </div>
}

// line / area chart for anything over time
export function LineChart({ data, fmt, short }) {
  const [ref, w] = useWidth(), [hov, setHov] = useState(null)
  const H = 280, L = 64, B = 40, T = 12, ih = H - B - T, iw = w - L - 16, n = data.labels.length
  const { lo, hi: max, ticks } = scale(data.series.flatMap(s => s.values))
  const x = i => L + (n === 1 ? iw / 2 : i / (n - 1) * iw), y = v => T + ih - (v - lo) / (max - lo) * ih
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 80))))
  const move = e => { const r = e.currentTarget.getBoundingClientRect(), i = Math.round((e.clientX - r.left - L) / iw * (n - 1)); setHov(Math.max(0, Math.min(n - 1, i))) }
  return <div className="chart" ref={ref}>
    <svg width={w} height={H} role="img" aria-label="Line chart" onMouseMove={move} onMouseLeave={() => setHov(null)}>
      {ticks.map(v => { return <g key={v}><line x1={L} x2={w - 16} y1={y(v)} y2={y(v)} className="cgrid" /><text x={L - 8} y={y(v) + 4} className="cax" textAnchor="end">{short(v)}</text></g> })}
      {data.labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={H - B + 18} className="cax" textAnchor="middle">{clip(l, 12)}</text>)}
      {data.series.map((s, j) => { const pts = s.values.map((v, i) => `${x(i)},${y(v || 0)}`).join(' '); return <g key={j}>
        {j === 0 && <polygon points={`${x(0)},${y(Math.max(lo, 0))} ${pts} ${x(n - 1)},${y(Math.max(lo, 0))}`} fill={PALETTE[0]} opacity=".1" />}
        <polyline points={pts} fill="none" stroke={PALETTE[j % 8]} strokeWidth="2.2" strokeLinejoin="round" />
        {n <= 40 && s.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v || 0)} r="2.8" fill={PALETTE[j % 8]} />)}
      </g> })}
      {hov != null && <line x1={x(hov)} x2={x(hov)} y1={T} y2={T + ih} className="ccross" />}
    </svg>
    {hov != null && <Tip x={x(hov)} y={T} w={w}><b>{data.labels[hov]}</b>{data.series.map((s, j) => <span key={j}><i style={{ background: PALETTE[j % 8] }} />{s.name}: {fmt(s.values[hov])}</span>)}</Tip>}
    <Legend series={data.series} />
  </div>
}

// donut with legend; extra slices fold into "Other"
export function PieChart({ data, fmt }) {
  const [ref, w] = useWidth(), [hov, setHov] = useState(null)
  let pairs = data.labels.map((l, i) => [l, Math.max(0, data.series[0].values[i] || 0)]).filter(p => p[1] > 0).sort((a, b) => b[1] - a[1])
  if (pairs.length > 8) pairs = [...pairs.slice(0, 7), ['Other', pairs.slice(7).reduce((a, p) => a + p[1], 0)]]
  const tot = pairs.reduce((a, p) => a + p[1], 0) || 1, size = Math.min(260, w < 560 ? w - 20 : 260), R = size / 2, r = R * 0.58
  let a0 = -Math.PI / 2
  const arcs = pairs.map(([l, v], i) => {
    const a1 = a0 + v / tot * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0, p = (a, rr) => [R + rr * Math.cos(a), R + rr * Math.sin(a)]
    const d = pairs.length === 1 ? `M${R} 0A${R} ${R} 0 1 1 ${R - .01} 0ZM${R} ${R - r}A${r} ${r} 0 1 0 ${R + .01} ${R - r}Z`
      : `M${p(a0, R)}A${R} ${R} 0 ${big} 1 ${p(a1, R)}L${p(a1, r)}A${r} ${r} 0 ${big} 0 ${p(a0, r)}Z`
    const out = { l, v, d, i }; a0 = a1; return out
  })
  const cur = hov != null ? arcs[hov] : null
  return <div className="chart pie" ref={ref}>
    <svg width={size} height={size} role="img" aria-label="Pie chart">
      {arcs.map(a => <path key={a.i} d={a.d} fillRule="evenodd" fill={PALETTE[a.i % 8]} opacity={hov == null || hov === a.i ? 1 : .35} onMouseEnter={() => setHov(a.i)} onMouseLeave={() => setHov(null)}><title>{a.l}: {fmt(a.v)}</title></path>)}
      <text x={R} y={R - 4} textAnchor="middle" className="cpie-v">{cur ? (cur.v / tot * 100).toFixed(1) + '%' : fmt(tot)}</text>
      <text x={R} y={R + 16} textAnchor="middle" className="cpie-l">{cur ? clip(cur.l, 18) : 'Total'}</text>
    </svg>
    <ul className="cpie-legend">{arcs.map(a => <li key={a.i} onMouseEnter={() => setHov(a.i)} onMouseLeave={() => setHov(null)} className={hov === a.i ? 'on' : ''}>
      <i style={{ background: PALETTE[a.i % 8] }} /><span>{a.l}</span><b>{fmt(a.v)}</b><small>{(a.v / tot * 100).toFixed(1)}%</small></li>)}</ul>
  </div>
}
