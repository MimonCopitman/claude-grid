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
const APP_VERSION = require('./package.json').version; // sent to the UI: an open page reloads itself after an update
const https = require('https');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');
const pty = require('node-pty');
const webPush = require('./push');
const files = require('./files');
const macBrowserLib = require('./macbrowser');
const todoLib = require('./todos');
const updates = require('./updates');
const procs = require('./procs');
const { execFile, spawn } = require('child_process');

const PORT = Number(process.env.CLAUDE_GRID_PORT || 7681);
const HOST = '127.0.0.1';
const DATA_DIR = path.join(os.homedir(), '.claude-grid');
const STATE_FILE = path.join(DATA_DIR, 'sessions.json');
// Hub hardening: the server runs as its own user and starts sessions as CLAUDE_GRID_SESSION_USER
// (via a sudo rule limited to that user). Sessions then can't read the hub's secrets or code.
// On a Mac these are unset: sessions run as you, like before.
const SESSION_USER = process.env.CLAUDE_GRID_SESSION_USER || '';
const SESSION_HOME = process.env.CLAUDE_GRID_SESSION_HOME || os.homedir();
const SESSION_SHELL = process.env.CLAUDE_GRID_SESSION_SHELL || '/bin/bash';
// the hooks file must be readable by the session user; it holds no secrets
const SHARED_DIR = (SESSION_USER && process.env.CLAUDE_GRID_SHARED_DIR) || DATA_DIR;
const SETTINGS_FILE = path.join(SHARED_DIR, 'hooks-settings.json');
// 📦 Boxed sessions (2.0.74, hub only): the same hooks plus Claude Code's sandbox switched on. Open sessions (the default)
// run without it, like on a Mac; the hub's walls are the Linux users and the session firewall (server-setup.sh).
const BOXED_SETTINGS_FILE = path.join(SHARED_DIR, 'hooks-settings-boxed.json');
const BOXED_DOMAINS = ['github.com', 'api.github.com', 'codeload.github.com', 'objects.githubusercontent.com', 'raw.githubusercontent.com',
  'bitbucket.org', 'api.bitbucket.org', 'registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org'];
const TOKEN_FILE = path.join(DATA_DIR, 'token');
const SCROLLBACK_CHARS = 500_000;
const CLAUDE_CMD = process.env.CLAUDE_GRID_CMD || 'claude';
// Codex (OpenAI's coding agent, 2.0.56): a session can run `codex` instead of `claude`. Same terminal, same hooks.
const CODEX_CMD = process.env.CLAUDE_GRID_CODEX_CMD || 'codex';
const AGENT_NAME = { claude: 'Claude', codex: 'Codex' };
const isAgent = (s) => s.mode === 'claude' || s.mode === 'codex';
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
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
const { UPLOAD_MAX } = files;   // attachments are saved by files.js, as the session user
const VOICE_FILE = path.join(DATA_DIR, 'voice.json');            // on the hub: OpenAI key for 🎤 (mode 600)
const TODOS_FILE = path.join(DATA_DIR, 'todos.json');
const PROMPTS_FILE = path.join(DATA_DIR, 'prompts.json'); // ✎ saved prompts (2.0.65; mode 600)
// ⬆ hub updates (see /api/update and server-update.sh)
const UPDATE_REQUEST = path.join(DATA_DIR, 'update-request');                 // written by the hub: "please update"
const UPDATE_STATUS = '/var/lib/claude-grid-update/status.json';               // written by the root helper
const UPDATE_HELPER = '/usr/local/sbin/claude-grid-update';
let hubLatestCache = { at: 0, rel: null };
async function hubLatest() { // the newest release, asked of GitHub at most every hour
  if (Date.now() - hubLatestCache.at < 3600e3) return hubLatestCache.rel;
  hubLatestCache.at = Date.now();
  try { const r = await updates.latest(); hubLatestCache.rel = r ? { version: r.version, notes: r.notes, url: r.url, newer: updates.newer(r.version, APP_VERSION) } : null; } catch {}
  return hubLatestCache.rel;
}            // ☑ this machine's todos
const HUB_TODOS_FILE = path.join(DATA_DIR, 'hub-todos.json');    // on the hub: each Mac's todos (a copy) + changes waiting for it
// Live view of the browser Claude uses on the server (virtual screen + VNC on localhost only)
const BROWSER = process.env.CLAUDE_GRID_BROWSER === '1';
const CDP_PORT = Number(process.env.CLAUDE_GRID_CDP_PORT || 9222);   // the hub's always-open Chrome (cg-browser.service), localhost only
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
  `"http://127.0.0.1:$CLAUDE_GRID_PORT/hook/$CLAUDE_GRID_ID/${ev}?token=$CLAUDE_GRID_TOKEN&pid=$PPID" >/dev/null 2>&1 || true`;
// $PPID = the claude process that ran the hook (checked on Claude Code 2.1): see ownHook()
const hookSettings = { hooks: {} };
for (const ev of HOOK_EVENTS) {
  hookSettings.hooks[ev] = [{
    ...(ev === 'PostToolUse' || ev === 'PermissionRequest' ? { matcher: '*' } : {}),
    hooks: [{ type: 'command', command: hookCmd(ev), timeout: 5 }],
  }];
}
fs.mkdirSync(SHARED_DIR, { recursive: true, mode: SESSION_USER ? 0o755 : 0o700 });
fs.writeFileSync(SETTINGS_FILE, JSON.stringify(hookSettings, null, 2), { mode: 0o644 });
if (SESSION_USER) fs.writeFileSync(BOXED_SETTINGS_FILE, JSON.stringify({ ...hookSettings, sandbox: { enabled: true, failIfUnavailable: true,
  allowUnsandboxedCommands: false, network: { allowedDomains: BOXED_DOMAINS } } }, null, 2), { mode: 0o644 });

// Codex reads the same kind of hooks (same event names and JSON on stdin), passed with -c on its command line, so
// your ~/.codex/config.toml is never changed. Codex asks you once to approve new hooks ("hooks need review"); it
// remembers that by the command's text, which is why the script's path is fixed. We don't use
// --dangerously-bypass-hook-trust: it would also run hooks that a downloaded project brings in its own .codex folder.
// The script only reports to this machine (like Claude's hooks), prints nothing (Codex reads hook output) and
// always succeeds (a failing hook must never block Codex). On a hub the hooks come from the root-owned Codex policy.
const CODEX_HOOK = path.join(SHARED_DIR, 'codex-hook.sh');
const CODEX_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'Stop', 'SessionEnd'];
fs.writeFileSync(CODEX_HOOK, '#!/bin/sh\n# Claude Grid: tells Claude Grid what this Codex session is doing (only inside Claude Grid)\n' +
  'case "$1" in *[!A-Za-z]*|"") exit 0;; esac\n[ -n "$CLAUDE_GRID_ID" ] && [ -n "$CLAUDE_GRID_PORT" ] || { cat >/dev/null; exit 0; }\n' +
  'curl -s -m 2 -X POST -H \'Content-Type: application/json\' --data-binary @- ' +
  '"http://127.0.0.1:$CLAUDE_GRID_PORT/hook/$CLAUDE_GRID_ID/$1?token=$CLAUDE_GRID_TOKEN" >/dev/null 2>&1\nexit 0\n', { mode: 0o755 });
try { fs.chmodSync(CODEX_HOOK, 0o755); } catch {}
const tomlStr = (v) => JSON.stringify(String(v)); // a TOML basic string (same escapes as JSON for our text)
const codexArgs = (mcpScript) => [
  ...(SESSION_USER ? [] : CODEX_EVENTS.flatMap((ev) => ['-c', `hooks.${ev}=[{${ev === 'PostToolUse' || ev === 'PermissionRequest' ? 'matcher="*",' : ''}hooks=[{type="command",command=${tomlStr(`${shq(CODEX_HOOK)} ${ev}`)},timeout=3}]}]`])),
  // 🌐 the Mac's Claude Chrome, the same browser tool Claude gets
  ...(mcpScript ? ['-c', 'mcp_servers.claude-grid-chrome.command="/bin/bash"', '-c', `mcp_servers.claude-grid-chrome.args=[${tomlStr(mcpScript)}]`] : []),
];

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
  // 🌐 on a Mac, Claude also gets its own Chrome (--mcp-config). It goes *before* --settings: the option takes
  // several values, and the next option ends the list, so it can never swallow your own words.
  `claude() { local -a __cg_mcp; [ -n "$CLAUDE_GRID_MCP" ] && __cg_mcp=(--mcp-config "$CLAUDE_GRID_MCP"); command ${'$'}{=~__cg_bin} "${'$'}{__cg_mcp[@]}" --settings "$CLAUDE_GRID_SETTINGS" "$@"; }\n` +
  // Codex: the same idea, so plain `codex` typed in a session reports its status too
  `__cg_cx="${'$'}{CLAUDE_GRID_CODEX_CMD:-codex}"; [ "$__cg_cx" = codex ] && [ -n "${'$'}{aliases[codex]}" ] && __cg_cx="${'$'}{aliases[codex]}"\n` +
  `unalias codex 2>/dev/null\n` +
  `codex() { local -a __cg_a; __cg_a=(${codexArgs('').map(shq).join(' ')}); [ -n "$CLAUDE_GRID_CODEX_MCP" ] && __cg_a+=(-c 'mcp_servers.claude-grid-chrome.command="/bin/bash"' -c "mcp_servers.claude-grid-chrome.args=[\\"$CLAUDE_GRID_CODEX_MCP\\"]"); command ${'$'}{=~__cg_cx} "${'$'}{__cg_a[@]}" "$@"; }\n` +
  // restore normal ZDOTDIR so nested shells behave as usual
  `export ZDOTDIR="$CLAUDE_GRID_ORIG_ZDOTDIR"\n`);
fs.writeFileSync(path.join(ZDOT, '.zlogin'), `[ -f "$CLAUDE_GRID_ORIG_ZDOTDIR/.zlogin" ] && source "$CLAUDE_GRID_ORIG_ZDOTDIR/.zlogin"\n`);
const USER_SHELL = process.env.SHELL || (() => { try { return os.userInfo().shell; } catch { return ''; } })() || '/bin/zsh';
const IS_ZSH = path.basename(USER_SHELL) === 'zsh';

// ---------- sessions ----------
const sessions = new Map(); // id -> session
let order = [];
const clients = new Set();

const expandHome = (p) => (p && p.startsWith('~') ? path.join(SESSION_HOME, p.slice(1)) : p);
// Each session gets its own hook token: it can only report *its own* status (POST /hook/<id>/…),
// never read terminals, type into them or reach other machines like the full access token can.
const hookToken = (id) => crypto.createHmac('sha256', TOKEN).update(`hook:${id}`).digest('hex').slice(0, 40);
const sameSecret = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
// File work for sessions (folders, conversations, attachments): in-process on a Mac; on the hub
// as the session user, so the hub itself needs no access to Claude's files.
function asSessionUser(method, arg, data) {
  if (!SESSION_USER) return Promise.resolve(files.run(method, arg, data));
  return new Promise((resolve) => {
    const child = execFile('sudo', ['-n', '-u', SESSION_USER, '-H', '--', process.execPath, path.join(__dirname, 'files.js'), method],
      { maxBuffer: 16 * 1024 * 1024, timeout: 120000 }, (err, stdout) => {
        try { resolve(JSON.parse(stdout)); } catch { resolve({ error: 'Could not reach the session user (sudo rule missing?)' }); }
      });
    child.stdin.end(JSON.stringify({ arg, data: data ? data.toString('base64') : undefined }));
  });
}
// 📁 a download: the file (or a folder as .tar.gz) as a stream, read as the session user on the hub
function sessionFileStream(p) {
  const args = [path.join(__dirname, 'files.js'), 'cat'];
  const child = SESSION_USER
    ? spawn('sudo', ['-n', '-u', SESSION_USER, '-H', '--', process.execPath, ...args], { stdio: ['pipe', 'pipe', 'ignore'] })
    : spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  child.stdin.end(JSON.stringify({ arg: p }));
  return child;
}
const fileTickets = new Map(); // 📁 one-time download links: ticket → { path, name, dir, size, until }
const markOpen = (r) => { // which past conversations are open in a terminal right now
  const running = new Set([...sessions.values()].map((x) => x.claudeSessionId));
  if (r && Array.isArray(r.conversations)) for (const c of r.conversations) c.open = running.has(c.id);
  return r;
};
const newId = () => crypto.randomBytes(4).toString('hex');

