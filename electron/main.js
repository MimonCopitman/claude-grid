// Claude Grid — macOS app shell (Electron).
// Runs the same server in-process and shows the UI in a native window.
const { app, BrowserWindow, Menu, ipcMain, shell, dialog, nativeTheme, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const updater = require('./updater');

app.setName('Claude Grid');
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let grid = null;     // server module when we host it ourselves
let quitting = false;
const PORT = Number(process.env.CLAUDE_GRID_PORT || 7681);
const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
const viewFile = () => path.join(app.getPath('userData'), 'view.json');
// "This Mac" shows only local sessions; "All Machines" opens your hub in this window.
const hubUrl = () => { try { return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude-grid', 'hub.json'), 'utf8')).url || null; } catch { return null; } };
// our own pages: this Mac's server or your hub (whole origin, so "https://hub.example.com.evil.com" is not ours)
const ours = (u) => { try { const o = new URL(u).origin; const hub = hubUrl(); return o === `http://127.0.0.1:${PORT}` || !!(hub && o === new URL(hub).origin); } catch { return false; } };
let viewMode = (() => { try { return JSON.parse(fs.readFileSync(viewFile(), 'utf8')).mode || 'local'; } catch { return 'local'; } })();
let localUrl = null;
let themePrefForMenu = 'auto';
function setViewMode(mode) {
  viewMode = mode;
  try { fs.writeFileSync(viewFile(), JSON.stringify({ mode })); } catch {}
  loadCurrentView();
  buildMenu(themePrefForMenu);
}
function loadCurrentView() {
  if (!win) return;
  const hub = hubUrl();
  if (viewMode === 'hub' && hub) win.loadURL(hub + '/');
  else if (localUrl) win.loadURL(localUrl);
}

function isUp() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/', timeout: 800 }, (res) => { res.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function serverUrl() {
  // If Claude Grid is already running from Terminal (./start.sh), just connect to it.
  if (await isUp()) return fs.readFileSync(path.join(os.homedir(), '.claude-grid', 'url'), 'utf8').trim();
  grid = require('../server.js');
  return grid.start();
}

function send(action, arg) {
  if (!win) return;
  showWindow();
  win.webContents.send('action', action, arg);
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

async function createWindow() {
  let bounds = { width: 1600, height: 1000 };
  try { bounds = { ...bounds, ...JSON.parse(fs.readFileSync(boundsFile(), 'utf8')) }; } catch {}

  win = new BrowserWindow({
    ...bounds,
    minWidth: 700,
    minHeight: 450,
    title: 'Claude Grid',
    backgroundColor: '#0e1013',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 15 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  // links open in your normal browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (ours(url)) return;
    // Signing in to a hub behind Cloudflare Access: the hub redirected this window to the sign-in page, and its
    // steps (email code, or an identity provider) must stay here. In Chrome they'd sign in Chrome, not the app.
    // Our own pages can't get here by a link: from them, every other address still opens in the browser.
    const here = win.webContents.getURL();
    if (viewMode === 'hub' && /^https:/i.test(here) && !ours(here) && /^https:/i.test(url)) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url); // never open dropped local files
  });

  // 🎤 the microphone, only for our own pages (this Mac's server or your hub), only audio; macOS asks once
  // (Info.plist NSMicrophoneUsageDescription). Every other permission stays as Electron's default (allowed).
  win.webContents.session.setPermissionRequestHandler((wc, permission, done, details) => {
    if (permission !== 'media') return done(true);
    const types = (details && details.mediaTypes) || [];
    if (!ours(details && (details.requestingUrl || details.securityOrigin)) || types.includes('video')) return done(false);
    if (process.platform !== 'darwin') return done(true);
    if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return done(true);
    systemPreferences.askForMediaAccess('microphone').then(done, () => done(false));
  });

  win.on('focus', () => buildMenu(themePrefForMenu)); // picks up a newly connected hub
  const saveBounds = () => { try { fs.writeFileSync(boundsFile(), JSON.stringify(win.getBounds())); } catch {} };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);

  // Closing the window keeps your sessions running (like any Mac app). Cmd+Q quits.
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); }
  });

  // if the hub can't be reached, fall back to this Mac's own view
  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMain) => {
    const hub = hubUrl();
    if (isMain && hub && url.startsWith(hub) && localUrl && code !== -3) {
      win.loadURL(localUrl);
      dialog.showMessageBox(win, { type: 'warning', message: 'Your hub can’t be reached right now', detail: 'Showing this Mac’s sessions. Choose View → All Machines to try again.' });
    }
  });
  try {
    localUrl = await serverUrl();
    if (viewMode === 'hub' && hubUrl()) await win.loadURL(hubUrl() + '/').catch(() => {});
    else await win.loadURL(localUrl);
  } catch (e) {
    dialog.showErrorBox('Claude Grid could not start', `${e.message}\n\nIs port ${PORT} used by another app?`);
    quitting = true;
    app.quit();
  }
}

