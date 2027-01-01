#!/usr/bin/env bash
# =====================================================================
# Claude Grid — cloud server (hub) setup for Ubuntu 22.04 / 24.04
#
# Installs: Claude Code, Google Chrome + Playwright MCP (a browser for
# Claude), a virtual screen you can watch live, Claude Grid in hub mode,
# HTTPS (Caddy + Let's Encrypt) and a firewall.
#
# Run as root on a NEW server:
#   unzip -o claude-grid-main.zip && cd claude-grid-main && sudo bash server-setup.sh
#
# Options (environment variables):
#   DOMAIN=grid.example.com   use your own domain (default: <ip>.sslip.io)
#   GRID_NAME="Server"        name shown in Claude Grid for this machine
#   CF_TUNNEL=1               reach the hub only through Cloudflare Tunnel (domain must
#                             be on Cloudflare; ports 80/443 stay closed). Put Cloudflare
#                             Access in front — see SERVER-SETUP.md.
#   DOMAIN and CF_TUNNEL are remembered for later updates.
# =====================================================================
set -euo pipefail

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
warn() { printf '\033[1;33m! %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || die "Run as root: sudo bash server-setup.sh"
[ -f /etc/os-release ] && . /etc/os-release
[ "${ID:-}" = "ubuntu" ] || die "This script is for Ubuntu (22.04 or 24.04)."
ARCH="$(dpkg --print-architecture)"
[ "$ARCH" = "amd64" ] || die "Please use an x86 (amd64) server. Google Chrome for Linux is x86 only."

SRC="$(cd "$(dirname "$0")" && pwd)"
[ -f "$SRC/server.js" ] || die "Run this from inside the unzipped Claude Grid folder (claude-grid-main)."
APP=/opt/claude-grid
U=claude                      # Claude Code runs as this user (no admin rights)
H=/home/$U
GU=cgrid                      # Claude Grid itself runs as this user; Claude can't read its files
GH=/var/lib/claude-grid
GDATA=$GH/.claude-grid        # hub password hash, logins, pairings, push + voice keys
SHARED=/var/lib/claude-grid-shared   # hooks file the sessions read (no secrets)
GRID_NAME="${GRID_NAME:-Server}"

# ---------- address ----------
PUBIP="$(curl -fsS4 https://api.ipify.org || curl -fsS4 https://ifconfig.me || true)"
[ -n "$PUBIP" ] || die "Could not find this server's public IP address."
# A domain given once (DOMAIN=…) is remembered, so re-running this script to update
# never silently switches back to sslip.io (some internet providers block sslip.io).
SAVED_DOMAIN="$(cat /etc/claude-grid/domain 2>/dev/null || true)"
DOMAIN="${DOMAIN:-${SAVED_DOMAIN:-${PUBIP//./-}.sslip.io}}"
mkdir -p /etc/claude-grid && echo "$DOMAIN" > /etc/claude-grid/domain
# CF_TUNNEL=1 (remembered too): reach the hub only through Cloudflare Tunnel, ports 80/443 closed
CF_TUNNEL="${CF_TUNNEL:-$(cat /etc/claude-grid/tunnel 2>/dev/null || echo 0)}"
if [ "$CF_TUNNEL" = 1 ]; then
  case "$DOMAIN" in *.sslip.io) die "Cloudflare Tunnel needs your own domain on Cloudflare: CF_TUNNEL=1 DOMAIN=grid.example.com bash server-setup.sh";; esac
fi
echo "$CF_TUNNEL" > /etc/claude-grid/tunnel
ok "Address: https://$DOMAIN$([ "$CF_TUNNEL" = 1 ] && echo ' (through Cloudflare Tunnel)')"

# ---------- password ----------
# Re-running this script (to update) keeps your password unless RESET_PASSWORD=1
NEED_PW=1
if { [ -f "$GDATA/hub-auth.json" ] || [ -f "$H/.claude-grid/hub-auth.json" ]; } && [ "${RESET_PASSWORD:-0}" != "1" ]; then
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
  xvfb x11vnc openbox fonts-noto fonts-noto-color-emoji fonts-liberation ffmpeg bubblewrap socat \
  ufw nftables unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https