function meta(s) {
  return {
    id: s.id, name: s.name, cwd: s.cwd, mode: s.mode,
    status: s.status, message: s.message, alive: !!s.pty,
    claudeSessionId: s.claudeSessionId || null, since: s.since, layout: s.layout || null, tag: s.tag || '',
    cols: s.cols, rows: s.rows, machine: MACHINE_NAME, machineKey: 'local',
    snoozeUntil: s.snoozeUntil || 0, // 💤 quiet until then, then a reminder (0 = not snoozed)
    ...(s.boxed ? { boxed: true } : {}),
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
      snoozeUntil: s.snoozeUntil || 0,
      ...(s.boxed ? { boxed: true } : {}),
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
// 📶 Terminal output goes only to windows that show that session (`watch`, see 'watch' below); a window that
// never sent one (Macs, desktop browsers, a hub link, older pages) gets everything, as before.
const wants = (ws, id) => !ws.watch || ws.watch.has(id);
function sendOutput(msg, uiOnly = false) {
  let str = null;
  for (const ws of clients) {
    if (ws.readyState !== 1 || (uiOnly && ws.isHubLink) || !wants(ws, msg.id)) continue;
    ws.send(str || (str = JSON.stringify(msg)));
  }
}
// What UI windows see: this machine's sessions, plus other machines' in hub mode.
let uiListHook = null;
let hubGreetHook = null;
// 📶 recent screen of a session from another machine (id) / every such id (no argument): hub → its Macs' sessions,
// a Mac signed in to a hub → the hub's sessions
let bufferHook = null;
let hubRouteHook = null; // in hub mode: sends messages for other machines' sessions to them
const uiList = () => (uiListHook ? uiListHook() : localList());
// on a hub, `versions` = each connected Mac's Claude Grid version (an old Mac lacks newer features: the UI says so)
const uiListMsg = () => ({ t: 'list', sessions: uiList(), hub: HUB, machine: MACHINE_NAME, browser: BROWSER || hubDesktop(), voice: voiceOn(), voiceLimit: voiceLimitNow(), version: APP_VERSION,
  canAwake: CAN_AWAKE, awake: !!awakeProc, canProcs: CAN_PROCS,
  boxable: [...(SESSION_USER ? ['local'] : []), ...(!HUB && hubView.state === 'on' && hubView.boxable ? ['hub'] : [])], // 📦
  ...(HUB ? {} : { hubView: { state: hubView.state, name: hubView.hubName, n: hubView.order.length } }),
  // which agents each machine can start ('local' = this one); a Mac older than 2.0.56 sends none: Claude only
  kinds: { ...(!HUB && hubView.state === 'on' ? hubView.kinds || {} : {}), local: KINDS(), ...(HUB ? Object.fromEntries([...agents.values()].map((a) => [a.key, a.kinds || ['claude']])) : {}) },
  ...(HUB ? { versions: Object.fromEntries([...agents.values()].map((a) => [a.key, a.version || ''])) } : {}) });
// Machines connected to a hub get the plain local list; UI windows get uiList().
function sendList() {
  const local = JSON.stringify({ t: 'list', sessions: localList(), kinds: KINDS() });
  const ui = JSON.stringify(uiListMsg());
  // 🔁 to the hub only when it changed (2.0.72): the hub sends its list back to our hub view, which runs sendList
  // again, so sending every time made a loop (~60 lists a second, every window redrawing nonstop)
  for (const ws of clients) if (ws.readyState === 1) {
    if (!ws.isHubLink) ws.send(ui);
    else if (ws.sentList !== local) { ws.sentList = local; ws.send(local); }
  }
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
  if (prev !== status && !restored && !isSnoozed(s)) pushStatus(s.id, { name: s.name, tag: s.tag, machine: MACHINE_NAME, machineKey: 'local' }, status, message);
}

// ---------- Codex: what its hooks don't tell (2.0.56) ----------
// Codex sends no hook while it starts up, nor for its own questions (trust this folder?, approve hooks?, a question
// asked mid-task). So, for Codex sessions only, the screen is read for its main screen ("OpenAI Codex" banner →
// quiet) and for a menu footer ("Press enter to confirm/continue" → needs you). Approvals already come as a hook.
// The text is only checked here (last 300 characters) and never stored or logged.
function watchCodex(s, d) {
  if (s.status !== 'starting' && s.status !== 'working' && !(s.status === 'needs' && s.cxAsk)) { s.cxText = ''; return; }
  s.cxText = ((s.cxText || '') + d.replace(ANSI, '')).slice(-300);
  if (/Press enter to (confirm|continue)/i.test(s.cxText)) {
    if (s.status !== 'needs') { s.cxAsk = true; setStatus(s, 'needs', 'Codex is asking a question'); }
    s.cxText = '';
  } else if (s.cxAsk && /OpenAI Codex|esc to interrupt|Working \(/i.test(s.cxText)) { // answered: it goes on
    s.cxAsk = false; s.cxText = ''; setStatus(s, s.cxBooted ? 'working' : 'idle', s.cxBooted ? 'Working' : 'Quiet');
  } else if (s.status === 'starting' && /OpenAI Codex/.test(s.cxText)) {
    s.cxText = ''; setStatus(s, 'idle', 'Quiet');
  }
}

// ---------- ⏹ you interrupted Claude (Esc / Ctrl+C) ----------
// Claude Code sends no hook when you stop it, so a stopped session stayed "working" (blue) for hours. After Esc or
// Ctrl+C on a working (or asking) session we read the next few seconds of its output: Claude Code prints
// "Interrupted · What should Claude do instead?". Only then the session goes quiet. The text is checked here and
// dropped: it never leaves this machine and is never logged (rule 8).
const INTERRUPT_WINDOW = 4000;
const ANSI = /\x1b\[[0-9;?<>=]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g;
function noteInterruptKey(s, data) {
  if ((data === '\x03' || data === '\x1b') && (s.status === 'working' || s.status === 'needs')) { s.intAt = Date.now(); s.intText = ''; }
}
function watchInterrupt(s, d) {
  if (Date.now() - s.intAt > INTERRUPT_WINDOW) { s.intAt = 0; s.intText = ''; return; }
  s.intText = (s.intText + d.replace(ANSI, '')).slice(-400); // a chunk may cut the word in two
  if (!/interrupted/i.test(s.intText)) return; // Claude: "Interrupted ·"; Codex: "Conversation interrupted"
  s.intAt = 0; s.intText = '';
  if (s.status === 'working' || s.status === 'needs') setStatus(s, 'idle', `Stopped: you interrupted ${AGENT_NAME[s.mode] || 'Claude'}`);
}

// ---------- is Codex installed? (looked up in the session user's own shell, where nvm/Homebrew paths are set) ----------
let hasCodex = !!process.env.CLAUDE_GRID_CODEX_CMD;
const HAS_CODEX = () => hasCodex;
const KINDS = () => (hasCodex ? ['claude', 'codex'] : ['claude']);
// Which programs this machine has, and where (full paths, found with the login shell like a session would):
// codex → may start Codex sessions; claude/codex paths → 🔊 summaries run them directly.
const toolPath = { claude: '', codex: '' };
function detectCodex() {
  const look = 'for c in claude codex; do p=$(whence -p $c 2>/dev/null || type -P $c 2>/dev/null); echo "cg-tool $c=$p"; done';
  const [cmd, args] = SESSION_USER ? ['sudo', ['-n', '-u', SESSION_USER, '-H', '--', SESSION_SHELL, '-lic', look]] : [USER_SHELL, ['-lic', look]];
  const child = execFile(cmd, args, { timeout: 20000, env: { ...process.env, ZDOTDIR: process.env.ZDOTDIR || os.homedir() } }, (err, out) => {
    for (const m of String(out || '').matchAll(/^cg-tool (claude|codex)=(\/\S*)\s*$/gm)) toolPath[m[1]] = m[2];
    if (process.env.CLAUDE_GRID_CODEX_CMD) return;
    const has = !!toolPath.codex;
    if (has !== hasCodex) { hasCodex = has; sendList(); }
  });
  child.stdin && child.stdin.end();
}
setTimeout(detectCodex, 1500);
setInterval(detectCodex, 10 * 60e3).unref();

// ---------- 💤 snooze: stay quiet about a session until a time, then remind ----------
// Lives on the machine that runs the session (saved in sessions.json), so it works in the Mac app alone and
// shows the same on every device. While snoozed: no highlight (the UI's job) and no push. At the time: the
// session is highlighted again and a reminder goes out. Typing into the session ends the snooze early.
const MAX_SNOOZE = 30 * 24 * 3600e3;
const isSnoozed = (s) => (s.snoozeUntil || 0) > Date.now();
function setSnooze(s, until, due = false) {
  const was = s.snoozeUntil || 0;
  if (was === until && !due) return;
  s.snoozeUntil = until;
  // was: which snooze this ends (a hub uses it to send each reminder only once)
  broadcast({ t: 'snooze', id: s.id, until, ...(due ? { due: true, was } : {}) });
  saveSoon();
}
const bootTime = Date.now();
function snoozeDue(s) {
  // just restarted: wait until the session got its status back, so the reminder says the right thing
  if (restoring || (s.restoreStatus && Date.now() - bootTime < 30_000)) return;
  // "Done"/"Ready" sessions turn green again, so the reminder is visible on the grid, not only heard.
  // restored:true = no ordinary "finished" alert for this change; the reminder below is the alert.
  if (s.status === 'seen' || s.status === 'idle') setStatus(s, 'done', 'Reminder — your turn', { restored: true });
  setSnooze(s, 0, true);
  pushStatus(s.id, { name: s.name, tag: s.tag, machine: MACHINE_NAME, machineKey: 'local' }, s.status, s.message, true);
}
setInterval(() => {
  if (shuttingDown) return;
  const now = Date.now();
  for (const s of sessions.values()) if (s.snoozeUntil && s.snoozeUntil <= now) snoozeDue(s);
}, 5000).unref();

function startPty(s, { resume = false } = {}) {
  const env = {
    ...process.env,
    CLAUDE_GRID_ID: s.id,
    CLAUDE_GRID_PORT: String(PORT),
    CLAUDE_GRID_TOKEN: hookToken(s.id), // only good for reporting this session's status
    CLAUDE_GRID_SETTINGS: s.boxed ? BOXED_SETTINGS_FILE : SETTINGS_FILE,
    CLAUDE_GRID_CMD: CLAUDE_CMD,
    ...(macBrowser && macBrowser.mcpPath ? { CLAUDE_GRID_MCP: macBrowser.mcpPath, CLAUDE_GRID_CODEX_MCP: macBrowser.scriptPath } : {}), // 🌐 Claude's Chrome (Mac only)
    ...(process.env.CLAUDE_GRID_CODEX_CMD ? { CLAUDE_GRID_CODEX_CMD: CODEX_CMD } : {}),
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    LANG: process.env.LANG || 'en_US.UTF-8', // apps opened from the Dock get no LANG
  };
  delete env.CLAUDECODE; // in case the grid itself was launched from inside Claude Code
  delete env.CLAUDE_CODE_ENTRYPOINT;

  let p;
  if (SESSION_USER) {
    // Hub: start the login shell as the session user. Only these variables go along (not the
    // server's environment), then the shell changes into the project folder.
    const pass = { TERM: env.TERM, COLORTERM: env.COLORTERM, LANG: env.LANG, CLAUDE_GRID_ID: env.CLAUDE_GRID_ID,
      CLAUDE_GRID_PORT: env.CLAUDE_GRID_PORT, CLAUDE_GRID_TOKEN: env.CLAUDE_GRID_TOKEN, CLAUDE_GRID_SETTINGS: env.CLAUDE_GRID_SETTINGS,
      CLAUDE_GRID_CMD: env.CLAUDE_GRID_CMD, CLAUDE_GRID_CWD: s.cwd, ...(env.CLAUDE_GRID_CODEX_CMD ? { CLAUDE_GRID_CODEX_CMD: env.CLAUDE_GRID_CODEX_CMD } : {}), ...(process.env.DISPLAY ? { DISPLAY: process.env.DISPLAY } : {}) };
    p = pty.spawn('sudo', ['-n', '-u', SESSION_USER, '-H', '--', '/usr/bin/env', ...Object.entries(pass).map(([k, v]) => `${k}=${v}`),
      SESSION_SHELL, '-c', `cd -- "$CLAUDE_GRID_CWD" 2>/dev/null || cd; exec ${SESSION_SHELL} -l`], {
      name: 'xterm-256color', cols: s.cols || 120, rows: s.rows || 32, cwd: '/', env: { PATH: process.env.PATH || '/usr/bin:/bin', LANG: env.LANG },
    });
  } else {
    if (IS_ZSH) {
      env.CLAUDE_GRID_ORIG_ZDOTDIR = process.env.ZDOTDIR || os.homedir();
      env.ZDOTDIR = ZDOT;
    }
    p = pty.spawn(USER_SHELL, ['-l'], {
      name: 'xterm-256color', cols: s.cols || 120, rows: s.rows || 32, cwd: s.cwd, env,
    });
  }
  s.pty = p;
  s.buffer = '';
  p.onData((d) => {
    s.buffer += d;
    if (s.buffer.length > SCROLLBACK_CHARS) s.buffer = s.buffer.slice(-SCROLLBACK_CHARS);
    if (s.intAt) watchInterrupt(s, d);
    if (s.mode === 'codex') watchCodex(s, d);
    sendOutput({ t: 'output', id: s.id, data: d });
  });
  p.onExit(() => {
    if (s.pty !== p) return;
    s.pty = null;
    setStatus(s, 'exited', 'Terminal closed — press ↻ to restart');
    sendList();
  });

  if (s.mode === 'claude') {
    let cmd = IS_ZSH && !SESSION_USER ? 'claude' : `${CLAUDE_CMD}${env.CLAUDE_GRID_MCP ? ' --mcp-config "$CLAUDE_GRID_MCP"' : ''} --settings "$CLAUDE_GRID_SETTINGS"`;
    if (resume && s.claudeSessionId) cmd += ` --resume ${shq(s.claudeSessionId)}`;
    setTimeout(() => { if (s.pty === p) p.write(cmd + '\r'); }, 250);
    setStatus(s, 'starting', 'Starting Claude…');
  } else if (s.mode === 'codex') {
    // zsh on a Mac: the codex() wrapper adds the hooks (and the browser); otherwise the full command
    let cmd = IS_ZSH && !SESSION_USER ? 'codex' : [CODEX_CMD, ...codexArgs(env.CLAUDE_GRID_CODEX_MCP || '')].map((x, i) => (i ? shq(x) : x)).join(' ');
    if (resume && s.claudeSessionId) cmd += ` resume ${shq(s.claudeSessionId)}`;
    setTimeout(() => { if (s.pty === p) p.write(cmd + '\r'); }, 250);
    setStatus(s, 'starting', 'Starting Codex…');
  } else {
    setStatus(s, 'shell', '');
  }
}

const cleanTag = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 24);

// What a session should show after Claude Grid reopens, based on how it was left.
function restoredStatus(status, message, since, mode = 'claude') {
  const at = since || Date.now();
  if (status === 'done') return { status: 'done', message: 'Your turn (from before Claude Grid closed)', since: at };
  if (status === 'seen') return { status: 'seen', message: 'Quiet', since: at };
  if (status === 'needs') {
    if (/when Claude Grid closed/.test(message || '')) return { status: 'needs', message, since: at }; // already noted
    return { status: 'needs', message: `Was waiting for you when Claude Grid closed — ${message || 'check it'}`.slice(0, 160), since: at };
  }
  if (status === 'working') return { status: 'needs', message: `Interrupted when Claude Grid closed — tell ${AGENT_NAME[mode] || 'Claude'} to continue`, since: at };
  return null;
}

function createSession({ id, name, cwd, mode = 'claude', claudeSessionId = null, resume = false, layout = null, status = null, message = '', since = null, tag = '', snoozeUntil = 0, boxed = false }) {
  const dir = expandHome(cwd || SESSION_HOME);
  try { if (!fs.statSync(dir).isDirectory()) throw new Error(`Not a folder: ${dir}`); }
  catch (e) { if (e.code === 'ENOENT') throw new Error(`Folder not found: ${dir}`); if (!SESSION_USER || e.code !== 'EACCES') throw e; } // hub: the session user checks it
  const s = {
    id: id || newId(),
    name: name || path.basename(dir) || dir,
    cwd: dir, mode, claudeSessionId, layout, tag: cleanTag(tag),
    status: 'starting', message: '', since: Date.now(),
    pty: null, buffer: '', cols: 120, rows: 32, snoozeUntil: Number(snoozeUntil) || 0,
    boxed: !!(boxed && SESSION_USER && mode === 'claude'), // 📦 only the hub has a box to put it in
    restoreStatus: resume && (mode === 'claude' || mode === 'codex') ? restoredStatus(status, message, since, mode) : null,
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
  todosSessionClosed(s); // ☑ its todos stay, with a note of where they came from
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

// 🪟 Is this hook from the session's own Claude (2.0.61)? Every claude started *inside* a session's terminal inherits
// its CLAUDE_GRID_ID, so a second Claude in there (one Claude starts for its own work, a helper, an agent team member)
// reported to that window too. Its conversation id then replaced the window's, and at the next restart (every app
// update restarts all sessions) the window resumed someone else's conversation. A hook now carries the pid of the
// claude that ran it: it counts only if that claude's parents lead to the session's terminal without passing another
// claude/codex/node. Unknown (old hook file, ps failed, process gone) → counts, as before. ps runs once per claude pid.
const hookOwners = new Map(); // "<session id>:<pid>" → true / false
const AGENT_RE = /^(claude|codex|node)$/;
function ownHook(s, pid) {
  if (!s || !s.pty || !s.pty.pid || !(pid > 1)) return Promise.resolve(true);
  const k = `${s.id}:${s.pty.pid}:${pid}`;
  if (hookOwners.has(k)) return Promise.resolve(hookOwners.get(k));
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-A', '-o', 'pid=,ppid=,comm='], { timeout: 3000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve(true);
      const t = new Map();
      for (const l of String(out).split('\n')) { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/); if (m) t.set(+m[1], { pp: +m[2], c: path.basename(m[3].trim()) }); }
      let ok = true;
      if (t.has(pid) && pid !== s.pty.pid) {
        ok = false;
        for (let cur = t.get(pid).pp, hops = 0; cur > 1 && hops < 40; hops++) {
          if (cur === s.pty.pid) { ok = true; break; }
          const n = t.get(cur); if (!n || AGENT_RE.test(n.c)) break; // inside another Claude (or not in this terminal at all)
          cur = n.pp;
        }
      }
      if (hookOwners.size > 500) hookOwners.clear();
      hookOwners.set(k, ok);
      if (!ok) console.log(`Hooks: ignored another Claude inside session ${s.id}`); // never its content
      resolve(ok);
    });
  });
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
  if (s.mode === 'codex') { s.cxAsk = false; if (ev === 'UserPromptSubmit') s.cxBooted = true; }
  switch (ev) {
    case 'SessionStart':
      // Claude Code also sends SessionStart after compacting, even "while idle" (a finished session left alone
      // for a while): that's the same conversation, so it keeps its status (it used to turn "Your turn" into Quiet).
      if (payload && payload.source === 'compact') break;
      if (s.restoreStatus) {
        const r = s.restoreStatus;
        s.restoreStatus = null;
        setStatus(s, r.status, r.message, { restored: true });
        s.since = r.since; // keep the original time ("waiting 2h")
        broadcast({ t: 'status', id: s.id, status: r.status, message: r.message, since: s.since });
      } else {
        setStatus(s, 'idle', 'Quiet');
      }
      break;
    case 'UserPromptSubmit':
    case 'PostToolUse':
      s.restoreStatus = null;
      setStatus(s, 'working', 'Working');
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
        if (s.status !== 'needs' && s.status !== 'seen') setStatus(s, 'done', 'Your turn');
      } else if (!type || /permission|elicitation|needs_input/.test(type)) {
        setStatus(s, 'needs', msg);
      } // other types (auth_success, quota…, agent_completed) are informational
      break;
    }
    case 'Stop':
      setStatus(s, 'done', 'Your turn');
      break;
    case 'SessionEnd':
      setStatus(s, 'shell', `${AGENT_NAME[s.mode] || 'Claude'} exited`);
      break;
  }
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.map': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json' };
const VENDOR = {
  xterm: path.dirname(require.resolve('@xterm/xterm/package.json')),
  'addon-fit': path.dirname(require.resolve('@xterm/addon-fit/package.json')),
  'addon-web-links': path.dirname(require.resolve('@xterm/addon-web-links/package.json')),
  'addon-search': (() => { try { return path.dirname(require.resolve('@xterm/addon-search/package.json')); } catch { return null; } })(),
  novnc: (() => { try { return path.dirname(path.dirname(require.resolve('@novnc/novnc'))); } catch { return null; } })(),
};

