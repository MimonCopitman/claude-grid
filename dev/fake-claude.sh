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
#   ...menu...      -> a Claude-style permission menu (orange); a digit answers it, like Claude Code
#   ...menu-long... -> the same, then the approved command runs 30 s (no hook until it ends)
#   Ctrl+C          -> "Interrupted" (no hook), like Claude Code
#   /compact        -> compacts "while idle": only SessionStart (source compact), the status must not change
post() {
  printf '{"session_id":"fake-%s","message":"%s","notification_type":"%s","cwd":"%s","source":"%s"}' \
    "$CLAUDE_GRID_ID" "$2" "$3" "$PWD" "${4:-startup}" |
    curl -s -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- \
      "http://127.0.0.1:$CLAUDE_GRID_PORT/hook/$CLAUDE_GRID_ID/$1?token=$CLAUDE_GRID_TOKEN" >/dev/null
}
post SessionStart
# Ctrl+C while it works: like Claude Code, print "Interrupted" and send no hook
trap 'echo; echo "  ⎿  Interrupted · What should Claude do instead?"; INTR=1' INT
echo -e "\e[38;5;173m✻ fake claude\e[0m args: $*"
while read -r -p "> " line; do
  if [[ $line == /compact ]]; then post SessionStart "" "" compact; echo "Compacted while idle"; continue; fi
  post UserPromptSubmit; sleep 1
  if [[ $line == *slow* ]]; then sleep 60; fi
  if [[ $line == *perm* ]]; then
    post Notification "Claude needs your permission to use Bash" permission_prompt
    read -r -p "Allow? (y/n) " _; post PostToolUse; sleep 1
  fi
  if [[ $line == *menu* ]]; then
    post Notification "Claude needs your permission to use Bash" permission_prompt
    printf '\n Bash command\n\n   npm install puppeteer\n   Install the scraper\n\n Do you want to proceed?\n \e[38;5;173m❯ 1. Yes\e[0m\n   2. Yes, and don'"'"'t ask again for npm commands\n   3. No, and tell Claude what to do differently (esc)\n\n Esc to cancel\n'
    read -r -n 1 ans; printf '\e[13A\e[J'; echo "  ⎿  answered: $ans"   # like Claude Code: the menu goes away
    # ...menu-long...: the approved command runs a while, and Claude Code sends PostToolUse only when it ends
    if [[ $line == *long* ]]; then echo "  ⎿  Running npm install puppeteer…"; sleep 30; fi
    post PostToolUse; sleep 1
  fi
  if [[ $line == *link* ]]; then
    printf 'Open PR: \e]8;;https://example.com/pull-requests/new?source=feat/x&t=1\e\\Create pull request\e]8;;\e\\\n'
    echo "plain: https://example.com/docs"
  fi
  if [[ $INTR == 1 ]]; then INTR=0; continue; fi
  echo "done: $line"; post Stop
done
