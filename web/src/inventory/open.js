// Open Inventory Intelligence from anywhere (books screens, business screens): for a vendor, on one report, or with a
// decision filter. The app shell listens and opens the screen. openIntel({ vendor: 'Bajaj Parts' }), openIntel({ view: 'rop' }),
// openIntel({ filter: 'Today' }). Reports and filters: docs/DATA_CONTRACT.md in the module.
export const INTEL_EVENT = 'kk:open-intel';
export function openIntel(params = {}) {
  window.dispatchEvent(new CustomEvent(INTEL_EVENT, { detail: params }));
}
