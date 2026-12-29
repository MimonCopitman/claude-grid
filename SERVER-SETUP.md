# Setting up the Claude Grid server (Hub)

The server does two things:
1. **Runs Claude Code with a browser.** Claude can open websites, click, fill in forms and check what it built, and you can watch it live.
2. **Brings all your computers together.** Each Mac connects to it, and from an iPad (or any computer) you see **all** sessions in one place.

> Each Mac connects **out** to the server. Nothing is opened on the Mac, so it works even behind a VPN or firewall.

---

## 1. Create a cloud server (once, about 10 minutes)

Any provider with Ubuntu works. For example, **Hetzner Cloud** is inexpensive and reliable:

1. Sign up at hetzner.com/cloud and create a **Project**.
2. **Add Server**:
   - **Location:** any region close to you.
   - **Image:** Ubuntu 24.04.
   - **Type:** an **x86** server (not Arm), with **8 GB RAM** for several sessions with a browser. 4 GB is enough for one or two sessions.
   - **SSH key:** add yours if you have one. Otherwise you'll receive a root password by email.
3. Click **Create** and note the server's **IP address**.

## 2. Upload Claude Grid and run the installer

> **Shortcut:** from your Mac, `bash hub.sh setup root@1.2.3.4` does this whole step (download the newest release onto
> the server, run the installer) **and** step 5 for that Mac. `bash hub.sh connect root@1.2.3.4` connects another Mac;
> `bash hub.sh invite root@1.2.3.4 "Name"` prints a code for a Mac that can't log in to the server. The steps below are
> what it does, by hand.