function serveFile(res, file, req) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(file);
    // the welcome tour video: Safari plays an mp4 only when the server answers byte ranges
    if (ext === '.mp4') {
      const m = /^bytes=(\d*)-(\d*)$/.exec((req && req.headers.range) || '');
      const head = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
      if (!m) { res.writeHead(200, { ...head, 'Content-Length': buf.length }); return res.end(buf); }
      let start = m[1] === '' ? buf.length - Number(m[2] || 0) : Number(m[1]);
      let end = m[1] !== '' && m[2] !== '' ? Number(m[2]) : buf.length - 1;
      start = Math.max(0, start); end = Math.min(end, buf.length - 1);
      if (!(start <= end)) { res.writeHead(416, { 'Content-Range': `bytes */${buf.length}` }); return res.end(); }
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': end - start + 1 });
      return res.end(buf.subarray(start, end + 1));
    }
    // Pages, scripts and styles are never stored (not by Safari, the iPhone home-screen app or Cloudflare):
    // an iPhone kept an old style.css after an update and showed a broken mix of old and new.
    // Pages also load their scripts/styles as "/app.js?v=<version>", a new address for every version.
    if (ext === '.html') buf = Buffer.from(buf.toString('utf8').replace(/((?:src|href)="\/[^"?:]+\.(?:js|css))"/g, `$1?v=${APP_VERSION}"`));
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ['.html', '.js', '.css'].includes(ext) ? 'no-store' : 'no-cache' });
    res.end(buf);
  });
}

function safeJoin(root, rel) {
  const p = path.normalize(path.join(root, rel));
  return p.startsWith(root) ? p : null;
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

// ---------- 🎤 voice to text (opt-in: needs the user's own OpenAI key, on the hub or on a Mac) ----------
// The app records your voice and sends it to the server that serves the page; that server forwards it to
// OpenAI's transcription API (the key never leaves it) and returns the text, which the app types into the prompt.
// Only the recording goes out, only to api.openai.com; it is neither stored nor logged here.
// 🔊 With the same key, the app may also ask for OpenAI's voice to read text aloud (/api/speak, a per-device
// choice in Settings → Voice; the default is the device's own voice, which sends nothing anywhere).
const voiceConfig = () => loadJSON(VOICE_FILE, null);
const ownVoiceKey = () => !!(voiceConfig() || {}).key;
// 🔑 one key for everything (2.0.59): on a Mac connected to a hub that has the key, voice goes through the hub over
// the Mac's link (signed in with its pairing token, TLS to the hub). The key is never copied to the Mac.
let hubVoice = null; // Mac: what its hub said ({ on, last4 }); null = no link, or a hub older than 2.0.59
const viaHub = () => !HUB && !ownVoiceKey() && !!hubVoice && hubVoice.on && !!hubLink && hubLink.readyState === 1;
const voiceOn = () => ownVoiceKey() || viaHub();
// 💸 is the key in use at its OpenAI spending limit? (this machine's own key, or the hub's for a Mac using it)
const voiceLimitNow = () => { const c = voiceConfig() || {}; return c.key ? (c.limitAt || 0) : viaHub() && hubVoice.limit ? (hubVoice.limitAt || 1) : 0; };
const pendingVoice = new Map();
function hubVoiceReq(op, extra = {}, timeout = 95000) {
  return new Promise((resolve) => {
    if (!hubLink || hubLink.readyState !== 1) return resolve({ status: 503, error: 'Not connected to the hub' });
    const rid = crypto.randomBytes(6).toString('hex');
    pendingVoice.set(rid, resolve);
    hubLink.send(JSON.stringify({ ...extra, t: 'voiceReq', rid, op }));
    setTimeout(() => { if (pendingVoice.delete(rid)) resolve({ status: 504, error: 'The hub did not answer in time' }); }, timeout);
  });
}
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
      res.on('end', () => { let j = {}; try { j = JSON.parse(data); } catch {} resolve({ status: res.statusCode, text: j.text, error: j.error && j.error.message, code: j.error && (j.error.code || j.error.type) }); });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
    req.end(body);
  });
}
// 💸 OpenAI spending limit (2.0.60). A key with a budget (the user set $5) answers 429 "insufficient_quota" once it is
// used up; plain 429 rate limits are different and pass by themselves. We remember the time it happened (in voice.json,
// next to the key; never the amount spent: a normal key can't read that) so every device shows it until it works again.
const LIMIT_MSG = 'Your OpenAI spending limit is reached, so voice is paused. Raise it at platform.openai.com → Settings → Limits (or wait for next month).';
const isQuota = (status, code, msg) => status === 429 && /insufficient_quota|billing|quota/i.test(`${code || ''} ${msg || ''}`);
function voiceLimit(hit) {
  const cfg = voiceConfig(); if (!cfg || !cfg.key) return;
  const was = !!cfg.limitAt;
  if (hit && !was) { saveJSON(VOICE_FILE, { ...cfg, limitAt: Date.now() }); console.log('Voice: OpenAI spending limit reached'); voiceChanged(); }
  if (!hit && was) { const { limitAt, ...rest } = cfg; saveJSON(VOICE_FILE, rest); console.log('Voice: OpenAI works again'); voiceChanged(); }
}
async function transcribe(audio, type) {
  // tests only: CLAUDE_GRID_TEST_STT = a file of lines, each recording "hears" the next one (no OpenAI)
  if (process.env.CLAUDE_GRID_TEST_STT) {
    const f = process.env.CLAUDE_GRID_TEST_STT, lines = fs.readFileSync(f, 'utf8').split('\n');
    const text = lines.shift() || ''; fs.writeFileSync(f, lines.join('\n'));
    if (text.trim() === '!quota') { voiceLimit(true); return { status: 402, error: LIMIT_MSG, limit: true }; } // as OpenAI at the limit
    voiceLimit(false);
    return { status: 200, text: text.trim() };
  }
  const cfg = voiceConfig();
  if ((!cfg || !cfg.key) && viaHub()) {
    const r = await hubVoiceReq('stt', { type, data: audio.toString('base64') });
    return r.status === 200 ? { status: 200, text: String(r.text || '').trim() } : { status: r.limit ? 402 : r.status === 503 || r.status === 504 ? 503 : 502, error: r.error || 'The hub could not turn it into text', limit: !!r.limit };
  }
  if (!cfg || !cfg.key) return { status: 404, error: 'Voice is not set up yet: add your OpenAI key in Settings → Voice' };
  let r = await openaiTranscribe(cfg, audio, type);
  // the language hint (he, en) is optional: if OpenAI refuses it, let the model detect the language
  if (r.status === 400 && /language/i.test(r.error || '')) r = await openaiTranscribe(cfg, audio, type, { languages: false });
  if (r.status === 200 && typeof r.text === 'string') { voiceLimit(false); return { status: 200, text: r.text.trim() }; }
  if (isQuota(r.status, r.code, r.error)) { voiceLimit(true); return { status: 402, error: LIMIT_MSG, limit: true }; }
  const why = r.status === 401 ? 'The OpenAI key was refused. Add it again in Settings → Voice.'
    : r.status === 429 ? 'OpenAI says the quota is used up or too many requests. Check your OpenAI billing.'
    : r.status === 0 ? `Could not reach OpenAI (${r.error})` : `OpenAI error ${r.status}: ${r.error || 'unknown'}`;
  console.error(`Voice: transcription failed (HTTP ${r.status})`); // never the audio, text or key
  return { status: 502, error: why };
}

// the key: checked with OpenAI before it is saved (mode 600); afterwards only its last 4 characters are ever shown
const KEY_RE = /^sk-[A-Za-z0-9_-]{20,300}$/;
function checkOpenAIKey(key) {
  return new Promise((resolve) => {
    https.get('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` }, timeout: 15000 }, (r) => { r.resume(); resolve(r.statusCode); })
      .on('timeout', function () { this.destroy(); }).on('error', () => resolve(0));
  });
}
async function setVoiceKey(key) {
  key = String(key || '').trim();
  if (!KEY_RE.test(key)) return { error: 'That does not look like an OpenAI API key (it starts with "sk-")' };
  const st = await checkOpenAIKey(key);
  if (st !== 200) return { error: st === 401 ? 'OpenAI refused this key' : st === 0 ? 'Could not reach OpenAI to check the key' : `OpenAI answered ${st} when checking the key` };
  saveVoiceKey(key);
  console.log('Voice: OpenAI key saved'); // never the key itself
  voiceChanged();
  return { ok: true, last4: key.slice(-4) };
}
function removeVoiceKey() { try { fs.unlinkSync(VOICE_FILE); } catch {} voiceChanged(); }
const voiceInfo = () => { const c = voiceConfig() || {}, k = c.key; return { on: !!k, last4: k ? k.slice(-4) : '', limit: !!(k && c.limitAt), limitAt: k && c.limitAt || 0 }; };
// the hub tells every Mac whether it has a key (and its last 4 characters, nothing more)
function voiceChanged() {
  sendList();
  if (HUB) for (const a of agents.values()) if (a.online && a.ws && a.ws.readyState === 1) a.ws.send(JSON.stringify({ t: 'hubVoice', ...voiceInfo() }));
}
// hub: a Mac asks for voice with the hub's key. Only over that Mac's own link; nothing is stored or logged.
async function handleVoiceReq(a, m) {
  const reply = (o) => { if (a.ws && a.ws.readyState === 1) a.ws.send(JSON.stringify({ t: 'voiceRes', rid: m.rid, ...o })); };
  if (!HUB || typeof m.rid !== 'string') return;
  if (m.op === 'stt') {
    const audio = Buffer.from(String(m.data || ''), 'base64');
    if (!audio.length || audio.length > 24 * 1024 * 1024) return reply({ status: 400, error: 'Recording missing or too long' });
    const r = await transcribe(audio, String(m.type || '').slice(0, 60));
    return reply(r.status === 200 ? { status: 200, text: r.text } : { status: r.status, error: r.error, limit: !!r.limit });
  }
  if (m.op === 'tts') {
    const cfg = voiceConfig();
    if (!cfg || !cfg.key) return reply({ status: 404, error: 'No OpenAI key on the hub' });
    const text = String(m.text || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 4000);
    if (!text) return reply({ status: 400, error: 'Nothing to say' });
    const r = await speakOpenAI(cfg, text, m.lang === 'he' ? 'he' : 'en', { voice: m.voice, style: m.style });
    if (isQuota(r.status, r.code)) { voiceLimit(true); return reply({ status: 402, error: LIMIT_MSG, limit: true }); }
    if (r.status === 200) voiceLimit(false);
    return reply(r.status === 200 && r.audio && r.audio.length ? { status: 200, audio: r.audio.toString('base64') } : { status: 502, error: r.status === 401 ? 'OpenAI refused the key' : 'OpenAI could not make the voice' });
  }
  if (m.op === 'retry') { voiceLimit(false); return reply({ status: 200, ...voiceInfo() }); }
  if (m.op === 'key') {
    if (m.remove) removeVoiceKey();
    else { const r = await setVoiceKey(m.key); if (r.error) return reply({ status: 400, error: r.error }); }
    return reply({ status: 200, ...voiceInfo() });
  }
  reply({ status: 400, error: 'unknown' });
}
function saveVoiceKey(key) { saveJSON(VOICE_FILE, { ...(voiceConfig() || {}), provider: 'openai', model: (voiceConfig() || {}).model || 'gpt-transcribe', languages: ['he', 'en'], key }); }
// 🔊 how it sounds (2.0.64): a fixed set of voices and two styles, picked per device. Only these names reach OpenAI.
const TTS_VOICES = ['cedar', 'marin', 'fable', 'onyx', 'ash', 'ballad', 'echo', 'sage', 'verse', 'alloy', 'coral', 'nova', 'shimmer'];
const TTS_STYLE = {
  // "Jarvis": a composed AI assistant briefing you; English with a light British accent
  jarvis: { en: 'You are a composed, highly capable AI assistant briefing the person you work for, in the manner of a refined British butler-AI. ' +
      'Light British accent (Received Pronunciation). Calm, crisp, confident, warm underneath, with a faint dry wit. Measured pace, clear diction, ' +
      'small natural pauses between sentences, never rushed, never theatrical.',
    he: 'Speak natural Israeli Hebrew as a composed, highly capable AI assistant briefing the person you work for. Calm, crisp, confident, ' +
      'warm underneath, with a faint dry wit. Measured pace, clear diction, small natural pauses, never rushed.' },
  plain: { en: 'Speak calm and clear.', he: 'Speak natural Israeli Hebrew, calm and clear.' },
};
const ttsPick = (o = {}) => ({ voice: TTS_VOICES.includes(o.voice) ? o.voice : '', style: TTS_STYLE[o.style] ? o.style : 'jarvis' });
function speakOpenAI(cfg, text, lang, pick = {}) {
  const { voice, style } = ttsPick(pick);
  const v = voice || cfg.ttsVoice || (style === 'jarvis' ? 'cedar' : 'alloy');
  return speakOpenAIOnce(cfg, text, lang, v, style).then((r) => (r.status === 400 && v !== 'fable' && !['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'].includes(v)
    ? speakOpenAIOnce(cfg, text, lang, 'fable', style) : r)); // a newer voice this account/model doesn't have: a classic one
}
function speakOpenAIOnce(cfg, text, lang, voice, style) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ model: cfg.ttsModel || 'gpt-4o-mini-tts', voice, input: text, response_format: 'mp3',
      instructions: TTS_STYLE[style][lang === 'he' ? 'he' : 'en'] });
    const req = https.request('https://api.openai.com/v1/audio/speech', { method: 'POST', timeout: 60000,
      headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const audio = Buffer.concat(chunks); let code = '';
        if (res.statusCode !== 200) { try { const e = JSON.parse(audio.toString()).error || {}; code = `${e.code || e.type || ''} ${e.message || ''}`; } catch {} }
        resolve({ status: res.statusCode, audio, code });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ status: 0 }));
    req.end(body);
  });
}

// ---------- 🔊 what a session would say: its last reply, short as it is or summarized (2.0.57) ----------
// Runs on the machine that runs the session (a hub asks the Mac over its link, rpc "speech"). The reply is read from
// the session's own conversation file (files.js, as the session user) and, when long, summarized by that session's
// own program (Claude Haiku / Codex) with the user's own account: the same place the conversation already goes.
// Nothing is stored except a small in-memory cache of summaries (by text hash), so "repeat" is instant.
const speechCache = new Map();
async function speechFor(s, { sum = true } = {}) {
  if (!s) return { error: 'No such session' };
  if (s.mode !== 'claude' && s.mode !== 'codex') return { error: 'Only Claude and Codex sessions can be read aloud' };
  if (!s.claudeSessionId) return { error: 'No reply to read yet' };
  const r = await asSessionUser('reply', { kind: s.mode, id: s.claudeSessionId, cwd: s.cwd });
  if (!r || !r.text) return { error: (r && r.error) || 'No reply to read yet' };
  if (r.words <= 60) return { text: r.text };
  if (!sum) return { text: r.short, cut: true };
  const key = `${s.id}:${r.hash}`;
  if (speechCache.has(key)) return speechCache.get(key);
  const cmd = process.env.CLAUDE_GRID_SUMMARY_CMD || toolPath[s.mode];
  const sm = cmd ? await asSessionUser('summarize', { kind: s.mode, text: r.text, cmd }) : null;
  const out = sm && sm.text ? { text: sm.text, summary: true } : { text: r.short, cut: true };
  if (sm && sm.text) { speechCache.set(key, out); if (speechCache.size > 60) speechCache.delete(speechCache.keys().next().value); }
  return out;
}

const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const HUB_PUBLIC = new Set(['/login', '/login.html', '/style.css', '/themes.js', '/manifest.webmanifest', '/icon-180.png', '/icon-512.png']);

// Hub: refuse odd paths before parsing. new URL() turns "/agent/../login" (or "/agent/%2e%2e/login") into
// "/login"; Cloudflare's "Mac link" bypass covers /agent*, so such a path must never reach anything.
// Real requests never contain dot segments or encoded slashes.
const oddPath = (raw) => /(^|\/)(\.|%2e){1,2}(\/|$)|%2f|%5c|\\/i.test(String(raw).split('?')[0]);
const agentPath = (raw) => /^\/agent/i.test(String(raw).split('?')[0]);
const agentFails = new Map(); // ip -> { n, until }: wrong pairing codes

