#!/bin/bash
# Start Claude Grid and open it in its own app-style window.
set -e
cd "$(dirname "$0")"

if [ ! -d node_modules ]; then
  echo "Installing dependencies (first run only)…"
  npm install --omit=dev
fi

# node-pty's macOS helper must be executable
chmod +x node_modules/node-pty/prebuilds/*/spawn-helper 2>/dev/null || true

PORT="${CLAUDE_GRID_PORT:-7681}"

# Already running? Just open the window.
if ! curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
  nohup node server.js > "$HOME/.claude-grid/server.log" 2>&1 &
  for i in $(seq 1 30); do
    sleep 0.2
    [ -f "$HOME/.claude-grid/url" ] && curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break
  done
fi

URL="$(cat "$HOME/.claude-grid/url")"
echo "Claude Grid: $URL"

if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$URL" --window-size=1600,1000
else
  open "$URL"
fi
