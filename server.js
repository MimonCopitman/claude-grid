#!/usr/bin/env node
'use strict';
/*
 * Claude Grid — one window, many Claude Code terminals.
 *
 * Every frame is a real terminal (login shell) that starts `claude` with an
 * extra settings file. That file adds Claude Code hooks that report back to
 * this server (prompt submitted, permission needed, turn finished...), so
 * each frame knows when it needs you.
 */
const http = require('http');
const https = require('https');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');
const pty = require('node-pty');
const webPush = require('./push');

const PORT = Number(process.env.CLAUDE_GRID_PORT || 7681);
const HOST = '127.0.0.1';
const DATA_DIR = path.join(os.homedir(), '.claude-grid');
const STATE_FILE = path.join(DATA_DIR, 'sessions.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'hooks-settings.json');
const TOKEN_FILE = path.join(DATA_DIR, 'token');
const SCROLLBACK_CHARS = 500_000;
const CLAUDE_CMD = process.env.CLAUDE_GRID_CMD || 'claude';
const PUBLIC = path.join(__dirname, 'public');
// Hub mode: this server (usually a cloud VPS) also shows sessions from other
// machines. Each Mac connects OUT to the hub, so nothing is opened on the Macs.
const HUB = process.env.CLAUDE_GRID_HUB === '1';
const MACHINE_NAME = (process.env.CLAUDE_GRID_MACHINE || os.hostname().replace(/\.local$/, '')).slice(0, 40);
const HUB_CONFIG_FILE = path.join(DATA_DIR, 'hub.json');        // on a Mac: where to connect
const AGENTS_FILE = path.join(DATA_DIR, 'hub-machines.json');    // on the hub: paired machines
const AUTH_FILE = path.join(DATA_DIR, 'hub-auth.json');          // on the hub: password hash
const LOGINS_FILE = path.join(DATA_DIR, 'hub-logins.json');      // on the hub: login cookies (hashed)
const ORDER_FILE = path.join(DATA_DIR, 'hub-order.json');        // on the hub: order across machines
const PUSH_VAPID_FILE = path.join(DATA_DIR, 'push-vapid.json');   // on the hub: key pair that signs pushes
const PUSH_SUBS_FILE = path.join(DATA_DIR, 'push-subs.json');     // on the hub: devices that get pushes
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');               // images attached from the iPad (kept 7 days)
const UPLOAD_MAX = 95 * 1024 * 1024;   // videos; Cloudflare's upload limit is 100 MB
const IMAGE_MAX = 20 * 1024 * 1024;
const VOICE_FILE = path.join(DATA_DIR, 'voice.json');            // on the hub: OpenAI key for 🎤 (mode 600)
// Live view of the browser Claude uses on the server (virtual screen + VNC on localhost only)
const BROWSER = process.env.CLAUDE_GRID_BROWSER === '1';
const VNC_PORT = Number(process.env.CLAUDE_GRID_VNC_PORT || 5900);

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

// ---------- access token (keeps other websites / local apps out) ----------
let TOKEN = '';
try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch {}
if (!TOKEN) {
  TOKEN = crypto.randomBytes(18).toString('hex');
  fs.writeFileSync(TOKEN_FILE, TOKEN, { mode: 0o600 });
}

// ---------- hooks settings passed to claude via --settings ----------
const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd'];
const hookCmd = (ev) =>
  `curl -s -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- ` +
  `"http://127.0.0.1:$CLAUDE_GRID_PORT/hook/$CLAUDE_GRID_ID/${ev}?token=$CLAUDE_GRID_TOKEN" >/dev/null 2>&1 || true`;
const hookSettings = { hooks: {} };
for (const ev of HOOK_EVENTS) {
  hookSettings.hooks[ev] = [{
    ...(ev === 'PostToolUse' || ev === 'PermissionRequest' ? { matcher: '*' } : {}),
    hooks: [{ type: 'command', command: hookCmd(ev), timeout: 5 }],
  }];
}
fs.writeFileSync(SETTINGS_FILE, JSON.stringify(hookSettings, null, 2));

// ---------- zsh startup wrapper ----------
// Frames use ZDOTDIR=~/.claude-grid/zsh. Each file there loads your real one,
// then .zshrc adds a `claude` function that always passes the grid hooks, so you
// can `cd` anywhere in a frame and type plain `claude`.
const ZDOT = path.join(DATA_DIR, 'zsh');
fs.mkdirSync(ZDOT, { recursive: true });
const proxy = (f) => `[ -f "$CLAUDE_GRID_ORIG_ZDOTDIR/${f}" ] && source "$CLAUDE_GRID_ORIG_ZDOTDIR/${f}"\n`;
fs.writeFileSync(path.join(ZDOT, '.zshenv'), proxy('.zshenv'));
fs.writeFileSync(path.join(ZDOT, '.zprofile'), proxy('.zprofile'));
fs.writeFileSync(path.join(ZDOT, '.zshrc'), proxy('.zshrc') +
  // keep working if your .zshrc defines `alias claude=...`
  `__cg_bin="${'$'}{CLAUDE_GRID_CMD:-claude}"; [ "$__cg_bin" = claude ] && [ -n "${'$'}{aliases[claude]}" ] && __cg_bin="${'$'}{aliases[claude]}"\n` +
  `unalias claude 2>/dev/null\n` +
  `claude() { command ${'$'}{=~__cg_bin} --settings "$CLAUDE_GRID_SETTINGS" "$@"; }\n` +
  // restore normal ZDOTDIR so nested shells behave as usual
  `export ZDOTDIR="$CLAUDE_GRID_ORIG_ZDOTDIR"\n`);
fs.writeFileSync(path.join(ZDOT, '.zlogin'), `[ -f "$CLAUDE_GRID_ORIG_ZDOTDIR/.zlogin" ] && source "$CLAUDE_GRID_ORIG_ZDOTDIR/.zlogin"\n`);
const USER_SHELL = process.env.SHELL || (() => { try { return os.userInfo().shell; } catch { return ''; } })() || '/bin/zsh';
const IS_ZSH = path.basename(USER_SHELL) === 'zsh';

// ---------- sessions ----------
const sessions = new Map(); // id -> session
let order = [];
const clients = new Set();

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const expandHome = (p) => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
const newId = () => crypto.randomBytes(4).toString('hex');

function meta(s) {
  return {
    id: s.id, name: s.name, cwd: s.cwd, mode: s.mode,
    status: s.status, message: s.message, alive: !!s.pty,
    claudeSessionId: s.claudeSessionId || null, since: s.since, layout: s.layout || null, tag: s.tag || '',
    cols: s.cols, rows: s.rows, machine: MACHINE_NAME, machineKey: 'local',
  };
}
const localList = () => order.map((id) => meta(sessions.get(id)));

// Atomic save: write a temp file, then rename over the old one, so a crash or
// force-quit can never leave an empty/half-written session list.
let restoring = false;
let shuttingDown = false;
let saveTimer = null;
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveState, 400); }
function saveState() {
  clearTimeout(saveTimer);
  if (restoring || shuttingDown) return;
  const data = order.map((id) => {
    const s = sessions.get(id);
    return {
      id: s.id, name: s.name, cwd: s.cwd, mode: s.mode, claudeSessionId: s.claudeSessionId || null, layout: s.layout || null,
      tag: s.tag || '',
      // remembered so highlights survive quitting and reopening
      status: s.restoreStatus ? s.restoreStatus.status : s.status,
      message: s.restoreStatus ? s.restoreStatus.message : s.message,
      since: s.restoreStatus ? s.restoreStatus.since : s.since,
    };
  });
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'w');
    fs.writeSync(fd, JSON.stringify(data, null, 2));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.renameSync(tmp, STATE_FILE);
  } catch (e) {
    console.error('save failed', e.message);
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function loadState() {
  for (const file of [STATE_FILE, `${STATE_FILE}.bak`]) {
    try {
      const txt = fs.readFileSync(file, 'utf8');
      if (!txt.trim()) continue;
      const data = JSON.parse(txt);
      if (Array.isArray(data)) return data;
    } catch {}
  }
  return [];
}

function broadcast(msg) {
  const str = JSON.stringify(msg);
  for (const ws of clients) if (ws.readyState === 1) ws.send(str);
}
// What UI windows see: this machine's sessions, plus other machines' in hub mode.
let uiListHook = null;
let hubGreetHook = null;
let hubRouteHook = null; // in hub mode: sends messages for other machines' sessions to them
const uiList = () => (uiListHook ? uiListHook() : localList());
// Machines connected to a hub get the plain local list; UI windows get uiList().
function sendList() {
  const local = JSON.stringify({ t: 'list', sessions: localList() });
  const ui = JSON.stringify({ t: 'list', sessions: uiList(), hub: HUB, machine: MACHINE_NAME, browser: BROWSER, voice: voiceOn() });
  for (const ws of clients) if (ws.readyState === 1) ws.send(ws.isHubLink ? local : ui);
}

// restored: a status brought back after a restart (not news, so no push notification)
function setStatus(s, status, message = '', { restored = false } = {}) {
  if (s.status === status && s.message === message) return;
  const prev = s.status;
  s.status = status;
  s.message = message;
  s.since = Date.now();
  broadcast({ t: 'status', id: s.id, status, message, since: s.since, ...(restored ? { restored: true } : {}) });
  if (['needs', 'done', 'seen', 'working', 'idle'].includes(status)) saveSoon();
  if (prev !== status && !restored) pushStatus(s.id, { name: s.name, tag: s.tag, machine: MACHINE_NAME, machineKey: 'local' }, status, message);
}

function startPty(s, { resume = false } = {}) {
  const env = {
    ...process.env,
    CLAUDE_GRID_ID: s.id,
    CLAUDE_GRID_PORT: String(PORT),
    CLAUDE_GRID_TOKEN: TOKEN,
    CLAUDE_GRID_SETTINGS: SETTINGS_FILE,
    CLAUDE_GRID_CMD: CLAUDE_CMD,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    LANG: process.env.LANG || 'en_US.UTF-8', // apps opened from the Dock get no LANG
  };
  delete env.CLAUDECODE; // in case the grid itself was launched from inside Claude Code
  delete env.CLAUDE_CODE_ENTRYPOINT;

  if (IS_ZSH) {
    env.CLAUDE_GRID_ORIG_ZDOTDIR = process.env.ZDOTDIR || os.homedir();
    env.ZDOTDIR = ZDOT;
  }
  const p = pty.spawn(USER_SHELL, ['-l'], {
    name: 'xterm-256color', cols: s.cols || 120, rows: s.rows || 32, cwd: s.cwd, env,
  });
  s.pty = p;
  s.buffer = '';
  p.onData((d) => {
    s.buffer += d;
    if (s.buffer.length > SCROLLBACK_CHARS) s.buffer = s.buffer.slice(-SCROLLBACK_CHARS);
    broadcast({ t: 'output', id: s.id, data: d });
  });
  p.onExit(() => {
    if (s.pty !== p) return;
    s.pty = null;
    setStatus(s, 'exited', 'Terminal closed — press ↻ to restart');
    sendList();
  });

  if (s.mode === 'claude') {
    let cmd = IS_ZSH ? 'claude' : `${CLAUDE_CMD} --settings "$CLAUDE_GRID_SETTINGS"`;
    if (resume && s.claudeSessionId) cmd += ` --resume ${shq(s.claudeSessionId)}`;
    setTimeout(() => { if (s.pty === p) p.write(cmd + '\r'); }, 250);
    setStatus(s, 'starting', 'Starting Claude…');
  } else {
    setStatus(s, 'shell', '');
  }
}

const cleanTag = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 24);