Download the zip from GitHub (**Code → Download ZIP**, it's called `claude-grid-main.zip`).
Then in Terminal **on your Mac** (replace `1.2.3.4` with your server's address):

```bash
scp ~/Downloads/claude-grid-main.zip root@1.2.3.4:
ssh root@1.2.3.4
```

Then **on the server**:

```bash
apt-get install -y unzip
unzip -o claude-grid-main.zip
cd claude-grid-main
bash server-setup.sh
```

The script asks you to choose a **password** for the hub (at least 10 characters). You'll type it on your iPad and Mac. Installation takes about 5–10 minutes and ends by printing an address like:

```
https://1-2-3-4.sslip.io
```

That's your hub's address. It uses HTTPS with a real certificate, and you don't need to buy a domain.

**Your own domain (recommended).** Some internet providers block `sslip.io` addresses (for example, you see an
"access restricted by the authorities" page instead of the login). Then use a domain of your own:
1. Where your domain's DNS is managed, add an **A** record: name `grid`, value = the server's IP.
   On Cloudflare, set it to **DNS only** (grey cloud), not proxied.
2. On the server: `cd claude-grid-main && DOMAIN=grid.example.com bash server-setup.sh`

The server remembers the domain, so later updates (`bash server-setup.sh`) keep using it.

**Extra protection: Cloudflare Tunnel + Access (recommended if your domain is on Cloudflare).**
Nobody even sees the login page until Cloudflare has checked it's you (a code sent to your email).
The server then has no open web ports at all, only SSH.
1. On the server: `cd claude-grid-main && CF_TUNNEL=1 DOMAIN=grid.example.com bash server-setup.sh`
   It prints a Cloudflare link: open it, pick your domain, click **Authorize**. The script then
   connects the tunnel, points the domain at it (replacing the A record) and closes ports 80/443.
2. In Cloudflare **Zero Trust** (one.dash.cloudflare.com; Free plan) → **Access → Applications → Add → Self-hosted**:
   - App 1: domain `grid.example.com`, policy **Allow** → *Emails* → your email address.
     Session duration: e.g. 1 month (so the iPad doesn't ask every day).
   - App 2: domain `grid.example.com`, path `agent`, policy **Bypass** → *Everyone*.
     This is the Mac's background link to the hub; it can't do an email login, and it's still
     protected by the Mac's pairing code. The hub accepts only the exact address `/agent` there (a
     Mac's connection, nothing else), and blocks an address after 20 wrong pairing codes for 15 minutes.
3. Your hub password stays as a second lock behind Cloudflare.
4. **Even stronger (optional): a service token for the Macs.** Then `/agent` isn't open to the internet at
   all: Cloudflare lets through only connections that carry your token. Do it in this order:
   1. Update Claude Grid on each Mac (2.0.29 or newer).
   2. Zero Trust → **Access → Service credentials → Service Tokens → Create**, name it e.g.
      "Claude Grid Macs", duration *Non-expiring* (or 1 year). Copy the **Client ID** and **Client Secret**
      (the secret is shown only once).
   3. On each Mac: Claude Grid → **☁ Hub** → *Cloudflare service token* → paste both → **Connect**
      (leave the pairing code empty, it's kept). It should still say connected.
   4. Zero Trust → Access → Applications → App 2 (the `/agent` one) → its policy: change **Bypass / Everyone**
      to **Service Auth**, include **Service Token** → "Claude Grid Macs". Save.
   5. Check that each Mac's ☁ Hub still shows *connected*. If one says "Cloudflare Access refused this Mac",
      its token is missing or wrong.

The tunnel is remembered too: later updates keep it.

> On a brand-new server the installer may first say it's waiting for the server's first-boot setup.
> That's Ubuntu installing its own updates. It continues by itself after a few minutes.

## 3. On the iPad

1. Open the address in **Safari** and sign in with the password.
2. **Share → "Add to Home Screen"**. Claude Grid then opens full-screen, like an app.
3. On the iPad, Claude Grid opens in **Focus** mode: one terminal at a time with a **sessions list** on the left
   (☰ shows/hides it), swipe left or right to switch, and a key bar at the bottom (Esc, Tab, ⇧Tab, Ctrl-C, arrows, Paste).
   With a hardware keyboard everything works as usual.
   **On an iPhone** it works the same way (Safari → Share → Add to Home Screen): the app opens on the list of your
   sessions; tap one to open it, **‹ Sessions** (or a swipe in from the left edge) to go back, **⋯** for its actions,
   ⚙︎ for settings.

4. **Notifications while Claude Grid is closed:** in the home-screen app, tap **🔔** once and allow
   notifications. You get a test notification right away. From then on the iPad shows
   "*session* (*computer*): needs you" or "…: finished", even when the app is closed, but not while
   you're looking at Claude Grid. Tapping one opens that session. Hidden sessions only say
   "A hidden session needs you". Notifications travel end-to-end encrypted through Apple's push
   service and never contain terminal text. To turn them off: iPad **Settings → Notifications → Claude Grid**.

5. **Attach images and videos:** tap **📎** in the key bar and pick photos, screenshots or videos, or
   copy an image and tap **Paste**. The image goes to the computer that runs that session (the server,
   or your Mac through the hub), and its path appears in the prompt. Add your message and press ↩:
   Claude sees the image. iPad photos are converted to JPEG and big ones are shrunk to 2048 px.
   **Videos** (up to 95 MB) are sent as they are; tell Claude what to look for, and it takes frames out
   of the video with `ffmpeg` (installed on the server; on a Mac: `brew install ffmpeg`).
   Attached images are kept for 7 days in `~/.claude-grid/uploads` on that computer, never in your project.
   In a browser on a computer you can also paste (⌘V) or drop an image onto a terminal.

6. **Voice (🎤 talk, 🔊 listen):** speech-to-text uses OpenAI (`gpt-transcribe`, English and Hebrew, about $0.006 per
   minute). Create an API key at **platform.openai.com → API keys**, then on the hub page open **Settings → Voice**,
   paste it and press **Save**: it's checked with OpenAI, then stored only on the server (readable only by Claude Grid,
   mode 600) and never shown again. Every Mac connected to the hub uses this same key (their recordings go to the hub
   over their signed-in link); you don't add it on each Mac. **🎤** then appears in the key bar: tap, speak, tap **■**. The text appears in the
   prompt (not sent), so you can check it and press ↩. Only the recording goes to OpenAI; it is not stored or logged on
   the server. **Remove** in the same place deletes the key. (From a terminal instead:
   `ssh -t root@YOUR.SERVER.IP 'runuser -u cgrid -- env HOME=/var/lib/claude-grid node /opt/claude-grid/server.js set-voice-key'`.)
   **Read aloud** summaries of the server's own sessions are made by the server's Claude Code (Haiku) / Codex, signed in
   as the `claude` user, like the sessions themselves.

> **With Cloudflare Access:** the home-screen app keeps its own sign-in, separate from Safari, so it asks
> for the Cloudflare email code once by itself. When that sign-in expires, the app reloads and shows the
> Cloudflare page again. If it ever says "Sign-in needed", close the app (swipe it away) and open it again.
> The **Mac app** (Settings → Hub & machines → Sign in…) also has its own sign-in, separate from Chrome: the Cloudflare
> code and then the hub password, in the app's small sign-in window.

## 4. Sign Claude in on the server (once)

In Claude Grid: **+ New session**, set Machine to **Server** and pick a folder (the window lists your
open folders, folders where you used Claude before, and lets you browse; `~/projects` on the server).
Claude shows a sign-in link. Open it, sign in to your Claude account, and paste the code back into the terminal.

### Codex (optional)
The installer also puts OpenAI's **Codex** on the server. To use it: **+ New session**, Machine **Server**, pick
**Codex**, and a folder. The first time, Codex asks how to sign in: choose the **device code** option, open the link it
shows on your phone, sign in to your ChatGPT account and enter the code. The sign-in stays with the `claude` user.

## 5. Connect each Mac

1. In the hub: **💻 Machines → Add a Mac**. Give it a name (for example "MacBook Pro") and click **Create pairing code**.
2. On the Mac, in Claude Grid: **☁ Hub**. Paste the **hub address** and the **pairing code**, then click **Connect**.
3. That's it. The Mac's sessions appear in the hub, each labeled with the computer's name (💻 MacBook Pro).
4. To see **all** machines in the Mac app's window too: **Settings → Hub & machines → Sign in…** with the hub password (once per Mac).
   The window then shows every machine's sessions next to this Mac's own. A Mac that is only paired (no sign-in) never sees the others.

> Each Mac gets its own code. To disconnect a computer permanently: **💻 Machines → Remove**, and its code stops working.
> If a Mac is off or asleep, its terminals show grey with "offline" and reconnect on their own when it's back.

## 6. Move your projects to the server

Your projects, their settings and Claude's conversations about them can move from your Mac to the server, so you
continue the same conversations there (from the Mac, iPhone or iPad) while the Mac stays free. One script on the Mac does
the copying: **`hub-move.sh`** in this repository (or straight from GitHub:
`bash <(curl -fsSL https://raw.githubusercontent.com/MimonCopitman/claude-grid/main/hub-move.sh) …`).
It needs the same SSH access to the server as `hub.sh`. Replace `203.0.113.7` with your server everywhere below.

Projects live in `/home/claude/projects/<name>` on the server. **Nothing starts by itself there:** a project runs only
when you start it in a session, so a moved background worker (sending emails, SMS, spending API credits) never runs
twice, on the Mac and on the server.

### 6.1 Git on the server (once)

The server needs to read and push your repositories. The simplest way is the server's own SSH key:
```bash
bash hub-move.sh key root@203.0.113.7
```
It prints one line (the *public* key, safe to copy). Add it to **GitHub → Settings → SSH and GPG keys → New SSH key**,
and/or **Bitbucket → Personal settings → SSH keys**. From then on the server can use the same `git@…` addresses as
your Mac.
- The key gives the server what *your account* can do. To limit it to some repositories, add it as a **deploy key**
  (GitHub repository → Settings → Deploy keys, tick *Allow write access*) instead.
- A key can belong to only one GitHub account. For a second account (work and personal), open a **Plain terminal**
  session on the server and sign that account in over HTTPS: `gh auth login` (as root, once: `apt-get install -y gh`).

### 6.2 Move a project

On the Mac:
```bash
bash hub-move.sh project root@203.0.113.7 ~/code/myapp
```
What it does:
- **Git folder:** checks that every commit is pushed, then clones it on the server. If the Mac has uncommitted changes,
  they come along as they are (nothing is committed for you). If GitHub is ahead of the Mac, the server gets the newest.
  A remote that uses one of your `~/.ssh/config` names (like `git@github-work:…`) is tried with the real host too.
- **Not a git folder:** copies it as it is (without `node_modules`, `vendor`, `.venv`), speed-limited.
- **`.env` files** that git ignores are copied over SSH (mode 600, compared after copying, never printed). More files
  git ignores? Name them at the end: `… ~/code/myapp myapp config/local.json`.
- **Claude's conversations and memory** for that folder (and its subfolders) are copied, so you can continue them.
- A second name gives the project another name on the server: `… ~/code/myapp shop`.

Then in Claude Grid: **+ New session → Machine: Server →** folder `projects/myapp`. Its earlier conversations are
listed: pick one to continue it. The first time, Claude asks *"Trust this folder?"*. When it runs on the server, close
the same session on the Mac.

**Big folders:** copies are limited to about 3 MB/s, so your internet stays usable (and your hub doesn't look
"offline" while a big upload fills your connection). `HUB_BWLIMIT=10000 bash hub-move.sh …` is faster, `0` is no limit.
If a copy stops, run the same command again: it continues.

### 6.3 Databases (docker compose)

A project whose database runs in docker compose (Postgres, MariaDB or MySQL) can take its data along:
```bash
bash hub-move.sh db root@203.0.113.7 ~/code/myapp postgres        # the service's name in the compose file
```
The server's current database is saved first (`/home/claude/backups`), the copy replaces it, and the number of rows in
every table is compared at the end. Each side's database is started only for the copy and left as it was found.

### 6.4 Run it on the server

Docker on the server is "rootless": ports below 1024 don't work, and two projects can't use the same port. Give the
clashing ones new numbers on the server only (from 18000 up; in a file git ignores, so the Mac and the repository keep
the project's own):
```bash
bash hub-move.sh ports root@203.0.113.7 myapp shop      # earlier names keep their ports
```
Then in a session on the server: `docker compose up -d`. A website it serves opens in the server's own Chrome
(🖥 Desktop, or tap a localhost link). To open it on your Mac, iPhone or iPad too, give it a **dev link** (section
"Security", *Dev links*): as root, `claude-grid-link add myapp 18000` → `https://myapp-dev.<your domain>`.

### 6.5 Your own servers (SSH from the server's sessions)

Sessions on the server can SSH to your servers like your Mac does, with the server's own key (your Mac's keys are
never copied). On the Mac, name the servers (aliases from `~/.ssh/config`, or `user@address`):
```bash
bash hub-move.sh servers root@203.0.113.7 web1 db1 root@198.51.100.4
```
For each one it adds the server's key to that machine, **limited to the hub's own address** (`from="…"`: a stolen copy
of the key is useless anywhere else), gives the hub the same alias and the fingerprint your Mac already trusts, and tests
the login. `--remove` takes the access away: `bash hub-move.sh servers root@203.0.113.7 --remove web1`.

If the test says *"the hub can't log in yet"*, a firewall lets SSH in only from your own address. Add the hub's address
there, and run the same command again:
- **Cloud firewall** (Hetzner: *Firewalls → the firewall → the SSH rule (port 22) → Sources*; similar on other
  providers): add `203.0.113.7/32` next to your own address and save. Only the SSH rule: leave web rules as they are.
- **The server's own firewall** (ufw): `ufw allow from 203.0.113.7 to any port 22 proto tcp comment "claude-grid hub"`.

> Claude on the server still **asks before** every new command, also for `ssh`. Production servers are reachable from
> your sessions after this: give access only to the servers you want to work on from the server.

## 7. The server's desktop and Claude's browser

- **🖥 Desktop** (at the top; on the iPhone in ⚙︎) shows the server's screen: a small desktop with an
  **Applications** menu (terminal, files, text editor) and **Chrome**, which is always open.
  Claude uses this same Chrome (through Playwright), so sites you sign in to there stay signed in for Claude.
- Claude uses the browser automatically when you ask, for example: *"Open the site, go to the checkout page and check that the button works."*
- A **localhost link** (for example `http://localhost:3000`) printed in a session that runs on the **Server**
  opens in this Chrome when you tap it: localhost there means the server. (A localhost link from a session on
  one of your Macs only works on that Mac.)
- You can use it right away:
  - **Tap** = click · **long-press** or **two-finger tap** = right-click · **two fingers** = scroll · **pinch** = zoom the page.
  - **⌨︎ Keyboard** opens your iPad/iPhone keyboard (any language); a hardware keyboard works too (⌘ = Ctrl).
  - **Esc, Tab, ↩, ⌫** and **Ctrl / Alt** (tap Ctrl, then a letter: e.g. Ctrl then C).
  - **📋 Paste** pastes what you copied on your iPad/iPhone.
  - **Screen:** *fit this device* draws the server's screen at your device's size (sharp, readable);
    *bigger desktop* gives more room; *full 1440×900* is the classic size (best on a Mac).
  - **👁 Watch only** stops your taps and keys from reaching it (handy while Claude works).

## Security — what to know

**Claude on the server is walled off from the hub** (set up by the installer, nothing to do):
- Claude runs as the user `claude` with **no admin rights**. Claude Grid runs as a separate user
  (`cgrid`): Claude **can't read** the hub's password, logins, pairings or keys, and can't change
  Claude Grid's code (it belongs to root).
- Each terminal only gets a small "status" key: it can report "needs you / finished" for itself,
  nothing else. So a misled Claude on the server **can't reach your Macs** through the hub.
- **Open or Boxed, per session** (2.0.74, chosen in New session → Safety):
  - **Open** (the default) works like on a Mac: SSH to your servers, any website, dev servers the server's
    browser can open. Claude still **asks before** new commands, and a firewall for the `claude` user closes the
    hub's own services to sessions (its SSH, Caddy's admin port and internal entrance, cloudflared's metrics, the cloud
    "metadata" address).
  - **Boxed** turns on Claude Code's sandbox: commands can only change files in the project folder and only reach
    GitHub, Bitbucket, npm and PyPI. Use it for code you don't know or web research.
- Claude **always asks before acting**; the "skip permissions" mode is locked off server-wide.
- Git on the server uses **its own** SSH key or access tokens (section 6.1), never your Mac's keys.
- **Docker** (2.0.76): sessions can run `docker` and `docker compose`. It's "rootless" Docker: containers run as the
  sessions' user, so they can't take over the server, can't reach the hub's own services, and their ports stay **off the
  internet** (the firewall still lets nothing in). Open them in the server's own Chrome (🖥 Desktop, or a localhost link
  printed by a session). Ports below 1024 aren't available: use 8080 instead of 80.
- **Dev links** (2.0.77): a website running on the server can get a private address, `<name>-dev.<your domain>`, through
  the Cloudflare Tunnel, behind your Cloudflare sign-in. Once, in Cloudflare Zero Trust → Access → Applications: a
  self-hosted application for subdomain `*-dev` of your domain, with the same "owner only" policy as the hub. Then, as root
  on the server: `claude-grid-link add myapp 5173` (→ `https://myapp-dev.<domain>`), `claude-grid-link list`,
  `claude-grid-link remove myapp`. Sessions can't make links. A new link first shows an empty page; it goes to the real
  port only after the server checked that Cloudflare asks to sign in there.
- **Connections** (2.0.75, Settings → Connections): the server notes where its sessions connect to (the place, the port and
  the time, never what was sent) and alerts you the first time a session connects somewhere new. A small program run by
  root does this (`cg-egress`); sessions can't change or stop it. The alert can be turned off there.

**Codex on the server is boxed in the same way** (also set up by the installer):
- Codex runs as the same `claude` user, so it can't read the hub's files or change Claude Grid's code either.
- Its rules are in `/etc/codex` (root-owned, Codex can't change or override them): its **sandbox** is always on
  (commands can only change files in the project folder, no internet unless you approve), the "full access" mode is
  **not allowed**, and it **asks before** anything outside the sandbox.
- Only Claude Grid's own hooks run: a downloaded project can't bring Codex hooks of its own.
- Codex itself is installed by root and updated with the hub ("Update server").

- Signing in to the hub requires the password. After 5 wrong tries, sign-in locks for 15 minutes.
- Each Mac connects with its own pairing code. Keep the codes private.
- Only SSH, HTTP and HTTPS are open on the server (firewall); with Cloudflare Tunnel, only SSH. The browser's screen sharing is reachable **only inside the server** and goes through the hub after sign-in.
- Ubuntu security updates install automatically.
- **SSH with keys only (recommended).** Bots constantly try passwords on every server. Once your SSH key
  works (`ssh-copy-id root@1.2.3.4`), turn password login off:
  ```bash
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/00-keys-only.conf
  sshd -t && systemctl reload ssh
  ```
  Test a new login from your Mac **before** closing the current one. If you ever lose the key, your
  provider's web console still lets you in with the root password.
- **SSH only from your own IP (optional).** Allow your IP, then remove "from anywhere":
  ```bash
  ufw allow from YOUR.IP.ADDRESS to any port 22 proto tcp comment "SSH only from home IP"
  ufw delete allow OpenSSH
  ```
  Updates (`bash server-setup.sh`) keep this rule. **If your internet provider changes your IP**
  (many home connections do), SSH stops working. Then open your provider's web console
  (Contabo: *VPS → Manage → VNC*), log in as root with the root password, and run:
  ```bash
  ufw allow from NEW.IP.ADDRESS to any port 22 proto tcp comment "SSH only from home IP"
  ufw delete allow from OLD.IP.ADDRESS to any port 22 proto tcp
  ```
  (Find your current IP at e.g. `curl -4 ifconfig.me` on your Mac.)
- **Work code:** if you route work sessions through the server, their terminal text passes through your server. Make sure that's acceptable where you work.

## Maintenance

**Updates:** when a new version is published, the hub page shows **⬆ Server update x.y.z available**. Tap **Update server**:
the server downloads that release from GitHub, installs it like `server-setup.sh` does and restarts (about a minute; sessions
come back, a task Claude is in the middle of is interrupted). The page reloads by itself. The button only *asks* a small
root helper to update: where the code comes from is fixed in the installed app, so a page or a session can't choose it.
A hub installed before 2.0.42 gets the button after one more manual update (below).


| What | Command (on the server) |
|---|---|
| Check that everything is running | `systemctl status claude-grid` |
| Watch the live log | `journalctl -u claude-grid -f` |
| Restart | `systemctl restart claude-grid` |
| Restart the server's browser | `systemctl restart cg-browser` |
| Change the password | `cd claude-grid-main && RESET_PASSWORD=1 bash server-setup.sh` |
| **Update** to a new version | easiest: **⬆ Update server** on the hub page (it appears when there is a new release). Or `sudo claude-grid-update` (add `--force` to reinstall). Log: `/var/log/claude-grid-update.log`. Password, sessions and pairings are kept |
| Update by hand (no release) | upload the new `claude-grid-main.zip`, `unzip -o claude-grid-main.zip && cd claude-grid-main`, then `bash server-setup.sh` |
