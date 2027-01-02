// Karobar Khata's business screens inside the PC app: Cockpit, Sales, Purchase, Salesmen, Field sales, Reports.
// They are the web app's own pages (../web/src, imported as @og) running on Karobar Khata's shared store, so the
// web page and the PC app show the same thing. For now they keep their own data, side by side with the books
// (vouchers, ledgers); joining the two comes with the backend.
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter-tight/latin-600.css';
import '@fontsource/inter-tight/latin-700.css';
import '@og/business.css';
import { useStore } from '@shared/store/store.jsx';
import { setIntent } from '@og/lib/intent.js';
import Dashboard from '@og/modules/Dashboard.jsx';
import Sales from '@og/modules/Sales.jsx';
import Purchase from '@og/modules/Purchase.jsx';
import Salesmen, { SalesmanForm } from '@og/modules/Salesmen.jsx';
import FieldSales from '@og/modules/FieldSales.jsx';
import Reports from '@og/modules/Reports.jsx';
import Foc from '@og/modules/Foc.jsx';
import Hit from '@og/modules/Hit.jsx';
import { StockCreation } from '@og/modules/Inventory.jsx';
import { useEffect } from 'react';
import { useApp, IS_DEMO } from '../state/app.jsx';

// the web app's page ids → screens here
const ROUTE = {
  cockpit: ['home'], sales: ['og-sales', { start: 'sales' }], partners: ['og-sales', { start: 'customers' }],
  imports: ['og-purchase'], purchase: ['og-purchase'], salesmen: ['og-salesmen'], 'salesman-new': ['og-salesman-new'],
  field: ['og-field'], reports: ['og-reports'], 'stock-create': ['og-stockcreate'],
  // pages the books already cover here
  transactions: ['voucher', { type: 'receipt' }], accounts: ['daybook'], finance: ['tb'], inventory: ['stocksummary'], settings: ['company'],
};
// a quick link with an intent that has its own screen here: Record receipt opens a Receipt voucher (F6), Record payment a
// Payment voucher (F5) — money is recorded in the vouchers, which reach the cloud with their bill-wise
const BY_INTENT = {
  'transactions:receipt': ['voucher', { type: 'receipt' }],
  'transactions:payment': ['voucher', { type: 'payment' }],
  'imports:new-expense': ['voucher', { type: 'payment' }], // an office expense is a payment voucher
  'inventory:new-item': ['inventory', { tab: 'items' }],
  'inventory:low-stock': ['og-intel', { filter: 'Today' }], // "Reorder": what to order today, and why
};

function useGo() {
  const { nav, showToast } = useApp();
  return (id, intent) => {
    const r = BY_INTENT[`${id}:${intent}`] || ROUTE[id];
    if (!r) { showToast('That page is in the web app', 'warn'); return; }
    setIntent(intent || null);
    if (r[0] === 'home') nav.home();
    else nav.go(r[0], { ...(r[1] || {}), v: Date.now() }); // v: opening the same page again restarts it with the intent
  };
}

function Frame({ title, children }) {
  const { toast, setToast } = useStore();
  return (
    <div className="screen og og-page" aria-label={title}>
      <h1 className="og-title">{title}</h1>
      {children}
      {toast && <div className={`toast ${toast.ok ? '' : 'bad'}`} role={toast.ok ? 'status' : 'alert'}>
        <span>{!toast.ok && <b>Couldn't do that: </b>}{toast.text}</span>
        <button className="x" aria-label="Close message" onClick={() => setToast(null)}>×</button>
      </div>}
    </div>
  );
}

export function OgCockpit() { const go = useGo(); return <Frame title="Cockpit"><Dashboard go={go} /></Frame>; }
export function OgSales({ params }) { const go = useGo(); return <Frame title="Sales"><Sales go={go} start={params?.start} key={params?.start} /></Frame>; }
export function OgPurchase({ params }) { const go = useGo(); return <Frame title={["requests", "rfq"].includes(params?.start) ? "FOC · Office purchases" : ["expenses", "recurring"].includes(params?.start) ? "Expenses" : "Purchase"}><Purchase go={go} start={params?.start} key={params?.start} /></Frame>; }
export function OgSalesmen() { const go = useGo(); return <Frame title="Salesmen"><Salesmen go={go} /></Frame>; }
export function OgSalesmanNew() { const go = useGo(); return <Frame title="New salesman"><SalesmanForm go={go} /></Frame>; }
export function OgField() { const go = useGo(); return <Frame title="Field sales"><FieldSales go={go} /></Frame>; }
export function OgStockCreation() { return <Frame title="Stock creation"><StockCreation /></Frame>; }
export function OgHit() { return <Frame title="Hit"><Hit /></Frame>; }
export function OgReports({ params }) { const go = useGo(); return <Frame title="Reports"><Reports go={go} report={params?.report} key={params?.report || 'all'} /></Frame>; }
export function OgFoc({ params }) { return <Frame title="FOC"><Foc start={params?.start || 'stock'} key={params?.start || 'stock'} /></Frame>; }

/** Web demo: the books open a sample company, so the business screens get Karobar Khata's sample data too (once). */
const SEEDED = 'kk.ogDemoSeeded';
export function OgDemoSeed() {
  const { state, reset } = useStore();
  useEffect(() => {
    if (!IS_DEMO) return;
    let done = false; try { done = localStorage.getItem(SEEDED) === '1'; } catch { /* not kept */ }
    if (done || state.items.length || state.docs.length) return;
    reset(); try { localStorage.setItem(SEEDED, '1'); } catch { /* not kept */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Where OG's pop-up forms open (see web/src/lib/portal.js); sits once in the shell */
export const OgPortal = () => <div id="og-portal" className="og og-portal" />;

/** Is one of OG's pop-ups or drawers open? Then the books' keys (Esc = back, F-keys…) leave it alone. */
export const ogPopupOpen = () => !!document.querySelector('.og .veil, .og .overlay-page, #og-portal > *');

// label stacked table cells on narrow screens with their column header (as the web app does)
if (typeof document !== 'undefined') {
  new MutationObserver(() => {
    for (const c of document.querySelectorAll('.og .stack td:not([data-l])')) {
      let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
      c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
    }
  }).observe(document, { childList: true, subtree: true });
}