// What a session should show after Claude Grid reopens, based on how it was left.
function restoredStatus(status, message, since) {
  const at = since || Date.now();
  if (status === 'done') return { status: 'done', message: 'Your turn (from before Claude Grid closed)', since: at };
  if (status === 'seen') return { status: 'seen', message: 'Marked as done', since: at };
  if (status === 'needs') {
    if (/when Claude Grid closed/.test(message || '')) return { status: 'needs', message, since: at }; // already noted
    return { status: 'needs', message: `Was waiting for you when Claude Grid closed — ${message || 'check it'}`.slice(0, 160), since: at };
  }
  if (status === 'working') return { status: 'needs', message: 'Interrupted when Claude Grid closed — tell Claude to continue', since: at };
  return null;
}

function createSession({ id, name, cwd, mode = 'claude', claudeSessionId = null, resume = false, layout = null, status = null, message = '', since = null, tag = '' }) {
  const dir = expandHome(cwd || os.homedir());
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Folder not found: ${dir}`);
  const s = {
    id: id || newId(),
    name: name || path.basename(dir) || dir,
    cwd: dir, mode, claudeSessionId, layout, tag: cleanTag(tag),
    status: 'starting', message: '', since: Date.now(),
    pty: null, buffer: '', cols: 120, rows: 32,
    restoreStatus: resume && mode === 'claude' ? restoredStatus(status, message, since) : null,
  };
  sessions.set(s.id, s);
  order.push(s.id);
  startPty(s, { resume });
  saveState();
  sendList();
  return s;
}

function killSession(s) {
  const p = s.pty;
  s.pty = null;
  if (p) { try { p.kill(); } catch {} }
}

function closeSession(id) {
  const s = sessions.get(id);
  if (!s) return;
  killSession(s);
  sessions.delete(id);
  order = order.filter((x) => x !== id);
  saveState();
  sendList();
  broadcast({ t: 'closed', id });
}

function restartSession(id) {
  const s = sessions.get(id);
  if (!s) return;
  killSession(s);
  broadcast({ t: 'snapshot', id, data: '\x1bc' });
  startPty(s, { resume: true });
  sendList();
}

// ---------- hook events from Claude Code ----------
function handleHook(id, ev, payload) {
  const s = sessions.get(id);
  if (!s) return;
  if (payload && payload.cwd && payload.cwd !== s.cwd && fs.existsSync(payload.cwd)) {
    s.cwd = payload.cwd;
    saveState();
    sendList();
  }
  if (payload && payload.session_id && payload.session_id !== s.claudeSessionId) {
    s.claudeSessionId = payload.session_id;
    saveState();
    sendList();
  }
  switch (ev) {
    case 'SessionStart':
      if (s.restoreStatus) {
        const r = s.restoreStatus;
        s.restoreStatus = null;
        setStatus(s, r.status, r.message, { restored: true });
        s.since = r.since; // keep the original time ("waiting 2h")
        broadcast({ t: 'status', id: s.id, status: r.status, message: r.message, since: s.since });
      } else {
        setStatus(s, 'idle', 'Ready');
      }
      break;
    case 'UserPromptSubmit':
    case 'PostToolUse':
      s.restoreStatus = null;
      setStatus(s, 'working', 'Working…');
      break;
    case 'PermissionRequest': {
      const tool = (payload && payload.tool_name) || 'a tool';
      setStatus(s, 'needs', `Permission needed: ${tool}`);
      break;
    }
    case 'Notification': {
      const type = (payload && payload.notification_type) || '';
      const msg = (payload && payload.message) || 'Needs your attention';
      if (type === 'idle_prompt' || /waiting for your input/i.test(msg)) {
        if (s.status !== 'needs' && s.status !== 'seen') setStatus(s, 'done', 'Waiting for your next message');
      } else if (!type || /permission|elicitation|needs_input/.test(type)) {
        setStatus(s, 'needs', msg);
      } // other types (auth_success, quota…, agent_completed) are informational
      break;
    }
    case 'Stop':
      setStatus(s, 'done', 'Finished — your turn');
      break;
    case 'SessionEnd':
      setStatus(s, 'shell', 'Claude exited');
      break;
  }
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.map': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const VENDOR = {
  xterm: path.dirname(require.resolve('@xterm/xterm/package.json')),
  'addon-fit': path.dirname(require.resolve('@xterm/addon-fit/package.json')),
  'addon-web-links': path.dirname(require.resolve('@xterm/addon-web-links/package.json')),
  novnc: (() => { try { return path.dirname(path.dirname(require.resolve('@novnc/novnc'))); } catch { return null; } })(),
};

function serveFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

function safeJoin(root, rel) {
  const p = path.normalize(path.join(root, rel));
  return p.startsWith(root) ? p : null;
}

function listDirs(input) {
  let p = expandHome(input || '~/');
  let base = p, prefix = '';
  if (!p.endsWith('/')) { base = path.dirname(p); prefix = path.basename(p).toLowerCase(); }
  try {
    return fs.readdirSync(base, { withFileTypes: true })
      .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith('.') && d.name.toLowerCase().startsWith(prefix))
      .slice(0, 60)
      .map((d) => path.join(base, d.name));
  } catch { return []; }
}

// Folders where Claude Code was used before (for the folder picker): each ~/.claude/projects/<slug>
// holds conversation files whose lines carry the real "cwd". Read-only, newest first.
function listProjects() {
  const root = path.join(os.homedir(), '.claude', 'projects');
  const found = new Map();
  let slugs = [];
  try { slugs = fs.readdirSync(root); } catch { return []; }
  for (const slug of slugs) {
    try {
      const dir = path.join(root, slug);
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
        .map((f) => ({ f: path.join(dir, f), m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
      if (!files.length) continue;
      const fd = fs.openSync(files[0].f, 'r'); const buf = Buffer.alloc(65536);
      const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd);
      const m = buf.toString('utf8', 0, n).match(/"cwd":"((?:[^"\\]|\\.)*)"/);
      const cwd = m && JSON.parse(`"${m[1]}"`);
      if (cwd && fs.existsSync(cwd) && (!found.has(cwd) || found.get(cwd) < files[0].m)) found.set(cwd, files[0].m);
    } catch {}
  }
  return [...found].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([cwd, mtime]) => ({ cwd, mtime }));
}

// Past Claude Code conversations for a folder (from ~/.claude/projects)
function listConversations(cwd) {
  const dir = expandHome(cwd || '');
  const slug = dir.replace(/[^a-zA-Z0-9]/g, '-');
  const base = path.join(os.homedir(), '.claude', 'projects', slug);
  let files = [];
  try { files = fs.readdirSync(base).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
  const running = new Set([...sessions.values()].map((x) => x.claudeSessionId));
  return files
    .map((f) => { const full = path.join(base, f); return { id: f.slice(0, -6), full, mtime: fs.statSync(full).mtimeMs }; })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 20)
    .map(({ id, full, mtime }) => {
      let title = '';
      try {
        const fd = fs.openSync(full, 'r');
        const buf = Buffer.alloc(200_000);
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        fs.closeSync(fd);
        for (const line of buf.toString('utf8', 0, n).split('\n')) {
          let j; try { j = JSON.parse(line); } catch { continue; }
          if (j.type === 'summary' && j.summary) { title = j.summary; break; }
          if (!title && j.type === 'user' && j.message && !j.isMeta) {
            const c = j.message.content;
            const t = typeof c === 'string' ? c : Array.isArray(c) ? (c.find((x) => x.type === 'text') || {}).text : '';
            if (t && !t.startsWith('<')) title = t;
          }
        }
      } catch {}
      return { id, mtime, title: (title || '(no messages)').replace(/\s+/g, ' ').slice(0, 90), open: running.has(id) };
    });
}

function readBody(req, limit = 1e6) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > limit) req.destroy(); });
    req.on('end', () => resolve(body));
  });
}
function readBuffer(req, limit) { // binary body; null if larger than limit
  return new Promise((resolve) => {
    const parts = []; let n = 0;
    const onData = (c) => { n += c.length; if (n > limit) { req.off('data', onData); req.pause(); resolve(null); } else parts.push(c); };
    req.on('data', onData);
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', () => resolve(null));
  });
}

// ---------- attached images and videos (📎 on the iPad, paste/drop in a browser) ----------
// Saved in ~/.claude-grid/uploads on the machine that runs the session (never in the project);
// the UI then types the path into the terminal, like dropping a file in the Mac app.
// Claude sees images directly; for a video it pulls frames out with ffmpeg.
// The type comes from the file's first bytes, not its name: only real images/videos are accepted.
function fileKind(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 6 && buf.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  // MP4/MOV start with an 'ftyp' box: [size 8..512][ftyp][brand, 4 printable chars] (iPhone/iPad videos)
  if (buf.length > 16 && buf.toString('latin1', 4, 8) === 'ftyp' && buf.readUInt32BE(0) >= 8 && buf.readUInt32BE(0) <= 512
      && /^[\x20-\x7e]{4}$/.test(buf.toString('latin1', 8, 12))) return buf.toString('latin1', 8, 12) === 'qt  ' ? 'mov' : 'mp4';
  if (buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
  return null;
}
const isVideoExt = (ext) => ['mov', 'mp4', 'webm'].includes(ext);
function saveUpload(name, buf) {
  if (!buf || !buf.length) throw new Error('Empty file');
  const ext = fileKind(buf);
  if (!ext) throw new Error('Only images (PNG, JPEG, GIF, WebP) or videos (MP4, MOV, WebM) can be attached');
  if (buf.length > (isVideoExt(ext) ? UPLOAD_MAX : IMAGE_MAX)) throw new Error(isVideoExt(ext) ? 'Video is too large (max 95 MB)' : 'Image is too large (max 20 MB)');
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  const base = String(name || 'image').replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = path.join(UPLOAD_DIR, `${stamp}-${crypto.randomBytes(3).toString('hex')}-${base}.${ext}`);
  fs.writeFileSync(file, buf, { mode: 0o600 });
  return file;
}
function cleanUploads() { // keep a week
  try {
    for (const f of fs.readdirSync(UPLOAD_DIR)) {
      const p = path.join(UPLOAD_DIR, f);
      if (Date.now() - fs.statSync(p).mtimeMs > 7 * 86400e3) fs.unlinkSync(p);
    }
  } catch {}
}
// ---------- 🎤 voice to text (hub only, opt-in: needs an OpenAI key set on the server) ----------
// The app records your voice and sends it here; the hub forwards it to OpenAI's transcription API
// (the key never leaves the server) and returns the text, which the app types into the prompt.
// Only the recording goes out, only to api.openai.com; it is neither stored nor logged here.
const voiceConfig = () => (HUB ? loadJSON(VOICE_FILE, null) : null);
const voiceOn = () => !!(voiceConfig() || {}).key;
const VOICE_HINT = 'Claude Code, terminal, git, GitHub, npm, Node.js, TypeScript, JavaScript, Python, React, API, JSON, commit, push, pull request, deploy, server, hub, iPad.';
function openaiTranscribe(cfg, audio, type, { languages = true } = {}) {
  return new Promise((resolve) => {
    const boundary = `----cg${crypto.randomBytes(12).toString('hex')}`;
    const ext = /mp4|m4a|aac/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : /wav/.test(type) ? 'wav' : 'webm';
    const field = (name, value) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    let head = field('model', cfg.model || 'gpt-transcribe') + field('response_format', 'json') + field('prompt', VOICE_HINT);
    if (languages) for (const l of cfg.languages || ['he', 'en']) head += field('languages[]', l);
    head += `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="voice.${ext}"\r\nContent-Type: ${type || 'application/octet-stream'}\r\n\r\n`;
    const body = Buffer.concat([Buffer.from(head), audio, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const req = https.request('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', timeout: 90000,
      headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length } }, (res) => {
      let data = ''; res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => { let j = {}; try { j = JSON.parse(data); } catch {} resolve({ status: res.statusCode, text: j.text, error: j.error && j.error.message }); });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
    req.end(body);
  });
}
async function transcribe(audio, type) {
  const cfg = voiceConfig();
  if (!cfg || !cfg.key) return { status: 404, error: 'Voice is not set up on the hub yet' };
  let r = await openaiTranscribe(cfg, audio, type);
  // the language hint (he, en) is optional: if OpenAI refuses it, let the model detect the language
  if (r.status === 400 && /language/i.test(r.error || '')) r = await openaiTranscribe(cfg, audio, type, { languages: false });
  if (r.status === 200 && typeof r.text === 'string') return { status: 200, text: r.text.trim() };
  const why = r.status === 401 ? 'The OpenAI key was refused. Set it again on the server.'
    : r.status === 429 ? 'OpenAI says the quota is used up or too many requests. Check your OpenAI billing.'
    : r.status === 0 ? `Could not reach OpenAI (${r.error})` : `OpenAI error ${r.status}: ${r.error || 'unknown'}`;
  console.error(`Voice: transcription failed (HTTP ${r.status})`); // never the audio, text or key
  return { status: 502, error: why };
}

const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const HUB_PUBLIC = new Set(['/login', '/login.html', '/style.css', '/themes.js', '/manifest.webmanifest', '/icon-180.png', '/icon-512.png']);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}`);
  const tokenOk = url.searchParams.get('token') === TOKEN && isLocalDirect(req);
  const authed = tokenOk || hubLoggedIn(req);

  // basic hardening for pages served through the internet
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (HUB) res.setHeader('X-Frame-Options', 'SAMEORIGIN');

  // Claude Code hooks: only from this machine, with the token
  if (req.method === 'POST' && url.pathname.startsWith('/hook/')) {
    if (!tokenOk) { res.writeHead(403); return res.end(); }
    const [, , id, ev] = url.pathname.split('/');
    let payload = {};
    try { payload = JSON.parse((await readBody(req)) || '{}'); } catch {}
    handleHook(id, ev, payload);
    return json(res, 200, {});
  }

  // ----- hub login -----
  if (HUB && url.pathname === '/login' && req.method === 'POST') {
    const ip = clientIp(req);
    const f = failed.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) { res.writeHead(303, { Location: '/login?e=locked' }); return res.end(); }
    const form = new URLSearchParams(await readBody(req, 10000));
    if (checkPassword(form.get('password') || '')) {
      failed.delete(ip);
      const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
      res.writeHead(303, {
        'Set-Cookie': `cg_hub=${newLogin()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${LOGIN_DAYS * 86400}${secure}`,
        Location: '/',
      });
      return res.end();
    }
    f.n += 1;
    if (f.n >= 5) { f.until = Date.now() + 15 * 60e3; f.n = 0; }
    failed.set(ip, f);
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    res.writeHead(303, { Location: f.until > Date.now() ? '/login?e=locked' : '/login?e=wrong' });
    return res.end();
  }
  if (HUB && url.pathname === '/logout' && req.method === 'POST') {
    const c = cookieOf(req, 'cg_hub');
    if (c) { delete logins[sha(c)]; saveJSON(LOGINS_FILE, logins); }
    res.writeHead(303, { 'Set-Cookie': 'cg_hub=; Max-Age=0; Path=/', Location: '/login' });
    return res.end();
  }
  if (HUB && !authed) {
    if (url.pathname === '/login') return serveFile(res, path.join(PUBLIC, 'login.html'));
    if (HUB_PUBLIC.has(url.pathname)) return serveFile(res, path.join(PUBLIC, url.pathname.slice(1)));
    if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'login required' });
    res.writeHead(303, { Location: '/login' });
    return res.end();
  }

  // ----- folders / conversations (on this machine or, via the hub, on another one) -----
  if (url.pathname === '/api/conversations' || url.pathname === '/api/dirs' || url.pathname === '/api/projects') {
    if (!authed) return json(res, 403, {});
    const machine = url.searchParams.get('machine');
    const p = url.searchParams.get('path');
    const method = url.pathname.slice(5); // dirs | conversations | projects
    if (HUB && machine && machine !== 'local') return json(res, 200, (await agentRpc(machine, method, p)) || {});
    return json(res, 200, method === 'dirs' ? { home: os.homedir(), dirs: listDirs(p) }
      : method === 'projects' ? { home: os.homedir(), projects: listProjects() } : { conversations: listConversations(p) });
  }

  // ----- hub: machines -----
  if (url.pathname === '/api/machines') {
    if (!authed || !HUB) return json(res, 403, {});
    if (req.method === 'POST') {
      let body = {};
      try { body = JSON.parse(await readBody(req, 10000)); } catch {}
      const { key, token } = pairMachine(body.name);
      return json(res, 200, { key, token, url: `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}` });
    }
    if (req.method === 'DELETE') { removeMachine(url.searchParams.get('key')); return json(res, 200, { ok: true }); }
    return json(res, 200, { hub: MACHINE_NAME, machines: machinesStatus() });
  }

  // ----- attach an image to a session (here, or via the hub on another machine) -----
  if (url.pathname === '/api/upload') {
    if (!authed) return json(res, 403, {});
    if (req.method !== 'POST') return json(res, 405, {});
    try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); }
    const id = url.searchParams.get('id') || '';
    const name = (url.searchParams.get('name') || 'image').slice(0, 120);
    // too large: answer first (so the iPad can say why), then drop the connection
    const tooBig = () => { res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' }); res.end(JSON.stringify({ error: 'File is too large (max 95 MB)' })); res.on('finish', () => req.destroy()); };
    if (Number(req.headers['content-length']) > UPLOAD_MAX) return tooBig();
    const buf = await readBuffer(req, UPLOAD_MAX);
    if (!buf) return tooBig();
    const sp = HUB ? splitId(id) : null;
    if (sp) { // a session on a Mac: send the image there, through its link to this hub
      const a = agents.get(sp[0]);
      const r = await agentRpc(sp[0], 'upload', null, { name, data: buf.toString('base64') }, 30000 + buf.length / 20); // ~20 KB/ms… plenty for a video
      if (!r) return json(res, 502, { error: `Could not send the image to ${a ? a.name : 'that Mac'}. Is it online and updated to the latest Claude Grid?` });
      return json(res, r.error ? 400 : 200, r);
    }
    if (!sessions.has(id)) return json(res, 404, { error: 'Session not found' });
    try { return json(res, 200, { path: saveUpload(name, buf) }); } catch (e) { return json(res, 400, { error: e.message }); }
  }

  // ----- 🎤 voice → text -----
  if (url.pathname === '/api/voice') {
    if (!authed || !HUB) return json(res, 403, {});
    if (req.method !== 'POST') return json(res, 405, {});
    try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); }
    const audio = await readBuffer(req, 24 * 1024 * 1024); // OpenAI's limit is 25 MB
    if (!audio) return json(res, 413, { error: 'Recording is too long' });
    if (!audio.length) return json(res, 400, { error: 'Nothing was recorded' });
    const r = await transcribe(audio, String(req.headers['content-type'] || '').split(';')[0]);
    return json(res, r.status, r.status === 200 ? { text: r.text } : { error: r.error });
  }

  // ----- hub: push notifications (this device's subscription) -----
  if (url.pathname === '/api/push') {
    if (!authed || !HUB) return json(res, 403, {});
    // only from the hub's own pages (the login cookie is SameSite=Lax, this is a second check)
    if (req.method !== 'GET') { try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); } }
    if (req.method === 'GET') return json(res, 200, { key: pushVapid().publicKey });
    let body = {};
    try { body = JSON.parse(await readBody(req, 20000)); } catch {}
    const sub = body.subscription || {};
    if (req.method === 'DELETE') { pushSubs = pushSubs.filter((x) => x.endpoint !== sub.endpoint); savePushSubs(); return json(res, 200, { ok: true }); }
    if (req.method !== 'POST') return json(res, 405, {});
    if (!webPush.allowedEndpoint(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return json(res, 400, { error: 'This browser\'s push service is not supported' });
    const list = (v) => (Array.isArray(v) ? v.slice(0, 500).map((x) => String(x).slice(0, 200)) : []);
    const h = body.hidden || {};
    const rec = { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
      hidden: { ids: list(h.ids), tags: list(h.tags), machines: list(h.machines) }, since: Date.now() };
    const old = pushSubs.find((x) => x.endpoint === rec.endpoint);
    pushSubs = [...pushSubs.filter((x) => x.endpoint !== rec.endpoint), { ...rec, since: old ? old.since : rec.since }].slice(-20);
    if (!pushVapid().subject) { pushVapid().subject = `https://${req.headers.host}`; saveJSON(PUSH_VAPID_FILE, pushVapid()); }
    savePushSubs();
    if (body.test) {
      const r = await webPush.send(pushVapid(), pushVapid().subject, rec, { title: 'Claude Grid', body: 'Notifications are on for this device.', tag: 'cg-test' });
      if (r.gone) { pushSubs = pushSubs.filter((x) => x.endpoint !== rec.endpoint); savePushSubs(); }
      return json(res, 200, { ok: r.status >= 200 && r.status < 300, status: r.status });
    }
    return json(res, 200, { ok: true });
  }

  // ----- Mac: connection to a hub -----
  if (url.pathname === '/api/hub-config') {
    if (!tokenOk) return json(res, 403, {});
    if (req.method === 'POST') {
      let body = {};
      try { body = JSON.parse(await readBody(req, 10000)); } catch {}
      const u = String(body.url || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\/[^\s]+$/i.test(u) || !String(body.token || '').startsWith('cgm_')) return json(res, 400, { error: 'Check the hub address and the pairing code' });
      saveJSON(HUB_CONFIG_FILE, { url: u, token: String(body.token).trim(), name: String(body.name || MACHINE_NAME).slice(0, 40) });
      connectHub();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'DELETE') { try { fs.unlinkSync(HUB_CONFIG_FILE); } catch {} connectHub(); return json(res, 200, { ok: true }); }
    const cfg = hubConfig();
    return json(res, 200, { url: cfg && cfg.url, name: (cfg && cfg.name) || MACHINE_NAME, ...hubState });
  }

  if (url.pathname.startsWith('/vendor/')) {
    const [, , pkg, ...rest] = url.pathname.split('/');
    const root = VENDOR[pkg];
    const file = root && safeJoin(root, rest.join('/'));
    if (!file) { res.writeHead(404); return res.end(); }
    return serveFile(res, file);
  }

  const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const file = safeJoin(PUBLIC, rel);
  if (!file) { res.writeHead(404); return res.end(); }
  serveFile(res, file);
});

