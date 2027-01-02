import { Logo } from './components/Logo.jsx';
import { MultiItems, CopyAllocation } from './screens/InventoryInfo.jsx';
import { BankReco, VatReturn, TdsRegister, CostCentres, InterestCalc } from './screens/Statutory.jsx';
import { Component, useEffect, useMemo, useRef, useState } from 'react';
import { AppProvider, useApp, IS_DEMO } from './state/app.jsx';
import { useHotkeys } from './components/keys.js';
import { Modal, Kbd, DateInput } from './components/ui.jsx';
import Companies from './screens/Companies.jsx';
import { OgCockpit, OgSales, OgPurchase, OgSalesmen, OgSalesmanNew, OgField, OgReports, OgStockCreation, OgHit, OgPortal, OgFoc } from './og/OgPages.jsx';
import { OgCompanyBridge } from './sync/ogBridge.jsx';
import { CloudChip, usePeople } from './sync/CloudUI.jsx';
import { ThemeToggle } from './og/components/Appearance.jsx';
import Voucher from './screens/Voucher.jsx';
import { DayBook, LedgerStatement, TrialBalance, ProfitLoss, BalanceSheet } from './screens/Reports.jsx';
import { Ledgers, LedgerEdit, Groups, Stock, Company } from './screens/Masters.jsx';
import Import from './screens/Import.jsx';
import InventoryScreen from './inventory/InventoryScreen.jsx';
import { INTEL_EVENT } from './inventory/open.js';
import { GroupSummary, GroupVouchers, FsnAnalysis, Fatbari, Annex13, ConfirmationLetter } from './screens/NepalReports.jsx';
import { CashBankBook, MonthlySummary, RatioAnalysis, Registers, Outstandings, MultiPrint, OrdersOutstanding } from './screens/MoreReports.jsx';
import { printScreen } from './print/printer.js';
import { ButtonBar } from './components/ButtonBar.jsx';
import { VoucherTypes, MultiLedgers, MultiGroups } from './screens/AccountsInfo.jsx';
import { InventoryMasters, StockSummary, ItemVouchers, GodownSummary } from './screens/Inventory.jsx';
import Currencies from './screens/Currencies.jsx';
import { VOUCHER_TYPES } from './db/schema.js';
import { SCREEN_NEEDS, ROLES } from './db/security.js';
import { useStore } from '@shared/store/store.jsx';
import { fyOf, fyRange, todayIso, toBS, toBSLong, toBSDay, bsMonthRange, addDays } from './lib/nepdate.js';

const SCREENS = {
  home: OgCockpit, 'og-sales': OgSales, 'og-purchase': OgPurchase, 'og-salesmen': OgSalesmen, 'og-salesman-new': OgSalesmanNew, 'og-field': OgField, 'og-reports': OgReports, 'og-stockcreate': OgStockCreation, 'og-hit': OgHit, 'og-foc': OgFoc, 'og-intel': InventoryScreen,
  voucher: Voucher, daybook: DayBook, ledger: LedgerStatement,
  tb: TrialBalance, pl: ProfitLoss, bs: BalanceSheet,
  ledgers: Ledgers, 'ledger-edit': LedgerEdit, groups: Groups, stock: Stock, company: Company, import: Import, cashbank: CashBankBook, monthly: MonthlySummary, ratios: RatioAnalysis, registers: Registers, outstandings: Outstandings, multiprint: MultiPrint, vtypes: VoucherTypes, multiledgers: MultiLedgers, multigroups: MultiGroups, inventory: InventoryMasters, stocksummary: StockSummary, godownsummary: GodownSummary, itemvouchers: ItemVouchers, currencies: Currencies, orders: OrdersOutstanding, multiitems: MultiItems, copyalloc: CopyAllocation, bankreco: BankReco, vatreturn: VatReturn, tds: TdsRegister, costcentres: CostCentres, interest: InterestCalc, groupsummary: GroupSummary, groupvouchers: GroupVouchers, fsn: FsnAnalysis, fatbari: Fatbari, annex13: Annex13, confirmation: ConfirmationLetter,
};

