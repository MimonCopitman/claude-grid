# CLAUDE.md — rules for agents working on Claude Grid

Read this whole file before changing anything. It explains how the app works,
how to test it, how to ship it, and the things that must not be broken.

## What this is

Claude Grid lets the owner (Mimon) run many Claude Code sessions in parallel and
see which ones need him. Every "frame" is a **real terminal** (login shell →
`claude`). Frames turn **orange** (needs you: permission/question), **green**
(your turn: Claude finished), **blue** (working). It runs in three ways, all
from the same code:

| Mode | Started by | Who uses it |
|---|---|---|
| **Mac app** (Electron) | `install-app.sh` → `/Applications/Claude Grid.app` | Mimon's Macs (main use) |
| **Browser/local** | `start.sh` → `node server.js` on 127.0.0.1:7681 | fallback / development |
| **Hub** | `server-setup.sh` on an Ubuntu VPS (`CLAUDE_GRID_HUB=1`) | iPad + all machines in one place; also runs its own sessions with a live browser |

The owner is not a full-time developer of this app: he reports issues in plain
words (often in Hebrew) and installs updates himself. Keep the UI simple, labels
in plain English, and explain changes to him in plain language.

## Architecture (≈3k lines, no framework, no build step)

```
server.js            Node server: PTYs (node-pty), WebSocket protocol, Claude Code hooks,
                     state files, hub (machines + login), Mac→hub link, VNC bridge
public/index.html    UI shell (dialogs, bars)
public/app.js        All UI logic (one IIFE): frames (xterm.js), grid split-panes, focus mode,
                     tags, hiding, themes, touch, hub dialogs
public/style.css     All styles; colors come from CSS variables (see themes)
public/themes.js     Theme palettes; sets CSS variables on <html>; loaded before CSS paints
public/login.html    Hub login page          public/browser.html  live server browser (noVNC)
electron/main.js     Mac app shell: runs server.js in-process, window, menus, dock badge,
                     "This Mac" / "All Machines (Hub)" view
electron/preload.js  The only bridge page→app (window.claudeGridNative). Keep it tiny.
install-app.sh       Builds the .app on the Mac (npm install + electron-builder --dir) → /Applications
server-setup.sh      VPS installer (idempotent; re-run = update). systemd units, Caddy, ufw
SERVER-SETUP.md      Owner's guide for the server (Hebrew)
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
- server → UI: `list` (all frames' meta; on a hub also `hub`, `machine`, `browser`),
  `output`, `snapshot` (recent screen on connect), `status`, `size`, `closed`,
  `error`, `hubState` (Mac's link to its hub).
- UI → server: `input`, `resize`, `create`, `close`, `restart`, `rename`, `setTag`,
  `ack` (mark done; `all:true`), `setOrder`, plus `rpc` (hub → Mac: dirs/conversations).
- A **Mac connects OUT to the hub** at `/agent` (Bearer pairing token) and is treated by
  its own server exactly like a UI client (`attachClient(ws)` with `ws.isHubLink`).
  The hub prefixes remote ids as `<machineKey>~<localId>` and routes messages back
  (`hubRoute`). Never require inbound connections to a Mac (company VPN).
- "Whoever types owns the size": a client sends `resize` on input/focus if the
  server-side size differs (`claimSize`). Keep it that way (Mac + iPad on one session).

### Where state lives
- `~/.claude-grid/` (server side, per machine): `sessions.json` (+`.bak`, **atomic writes**),
  `token`, `url`, `pid`, `hooks-settings.json`, `zsh/`, `hub.json` (Mac: hub address +
  pairing token), hub only: `hub-auth.json` (scrypt hash), `hub-logins.json` (hashed
  cookies), `hub-machines.json` (hashed pairing tokens), `hub-order.json`.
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
4. VNC (x11vnc) listens on localhost only; the browser view goes through `/browser/ws`
   behind the login. The viewer opens **view-only** by default.
5. Hidden terminals (screen-sharing privacy): their names/messages must not appear on
   screen — not in the top bar, tabs, or notifications ("A hidden session needs you").
6. Links: only `http(s)` are opened, in the default browser (`openLink`). Never open
   `file://` or app URLs; dropped files must never navigate the window.
7. No secrets in the repo (`.gitignore` covers zips, node_modules, .env). Tokens live in
   `~/.claude-grid`, not in the project folder.
8. Work (`olah`) code may pass through the hub; don't add features that send terminal
   content anywhere else (analytics, third-party services, logs off-machine).

## Hard-won lessons — don't reintroduce these bugs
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
- noVNC is ESM with an `exports` map: resolve it via `require.resolve('@novnc/novnc')`.
- Terminal links printed by Claude are OSC-8: handled by xterm's `linkHandler`, not the
  web-links addon. Both must go through `openLink`.
- Electron single-instance lock: a stale copy can make a new launch hang in tests —
  kill old instances first.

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

## Shipping an update to the owner
1. Bump `version` in `package.json` (shown in *About Claude Grid* and by `install-app.sh`).
2. Update `README.md` (user-facing) — and `SERVER-SETUP.md` (Hebrew) if the server changes.
3. The owner's working copy is `~/dev/claude-grid` on his Mac (it is this git repo).
   He installs with: quit the app (⌘Q) → `cd ~/dev/claude-grid && ./install-app.sh`.
   The script refuses to install while the old app is still running (on purpose).
4. Server update: upload the new code → `bash server-setup.sh` (keeps password,
   sessions, pairings; `RESET_PASSWORD=1` to change the password).
5. Commit with a clear message; the owner pushes to `github.com/MimonCopitman/claude-grid` (private).

## Do / Don't
**Do**
- Keep it dependency-light, plain JS, readable, with short comments explaining *why*.
- Preserve the owner's data: sessions, layout, tags, hidden state, theme, pairings.
- Keep keyboard shortcuts working in both forms (⌘ in the Mac app menu, Ctrl+Shift in
  the browser) and touch equivalents on iPad.
- Make every new color a theme variable (works in all 14 themes, light and dark).
- When a feature needs a decision that's expensive to undo, ask the owner first.

**Don't**
- Don't modify the user's `~/.claude`, shell dotfiles, or global git/npm config.
- Don't add a build step, a frontend framework, or a database.
- Don't weaken any rule in "Security rules", even "temporarily" for testing.
- Don't type into the owner's Terminal via computer use (it's blocked by design);
  give him a command or a `.command` script instead.
- Don't publish anything (GitHub, hosting) without the owner's say-so; the repo is private.