// a 95 MB video over a slow phone connection can take longer than Node's default 5 minutes
server.requestTimeout = 30 * 60e3;

// ---------- WebSocket ----------
const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url, `http://${HOST}`);
  const deny = (code = 403) => { sock.write(`HTTP/1.1 ${code} Forbidden\r\n\r\n`); sock.destroy(); };

  // a Mac connecting to this hub
  if (url.pathname === '/agent') {
    if (!HUB) return deny();
    const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const rec = tok && machinesDb().machines.find((x) => x.tokenHash === sha(tok));
    if (!rec) return deny(401);
    let name = '';
    try { name = decodeURIComponent(req.headers['x-claude-grid-machine'] || ''); } catch {}
    return wss.handleUpgrade(req, sock, head, (ws) => attachAgent(ws, rec, name));
  }

  if (url.pathname !== '/ws' && url.pathname !== '/browser/ws') return deny();
  const origin = req.headers.origin || '';
  const localOrigin = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  let sameHost = false;
  try { sameHost = new URL(origin).host === req.headers.host; } catch {}
  const tokenOk = url.searchParams.get('token') === TOKEN && isLocalDirect(req) && localOrigin;
  const loginOk = HUB && hubLoggedIn(req) && sameHost;
  if (!tokenOk && !loginOk) return deny();
  if (url.pathname === '/browser/ws') {
    if (!BROWSER) return deny(404);
    return vncWss.handleUpgrade(req, sock, head, (ws) => bridgeVnc(ws));
  }
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws));
});


