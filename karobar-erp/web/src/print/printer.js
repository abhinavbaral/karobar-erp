// Sending documents to the printer or to a PDF file.
//   Desktop: Electron prints from a hidden window (system print dialog) and saves PDFs with a save dialog.
//   Browser: a hidden frame and the browser's own print dialog (Save as PDF is one of its printers).
import { isDesktop } from '../lib/storage.js';

/** In a sandboxed preview (like a page shown inside another app), printing is blocked. */
export const printBlocked = () => !isDesktop && window.self !== window.top;

export async function printHtml(html) {
  if (isDesktop && window.karobar.printHtml) return window.karobar.printHtml(html);
  if (printBlocked()) throw new Error('Printing is blocked in this preview. Use the desktop app, or open Karobar Khata in its own browser tab.');
  const frame = Object.assign(document.createElement('iframe'), { style: 'position:fixed;width:0;height:0;border:0;right:0;bottom:0' });
  document.body.appendChild(frame);
  frame.srcdoc = html;
  await new Promise((r) => { frame.onload = r; });
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 60000);
  return true;
}

/** Desktop only: save the document as a PDF file. -> true if saved */
export async function savePdf(html, fileName) {
  if (!isDesktop || !window.karobar.savePdf) throw new Error('Saving as PDF works in the desktop app. In a browser, print and choose “Save as PDF”.');
  return window.karobar.savePdf(html, fileName.replace(/[\\/:*?"<>|]+/g, ' ').trim());
}

/** Print what is on screen now (reports): the print stylesheet hides menus and buttons. */
export function printScreen() {
  if (printBlocked()) throw new Error('Printing is blocked in this preview. Use the desktop app, or open Karobar Khata in its own browser tab.');
  window.print();
}

export const canSavePdf = () => isDesktop && !!window.karobar?.savePdf;
