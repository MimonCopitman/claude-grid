#!/usr/bin/env bash
# =====================================================================
# Move your projects from this Mac to your Claude Grid hub (run on the Mac; you need SSH access to the server).
#
#   bash hub-move.sh key      root@203.0.113.7                       the hub's SSH key (add it to GitHub/Bitbucket)
#   bash hub-move.sh project  root@203.0.113.7 ~/code/myapp [name] [file…]
#                                                                    the project, its .env files and Claude's
#                                                                    conversations → /home/claude/projects/<name>
#   bash hub-move.sh db       root@203.0.113.7 ~/code/myapp <service> [name]
#                                                                    copy a docker compose Postgres/MariaDB/MySQL
#                                                                    database (the hub's old one is saved first)
#   bash hub-move.sh ports    root@203.0.113.7 <name>…               give clashing docker ports new numbers, on the
#                                                                    hub only (from 18000 up; not in git)
#   bash hub-move.sh servers  root@203.0.113.7 <ssh alias|user@host>… let the hub's sessions SSH to your servers
#   bash hub-move.sh servers  root@203.0.113.7 --remove <…>          … and take that away again
#
# Nothing is started on the hub: run a project there when you work on it. Secrets (.env) go from the Mac to the
# server over SSH and are never printed. Big copies are speed-limited (HUB_BWLIMIT in KB/s, default 3000, 0 = no
# limit) so your internet stays usable. Guide: SERVER-SETUP.md → "Move your projects to the server".
# =====================================================================
set -euo pipefail

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m! %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
usage() { sed -n '3,19p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 1; }

CMD="${1:-}"; T="${2:-}"
[ -n "$CMD" ] && [ -n "$T" ] || usage
shift 2
case "$T" in *[!A-Za-z0-9@._:-]*) die "That doesn't look like a server (example: root@203.0.113.7)";; esac
BW="${HUB_BWLIMIT:-3000}"
PROJECTS=/home/claude/projects

SSHO=(-T -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30)
rsh() { ssh "${SSHO[@]}" "$T" "$@"; }
# run a command on the hub as the sessions' user (claude), in its home
cl()  { rsh "cd / && sudo -n -u claude -H bash -c $(printf '%q' "$1")"; }

check_hub() {
  rsh true 2>/dev/null || die "Can't log in to $T over SSH. Test it with:  ssh $T"
  rsh 'sudo -n true' 2>/dev/null || die "$T needs root, or a user with sudo that doesn't ask for a password."
  rsh 'id claude >/dev/null 2>&1' || die "There's no Claude Grid hub on $T yet. Install it first:  bash hub.sh setup $T"
  cl "mkdir -p $PROJECTS"
}
clean_name() { printf '%s' "$1" | tr ' ' '-' | tr -cd 'A-Za-z0-9._-' | cut -c1-60; }
check_name() { case "$1" in ''|.*|*[!A-Za-z0-9._-]*) die "Use a simple name for the project on the hub (letters, digits, . _ -): $1";; esac; }
# Claude Code keeps a folder's conversations in ~/.claude/projects/<the path with every other character as ->
enc() { printf '%s' "$1" | sed 's#[^A-Za-z0-9]#-#g'; }

# ---------------------------------------------------------------------------------------------------------------
hub_key() {   # the hub's own SSH key (made once); prints the public half
  cl 'umask 077; mkdir -p ~/.ssh; test -f ~/.ssh/id_ed25519 || ssh-keygen -q -t ed25519 -N "" -C claude-grid-hub -f ~/.ssh/id_ed25519; cat ~/.ssh/id_ed25519.pub'
}