// =====================================================================
// Small JSON helpers
// =====================================================================
function loadJSON(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
function saveJSON(f, v) {
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, f);
}
const sha = (x) => crypto.createHash('sha256').update(String(x)).digest('hex');
const toUI = (obj) => { const str = JSON.stringify(obj); for (const ws of clients) if (!ws.isHubLink && ws.readyState === 1) ws.send(str); };

// =====================================================================
// HUB: push notifications (see push.js) — "needs you" / "finished" while Claude Grid is closed
// =====================================================================
let vapidCache = null;
function pushVapid() {
  if (!vapidCache) {
    vapidCache = loadJSON(PUSH_VAPID_FILE, null);
    if (!vapidCache || !vapidCache.privateKeyPem) { vapidCache = webPush.makeVapid(); saveJSON(PUSH_VAPID_FILE, vapidCache); }
  }
  return vapidCache;
}
let pushSubs = HUB ? loadJSON(PUSH_SUBS_FILE, []) : [];
const savePushSubs = () => { try { saveJSON(PUSH_SUBS_FILE, pushSubs); } catch {} };
const lastPush = new Map(); // id → time, so a flapping session can't flood the iPad
function pushStatus(id, m, status, message) {
  if (!HUB || restoring || shuttingDown || !pushSubs.length) return;
  if (status !== 'needs' && status !== 'done') return;
  // someone is looking at Claude Grid right now → the page itself shows it, no push
  for (const ws of clients) if (!ws.isHubLink && ws.visible && ws.readyState === 1) return;
  const key = `${id}:${status}`;
  if (Date.now() - (lastPush.get(key) || 0) < 10_000) return;
  lastPush.set(key, Date.now());
  const what = status === 'needs' ? 'needs you' : 'finished';
  for (const sub of pushSubs.slice()) {
    const h = sub.hidden || {};
    const tagKey = m.tag ? String(m.tag).toLowerCase() : '\u0000none';
    // hidden on that device (screen-sharing privacy) → no name, no message
    const secret = (h.ids || []).includes(id) || (h.tags || []).includes(tagKey) || (h.machines || []).includes(m.machineKey || 'local');
    const payload = secret
      ? { title: `A hidden session ${what}`, body: '', tag: `cg-${id}` }
      : { title: `${m.name}${m.machine ? ` (${m.machine})` : ''}: ${what}`, body: String(message || '').slice(0, 140), tag: `cg-${id}`, id };
    webPush.send(pushVapid(), pushVapid().subject || 'https://localhost', sub, payload, { urgency: status === 'needs' ? 'high' : 'normal', topic: crypto.createHash('sha256').update(id).digest('base64url').slice(0, 32) })
      .then((r) => {
        if (r.gone) { pushSubs = pushSubs.filter((x) => x.endpoint !== sub.endpoint); savePushSubs(); }
        else if (r.status && (r.status < 200 || r.status >= 300)) console.error(`Push failed: HTTP ${r.status}`);
      });
  }
}

