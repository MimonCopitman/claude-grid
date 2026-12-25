// Small, safe bridge between the page and the Mac app.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('claudeGridNative', {
  setBadge: (text) => ipcRenderer.send('badge', String(text || '')),
  attention: () => ipcRenderer.send('attention'),
  show: () => ipcRenderer.send('show'),
  openExternal: (url) => ipcRenderer.send('open', String(url)),
  setTheme: (pref) => ipcRenderer.send('theme', String(pref)),
  confirm: (q) => ipcRenderer.sendSync('confirm', String(q)),
  // full path of a file dragged in from Finder
  pathForFile: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  onAction: (cb) => ipcRenderer.on('action', (_e, name, arg) => cb(name, arg)),
  // ⬆ app updates: state changes come in; the banner's buttons go out ('state' | 'check' | 'restart')
  onUpdate: (cb) => ipcRenderer.on('update', (_e, st) => cb(st)),
  update: (what) => ipcRenderer.send('update', String(what)),
  // 🪟 sign in to / out of your hub, so this window also shows the other machines' sessions ('signin' | 'signout')
  hub: (what) => ipcRenderer.send('hub', String(what)),
});