// The sidebar: Karobar Khata's business screens first (Cockpit, Sales, Purchase, Salesmen, Field sales, Reports),
// then the books, which follow Tally's Gateway: Masters (Accounts Info, Inventory Info), Transactions, Books (with Display).
// Folders open and close like dropdowns; leaves open screens. `tab` picks a tab on screens that have them.
const NAV = [
  { key: 'home', id: 'home', label: 'Cockpit', hotkey: 'Alt+H' },
  { key: 'purchase', label: 'Purchase', children: [
    { key: 'og-intel', id: 'og-intel', label: 'Inventory Intelligence' },
    { key: 'og-vendors', id: 'og-purchase', params: { start: 'suppliers' }, label: 'Vendors' },
    { key: 'og-orders', id: 'og-purchase', params: { start: 'orders' }, label: 'Import Purchase' },
    { key: 'og-local', id: 'og-purchase', params: { start: 'local' }, label: 'Local Purchase' },
    { key: 'og-shortsupply', id: 'og-reports', params: { report: 'payables:short-supply-report' }, label: 'Short Supply Report' },
  ] },
  // FOC: free goods from vendors, kept as their own stock and given out as FOC supply
  { key: 'foc', label: 'FOC', children: [
    { key: 'og-foc-stock', id: 'og-foc', params: { start: 'stock' }, label: 'FOC Stock' },
    { key: 'og-foc-in', id: 'og-foc', params: { start: 'in' }, label: 'FOC Received' },
    { key: 'og-foc-out', id: 'og-foc', params: { start: 'out' }, label: 'FOC Supply' },
    { key: 'og-foc-vendors', id: 'og-foc', params: { start: 'vendors' }, label: 'FOC Vendors' },
    // office purchases (stationery and other things the office buys) live here too; their bills are paid with a payment voucher (F5)
    { key: 'og-requests', id: 'og-purchase', params: { start: 'requests' }, label: 'Purchase Request' },
    { key: 'og-rfq', id: 'og-purchase', params: { start: 'rfq' }, label: 'Request for Quotes' },
  ] },
  { key: 'sales', label: 'Sales', children: [
    { key: 'og-customers', id: 'og-sales', params: { start: 'customers' }, label: 'Customers' },
    { key: 'og-quotations', id: 'og-sales', params: { start: 'QT' }, label: 'Quotations' },
    { key: 'og-salesboard', id: 'og-sales', params: { start: 'sales' }, label: 'Sales' },
    { key: 'og-returns', id: 'og-sales', params: { start: 'SR' }, label: 'Sales Returns' },
  ] },
  { key: 'masters', label: 'Masters', children: [
    { key: 'accinfo', label: 'Accounts Info', children: [
      { key: 'groups', id: 'groups', label: 'Groups', gw: 'H' },
      { key: 'multigroups', id: 'multigroups', label: 'Multiple Groups' },
      { key: 'ledgers', id: 'ledgers', label: 'Ledgers', gw: 'C' },
      { key: 'multiledgers', id: 'multiledgers', label: 'Multiple Ledgers' },
      { key: 'vtypes-acc', id: 'vtypes', label: 'Voucher Types' },
      { key: 'currencies', id: 'currencies', label: 'Currencies & rates' },
    ] },
    { key: 'invinfo', label: 'Inventory Info', children: [
      { key: 'stockgroups', id: 'inventory', params: { tab: 'groups' }, label: 'Stock Groups' },
      { key: 'stockitems', id: 'inventory', params: { tab: 'items' }, label: 'Stock Items' },
      { key: 'multiitems', id: 'multiitems', label: 'Multiple Stock Items' },
      { key: 'units', id: 'inventory', params: { tab: 'units' }, label: 'Units of Measure' },
      { key: 'godowns', id: 'inventory', params: { tab: 'godowns' }, label: 'Godowns' },
      { key: 'vtypes-inv', id: 'vtypes', label: 'Voucher Types' },
      { key: 'copyalloc', id: 'copyalloc', label: 'Copy Allocation Details' },
      { key: 'stock', id: 'stock', label: 'Closing stock' },
    ] },
  ] },
  { key: 'transactions', label: 'Transactions', children: [
    { key: 'voucher', id: 'voucher', params: { type: 'sales' }, label: 'Accounting Vouchers', hotkey: 'F4–F9', gw: 'V' },
    { key: 'daybook', id: 'daybook', label: 'Day Book', gw: 'K' },
    { key: 'invvoucher', id: 'voucher', params: { type: 'stock_journal' }, label: 'Inventory Vouchers', hotkey: 'Alt+F7' },
    { key: 'import', id: 'import', label: 'Import of Data', hotkey: 'Alt+O' },
    { key: 'export', id: 'import', params: { tab: 'export' }, label: 'Export of Data' },
  ] },
  { key: 'reports', label: 'Books', children: [
    { key: 'bs', id: 'bs', label: 'Balance Sheet', gw: 'B' },
    { key: 'pl', id: 'pl', label: 'Profit & Loss', gw: 'P' },
    { key: 'stocksummary', id: 'stocksummary', label: 'Stock Summary', gw: 'S' },
    { key: 'ratios', id: 'ratios', label: 'Ratio Analysis', gw: 'R' },
    { key: 'display', label: 'Display', gw: 'D', children: [
      { key: 'tb', id: 'tb', label: 'Trial Balance' },
      { key: 'ledger', id: 'ledger', label: 'Ledger statement' },
      { key: 'cashbank', id: 'cashbank', label: 'Cash / Bank Book' },
      { key: 'registers', id: 'registers', label: 'Sales / Purchase Register' },
      { key: 'monthly', id: 'monthly', label: 'Monthly summary' },
      { key: 'outstandings', id: 'outstandings', label: 'Outstandings' },
      { key: 'orders', id: 'orders', label: 'Orders Outstanding' },
      { key: 'godownsummary', id: 'godownsummary', label: 'Godown Summary' },
      { key: 'groupsummary', id: 'groupsummary', label: 'Group Summary' },
      { key: 'groupvouchers', id: 'groupvouchers', label: 'Group Vouchers' },
      { key: 'fsn', id: 'fsn', label: 'FSN Analysis' },
    ] },
    { key: 'banking', label: 'Banking & Statutory', children: [
      { key: 'bankreco', id: 'bankreco', label: 'Bank Reconciliation' },
      { key: 'vatreturn', id: 'vatreturn', label: 'VAT Return' },
      { key: 'fatbari', id: 'fatbari', label: 'Nepal Fatbari (IRD registers)' },
      { key: 'annex13', id: 'annex13', label: 'Annex 13 (party schedule)' },
      { key: 'confirmation', id: 'confirmation', label: 'Confirmation Letter' },
      { key: 'tds', id: 'tds', label: 'TDS Register' },
      { key: 'interest', id: 'interest', label: 'Interest on Overdue Bills' },
      { key: 'costcentres', id: 'costcentres', label: 'Cost Centres' },
    ] },
    { key: 'multiprint', id: 'multiprint', label: 'Multi Account Printing' },
  ] },
  { key: 'og-salesmen', id: 'og-salesmen', label: 'Salesmen' },
  { key: 'people', id: 'people', label: 'People', action: 'people' },
  { key: 'og-field', id: 'og-field', label: 'Field sales' },
  { key: 'og-hit', id: 'og-hit', label: 'Hit' },
  { key: 'og-reports', id: 'og-reports', label: 'Reports' },
  { key: 'company', id: 'company', label: 'Company', hotkey: 'Alt+K' },

];

