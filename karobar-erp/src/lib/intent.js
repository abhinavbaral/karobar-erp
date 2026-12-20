// One-shot "open this form" request passed from a quick link to the module it navigates to.
let pending = null
export const setIntent = v => { pending = v }
export const takeIntent = k => { if (pending === k) { pending = null; return true } return false }
