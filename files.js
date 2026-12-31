'use strict';
/*
 * Claude Grid — file work done on behalf of sessions: list folders, find folders where Claude
 * was used, list past conversations, save attached images/videos.
 *
 * On a Mac this runs inside the server (same user as the sessions).
 * On the hub the server runs as its own user (`cgrid`) and sessions run as `claude`; there the
 * server calls this file *as the session user* (sudo -u claude node files.js <method>, JSON on
 * stdin/stdout), so the hub never needs access to Claude's files and Claude can't read the hub's.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const HOME = os.homedir();
const UPLOAD_DIR = path.join(HOME, '.claude-grid', 'uploads');   // attachments (kept 7 days)
const UPLOAD_MAX = 95 * 1024 * 1024;   // videos; Cloudflare's upload limit is 100 MB
const IMAGE_MAX = 20 * 1024 * 1024;
const expandHome = (p) => (p && p.startsWith('~') ? path.join(HOME, p.slice(1)) : p);

// ---------- Codex conversations (2.0.56), read-only ----------
// ~/.codex/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl: the first line ("session_meta") holds the id and folder, a later
// "user_message" what you asked; ~/.codex/session_index.jsonl holds titles. One-off `codex exec` runs are left out:
// there is no conversation to go back to. Conversations of the Codex desktop app live in its database, not here.
const CODEX_HOME = process.env.CODEX_HOME || path.join(HOME, '.codex');
const CODEX_SESSIONS = path.join(CODEX_HOME, 'sessions');
function codexFiles(limit = 400) {
  const nums = (d) => { try { return fs.readdirSync(d).filter((x) => /^\d+$/.test(x)).sort().reverse(); } catch { return []; } };
  const out = [];
  for (const y of nums(CODEX_SESSIONS)) for (const m of nums(path.join(CODEX_SESSIONS, y))) for (const d of nums(path.join(CODEX_SESSIONS, y, m))) {
    const dir = path.join(CODEX_SESSIONS, y, m, d);
    let names = []; try { names = fs.readdirSync(dir).filter((f) => f.startsWith('rollout-') && f.endsWith('.jsonl')); } catch {}
    for (const f of names) { const full = path.join(dir, f); try { out.push({ full, mtime: fs.statSync(full).mtimeMs }); } catch {} }
    if (out.length >= limit) return out.sort((a, b) => b.mtime - a.mtime);
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}
function codexTitles() {
  const t = new Map();
  try {
    for (const line of fs.readFileSync(path.join(CODEX_HOME, 'session_index.jsonl'), 'utf8').split('\n')) {
      try { const j = JSON.parse(line); if (j.id && j.thread_name) t.set(j.id, j.thread_name); } catch {}
    }
  } catch {}
  return t;
}
const codexBuf = Buffer.alloc(262144); // the first line carries Codex's long instructions
function codexMeta(full) {
  let id = '', cwd = '', first = '', exec = false;
  try {
    const fd = fs.openSync(full, 'r'); const n = fs.readSync(fd, codexBuf, 0, codexBuf.length, 0); fs.closeSync(fd);
    for (const line of codexBuf.toString('utf8', 0, n).split('\n')) {
      let j; try { j = JSON.parse(line); } catch { continue; }
      const p = j.payload || {};
      if (j.type === 'session_meta') { id = p.id || p.session_id || ''; cwd = p.cwd || ''; exec = p.source === 'exec' || p.originator === 'codex_exec'; }
      else if (j.type === 'event_msg' && p.type === 'user_message' && typeof p.message === 'string' && !first) {
        const t = p.message.trim(); if (t && !t.startsWith('<')) first = t;
      }
      if (id && first) break;
    }
  } catch {}
  return { id, cwd, first, exec };
}
function codexConversations({ cwd = '', query = '', limit = 20 } = {}) {
  const titles = codexTitles(), out = [];
  for (const f of codexFiles()) {
    const c = codexMeta(f.full);
    if (!c.id || c.exec || !/^[\w-]{6,80}$/.test(c.id) || (cwd && c.cwd !== cwd)) continue;
    const title = (titles.get(c.id) || c.first || '(no messages)').replace(/\s+/g, ' ');
    if (query && !`${title} ${c.first}`.toLowerCase().includes(query)) continue;
    out.push({ id: c.id, mtime: f.mtime, cwd: c.cwd, title: title.slice(0, 90), kind: 'codex' });
    if (out.length >= limit) break;
  }
  return out;
}

function listDirs(input) {
  const p = expandHome(input || '~/');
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
  const root = path.join(HOME, '.claude', 'projects');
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
  for (const c of codexConversations({ limit: 200 })) {
    if (c.cwd && fs.existsSync(c.cwd) && (!found.has(c.cwd) || found.get(c.cwd) < c.mtime)) found.set(c.cwd, c.mtime);
  }
  return [...found].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([cwd, mtime]) => ({ cwd, mtime }));
}

// Past Claude Code conversations for a folder (from ~/.claude/projects). The caller marks open ones.
function listConversations(cwd) {
  const claude = listClaudeConversations(cwd);
  const codex = codexConversations({ cwd: expandHome(cwd || '').replace(/\/+$/, ''), limit: 20 }).map(({ cwd: _c, ...c }) => c);
  return [...claude, ...codex].sort((a, b) => b.mtime - a.mtime).slice(0, 25);
}
function listClaudeConversations(cwd) {
  const dir = expandHome(cwd || '');
  const slug = dir.replace(/[^a-zA-Z0-9]/g, '-');
  const base = path.join(HOME, '.claude', 'projects', slug);
  let files = [];
  try { files = fs.readdirSync(base).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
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
      return { id, mtime, title: (title || '(no messages)').replace(/\s+/g, ' ').slice(0, 90), kind: 'claude' };
    });
}

// ⌕ Search past conversations by what you asked (⌘K, 2.0.47): the summary or first message of the newest ~400
// conversations in every folder. Read-only; only the start of each file is read. Returns at most 12, newest first.
function searchConversations(query) {
  const q = String(query || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 100);
  if (q.length < 2) return [];
  const root = path.join(HOME, '.claude', 'projects');
  const all = [];
  let slugs = [];
  try { slugs = fs.readdirSync(root); } catch { return []; }
  for (const slug of slugs) {
    try {
      const dir = path.join(root, slug);
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.jsonl')) { const full = path.join(dir, f); all.push({ id: f.slice(0, -6), full, mtime: fs.statSync(full).mtimeMs }); }
    } catch {}
  }
  const out = [];
  const buf = Buffer.alloc(65536);
  for (const c of all.sort((a, b) => b.mtime - a.mtime).slice(0, 400)) {
    let first = '', summary = '', cwd = '';
    try {
      const fd = fs.openSync(c.full, 'r'); const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd);
      for (const line of buf.toString('utf8', 0, n).split('\n')) {
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (!cwd && j.cwd) cwd = j.cwd;
        if (j.type === 'summary' && j.summary && !summary) summary = j.summary;
        if (!first && j.type === 'user' && j.message && !j.isMeta) {
          const m = j.message.content;
          const t = typeof m === 'string' ? m : Array.isArray(m) ? (m.find((x) => x.type === 'text') || {}).text : '';
          if (t && !t.startsWith('<')) first = t;
        }
        if (first && cwd) break;
      }
    } catch { continue; }
    const text = `${summary} ${first}`.replace(/\s+/g, ' ').toLowerCase();
    if (!cwd || !text.includes(q) || !fs.existsSync(cwd)) continue;
    // show the part that matched, so you recognize it
    const shown = (first && first.replace(/\s+/g, ' ').toLowerCase().includes(q) ? first : summary || first).replace(/\s+/g, ' ');
    const at = shown.toLowerCase().indexOf(q);
    const title = at > 50 ? '…' + shown.slice(at - 30, at + 60) : shown.slice(0, 90);
    out.push({ id: c.id, mtime: c.mtime, cwd, title, kind: 'claude' });
    if (out.length >= 12) break;
  }
  for (const c of codexConversations({ query: q, limit: 6 })) if (fs.existsSync(c.cwd)) out.push(c);
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 12);
}

// ---------- attached images and videos (📎 on the iPad, paste/drop in a browser) ----------
// Saved in ~/.claude-grid/uploads of the session user (never in the project); the UI then types
// the path into the terminal, like dropping a file in the Mac app. Claude sees images directly;
// for a video it pulls frames out with ffmpeg. The type comes from the file's first bytes, not its
// name: only real images/videos are accepted.
function fileKind(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 6 && buf.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  // MP4/MOV start with an 'ftyp' box: [size 8..512][ftyp][brand, 4 printable chars] (iPhone/iPad videos)
  if (buf.length > 16 && buf.toString('latin1', 4, 8) === 'ftyp' && buf.readUInt32BE(0) >= 8 && buf.readUInt32BE(0) <= 512
      && /^[\x20-\x7e]{4}$/.test(buf.toString('latin1', 8, 12))) return buf.toString('latin1', 8, 12) === 'qt  ' ? 'mov' : 'mp4';
  if (buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
  // 📦 ZIP archives (a local file header, or the end record of an empty one) and PDFs: Claude unpacks / reads them
  if (buf.length > 4 && buf.toString('latin1', 0, 2) === 'PK' && [0x0304, 0x0506].includes(buf.readUInt16BE(2))) return 'zip';
  if (buf.length > 5 && buf.toString('latin1', 0, 5) === '%PDF-') return 'pdf';
  return null;
}
function saveUpload(name, buf) {
  if (!buf || !buf.length) throw new Error('Empty file');
  // any file (2.0.82: the user sends files from the Mac to server sessions). Known kinds get their extension from their
  // first bytes; any other file keeps its own extension (letters/digits only). Saved mode 600, never run or served.
  const known = fileKind(buf), image = ['png', 'jpg', 'gif', 'webp'].includes(known);
  const own = /\.([A-Za-z0-9]{1,10})$/.exec(String(name || ''));
  const ext = known || (own ? own[1].toLowerCase() : 'bin');
  if (buf.length > (image ? IMAGE_MAX : UPLOAD_MAX)) throw new Error(image ? 'Image is too large (max 20 MB)' : 'File is too large (max 95 MB)');
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  const base = String(name || 'file').replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'file';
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

// ---------- 🔊 the session's last reply, for reading aloud (2.0.57) ----------
// Read-only: the end of the conversation file of one session (found by its id, never by a path from outside).
// Only the final text of the newest turn; nothing is stored. Long replies can be summarized (below) by the
// session's own Claude (Haiku) or Codex, with the user's own account, on this machine.
const ID_RE = /^[\w-]{6,80}$/;
function tailLines(full, max = 2 * 1024 * 1024) {
  const fd = fs.openSync(full, 'r');
  try {
    const size = fs.fstatSync(fd).size, start = Math.max(0, size - max), buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift(); // cut in the middle of a line
    return lines;
  } finally { fs.closeSync(fd); }
}
function claudeTranscript(id, cwd) {
  const root = path.join(HOME, '.claude', 'projects');
  const slug = expandHome(cwd || '').replace(/[^a-zA-Z0-9]/g, '-');
  const direct = path.join(root, slug, `${id}.jsonl`);
  if (slug && fs.existsSync(direct)) return direct;
  let dirs = []; try { dirs = fs.readdirSync(root); } catch { return null; }
  for (const d of dirs) { const p = path.join(root, d, `${id}.jsonl`); if (fs.existsSync(p)) return p; }
  return null;
}
function claudeReply(id, cwd) {
  const full = claudeTranscript(id, cwd);
  if (!full) return null;
  const lines = tailLines(full);
  for (let i = lines.length - 1; i >= 0; i--) {
    let j; try { j = JSON.parse(lines[i]); } catch { continue; }
    if (j.isSidechain) continue;
    const c = j.message && j.message.content;
    if (j.type === 'assistant' && Array.isArray(c)) {
      const t = c.filter((x) => x && x.type === 'text' && typeof x.text === 'string').map((x) => x.text).join('\n').trim();
      if (t) return t;
    }
    if (j.type === 'user' && !j.isMeta) { // a real prompt (not a tool result): the turn began here, no text after it
      const real = typeof c === 'string' || (Array.isArray(c) && c.some((x) => x && x.type === 'text'));
      if (real) return null;
    }
  }
  return null;
}
function codexReply(id) {
  const f = codexFiles(2000).find((x) => x.full.endsWith(`-${id}.jsonl`));
  if (!f) return null;
  const lines = tailLines(f.full);
  for (let i = lines.length - 1; i >= 0; i--) {
    let j; try { j = JSON.parse(lines[i]); } catch { continue; }
    const p = j.payload || {};
    if (j.type === 'event_msg' && p.type === 'task_complete' && typeof p.last_agent_message === 'string' && p.last_agent_message.trim()) return p.last_agent_message.trim();
    if (j.type === 'response_item' && p.type === 'message' && p.role === 'assistant' && Array.isArray(p.content)) {
      const t = p.content.filter((x) => x && x.type === 'output_text').map((x) => x.text).join('\n').trim();
      if (t) return t;
    }
    if (j.type === 'event_msg' && p.type === 'user_message') return null;
  }
  return null;
}
// Text a voice can read: no code blocks, tables, markdown signs or long links.
function speakable(md) {
  return String(md)
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/^\s*\|.*\|\s*$/gm, '')                 // table rows
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~]{1,3}([^*_~\n]+)[*_~]{1,3}/g, '$1')
    .replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
}
const words = (t) => (t.match(/\S+/g) || []).length;
function reply({ kind, id, cwd } = {}) {
  if (!ID_RE.test(String(id || ''))) return { error: 'No conversation yet' };
  let raw = null;
  try { raw = kind === 'codex' ? codexReply(id) : claudeReply(id, cwd); } catch { raw = null; }
  if (!raw) return { error: 'No reply to read yet' };
  const text = speakable(raw).slice(0, 12000);
  if (!text) return { error: 'The reply is only code' };
  const all = text.split(/\s+/);
  return { text, words: all.length, short: all.slice(0, 45).join(' ') + (all.length > 45 ? '…' : ''),
    hash: crypto.createHash('sha256').update(text).digest('hex').slice(0, 16) };
}
// spoken like a calm assistant briefing you (2.0.64): flowing sentences, not a list read out line by line
const SUMMARY_PROMPT = 'You are a composed, capable AI assistant briefing the person you work for, who is listening on headphones. ' +
  'Turn this coding assistant\'s reply into a spoken briefing of 2-3 flowing sentences: the outcome first, then what matters, then anything ' +
  'that needs their decision. Never a list, no line breaks, no headings. Say numbers the way a person would ("about 225 thousand", ' +
  '"90 percent", "two and a half seconds"), skip exact figures that do not matter. No code, no file paths, no markdown. Keep any question it asks, ' +
  'word for word in meaning. Calm and confident, a faint dry wit at most, no greetings, no "sir" or "madam" or other gendered address. ' +
  'Same language as the reply; in Hebrew use gender-neutral wording. Answer with only those sentences.';
// cmd = the full path of claude/codex (the server finds it with the login shell). Runs in a temp folder, no
// tools, no hooks, nothing saved (Claude: --no-session-persistence; Codex: --ephemeral, read-only sandbox).
function summarize({ kind, text, cmd } = {}) {
  const { execFile } = require('child_process');
  if (!cmd || !path.isAbsolute(cmd) || typeof text !== 'string' || !text.trim()) return Promise.resolve({ error: 'Cannot summarize' });
  const env = { ...process.env, PATH: `${path.dirname(cmd)}:${process.env.PATH || '/usr/bin:/bin'}` };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-say-'));
  const done = (r) => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} return r; };
  return new Promise((resolve) => {
    if (kind === 'codex') {
      const out = path.join(tmp, 'out.txt');
      const child = execFile(cmd, ['exec', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only', '--color', 'never', '-o', out,
        `${SUMMARY_PROMPT}\n\nThe reply:\n"""\n${text.slice(0, 12000)}\n"""`], { cwd: tmp, env, timeout: 60000, maxBuffer: 4 * 1024 * 1024 }, () => {
        let t = ''; try { t = fs.readFileSync(out, 'utf8').trim(); } catch {}
        resolve(done(t ? { text: t.slice(0, 1500) } : { error: 'Codex gave no summary' }));
      });
      child.stdin && child.stdin.end();
      return;
    }
    const child = execFile(cmd, ['-p', '--model', 'haiku', '--no-session-persistence', '--tools', '', '--settings', '{"disableAllHooks":true}', SUMMARY_PROMPT],
      { cwd: tmp, env, timeout: 45000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        const t = String(stdout || '').trim();
        resolve(done(!err && t ? { text: t.slice(0, 1500) } : { error: 'Claude gave no summary' }));
      });
    child.stdin.end(text.slice(0, 12000));
  });
}

// ---------- 📁 Server files (2.0.86): look at this user's home and download from it ----------
// Only paths inside the home folder (after following links), so a link can't lead the list outside it.
function inHome(p) {
  try {
    const home = fs.realpathSync(HOME);
    const full = fs.realpathSync(path.resolve(HOME, expandHome(String(p || '~'))));
    return full === home || full.startsWith(home + path.sep) ? full : null;
  } catch { return null; }
}
function listFiles(p) {
  const dir = inHome(p);
  if (!dir) return { error: 'That folder is not there (or is outside the home folder)' };
  let names;
  try { if (!fs.statSync(dir).isDirectory()) return { error: 'Not a folder' }; names = fs.readdirSync(dir); } catch { return { error: 'Could not read this folder' }; }
  const entries = [];
  for (const name of names.slice(0, 3000)) {
    try { const st = fs.statSync(path.join(dir, name)); entries.push({ name, dir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: st.mtimeMs }); } catch {}
  }
  entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
  return { home: fs.realpathSync(HOME), path: dir, entries, more: names.length > 3000 };
}
function fileInfo(p) {
  const full = inHome(p);
  if (!full) return { error: 'Not found' };
  try { const st = fs.statSync(full); if (!st.isDirectory() && !st.isFile()) return { error: 'Only files and folders can be downloaded' }; fs.accessSync(full, fs.constants.R_OK); return { path: full, dir: st.isDirectory(), size: st.size, name: path.basename(full) }; } catch { return { error: 'Not found or not readable' }; }
}
// The download itself: the file's bytes, or a folder as .tar.gz, straight to stdout (see `cat` below)
function catFile(p, out) {
  const info = fileInfo(p);
  if (info.error) return out.end();
  if (!info.dir) return fs.createReadStream(info.path).on('error', () => out.end()).pipe(out);
  const tar = require('child_process').spawn('tar', ['-czf', '-', '-C', path.dirname(info.path), path.basename(info.path)], { stdio: ['ignore', 'pipe', 'ignore'] });
  tar.stdout.pipe(out);
}

// One entry point for both ways of calling this file. Returns plain JSON-able objects (or a promise of one).
function run(method, arg, data) {
  switch (method) {
    case 'dirs': return { home: HOME, dirs: listDirs(arg) };
    case 'projects': return { home: HOME, projects: listProjects() };
    case 'conversations': return { conversations: listConversations(arg) };
    case 'search': return { conversations: searchConversations(arg) };
    case 'upload': try { return { path: saveUpload(arg, data) }; } catch (e) { return { error: e.message }; }
    case 'clean': cleanUploads(); return {};
    case 'reply': return reply(arg);
    case 'summarize': return summarize(arg);
    case 'files': return listFiles(arg);
    case 'fileinfo': return fileInfo(arg);
    default: return { error: 'unknown method' };
  }
}

module.exports = { run, fileKind, speakable, UPLOAD_MAX, IMAGE_MAX };

// Called as the session user by the hub: node files.js <method>, {"arg":…, "data":base64} on stdin
if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { input += c; });
  process.stdin.on('end', () => {
    let req = {};
    try { req = JSON.parse(input || '{}'); } catch {}
    const data = req.data ? Buffer.from(req.data, 'base64') : null;
    if (process.argv[2] === 'cat') return catFile(req.arg, process.stdout); // 📁 raw bytes, not JSON
    Promise.resolve(run(process.argv[2], req.arg, data)).then((r) => process.stdout.write(JSON.stringify(r)));
  });
}
