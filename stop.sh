#!/bin/bash
# Stop Claude Grid. Your sessions are saved and resume the next time you start it.
PIDFILE="$HOME/.claude-grid/pid"
if [ -f "$PIDFILE" ] && kill "$(cat "$PIDFILE")" 2>/dev/null; then
  rm -f "$PIDFILE"; echo "Claude Grid stopped."
else
  echo "Claude Grid isn't running."
fi
