// The only bridge between the page and the computer. The page gets these functions and nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('karobar', {
  list: () => ipcRenderer.invoke('kk:list'),
  read: (id) => ipcRenderer.invoke('kk:read', id),
  write: (meta, bytes) => ipcRenderer.invoke('kk:write', meta, bytes),
  remove: (id) => ipcRenderer.invoke('kk:remove', id),
  exportBackup: (name, bytes) => ipcRenderer.invoke('kk:export', name, bytes),
  importBackup: () => ipcRenderer.invoke('kk:import'),
  dataDir: () => ipcRenderer.invoke('kk:dataDir'),
  tally: (port, xml) => ipcRenderer.invoke('kk:tally', port, xml),
  printHtml: (html) => ipcRenderer.invoke('kk:print', html),
  savePdf: (html, name) => ipcRenderer.invoke('kk:pdf', html, name),
  onFlushRequest: (fn) => {
    const h = () => fn();
    ipcRenderer.on('kk:flush', h);
    return () => ipcRenderer.removeListener('kk:flush', h);
  },
  flushed: () => ipcRenderer.send('kk:flushed'),
});
