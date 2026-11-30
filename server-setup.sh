#!/usr/bin/env bash
# =====================================================================
# Claude Grid — cloud server (hub) setup for Ubuntu 22.04 / 24.04
#
# Installs: Claude Code, Google Chrome + Playwright MCP (a browser for
# Claude), a virtual screen you can watch live, Claude Grid in hub mode,
# HTTPS (Caddy + Let's Encrypt) and a firewall.
#
# Run as root on a NEW server:
#   unzip claude-grid-*.zip && cd claude-grid && sudo bash server-setup.sh
#
# Options (environment variables):
#   DOMAIN=grid.example.com   use your own domain (default: <ip>.sslip.io)
#   GRID_NAME="Server"        name shown in Claude Grid for this machine
# =====================================================================
set -euo pipefail

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run as root: sudo bash server-setup.sh"
[ -f /etc/os-release ] && . /etc/os-release
[ "${ID:-}" = "ubuntu" ] || die "This script is for Ubuntu (22.04 or 24.04)."
ARCH="$(dpkg --print-architecture)"
[ "$ARCH" = "amd64" ] || die "Please use an x86 (amd64) server. Google Chrome for Linux is x86 only."

SRC="$(cd "$(dirname "$0")" && pwd)"
[ -f "$SRC/server.js" ] || die "Run this from inside the claude-grid folder."
APP=/opt/claude-grid
U=claude
H=/home/$U
GRID_NAME="${GRID_NAME:-Server}"

# ---------- address ----------
PUBIP="$(curl -fsS4 https://api.ipify.org || curl -fsS4 https://ifconfig.me || true)"
[ -n "$PUBIP" ] || die "Could not find this server's public IP address."
# A domain given once (DOMAIN=…) is remembered, so re-running this script to update
# never silently switches back to sslip.io (some internet providers block sslip.io).
SAVED_DOMAIN="$(cat /etc/claude-grid/domain 2>/dev/null || true)"
DOMAIN="${DOMAIN:-${SAVED_DOMAIN:-${PUBIP//./-}.sslip.io}}"
mkdir -p /etc/claude-grid && echo "$DOMAIN" > /etc/claude-grid/domain
ok "Address: https://$DOMAIN"

# ---------- password ----------
# Re-running this script (to update) keeps your password unless RESET_PASSWORD=1
NEED_PW=1
if [ -f "$H/.claude-grid/hub-auth.json" ] && [ "${RESET_PASSWORD:-0}" != "1" ]; then
  NEED_PW=0
  ok "Keeping your existing hub password (to change it: RESET_PASSWORD=1 bash server-setup.sh)"
fi
PW1=""
[ "$NEED_PW" = 1 ] && say "Choose the password for your hub (you'll type it on the iPad / Mac)"
while [ "$NEED_PW" = 1 ]; do
  read -rsp "Password (at least 10 characters): " PW1; echo
  read -rsp "Repeat password: " PW2; echo
  [ "$PW1" = "$PW2" ] || { echo "They don't match, try again."; continue; }
  [ "${#PW1}" -ge 10 ] || { echo "Too short, try again."; continue; }
  break
done

# ---------- packages ----------
say "Installing system packages (a few minutes)"
export DEBIAN_FRONTEND=noninteractive
# Ubuntu 24.04: stop needrestart from opening a "restart services?" dialog mid-install
export NEEDRESTART_MODE=a NEEDRESTART_SUSPEND=1
# A brand-new server runs its own first-boot upgrade (cloud-init / unattended-upgrades)
# for a few minutes and holds the apt lock. Wait for it instead of failing.
if command -v cloud-init >/dev/null; then
  echo "Waiting for the server's first-boot setup to finish (can take a few minutes)…"
  timeout 1200 cloud-init status --wait >/dev/null 2>&1 || true
fi
# Every apt-get below (also the ones run by other installers) waits up to 20 min for the lock
echo 'DPkg::Lock::Timeout "1200";' > /etc/apt/apt.conf.d/90claude-grid-lock-wait
apt-get update -y
apt-get install -y curl ca-certificates gnupg git unzip build-essential python3 \
  xvfb x11vnc openbox fonts-noto fonts-noto-color-emoji fonts-liberation \
  ufw unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https

# Node.js 22
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
ok "Node $(node -v)"

# Caddy (automatic HTTPS)
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi
ok "Caddy installed"

# ---------- user that runs Claude ----------
say "Creating the '$U' user (Claude runs as this user, not as root)"
id -u $U >/dev/null 2>&1 || useradd -m -s /bin/bash $U
mkdir -p "$H/projects"
chown -R $U:$U "$H/projects"
grep -q '.local/bin' "$H/.bashrc" 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$H/.bashrc"
grep -q 'DISPLAY=:99' "$H/.bashrc" 2>/dev/null || echo 'export DISPLAY=:99   # the virtual screen you can watch in Claude Grid' >> "$H/.bashrc"

# ---------- Claude Code ----------
say "Installing Claude Code"
su - $U -c 'curl -fsSL https://claude.ai/install.sh | bash' || die "Claude Code install failed"
su - $U -c '$HOME/.local/bin/claude --version' && ok "Claude Code installed"

