# Claude Grid

A Mac app with all your Claude Code terminals in one window. Each terminal lights up when its session needs you.

[![The 1-minute tour](public/tour.jpg)](public/tour.mp4)

▶ **[Watch the 1-minute tour](public/tour.mp4)** (the same video is on the welcome screen when you first open the app).

⬇ **[Download Claude Grid for Mac](https://github.com/MimonCopitman/claude-grid/releases/latest)**: open the newest release and click **Claude-Grid-x.y.z.dmg** (Apple Silicon and Intel). See [Install](#install-once) for the first launch.

| Color | Mark | Meaning |
|---|---|---|
| 🟠 Orange, pulsing | **!** | **Needs you**: a permission prompt or a question from Claude |
| 🟢 Green | **✓** | **Your turn**: Claude finished |
| 🔵 Blue | spinning ring | **Working** |
| ⚪ Grey | empty ring | **Quiet**: nothing going on (you already saw it, or it's waiting for a first message) |

The mark inside each dot means you can tell them apart without the colors too (color blindness, or a theme where
orange and green look close). These four words are used everywhere: Mac, iPad, iPhone and notifications.

The Dock icon shows a badge with how many sessions need you. It also bounces when one needs you while you're in another app.

Every frame is a real terminal (your zsh, with your `.zshrc`). Everything works the same way: `cd`, `git`, slash commands, `!` bash mode, Esc, Shift+Tab, `/resume`.

**Things that happen by themselves say so**: a calm "Reconnecting…" note when the link drops for more than a moment
("Claude Grid is installing an update…" while your hub updates), "Claude Grid is updated to 2.0.x" after an update,
and on the hub "Todo saved. It reaches MacBook Pro when that Mac is back online."

## All your machines + iPad + a cloud server (Hub)

Claude Grid can run on a cloud server as a **hub**. The hub:
- runs its own Claude Code sessions, with a **desktop and browser** you can watch and use live (🖥 Desktop)
  - **Open or Boxed** (New session → Safety): *Open* works like on a Mac (SSH to your servers, any website, dev servers);
    *Boxed* keeps Claude in a safety box (only its folder; only GitHub, Bitbucket, npm and PyPI) for code you don't know.
    Either way the sessions can't touch the hub itself (separate users and a firewall).
  - **Docker**: sessions can run `docker compose` for your projects. Containers stay behind the server's firewall (nothing
    is opened to the internet) and can't touch the hub itself.
  - **Dev links**: a project's website on the server can get a private address like `myapp-dev.your-domain`, behind
    your Cloudflare sign-in, to open it on the Mac, iPhone or iPad (SERVER-SETUP.md → Dev links).
  - **Connections** (Settings → Connections): where the server's sessions connect to (only the place and the time, never
    what was sent), and an alert the first time a session connects somewhere new.
