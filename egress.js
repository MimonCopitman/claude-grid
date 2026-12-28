#!/usr/bin/env node
// 🔭 Where the hub's sessions connect to (2.0.75). Hub only, runs as root (cg-egress.service), never inside the app.
//
// The session firewall (server-setup.sh) writes a kernel log line "cg-out … DST=… DPT=…" for each NEW outgoing
// connection of the session user (local ones are not logged). This program reads those lines, names the address
// from the DNS answers the server's resolver gave out (`resolvectl monitor`), finds which session made it (the
// socket → its process → CLAUDE_GRID_ID in that process's environment) and appends one JSON line per connection to
// /run/cg-egress/events.jsonl (root:cgrid 640), which the hub reads. Only the place, the port and the time:
// never what was sent. `first: true` = the first time a session went to that place (that is what you get alerted about).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');
const crypto = require('crypto');

const UID = Number(process.env.CG_SESSION_UID);
const READ_GID = Number(process.env.CG_READ_GID);
const OUT_DIR = process.env.CG_EGRESS_DIR || '/run/cg-egress';
const OUT = path.join(OUT_DIR, 'events.jsonl');
const KNOWN = path.join(process.env.STATE_DIRECTORY || '/var/lib/cg-egress', 'known.json');
const MAX_BYTES = 2 * 1024 * 1024;
if (!Number.isInteger(UID) || UID <= 0) { console.error('CG_SESSION_UID is not set'); process.exit(1); }

const RUN = crypto.randomBytes(4).toString('hex'); // the hub tells restarts apart by this
let seq = 0;

// ---------- places we have seen (persistent) ----------
// One key per place: its registrable domain (or the address when there is no name) + what it is (web, ssh, port N).
// Claude Code's own services and the usual code hosts are known from the start: no alert for those.
const SEED = ['anthropic.com', 'claude.ai', 'claude.com', 'sentry.io', 'statsig.com', 'statsigapi.net', 'github.com',
  'githubusercontent.com', 'bitbucket.org', 'atlassian.net', 'npmjs.org', 'npmjs.com', 'pypi.org', 'pythonhosted.org',
  'openai.com', 'chatgpt.com', 'nodejs.org', 'yarnpkg.com'].map((d) => `${d}|web`);
let known = new Set(SEED);
try { for (const k of JSON.parse(fs.readFileSync(KNOWN, 'utf8'))) known.add(k); } catch {}
let saveTimer = null;
function saveKnown() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.mkdirSync(path.dirname(KNOWN), { recursive: true, mode: 0o700 }); const t = KNOWN + '.tmp'; fs.writeFileSync(t, JSON.stringify([...known]), { mode: 0o600 }); fs.renameSync(t, KNOWN); } catch (e) { console.error('known.json:', e.message); }
  }, 1000);
}
function base(host) {
  const l = host.split('.');
  if (l.length <= 2) return host;
  const sld = l[l.length - 2], tld = l[l.length - 1];
  if (tld.length === 2 && ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'or', 'ne', 'muni'].includes(sld) && l.length >= 3) return l.slice(-3).join('.');
  return l.slice(-2).join('.');
}
const kind = (port) => (port === 22 ? 'ssh' : port === 80 || port === 443 ? 'web' : `p${port}`);

// ---------- names from DNS answers ----------
const names = new Map(); // address → name (the name that was asked for, so a CDN address shows as the site)
function ipFromBytes(a) {
  if (!Array.isArray(a)) return '';
  if (a.length === 4) return a.join('.');
  if (a.length === 16) { const h = []; for (let i = 0; i < 16; i += 2) h.push(((a[i] << 8) | a[i + 1]).toString(16)); return normIp(h.join(':')); }
  return '';
}
function normIp(ip) { // the kernel log writes IPv6 in full ("2606:4700:0000:…"): one short form for both sides
  if (!ip.includes(':')) return ip;
  return ip.split(':').map((x) => (x === '' ? '' : parseInt(x, 16).toString(16))).join(':');
}
function startDns() {
  const p = spawn('resolvectl', ['monitor', '--json=short'], { stdio: ['ignore', 'pipe', 'inherit'] });
  readline.createInterface({ input: p.stdout }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    const q = m && Array.isArray(m.question) && m.question[0] && String(m.question[0].name || '').toLowerCase().replace(/\.$/, '');
    if (!q || !Array.isArray(m.answer)) return;
    for (const a of m.answer) { const ip = ipFromBytes(a && a.rr && a.rr.address); if (ip) names.set(ip, q); }
    if (names.size > 20000) for (const k of [...names.keys()].slice(0, 5000)) names.delete(k);
  });
  p.on('exit', () => setTimeout(startDns, 3000));
}