// =====================================================================
// HUB: other machines' sessions (only when CLAUDE_GRID_HUB=1)
// =====================================================================
const SEP = '~';
const agents = new Map(); // machine key -> { key, name, ws, online, sessions, order, buffers }
const remoteId = (key, id) => `${key}${SEP}${id}`;
const splitId = (id) => { const i = String(id || '').indexOf(SEP); return i < 0 ? null : [id.slice(0, i), id.slice(i + 1)]; };
let hubOrder = HUB ? loadJSON(ORDER_FILE, []) : [];
const pendingRpc = new Map();

function hubUiList() {
  const all = new Map();
  for (const m of localList()) all.set(m.id, m);
  for (const a of agents.values()) {
    for (const lid of a.order) {
      const m = a.sessions.get(lid);
      if (!m) continue;
      const id = remoteId(a.key, lid);
      all.set(id, {
        ...m, id, machine: a.name, machineKey: a.key, offline: !a.online,
        status: a.online ? m.status : 'offline',
        message: a.online ? m.message : `${a.name} is offline — it reconnects by itself`,
      });
    }
  }
  const ids = hubOrder.filter((id) => all.has(id));
  for (const id of all.keys()) if (!ids.includes(id)) ids.push(id);
  if (ids.join() !== hubOrder.filter((id) => all.has(id)).join() || ids.length !== hubOrder.length) {
    // keep order entries of offline/unknown machines too, so they return to their place
    const keep = hubOrder.filter((id) => !all.has(id) && splitId(id));
    hubOrder = [...ids, ...keep];
    try { saveJSON(ORDER_FILE, hubOrder); } catch {}
  }
  return ids.map((id) => all.get(id));
}

