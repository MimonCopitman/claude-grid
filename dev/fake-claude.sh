#!/bin/bash
# A stand-in for `claude`, for testing Claude Grid without a Claude account.
# It sends the same hook events Claude Code sends, so frames change color.
#
#   CLAUDE_GRID_CMD=$PWD/dev/fake-claude.sh node server.js
#
# Type a line and press Enter:
#   anything        -> working (1s) -> "your turn" (green)
#   ...perm...      -> asks for permission (orange) until you answer y/n
#   ...slow...      -> stays "working" for 60s (to test quitting mid-task)
#   ...link...      -> prints a clickable OSC-8 link and a plain URL
post() {
  printf '{"session_id":"fake-%s","message":"%s","notification_type":"%s","cwd":"%s"}' \
    "$CLAUDE_GRID_ID" "$2" "$3" "$PWD" |
    curl -s -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- \
      "http://127.0.0.1:$CLAUDE_GRID_PORT/hook/$CLAUDE_GRID_ID/$1?token=$CLAUDE_GRID_TOKEN" >/dev/null
}
post SessionStart
echo -e "\e[38;5;173m✻ fake claude\e[0m args: $*"
while read -r -p "> " line; do
  post UserPromptSubmit; sleep 1
  if [[ $line == *slow* ]]; then sleep 60; fi
  if [[ $line == *perm* ]]; then
    post Notification "Claude needs your permission to use Bash" permission_prompt
    read -r -p "Allow? (y/n) " _; post PostToolUse; sleep 1
  fi
  if [[ $line == *link* ]]; then
    printf 'Open PR: \e]8;;https://example.com/pull-requests/new?source=feat/x&t=1\e\\Create pull request\e]8;;\e\\\n'
    echo "plain: https://example.com/docs"
  fi
  echo "done: $line"; post Stop
done
