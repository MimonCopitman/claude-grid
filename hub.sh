#!/usr/bin/env bash
# =====================================================================
# Claude Grid hub, from your Mac, in one command (you need SSH access to the server).
#
#   bash hub.sh setup   root@203.0.113.7               put the hub on a new Ubuntu server (or update it),
#                                                      then connect this Mac to it
#   bash hub.sh connect root@203.0.113.7               connect this Mac to the hub on that server
#   bash hub.sh invite  root@203.0.113.7 "MacBook Air" a code for another Mac that can't SSH to the
#                                                      server: paste it there in Claude Grid → Hub
#
# Without this repository:
#   bash <(curl -fsSL https://raw.githubusercontent.com/MimonCopitman/claude-grid/main/hub.sh) setup root@203.0.113.7
#
# It never prints your password, and the pairing code only for "invite" (that's its job). The code travels
# over SSH and is handed to Claude Grid on this Mac directly (or saved in ~/.claude-grid/hub.json, mode 600).
# =====================================================================
set -euo pipefail
REPO=MimonCopitman/claude-grid

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

usage() { sed -n '4,10p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 1; }
CMD="${1:-}"; T="${2:-}"
[ -n "$CMD" ] && [ -n "$T" ] || usage
case "$T" in *[!A-Za-z0-9@._:-]*) die "That doesn't look like a server (example: root@203.0.113.7)";; esac

SSHO=(-o ConnectTimeout=15 -o ServerAliveInterval=30)
rsh() { ssh "${SSHO[@]}" "$T" "$@"; }

# root, or a user with sudo
check_ssh() {
  say "Checking that this Mac can reach $T over SSH"
  local id; id="$(rsh 'id -u' 2>/dev/null)" || die "Can't log in to $T over SSH. Test it with:  ssh $T"
  if [ "$id" = 0 ]; then SUDO=""; else SUDO="sudo"; rsh 'sudo -n true' 2>/dev/null || echo "(sudo may ask for that user's password)"; fi
  ok "Logged in to $T"
}

hub_address() {
  local d; d="$(rsh "$SUDO cat /etc/claude-grid/domain" 2>/dev/null | tr -d '[:space:]')" || true
  [ -n "$d" ] || die "There's no Claude Grid hub on $T yet. Install it first:  bash hub.sh setup $T"
  case "$d" in *[!A-Za-z0-9.-]*) die "Unexpected hub address on the server: $d";; esac
  ADDR="https://$d"
  TUNNEL="$(rsh "$SUDO cat /etc/claude-grid/tunnel" 2>/dev/null | tr -d '[:space:]')" || TUNNEL=0
}

# a new pairing code from the hub (the hub keeps only its hash)
pair_code() {
  local name="$1" out
  out="$(rsh "$SUDO bash -c 'cd /opt/claude-grid && runuser -u cgrid -- env HOME=/var/lib/claude-grid CLAUDE_GRID_HUB=1 node server.js pair \"\$0\"' '$name'" 2>/dev/null)" \
    || die "The hub couldn't make a pairing code."
  CODE="$(printf '%s' "$out" | grep -o 'cgm_[A-Za-z0-9_-]*' | head -1)"
  [ -n "$CODE" ] || die "The hub couldn't make a pairing code."
}

clean_name() { printf '%s' "$1" | tr -cd 'A-Za-z0-9 ._-' | cut -c1-40; }

