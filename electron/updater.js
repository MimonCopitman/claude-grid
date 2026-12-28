// Claude Grid — ⬆ the Mac app updates itself from GitHub Releases.
//
// At start and every 6 hours: is there a newer release? Then (unless updates are turned off) download its
// "-mac.zip" in the background, unpack it next to the app's cache and say so in the window:
// "⬆ 2.0.43 is ready — Restart now · Later · What's new". Restart now = quit (the usual "sessions are
// still working" question applies) and a small script swaps the new app in and opens it. Later = the swap
// happens the next time you quit. Sessions come back after the restart, as after any quit.
//
// The app is not signed by Apple (no paid developer account), so the very first download needs
// "Open Anyway" once. Updates downloaded here never do: only browsers mark downloads as "from the internet".
const { app, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile, spawn } = require('child_process');
const updates = require('../updates');

const CHECK_EVERY = 6 * 3600e3;
const cacheDir = () => path.join(os.homedir(), 'Library', 'Caches', 'Claude Grid Updates');
const prefsFile = () => path.join(app.getPath('userData'), 'updates.json');
const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 300000 }, (e, out) => (e ? reject(e) : resolve(String(out)))));

let prefs = null; // read on first use (after the app has its name and folders)
const P = () => { if (!prefs) { prefs = { auto: true }; try { prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) }; } catch {} } return prefs; };
const savePrefs = () => { try { fs.writeFileSync(prefsFile(), JSON.stringify(prefs)); } catch {} };

// state shown in the window: idle | checking | downloading | ready | error
let state = { status: 'idle', version: '', notes: '', url: '', progress: 0, error: '' };
let readyApp = '';       // the unpacked new "Claude Grid.app", waiting to be swapped in
let busy = false;
let onChange = () => {};
let onRestart = () => {};  // main.js: quit and reopen (the usual "still working?" question applies)

// where this app lives: /Applications/Claude Grid.app (null when run with `electron .`)
function bundlePath() {
  if (!app.isPackaged) return null;
  const p = path.resolve(process.execPath, '..', '..', '..');
  return p.endsWith('.app') ? p : null;
}
function set(s) { state = { ...state, ...s }; onChange(state); }

// "Check for Updates…" always answers: a download can take a minute or two (≈230 MB), and before, a second
// click while it ran did nothing at all.
const pct = () => `${Math.round((state.progress || 0) * 100)}%`;
function askRestart() {
  dialog.showMessageBox({ message: `Claude Grid ${state.version} is ready to install`,
    detail: 'Restart now to use it. Or choose Later: it installs by itself the next time you quit Claude Grid.',
    buttons: ['Restart Now', 'Later'], defaultId: 0, cancelId: 1 })
    .then((r) => { if (r.response === 0 && readyApp) onRestart(); }).catch(() => {});
}
async function check({ manual = false } = {}) {
  if (busy) {
    if (manual) {
      set({ manual: true });
      dialog.showMessageBox({ message: state.status === 'downloading' ? `Downloading Claude Grid ${state.version}… ${pct()}` : 'Checking for updates…',
        detail: 'You can keep working. When it is ready to install, a message asks you to restart.' });
    }
    return;
  }
  const bundle = bundlePath();
  if (!bundle) { if (manual) dialog.showMessageBox({ message: 'Updates work in the installed app only', detail: 'This copy runs from source: update it with ./update.sh.' }); return; }
  busy = true;
  try {
    if (state.status !== 'ready') set({ status: 'checking', error: '', manual });
    const rel = await updates.latest({ forMac: true }); // hub-only releases are skipped (2.0.78)
    if (!rel || !updates.newer(rel.version, app.getVersion())) {
      if (state.status !== 'ready') set({ status: 'idle' });
      if (manual) dialog.showMessageBox({ message: 'Claude Grid is up to date', detail: `You have the newest version, ${app.getVersion()}.` });
      return;
    }
    if (state.status === 'ready' && state.version === rel.version) { onChange(state); if (manual) askRestart(); return; } // already downloaded
    if (!P().auto && !manual) { set({ status: 'available', version: rel.version, notes: rel.notes, url: rel.url }); return; }
    if (bundle.startsWith('/Volumes/')) throw new Error('Claude Grid runs from the disk image: drag it to Applications first');
    try { fs.accessSync(path.dirname(bundle), fs.constants.W_OK); } catch { throw new Error(`Can't write to ${path.dirname(bundle)}: move Claude Grid to Applications, or download the new version from GitHub`); }
    const zip = rel.assets.find((a) => /-mac\.zip$/.test(a.name));
    if (!zip) throw new Error('that release has no Mac download yet (it may still be building): try again in a few minutes');
    await download(rel, zip, manual);
    if (state.manual) askRestart(); // you asked for it: say it's ready (an automatic download only shows the bar)
  } catch (e) {
    set({ status: state.status === 'ready' ? 'ready' : 'error', error: e.message });
    if (manual) dialog.showMessageBox({ type: 'warning', message: 'Could not update Claude Grid', detail: e.message });
  } finally { busy = false; }
}

