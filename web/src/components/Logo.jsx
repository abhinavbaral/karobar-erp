// Karobar Khata's mark: a ledger book with a K on its page and a red bookmark (the same as the phone and web icons).
// tile: on its own navy square (app icon); onDark: for dark backgrounds; onLight: for light ones; mono: all black, for printing.
const NAVY = '#012766', RED = '#C41C24', BLACK = '#111111'
const K = 'M438 405H490V528L590 405H650L558 515L655 655H595L522 548L490 584V655H438Z'
const COLORS = {
  tile: { page: '#FFFFFF', spine: '#D9DFF0', ink: NAVY, ribbon: RED, rule: '#9AA9C9' },
  onDark: { page: '#FFFFFF', spine: '#D9DFF0', ink: NAVY, ribbon: RED, rule: '#9AA9C9' },
  onLight: { page: NAVY, spine: '#3A5490', ink: '#FFFFFF', ribbon: RED, rule: '#8FA3CF' },
  mono: { page: BLACK, spine: '#444444', ink: '#FFFFFF', ribbon: '#FFFFFF', rule: '#FFFFFF' },
}
export function markSvg(variant = 'tile', title = 'Karobar Khata') {
  const c = COLORS[variant] || COLORS.tile
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-label="${title}">`
    + (variant === 'tile' ? `<rect width="1024" height="1024" rx="205" fill="${NAVY}"/>` : '')
    + `<rect x="260" y="214" width="505" height="596" rx="60" fill="${c.page}"/><rect x="314" y="214" width="37" height="596" fill="${c.spine}"/>`
    + `<path fill="${c.ribbon}" d="M611 214H702V395L656 359L611 395Z"/><path fill="${c.ink}" d="${K}"/>`
    + `<rect x="395" y="688" width="307" height="10" fill="${c.rule}"/><rect x="395" y="750" width="307" height="10" fill="${c.rule}"/></svg>`
}
export function Logo({ variant = 'tile', size = 32, title = 'Karobar Khata' }) {
  const c = COLORS[variant] || COLORS.tile
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 1024 1024" role="img" aria-label={title}>
      {variant === 'tile' && <rect width="1024" height="1024" rx="205" fill={NAVY} />}
      <rect x="260" y="214" width="505" height="596" rx="60" fill={c.page} />
      <rect x="314" y="214" width="37" height="596" fill={c.spine} />
      <path fill={c.ribbon} d="M611 214H702V395L656 359L611 395Z" />
      <path fill={c.ink} d={K} />
      <rect x="395" y="688" width="307" height="10" fill={c.rule} />
      <rect x="395" y="750" width="307" height="10" fill={c.rule} />
    </svg>
  )
}
