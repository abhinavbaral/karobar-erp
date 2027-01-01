// Map positions. Town centres are approximate; a customer can have an exact pin (lat, lng).
export const TOWN_LATLNG = {
  Itahari: [26.6646, 87.2718], Urlabari: [26.6662, 87.6181], Damak: [26.6587, 87.7032], Birtamode: [26.6439, 87.9931],
  Bhadrapur: [26.5442, 88.0929], Kakarbhitta: [26.6464, 88.1574], Ilam: [26.9112, 87.9237], Gauradaha: [26.5724, 87.7165],
}

// exact pin if set, else near the town centre (spread so shops in one town don't sit on top of each other)
export function latLngOf(s, p) {
  if (p.lat != null && p.lng != null && p.lat !== '' && p.lng !== '') return [+p.lat, +p.lng]
  const c = TOWN_LATLNG[p.town]
  if (!c) return null
  const same = s.partners.filter(x => x.type === 'C' && x.town === p.town), k = Math.max(0, same.findIndex(x => x.id === p.id))
  return [c[0] + Math.sin(k * 2.1) * 0.004 * (k > 0), c[1] + Math.cos(k * 2.1) * 0.004 * (k > 0)]
}

// "26.66, 87.70" or a pasted Google Maps link (…/@26.66,87.70,15z or ?q=26.66,87.70)
export function parseLatLng(text) {
  const m = String(text || '').match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/)
  if (!m) return null
  const lat = +m[1], lng = +m[2]
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null
}

const ll = ([a, b]) => a.toFixed(6) + ',' + b.toFixed(6)
export const gmapsPlace = (pt, name) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(pt ? ll(pt) : name)
// directions through every stop in order (Google allows up to 9 waypoints in a link)
export function gmapsRoute(points) {
  const pts = points.filter(Boolean)
  if (!pts.length) return null
  if (pts.length === 1) return gmapsPlace(pts[0])
  const mid = pts.slice(1, -1).slice(0, 9)
  return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=' + ll(pts[0]) + '&destination=' + ll(pts[pts.length - 1]) + (mid.length ? '&waypoints=' + encodeURIComponent(mid.map(ll).join('|')) : '')
}
