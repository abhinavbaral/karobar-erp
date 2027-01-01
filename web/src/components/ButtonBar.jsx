// The bar across the top: Print, Export, Keyboard, Control Centre, Help.
// It works on whatever screen is open. (Tally's keys for these come with the rest of the Tally keys.)
import { useEffect, useState } from 'react';
import { useApp } from '../state/app.jsx';
import { Modal, Kbd } from './ui.jsx';
import { useHotkeys } from './keys.js';
import { printScreen, savePdf, canSavePdf } from '../print/printer.js';
import { todayIso, toBS } from '../lib/nepdate.js';

const screenTitle = () => document.querySelector('.content .screen h1')?.textContent?.trim() || 'Karobar Khata';
const fileName = (book) => `${book.company().name} - ${screenTitle()} - ${toBS(todayIso())}`.replace(/[\\/:*?"<>|]+/g, ' ');

/** The tables on screen as CSV (Excel opens it); hidden and print-only parts left out */
export function screenTablesCsv(root = document.querySelector('.content')) {
  const q = (s) => {
    // no folder arrows; amounts without lakh commas, so Excel reads them as numbers
    let t = String(s ?? '').replace(/[▸▾]/g, '').replace(/\s+/g, ' ').trim();
    if (/^-?[\d,]+(\.\d+)?( (Dr|Cr))?$/.test(t)) t = t.replace(/,/g, '');
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const tables = [...(root?.querySelectorAll('table') || [])].filter((t) => t.offsetParent !== null || t.closest('.screen'));
  const out = [];
  for (const t of tables) {
    const caption = t.closest('.card')?.querySelector('h2, h3')?.textContent;
    if (caption) out.push(q(caption));
    for (const tr of t.querySelectorAll('tr')) {
      const cells = [...tr.children].filter((c) => !c.closest('.no-print'));
      const vals = cells.flatMap((c) => {
        // a form control in a cell (a grid in alter mode) gives its value
        const input = c.querySelector('input:not([type=checkbox]), select');
        const text = input ? (input.tagName === 'SELECT' ? input.options[input.selectedIndex]?.text : input.value) : c.innerText;
        const span = Number(c.getAttribute('colspan') || 1);
        return [q(text), ...Array(span - 1).fill('')];
      });
      if (vals.some((v) => v !== '')) out.push(vals.join(','));
    }
    out.push('');
  }
  return out.join('\r\n').trim();
}

/** The screen as a printable page, with the app's own styles, for saving as PDF */
function screenHtml() {
  let css = '';
  for (const sheet of document.styleSheets) {
    try { css += [...sheet.cssRules].map((r) => r.cssText).join('\n'); } catch { /* another origin */ }
  }
  const head = document.querySelector('.print-head')?.outerHTML || '';
  const body = document.querySelector('.content')?.innerHTML || '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${screenTitle()}</title><style>${css}</style></head><body><div class="main"><div class="content">${head}${body}</div></div></body></html>`;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type })); // BOM so Excel reads Nepali/₹ right
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ButtonBar() {
  const { book, nav, showToast, current } = useApp();
  // one arrow at the bottom right: on a voucher its key panel holds Shortcuts and Help too; elsewhere this arrow opens them
  const onVoucher = current?.screen === 'voucher';
  const [exporting, setExporting] = useState(false);
  const [help, setHelp] = useState(null); // 'keys' | 'help'
  const [barOpen, setBarOpen] = useState(false); // Shortcuts and Help sit behind the arrow at the top; their keys always work
  const print = () => { try { printScreen(); } catch (e) { showToast(e.message, 'warn'); } };
  const exportCsv = () => {
    const csv = screenTablesCsv();
    if (!csv) { showToast('There is no table on this screen to export.', 'warn'); return; }
    download(`${fileName(book)}.csv`, csv, 'text/csv;charset=utf-8');
    showToast('Exported for Excel');
  };
  const exportPdf = async () => {
    if (!canSavePdf()) { showToast('In the print window, choose “Save as PDF” as the printer.'); print(); return; }
    try { if (await savePdf(screenHtml(), fileName(book))) showToast('Saved as PDF'); } catch (e) { showToast(e.message, 'warn'); }
  };
  // Alt+E / Ctrl+E and F1 come from the app's keys
  useEffect(() => {
    const ex = () => setExporting((x) => !x);
    const hp = (e) => setHelp(e.detail || 'help');
    const sc = () => setBarOpen(true);
    window.addEventListener('kk:export', ex);
    window.addEventListener('kk:help', hp);
    window.addEventListener('kk:shortcuts', sc);
    return () => { window.removeEventListener('kk:export', ex); window.removeEventListener('kk:help', hp); window.removeEventListener('kk:shortcuts', sc); };
  }, []);
  // Go To, Print, Export, Import, Control Centre and Keyboard sit in one "Shortcuts" menu; Help stays on its own.
  // Their keys work as before (Alt+E opens this menu on the export lines).
  const close = () => setExporting(false);
  const items = [
    { label: 'Go To', run: () => window.dispatchEvent(new Event('kk:goto')), keys: 'Alt+G', note: 'any screen, ledger or action' },
    { label: 'Print', run: print, keys: 'Ctrl+P', note: 'this screen' },
    { label: 'Export to Excel', run: exportCsv, keys: 'Alt+E', note: 'the tables on this screen (CSV)' },
    { label: 'Export to PDF', run: exportPdf, note: canSavePdf() ? 'save this screen' : 'through the print window' },
    { label: 'Import', run: () => nav.go('import'), keys: 'Alt+O', note: 'from Tally or Busy' },
    { label: 'Control Centre', run: () => nav.go('company'), keys: 'Alt+K', note: 'company, users, security, backup' },
    { label: 'Keyboard', run: () => setHelp('keys'), note: 'every shortcut' },
  ];
  useEffect(() => {
    if (!exporting) return;
    const out = (e) => { if (!e.target.closest?.('.bb-wrap')) { close(); setBarOpen(false); } };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    addEventListener('pointerdown', out); addEventListener('keydown', esc, true);
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', esc, true); };
  }, [exporting]);
  return (
    <>
      {!onVoucher && <button className={'bar-tab no-print' + (barOpen || exporting ? ' open' : '')} onClick={() => setBarOpen((x) => !x)} aria-expanded={barOpen || exporting} aria-label={barOpen ? 'Hide Shortcuts and Help' : 'Show Shortcuts and Help'} title="Shortcuts · Help (F1)"><span>‹</span></button>}
      <div className={'button-bar no-print' + (barOpen || exporting ? ' pop' : ' shut')} role="toolbar" aria-label="Actions">
        <div className="bb-wrap">
          <button className="bb-btn" onClick={() => setExporting((x) => !x)} aria-haspopup="menu" aria-expanded={exporting} title="Go To, Print, Export, Import, Control Centre, Keyboard">
            Shortcuts ▾
          </button>
          {exporting && (
            <div className="bb-menu bb-shortcuts" role="menu">
              {items.map((it) => (
                <button key={it.label} role="menuitem" onClick={() => { close(); setBarOpen(false); it.run(); }}>
                  <span><strong>{it.label}</strong> <span className="muted small">{it.note}</span></span>{it.keys && <Kbd>{it.keys}</Kbd>}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="bb-wrap">
          <button className="bb-btn" onClick={() => { setBarOpen(false); setHelp('help'); }} title="Help (F1)">Help<Kbd>F1</Kbd></button>
        </div>
      </div>
      {help && <HelpModal start={help} onClose={() => setHelp(null)} />}
    </>
  );
}

const KEYS = [
  ['Anywhere', [
    ['Alt+G', 'Go To: search any screen, ledger or action (Ctrl+G too)'], ['Esc / Ctrl+Q', 'Back, or close the screen'],
    ['F1 / Ctrl+F1', 'Help'], ['F2 / Alt+F2', 'Change the period (on a voucher, F2 goes to its date)'],
    ['F3 / Alt+F3', 'Change company'], ['Ctrl+F3', 'Close the company'], ['F11 / Alt+K', 'Company (Control Centre)'], ['Alt+Y', 'Company data: backup'],
    ['Ctrl+P / Alt+P', 'Print'], ['Alt+E / Ctrl+E', 'Shortcuts menu: export to Excel or PDF'], ['Alt+O', 'Import'], ['Ctrl+F / Alt+F', 'Find on the screen'],
    ['Alt+S', 'Stock Summary (on an item line: that item’s movements)'],
  ]],
  ['On the Cockpit (Gateway letters, no Alt)', [
    ['V', 'Vouchers'], ['K', 'Day Book'], ['B', 'Balance Sheet'], ['P', 'Profit & Loss'], ['S', 'Stock Summary'], ['R', 'Ratio Analysis'],
    ['D', 'Display more reports'], ['H', 'Chart of accounts (groups)'], ['C / A', 'Create / alter masters'],
    ['↑ ↓ → ← Enter', 'Move through the menu, open and close folders'],
  ]],
  ['Open a voucher', [
    ['F4', 'Contra'], ['F5', 'Payment'], ['F6', 'Receipt'], ['F7', 'Journal'], ['F8', 'Sales'], ['F9', 'Purchase'],
    ['Alt+F6', 'Credit Note'], ['Alt+F5', 'Debit Note'], ['Alt+F7', 'Stock Journal'], ['Ctrl+F7', 'Physical Stock'],
    ['Alt+F8', 'Delivery Note'], ['Alt+F9', 'Receipt Note'], ['Ctrl+F8', 'Sales Order'], ['Ctrl+F9', 'Purchase Order'],
    ['Ctrl+F6', 'Rejections In'], ['Ctrl+F5', 'Rejections Out'], ['F10', 'Other vouchers'],
  ]],
  ['In a voucher', [
    ['Ctrl+A', 'Save (Ctrl+S too)'], ['Ctrl+H', 'Change Mode: Item / Accounting Invoice / As Voucher, Single / Double Entry'], ['F2', 'Change the date'],
    ['Alt+D', 'Delete the voucher'], ['Alt+X', 'Cancel the voucher'], ['Ctrl+D', 'Remove the line the cursor is on'],
    ['Alt+2', 'Duplicate this voucher'], ['Page Up / Page Down', 'Previous / next voucher'],
    ['Ctrl+R', 'Narration from the last voucher of this type'], ['Alt+R', 'Narration from the last one for this party'],
    ['Alt+C', 'Create a ledger, item, stock group, unit or godown from its dropdown'],
    ['Ctrl+Enter', 'Alter the ledger or item highlighted in a dropdown (Alt+D there deletes it)'],
  ]],
  ['Reports and masters', [
    ['Alt+F1 / Alt+F5', 'Detailed / condensed (Trial Balance, P&L, Balance Sheet)'], ['Alt+D', 'Delete the master being altered'],
    ['Ctrl+A', 'Save a master'],
  ]],
  ['Karobar Khata’s own', [
    ['Alt+H', 'Cockpit'], ['Ctrl+K', 'Go To (same as Alt+G)'], ['Alt+B', 'Bill-wise details on a voucher'], ['Alt+V', 'VAT on / off on an invoice'],
  ]],
];

function HelpModal({ start, onClose }) {
  const { nav } = useApp();
  const [tab, setTab] = useState(start);
  useHotkeys({ Escape: onClose }, { prio: 10, block: true });
  const go = (id, params) => { onClose(); nav.go(id, params); };
  return (
    <Modal title={tab === 'keys' ? 'Keyboard' : 'Help'} onClose={onClose} width={860}>
      <div className="chips" role="tablist">
        <button className={tab === 'help' ? 'on' : ''} onClick={() => setTab('help')}>How do I…</button>
        <button className={tab === 'keys' ? 'on' : ''} onClick={() => setTab('keys')}>Keyboard shortcuts</button>
      </div>
      {tab === 'keys' ? (
        <div className="keys-help">
          {KEYS.map(([title, rows]) => (
            <section key={title}>
              <h3>{title}</h3>
              <table className="grid compact"><tbody>{rows.map(([k, what]) => <tr key={k + what}><td className="nowrap"><Kbd>{k}</Kbd></td><td>{what}</td></tr>)}</tbody></table>
            </section>
          ))}
          <p className="muted small">These follow TallyPrime. A few of Tally’s keys open things Karobar Khata doesn’t have yet (payroll, banking, e-mail); those say so.</p>
        </div>
      ) : (
        <ul className="help-list">
          <li><button className="link" onClick={() => go('voucher', { type: 'sales' })}>Make a sales bill</button> <span className="muted small">F8, pick the party, add items or lines, Ctrl+S.</span></li>
          <li><button className="link" onClick={() => go('ledgers')}>Create a ledger</button> <span className="muted small">Masters → Accounts Info → Ledgers, switch to Alter.</span></li>
          <li><button className="link" onClick={() => go('inventory', { tab: 'items' })}>Create a stock item</button> <span className="muted small">Inventory Info → Stock Items. Opening stock is quantity × rate.</span></li>
          <li><button className="link" onClick={() => go('import')}>Move from Tally or Busy</button> <span className="muted small">Import ledgers first, then vouchers, then “Check against Tally”.</span></li>
          <li><button className="link" onClick={() => go('outstandings')}>See who owes what</button> <span className="muted small">Reports → Display → Outstandings, bill by bill.</span></li>
          <li><button className="link" onClick={() => go('registers')}>VAT sales and purchase books</button> <span className="muted small">Reports → Display → Sales / Purchase Register.</span></li>
          <li><button className="link" onClick={() => go('company')}>Back up the company</button> <span className="muted small">Company → Download backup. Keep a copy off this computer.</span></li>
          <li><span>Change what a user can do</span> <span className="muted small">Company → users and roles (owner only).</span></li>
        </ul>
      )}
    </Modal>
  );
}