# The server's screen (🖥 in Claude Grid) is a small desktop: taskbar, app menu, terminal, file manager.
apt-get install -y --no-install-recommends xfce4-session xfwm4 xfce4-panel xfdesktop4 xfce4-settings \
  xfconf thunar xfce4-terminal dbus-x11 x11-xserver-utils adwaita-icon-theme-full mousepad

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

# ---------- Claude Grid's own user (separate from Claude) ----------
# The hub runs as $GU and starts each terminal as $U through one sudo rule. So Claude (as $U)
# can't read the hub's secrets (password hash, pairings, push/voice keys, access token) or
# change its code, and sessions only ever get a hook token that reports their own status.
say "Creating the '$GU' user (Claude Grid runs as this user, separate from Claude)"
id -u $GU >/dev/null 2>&1 || useradd --system --create-home --home-dir "$GH" --shell /usr/sbin/nologin $GU
usermod -aG $U $GU                       # lets the hub see project folders (not the other way round)
mkdir -p "$GDATA" && chown -R $GU:$GU "$GH" && chmod 700 "$GH" "$GDATA"
mkdir -p "$SHARED" && chown $GU:$GU "$SHARED" && chmod 755 "$SHARED"
printf '# Claude Grid: the hub (%s) starts terminals as %s, nothing else\n%s ALL=(%s) NOPASSWD: ALL\n' $GU $U $GU $U > /etc/sudoers.d/claude-grid.new
chmod 440 /etc/sudoers.d/claude-grid.new
visudo -cf /etc/sudoers.d/claude-grid.new >/dev/null || die "sudo rule check failed"
mv /etc/sudoers.d/claude-grid.new /etc/sudoers.d/claude-grid
# (stopped only when there is something to move: installs from before 2.0.17)
for f in hub-auth.json hub-logins.json hub-machines.json token; do
  [ -f "$H/.claude-grid/$f" ] && { systemctl stop claude-grid 2>/dev/null || true; break; }   # nothing may write them while they move
done
# Move the hub's data out of Claude's home (installs from before 2.0.17), then make sure no
# hub secret is left there. Attachments (uploads/) stay with Claude, who needs to read them.
for f in hub-auth.json hub-logins.json hub-machines.json hub-order.json push-vapid.json push-subs.json voice.json sessions.json sessions.json.bak token; do
  if [ -f "$H/.claude-grid/$f" ]; then
    [ -f "$GDATA/$f" ] || mv "$H/.claude-grid/$f" "$GDATA/$f"
    rm -f "$H/.claude-grid/$f"
  fi
