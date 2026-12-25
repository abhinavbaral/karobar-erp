// Inside the Android salesman app (a plain WebView). The app's Java side exposes window.KarobarAndroid
// and calls window.karobarBack() for the phone's back button. On the web nothing here runs.
export const isNative = () => typeof window !== 'undefined' && !!window.KarobarAndroid

// back button: close the open panel, calendar or menu first, then go back a screen;
// returns false at the home screen so Android leaves the app
function back() {
  const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  if (document.querySelector('.notes')) { document.querySelector('.bell')?.click(); return true }
  if (document.querySelector('.bscal')) { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true }
  const menu = document.querySelector('.ddmenu'); if (menu) { menu.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); return true }
  if (document.querySelector('.drawer')) { esc(); return true }
  if (document.querySelector('.scrim')) { document.querySelector('.scrim').click(); return true }
  if (!['', '#', '#field'].includes(location.hash)) { history.back(); return true }
  return false
}

// status bar colour follows light / dark mode
export function paintStatusBar() {
  if (!isNative()) return
  const dark = document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches)
  try { window.KarobarAndroid.setStatusBar(dark ? '#0b1220' : '#ffffff', !dark) } catch { /* older app build */ }
}

export function startNative() {
  if (!isNative()) return
  document.documentElement.classList.add('native')
  window.karobarBack = back
  paintStatusBar()
  window.addEventListener('karobar-theme', () => setTimeout(paintStatusBar, 50))
}