/** Every screen entry in the tree (for the Ctrl+K search) */
const NAV_LEAVES = (() => { const out = []; const walk = (ns) => ns.forEach((n) => (n.children ? walk(n.children) : out.push(n))); walk(NAV); return out; })();

/** The tree with only what this role can open; folders left empty are dropped */
function visibleNav(allowed, nodes = NAV) {
  const out = [];
  for (const n of nodes) {
    if (n.children) { const kids = visibleNav(allowed, n.children); if (kids.length) out.push({ ...n, children: kids }); }
    else if (allowed(n.id)) out.push(n);
  }
  return out;
}

/** Is this leaf the screen being shown? (Stock Items vs Stock Groups share a screen, told apart by tab) */
const isOn = (n, cur) => {
  if (n.id !== cur.screen) return false;
  if (n.id === 'inventory') return (cur.params?.tab || 'items') === n.params.tab;
  if (n.id === 'voucher') return (cur.params?.type === 'stock_journal') === (n.params.type === 'stock_journal');
  if (n.id === 'og-foc') return (cur.params?.start || 'stock') === n.params.start;
  if (n.id === 'og-reports' && n.params?.report) return cur.params?.report === n.params.report;
  if (n.id === 'og-sales' || n.id === 'og-purchase') return (cur.params?.start || (n.id === 'og-sales' ? 'sales' : 'orders')) === n.params.start;
  return true;
};

/** Folder keys leading to the first leaf that is on */
function pathTo(nodes, cur, trail = []) {
  for (const n of nodes) {
    if (n.children) { const p = pathTo(n.children, cur, [...trail, n.key]); if (p) return p; }
    else if (isOn(n, cur)) return [...trail, n.key];
  }
  return null;
}

/** TallyPrime's Gateway of Tally letters, on the Cockpit (the home screen) */
const GATEWAY_LETTERS = {
  c: ({ go, setMastersMode }) => { setMastersMode('alter'); go('ledgers'); }, // Create
  a: ({ go, setMastersMode }) => { setMastersMode('alter'); go('ledgers'); }, // Alter
  h: ({ go }) => go('groups'), // Chart of Accounts
  v: ({ nav }) => nav.go('voucher', { type: 'sales' }), // Vouchers
  k: ({ go }) => go('daybook'), // Day Book
  n: ({ showToast }) => showToast('Banking isn’t in Karobar Khata yet', 'warn'), // Banking
  b: ({ go }) => go('bs'), // Balance Sheet
  p: ({ go }) => go('pl'), // Profit & Loss A/c
  s: ({ go }) => go('stocksummary'), // Stock Summary
  r: ({ go }) => go('ratios'), // Ratio Analysis
  d: ({ toggle, open, setMenuId }) => { if (!open.has('reports')) toggle('reports', true); setMenuId('display'); }, // Display More Reports
};