function onAgentMessage(a, m) {
  const id = m.id ? remoteId(a.key, m.id) : null;
  switch (m.t) {
    case 'list': {
      const seen = new Set();
      a.order = (m.sessions || []).map((x) => x.id);
      for (const x of m.sessions || []) { a.sessions.set(x.id, x); seen.add(x.id); }
      for (const lid of [...a.sessions.keys()]) {
        if (!seen.has(lid)) { a.sessions.delete(lid); a.buffers.delete(lid); toUI({ t: 'closed', id: remoteId(a.key, lid) }); }
      }
      sendList();
      break;
    }
    case 'output': {
      let b = (a.buffers.get(m.id) || '') + m.data;
      if (b.length > SCROLLBACK_CHARS) b = b.slice(-SCROLLBACK_CHARS);
      a.buffers.set(m.id, b);
      toUI({ t: 'output', id, data: m.data });
      break;
    }
    case 'snapshot': a.buffers.set(m.id, m.data || ''); toUI({ t: 'snapshot', id, data: m.data || '' }); break;
    case 'status': {
      const x = a.sessions.get(m.id);
      const prev = x && x.status;
      if (x) { x.status = m.status; x.message = m.message; x.since = m.since; }
      toUI({ ...m, id });
      if (x && prev !== m.status && !m.restored) pushStatus(id, { name: x.name, tag: x.tag, machine: a.name, machineKey: a.key }, m.status, m.message);
      break;
    }
    case 'size': { const x = a.sessions.get(m.id); if (x) { x.cols = m.cols; x.rows = m.rows; } toUI({ ...m, id }); break; }
    case 'closed': a.sessions.delete(m.id); a.buffers.delete(m.id); toUI({ t: 'closed', id }); sendList(); break;
    case 'error': toUI({ t: 'error', message: `${a.name}: ${m.message}` }); break;
    case 'rpcResult': { const done = pendingRpc.get(m.rid); if (done) { pendingRpc.delete(m.rid); done(m.result); } break; }
  }
}

function agentRpc(key, method, p, extra = {}, timeout = 6000) {
  const a = agents.get(key);
  if (!a || !a.online) return Promise.resolve(null);
  const rid = crypto.randomBytes(6).toString('hex');
  return new Promise((resolve) => {
    pendingRpc.set(rid, resolve);
    a.ws.send(JSON.stringify({ ...extra, t: 'rpc', rid, method, path: p }));
    setTimeout(() => { if (pendingRpc.delete(rid)) resolve(null); }, timeout);
  });
}

// messages from a UI window that concern other machines
function hubRoute(m, ws) {
  const send = (a, obj) => { if (a && a.online && a.ws.readyState === 1) { a.ws.send(JSON.stringify(obj)); return true; } return false; };
  if (m.t === 'create' && m.machine && m.machine !== 'local') {
    const a = agents.get(m.machine);
    const { machine, ...rest } = m;
    if (!send(a, rest)) ws.send(JSON.stringify({ t: 'error', message: `${a ? a.name : 'That machine'} is offline` }));
    return true;
  }
  if (m.t === 'ack' && m.all) { for (const a of agents.values()) send(a, { t: 'ack', all: true }); return false; }
  if (m.t === 'setTag' && Array.isArray(m.ids)) {
    const local = [], byAgent = new Map();
    for (const x of m.ids) {
      const sp = splitId(x);
      if (!sp) local.push(x);
      else { if (!byAgent.has(sp[0])) byAgent.set(sp[0], []); byAgent.get(sp[0]).push(sp[1]); }
    }
    if (local.length) handleClientMessage({ ...m, ids: local }, ws);
    for (const [k, ids] of byAgent) send(agents.get(k), { t: 'setTag', ids, tag: m.tag });
    return true;
  }
  if (m.t === 'setOrder' && Array.isArray(m.ids)) {
    const cur = hubUiList().map((x) => x.id);
    if (m.ids.length === cur.length && m.ids.every((x) => cur.includes(x))) {
      hubOrder = [...m.ids, ...hubOrder.filter((x) => !cur.includes(x))];
      try { saveJSON(ORDER_FILE, hubOrder); } catch {}
      const loc = m.ids.filter((x) => !splitId(x));
      if (loc.length === order.length) { order = loc; saveState(); }
      sendList();
    }
    return true;
  }
  const sp = splitId(m.id);
  if (sp) {
    const a = agents.get(sp[0]);
    if (!send(a, { ...m, id: sp[1] }) && m.t !== 'resize' && m.t !== 'input') {
      ws.send(JSON.stringify({ t: 'error', message: `${a ? a.name : 'That machine'} is offline right now` }));
    }
    return true;
  }
  return false;
}

function hubGreet(ws) {
  for (const a of agents.values()) {
    for (const lid of a.order) ws.send(JSON.stringify({ t: 'snapshot', id: remoteId(a.key, lid), data: a.buffers.get(lid) || '' }));
  }
}

if (HUB) {
  uiListHook = hubUiList;
  hubRouteHook = hubRoute;
  hubGreetHook = hubGreet;
}

