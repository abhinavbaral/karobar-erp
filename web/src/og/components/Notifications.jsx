import { useEffect, useRef, useState } from 'react'
import { useStore } from '@shared/store/store.jsx'

// device pop-ups: the browser / phone shows a notification when one arrives for the person signed in.
// The live apps get the same through Firebase Cloud Messaging even when the app is closed.
export const canNotify = () => typeof window !== 'undefined' && 'Notification' in window
export const notifyPermission = () => canNotify() ? Notification.permission : 'unsupported'
export async function askPermission() { if (!canNotify()) return 'unsupported'; try { return await Notification.requestPermission() } catch { return 'denied' } }

export function Bell({ go }) {
  const { state: s, user, actions } = useStore()
  const [open, setOpen] = useState(false)
  const mine = (s.notifications || []).filter(n => n.to === user.id).slice().reverse()
  const unread = mine.filter(n => !n.read)
  // pop up only notifications that arrive while the app is open, not old ones
  const seen = useRef(null)
  useEffect(() => {
    const ids = new Set(mine.map(n => n.id))
    if (seen.current && notifyPermission() === 'granted') mine.filter(n => !n.read && !seen.current.has(n.id)).forEach(n => { try { new Notification('Karobar Khata', { body: n.text, tag: n.id }) } catch { /* some browsers only allow it from a service worker */ } })
    seen.current = ids
  }, [mine.length, user.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { seen.current = null }, [user.id])
  const openOne = n => { actions.readNote(n.id); setOpen(false); if (n.docId) go('sales', 'open:' + n.docId) }
  return <div className="bellwrap">
    <button type="button" className="themebtn bell" aria-label={`Notifications${unread.length ? `, ${unread.length} unread` : ''}`} aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4z M10 20a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
      {unread.length > 0 && <span className="dot">{unread.length > 9 ? '9+' : unread.length}</span>}
    </button>
    {open && <div className="notes" role="dialog" aria-label="Notifications">
      <div className="notes-head"><b>Notifications</b>{unread.length > 0 && <button type="button" className="linkbtn" onClick={() => actions.readAllNotes()}>Mark all read</button>}</div>
      {mine.length ? <ul>{mine.slice(0, 25).map(n => <li key={n.id} className={n.read ? '' : 'new'}><button type="button" onClick={() => openOne(n)}><span>{n.text}</span><small>{n.at}</small></button></li>)}</ul>
        : <p className="muted small">Nothing yet. You'll be told when an order needs you.</p>}
      {notifyPermission() === 'default' && <button type="button" className="linkbtn" onClick={async () => { await askPermission(); setOpen(false) }}>Show these as pop-ups on this device</button>}
    </div>}
  </div>
}