function buildMenu(themePref = 'auto') {
  themePrefForMenu = themePref;
  const hub = hubUrl();
  const views = [
    { label: 'This Mac', type: 'radio', checked: viewMode !== 'hub' || !hub, accelerator: 'CmdOrCtrl+Alt+1', click: () => setViewMode('local') },
    { label: hub ? 'All Machines (Hub)' : 'All Machines (connect to a hub first: ☁ Hub)', type: 'radio', enabled: !!hub, checked: viewMode === 'hub' && !!hub, accelerator: 'CmdOrCtrl+Alt+2', click: () => setViewMode('hub') },
  ];
  const appearance = [['auto', 'Auto (follow macOS)'], ['light', 'Light'], ['dark', 'Dark']].map(([id, label]) => ({
    label, type: 'radio', checked: themePref === id, click: () => send('theme', id),
  }));
  const goTo = Array.from({ length: 9 }, (_, i) => ({
    label: `Session ${i + 1}`, accelerator: `CmdOrCtrl+${i + 1}`, click: () => send('goTo', i),
  }));
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => send('settings') },
        { label: 'Check for Updates…', click: () => updater.check({ manual: true }) },
        { label: 'Download Updates Automatically', type: 'checkbox', checked: updater.auto(), click: (it) => { updater.setAuto(it.checked); sendUpdate(updater.state()); } },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Session',
      submenu: [
        { label: 'New Session…', accelerator: 'CmdOrCtrl+T', click: () => send('new') },
        { label: 'New Session… ', accelerator: 'CmdOrCtrl+N', click: () => send('new'), visible: false },
        { label: 'Rename Session', accelerator: 'CmdOrCtrl+R', click: () => send('rename') },
        { label: 'Set Tag…', accelerator: 'CmdOrCtrl+Shift+T', click: () => send('tag') },
        { label: 'Group by Tag', click: () => send('groupTags') },
        { label: 'Hide This Session', accelerator: 'CmdOrCtrl+Shift+H', click: () => send('hide') },
        { label: 'Show All Hidden', accelerator: 'CmdOrCtrl+Shift+U', click: () => send('showAll') },
        { type: 'separator' },
        { label: 'Mark as Done', accelerator: 'CmdOrCtrl+D', click: () => send('done') },
        { label: 'Mark All as Done', accelerator: 'CmdOrCtrl+Shift+D', click: () => send('allDone') },
        { label: 'Snooze — Remind Me Later…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('snooze') },
        { label: 'Todos…', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('todos') },
        { label: 'All Sessions…', accelerator: 'CmdOrCtrl+Shift+A', click: () => send('allSessions') },
        { type: 'separator' },
        { label: 'Jump to Next That Needs You', accelerator: 'CmdOrCtrl+J', click: () => send('needing') },
        { label: 'Next Session', accelerator: 'CmdOrCtrl+Shift+]', click: () => send('next') },
        { label: 'Previous Session', accelerator: 'CmdOrCtrl+Shift+[', click: () => send('prev') },
        { label: 'Next Session ', accelerator: 'CmdOrCtrl+Alt+Right', click: () => send('next'), visible: false },
        { label: 'Previous Session ', accelerator: 'CmdOrCtrl+Alt+Left', click: () => send('prev'), visible: false },
        { label: 'Move Tab Left', accelerator: 'CmdOrCtrl+Shift+Left', click: () => send('moveLeft') },
        { label: 'Move Tab Right', accelerator: 'CmdOrCtrl+Shift+Right', click: () => send('moveRight') },
        { type: 'separator' },
        ...goTo,
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' },
        { label: 'Find in Session…', accelerator: 'CmdOrCtrl+F', click: () => send('find') },
        { type: 'separator' },
        { label: 'Talk to This Session', accelerator: 'Alt+Space', click: () => send('talk') },
        { label: 'Read Aloud', accelerator: 'Alt+Shift+Space', click: () => send('readAloud') },
        { label: 'Voice Mode', accelerator: 'CmdOrCtrl+Shift+V', click: () => send('voiceMode') },
      ],
    },
    {
      label: 'View',
      submenu: [
        ...views,
        { type: 'separator' },
        { label: 'Grid', accelerator: 'CmdOrCtrl+G', click: () => send('grid') },
        { label: 'Focus on One Terminal', accelerator: 'CmdOrCtrl+Shift+F', click: () => send('focus') },
        { label: 'Toggle Grid / Focus', accelerator: 'CmdOrCtrl+Enter', click: () => send('toggleView') },
        { label: 'Turbo — Only What Needs You', accelerator: 'CmdOrCtrl+Shift+J', click: () => send('turbo') },
        { label: 'Open Session…', accelerator: 'CmdOrCtrl+K', click: () => send('quick') },
        { label: 'Show / Hide Sessions List', accelerator: 'CmdOrCtrl+\\', click: () => send('side') },
        { label: 'Reset Layout', click: () => send('resetSizes') },
        { label: 'Appearance', submenu: [...appearance, { type: 'separator' }, { label: 'Themes & Text Size…', click: () => send('themes') }] },
        { type: 'separator' },
        { label: 'Bigger Text', accelerator: 'CmdOrCtrl+=', click: () => send('fontBigger') },
        { label: 'Bigger Text ', accelerator: 'CmdOrCtrl+Plus', click: () => send('fontBigger'), visible: false },
        { label: 'Smaller Text', accelerator: 'CmdOrCtrl+-', click: () => send('fontSmaller') },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => send('fontReset') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'reload', accelerator: 'CmdOrCtrl+Shift+R' },
        { role: 'toggleDevTools' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- bridge from the page ----------
// Only our own pages may use it, not a sign-in page shown in the window on the way to the hub.
const fromOurs = (e) => ours(e.senderFrame && e.senderFrame.url);
const onPage = (name, fn) => ipcMain.on(name, (e, ...args) => { if (fromOurs(e)) fn(e, ...args); else e.returnValue = false; });
onPage('badge', (_e, text) => { if (app.dock) app.dock.setBadge(text || ''); });
onPage('attention', () => { if (app.dock && (!win || !win.isFocused())) app.dock.bounce('informational'); });
onPage('show', () => showWindow());
onPage('theme', (_e, pref) => {
  nativeTheme.themeSource = pref === 'light' ? 'light' : pref === 'dark' ? 'dark' : 'system';
  buildMenu(pref);
});
onPage('confirm', (e, q) => {
  const r = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['OK', 'Cancel'], defaultId: 0, cancelId: 1, message: q });
  e.returnValue = r === 0;
});
onPage('open', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
// ⬆ updates (see updater.js): the page shows the banner and sends the buttons back
let reopenAfterUpdate = false;
// + auto (Download Updates Automatically) and this app's version: the Settings screen shows both
const sendUpdate = (st) => { if (win && !win.isDestroyed()) win.webContents.send('update', { ...st, auto: updater.auto(), current: app.getVersion() }); };
onPage('update', (_e, what) => {
  if (what === 'state') sendUpdate(updater.state());
  else if (what === 'check') updater.check({ manual: true });
  else if (what === 'auto-on' || what === 'auto-off') { updater.setAuto(what === 'auto-on'); buildMenu(themePrefForMenu); sendUpdate(updater.state()); }
  else if (what === 'restart' && updater.isReady()) { reopenAfterUpdate = true; app.quit(); }
});

app.on('second-instance', showWindow);
app.on('activate', showWindow); // click on the Dock icon

app.on('before-quit', (e) => {
  // make sure layout, tags shown/hidden and themes are written to disk
  try { win && win.webContents.session.flushStorageData(); } catch {}
  if (quitting) return;
  if (grid) {
    const busy = grid.summary().filter((s) => s.status === 'working' || s.status === 'needs');
    if (busy.length) {
      const r = dialog.showMessageBoxSync({
        type: 'question',
        buttons: ['Quit', 'Cancel'],
        defaultId: 1,
        message: `${busy.length} session${busy.length > 1 ? 's are' : ' is'} still working`,
        detail: `${busy.map((s) => s.name).join(', ')}\n\nQuitting stops them. Next time you open Claude Grid every session comes back and resumes its conversation.`,
      });
      if (r === 1) { e.preventDefault(); reopenAfterUpdate = false; return; }
    }
    grid.shutdown();
  }
  quitting = true;
});

// quitting for real (not cancelled): a downloaded update is swapped in now ("Later" = at the next quit)
app.on('will-quit', () => { try { updater.installOnQuit({ reopen: reopenAfterUpdate }); } catch (e) { console.error('update:', e.message); } });

app.whenReady().then(() => {
  updater.start(sendUpdate, () => { reopenAfterUpdate = true; app.quit(); });
  if (process.platform === 'darwin' && app.dock) {
    try { app.dock.setIcon(path.join(__dirname, '..', 'build', 'icon.png')); } catch {}
  }
  buildMenu();
  createWindow();
});

app.on('window-all-closed', () => { /* stay alive in the Dock */ });