const server = http.createServer(async (req, res) => {
  if (HUB && (oddPath(req.url) || agentPath(req.url))) { res.writeHead(oddPath(req.url) ? 400 : 404); return res.end(); } // /agent is only the Mac's WebSocket
  const url = new URL(req.url, `http://${HOST}`);
  const tokenOk = url.searchParams.get('token') === TOKEN && isLocalDirect(req);
  const authed = tokenOk || hubLoggedIn(req);

  // basic hardening for pages served through the internet
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (HUB) res.setHeader('X-Frame-Options', 'SAMEORIGIN');

  // Claude Code hooks: only from this machine, with the token
  if (req.method === 'POST' && url.pathname.startsWith('/hook/')) {
    const [, , id, ev] = url.pathname.split('/');
    if (!isLocalDirect(req) || !id || !sameSecret(url.searchParams.get('token') || '', hookToken(id))) { res.writeHead(403); return res.end(); }
    let payload = {};
    try { payload = JSON.parse((await readBody(req)) || '{}'); } catch {}
    if (!(await ownHook(sessions.get(id), parseInt(url.searchParams.get('pid'), 10)))) return json(res, 200, {}); // another Claude inside it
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
  if (url.pathname === '/api/conversations' || url.pathname === '/api/dirs' || url.pathname === '/api/projects' || url.pathname === '/api/search') {
    if (!authed) return json(res, 403, {});
    const machine = url.searchParams.get('machine');
    const p = url.searchParams.get('path');
    const method = url.pathname.slice(5); // dirs | conversations | projects | search (⌘K: past conversations by what you asked)
    if (HUB && machine && machine !== 'local') return json(res, 200, (await agentRpc(machine, method, p)) || {});
    if (!HUB && machine && machine !== 'local') { // 🪟 another machine, through the hub (the same question the hub page asks)
      if (!/^(hub|m[0-9a-f]{6})$/.test(machine)) return json(res, 200, {});
      const r = await hubViewHttp('GET', `/api/${method}?${new URLSearchParams({ ...(p != null ? { path: p } : {}), machine: machine === 'hub' ? 'local' : machine })}`, null, null, 30000);
      return json(res, 200, r.status === 200 ? r.json : {});
    }
    return json(res, 200, markOpen(await asSessionUser(method, p)));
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
    if (!HUB && isRemote(id)) { // 🪟 another machine's session: the file goes there through the hub
      const r = await hubViewHttp('POST', `/api/upload?${new URLSearchParams({ id: id.slice(RV.length), name })}`, buf, req.headers['content-type'], 60000 + buf.length / 20);
      return json(res, r.status === 200 ? 200 : r.status === 413 ? 413 : 400, r.json || { error: 'The hub did not take the file' });
    }
    const sp = HUB ? splitId(id) : null;
    if (sp) { // a session on a Mac: send the image there, through its link to this hub
      const a = agents.get(sp[0]);
      const r = await agentRpc(sp[0], 'upload', null, { name, data: buf.toString('base64') }, 30000 + buf.length / 20); // ~20 KB/ms… plenty for a video
      if (!r) return json(res, 502, { error: `Could not send the image to ${a ? a.name : 'that Mac'}. Is it online and updated to the latest Claude Grid?` });
      return json(res, r.error ? 400 : 200, r);
    }
    if (!sessions.has(id)) return json(res, 404, { error: 'Session not found' });
    const r = await asSessionUser('upload', name, buf);
    return json(res, r.path ? 200 : 400, r);
  }

  // ----- 📁 Server files (2.0.86): the hub's session folder, to look at and download to this device -----
  // A download is two steps: a same-origin POST makes a one-time ticket (60 s), then a plain GET with it
  // lets the browser/app save the file itself (no copy in memory). A Mac's window asks its hub through the hub view.
  if (url.pathname === '/api/files' || url.pathname === '/api/file-ticket' || url.pathname === '/api/download') {
    if (!authed) return json(res, 403, {});
    const viaHub = !HUB;
    if (viaHub && url.searchParams.get('machine') !== 'hub') return json(res, 403, { error: 'Only the server\'s files' });
    if (url.pathname === '/api/files') {
      const p = url.searchParams.get('path') || '~';
      if (viaHub) { const r = await hubViewHttp('GET', `/api/files?${new URLSearchParams({ path: p })}`, null, null, 30000); return json(res, r.status === 200 ? 200 : 502, r.json || {}); }
      return json(res, 200, await asSessionUser('files', p));
    }
    if (url.pathname === '/api/file-ticket') {
      if (req.method !== 'POST') return json(res, 405, {});
      try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); }
      let body = {};
      try { body = JSON.parse(await readBody(req, 10000)); } catch {}
      const p = String(body.path || '');
      if (viaHub) { const r = await hubViewHttp('POST', '/api/file-ticket', Buffer.from(JSON.stringify({ path: p })), 'application/json', 30000); return json(res, r.status === 200 ? 200 : 400, r.json || {}); }
      const info = await asSessionUser('fileinfo', p);
      if (!info || info.error) return json(res, 404, { error: (info && info.error) || 'Not found' });
      const now = Date.now();
      for (const [k, v] of fileTickets) if (v.until < now) fileTickets.delete(k);
      const ticket = crypto.randomBytes(24).toString('hex');
      const name = info.dir ? `${info.name}.tar.gz` : info.name;
      fileTickets.set(ticket, { path: info.path, name, dir: info.dir, size: info.size, until: now + 60000 });
      return json(res, 200, { ticket, name, dir: info.dir, size: info.dir ? null : info.size });
    }
    // /api/download?t=<ticket>
    const t = url.searchParams.get('t') || '';
    if (viaHub) return hubViewStream(`/api/download?${new URLSearchParams({ t })}`, res);
    const tk = fileTickets.get(t);
    fileTickets.delete(t);
    if (!tk || tk.until < Date.now()) return json(res, 404, { error: 'This download link has expired: click the file again' });
    const ascii = tk.name.replace(/[^\x20-\x7e]|["\\]/g, '_');
    const headers = {
      'Content-Type': tk.dir ? 'application/gzip' : 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(tk.name)}`,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    };
    if (!tk.dir) headers['Content-Length'] = tk.size;
    const child = sessionFileStream(tk.path);
    res.writeHead(200, headers);
    child.stdout.pipe(res);
    res.on('close', () => { try { child.kill(); } catch {} });
    return;
  }

  // ----- 🎤 voice → text -----
  // ----- hub: size of the server's screen (🖥), so it fits the iPad/iPhone instead of being shrunk -----
  if (url.pathname === '/api/screen' && !HUB) { // 🖥 the hub's desktop shown in this Mac's window: its size is set on the hub
    if (!tokenOk || !hubDesktop() || req.method !== 'POST') return json(res, 403, {});
    try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); }
    let body = {}; try { body = JSON.parse(await readBody(req, 1000)); } catch {}
    const r = await hubViewHttp('POST', '/api/screen', Buffer.from(JSON.stringify({ w: Number(body.w), h: Number(body.h) })), 'application/json', 15000);
    return json(res, r.status, r.json);
  }
  if (url.pathname === '/api/screen') {
    if (!authed || !HUB || !BROWSER) return json(res, 403, {});
    if (req.method !== 'POST') return json(res, 405, {});
    try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); }
    let body = {}; try { body = JSON.parse(await readBody(req, 1000)); } catch {}
    const w = Math.round(Number(body.w)), h = Math.round(Number(body.h));
    if (!(w >= 320 && w <= 1440 && h >= 320 && h <= 900)) return json(res, 400, { error: 'Size must be between 320×320 and 1440×900' });
    const fb = `${w - (w % 2)}x${h - (h % 2)}`;
    // xrandr also complains that the (virtual) monitor keeps its old mode; the screen itself changes, which is all we need
    execFile('xrandr', ['--fb', fb], { env: { ...process.env, DISPLAY: process.env.DISPLAY || ':99' }, timeout: 5000 }, () => json(res, 200, { ok: true, size: fb }));
    return;
  }

  // ----- hub: ⬆ update this server (button on the hub page) -----
  // The hub (user cgrid) can't change its own code (/opt/claude-grid is root's). It only *asks*: it writes a
  // request file, and a root helper (server-update.sh, run by systemd's claude-grid-update.path) fetches the
  // newest release from the repository named in the root-owned package.json. Nothing sent here chooses the code.
  if (url.pathname === '/api/update') {
    if (!authed || !HUB) return json(res, 403, {});
    const status = loadJSON(UPDATE_STATUS, {});
    const canUpdate = fs.existsSync(UPDATE_HELPER);
    if (req.method === 'POST') {
      try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); }
      if (!canUpdate) return json(res, 400, { error: 'This server has no updater yet: run server-setup.sh once more (see SERVER-SETUP.md)' });
      if (status.state === 'running' && Date.now() - (Number(status.at) || 0) < 20 * 60e3) return json(res, 409, { error: 'An update is already running' });
      try { fs.writeFileSync(UPDATE_REQUEST, String(Date.now()), { mode: 0o600 }); } catch (e) { return json(res, 500, { error: `Could not ask for the update: ${e.message}` }); }
      return json(res, 202, { ok: true });
    }
    return json(res, 200, { version: APP_VERSION, latest: await hubLatest(), canUpdate, status });
  }

  // ----- hub: open a localhost link of a server session in the server's own Chrome (🖥 Desktop) -----
  // "localhost" in a session that runs here means this server, not the iPad that tapped the link.
  if (url.pathname === '/api/browser-open' && !HUB) { // a server session's localhost link, clicked in this Mac's window
    if (!tokenOk || !hubDesktop() || req.method !== 'POST') return json(res, 403, {});
    try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); }
    let body = {}; try { body = JSON.parse(await readBody(req, 5000)); } catch {}
    const r = await hubViewHttp('POST', '/api/browser-open', Buffer.from(JSON.stringify({ url: String(body.url || '') })), 'application/json', 15000);
    return json(res, r.status, r.json); // the hub checks it's a localhost link
  }
  if (url.pathname === '/api/browser-open') {
    if (!authed || !HUB || !BROWSER) return json(res, 403, {});
    if (req.method !== 'POST') return json(res, 405, {});
    try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, {}); } catch { return json(res, 403, {}); }
    let body = {}; try { body = JSON.parse(await readBody(req, 5000)); } catch {}
    let target;
    try { target = new URL(String(body.url || '')); } catch { return json(res, 400, { error: 'Not a link' }); }
    // only this server's own addresses, only http(s): this is not a way to send the server's Chrome anywhere else
    if (!/^https?:$/.test(target.protocol) || !/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(target.hostname)) return json(res, 400, { error: 'Only localhost links open in the server\'s Chrome' });
    if (target.hostname === '0.0.0.0') target.hostname = '127.0.0.1';
    const cdp = http.request({ host: '127.0.0.1', port: CDP_PORT, method: 'PUT', path: `/json/new?${encodeURIComponent(target.href)}`, timeout: 5000 }, (r) => {
      r.resume();
      json(res, r.statusCode === 200 ? 200 : 502, r.statusCode === 200 ? { ok: true } : { error: 'The server\'s Chrome did not open the link' });
    });
    cdp.on('timeout', () => cdp.destroy(new Error('timeout')));
    cdp.on('error', () => json(res, 502, { error: 'The server\'s Chrome is not running (systemctl restart cg-browser)' }));
    cdp.end();
    return;
  }

  // ----- 🎤 voice → text, 🔊 text → voice, the key, and what a session would say -----
  const sameOrigin = () => { try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; } };
  if (url.pathname === '/api/voice') {
    if (!authed) return json(res, 403, {});
    if (req.method !== 'POST') return json(res, 405, {});
    if (!sameOrigin()) return json(res, 403, {});
    const audio = await readBuffer(req, 24 * 1024 * 1024); // OpenAI's limit is 25 MB
    if (!audio) return json(res, 413, { error: 'Recording is too long' });
    if (!audio.length) return json(res, 400, { error: 'Nothing was recorded' });
    const r = await transcribe(audio, String(req.headers['content-type'] || '').split(';')[0]);
    return json(res, r.status, r.status === 200 ? { text: r.text } : { error: r.error, limit: !!r.limit });
  }
  if (url.pathname === '/api/voice-key') {
    if (!authed) return json(res, 403, {});
    // where the key is: 'here' (this machine), 'hub' (a Mac using its hub's key), or nowhere
    const linked = !HUB && !!hubVoice && !!hubLink && hubLink.readyState === 1;
    const info = () => { const own = voiceInfo(); return { set: own.on || (linked && hubVoice.on), last4: own.on ? own.last4 : linked && hubVoice.on ? hubVoice.last4 : '',
      where: own.on ? 'here' : linked && hubVoice.on ? 'hub' : '', linked, hubSet: linked && hubVoice.on, hubLast4: linked && hubVoice.on ? hubVoice.last4 : '',
      limitAt: own.on ? own.limitAt : linked && hubVoice.on && hubVoice.limit ? (hubVoice.limitAt || 1) : 0 }; };
    if (req.method === 'GET') return json(res, 200, info());
    if (req.method === 'POST' && url.searchParams.get('retry') === '1') { // 💸 "I raised the limit": clear the note; the next try tells
      if (!sameOrigin()) return json(res, 403, {});
      if (ownVoiceKey() || !linked) voiceLimit(false);
      else { const r = await hubVoiceReq('retry', {}, 30000); if (r.status === 200) hubVoice = { ...hubVoice, limit: false, limitAt: 0 }; sendList(); }
      return json(res, 200, info());
    }
    if (!sameOrigin()) return json(res, 403, {});
    if (req.method === 'DELETE') {
      if (ownVoiceKey() || !linked) { removeVoiceKey(); return json(res, 200, info()); }
      const r = await hubVoiceReq('key', { remove: true }, 30000);
      if (r.status !== 200) return json(res, 502, { error: r.error || 'The hub did not remove the key' });
      hubVoice = { on: false, last4: '' }; sendList();
      return json(res, 200, info());
    }
    if (req.method !== 'POST') return json(res, 405, {});
    let body = {}; try { body = JSON.parse(await readBody(req, 2000)); } catch {}
    if (linked && body.move && ownVoiceKey()) { // this Mac's own key (from 2.0.57) → the hub, then removed here
      const r = await hubVoiceReq('key', { key: voiceConfig().key }, 30000);
      if (r.status !== 200) return json(res, 400, { error: r.error || 'The hub did not save the key' });
      hubVoice = { on: !!r.on, last4: String(r.last4 || '') }; removeVoiceKey();
      return json(res, 200, { ok: true, ...info() });
    }
    if (linked) { // a connected Mac: the key goes to the hub (one copy, shared), and this Mac keeps none
      if (!KEY_RE.test(String(body.key || '').trim())) return json(res, 400, { error: 'That does not look like an OpenAI API key (it starts with "sk-")' });
      const r = await hubVoiceReq('key', { key: String(body.key).trim() }, 30000);
      if (r.status !== 200) return json(res, 400, { error: r.error || 'The hub did not save the key' });
      hubVoice = { on: !!r.on, last4: String(r.last4 || '') };
      if (ownVoiceKey()) removeVoiceKey(); else sendList();
      return json(res, 200, { ok: true, ...info() });
    }
    const r = await setVoiceKey(body.key);
    return json(res, r.error ? 400 : 200, r.error ? r : { ok: true, ...info() });
  }
  if (url.pathname === '/api/speak') { // 🔊 optional OpenAI voice (the device's own voice is the default)
    if (!authed) return json(res, 403, {});
    if (req.method !== 'POST') return json(res, 405, {});
    if (!sameOrigin()) return json(res, 403, {});
    const cfg = voiceConfig();
    let body = {}; try { body = JSON.parse(await readBody(req, 20000)); } catch {}
    const text = String(body.text || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 4000);
    if (!text) return json(res, 400, { error: 'Nothing to say' });
    if ((!cfg || !cfg.key) && viaHub()) {
      const h = await hubVoiceReq('tts', { text, lang: body.lang === 'he' ? 'he' : 'en', ...ttsPick(body) }, 70000);
      if (h.status !== 200 || !h.audio) return json(res, h.limit ? 402 : 502, { error: h.error || 'The hub could not make the voice', limit: !!h.limit });
      const audio = Buffer.from(h.audio, 'base64');
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': audio.length, 'Cache-Control': 'no-store' });
      return res.end(audio);
    }
    if (!cfg || !cfg.key) return json(res, 404, { error: 'No OpenAI key: add it in Settings → Voice' });
    const r = await speakOpenAI(cfg, text, body.lang === 'he' ? 'he' : 'en', body);
    if (isQuota(r.status, r.code)) { voiceLimit(true); return json(res, 402, { error: LIMIT_MSG, limit: true }); }
    if (r.status === 200) voiceLimit(false);
    if (r.status !== 200 || !r.audio || !r.audio.length) { console.error(`Voice: speech failed (HTTP ${r.status})`); return json(res, 502, { error: r.status === 401 ? 'OpenAI refused the key' : r.status === 429 ? 'OpenAI quota used up or too many requests' : 'OpenAI could not make the voice' }); }
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': r.audio.length, 'Cache-Control': 'no-store' });
    return res.end(r.audio);
  }
  if (url.pathname === '/api/speech') { // 🔊 the session's last reply, or a short summary of it
    if (!authed) return json(res, 403, {});
    if (req.method !== 'GET') return json(res, 405, {});
    const id = String(url.searchParams.get('id') || '');
    if (!HUB && isRemote(id)) { // 🪟 another machine's session: ask the hub
      const r = await hubViewHttp('GET', `/api/speech?${new URLSearchParams({ id: id.slice(RV.length), sum: url.searchParams.get('sum') === '0' ? '0' : '1' })}`);
      return json(res, r.status === 200 ? 200 : 404, r.json || { error: 'The hub did not answer' });
    }
    const remote = HUB ? splitId(id) : null;
    if (remote) {
      const r = await agentRpc(remote[0], 'speech', remote[1], { sum: url.searchParams.get('sum') !== '0' }, 75000);
      return json(res, r && r.text ? 200 : 404, r || { error: 'That Mac did not answer (offline, or older than 2.0.57)' });
    }
    const r = await speechFor(sessions.get(id), { sum: url.searchParams.get('sum') !== '0' });
    return json(res, r.text ? 200 : 404, r);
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
      const old = hubConfig() || {};
      // left empty = keep what this Mac already has (the pairing code is shown only once on the hub)
      const token = String(body.token || '').trim() || old.token || '';
      if (!/^https?:\/\/[^\s]+$/i.test(u) || !token.startsWith('cgm_')) return json(res, 400, { error: 'Check the hub address and the pairing code' });
      // optional Cloudflare Access service token: then /agent needs it at Cloudflare, before reaching the hub
      const cfId = String(body.cfId || '').trim() || old.cfId || '', cfSecret = String(body.cfSecret || '').trim() || old.cfSecret || '';
      if ((cfId && !/^[\w.-]{10,200}$/.test(cfId)) || (cfSecret && !/^[\w.-]{10,200}$/.test(cfSecret)) || (!cfId !== !cfSecret)) return json(res, 400, { error: 'Enter both the Client ID and the Client Secret of the Cloudflare service token' });
      saveJSON(HUB_CONFIG_FILE, { url: u, token, name: String(body.name || old.name || MACHINE_NAME).slice(0, 40), ...(cfId ? { cfId, cfSecret } : {}) });
      connectHub(); connectHubView();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'DELETE') { try { fs.unlinkSync(HUB_CONFIG_FILE); } catch {} connectHub(); connectHubView(); return json(res, 200, { ok: true }); }
    const cfg = hubConfig();
    return json(res, 200, { url: cfg && cfg.url, name: (cfg && cfg.name) || MACHINE_NAME, paired: !!(cfg && cfg.token), cfToken: !!(cfg && cfg.cfId), ...hubState }); // never the secrets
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
  serveFile(res, file, req);
});

// a 95 MB video over a slow phone connection can take longer than Node's default 5 minutes
server.requestTimeout = 30 * 60e3;

// ---------- WebSocket ----------
// 📶 compressed (terminal output and lists shrink 5–10×): a phone on mobile data was slow to the point of getting stuck
const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: { threshold: 1024, zlibDeflateOptions: { level: 3 } } });
server.on('upgrade', (req, sock, head) => {
  const deny = (code = 403) => { sock.write(`HTTP/1.1 ${code} Forbidden\r\n\r\n`); sock.destroy(); };
  if (HUB && oddPath(req.url)) return deny(400);
  const url = new URL(req.url, `http://${HOST}`);

  // a Mac connecting to this hub (exactly "/agent", nothing below it)
  if (HUB && agentPath(req.url) && String(req.url).split('?')[0] !== '/agent') return deny(404);
  if (url.pathname === '/agent') {
    if (!HUB) return deny();
    // wrong pairing codes: 20 per 15 minutes per address, then that address is refused for 15 minutes
    const ip = clientIp(req), f = agentFails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) return deny(429);
    const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const rec = tok && /^cgm_[\w-]{20,100}$/.test(tok) && machinesDb().machines.find((x) => sameSecret(x.tokenHash, sha(tok)));
    if (!rec) {
      f.n += 1; if (f.n >= 20) { f.n = 0; f.until = Date.now() + 15 * 60e3; }
      agentFails.set(ip, f);
      if (agentFails.size > 5000) agentFails.clear(); // keep memory bounded under a flood
      return deny(401);
    }
    agentFails.delete(ip);
    let name = '';
    try { name = decodeURIComponent(req.headers['x-claude-grid-machine'] || ''); } catch {}
    const ver = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(req.headers['x-claude-grid-version'] || '') ? req.headers['x-claude-grid-version'] : ''; // '' = older than 2.0.42
    return wss.handleUpgrade(req, sock, head, (ws) => attachAgent(ws, rec, name, ver));
  }

  if (url.pathname !== '/ws' && url.pathname !== '/browser/ws' && url.pathname !== '/chrome/ws') return deny();
  const origin = req.headers.origin || '';
  const localOrigin = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  let sameHost = false;
  try { sameHost = new URL(origin).host === req.headers.host; } catch {}
  const tokenOk = url.searchParams.get('token') === TOKEN && isLocalDirect(req) && localOrigin;
  const loginOk = HUB && hubLoggedIn(req) && sameHost;
  if (!tokenOk && !loginOk) return deny();
  if (url.pathname === '/chrome/ws') { // 🌐 a Mac's Chrome for Claude: on the hub one of its Macs, on a Mac its own
    const key = url.searchParams.get('m') || '';
    if (HUB) {
      if (!/^m[0-9a-f]{6}$/.test(key) || !machinesDb().machines.some((x) => x.key === key)) return deny(404);
      return cbWss.handleUpgrade(req, sock, head, (ws) => cbViewerHub(ws, key));
    }
    if (key !== 'local') return deny(404);
    return cbWss.handleUpgrade(req, sock, head, (ws) => cbViewerLocal(ws));
  }
  if (url.pathname === '/browser/ws') {
    if (!BROWSER && tokenOk && hubDesktop()) return vncWss.handleUpgrade(req, sock, head, (ws) => bridgeHubDesktop(ws)); // 🖥 the hub's, via this Mac
    if (!BROWSER) return deny(404);
    return vncWss.handleUpgrade(req, sock, head, (ws) => bridgeVnc(ws));
  }
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws, req));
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

// ☀ Keep the screen awake: `caffeinate -d` on this Mac while it's switched on. Only from this Mac's own windows (never
// from the hub link), a fixed command with no arguments from the page, and `-w <our pid>` so it ends with the app
// even after a crash. Off again at every start.
const CAN_AWAKE = process.platform === 'darwin' && !HUB && fs.existsSync('/usr/bin/caffeinate');
let awakeProc = null;
function setAwake(on) {
  if (on && CAN_AWAKE && !awakeProc) {
    const p = require('child_process').spawn('/usr/bin/caffeinate', ['-d', '-w', String(process.pid)], { stdio: 'ignore' });
    awakeProc = p;
    p.on('exit', () => { if (awakeProc === p) { awakeProc = null; toUI({ t: 'awake', on: false }); } });
    p.on('error', () => {});
  } else if (!on && awakeProc) { const p = awakeProc; awakeProc = null; try { p.kill(); } catch {} }
  toUI({ t: 'awake', on: !!awakeProc });
}

// ⏻ All sessions: how much each session uses, and the Claude Code processes on this machine that are not in Claude
// Grid (started in Terminal, VS Code…, or left over). Only for this machine's own windows (never over the hub link),
// never on the hub (its sessions run as another user); stopping re-checks that the pid is still such a process.
const CAN_PROCS = !HUB && process.platform !== 'win32';
const procSessions = () => [...sessions.values()].map((s) => ({ id: s.id, pid: s.pty && s.pty.pid }));
function sendProcs(ws) {
  procs.scan(procSessions()).then((r) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'procs', ...r })); })
    .catch(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'procs', per: {}, others: [], error: true })); });
}