async function download(rel, zip, manual) {
  set({ status: 'downloading', version: rel.version, notes: rel.notes, url: rel.url, progress: 0, manual });
  const dir = path.join(cacheDir(), rel.version);
  fs.rmSync(cacheDir(), { recursive: true, force: true }); // older downloads and old copies go
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'update.zip');
  let last = 0;
  const n = await updates.get(zip.url, { to: fs.createWriteStream(file), onProgress: (p) => { if (p - last > 0.05) { last = p; set({ progress: p }); } } });
  if (zip.size && n !== zip.size) throw new Error('the download was incomplete: it will try again later');
  // optional checksum file next to it (Claude-Grid-x.y.z-mac.zip.sha256)
  const sumAsset = rel.assets.find((a) => a.name === `${zip.name}.sha256`);
  set({ status: 'downloading', progress: 1, unpacking: true });
  if (sumAsset) {
    const want = String(await updates.get(sumAsset.url, { max: 4096 })).trim().split(/\s+/)[0].toLowerCase();
    const got = (await run('/usr/bin/shasum', ['-a', '256', file])).trim().split(/\s+/)[0].toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(want) || want !== got) throw new Error('the download does not match its checksum: it will try again later');
  }
  const out = path.join(dir, 'unpacked');
  await run('/usr/bin/ditto', ['-x', '-k', file, out]); // ditto keeps the app's links and permissions
  fs.rmSync(file, { force: true });
  const newApp = path.join(out, 'Claude Grid.app');
  const ver = (await run('/usr/bin/defaults', ['read', path.join(newApp, 'Contents', 'Info'), 'CFBundleShortVersionString'])).trim();
  if (ver !== rel.version) throw new Error(`the download is version ${ver || '?'}, not ${rel.version}`);
  await run('/usr/bin/xattr', ['-cr', newApp]).catch(() => {});
  readyApp = newApp;
  set({ status: 'ready', progress: 1, error: '', unpacking: false });
}

// Called while quitting (after the "still working?" question). Swaps the app in once this one has exited.
function installOnQuit({ reopen }) {
  const bundle = bundlePath();
  if (!readyApp || !bundle || !fs.existsSync(readyApp)) return false;
  const script = path.join(cacheDir(), 'swap.sh');
  fs.writeFileSync(script, `#!/bin/bash
# Claude Grid update: wait for the app to quit, then put the new version in its place.
pid="$1"; old="$2"; new="$3"; reopen="$4"; bak="$5"
for i in $(seq 1 300); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
rm -rf "$bak"
if mv "$old" "$bak" && mv "$new" "$old"; then
  rm -rf "$bak"
else
  [ -d "$old" ] || mv "$bak" "$old"   # something went wrong: put the old app back
fi
chmod +x "$old/Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds/"*/spawn-helper 2>/dev/null
[ "$reopen" = 1 ] && open "$old"
`, { mode: 0o700 });
  const child = spawn('/bin/bash', [script, String(process.pid), bundle, readyApp, reopen ? '1' : '0', path.join(cacheDir(), 'previous.app')],
    { detached: true, stdio: 'ignore' });
  child.unref();
  readyApp = '';
  return true;
}

function start(cb, restart) {
  onChange = cb;
  if (restart) onRestart = restart;
  setTimeout(() => check(), 15000);
  setInterval(() => check(), CHECK_EVERY).unref();
}

module.exports = {
  start, check, installOnQuit,
  state: () => state,
  isReady: () => !!readyApp,
  auto: () => P().auto,
  setAuto: (on) => { P().auto = !!on; savePrefs(); if (on) check(); },
};
