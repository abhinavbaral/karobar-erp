// Small charts for the books' reports and the reports under a voucher: figures (headline numbers), a balance trend,
// and horizontal bars. Plain SVG, no library. Colours: one blue for a single series; blue / orange for debit and credit
// (the validated first two slots); text always in the text colours. Every mark has a hover tooltip.
import { money, drcr } from '../lib/money.js';

const BLUE = '#257de0', ORANGE = '#f47230';

/** headline numbers: [{ label, value (paisa), kind: 'drcr' | 'money' | 'count', sub }] */
export function Figures({ items }) {
  return (
    <div className="ch-figs">
      {items.filter(Boolean).map((it) => (
        <div key={it.label} className="ch-fig">
          <span className="ch-lab">{it.label}</span>
          <b>{it.kind === 'count' ? it.value : it.kind === 'drcr' ? (drcr(it.value) || '0.00') : money(it.value || 0)}</b>
          {it.sub && <small>{it.sub}</small>}
        </div>
      ))}
    </div>
  );
}

/** a running balance as a line with a soft area under it; points: [{ label, value (paisa, Dr + / Cr −), tip }] */
export function BalanceTrend({ points, height = 120, title = 'Balance' }) {
  if (!points || points.length < 2) return null;
  const W = 600, H = height, P = { l: 8, r: 8, t: 10, b: 18 };
  const vals = points.map((p) => p.value), lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = hi - lo || 1;
  const x = (i) => P.l + (i * (W - P.l - P.r)) / (points.length - 1);
  const y = (v) => P.t + ((hi - v) * (H - P.t - P.b)) / span;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  return (
    <figure className="ch-trend" aria-label={`${title}: from ${drcr(vals[0]) || '0'} to ${drcr(vals[vals.length - 1]) || '0'}`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img">
        <line x1={P.l} x2={W - P.r} y1={y(0)} y2={y(0)} className="ch-zero" />
        <path d={area} fill={BLUE} opacity="0.12" />
        <path d={line} fill="none" stroke={BLUE} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {points.map((p, i) => (
          <g key={i}>
            <rect x={x(i) - (W / points.length) / 2} y={0} width={W / points.length} height={H} fill="transparent"><title>{p.tip || `${p.label}: ${drcr(p.value) || '0.00'}`}</title></rect>
            {(i === 0 || i === points.length - 1 || points.length <= 14) && <circle cx={x(i)} cy={y(p.value)} r="3.5" fill={BLUE} stroke="var(--card)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
          </g>
        ))}
      </svg>
      <figcaption><span>{points[0].label}</span><span className="muted">{title}</span><span>{points[points.length - 1].label}</span></figcaption>
    </figure>
  );
}

/** horizontal bars, biggest first: rows [{ label, value (paisa, shown by size), note }]; the rest folds into "Others" */
export function HBars({ rows, title, max = 8, fmt = (v) => money(v), color = BLUE }) {
  const all = rows.filter((r) => r.value).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  if (!all.length) return null;
  const shown = all.slice(0, max);
  if (all.length > max) shown.push({ label: `Others (${all.length - max})`, value: all.slice(max).reduce((s, r) => s + Math.abs(r.value), 0), other: true });
  const top = Math.max(...shown.map((r) => Math.abs(r.value))) || 1;
  return (
    <figure className="ch-bars">
      {title && <figcaption className="ch-title">{title}</figcaption>}
      {shown.map((r) => (
        <div key={r.label} className="ch-bar" title={`${r.label}: ${fmt(r.value)}${r.note ? ' ' + r.note : ''}`}>
          <span className="ch-bl">{r.label}</span>
          <span className="ch-track"><span className="ch-fill" style={{ width: `${Math.max(1.5, (Math.abs(r.value) / top) * 100)}%`, background: r.other ? '#9aa5b4' : color }} /></span>
          <span className="ch-bv">{fmt(r.value)}{r.note ? <small> {r.note}</small> : null}</span>
        </div>
      ))}
    </figure>
  );
}

/** debit and credit side by side per row: rows [{ label, dr, cr }] (paisa, both positive) */
export function DrCrBars({ rows, title }) {
  const list = rows.filter((r) => r.dr || r.cr);
  if (!list.length) return null;
  const top = Math.max(...list.flatMap((r) => [r.dr, r.cr])) || 1;
  return (
    <figure className="ch-bars">
      <figcaption className="ch-title">{title}<span className="ch-legend"><i style={{ background: BLUE }} />Debit <i style={{ background: ORANGE }} />Credit</span></figcaption>
      {list.map((r) => (
        <div key={r.label} className="ch-bar two">
          <span className="ch-bl">{r.label}</span>
          <span className="ch-track2">
            <span className="ch-track" title={`${r.label} · debit ${money(r.dr)}`}><span className="ch-fill" style={{ width: `${(r.dr / top) * 100}%`, background: BLUE }} /></span>
            <span className="ch-track" title={`${r.label} · credit ${money(r.cr)}`}><span className="ch-fill" style={{ width: `${(r.cr / top) * 100}%`, background: ORANGE }} /></span>
          </span>
          <span className="ch-bv">{money(r.dr)}<br /><span className="muted">{money(r.cr)}</span></span>
        </div>
      ))}
    </figure>
  );
}

/** a row of charts that wraps */
export const ChartRow = ({ children }) => <div className="ch-row no-print-charts">{children}</div>;
