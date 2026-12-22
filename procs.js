'use strict';
// ⏻ All sessions: which Claude Code processes run on this machine, and stopping the ones outside Claude Grid.
// Reads only the process table (ps: pid, parent, owner, memory, CPU, running time, terminal, command line) and,
// for Claude processes outside Claude Grid, their working folder. Never what a terminal shows.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { encoding: 'utf8', maxBuffer: 16 << 20, timeout: 8000 }, (err, out) => resolve(err && !out ? '' : out || ''));
});

// "[[dd-]hh:]mm:ss" → seconds
function etimeSecs(s) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(String(s).trim());
  return m ? (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+m[3]) * 60 + (+m[4]) : 0;
}

// a Claude Code command line: the `claude` program itself, or node running the npm package
function isClaude(args) {
  const first = String(args).split(/\s+/)[0] || '';
  if (path.basename(first) === 'claude') return true;
  return /^\S*\bnode\s+\S*@anthropic-ai\/claude-code\/(cli\.js|bin\/)/.test(args);
}

function parsePs(out) {
  const list = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m) continue;
    list.push({ pid: +m[1], ppid: +m[2], uid: +m[3], rss: +m[4] * 1024, cpu: +m[5], secs: etimeSecs(m[6]), tty: m[7], args: m[8] });
  }
  return list;
}

async function snapshot() {
  return parsePs(await run('ps', ['-axww', '-o', 'pid=,ppid=,uid=,rss=,pcpu=,etime=,tty=,args=']));
}

// the app a process was started from (Terminal, iTerm2, Code, Cursor…): the first ".app" up its parents
function appOf(p, byPid) {
  for (let q = byPid.get(p.ppid), n = 0; q && n < 40; q = byPid.get(q.ppid), n++) {
    const m = /\/([^/]+)\.app\//.exec(q.args);
    if (m) return m[1];
    if (q.pid <= 1) break;
  }
  return '';
}

async function cwdsOf(pids) {
  const res = {};
  if (!pids.length) return res;
  if (process.platform === 'linux') {
    for (const pid of pids) { try { res[pid] = fs.readlinkSync(`/proc/${pid}/cwd`); } catch {} }
    return res;
  }
  const out = await run('lsof', ['-a', '-p', pids.join(','), '-d', 'cwd', '-Fpn']);
  let cur = 0;
  for (const l of out.split('\n')) { if (l[0] === 'p') cur = +l.slice(1); else if (l[0] === 'n' && cur) res[cur] = l.slice(1); }
  return res;
}

const home = (() => { try { return os.userInfo().homedir; } catch { return os.homedir(); } })(); // the real one, even with HOME changed
const tilde = (p) => (p && (p === home || p.startsWith(home + '/')) ? '~' + p.slice(home.length) : p || '');

// sessions: [{ id, pid }] (the pid of each session's shell). Returns per-session numbers and the Claude
// processes of this user that are not inside any session.
async function scan(sessions, selfPid = process.pid) {
  const all = await snapshot();
  const uid = process.getuid ? process.getuid() : -1;
  const byPid = new Map(all.map((p) => [p.pid, p]));
  const kids = new Map();
  for (const p of all) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
  const tree = (pid) => { const out = []; const st = [pid]; const seen = new Set(); while (st.length) { const x = st.pop(); if (seen.has(x)) continue; seen.add(x); const p = byPid.get(x); if (p) out.push(p); for (const c of kids.get(x) || []) st.push(c.pid); } return out; };

  const inSession = new Set();
  const per = {};
  for (const s of sessions) {
    if (!s.pid || !byPid.has(s.pid)) { per[s.id] = { running: false }; continue; }
    const t = tree(s.pid);
    for (const p of t) inSession.add(p.pid);
    const claude = t.find((p) => isClaude(p.args));
    per[s.id] = { running: true, claude: !!claude, mem: t.reduce((a, p) => a + p.rss, 0), cpu: Math.round(t.reduce((a, p) => a + p.cpu, 0)), secs: (claude || byPid.get(s.pid)).secs };
  }
  // ourselves (and whatever runs us) are never "another" Claude
  const mine = new Set(); for (let q = byPid.get(selfPid), n = 0; q && n < 40; q = byPid.get(q.ppid), n++) mine.add(q.pid);
  const claudes = all.filter((p) => p.uid === uid && isClaude(p.args) && !inSession.has(p.pid) && !mine.has(p.pid));
  const ids = new Set(claudes.map((p) => p.pid));
  // a Claude started by another Claude counts with its parent
  const top = claudes.filter((p) => { for (let q = byPid.get(p.ppid), n = 0; q && n < 40; q = byPid.get(q.ppid), n++) if (ids.has(q.pid)) return false; return true; });
  const cwd = await cwdsOf(top.map((p) => p.pid));
  const others = top.map((p) => {
    const t = tree(p.pid);
    return { pid: p.pid, folder: tilde(cwd[p.pid]), app: appOf(p, byPid), tty: p.tty === '??' || p.tty === '?' ? '' : p.tty,
      mem: t.reduce((a, x) => a + x.rss, 0), cpu: Math.round(t.reduce((a, x) => a + x.cpu, 0)), secs: p.secs,
      resume: /(?:^|\s)(?:--resume|-r)\s+[0-9a-f-]{8,}/.test(p.args) };
  });
  others.sort((a, b) => b.secs - a.secs);
  return { per, others };
}

// stop a Claude process outside Claude Grid: only if it is still one (same check as the list), then TERM, KILL after 3 s
async function stop(pids, sessions) {
  const { others } = await scan(sessions);
  const ok = new Set(others.map((o) => o.pid));
  const done = [];
  for (const pid of pids) {
    if (!Number.isInteger(pid) || !ok.has(pid)) continue;
    try { process.kill(pid, 'SIGTERM'); done.push(pid); } catch {}
  }
  if (done.length) {
    await new Promise((r) => setTimeout(r, 3000));
    const left = new Set((await snapshot()).map((p) => p.pid));
    for (const pid of done) if (left.has(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  }
  return done.length;
}

module.exports = { scan, stop, isClaude, parsePs, etimeSecs };
