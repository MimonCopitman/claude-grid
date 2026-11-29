# AGENTS.md

All rules, architecture notes, testing steps and do/don't lists for this project are in
**[CLAUDE.md](CLAUDE.md)**. Read it fully before making changes.

Quick summary:
- Plain Node + xterm.js + Electron, no build step. Main files: `server.js`, `public/app.js`, `electron/main.js`.
- Test without a Claude account using `dev/fake-claude.sh` (`CLAUDE_GRID_CMD=…`).
- Never weaken the security rules (localhost-only server, token/login checks, hashed secrets).
- Bump `package.json` version for every delivery; the owner installs with `./install-app.sh`.
