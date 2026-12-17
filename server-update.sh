#!/usr/bin/env bash
# =====================================================================
# Claude Grid — update the hub to the newest release (runs as root).
#
#   sudo claude-grid-update            update if there is a newer release
#   sudo claude-grid-update --force    reinstall the newest release anyway
#
# Installed by server-setup.sh as /usr/local/sbin/claude-grid-update. The hub page's
# "Update server" button only writes a request file; systemd (claude-grid-update.path)
# then runs this. Where the code comes from is fixed here: the newest *published release*
# of the repository named in /opt/claude-grid/package.json (owned by root). Nothing the
# hub or a session writes can choose the code.
# =====================================================================
set -euo pipefail
APP=/opt/claude-grid
STATE_DIR=/var/lib/claude-grid-update            # root-owned, readable: the hub shows this status
STATUS=$STATE_DIR/status.json
LOG=/var/log/claude-grid-update.log
REQ=/var/lib/claude-grid/.claude-grid/update-request
[ "$(id -u)" -eq 0 ] || { echo "Run as root: sudo claude-grid-update"; exit 1; }
mkdir -p "$STATE_DIR" && chmod 755 "$STATE_DIR"
rm -f "$REQ"   # the request is used up (systemd's path unit starts us while it exists)

status() { # state message [version]
  printf '{"state":"%s","message":"%s","version":"%s","at":%s}\n' "$1" "${2//\"/\'}" "${3:-}" "$(date +%s000)" > "$STATUS.tmp"
  chmod 644 "$STATUS.tmp" && mv "$STATUS.tmp" "$STATUS"
}
fail() { status failed "$1"; echo "✗ $1"; exit 1; }

exec 9>"$STATE_DIR/lock"
flock -n 9 || { echo "An update is already running."; exit 0; }
# not more than once every 2 minutes (a page can press the button again and again)
if [ "${1:-}" != "--force" ] && [ -f "$STATE_DIR/last" ] && [ $(( $(date +%s) - $(cat "$STATE_DIR/last") )) -lt 120 ]; then
  echo "Updated less than 2 minutes ago: try again in a moment."; exit 0
fi
date +%s > "$STATE_DIR/last"
touch "$LOG" && chmod 600 "$LOG"

{
echo "=== $(date) ==="
REPO=$(node -p "(require('$APP/package.json').updates||{}).repo||''")
[[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail "No update repository in $APP/package.json"
CUR=$(node -p "require('$APP/package.json').version")
status running "Looking for the newest version" "$CUR"
TAG=$(curl -fsSL -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$REPO/releases/latest" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).tag_name||""))}catch{}})') \
  || fail "Could not reach GitHub"
[[ "$TAG" =~ ^v?[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]] || fail "The newest release has no version number ($TAG)"
NEW=${TAG#v}
if [ "$NEW" = "$CUR" ] && [ "${1:-}" != "--force" ]; then status done "Already up to date" "$CUR"; echo "✓ Already $CUR"; exit 0; fi
[ -f /var/lib/claude-grid/.claude-grid/hub-auth.json ] || fail "No hub password yet: run server-setup.sh by hand once"

status running "Downloading $NEW" "$CUR"
WORK=$(mktemp -d /tmp/claude-grid-update.XXXXXX)
trap 'rm -rf "$WORK"' EXIT
curl -fsSL "https://github.com/$REPO/archive/refs/tags/$TAG.tar.gz" -o "$WORK/src.tgz" || fail "Download of $NEW failed"
mkdir "$WORK/src" && tar -xzf "$WORK/src.tgz" -C "$WORK/src" --strip-components=1 || fail "Could not unpack $NEW"
[ "$(node -p "require('$WORK/src/package.json').version")" = "$NEW" ] || fail "The download is not version $NEW"

status running "Installing $NEW (the hub restarts at the end; sessions come back)" "$CUR"
bash "$WORK/src/server-setup.sh" </dev/null || fail "Installing $NEW failed: see $LOG"
status done "Updated to $NEW" "$NEW"
echo "✓ Updated $CUR → $NEW"
} 2>&1 | tee -a "$LOG"