- shows the sessions of **all your Macs** in one place. Each Mac connects *out* to the hub, so this works even behind a VPN or firewall.
- works from the **iPad** and **iPhone** in Safari, and can be added to the Home Screen, where it feels like an app:
  - **iPhone:** the home screen lists your sessions, with what needs you on top. Tap one to open it full screen. **‹ Sessions** takes you back (or swipe in from the left edge), and swiping left or right switches sessions. **⋯** has rename, tag, hide, restart and close. ⚙︎ holds themes, notifications, machines and the browser.
  - **iPad:** in Focus mode ☰ slides a **sessions list** over the terminal, grouped like the Mac's Sessions list; tap outside it (or pick a session) to close it. To keep it open beside the session on a wide screen: Settings → Look → *Keep the sessions list open*.
  - Both have a touch key bar (Esc, Tab, arrows, ↩ …), finger scrolling, and sheets instead of small pop-ups.
  - **📄 Text** (or long-press a terminal) shows its text to select and copy, and its links to tap.
  - **🌐 Chrome** shows, live, the Chrome that Claude uses on each Mac: tap 🌐 (or ⋯ on a session → "Claude's Chrome on …").
    Each Mac gives Claude its **own separate Chrome** (its own profile; your normal Chrome isn't used or shown, nor anything
    else on the Mac's screen). It opens by itself the first time Claude uses the browser. The view opens **👁 Watching**;
    tap **✋** to click, scroll and type in it. A localhost link printed by a Mac's session opens there too.
    Sessions that were already running get it after ↻ Restart. Needs Google Chrome on the Mac.
  - **🖥 Desktop** shows the server's screen (Chrome, terminal, files) and you can use it directly with your fingers and keyboard.
    The Mac app shows it too, once signed in to the hub (Settings → Hub & machines → Sign in…). With a Mac keyboard, ⌘ works
    as Ctrl there (⌘C, ⌘A, ⌘L…), ⌘V pastes what you copied **on the Mac**, and what you copy on the server lands on the Mac.
  - **✏️ Apple Pencil:** tap the terminal with the Pencil (or tap **✍︎** in the key bar) and a big writing box opens: write by hand, iPadOS turns it into text (Scribble), then **Send ↩**. Text you didn't send is kept for next time. The box floats over the terminal: drag its title bar to move it, drag its corner to resize it (it remembers both), and scroll the terminal behind it to read while you write. Dragging with the Pencil scrolls, like a finger; touch and hold opens 📄 Text & links.
  - When Claude asks a **multiple-choice question** or **"Do you want to proceed?"**, the choices appear as big buttons: tap one to answer (for questions with several answers: tick them, then **Next / Submit →**). **⌄** hides them to see the terminal.
- on the iPad: **notifications** when a session needs you (even with the app closed: **Settings → Notifications → Turn on**, once), **📎 attach photos, screenshots, videos and other files** to any session, and **🎤 speak instead of typing** / **🔊 hear what a session needs** (see [Voice](#voice-talk-and-listen)).

### Set up the hub, step by step (about 30 minutes, mostly waiting)

**1. Rent a server (10 minutes).** Any provider with **Ubuntu 24.04** on an **x86** server works, for example Hetzner
Cloud: 8 GB RAM for several sessions with a browser (4 GB for one or two). Add your **SSH key** when you create it (or
use the root password the provider emails you). Note its **IP address**, for example `203.0.113.7`.

**2. Check that your Mac can log in to it.** In Terminal on the Mac:
```bash
ssh root@203.0.113.7        # type "yes" the first time; then "exit"
```

**3. Run one command on the Mac.** It installs the hub on the server and connects this Mac to it:
```bash
bash hub.sh setup root@203.0.113.7       # in your copy of this repository
```
No copy of this repository on the Mac? The same, straight from GitHub (works for `connect` and `invite` too):
```bash
bash <(curl -fsSL https://raw.githubusercontent.com/MimonCopitman/claude-grid/main/hub.sh) setup root@203.0.113.7
```
It asks you **once** for a hub password (at least 10 characters: you sign in with it on the iPad and in the browser),
then works for 10–20 minutes. At the end it prints the hub's address, like `https://203-0-113-7.sslip.io`, and this Mac
is connected.

**4. Connect your other Macs.** On each one (with Claude Grid installed), run:
```bash
bash hub.sh connect root@203.0.113.7
```
That Mac can't log in to the server? On the first Mac run `bash hub.sh invite root@203.0.113.7 "MacBook Air"`: it
prints one line (address + code). On the other Mac open Claude Grid → **Hub**, paste that line into "Hub address" and
click **Connect**. (Same thing without Terminal: in the hub, **Machines → Add a Mac → Copy for the Mac**.)

**5. iPhone and iPad.** Open the hub's address in Safari, sign in, then **Share → Add to Home Screen**.

**6. See everything on the Mac.** In Claude Grid: **Settings → Hub & machines → Sign in…** (the hub password, once per Mac). From then on the same window shows this Mac's sessions *and* the server's and your other Macs', each labeled with its machine: no switching views. You can type in them, answer them, add todos to them, and start new sessions on any machine (New session → Machine). This Mac's own sessions keep working even when the hub is down.

**7. Sign Claude in on the server (once).** In the hub, start a **New session** on "Server": Claude shows a sign-in
link; open it, sign in, and paste the code back.

**8. Move your projects to the server (optional).** One command per project copies it from the Mac, with its `.env`
files and Claude's conversations, so you continue them on the server; databases, ports and SSH to your own servers too:
```bash
bash hub-move.sh key     root@203.0.113.7                 # once: add the printed key to GitHub / Bitbucket
bash hub-move.sh project root@203.0.113.7 ~/code/myapp    # then: New session → Server → projects/myapp
```
Step by step: **SERVER-SETUP.md → "Move your projects to the server"**.

Running `bash hub.sh setup …` again later is safe: it updates the server to the newest release and keeps your password,
sessions and connected Macs. Everything the script does by hand, and the security details: **SERVER-SETUP.md**.

Optional extra lock: with your own domain on Cloudflare, `CF_TUNNEL=1 DOMAIN=grid.example.com bash server-setup.sh` puts the hub behind Cloudflare Tunnel + Access (an email code before the login page, no open web ports). The Mac app asks for that code in its own window. See SERVER-SETUP.md.

When several screens show the same terminal (Mac + iPad), the screen you type on decides the terminal's size.

**Copying text from a session:** drag over the text. Claude Code selects it itself and says "copied N chars to clipboard":
it's on your clipboard. Or hold **⌥ Option** while you drag, then ⌘C. Or click **📄** in the session's header
(iPhone/iPad: long-press, or 📄 Text in the key bar): its text to select and copy, **Copy all**, and its links.

**Sending files to a session:** drop files on a session, or click **📎** in its header and pick them. For a session on
your server, the files are sent to the server (any kind of file, up to 95 MB each; zip a folder first) and their paths
are typed in for Claude. For a session on this Mac, dropping types the file's own path.

**Server files:** click the folder button in a server session's header (on the iPhone: ⋯ → Server files) to look
through the server's files, starting in that session's folder. Click a folder to open it and a file to download it to
this device; **Download folder** packs the whole folder you're in into one .tar.gz file. Works in the Mac app and on
the iPad/iPhone. Only files in the sessions' home folder on the server are shown, and only after you sign in.

**Session id:** a session's header shows the start of its Claude (or Codex) conversation id, next to the folder. Click it
to copy the whole id, e.g. for `claude --resume <id>` or to tell another session which one to contact.

## Requirements

**On a Mac (the app)**
- macOS 12 Monterey or newer, Apple Silicon (M1 and later) or Intel.
- **Claude Code**, installed and signed in: typing `claude` in Terminal must work.
- Optional, for **🌐 Claude's Chrome**: Google Chrome, and Node.js 20 or newer (`brew install node`).
- Optional, for **Codex sessions**: OpenAI's Codex CLI, installed and signed in (`npm install -g @openai/codex`,
  then `codex` once). Claude Grid finds it by itself.
- That's all for the downloaded app. Building it yourself from the source also needs Node.js 20+, Apple's
  command-line tools (`xcode-select --install`) and, for `./update.sh`, git.

**On a server (the hub, optional)**
- Ubuntu 22.04 or 24.04 on an **x86 (amd64)** server, 4 GB RAM for one or two sessions, 8 GB for several with a browser.
- Root access (ssh). A domain is optional (without one the hub uses `<ip>.sslip.io`).
- Details: **SERVER-SETUP.md**.

**iPhone / iPad**: Safari, connected to a hub. Nothing to install (it can be added to the Home Screen).

## Install (once)

1. Open the **[newest release](https://github.com/MimonCopitman/claude-grid/releases/latest)** and download **Claude-Grid-x.y.z.dmg**.
2. Open it and drag **Claude Grid** onto **Applications**.
3. Open Claude Grid from Applications. The first time, macOS says it **can't check the app for malware**
   (it isn't signed with a paid Apple developer account). Click **Done**, then open
   **System Settings → Privacy & Security**, scroll down to *"Claude Grid" was blocked* and click **Open Anyway**
   (then **Open** once more). This is needed only once: updates open without it.

## Updates

**The Mac app updates itself.** It checks for a new version when it starts and every 6 hours, downloads it in the
background and shows **⬆ Claude Grid x.y.z is ready** at the bottom right:
- **Restart now**: Claude Grid quits, the new version is put in place and opens again. Your sessions come back.
  (If sessions are still working, it asks first, as with any quit.)
- **Later**: it installs by itself the next time you quit Claude Grid (⌘Q).
- **What's new**: what changed.

**Claude Grid → Check for Updates…** checks right away and shows how the download is going (about 230 MB, a minute or two); when it's done it asks whether to restart now. **Claude Grid → Download Updates Automatically** turns the
automatic download off (it then only tells you that there is a new version).

**The hub** shows **⬆ Server update x.y.z available → Update server** on its page (iPad too). It installs the new
version, keeps your password, sessions and pairings, and restarts; the page reloads by itself. iPhones and iPads
always use the hub's version, so they never need updating. The hub also tells you when a Mac is on an older
version (**Settings → Updates** lists every Mac's version): older Macs miss newer features, like tags on todos.

Updates come only from this repository's published **Releases**, never from unfinished code.

### Building from source (developers)

```bash
git clone <this repository> ~/dev/claude-grid && cd ~/dev/claude-grid
./install-app.sh        # builds Claude Grid.app on this Mac and puts it in /Applications
```

`./update.sh` (or double-click **Update Claude Grid.command**) gets the newest code with `git pull` and rebuilds.
Run from a terminal inside Claude Grid it works in the background (progress: `~/Library/Logs/claude-grid-update.log`).
A copy built this way still updates itself from Releases, like the downloaded one.

The browser version still works if you prefer it: `./start.sh`.

## Three views

**Grid**: every session at once, as split panes.
- Drag the **gap** between two frames to resize them. Double-click a gap to make the frames equal.
- Drag a frame's **header** onto another frame to move it:
  - onto the **middle**: the two frames swap places
  - onto the **left or right edge**: the frame goes beside that one
  - onto the **bottom edge**: the frame goes on a new row below
- **Settings → Look → Grid layout → Even out** resets everything to an even grid.

**Focus**: one terminal fills the window, with tabs at the top.
- **Two-finger swipe** left or right on the trackpad, or press ⌘⇧[ / ⌘⇧], to move to the previous or next terminal.
- Click a tab to jump to it.
- **Reorder tabs** like browser tabs: drag a tab, and an orange line shows where it will land. You can also press **⌘⇧←** or **⌘⇧→** to move the current tab left or right. The grid uses the same order: the frames keep their sizes, and the sessions fill them in the new order.

**⚡ Turbo**: only the sessions that **need you**, one after another.
- It shows orange ("needs you") sessions first, then green ("your turn"), the one waiting longest first. Sessions back
  from a 💤 snooze are in it too, marked ⏰. Working, idle, done and snoozed sessions are left out.
- **Answer the one on screen and the next one comes by itself**, one second later. It never switches while you are
  typing, and a new orange session never takes the screen away from the one you are answering: it waits in the strip.
  Answering Claude's question is enough (a number, Enter, or a click on the option): Turbo doesn't wait for the command
  you allowed to finish.
- The strip at the top lists everything waiting (click one to jump to it). **⏩ Auto / ✋ Manual**: in Manual you move on
  yourself (›, ⌘J or a swipe).
- Nothing left: **All clear**, with a short animation and a saying (a different one each time). It also lists what's
  still working. It stays on screen when a session starts waiting (so you can finish reading): a **Go to …** button
  appears instead (with "+N more"), one click and you're there.
- When **Auto** moves you on, a note says where and why ("Moved on to api-server: Claude finished there"), with a
  **Back to …** button.
- Turbo follows the tag bar: hide a tag (or ⌥-click to show only one) and Turbo shows only the rest. Hidden sessions
  only appear as a count.
- Open it with **⚡ Turbo** in the top bar (it shows how many are waiting) or **⌘⇧J**. On the iPhone: **⚡ Turbo** on the
  Sessions screen; **‹ Sessions** ends it. With the Sessions list, Turbo's queue is at its top.

Switch between Grid and Focus with ⌘↩. You can also click ⤢ on a frame or double-click its header.

**☰ Sessions list**: every session down the left side, grouped as **Needs you**, **Your turn**, **Working** (with how
long it has been working), **💤 Snoozed** and **Quiet**. Click one to open it.
- On by default in Focus and ⚡ Turbo (it replaces the tabs). In Grid it's off until you turn it on there. **☰** in the
  top bar or **⌘\\** shows or hides it; each view remembers its choice on each device.
- In **⚡ Turbo** the list starts with **⚡ Up next** (the queue, with the ⏩ Auto / ✋ Manual switch), then Working and
  Quiet. Open a session that isn't waiting and Turbo stays on it: a small bar says so, and **⚡ Back to queue** takes
  you to the next one waiting. Send it a message and, once Claude starts on it, Turbo moves on by itself too.
- A narrow window drops the list; it comes back when the window is wide again.

**⌕ Open any session (⌘K)**: type part of a name, folder, tag or machine and press ↵. It works in every view,
Turbo too. Sessions waiting for you come first. Below them it finds **past Claude conversations**: by
**what you asked** in them (their first message or summary, on every machine), or in folders whose name matches.
Type "invoice" and the conversation where you asked to split the invoice generator shows up: pick it to resume it in
a new session. Hidden sessions are never listed by name, only as a
count that opens the hidden list. Also at the top of the Sessions list (and on the iPhone's Sessions screen).

## Shortcuts

The full list is in the app: **Settings → Shortcuts** (⌘/). In a browser most of them use Ctrl+Shift instead of ⌘.

| Mac app | Browser | Action |
|---|---|---|
| ⌘J | Ctrl+Shift+Space | Jump to the next session that needs you |
| ⌘↩ | Ctrl+Shift+F | Grid ⇄ Focus (⌘G Grid, ⌘⇧F Focus) |
| ⌘⇧J | Ctrl+Shift+J | ⚡ Turbo on / off (only what needs you) |
| ⌘K | Ctrl+Shift+K | Open any session by typing (also finds past conversations by what you asked) |
| ⌘\\ | Ctrl+Shift+\\ | Show / hide the Sessions list |
| ⌘⇧[ / ⌘⇧] | Ctrl+Shift+← / → | Previous / next session |
| ⌘⇧← / ⌘⇧→ | Ctrl+Shift+Alt+← / → | Move the current session left / right |
| ⌘1 … ⌘9 | Ctrl+Shift+1 … 9 | Go to session 1–9 |
| ⌘T | Ctrl+Shift+N | New session |
| ⌘F | ⌘F (Windows: Ctrl+F) | Find words in the session (↩ next, ⇧↩ previous, Esc closes). Phone/iPad: ⋯ → Find in this session |
| ⌘⇧A | Ctrl+Shift+A | All sessions: every session (hidden and ended ones too) and other Claude Code on this Mac, with Close / Stop |
| ⌘R | Ctrl+Shift+R | Rename the current session |
| ⌘D | Ctrl+Shift+D | Mark as done (stop the green "your turn" highlight) |
| ⌘⇧D | | Mark all as done |
| ⌘⇧T | Ctrl+Shift+T | Set the tag of the current session |
| ⌘⇧H / ⌘⇧U | Ctrl+Shift+H / U | Hide the current session / show all hidden |
| ⌘⇧S | Ctrl+Shift+S | Snooze the current session (remind me later) |
| ⌘⇧O | Ctrl+Shift+O | Todos (opens on the current session's todos) |
| ⌥Space | Alt+Space | 🎤 Talk to the session (again: stop) |
| ⌥⇧Space | Alt+Shift+Space | 🔊 Read it aloud |
| ⌘⇧V | | 🎧 Voice mode, hands free |
| ⇧↩ or ⌥↩ | Shift+Enter | New line inside the Claude prompt |
| ⌘+ / ⌘− / ⌘0 | | Bigger / smaller / normal text |
| ⌘, | Ctrl+Shift+, | Settings |
| ⌘/ | Ctrl+Shift+/ | All shortcuts |

## The first time

On a device with no sessions yet, Claude Grid opens with a **welcome**: what the four colors mean, the 1-minute tour
video, and three ways to start: **Just this Mac** (your first session), **Also on my iPhone or iPad**, or **Connect to
my hub**. On the hub: start a session on the server, add your Mac, or set up the iPhone/iPad. **Settings → About →
Welcome and tour** shows it again.

## Settings

**Settings** in the top bar (⌘, on the Mac, the round button on the iPhone's list) has everything that isn't a session,
in one place:
- **Look**: light/dark, themes, text size, the sessions list, keep the screen awake, an even grid.
- **Notifications**: sound on/off, and notifications on this device (iPhone/iPad: works even with the app closed).
- **Updates**: this Mac's version, **Check now**, **Download updates automatically**; on the hub: **Update server**
  and every Mac's version.
- **Hub & machines**: connect this Mac to your hub (or, on the hub, add and remove Macs; sign out).
- **iPhone & iPad**: the three steps to use Claude Grid on them.
- **Privacy**, **Voice**, **Shortcuts**, **About**.

The buttons use one set of line icons with a word next to them (Grid · Focus · Turbo · Todos · Hub · Chrome ·
Settings · New session). On a session's header: todos · ✓ Done · snooze (moon) · rename (pencil) · hide (crossed-out
eye) · focus · restart · close.

## Voice: talk and listen

**Talk instead of typing (🎤):** click the microphone in a session's header (or press **⌥Space**), talk, then click it
again. Your words are typed into the prompt but **not sent**, so you can check them and press ↩. On the iPhone/iPad the
microphone is on the key bar. English and Hebrew both work.

**Hear what a session needs (🔊):** click the speaker in a session's header (or **⌥⇧Space**; on the iPhone: the session's
⋯ menu → **Read aloud**). A question or permission is read with its options; a finished reply is read as it is when
it's short, and as a 2–3 sentence summary when it's long. Click the speaker again to stop.

**Voice mode (🎧), hands free:** press **Voice** in the top bar (⌘⇧V; on the iPhone: the headphones on the sessions
list). Like ⚡ Turbo it goes through the sessions that wait for you, orange first, then green, and reads each one:
- a question or permission: say the number ("one", "two"…, or "yes"/"no"). Options like "don't ask again" are
  **tap only**: they're never chosen by voice.
- a finished session: say what to do next. It's read back ("Sending: …") and sent 2 seconds later, unless you say
  **cancel** or **again**.
- commands, in English or Hebrew: **next**, **repeat**, **go to** *name*, **what's working**, **snooze** (one hour),
  **mark done**, **stop** (הבא, חזור, עבור ל…, מה עובד, נודניק, סמן כבוצע, עצור).
- nothing waiting: "All clear", and the microphone is off. When a session needs you, a chime, and it reads it.
- the screen stays on while Voice mode is on. **Talk** (⌥Space) interrupts it or answers; **Next** skips; **Stop**.
On the iPhone the whole screen becomes the voice screen, with one big **Talk** button.

Set it up in **Settings → Voice**:
- **OpenAI key** (for 🎤 and 🎧): an API key from [platform.openai.com → API keys](https://platform.openai.com/api-keys), not your
  ChatGPT sign-in. Paste it and press **Save**: it's checked with OpenAI and never shown again (only its last 4
  characters). **With a hub, you add it once**: it's kept only on the hub, and the hub and every Mac connected to it use
  it (a Mac's voice goes to the hub over its own signed-in link; the key is never copied to the Macs). Pasting it on a
  connected Mac saves it on the hub. Without a hub it's kept on that Mac. **Remove** deletes it (on the hub: for all).
  Speech-to-text costs about $0.006 per minute of talking. **Set a monthly budget** on OpenAI (platform.openai.com →
  Settings → Limits). When it runs out, Claude Grid tells you (a red note, a "Spending limit reached" row in Settings →
  Voice, and Voice mode says so and stops) until you raise it or the month starts again; then press **Try again**.
- **Reading voice**: **Device voice** (the default: free, nothing leaves the device) or **OpenAI voice** (more natural;
  the text it reads goes to OpenAI). With OpenAI voice, pick a **Speaking style**: **Assistant** (the default: a calm,
  crisp AI assistant briefing you, with a light British accent in English) or **Plain**. You can also pick the **Voice** itself
  (Cedar, Marin, Fable…); **Try** plays a sample. If OpenAI doesn't answer, the panel says "Device voice (OpenAI didn't answer)".
- **Summaries**: long replies become a short spoken briefing (2–3 flowing sentences, numbers said the way a person would,
  never a list read out line by line). They are summarized by the session's own Claude (Haiku) or Codex with your own account, on the
  computer that runs the session: the same place the conversation already goes. Off: the start of the reply is read.

What leaves your computer: only your recording (to OpenAI, to turn it into text), and with OpenAI voice the text being
read. Nothing is stored or logged. Hidden sessions are never read aloud: you only hear "A hidden session needs you".

## Codex sessions (OpenAI) next to Claude

If OpenAI's **Codex CLI** is installed on a machine, **New session** shows a **Claude | Codex** switch (it remembers
your last pick). A Codex session works like a Claude one: it turns orange when Codex asks you, green when it's your
turn, blue while it works. A small **Codex** label marks it in its header, the Sessions list and the tabs.
- **The first time** on each Mac, Codex asks to **approve Claude Grid's hooks** ("Hooks need review"): choose
  **Trust all and continue**. That's how Claude Grid learns what Codex is doing; Codex asks again only if they change.
  Your own Codex settings (`~/.codex/config.toml`) are never changed by Claude Grid.
- Codex's own questions (trust this folder?, an update?) and its approvals show as **needs you**, with the big answer
  buttons on the iPhone/iPad.
- **Past Codex conversations** are listed in New session and ⌘K (marked "Codex") and come back after a restart.
  Conversations from the Codex *desktop app* aren't listed (they're kept in its own database).
- **Model**: Codex uses its own setting; type `/model` in the session to change it.
- On a Mac, Codex gets the same **🌐 Claude's Chrome** as Claude. On the hub, Codex is installed too and sandboxed
  like Claude (see SERVER-SETUP.md); sign it in once from its first session.

## All sessions: see everything, shut down what you don't need

**All sessions** (⌘⇧A, the list icon next to Todos in the Sessions list, or Settings → About) shows:
- **every session in Claude Grid**, also hidden ones (as "Hidden session", without their name) and ones whose terminal
  ended, with how much memory each uses and how long it has run. **Close** ends one; **Select quiet** ticks every
  quiet or ended session, then **Close selected** shuts them all at once.
- **other Claude Code on this Mac**: Claude started in Terminal, an editor (VS Code, Cursor…) or left over from before,
  with its folder and memory. **Stop** ends it (its conversation is kept: `claude --resume` brings it back); **Stop all**
  ends them all. Only Claude Code processes are listed or stopped, nothing else.

The second part is only on the Mac itself (not from the hub or a phone).

## Keep the screen awake

**Awake** (sun icon, top bar, on the Mac) stops the Mac's screen from going to sleep while Claude works — the same
as running `caffeinate -d` in Terminal. It stays on until you click it again or quit Claude Grid, and it's off every
time the app starts. Only the Mac itself can switch it on (not the hub or a phone).

## Appearance and themes

**Settings → Look** (⌘,) sets the mode:
- **Auto**: follows macOS. Your light theme is used by day and your dark theme at night, if your Mac switches automatically.
- **Light** / **Dark**: always light or always dark.

Pick your favorite **light theme** and **dark theme** there (each little square is one theme; **See all themes with previews…** shows them larger):

- **Light themes:** Claude Light (high contrast, best in bright sun), Paper (warm sepia, softest on the eyes), Solarized Light, Gruvbox Light, Catppuccin Latte, GitHub Light
- **Dark themes:** Claude Dark, Nord, Tokyo Night, Catppuccin Mocha, Gruvbox Dark, Solarized Dark, Dracula, One Dark

The same page has a **text size** slider, and **Sessions list** (Focus & Turbo · Always · Never). You can also use ⌘+ / ⌘− / ⌘0.

Tip: Claude Code has its own color theme. If you use a light theme here, run `/theme` inside Claude and choose a light option. Claude Grid also raises the contrast automatically for any text that would be too faint.

## Tags and hiding (for screen sharing)

**Tags** show which terminals belong where, for example *work* or *personal*.
- Choose a tag in **New session**, or click the small tag label on a frame's header (⌘⇧T). Hover over a header without a tag to see **+ tag**. To remove a tag, clear it and press Enter.
- Each tag gets its own color, on the frame and on its tab.
- **⇅ Group by tag** puts each tag's terminals next to each other. In Focus mode the tabs are grouped under their tag names.

**Hiding** keeps terminals running but takes them off the screen, which is useful before sharing your screen.
- In the **Tags** bar, click a tag to hide or show all its terminals. **⌥-click** a tag to show **only** that tag.
- Click **🙈** on a frame (or press ⌘⇧H) to hide just that terminal.
- Hidden terminals disappear from the grid, the tabs and the top bar. The top bar only shows "🙈 2 hidden waiting", with no names, and notifications from hidden terminals say "A hidden session needs you" without the name or message.
- **🙈 N hidden** opens the list of hidden terminals, where you can bring one back or **Show all** (⌘⇧U).
- Each combination of hidden terminals has its own remembered layout, so your normal layout is still there when you show everything again.

## Dropping files

Drag files from Finder onto a terminal, and their paths are typed in, escaped like Terminal.app does (`My\ File.png`). Drop a screenshot or image while Claude is waiting for your message, and Claude receives it as an image.

## Renaming and "mark as done"

- **Rename**: double-click a name (on a frame or a Focus tab), click ✎, or press ⌘R. Type the new name and press Enter. Esc cancels.
- **Mark as done**: when a session is green ("your turn") but you don't want to reply now, click **✓ Done** on the frame, click ✓ on its tab or top-bar chip, or press ⌘D. The highlight stops, the session leaves the top bar and becomes **Quiet** (an empty ring). **✓ All done** in the top bar clears every green session at once.
- As soon as you send that session a new message, it goes back to normal tracking.

## Snooze: "remind me later" (💤)

When a session is waiting for you but you can't deal with it now, snooze it: it stops being highlighted and stops
notifying you, and at the time you picked you get a **reminder** and it lights up again.

- **Where**: 💤 on the frame's header, 💤 on its chip in the top bar, or ⌘⇧S. On the iPhone/iPad: 💤 in the session's
  title bar, or **⋯ → Snooze**.
- **When**: in 5, 10 or 30 minutes, 1 or 4 hours, this evening (18:00), tomorrow morning (9:00), Monday morning, or
  **Pick a time…** (up to 30 days).
- While snoozed, the session shows **💤 until 14:30** and the top bar shows **💤 1 snoozed** (click it to see them,
  wake one up, or change its time). **Wake up now** ends a snooze early.
- **Typing in the session ends the snooze** (you're dealing with it now), so the next "finished" alert comes as usual.
- The reminder is a sound and a message in Claude Grid, and a notification on your iPhone/iPad when notifications
  (Settings → Notifications) are on. A snooze survives quitting and reopening Claude Grid, and it's the same on every device.
- If the Mac that runs the session is asleep or offline at that time, the hub still sends the reminder.

## Saved prompts: the ones you type again and again

**Prompts** in the top bar (⌘⇧P, Ctrl+Shift+P in a browser; on the iPhone: a session's ⋯ → Saved prompts) keeps the
prompts you use a lot, for example `/goal complete all the tasks you can do by yourself, leave the rest for tomorrow`.
- **Use ▸** types it into the session on screen (you press ↩), **Send ↩** types it and sends it. Claude asking a question
  there? It asks you first, because typed text could answer it.
- Find one by typing in the panel (↩ types the first match, ⌘↩ sends it), or right from ⌘K.
- Give it a short name if you like; ⋯ → Edit, Copy or Delete. The ones you use most come first.
- A todo's ⋯ → **Save as a prompt**.
- One list for all your devices: with a hub (and the Mac signed in to it), the prompts live on the hub, so the iPhone, iPad
  and every Mac see the same ones. Prompts saved on a Mac before move up to the hub the first time it signs in.

## Todos: so you don't forget (☑)

A place to write down what still has to be done, with or without a session.

- **Open it**: **☑ Todos** in the top bar, ☑ on a session's header, or ⌘⇧O. On the iPhone: ☑ at the top of the
  Sessions screen, or **⋯ → Todos for this session**.
- **Add**: type and press ↩ (on the iPhone/iPad: **Add**). Choose **No session**, or attach it to a session.
- **Attached to a session**: the session shows ☑ with the number of open todos, and when it is your turn there,
  the first one is offered as the next prompt: **☑ Next …** at the top right of the terminal. Click it and the text
  is typed into the prompt and the todo is ticked off; **you press ↩** to send it, so you can still change it.
  **+2** shows the others, **✕** means "not now" (it comes back after the next turn).
- **In the list**: tick the box when it's done, click the text to change it, **Use ▸** types it into its session,
  **⋯** attaches it to a session, moves it to another one, detaches or deletes it. Finished todos stay under
  **Done** until you delete them.
- **Tags**: a todo can have a tag, the same tags as sessions (same colors). When you add a todo, the tag is filled in
  with its session's tag; change it there, or later with **⋯ → Tag**. The chips at the top of the list
  (**All · work · personal · no tag**) show only one tag's todos; opening Todos from a session picks that session's tag.
  Moving a todo to another session keeps its tag. Hiding a tag in the tag bar hides its todos too.
  (A Mac must run 2.0.42 or newer to keep the tags of its todos.)
- **When a session is closed, its todos stay.** They move to **No session** and say where they came from:
  the session's name, its folder, and when it was closed.
- **Where they are kept**: on the computer they belong to, like sessions. A todo attached to a session is kept by
  the computer that runs that session; one without a session by the computer you added it on (on the hub page or
  the iPhone/iPad: the hub). So **This Mac** shows this Mac's todos, and the hub shows everybody's. If a Mac is
  asleep, the hub still shows its todos and remembers your changes until the Mac is back.
- Todos of hidden sessions are hidden too (only a count), and a todo is never part of a notification.

## Sessions and conversation IDs

- **New session** asks for a folder (press ↩ to start), then lists that folder's **previous Claude conversations** (newest first). You can start a new conversation, pick an old one to continue it, or **paste a session ID** (shown by `/status` in Claude Code).
- Claude Grid remembers the session ID of every frame. When you restart a frame (↻) or reopen the app, each frame comes back in its folder and **resumes the same conversation**.
- If you run `/clear` or `/resume` inside Claude, the grid follows the new conversation.
- **`cd` works.** Exit Claude (`/exit` or Ctrl+D), `cd` somewhere else, and type `claude`. The frame keeps its highlighting, and the folder shown in its header updates.
- Don't resume a conversation that is still open in another terminal. Close it there first. The picker marks conversations already open in the grid with ●.

## Closing and quitting

- Closing the window (⌘W or the red button) keeps every session running in the background. Click the Dock icon to bring the window back.
- Quitting (⌘Q) stops the sessions. If any are still working, the app asks first. When you open the app again, every session comes back and resumes its conversation, **with its highlight**:
  - green ("your turn") stays green
  - orange ("needs you") stays orange
  - a session that was **in the middle of a task** turns orange with "Interrupted — tell Claude to continue"
  - sessions you marked ✓ Done stay done
  
  This also works if the app crashed.

## How it works

- Each frame runs your login shell through `node-pty` and draws it with `xterm.js`.
- Claude starts with `--settings ~/.claude-grid/hooks-settings.json`. That file adds Claude Code **hooks** (`UserPromptSubmit`, `PermissionRequest`, `Notification`, `Stop`…) that report each session's state to the app. Your own `~/.claude` settings and hooks still apply. Claude Grid never edits them.
- Inside a frame, `claude` is a small shell function that adds these hooks. It works even if your `.zshrc` has its own `alias claude=…`.
- Everything stays on your Mac. The internal server listens only on `127.0.0.1` and requires a random token.

Settings: `CLAUDE_GRID_PORT` (default `7681`) and `CLAUDE_GRID_CMD`, for example `claude --model opus`.

Saved data lives in `~/.claude-grid/`.

## Limits

- You can't paste images with ⌘V into a frame yet. Drag the image file onto the terminal instead.
- If your Mac sleeps, the sessions pause.

## For developers and AI agents

Read **CLAUDE.md** first. It covers how the app works (hooks → statuses, the WebSocket
protocol, hub and machines), the security rules that must not be broken, the bugs
already fixed (and how to avoid them again), how to test without a Claude account
(`dev/fake-claude.sh`), and how to ship an update.
