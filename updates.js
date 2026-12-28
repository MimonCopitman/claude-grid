'use strict';
/* Claude Grid — ⬆ updates: is there a newer version on GitHub Releases?
 *
 * Used by the Mac app (electron/updater.js downloads and installs it) and by a hub (which only shows
 * "update available"; the update itself is done by a root helper, see server-update.sh).
 *
 * Only *published releases* count (made by .github/workflows/release.yml when a version tag is pushed),
 * never whatever is on the main branch. The repository comes from package.json ("updates.repo"), which
 * is part of the app (root-owned on a hub): nothing a page sends can change where updates come from.
 */
const https = require('https');

const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
function repo() {
  try { const r = require('./package.json').updates.repo; return REPO_RE.test(r) ? r : ''; } catch { return ''; }
}

// '2.0.42' > '2.0.9'? (numbers, not text)
function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

// GET a URL (following GitHub's redirects to its download servers), as text or into a stream
function get(url, { json = false, to = null, max = 400 * 1024 * 1024, onProgress = null } = {}, hops = 0) {
  return new Promise((resolve, reject) => {
    if (!/^https:\/\//.test(url)) return reject(new Error('not https'));
    const req = https.get(url, { headers: { 'User-Agent': 'claude-grid-updater', Accept: json ? 'application/vnd.github+json' : '*/*' }, timeout: 30000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 5) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).href, { json, to, max, onProgress }, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`GitHub answered ${res.statusCode}`)); }
      const total = Number(res.headers['content-length']) || 0;
      if (total > max) { res.resume(); return reject(new Error('download too big')); }
      let n = 0;
      const chunks = [];
      res.on('data', (c) => {
        n += c.length;
        if (n > max) { req.destroy(new Error('download too big')); return; }
        if (to) to.write(c); else chunks.push(c);
        if (onProgress && total) onProgress(n / total);
      });
      res.on('end', () => {
        if (to) return to.end(() => resolve(n));
        const text = Buffer.concat(chunks).toString('utf8');
        if (!json) return resolve(text);
        try { resolve(JSON.parse(text)); } catch { reject(new Error('bad answer from GitHub')); }
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('GitHub did not answer')));
    req.on('error', reject);
  });
}

// A release that changes only the hub says so in its notes (a hidden line, see CLAUDE.md "Shipping"): Macs skip it, so a
// server change doesn't make every Mac download the app again and restart its sessions (2.0.78).
const SERVER_ONLY = '<!-- server-only -->';
const isServerOnly = (j) => String((j && j.body) || '').includes(SERVER_ONLY);

// the newest release: { version, notes, url, assets: [{ name, url, size }] } (null = no repository set)
// { forMac: true } = the newest one that isn't server-only (null if none of the last 30 is)
async function latest(opts = {}) {
  const r = repo();
  if (!r) return null;
  let j = await get(`https://api.github.com/repos/${r}/releases/latest`, { json: true, max: 2 * 1024 * 1024 });
  if (opts.forMac && isServerOnly(j)) {
    const list = await get(`https://api.github.com/repos/${r}/releases?per_page=30`, { json: true, max: 8 * 1024 * 1024 });
    j = (Array.isArray(list) ? list : []).find((x) => x && !x.draft && !x.prerelease && !isServerOnly(x));
    if (!j) return null;
  }
  const m = /^v?(\d{1,4}\.\d{1,4}\.\d{1,4})$/.exec(String(j.tag_name || ''));
  if (!m) throw new Error('the newest release has no version number');
  return {
    version: m[1],
    notes: String(j.body || '').replace(SERVER_ONLY, '').trim().slice(0, 8000),
    url: /^https:\/\/github\.com\//.test(j.html_url || '') ? j.html_url : `https://github.com/${r}/releases`,
    assets: (Array.isArray(j.assets) ? j.assets : [])
      .filter((a) => a && typeof a.name === 'string' && /^https:\/\//.test(a.browser_download_url || ''))
      .map((a) => ({ name: a.name, url: a.browser_download_url, size: Number(a.size) || 0 })),
  };
}

module.exports = { repo, newer, get, latest };