# hand the address + code to Claude Grid on this Mac
connect_this_mac() {
  local name; name="$(clean_name "$(scutil --get ComputerName 2>/dev/null || hostname -s)")"; name="${name:-Mac}"
  say "Connecting this Mac (\"$name\") to $ADDR"
  pair_code "$name"
  local dir="$HOME/.claude-grid" url="" port="" tok=""
  [ -f "$dir/url" ] && url="$(cat "$dir/url")"
  port="$(printf '%s' "$url" | sed -n 's#^http://127\.0\.0\.1:\([0-9]*\)/.*#\1#p')"
  tok="$(printf '%s' "$url" | sed -n 's#.*[?&]token=\([A-Za-z0-9_-]*\).*#\1#p')"
  local body; body="$(printf '{"url":"%s","token":"%s","name":"%s"}' "$ADDR" "$CODE" "$name")"
  umask 077
  CFG="$(mktemp)"; trap 'rm -f "$CFG"' EXIT; local cfg="$CFG"
  if [ -n "$port" ] && [ -n "$tok" ] && curl -s -o /dev/null --max-time 3 "http://127.0.0.1:$port/" 2>/dev/null; then
    # Claude Grid is running: tell it (secrets go in a temp file, not on the command line)
    printf 'url = "http://127.0.0.1:%s/api/hub-config?token=%s"\nheader = "Content-Type: application/json"\nheader = "Origin: http://127.0.0.1:%s"\nrequest = "POST"\ndata-binary = "%s"\n' \
      "$port" "$tok" "$port" "$(printf '%s' "$body" | sed 's/"/\\"/g')" > "$cfg"
    if curl -fsS -o /dev/null -K "$cfg"; then
      # wait for the link
      local i st=""
      printf 'url = "http://127.0.0.1:%s/api/hub-config?token=%s"\n' "$port" "$tok" > "$cfg"
      for i in $(seq 1 20); do
        st="$(curl -fsS -K "$cfg" 2>/dev/null | grep -o '"state":"[a-z]*"' | cut -d'"' -f4)" || true
        [ "$st" = connected ] && break; sleep 1
      done
      if [ "$st" = connected ]; then ok "This Mac is connected to the hub"; else
        echo "Claude Grid has the hub address and code; the link says: ${st:-unknown}. Open Claude Grid → Hub to see why."; fi
      return
    fi
  fi
  # Claude Grid isn't running: leave it for the next start
  mkdir -p "$dir" && chmod 700 "$dir"
  printf '%s\n' "$body" > "$dir/hub.json" && chmod 600 "$dir/hub.json"
  ok "Saved. Open (or restart) Claude Grid on this Mac and it connects by itself"
}

after_connect_note() {
  [ "$TUNNEL" = 1 ] && printf '\n\033[1;33m! The hub is behind Cloudflare Tunnel: if Cloudflare Access protects /agent, also add the\n  Cloudflare service token in Claude Grid → Hub (see SERVER-SETUP.md).\033[0m\n'
  cat <<EOF

  The hub:          $ADDR   (sign in with your hub password)
  On this Mac:      Settings → Hub & machines → Sign in… (hub password, once): every machine in one window.
  iPhone / iPad:    open the address in Safari → Share → Add to Home Screen.
  Another Mac:      run  bash hub.sh connect $T  there,
                    or here:  bash hub.sh invite $T "Its name"  and paste the result in its Claude Grid → Hub.
EOF
}

case "$CMD" in
  setup)
    check_ssh
    say "Downloading the newest Claude Grid release onto the server"
    TAG="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | grep -m1 '"tag_name"' | cut -d'"' -f4)"
    case "$TAG" in v[0-9]*.[0-9]*.[0-9]*) ;; *) die "Couldn't find the newest release on GitHub.";; esac
    rsh "set -e; rm -rf /tmp/claude-grid-src && mkdir -p /tmp/claude-grid-src && curl -fsSL https://github.com/$REPO/archive/refs/tags/$TAG.tar.gz | tar xz -C /tmp/claude-grid-src --strip-components=1" \
      || die "The server couldn't download $TAG from GitHub."
    ok "Claude Grid $TAG is on the server"
    say "Installing the hub (10–20 minutes on a new server; it asks you for a hub password once)"
    ssh -t "${SSHO[@]}" "$T" "cd /tmp/claude-grid-src && $SUDO env ${DOMAIN:+DOMAIN=$DOMAIN} ${CF_TUNNEL:+CF_TUNNEL=$CF_TUNNEL} bash server-setup.sh" \
      || die "The installer stopped. Fix what it said, then run the same command again (it's safe to repeat)."
    hub_address
    if [ "$(uname)" = Darwin ]; then connect_this_mac; fi
    after_connect_note
    ;;
  connect)
    [ "$(uname)" = Darwin ] || die "connect is for a Mac with Claude Grid. On other computers use the hub in a browser."
    check_ssh; hub_address; connect_this_mac; after_connect_note
    ;;
  invite)
    NAME="$(clean_name "${3:-Mac}")"; NAME="${NAME:-Mac}"
    check_ssh; hub_address; pair_code "$NAME"
    cat <<EOF

  On "$NAME": open Claude Grid → Hub, click in "Hub address" and paste this one line
  (address and code are filled in together), then Connect:

    $ADDR $CODE

  The code works once for one Mac. Keep it private: anyone with it can connect a machine to your hub.
EOF
    ;;
  *) usage ;;
esac