# ---------------------------------------------------------------------------------------------------------------
cmd_project() {
  [ $# -ge 1 ] || usage
  [ -d "$1" ] || die "No folder $1"
  local SRC NAME DST; SRC="$(cd "$1" && pwd)"; shift
  NAME="$(clean_name "${1:-$(basename "$SRC")}")"; [ $# -gt 0 ] && shift; check_name "$NAME"
  DST="$PROJECTS/$NAME"
  check_hub
  cd "$SRC"
  local SECRETS=""
  if git rev-parse --show-toplevel >/dev/null 2>&1 && [ "$(git rev-parse --show-toplevel)" = "$SRC" ]; then
    say "$NAME: checking git"
    git fetch -q origin 2>/dev/null || die "git fetch failed: can this Mac reach the repository?"
    local BR; BR="$(git branch --show-current)"; [ -n "$BR" ] || die "The folder isn't on a branch (detached HEAD). Check out a branch first."
    git rev-parse -q --verify "@{u}" >/dev/null || die "Branch $BR isn't on GitHub/Bitbucket yet. Push it first:  git push -u origin $BR"
    [ "$(git rev-list --count "@{u}..HEAD")" = 0 ] || die "This Mac has commits that aren't pushed. Push them first:  git push"
    local REMOTE DIRTY AT; REMOTE="$(git remote get-url origin)"
    DIRTY="$(git status --porcelain | wc -l | tr -d ' ')"
    if [ "$DIRTY" = 0 ]; then
      AT="$(git rev-parse "@{u}")"
      local B; B="$(git rev-list --count "HEAD..@{u}")"; [ "$B" = 0 ] || echo "  this Mac is $B commit(s) behind: the hub gets the newest"
    else
      AT="$(git rev-parse HEAD)"; echo "  $DIRTY uncommitted change(s): they come along as they are (nothing is committed)"
    fi
    if cl "test -e '$DST'"; then
      cl "cd '$DST' && git rev-parse --git-dir >/dev/null 2>&1" || die "$DST already exists on the hub (not a git folder). Pick another name."
      [ -z "$(cl "cd '$DST' && git status --porcelain" </dev/null)" ] \
        || die "$DST is already on the hub and has changes there. Nothing was touched: commit or move them first."
      echo "  already on the hub, updating it"
    else
      # The Mac's remote may use an ~/.ssh/config alias the hub doesn't have (git@github-work:…): try it as it is,
      # then with the real host over SSH, then over HTTPS. HUB_REMOTE=<url> picks one yourself.
      local cands=() h p real
      if [ -n "${HUB_REMOTE:-}" ]; then cands=("$HUB_REMOTE"); else
        cands=("$REMOTE")
        if [[ "$REMOTE" =~ ^([^@/]+@)?([^:/]+):(.+)$ ]] && [[ "$REMOTE" != *://* ]]; then
          h="${BASH_REMATCH[2]}"; p="${BASH_REMATCH[3]}"
        elif [[ "$REMOTE" =~ ^ssh://([^@/]+@)?([^:/]+)(:[0-9]+)?/(.+)$ ]]; then
          h="${BASH_REMATCH[2]}"; p="${BASH_REMATCH[4]}"
        else h=""; fi
        if [ -n "$h" ]; then
          real="$(ssh -G "$h" 2>/dev/null | awk '$1=="hostname"{print $2}')"; real="${real:-$h}"
          [ "$real" != "$h" ] && cands+=("git@$real:$p")
          cands+=("https://$real/${p%.git}.git")
        fi
      fi
      local c cloned=""
      for c in "${cands[@]}"; do
        case "$c" in *[!A-Za-z0-9@._:/~+-]*) continue;; esac
        if cl "GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND='ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new' git clone -q --branch '$BR' '$c' '$DST'" 2>/dev/null </dev/null; then
          cloned="$c"; break; fi
        cl "rm -rf '$DST'" </dev/null
      done
      [ -n "$cloned" ] || die "The hub can't read $REMOTE. Give it access to your repositories first (SERVER-SETUP.md →
  \"Git on the server\"), or name the address yourself: HUB_REMOTE=<url> bash $0 project …"
      echo "  cloned from $cloned"
    fi
    cl "cd '$DST' && git fetch -q origin && git reset -q --hard '$AT'" </dev/null || die "The hub couldn't get commit ${AT:0:8}."
    local EMAIL UNAME; EMAIL="$(git config user.email || true)"; UNAME="$(git config user.name || true)"
    case "$EMAIL" in *[!A-Za-z0-9@._+-]*) EMAIL="";; esac
    [ -n "$EMAIL" ] && cl "cd '$DST' && git config user.email '$EMAIL'" </dev/null
    [ -n "$UNAME" ] && printf '%s' "$UNAME" | cl "cd '$DST' && git config user.name \"\$(cat)\""
    if [ "$DIRTY" != 0 ]; then
      if [ -n "$(git diff HEAD --name-only)" ]; then
        git diff --binary HEAD | cl "cd '$DST' && git apply --whitespace=nowarn" || die "Couldn't bring the uncommitted changes over."
      fi
      local UNTR; UNTR="$(git ls-files --others --exclude-standard)"
      [ -n "$UNTR" ] && printf '%s\n' "$UNTR" | tr '\n' '\0' | COPYFILE_DISABLE=1 tar --null -T - -czf - | cl "cd '$DST' && tar -xzf - 2>/dev/null"
      [ "$DIRTY" = "$(cl "cd '$DST' && git status --porcelain | wc -l" </dev/null | tr -d ' ')" ] \
        || die "The changes on the hub don't match this Mac's. Compare with  git status  in both places."
    fi
    ok "$BR @ ${AT:0:8}"
    # .env files git ignores (not inside node_modules/vendor), plus the ones you named
    SECRETS="$(git ls-files --others --ignored --exclude-standard --directory 2>/dev/null \
      | grep -E '(^|/)\.env(\.[^/]*)?$' | grep -vE '(^|/)(node_modules|vendor)/|\.example$' || true)"
  else
    say "$NAME: not a git folder, copying it as it is (without node_modules, vendor, .venv)"
    cl "test -e '$DST'" </dev/null && die "$DST already exists on the hub. Pick another name."
    cl "command -v rsync >/dev/null" </dev/null || die "rsync is missing on the server:  ssh $T 'apt-get install -y rsync'"
    echo "  size: $(du -sh . 2>/dev/null | cut -f1)  (limited to ${BW} KB/s; HUB_BWLIMIT=0 for full speed)"
    local bwo=(); [ "$BW" != 0 ] && bwo=(--bwlimit="$BW")
    cl "mkdir -p '$DST'" </dev/null
    rsync -a "${bwo[@]}" --exclude node_modules --exclude vendor --exclude .venv --exclude .DS_Store \
      -e "ssh ${SSHO[*]}" --rsync-path="sudo -n -u claude rsync" ./ "$T:$DST/" || die "The copy stopped. Run the same command again: it continues where it stopped."
    ok "copied ($(cl "find '$DST' -type f | wc -l" </dev/null | tr -d ' ') files)"
  fi

  say "secrets and local settings"
  local f n=0
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ -f "$f" ] || { echo "  (no $f)"; continue; }
    case "$f" in /*|*..*) echo "  skipped $f (use a path inside the folder)"; continue;; esac
    cl "cd '$DST' && mkdir -p \"\$(dirname $(printf '%q' "$f"))\" && umask 077 && cat > $(printf '%q' "$f") && chmod 600 $(printf '%q' "$f")" < "$f"
    [ "$(shasum -a 256 < "$f" | cut -c1-64)" = "$(cl "sha256sum < '$DST'/$(printf '%q' "$f")" </dev/null | cut -c1-64)" ] || die "$f differs after copying"
    echo "  copied $f"; n=$((n+1))
  done < <(printf '%s\n' $SECRETS "$@")
  [ $n -gt 0 ] || echo "  none"

  say "Claude's conversations and memory for this folder"
  local d E H c=0
  while IFS= read -r d; do
    E="$(enc "$d")"; [ -d "$HOME/.claude/projects/$E" ] || continue
    H="$(enc "$DST${d#"$SRC"}")"
    COPYFILE_DISABLE=1 tar -C "$HOME/.claude/projects/$E" -czf - . \
      | cl "D=\$HOME/.claude/projects/$H; mkdir -p -m 700 \$D && tar -xzf - -C \$D --no-same-owner 2>/dev/null"
    echo "  ${d#"$SRC"}/: $(find "$HOME/.claude/projects/$E" -maxdepth 1 -name '*.jsonl' | wc -l | tr -d ' ') conversation(s)"; c=$((c+1))
  done < <(printf '%s\n' "$SRC"; find "$SRC" -mindepth 1 -maxdepth 2 -type d \( -name node_modules -o -name vendor -o -name .git -o -name .venv \) -prune -o -mindepth 1 -maxdepth 2 -type d -print)
  [ $c -gt 0 ] || echo "  none for this folder"

  ok "$NAME is on the hub: $DST"
  cat <<EOF

  Next: in Claude Grid, + New session → Machine: Server → folder projects/$NAME. Its earlier conversations are
  listed there: pick one to continue it. The first time, Claude asks "Trust this folder?" (answer it yourself).
  Then close the same session on this Mac. Nothing was started on the hub.
EOF
}

# ---------------------------------------------------------------------------------------------------------------
cmd_db() {
  [ $# -ge 2 ] || usage
  [ -d "$1" ] || die "No folder $1"
  local SRC SVC NAME DST; SRC="$(cd "$1" && pwd)"; SVC="$2"; NAME="$(clean_name "${3:-$(basename "$SRC")}")"; check_name "$NAME"
  case "$SVC" in *[!A-Za-z0-9._-]*) die "Unexpected service name: $SVC";; esac
  DST="$PROJECTS/$NAME"
  check_hub
  cl "test -d '$DST'" </dev/null || die "$NAME isn't on the hub yet. First:  bash $0 project $T $SRC"
  cd "$SRC"
  export COMPOSE_PROFILES='*'
  hdc() { cl "cd '$DST' && COMPOSE_PROFILES='*' docker compose $1"; }
  docker compose ps >/dev/null 2>&1 || die "No docker compose project in $SRC (or Docker isn't running on this Mac)."
  say "$NAME: database service $SVC"
  local macwas hubwas
  macwas="$(docker compose ps --status running --services 2>/dev/null | grep -qx "$SVC" && echo up || echo down)"
  hubwas="$(hdc "ps --status running --services" 2>/dev/null </dev/null | grep -qx "$SVC" && echo up || echo down)"
  docker compose up -d --no-deps "$SVC" >/dev/null 2>&1 || die "Couldn't start $SVC on this Mac."
  hdc "up -d --no-deps $SVC" >/dev/null 2>&1 </dev/null || die "Couldn't start $SVC on the hub. Try it there:  docker compose up $SVC"
  local kind; kind="$(docker compose exec -T "$SVC" sh -c 'if command -v pg_dump >/dev/null; then echo pg; elif command -v mariadb-dump >/dev/null || command -v mysqldump >/dev/null; then echo my; else echo none; fi' 2>/dev/null | tr -d '\r' | head -1)"
  local STAMP; STAMP="$(date +%F-%H%M)"; local BK="~/backups/$NAME-$SVC-hub-before-copy-$STAMP"
  local m h
  # Every command below runs *inside* the containers, with the database's own user/password from their environment
  # (never on a command line here, never printed).
  if [ "$kind" = pg ]; then
    local PGU='U="${POSTGRES_USER:-postgres}"; D="${POSTGRES_DB:-$U}"'
    local i; for i in $(seq 1 40); do docker compose exec -T "$SVC" sh -c "$PGU; pg_isready -q -U \"\$U\"" 2>/dev/null && break; sleep 2; done
    for i in $(seq 1 60); do hdc "exec -T $SVC sh -c $(printf '%q' "$PGU; pg_isready -q -U \"\$U\"")" 2>/dev/null </dev/null && break; sleep 3; done
    say "saving the hub's current database first ($BK.dump)"
    cl "umask 077; mkdir -p ~/backups; cd '$DST' && COMPOSE_PROFILES='*' docker compose exec -T $SVC sh -c $(printf '%q' "$PGU; pg_dump -U \"\$U\" -Fc \"\$D\"") > $BK.dump" </dev/null \
      || die "Couldn't save the hub's database: nothing was changed."
    say "copying (replaced in one transaction: if it fails, the hub's database stays as it was)"
    docker compose exec -T "$SVC" sh -c "$PGU; pg_dump -U \"\$U\" -Fc --no-owner \"\$D\"" \
      | hdc "exec -T $SVC sh -c $(printf '%q' "$PGU; pg_restore -U \"\$U\" -d \"\$D\" --clean --if-exists --no-owner --single-transaction")" \
      || warn "pg_restore reported problems (see above)"
    local CNT="$PGU; psql -U \"\$U\" -d \"\$D\" -At -c \"select format('select %L, count(*) from %I.%I;', schemaname||'.'||relname, schemaname, relname) from pg_stat_user_tables order by 1\" | psql -U \"\$U\" -d \"\$D\" -At"
    m="$(docker compose exec -T "$SVC" sh -c "$CNT" 2>/dev/null | tr -d '\r')"
    h="$(hdc "exec -T $SVC sh -c $(printf '%q' "$CNT")" 2>/dev/null </dev/null | tr -d '\r')"
  elif [ "$kind" = my ]; then
    local IN='p="${MARIADB_ROOT_PASSWORD:-${MYSQL_ROOT_PASSWORD:-}}"; c=$(command -v mariadb || command -v mysql); d=$(command -v mariadb-dump || command -v mysqldump)'
    local READY="$IN; \"\$c\" -uroot -p\"\$p\" -e 'select 1' >/dev/null 2>&1"
    local i; for i in $(seq 1 60); do docker compose exec -T "$SVC" sh -c "$READY" && break; sleep 2; done
    for i in $(seq 1 60); do hdc "exec -T $SVC sh -c $(printf '%q' "$READY")" </dev/null && break; sleep 3; done
    local DBS; DBS="$(docker compose exec -T "$SVC" sh -c "$IN; \"\$c\" -uroot -p\"\$p\" -N -e \"select schema_name from information_schema.schemata where schema_name not in ('mysql','information_schema','performance_schema','sys')\"" | tr -d '\r' | tr '\n' ' ')"
    [ -n "${DBS// /}" ] || die "No databases found in $SVC on this Mac (does it use MARIADB_ROOT_PASSWORD / MYSQL_ROOT_PASSWORD?)."
    case "$DBS" in *[!A-Za-z0-9_\ -]*) die "Unexpected database names: $DBS";; esac
    echo "  databases: $DBS"
    say "saving the hub's current databases first ($BK.sql.gz)"
    cl "umask 077; mkdir -p ~/backups; cd '$DST' && COMPOSE_PROFILES='*' docker compose exec -T $SVC sh -c $(printf '%q' "$IN; \"\$d\" -uroot -p\"\$p\" --all-databases --single-transaction --routines --events 2>/dev/null") | gzip > $BK.sql.gz" </dev/null \
      || die "Couldn't save the hub's databases: nothing was changed."
    say "copying"
    docker compose exec -T "$SVC" sh -c "$IN; \"\$d\" -uroot -p\"\$p\" --single-transaction --routines --events --triggers --add-drop-database --databases $DBS" \
      | gzip | cl "cd '$DST' && gunzip | COMPOSE_PROFILES='*' docker compose exec -T $SVC sh -c $(printf '%q' "$IN; \"\$c\" -uroot -p\"\$p\"")" \
      || warn "the import reported problems (see above)"
    local Q="select concat('select ''', table_schema, '.', table_name, ''', count(*) from \`', table_schema, '\`.\`', table_name, '\`;') from information_schema.tables where table_type='BASE TABLE' and table_schema in ('$(echo $DBS | sed "s/ /','/g")') order by 1"
    local CNT="$IN; \"\$c\" -uroot -p\"\$p\" -N -e \"\$Q\" | \"\$c\" -uroot -p\"\$p\" -N"
    m="$(docker compose exec -T -e Q="$Q" "$SVC" sh -c "$CNT" | tr -d '\r')"
    h="$(printf '%s' "$Q" | cl "cd '$DST' && COMPOSE_PROFILES='*' docker compose exec -T -e Q=\"\$(cat)\" $SVC sh -c $(printf '%q' "$CNT")" | tr -d '\r')"
  else
    die "$SVC doesn't look like Postgres, MariaDB or MySQL."
  fi
  local tables; tables="$(printf '%s\n' "$m" | grep -c . || true)"
  if [ -n "$m" ] && [ "$m" = "$h" ]; then ok "the hub matches this Mac: $tables tables, the same number of rows in each"
  else warn "the row counts differ between this Mac and the hub (the hub's earlier database is in $BK…)"; fi
  [ "$macwas" = down ] && docker compose stop "$SVC" >/dev/null 2>&1
  [ "$hubwas" = down ] && hdc "stop $SVC" >/dev/null 2>&1 </dev/null
  true
}

# ---------------------------------------------------------------------------------------------------------------
cmd_ports() {
  [ $# -ge 1 ] || usage
  check_hub
  local dirs="" n; for n in "$@"; do check_name "$n"; dirs="$dirs $PROJECTS/$n"; done
  cl "COMPOSE_PROFILES='*' python3 - $dirs" <<'PY'
# For each project (in the order given: earlier ones keep their ports), every port it publishes that is below 1024,
# belongs to the hub, or is already taken gets a free number from 18000 up. The change goes into a file git doesn't
# see (.git/info/exclude): docker-compose.override.yml, or compose.hub.yml + COMPOSE_FILE in .env when the project
# already tracks an override file. The Mac keeps the project's own ports.
import json, os, subprocess, sys
HUB = {22, 53, 2019, 5900, 7681, 8080, 9222, 9339, *range(20241, 20246)}
def listening():
    out = subprocess.run(['ss', '-ltnH'], capture_output=True, text=True).stdout
    return {int(l.split()[3].rsplit(':', 1)[1]) for l in out.splitlines() if l.split()}
taken, nxt = set(HUB), [18000]
def free():
    while nxt[0] in taken or nxt[0] in listening(): nxt[0] += 1
    taken.add(nxt[0]); return nxt[0]
MAIN = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']
for d in sys.argv[1:]:
    name = os.path.basename(d)
    if not os.path.isdir(d): print(f'{name}: not on the hub'); continue
    os.chdir(d)
    main = next((f for f in MAIN if os.path.exists(f)), None)
    if not main: print(f'{name}: no docker compose file'); continue
    base, ext = main.rsplit('.', 1); ovr = f'{base}.override.{ext}'
    tracked = os.path.exists(ovr) and subprocess.run(['git', 'ls-files', '--error-unmatch', ovr], capture_output=True).returncode == 0
    hubfile = 'compose.hub.yml' if tracked else ovr
    if os.path.exists(hubfile) and not open(hubfile).read().startswith('# hub-only'):
        print(f'{name}: {hubfile} exists and is the project\'s own, skipped'); continue
    files = [main] + ([ovr] if tracked else [])
    moved = os.path.exists(hubfile) and hubfile == ovr
    if moved: os.rename(hubfile, hubfile + '.old')       # read the project's own ports, not ours
    try:
        r = subprocess.run(['docker', 'compose', *sum([['-f', f] for f in files], []), 'config', '--format', 'json'],
                           capture_output=True, text=True)
    finally:
        if moved: os.rename(hubfile + '.old', hubfile)
    if r.returncode: print(f'{name}: docker compose config failed: {r.stderr.strip()[:200]}'); continue
    cfg, changes, svcs = json.loads(r.stdout), [], {}
    for sname, s in sorted(cfg.get('services', {}).items()):
        ports, changed = [], False
        for p in s.get('ports') or []:
            pub, tgt, proto, ip = p.get('published'), p.get('target'), p.get('protocol', 'tcp'), p.get('host_ip')
            pre = f'{ip}:' if ip else ''
            if not pub: ports.append(f'"{tgt}/{proto}"'); continue
            pub = int(str(pub).split('-')[0])
            if pub < 1024 or pub in taken:
                new = free(); changes.append(f'{sname} {pub}→{new}'); pub = new; changed = True
            else: taken.add(pub)
            ports.append(f'"{pre}{pub}:{tgt}/{proto}"')
        if changed: svcs[sname] = ports
    if not svcs:
        if os.path.exists(hubfile) and open(hubfile).read().startswith('# hub-only'): os.remove(hubfile)
        print(f'{name}: all ports free, nothing changed'); continue
    with open(hubfile, 'w') as f:
        f.write('# hub-only (Claude Grid): ports moved on the hub because they clash with another project or the hub.\n')
        f.write('# Not in git (.git/info/exclude). The Mac keeps the project\'s own ports.\nservices:\n')
        for sname, ports in svcs.items():
            f.write(f'  {sname}:\n    ports: !override\n' + ''.join(f'      - {p}\n' for p in ports))
    if os.path.isdir('.git'):
        ex = '.git/info/exclude'; cur = open(ex).read() if os.path.exists(ex) else ''
        if hubfile not in cur.split('\n'): open(ex, 'a').write(('' if cur.endswith('\n') or not cur else '\n') + hubfile + '\n')
    if hubfile == 'compose.hub.yml' and not os.path.isdir('.env'):
        lines = open('.env').read().splitlines() if os.path.isfile('.env') else []
        lines = [l for l in lines if not l.startswith('COMPOSE_FILE=')] + ['COMPOSE_FILE=' + ':'.join(files + ['compose.hub.yml'])]
        open('.env', 'w').write('\n'.join(lines) + '\n')
    print(f'{name}: ' + ', '.join(changes) + f'  ({hubfile})')
PY
}

# ---------------------------------------------------------------------------------------------------------------
cmd_servers() {
  local remove=0; [ "${1:-}" = "--remove" ] && { remove=1; shift; }
  [ $# -ge 1 ] || die "Name the servers: aliases from ~/.ssh/config, or user@address. Example: bash $0 servers $T web1 root@198.51.100.4"
  check_hub
  local PUB BODY FROM
  PUB="$(hub_key | tail -1)"; BODY="$(printf '%s' "$PUB" | awk '{print $2}')"
  [ -n "$BODY" ] || die "Couldn't read the hub's SSH key."
  # the key only works when it comes from the hub's own public addresses (from="…"), so a leaked copy is useless
  FROM="${HUB_FROM:-$(rsh "ip -o addr show scope global" | awk '{split($4,a,"/"); print a[1]}' \
    | grep -vE '^(10\.|127\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.|f[cd]|fe80)' | paste -sd, -)}"
  case "$FROM" in ''|*[!0-9a-fA-F.:,]*) die "Couldn't find the hub's public address. Name it: HUB_FROM=203.0.113.7 bash $0 servers …";; esac
  local a hn us po kh
  for a in "$@"; do
    case "$a" in *[!A-Za-z0-9@._-]*) echo "✗ $a: unexpected name, skipped"; continue;; esac
    hn="$(ssh -G "$a" 2>/dev/null | awk '$1=="hostname"{print $2}')"; us="$(ssh -G "$a" 2>/dev/null | awk '$1=="user"{print $2}')"; po="$(ssh -G "$a" 2>/dev/null | awk '$1=="port"{print $2}')"
    if [[ "$a" == *@* ]]; then us="${a%@*}"; hn="${a#*@}"; po=22
    elif [ "$hn" = "$a" ]; then echo "✗ $a: not an alias in ~/.ssh/config (or write user@address), skipped"; continue; fi
    say "$a ($us@$hn:$po)"
    if [ $remove = 1 ]; then
      ssh "${SSHO[@]}" "$a" "test -f ~/.ssh/authorized_keys && grep -vF '$BODY' ~/.ssh/authorized_keys > ~/.ssh/.ak.tmp; cat ~/.ssh/.ak.tmp > ~/.ssh/authorized_keys; rm -f ~/.ssh/.ak.tmp" </dev/null \
        && ok "the hub's key is removed from $a" || echo "  ✗ couldn't reach $a from this Mac"
      continue
    fi
    if ssh "${SSHO[@]}" "$a" "umask 077; mkdir -p ~/.ssh; touch ~/.ssh/authorized_keys; grep -qF '$BODY' ~/.ssh/authorized_keys || echo 'from=\"$FROM\" $PUB' >> ~/.ssh/authorized_keys" </dev/null; then
      ok "hub key added on the server (it only works from the hub)"
    else echo "  ✗ couldn't log in to $a from this Mac, skipped"; continue; fi
    # the hub gets the same name, and the server's fingerprint from this Mac (so it never has to guess "trust this host?")
    kh="$( { ssh-keygen -F "$hn" 2>/dev/null; [ "$po" != 22 ] && ssh-keygen -F "[$hn]:$po" 2>/dev/null; } | grep -v '^#' \
      | awk -v h="$hn" -v p="$po" 'NF>=3{ $1 = (p=="22" ? h : "["h"]:"p); print }' || true)"
    printf '%s\n' "$kh" | cl "umask 077; mkdir -p ~/.ssh; touch ~/.ssh/config ~/.ssh/known_hosts
      case '$a' in *@*) ;; *) grep -qx 'Host $a' ~/.ssh/config || printf '\nHost $a\n  HostName $hn\n  User $us\n  Port $po\n  IdentityFile ~/.ssh/id_ed25519\n  IdentitiesOnly yes\n' >> ~/.ssh/config;; esac
      while IFS= read -r l; do [ -n \"\$l\" ] && { grep -qxF \"\$l\" ~/.ssh/known_hosts || echo \"\$l\" >> ~/.ssh/known_hosts; }; done"
    [ -n "$kh" ] && ok "name + fingerprint on the hub" || warn "no fingerprint for $hn in this Mac's known_hosts: the hub asks once"
    if cl "ssh -o BatchMode=yes -o ConnectTimeout=10 $a true" 2>/dev/null </dev/null; then ok "the hub can log in:  ssh $a"
    else echo "  ✗ the hub can't log in yet: a firewall in front of the server probably allows SSH only from your own address."
         echo "    Add the hub's address ($FROM) to that firewall's SSH rule (SERVER-SETUP.md → \"Your own servers\")."; fi
  done
}

case "$CMD" in
  key)     check_hub; say "The hub's SSH key (public: safe to copy)"; hub_key | tail -1
           echo; echo "  Add it to GitHub (Settings → SSH and GPG keys) or Bitbucket (Personal settings → SSH keys).";;
  project) cmd_project "$@" ;;
  db)      cmd_db "$@" ;;
  ports)   cmd_ports "$@" ;;
  servers) cmd_servers "$@" ;;
  *) usage ;;
esac