// ---------- paired machines (hub) ----------
const machinesDb = () => loadJSON(AGENTS_FILE, { machines: [] });
function pairMachine(name) {
  const db = machinesDb();
  const token = `cgm_${crypto.randomBytes(32).toString('base64url')}`;
  const key = `m${crypto.randomBytes(3).toString('hex')}`;
  db.machines.push({ key, name: String(name || 'Mac').slice(0, 40), tokenHash: sha(token), created: Date.now() });
  saveJSON(AGENTS_FILE, db);
  return { key, token };
}
function removeMachine(key) {
  const db = machinesDb();
  db.machines = db.machines.filter((x) => x.key !== key);
  saveJSON(AGENTS_FILE, db);
  const a = agents.get(key);
  if (a) { try { a.ws.close(4001, 'removed'); } catch {} agents.delete(key); }
  hubOrder = hubOrder.filter((id) => !id.startsWith(key + SEP));
  try { saveJSON(ORDER_FILE, hubOrder); } catch {}
  sendList();
}
function machinesStatus() {
  return machinesDb().machines.map((x) => {
    const a = agents.get(x.key);
    return { key: x.key, name: (a && a.name) || x.name, online: !!(a && a.online), sessions: a ? a.order.length : 0, created: x.created };
  });
}

function attachAgent(ws, rec, nameHint) {
  let a = agents.get(rec.key);
  if (a && a.ws && a.ws !== ws) { try { a.ws.close(4000, 'replaced'); } catch {} }
  if (!a) { a = { key: rec.key, sessions: new Map(), order: [], buffers: new Map() }; agents.set(rec.key, a); }
  a.name = String(nameHint || rec.name).slice(0, 40);
  a.ws = ws;
  a.online = true;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => { let m; try { m = JSON.parse(raw); } catch { return; } onAgentMessage(a, m); });
  ws.on('close', () => { if (a.ws === ws) { a.online = false; sendList(); } });
  sendList();
}
// keep connections alive through proxies, drop dead ones
if (HUB) setInterval(() => {
  for (const a of agents.values()) {
    if (!a.online || !a.ws) continue;
    if (a.ws.isAlive === false) { try { a.ws.terminate(); } catch {} continue; }
    a.ws.isAlive = false;
    try { a.ws.ping(); } catch {}
  }
}, 25000).unref();

// =====================================================================
// HUB login (password -> cookie). The hub is reachable from the internet,
// so everything except the login page needs a valid login.
// =====================================================================
function setPassword(pw) {
  if (!pw || pw.length < 10) throw new Error('Use at least 10 characters');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  saveJSON(AUTH_FILE, { salt, hash, set: Date.now() });
  saveJSON(LOGINS_FILE, {}); // log out everywhere
}
function checkPassword(pw) {
  const a = loadJSON(AUTH_FILE, null);
  if (!a || !pw) return false;
  const h = crypto.scryptSync(String(pw), a.salt, 64);
  const want = Buffer.from(a.hash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}
let logins = HUB ? loadJSON(LOGINS_FILE, {}) : {};
const LOGIN_DAYS = 30;
function newLogin() {
  const c = crypto.randomBytes(32).toString('base64url');
  logins[sha(c)] = Date.now() + LOGIN_DAYS * 86400e3;
  for (const [k, exp] of Object.entries(logins)) if (exp < Date.now()) delete logins[k];
  saveJSON(LOGINS_FILE, logins);
  return c;
}
function cookieOf(req, name) {
  const m = (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
}
function hubLoggedIn(req) {
  if (!HUB) return false;
  const c = cookieOf(req, 'cg_hub');
  const exp = c && logins[sha(c)];
  return !!exp && exp > Date.now();
}
const failed = new Map(); // ip -> { n, until }
// the LAST address is the one our own web server (Caddy) added — earlier ones could be faked
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
// direct local requests (the hooks, the Mac app) — not something forwarded by the web proxy
const isLocalDirect = (req) => /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '') && !req.headers['x-forwarded-for'];

// =====================================================================
// MAC side: connect OUT to a hub (configured in the app)
// =====================================================================
let hubLink = null, hubTimer = null, hubBackoff = 1000;
let hubState = { state: 'off' };
const hubConfig = () => loadJSON(HUB_CONFIG_FILE, null);
function broadcastHubState() { toUI({ t: 'hubState', ...hubState }); }
function connectHub() {
  clearTimeout(hubTimer);
  if (hubLink) { const old = hubLink; hubLink = null; try { old.close(); } catch {} }
  const cfg = hubConfig();
  if (HUB || !cfg || !cfg.url || !cfg.token) { hubState = { state: 'off' }; broadcastHubState(); return; }
  const wsUrl = cfg.url.replace(/^http/i, 'ws').replace(/\/+$/, '') + '/agent';
  let ws;
  try {
    ws = new WebSocket(wsUrl, { headers: { Authorization: `Bearer ${cfg.token}`, 'X-Claude-Grid-Machine': encodeURIComponent(cfg.name || MACHINE_NAME) }, handshakeTimeout: 15000, maxPayload: 256 * 1024 * 1024 }); // videos attached on the iPad come through here
  } catch (e) { hubState = { state: 'error', url: cfg.url, error: e.message }; broadcastHubState(); return; }
  ws.isHubLink = true;
  hubLink = ws;
  hubState = { state: 'connecting', url: cfg.url };
  broadcastHubState();
  ws.on('open', () => { hubBackoff = 1000; hubState = { state: 'connected', url: cfg.url, since: Date.now() }; broadcastHubState(); attachClient(ws); });
  ws.on('unexpected-response', (_req, res) => {
    hubState = { state: 'rejected', url: cfg.url, error: res.statusCode === 401 || res.statusCode === 403 ? 'The hub did not accept the pairing code' : `HTTP ${res.statusCode}` };
    broadcastHubState();
  });
  ws.on('error', (e) => { if (hubState.state !== 'rejected') hubState = { state: 'error', url: cfg.url, error: e.message }; });
  ws.on('close', () => {
    clients.delete(ws);
    if (hubLink !== ws) return;
    if (hubState.state === 'connected' || hubState.state === 'connecting') hubState = { state: 'disconnected', url: cfg.url };
    broadcastHubState();
    hubTimer = setTimeout(connectHub, hubBackoff);
    hubBackoff = Math.min(hubBackoff * 2, 10000);
  });
}

// Send everything a new viewer needs: the list and each terminal's recent screen.
function greet(ws) {
  ws.send(JSON.stringify(ws.isHubLink ? { t: 'list', sessions: localList() } : { t: 'list', sessions: uiList(), hub: HUB, machine: MACHINE_NAME, browser: BROWSER, voice: voiceOn() }));
  for (const id of order) {
    const s = sessions.get(id);
    ws.send(JSON.stringify({ t: 'snapshot', id, data: s.buffer }));
  }
  if (!ws.isHubLink && hubGreetHook) hubGreetHook(ws);
}

function attachClient(ws) {
  clients.add(ws);
  greet(ws);
  ws.on('close', () => clients.delete(ws));
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!ws.isHubLink && hubRouteHook && hubRouteHook(m, ws)) return;
    handleClientMessage(m, ws);
  });
}