// =====================================================================
// ☑ Todos: things not to forget, optionally attached to a session (the list logic is in todos.js)
// =====================================================================
// Like 💤 snooze, a todo lives on the machine it belongs to: one attached to a session lives where that
// session runs; one without a session lives on the machine whose page it was added on. So the Mac app alone
// has them, and a hub shows every machine's. When a session is closed its todos stay and say where they came from.
let todos = todoLib.cleanList(loadJSON(TODOS_FILE, []));
// attached todos always carry their session's current name and folder
const localTodos = () => todos.map((t) => { const s = t.sessionId && sessions.get(t.sessionId); return s ? { ...t, from: { name: s.name, cwd: s.cwd } } : t; });
function saveTodos() { try { saveJSON(TODOS_FILE, localTodos()); } catch (e) { console.error('todos: save failed', e.message); } }
const uiTodos = () => (HUB ? hubTodoList() : [...localTodos().map((t) => ({ ...t, machine: MACHINE_NAME, machineKey: 'local' })),
  // 🪟 the other machines' todos, from the hub (signed in): ids prefixed h~ like their sessions
  ...(hubView.cookie ? hubView.todos.map((t) => (hubView.state === 'on' ? t : { ...t, offline: true })) : [])]);
// A hub that this Mac is connected to gets the plain local list; UI windows get uiTodos().
function sendTodos() {
  const local = JSON.stringify({ t: 'todos', list: localTodos() });
  let ui = null;
  for (const ws of clients) {
    if (ws.readyState !== 1) continue;
    if (ws.isHubLink) { if (ws.sentTodos !== local) { ws.sentTodos = local; ws.send(local); } } // 🔁 only changes (see sendList)
    else ws.send(ui || (ui = JSON.stringify({ t: 'todos', list: uiTodos() })));
  }
}
// One change to this machine's list: from a page, or (on a Mac) from the hub. true = done.
function todoOp(m, ws) {
  const op = todoLib.cleanOp(m);
  let err = op ? '' : 'Unknown todo change';
  if (op) {
    if (op.sessionId) { // attach: only to a session that exists here
      const s = sessions.get(op.sessionId);
      if (s) op.from = { name: s.name, cwd: s.cwd };
      else { op.sessionId = null; op.from = op.from ? { ...op.from, closed: op.from.closed || Date.now() } : null; } // closed meanwhile
    }
    err = todoLib.apply(todos, op);
    if (!err) { saveTodos(); sendTodos(); }
  }
  if (err && ws && !ws.isHubLink && ws.readyState === 1) ws.send(JSON.stringify({ t: 'error', message: err }));
  // the hub repeats a change until this answer comes (see hubTodoQueue)
  if (ws && ws.isHubLink && m && m.q != null && ws.readyState === 1) ws.send(JSON.stringify({ t: 'todoAck', q: m.q }));
  return !err;
}
function todosSessionClosed(s) {
  let n = 0;
  for (const t of todos) if (t.sessionId === s.id) { t.sessionId = null; t.from = { name: s.name, cwd: s.cwd, closed: Date.now() }; n++; }
  if (n) { saveTodos(); sendTodos(); }
}
function todosSessionRenamed(s) { if (todos.some((t) => t.sessionId === s.id)) { saveTodos(); sendTodos(); } }
function todosCheckSessions() { // after a start: a session that could not be brought back counts as closed
  let n = 0;
  for (const t of todos) if (t.sessionId && !sessions.has(t.sessionId)) { t.sessionId = null; t.from = t.from ? { ...t.from, closed: Date.now() } : null; n++; }
  if (n) saveTodos();
}

// ---- ✎ saved prompts (2.0.65): prompts you use a lot, one click into a session ----
// One list for all your devices: on the hub when this Mac is signed in to one (hubView), else on this machine.
// Text is the user's own; it is never logged or pushed, only typed into a session when they pick it.
const PROMPT_MAX = 300, PROMPT_LEN = 8000;
const cleanPromptText = (t) => String(t || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, PROMPT_LEN);
const cleanPromptTitle = (t) => String(t || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80);
const PROMPT_ID = /^[a-z0-9]{6,24}$/;
function cleanPrompts(l) {
  const seen = new Set(), out = [];
  for (const p of Array.isArray(l) ? l : []) {
    if (!p || !PROMPT_ID.test(String(p.id)) || seen.has(p.id)) continue;
    const text = cleanPromptText(p.text); if (!text) continue;
    seen.add(p.id);
    out.push({ id: p.id, title: cleanPromptTitle(p.title), text, uses: Math.max(0, Number(p.uses) || 0), used: Math.max(0, Number(p.used) || 0), created: Math.max(0, Number(p.created) || Date.now()) });
    if (out.length >= PROMPT_MAX) break;
  }
  return out;
}
let prompts = cleanPrompts(loadJSON(PROMPTS_FILE, []));
const savePrompts = () => { try { saveJSON(PROMPTS_FILE, prompts); } catch (e) { console.error('prompts: save failed', e.message); } };
// what this server's windows see: the hub's list while signed in to it, else our own
const promptsShown = () => (!HUB && hubView.prompts ? { list: hubView.prompts, where: 'hub', name: hubView.hubName } : { list: prompts, where: HUB ? 'hub' : 'here' });
const promptsMsg = () => JSON.stringify({ t: 'prompts', ...promptsShown() });
function sendPrompts() { const m = promptsMsg(); for (const ws of clients) if (!ws.isHubLink && ws.readyState === 1) ws.send(m); }
function promptOp(m, ws) {
  const fail = (msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'error', message: msg })); };
  if (m.op === 'add') {
    const text = cleanPromptText(m.text);
    if (!text) return fail('The prompt is empty');
    if (prompts.length >= PROMPT_MAX) return fail(`You can keep up to ${PROMPT_MAX} prompts: delete some first`);
    const id = PROMPT_ID.test(String(m.id)) && !prompts.some((p) => p.id === m.id) ? m.id : todoLib.newId();
    if (prompts.some((p) => p.text === text)) return fail('That prompt is already saved');
    prompts.unshift({ id, title: cleanPromptTitle(m.title), text, uses: 0, used: 0, created: Date.now() });
  } else if (m.op === 'set') {
    const p = prompts.find((x) => x.id === m.id); if (!p) return fail('That prompt is gone');
    if (typeof m.text === 'string') { const t = cleanPromptText(m.text); if (!t) return fail('The prompt is empty'); p.text = t; }
    if (typeof m.title === 'string') p.title = cleanPromptTitle(m.title);
  } else if (m.op === 'used') { // picked: the most used come first
    const p = prompts.find((x) => x.id === m.id); if (!p) return;
    p.uses++; p.used = Date.now();
  } else if (m.op === 'del') {
    const ids = new Set(Array.isArray(m.ids) ? m.ids.map(String) : []);
    prompts = prompts.filter((p) => !ids.has(p.id));
  } else return;
  savePrompts(); sendPrompts();
}

