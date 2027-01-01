import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';

let p;
/** Load SQLite (WebAssembly) once. Same code runs in the browser and inside Electron. */
export function getSQL() {
  if (!p) p = initSqlJs({ locateFile: () => wasmUrl });
  return p;
}