function handleClientMessage(m, ws) {
  const s = m.id ? sessions.get(m.id) : null;
  try {
    switch (m.t) {
      case 'input': if (s && s.pty) s.pty.write(m.data); break;
      case 'visible': ws.visible = !!m.v; break; // is this window on screen? (no push while you're looking)
      case 'resize':
        if (s && m.cols > 1 && m.rows > 1) {
          if (s.cols !== (m.cols | 0) || s.rows !== (m.rows | 0)) {
            s.cols = m.cols | 0; s.rows = m.rows | 0;
            if (s.pty) s.pty.resize(s.cols, s.rows);
            broadcast({ t: 'size', id: s.id, cols: s.cols, rows: s.rows });
          }
        }
        break;
      case 'create': {
        const sid = typeof m.resumeId === 'string' && /^[\w-]{6,80}$/.test(m.resumeId.trim()) ? m.resumeId.trim() : null;
        createSession({ name: m.name, cwd: m.cwd, mode: m.mode === 'shell' ? 'shell' : 'claude', claudeSessionId: sid, resume: !!sid, tag: m.tag });
        break;
      }
      case 'close': closeSession(m.id); break;
      case 'restart': restartSession(m.id); break;
      case 'rename': if (s && m.name) { s.name = String(m.name).slice(0, 60); saveState(); sendList(); } break;
      case 'setTag': {
        const ids = Array.isArray(m.ids) ? m.ids : m.id ? [m.id] : [];
        for (const x of ids) { const t = sessions.get(x); if (t) t.tag = cleanTag(m.tag); }
        saveState(); sendList();
        break;
      }
      case 'ack': { // "mark as done": you've seen it, stop highlighting
        const list = m.all ? [...sessions.values()] : s ? [s] : [];
        for (const x of list) if (x.status === 'done' || (m.force && x.status === 'needs')) setStatus(x, 'seen', 'Marked as done');
        break;
      }
      case 'setOrder':
        if (Array.isArray(m.ids) && m.ids.length === order.length && m.ids.every((x) => sessions.has(x))) {
          order = m.ids.slice(); saveState(); sendList();
        }
        break;
      case 'rpc': { // a hub asking this machine for folder / conversation lists
        let result = null;
        if (m.method === 'dirs') result = { home: os.homedir(), dirs: listDirs(m.path) };
        if (m.method === 'conversations') result = { conversations: listConversations(m.path) };
        if (m.method === 'projects') result = { home: os.homedir(), projects: listProjects() };
        if (m.method === 'upload') { // an image or video attached on the iPad for a session on this Mac
          try { result = { path: saveUpload(m.name, Buffer.from(String(m.data || ''), 'base64')) }; } catch (e) { result = { error: e.message }; }
        }
        ws.send(JSON.stringify({ t: 'rpcResult', rid: m.rid, result }));
        break;
      }
    }
  } catch (e) {
    ws.send(JSON.stringify({ t: 'error', message: e.message }));
  }
}

wss.on('connection', (ws) => attachClient(ws));

// ---------- live browser: WebSocket <-> VNC (VNC itself listens on localhost only) ----------
const vncWss = new WebSocketServer({ noServer: true, perMessageDeflate: false, handleProtocols: (p) => (p.has('binary') ? 'binary' : false) });
function bridgeVnc(ws) {
  const tcp = net.connect(VNC_PORT, '127.0.0.1');
  tcp.setNoDelay(true);
  tcp.on('data', (d) => { if (ws.readyState === 1) ws.send(d); });
  ws.on('message', (d) => tcp.write(d));
  const end = () => { try { tcp.destroy(); } catch {} try { ws.close(); } catch {} };
  tcp.on('error', end); tcp.on('close', end); ws.on('close', end); ws.on('error', end);
}

// ---------- start ----------
let started = null;
function start() {
  if (started) return started;
  started = new Promise((resolve, reject) => {
    const saved = loadState();
    // keep a backup of the last good list before we start changing it
    if (saved.length) { try { fs.writeFileSync(`${STATE_FILE}.bak`, JSON.stringify(saved, null, 2)); } catch {} }
    restoring = true;
    for (const x of saved) {
      try { createSession({ ...x, resume: true }); } catch (e) { console.error(`Could not restore ${x.name}: ${e.message}`); }
    }
    restoring = false;
    cleanUploads();
    saveState();
    server.once('error', reject);
    server.listen(PORT, HOST, () => {
      const link = `http://${HOST}:${PORT}/?token=${TOKEN}`;
      fs.writeFileSync(path.join(DATA_DIR, 'url'), link);
      fs.writeFileSync(path.join(DATA_DIR, 'pid'), String(process.pid));
      // A hub runs under systemd, so stdout ends up in the system log: don't write the token there.
      // (It's still in ~/.claude-grid/url, readable only by this user.)
      console.log(HUB ? `\n  Claude Grid is running as a hub ("${MACHINE_NAME}") on http://${HOST}:${PORT}\n`
                      : `\n  Claude Grid is running:\n  ${link}\n`);
      if (HUB && !loadJSON(AUTH_FILE, null)) console.log('  ⚠ No hub password yet. Run: node server.js set-password\n');
      connectHub();
      resolve(link);
    });
  });
  return started;
}

function shutdown() {
  saveState();
  shuttingDown = true;
  for (const s of sessions.values()) killSession(s);
}

const summary = () => [...sessions.values()].map((s) => ({ name: s.name, status: s.status }));

module.exports = { start, shutdown, summary, PORT, DATA_DIR };

async function cli(cmd, arg) {
  if (cmd === 'set-password') {
    let pw = process.env.CLAUDE_GRID_NEW_PASSWORD || '';
    if (!pw) {
      const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
      pw = await new Promise((r) => rl.question('New hub password (at least 10 characters): ', (x) => { rl.close(); r(x); }));
    }
    setPassword(pw.trim());
    console.log('Password saved. Everyone is logged out.');
    return true;
  }
  if (cmd === 'set-voice-key') { // 🎤: store the OpenAI key on the hub (typed hidden, checked, mode 600)
    let key = (process.env.CLAUDE_GRID_VOICE_KEY || '').trim();
    if (!key) {
      process.stdout.write('Paste your OpenAI API key (it will not be shown): ');
      key = await new Promise((resolve) => {
        let k = ''; const stdin = process.stdin;
        if (stdin.isTTY) stdin.setRawMode(true);
        stdin.resume(); stdin.setEncoding('utf8');
        stdin.on('data', function onData(ch) {
          for (const c of ch) {
            if (c === '\r' || c === '\n' || c === '\u0004') { if (stdin.isTTY) stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); process.stdout.write('\n'); return resolve(k.trim()); }
            if (c === '\u0003') { process.stdout.write('\n'); process.exit(1); }
            if (c === '\u007f') k = k.slice(0, -1); else k += c;
          }
        });
      });
    }
    if (!/^sk-[A-Za-z0-9_-]{20,}$/.test(key)) { console.log('That does not look like an OpenAI API key (it starts with "sk-"). Nothing was saved.'); return true; }
    const ok = await new Promise((resolve) => {
      https.get('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` }, timeout: 15000 }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', () => resolve(0));
    });
    if (ok !== 200) { console.log(ok === 401 ? 'OpenAI refused this key. Nothing was saved.' : `Could not check the key (HTTP ${ok}). Nothing was saved.`); return true; }
    saveJSON(VOICE_FILE, { provider: 'openai', model: 'gpt-transcribe', languages: ['he', 'en'], key });
    console.log('Key checked and saved. 🎤 appears in Claude Grid after a restart: systemctl restart claude-grid');
    return true;
  }
  if (cmd === 'remove-voice-key') { try { fs.unlinkSync(VOICE_FILE); } catch {} console.log('Voice key removed.'); return true; }
  if (cmd === 'pair') {
    const { token } = pairMachine(arg || 'Mac');
    console.log(`Pairing code for "${arg || 'Mac'}" (shown once):\n\n  ${token}\n`);
    return true;
  }
  if (cmd === 'machines') { console.log(machinesStatus()); return true; }
  return false;
}

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd) { cli(cmd, arg).then((ok) => process.exit(ok ? 0 : 1)).catch((e) => { console.error(e.message); process.exit(1); }); return; }
  start().catch((e) => { console.error(e.message); process.exit(1); });
  process.on('SIGINT', () => { shutdown(); process.exit(0); });
  process.on('SIGTERM', () => { shutdown(); process.exit(0); });
}