// ---- hub: the other machines' todos ----
// hubTodos[machine key] = { list: that Mac's list as it last sent it, pending: changes it has not confirmed, q }.
// What people see is list + pending: a change made on the phone shows at once and survives the Mac being asleep.
// It is sent when the Mac is connected and again each time it reconnects, until the Mac answers {t:'todoAck', q}
// (a Mac with an older Claude Grid never answers: the hub then simply keeps those todos for it).
const TODO_PENDING_MAX = 300;
const hubTodos = {};
if (HUB) {
  const raw = loadJSON(HUB_TODOS_FILE, {});
  for (const [key, e] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!e || typeof e !== 'object') continue;
    const pending = (Array.isArray(e.pending) ? e.pending : []).slice(0, TODO_PENDING_MAX)
      .map((p) => { const op = todoLib.cleanOp(p); return op && Number.isInteger(p.q) ? { ...op, q: p.q } : null; }).filter(Boolean);
    hubTodos[key] = { list: todoLib.cleanList(e.list), pending, q: Math.max(Number(e.q) || 0, 0, ...pending.map((p) => p.q)) };
  }
}
const saveHubTodos = () => { try { saveJSON(HUB_TODOS_FILE, hubTodos); } catch (e) { console.error('todos: save failed', e.message); } };
function hubTodoView(key) {
  const e = hubTodos[key];
  if (!e) return [];
  const list = e.list.map((t) => ({ ...t }));
  for (const op of e.pending) todoLib.apply(list, op);
  return list;
}
function hubTodoList() {
  const out = localTodos().map((t) => ({ ...t, machine: MACHINE_NAME, machineKey: 'local' }));
  for (const m of machinesStatus()) {
    for (const t of hubTodoView(m.key)) {
      out.push({ ...t, id: remoteId(m.key, t.id), sessionId: t.sessionId ? remoteId(m.key, t.sessionId) : null, machine: m.name, machineKey: m.key, ...(m.online ? {} : { offline: true }) });
    }
  }
  return out;
}
function hubTodoQueue(key, op, ws) {
  const fail = (msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'error', message: msg })); return false; };
  const m = machinesStatus().find((x) => x.key === key);
  if (!m || !op) return fail('That computer is no longer connected to this hub');
  const e = hubTodos[key] || (hubTodos[key] = { list: [], pending: [], q: 0 });
  if (e.pending.length >= TODO_PENDING_MAX) return fail(`${m.name} has too many todo changes waiting for it: try again when it is back online`);
  const err = todoLib.apply(hubTodoView(key), op); // would it work there? (the limit, an empty text)
  if (err) return fail(err);
  op.q = ++e.q;
  e.pending.push(op);
  saveHubTodos();
  sendTodos();
  const a = agents.get(key);
  if (a && a.online && a.ws.readyState === 1) a.ws.send(JSON.stringify({ t: 'todo', ...op }));
  return true;
}
// a change from one of the hub's pages: find the machine that holds that todo (or should)
function hubTodoOp(m, ws) {
  const where = (id) => { const sp = splitId(id); return sp ? { key: sp[0], id: sp[1] } : { key: 'local', id: id || null }; };
  const go = (key, op) => (key === 'local' ? todoOp(op, ws) : hubTodoQueue(key, todoLib.cleanOp(op), ws));
  const fromOf = (key, sid) => { const a = key !== 'local' && sid ? agents.get(key) : null, x = a && a.sessions.get(sid); return x ? { name: x.name, cwd: x.cwd } : null; };
  if (m.op === 'add') {
    const s = where(typeof m.sessionId === 'string' ? m.sessionId : '');
    return go(s.key, { op: 'add', id: todoLib.newId(), text: m.text, sessionId: s.id, from: fromOf(s.key, s.id), tag: m.tag });
  }
  if (m.op === 'del') {
    const by = new Map();
    for (const x of Array.isArray(m.ids) ? m.ids.slice(0, 2000) : []) { const w = where(String(x)); if (!by.has(w.key)) by.set(w.key, []); by.get(w.key).push(w.id); }
    for (const [key, ids] of by) go(key, { op: 'del', ids });
    return true;
  }
  if (m.op !== 'set') return false;
  const t = where(String(m.id || ''));
  const op = { op: 'set', id: t.id };
  if (typeof m.text === 'string') op.text = m.text;
  if (typeof m.done === 'boolean') op.done = m.done;
  if (typeof m.tag === 'string') op.tag = m.tag;
  if ('sessionId' in m) {
    const s = typeof m.sessionId === 'string' && m.sessionId ? where(m.sessionId) : { key: t.key, id: null }; // "no session": it stays where it is
    if (s.key !== t.key) { // attached to a session on another machine: the todo moves to that machine
      const cur = (t.key === 'local' ? localTodos() : hubTodoView(t.key)).find((x) => x.id === t.id);
      if (!cur) return false;
      const text = typeof m.text === 'string' && todoLib.cleanText(m.text) ? m.text : cur.text;
      const tag = typeof m.tag === 'string' ? m.tag : cur.tag || ''; // the tag moves with it
      return go(s.key, { op: 'add', id: todoLib.newId(), text, done: cur.done, created: cur.created, sessionId: s.id, from: fromOf(s.key, s.id), tag })
        && go(t.key, { op: 'del', ids: [t.id] });
    }
    op.sessionId = s.id; op.from = fromOf(s.key, s.id);
  }
  return go(t.key, op);
}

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
const reminded = new Map(); // "id:time of that snooze" → done, so one snooze gives one reminder
function firstReminder(id, was) { // a Mac and the hub can both notice that a snooze ran out
  const k = `${id}:${was}`;
  if (reminded.has(k)) return false;
  if (reminded.size > 500) reminded.clear();
  reminded.set(k, 1);
  return true;
}
// remind: a snooze just ran out (💤) → "reminder" instead of "needs you / finished", for any status
function pushStatus(id, m, status, message, remind = false) {
  if (!HUB || restoring || shuttingDown || !pushSubs.length) return;
  if (!remind && status !== 'needs' && status !== 'done') return;
  // someone is looking at Claude Grid right now → the page itself shows it, no push
  for (const ws of clients) if (!ws.isHubLink && ws.visible && ws.readyState === 1) return;
  const key = `${id}:${remind ? 'remind' : status}`;
  if (Date.now() - (lastPush.get(key) || 0) < 10_000) return;
  lastPush.set(key, Date.now());
  const what = remind ? (status === 'needs' ? 'still needs you (reminder)' : 'reminder') : status === 'needs' ? 'needs you' : 'finished';
  for (const sub of pushSubs.slice()) {
    const h = sub.hidden || {};
    const tagKey = m.tag ? String(m.tag).toLowerCase() : '\u0000none';
    // hidden on that device (screen-sharing privacy) → no name, no message
    const secret = (h.ids || []).includes(id) || (h.tags || []).includes(tagKey) || (h.machines || []).includes(m.machineKey || 'local');
    const payload = secret
      ? { title: remind ? '⏰ Reminder: a hidden session' : `A hidden session ${what}`, body: '', tag: `cg-${id}` }
      : { title: `${remind ? '⏰ ' : ''}${m.name}${m.machine ? ` (${m.machine})` : ''}: ${what}`, body: String(message || '').slice(0, 140), tag: `cg-${id}`, id };
    webPush.send(pushVapid(), pushVapid().subject || 'https://localhost', sub, payload, { urgency: status === 'needs' || remind ? 'high' : 'normal', topic: crypto.createHash('sha256').update(id).digest('base64url').slice(0, 32) })
      .then((r) => {
        if (r.gone) { pushSubs = pushSubs.filter((x) => x.endpoint !== sub.endpoint); savePushSubs(); }
        else if (r.status && (r.status < 200 || r.status >= 300)) console.error(`Push failed: HTTP ${r.status}`);
      });
  }
}

// ---------- 🔭 Connections (2.0.75, hub): where the hub's own sessions connect to ----------
// egress.js (root, cg-egress.service) appends one line per new outgoing connection of the session user: place, port,
// time, which session. Never content. We keep the last 300 for Settings → Connections and alert on `first` ones.
const EGRESS_FILE = process.env.CLAUDE_GRID_EGRESS_FILE || '/run/cg-egress/events.jsonl';
const EGRESS_SETTINGS = path.join(DATA_DIR, 'egress.json');
const egress = { list: [], alerts: HUB ? loadJSON(EGRESS_SETTINGS, {}).alerts !== false : true, run: '', seq: 0, off: 0, on: false, started: false };
const connWhere = (c) => `${c.host || c.ip} (${c.port === 22 ? 'SSH' : c.port === 443 || c.port === 80 ? 'web' : `port ${c.port}`})`;
const connsMsg = () => ({ t: 'conns', on: egress.on, alerts: egress.alerts, list: egress.list.slice(-150) });
function egressRead() {
  let st; try { st = fs.statSync(EGRESS_FILE); } catch { egress.on = false; egress.started = true; return; }
  egress.on = true;
  if (st.size < egress.off) egress.off = 0; // egress.js shortened the file: read it again, `seq` skips what we have
  if (st.size > egress.off) {
    const n = Math.min(st.size - egress.off, 4 * 1024 * 1024), buf = Buffer.alloc(n);
    const fd = fs.openSync(EGRESS_FILE, 'r'); try { fs.readSync(fd, buf, 0, n, egress.off); } finally { fs.closeSync(fd); }
    const end = buf.lastIndexOf(10);
    if (end >= 0) {
      egress.off += end + 1;
      for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (!e || (e.run === egress.run && e.seq <= egress.seq)) continue;
        egress.run = String(e.run || ''); egress.seq = Number(e.seq) || 0;
        const c = { at: Number(e.at) || Date.now(), id: typeof e.id === 'string' && /^[\w-]{1,40}$/.test(e.id) ? e.id : null,
          src: ['session', 'chrome', 'other'].includes(e.src) ? e.src : 'other', host: String(e.host || '').slice(0, 253),
          ip: String(e.ip || '').slice(0, 45), port: Number(e.port) || 0, first: !!e.first };
        egress.list.push(c);
        if (c.first && egress.started) connAlert(c); // what was already in the file at start: no alert again
      }
      if (egress.list.length > 300) egress.list = egress.list.slice(-300);
    }
  }
  egress.started = true;
}
if (HUB) { egressRead(); setInterval(egressRead, 1500).unref(); }
// "A session went somewhere new": a toast in open windows, else a push. Hidden sessions: no name, no place (rule 5).
function connAlert(c) {
  if (!egress.alerts || c.src !== 'session') return;
  const s = c.id ? sessions.get(c.id) : null;
  toUI({ t: 'connNew', c });
  for (const ws of clients) if (!ws.isHubLink && ws.visible && ws.readyState === 1) return;
  for (const sub of pushSubs.slice()) {
    const h = sub.hidden || {};
    const secret = s && ((h.ids || []).includes(s.id) || (h.tags || []).includes(s.tag ? s.tag.toLowerCase() : '\u0000none') || (h.machines || []).includes('local'));
    const payload = secret ? { title: 'A hidden session connected to a new place', body: '', tag: 'cg-conn' }
      : { title: `${s ? s.name : 'A session'}: connected to a new place`, body: connWhere(c), tag: `cg-conn-${c.id || ''}`, ...(s ? { id: s.id } : {}) };
    webPush.send(pushVapid(), pushVapid().subject || 'https://localhost', sub, payload, { urgency: 'normal' })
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
      // 🔁 the same list again changes nothing: don't send it to every window (older Macs repeat it in a loop, see sendList)
      const same = JSON.stringify([m.sessions, m.kinds]);
      if (same === a.lastList) break;
      a.lastList = same;
      const seen = new Set();
      a.order = (m.sessions || []).map((x) => x.id);
      if (Array.isArray(m.kinds)) a.kinds = m.kinds.filter((k) => k === 'claude' || k === 'codex');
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
      sendOutput({ t: 'output', id, data: m.data }, true);
      break;
    }
    case 'snapshot': a.buffers.set(m.id, m.data || ''); sendOutput({ t: 'snapshot', id, data: m.data || '' }, true); break;
    case 'status': {
      const x = a.sessions.get(m.id);
      const prev = x && x.status;
      if (x) { x.status = m.status; x.message = m.message; x.since = m.since; }
      toUI({ ...m, id });
      if (x && prev !== m.status && !m.restored && !isSnoozed(x)) pushStatus(id, { name: x.name, tag: x.tag, machine: a.name, machineKey: a.key }, m.status, m.message);
      break;
    }
    case 'snooze': { // 💤 set / ended on that Mac; due = its time ran out → the reminder
      const x = a.sessions.get(m.id);
      if (x) x.snoozeUntil = Number(m.until) || 0;
      const due = !!m.due && firstReminder(id, Number(m.was) || 0);
      toUI({ t: 'snooze', id, until: Number(m.until) || 0, ...(due ? { due } : {}) });
      if (x && due) pushStatus(id, { name: x.name, tag: x.tag, machine: a.name, machineKey: a.key }, x.status, x.message, true);
      break;
    }
    case 'size': { const x = a.sessions.get(m.id); if (x) { x.cols = m.cols; x.rows = m.rows; } toUI({ ...m, id }); break; }
    case 'closed': a.sessions.delete(m.id); a.buffers.delete(m.id); toUI({ t: 'closed', id }); sendList(); break;
    case 'error': toUI({ t: 'error', message: `${a.name}: ${m.message}` }); break;
    case 'cbFrame': case 'cbState': { // 🌐 that Mac's Chrome → whoever watches it here
      const str = JSON.stringify(m.t === 'cbFrame' ? { t: 'cbFrame', data: String(m.data || ''), w: m.w, h: m.h } : { ...m, machine: a.name });
      for (const v of cbViewers.get(a.key) || []) if (v.readyState === 1 && (m.t === 'cbState' || v.bufferedAmount < 1.5e6)) v.send(str);
      break;
    }
    case 'voiceReq': handleVoiceReq(a, m); break; // 🔑 a Mac uses the hub's OpenAI key (2.0.59)
    case 'rpcResult': { const done = pendingRpc.get(m.rid); if (done) { pendingRpc.delete(m.rid); done(m.result); } break; }
    case 'todos': { // ☑ that Mac's whole list, sent after every change there
      const e = hubTodos[a.key] || (hubTodos[a.key] = { list: [], pending: [], q: 0 });
      const list = todoLib.cleanList(m.list);
      if (JSON.stringify(list) === JSON.stringify(e.list)) break; // 🔁 unchanged: no save, no resend (see 'list')
      e.list = list;
      saveHubTodos(); sendTodos();
      break;
    }
    case 'todoAck': { // ☑ that Mac has made a change we sent it
      const e = hubTodos[a.key];
      if (e && e.pending.some((op) => op.q === m.q)) { e.pending = e.pending.filter((op) => op.q !== m.q); saveHubTodos(); sendTodos(); }
      break;
    }
  }
}

// 🌐 viewers of a Mac's Chrome (/chrome/ws?m=<machine key>): the hub only passes messages through. The Mac
// streams only while this hub has at least one viewer for it.
const cbViewers = new Map(); // machine key → Set of viewer sockets
const CB_OPS = new Set(['state', 'start', 'tab', 'open', 'click', 'wheel', 'text', 'key', 'nav', 'reload', 'back', 'forward']);
function cbViewerHub(ws, key) {
  const a = agents.get(key);
  const toMac = (obj) => { const x = agents.get(key); if (x && x.online && x.ws.readyState === 1) { x.ws.send(JSON.stringify(obj)); return true; } return false; };
  if (!cbViewers.has(key)) cbViewers.set(key, new Set());
  const set = cbViewers.get(key);
  set.add(ws);
  ws.on('message', (raw) => {
    if (raw.length > 20000) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.op !== 'string') return;
    if (m.op === 'watch') { ws.cbSize = { w: m.w, h: m.h }; toMac({ t: 'cb', op: 'watch', w: m.w, h: m.h }); return; }
    if (!CB_OPS.has(m.op)) return;
    toMac({ ...m, t: 'cb' });
  });
  ws.on('close', () => { set.delete(ws); if (!set.size) { cbViewers.delete(key); toMac({ t: 'cb', op: 'unwatch' }); } });
  if (!a || !a.online) ws.send(JSON.stringify({ t: 'cbState', offline: true, machine: a ? a.name : '' }));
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
  if (m.t === 'todo') { hubTodoOp(m, ws); return true; } // ☑ goes to the machine that holds that todo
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
    for (const lid of a.order) if (wants(ws, remoteId(a.key, lid))) ws.send(JSON.stringify({ t: 'snapshot', id: remoteId(a.key, lid), data: a.buffers.get(lid) || '' }));
  }
}

if (HUB) {
  uiListHook = hubUiList;
  hubRouteHook = hubRoute;
  hubGreetHook = hubGreet;
  bufferHook = (id) => {
    const all = [];
    for (const a of agents.values()) for (const lid of a.order) {
      const rid = remoteId(a.key, lid);
      if (id === undefined) all.push(rid); else if (rid === id) return a.buffers.get(lid) || '';
    }
    return id === undefined ? all : null;
  };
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
  if (hubTodos[key]) { delete hubTodos[key]; saveHubTodos(); }
  sendList();
  sendTodos();
}
function machinesStatus() {
  return machinesDb().machines.map((x) => {
    const a = agents.get(x.key);
    return { key: x.key, name: (a && a.name) || x.name, online: !!(a && a.online), sessions: a ? a.order.length : 0, created: x.created, version: (a && a.version) || '' };
  });
}

