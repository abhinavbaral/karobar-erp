// Electron main process: window, app:// protocol, and company file storage.
const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu } = require('electron');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { tallyRequest } = require('./tally.cjs');

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const DIST = path.join(__dirname, '..', 'dist');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// ---------- storage: one .kkdb (SQLite) file per company ----------
const dataDir = () => {
  const d = path.join(app.getPath('documents'), 'Karobar Khata');
  fs.mkdirSync(path.join(d, 'backups'), { recursive: true });
  return d;
};
const indexFile = () => path.join(dataDir(), 'companies.json');
const fileOf = (id) => {
  if (!/^[a-z0-9]+$/i.test(id)) throw new Error('Bad company id');
  return path.join(dataDir(), `${id}.kkdb`);
};
const readIndex = () => {
  try { return JSON.parse(fs.readFileSync(indexFile(), 'utf8')); } catch { return []; }
};
const writeAtomic = (file, data) => {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
};

ipcMain.handle('kk:list', () => readIndex().filter((c) => fs.existsSync(fileOf(c.id))));

ipcMain.handle('kk:read', (_e, id) => {
  const f = fileOf(id);
  return fs.existsSync(f) ? new Uint8Array(fs.readFileSync(f)) : null;
});

ipcMain.handle('kk:write', (_e, meta, bytes) => {
  const f = fileOf(meta.id);
  // one automatic copy per company per day, before the first save of the day
  const stamp = new Date().toISOString().slice(0, 10);
  const daily = path.join(dataDir(), 'backups', `${meta.id}-${stamp}.kkdb`);
  if (fs.existsSync(f) && !fs.existsSync(daily)) fs.copyFileSync(f, daily);
  writeAtomic(f, Buffer.from(bytes));
  // once a company is encrypted, no unencrypted copy of it may stay in the daily backups
  if (Buffer.from(bytes.slice(0, 8)).toString('latin1') === 'LKVAULT1') {
    const dir = path.join(dataDir(), 'backups');
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith(`${meta.id}-`)) continue;
      const p = path.join(dir, name);
      const fd = fs.openSync(p, 'r');
      const head = Buffer.alloc(8);
      fs.readSync(fd, head, 0, 8, 0);
      fs.closeSync(fd);
      if (head.toString('latin1') !== 'LKVAULT1') writeAtomic(p, Buffer.from(bytes));
    }
  }
  const idx = readIndex().filter((c) => c.id !== meta.id);
  idx.push({ id: meta.id, name: meta.name, openedAt: meta.openedAt, lastEntry: meta.lastEntry || null, secured: !!meta.secured });
  writeAtomic(indexFile(), JSON.stringify(idx, null, 2));
  return true;
});

ipcMain.handle('kk:remove', async (_e, id) => {
  const f = fileOf(id);
  if (fs.existsSync(f)) await shell.trashItem(f); // to the Recycle Bin, not gone for good
  // its daily backups go too, also to the Recycle Bin
  const dir = path.join(dataDir(), 'backups');
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(`${id}-`)) await shell.trashItem(path.join(dir, name));
  }
  writeAtomic(indexFile(), JSON.stringify(readIndex().filter((c) => c.id !== id), null, 2));
  return true;
});

ipcMain.handle('kk:export', async (e, name, bytes) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, {
    title: 'Save backup', defaultPath: path.join(app.getPath('documents'), name),
    filters: [{ name: 'Karobar Khata company', extensions: ['kkdb'] }],
  });
  if (r.canceled || !r.filePath) return false;
  writeAtomic(r.filePath, Buffer.from(bytes));
  return true;
});

ipcMain.handle('kk:import', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, {
    title: 'Restore backup', properties: ['openFile'],
    filters: [{ name: 'Karobar Khata company', extensions: ['kkdb'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return new Uint8Array(fs.readFileSync(r.filePaths[0]));
});

ipcMain.handle('kk:dataDir', () => dataDir());
// Tally running on this computer (Import → From Tally)
ipcMain.handle('kk:tally', (_e, port, xml) => tallyRequest(port, xml));

// ---------- printing ----------
// A document is written to a temporary file and opened in a hidden window with scripts off,
// then printed (system dialog) or turned into a PDF.
async function hiddenDocument(html) {
  const file = path.join(os.tmpdir(), `karobar-khata-print-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(file, html, 'utf8');
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } });
  try {
    await w.loadFile(file);
  } finally {
    fs.rm(file, () => {});
  }
  return w;
}

ipcMain.handle('kk:print', async (_e, html) => {
  const w = await hiddenDocument(html);
  return new Promise((resolve) => {
    w.webContents.print({ silent: false, printBackground: true }, (ok, reason) => {
      w.destroy();
      resolve(ok || reason === 'cancelled');
    });
  });
});

ipcMain.handle('kk:pdf', async (e, html, name) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, {
    title: 'Save as PDF', defaultPath: path.join(app.getPath('documents'), `${name || 'document'}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return false;
  const w = await hiddenDocument(html);
  try {
    const pdf = await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
    writeAtomic(r.filePath, pdf);
  } finally {
    w.destroy();
  }
  return true;
});

// ---------- window ----------
function createWindow() {
  const win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1024, minHeight: 640,
    title: 'Karobar Khata', backgroundColor: '#f6f4ee', show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });

  // links open in the real browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://') && !(DEV_URL && url.startsWith(DEV_URL))) e.preventDefault();
  });

  // let the page save before the window closes
  let flushed = false;
  win.on('close', (e) => {
    if (flushed) return;
    e.preventDefault();
    win.webContents.send('kk:flush');
    setTimeout(() => { flushed = true; win.close(); }, 3000); // never hang on close
  });
  ipcMain.once('kk:flushed', () => { flushed = true; win.close(); });

  if (DEV_URL) {
    win.loadURL(DEV_URL);
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadURL('app://karobar/index.html');
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null); // frees F-keys and Alt for the app's own shortcuts
  protocol.handle('app', async (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST)) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    // the one inline script the Inventory Intelligence page has (its data loader), allowed by its hash, so the page
    // stays exactly as the module ships it. If that script ever changes, put the new hash here (the page shows DEMO then).
    headers.set('Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-PemV4yukHgY4q9HnXRb+YhO73+D0r098vb9DmO7mZKc='; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'");
    if (file.endsWith('.wasm')) headers.set('Content-Type', 'application/wasm');
    return new Response(res.body, { status: res.status, headers });
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