done
rm -rf "$H/.claude-grid/url" "$H/.claude-grid/pid" "$H/.claude-grid/hooks-settings.json" "$H/.claude-grid/zsh"
chown -R $GU:$GU "$GDATA"; chmod 600 "$GDATA"/*.json "$GDATA"/token 2>/dev/null || true
ok "Hub data in $GDATA (only $GU can read it)"

# ---------- Claude Code ----------
say "Installing Claude Code"
su - $U -c 'curl -fsSL https://claude.ai/install.sh | bash' || die "Claude Code install failed"
su - $U -c '$HOME/.local/bin/claude --version' && ok "Claude Code installed"

# ---------- browser for Claude ----------
say "Installing Google Chrome and Playwright MCP (Claude's browser)"
npx -y playwright@latest install --with-deps chrome
su - $U -c '$HOME/.local/bin/claude mcp remove playwright --scope user >/dev/null 2>&1; $HOME/.local/bin/claude mcp add --scope user playwright -- npx -y @playwright/mcp@latest --cdp-endpoint http://127.0.0.1:9222' \
  && ok "Playwright MCP added for Claude (uses the Chrome on the server's screen)"

# ---------- Claude Grid ----------
say "Installing Claude Grid"
# Built next to the running copy, then swapped in: the hub keeps running during the slow part
# (npm install) and is only restarted at the very end, so an update means ~2 s of 502, not a minute.
rm -rf "$APP.new" && mkdir -p "$APP.new"
cp -R "$SRC/." "$APP.new/"
rm -rf "$APP.new/node_modules" "$APP.new/dist"
( cd "$APP.new" && npm install --omit=dev --no-audit --no-fund ) || die "npm install failed"
# the code belongs to root: neither Claude nor the hub can change it
chown -R root:root "$APP.new" && chmod -R go-w "$APP.new"
rm -rf "$APP.old"; [ -d "$APP" ] && mv "$APP" "$APP.old"; mv "$APP.new" "$APP"; rm -rf "$APP.old"
if [ "$NEED_PW" = 1 ]; then
  ( cd "$APP" && runuser -u $GU -- env HOME="$GH" CLAUDE_GRID_HUB=1 CLAUDE_GRID_NEW_PASSWORD="$PW1" node "$APP/server.js" set-password >/dev/null ) \
    || die "Could not save the password"
fi
unset PW1 PW2
ok "Claude Grid installed in $APP"

# ---------- rules for Claude Code on this server (root-owned, Claude can't change them) ----------
say "Locking down Claude Code on this server (sandbox + permissions)"
# Ubuntu 24.04 blocks the user namespaces bubblewrap (Claude Code's sandbox) needs; exempt only bwrap.
if [ -d /etc/apparmor.d ] && command -v apparmor_parser >/dev/null; then
  cat > /etc/apparmor.d/bwrap-claude-grid <<'APPARMOR'
# Claude Grid: let bubblewrap (Claude Code sandbox) create user namespaces.
# Ubuntu 24.04 restricts unprivileged user namespaces; this exempts only /usr/bin/bwrap.
abi <abi/4.0>,
include <tunables/global>
profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
APPARMOR
  apparmor_parser -r /etc/apparmor.d/bwrap-claude-grid || die "Could not load the AppArmor rule for the sandbox"
fi
runuser -u $U -- bwrap --ro-bind / / --dev /dev --proc /proc --unshare-net --unshare-pid -- /bin/true \
  || die "Claude Code's sandbox (bubblewrap) does not work on this server"
mkdir -p /etc/claude-code
cat > /etc/claude-code/managed-settings.json.new <<'MANAGED'
{
  "permissions": {
    "disableBypassPermissionsMode": "disable",
    "deny": [
      "Read(//var/lib/claude-grid/**)",
      "Edit(//var/lib/claude-grid/**)",
      "Edit(//opt/claude-grid/**)",
      "Edit(//etc/claude-code/**)"
    ]
  },
  "sandbox": {
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "network": {
      "allowedDomains": [
        "github.com", "api.github.com", "codeload.github.com", "objects.githubusercontent.com", "raw.githubusercontent.com",
        "bitbucket.org", "api.bitbucket.org",
        "registry.npmjs.org", "pypi.org", "files.pythonhosted.org"
      ]
    }
  }
}
MANAGED
python3 -m json.tool /etc/claude-code/managed-settings.json.new >/dev/null || die "managed-settings.json is not valid JSON"
mv /etc/claude-code/managed-settings.json.new /etc/claude-code/managed-settings.json
chown -R root:root /etc/claude-code && chmod 755 /etc/claude-code && chmod 644 /etc/claude-code/managed-settings.json
ok "Claude Code: ask-before-acting locked, hub files off-limits, sandbox for Boxed sessions"

# 🧱 Session firewall (2.0.74). Open sessions run without Claude Code's sandbox (SSH, any website, dev servers, like on
# a Mac). The walls are the Linux users (sessions can't read the hub's files) and this: for the session user only,
# no cloud "metadata" address and none of the hub's own services (SSH, Caddy's admin port and internal entrance,
# cloudflared's metrics). The hub itself (hooks, 7681), Chrome's DevTools and the sessions' own dev servers stay reachable.
CUID=$(id -u $U)
mkdir -p /etc/claude-grid
cat > /etc/claude-grid/session-firewall.nft <<EOF
table inet cg_sessions
delete table inet cg_sessions
table inet cg_sessions {
  chain out {
    type filter hook output priority 0; policy accept;
    meta skuid != $CUID accept
    ip daddr 169.254.169.254 reject
    ip6 daddr fd00:ec2::254 reject
    fib daddr type local tcp dport { 22, 2019, 8080, 20241-20245 } reject with tcp reset
    fib daddr type local accept
    # 🔭 2.0.75: note each new outgoing connection (address and port only) for cg-egress
    ct state new meta l4proto { tcp, udp } limit rate 50/second burst 200 packets log prefix "cg-out " level info
  }
}
EOF
chmod 644 /etc/claude-grid/session-firewall.nft
nft -c -f /etc/claude-grid/session-firewall.nft || die "The session firewall rules are not valid"
cat > /etc/systemd/system/cg-session-firewall.service <<EOF
[Unit]
Description=Claude Grid: firewall for the session user
Before=claude-grid.service cg-browser.service
After=network-pre.target
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f /etc/claude-grid/session-firewall.nft
ExecStop=/usr/sbin/nft delete table inet cg_sessions
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable cg-session-firewall.service >/dev/null 2>&1
systemctl restart cg-session-firewall.service || die "Could not start the session firewall"
ok "Session firewall: the hub's own services are closed to sessions"

# 🔭 Connections (2.0.75): a small root program names each new outgoing connection of a session (place + port + time,
# never content) for Settings → Connections and the "new place" alert. Sessions can't change or stop it.
cat > /etc/systemd/system/cg-egress.service <<EOF
[Unit]
Description=Claude Grid: where sessions connect to
After=cg-session-firewall.service systemd-resolved.service
[Service]
Environment=CG_SESSION_UID=$CUID
Environment=CG_READ_GID=$(getent group $GU | cut -d: -f3)
StateDirectory=cg-egress
StateDirectoryMode=0700
ExecStart=/usr/bin/node $APP/egress.js
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable cg-egress.service >/dev/null 2>&1
systemctl restart cg-egress.service || die "Could not start cg-egress"
ok "Connections: the hub notes where sessions connect to"

# 🐳 Docker for sessions (2.0.76): ROOTLESS only. Normal (root) Docker would give sessions the whole server (anyone in the
# docker group is root) and opens published ports to the internet past ufw. Rootless Docker runs as the session user:
# containers are `claude` processes (the session firewall and Connections still see them), and a published port is a
# plain listening socket, so ufw (deny incoming) keeps it off the internet. Reach them from the server's Chrome, or
# through the tunnel / a VPN (SERVER-SETUP.md).
say "Docker for sessions (rootless)"
if [ ! -f /etc/apt/sources.list.d/docker.list ]; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -y
fi
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin docker-ce-rootless-extras uidmap slirp4netns dbus-user-session \
  || die "Could not install Docker"
# no root Docker: its socket would be a way to root for anyone who reaches it
systemctl disable --now docker.service docker.socket containerd.service >/dev/null 2>&1 || true
rm -f /var/run/docker.sock
for u in $U $GU; do gpasswd -d $u docker >/dev/null 2>&1 || true; done
# Ubuntu 24.04 lets only listed programs make user namespaces (like bwrap above): allow rootlesskit
cat > /etc/apparmor.d/rootlesskit-claude-grid <<'EOF'
abi <abi/4.0>,
include <tunables/global>
/usr/bin/rootlesskit flags=(unconfined) {
  userns,
  include if exists <local/rootlesskit-claude-grid>
}
EOF
apparmor_parser -r /etc/apparmor.d/rootlesskit-claude-grid || die "Could not load the AppArmor rule for rootless Docker"
grep -q "^$U:" /etc/subuid || usermod --add-subuids 165536-231071 $U
grep -q "^$U:" /etc/subgid || usermod --add-subgids 165536-231071 $U
loginctl enable-linger $U   # the session user's own systemd runs its Docker, also when nobody is signed in
# a runaway container must not take the hub down: Docker runs in the session user's systemd slice, capped here
mkdir -p /etc/systemd/system/user-$CUID.slice.d
printf '[Slice]\nMemoryMax=75%%\nTasksMax=8192\n' > /etc/systemd/system/user-$CUID.slice.d/50-claude-grid.conf
systemctl daemon-reload
for i in 1 2 3 4 5 6 7 8 9 10; do [ -S /run/user/$CUID/bus ] && break; sleep 1; done
asU() { runuser -u $U -- env HOME=/home/$U XDG_RUNTIME_DIR=/run/user/$CUID DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$CUID/bus PATH=/usr/bin:/bin "$@"; }
if ! asU systemctl --user is-enabled docker.service >/dev/null 2>&1; then
  asU dockerd-rootless-setuptool.sh install >/tmp/cg-docker-setup.log 2>&1 || { cat /tmp/cg-docker-setup.log; die "Could not set up rootless Docker"; }
fi
asU systemctl --user enable --now docker.service >/dev/null 2>&1
asU docker context use rootless >/dev/null 2>&1 || true
asU docker info --format '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless || die "Rootless Docker is not running"
ok "Docker for sessions: rootless, ports stay off the internet"

# ---------- Codex (OpenAI's coding agent, 2.0.56): same separation as Claude ----------
# Installed by root (the claude user can run it, not change it) and updated with every hub update. Codex runs as
# $U like Claude. Its rules live in /etc/codex (root-owned; Codex reads them as admin rules it can't override):
# only its sandboxed modes (write inside the project folder, no network, ask before anything else), never "full
# access"; only these admin hooks run (a downloaded project can't bring hooks that would run outside the sandbox).
# You sign Codex in once from its first session (a code to enter on your phone); the sign-in stays in $U's home.
say "Installing Codex and locking it down (sandbox + rules)"
npm install -g @openai/codex@latest --no-audit --no-fund >/dev/null 2>&1 || warn "Codex could not be installed (Claude still works)"
if command -v codex >/dev/null; then
  mkdir -p /usr/local/lib/claude-grid /etc/codex
  cat > /usr/local/lib/claude-grid/codex-hook.sh <<'HOOK'
#!/bin/sh
# Claude Grid: tells the hub what a Codex session is doing (only inside Claude Grid sessions)
case "$1" in *[!A-Za-z]*|"") exit 0;; esac
[ -n "$CLAUDE_GRID_ID" ] && [ -n "$CLAUDE_GRID_PORT" ] || { cat >/dev/null; exit 0; }
curl -s -m 2 -X POST -H "Content-Type: application/json" --data-binary @- "http://127.0.0.1:$CLAUDE_GRID_PORT/hook/$CLAUDE_GRID_ID/$1?token=$CLAUDE_GRID_TOKEN" >/dev/null 2>&1
exit 0
HOOK
  {
    echo '# Claude Grid: rules for Codex on this server (root-owned; Codex cannot change or override them)'
    echo 'allowed_sandbox_modes = ["read-only", "workspace-write"]'
    echo 'allowed_approval_policies = ["untrusted", "on-request"]'
    echo 'allow_managed_hooks_only = true'
    for e in SessionStart UserPromptSubmit PermissionRequest PostToolUse Stop SessionEnd; do
      echo; echo "[[hooks.$e]]"
      case $e in PostToolUse|PermissionRequest) echo 'matcher = "*"';; esac
      echo "[[hooks.$e.hooks]]"; echo 'type = "command"'
      echo "command = \"/usr/local/lib/claude-grid/codex-hook.sh $e\""; echo 'timeout = 3'
    done
  } > /etc/codex/requirements.toml.new
  cat > /etc/codex/config.toml.new <<'CODEXCFG'
# Claude Grid: defaults for Codex on this server (root-owned)
sandbox_mode = "workspace-write"
approval_policy = "on-request"
check_for_update_on_startup = false   # updated by the hub ("Update server"), not by Codex itself

# the browser on the server's screen (the same Chrome Claude uses, watch it in Claude Grid)
[mcp_servers.playwright]
command = "npx"
args = ["-y", "@playwright/mcp@latest", "--cdp-endpoint", "http://127.0.0.1:9222"]
CODEXCFG
  mv /etc/codex/requirements.toml.new /etc/codex/requirements.toml
  mv /etc/codex/config.toml.new /etc/codex/config.toml
  chown -R root:root /etc/codex /usr/local/lib/claude-grid
  chmod 755 /etc/codex /usr/local/lib/claude-grid /usr/local/lib/claude-grid/codex-hook.sh
  chmod 644 /etc/codex/requirements.toml /etc/codex/config.toml
  runuser -u $U -- bash -lc 'cd ~ && codex features list >/dev/null 2>&1' || warn "Codex did not accept its rules"
  ok "Codex $(codex --version 2>/dev/null | awk '{print $NF}'): sandbox on, full access off, only Claude Grid's hooks"
fi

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
Description=Claude Grid desktop (XFCE on the server's screen)
After=cg-screen.service
Requires=cg-screen.service
[Service]
User=$U
Environment=DISPLAY=:99
Environment=HOME=$H
ExecStartPre=/bin/sleep 1
# no compositing (lighter over screen sharing), no screen saver/locking on a screen nobody sits at
ExecStartPre=-/bin/sh -c 'mkdir -p $H/.config/xfce4/xfconf/xfce-perchannel-xml'
ExecStart=/usr/bin/dbus-launch --exit-with-session /usr/bin/startxfce4
ExecStartPost=-/bin/sh -c 'sleep 6; xfconf-query -c xfwm4 -p /general/use_compositing -n -t bool -s false; xset s off -dpms'
Restart=always
RestartSec=3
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
ExecStart=/usr/bin/x11vnc -display :99 -localhost -rfbport 5900 -forever -shared -nopw -quiet -xrandr newfbsize
Restart=always
[Install]
WantedBy=multi-user.target
EOF
# One Chrome that is always open on the server's screen: 🖥 Desktop shows it (instead of an empty black
# screen), you can sign in to sites in it, and Claude drives this same Chrome through Playwright
# (--cdp-endpoint). Its control port listens on 127.0.0.1 only; the profile keeps your sign-ins.
cat > /etc/systemd/system/cg-browser.service <<EOF
[Unit]
Description=Claude Grid browser (Chrome on the server's screen)
After=cg-wm.service
Requires=cg-screen.service
[Service]
User=$U
Environment=DISPLAY=:99
Environment=HOME=$H
ExecStartPre=/bin/sleep 2
ExecStart=/usr/bin/google-chrome --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 --user-data-dir=$H/.config/cg-chrome --no-first-run --no-default-browser-check --start-maximized --disable-dev-shm-usage https://www.google.com
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/claude-grid.service <<EOF
[Unit]
Description=Claude Grid hub
After=network-online.target cg-screen.service
Wants=network-online.target
[Service]
User=$GU
WorkingDirectory=$GH
Environment=HOME=$GH
Environment=SHELL=/bin/bash
Environment=PATH=/usr/local/bin:/usr/bin:/bin
Environment=LANG=C.UTF-8
Environment=DISPLAY=:99
Environment=CLAUDE_GRID_SESSION_USER=$U
Environment=CLAUDE_GRID_SESSION_HOME=$H
Environment=CLAUDE_GRID_SHARED_DIR=$SHARED
Environment=CLAUDE_GRID_HUB=1
Environment=CLAUDE_GRID_BROWSER=1
Environment="CLAUDE_GRID_MACHINE=$GRID_NAME"
ExecStart=/usr/bin/node $APP/server.js
Restart=always
RestartSec=2
KillMode=mixed
# Out of memory: stop only the process using too much (a session's runaway Chromes), not every session.
# Sessions + hub get at most 88% of memory (slowed down from 80%), so the rest of the server keeps running.
OOMPolicy=continue
MemoryHigh=80%
MemoryMax=88%
[Install]
WantedBy=multi-user.target
EOF

# Swap: with none, running out of memory killed at once (2027-01-01: a session's Chromes filled 24 GB twice).
if [ -z "$(swapon --show=NAME --noheadings)" ] && [ ! -e /swapfile ]; then
  fallocate -l 8G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile || true
fi
[ -e /swapfile ] && ! grep -q '^/swapfile ' /etc/fstab && echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/60-claude-grid-swap.conf && sysctl -q -p /etc/sysctl.d/60-claude-grid-swap.conf || true

if [ "$CF_TUNNEL" = 1 ]; then
# Behind Cloudflare Tunnel: Cloudflare does HTTPS; Caddy listens on localhost only.
# Caddy always sends X-Forwarded-For, so the hub never mistakes tunnel traffic for a
# direct local connection (isLocalDirect). The real visitor IP (for the login lock)
# comes from Cloudflare's Cf-Connecting-Ip, trusted only from cloudflared on 127.0.0.1.
cat > /etc/caddy/Caddyfile <<EOF
{
	servers {
		trusted_proxies static 127.0.0.1/32 ::1/128
		client_ip_headers Cf-Connecting-Ip
	}
}
:8080 {
	bind 127.0.0.1
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	reverse_proxy 127.0.0.1:7681 {
		header_up X-Forwarded-For {client_ip}
		header_up X-Forwarded-Proto https
	}
	handle_errors 502 503 {
		header Content-Type "text/html; charset=utf-8"
		respond "<!doctype html><meta name=viewport content='width=device-width'><meta http-equiv=refresh content=3><body style='font:17px -apple-system,sans-serif;text-align:center;padding:60px 20px;background:#16191e;color:#d7dae0'><p>Claude Grid is restarting (probably an update).</p><p style='color:#7d8590'>This page reloads by itself in a moment.</p>" 503
	}
}
EOF
else
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	reverse_proxy 127.0.0.1:7681
	handle_errors 502 503 {
		header Content-Type "text/html; charset=utf-8"
		respond "<!doctype html><meta name=viewport content='width=device-width'><meta http-equiv=refresh content=3><body style='font:17px -apple-system,sans-serif;text-align:center;padding:60px 20px;background:#16191e;color:#d7dae0'><p>Claude Grid is restarting (probably an update).</p><p style='color:#7d8590'>This page reloads by itself in a moment.</p>" 503
	}
}
EOF
fi
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || die "Caddy config is invalid: caddy validate --config /etc/caddy/Caddyfile"

# ---------- updates from the hub page ----------
# The hub's "Update server" button writes $GDATA/update-request; this path unit then runs the root helper,
# which installs the newest published release of the repository in $APP/package.json (see server-update.sh).
install -m 755 -o root -g root "$APP/server-update.sh" /usr/local/sbin/claude-grid-update
mkdir -p /var/lib/claude-grid-update && chmod 755 /var/lib/claude-grid-update
cat > /etc/systemd/system/claude-grid-update.service <<UNIT
[Unit]
Description=Claude Grid - update to the newest release (asked for on the hub page)
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/claude-grid-update
TimeoutStartSec=30min
UNIT
cat > /etc/systemd/system/claude-grid-update.path <<UNIT
[Unit]
Description=Claude Grid - watch for "update now" from the hub page
[Path]
PathExists=$GDATA/update-request
[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now claude-grid-update.path >/dev/null 2>&1 || true
systemctl enable --now cg-screen cg-wm cg-vnc claude-grid
systemctl restart claude-grid   # the new version (sessions are saved and resume)
systemctl restart cg-wm cg-vnc 2>/dev/null || true   # desktop + screen sharing with their current settings (Chrome keeps running)
systemctl enable cg-browser >/dev/null 2>&1; systemctl restart cg-browser
sleep 4; curl -fs http://127.0.0.1:9222/json/version >/dev/null && ok "Browser running on the server's screen" || printf '\033[1;33m! The browser did not start yet: journalctl -u cg-browser\033[0m\n'
systemctl reload caddy 2>/dev/null || systemctl restart caddy   # reload: no dropped connections

# ---------- Cloudflare Tunnel (optional) ----------
if [ "$CF_TUNNEL" = 1 ]; then
  say "Connecting the server to Cloudflare (Tunnel)"
  if ! command -v cloudflared >/dev/null; then
    mkdir -p --mode=0755 /usr/share/keyrings
    curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
    echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' > /etc/apt/sources.list.d/cloudflared.list
    apt-get update -y && apt-get install -y cloudflared
  fi
  CFD=/root/.cloudflared
  if [ ! -f "$CFD/cert.pem" ]; then
    printf '\n\033[1;33mOpen the link below in your browser, choose your domain and click Authorize:\033[0m\n'
    cloudflared tunnel login || die "Cloudflare login failed"
  fi
  TNAME=claude-grid
  cloudflared tunnel info "$TNAME" >/dev/null 2>&1 || cloudflared tunnel create "$TNAME" >/dev/null
  TID="$(cloudflared tunnel list --name "$TNAME" -o json | python3 -c 'import sys,json; print(json.load(sys.stdin)[0]["id"])')"
  [ -n "$TID" ] || die "Could not create the Cloudflare tunnel"
  mkdir -p /etc/cloudflared
  if [ -f "$CFD/$TID.json" ]; then install -m 600 "$CFD/$TID.json" "/etc/cloudflared/$TID.json"; fi
  [ -f "/etc/cloudflared/$TID.json" ] || die "Tunnel '$TNAME' exists but its key isn't on this server. Delete it in Cloudflare (Networks → Tunnels) and run again."
  # 🔗 the hub + its dev links (claude-grid-link keeps them in /etc/claude-grid/dev-links; an update keeps them)
  install -m 755 -o root -g root "$APP/server-link.sh" /usr/local/sbin/claude-grid-link
  /usr/local/sbin/claude-grid-link render "$TID" "$DOMAIN" > /etc/cloudflared/config.yml.new
  # Point the domain at the tunnel (replaces the old A record)
  cloudflared tunnel route dns --overwrite-dns "$TID" "$DOMAIN"
  [ -f /etc/systemd/system/cloudflared.service ] || cloudflared service install >/dev/null 2>&1
  systemctl enable cloudflared >/dev/null 2>&1
  # restart the tunnel only when its settings changed (a restart drops every connection)
  if cmp -s /etc/cloudflared/config.yml.new /etc/cloudflared/config.yml && systemctl is-active --quiet cloudflared; then
    rm /etc/cloudflared/config.yml.new
  else
    mv /etc/cloudflared/config.yml.new /etc/cloudflared/config.yml; systemctl restart cloudflared
  fi
  ok "Tunnel '$TNAME' → https://$DOMAIN"
fi

# ---------- firewall ----------
# SSH: open it only if there's no SSH rule yet. If you limited SSH to your own IP
# (see SERVER-SETUP.md), an update must not quietly open it to everyone again.
if ufw show added 2>/dev/null | grep -qE "OpenSSH|port 22( |$)|^ufw allow 22(/tcp)?$"; then
  ok "Keeping your SSH firewall rule"
else
  ufw allow OpenSSH >/dev/null
fi
if [ "$CF_TUNNEL" = 1 ]; then
  say "Turning on the firewall (SSH only; web traffic arrives through the tunnel)"
  ufw delete allow 80/tcp >/dev/null 2>&1 || true
  ufw delete allow 443/tcp >/dev/null 2>&1 || true
else
  say "Turning on the firewall (SSH, HTTP, HTTPS only)"
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
fi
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
if [ "$HTTPS_OK" != 1 ]; then
  if [ "$CF_TUNNEL" = 1 ]; then
    printf '\n\033[1;33m! https://%s is not reachable yet. See: journalctl -u cloudflared -n 30\033[0m\n' "$DOMAIN"
  else
    printf '\n\033[1;33m! https://%s is not reachable yet. Check that the domain points to %s,\n  then see: journalctl -u caddy -n 30\033[0m\n' "$DOMAIN" "$PUBIP"
  fi
fi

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

  The server's desktop (Claude's Chrome, terminal, files) is in Claude Grid under 🖥 Desktop.
  Useful commands:  systemctl status claude-grid   |   journalctl -u claude-grid -f
=====================================================================
EOF
