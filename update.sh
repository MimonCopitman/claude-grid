#!/bin/bash
# Updates Claude Grid on this Mac: gets the newest version from git, then builds and installs the app.
#   ./update.sh          update if there is a newer version
#   ./update.sh --force  rebuild and reinstall even if it's already up to date
# Safe to run from a terminal inside Claude Grid itself: it then carries on in the background
# (quitting the app would otherwise stop it halfway) and tells you when it's done.
cd "$(dirname "$0")" || exit 1
LOG="$HOME/Library/Logs/claude-grid-update.log"
notify() { osascript -e "display notification \"$1\" with title \"Claude Grid\"" >/dev/null 2>&1 || true; }

if [ -n "$CLAUDE_GRID_ID" ] && [ -z "$CG_UPDATE_DETACHED" ]; then
  mkdir -p "$(dirname "$LOG")"
  echo "You're inside Claude Grid, so the update runs in the background:"
  echo "  • it builds first (a minute or two), then asks Claude Grid to quit."
  echo "  • if Claude Grid asks \"sessions are still working — Quit?\", click Quit."
  echo "  • it reopens by itself; your sessions come back."
  echo "Progress: tail -f \"$LOG\""
  # a new session (setsid): it survives the app closing this terminal
  CG_UPDATE_DETACHED=1 nohup python3 -c 'import os,sys; os.setsid(); os.execvp("bash", ["bash"] + sys.argv[1:])' \
    "$0" "$@" >"$LOG" 2>&1 </dev/null &
  disown
  exit 0
fi

fail() { echo "✗ $1"; notify "Update failed: $1"; exit 1; }

INSTALLED=$(defaults read "/Applications/Claude Grid.app/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo none)
echo "→ Getting the newest version…"
git pull --ff-only || fail "git pull didn't work (local changes or no connection?). Nothing was changed."
NEW=$(node -p "require('./package.json').version") || fail "Node.js is needed"

if [ "$NEW" = "$INSTALLED" ] && [ "$1" != "--force" ]; then
  echo "✓ Claude Grid $INSTALLED is already the newest version."
  [ -n "$CG_UPDATE_DETACHED" ] && notify "Already up to date ($INSTALLED)"
  exit 0
fi

echo "→ Updating Claude Grid $INSTALLED → $NEW"
CG_QUIT_WAIT=180 ./install-app.sh || fail "the install stopped (see $LOG)"
notify "Updated to $NEW"
