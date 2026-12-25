// 🌐 Claude's own Chrome on a Mac.
// A separate Chrome (its own profile in ~/.claude-grid/chrome, DevTools port on 127.0.0.1 only) that Claude
// drives through Playwright MCP (browser-mcp.sh, given to Claude with --mcp-config), and that Claude Grid
// shows live on the iPad: JPEG frames of the shown tab (CDP screencast), only while someone is watching,
// sent over the Mac's own outbound link to the hub. Your normal Chrome and the rest of the screen are never
// touched or sent. Clicks/keys from a viewer become CDP input events in that Chrome only.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const WebSocket = require('ws');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FRAME_GAP = 120;          // ms between frames sent on (≈ 8 per second at most)
const KEYS = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo; };
const webUrl = (u) => { try { const x = new URL(String(u)); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };

function script(port, profile) {
  return `#!/bin/bash
# Written by Claude Grid (it rewrites this file at every start). Claude's own Chrome on this Mac
# and the Playwright MCP that lets Claude drive it. Only this Chrome; your normal Chrome isn't used.
#   browser-mcp.sh          start that Chrome if needed, then run the MCP (Claude starts this)
#   browser-mcp.sh --start  only start that Chrome
P=${port}
D=${JSON.stringify(profile)}
CHROME=${JSON.stringify(CHROME)}
up() { curl -fs -m 1 "http://127.0.0.1:$P/json/version" >/dev/null 2>&1; }
if ! up; then
  [ -x "$CHROME" ] || { echo "Google Chrome is not installed" >&2; exit 1; }
  mkdir -p "$D"
  # After an app restart every session runs this at the same moment. Only the one holding the lock starts
  # Chrome; the rest wait for it. Each extra launch used to open one more blank tab (6 sessions → 6 tabs).
  L="$D.lock"
  [ -d "$L" ] && [ -n "$(find "$L" -maxdepth 0 -mmin +1 2>/dev/null)" ] && rmdir "$L" 2>/dev/null # left by a crash
  if mkdir "$L" 2>/dev/null; then
    if ! up; then
      # a separate profile = a separate Chrome next to yours; the DevTools port listens on 127.0.0.1 only.
      # The 3 --disable-* flags keep it drawing while other windows cover it (or the live view freezes).
      nohup "$CHROME" --user-data-dir="$D" --remote-debugging-port=$P --remote-debugging-address=127.0.0.1 \\
        --no-first-run --no-default-browser-check --disable-backgrounding-occluded-windows \\
        --disable-renderer-backgrounding --disable-background-timer-throttling about:blank >/dev/null 2>&1 &
    fi
    for i in $(seq 1 80); do up && break; sleep 0.25; done
    rmdir "$L" 2>/dev/null
  else
    for i in $(seq 1 100); do up && break; sleep 0.25; done
  fi
fi
[ "$1" = "--start" ] && { up; exit $?; }
# Playwright needs Node 20 or newer: use one if the default node is older
for n in $(type -ap node) /opt/homebrew/bin/node /usr/local/bin/node "$HOME"/.nvm/versions/node/*/bin/node; do
  [ -x "$n" ] || continue
  v=$("$n" -p 'process.versions.node.split(".")[0]' 2>/dev/null) || continue
  [ "$v" -ge 20 ] 2>/dev/null && { export PATH="$(dirname "$n"):$PATH"; break; }
done
exec npx -y @playwright/mcp@latest --cdp-endpoint "http://127.0.0.1:$P"
`;
}

function create({ dataDir, port, emit, busy }) {
  const scriptPath = path.join(dataDir, 'browser-mcp.sh');
  const mcpPath = path.join(dataDir, 'mcp.json');
  const installed = fs.existsSync(CHROME);
  if (installed) {
    fs.writeFileSync(scriptPath, script(port, path.join(dataDir, 'chrome')), { mode: 0o755 });
    fs.writeFileSync(mcpPath, JSON.stringify({ mcpServers: { 'claude-grid-chrome': { command: '/bin/bash', args: [scriptPath] } } }, null, 2), { mode: 0o644 });
  }

  let ws = null, connecting = null, nextId = 1, watching = false, size = { w: 1280, h: 900 };
  const pending = new Map();
  const tabs = new Map();       // targetId → { id, title, url }
  let cur = null, curSession = null, showSeq = 0, pickedAt = 0;
  let frame = null, frameTimer = null, lastSent = 0, retryTimer = null;

  const getJSON = (p) => new Promise((ok, fail) => {
    const rq = http.get({ host: '127.0.0.1', port, path: p, timeout: 1500 }, (r) => {
      let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { fail(e); } });
    });
    rq.on('timeout', () => rq.destroy(new Error('timeout'))); rq.on('error', fail);
  });
  function cdp(method, params = {}, sessionId) {
    return new Promise((ok, fail) => {
      if (!ws || ws.readyState !== 1) return fail(new Error('Chrome is not connected'));
      const id = nextId++;
      pending.set(id, { ok, fail });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      setTimeout(() => { const p = pending.get(id); if (p) { pending.delete(id); p.fail(new Error(`${method}: timeout`)); } }, 10000);
    });
  }
  const quiet = (p) => p.catch(() => {});

  function state() {
    emit({ t: 'cbState', installed, running: !!(ws && ws.readyState === 1), cur, tabs: [...tabs.values()] });
  }

  async function connect() {
    if (ws && ws.readyState === 1) return true;
    if (connecting) return connecting;
    connecting = (async () => {
      try {
        const v = await getJSON('/json/version');
        // DevTools' own address; it can only be 127.0.0.1:port (we never connect anywhere else)
        const u = new URL(v.webSocketDebuggerUrl);
        if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return false;
        u.hostname = '127.0.0.1'; u.port = String(port);
        const sock = new WebSocket(u.href, { perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
        await new Promise((ok, fail) => { sock.once('open', ok); sock.once('error', fail); });
        ws = sock;
        sock.on('message', onMessage);
        sock.on('close', () => {
          if (ws !== sock) return;
          ws = null; cur = null; curSession = null; tabs.clear();
          for (const p of pending.values()) p.fail(new Error('closed'));
          pending.clear();
          state(); keepTrying();
        });
        sock.on('error', () => {});
        await cdp('Target.setDiscoverTargets', { discover: true });
        return true;
      } catch { return false; } finally { connecting = null; }
    })();
    return connecting;
  }
  // while someone watches and Chrome isn't open yet (Claude may start it any moment): look every 2 s
  function keepTrying() {
    clearTimeout(retryTimer);
    if (!watching || !installed) return;
    retryTimer = setTimeout(async () => { if (watching && !(ws && ws.readyState === 1)) { if (await connect()) { pickNewest(); state(); } else keepTrying(); } }, 2000);
  }

  const isTab = (t) => t.type === 'page' && !/^(devtools|chrome-extension):/.test(t.url || '');
  function pickNewest() { const all = [...tabs.keys()]; if (all.length && (!cur || !tabs.has(cur))) show(all[all.length - 1]); }
  function onMessage(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.id) {
      const p = pending.get(m.id); if (!p) return;
      pending.delete(m.id);
      return m.error ? p.fail(new Error(m.error.message)) : p.ok(m.result);
    }
    const P = m.params || {};
    switch (m.method) {
      case 'Target.targetCreated':
      case 'Target.targetInfoChanged': {
        const t = P.targetInfo; if (!t || !isTab(t)) break;
        const isNew = !tabs.has(t.targetId);
        tabs.set(t.targetId, { id: t.targetId, title: String(t.title || '').slice(0, 120), url: String(t.url || '').slice(0, 500) });
        // follow Claude: a new tab is shown, unless you picked a tab yourself in the last minute
        if ((isNew && Date.now() - pickedAt > 60e3) || !cur) show(t.targetId);
        state();
        break;
      }
      case 'Target.targetDestroyed':
        if (tabs.delete(P.targetId)) { if (cur === P.targetId) { cur = null; curSession = null; pickNewest(); } state(); }
        break;
      case 'Target.detachedFromTarget':
        if (P.sessionId === curSession) curSession = null;
        break;
      case 'Page.screencastFrame':
        quiet(cdp('Page.screencastFrameAck', { sessionId: P.sessionId }, m.sessionId));
        if (m.sessionId !== curSession) break;
        frame = { t: 'cbFrame', data: P.data, w: P.metadata?.deviceWidth, h: P.metadata?.deviceHeight };
        flush();
        break;
    }
  }
  // send the newest frame, at most every FRAME_GAP ms and only when the connection keeps up (else skip frames)
  function flush() {
    if (frameTimer || !frame) return;
    const wait = Math.max(0, lastSent + FRAME_GAP - Date.now());
    frameTimer = setTimeout(() => {
      frameTimer = null;
      if (!frame) return;
      if (busy()) return setTimeout(flush, 100);
      lastSent = Date.now(); const f = frame; frame = null; emit(f);
    }, wait);
  }

  async function show(id) {
    if (!tabs.has(id)) return;
    const seq = ++showSeq;
    const old = curSession;
    cur = id; curSession = null;
    if (old) { quiet(cdp('Page.stopScreencast', {}, old)); quiet(cdp('Target.detachFromTarget', { sessionId: old })); }
    state();
    if (!watching) return;
    try {
      const { sessionId } = await cdp('Target.attachToTarget', { targetId: id, flatten: true });
      if (seq !== showSeq) { quiet(cdp('Target.detachFromTarget', { sessionId })); return; }
      curSession = sessionId;
      await cdp('Page.enable', {}, sessionId);
      await cdp('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: size.w, maxHeight: size.h, everyNthFrame: 1 }, sessionId);
    } catch {}
  }

  async function setWatching(on, w, h) {
    if (w && h) size = { w: Math.round(num(w, 320, 1920)), h: Math.round(num(h, 240, 1400)) };
    watching = !!on && installed;
    if (!watching) {
      clearTimeout(retryTimer); frame = null;
      if (curSession) { quiet(cdp('Page.stopScreencast', {}, curSession)); quiet(cdp('Target.detachFromTarget', { sessionId: curSession })); curSession = null; }
      return;
    }
    if (await connect()) { if (cur && tabs.has(cur)) { const c = cur; cur = null; show(c); } else pickNewest(); } else keepTrying();
    state();
  }

  function startChrome() {
    if (!installed) return Promise.resolve(false);
    return new Promise((ok) => execFile('/bin/bash', [scriptPath, '--start'], { timeout: 20000 }, (err) => ok(!err)))
      .then(async (ok) => { if (ok && await connect()) { pickNewest(); state(); } return ok; });
  }

  // a viewer's action. Everything is checked here: this is what a hub may ask a Mac to do.
  async function op(m) {
    const s = curSession;
    const mods = (m.mods | 0) & 15; // Alt 1, Ctrl 2, Meta 4, Shift 8
    try {
      switch (m.op) {
        case 'watch': return setWatching(true, m.w, m.h);
        case 'unwatch': return setWatching(false);
        case 'state': return state();
        case 'start': await startChrome(); return state();
        case 'tab': if (typeof m.id === 'string' && tabs.has(m.id)) { pickedAt = Date.now(); await show(m.id); quiet(cdp('Target.activateTarget', { targetId: m.id })); } return;
        case 'open': { // new tab (e.g. a localhost link printed by one of this Mac's sessions)
          const u = webUrl(m.url); if (!u) return;
          if (!await connect()) await startChrome();
          pickedAt = 0;
          return quiet(cdp('Target.createTarget', { url: u }));
        }
      }
      if (!s) return;
      const x = num(m.x, 0, 10000), y = num(m.y, 0, 10000);
      switch (m.op) {
        case 'click': {
          const button = m.button === 'right' ? 'right' : 'left';
          await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: mods }, s);
          await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1, modifiers: mods }, s);
          await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1, modifiers: mods }, s);
          break;
        }
        case 'wheel':
          await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: num(m.dx, -5000, 5000), deltaY: num(m.dy, -5000, 5000) }, s);
          break;
        case 'text': { const t = String(m.text || '').slice(0, 5000); if (t) await cdp('Input.insertText', { text: t }, s); break; }
        case 'key': {
          const key = String(m.key || '');
          let code = KEYS[key], text;
          if (!code && /^[a-z0-9]$/i.test(key)) code = key.toUpperCase().charCodeAt(0); // shortcuts: Ctrl/⌘ + letter
          if (!code) break;
          if (key === 'Enter') text = '\r';
          await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, windowsVirtualKeyCode: code, modifiers: mods, ...(text ? { text } : {}) }, s);
          await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code, modifiers: mods }, s);
          break;
        }
        case 'nav': { const u = webUrl(/^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$)/.test(m.url || '') ? `https://${m.url}` : m.url); if (u) await cdp('Page.navigate', { url: u }, s); break; }
        case 'reload': await cdp('Page.reload', {}, s); break;
        case 'back': case 'forward': {
          const h = await cdp('Page.getNavigationHistory', {}, s);
          const e = h.entries[h.currentIndex + (m.op === 'back' ? -1 : 1)];
          if (e) await cdp('Page.navigateToHistoryEntry', { entryId: e.id }, s);
          break;
        }
      }
    } catch {}
  }

  return { installed, mcpPath: installed ? mcpPath : '', scriptPath: installed ? scriptPath : '', op, setWatching, state };
}

module.exports = { create };