function attachAgent(ws, rec, nameHint, version = '') {
  let a = agents.get(rec.key);
  if (a && a.ws && a.ws !== ws) { try { a.ws.close(4000, 'replaced'); } catch {} }
  if (!a) { a = { key: rec.key, sessions: new Map(), order: [], buffers: new Map() }; agents.set(rec.key, a); }
  a.name = String(nameHint || rec.name).slice(0, 40);
  a.version = version;
  a.ws = ws;
  a.online = true;
  a.lastList = null; // a new link: its first list always counts
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => { let m; try { m = JSON.parse(raw); } catch { return; } onAgentMessage(a, m); });
  ws.on('close', () => {
    if (a.ws !== ws) return;
    a.online = false; sendList(); sendTodos();
    for (const v of cbViewers.get(a.key) || []) if (v.readyState === 1) v.send(JSON.stringify({ t: 'cbState', offline: true, machine: a.name }));
  });
  sendList();
  ws.send(JSON.stringify({ t: 'hubHello', key: a.key })); // 🪟 so the Mac can tell its own sessions apart in the hub's list
  ws.send(JSON.stringify({ t: 'hubVoice', ...voiceInfo() })); // 🔑 does the hub have a voice key (last 4 only)
  // ☑ todo changes made here while that Mac was away (or not confirmed by it yet)
  for (const op of (hubTodos[a.key] || { pending: [] }).pending) ws.send(JSON.stringify({ t: 'todo', ...op }));
  sendTodos();
  // someone was already watching this Mac's Chrome (it reconnected): start its stream again
  const vs = cbViewers.get(a.key);
  if (vs && vs.size) { const sz = [...vs].pop().cbSize || {}; ws.send(JSON.stringify({ t: 'cb', op: 'watch', w: sz.w, h: sz.h })); }
}
// 💤 A Mac that is asleep or offline when its snooze runs out can't say so: the hub reminds anyway
// (20 s later, so the Mac's own message normally comes first; firstReminder keeps it to one reminder).
if (HUB) setInterval(() => {
  const now = Date.now();
  for (const a of agents.values()) for (const [lid, x] of a.sessions) {
    if (!x.snoozeUntil || x.snoozeUntil > now - 20_000) continue;
    const was = x.snoozeUntil, id = remoteId(a.key, lid);
    x.snoozeUntil = 0;
    if (!firstReminder(id, was)) continue;
    toUI({ t: 'snooze', id, until: 0, due: true });
    pushStatus(id, { name: x.name, tag: x.tag, machine: a.name, machineKey: a.key }, a.online ? x.status : 'offline', a.online ? x.message : `${a.name} is offline`, true);
  }
}, 5000).unref();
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
// ---------- 🪟 every machine on a Mac (2.0.63) ----------
// A Mac signed in to its hub (the hub password, once, in the Mac app's sign-in window) shows the hub's sessions and
// the other Macs' next to its own: no "This Mac / All machines" switch. Its own sessions stay local (instant, and
// they work without internet); the others come over a second WebSocket to the hub's normal /ws, signed in with the
// same login cookie a browser gets (so the hub has no new way in). The cookie stays in the Mac app's cookie store and
// in memory here: never logged, never saved by us, sent only to the hub. Remote ids are "h~<the hub's id>".
const RV = 'h~';
const isRemote = (id) => typeof id === 'string' && id.startsWith(RV);
const hubView = { ws: null, cookie: '', state: 'off', sessions: new Map(), order: [], buffers: new Map(), todos: [], prompts: null, hubName: '', timer: null, backoff: 2000, grace: null, ping: null };
// A dropped link (VPN switch, Wi-Fi, waking from sleep, Cloudflare recycling the connection) used to turn every server
// session grey at once, and a link that died silently went unnoticed for minutes. Now: a ping every 20 s (no answer by the
// next one → reconnect), reconnect at once, and show "offline" only if the hub is still unreachable after 20 s.
const HV_PING = 20000, HV_GRACE = 20000;
function hubViewRetry() {
  clearTimeout(hubView.timer);
  const wait = hubView.backoff;
  hubView.backoff = Math.min(hubView.backoff * 2, 30000);
  hubView.timer = setTimeout(connectHubView, wait);
  if (hubView.state === 'on' && !hubView.grace) hubView.grace = setTimeout(() => { hubView.grace = null; if (!hubView.ws || hubView.ws.readyState !== 1) { hubViewState('error'); sendList(); } }, HV_GRACE);
  else if (hubView.state !== 'on') hubViewState('error');
}
let myHubKey = ''; // this Mac's machine key on the hub (hubHello): its own sessions come back from the hub, skip them
const hubOrigin = () => { try { return new URL(hubConfig().url).origin; } catch { return ''; } };
function setHubView(cookie) { // called by the Mac app: '' = not signed in
  cookie = String(cookie || '');
  if (HUB) return;
  if (cookie === hubView.cookie && hubView.ws) return;
  hubView.cookie = cookie;
  connectHubView();
}
function hubViewState(st) { if (hubView.state !== st) { hubView.state = st; if (st === 'off' || st === 'signin') { hubView.todos = []; hubView.prompts = null; } sendList(); sendTodos(); sendPrompts(); } }
function connectHubView() {
  clearTimeout(hubView.timer);
  if (hubView.ws) { const old = hubView.ws; hubView.ws = null; try { old.close(); } catch {} }
  const cfg = hubConfig(), origin = hubOrigin();
  if (HUB || !cfg || !cfg.url || !origin) { hubView.sessions.clear(); hubView.order = []; return hubViewState('off'); }
  if (!hubView.cookie) return hubViewState('signin');
  const headers = { Cookie: hubView.cookie, Origin: origin, 'User-Agent': `ClaudeGrid/${APP_VERSION}` };
  if (cfg.cfId && cfg.cfSecret) { headers['CF-Access-Client-Id'] = cfg.cfId; headers['CF-Access-Client-Secret'] = cfg.cfSecret; }
  let ws;
  try { ws = new WebSocket(origin.replace(/^http/i, 'ws') + '/ws', { headers, handshakeTimeout: 15000, maxPayload: 64 * 1024 * 1024 }); }
  catch { return hubViewRetry(); }
  hubView.ws = ws;
  hubViewState(hubView.state === 'on' ? 'on' : 'connecting');
  ws.on('open', () => {
    hubView.backoff = 500; clearTimeout(hubView.grace); hubView.grace = null; hubViewState('on');
    ws.isAlive = true;
    clearInterval(hubView.ping);
    hubView.ping = setInterval(() => {
      if (hubView.ws !== ws) return clearInterval(hubView.ping);
      if (!ws.isAlive) { try { ws.terminate(); } catch {} return; } // no pong since the last ping: the link is dead
      ws.isAlive = false; try { ws.ping(); } catch {}
    }, HV_PING);
  });
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('unexpected-response', (_q, res) => { // the login ran out (or Cloudflare wants a new sign-in): ask again
    if (hubView.ws !== ws) return;
    hubView.ws = null;
    if ([401, 403, 302, 303].includes(res.statusCode)) hubViewState('signin'); else hubViewRetry();
    sendList();
  });
  ws.on('error', () => {});
  ws.on('message', (raw) => { if (hubView.ws === ws) { let m; try { m = JSON.parse(raw); } catch { return; } onHubView(m); } });
  ws.on('close', () => {
    if (hubView.ws !== ws) return;
    hubView.ws = null;
    clearInterval(hubView.ping);
    if (hubView.state !== 'signin') hubViewRetry();
    sendList();
  });
}
// a session the hub lists that is really this Mac's own (it came back through our link): skip
const mineOnHub = (x) => { const k = String(x.id || '').split('~')[0]; return String(x.id || '').includes('~') && (myHubKey ? k === myHubKey : x.machine === ((hubConfig() || {}).name || MACHINE_NAME)); };
function onHubView(m) {
  const mine = (id) => mineOnHub({ id, machine: (hubView.sessions.get(RV + id) || {}).machine });
  switch (m.t) {
    case 'prompts': { // ✎ the hub's saved prompts: one list for every device
      if (!Array.isArray(m.list)) return;
      const first = !hubView.prompts;
      hubView.prompts = cleanPrompts(m.list);
      if (first && prompts.length && hubView.ws && hubView.ws.readyState === 1) { // the ones saved on this Mac before: up to the hub, once
        for (const p of prompts.slice().reverse()) if (!hubView.prompts.some((x) => x.text === p.text)) hubView.ws.send(JSON.stringify({ t: 'prompt', op: 'add', id: p.id, title: p.title, text: p.text }));
        prompts = []; savePrompts();
      }
      sendPrompts();
      break;
    }
    case 'todos': { // ☑ every machine's todos as the hub has them; this Mac's own come from itself
      if (!Array.isArray(m.list)) return;
      hubView.todos = m.list.filter((t) => t && typeof t.id === 'string' && !(myHubKey && t.machineKey === myHubKey) && !mineOnHub(t))
        .map((t) => ({ ...t, id: RV + t.id, sessionId: t.sessionId ? RV + t.sessionId : null,
          machine: t.machine || hubView.hubName, machineKey: t.machineKey && t.machineKey !== 'local' ? t.machineKey : 'hub' }));
      sendTodos();
      break;
    }
    case 'list': {
      if (!Array.isArray(m.sessions)) return;
      hubView.hubName = String(m.machine || 'Hub').slice(0, 40);
      hubView.boxable = Array.isArray(m.boxable) && m.boxable.includes('local'); // 📦 the hub's own sessions can be Boxed
      hubView.browser = !!m.browser; // 🖥 the hub has a desktop: this Mac's window can show it (bridged below)
      if (m.kinds && typeof m.kinds === 'object') { // which agents each machine can start; the hub's own "local" = "hub" here
        const k = {}; for (const [key, v] of Object.entries(m.kinds)) if (Array.isArray(v) && key !== myHubKey) k[key === 'local' ? 'hub' : key] = v.filter((x) => x === 'claude' || x === 'codex');
        hubView.kinds = k;
      }
      const keep = new Set(), order = [];
      for (const x of m.sessions) {
        if (!x || typeof x.id !== 'string' || mineOnHub(x)) continue;
        const rid = RV + x.id;
        keep.add(rid); order.push(rid);
        hubView.sessions.set(rid, { ...x, id: rid, remote: true, machine: x.machine || hubView.hubName, machineKey: x.machineKey && x.machineKey !== 'local' ? x.machineKey : 'hub' }); // the hub's own "local" isn't this Mac
      }
      for (const rid of [...hubView.sessions.keys()]) if (!keep.has(rid)) { hubView.sessions.delete(rid); hubView.buffers.delete(rid); toUI({ t: 'closed', id: rid }); }
      hubView.order = order;
      sendList();
      break;
    }
    case 'output': case 'snapshot': {
      if (!m.id || mine(m.id)) return;
      const rid = RV + m.id;
      let b = (m.t === 'snapshot' ? '' : hubView.buffers.get(rid) || '') + String(m.data || '');
      if (b.length > SCROLLBACK_CHARS) b = b.slice(-SCROLLBACK_CHARS);
      hubView.buffers.set(rid, b);
      sendOutput({ ...m, id: rid }, true);
      break;
    }
    case 'status': case 'size': case 'snooze': {
      if (!m.id || mine(m.id)) return;
      const rid = RV + m.id, x = hubView.sessions.get(rid);
      if (x) {
        if (m.t === 'status') Object.assign(x, { status: m.status, message: m.message, since: m.since || Date.now() });
        if (m.t === 'size') Object.assign(x, { cols: m.cols, rows: m.rows });
        if (m.t === 'snooze') x.snoozeUntil = m.until || 0;
      }
      toUI({ ...m, id: rid });
      break;
    }
    case 'closed': if (m.id && !mine(m.id)) { hubView.sessions.delete(RV + m.id); hubView.buffers.delete(RV + m.id); toUI({ t: 'closed', id: RV + m.id }); sendList(); } break;
    case 'error': toUI({ t: 'error', message: `${hubView.hubName || 'Hub'}: ${String(m.message || '').slice(0, 300)}` }); break;
    case 'conns': if (Array.isArray(m.list) || m.none) toUI({ ...m, list: (m.list || []).map((c) => ({ ...c, id: c && c.id ? RV + c.id : null })) }); break; // 🔭
    case 'connNew': if (m.c) toUI({ t: 'connNew', c: { ...m.c, id: m.c.id ? RV + m.c.id : null } }); break;
    default: break; // todos, push, updates… stay the hub page's business
  }
}
function hubViewList() {
  // next to other machines, this Mac's own sessions are labelled "This Mac" (only in its own windows)
  const local = hubView.order.length ? localList().map((x) => ({ ...x, machine: 'This Mac' })) : localList();
  const online = hubView.state === 'on';
  const remote = hubView.order.map((rid) => hubView.sessions.get(rid)).filter(Boolean).map((x) => (online ? x
    : { ...x, offline: true, status: 'offline', message: `Can't reach ${hubView.hubName || 'the hub'} right now — it reconnects by itself` }));
  return [...local, ...remote];
}
function hubViewGreet(ws) { for (const rid of hubView.order) if (hubView.buffers.has(rid) && wants(ws, rid)) ws.send(JSON.stringify({ t: 'snapshot', id: rid, data: hubView.buffers.get(rid) })); }
// what this Mac's windows may do to another machine's session: the same as on the hub page
const VIEW_OPS = new Set(['input', 'resize', 'close', 'restart', 'rename', 'setTag', 'ack', 'snooze']);
function hubViewRoute(m) {
  const fwd = (o) => { if (hubView.ws && hubView.ws.readyState === 1) hubView.ws.send(JSON.stringify(o)); };
  if (m.t === 'create' && m.machine && m.machine !== 'local') { // a new session on the hub or another Mac
    if (!hubView.ws || hubView.ws.readyState !== 1) { toUI({ t: 'error', message: `Can't reach ${hubView.hubName || 'the hub'} right now` }); return true; }
    fwd({ ...m, machine: m.machine === 'hub' ? 'local' : m.machine });
    return true;
  }
  if (m.t === 'todo') return hubViewTodo(m, fwd);
  if ((m.t === 'conns' || m.t === 'connAlerts') && hubView.ws && hubView.ws.readyState === 1) { fwd(m); return true; } // 🔭 the hub's list
  if (m.t === 'prompt' && hubView.prompts) { // ✎ the list lives on the hub
    if (hubView.ws && hubView.ws.readyState === 1) fwd(m);
    else toUI({ t: 'error', message: `Can't reach ${hubView.hubName || 'the hub'} right now: try again in a moment` });
    return true;
  }
  if (isRemote(m.id)) { if (VIEW_OPS.has(m.t)) fwd({ ...m, id: m.id.slice(RV.length) }); return true; }
  if (m.t === 'setTag' && Array.isArray(m.ids) && m.ids.some(isRemote)) {
    fwd({ ...m, id: undefined, ids: m.ids.filter(isRemote).map((x) => x.slice(RV.length)) });
    m.ids = m.ids.filter((x) => !isRemote(x));
  }
  if (m.t === 'setOrder' && Array.isArray(m.ids)) m.ids = m.ids.filter((x) => !isRemote(x)); // the others keep the hub's order
  if (m.t === 'ack' && m.all) fwd(m);
  return false;
}
// ☑ a todo change from this Mac's window: this Mac's own todos stay here, the others go to the hub, which sends
// them on to their machine (and keeps them for a Mac that sleeps). Attaching across machines moves the todo.
function hubViewTodo(m, fwd) {
  const strip = (x) => (isRemote(x) ? x.slice(RV.length) : x);
  const up = () => { if (hubView.ws && hubView.ws.readyState === 1) return true; toUI({ t: 'error', message: `Can't reach ${hubView.hubName || 'the hub'} right now: try again in a moment` }); return false; };
  if (m.op === 'add') {
    if (!isRemote(m.sessionId)) return false; // on this Mac: as before
    if (up()) fwd({ t: 'todo', op: 'add', text: m.text, sessionId: strip(m.sessionId), tag: m.tag });
    return true;
  }
  if (m.op === 'del' && Array.isArray(m.ids)) {
    const far = m.ids.filter(isRemote);
    if (!far.length) return false;
    if (up()) fwd({ t: 'todo', op: 'del', ids: far.map(strip) });
    const near = m.ids.filter((x) => !isRemote(x));
    if (near.length) todoOp({ op: 'del', ids: near });
    return true;
  }
  if (m.op !== 'set' || typeof m.id !== 'string') return false;
  const here = !isRemote(m.id);
  const toFar = typeof m.sessionId === 'string' && isRemote(m.sessionId), toNear = typeof m.sessionId === 'string' && m.sessionId && !isRemote(m.sessionId);
  if (here && !toFar) return false; // all on this Mac
  if (here && toFar) { // a todo of this Mac attached to another machine's session: it moves there
    const cur = localTodos().find((t) => t.id === m.id); if (!cur || !up()) return true;
    fwd({ t: 'todo', op: 'add', text: typeof m.text === 'string' ? m.text : cur.text, sessionId: strip(m.sessionId), tag: typeof m.tag === 'string' ? m.tag : cur.tag || '' });
    todoOp({ op: 'del', ids: [m.id] });
    return true;
  }
  if (toNear) { // another machine's todo attached to one of this Mac's sessions: it comes here
    const cur = hubView.todos.find((t) => t.id === m.id); if (!cur || !up()) return true;
    if (todoOp({ op: 'add', id: todoLib.newId(), text: typeof m.text === 'string' ? m.text : cur.text, done: !!cur.done, created: cur.created, sessionId: m.sessionId, tag: typeof m.tag === 'string' ? m.tag : cur.tag || '' }))
      fwd({ t: 'todo', op: 'del', ids: [strip(m.id)] });
    return true;
  }
  if (up()) fwd({ ...m, id: strip(m.id), ...('sessionId' in m ? { sessionId: m.sessionId ? strip(m.sessionId) : null } : {}) });
  return true;
}
// read aloud / attachments for another machine's session: the hub's own endpoints, with the hub login
function hubViewHttp(method, pathQ, body, type, timeout = 90000) {
  return new Promise((resolve) => {
    const origin = hubOrigin(), cfg = hubConfig() || {};
    if (!origin || !hubView.cookie) return resolve({ status: 503, json: { error: 'Not signed in to the hub' } });
    const headers = { Cookie: hubView.cookie, Origin: origin, 'User-Agent': `ClaudeGrid/${APP_VERSION}` };
    if (cfg.cfId && cfg.cfSecret) { headers['CF-Access-Client-Id'] = cfg.cfId; headers['CF-Access-Client-Secret'] = cfg.cfSecret; }
    if (body) { headers['Content-Type'] = type || 'application/octet-stream'; headers['Content-Length'] = body.length; }
    const req = (origin.startsWith('https:') ? https : http).request(origin + pathQ, { method, headers, timeout }, (r) => {
      const chunks = []; r.on('data', (c) => chunks.push(c));
      r.on('end', () => { let j = {}; try { j = JSON.parse(Buffer.concat(chunks).toString()); } catch {} resolve({ status: r.statusCode, json: j }); });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ status: 502, json: { error: 'Could not reach the hub' } }));
    req.end(body || undefined);
  });
}
// 📁 a download from the hub, passed through to this Mac's window as it arrives
function hubViewStream(pathQ, res) {
  const origin = hubOrigin(), cfg = hubConfig() || {};
  if (!origin || !hubView.cookie) return json(res, 503, { error: 'Not signed in to the hub' });
  const headers = { Cookie: hubView.cookie, Origin: origin, 'User-Agent': `ClaudeGrid/${APP_VERSION}` };
  if (cfg.cfId && cfg.cfSecret) { headers['CF-Access-Client-Id'] = cfg.cfId; headers['CF-Access-Client-Secret'] = cfg.cfSecret; }
  const req = (origin.startsWith('https:') ? https : http).request(origin + pathQ, { method: 'GET', headers, timeout: 60000 }, (r) => {
    const h = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    for (const k of ['content-type', 'content-disposition', 'content-length']) if (r.headers[k]) h[k] = r.headers[k];
    res.writeHead(r.statusCode, h);
    r.pipe(res);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => { if (!res.headersSent) json(res, 502, { error: 'Could not reach the hub' }); else res.destroy(); });
  res.on('close', () => req.destroy());
  req.end();
}
if (!HUB) {
  uiListHook = hubViewList; hubGreetHook = hubViewGreet; hubRouteHook = hubViewRoute;
  bufferHook = (id) => (id === undefined ? [...hubView.order] : hubView.buffers.has(id) ? hubView.buffers.get(id) : null);
}

function connectHub() {
  clearTimeout(hubTimer);
  if (hubLink) { const old = hubLink; hubLink = null; try { old.close(); } catch {} }
  const cfg = hubConfig();
  if (HUB || !cfg || !cfg.url || !cfg.token) { hubState = { state: 'off' }; broadcastHubState(); return; }
  const wsUrl = cfg.url.replace(/^http/i, 'ws').replace(/\/+$/, '') + '/agent';
  let ws;
  try {
    const headers = { Authorization: `Bearer ${cfg.token}`, 'X-Claude-Grid-Machine': encodeURIComponent(cfg.name || MACHINE_NAME), 'X-Claude-Grid-Version': APP_VERSION };
    if (cfg.cfId && cfg.cfSecret) { headers['CF-Access-Client-Id'] = cfg.cfId; headers['CF-Access-Client-Secret'] = cfg.cfSecret; }
    ws = new WebSocket(wsUrl, { headers, handshakeTimeout: 15000, maxPayload: 256 * 1024 * 1024 }); // videos attached on the iPad come through here
  } catch (e) { hubState = { state: 'error', url: cfg.url, error: e.message }; broadcastHubState(); return; }
  ws.isHubLink = true;
  hubLink = ws;
  hubState = { state: 'connecting', url: cfg.url };
  broadcastHubState();
  ws.on('open', () => {
    hubBackoff = 1000; hubState = { state: 'connected', url: cfg.url, since: Date.now() }; broadcastHubState(); attachClient(ws);
    ws.alive = true; // a link that died silently (sleep, VPN, Wi-Fi) is found within 40 s, not after minutes
    const t = setInterval(() => {
      if (hubLink !== ws || ws.readyState !== 1) return clearInterval(t);
      if (!ws.alive) { clearInterval(t); try { ws.terminate(); } catch {} return; }
      ws.alive = false; try { ws.ping(); } catch {}
    }, 20000);
  });
  ws.on('pong', () => { ws.alive = true; });
  ws.on('unexpected-response', (_req, res) => {
    const viaAccess = res.statusCode === 302 || /cloudflareaccess/i.test(res.headers.location || '');
    hubState = { state: 'rejected', url: cfg.url, error: viaAccess ? 'Cloudflare Access refused this Mac: check the service token (☁ Hub → Cloudflare service token)'
      : res.statusCode === 429 ? 'Too many wrong pairing codes from this network: wait 15 minutes'
      : res.statusCode === 401 || res.statusCode === 403 ? 'The hub did not accept the pairing code' : `HTTP ${res.statusCode}` };
    broadcastHubState();
  });
  ws.on('error', (e) => { if (hubState.state !== 'rejected') hubState = { state: 'error', url: cfg.url, error: e.message }; });
  ws.on('close', () => {
    clients.delete(ws);
    if (hubLink !== ws) return;
    if (hubVoice) { hubVoice = null; sendList(); } // 🔑 the hub's key is usable only while connected
    if (cbHubWatching) { cbHubWatching = false; cbWatchChanged(); } // the hub asks again after reconnecting
    if (hubState.state === 'connected' || hubState.state === 'connecting') hubState = { state: 'disconnected', url: cfg.url };
    broadcastHubState();
    hubTimer = setTimeout(connectHub, hubBackoff);
    hubBackoff = Math.min(hubBackoff * 2, 10000);
  });
}

// ---------- 🌐 Claude's Chrome on this Mac (macbrowser.js) ----------
// Watched from this Mac's own page (/chrome/ws?m=local) or through the hub (messages {t:'cb'} on the link).
// Frames go out only while someone watches; the hub tells us when its first viewer comes and its last goes.
const cbLocal = new Set();     // this Mac's own viewer pages
let cbHubWatching = false;
const macBrowser = !HUB && !SESSION_USER && process.platform === 'darwin' && process.env.CLAUDE_GRID_NO_CHROME !== '1'
  ? macBrowserLib.create({
    dataDir: DATA_DIR,
    port: Number(process.env.CLAUDE_GRID_CHROME_PORT || 9339),
    emit: (obj) => {
      const str = JSON.stringify(obj);
      for (const v of cbLocal) if (v.readyState === 1) v.send(str);
      if (cbHubWatching && hubLink && hubLink.readyState === 1) hubLink.send(str);
    },
    // skip a frame while a viewer (or the link to the hub) is still busy sending the previous ones
    busy: () => [...cbLocal].some((v) => v.bufferedAmount > 1.5e6) || (cbHubWatching && !!hubLink && hubLink.bufferedAmount > 1.5e6),
  })
  : null;
function cbWatchChanged(w, h) { if (macBrowser) macBrowser.setWatching(cbLocal.size > 0 || cbHubWatching, w, h); }
function cbViewerLocal(ws) {
  if (!macBrowser) { ws.send(JSON.stringify({ t: 'cbState', installed: false, unsupported: true })); return ws.close(); }
  cbLocal.add(ws);
  ws.on('message', (raw) => { let m; try { m = JSON.parse(raw); } catch { return; } if (m && typeof m.op === 'string') macBrowser.op(m); });
  ws.on('close', () => { cbLocal.delete(ws); cbWatchChanged(); });
  macBrowser.state();
}

// Send everything a new viewer needs: the list and each terminal's recent screen.
function greet(ws) {
  const first = JSON.stringify(ws.isHubLink ? { t: 'list', sessions: localList(), kinds: KINDS() } : uiListMsg());
  const firstTodos = JSON.stringify({ t: 'todos', list: ws.isHubLink ? localTodos() : uiTodos() });
  if (ws.isHubLink) { ws.sentList = first; ws.sentTodos = firstTodos; }
  ws.send(first);
  ws.send(firstTodos);
  if (!ws.isHubLink) ws.send(promptsMsg());
  for (const id of order) {
    const s = sessions.get(id);
    if (wants(ws, id)) ws.send(JSON.stringify({ t: 'snapshot', id, data: s.buffer }));
  }
  if (!ws.isHubLink && hubGreetHook) hubGreetHook(ws);
}

// 📶 A window says which sessions it shows (null = all). Newly shown ones get their recent screen at once.
function bufferOf(id) {
  const s = sessions.get(id); if (s) return s.buffer;
  if (bufferHook) return bufferHook(id);
  return null;
}
function setWatch(ws, ids) {
  if (ws.isHubLink) return;
  const before = ws.watch;
  ws.watch = Array.isArray(ids) ? new Set(ids.filter((x) => typeof x === 'string' && x.length < 200).slice(0, 500)) : null;
  for (const id of ws.watch || [...order, ...(bufferHook ? bufferHook() : [])]) {
    if (before && before.has(id)) continue;
    const data = bufferOf(id);
    if (data != null && ws.readyState === 1) ws.send(JSON.stringify({ t: 'snapshot', id, data }));
  }
}

function attachClient(ws) {
  clients.add(ws);
  greet(ws);
  ws.on('close', () => clients.delete(ws));
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m && m.t === 'watch') return setWatch(ws, m.ids);
    if (!ws.isHubLink && hubRouteHook && hubRouteHook(m, ws)) return;
    handleClientMessage(m, ws);
  });
}

