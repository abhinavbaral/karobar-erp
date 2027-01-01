// Google Map of customer shops and today's routes. Needs VITE_GOOGLE_MAPS_KEY at build time;
// returns null when there is no key or Google can't load, so the caller shows its own map instead.
import { useEffect, useRef, useState } from 'react'

const KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY
let loading = null
function loadGoogle() {
  if (window.google?.maps) return Promise.resolve(window.google.maps)
  if (!loading) loading = new Promise((ok, fail) => {
    const sc = document.createElement('script')
    sc.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly`
    sc.async = true
    sc.onload = () => window.google?.maps ? ok(window.google.maps) : fail(new Error('no maps'))
    sc.onerror = () => fail(new Error('blocked'))
    document.head.appendChild(sc)
    setTimeout(() => fail(new Error('timeout')), 10000)
  })
  return loading
}

export const hasGoogleKey = !!KEY

// pins: [{ id, pos:[lat,lng], color, big, title }]; lines: [{ id, path:[[lat,lng]...], color }]
export default function GoogleMap({ pins, lines, onFail }) {
  const box = useRef(null), map = useRef(null), drawn = useRef([])
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!KEY) { onFail && onFail(); return }
    let gone = false
    loadGoogle().then(g => {
      if (gone || !box.current) return
      map.current = new g.Map(box.current, { center: { lat: 26.70, lng: 87.75 }, zoom: 10, mapTypeControl: false, streetViewControl: false })
      setReady(true)
    }).catch(() => !gone && onFail && onFail())
    return () => { gone = true }
  }, [])
  useEffect(() => {
    const g = window.google?.maps
    if (!ready || !g) return
    drawn.current.forEach(x => x.setMap(null)); drawn.current = []
    const bounds = new g.LatLngBounds()
    pins.forEach(p => {
      const m = new g.Marker({ map: map.current, position: { lat: p.pos[0], lng: p.pos[1] }, title: p.title,
        icon: { path: g.SymbolPath.CIRCLE, scale: p.big ? 8 : 5, fillColor: p.color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } })
      drawn.current.push(m); bounds.extend(m.getPosition())
    })
    lines.forEach(l => drawn.current.push(new g.Polyline({ map: map.current, path: l.path.map(([lat, lng]) => ({ lat, lng })), strokeColor: l.color, strokeWeight: 3, strokeOpacity: 0.8 })))
    if (pins.length) map.current.fitBounds(bounds, 40)
  }, [ready, pins, lines])
  return <div ref={box} className="gmap" role="region" aria-label="Google map of customer shops and today's visits" />
}
