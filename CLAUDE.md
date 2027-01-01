# CLAUDE.md — rules for agents working on Claude Grid

Read this whole file before changing anything. It explains how the app works,
how to test it, how to ship it, and the things that must not be broken.

## What this is

Claude Grid lets one person run many Claude Code sessions in parallel and see
which ones need them. Every "frame" is a **real terminal** (login shell →
`claude`). Frames turn **orange** (needs you: permission/question), **green**
(your turn: Claude finished), **blue** (working). It runs in three ways, all
from the same code:

| Mode | Started by | Who uses it |
|---|---|---|
| **Mac app** (Electron) | `install-app.sh` → `/Applications/Claude Grid.app` | the user's Macs (main use) |
| **Browser/local** | `start.sh` → `node server.js` on 127.0.0.1:7681 | fallback / development |
| **Hub** | `server-setup.sh` on an Ubuntu VPS (`CLAUDE_GRID_HUB=1`) | iPad + all machines in one place; also runs its own sessions with a live browser |

The user is not necessarily a developer of this app: they report issues in plain
words and install updates themselves. Keep the UI simple, labels in plain
English, and explain changes in plain language.

## Architecture (≈3k lines, no framework, no build step)

```
server.js            Node server: PTYs (node-pty), WebSocket protocol, Claude Code hooks,
                     state files, hub (machines + login), Mac→hub link, VNC bridge
public/index.html    UI shell (dialogs, bars, phone #navbar, #home list/sidebar, #sheet)
public/app.js        All UI logic (one IIFE): frames (xterm.js), grid split-panes, focus mode,
                     tags, hiding, themes, touch, hub dialogs
public/style.css     All styles; colors come from CSS variables (see themes)
public/themes.js     Theme palettes; sets CSS variables on <html>; loaded before CSS paints
public/login.html    Hub login page          public/browser.html  live server browser (noVNC)
macbrowser.js        🌐 Mac only: Claude's own Chrome (profile ~/.claude-grid/chrome, DevTools 127.0.0.1:9339), written
                     browser-mcp.sh + mcp.json (Playwright MCP, given to claude via --mcp-config), CDP screencast + input
public/chrome.html   🌐 viewer of a Mac's Claude Chrome (JPEG frames over /chrome/ws; opens watch-only)
todos.js             ☑ Todos: the list logic with no I/O (clean a todo, apply one change). Used for a machine's own
                     list and for the hub's copy of a Mac's list. Text never holds control characters.
updates.js           ⬆ "is there a newer release?" (GitHub Releases of package.json `updates.repo`; tags only, never main).
                     Used by electron/updater.js and by the hub (/api/update)
electron/updater.js  ⬆ Mac app self-update: download the release's -mac.zip, unpack, swap it in at quit (swap.sh)
server-update.sh     ⬆ hub: root helper /usr/local/sbin/claude-grid-update (run by claude-grid-update.path when the
                     hub writes update-request); installs the newest release via its server-setup.sh
.github/workflows/release.yml  on a pushed tag vX.Y.Z: universal app, ad-hoc signed, -mac.zip (+ .sha256) + .dmg → Release
push.js              Hub Web Push: VAPID + RFC 8291 encryption, plain node crypto, push-service allow-list
egress.js            🔭 hub only, root (cg-egress.service), never loaded by the app: names each new outgoing connection of
                     the session user (nft log "cg-out" + resolvectl DNS answers + socket → CLAUDE_GRID_ID) → /run/cg-egress/events.jsonl
files.js             Folder lists, Claude projects/conversations, saving attachments. On the hub it runs
                     as the session user (sudo -u claude node files.js <method>, JSON over stdin/stdout)
public/sw.js         Service worker: shows push notifications, opens the session on tap. No caching.
electron/main.js     Mac app shell: runs server.js in-process, window, menus, dock badge,
                     hub sign-in window (cookie → server.js setHubView; no view switch since 2.0.63)
electron/preload.js  The only bridge page→app (window.claudeGridNative). Keep it tiny.
install-app.sh       Builds the .app on the Mac (npm install + electron-builder --dir) → /Applications
server-setup.sh      VPS installer (idempotent; re-run = update). systemd units, Caddy, ufw
SERVER-SETUP.md      Step-by-step server guide for the user
hub.sh               Run on a Mac: `setup` (newest release → server over ssh, runs server-setup.sh, connects this Mac),
                     `connect`, `invite`. Pairing code via `node server.js pair` over ssh → POST /api/hub-config (secrets in a
                     curl -K temp file, never on a command line) or ~/.claude-grid/hub.json (600). Not part of the app.
hub-move.sh          Run on a Mac: `key` · `project` (git clone at the pushed commit + uncommitted changes, .env* via ssh stdin,
                     ~/.claude/projects conversations) · `db` (compose Postgres/MariaDB, hub backup first, row counts) · `ports`
                     (hub-only override from 18000) · `servers` (hub key with from="hub IPs" on your servers). Never starts
                     anything on the hub (moved workers must not run twice). Not part of the app.
dev/fake-claude.sh   Stand-in for `claude` for tests (see Testing)
```

### How status detection works (the core idea)
Each frame starts `claude --settings ~/.claude-grid/hooks-settings.json`. That file
adds Claude Code **hooks** (SessionStart, UserPromptSubmit, PermissionRequest,
PostToolUse, Notification, Stop, SessionEnd) that `curl` back to
`/hook/<frameId>/<event>?token=…` on 127.0.0.1. `handleHook()` in server.js maps
them to statuses: `starting idle working needs done seen shell exited offline`.
- In zsh, frames use `ZDOTDIR=~/.claude-grid/zsh`: it sources the user's real dotfiles,
  then defines a `claude()` function that always adds `--settings`, so `cd` + plain
  `claude` inside a frame keeps working (even if the user has `alias claude=…`).
- The user's own `~/.claude` settings and hooks are **never modified**.
- `claudeSessionId` comes from hook payloads; restarts use `claude --resume <id>`.

