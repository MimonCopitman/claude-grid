#!/bin/bash
# Builds "Claude Grid.app" on this Mac and puts it in /Applications.
set -e
cd "$(dirname "$0")"

command -v node >/dev/null || { echo "Node.js is needed: https://nodejs.org or 'brew install node'"; exit 1; }

echo "→ Installing dependencies…"
npm install --no-audit --no-fund

echo "→ Building Claude Grid.app…"
chmod +x node_modules/node-pty/prebuilds/*/spawn-helper 2>/dev/null || true
npx electron-builder --mac --dir

APP="$(ls -d dist/mac*/Claude\ Grid.app | head -1)"
[ -d "$APP" ] || { echo "Build failed: app not found in dist/"; exit 1; }

# The old version must be fully closed, or macOS keeps running the old code.
if pgrep -f "Claude Grid.app/Contents/MacOS" >/dev/null; then
  echo "→ Closing the running Claude Grid (your sessions are saved and will resume)…"
  echo "  (if it asks \"sessions are still working — Quit?\", click Quit)"
  # quit is asked in the background: with sessions working the app shows a Quit/Cancel question,
  # and waiting for the answer must not stop this script
  osascript -e 'tell application "Claude Grid" to quit' >/dev/null 2>&1 &
  WAIT=${CG_QUIT_WAIT:-60}  # seconds to wait for an answer (update.sh: 180)
  for i in $(seq 1 $((WAIT * 2))); do pgrep -f "Claude Grid.app/Contents/MacOS" >/dev/null || break; sleep 0.5; done
  if pgrep -f "Claude Grid.app/Contents/MacOS" >/dev/null; then
    echo ""
    echo "✗ Claude Grid is still open (maybe you pressed Cancel)."
    echo "  Quit it with ⌘Q, then run ./install-app.sh again."
    exit 1
  fi
fi

echo "→ Copying to /Applications…"
rm -rf "/Applications/Claude Grid.app"
cp -R "$APP" "/Applications/Claude Grid.app"
chmod +x "/Applications/Claude Grid.app/Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds/"*/spawn-helper 2>/dev/null || true
xattr -cr "/Applications/Claude Grid.app" 2>/dev/null || true

VER=$(node -p "require('./package.json').version")
echo "✓ Installed Claude Grid $VER. Opening it…"
open "/Applications/Claude Grid.app"