/** On the Gateway the letter that opens an item is underlined, as in TallyPrime (only where the letter is in its name) */
function gwLabel(n, atHome) {
  if (!atHome || !n.gw) return n.label;
  const i = n.label.toLowerCase().indexOf(n.gw.toLowerCase());
  if (i < 0) return n.label;
  return <>{n.label.slice(0, i)}<u className="gw">{n.label[i]}</u>{n.label.slice(i + 1)}</>;
}

const ACCOUNTS_SCREENS = new Set(['voucher', 'daybook', 'ledger', 'tb', 'pl', 'bs', 'ledgers', 'ledger-edit', 'groups', 'cashbank', 'monthly', 'ratios',
  'registers', 'outstandings', 'groupsummary', 'groupvouchers', 'fatbari', 'annex13', 'confirmation', 'multiprint', 'vtypes', 'multiledgers', 'multigroups', 'currencies', 'og-money', 'bankreco', 'vatreturn', 'tds', 'interest', 'costcentres']);
const NAV_OPEN_KEY = 'kk.navOpen';
const DEFAULT_OPEN = ['purchase', 'sales', 'transactions', 'reports'];

function Shell() {
  const { book, current, stack, nav, period, toast, closeCompany, error, setError, workDate, lock, secured, periodAuto, dateAuto, showToast, setMastersMode } = useApp();
  // the accounts (vouchers, day book, ledgers, books) are for the owner, supervisor and accountant; billing, store and
  // salesmen work on the business screens. Cash sales' receipts, purchase entries and the rest show there for them.
  const { user: ogUser } = useStore();
  const accountsOk = !ogUser || ['Owner', 'Supervisor', 'Accountant'].includes(ogUser.role);
  // Inventory Intelligence is for the owner and the supervisor (the cloud refuses anyone else as well)
  const intelOk = !ogUser || ['Owner', 'Supervisor'].includes(ogUser.role);
  const allowed = (screen) => (accountsOk || !ACCOUNTS_SCREENS.has(screen)) && (screen !== 'og-intel' || intelOk) && (!SCREEN_NEEDS[screen] || book.can(SCREEN_NEEDS[screen]));
  // "open Inventory Intelligence" from a vendor, a part, the stock or the cockpit (inventory/open.js)
  useEffect(() => {
    const h = (e) => { if (intelOk) nav.go('og-intel', { ...(e.detail || {}), v: Date.now() }); };
    window.addEventListener(INTEL_EVENT, h);
    return () => window.removeEventListener(INTEL_EVENT, h);
  }, [intelOk, nav]);
  const [palette, setPalette] = useState(false);
  // Gateway-style menu: folders open and close; on the dashboard, arrows walk what is open,
  // → / ← open and close a folder, Enter opens a screen or toggles a folder.
  const people = usePeople();
  const tree = visibleNav((id) => (id === 'people' ? people.can : allowed(id)));
  const [open, setOpen] = useState(() => { try { const v = JSON.parse(localStorage.getItem(NAV_OPEN_KEY)); if (Array.isArray(v)) return new Set(v); } catch { /* first run */ } return new Set(DEFAULT_OPEN); });
  const saveOpen = (next) => { setOpen(next); try { localStorage.setItem(NAV_OPEN_KEY, JSON.stringify([...next])); } catch { /* not kept */ } };
  const toggle = (key, to) => { const next = new Set(open); (to ?? !next.has(key)) ? next.add(key) : next.delete(key); saveOpen(next); };
  // what is visible, in order, for the arrow keys
  const menu = [];
  const flat = (ns, depth) => ns.forEach((n) => { menu.push({ ...n, depth }); if (n.children && open.has(n.key)) flat(n.children, depth + 1); });
  flat(tree, 0);
  const [menuId, setMenuId] = useState('voucher');
  useEffect(() => {
    // follow the screen: open its folders and mark it, so Esc, ↓, Enter goes to the next one
    if (current.screen === 'home') return;
    const p = pathTo(tree, current);
    if (!p) return;
    const missing = p.slice(0, -1).filter((k) => !open.has(k));
    if (missing.length) saveOpen(new Set([...open, ...missing]));
    setMenuId(p[p.length - 1]);
  }, [current.screen, JSON.stringify(current.params || {})]); // eslint-disable-line react-hooks/exhaustive-deps
  const atHome = current.screen === 'home';
  // the side menu opens and closes from the three-line button at the top left (on every screen); the screen narrows
  // beside it, and the choice is remembered
  const [navPop, setNavPopRaw] = useState(() => { try { return localStorage.getItem('kk.navPinned') !== '0'; } catch { return true; } });
  const setNavPop = (fn) => setNavPopRaw((x) => { const v = typeof fn === 'function' ? fn(x) : fn; try { localStorage.setItem('kk.navPinned', v ? '1' : '0'); } catch { /* not kept */ } return v; });
  // on a phone the menu lies over the screen instead (there's no room beside it): closed at first, closed again after
  // a pick or a tap outside it
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia('(max-width: 900px)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return undefined;
    const mq = matchMedia('(max-width: 900px)'), on = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  const [phoneNav, setPhoneNav] = useState(false);
  useEffect(() => { setPhoneNav(false); }, [current.screen, JSON.stringify(current.params || {})]); // eslint-disable-line react-hooks/exhaustive-deps
  const navShown = narrow ? phoneNav : navPop;
  const toggleNav = () => (narrow ? setPhoneNav((x) => !x) : setNavPop((x) => !x));
  const openMenu = (n) => (n.action === 'people' ? people.open() : n.id === 'home' ? nav.home() : nav.go(n.id, n.params || {}));
  const scrollTo = (key) => document.querySelector(`.nav-item[data-key="${key}"]`)?.scrollIntoView({ block: 'nearest' });
  const stepMenu = (dir) => (e) => {
    if (e.target.matches('input, select, textarea')) return false;
    const i = Math.max(0, menu.findIndex((n) => n.key === menuId));
    const next = menu[Math.min(menu.length - 1, Math.max(0, i + dir))];
    setMenuId(next.key);
    scrollTo(next.key);
  };
  const hiNode = () => menu.find((x) => x.key === menuId);
  useHotkeys({
    ArrowDown: stepMenu(1),
    ArrowUp: stepMenu(-1),
    Home: stepMenu(-999),
    End: stepMenu(999),
    ArrowRight: (e) => { if (e.target.matches('input, select, textarea')) return false; const n = hiNode(); if (!n?.children) return false; toggle(n.key, true); },
    ArrowLeft: (e) => {
      if (e.target.matches('input, select, textarea')) return false;
      const n = hiNode();
      if (n?.children && open.has(n.key)) { toggle(n.key, false); return; }
      // on a screen or a closed folder: go up to the folder it is in
      const i = menu.indexOf(n);
      for (let j = i - 1; j >= 0; j--) if (menu[j].children && menu[j].depth < (n?.depth ?? 0)) { setMenuId(menu[j].key); scrollTo(menu[j].key); return; }
      return false;
    },
    // TallyPrime's Gateway letters: one key, no Alt, while on the Gateway (the Cockpit)
    ...Object.fromEntries(Object.entries(GATEWAY_LETTERS).map(([letter, run]) => [letter, (e) => {
      if (e.target.matches('input, select, textarea')) return false;
      run({ go, nav, toggle, open, setMenuId, setMastersMode, showToast });
    }])),
    Enter: (e) => {
      if (e.target.matches('input, select, textarea, button, a')) return false;
      const n = hiNode();
      if (!n) return;
      if (n.children) toggle(n.key);
      else openMenu(n);
    },
  }, { enabled: atHome });
  const [periodOpen, setPeriodOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);

  const go = (id, params = {}) => { if (current.screen !== id && allowed(id)) nav.go(id, params); };
  useEffect(() => {
    const open = () => setPalette(true);
    window.addEventListener('kk:goto', open);
    return () => window.removeEventListener('kk:goto', open);
  }, []);
  // TallyPrime's keys, everywhere. Screens add their own on top (a voucher's F2 is its date).
  const soon = (what) => () => showToast(`${what} isn’t in Karobar Khata yet`, 'warn');
  const printNow = () => { try { printScreen(); } catch (e) { showToast(e.message, 'warn'); } };
  const voucherKeys = Object.fromEntries(Object.entries(VOUCHER_TYPES).filter(([, v]) => v.key).map(([k, v]) => [v.key, () => {
    if (!book.kindsInUse().includes(k)) { showToast(`${v.label} is switched off in Voucher Types`, 'warn'); return; }
    nav.go('voucher', { type: k });
  }]));
  const findOnScreen = () => {
    const el = document.querySelector('.content .screen input[type=search], .content .screen .toolbar input, .content .screen input[placeholder*="earch"]');
    if (!el) return false;
    el.focus(); el.select?.();
  };
  useHotkeys({
    ...voucherKeys,
    'Ctrl+F4': soon('Payroll'),
    F10: () => nav.go('voucher', { type: current.screen === 'voucher' ? current.params?.type || 'sales' : 'sales', more: true }),
    // Go To (and the old Ctrl+K)
    'Alt+g': () => setPalette(true), 'Ctrl+g': () => setPalette(true), 'Ctrl+k': () => setPalette(true),
    'Ctrl+p': printNow, 'Alt+p': printNow,
    'Alt+e': () => window.dispatchEvent(new Event('kk:export')), 'Ctrl+e': () => window.dispatchEvent(new Event('kk:export')),
    F1: () => window.dispatchEvent(new CustomEvent('kk:help', { detail: 'help' })),
    'Ctrl+F1': () => window.dispatchEvent(new CustomEvent('kk:help', { detail: 'help' })),
    F2: () => setPeriodOpen(true), 'Alt+F2': () => setPeriodOpen(true),
    F3: closeCompany, 'Alt+F3': closeCompany, 'Ctrl+F3': closeCompany,
    F11: () => go('company'), 'Alt+k': () => go('company'), 'Alt+y': () => go('company'),
    'Alt+o': () => go('import'),
    'Alt+m': soon('Sharing by e-mail'), 'Ctrl+m': soon('Sharing by e-mail'), 'Ctrl+Alt+w': soon('Sharing on WhatsApp'), 'Alt+z': soon('Exchanging company data'),
    'Alt+s': () => go('stocksummary'),
    'Ctrl+f': findOnScreen, 'Alt+f': findOnScreen,
    'Alt+h': () => nav.home(),
    'Ctrl+q': () => (stack.length > 1 ? nav.back() : false),
    Escape: () => (stack.length > 1 ? nav.back() : false),
  }, { prio: 0 });

  // when a menu item has focus (Tab), arrows move between items
  const navKeys = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault(); e.stopPropagation();
    const items = [...e.currentTarget.parentElement.querySelectorAll('.nav-item')];
    items[items.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  };
  const Screen = allowed(current.screen) ? (SCREENS[current.screen] || Home) : NotAllowed;
  const company = book.company();

  return (
    <div className={'shell' + (narrow ? (phoneNav ? ' nav-over' : ' nav-shut') : navPop ? ' nav-pop' : ' nav-shut')}>
      {narrow && phoneNav && <div className="nav-veil no-print" onClick={() => setPhoneNav(false)} />}
      <button className={'nav-tab no-print' + (navShown ? ' open' : '')} onClick={toggleNav} aria-expanded={navShown} aria-label={navShown ? 'Hide the menu' : 'Show the menu'} title="Menu">
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg></button>
      <aside className="sidebar" aria-hidden={!navShown}>
        <div className="side-top">
        <div className="brand"><Logo variant="onDark" size={28} /> Karobar Khata</div>
        <div className="company-card">
          <span className="ellipsis" title={company.name}>{company.name}</span>
          <span className="muted small">FY {fyOf(period.to)}</span>
          <button className="company-switch" onClick={closeCompany} title="Save this company and go back to the company list">⇄ Change company</button>
        </div>
        <button className="palette-hint top" onClick={() => setPalette(true)}>Go To <kbd>Alt+G</kbd></button>
        </div>
        <nav aria-label="Main">
          {menu.map((n) => n.children ? (
            <button key={n.key} data-key={n.key} className={`nav-item nav-folder depth-${n.depth} ${atHome && menuId === n.key ? 'hi' : ''}`} aria-expanded={open.has(n.key)}
              onClick={(e) => { e.currentTarget.blur(); setMenuId(n.key); toggle(n.key); }} onKeyDown={navKeys}>
              <span><span className="chev">{open.has(n.key) ? '▾' : '▸'}</span>{gwLabel(n, atHome)}</span>
            </button>
          ) : (
            <button key={n.key} data-key={n.key} className={`nav-item depth-${n.depth} ${isOn(n, current) ? 'on' : ''} ${atHome && menuId === n.key ? 'hi' : ''}`}
              onClick={(e) => { e.currentTarget.blur(); setMenuId(n.key); openMenu(n); }} onKeyDown={navKeys}>
              <span>{gwLabel(n, atHome)}</span>{n.hotkey && <kbd>{n.hotkey}</kbd>}
            </button>
          ))}
        </nav>
      </aside>

      {people.modal}
      <main className="main">
        {IS_DEMO && <div className="demo-bar">Web demo · data stays in this browser · the desktop app keeps company files on your computer</div>}
        <ButtonBar />
        <header className="topbar">
          <div className="crumbs">
            {stack.length > 1 && <button className="ghost small" onClick={nav.back}>← Back <Kbd>Esc</Kbd></button>}
          </div>
          <div className="topbar-right">
            <ThemeToggle />
            <CloudChip />
            {book.user && (
              <span className="user-chip">
                <strong>{book.user.username}</strong> {ROLES[book.user.role].label}
                {secured && <button className="ghost small" onClick={lock} title="Lock now; a password is needed to come back">Lock</button>}
              </span>
            )}
            <button className="period-btn" onClick={() => setPeriodOpen(true)}>
              <span className="muted small">Current Period</span> {toBS(period.from)} → {toBS(period.to)}
              <AutoTag auto={periodAuto} /> <Kbd>Alt+F2</Kbd>
            </button>
            <button className="period-btn" onClick={() => setDateOpen(true)} title="Date new vouchers start on">
              <span className="muted small">Current Date</span> {toBSDay(workDate, true)} <AutoTag auto={dateAuto} />
            </button>
          </div>
        </header>
        {error && <div className="error banner" role="alert">{error} <button className="link" onClick={() => setError(null)}>dismiss</button></div>}
        <div className="print-head">
          <strong>{book.company().name}</strong>
          <span>{[book.company().address, book.company().pan && `PAN ${book.company().pan}`].filter(Boolean).join(' · ')}</span>
          <span>Printed {toBSDay(todayIso())} <span className="print-brand">· <Logo variant="mono" size={10} /> Karobar Khata</span></span>
        </div>
        <div className="content">
          <ScreenGuard key={stack.length + current.screen + JSON.stringify(current.params || {})} name={current.screen} onBack={() => nav.back()}>
            <Screen params={current.params || {}} />
          </ScreenGuard>
        </div>
      </main>

      {palette && <Palette onClose={() => setPalette(false)} people={people} />}
      {periodOpen && <PeriodModal onClose={() => setPeriodOpen(false)} />}
      {dateOpen && <CurrentDateModal onClose={() => setDateOpen(false)} />}
      {toast && <div className={`toast ${toast.kind}`} role="status">{toast.msg}</div>}
      <OgPortal />
      <OgCompanyBridge />
    </div>
  );
}

function Palette({ onClose, people }) {
  const { book, nav, closeCompany } = useApp();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const items = useMemo(() => {
    const cmds = [
      ...Object.entries(VOUCHER_TYPES).map(([k, v]) => ({ label: `${v.label} voucher`, hint: v.key, run: () => nav.go('voucher', { type: k }) })),
      ...book.voucherTypes({ activeOnly: true }).filter((t) => !t.system).map((t) => ({ label: `${t.name} voucher`, hint: t.prefix, run: () => nav.go('voucher', { type: t.base, vtypeId: t.id }) })),
      ...NAV_LEAVES.filter((n) => !n.action && n.id !== 'voucher' && n.key !== 'vtypes-inv' && (!SCREEN_NEEDS[n.id] || book.can(SCREEN_NEEDS[n.id]))).map((n) => ({ label: n.label, hint: n.hotkey, run: () => (n.id === 'home' ? nav.home() : nav.go(n.id, n.params || {})) })),
      ...(people?.can ? [{ label: 'People (logins)', run: people.open }] : []),
      { label: 'Create ledger', hint: 'Alt+C', run: () => nav.go('ledger-edit', {}) },
      { label: 'Switch company', run: closeCompany },
    ];
    const ledgers = book.can('reports.view') ? book.ledgers().map((l) => ({ label: l.name, hint: 'ledger', run: () => nav.go('ledger', { ledgerId: l.id }) })) : [];
    const needle = q.trim().toLowerCase();
    const all = [...cmds, ...ledgers];
    if (!needle) return cmds;
    return all.filter((i) => i.label.toLowerCase().includes(needle)).sort((a, b) => a.label.toLowerCase().indexOf(needle) - b.label.toLowerCase().indexOf(needle)).slice(0, 30);
  }, [book, nav, closeCompany, q]);
  const run = (i) => { onClose(); items[i]?.run(); };
  return (
    <Modal title="Go to" onClose={onClose} width={560}>
      <input className="palette-input" aria-label="Search commands and ledgers" placeholder="Type a report, voucher or ledger name…" value={q} autoFocus
        onChange={(e) => { setQ(e.target.value); setHi(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, items.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          if (e.key === 'Enter') { e.preventDefault(); run(hi); }
        }} />
      <div className="palette-list">
        {items.map((it, i) => (
          <button key={`${it.label}-${i}`} className={`palette-item ${i === hi ? 'hi' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => run(i)}>
            <span>{it.label}</span>{it.hint && <span className="muted small">{it.hint}</span>}
          </button>
        ))}
        {!items.length && <div className="muted pad">Nothing matches.</div>}
      </div>
    </Modal>
  );
}

function AutoTag({ auto }) {
  return auto
    ? <span className="auto-tag" title="Follows today by itself">auto</span>
    : <span className="auto-tag changed" title="You changed this. Open it and choose Automatic to follow today again">changed</span>;
}

function PeriodModal({ onClose }) {
  const { period, setPeriod, book, periodAuto, autoPeriod } = useApp();
  const [from, setFromS] = useState(period.from);
  const [to, setToS] = useState(period.to);
  // refs: Enter in the To box commits the date and applies in the same keypress
  const fromRef = useRef(period.from), toRef = useRef(period.to);
  const setFrom = (v) => { fromRef.current = v; setFromS(v); };
  const setTo = (v) => { toRef.current = v; setToS(v); };
  const [err, setErr] = useState('');
  const apply = (f = fromRef.current, t = toRef.current) => {
    if (f > t) { setErr('From must be on or before To.'); return; }
    setPeriod({ from: f, to: t });
    onClose();
  };
  const books = book.company().books_from;
  const clamp = (d) => (d < books ? books : d);
  const today = todayIso();
  const fy = fyRange(fyOf(today));
  const month = bsMonthRange(today);
  const lastFy = fyRange(fyOf(addDays(fy.from, -1)));
  return (
    <Modal title="Change period" onClose={onClose} width={480}>
      <div className="form" data-nav onKeyDown={(e) => { if (e.key === 'Enter' && e.target.closest('.to-field')) { e.preventDefault(); e.target.blur(); setTimeout(() => apply(), 0); } }}>
        <div className="row2">
          <label>From (BS)<DateInput value={from} onChange={setFrom} /></label>
          <label className="to-field">To (BS)<DateInput value={to} onChange={setTo} /></label>
        </div>
        <div className="chips">
          <button className={periodAuto ? 'on' : ''} onClick={() => { autoPeriod(); onClose(); }} title="This fiscal year up to today, moving forward every day">Automatic (this FY to today)</button>
          <button onClick={() => apply(clamp(month.from), today)}>This month</button>
          <button onClick={() => apply(today, today)}>Today</button>
          <button onClick={() => apply(clamp(lastFy.from), lastFy.to)}>Last FY</button>
        </div>
        <p className="muted small">{toBSLong(from)} to {toBSLong(to)}. {periodAuto ? 'Now automatic: it moves to today each day.' : 'A period you set stays fixed until you choose Automatic.'}</p>
        {err && <div className="error">{err}</div>}
        <div className="actions"><button className="primary" onClick={() => apply()}>Apply</button></div>
      </div>
    </Modal>
  );
}

function Ask() {
  const { ask, setAsk } = useApp();
  if (!ask) return null;
  const done = (v) => { setAsk(null); ask.resolve(v); };
  return (
    <Modal title="Please confirm" onClose={() => done(false)} width={440}>
      <p style={{ marginTop: 0 }}>{ask.message}</p>
      <div className="actions">
        <button className="ghost" onClick={() => done(false)}>No <Kbd>Esc</Kbd></button>
        <button className="primary" autoFocus onClick={() => done(true)}>{ask.ok} <Kbd>Enter</Kbd></button>
      </div>
    </Modal>
  );
}

function CurrentDateModal({ onClose }) {
  const { workDate, setWorkDate, showToast, dateAuto, autoDate } = useApp();
  const [d, setD] = useState(workDate);
  const dRef = useRef(workDate); // Enter commits the date field and applies in the same keypress
  const pick = (v) => { dRef.current = v; setD(v); };
  const apply = (v = dRef.current) => { setWorkDate(v); showToast(`New vouchers will start on ${toBSDay(v)}`); onClose(); };
  return (
    <Modal title="Change Current Date" onClose={onClose} width={420}>
      <div className="form" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur?.(); setTimeout(() => apply(), 0); } }}>
        <label>Current Date (BS)<DateInput value={d} onChange={pick} /></label>
        <p style={{ margin: 0, fontWeight: 600 }}>{toBSDay(d)}</p>
        <p className="muted small">
          Every new voucher starts on this date. {dateAuto ? 'Now automatic: it is always today, even past midnight.' : 'A date you set stays until you choose Automatic or reopen the company.'}
        </p>
        <div className="actions">
          <button className="ghost" onClick={() => { autoDate(); showToast('Current Date follows today again'); onClose(); }}>Automatic (today)</button>
          <button className="primary" onClick={() => apply()}>Apply</button>
        </div>
      </div>
    </Modal>
  );
}

function NotAllowed() {
  const { book } = useApp();
  return <div className="screen"><div className="empty">Your role ({ROLES[book.user?.role]?.label}) can’t open this screen.</div></div>;
}

function Root() {
  const { book } = useApp();
  return <>{book ? <Shell /> : <Companies />}<Ask /></>;
}

export default function App() {
  return (
    <AppProvider>
      <Root />
    </AppProvider>
  );
}

/**
 * If a screen breaks, show what went wrong on that screen instead of a blank app.
 * The company stays open and saved; Back (Esc) goes to the last screen.
 */
class ScreenGuard extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('Karobar Khata screen error', error, info?.componentStack); } // eslint-disable-line no-console
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const text = `${this.props.name}: ${error.message}\n${(error.stack || '').split('\n').slice(1, 4).join('\n')}`;
    return (
      <div className="screen screen-error" role="alert">
        <h1>This screen ran into a problem</h1>
        <p>Your company is still open and nothing you saved is lost. Go back and try again; if it happens again, send this message to support:</p>
        <pre className="error-text">{text}</pre>
        <div className="actions">
          <button className="primary" onClick={this.props.onBack}>← Back</button>
          <button className="ghost" onClick={() => { try { navigator.clipboard.writeText(text); } catch { /* not allowed here */ } }}>Copy message</button>
        </div>
      </div>
    );
  }
}