### WebSocket protocol (server ⇄ UI), JSON messages `{t: …}`
- server → UI: `list` (all frames' meta; on a hub also `hub`, `machine`, `browser`, `versions` = each Mac's version,
  '' = older than 2.0.42; a Mac sends it as the `X-Claude-Grid-Version` header on `/agent`),
  `output`, `snapshot` (recent screen on connect), `status`, `size`, `closed`,
  `error`, `hubState` (Mac's link to its hub), `snooze` (`until`; `due:true` = its time ran out → remind),
  `todos` (☑ the whole list after every change; on a hub: every machine's, ids prefixed like sessions, `offline`).
- UI → server: `input`, `resize`, `create`, `close`, `restart`, `rename`, `setTag`,
  `ack` (mark done; `all:true`), `snooze` (`ms` from now; 0 = wake), `setOrder`, `visible` (window on screen → hub sends no push),
  `todo` (☑ `op`: `add` text/sessionId · `set` id + text/done/sessionId · `del` ids),
  plus `rpc` (hub → Mac: dirs/conversations/projects/upload). Todo `add`/`set` may carry `tag` ('' = none). Hub → Mac `todo` carries `q`; the Mac answers `todoAck`.
- 🌐 `/chrome/ws?m=<machine key>` (hub: login + same origin; Mac: `m=local` + token): viewer ⇄ `{op:…}`
  (watch, state, start, tab, open, click, wheel, text, key, nav, reload, back, forward; the hub forwards only these,
  as `{t:'cb', op}` on the Mac's link). Mac → `cbState` (tabs, running) and `cbFrame` (JPEG), frames **only while
  watched** (the hub sends `watch`/`unwatch` for its first/last viewer, again after a reconnect), ≤ 8/s, skipped while
  a socket's `bufferedAmount` is high. Every op is checked on the Mac (`macbrowser.js op()`): only http(s) URLs.
- `status` may carry `restored:true` (brought back after a restart): never pushed.
- A **Mac connects OUT to the hub** at `/agent` (Bearer pairing token) and is treated by
  its own server exactly like a UI client (`attachClient(ws)` with `ws.isHubLink`).
  The hub prefixes remote ids as `<machineKey>~<localId>` and routes messages back
  (`hubRoute`). Never require inbound connections to a Mac (it may be behind a VPN or firewall).
- "Whoever types owns the size": a client sends `resize` on input/focus if the
  server-side size differs (`claimSize`). Keep it that way (Mac + iPad on one session).
  "Types" means **real input** (`lastUserInput`: keydown/input/paste/pointerdown in the last 1.5 s): xterm's own
  replies (focus in/out when switching windows, cursor reports) and focus that comes back by itself must never
  claim, or the Mac takes every session back from the phone. Phones/iPads also claim on open, on a tap on the
  terminal, and when the app comes back to the front.
  On touch screens `refit` resizes only the session being looked at (or one it already sized); a phone used to
  shrink *every* session when it opened. Output is written at the session's real size (`writeOut`: resize the
  xterm to `meta.cols/rows`, write, and refit back after a 250 ms pause, letting xterm re-wrap), so a screen whose
  size differs never draws it broken.

### Hub hardening (server only; a Mac is unchanged)
- The hub runs as **`cgrid`** (data in `/var/lib/claude-grid/.claude-grid`, mode 700). Terminals run
  as **`claude`** via one sudo rule (`/etc/sudoers.d/claude-grid`: cgrid → claude only), started
  with only an allow-listed environment (`SESSION_USER` branch in `startPty`).
- Sessions get a **per-session hook token** (`hookToken(id)` = HMAC of the main token): it can only
  POST `/hook/<own id>/…`. Never put the main token in a session's environment.
- `/opt/claude-grid` is owned by root. `/etc/claude-code/managed-settings.json` (root) turns on
  Claude Code's sandbox (bubblewrap; `/etc/apparmor.d/bwrap-claude-grid` lets only bwrap create
  user namespaces), locks bypass mode off and denies Claude's tools the hub's files.
- Anything the hub reads/writes in Claude's home goes through `asSessionUser()` → files.js.
- **Git on the hub = HTTPS tokens (2.0.73)**: one fine-grained token per GitHub owner / Bitbucket workspace in
  `~claude/.git-credentials-<host>-<owner>`, picked by URL (`credential.https://<host>/<owner>/.helper`), so plain
  `https://github.com/<owner>/<repo>.git` clones choose the right one; they work inside the sandbox too (read-only there).
- **📦 Open | Boxed sessions (2.0.74)**: the user wanted SSH, curl and dev servers without lists. Claude Code's sandbox can't
  give that (no "allow all"; SSH and Linux dev servers only via `excludedCommands`, which is a way out of the box), so the
  managed settings no longer force `sandbox.enabled`. **Open** (default) = no sandbox; **Boxed** (`s.boxed`, hub + Claude
  only, chosen in New session → Safety, `boxable` in `list`) starts claude with `hooks-settings-boxed.json` (= hooks +
  sandbox on, `BOXED_DOMAINS`; a CLI `--settings` outranks user/project settings). The walls that stay: Linux users
  (rule 9) and the **session firewall** (`cg-session-firewall.service`, nft table `inet cg_sessions`, uid `claude` only:
  no 169.254.169.254, no local 22/2019/8080/20241-20245; hooks on 7681, Chrome's 9222 and the sessions' own ports stay).
  Never let a session reach the hub's SSH or Caddy's admin API (2019 rewrites the proxy).
- **🔭 Connections (2.0.75)**: the firewall also logs each *new* non-local connection of uid `claude` (`log prefix "cg-out "`,
  rate-limited). egress.js (root) reads them with `journalctl -k -f`, names the address from `resolvectl monitor` (the name
  that was asked for, so a CDN shows as the site), finds the session (socket inode → process → `CLAUDE_GRID_ID`; a short
  connection already gone counts as "a session"; Chrome as "Server's Chrome") and writes JSON lines (root:cgrid 640, ≤ 2 MB).
  `first` = first visit to that place (registrable domain + ssh/web/port; Claude/GitHub/npm/PyPI/OpenAI are known from the
  start; `/var/lib/cg-egress/known.json`). The hub reads the file (`egressRead`, `run`+`seq` skip repeats), keeps 300,
  answers `{t:'conns'}` and sends `connNew` (toast) or, with no window on screen, a push (`connAlert`; off in Settings →
  `egress.json`). A Mac signed in to the hub asks it over the hub view (`h~` ids). Never record what was sent.
- **🐳 Docker on the hub = rootless only (2.0.76)**: root Docker is disabled (no `/var/run/docker.sock`, nobody in group
  `docker`): that socket is root for whoever reaches it, and its published ports skip ufw (iptables DNAT). Rootless Docker runs
  in `claude`'s own systemd (linger; context `rootless` → `/run/user/<uid>/docker.sock`, so sessions need no env), with an
  AppArmor rule for `/usr/bin/rootlesskit` (userns, like bwrap) and `user-<uid>.slice` capped (MemoryMax 75%). A published port
  is a plain `rootlesskit` socket: ufw (deny incoming) keeps it off the internet; containers' traffic leaves as `claude`, so the
  session firewall applies, and the host's loopback is unreachable from containers. Ports < 1024 don't work (keep it so).
  Never add `claude` to group `docker` or turn root Docker back on.
- **🔗 Dev links (2.0.77)**: `server-link.sh` → root-only `/usr/local/sbin/claude-grid-link` (never callable by a session or the
  hub process). Links live in `/etc/claude-grid/dev-links`; `render` writes the whole tunnel config (server-setup.sh uses it too,
  so updates keep links). Only `<name>-dev.<zone>`, covered by one Cloudflare Access app (`*-dev`, owner-only policy). Order on
  `add`: ingress → `http_status:404`, DNS route, check that `https://host/` redirects to `*.cloudflareaccess.com` (via DoH:
  the hub's resolver caches the earlier NXDOMAIN), only then the real port. Hub ports (22, 2019, 5900, 7681, 8080, 9222, 9339,
  20241-20245) are refused. `httpHostHeader: localhost` so dev servers accept the request. Never add a link without that check.

### Where state lives
- `~/.claude-grid/` (server side, per machine): `sessions.json` (+`.bak`, **atomic writes**),
  `token`, `url`, `pid`, `hooks-settings.json`, `zsh/`, `todos.json` (☑ this machine's todos; mode 600), `prompts.json` (✎ saved prompts; mode 600; empty on a Mac signed in to a hub),
  `hub.json` (Mac: hub address +
  pairing token), hub only: `hub-auth.json` (scrypt hash), `hub-logins.json` (hashed
  cookies), `hub-machines.json` (hashed pairing tokens), `hub-order.json`, `hub-todos.json` (☑ a copy of each
  Mac's todos + the changes waiting for it; mode 600), `push-vapid.json` (push signing
  key), `push-subs.json` (devices + each device's hidden list; mode 600). Any machine: `voice.json` (OpenAI key; with a hub only on the hub, Macs use it over the link
  for 🎤/🔊, set in Settings → Voice or `node server.js set-voice-key`; mode 600; never sent to clients, only its last 4).
- `~/.claude-grid/uploads/` (every machine): images/videos attached from the iPad/browser (`POST /api/upload`,
  login/token + same-origin; type checked by magic bytes; images 20 MB, videos 95 MB = under
  Cloudflare's 100 MB; deleted after 7 days; the Mac link accepts messages up to 256 MB). For a Mac's
  session the hub forwards it over the link as `rpc` method `upload`; the UI types the returned path.
- Browser/Electron `localStorage` keys `cg-*`: view, current, layout (`cg-rows-map`,
  one layout per "hidden" combination), hidden tags/ids/machines, theme, font size, etc.
- Conversations themselves are Claude Code's (`~/.claude/projects`). Read-only for us.

## Security rules — never break these
1. The server **listens on 127.0.0.1 only**. On the hub, the internet reaches it only
   through Caddy (HTTPS). Never bind 0.0.0.0, never add a port to ufw besides 22/80/443.
2. Local access = the random token **and** a direct local connection (`isLocalDirect`:
   no `X-Forwarded-For`). Hub access = login cookie **and** same-origin WebSocket.
   Hooks (`/hook/…`) are local-only. Keep every one of these checks.
3. Passwords: scrypt + timing-safe compare; 5 failures → 15-min lock (per real client
   IP = the **last** X-Forwarded-For entry). Cookies HttpOnly, SameSite=Lax, Secure on HTTPS.
   Pairing tokens and cookies are stored **hashed**. Never log or display them after creation.
4. VNC (x11vnc) listens on localhost only; the desktop view goes through `/browser/ws`
   behind the login. The viewer opens **with control on** (the user asked for it: no extra tap);
   **👁 Watch only** turns clicks and keys off. The desktop (XFCE) runs as `claude`, never as the hub.
5. Hidden terminals (screen-sharing privacy): their names/messages must not appear on
   screen — not in the top bar, tabs, or notifications ("A hidden session needs you").
6. Links: only `http(s)` are opened, in the default browser (`openLink`). On the hub, a **localhost** link
   printed by a *server* session opens in the server's own Chrome (`POST /api/browser-open`: login + same origin,
   loopback hosts only, via Chrome's DevTools port on 127.0.0.1); one from a Mac's session opens in that Mac's
   🌐 Claude Chrome (shown as pictures; the hub never connects to the Mac's ports). There is deliberately no proxy to a Mac's localhost. Never open
   `file://` or app URLs; dropped files must never navigate the window.
7. No secrets in the repo (`.gitignore` covers zips, node_modules, .env). Tokens live in
   `~/.claude-grid`, not in the project folder.
8. Private or work code may pass through the hub; don't add features that send terminal
   content anywhere else (analytics, third-party services, logs off-machine).
   Push notifications are the one exception, kept narrow: only session name, machine and status
   line, end-to-end encrypted (RFC 8291), only to push services in `push.js` ALLOWED_HOSTS,
   hidden sessions without name. Never put terminal output in a push. 🔭 A hub "connected to a new place" push may also
   carry that place (host or address + SSH/web/port), never for hidden sessions.
   Voice (🎤) is the other opt-in exception: only the user's recording, only to api.openai.com,
   only when the user set a key (Settings → Voice, on the machine serving the page); audio/text/key are never stored or
   logged. 🔊 Optional **OpenAI voice** (a per-device choice, default off) sends only the text being read, to the same API.
   🔊 **Summaries** run the session's own `claude -p --model haiku` / `codex exec` on the session's machine (the
   provider that already gets that conversation), no tools, no hooks, nothing saved. Nothing else, nowhere else.
9. **Hub: keep sessions and the hub apart.** Sessions run as `claude`, the hub as `cgrid`; sessions
   only ever hold their own hook token; the app code and Claude Code rules stay root-owned.

## Hard-won lessons — don't reintroduce these bugs
- **A new server-side file must be added to `build.files` in package.json** (like `push.js`),
  or the Mac app crashes at start with "Cannot find module" — the browser/hub mode still works,
  so it's easy to miss.
- **No `prompt()`/`alert()` in the app**: Electron doesn't show them. Use inline editing
  (`startRename`, `startTagEdit`), `toast()`, and `ask()` (native confirm via preload).
- **Never `display:none` a terminal that may come back**: it loses its size and Claude
  redraws "shrunk". Focus mode uses `visibility:hidden` + absolute positioning; hidden
  terminals live in `#stash` (off-screen, fixed size) and `refit` skips them.
- `const`/`let` used before declaration crashes the whole UI script on one page type
  only (we shipped this once: the Mac page broke, the hub page didn't). Test **both**
  the local page (with token) and the hub page (with login) after UI changes.
- Status/attention must be rendered after the first `list` (`syncList` → `renderAttention`).
- Grid slots always follow the session order (numbers 1,2,3 read left→right).
- Saving state: atomic temp-file + rename; freeze saving during shutdown (killing
  `claude` fires hooks that would overwrite statuses). Statuses survive restarts
  (`restoreStatus`): working → "Interrupted — tell Claude to continue".
- Touch: a horizontal swipe must `preventDefault` or Safari/Chrome navigates "back".
- **Touch app shell** (app.js "phone & iPad app shell"): phones (`body.phone`: touch + screen < 600 px) are two
  screens: `#home` (session list; `body.at-home`) and the terminal with `#navbar` (‹ Sessions · name/status · ⋯).
  `#home` is an **overlay** that slides over the terminals, so they keep their size. The top bar, tabs, tag bar and
  frame headers are hidden on phones; their actions live in sheets (`sheet()`, `sheetInput()`, `sessionActions()`,
  `settingsSheet()`). On the iPad in Focus, `#home` is a sidebar sliding over (`body.side-over`, ☰; the scrim closes it on a tap outside), docked
  (`body.side`, ≥ 1000 px wide) only if chosen (`cg-side-dock`, 2.0.67: the user wanted a tap outside to close it). Apple Pencil taps
  are logged on the hub as `diag` `pen` (element class/tag, movement, ms, click or not, redrawn; never text). On phones, opening a session doesn't focus the terminal (no surprise keyboard) unless you were typing.
  Phone key bar: one row, `.tk-scroll` scrolls sideways and `.tk-pin` (🎤 ↩ ⌨︎↓) is always visible.
  Dialogs become bottom sheets on phones; inputs are 16 px on touch (smaller makes iOS zoom in).
- **Never let an old script/style survive an update**: `serveFile` sends `no-store` for .html/.js/.css and
  rewrites the pages' `src`/`href` to `/file.js?v=<version>`. With only `no-cache`, an iPhone home-screen app
  showed the new page with the old style.css (a broken mix). Add new scripts/styles to the pages as plain `"/x.js"`.
- **An open page reloads itself after an update**: the server sends `version` in `list`; if it differs from the
  version the page started with, `location.reload()`. iPhone/iPad home-screen apps resume the old page instead of
  reloading, so without this they keep showing the previous version.
- The key bar's height *adds* `env(safe-area-inset-bottom)` (iPhone home indicator); taking it out of
  `--foot-h` cut the keys in half.
- Phones claim the terminal size when a session is **opened** (`focusFrame` → `claimSize`), not only on typing:
  a session sized for the Mac's wide window otherwise wraps into a mess on the phone. Phone default font: 11 px.
- Tests that restart the server: kill only the listener (`lsof -ti tcp:PORT -sTCP:LISTEN`); plain `lsof -ti`
  also kills the test browser's connection and looks like a lost login.
- **💤 Snooze** lives on the machine that runs the session (`snoozeUntil` in its meta and sessions.json), so the Mac app
  alone has it and every device shows the same. The UI sends `{t:'snooze', ms}` (a duration: device clocks differ);
  the server's 5 s timer ends it with `{t:'snooze', until:0, due:true}` and sends the reminder push. While snoozed:
  the UI shows it as `s-snoozed` (`shownStatus`; no highlight, not in the attention bar or badge) and the server sends
  no push for its status changes. Typed text or Enter (`input` not starting with a control character; xterm's own
  replies all start with Esc) ends the snooze. At the reminder, "Done"/"Ready" sessions go back to green
  (`restored:true`, so there is one alert, the reminder). The hub also reminds for a Mac that is offline at that
  time (20 s later; `firstReminder` keeps it to one). Hidden sessions: reminder without the name. A Mac running an
  older version has no `snoozeUntil` in its meta: the UI says to update it instead of pretending.
- **☑ Todos** live where 💤 snooze lives: on the machine they belong to (`todos.json`). Attached to a session → that
  session's machine; no session → the machine whose page it was added on (on the hub page: the hub). The Mac app
  alone has them; a hub shows every machine's and, attaching a todo to a session on another machine, moves it there.
  The hub keeps a copy of each Mac's list plus the changes that Mac has not confirmed (`hub-todos.json`): what you
  see is copy + pending, so the phone can add and tick todos while the Mac sleeps. Every change is safe to apply
  twice (ids come from the sender; `del` names ids) because the hub sends unconfirmed ones again at each reconnect.
  A Mac with an older version never confirms: the hub just keeps those todos for it. Closing a session keeps its
  todos (`sessionId: null`, `from: {name, cwd, closed}`). **Next-prompt offer** (`.fprop`, `paintFrameTodos`): only
  in `done`/`seen`/`idle`; a click pastes the text (never Enter) and ticks the todo off; in `needs` it asks first,
  because typed text can answer Claude's question. The pill lies over the terminal and must never resize it.
  Todos of hidden sessions/machines are not shown (count only). Todo text is never put in a push or a log.
- **👆 Taps must land (2.0.68)**: iOS sends a tap's click to the element first touched; if it was rebuilt meanwhile, the tap
  does nothing. Lists/Settings rebuild on every `list` (every second or two with the hub view), so ~1 tap in 3 was lost on the
  iPad/iPhone. Every function that rebuilds tappable UI starts with `if (heldBack(fn)) return;` (waits while a finger/Pencil/mouse
  is down, runs right after the click): renderHome/Tabs/TagBar/All/TodoList/Prompts/Settings/Nav, renderAttention, paintTurbo.
  Add it to any new one. Don't repaint Settings for values that didn't change (every `list` carries `awake`). iPad targets are
  ≥ 40–44 px (style.css "Finger-sized targets"). Test: hold the touch 120 ms and check the touched element is still connected
  (Chromium still clicks a replaced button, iOS doesn't).
- **📶 Phones/iPads get only what they show (2.0.71)**: every window used to get every session's live output and, at each
  connect, a 500 KB screen per session (25 sessions ≈ 12 MB); on 5G the phone lagged and got stuck. Touch pages connect with
  `lazy=1` (`ws.watch` = empty set) and send `{t:'watch', ids}` (`syncWatch`, every 400 ms + on focus): the session on screen,
  the last two opened, every `needs` one (readMenu reads its question), Grid's visible ones on an iPad; nothing while in the
  background; `ids: null` (everything) in Voice mode. The server sends `output`/`snapshot` only where `wants(ws, id)`
  (`sendOutput`), and a newly watched id gets its recent screen at once (`setWatch` → `bufferOf`/`bufferHook`: local,
  a hub's Macs, a Mac's hub view). Windows that never send `watch` (Macs, desktop, hub links, old pages) get everything.
  `/ws` uses permessage-deflate (threshold 1 KB, level 3). Code that reads a session's screen off screen must make sure it's watched.
- **🔁 No list ping-pong (2.0.72)**: a Mac signed in to its hub view runs `sendList` on every hub `list`, and `sendList` sent its own
  list up the link, which made the hub send its list to every window again: a loop as fast as the network (~66/s through
  Cloudflare, 6000/s locally; todos the same), every window redrawing nonstop, typing lagged everywhere. Now a Mac sends the link
  its list/todos only when they changed (`ws.sentList`/`ws.sentTodos`), and the hub ignores a Mac's list/todos equal to the last
  one (`a.lastList`), so either side alone breaks it. Anything that answers a received message by sending must not echo unchanged data.
- **📦 ZIP and PDF attachments (2.0.71)**: files.js `fileKind` accepts them by their first bytes (`PK\x03\x04`/`PK\x05\x06`, `%PDF-`),
  95 MB like videos, sent as they are (`isDocFile`). A Mac older than 2.0.71 refuses them when the hub forwards one.
- **📱 Quick open on phones** sits at the top (`body.phone dialog#quick[open]`, list shrinks to `100dvh - --kb`): with the
  keyboard up, its 12vh gap + 460 px list didn't fit and iOS pushed the search box off the screen.
- **Frame header**: the buttons never shrink (`flex: none`); in narrow frames the folder gives way first, then the
  machine, then the status text. Before, the buttons were squeezed and ↻ ✕ fell off the edge.
- **Answer buttons (`#choices`, touch only)** are read off the screen (`readMenu`): a Claude Code menu ends with a line
  containing "Esc to cancel" just below the last text; options are `N. label` lines above it; the question is the first
  line at column 0–1 above them; a `← … →` row above that means several questions (tabs). Wrapped lines are joined
  (`isWrapped`) first. Keys (checked on real Claude Code 2.1): a **digit** answers single-choice questions and permission
  prompts at once, and ticks/unticks in several-choice ones; **→** goes to the next question / "Submit answers".
- **`/agent` behind Cloudflare's bypass rule**: the hub answers there *only* the Mac's WebSocket at exactly `/agent`
  (plain HTTP and `/agent/…` → 404), refuses raw paths with dot segments / encoded slashes (`oddPath`: `new URL()`
  would turn `/agent/../login` into `/login`), and locks an IP for 15 min after 20 wrong pairing codes (`agentFails`).
  Macs can add a Cloudflare service token (`cfId`/`cfSecret` in hub.json, sent as CF-Access-Client-Id/Secret);
  `/api/hub-config` never returns secrets, and empty fields keep the saved ones.
- A `<dialog>`'s `close` event arrives *after* the next `showModal()`: when one sheet opens another, ignore
  `close` while `dialog.open` (see `sheetInput`).
- xterm.js 6 has **no touch scrolling**: `addTouchScroll` scrolls the scrollback on a vertical
  swipe (with momentum; listeners in the **capture** phase and `touch-action: none` on `.fterm`, so neither
  xterm's own handlers nor Safari get the finger first); it only takes over once the finger moved up/down, so taps and
  sideways swipes keep working.
- **iPad + on-screen keyboard leaves ~370 pt** (real iPad: 788 → 366): while `kb-open`, the top bar, tags, tabs and
  frame headers hide (CSS, `body.touch:not(.phone).kb-open`) so the terminal keeps ~21 lines instead of 5, and a
  mouse-mode program (Claude Code) gets wheel-down input so it's back at its bottom line, where you type.
- **iPadOS floating shortcut bar (2.0.69)**: with a hardware keyboard or the Pencil there is no on-screen keyboard, only a
  small floating bar (undo · EN · ⌃⌄ · mic · ↩) that covered the key bar's middle and can't be moved. While a text field has
  the focus on an iPad (not phones) and the keyboard isn't open, `kb-bar` lifts the key bar by what visualViewport reports,
  at least 70 px (the bar may report nothing). The hub logs `diag` `kbraw` (sizes only) to check what a device reports.
- iPad Safari draws the on-screen keyboard **over** the page (no layout resize). `visualViewport`
  sets `--kb`; the key bar sits on it (⌨︎↓ always reachable) and `#grid` shrinks by it.
- The "Open the link printed by Claude Grid…" message stops reconnecting: only for the Mac's
  local page without a token (`isLocalPage && !isHub`), never on the hub.
- The hub's browser is a **persistent Chrome** (`cg-browser.service`, user `claude`, DISPLAY :99, profile
  `~/.config/cg-chrome`, DevTools on 127.0.0.1:9222). Playwright MCP attaches to it (`--cdp-endpoint`); before,
  Playwright started its own Chrome only while Claude used it, so 🖥 Browser was usually a black screen.
- **The server's screen is an XFCE desktop** (`cg-wm.service`: startxfce4 as `claude`, compositing off) with the
  persistent Chrome on it. The viewer (`browser.html`) opens with control on, types through a hidden input
  (`#kb`: text via `input` events, special keys/shortcuts via `keydown`, ⌘→Ctrl), and resizes the screen to the
  device with `POST /api/screen` → `xrandr --fb WxH` (≤ 1440×900, the Xvfb maximum; x11vnc `-xrandr newfbsize`).
  Test windows on the server: never `pkill -f` a pattern that also appears in your own ssh command line.
- **Programs that handle the mouse** (Claude Code 2.1: seen on a real iPad as *normal* buffer, mouse mode `any`,
  **0 lines of scrollback**) and full-screen ones (alternate buffer: less/vim) scroll themselves: touch scrolling
  then dispatches a synthetic `WheelEvent` per line on `.xterm-screen`, so xterm sends exactly what a trackpad would.
  Only plain output (no mouse mode, normal buffer) scrolls xterm's own scrollback.
- **📄 Text & links** (key bar, or long-press the terminal): the terminal text in a selectable `<pre>` (the device's
  own selection/Copy, plus Copy all) and its links as buttons, including OSC-8 addresses recorded per frame
  (`f.links`, via `registerOscHandler(8)`). In mouse mode taps go to the program, so text can't be selected in xterm.
- **iPhone/iPad diagnostics**: touch devices send `{t:'diag'}` (sizes, buffer/mouse mode, scroll positions; never
  terminal text) and the hub logs them: `journalctl -u claude-grid | grep diag`. Use real-device data before guessing.
- On touch screens, switching sessions never focuses the terminal (the iPad's on-screen keyboard popped up on every
  switch); a tap on the terminal does. If you were typing, the new session gets the focus.
- Touch scrolling uses `scrollToLine(viewportY + n)`, not `scrollLines(n)`: after a resize xterm 6's internal scroll
  position lags behind the buffer and relative scrolling did nothing or jumped the wrong way.
- noVNC is ESM with an `exports` map: resolve it via `require.resolve('@novnc/novnc')`.
- Terminal links printed by Claude are OSC-8: handled by xterm's `linkHandler`, not the
  web-links addon. Both must go through `openLink`.
- **🌐 `--mcp-config` takes several values**: it must come *before* `--settings` in the `claude()` wrapper and in
  `startPty`'s command, so the next option ends its list; after it, your prompt words would be read as config files.
- 🌐 **One Chrome launch (2.0.70)**: every session's claude runs browser-mcp.sh at start, so after an app restart they all
  found no Chrome and each launched it; Chrome turns every extra launch into one more blank tab (a user got 6). Only the
  holder of the `chrome.lock` directory (mkdir is atomic; older than 1 min = left by a crash) starts Chrome; the others wait.
- 🌐 Claude's Chrome needs `--disable-backgrounding-occluded-windows` (+ renderer/timer flags): covered by other windows,
  Chrome stops drawing and the live view freezes. Playwright needs Node ≥ 20: browser-mcp.sh picks one (nvm/Homebrew).
- Headless WebKit (Playwright) freezes on a plain-http hub page after login (old versions too); real iPads are fine.
  Test the hub page with Chromium (+ `hasTouch`/`isMobile` for the iPad).
- Electron single-instance lock: a stale copy can make a new launch hang in tests —
  kill old instances first.
- **☑ Todo tags**: one tag per todo, the same vocabulary/colors as sessions (`everyTag()` = session + todo tags,
  used by the tag bar, suggestions and ⌥-click "only this tag"). `todoTag(t)` = its own tag, else (todos from before
  tags) its session's. Hiding a tag hides its todos (`todoHidden`). Moving a todo never changes its tag. The Todos
  panel filters by tag (`cg-todo-filter`); opened from a session it picks that session's tag. A Mac older than 2.0.42
  drops the tag: the UI warns (`oldMacFor`) instead of losing it quietly.
- **⚡ Turbo** is Focus (`view` stays `'focus'`) plus `turbo = true` (saved as `cg-view = 'turbo'`): the strip, ⌘⇧J
  steps and the iPad sidebar list only `turboIds()` (orange first, then green, oldest first). `turboCheck()` runs from
  `renderAttention`: it moves on **only** when the session on screen *stops waiting while on screen* (`f.turboW` →
  `turboLeft`), 1 s later and not within 2.5 s of real input (`lastUserInput`); a session you opened yourself stays.
  "All clear" (`#turbo-clear`) is moved into `#grid` over the terminals (never `display:none` a terminal) and blurs
  the terminal so keys can't land in a hidden one. While All clear is up, a new waiting session does **not** jump in (the user wants to read the
  saying): `.tc-next` "Go to X" appears instead (2.0.54; name as text, hidden sessions only as the count). Phones: ⚡ on the home list; ‹ Sessions ends Turbo.
- **☰ Sessions list** (`renderHome`, the iPad sidebar's code) is also docked on the Mac/browser (`body.side`, not touch):
  on in Focus/Turbo (`cg-side`), off in Grid unless turned on there (`cg-side-grid`), dropped below 700 px. Groups: Needs
  you · Your turn · Working · 💤 Snoozed · Quiet; in ⚡ Turbo the queue (`turboStrip`, + ⏩ Auto switch) comes first. It
  replaces the tabs, so Turbo's Auto switch lives in the list too. `renderShell()` repaints it on every status change.
  `#turbo-look`: in Turbo, a session on screen that isn't waiting gets "⚡ Back to queue" (Turbo never leaves it by itself).
  The Mac app's traffic lights sit over the list (`body.native.side`). **⌕ Quick open** (`openQuick`, ⌘K / Ctrl+Shift+K):
  visible sessions + past conversations of folders whose *name* matches (`projects` → `conversations`, newest 3 folders);
  hidden sessions only as a count (rule 5). `type=text`, not `search`: Esc in a search field only clears it, and the next
  ⌘K then typed into the terminal.
- **Status shapes + four words (2.0.45)**: every status dot carries a mark (`style.css` "Status shapes": ! needs, ✓ your
  turn, spinning ring working/starting, empty ring quiet/seen/idle/shell, dashed offline) so it reads without color. The
  words are only **Needs you · Your turn · Working · Quiet** (`STATUS_LABEL`); `msgOf()` maps the old messages an older Mac
  still sends ("Ready", "Marked as done", "Finished — your turn"…). Use "session" in the UI, not frame/terminal.
- **Say what happens by itself**: `toast(msg, error, {label, run})` gives a note one button (Turbo's Auto move: "Moved on to
  X … Back to Y"; never a hidden session's name: those aren't in `turboIds()`). `#conn` shows only after 1.5 s offline and
  is calm (blue); `.err` is the red one (sign-in needed, missing token). `cg-updating` (set when a hub update starts)
  makes it say "installing an update"; `cg-updated-to` (sessionStorage, set before the version reload) gives "updated to X".
- **⚡ All clear** (`playAllClear`): `.go` replays a CSS animation (no JS timers), a saying from `SAYINGS` (built in, never
  the same twice in a row: `cg-saying`) and "N still working" (visible sessions only). Still under prefers-reduced-motion.
  `layout()` re-adds `#turbo-clear` to `#grid` only when renderRows emptied it: moving a node restarts its animations, so with
  a `list` every few seconds (the hub view) the saying never appeared and the Go to button flickered (fixed 2.0.66).
- **Line icons + Settings (2.0.46)**: icons are `<symbol id="i-…">` in index.html, drawn with `ic(name)` (stroke =
  currentColor, so every theme works); sheets still pass the old emoji and `EMOJI_IC` maps them. Any other text that
  may carry an emoji goes in with `el.innerHTML = icx(text)` (escapes first, then emoji → icon), never textContent: a
  color emoji left on screen (🙈 💤 💻 ⏱ …) is a bug (2.0.49). Keyboard signs (⌘ ⇧ ↩ ← →) are fine. **Settings** (`#settings`,
  `openSettings(section)`, `ST.<section>` builders) replaced the top bar's theme switch, 🎨, 🔔, ↺ Layout and the phone's
  settings sheet. It is redrawn from scratch on every change (`renderSettings`); put user/remote text in with textContent.
  Its state (`stDlg`, `stSection`) is declared near the top of app.js: status, hub and update changes repaint it early.
  Mac: ⌘, (app menu → Settings…; the updater's `auto` and `current` ride along in the `update` message, `auto-on`/`auto-off`
  set it). Browser: Ctrl+Shift+, .
- **👋 Welcome + tour (2.0.47)**: `#welcome` / `showWelcome()`, once per device when the first `list` is empty
  (`cg-welcomed`); tests that open a fresh page on an empty server must set `cg-welcomed` or the dialog catches clicks.
  `public/tour.mp4` (+ `tour.jpg` poster) is recorded from the real app with a demo `claude` stand-in and a neutral
  prompt: start the demo server with `env -u ZDOTDIR` and a HOME under /Users/<x> (paths show as ~), or the real
  username/hostname and dotfiles end up in the video. The demo HOME also needs its own `.zshrc` with a plain
  `PROMPT='%1~ %# '` (macOS's default prompt shows user@host). Voice-over (2.0.51): the user's own ElevenLabs voice clone,
  plain explanatory wording (the user asked: inform, don't sell), original music only (never a copyrighted song). `serveFile` answers byte ranges for .mp4 (Safari needs them).
  Pairing is still the code (no new unauthenticated endpoint on the hub): **Copy for the Mac** copies "address code" and
  the Mac's Hub dialog splits a pasted pair. ⌘K's `search` (files.js `searchConversations`, also a hub→Mac rpc method)
  reads only the start of the newest 400 conversation files.
- **☀ Awake + ↩ in New session (2.0.48)**: `{t:'awake', on}` → `setAwake` spawns `/usr/bin/caffeinate -d -w <server pid>`
  (fixed args, dies with the app); only on a Mac (`CAN_AWAKE`: darwin, not hub), only from its own windows (ignored on the
  hub link), off at every start; `list` carries `canAwake`/`awake`, changes go out as `awake`. A form's Enter presses its
  *first* submit button — in `#new-form` that's Cancel — so a keydown handler calls `requestSubmit(Start)` instead.
- **⌕ Find in a session (2.0.50)**: `@xterm/addon-search` (served as `/vendor/addon-search`), one per frame (`f.search`),
  bar `.ffind` floats over the terminal (bottom on phones, so it doesn't cover the match xterm scrolls to the top). Keys:
  ⌘F on Apple devices, **Ctrl+F elsewhere** (`isFindKey`; the terminal never gets that ^F); the Mac app's Edit menu has
  Find in Session… ⌘F (sends `find`). ⌘G is Grid, so next/previous is ↩/⇧↩ in the bar. It searches only what xterm
  holds (screen + scrollback), not the server's history.
- **⏻ All sessions (2.0.52)**: `#all-dialog` / `openAll()` (⌘⇧A, Ctrl+Shift+A, ☰ list header, Settings → About). Lists every
  frame (hidden ones as "Hidden session", no name/folder: rule 5) and, from this machine's server, `procs.js`: `ps` only (pid,
  parent, owner, memory, CPU, age, tty, command line), never terminal content. A session's numbers = its shell's process tree;
  "other Claude Code" = this user's `claude` processes outside every session tree (and not our own ancestors). `{t:'procs'}`
  / `{t:'procStop', pids}` are answered only for this machine's own windows (`!ws.isHubLink`) and never on the hub
  (`CAN_PROCS`); stop re-scans and only signals pids still in that list (TERM, KILL after 3 s). State (`apDlg`, `apSel`,
  `canProcs`) is declared near `stDlg`: `renderShell` repaints the dialog. Tests that spawn a stand-in "claude" must stop
  only that pid: the test server sees the real app's sessions as "other Claude Code".
- **⏹ Interrupts (2.0.55)**: Claude Code sends **no hook** when you stop it (Esc / Ctrl+C), so a session stayed blue
  "working" for hours. `noteInterruptKey` (input exactly `\x03` or `\x1b` while working/needs) opens a 4 s window in which
  `watchInterrupt` reads the output (ANSI stripped, last 400 chars, never stored or logged) for "Interrupted"; only then
  → `idle` "Stopped: you interrupted Claude". A plain Esc (closing a menu) changes nothing. dev/fake-claude.sh does
  the same on Ctrl+C (prints Interrupted, no hook).
- **Idle compaction (2.0.56)**: Claude Code compacts a finished session left alone for a while ("Compacted while idle")
  and sends **SessionStart with `source: 'compact'`**: same conversation, so `handleHook` keeps the status. Before, every
  green session turned Quiet overnight. dev/fake-claude.sh: type `/compact`.
- **Codex sessions (2.0.56)**: `mode: 'codex'` (next to 'claude'/'shell'; `isAgent`). Started via a zsh `codex()` wrapper
  (like `claude()`) or the full command: `codexArgs()` passes Claude Grid's hooks with `-c hooks.<Event>=[…]` (never
  touches `~/.codex/config.toml`) calling `~/.claude-grid/codex-hook.sh <Event>` (curl to /hook, prints nothing, always
  exit 0). Codex's hook payloads match Claude's (session_id, cwd, same event names, no Notification). Codex wants hooks
  **trusted once** ("Hooks need review", remembered by the hook's text): **don't change the hook command/timeout
  lightly**, every change makes users approve again. Never `--dangerously-bypass-hook-trust` (it also runs a repo's own
  hooks). SessionEnd timeout ≤ 3 s. `watchCodex` reads only Codex sessions' screens for what has no hook: its main
  screen at start (→ quiet) and menu footers "Press enter to confirm/continue" (→ needs). Interrupt: "Conversation
  interrupted". Resume: `codex resume <id>`. Which machines have Codex: `detectCodex` (`<shell> -lic 'command -v codex'`)
  → `kinds` in `list` (a Mac sends its own `kinds` on the hub link). files.js lists Codex conversations (`~/.codex/sessions`
  or `$CODEX_HOME`, `kind:'codex'`, exec runs skipped). readMenu also reads Codex menus (› cursor, "?" question or top
  line as title). Hub: Codex installed by root (npm -g), `/etc/codex/requirements.toml` (only read-only/workspace-write,
  only untrusted/on-request, `allow_managed_hooks_only`, the hooks → `/usr/local/lib/claude-grid/codex-hook.sh`) and
  `/etc/codex/config.toml` (workspace-write, on-request, no update check, Playwright MCP on :9222); on the hub
  `codexArgs` adds no hooks (they come from the policy). Tests: `CLAUDE_GRID_CODEX_CMD`, and a scratch `CODEX_HOME`
  with a link to auth.json so trust answers don't land in the user's real Codex settings.
- **🎤🔊 Voice (2.0.57)**: the key lives on the server of the page (`/api/voice-key`: GET → set/last4, POST checks it with
  OpenAI's /v1/models first, DELETE; login/token + same origin). `/api/voice` (speech → text) and `/api/speak` (OpenAI
  voice) run there too. **What a session would say** comes from the session's machine: `/api/speech?id=` → `speechFor()`
  → files.js `reply` (as the session user: the last assistant text of the newest turn from the conversation file, found
  by the session's id, never by a path from outside; markdown/code stripped) and, over 60 words, `summarize`
  (`toolPath` = full paths of claude/codex found with the login shell in `detectCodex`; Codex: `--ephemeral -s read-only`,
  no `-m`: a ChatGPT sign-in refuses other models). A hub asks a Mac with rpc `speech` (Macs older than 2.0.57: 404).
  Summaries are cached in memory by text hash. Questions/permissions are read off the screen (`readMenu`, now with
  `detail` = the command/file lines above the question). The UI speaks with `speechSynthesis` one sentence at a time
  (browsers cut long utterances), `unlockAudio()` on the click (iOS plays sound only after a tap, and the summary
  arrives later). Mac app: `NSMicrophoneUsageDescription` + a permission handler that allows only audio, only for our own
  pages; Edit menu **Talk** (⌥Space) / **Read Aloud** (⌥⇧Space). Tests: `CLAUDE_GRID_SUMMARY_CMD` = a stand-in summarizer.
- **🎧 Voice mode (2.0.58)**: `voiceMode` (declared early; `vmCheck()` runs from `renderAttention`) is Turbo + a loop
  (`vmRun`): queue = `turboIds()` minus sessions skipped at their current `since` (so a skipped one comes back when its
  status changes, and an empty queue goes idle instead of reading the same ones again); read (`sessionSpeech`) → listen
  (`startVoice` with `done`, silence 1.5 s; a recording where **nobody** spoke is never sent to OpenAI) → `vmHandle`:
  command (`VM_CMDS`, en + he), menu answer (`vmOption`: digits/words/yes/no; `isAlways` labels → "tap only"; sends just
  the digit, like a tap), or a prompt (read back, a 2.2 s listening window: quiet → send text then `\r`; cancel/again →
  say it again; anything else replaces it). Idle: `vmIdle()` waits for `vmCheck` ('wake' → chime), Talk or Stop. Hidden
  sessions never enter the queue; only "A hidden session needs you". Wake Lock while on. `#vbar`: a bar on desktop, the
  whole screen on phones. Tests: `CLAUDE_GRID_TEST_STT=<file>` makes `/api/voice` return the file's next line (no
  OpenAI), stub `speechSynthesis.speak` in the page, and Chromium's `--use-fake-device-for-media-stream`.
  dev/fake-claude.sh `...menu...` draws a real-looking permission menu (a digit answers it).
- **🔑 One voice key (2.0.59)**: with a hub, the OpenAI key lives **only on the hub**. The hub tells each Mac
  `{t:'hubVoice', on, last4}` (at connect and after every change; never the key). A Mac without its own key uses it
  over its link: `{t:'voiceReq', rid, op:'stt'|'tts'|'key'}` → hub `handleVoiceReq` → `{t:'voiceRes', rid}` (`viaHub()`,
  `hubVoiceReq()`; only while connected). Settings on a connected Mac saves/removes the key **on the hub**; a Mac's own
  key from 2.0.57 is offered "Move to the hub" / "Use the hub's key". Never send the key to a Mac. **Hebrew is gender-
  neutral** (the user asked): no masculine/feminine "you" in `VP.he`/labels; commands accept every form (עצור/עצרי/לעצור).
- **💸 Spending limit (2.0.60)**: OpenAI answers a used-up budget with 429 `insufficient_quota` (`isQuota`; plain rate
  limits are not it). Then `voiceLimit(true)` saves `limitAt` in voice.json, `list` carries `voiceLimit` (a Mac using the
  hub's key gets it in `hubVoice`), and the UI shows `limitNotice()` (toast + "Open OpenAI limits"; Voice mode says it
  and stops) and a Settings row until a call works again or **Try again** (`POST /api/voice-key?retry=1`, hub op `retry`).
  We never know the amount spent (a normal key can't read it). Test: a line `!quota` in the `CLAUDE_GRID_TEST_STT` file.
- **🪟 A window keeps its own conversation (2.0.61)**: every process in a session's terminal inherits `CLAUDE_GRID_ID`, so a
  *second* claude in there (started by a tool or script, an agent-team member…) also reported to that window, and
  `handleHook` took its `session_id` (+ cwd): at the next restart (each app update restarts all sessions) the window
  resumed a different conversation (a user saw "shapy bot" turn into another "sports db" conversation in Grid). Hooks now
  send `&pid=$PPID` (= the claude that ran the hook; checked on Claude Code 2.1) and `ownHook()` counts a hook only if that
  claude's parents reach the session's terminal (`s.pty.pid`) without passing another claude/codex/node (`ps`, cached per
  pid). No pid / ps fails / process gone → counts, as before. `claude --resume <id>` finds a conversation from any folder,
  and an unknown id is an error (never another conversation), so a wrong id was the only way in.
- **Cloudflare sign-in in the Mac app (2.0.62)**: the hub *redirects* the window to `*.cloudflareaccess.com` (no
  `will-navigate` for that), but the sign-in's own steps (Send login code, an identity provider) do fire it, and were sent
  to Chrome: Chrome got signed in, the app never. `will-navigate` now lets https steps stay in the window while the page
  on screen isn't ours (`ours()`, compared by origin) in the hub view; links from our own pages still open in the browser.
  The preload bridge answers only our own pages (`onPage`/`fromOurs`): add new page → app messages with `onPage`.
- **🪟 Every machine in one window (2.0.63)**: no more "This Mac / All Machines" view. The Mac's own server opens a
  *second* WebSocket to the hub's `/ws` as a signed-in browser would (cookie `cg_hub` + same Origin; + CF service token
  headers), and merges the hub's list into its own (`hubViewList`, remote ids `h~<hub id>`; the hub's own `local` →
  machineKey `hub`; this Mac's own sessions are filtered out by `myHubKey` from `{t:'hubHello'}`). Ops on `h~` ids are
  forwarded (`hubViewRoute`), `create` with `machine` ≠ local too; folders/conversations/speech/upload are proxied with
  `hubViewHttp`. The cookie comes from the app's sign-in window (`hubSignIn`: no preload, https only, closes when it
  reaches the hub's `/`) via `grid.setHubView(cookie)`, kept **in memory only** (Electron's cookie store keeps it). Why a
  login and not the pairing token: a merely paired Mac (someone else's) must never see the other machines. Remote
  sessions show `offline` while the hub can't be reached; local ones never depend on it. ☑ Todos (2.0.64): the hub's
  `todos` list (minus this Mac's own) is merged in with `h~` ids; changes go to the hub (`hubViewTodo`), which keeps them
  for a sleeping Mac; attaching across machines moves the todo (add there + delete here). Tests: `CLAUDE_GRID_TEST_HUB_COOKIE` (POST /login to a test hub for a cookie).
- **✎ Saved prompts (2.0.65)**: `prompts.json` on the machine, or on the **hub** while this Mac is signed in to it
  (`hubView.prompts`: `prompt` ops are forwarded over the hub view socket, `prompts` comes back; the Mac's own list is sent up
  once at the first sign-in and then emptied). Ops: add/set/del/used (`uses` sorts the list). A pick is a paste (`pasteText`);
  Send adds `\r` 120 ms later; in `needs` it asks first. Text is never logged or pushed. ⌘⇧P / Ctrl+Shift+P, ⌘K finds them.
- **🔊 Speaking style (2.0.65)**: `/api/speak` takes `voice` (only names in `TTS_VOICES`) and `style` (`jarvis` | `plain` →
  fixed `TTS_STYLE` instructions); a newer voice that gets a 400 is retried as `fable`. Per device: `cg-voice-style`,
  `cg-voice-name`. The summary prompt (files.js `SUMMARY_PROMPT`) asks for a spoken briefing, never a list, no gendered address.
- **⌨ Shortcuts** live in one table (`SHORTCUTS` in app.js: label, Mac keys, browser keys, footer?) used by the footer and
  Settings → Shortcuts (⌘/, Ctrl+Shift+/). A new shortcut goes in the menu/handler **and** that table.
- **🖥 Server desktop in the Mac app + copy/paste (2.0.78)**: a Mac signed in to its hub view gets `browser: true` in its list
  when the hub has a desktop (`hubDesktop()`); its `/browser/ws` (token + local origin) is piped to the hub's `/browser/ws` with
  the hub-view cookie (`bridgeHubDesktop`), and `/api/screen` + `/api/browser-open` are forwarded with `hubViewHttp` (the hub
  still checks login, origin and loopback-only links). browser.html adds `?token=` from `cg-token` (empty on the hub page).
  In the viewer, ⌘+key → Ctrl+key (caught in the capture phase before noVNC, which would send Super); ⌘V lets the
  browser's own paste event through (Electron Edit → Paste) and sends *this device's* text: the VNC clipboard is Latin-1
  only, so other text (Hebrew) is **typed** as keysyms instead; copies on the server come back via rfb `clipboard`.
  Terminals: `macOptionClickForcesSelection` (Claude Code is in mouse mode: ⌥-drag is the only mouse selection) and a 📄
  header button opening `textSheet` on desktop too. Tests: a fake RFB server (log KeyEvent/ClientCutText) on
  `CLAUDE_GRID_VNC_PORT` behind a test hub with `CLAUDE_GRID_BROWSER=1`.
- **⚡ Turbo moves on after an answer (2.0.79)**: answering a permission menu sends **no hook** until the allowed tool has
  *finished* (PostToolUse), so a long command (npm install, a build) kept the session orange and Turbo stayed on it.
  `send()` notes a digit (only while a menu is on screen) or Enter in a `needs` session (`noteAnswer`: `answerAt`,
  `answerSince` = its `since`); `turboWaiting()` = waiting and not `answered()` (that answer, 0.7 s ago, menu gone from the
  screen). Turbo's queue, `turboW` and `#turbo-look` use it; the attention bar/badge still use `isWaiting` (the server's
  status). A new status has a new `since`, so the session comes back when it waits again. Also: Turbo decides nothing until
  the first list is fully in (`listDone`, set after `order`): frames are created one by one and the first one's
  `renderAttention` saw an empty queue → All clear at every start, and All clear then kept new sessions out.
  dev/fake-claude.sh: `menu-long` (30 s tool after the answer; the menu is erased like Claude Code does).
- **📶 Server sessions going grey (2.0.80)**: the hub view socket turned every server session `offline` the moment it closed
  (VPN switch, Wi-Fi, sleep, Cloudflare recycling connections), even for a 1 s reconnect, and backed off to 60 s; neither
  link pinged, so one that died silently stayed "on" for minutes. Now both the hub view and the Mac's `/agent` link ping
  every 20 s (no pong by the next ping → `terminate`), the hub view reconnects at once (`hubViewRetry`: 0.5 s, doubling
  to 30 s) and keeps the state `on` for a 20 s grace (`HV_GRACE`) before showing offline. While in grace `hubView.ws` is
  null, so forwarded actions still say "Can't reach the hub right now".
- **📋 ⌘C copies a session's selection wherever the focus is (2.0.81)**: xterm copies only from a `copy` event on its own
  hidden textarea, so after ⌥-drag and a click elsewhere (sessions list, a header button) ⌘C / Edit → Copy copied nothing
  while the selection was still shown. A capture-phase `copy` listener on `document` puts the focused/current (else any)
  frame's `getSelection()` on the clipboard, except in text fields or when page text is selected (sheets, dialogs).
- **📋 OSC 52 + 📎 any file to a server session (2.0.82)**: Claude Code 2.1 selects text itself in mouse mode and copies it
  with OSC 52 ("copied N chars to clipboard"); xterm.js ignores OSC 52, so nothing reached the clipboard (seen in a user's
  screen recording). `registerOscHandler(52)` writes it with `navigator.clipboard.writeText`: write only (`?` read
  requests refused), ≤ ~1 MB, only while the window has focus. Files: in the Mac app a drop always typed the *Mac's* path,
  useless for a server session (`machineKey` ≠ 'local') → those now go through `attachFiles` (upload, forwarded to the hub).
  files.js `saveUpload` accepts any file (known kinds by first bytes; others keep their own `[A-Za-z0-9]{1,10}` extension,
  else `.bin`; images 20 MB, everything else 95 MB; mode 600, never run or served). 📎 `.fattach` header button.
  The hub must run ≥ 2.0.82 to accept other file types (it saves the upload).
- **🏷 Tags of server sessions in the Mac app (2.0.83)**: `hubViewRoute` forwards only `VIEW_OPS` for `h~` ids, and
  `setTag` (sent with one `id`) wasn't in it: the change was dropped, the window showed the new tag until the next `list`
  brought the old one back. A new op a window may do to a server session must be added to `VIEW_OPS`.
- **⚡ Turbo moves on after a message too (2.0.84)**: a session you opened yourself (not waiting) kept Turbo there after you
  sent it a prompt ("Back to queue"), which the user read as Turbo being broken. `noteAnswer` notes Enter in the current
  session (`sentAt`); `turboCheck` notes when each frame turns `working` by the *local* clock (`workAt`: a server's `since`
  is another machine's clock) and counts it as answered (`turboLeft`) when that started within 15 s of the Enter.
  `sentAt` is cleared once you leave the session, so coming back to it later never moves you away. A **mouse click** on
  a menu option (SGR `\x1b[<0;x;yM/m`, Claude Code 2.1 takes clicks) is an answer like a digit.
- **🆔 Session id in the header (2.0.85)**: `.fsid` after `.fcwd` shows the first 8 characters of `meta.claudeSessionId`
  (hidden while there is none), click = copy the full id (`navigator.clipboard`), gives way before the folder, hidden on the
  iPad like the folder. It is the conversation id (`claude --resume`), not a claude.ai bridge id.
- **📁 Server files (2.0.86)**: `#files-dialog` (`openFiles(dir)`, header `.ffiles` / phone ⋯, only where `filesOn(f)`: the hub page's
  own sessions, the Mac app's `h~` ones with machineKey `hub`; a Mac's own files are in Finder). `GET /api/files?path=` → files.js
  `files` (as the session user; `inHome` = realpath inside its home, so links can't lead out). Download = two steps so the
  browser saves it itself: same-origin `POST /api/file-ticket` → files.js `fileinfo` → one-time ticket (60 s, used once), then
  `GET /api/download?t=` streams files.js `cat` (`sessionFileStream`: the file, or a folder as `tar -czf`) with
  Content-Disposition. A Mac's window asks with `machine=hub`: list/ticket via `hubViewHttp`, the bytes via `hubViewStream`.
  The hub must run ≥ 2.0.86.
- **🧠 Out of memory on the hub (2.0.87)**: the hub had no swap and systemd's default `OOMPolicy=stop`, so when a session's own
  Chromes (Playwright, ~120 processes, 16 GB) filled the 24 GB, the kernel killed one Chrome and systemd then stopped the whole
  `claude-grid.service`: every session restarted (twice in one day). Now the unit has `OOMPolicy=continue` + `MemoryHigh=80%` /
  `MemoryMax=88%` (only the biggest process in it dies) and server-setup.sh adds an 8 GB `/swapfile` (swappiness 10).
- **⬆ Updates**: the Mac app is **not** Apple-signed. CI ad-hoc signs the *whole* bundle (`codesign --force --deep
  --sign -`): a half-signed app is "damaged" on Apple Silicon with no "Open Anyway". The universal merge needs
  `x64ArchFiles` for node-pty's per-arch prebuilds (identical Mach-O files in both halves). The updater downloads with
  node https (no quarantine flag → updates open without "Open Anyway"), checks size + .sha256 + the unpacked app's
  version, and swaps the app only after quitting (`will-quit` → detached swap.sh; restores the old app on failure).
  The hub can't change its own code: `/api/update` (login + same-origin) only writes `update-request`; the root
  helper fetches the newest release of the repo named in the root-owned package.json. Keep it that way.

## Testing (do this before every delivery)
No real Claude account is needed:
```bash
npm install                      # needs build tools for node-pty on Linux
CLAUDE_GRID_CMD=$PWD/dev/fake-claude.sh HOME=/tmp/cg-home node server.js   # local mode
# hub mode (second terminal):
HOME=/tmp/hub CLAUDE_GRID_HUB=1 CLAUDE_GRID_NEW_PASSWORD='long-enough-pw' node server.js set-password
HOME=/tmp/hub CLAUDE_GRID_HUB=1 node server.js pair "Test Mac"            # prints a cgm_… code
HOME=/tmp/hub CLAUDE_GRID_HUB=1 CLAUDE_GRID_PORT=7700 CLAUDE_GRID_CMD=$PWD/dev/fake-claude.sh node server.js
```
- Drive the UI with Playwright (Chromium). Use a separate `HOME` per instance.
- Mac app: `xvfb-run -a node_modules/.bin/electron . --no-sandbox --remote-debugging-port=9333`
  and connect Playwright over CDP.
- iPad: Playwright context with `has_touch=True, is_mobile=True`, viewport 1194×834; swipe
  with CDP `Input.dispatchTouchEvent`.
- Live browser: `Xvfb :99` + `openbox` + `x11vnc -display :99 -localhost`, then run the hub
  with `CLAUDE_GRID_BROWSER=1 DISPLAY=:99`.
- Minimum checks: frames load on local + hub pages with **no page errors**; a task turns
  green, `perm` turns orange; reload keeps layout/tags/hidden state; hub security
  (no login → 303/401/403, bad pairing code → 401, `/hook` via proxy header → 403).
- Look at screenshots, don't only assert text.

## Shipping an update
1. Bump `version` in `package.json` (shown in *About Claude Grid* and by `install-app.sh`).
2. Update `README.md` (user-facing) — and `SERVER-SETUP.md` if the server changes.
2b. Tag the commit `vX.Y.Z` (same as package.json; the workflow refuses a mismatch) and push main + the tag
   (the user asked the agent to do this). GitHub Actions builds and publishes the Release (`gh run watch`, then check
   its assets); Macs then update themselves and hubs show "Update server".
   The release notes are the commit message (without Co-Authored-By lines): write it for the user.
   If GitHub has no macOS arm64 runner free (Dec 2026: jobs cancelled after ~15 min, annotation "capacity constraints",
   0 steps run; public repo, so not billing), build on the Mac instead: a clean worktree of the tag, then the same
   commands as release.yml (npm install → electron-builder --mac dir --universal → codesign ad-hoc → ditto zip + .sha256 →
   hdiutil dmg) and `gh release create vX.Y.Z out/*` with the commit message as notes.
2c. **Batch releases, and keep hub-only ones off the Macs (2.0.78; the user asked after four releases in two days,
   each making every Mac download ~230 MB and restart its sessions).** Ship when a piece of work is finished, not per step.
   A release that changes only the server (server-setup.sh, server-*.sh, egress.js, hub-only code paths) is **server-only**:
   its notes end with the line `<!-- server-only -->`, it has no Mac build (cancel CI, `gh release create vX.Y.Z --notes-file …`
   with no files), and Macs on ≥ 2.0.78 skip it (`updates.latest({ forMac: true })`; the hub still takes it). Anything a Mac
   runs (server.js in Mac mode, public/, electron/, files.js…) changed → a normal release with the Mac build.
3. On the Mac, the user updates from their clone of this repo: `./update.sh` (git pull → install-app.sh,
   or double-click `Update Claude Grid.command`). install-app.sh asks the app to quit and waits for the
   Quit/Cancel answer (60 s; 180 s via update.sh); it refuses to install while the old app still runs.
   Run from a terminal *inside* Claude Grid, update.sh re-runs itself detached (`setsid`), or quitting the
   app would kill it halfway; log in `~/Library/Logs/claude-grid-update.log`.
4. Server update: upload the new code → `bash server-setup.sh` (keeps password,
   sessions, pairings; `RESET_PASSWORD=1` to change the password).
5. Commit with a clear message and push (the user's standing OK). The repository is public (MIT): never commit secrets, server addresses or personal data.

## Do / Don't
**Do**
- Keep it dependency-light, plain JS, readable, with short comments explaining *why*.
- Preserve the user's data: sessions, layout, tags, hidden state, theme, pairings.
- Keep keyboard shortcuts working in both forms (⌘ in the Mac app menu, Ctrl+Shift in
  the browser) and touch equivalents on iPad.
- Make every new color a theme variable (works in all 14 themes, light and dark).
- When a feature needs a decision that's expensive to undo, ask the user first.

**Don't**
- Don't modify the user's `~/.claude`, shell dotfiles, or global git/npm config.
- Don't add a build step, a frontend framework, or a database.
- Don't weaken any rule in "Security rules", even "temporarily" for testing.
- Don't type into the user's Terminal via computer use (it's blocked by design);
  give them a command or a `.command` script instead.
- Don't publish anything (GitHub, hosting) without the user's say-so. The repo is public: keep secrets, server addresses and personal details out of it.
