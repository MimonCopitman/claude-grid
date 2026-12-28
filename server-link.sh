#!/bin/bash
# 🔗 Dev links (2.0.77): give a website that runs on the hub (a session's dev server, a Docker container) a private
# address, <name>-dev.<your domain>, through the hub's Cloudflare Tunnel. Installed as /usr/local/sbin/claude-grid-link;
# root only: sessions can't make a port public. Every *-dev address must be behind a Cloudflare Access rule
# (SERVER-SETUP.md, "Dev links"): before a link is pointed at a real port, it's pointed at an empty page and we check
# that Cloudflare asks to sign in. If it doesn't, the link stays empty.
#   claude-grid-link list
#   claude-grid-link add <name> <port>      e.g. add myapp 5173 → https://myapp-dev.example.com
#   claude-grid-link remove <name>
#   claude-grid-link render <tunnel id> <hub domain>   (used by server-setup.sh: prints the tunnel's settings)
set -euo pipefail
LINKS=/etc/claude-grid/dev-links      # one "host port" per line; "host -" = empty page (not checked yet)
CFG=/etc/cloudflared/config.yml
say() { printf '\033[1;36m▶ %s\033[0m\n' "$*"; }
ok()  { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "Run as root"
mkdir -p /etc/claude-grid; touch "$LINKS"; chmod 644 "$LINKS"

# ports that belong to the hub itself: never behind a link
reserved() { case "$1" in 22|2019|5900|7681|8080|9222|9339) return 0;; esac; [ "$1" -ge 20241 ] && [ "$1" -le 20245 ]; }

render() { # $1 tunnel id, $2 hub domain
  echo "tunnel: $1"
  echo "credentials-file: /etc/cloudflared/$1.json"
  echo "ingress:"
  echo "  - hostname: $2"
  echo "    service: http://127.0.0.1:8080"
  while read -r h p; do
    [ -n "${h:-}" ] || continue
    echo "  - hostname: $h"
    if [ "$p" = - ]; then echo "    service: http_status:404"
    else
      echo "    service: http://127.0.0.1:$p"
      # dev servers (Vite, Next…) refuse unknown host names: they see "localhost", as on the Mac
      echo "    originRequest:"
      echo "      httpHostHeader: localhost"
    fi
  done < "$LINKS"
  echo "  - service: http_status:404"
}
current() { TID=$(awk '$1=="tunnel:"{print $2}' "$CFG"); HUBD=$(awk '$2=="hostname:"{print $3; exit}' "$CFG"); [ -n "$TID" ] && [ -n "$HUBD" ] || die "No Cloudflare Tunnel on this server (see SERVER-SETUP.md)"; ZONE=${HUBD#*.}; }
apply() {
  render "$TID" "$HUBD" > "$CFG.new"
  cloudflared tunnel --config "$CFG.new" ingress validate >/dev/null || { rm -f "$CFG.new"; die "The new tunnel settings are not valid"; }
  cmp -s "$CFG.new" "$CFG" && { rm -f "$CFG.new"; return; }
  mv "$CFG.new" "$CFG"; systemctl restart cloudflared; sleep 3
}
setlink() { grep -v "^$1 " "$LINKS" > "$LINKS.tmp" || true; [ -n "$2" ] && echo "$1 $2" >> "$LINKS.tmp"; mv "$LINKS.tmp" "$LINKS"; chmod 644 "$LINKS"; }
guarded() { # Cloudflare answers with its sign-in page (a redirect to <team>.cloudflareaccess.com), not with the site
  # asks Cloudflare's DNS directly: the server's own resolver may still remember "no such name" for a new address
  local loc; loc=$(curl -s -o /dev/null -m 10 --doh-url https://1.1.1.1/dns-query -w '%{redirect_url}' "https://$1/" || true)
  case "$loc" in https://*.cloudflareaccess.com/*) return 0;; esac; return 1
}

case "${1:-}" in
  render) [ $# = 3 ] || die "render <tunnel id> <hub domain>"; render "$2" "$3" ;;
  list)
    current
    [ -s "$LINKS" ] || { echo "No dev links yet."; exit 0; }
    while read -r h p; do [ -n "${h:-}" ] && printf '%-40s %s\n' "https://$h" "$([ "$p" = - ] && echo "(empty: sign-in not confirmed)" || echo "→ port $p")"; done < "$LINKS" ;;
  add)
    [ $# = 3 ] || die "add <name> <port>"
    name=$2; port=$3
    [[ "$name" =~ ^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$ ]] || die "Name: small letters, digits and dashes (like myapp)"
    [[ "$port" =~ ^[0-9]+$ ]] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ] || die "Port: 1024–65535"
    reserved "$port" && die "Port $port belongs to the hub itself"
    current; host="$name-dev.$ZONE"
    say "$host → port $port"
    if ! grep -q "^$host [0-9]" "$LINKS" || ! guarded "$host"; then
      # 1. an empty page first, 2. the address, 3. check that Cloudflare asks to sign in
      setlink "$host" -; apply
      cloudflared tunnel route dns "$TID" "$host" >/dev/null 2>&1 || cloudflared tunnel route dns --overwrite-dns "$TID" "$host" >/dev/null
      for i in $(seq 1 30); do guarded "$host" && break; sleep 3; done
      guarded "$host" || die "Cloudflare doesn't ask to sign in at https://$host: no sign-in rule covers *-dev.$ZONE. The link stays an empty page."
      ok "Cloudflare asks to sign in at https://$host"
    fi
    setlink "$host" "$port"; apply
    guarded "$host" || { setlink "$host" -; apply; die "The sign-in disappeared after the switch: the link is an empty page again"; }
    curl -s -o /dev/null -m 5 "http://127.0.0.1:$port/" || printf '\033[1;33m! Nothing answers on port %s yet: the link works once it runs\033[0m\n' "$port"
    ok "https://$host → port $port (only after your Cloudflare sign-in)" ;;
  remove)
    [ $# = 2 ] || die "remove <name>"
    current; host="$2-dev.$ZONE"
    grep -q "^$host " "$LINKS" || die "No link $host"
    setlink "$host" ""; apply
    ok "Removed https://$host (its address now shows nothing)" ;;
  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
