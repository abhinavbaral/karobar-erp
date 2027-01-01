// One-shot "open this form" request passed from a quick link to the module it navigates to.
let pending = null
export const setIntent = v => { pending = v }
export const peekIntent = () => pending
export const takeIntent = k => { if (pending === k) { pending = null; return true } return false }
export const takeIntentPrefix = p => { if (typeof pending === 'string' && pending.startsWith(p)) { const v = pending.slice(p.length); pending = null; return v } return null }
// for module shells: take the intent to pick a tab, but keep it for the view inside to act on
let kept = null
export const takeAndKeep = k => { if (pending === k) { pending = null; kept = k; return true } return false }
export const takeKept = k => { if (kept === k) { kept = null; return true } return false }

// customer to start a new sales order for (from "Take order" in My day)
let orderFor = null
export const setOrderFor = id => { orderFor = id }
export const takeOrderFor = () => { const x = orderFor; orderFor = null; return x }