# ---------- browser for Claude ----------
say "Installing Google Chrome and Playwright MCP (Claude's browser)"
npx -y playwright@latest install --with-deps chrome
su - $U -c '$HOME/.local/bin/claude mcp remove playwright --scope user >/dev/null 2>&1; $HOME/.local/bin/claude mcp add --scope user playwright -- npx -y @playwright/mcp@latest' \
  && ok "Playwright MCP added for Claude"

# ---------- Claude Grid ----------
say "Installing Claude Grid"
systemctl stop claude-grid 2>/dev/null || true   # sessions are saved and resume after the update
rm -rf "$APP" && mkdir -p "$APP"
cp -R "$SRC/." "$APP/"
rm -rf "$APP/node_modules" "$APP/dist"
chown -R $U:$U "$APP"
su - $U -c "cd $APP && npm install --omit=dev --no-audit --no-fund" || die "npm install failed"
if [ "$NEED_PW" = 1 ]; then
  ( cd "$APP" && runuser -u $U -- env HOME="$H" CLAUDE_GRID_HUB=1 CLAUDE_GRID_NEW_PASSWORD="$PW1" node "$APP/server.js" set-password >/dev/null ) \
    || die "Could not save the password"
fi
unset PW1 PW2
ok "Claude Grid installed in $APP"

# ---------- services ----------
say "Setting up services (start automatically, restart if they crash)"
cat > /etc/systemd/system/cg-screen.service <<EOF
[Unit]
Description=Claude Grid virtual screen (:99)
After=network.target
[Service]
User=$U
ExecStart=/usr/bin/Xvfb :99 -screen 0 1440x900x24 -nolisten tcp
Restart=always
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/cg-wm.service <<EOF
[Unit]
Description=Claude Grid window manager
After=cg-screen.service
Requires=cg-screen.service
[Service]
User=$U
Environment=DISPLAY=:99
ExecStartPre=/bin/sleep 1
ExecStart=/usr/bin/openbox
Restart=always
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/cg-vnc.service <<EOF
[Unit]
Description=Claude Grid screen sharing (localhost only)
After=cg-screen.service
Requires=cg-screen.service
[Service]
User=$U
ExecStartPre=/bin/sleep 2
ExecStart=/usr/bin/x11vnc -display :99 -localhost -rfbport 5900 -forever -shared -nopw -quiet
Restart=always
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/claude-grid.service <<EOF
[Unit]
Description=Claude Grid hub
After=network-online.target cg-screen.service
Wants=network-online.target
[Service]
User=$U
WorkingDirectory=$H
Environment=HOME=$H
Environment=SHELL=/bin/bash
Environment=PATH=$H/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=LANG=C.UTF-8
Environment=DISPLAY=:99
Environment=CLAUDE_GRID_HUB=1
Environment=CLAUDE_GRID_BROWSER=1
Environment="CLAUDE_GRID_MACHINE=$GRID_NAME"
ExecStart=/usr/bin/node $APP/server.js
Restart=always
RestartSec=2
KillMode=mixed
[Install]
WantedBy=multi-user.target
EOF

cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	reverse_proxy 127.0.0.1:7681
}
EOF

systemctl daemon-reload
systemctl enable --now cg-screen cg-wm cg-vnc claude-grid
systemctl restart caddy

# ---------- firewall: only SSH + web ----------
say "Turning on the firewall (SSH, HTTP, HTTPS only)"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true
ok "Firewall on, automatic security updates on"

# ---------- check ----------
sleep 4
systemctl is-active --quiet claude-grid || die "Claude Grid did not start. See: journalctl -u claude-grid -n 50"
HTTPS_OK=0
for i in $(seq 1 30); do
  curl -fsS -o /dev/null "https://$DOMAIN/login" 2>/dev/null && { HTTPS_OK=1; break; }
  sleep 3   # Caddy is still getting the certificate
done
[ "$HTTPS_OK" = 1 ] || printf '\n\033[1;33m! https://%s is not reachable yet. Check that the domain points to %s,\n  then see: journalctl -u caddy -n 30\033[0m\n' "$DOMAIN" "$PUBIP"

cat <<EOF

=====================================================================
  ✓ Your Claude Grid hub is ready

  Open on the iPad / Mac:   https://$DOMAIN
  Sign in with the password you just chose.

  Next steps:
   1. On the iPad: open the address in Safari → Share → "Add to Home Screen".
   2. Sign Claude in on the server: in Claude Grid, start a New session on
      "$GRID_NAME" (folder: ~/projects). Claude shows a sign-in link — open it,
      sign in, and paste the code back.
   3. Connect your Macs: in the hub click 💻 Machines → "Add a Mac",
      then on each Mac open Claude Grid → ☁ Hub and paste the code.
   4. Put your projects in /home/$U/projects (git clone them there).

  The browser Claude uses is visible with 🖥 Browser in Claude Grid.
  Useful commands:  systemctl status claude-grid   |   journalctl -u claude-grid -f
=====================================================================
EOF
