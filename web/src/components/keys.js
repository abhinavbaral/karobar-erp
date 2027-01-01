// Global keyboard shortcuts. Higher-priority layers go first, then the most recently
// mounted. A { block: true } layer (an open popup) hides every layer below it.
import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

const layers = [];

function comboOf(e) {
  let k = e.key;
  if (k.length === 1) k = k.toLowerCase();
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey && k.length > 1 ? 'Shift+' : ''}${k}`;
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const combo = comboOf(e);
    // never let the browser's own "Save page as" open: Ctrl+S always means this app's Save
    if (combo === 'Ctrl+s') e.preventDefault();
    // one of the business screens' own pop-ups or drawers is on screen: its keys (Esc closes it) win over the books' keys
    // (only one actually showing counts: a hidden, still-mounted one must not swallow the keys)
    if ([...document.querySelectorAll('.og .veil, .og .overlay-page, #og-portal > *')].some((el) => el.getClientRects().length)) return;
    const ordered = [...layers].sort((a, b) => b.prio - a.prio || b.seq - a.seq);
    for (const layer of ordered) {
      if (layer.map.current[combo]) {
        if (combo === 'Ctrl+s' || combo === 'Ctrl+a') {
          // a field still being typed in (amounts, rates) hands its value over only when it loses focus, as a click on
          // Save does: do the same first, so the save sees what was typed, then put the cursor back
          const el = document.activeElement;
          if (el && el !== document.body && el.matches?.('input, select, textarea')) { flushSync(() => el.blur()); el.focus?.(); }
        }
        const fn = layer.map.current[combo]; // read again: the screen re-drew with the field's value
        const r = fn?.(e);
        if (r !== false) { e.preventDefault(); e.stopPropagation(); return; }
      }
      if (layer.block) return;
    }
  });
}

let seq = 0;

/**
 * prio: app-wide shortcuts use 0, screens 1 (default), popups 10.
 * A handler returning false lets the key fall through to the next layer.
 */
export function useHotkeys(map, { block = false, enabled = true, prio = block ? 10 : 1 } = {}) {
  const ref = useRef(map);
  ref.current = map;
  useEffect(() => {
    if (!enabled) return;
    const layer = { map: ref, block, prio, seq: ++seq };
    layers.push(layer);
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [block, enabled, prio]);
}

const FOCUSABLE = 'input:not([disabled]):not([type=hidden]):not([type=checkbox]), select:not([disabled]), textarea:not([disabled]), [data-focus]';

/** Move focus to the next field inside the nearest [data-nav] container (Tally's Enter-to-next). */
export function focusNext(from, dir = 1) {
  const root = from.closest('[data-nav]') || document.body;
  const list = [...root.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null && el.tabIndex >= 0);
  const i = list.indexOf(from);
  const next = list[i + dir];
  if (next) {
    next.focus();
    next.select?.();
    return true;
  }
  return false;
}

/** onKeyDown for a form container: Enter moves to the next field. */
export function enterToNext(e) {
  if (e.key !== 'Enter' || e.defaultPrevented || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON') return;
  if (!t.matches?.('input, select')) return;
  e.preventDefault();
  focusNext(t, e.shiftKey ? -1 : 1);
}