// ---------- which session: socket → process → CLAUDE_GRID_ID ----------
function socketInode(proto, sport) {
  for (const f of proto === 'TCP' ? ['tcp', 'tcp6'] : ['udp', 'udp6']) {
    let t; try { t = fs.readFileSync(`/proc/net/${f}`, 'utf8'); } catch { continue; }
    for (const line of t.split('\n').slice(1)) {
      const c = line.trim().split(/\s+/);
      if (c.length < 10) continue;
      if (parseInt(c[1].split(':')[1], 16) === sport && Number(c[7]) === UID) return c[9];
    }
  }
  return null;
}
function ownerOf(inode) {
  if (!inode || inode === '0') return null;
  const want = `socket:[${inode}]`;
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      if (fs.statSync(`/proc/${pid}`).uid !== UID) continue;
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        let l; try { l = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { continue; }
        if (l !== want) continue;
        const env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
        const id = (env.find((x) => x.startsWith('CLAUDE_GRID_ID=')) || '').slice(15);
        const comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
        return { id: /^[\w-]{1,40}$/.test(id) ? id : null, comm };
      }
    } catch {}
  }
  return null;
}

// ---------- output ----------
function ensureOut() {
  fs.mkdirSync(OUT_DIR, { recursive: true, mode: 0o750 });
  if (Number.isInteger(READ_GID)) { try { fs.chownSync(OUT_DIR, 0, READ_GID); } catch {} }
  fs.chmodSync(OUT_DIR, 0o750);
}
function write(e) {
  ensureOut();
  try { if (fs.statSync(OUT).size > MAX_BYTES) { const t = fs.readFileSync(OUT, 'utf8'); fs.writeFileSync(OUT, t.slice(t.indexOf('\n', t.length / 2) + 1)); } } catch {}
  fs.appendFileSync(OUT, JSON.stringify(e) + '\n', { mode: 0o640 });
  if (Number.isInteger(READ_GID)) { try { fs.chownSync(OUT, 0, READ_GID); fs.chmodSync(OUT, 0o640); } catch {} }
}

// ---------- the kernel log ----------
const recent = new Map(); // the same place from the same session within a minute = one line (npm install opens hundreds)
function onLine(line) {
  const f = {}; for (const m of line.matchAll(/\b([A-Z]+)=(\S*)/g)) f[m[1]] = m[2];
  const proto = f.PROTO, ip = normIp(f.DST || ''), port = Number(f.DPT), sport = Number(f.SPT);
  if (!ip || !port || (proto !== 'TCP' && proto !== 'UDP')) return;
  const who = ownerOf(socketInode(proto, sport));
  // a short connection (curl) is often gone before we look: still the session user, so it counts as "a session"
  const src = !who || who.id ? 'session' : /chrom/i.test(who.comm) ? 'chrome' : 'other';
  const host = names.get(ip) || '';
  const place = (host ? base(host) : ip) + '|' + kind(port);
  const dedupe = `${who && who.id}|${host || ip}|${port}`, now = Date.now();
  if (now - (recent.get(dedupe) || 0) < 60_000) return;
  recent.set(dedupe, now);
  if (recent.size > 5000) for (const [k, t] of recent) if (now - t > 60_000) recent.delete(k);
  let first = false;
  if (src === 'session' && !known.has(place)) { known.add(place); saveKnown(); first = true; }
  write({ run: RUN, seq: ++seq, at: now, id: (who && who.id) || null, src, host, ip, port, proto: proto.toLowerCase(), first });
}
function startKernelLog() {
  const p = spawn('journalctl', ['-k', '-f', '-n', '0', '-o', 'cat', '--grep', 'cg-out '], { stdio: ['ignore', 'pipe', 'inherit'] });
  readline.createInterface({ input: p.stdout }).on('line', (l) => { try { onLine(l); } catch (e) { console.error(e.message); } });
  p.on('exit', () => setTimeout(startKernelLog, 3000));
}

ensureOut();
startDns();
startKernelLog();
console.log(`cg-egress: watching new connections of uid ${UID}`);
