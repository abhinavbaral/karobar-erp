// Searchable part box for long item lists: type any part of the part no. or description ("12X" finds 12XR00 and
// 12XR009). Part nos. that start with what was typed come first, then ones that contain it, then description matches.
// ↑/↓ and Enter pick; "+ New item" at the end opens the item master with what was typed as the part no.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'

const MAX = 60
const stockOf = i => Object.values(i.stock || {}).reduce((a, b) => a + (+b || 0), 0)
export function rankItems(items, q) {
  const k = q.trim().toLowerCase()
  if (!k) return items.slice(0, MAX)
  const words = k.split(/\s+/)
  const out = []
  for (const i of items) {
    const code = i.code.toLowerCase(), hay = (i.code + ' ' + i.name + ' ' + (i.brand || '') + ' ' + (i.fits || '')).toLowerCase()
    const r = code === k ? 0 : code.startsWith(k) ? 1 : code.includes(k) ? 2 : words.every(w => hay.includes(w)) ? 3 : -1
    if (r >= 0) out.push([r, i])
  }
  return out.sort((a, b) => a[0] - b[0] || a[1].code.localeCompare(b[1].code)).slice(0, MAX).map(x => x[1])
}

export default function ItemPicker({ onPick, onNew, exclude = [], placeholder = 'Search part no. or description…', label = 'Part no', autoFocus, showStock = true }) {
  const { state: s } = useStore()
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [hi, setHi] = useState(0)
  const box = useRef(null), list = useRef(null)
  const pool = useMemo(() => s.items.filter(i => !exclude.includes(i.id)), [s.items, exclude])
  const found = useMemo(() => rankItems(pool, q), [pool, q])
  const total = found.length + (onNew ? 1 : 0)
  useEffect(() => { setHi(0) }, [q])
  useEffect(() => { if (!open) return; const off = e => { if (box.current && !box.current.contains(e.target)) setOpen(false) }; document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off) }, [open])
  useEffect(() => { list.current?.children[hi]?.scrollIntoView({ block: 'nearest' }) }, [hi])
  const choose = n => { if (n < found.length) { onPick(found[n]); setQ(''); setOpen(false) } else if (onNew) { onNew(q.trim()); setOpen(false) } }
  const mark = txt => { const k = q.trim(); if (!k) return txt; const at = txt.toLowerCase().indexOf(k.toLowerCase()); return at < 0 ? txt : <>{txt.slice(0, at)}<mark>{txt.slice(at, at + k.length)}</mark>{txt.slice(at + k.length)}</> }
  return <div className="ipick" ref={box}>
    <input value={q} autoFocus={autoFocus} placeholder={placeholder} aria-label={label} role="combobox" aria-expanded={open} aria-autocomplete="list"
      onChange={e => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
      onKeyDown={e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi(h => Math.min(total - 1, h + 1)) }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
        else if (e.key === 'Enter') { e.preventDefault(); if (open && total) choose(hi) }
        else if (e.key === 'Escape') setOpen(false)
        else if (onNew && e.altKey && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); onNew(q.trim()) } }} />
    {open && <ul className="ipick-list" role="listbox" ref={list}>
      {found.map((i, n) => <li key={i.id} role="option" aria-selected={n === hi} className={n === hi ? 'hi' : ''} onMouseEnter={() => setHi(n)} onMouseDown={e => { e.preventDefault(); choose(n) }}>
        <b>{mark(i.code)}</b> <span>{mark(i.name)}</span>{showStock && <small className={'ipick-stock' + (stockOf(i) > 0 ? '' : ' none') + (stockOf(i) < 0 ? ' negqty' : '')} title="Stock in hand, all godowns">{stockOf(i) > 0 ? `In stock ${stockOf(i).toLocaleString('en-IN')} ${i.unit || ''}`.trim() : stockOf(i) < 0 ? `Short ${(-stockOf(i)).toLocaleString('en-IN')} ${i.unit || ''} (negative stock)`.trim() : 'No stock'}</small>}{(i.brand || i.inr) ? <small>{[i.brand, i.inr ? '₹' + i.inr : ''].filter(Boolean).join(' · ')}</small> : null}</li>)}
      {!found.length && <li className="none">No part matches "{q}"</li>}
      {found.length === MAX && <li className="none">Showing the first {MAX} — type more to narrow down</li>}
      {onNew && <li role="option" aria-selected={hi === found.length} className={'new' + (hi === found.length ? ' hi' : '')} onMouseEnter={() => setHi(found.length)} onMouseDown={e => { e.preventDefault(); choose(found.length) }}>
        + New item{q.trim() ? ` "${q.trim()}"` : ''} <small>(Alt+C)</small></li>}
    </ul>}
  </div>
}