function handleClientMessage(m, ws) {
  const s = m.id ? sessions.get(m.id) : null;
  try {
    switch (m.t) {
      case 'input':
        if (s && s.pty) s.pty.write(m.data);
        if (s && s.pty && typeof m.data === 'string') noteInterruptKey(s, m.data);
        // typing into a snoozed session = you're dealing with it now → the snooze ends. Only text and Enter
        // count: what xterm sends by itself (focus, mouse, cursor reports) always starts with Esc.
        if (s && s.snoozeUntil && /^[^\x00-\x0c\x0e-\x1f\x7f]/.test(m.data)) setSnooze(s, 0);
        break;
      case 'snooze': { // 💤 ms from now (the device's clock may differ from this machine's); 0 = wake up now
        if (!s) break;
        const ms = Math.max(0, Math.min(MAX_SNOOZE, Number(m.ms) || 0));
        setSnooze(s, ms ? Date.now() + ms : 0);
        break;
      }
      case 'conns': case 'connAlerts': { // 🔭 Settings → Connections (the hub's sessions; a Mac asks its hub, see hubViewRoute)
        if (ws.isHubLink) break;
        if (!HUB) { ws.send(JSON.stringify({ t: 'conns', none: true })); break; }
        if (m.t === 'connAlerts') { egress.alerts = !!m.on; try { saveJSON(EGRESS_SETTINGS, { alerts: egress.alerts }); } catch {} toUI(connsMsg()); break; }
        ws.send(JSON.stringify(connsMsg()));
        break;
      }
      case 'todo': todoOp(m, ws); break; // ☑ add / change / delete a todo on this machine
      case 'prompt': promptOp(m, ws); break; // ✎ saved prompts
      case 'hubHello': if (ws.isHubLink && ws === hubLink && /^m[0-9a-f]{6}$/.test(m.key || '')) { myHubKey = m.key; } break;
      case 'hubVoice': if (ws.isHubLink && ws === hubLink) { hubVoice = { on: !!m.on, last4: String(m.last4 || '').slice(-4), limit: !!m.limit, limitAt: Number(m.limitAt) || 0 }; sendList(); } break;
      case 'voiceRes': if (ws.isHubLink) { const done = pendingVoice.get(m.rid); if (done) { pendingVoice.delete(m.rid); done(m); } } break;
      case 'awake': if (!ws.isHubLink) setAwake(!!m.on); break;
      // ⏻ All sessions: memory per session + Claude Code running outside Claude Grid (this machine's own windows only)
      case 'procs': if (!ws.isHubLink && CAN_PROCS) sendProcs(ws); break;
      case 'procStop': if (!ws.isHubLink && CAN_PROCS && Array.isArray(m.pids)) {
        procs.stop(m.pids.slice(0, 200).map(Number), procSessions()).then((n) => { if (n) console.log(`[procs] stopped ${n} Claude process(es) outside Claude Grid`); sendProcs(ws); }).catch(() => {});
      } break; // ☀ caffeinate -d on this Mac (its own windows only)
      case 'visible': ws.visible = !!m.v; break; // is this window on screen? (no push while you're looking)
      // phone/iPad diagnostics (sizes, modes, scroll positions; never terminal text) → this server's log only
      case 'diag': if (HUB) { const { t, ...d } = m; console.log('[diag]', JSON.stringify(d).slice(0, 600)); } break;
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
        // Codex only where it is installed (an old page or another machine's list may still offer it)
        const mode = m.mode === 'shell' ? 'shell' : m.mode === 'codex' && HAS_CODEX() ? 'codex' : 'claude';
        createSession({ name: m.name, cwd: m.cwd, mode, claudeSessionId: sid, resume: !!sid, tag: m.tag, boxed: m.boxed === true });
        break;
      }
      case 'close': closeSession(m.id); break;
      case 'restart': restartSession(m.id); break;
      case 'rename': if (s && m.name) { s.name = String(m.name).slice(0, 60); saveState(); sendList(); todosSessionRenamed(s); } break;
      case 'setTag': {
        const ids = Array.isArray(m.ids) ? m.ids : m.id ? [m.id] : [];
        for (const x of ids) { const t = sessions.get(x); if (t) t.tag = cleanTag(m.tag); }
        saveState(); sendList();
        break;
      }
      case 'ack': { // "mark as done": you've seen it, stop highlighting
        const list = m.all ? [...sessions.values()] : s ? [s] : [];
        for (const x of list) {
          if (m.all && isSnoozed(x)) continue; // "All done" is about what's highlighted now; a snoozed one still reminds
          if (x.status === 'done' || (m.force && x.status === 'needs')) { setStatus(x, 'seen', 'Quiet'); setSnooze(x, 0); }
        }
        break;
      }
      case 'setOrder':
        if (Array.isArray(m.ids) && m.ids.length === order.length && m.ids.every((x) => sessions.has(x))) {
          order = m.ids.slice(); saveState(); sendList();
        }
        break;
      case 'cb': // 🌐 the hub: someone is watching / clicking in Claude's Chrome on this Mac
        if (!ws.isHubLink || !macBrowser || typeof m.op !== 'string') break;
        if (m.op === 'watch' || m.op === 'unwatch') { cbHubWatching = m.op === 'watch'; cbWatchChanged(m.w, m.h); if (cbHubWatching) macBrowser.state(); break; }
        macBrowser.op(m);
        break;
      case 'rpc': { // a hub asking this machine for folders / conversations, or to save an attachment
        if (m.method === 'speech') { speechFor(sessions.get(String(m.path || '')), { sum: m.sum !== false }).then((result) => ws.send(JSON.stringify({ t: 'rpcResult', rid: m.rid, result }))); break; }
        if (!['dirs', 'conversations', 'projects', 'search', 'upload'].includes(m.method)) { ws.send(JSON.stringify({ t: 'rpcResult', rid: m.rid, result: null })); break; }
        const data = m.method === 'upload' ? Buffer.from(String(m.data || ''), 'base64') : null;
        asSessionUser(m.method, m.method === 'upload' ? m.name : m.path, data)
          .then((result) => ws.send(JSON.stringify({ t: 'rpcResult', rid: m.rid, result: markOpen(result) })));
        break;
      }
    }
  } catch (e) {
    ws.send(JSON.stringify({ t: 'error', message: e.message }));
  }
}

// 📶 `lazy=1` (phones/iPads): this window gets output and screens only of the sessions it names in `watch`
wss.on('connection', (ws, req) => { if (req && /[?&]lazy=1(&|$)/.test(req.url || '')) ws.watch = new Set(); attachClient(ws); });

// ---------- live browser: WebSocket <-> VNC (VNC itself listens on localhost only) ----------
const cbWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const vncWss = new WebSocketServer({ noServer: true, perMessageDeflate: false, handleProtocols: (p) => (p.has('binary') ? 'binary' : false) });
function bridgeVnc(ws) {
  const tcp = net.connect(VNC_PORT, '127.0.0.1');
  tcp.setNoDelay(true);
  tcp.on('data', (d) => { if (ws.readyState === 1) ws.send(d); });
  ws.on('message', (d) => tcp.write(d));
  const end = () => { try { tcp.destroy(); } catch {} try { ws.close(); } catch {} };
  tcp.on('error', end); tcp.on('close', end); ws.on('close', end); ws.on('error', end);
}

// 🖥 A Mac signed in to its hub shows the hub's desktop in its own window: this Mac's page connects here (token),
// and we pass the VNC bytes on to the hub's /browser/ws as the signed-in user (the same cookie as the hub view).
// The hub still checks the login and the origin; nothing on this Mac listens beyond 127.0.0.1.
const hubDesktop = () => !HUB && !BROWSER && hubView.state === 'on' && !!hubView.browser && !!hubView.cookie;
function bridgeHubDesktop(ws) {
  const origin = hubOrigin(), cfg = hubConfig() || {};
  const headers = { Cookie: hubView.cookie, Origin: origin, 'User-Agent': `ClaudeGrid/${APP_VERSION}` };
  if (cfg.cfId && cfg.cfSecret) { headers['CF-Access-Client-Id'] = cfg.cfId; headers['CF-Access-Client-Secret'] = cfg.cfSecret; }
  let up, early = [];
  try { up = new WebSocket(origin.replace(/^http/i, 'ws') + '/browser/ws', ['binary'], { headers, handshakeTimeout: 15000, perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 }); }
  catch { try { ws.close(); } catch {} return; }
  const end = () => { try { up.terminate(); } catch {} try { ws.close(); } catch {} };
  up.on('open', () => { for (const d of early) up.send(d); early = null; });
  up.on('message', (d) => { if (ws.readyState === 1) ws.send(d); });
  ws.on('message', (d) => { if (early) early.push(d); else if (up.readyState === 1) up.send(d); });
  up.on('unexpected-response', end); up.on('error', end); up.on('close', end);
  ws.on('close', end); ws.on('error', end);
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
    todosCheckSessions();
    asSessionUser('clean');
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
      // 🪟 the Mac app hands over its hub sign-in (setHubView); tests and the browser mode can use this variable
      if (!HUB) { if (process.env.CLAUDE_GRID_TEST_HUB_COOKIE) setHubView(process.env.CLAUDE_GRID_TEST_HUB_COOKIE); else connectHubView(); }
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

module.exports = { start, shutdown, summary, setHubView, PORT, DATA_DIR };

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
    if (!KEY_RE.test(key)) { console.log('That does not look like an OpenAI API key (it starts with "sk-"). Nothing was saved.'); return true; }
    const ok = await checkOpenAIKey(key);
    if (ok !== 200) { console.log(ok === 401 ? 'OpenAI refused this key. Nothing was saved.' : `Could not check the key (HTTP ${ok}). Nothing was saved.`); return true; }
    saveVoiceKey(key);
    console.log('Key checked and saved. 🎤 appears in Claude Grid after a restart (or set it in Settings → Voice instead).');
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
