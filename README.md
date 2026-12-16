# Claude Grid

A Mac app with all your Claude Code terminals in one window. Each terminal lights up when its session needs you.

| Color | Meaning |
|---|---|
| 🟠 Orange, pulsing | **Needs you**: a permission prompt or a question from Claude |
| 🟢 Green | **Your turn**: Claude finished |
| 🔵 Blue, blinking dot | Working |
| ⚪ Grey | Ready / idle |

The Dock icon shows a badge with how many sessions need you. It also bounces when one needs you while you're in another app.

Every frame is a real terminal (your zsh, with your `.zshrc`). Everything works the same way: `cd`, `git`, slash commands, `!` bash mode, Esc, Shift+Tab, `/resume`.

## All your machines + iPad + a cloud server (Hub)

Claude Grid can run on a cloud server as a **hub**. The hub:
- runs its own Claude Code sessions, with a **desktop and browser** you can watch and use live (🖥 Desktop)
- shows the sessions of **all your Macs** in one place. Each Mac connects *out* to the hub, so this works even behind a VPN or firewall.
- works from the **iPad** and **iPhone** in Safari, and can be added to the Home Screen, where it feels like an app:
  - **iPhone:** the home screen lists your sessions, with what needs you on top. Tap one to open it full screen. **‹ Sessions** takes you back (or swipe in from the left edge), and swiping left or right switches sessions. **⋯** has rename, tag, hide, restart and close. ⚙︎ holds themes, notifications, machines and the browser.
  - **iPad:** in Focus mode a **sessions sidebar** sits next to the terminal (☰ shows or hides it; in portrait it slides over).
  - Both have a touch key bar (Esc, Tab, arrows, ↩ …), finger scrolling, and sheets instead of small pop-ups.
  - **📄 Text** (or long-press a terminal) shows its text to select and copy, and its links to tap.
  - **🌐 Chrome** shows, live, the Chrome that Claude uses on each Mac: tap 🌐 (or ⋯ on a session → "Claude's Chrome on …").
    Each Mac gives Claude its **own separate Chrome** (its own profile; your normal Chrome isn't used or shown, nor anything
    else on the Mac's screen). It opens by itself the first time Claude uses the browser. The view opens **👁 Watching**;
    tap **✋** to click, scroll and type in it. A localhost link printed by a Mac's session opens there too.
    Sessions that were already running get it after ↻ Restart. Needs Google Chrome on the Mac.
  - **🖥 Desktop** shows the server's screen (Chrome, terminal, files) and you can use it directly with your fingers and keyboard.
  - **✏️ Apple Pencil:** tap the terminal with the Pencil (or tap **✍︎** in the key bar) and a big writing box opens: write by hand, iPadOS turns it into text (Scribble), then **Send ↩**. Text you didn't send is kept for next time. The box floats over the terminal: drag its title bar to move it, drag its corner to resize it (it remembers both), and scroll the terminal behind it to read while you write. Dragging with the Pencil scrolls, like a finger; touch and hold opens 📄 Text & links.
  - When Claude asks a **multiple-choice question** or **"Do you want to proceed?"**, the choices appear as big buttons: tap one to answer (for questions with several answers: tick them, then **Next / Submit →**). **⌄** hides them to see the terminal.
- on the iPad: **notifications** when a session needs you (even with the app closed, tap 🔔 once), **📎 attach photos, screenshots and videos** to any session, and **🎤 speak instead of typing** (OpenAI speech-to-text, set up on the server).

Full step-by-step guide: **SERVER-SETUP.md**. In short:
1. Create an Ubuntu 24.04 (x86) server, upload this folder, run `bash server-setup.sh`.
2. Open the address it prints, then sign in with your password.
3. In the hub: **💻 Machines → Add a Mac**. On each Mac: **☁ Hub** → paste the address and the code.
4. On a Mac, **View → All Machines** shows everything in the app window.

Optional extra lock: with your own domain on Cloudflare, `CF_TUNNEL=1 DOMAIN=grid.example.com bash server-setup.sh` puts the hub behind Cloudflare Tunnel + Access (an email code before the login page, no open web ports). See SERVER-SETUP.md.

When several screens show the same terminal (Mac + iPad), the screen you type on decides the terminal's size.

## Install (once)

You need Node.js (`brew install node`) and Claude Code. Download the zip from GitHub (**Code → Download ZIP**, it's called `claude-grid-main.zip`), then run:

```bash
unzip ~/Downloads/claude-grid-main.zip -d ~/dev/
cd ~/dev/claude-grid-main
./install-app.sh
```

If you cloned the repository with git instead, run `./install-app.sh` in your clone's folder.

This builds **Claude Grid.app** on your Mac, copies it to /Applications and opens it. You can then keep it in the Dock like any other app. Run `./install-app.sh` again whenever you get an updated version. Your sessions are kept.

**Updating (git clone):** run `./update.sh` in the folder, or double-click **Update Claude Grid.command** in Finder.
It gets the newest version (`git pull`), and if there is one, builds it, closes Claude Grid, installs it and opens it again.
If Claude Grid asks "sessions are still working — Quit?", click **Quit**: every session comes back afterwards.
You can run it from a terminal inside Claude Grid too: it then works in the background and shows a notification when done
(progress: `~/Library/Logs/claude-grid-update.log`). Nothing new → it just says so. `./update.sh --force` reinstalls anyway.

The browser version still works if you prefer it: `./start.sh`.

## Two views

**Grid**: every session at once, as split panes.
- Drag the **gap** between two frames to resize them. Double-click a gap to make the frames equal.
- Drag a frame's **header** onto another frame to move it:
  - onto the **middle**: the two frames swap places
  - onto the **left or right edge**: the frame goes beside that one
  - onto the **bottom edge**: the frame goes on a new row below
- **↺ Layout** resets everything to an even grid.

**Focus**: one terminal fills the window, with tabs at the top.
- **Two-finger swipe** left or right on the trackpad, or press ⌘⇧[ / ⌘⇧], to move to the previous or next terminal.
- Click a tab to jump to it.
- **Reorder tabs** like browser tabs: drag a tab, and an orange line shows where it will land. You can also press **⌘⇧←** or **⌘⇧→** to move the current tab left or right. The grid uses the same order: the frames keep their sizes, and the sessions fill them in the new order.

Switch between the two views with ⌘↩. You can also click ⤢ on a frame or double-click its header.

## Shortcuts (Mac app)

| Keys | Action |
|---|---|
| ⌘J | Jump to the next session that needs you |
| ⌘↩ | Grid ⇄ Focus |
| ⌘⇧[ / ⌘⇧] | Previous / next session |
| ⌘⇧← / ⌘⇧→ | Move the current tab left / right |
| ⌘1 … ⌘9 | Go to session 1–9 |
| ⌘T | New session |
| ⌘R | Rename the current session |
| ⌘D | Mark as done (stop the green "your turn" highlight) |
| ⌘⇧T | Set the tag of the current session |
| ⌘⇧H | Hide the current session |
| ⌘⇧U | Show all hidden sessions |
| ⌘⇧D | Mark all as done |
| ⌘⇧S | Snooze the current session (remind me later) |
| ⌘⇧O | Todos (opens on the current session's todos) |
| ⇧↩ or ⌥↩ | New line inside the Claude prompt |
| ⌘+ / ⌘− / ⌘0 | Bigger / smaller / normal text |
| ⌘, | Themes & text size |

## Appearance and themes

The switch at the top (◐ Auto · ☀ · ☾) sets the mode:
- **Auto**: follows macOS. Your light theme is used by day and your dark theme at night, if your Mac switches automatically.
- **☀ Light** / **☾ Dark**: always light or always dark.

Click **🎨** (or **View → Appearance → Themes & Text Size…**, ⌘,) to choose your favorite **light theme** and **dark theme**:

- **Light themes:** Claude Light (high contrast, best in bright sun), Paper (warm sepia, softest on the eyes), Solarized Light, Gruvbox Light, Catppuccin Latte, GitHub Light
- **Dark themes:** Claude Dark, Nord, Tokyo Night, Catppuccin Mocha, Gruvbox Dark, Solarized Dark, Dracula, One Dark

The same window has a **text size** slider. You can also use ⌘+ / ⌘− / ⌘0.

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
- **Mark as done**: when a session is green ("your turn") but you don't want to reply now, click **✓ Done** on the frame, click ✓ on its tab or top-bar chip, or press ⌘D. The highlight stops and the session leaves the top bar. A hollow green dot stays, so you still know it's waiting. **✓ All done** in the top bar clears every green session at once.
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
  (🔔) are on. A snooze survives quitting and reopening Claude Grid, and it's the same on every device.
- If the Mac that runs the session is asleep or offline at that time, the hub still sends the reminder.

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
- **When a session is closed, its todos stay.** They move to **No session** and say where they came from:
  the session's name, its folder, and when it was closed.
- **Where they are kept**: on the computer they belong to, like sessions. A todo attached to a session is kept by
  the computer that runs that session; one without a session by the computer you added it on (on the hub page or
  the iPhone/iPad: the hub). So **This Mac** shows this Mac's todos, and the hub shows everybody's. If a Mac is
  asleep, the hub still shows its todos and remembers your changes until the Mac is back.
- Todos of hidden sessions are hidden too (only a count), and a todo is never part of a notification.

## Sessions and conversation IDs

- **New session** asks for a folder, then lists that folder's **previous Claude conversations** (newest first). You can start a new conversation, pick an old one to continue it, or **paste a session ID** (shown by `/status` in Claude Code).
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
