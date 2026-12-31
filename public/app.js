/* Claude Grid — UI */
(() => {
  const qs = new URLSearchParams(location.search);
  const TOKEN = qs.get('token') || localStorage.getItem('cg-token') || '';
  if (qs.get('token')) { localStorage.setItem('cg-token', TOKEN); history.replaceState(null, '', '/'); }

  const native = window.claudeGridNative || null; // present inside the Mac app
  // line icons (the <symbol>s at the top of index.html): same look everywhere, take the theme's color
  const ic = (n) => `<svg class="i"><use href="#i-${n}"/></svg>`;
  // menus and sheets still name their icons with the old emoji: drawn as the matching line icon
  const EMOJI_IC = { '💤': 'moon', '☑': 'todo', '✎': 'pencil', '🏷': 'tag', '🙈': 'eye-off', '↻': 'restart', '✕': 'x', '✓': 'check',
    '👁': 'eye', '🌐': 'globe', '🖥': 'desktop', '💻': 'laptop', '🎨': 'palette', '🔔': 'bell', '⎋': 'logout', '↗': 'external', '↺': 'restart', '⚙︎': 'settings', '⚡': 'bolt',
    '🌆': 'sunset', '🌅': 'sun', '📅': 'calendar', '🗓': 'clock', '🔗': 'link', '📎': 'clip', '📁': 'folder', '🏠': 'home', '✋': 'hand',
    '⏩': 'forward', '👀': 'eye', '⬆': 'update', '🎤': 'mic', '✍': 'pen', '📋': 'page', '⏰': 'clock', '⌕': 'search', '⏱': 'clock', '⏳': 'clock', '⌨': 'keyboard', '🔊': 'speaker', '🎧': 'headphones', '💬': 'prompt' };
  // text that may start with one of those emoji → escaped HTML with the line icon instead (safe for names: escaped first)
  const EMOJI_RE = new RegExp(`(${Object.keys(EMOJI_IC).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})[\uFE0E\uFE0F]?`, 'gu');
  const icx = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
    .replace(EMOJI_RE, (m, k) => ic(EMOJI_IC[k]));
  const isLocalPage = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(location.host);
  let isHub = false, hubName = '';
  let uiVersion = '';             // server version this page was loaded with (see 'list')
  let pushSub = null;            // this device's push subscription (hub only), see setupPush()
  let focusFromUrl = qs.get('focus'); // opened by tapping a notification
  if (native) document.body.classList.add('native');
  // ⌨ every shortcut, once (2.0.63): the footer shows the starred ones, Settings → Shortcuts (⌘/ · Ctrl+Shift+/) all.
  // [group, label, Mac app keys, browser keys (null = none), in footer]. Keys: '+'-joined, ' / ' between alternatives.
  const SHORTCUTS = [
    ['Sessions', 'New session', '⌘+T', 'Ctrl+Shift+N'],
    ['Sessions', 'Open any session or past conversation', '⌘+K', 'Ctrl+Shift+K', 1],
    ['Sessions', 'Rename', '⌘+R', 'Ctrl+Shift+R'],
    ['Sessions', 'Tag', '⌘+⇧+T', 'Ctrl+Shift+T'],
    ['Sessions', 'Mark as done', '⌘+D', 'Ctrl+Shift+D', 1],
    ['Sessions', 'Mark all as done', '⌘+⇧+D', null],
    ['Sessions', 'Snooze: remind me later', '⌘+⇧+S', 'Ctrl+Shift+S'],
    ['Sessions', 'Hide this session · show all hidden', '⌘+⇧+H / ⌘+⇧+U', 'Ctrl+Shift+H / Ctrl+Shift+U'],
    ['Sessions', 'Saved prompts', '⌘+⇧+P', 'Ctrl+Shift+P', 1],
    ['Sessions', 'Todos', '⌘+⇧+O', 'Ctrl+Shift+O'],
    ['Sessions', 'All sessions (close or stop them)', '⌘+⇧+A', 'Ctrl+Shift+A'],
    ['Sessions', 'Find in the session', '⌘+F', /Mac|iP(hone|ad)/.test(navigator.platform || '') ? '⌘+F' : 'Ctrl+F'],
    ['Sessions', 'New line in your prompt', '⇧+↩', 'Shift+Enter', 1],
    ['Moving around', 'Next session that needs you', '⌘+J', 'Ctrl+Shift+Space', 1],
    ['Moving around', 'Next · previous session (or swipe with two fingers)', '⌘+⇧+] / ⌘+⇧+[', 'Ctrl+Shift+→ / Ctrl+Shift+←', 1],
    ['Moving around', 'Go to session 1–9', '⌘+1…9', 'Ctrl+Shift+1…9'],
    ['Moving around', 'Move the session left · right', '⌘+⇧+← / ⌘+⇧+→', 'Ctrl+Shift+Alt+← / Ctrl+Shift+Alt+→'],
    ['Views', 'Grid ⇄ Focus', '⌘+↩', 'Ctrl+Shift+F', 1],
    ['Views', 'Grid · Focus', '⌘+G / ⌘+⇧+F', null],
    ['Views', 'Turbo: only what needs you', '⌘+⇧+J', 'Ctrl+Shift+J', 1],
    ['Views', 'Sessions list', '⌘+\\', 'Ctrl+Shift+\\'],
    ['Views', 'Bigger · smaller · normal text', '⌘+= / ⌘+- / ⌘+0', null],
    ['Views', 'Settings', '⌘+,', 'Ctrl+Shift+,'],
    ['Views', 'All shortcuts', '⌘+/', 'Ctrl+Shift+/', 1],
    ['Voice', 'Talk to the session (again: stop)', '⌥+Space', 'Alt+Space', 1],
    ['Voice', 'Read it aloud', '⌥+⇧+Space', 'Alt+Shift+Space'],
    ['Voice', 'Voice mode, hands free', '⌘+⇧+V', null],
    ['Mouse', 'Drag a session’s header to move it · drag the gaps to resize', '', ''],
  ];
  const kbdHTML = (k) => k.split(' / ').map((alt) => alt.split('+').map((x) => `<kbd>${esc(x)}</kbd>`).join('')).join(' or ');
  function keysHTML(all) {
    const rows = SHORTCUTS.filter((r) => (all || r[4]) && (native ? r[2] !== null : r[3] !== null));
    if (!all) return rows.map((r) => `<span>${kbdHTML(native ? r[2] : r[3])} ${esc(r[1].toLowerCase())}</span>`).join('') + '<span>Drag a header to move · drag the gaps to resize</span>';
    let html = '', g = '';
    for (const r of rows) {
      if (r[0] !== g) { g = r[0]; html += `<h4>${esc(g)}</h4>`; }
      const k = native ? r[2] : r[3];
      html += `<div class="st-key-row"><span>${esc(r[1])}</span><span>${k ? kbdHTML(k) : ''}</span></div>`;
    }
    return html;
  }
  document.getElementById('keys').innerHTML = keysHTML(false);

  // ---------------- appearance: themes, auto / light / dark, text size ----------------
  const TH = window.CG_THEMES;
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  const termTheme = () => ({ cursorAccent: TH.current().theme.term.background, ...TH.current().theme.term });
  const fontSize = () => TH.prefs().fontSize;
  function applyTheme() {
    const cur = TH.applyVars();
    document.querySelectorAll('.theme-modes button[data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === cur.prefs.mode));
    for (const f of frames.values()) {
      f.term.options.theme = termTheme();
      if (f.term.options.fontSize !== cur.prefs.fontSize) f.term.options.fontSize = cur.prefs.fontSize;
    }
    requestAnimationFrame(() => frames.forEach(refit));
    native?.setTheme?.(cur.prefs.mode);
    if (document.getElementById('theme-dialog').open) renderThemePicker();
  }
  function setTheme(mode) { localStorage.setItem('cg-theme', mode); applyTheme(); }
  function pickTheme(id) {
    const t = TH.THEMES[id];
    localStorage.setItem(`cg-theme-${t.family}`, id);
    // if you're looking at the other family, switch so you can see your pick
    const p = TH.prefs();
    if (p.mode !== 'auto' && p.mode !== t.family) localStorage.setItem('cg-theme', t.family);
    applyTheme();
  }
  darkMQ.addEventListener('change', () => { if (TH.prefs().mode === 'auto') applyTheme(); });

  function renderThemePicker() {
    const p = TH.prefs();
    const cur = TH.current();
    for (const family of ['light', 'dark']) {
      const box = document.getElementById(`themes-${family}`);
      box.innerHTML = '';
      for (const [id, t] of Object.entries(TH.THEMES)) {
        if (t.family !== family) continue;
        const c = t.term, u = t.ui;
        const col = (k, fb) => c[k] || fb;
        const card = document.createElement('div');
        card.className = 'tcard' + (p[family] === id ? ' selected' : '');
        card.innerHTML = `
          <div class="pv" style="background:${c.background};color:${c.foreground}">
            <div class="bar" style="background:${u.panel};color:${u.text || c.foreground};border-bottom:1px solid ${u.line}">
              <i style="background:${u.needs}"></i><i style="background:${u.done}"></i><i style="background:${u.working}"></i>&nbsp;my-project
            </div>
            <div class="body"><span style="color:${col('green', u.done)}">✓</span> Tests passed
<span style="color:${col('blue', u.working)}">●</span> Edit <span style="color:${col('yellow', u.needs)}">src/app.ts</span>
<span style="color:${col('red', u.needs)}">-</span> old line  <span style="color:${col('green', u.done)}">+</span> new
<span style="color:${col('magenta', u.working)}">&gt;</span> your turn</div>
          </div>
          <div class="meta">${p[family] === id ? '<span class="badge">' + (cur.id === id ? 'IN USE' : 'SELECTED') + '</span>' : ''}<b></b><span></span></div>`;
        card.querySelector('.meta b').textContent = t.name;
        card.querySelector('.meta span:last-child').textContent = t.desc;
        card.onclick = () => pickTheme(id);
        box.appendChild(card);
      }
    }
    const fs = document.getElementById('font-size');
    fs.value = p.fontSize;
    document.getElementById('font-size-val').textContent = `${p.fontSize}px`;
  }
  function openThemes() { renderThemePicker(); document.getElementById('theme-dialog').showModal(); }

  const grid = document.getElementById('grid');
  const stash = document.getElementById('stash');
  const attention = document.getElementById('attention');
  const tabsBar = document.getElementById('tabs');
  const tablist = document.getElementById('tablist');
  const frames = new Map(); // id -> frame
  let order = [];
  let ws = null;
  // ☑ todos (see "todos" further down). Declared up here: the first layout() already draws with them.
  let todos = [];        // every todo this page may show (the server's 'todos' message)
  let todoCtx = null;    // the session the Todos panel was opened for: its todos first, new ones attach to it
  const todoDlg = document.getElementById('todo-dialog');
  const todoForm = document.getElementById('todo-form');
  const todoBox = document.getElementById('todo-list');
  // 👆 A tap must land on the button it started on. Lists and Settings are rebuilt from scratch on updates (with every
  // machine in one window, every second or two), and a button replaced between finger-down and the click gets no click:
  // on the iPad/iPhone most taps did nothing (2.0.68). While a finger, Pencil or mouse is pressed, those redraws wait and run
  // right after the click (or 400 ms after letting go without one). Declared up here: the first list already renders.
  let pressOn = false, pressT = 0;
  const pressQ = new Set();
  function pressEnd() {
    if (!pressOn) return;
    pressOn = false; clearTimeout(pressT);
    const q = [...pressQ]; pressQ.clear();
    setTimeout(() => q.forEach((fn) => fn()), 0); // after the click's own handlers
  }
  addEventListener('pointerdown', () => { pressOn = true; clearTimeout(pressT); pressT = setTimeout(pressEnd, 5000); }, true);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { if (pressOn) { clearTimeout(pressT); pressT = setTimeout(pressEnd, 400); } }, true);
  addEventListener('click', pressEnd, true);
  function heldBack(fn) { if (!pressOn) return false; pressQ.add(fn); return true; }
  // ⚡ turbo state (see "⚡ turbo"). Declared up here: the first layout() already paints it.
  let turboAuto = localStorage.getItem('cg-turbo-auto') !== 'off';
  let turboClear = false, turboLeft = null, turboTimer = null, viewBeforeTurbo = 'focus';
  const turboClearEl = document.getElementById('turbo-clear');
  const turboLookEl = document.getElementById('turbo-look'); // ⚡ "you're looking at one that isn't waiting"
  // ☰ the Sessions list beside the terminals. iPad: in Focus. Mac/browser: on in Focus and ⚡ Turbo, off in Grid
  // unless you turn it on there (each remembered on this device). Declared early: layout() reads them.
  let sidePref = localStorage.getItem('cg-side') !== 'off';
  // iPad: the list slides over the session and a tap outside closes it (2.0.67; the user asked). Docked beside it only if chosen.
  let touchDock = localStorage.getItem('cg-side-dock') === 'on';
  let sideGridPref = localStorage.getItem('cg-side-grid') === 'on';
  const sessionTodos = (id) => todos.filter((t) => t.sessionId === id && !t.done);
  // Settings screen (see "Settings"). Declared up here: status and update changes repaint it from early on.
  const stDlg = document.getElementById('settings');
  let stSection = localStorage.getItem('cg-settings-section') || 'look';
  // 🔭 Settings → Connections (2.0.75): the hub's sessions' connections, asked for every 3 s while that section is open
  let connData = null, connKey = '';
  // ⏻ All sessions: declared early, since list/status changes repaint it (see renderAll)
  const apDlg = document.getElementById('all-dialog');
  let canProcs = false, apData = null, apTimer = 0;
  let hubViewInfo = { state: 'off', n: 0, name: '' }, hubViewNoted = false; // 🪟 other machines in this window (Mac app)
  let voiceLimitAt = 0; // 💸 when the OpenAI key in use hit its spending limit (0 = fine); from the server's list
  let vkInfo = null, vkEdit = false; // Settings → Voice: the key's state ({set, last4}), fetched when shown
  let voiceMode = null; // 🎧 Voice mode state (2.0.58); declared early: status changes look at it
  let kindsMap = {}; // which agents each machine can start: { local: ['claude','codex'], <machine>: [...] } (2.0.56)
  let boxable = []; // 📦 machines whose Claude sessions can be started Boxed (the hub: 'local' on its page, 'hub' on a Mac's)
  const apSel = new Set();
  // ☀ Keep the screen awake: the Mac's server runs `caffeinate -d` while on; it tells every window of this Mac
  let awakeOn = false, awakeAsked = false;
  function paintAwake(on) {
    const was = awakeOn; awakeOn = !!on;
    const b = document.getElementById('btn-awake');
    b.classList.toggle('on', awakeOn); b.setAttribute('aria-pressed', awakeOn ? 'true' : 'false');
    b.title = awakeOn ? 'The screen stays awake (caffeinate -d). Click to let it sleep again'
      : "Keep this Mac's screen awake (caffeinate -d) until you switch it off or quit";
    if (awakeAsked && was !== awakeOn) toast(awakeOn ? 'The screen stays awake until you switch it off or quit Claude Grid.' : 'The screen can sleep again.');
    awakeAsked = false;
    if (was !== awakeOn && stDlg.open) renderSettings(); // every list carries it: don't rebuild Settings each time
  }
  function setAwake(on) { awakeAsked = true; send({ t: 'awake', on }); }
  let focusedId = null;   // terminal with keyboard focus
  let currentId = localStorage.getItem('cg-current') || null; // frame shown in focus mode
  const isTouch = matchMedia('(pointer: coarse)').matches;
  if (isTouch) document.body.classList.add('touch');
  // Opened from the home screen (full-screen web app): see --top-pad in style.css
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) document.body.classList.add('standalone');
  // iPad/phone: start in Focus mode (one terminal) unless you chose otherwise
  const savedView = localStorage.getItem('cg-view') || (isTouch ? 'focus' : 'grid');
  let view = savedView === 'focus' || savedView === 'turbo' ? 'focus' : 'grid';
  // ⚡ Turbo = Focus that shows only the sessions waiting for you (see "⚡ turbo" further down); view stays 'focus'
  let turbo = savedView === 'turbo';
  const isPhone = () => isTouch && Math.min(screen.width, screen.height) < 600; // phones: always Focus
  if (isPhone()) { view = 'focus'; turbo = false; document.body.classList.add('phone', 'at-home'); } // a phone opens on its list
  let soundOn = localStorage.getItem('cg-sound') !== 'off';

  // Four words for Claude's state, the same everywhere: Needs you · Your turn · Working · Quiet.
  const STATUS_LABEL = { starting: 'Working', idle: 'Quiet', working: 'Working', needs: 'Needs you', done: 'Your turn', seen: 'Quiet', shell: 'Quiet', exited: 'Closed', offline: 'Offline' };
  // A Mac on an older version (and sessions saved before 2.0.45) still sends the old words.
  const OLD_WORDS = { 'Ready': 'Quiet', 'Marked as done': 'Quiet', 'Finished — your turn': 'Your turn', 'Waiting for your next message': 'Your turn', 'Working…': 'Working' };
  const msgOf = (m) => OLD_WORDS[m.message] || m.message || STATUS_LABEL[m.status] || m.status || '';

  // 💤 Snoozed (meta.snoozeUntil, kept by the machine that runs the session): not highlighted and silent
  // until that time; then the server ends it and sends the reminder ({t:'snooze', due:true}).
  const snoozed = (f) => (f.meta.snoozeUntil || 0) > Date.now();
  const shownStatus = (f) => (snoozed(f) ? 'snoozed' : f.meta.status); // for colors
  const isWaiting = (f) => (f.meta.status === 'needs' || f.meta.status === 'done') && !snoozed(f);
  // for Turbo: still orange, but you answered it and Claude's menu is gone (see noteAnswer)
  const answered = (f) => f.meta.status === 'needs' && f.answerSince === f.meta.since && Date.now() - f.answerAt > 700 && !readMenu(f);
  const turboWaiting = (f) => isWaiting(f) && !answered(f);
  function clock(t) { // "14:30" · "tomorrow 09:00" · "Mon 7 Dec 09:00"
    const d = new Date(t), now = new Date(), tm = new Date();
    tm.setDate(now.getDate() + 1);
    const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return hm;
    if (d.toDateString() === tm.toDateString()) return `tomorrow ${hm}`;
    return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${hm}`;
  }

  // ---------------- websocket ----------------
  let connTimer = null;
  try { // this page was reloaded because the server got a new version: say so once
    const v = sessionStorage.getItem('cg-updated-to');
    if (v) { sessionStorage.removeItem('cg-updated-to'); localStorage.removeItem('cg-updating'); setTimeout(() => toast(`⬆ Claude Grid is updated to ${v}.`), 800); }
  } catch {}
  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    // 📶 phones/iPads ask only for the sessions on screen (`watch`); see syncWatch
    const q = new URLSearchParams(); if (TOKEN) q.set('token', TOKEN); if (isTouch) q.set('lazy', '1');
    ws = new WebSocket(`${proto}://${location.host}/ws${q.toString() ? `?${q}` : ''}`);
    let opened = false;
    const conn = document.getElementById('conn');
    const CONN_TEXT = conn.dataset.text || (conn.dataset.text = conn.textContent); // the normal "Reconnecting…" text
    ws.onopen = () => { opened = true; clearTimeout(connTimer); conn.hidden = true; conn.classList.remove('err'); conn.textContent = CONN_TEXT; watchKey = null; sendVisible(); };
    ws.onclose = async () => {
      // Lost the link (Wi-Fi, sleep, the server restarting for an update): say so calmly, unless it's back within 1.5 s.
      clearTimeout(connTimer);
      let upd = 0; try { upd = +localStorage.getItem('cg-updating') || 0; } catch {}
      conn.textContent = Date.now() - upd < 10 * 60e3 ? 'Claude Grid is installing an update. Reconnecting… your sessions keep running.' : CONN_TEXT;
      connTimer = setTimeout(() => { conn.hidden = false; }, opened ? 1500 : 0);
      if (!opened) { // could not connect: hub login expired, or a local page opened without its link
        try {
          // redirect:'manual' — a gate in front of the hub (e.g. Cloudflare Access) answers with a
          // redirect to its own login. fetch can't follow that cross-site, so we'd retry forever
          // (seen on the iPad home-screen app, which has its own cookies). Reload instead: the
          // full page load shows the gate's login, which then returns here.
          const r = await fetch('/api/machines', { redirect: 'manual' });
          if (r.type === 'opaqueredirect') {
            let last = 0;
            try { last = +sessionStorage.getItem('cg-gate-reload') || 0; } catch {}
            if (Date.now() - last > 30000) { // at most once per 30 s, never a reload loop
              try { sessionStorage.setItem('cg-gate-reload', String(Date.now())); } catch {}
              location.reload(); return;
            }
            clearTimeout(connTimer); conn.hidden = false; conn.classList.add('err'); conn.textContent = 'Sign-in needed: reload this page to sign in again.';
            setTimeout(connect, 5000); return; // keep trying quietly; it reconnects once signed in
          }
          if (r.status === 401) { location.href = '/login'; return; }
          // only the Mac's own page (127.0.0.1) needs the token link; on the hub just keep retrying
          // (a dropped connection on the iPad used to show this and then stop reconnecting)
          if (!TOKEN && isLocalPage && !isHub) { clearTimeout(connTimer); conn.hidden = false; conn.classList.add('err'); conn.textContent = 'Open the link printed by Claude Grid (it contains your access token).'; return; }
        } catch {}
      }
      setTimeout(connect, 1500);
    };
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.t === 'list') {
        // The server was updated while this page stayed open (an iPhone/iPad home-screen app resumes
        // the old page instead of reloading it): load the new version once.
        if (m.version) {
          if (!uiVersion) uiVersion = m.version;
          else if (m.version !== uiVersion) { try { sessionStorage.setItem('cg-updated-to', m.version); } catch {} location.reload(); return; }
        }
        if (m.versions) macVersions = m.versions;
        if ('canProcs' in m) canProcs = !!m.canProcs;
        if (m.hubView) { // 🪟 the hub's sessions + the other Macs' in this window (2.0.63)
          const was = hubViewInfo.state; hubViewInfo = m.hubView;
          if (was !== hubViewInfo.state && stOpen('hub')) renderSettings();
          // once per app start: connected to a hub but not signed in → say what it gives, with the button
          if (native && hubViewInfo.state === 'signin' && !hubViewNoted && native.hub) { hubViewNoted = true;
            setTimeout(() => toast('Sign in to your hub once to see the hub’s and your other Macs’ sessions here too.', false, { label: 'Sign in…', run: () => native.hub('signin') }), 1500); }
        }
        if (m.kinds) kindsMap = m.kinds;
        if (Array.isArray(m.boxable)) boxable = m.boxable;
        if ('canAwake' in m) { document.body.classList.toggle('can-awake', !!m.canAwake); paintAwake(m.awake); }
        if ('hub' in m) { isHub = !!m.hub; hubName = m.machine || ''; document.body.classList.toggle('is-hub', isHub); document.body.classList.toggle('has-browser', !!m.browser); if ((m.voiceLimit || 0) !== voiceLimitAt) { const was = voiceLimitAt; voiceLimitAt = m.voiceLimit || 0; vkInfo = null; if (stOpen('voice')) renderSettings(); if (voiceLimitAt && !was) limitNotice(); } if (document.body.classList.contains('has-voice') !== !!m.voice) { document.body.classList.toggle('has-voice', !!m.voice); vkInfo = null; if (stOpen('voice')) renderSettings(); } }
        syncList(m.sessions);
        if (isHub) { setupPush(); if (!hubUpdTimer) pollHubUpdate(); }
        if (focusFromUrl) { const id = focusFromUrl; focusFromUrl = null; history.replaceState(null, '', '/'); if (frames.has(id)) { showSession(id); setTimeout(() => openSession(id), 50); } }
      }
      else if (m.t === 'size') { const f = frames.get(m.id); if (f) { f.meta.cols = m.cols; f.meta.rows = m.rows; } }
      else if (m.t === 'hubState') paintHubState(m);
      else if (m.t === 'awake') paintAwake(m.on);
      else if (m.t === 'output') { const f = frames.get(m.id); if (f) writeOut(f, m.data); }
      else if (m.t === 'snapshot') { const f = frames.get(m.id); if (f) { f.term.reset(); writeOut(f, m.data); } }
      else if (m.t === 'status') updateStatus(m.id, m.status, m.message, m.since);
      else if (m.t === 'snooze') onSnooze(m);
      else if (m.t === 'todos') onTodos(m.list);
      else if (m.t === 'prompts') onPrompts(m);
      else if (m.t === 'conns') onConns(m);
      else if (m.t === 'connNew') onConnNew(m.c);
      else if (m.t === 'procs') onProcs(m);
      else if (m.t === 'closed') removeFrame(m.id);
      else if (m.t === 'error') toast(m.message, true);
    };
  }
  const send = (o) => { if (o.t === 'input') noteAnswer(o.id, o.data); return ws && ws.readyState === 1 && ws.send(JSON.stringify(o)); };
  // ⚡ Answering Claude's question (a digit, or Enter on the chosen option) sends no hook until the approved tool has
  // *finished* (PostToolUse), so a long command kept the session orange and Turbo never moved on. Note the answer;
  // turboWaiting() treats the session as answered once its menu is gone from the screen.
  function noteAnswer(id, data) {
    const f = frames.get(id);
    if (!f) return;
    data = String(data);
    // ⚡ you sent a message (Enter) here: once Claude starts working on it, Turbo moves on, also in a session you
    // opened yourself (it used to stay there with "Back to queue")
    if (data.endsWith('\r') && turbo && id === currentId) { f.sentAt = Date.now(); for (const ms of [900, 2000, 4000]) setTimeout(() => turboCheck(), ms); }
    if (f.meta.status !== 'needs') return;
    const click = /^\x1b\[<0;\d+;\d+[mM]$/.test(data); // a mouse click on one of the menu's options (Claude Code 2.1 takes clicks)
    if (!/^([1-9]|\r)$/.test(data) && !click) return;
    if (data !== '\r' && !readMenu(f)) return; // a digit or click answers only a menu that is on screen
    f.answerAt = Date.now(); f.answerSince = f.meta.since;
    for (const ms of [900, 2000, 4000]) setTimeout(() => turboCheck(), ms);
  }

  // iPhone/iPad diagnostics → the hub's own log (journalctl -u claude-grid | grep diag). Only numbers and
  // modes, never terminal text. Helps fix what a simulated iPad doesn't show (keyboard, real touch).
  const diagLast = {};
  function diag(ev, data) {
    if (!isTouch || !isHub || Date.now() - (diagLast[ev] || 0) < 400) return;
    diagLast[ev] = Date.now();
    try { send({ t: 'diag', ev, dev: `${screen.width}x${screen.height}${isPhone() ? ' phone' : ''}${document.body.classList.contains('standalone') ? ' app' : ''}`, ...data }); } catch {}
  }

  // ---------------- frames ----------------
  let pendingFocusNew = false;
  let lastUserInput = 0; // time of the last real key / tap / paste (see term.onData)
  for (const ev of ['keydown', 'input', 'paste', 'compositionend', 'pointerdown']) document.addEventListener(ev, () => { lastUserInput = Date.now(); }, true);
  let lastPointer = ''; // 'pen' = Apple Pencil, 'touch' = finger, 'mouse'
  document.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);
  // ✍ Apple Pencil taps that do nothing (the user: "very hard to click with the pencil", 2.0.67): log what one tap did —
  // element (class/tag only, never text), movement, duration, whether a click came and whether the element was redrawn.
  { let pd = null;
    const what = (t) => t ? `${t.tagName}.${String(t.className?.baseVal ?? t.className ?? '').slice(0, 30)}` : '';
    document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'pen') pd = { t: e.target, x: e.clientX, y: e.clientY, at: performance.now(), click: false }; }, true);
    document.addEventListener('click', (e) => { if (pd && lastPointer === 'pen') { pd.click = true; pd.ct = e.target; } }, true);
    document.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'pen' || !pd) return;
      const p = pd, up = { t: e.target, moved: Math.round(Math.hypot(e.clientX - p.x, e.clientY - p.y)), ms: Math.round(performance.now() - p.at) };
      setTimeout(() => { if (pd === p) pd = null;
        diag('pen', { down: what(p.t), up: what(up.t), click: p.click ? what(p.ct) : 'none', moved: up.moved, ms: up.ms, redrawn: !p.t.isConnected, dlg: document.querySelector('dialog[open]')?.id || '' });
      }, 350);
    }, true);
  }
  function syncList(list) {
    if (!gotList && !list.length && !localStorage.getItem('cg-welcomed')) setTimeout(() => showWelcome(), 300); // 👋 first run
    gotList = true;
    const ids = list.map((s) => s.id);
    for (const id of [...frames.keys()]) if (!ids.includes(id)) removeFrame(id);
    let created = null;
    for (const s of list) {
      let f = frames.get(s.id);
      if (!f) { f = createFrame(s); created = s.id; }
      f.meta = { ...f.meta, ...s };
      f.el.querySelector('.fname').textContent = s.name;
      f.el.querySelector('.fkind').hidden = s.mode !== 'codex';
      f.el.querySelector('.fbox').hidden = !s.boxed;
      f.el.classList.toggle('agent', s.mode === 'claude' || s.mode === 'codex');
      f.el.querySelector('.fcwd').textContent = shortPath(s.cwd);
      f.el.querySelector('.fcwd').title = s.cwd;
      const sid = f.el.querySelector('.fsid'); // 🆔 the Claude/Codex conversation id (claude --resume <id>)
      sid.hidden = !s.claudeSessionId; sid.textContent = s.claudeSessionId ? s.claudeSessionId.slice(0, 8) : '';
      sid.title = s.claudeSessionId ? `Session id ${s.claudeSessionId}: click to copy` : '';
      f.el.querySelector('.ffiles').hidden = !filesOn(f);
      paintTag(f);
      const mEl = f.el.querySelector('.fmach');
      mEl.innerHTML = s.machine ? icx(`💻 ${s.machine}`) : '';
      f.el.classList.toggle('offline', !!s.offline);
      updateStatus(s.id, s.status, s.message, s.since, true);
    }
    order = ids;
    listDone = true; // ⚡ Turbo may decide now
    machines = [...new Map(list.map((x) => [x.machineKey || 'local', x.machine || ''])).entries()];
    document.body.classList.toggle('multi-machine', machines.length > 1 || isHub);
    document.body.classList.toggle('has-chrome', chromeMachines().length > 0);
    for (const id of [...hiddenIds]) if (!frames.has(id)) hiddenIds.delete(id);
    renderAttention();
    renderTagBar();
    paintTodos();
    if (!currentId || !frames.has(currentId) || !isVisible(currentId)) currentId = shownIds()[0] || null;
    if (created && pendingFocusNew) {
      pendingFocusNew = false;
      if (!isVisible(created)) { hiddenIds.delete(created); hiddenTags.delete(tagKey(frames.get(created).meta.tag)); saveHidden(); }
      currentId = created;
      setTimeout(() => openSession(created), 50);
    }
    layout();
  }

  function createFrame(s) {
    const el = document.createElement('section');
    el.className = 'frame';
    el.dataset.id = s.id;
    el.innerHTML = `
      <div class="fhead" draggable="true">
        <span class="dot"></span><span class="num"></span><span class="fmach" title="Machine"></span><span class="ftag" title="Tag — click to change"></span><span class="fkind" hidden>Codex</span><span class="kind fbox" hidden title="Boxed: Claude can only reach GitHub, Bitbucket, npm and PyPI">Boxed</span><span class="fname"></span><span class="fcwd"></span><span class="fsid" hidden title="Session id: click to copy"></span>
        <span class="fmsg"></span>
        <span class="fbtns">
          <button data-act="mic" class="fmic" title="Talk: your words are typed into the prompt, not sent (⌥Space)" aria-label="Talk">${ic('mic')}</button>
          <button data-act="say" class="fsay" title="Read aloud (⌥⇧Space)" aria-label="Read aloud">${ic('speaker')}</button>
          <button data-act="todos" class="ftodo" title="Todos for this session">${ic('todo')}<span class="n"></span></button>
          <button data-act="ack" class="ack" title="Mark as done — stop highlighting (⌘D)">${ic('check')}Done</button>
          <button data-act="snooze" class="snz" title="Snooze — remind me later">${ic('moon')}</button>
          <button data-act="files" class="ffiles" hidden title="Server files: look at this server's files and download them to this device" aria-label="Server files">${ic('folder')}</button>
          <button data-act="attach" class="fattach" title="Send a file: pick files to send to this session's machine (or drop them on the session); their paths are typed in for Claude" aria-label="Send a file">${ic('clip')}</button>
          <button data-act="text" class="ftext" title="Copy text: the session's text and links, to select and copy (or ⌥-drag in the terminal, then ⌘C)" aria-label="Copy text">${ic('page')}</button>
          <button data-act="rename" title="Rename (or double-click the name)">${ic('pencil')}</button>
          <button data-act="hide" title="Hide this session — for screen sharing (⌘⇧H)">${ic('eye-off')}</button>
          <button data-act="view" title="Focus on this session / back to grid (Ctrl+Shift+F)">${ic('expand')}</button>
          <button data-act="restart" title="Restart (resumes the same conversation)">${ic('restart')}</button>
          <button data-act="close" title="Close session">${ic('x')}</button>
        </span>
      </div>
      <div class="fterm"></div>
      <div class="fprop" hidden><button type="button" class="fp-use"><span class="fp-l">${ic('todo')} Next</span><span class="fp-t"></span></button><button type="button" class="fp-more" title="All todos for this session"></button><button type="button" class="fp-x" title="Not now" aria-label="Not now">✕</button></div>
      <div class="ffind" hidden><input type="text" placeholder="Find in this session" aria-label="Find in this session" spellcheck="false" autocomplete="off"><span class="ff-n"></span><button type="button" class="ff-prev" title="Previous (⇧↩)" aria-label="Previous">${ic('up')}</button><button type="button" class="ff-next" title="Next (↩)" aria-label="Next"><svg class="i" style="transform:rotate(180deg)"><use href="#i-up"/></svg></button><button type="button" class="ff-x" title="Close (Esc)" aria-label="Close">${ic('x')}</button></div>
      <div class="drop-hint"></div>`;
    grid.appendChild(el);

    const term = new Terminal({
      fontFamily: 'Menlo, "SF Mono", Monaco, monospace',
      fontSize: fontSize(),
      scrollback: 10000,
      macOptionIsMeta: true,
      macOptionClickForcesSelection: true, // Claude Code takes the mouse: ⌥-drag still selects text to copy (⌘C)
      cursorBlink: true,
      allowProposedApi: true,
      theme: termTheme(),
      linkHandler: { activate: (e, uri) => openLink(uri, s.id), allowNonHttpProtocols: false },
      minimumContrastRatio: 4.5, // keeps text readable even if a program picks low-contrast colors
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon.WebLinksAddon((e, uri) => openLink(uri, s.id)));
    const search = window.SearchAddon ? new SearchAddon.SearchAddon() : null; // ⌘F / Ctrl+F: find words in this session
    if (search) term.loadAddon(search);
    // OSC 8 links: keep the last addresses for the 📄 Text & links sheet (false = xterm still handles it too)
    const links = [];
    // 📋 OSC 52 = a program puts text on the clipboard. Claude Code 2.1 selects text itself (mouse mode) and says "copied N
    // chars to clipboard", but xterm.js ignores OSC 52, so nothing was copied. Write only (a read request "?" is refused:
    // a program must never read your clipboard), at most 1 MB, only while this window is in front.
    try {
      term.parser.registerOscHandler(52, (d) => {
        const b64 = d.slice(d.indexOf(';') + 1);
        if (!b64 || b64 === '?' || b64.length > 1400000 || !document.hasFocus()) return true;
        try {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          navigator.clipboard.writeText(new TextDecoder().decode(bytes)).catch(() => {});
        } catch {}
        return true;
      });
    } catch {}
    try { term.parser.registerOscHandler(8, (d) => { const uri = d.slice(d.indexOf(';') + 1); if (/^https?:\/\//i.test(uri) && links[links.length - 1] !== uri) { links.push(uri); if (links.length > 40) links.shift(); } return false; }); } catch {}
    term.open(el.querySelector('.fterm'));

    const f = { id: s.id, el, term, fit, meta: s, title: '', lastSize: '', links, search };
    frames.set(s.id, f);
    setupFind(f);

    // Only a real key/tap/paste claims the size. xterm also answers the program by itself (focus in/out
    // when you switch windows, cursor reports…); those used to make the Mac take the size back from
    // the phone all the time, and Claude redrew everything in a tiny window.
    term.onData((data) => { if (Date.now() - lastUserInput < 1500) claimSize(f); send({ t: 'input', id: s.id, data }); });
    term.onTitleChange((title) => { f.title = title; renderMsg(f); });
    // focus from a click/tap claims the size; focus coming back by itself (switching windows) does not
    term.textarea.addEventListener('focus', () => { setFocused(s.id); if (Date.now() - lastUserInput < 1500) claimSize(f); });
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      if (isShortcut(e) || isFindKey(e) || isTalkKey(e)) return false; // handled by the window listener
      if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        send({ t: 'input', id: s.id, data: '\x1b\r' }); // new line inside Claude's prompt
        e.preventDefault();
        return false;
      }
      return true;
    });

    el.querySelector('.fbtns').addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (act === 'ack') send({ t: 'ack', id: s.id });
      if (act === 'mic') toggleMic(s.id);
      if (act === 'say') readAloud(s.id);
      if (act === 'todos') showTodos(s.id);
      if (act === 'snooze') snoozeSheet(s.id);
      if (act === 'text') textSheet(f);
      if (act === 'files') openFiles(f.meta.cwd);
      if (act === 'attach') { pickFor = s.id; imagePicker.click(); } // straight from the click: the file dialog needs it
      if (act === 'rename') startRename(f, el.querySelector('.fname'));
      if (act === 'hide') hideSession(s.id);
      if (act === 'view') { currentId = s.id; setView(view === 'focus' ? 'grid' : 'focus'); }
      if (act === 'restart' && ask(`Restart "${f.meta.name}"? The Claude conversation will be resumed.`)) send({ t: 'restart', id: s.id });
      if (act === 'close' && ask(`Close "${f.meta.name}"? This ends the terminal.`)) send({ t: 'close', id: s.id });
    });
    // ☑ the next todo of this session, offered as the next prompt (see paintFrameTodos)
    el.querySelector('.fprop').addEventListener('click', (e) => {
      if (e.target.closest('.fp-x')) { f.propOff = true; paintFrameTodos(f); if (!isTouch) term.focus(); return; }
      if (e.target.closest('.fp-more')) return showTodos(s.id);
      const next = sessionTodos(s.id)[0];
      if (next) useTodo(next);
    });
    el.querySelector('.fhead').addEventListener('click', (e) => { if (!e.target.closest('button')) term.focus(); });
    el.querySelector('.fhead').addEventListener('dblclick', (e) => {
      if (e.target.closest('.fname')) return;
      if (!e.target.closest('button')) { currentId = s.id; setView(view === 'focus' ? 'grid' : 'focus'); }
    });
    el.querySelector('.fname').addEventListener('dblclick', (e) => { e.stopPropagation(); startRename(f, e.currentTarget); });
    el.querySelector('.ftag').addEventListener('click', (e) => { e.stopPropagation(); startTagEdit(f, e.currentTarget); });
    el.querySelector('.fsid').addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = f.meta.claudeSessionId; if (!id) return;
      try { await navigator.clipboard.writeText(id); toast('Session id copied'); } catch { toast('Could not copy the session id', true); }
    });
    el.querySelector('.fsid').addEventListener('dblclick', (e) => e.stopPropagation());
    el.querySelector('.ftag').addEventListener('dblclick', (e) => e.stopPropagation());

    makeFrameDraggable(el, s.id);
    if (isTouch) addTouchScroll(f, el.querySelector('.fterm'));

    new ResizeObserver(() => refit(f)).observe(el.querySelector('.fterm'));
    return f;
  }

  // ---------- tags & hiding (for screen sharing) ----------
  const TAG_COLORS = ['#e5484d', '#3e8ed0', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#e54d9a', '#d97706', '#6e56cf', '#0d9488'];
  const NO_TAG = '\u0000none';
  const tagKey = (t) => (t ? t.toLowerCase() : NO_TAG);
  function tagColor(t) {
    if (!t) return 'transparent';
    let h = 0;
    for (const c of t.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return TAG_COLORS[h % TAG_COLORS.length];
  }
  const loadSet = (k) => { try { return new Set(JSON.parse(localStorage.getItem(k)) || []); } catch { return new Set(); } };
  let hiddenTags = loadSet('cg-hidden-tags');
  let hiddenMachines = loadSet('cg-hidden-machines');
  let machines = []; // [[key, name]]
  let macVersions = {}; // hub only: machine key → that Mac's Claude Grid version ('' = older than 2.0.42)
  let hiddenIds = loadSet('cg-hidden-ids');
  const saveHidden = () => {
    localStorage.setItem('cg-hidden-tags', JSON.stringify([...hiddenTags]));
    localStorage.setItem('cg-hidden-ids', JSON.stringify([...hiddenIds]));
    localStorage.setItem('cg-hidden-machines', JSON.stringify([...hiddenMachines]));
    if (pushSub) syncPush(false);
  };
  function isVisible(id) {
    const f = frames.get(id);
    if (!f) return false;
    return !hiddenIds.has(id) && !hiddenTags.has(tagKey(f.meta.tag)) && !hiddenMachines.has(f.meta.machineKey || 'local');
  }
  const shownIds = () => order.filter(isVisible);
  const allTags = () => {
    const seen = new Map();
    for (const id of order) { const t = frames.get(id)?.meta.tag; if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t); }
    return [...seen.values()];
  };
  // tags of sessions and of todos (a tag can be used only on todos): for the tag bar and suggestions
  const everyTag = () => {
    const seen = new Map(allTags().map((t) => [t.toLowerCase(), t]));
    for (const t of todos) if (t.tag && !seen.has(t.tag.toLowerCase())) seen.set(t.tag.toLowerCase(), t.tag);
    return [...seen.values()];
  };
  function setHidden(fn) { fn(); saveHidden(); afterVisibilityChange(); }
  function afterVisibilityChange() {
    const shown = shownIds();
    if (!shown.includes(currentId)) currentId = shown[0] || null;
    if (focusedId && !shown.includes(focusedId)) focusedId = null;
    layout();
    renderAttention();
    renderTagBar();
    paintTodos(); // a hidden session's todos are hidden with it
  }
  const hideSession =(id) => id && setHidden(() => hiddenIds.add(id));
  const showSession = (id) => setHidden(() => {
    hiddenIds.delete(id);
    const f = frames.get(id); if (f) { hiddenTags.delete(tagKey(f.meta.tag)); hiddenMachines.delete(f.meta.machineKey || 'local'); } // showing one also shows its groups
  });
  const toggleTag = (key) => setHidden(() => (hiddenTags.has(key) ? hiddenTags.delete(key) : hiddenTags.add(key)));
  function onlyTag(key) { // show only this tag (handy right before sharing your screen)
    setHidden(() => {
      hiddenTags = new Set([NO_TAG, ...everyTag().map(tagKey)].filter((k) => k !== key));
      for (const id of [...hiddenIds]) if (tagKey(frames.get(id)?.meta.tag) === key) hiddenIds.delete(id);
    });
  }
  const showAll = () => setHidden(() => { hiddenTags.clear(); hiddenIds.clear(); hiddenMachines.clear(); });
  const toggleMachine = (key) => setHidden(() => (hiddenMachines.has(key) ? hiddenMachines.delete(key) : hiddenMachines.add(key)));

  // ---------- split-pane layout (rows of frames, sizes as fractions) ----------
  // rows: [{ h, items: [{ id, w }] }]   — saved per window in localStorage
  // A separate layout is remembered for each "what's hidden" combination,
  // so hiding/showing terminals never scrambles your normal layout.
  let rowsMap = {};
  try { rowsMap = JSON.parse(localStorage.getItem('cg-rows-map')) || {}; } catch { rowsMap = {}; }
  if (!rowsMap['']) { try { const legacy = JSON.parse(localStorage.getItem('cg-rows')); if (legacy) rowsMap[''] = legacy; } catch {} }
  let rowsKey = '';
  let rows = rowsMap[''] || [];
  function useRowsFor(key) {
    if (key === rowsKey) return;
    rowsMap[rowsKey] = rows;
    rowsKey = key;
    rows = rowsMap[key] || [];
    rowsSig = '';
  }
  const saveRows = () => {
    rowsMap[rowsKey] = rows;
    const keys = Object.keys(rowsMap);
    if (keys.length > 15) for (const k of keys.slice(0, keys.length - 15)) if (k !== '' && k !== rowsKey) delete rowsMap[k];
    localStorage.setItem('cg-rows-map', JSON.stringify(rowsMap));
  };

  function defaultRows(ids) {
    const n = ids.length;
    const cols = n <= 3 ? Math.max(1, n) : Math.ceil(Math.sqrt(n));
    const out = [];
    for (let i = 0; i < n; i += cols) out.push({ h: 1, items: ids.slice(i, i + cols).map((id) => ({ id, w: 1 })) });
    return normalize(out);
  }
  function normalize(rs) {
    rs = rs.filter((r) => r.items.length);
    const th = rs.reduce((a, r) => a + r.h, 0) || 1;
    for (const r of rs) {
      r.h /= th;
      const tw = r.items.reduce((a, it) => a + it.w, 0) || 1;
      for (const it of r.items) it.w /= tw;
    }
    return rs;
  }
  // keep rows in sync with the list of sessions
  let gotList = false, listDone = false;
  function reconcileRows() {
    if (!gotList) return; // wait for the server's session list before touching the saved layout
    const shown = shownIds();
    const ids = new Set(shown);
    for (const r of rows) r.items = r.items.filter((it) => ids.has(it.id));
    rows = rows.filter((r) => r.items.length);
    const placed = new Set(rows.flatMap((r) => r.items.map((it) => it.id)));
    const missing = shown.filter((id) => !placed.has(id));
    if (!rows.length) { rows = defaultRows(shown); saveRows(); return; }
    const maxPerRow = Math.max(2, Math.ceil(Math.sqrt(shown.length)));
    for (const id of missing) {
      let r = rows.slice().sort((a, b) => a.items.length - b.items.length)[0];
      if (!r || r.items.length >= maxPerRow) { r = { h: 1 / Math.max(1, rows.length), items: [] }; rows.push(r); }
      r.items.push({ id, w: 1 / Math.max(1, r.items.length) });
    }
    rows = normalize(rows);
    // slots always follow the session order (numbers 1,2,3… read left→right, top→bottom)
    const flat = rows.flatMap((r) => r.items.map((it) => it.id));
    if (flat.join() !== shown.join()) { let i = 0; for (const r of rows) for (const it of r.items) it.id = shown[i++]; rowsSig = ''; }
    saveRows();
  }
  const flatIds = () => rows.flatMap((r) => r.items.map((it) => it.id));
  // put a new order of the *visible* sessions back into the full list (hidden ones keep their places)
  function mergeOrder(visibleIds) {
    const it = visibleIds[Symbol.iterator]();
    return order.map((id) => (isVisible(id) ? it.next().value || id : id));
  }
  // saved layouts for other "hidden" combinations follow the new order too (same slots, new order)
  function resortOtherLayouts(full) {
    for (const [k, rs] of Object.entries(rowsMap)) {
      if (k === rowsKey || !Array.isArray(rs)) continue;
      const ids = rs.flatMap((r) => r.items.map((it) => it.id)).sort((a, b) => full.indexOf(a) - full.indexOf(b));
      let i = 0;
      for (const r of rs) for (const it of r.items) it.id = ids[i++];
    }
  }
  function syncServerOrder() {
    const full = mergeOrder(flatIds());
    if (full.join() !== order.join()) { order = full; resortOtherLayouts(full); saveRows(); send({ t: 'setOrder', ids: full }); }
  }
  function commitOrder(full) {
    const vis = full.filter(isVisible);
    let k = 0;
    for (const r of rows) for (const it of r.items) it.id = vis[k++];
    resortOtherLayouts(full);
    saveRows();
    if (full.join() !== order.join()) send({ t: 'setOrder', ids: full });
    order = full.slice();
    rowsSig = '';
    layout();
  }
  // reorder so each tag's terminals sit together (order of first appearance, untagged last)
  function groupByTag() {
    const tags = allTags().map(tagKey);
    const rank = (id) => { const k = tagKey(frames.get(id)?.meta.tag); const i = tags.indexOf(k); return i < 0 ? tags.length : i; };
    const full = order.map((id, i) => [id, rank(id), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
    commitOrder(full);
    toast('Grouped by tag');
  }

  let rowsSig = '';
  function renderRows() {
    const sig = rows.map((r) => r.items.map((it) => it.id).join(',')).join('|') + '#' + frames.size;
    if (sig === rowsSig) { // same structure: only update sizes
      [...grid.querySelectorAll(':scope > .row')].forEach((rowEl, ri) => {
        const r = rows[ri]; if (!r) return;
        rowEl.style.flex = `${r.h} 1 0`;
        r.items.forEach((it) => { const f = frames.get(it.id); if (f) f.el.style.flex = `${it.w} 1 0`; });
      });
      return;
    }
    rowsSig = sig;
    const active = document.activeElement;
    // detach frames, rebuild row containers + gutters, reattach frames
    for (const f of frames.values()) f.el.remove();
    grid.innerHTML = '';
    for (const f of frames.values()) if (!isVisible(f.id)) stash.appendChild(f.el); // hidden: kept alive, off screen
    rows.forEach((r, ri) => {
      if (ri > 0) grid.appendChild(gutter('row', ri));
      const rowEl = document.createElement('div');
      rowEl.className = 'row';
      rowEl.style.flex = `${r.h} 1 0`;
      r.items.forEach((it, ii) => {
        if (ii > 0) rowEl.appendChild(gutter('col', ri, ii));
        const f = frames.get(it.id);
        if (!f) return;
        f.el.style.flex = `${it.w} 1 0`;
        rowEl.appendChild(f.el);
      });
      grid.appendChild(rowEl);
    });
    if (active && active !== document.body && document.contains(active)) active.focus();
  }

  // drag the gap between two frames (or two rows) to resize
  function gutter(kind, ri, ii) {
    const g = document.createElement('div');
    g.className = `gutter g-${kind}`;
    g.title = 'Drag to resize · double-click to make equal';
    g.addEventListener('dblclick', () => {
      if (kind === 'row') rows.forEach((r) => (r.h = 1));
      else rows[ri].items.forEach((it) => (it.w = 1));
      rows = normalize(rows); saveRows(); layout();
    });
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      g.classList.add('active');
      const A = kind === 'row' ? rows[ri - 1] : rows[ri].items[ii - 1];
      const B = kind === 'row' ? rows[ri] : rows[ri].items[ii];
      const key = kind === 'row' ? 'h' : 'w';
      const prevEl = g.previousElementSibling, nextEl = g.nextElementSibling;
      const a0 = A[key], b0 = B[key];
      const pxA = kind === 'row' ? prevEl.offsetHeight : prevEl.offsetWidth;
      const pxB = kind === 'row' ? nextEl.offsetHeight : nextEl.offsetWidth;
      const start = kind === 'row' ? e.clientY : e.clientX;
      const move = (ev) => {
        const d = (kind === 'row' ? ev.clientY : ev.clientX) - start;
        const total = pxA + pxB, sum = a0 + b0;
        const na = clamp(pxA + d, 80, total - 80);
        A[key] = (na / total) * sum;
        B[key] = sum - A[key];
        prevEl.style.flex = `${A[key]} 1 0`;
        nextEl.style.flex = `${B[key]} 1 0`;
      };
      const up = () => {
        g.removeEventListener('pointermove', move);
        g.removeEventListener('pointerup', up);
        g.classList.remove('active');
        saveRows();
        frames.forEach(refit);
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
    });
    return g;
  }

  // drag a frame's header onto another frame:
  //   left / right edge → put it beside, bottom edge → new row below, middle → swap
  function dropZone(el, e) {
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (y > 0.75) return 'bottom';
    if (x < 0.25) return 'left';
    if (x > 0.75) return 'right';
    return 'center';
  }
  function makeFrameDraggable(el, id) {
    const head = el.querySelector('.fhead');
    head.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/cg-id', id); e.dataTransfer.effectAllowed = 'move'; document.body.classList.add('dragging'); });
    head.addEventListener('dragend', () => document.body.classList.remove('dragging'));
    el.addEventListener('dragover', (e) => {
      if (isFileDrag(e)) { // files from Finder → type their paths into this terminal
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        el.dataset.drop = 'files';
        return;
      }
      if (!e.dataTransfer.types.includes('text/cg-id')) return;
      e.preventDefault();
      el.dataset.drop = dropZone(el, e);
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) delete el.dataset.drop; });
    el.addEventListener('drop', (e) => {
      if (isFileDrag(e)) {
        e.preventDefault();
        e.stopPropagation();
        delete el.dataset.drop;
        dropFiles(id, e.dataTransfer.files);
        return;
      }
      const zone = el.dataset.drop; delete el.dataset.drop;
      document.body.classList.remove('dragging');
      const from = e.dataTransfer.getData('text/cg-id');
      if (!from || from === id) return;
      e.preventDefault();
      placeFrame(from, id, zone || 'center');
    });
  }
  // ---------- drop files from Finder into a terminal ----------
  const isFileDrag = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files') && !e.dataTransfer.types.includes('text/cg-id');
  // escape like Terminal.app does: /My Folder/a.png → /My\ Folder/a.png
  const shellEscape = (p) => p.replace(/([^A-Za-z0-9_\-.,:\/@+=%])/g, '\\$1');
  function dropFiles(id, fileList) {
    const f = frames.get(id);
    if (!f) return;
    if (!native) return attachFiles(id, fileList); // a browser can't see file paths: upload images instead
    // a session on another machine (the server) can't read this Mac's disk: send the files there
    if (f.meta.machineKey && f.meta.machineKey !== 'local') return attachFiles(id, fileList);
    const paths = [...fileList].map((file) => native?.pathForFile?.(file) || '').filter(Boolean);
    if (!paths.length) {
      toast('Could not read the dropped file path.', true);
      return;
    }
    f.term.paste(paths.map(shellEscape).join(' ') + ' ');
    focusFrame(id);
  }
  // ---------- attach images (📎 on the iPad, paste or drop in a browser) ----------
  // The image is uploaded to the machine that runs the session (the hub forwards it to a Mac),
  // saved in ~/.claude-grid/uploads there, and its path is typed into the terminal, just like
  // dropping a file in the Mac app. Claude then reads the image with your next message.
  const IMG_OK = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  async function prepareImage(file) {
    if (IMG_OK.includes(file.type) && file.size <= 4.5e6) return file;
    // iPad photos (HEIC) or very large images → JPEG, at most 2048 px on the long side
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const k = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88));
    } finally { URL.revokeObjectURL(url); }
  }
  const isImageFile = (x) => /^image\//.test(x.type) || /\.(heic|heif)$/i.test(x.name || '');
  const isVideoFile = (x) => /^video\//.test(x.type) || /\.(mov|mp4|m4v|webm)$/i.test(x.name || '');
  // 📦 ZIP and PDF go as they are, like videos (the server checks their first bytes)
  const isDocFile = (x) => /^application\/(zip|x-zip-compressed|pdf)$/.test(x.type) || /\.(zip|pdf)$/i.test(x.name || '');
  const VIDEO_MAX = 95 * 1024 * 1024; // Cloudflare's upload limit is 100 MB
  // XMLHttpRequest instead of fetch: it reports upload progress (a video can take a while)
  function upload(id, blob, name, onProgress) {
    return new Promise((resolve, reject) => {
      const q = new URLSearchParams({ id, name });
      if (TOKEN) q.set('token', TOKEN);
      const x = new XMLHttpRequest();
      x.open('POST', `/api/upload?${q}`);
      x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
      x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
      x.onload = () => {
        let j = {}; try { j = JSON.parse(x.responseText); } catch {}
        if (x.status === 200 && j.path) resolve(j.path); else reject(new Error(j.error || `HTTP ${x.status}`));
      };
      x.onerror = () => reject(new Error('connection lost'));
      x.send(blob);
    });
  }
  async function attachFiles(id, files) {
    const f = frames.get(id);
    const list = [...files].filter((x) => x.size > 0); // any file (2.0.82); folders and empty files can't be sent
    if (!f || !list.length) return toast('Choose one or more files (a folder can’t be sent: zip it first).', true);
    const paths = []; let videos = 0, docs = 0;
    for (const [i, file] of list.entries()) {
      const doc = !isImageFile(file) && !isVideoFile(file), video = !doc && isVideoFile(file);
      const kind = doc ? (isDocFile(file) ? (/pdf/i.test(file.type + file.name) ? 'PDF' : 'ZIP file') : 'file') : video ? 'video' : 'image';
      const what = `${kind}${list.length > 1 ? ` ${i + 1} of ${list.length}` : ''}`;
      if ((video || doc) && file.size > VIDEO_MAX) { toast(`${file.name || `The ${kind}`} is too large (max 95 MB).${video ? ' Trim it or send a shorter clip.' : ''}`, true); continue; }
      toast(`Sending ${what}…`);
      try {
        const blob = video || doc ? file : await prepareImage(file); // videos and files go as they are
        let last = -1;
        paths.push(await upload(id, blob, file.name || (doc ? 'file' : video ? 'video' : 'image'), (pct) => {
          if (pct - last >= 10 || pct === 100) { last = pct; toast(`Sending ${what}… ${pct}%`); }
        }));
        if (video) videos++; if (doc) docs++;
      } catch (e) { toast(`Could not attach ${file.name || `the ${kind}`}: ${e.message}`, true); }
    }
    if (!paths.length) return;
    claimSize(f);
    f.term.paste(paths.map(shellEscape).join(' ') + ' ');
    toast(docs && !videos ? `${docs > 1 ? 'Files' : 'File'} attached. Tell Claude what to do with ${docs > 1 ? 'them' : 'it'} and press ↩`
      : videos ? `${videos > 1 ? 'Videos' : 'Video'} attached. Tell Claude what to look for (it takes frames from the video with ffmpeg) and press ↩`
      : paths.length > 1 ? `${paths.length} images attached` : 'Image attached. Add your message and press ↩');
    focusFrame(id);
  }
  const imagePicker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
  document.body.appendChild(imagePicker);
  let pickFor = null;
  imagePicker.addEventListener('change', () => { if (pickFor && imagePicker.files.length) attachFiles(pickFor, imagePicker.files); imagePicker.value = ''; });
  // pasting an image (⌘V in a browser on the hub, or the iPad) → attach it; text pastes stay normal
  document.addEventListener('paste', (e) => {
    if (native) return; // in the Mac app, Claude Code reads images from the clipboard itself (Ctrl+V)
    const files = [...(e.clipboardData?.files || [])].filter((x) => /^image\//.test(x.type));
    if (!files.length || e.clipboardData.getData('text/plain')) return;
    const id = currentSessionId();
    if (!id) return;
    e.preventDefault(); e.stopPropagation();
    attachFiles(id, files);
  }, true);

  // dropping a file anywhere else must not navigate away from the app
  window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (isFileDrag(e)) e.preventDefault(); });

  function locate(id) {
    for (let ri = 0; ri < rows.length; ri++) {
      const ii = rows[ri].items.findIndex((it) => it.id === id);
      if (ii >= 0) return { ri, ii };
    }
    return null;
  }
  function placeFrame(from, to, zone) {
    const a = locate(from), b = locate(to);
    if (!a || !b) return;
    if (zone === 'center') {
      const A = rows[a.ri].items[a.ii], B = rows[b.ri].items[b.ii];
      [A.id, B.id] = [B.id, A.id];
    } else {
      const [moved] = rows[a.ri].items.splice(a.ii, 1);
      const nb = locate(to);
      if (zone === 'bottom') {
        rows.splice(nb.ri + 1, 0, { h: rows[nb.ri].h, items: [{ id: moved.id, w: 1 }] });
      } else {
        const row = rows[nb.ri];
        moved.w = 1 / Math.max(1, row.items.length);
        row.items.splice(nb.ii + (zone === 'right' ? 1 : 0), 0, moved);
      }
    }
    rows = normalize(rows);
    saveRows();
    syncServerOrder();
    layout();
  }
  // reorder from the focus-mode tab strip
  // ---------- reorder tabs (focus mode): drag like browser tabs ----------
  // The grid keeps its shape; sessions just fill the slots in the new order.
  function applyOrder(visibleIds) { commitOrder(mergeOrder(visibleIds)); }
  function moveInOrder(from, to, after) {
    const ids = flatIds().filter((x) => x !== from);
    let i = ids.indexOf(to);
    if (i < 0) return;
    ids.splice(after ? i + 1 : i, 0, from);
    if (ids.join() !== flatIds().join()) applyOrder(ids);
  }
  function moveCurrent(d) { // ⌘⇧← / ⌘⇧→
    const id = view === 'focus' ? currentId : (focusedId || currentId);
    const ids = flatIds();
    const i = ids.indexOf(id), j = i + d;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    applyOrder(ids);
    frames.get(id)?.term.focus();
  }
  let tabDrag = null;
  function makeTabDraggable(t, id) {
    t.addEventListener('dragstart', (e) => {
      tabDrag = id;
      e.dataTransfer.setData('text/cg-id', id);
      e.dataTransfer.effectAllowed = 'move';
      t.classList.add('dragging');
    });
    t.addEventListener('dragend', () => {
      tabDrag = null;
      tablist.querySelectorAll('.tab').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after'));
      renderTabs();
    });
    t.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/cg-id')) return;
      e.preventDefault();
      const r = t.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      t.classList.toggle('drop-after', after);
      t.classList.toggle('drop-before', !after);
    });
    t.addEventListener('dragleave', () => t.classList.remove('drop-before', 'drop-after'));
    t.addEventListener('drop', (e) => {
      const after = t.classList.contains('drop-after');
      t.classList.remove('drop-before', 'drop-after');
      const from = e.dataTransfer.getData('text/cg-id') || tabDrag;
      tabDrag = null;
      if (from && from !== id) { e.preventDefault(); moveInOrder(from, id, after); }
    });
  }

  // rename in place: Enter saves, Esc cancels
  function startRename(f, nameEl) {
    if (!nameEl || nameEl.querySelector('input')) return;
    const input = document.createElement('input');
    input.className = 'rename';
    input.value = f.meta.name;
    input.size = Math.max(8, f.meta.name.length + 2);
    nameEl.textContent = '';
    nameEl.appendChild(input);
    const head = nameEl.closest('[draggable]');
    if (head) head.draggable = false;
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (head) head.draggable = true;
      nameEl.textContent = save && v ? v : f.meta.name;
      if (save && v && v !== f.meta.name) send({ t: 'rename', id: f.id, name: v });
      setTimeout(renderTabs, 0);
      if (view === 'focus' || f.id === focusedId) f.term.focus();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('input', () => { input.size = Math.max(8, input.value.length + 2); });
    input.addEventListener('blur', () => finish(true));
    ['click', 'dblclick', 'mousedown'].forEach((ev) => input.addEventListener(ev, (e) => e.stopPropagation()));
  }

  function paintTag(f) {
    const t = f.meta.tag || '';
    const el = f.el.querySelector('.ftag');
    if (el.querySelector('input')) return;
    el.textContent = t || '+ tag';
    el.classList.toggle('empty', !t);
    el.style.setProperty('--tagc', tagColor(t));
    f.el.style.setProperty('--tagc', t ? tagColor(t) : 'transparent');
    f.el.classList.toggle('has-tag', !!t);
  }
  // edit a tag in place (suggests existing tags); empty = remove the tag
  function startTagEdit(f, el) {
    if (!el || el.querySelector('input')) return;
    const input = document.createElement('input');
    input.className = 'rename tagedit';
    input.value = f.meta.tag || '';
    input.placeholder = 'tag';
    input.setAttribute('list', 'tag-list');
    input.size = Math.max(8, input.value.length + 2);
    el.textContent = '';
    el.appendChild(input);
    const head = el.closest('[draggable]');
    if (head) head.draggable = false;
    input.focus(); input.select();
    let done = false;
    const finish = (save) => {
      if (done) return; done = true;
      if (head) head.draggable = true;
      const v = input.value.replace(/\s+/g, ' ').trim();
      input.remove();
      if (save && v !== (f.meta.tag || '')) { send({ t: 'setTag', id: f.id, tag: v }); f.meta.tag = v; if (v) localStorage.setItem('cg-last-tag', v); }
      paintTag(f);
      f.term.focus();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('input', () => { input.size = Math.max(8, input.value.length + 2); });
    input.addEventListener('blur', () => finish(true));
    ['click', 'dblclick', 'mousedown'].forEach((ev) => input.addEventListener(ev, (e) => e.stopPropagation()));
  }

  // bar under the top bar: one chip per tag (click = hide/show, ⌥-click = show only this tag)
  function renderTagBar() {
    if (heldBack(renderTagBar)) return; // 👆 not under a finger
    const bar = document.getElementById('tagbar');
    const list = document.getElementById('taglist');
    const tags = everyTag();
    const hiddenCount = order.filter((id) => !isVisible(id)).length;
    document.getElementById('tag-list').innerHTML = tags.map((t) => `<option value="${esc(t)}">`).join('');
    const show = tags.length > 0 || hiddenCount > 0 || machines.length > 1;
    bar.hidden = !show;
    document.body.classList.toggle('has-tagbar', show);
    list.innerHTML = '';
    if (machines.length > 1) {
      for (const [key, name] of machines) {
        const n = order.filter((id) => (frames.get(id)?.meta.machineKey || 'local') === key).length;
        const offline = order.some((id) => (frames.get(id)?.meta.machineKey || 'local') === key && frames.get(id)?.meta.offline);
        const c = document.createElement('button');
        c.className = 'tagchip machine' + (hiddenMachines.has(key) ? ' off' : '') + (offline ? ' is-offline' : '');
        c.innerHTML = `<span></span><em>${n}</em>`;
        c.querySelector('span').innerHTML = icx(`💻 ${name || 'This Mac'}${offline ? ' (offline)' : ''}`);
        c.title = hiddenMachines.has(key) ? 'Hidden — click to show' : 'Click to hide this machine’s sessions';
        c.onclick = () => toggleMachine(key);
        list.appendChild(c);
      }
      const sep = document.createElement('span'); sep.className = 'tagsep'; list.appendChild(sep);
    }
    const entries = tags.map((t) => [t, tagKey(t)]);
    const untagged = order.filter((id) => !frames.get(id)?.meta.tag).length + todos.filter((t) => !t.done && !todoTag(t)).length;
    if (tags.length && (untagged || hiddenTags.has(NO_TAG))) entries.push(['no tag', NO_TAG]);
    for (const [label, key] of entries) {
      const n = order.filter((id) => tagKey(frames.get(id)?.meta.tag) === key).length;
      const nTodo = todos.filter((t) => !t.done && tagKey(todoTag(t)) === key).length;
      const c = document.createElement('button');
      c.className = 'tagchip' + (hiddenTags.has(key) ? ' off' : '');
      c.style.setProperty('--tagc', key === NO_TAG ? 'var(--muted)' : tagColor(label));
      c.innerHTML = `<i></i><span></span><em>${n || !nTodo ? n : `${ic('todo')}${nTodo}`}</em>`; // a tag used only on todos: count those
      c.querySelector('span').textContent = label;
      c.title = hiddenTags.has(key)
        ? `"${label}" is hidden — click to show`
        : `Click to hide "${label}" · ⌥-click to show ONLY "${label}" (before sharing your screen)`;
      c.onclick = (e) => (e.altKey ? onlyTag(key) : toggleTag(key));
      list.appendChild(c);
    }
    const g = document.getElementById('btn-group');
    g.hidden = tags.length < 2;
    const h = document.getElementById('btn-hidden');
    h.hidden = hiddenCount === 0;
    h.innerHTML = icx(`🙈 ${hiddenCount} hidden`);
    requestAnimationFrame(() => frames.forEach(refit));
  }

  // list of hidden terminals (opened only when you click it)
  function openHiddenMenu() {
    closeHiddenMenu();
    const hidden = order.filter((id) => !isVisible(id));
    if (!hidden.length) return;
    const m = document.createElement('div');
    m.id = 'hidden-menu';
    m.innerHTML = '<div class="hm-title">Hidden sessions</div>';
    for (const id of hidden) {
      const f = frames.get(id);
      const row = document.createElement('div');
      row.className = `hm-row s-${f.meta.status}`;
      row.innerHTML = '<span class="dot"></span><span class="hm-tag"></span><b></b><button>Show</button>';
      row.querySelector('b').textContent = f.meta.name;
      const tg = row.querySelector('.hm-tag');
      if (f.meta.tag) { tg.textContent = f.meta.tag; tg.style.setProperty('--tagc', tagColor(f.meta.tag)); } else tg.remove();
      row.querySelector('button').onclick = () => { closeHiddenMenu(); showSession(id); focusFrame(id); };
      m.appendChild(row);
    }
    const all = document.createElement('button');
    all.className = 'primary hm-all';
    all.textContent = 'Show all';
    all.onclick = () => { closeHiddenMenu(); showAll(); };
    m.appendChild(all);
    document.body.appendChild(m);
    const r = document.getElementById('btn-hidden').getBoundingClientRect();
    const anchor = r.width ? r : attention.getBoundingClientRect();
    m.style.top = `${anchor.bottom + 6}px`;
    m.style.left = `${Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, anchor.right - m.offsetWidth))}px`;
    setTimeout(() => document.addEventListener('mousedown', outsideClose), 0);
  }
  function outsideClose(e) { if (!e.target.closest('#hidden-menu')) closeHiddenMenu(); }
  function closeHiddenMenu() { document.getElementById('hidden-menu')?.remove(); document.removeEventListener('mousedown', outsideClose); }
  function currentSessionId() { return view === 'focus' ? currentId : (focusedId || currentId); }

  // ---------- ⌕ find in a session (xterm search addon) ----------
  // A small bar over the top of the terminal (it never resizes it). It searches what the session's terminal holds:
  // the screen plus its scrollback. Matches are marked; ↩ next, ⇧↩ previous, Esc closes and goes back to typing.
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform) || (navigator.userAgentData?.platform === 'macOS');
  function isFindKey(e) {
    if (e.type !== 'keydown' || e.code !== 'KeyF' || e.shiftKey || e.altKey) return false;
    return IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  }
  const FIND_OPTS = { decorations: { matchBackground: '#f2c46f', matchBorder: '#f2c46f', matchOverviewRuler: '#f2c46f',
    activeMatchBackground: '#c96442', activeMatchBorder: '#c96442', activeMatchColorOverviewRuler: '#c96442' } };
  function setupFind(f) {
    const bar = f.el.querySelector('.ffind'), inp = bar.querySelector('input'), n = bar.querySelector('.ff-n');
    if (!f.search) return;
    f.search.onDidChangeResults(({ resultIndex, resultCount }) => {
      n.textContent = !inp.value ? '' : resultCount ? `${resultIndex + 1} of ${resultCount}${resultCount >= 1000 ? '+' : ''}` : 'Not found';
      n.classList.toggle('none', !!inp.value && !resultCount);
    });
    const go = (back, incremental) => {
      if (!inp.value) { f.search.clearDecorations(); n.textContent = ''; return; }
      back ? f.search.findPrevious(inp.value, FIND_OPTS) : f.search.findNext(inp.value, { ...FIND_OPTS, incremental });
    };
    inp.addEventListener('input', () => go(false, true));
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation(); // keep the window's shortcuts (and the terminal) out of it
      if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey); }
      else if (e.key === 'Escape') { e.preventDefault(); closeFind(f, true); }
      else if (isFindKey(e)) { e.preventDefault(); inp.select(); }
    });
    bar.querySelector('.ff-next').onclick = () => go(false);
    bar.querySelector('.ff-prev').onclick = () => go(true);
    bar.querySelector('.ff-x').onclick = () => closeFind(f, true);
  }
  function openFind(id) {
    const f = frames.get(id || currentSessionId());
    if (!f) return;
    if (!f.search) return toast('Find needs the newest version of this page: reload it.', true);
    const bar = f.el.querySelector('.ffind'), inp = bar.querySelector('input');
    bar.hidden = false;
    const sel = f.term.getSelection();
    if (sel && !sel.includes('\n') && sel.length < 200) inp.value = sel; // selected text → search for it
    inp.focus(); inp.select();
    if (inp.value) f.search.findNext(inp.value, { ...FIND_OPTS, incremental: true });
  }
  function closeFind(f, refocus) {
    const bar = f.el.querySelector('.ffind');
    if (bar.hidden) return;
    bar.hidden = true;
    f.search?.clearDecorations(); f.term.clearSelection();
    if (refocus && !isTouch) f.term.focus();
  }

  // ---------- Mac: connect to a hub ----------
  function paintHubState(st) {
    const b = document.getElementById('btn-hub');
    if (!b) return;
    const label = { connected: 'Hub', connecting: 'Hub…', disconnected: 'Hub offline', error: 'Hub offline', rejected: 'Hub refused', off: 'Hub' }[st.state] || 'Hub';
    b.innerHTML = `${ic('cloud')}<span class="lbl"></span>`; b.querySelector('.lbl').textContent = label;
    b.className = `hub-${st.state}`;
    b.title = st.state === 'connected' ? `Connected to ${st.url}` : st.state === 'off' ? 'Connect this Mac to your hub' : `${st.url || ''} — ${st.error || st.state}`;
    const s = document.getElementById('hub-status');
    if (s) s.textContent = hubStateText(st);
    hubSt = st;
    if (stOpen('hub')) renderSettings();
  }
  let hubSt = null; // this Mac's link to its hub (Settings → Hub & machines)
  function hubStateText(st) { return st.state === 'connected' ? `Connected to ${st.url}` : st.state === 'off' ? 'Not connected' : `${st.state === 'connecting' ? 'Connecting' : st.state === 'rejected' ? 'The hub refused the pairing code' : 'Offline'}${st.error ? ' — ' + st.error : ''}`; }
  async function openHubDialog() {
    const d = document.getElementById('hub-dialog');
    const st = await api('hub-config', {});
    d.querySelector('[name=url]').value = st.url || '';
    d.querySelector('[name=name]').value = st.name || '';
    const tok = d.querySelector('[name=token]');
    tok.value = ''; tok.required = !st.paired;
    tok.placeholder = st.paired ? 'already paired (leave empty to keep it)' : 'cgm_…';
    d.querySelector('[name=cfId]').value = ''; d.querySelector('[name=cfSecret]').value = '';
    d.querySelector('[name=cfId]').placeholder = st.cfToken ? 'saved (leave empty to keep it)' : '….access';
    d.querySelector('[name=cfSecret]').placeholder = st.cfToken ? 'saved (leave empty to keep it)' : '';
    paintHubState(st);
    d.showModal();
  }
  async function saveHub(e) {
    e.preventDefault();
    const d = document.getElementById('hub-dialog');
    const v = (n) => d.querySelector(`[name=${n}]`).value.trim();
    const body = { url: v('url'), token: v('token'), name: v('name'), cfId: v('cfId'), cfSecret: v('cfSecret') };
    const r = await fetch(`/api/hub-config?token=${encodeURIComponent(TOKEN)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return toast(j.error || 'Could not save', true);
    toast('Connecting to the hub…');
  }
  async function disconnectHub() {
    if (!ask('Disconnect this Mac from the hub? Its sessions keep running here.')) return;
    await fetch(`/api/hub-config?token=${encodeURIComponent(TOKEN)}`, { method: 'DELETE' });
    document.getElementById('hub-dialog').close();
  }

  // ---------- hub: paired machines ----------
  async function openMachines() {
    const d = document.getElementById('machines-dialog');
    await renderMachines();
    document.getElementById('pair-result').hidden = true;
    d.showModal();
  }
  async function renderMachines() {
    const { machines: list = [], hub = '' } = await api('machines', {});
    const box = document.getElementById('machines-list');
    box.innerHTML = `<div class="mrow"><b>${ic('laptop')} ${esc(hub || 'Server')}</b><span class="ok">this server</span></div>` + (list.length ? '' : '<p class="note">No Macs paired yet.</p>');
    for (const m of list) {
      const row = document.createElement('div');
      row.className = 'mrow';
      row.innerHTML = `<b></b><span class="${m.online ? 'ok' : 'off'}">${m.online ? `online · ${m.sessions} sessions` : 'offline'}</span><span class="mver"></span><button>Remove</button>`;
      row.querySelector('b').innerHTML = icx(`💻 ${m.name}`);
      const mv = row.querySelector('.mver');
      if (m.online && macBehind(m)) { mv.innerHTML = icx(`⬆ on ${m.version || 'an older version'} — update it`); mv.title = 'Open Claude Grid on that Mac: Claude Grid → Check for Updates…'; mv.classList.add('behind'); }
      else mv.textContent = m.version ? `v${m.version}` : '';
      row.querySelector('button').onclick = async () => {
        if (!ask(`Remove "${m.name}"? It will be disconnected and its pairing code stops working.`)) return;
        await fetch(`/api/machines?key=${encodeURIComponent(m.key)}`, { method: 'DELETE' });
        renderMachines();
      };
      box.appendChild(row);
    }
  }
  async function pairNew(e) {
    e.preventDefault();
    const name = document.getElementById('pair-name').value.trim() || 'Mac';
    const r = await fetch('/api/machines', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    const j = await r.json();
    document.getElementById('pair-url').textContent = j.url;
    document.getElementById('pair-code').textContent = j.token;
    document.getElementById('pair-result').hidden = false;
    renderMachines();
  }

  // act = { label, run }: one button (e.g. "Back to billing"); the note then stays a little longer.
  function toast(msg, error, act) {
    const t = document.createElement('div');
    t.className = 'toast' + (error ? ' error' : '');
    const span = document.createElement('span'); span.innerHTML = icx(msg); t.appendChild(span);
    if (act) {
      document.querySelectorAll('.toast.has-act').forEach((o) => o.remove()); // one action note at a time
      t.classList.add('has-act');
      const b = document.createElement('button'); b.type = 'button'; b.textContent = act.label;
      b.onclick = () => { t.remove(); act.run(); };
      t.appendChild(b);
    }
    document.body.appendChild(t);
    setTimeout(() => t.remove(), act ? 7000 : 4000);
  }

  // open web links in your normal browser (only http/https, never local files or apps)
  // id = the session the link was printed in. "localhost" there means the computer that runs that session:
  // for a session on the server, the link opens in the server's own Chrome (🖥 Desktop); for a session on a
  // Mac seen from somewhere else it can't open at all (we say so instead of loading a dead page).
  const isLocalhostLink = (uri) => /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?([/?#]|$)/i.test(uri);
  async function openLink(uri, id) {
    if (!/^https?:\/\//i.test(uri)) return;
    const f = id && frames.get(id);
    // 🪟 a localhost link from another machine's session, seen in the Mac app: it points at that machine, not this one
    // …except the server's own: it opens in the server's Chrome, shown here (🖥 Desktop through this Mac)
    if (!isHub && f && f.meta.remote && f.meta.machineKey === 'hub' && isLocalhostLink(uri) && document.body.classList.contains('has-browser')) {
      try {
        const r = await fetch(`/api/browser-open?token=${encodeURIComponent(TOKEN)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: uri }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return toast(j.error || 'Could not open the link on the server', true);
        toast('Opened in the server\'s Chrome'); openBrowser();
      } catch { toast('Could not reach the hub to open the link', true); }
      return;
    }
    if (!isHub && f && f.meta.remote && isLocalhostLink(uri)) return toast(`That link is on ${f.meta.machine || 'another machine'}, not this Mac: open it from there.`, true);
    if (isHub && f && isLocalhostLink(uri)) {
      if ((f.meta.machineKey || 'local') === 'local') {
        if (!document.body.classList.contains('has-browser')) return toast('This link is on the server itself, which has no browser to show it.', true);
        try {
          const r = await fetch('/api/browser-open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: uri }) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) return toast(j.error || 'Could not open the link on the server', true);
          toast('Opened in the server\'s Chrome');
          openBrowser();
        } catch { toast('Could not reach the hub to open the link', true); }
        return;
      }
      if (!native) { openChrome(f.meta.machineKey, f.meta.machine || 'Mac', uri); return toast(`Opening it in Claude's Chrome on ${f.meta.machine || 'that Mac'}`); }
    }
    if (native) native.openExternal(uri);
    else window.open(uri, '_blank', 'noopener');
  }

  function markDone(id) { if (id) send({ t: 'ack', id }); }
  function markAllDone() { send({ t: 'ack', all: true }); }

  function refit(f) {
    if (!f.el.isConnected || f.el.offsetParent === null || f.el.parentElement === stash) return;
    if (f.foreign) return; // showing output at the other screen's size; goes back to our size when it pauses
    try { f.fit.fit(); } catch { return; }
    const size = `${f.term.cols}x${f.term.rows}`;
    if (size !== f.lastSize) {
      // we already decided this terminal's size (it still has our last size), or this is the Mac/desktop
      const owned = !f.meta.cols || `${f.meta.cols}x${f.meta.rows}` === f.lastSize;
      f.lastSize = size;
      // A phone/iPad resizes only the session you're looking at. It used to resize *every* session to
      // the small screen as soon as it opened, so Claude printed for the phone on the Mac too.
      if (!isTouch || owned || (f.id === currentSessionId() && !document.body.classList.contains('at-home'))) {
        f.meta.cols = f.term.cols; f.meta.rows = f.term.rows;
        send({ t: 'resize', id: f.id, cols: f.term.cols, rows: f.term.rows });
      }
    }
  }

  // Output is printed for the session's real size (set by whichever screen uses it). Drawing it at another
  // width breaks it apart (words cut, letters in a column on the right). So: write it at that size, then,
  // once the output pauses, shrink/grow back to fit this window; xterm re-wraps the lines on the way.
  function writeOut(f, data) {
    const c = f.meta.cols | 0, r = f.meta.rows | 0;
    if (c > 1 && r > 1 && (c !== f.term.cols || r !== f.term.rows) && f.el.parentElement !== stash) {
      f.foreign = true;
      try { f.term.resize(c, r); } catch {}
    }
    f.term.write(data);
    if (isTouch && f.id === currentSessionId()) scheduleChoices();
    if (f.foreign) {
      clearTimeout(f.backT);
      f.backT = setTimeout(() => {
        f.foreign = false;
        const bf = f.term.buffer.active, atEnd = bf.viewportY >= bf.baseY;
        refit(f);
        // re-sync xterm's scroll position after the size switch (see addTouchScroll)
        const b2 = f.term.buffer.active;
        f.term.scrollToLine(atEnd ? b2.baseY : Math.min(b2.viewportY, b2.baseY));
      }, 250);
    }
  }

  // Several screens can show the same terminal (Mac + iPad). The one you type in decides its size.
  function claimSize(f) {
    if (!f || f.el.parentElement === stash) return;
    if (f.foreign) { clearTimeout(f.backT); f.foreign = false; try { f.fit.fit(); } catch {} f.lastSize = `${f.term.cols}x${f.term.rows}`; }
    if (f.meta.cols !== f.term.cols || f.meta.rows !== f.term.rows) {
      f.meta.cols = f.term.cols; f.meta.rows = f.term.rows;
      send({ t: 'resize', id: f.id, cols: f.term.cols, rows: f.term.rows });
    }
  }

  function removeFrame(id) {
    const f = frames.get(id);
    if (!f) return;
    f.term.dispose();
    f.el.remove();
    frames.delete(id);
    order = order.filter((x) => x !== id);
    if (focusedId === id) focusedId = null;
    if (currentId === id) currentId = shownIds()[0] || null;
    layout();
    renderAttention();
    renderTagBar();
  }

  function layout() {
    const n = order.length;
    const shown = shownIds();
    document.getElementById('empty').hidden = n > 0;
    document.getElementById('all-hidden').hidden = !(n > 0 && shown.length === 0);
    useRowsFor([...order.filter((id) => !isVisible(id))].sort().join(','));
    document.body.classList.toggle('view-focus', view === 'focus');
    applyShell();
    tabsBar.hidden = view !== 'focus';
    document.querySelectorAll('#view-switch button').forEach((b) => b.classList.toggle('on', b.dataset.view === (turbo ? 'turbo' : view)));
    reconcileRows();
    renderRows();
    // ⚡ "All clear" lies over the terminals (they keep their size). Put it back only when renderRows emptied the grid:
    // moving a node restarts its CSS animations, and layout() runs on every list update (the saying never showed).
    if (turboClearEl.parentElement !== grid) grid.appendChild(turboClearEl);
    if (turboLookEl.parentElement !== grid) grid.appendChild(turboLookEl);
    for (const f of frames.values()) f.el.classList.toggle('current', f.id === currentId);
    shown.forEach((id, i) => { frames.get(id).el.querySelector('.num').textContent = i < 9 ? String(i + 1) : ''; });
    renderTabs();
    paintTurbo();
    renderShell();
    if (isPhone() && !atHome && !currentId && !turbo) goHome(); // the last session closed or was hidden
    requestAnimationFrame(() => frames.forEach(refit));
  }

  function setView(v) {
    const wasTurbo = turbo;
    turbo = v === 'turbo';
    if (turbo && !wasTurbo) viewBeforeTurbo = view;
    view = isPhone() || v !== 'grid' ? 'focus' : 'grid';
    localStorage.setItem('cg-view', turbo ? 'turbo' : view);
    turboLeft = null; turboClear = false; clearTimeout(turboTimer);
    layout();
    if (turbo && !wasTurbo) turboEnter();
    const f = frames.get(view === 'focus' ? currentId : (focusedId || currentId));
    if (f && !turboClear) { if (!isTouch) f.term.focus(); f.el.scrollIntoView({ block: 'nearest' }); }
  }

  function setFocused(id) {
    focusedId = id;
    if (view === 'grid') { currentId = id; localStorage.setItem('cg-current', id); }
    for (const f of frames.values()) f.el.classList.toggle('focused', f.id === id);
  }

  // show a frame: in focus mode it slides in, in grid mode it gets keyboard focus
  function focusFrame(id, dir) {
    const f = frames.get(id);
    if (!f) return;
    if (isTouch) setTimeout(syncWatch, 0); // 📶 its screen now
    if (turbo) { turboLeft = null; if (turboClear) { turboClear = false; paintTurbo(); } }
    if (!isVisible(id)) { showSession(id); }
    if (view === 'focus' && currentId !== id) {
      const vis = shownIds();
      const from = vis.indexOf(currentId), to = vis.indexOf(id);
      currentId = id;
      localStorage.setItem('cg-current', id);
      layout();
      const cls = (dir || (to > from ? 1 : -1)) > 0 ? 'slide-next' : 'slide-prev';
      f.el.classList.remove('slide-next', 'slide-prev');
      void f.el.offsetWidth;
      f.el.classList.add(cls);
      setTimeout(() => f.el.classList.remove(cls), 260);
    }
    const changed = currentId !== id;
    currentId = id;
    // iPhone/iPad: switching sessions doesn't pop the on-screen keyboard up; tap the terminal to type.
    // (If you were already typing, the new session gets the keyboard, so keys never go to a hidden one.)
    const typing = document.activeElement?.classList.contains('xterm-helper-textarea');
    if (!isTouch || typing) f.term.focus();
    // repaint the terminal we just showed (cheap, avoids any stale drawing)
    // phone: opening a session = using it here, so it takes the phone's size right away (otherwise a
    // session sized for the Mac's wide window wraps into a mess until you type)
    requestAnimationFrame(() => { refit(f); if (isTouch) claimSize(f); f.term.refresh(0, f.term.rows - 1); });
    if (view === 'grid') f.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (changed) renderTabs();
    if (turbo) paintTurbo();
    renderShell();
  }

  function step(d) {
    const vis = turbo ? turboStrip() : shownIds();
    if (!vis.length) return;
    const base = view === 'focus' ? currentId : (focusedId || currentId);
    const i = Math.max(0, vis.indexOf(base));
    focusFrame(vis[(i + d + vis.length) % vis.length], d);
  }

  // ---------------- focus-mode tabs ----------------
  function renderTabs() {
    if (heldBack(renderTabs)) return; // 👆 not under a finger
    if (view !== 'focus') return;
    if (tablist.querySelector('input.rename')) return; // don't redraw while renaming
    if (tabDrag) return;                                 // …or while dragging a tab
    tablist.innerHTML = '';
    let prevTag = null;
    (turbo ? turboStrip() : shownIds()).forEach((id, i) => {
      const f = frames.get(id);
      const tg = f.meta.tag || '';
      if (!turbo && allTags().length && tagKey(tg) !== prevTag) { // small label where a tag group starts
        const g = document.createElement('span');
        g.className = 'tabgroup';
        g.textContent = tg || 'no tag';
        g.style.setProperty('--tagc', tg ? tagColor(tg) : 'var(--muted)');
        tablist.appendChild(g);
      }
      prevTag = tagKey(tg);
      const t = document.createElement('div');
      t.className = `tab s-${shownStatus(f)}${id === currentId ? ' current' : ''}${tg ? ' has-tag' : ''}`;
      if (tg) t.style.setProperty('--tagc', tagColor(tg));
      t.draggable = !turbo; // the queue's order is by urgency, not yours
      t.innerHTML = `<span class="dot"></span><span class="num">${i < 9 ? i + 1 : ''}</span>${snoozed(f) ? `<span class="zz">${ic('moon')}</span>` : ''}${f.reminded && isWaiting(f) ? `<span class="zz" title="Back from a snooze">${ic('clock')}</span>` : ''}<span class="nm"></span>${f.meta.mode === 'codex' ? '<span class="kind">Codex</span>' : ''}` +
        (f.meta.status === 'done' && !snoozed(f) ? '<span class="tack" title="Mark as done">✓</span>' : '');
      t.querySelector('.nm').textContent = f.meta.name;
      t.querySelector('.nm').addEventListener('dblclick', (e) => { e.stopPropagation(); startRename(f, e.currentTarget); });
      t.querySelector('.tack')?.addEventListener('click', (e) => { e.stopPropagation(); markDone(id); });
      t.title = `${tg ? '[' + tg + '] ' : ''}${f.meta.cwd}\n${snoozed(f) ? 'Snoozed until ' + clock(f.meta.snoozeUntil) + ' · ' : ''}${msgOf(f.meta)}`;
      t.onclick = () => focusFrame(id);
      if (!turbo) makeTabDraggable(t, id);
      tablist.appendChild(t);
      if (id === currentId) requestAnimationFrame(() => t.scrollIntoView({ inline: 'nearest', block: 'nearest' }));
    });
  }
  document.getElementById('prev').onclick = () => step(-1);
  document.getElementById('next').onclick = () => step(1);

  // two-finger horizontal swipe (trackpad) switches terminals in focus mode
  let swipeAcc = 0, swipeLock = 0, swipeTimer;
  grid.addEventListener('wheel', (e) => {
    if (view !== 'focus') return;
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    e.stopPropagation();
    if (Date.now() < swipeLock) return;
    swipeAcc += e.deltaX;
    clearTimeout(swipeTimer);
    swipeTimer = setTimeout(() => { swipeAcc = 0; }, 180);
    if (Math.abs(swipeAcc) > 90) {
      step(swipeAcc > 0 ? 1 : -1);
      swipeAcc = 0;
      swipeLock = Date.now() + 550; // ignore trackpad inertia
    }
  }, { capture: true, passive: false });

  // ---------------- status ----------------
  function updateStatus(id, status, message, since, quiet) {
    const f = frames.get(id);
    if (!f) return;
    const prev = f.meta.status;
    f.meta.status = status;
    f.meta.message = message;
    f.meta.since = since || Date.now();
    f.el.className = f.el.className.replace(/\bs-\w+/g, '').replace(/\s+/g, ' ').trim() + ` s-${shownStatus(f)}`;
    if (status === 'working' && prev !== 'working') f.propOff = false; // a new turn: its next todo is offered again afterwards
    paintFrameTodos(f);
    renderMsg(f);
    renderAttention();
    renderTabs();
    if (!quiet && prev !== status && (status === 'needs' || status === 'done') && !snoozed(f)) alertUser(f, status);
  }
  // 💤 set, ended, or (due) its time ran out: the reminder
  function onSnooze(m) {
    const f = frames.get(m.id);
    if (!f) return;
    f.meta.snoozeUntil = m.until || 0;
    updateStatus(f.id, f.meta.status, f.meta.message, f.meta.since, true);
    if (!m.due) return;
    f.reminded = true; // ⏰ in Turbo, until it is answered
    turboCheck();
    toast(isVisible(f.id) ? `⏰ Reminder: ${f.meta.name}` : '⏰ Reminder: a hidden session'); // hidden → no name (screen sharing)
    alertUser(f, f.meta.status, true);
  }

  function renderMsg(f) {
    const parts = [msgOf(f.meta)];
    if (snoozed(f)) parts.unshift(`💤 until ${clock(f.meta.snoozeUntil)}`);
    if (f.title && f.meta.status !== 'needs') parts.push(f.title);
    const el = f.el.querySelector('.fmsg');
    el.innerHTML = icx(parts.join(' · '));
    el.title = el.textContent;
  }

  function renderAttention() {
    if (heldBack(renderAttention)) return; // 👆 not under a finger
    const allWaiting = order.map((id) => frames.get(id)).filter((f) => f && isWaiting(f));
    const waiting = allWaiting.filter((f) => isVisible(f.id));
    const hiddenWaiting = allWaiting.length - waiting.length;
    waiting.sort((a, b) => (a.meta.status === b.meta.status ? a.meta.since - b.meta.since : a.meta.status === 'needs' ? -1 : 1));
    attention.innerHTML = '';
    if (!waiting.length && !hiddenWaiting) attention.innerHTML = '<span class="calm">All quiet — nothing needs you</span>';
    for (const f of waiting) {
      const chip = document.createElement('span');
      chip.className = `chip ${f.meta.status}`;
      chip.innerHTML = `<b></b><span class="txt"></span><span class="age"></span>` +
        (f.meta.status === 'done' ? '<span class="cack" title="Mark as done">✓</span>' : '') +
        `<span class="csnz" title="Snooze — remind me later">${ic('moon')}</span>`;
      chip.querySelector('b').textContent = f.meta.name;
      chip.querySelector('.txt').textContent = f.meta.status === 'needs' ? (f.meta.message || 'needs you') : 'your turn';
      chip.querySelector('.age').textContent = age(f.meta.since);
      chip.title = f.meta.message || '';
      chip.onclick = () => focusFrame(f.id);
      chip.querySelector('.cack')?.addEventListener('click', (e) => { e.stopPropagation(); markDone(f.id); });
      chip.querySelector('.csnz').addEventListener('click', (e) => { e.stopPropagation(); snoozeSheet(f.id); });
      attention.appendChild(chip);
    }
    const asleep = order.map((id) => frames.get(id)).filter((f) => f && snoozed(f) && isVisible(f.id)).length;
    if (asleep) {
      const z = document.createElement('span');
      z.className = 'chip snoozed';
      z.innerHTML = icx(`💤 ${asleep} snoozed`);
      z.title = 'Snoozed sessions: quiet until their time, then you get a reminder — click to see or wake them';
      z.onclick = snoozedSheet;
      attention.appendChild(z);
    }
    if (hiddenWaiting) { // no names — safe while sharing your screen
      const h = document.createElement('span');
      h.className = 'chip hidden-waiting';
      h.innerHTML = icx(`🙈 ${hiddenWaiting} hidden waiting`);
      h.title = 'Hidden sessions waiting for you — click to see the hidden list';
      h.onclick = openHiddenMenu;
      attention.appendChild(h);
    }
    if (waiting.filter((f) => f.meta.status === 'done').length > 1) {
      const all = document.createElement('span');
      all.className = 'chip clear';
      all.innerHTML = icx('✓ All done');
      all.title = 'Mark every "your turn" session as done (⌘⇧D)';
      all.onclick = markAllDone;
      attention.appendChild(all);
    }
    const needs = allWaiting.filter((f) => f.meta.status === 'needs').length;
    document.title = needs ? `(${needs}) Claude Grid — needs you` : allWaiting.length ? `(${allWaiting.length}) Claude Grid` : 'Claude Grid';
    native?.setBadge(needs ? String(needs) : allWaiting.length ? '•' : '');
    turboCheck();
    vmCheck();
    renderShell();
  }
  setInterval(renderAttention, 30000);

  // ---------------- alerts ----------------
  let audio;
  function beep(urgent) {
    if (!soundOn) return;
    try {
      audio = audio || new AudioContext();
      const o = audio.createOscillator(), g = audio.createGain();
      o.connect(g); g.connect(audio.destination);
      o.frequency.value = urgent ? 880 : 620;
      g.gain.setValueAtTime(0.0001, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.15, audio.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + (urgent ? 0.35 : 0.2));
      o.start(); o.stop(audio.currentTime + 0.4);
    } catch {}
  }
  function alertUser(f, status, remind) { // remind: a snooze ran out
    const visible = !document.hidden && document.hasFocus();
    const looking = visible && (view === 'focus' ? currentId === f.id : focusedId === f.id);
    if (looking && !remind) return;
    beep(status === 'needs' || remind);
    if (!visible) {
      if (status === 'needs' || remind) native?.attention();
      if ('Notification' in window && Notification.permission === 'granted') {
        const secret = !isVisible(f.id); // hidden → don't show its name or message (screen sharing)
        const what = remind ? 'reminder' : status === 'needs' ? 'needs you' : 'finished';
        const n = new Notification(secret ? (remind ? '⏰ Reminder: a hidden session' : `A hidden session ${what}`) : `${remind ? '⏰ ' : ''}${f.meta.name}: ${what}`, {
          body: secret ? '' : f.meta.message || '', tag: `cg-${f.id}`, silent: true,
        });
        n.onclick = () => { native ? native.show() : window.focus(); focusFrame(f.id); n.close(); };
      }
    }
  }
  // ---------------- push notifications (hub): alerts while Claude Grid is closed ----------------
  // The hub sends "<session>: needs you / finished" through the browser's push service, end-to-end
  // encrypted (see push.js). Hidden sessions arrive as "A hidden session needs you".
  const pushSupported = () => isHub && !native && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let pushReady = null;
  function setupPush() {
    if (pushReady || !pushSupported()) return;
    pushReady = (async () => {
      const reg = await navigator.serviceWorker.register('/sw.js');
      navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.t === 'focus' && frames.has(e.data.id)) { showSession(e.data.id); openSession(e.data.id); } });
      pushSub = await reg.pushManager.getSubscription();
      if (pushSub) syncPush(false); // keeps the hub's copy (and this device's hidden list) current
      paintNotify();
      return reg;
    })().catch(() => null);
  }
  async function syncPush(test) {
    if (!pushSub) return {};
    try {
      const r = await fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: pushSub.toJSON(), test, hidden: { ids: [...hiddenIds], tags: [...hiddenTags], machines: [...hiddenMachines] } }) });
      return await r.json();
    } catch { return {}; }
  }
  async function enablePush() {
    // iPad: the permission prompt must come straight from the tap, before anything else is awaited
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { paintNotify(); return toast('Notifications are blocked. Allow them in Settings → Notifications → Claude Grid.', true); }
    try {
      const reg = await (pushReady || navigator.serviceWorker.ready);
      const { key } = await (await fetch('/api/push')).json();
      pushSub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)) });
      const r = await syncPush(true);
      toast(r.ok ? 'Notifications are on for this device. A test notification was sent.' : 'Notifications are on, but the test could not be sent.', !r.ok);
    } catch (e) { toast(`Could not turn on notifications: ${e.message}`, true); }
    paintNotify();
  }
  function sendVisible() {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'visible', v: !document.hidden }));
    // phone/iPad: coming back to the app with a session open = using it here, so it gets this screen's size
    if (isTouch && !document.hidden && !document.body.classList.contains('at-home')) { const f = frames.get(currentSessionId()); if (f) requestAnimationFrame(() => claimSize(f)); }
  }
  document.addEventListener('visibilitychange', sendVisible);
  // 📶 Phones/iPads get live output only for what they show: the session on screen (Grid on an iPad: every visible
  // one), the last two you had open (switching back is instant), and every session asking you something (its question
  // is read off the screen for the answer buttons). Nothing while the app is in the background; everything in Voice mode.
  // Before, every session's output and a 500 KB screen per session went to the phone, which choked on mobile data.
  // A newly watched session gets its recent screen at once (`snapshot`).
  let watchKey = null;
  const recentIds = [];
  function syncWatch() {
    if (!isTouch || !ws || ws.readyState !== 1) return;
    let ids = null;
    if (!voiceMode) {
      const set = new Set();
      if (!document.hidden) {
        const cur = currentSessionId();
        if (cur && frames.has(cur)) {
          if (recentIds[0] !== cur) { const i = recentIds.indexOf(cur); if (i >= 0) recentIds.splice(i, 1); recentIds.unshift(cur); recentIds.length = Math.min(recentIds.length, 3); }
          for (const id of recentIds) if (frames.has(id)) set.add(id);
        }
        if (view !== 'focus' && !document.body.classList.contains('phone')) for (const f of frames.values()) if (f.el.isConnected && f.el.parentElement !== stash) set.add(f.id);
        for (const f of frames.values()) if (f.meta.status === 'needs') set.add(f.id);
      }
      ids = [...set].sort();
    }
    const key = ids ? ids.join(',') : '*';
    if (key === watchKey) return;
    watchKey = key;
    ws.send(JSON.stringify({ t: 'watch', ids }));
  }
  if (isTouch) { document.addEventListener('visibilitychange', () => setTimeout(syncWatch, 0)); setInterval(syncWatch, 400); }

  // Settings → Notifications shows these; repaint it when something changes
  const notifPerm = () => ('Notification' in window ? Notification.permission : 'unavailable');
  const paintNotify = () => { if (stOpen('notify')) renderSettings(); };
  function setSound(on) { soundOn = on; localStorage.setItem('cg-sound', on ? 'on' : 'off'); if (on) beep(false); paintNotify(); }
  async function allowNotifications() {
    if (pushSupported() && !pushSub) return enablePush(); // hub page (iPad/iPhone): real push notifications
    if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    paintNotify();
  }
  if (native && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(paintNotify);

  // ---------------- shortcuts ----------------
  const SHORTCUT_CODES = ['Space', 'KeyF', 'KeyM', 'KeyN', 'ArrowRight', 'ArrowLeft', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'KeyD', 'KeyR', 'KeyH', 'KeyU', 'KeyT', 'KeyS', 'KeyO', 'KeyJ', 'KeyK', 'Backslash', 'Comma', 'KeyA', 'Slash', 'KeyP'];
  // 📋 ⌘C / Edit → Copy with a session's text selected (⌥-drag): xterm copies only when its own hidden textarea has the
  // focus, so after a click elsewhere (the sessions list, a header button) the selection showed but nothing was copied.
  // Text fields and selected page text (sheets, dialogs) keep the browser's own copy.
  document.addEventListener('copy', (e) => {
    const a = document.activeElement;
    if (a && ((a.tagName === 'INPUT') || (a.tagName === 'TEXTAREA' && !a.classList.contains('xterm-helper-textarea')) || a.isContentEditable)) return;
    const ds = window.getSelection();
    if (ds && String(ds).length) return;
    const f = [frames.get(focusedId), frames.get(currentId), ...frames.values()].find((x) => x && x.term.hasSelection());
    if (!f || !e.clipboardData) return;
    e.clipboardData.setData('text/plain', f.term.getSelection());
    e.preventDefault();
  }, true);
  function isShortcut(e) {
    if (e.ctrlKey && e.shiftKey && !e.metaKey && e.altKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) return true; // move tab
    return e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && SHORTCUT_CODES.includes(e.code);
  }
  function handleShortcut(e) {
    if (!isShortcut(e)) return false;
    if (e.code === 'Space') nextNeeding();
    else if (e.code === 'KeyJ') toggleTurbo();
    else if (e.code === 'KeyK') openQuick();
    else if (e.code === 'Backslash') toggleSide();
    else if (e.code === 'Comma') (stDlg.open ? stDlg.close() : openSettings());
    else if (e.code === 'Slash') (stDlg.open && stSection === 'keys' ? stDlg.close() : openSettings('keys'));
    else if (e.code === 'KeyF' || e.code === 'KeyM') toggleView();
    else if (e.code === 'KeyN') openNew();
    else if (e.code === 'KeyD') markDone(view === 'focus' ? currentId : focusedId);
    else if (e.code === 'KeyR') { const f = frames.get(view === 'focus' ? currentId : focusedId); if (f) startRename(f, f.el.querySelector('.fname')); }
    else if (e.code === 'KeyH') hideSession(currentSessionId());
    else if (e.code === 'KeyS') snoozeSheet(currentSessionId());
    else if (e.code === 'KeyO') (todoDlg.open ? todoDlg.close() : showTodos(currentSessionId()));
    else if (e.code === 'KeyP') (promptDlg.open ? promptDlg.close() : showPrompts(currentSessionId()));
    else if (e.code === 'KeyU') showAll();
    else if (e.code === 'KeyA') (apDlg.open ? apDlg.close() : openAll());
    else if (e.code === 'KeyT') { const f = frames.get(currentSessionId()); if (f) startTagEdit(f, f.el.querySelector('.ftag')); }
    else if (e.code === 'ArrowRight') (e.altKey ? moveCurrent(1) : step(1));
    else if (e.code === 'ArrowLeft') (e.altKey ? moveCurrent(-1) : step(-1));
    else if (e.code.startsWith('Digit')) goTo(Number(e.code.slice(5)) - 1);
    return true;
  }
  window.addEventListener('keydown', (e) => { if (handleShortcut(e)) e.preventDefault(); });
  // 🎤 ⌥Space: talk to the session (again: done) · ⌥⇧Space: read it aloud. The Mac app's Edit menu has both.
  const isTalkKey = (e) => e.altKey && e.code === 'Space' && !e.ctrlKey && !e.metaKey;
  window.addEventListener('keydown', (e) => {
    if (!isTalkKey(e)) return;
    e.preventDefault();
    if (native) return; // the menu sends it (talk / readAloud)
    if (e.shiftKey) readAloud(); else voiceKey();
  });
  // ⌘F (Mac) / Ctrl+F (Windows, Linux): find in the session. The Mac app's Edit menu sends 'find' itself.
  window.addEventListener('keydown', (e) => {
    if (!isFindKey(e) || (native && e.metaKey)) return;
    e.preventDefault(); openFind();
  });

  function toggleView() {
    if (view === 'grid' && focusedId) currentId = focusedId;
    setView(view === 'focus' ? 'grid' : 'focus');
  }
  function goTo(i) { const vis = turbo ? turboStrip() : shownIds(); if (vis[i]) focusFrame(vis[i]); }
  function nextNeeding() {
    const all = shownIds().map((id) => frames.get(id));
    const list = all.filter((f) => f.meta.status === 'needs' && isWaiting(f)).concat(all.filter((f) => f.meta.status === 'done' && isWaiting(f)));
    if (!list.length) return;
    const cur = view === 'focus' ? currentId : focusedId;
    const i = list.findIndex((f) => f.id === cur);
    focusFrame(list[(i + 1) % list.length].id);
  }

  // ---------- touch: scroll a terminal's history with one finger ----------
  // xterm.js has no touch scrolling, so a vertical swipe moves its scrollback here, with a
  // short "flick" momentum like the rest of iPadOS. A tap still focuses the terminal (we only
  // take over once the finger has clearly moved up/down), and sideways swipes still switch.
  // n lines of mouse-wheel input to the program in this terminal (exactly what a trackpad sends); + = down
  function wheelLines(f, n) {
    const el = f.el.querySelector('.xterm-screen'); if (!el || !n) return;
    const r = el.getBoundingClientRect(), lh = (r.height / Math.max(1, f.term.rows)) || 16;
    for (let i = 0; i < Math.abs(n); i++) {
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.sign(n) * lh, deltaMode: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
    }
  }
  function addTouchScroll(f, area) {
    let y0 = null, x0 = 0, lastY = 0, lastT = 0, v = 0, carry = 0, mode = null, raf = 0, holdT = 0, pen = false;
    const lineH = () => (area.clientHeight / Math.max(1, f.term.rows)) || 16;
    const scrollBy = (px) => {
      carry += px / lineH();
      const n = Math.trunc(carry);
      if (!n) return;
      carry -= n;
      const bf = f.term.buffer.active;
      if (bf.type === 'alternate' || f.term.modes.mouseTrackingMode !== 'none') {
        // Programs that handle the mouse themselves (Claude Code 2.1: mouse mode on, and it keeps NO history
        // in the terminal, seen on a real iPad: 0 lines of scrollback) and full-screen ones (less, vim) scroll
        // on mouse-wheel input. Hand xterm a wheel event per line, so it sends exactly what a trackpad would
        // (a wheel report, or ↑/↓ if the program doesn't use the mouse).
        wheelLines(f, Math.max(-12, Math.min(12, n)));
        return;
      }
      // absolute line, from where the buffer really is: after a resize xterm 6's own scroll position can lag
      // behind, and scrollLines() (relative to that) then did nothing or jumped the wrong way
      f.term.scrollToLine(Math.max(0, Math.min(bf.baseY, bf.viewportY + n)));
    };
    area.addEventListener('touchstart', (e) => {
      cancelAnimationFrame(raf);
      if (e.touches.length !== 1) { y0 = null; return; }
      y0 = lastY = e.touches[0].clientY; x0 = e.touches[0].clientX; lastT = performance.now(); v = 0; carry = 0; mode = null;
      pen = e.touches[0].touchType === 'stylus'; // Apple Pencil (Safari)
      clearTimeout(holdT); holdT = setTimeout(() => { if (mode === null && y0 !== null) { mode = 'hold'; textSheet(f); } }, 600); // long-press → text & links
      diag('touch', { target: String(e.target.className || e.target.tagName).slice(0, 40), touchAction: getComputedStyle(e.target).touchAction });
    }, { passive: true, capture: true }); // capture: we see the finger before xterm's own handlers (iOS)
    area.addEventListener('touchmove', (e) => {
      if (y0 === null || e.touches.length !== 1) return;
      const t = e.touches[0], dy = t.clientY - y0, dx = t.clientX - x0;
      if (!mode) { // decide once: up/down = scroll the terminal, sideways = leave it to the swipe
        if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
        clearTimeout(holdT);
        mode = Math.abs(dy) > Math.abs(dx) ? 'scroll' : 'other';
      }
      if (mode !== 'scroll') return;
      e.preventDefault(); e.stopPropagation();
      const now = performance.now();
      scrollBy(lastY - t.clientY);           // finger down → back in history
      v = (lastY - t.clientY) / Math.max(1, now - lastT); lastY = t.clientY; lastT = now;
    }, { passive: false, capture: true });
    area.addEventListener('touchend', (e) => {
      clearTimeout(holdT);
      if (mode === 'hold') { e.preventDefault(); y0 = null; return; } // the long-press opened the sheet: no click
      if (mode !== null) { const bf = f.term.buffer.active; diag('swipe', { mode, buf: bf.type, mouse: f.term.modes.mouseTrackingMode, vy: bf.viewportY, base: bf.baseY, rows: f.term.rows, cols: f.term.cols, meta: `${f.meta.cols}x${f.meta.rows}`, foreign: !!f.foreign, v: +v.toFixed(2) }); }
      // a tap with the Apple Pencil: open the handwriting box (Scribble only works in a real text box,
      // and the terminal's own input is a tiny hidden one). No click → no keyboard, no click sent to Claude.
      if (mode === null && y0 !== null && pen) { e.preventDefault(); y0 = null; claimSize(f); writeSheet(f, true); return; }
      if (mode === null && y0 !== null) claimSize(f); // a tap (not a scroll): you're using it on this screen
      if (mode !== 'scroll') { y0 = null; return; }
      y0 = null;
      let last = performance.now();
      const glide = (now) => { // momentum: keep going and slow down
        const dt = now - last; last = now;
        if (Math.abs(v) < 0.02) return;
        scrollBy(v * dt); v *= Math.pow(0.995, dt);
        raf = requestAnimationFrame(glide);
      };
      raf = requestAnimationFrame(glide);
    }, { passive: false, capture: true });
  }


  // ---------- phone/iPad: answer Claude's menus with big buttons ----------
  // Claude Code's questions (single choice, several choices) and permission prompts ("Do you want to
  // proceed?") are numbered menus ending in a line with "Esc to cancel". Pressing a number answers:
  // single choice and permission → picks it at once; several choices → ticks/unticks it, and → moves to
  // the next question / the "Submit answers" page. We read the menu off the bottom of the screen and show
  // it as buttons; nothing is sent until you tap one.
  const choicesEl = document.getElementById('choices');
  let choicesT = 0, choicesSig = '', choicesHiddenSig = '';
  function scheduleChoices() { clearTimeout(choicesT); choicesT = setTimeout(renderChoices, 120); }
  function readMenu(f) {
    const b = f.term.buffer.active, lines = [];
    for (let i = 0; i < f.term.rows; i++) {
      const ln = b.getLine(b.baseY + i);
      const t = (ln?.translateToString(true) || '').replace(/\s+$/, '');
      if (ln?.isWrapped && lines.length) lines[lines.length - 1] += t; // a line the terminal wrapped: one line again
      else lines.push(t);
    }
    // the menu ends right after the last text on screen (a short conversation leaves empty lines below)
    let last = lines.length - 1;
    while (last > 0 && !lines[last].trim()) last--;
    let foot = -1;
    // Claude: "… Esc to cancel"; Codex (2.0.56): "Press enter to confirm or esc to cancel" / "Press enter to continue"
    for (let i = last; i >= Math.max(0, last - 6); i--) if (/Esc to cancel|Press enter to (confirm|continue)/i.test(lines[i])) { foot = i; break; }
    if (foot < 0) return null;
    const opts = []; let first = -1, tabs = null;
    for (let i = foot - 1; i >= Math.max(0, foot - 40); i--) {
      const l = lines[i];
      const m = l.match(/^\s*([❯›]\s*)?(\d{1,2})\.\s+(.*)$/); // ❯ Claude's cursor, › Codex's
      if (m) { opts.unshift({ n: +m[2], label: m[3].trim(), cur: !!m[1] }); first = i; continue; }
      if (/^\s*←.*→\s*$/.test(l)) { tabs = l.replace(/[←→]/g, '').trim().replace(/\s{2,}/g, ' · '); break; }
      // the question itself (starts at column 0–1; options' extra lines are indented further) ends the menu
      if (opts.length && /^ ?\S/.test(l) && !/^[─╌━\s]+$/.test(l)) break;
    }
    if (opts.length < 2 || opts[0].n !== 1) return null;
    let title = '';
    for (let i = first - 1; i >= Math.max(0, first - 4); i--) {
      const t = lines[i].trim();
      if (/^←.*→$/.test(t)) { tabs = t.replace(/[←→]/g, '').trim().replace(/\s{2,}/g, ' · '); break; } // several questions
      if (t && !title && !/^[─╌━]+$/.test(t)) title = t;
    }
    // Codex puts details (folder, reason, the command) between its question and the options: use the question
    let asked = false, ti = -1;
    for (let i = first - 1; i >= Math.max(0, first - 8); i--) { const t = lines[i].trim(); if (/\?$/.test(t)) { title = t; asked = true; ti = i; break; } }
    // 🔊 what it is about (the command, the file): a few lines above the question, for reading aloud
    const det = [], clean = (x) => x.replace(/[│╭╮╰╯─╌━┃]/g, '').trim();
    for (let i = ti - 1; ti > 0 && i >= Math.max(0, ti - 6) && det.length < 3; i--) { const t = clean(lines[i]); if (!t) { if (det.length) break; continue; } if (/^←.*→$/.test(t)) break; det.unshift(t); }
    if (!asked && f.meta.mode === 'codex') { // no question: Codex's heading, the top line of the block above the options
      let i = first - 1;
      while (i > 0 && !lines[i].trim()) i--;
      while (i > 0 && lines[i - 1].trim() && first - i < 8) i--;
      if (lines[i] && lines[i].trim()) title = lines[i].trim().replace(/^[✨⚠•■]\s*/u, '');
    }
    for (const o of opts) o.label = o.label.replace(/\s+\((y|n|p|a|esc)\)$/i, ''); // Codex's key hints
    for (const o of opts) { const c = o.label.match(/^\[([ ✔✓xX])\]\s*(.*)$/); if (c) { o.box = true; o.on = c[1] !== ' '; o.label = c[2]; } }
    return { title, opts, tabs, multi: opts.some((o) => o.box), detail: det.join('. ').slice(0, 300) };
  }
  function renderChoices() {
    const f = frames.get(currentSessionId());
    const on = isTouch && f && !document.body.classList.contains('at-home') && !sheetEl.open && view === 'focus';
    const menu = on ? readMenu(f) : null;
    const sig = menu ? JSON.stringify(menu) : '';
    if (!menu || sig === choicesHiddenSig) { choicesEl.hidden = true; document.body.classList.remove('has-choices'); choicesSig = ''; return; }
    if (sig === choicesSig && !choicesEl.hidden) return;
    choicesSig = sig;
    choicesEl.innerHTML = '';
    const head = document.createElement('div'); head.className = 'ch-head';
    head.innerHTML = '<b></b><button type="button" class="ch-hide" title="Hide (show the terminal)">⌄</button>';
    head.querySelector('b').textContent = menu.title || `${f.meta.mode === 'codex' ? 'Codex' : 'Claude'} is asking`;
    head.querySelector('.ch-hide').onclick = () => { choicesHiddenSig = sig; renderChoices(); };
    choicesEl.appendChild(head);
    if (menu.tabs) { const t = document.createElement('div'); t.className = 'ch-tabs'; t.textContent = menu.tabs; choicesEl.appendChild(t); }
    const list = document.createElement('div'); list.className = 'ch-list';
    for (const o of menu.opts) {
      const btn = document.createElement('button'); btn.type = 'button';
      btn.className = 'ch-opt' + (o.box ? ' box' : '') + (o.on ? ' on' : '') + (/^no\b/i.test(o.label) ? ' no' : '');
      btn.innerHTML = '<span class="n"></span><span class="l"></span>';
      btn.querySelector('.n').textContent = o.box ? (o.on ? '☑' : '☐') : o.n;
      btn.querySelector('.l').textContent = o.label;
      btn.onclick = () => {
        claimSize(f); send({ t: 'input', id: f.id, data: String(o.n) });
        if (/^type something|^chat about/i.test(o.label)) setTimeout(() => f.term.focus(), 200); // you type next
      };
      list.appendChild(btn);
    }
    choicesEl.appendChild(list);
    const nav = document.createElement('div'); nav.className = 'ch-nav';
    const key = (label, data, cls) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (cls) b.className = cls; b.onclick = () => { claimSize(f); send({ t: 'input', id: f.id, data }); }; nav.appendChild(b); };
    key('Esc · cancel', '\x1b');
    if (menu.tabs) { key('← Back', '\x1b[D'); key(menu.multi ? 'Next / Submit →' : 'Next →', '\x1b[C', 'primary'); }
    choicesEl.appendChild(nav);
    choicesEl.hidden = false;
    document.body.classList.add('has-choices');
  }

  // ---------- 🎤 speak instead of typing (needs your own OpenAI key on the server of this page) ----------
  // Click/tap the mic: record. Again: the server turns the recording into text (OpenAI), and the text is typed
  // into the prompt without Enter, so you can check it first. On the Mac: the mic in a session's header or ⌥Space.
  // Voice mode (2.0.58) records with opts.done instead: the text goes there and nothing is typed.
  const vEl = (tag, cls) => { const n = document.createElement(tag); n.className = cls; return n; };
  const withToken = (p) => (TOKEN ? `${p}${p.includes('?') ? '&' : '?'}token=${encodeURIComponent(TOKEN)}` : p);
  const hasVoiceKey = () => document.body.classList.contains('has-voice');
  let rec = null; // { mr, chunks, id, timer, started, stream, done, silence }
  const micBtn = () => document.querySelector('#touchkeys [data-k=mic]');
  function micLabel() {
    for (const fr of frames.values()) fr.el.querySelector('.fmic')?.classList.toggle('rec', !!rec && !rec.done && rec.id === fr.id);
    document.querySelectorAll('.vrec').forEach((x) => { if (!rec || rec.done || x.dataset.id !== rec.id) x.remove(); });
    if (rec && !rec.done && !isPhone()) {
      const fr = frames.get(rec.id);
      if (fr && !fr.el.querySelector('.vrec')) {
        const p = vEl('div', 'vrec'); p.dataset.id = rec.id;
        p.innerHTML = '<span class="r"></span><span class="t">Listening…</span><span class="m">click the mic or press ⌥Space when you are done · typed, not sent</span>';
        fr.el.querySelector('.fterm').appendChild(p);
      }
    }
    const b = micBtn(); if (!b) return;
    if (!rec || rec.done) { b.classList.remove('rec'); b.innerHTML = ic('mic'); return; }
    const s = Math.floor((Date.now() - rec.started) / 1000);
    b.classList.add('rec'); b.textContent = `■ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  async function startVoice(id, opts = {}) {
    if (rec) return;
    if (!hasVoiceKey()) { toast('Voice typing needs your OpenAI key: Settings → Voice', true); return openSettings('voice'); }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('This browser cannot record audio.', true);
    stopSpeaking();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } // asks for the microphone (first time)
    catch { return toast(native ? 'Microphone blocked. Allow Claude Grid in System Settings → Privacy & Security → Microphone.' : 'Microphone blocked. Allow it in Settings → Safari (or the app) → Microphone.', true); }
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    rec = { mr, chunks: [], id, started: Date.now(), stream, done: opts.done || null, onStop: opts.onStop || null };
    mr.ondataavailable = (e) => { if (e.data.size) rec?.chunks.push(e.data); };
    mr.start(1000);
    if (opts.silence) rec.silence = watchSilence(stream, opts.silence, (why) => stopVoice(why), opts.wait);
    rec.timer = setInterval(() => { micLabel(); if (rec && Date.now() - rec.started > (opts.max || 5 * 60e3)) stopVoice(); }, 500); // 5 min max
    micLabel();
    if (!opts.done && isTouch) toast('Listening… tap ■ when you are done');
  }
  // stop after `ms` of quiet once you have started talking (Voice mode). Level from an AnalyserNode; never stored.
  function watchSilence(stream, ms, stop, wait = 8000) {
    let ctx; try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
    const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize); let spoke = false, quietSince = 0;
    const t = setInterval(() => {
      an.getByteTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += (v - 128) * (v - 128);
      const loud = Math.sqrt(sum / buf.length) > 6;
      if (loud) { spoke = true; quietSince = 0; } else if (spoke) { quietSince = quietSince || Date.now(); if (Date.now() - quietSince > ms) stop('silence'); }
      else if (Date.now() - (rec?.started || 0) > wait) stop('nobody'); // nothing said at all: nothing to send
    }, 100);
    return { stop: () => { clearInterval(t); ctx.close().catch(() => {}); }, spoke: () => spoke };
  }
  async function stopVoice(why) {
    if (!rec) return;
    const r = rec; rec = null;
    clearInterval(r.timer); r.silence?.stop(); micLabel(); r.onStop?.();
    await new Promise((ok) => { r.mr.onstop = ok; r.mr.stop(); });
    r.stream.getTracks().forEach((t) => t.stop()); // release the microphone
    const blob = new Blob(r.chunks, { type: (r.mr.mimeType || 'audio/webm').split(';')[0] });
    if (r.done && why === 'nobody') return r.done('');
    if (Date.now() - r.started < 600 || !blob.size) { if (r.done) return r.done(''); return toast('Too short. Click the microphone, speak, then click it again.', true); }
    if (!r.done) toast('Turning your voice into text…');
    try {
      const res = await fetch(withToken('/api/voice'), { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || typeof j.text !== 'string') throw Object.assign(new Error(j.error || `HTTP ${res.status}`), { limit: !!j.limit });
      if (r.done) return r.done(j.text);
      if (!j.text) return toast('No speech was recognised. Try again a bit closer to the mic.', true);
      const f = frames.get(r.id) || frames.get(currentSessionId());
      if (!f) return;
      claimSize(f);
      f.term.paste(j.text);
      toast('Check the text, then press ↩');
      focusFrame(f.id);
    } catch (e) { if (e.limit) limitNotice(); else toast(`Voice: ${e.message}`, true); if (r.done) r.done(null); }
  }
  // stop recording and throw it away (Voice mode turned off / "Next" while listening): nothing is sent
  function cancelVoice() {
    if (!rec) return;
    const r = rec; rec = null;
    clearInterval(r.timer); r.silence?.stop();
    try { r.mr.onstop = null; r.mr.stop(); } catch {}
    r.stream.getTracks().forEach((t) => t.stop());
    micLabel();
    if (r.done) r.done('');
  }
  const toggleMic = (id) => { if (rec && !rec.done) stopVoice(); else if (!rec && id) startVoice(id); };
  // ⌥Space: in Voice mode it is the Talk button, otherwise the mic of the session you are in
  const voiceKey = () => (voiceMode ? vmTalk() : toggleMic(currentSessionId()));

  // ---------- 🔊 read aloud (2.0.57) ----------
  // What a session would say: a question/permission is read off the screen (readMenu); a finished reply comes from
  // the machine that runs the session (/api/speech: short as it is, long ones as a 2–3 sentence summary by that
  // session's Claude/Codex). Spoken by this device's own voice (nothing leaves it), or by OpenAI's voice if you
  // chose that in Settings → Voice. Hidden sessions are never read: "A hidden session needs you".
  const isHebrew = (t) => /[\u0590-\u05FF]/.test(t);
  const ttsMode = () => (localStorage.getItem('cg-voice-tts') === 'openai' && hasVoiceKey() ? 'openai' : 'device');
  const sumOn = () => localStorage.getItem('cg-voice-sum') !== 'off';
  let speaking = null; // { id, text, end, audio, loading }
  let player = null;   // one <audio>, unlocked by a click (iOS plays sound only after a tap)
  function unlockAudio() {
    try { if (window.speechSynthesis && !speechSynthesis.speaking) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch {}
    if (!player) { player = new Audio(); player.preload = 'auto'; }
    try { player.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='; player.play().catch(() => {}); } catch {}
  }
  function pickVoice(lang) {
    const vs = (window.speechSynthesis?.getVoices() || []).filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang));
    return vs.find((v) => /premium|enhanced/i.test(v.name)) || vs.find((v) => /siri/i.test(v.name)) || vs.find((v) => v.localService) || vs[0] || null;
  }
  function deviceSay(text, lang, mine) {
    if (!window.speechSynthesis) { toast('This browser cannot read aloud.', true); return mine.end(); }
    // one sentence at a time: browsers stop long utterances after ~15 s
    const parts = (text.match(/[^.!?\n]+[.!?]*/g) || [text]).map((x) => x.trim()).filter(Boolean);
    let i = 0;
    const next = () => {
      if (speaking !== mine) return;
      if (i >= parts.length) return mine.end();
      const u = new SpeechSynthesisUtterance(parts[i++]);
      u.lang = lang === 'he' ? 'he-IL' : 'en-US';
      const v = pickVoice(lang); if (v) u.voice = v;
      u.onend = next; u.onerror = next;
      mine.utter = u; // keep a reference: Chrome drops callbacks of collected utterances
      speechSynthesis.speak(u);
    };
    try { speechSynthesis.cancel(); } catch {}
    next();
  }
  // speak(text) → resolves when it has been said (or stopped)
  function speak(text, id = null) {
    stopSpeaking();
    const lang = isHebrew(text) ? 'he' : 'en';
    return new Promise((resolve) => {
      const mine = { id, text, end: null };
      mine.end = () => { if (speaking === mine) { speaking = null; paintSpeaking(); } resolve(); };
      mine.resolve = resolve;
      speaking = mine; paintSpeaking();
      if (ttsMode() !== 'openai') return deviceSay(text, lang, mine);
      fetch(withToken('/api/speak'), { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, lang, voice: localStorage.getItem('cg-voice-name') || '', style: localStorage.getItem('cg-voice-style') || 'jarvis' }) })
        .then(async (r) => { if (!r.ok) { const j = await r.json().catch(() => ({})); if (j.limit) limitNotice(); throw new Error(j.error || `HTTP ${r.status}`); } return r.blob(); })
        .then((b) => {
          if (speaking !== mine) return;
          if (!player) player = new Audio();
          const url = URL.createObjectURL(b);
          player.onended = player.onerror = () => { URL.revokeObjectURL(url); mine.end(); };
          player.src = url; mine.audio = player;
          return player.play();
        })
        .catch((e) => { if (speaking !== mine) return; mine.fallback = true; paintSpeaking(); toast(`OpenAI voice: ${e.message}. Using this device's voice.`, true); deviceSay(text, lang, mine); });
    });
  }
  function stopSpeaking() {
    const s = speaking; if (!s) return;
    speaking = null;
    try { window.speechSynthesis?.cancel(); } catch {}
    if (s.audio) try { s.audio.pause(); } catch {}
    paintSpeaking();
    s.resolve && s.resolve();
  }
  function paintSpeaking() {
    for (const fr of frames.values()) fr.el.querySelector('.fsay')?.classList.toggle('say', !!speaking && speaking.id === fr.id);
    document.querySelectorAll('.vtip').forEach((x) => x.remove());
    if (!speaking || !speaking.id || voiceMode) return; // Voice mode shows its own bar
    const fr = frames.get(speaking.id); if (!fr) return;
    const c = vEl('div', 'vtip');
    c.innerHTML = `<div class="h">${ic('speaker')}<b></b><span class="s"></span><button type="button" class="vt-x" title="Stop" aria-label="Stop">${ic('x')}</button></div><div class="tx"></div>`;
    c.querySelector('b').textContent = speaking.loading ? 'Getting the reply…' : 'Reading aloud';
    c.querySelector('.s').textContent = speaking.loading ? '' : `${ttsMode() === 'openai' && !speaking.fallback ? 'OpenAI voice' : speaking.fallback ? 'Device voice (OpenAI didn’t answer)' : 'Device voice'} · ${isHebrew(speaking.text) ? 'עברית' : 'English'}`;
    c.querySelector('.tx').textContent = speaking.loading ? '' : speaking.text;
    c.querySelector('.vt-x').onclick = (e) => { e.stopPropagation(); stopSpeaking(); };
    if (isPhone()) { c.classList.add('fixed'); document.body.appendChild(c); } else fr.el.appendChild(c);
  }
  // "always allow" options are never chosen by voice: Voice mode marks them, and only a tap picks them
  const isAlways = (label) => /don.t ask again|always|for this session|every time|אל תשאל/i.test(label);
  async function sessionSpeech(f) {
    if (!isVisible(f.id)) return { text: 'A hidden session needs you.', hidden: true };
    const name = f.meta.name, st = f.meta.status;
    if (st === 'needs') {
      const m = readMenu(f);
      if (m) {
        const opts = m.opts.map((o) => `${o.n}: ${o.label.replace(/[`*_]/g, '')}${isAlways(o.label) ? ' (tap only)' : ''}.`).join(' ');
        return { text: `${name} needs you. ${m.detail ? m.detail + '. ' : ''}${m.title ? m.title.replace(/[.?!]?$/, '?') : ''} ${opts}`.replace(/\s+/g, ' ').trim(), menu: m };
      }
      return { text: `${name} needs you. ${msgOf(f.meta)}` };
    }
    if (f.meta.mode !== 'claude' && f.meta.mode !== 'codex') return { text: `${name}: ${STATUS_LABEL[shownStatus(f)] || st}.` };
    if (st === 'working' || st === 'starting') return { text: `${name} is still working.` };
    const lead = (he) => (st === 'done' ? (he ? `${name} מחכה לתשובה.` : `${name}, your turn.`) : `${name}.`);
    try {
      const r = await fetch(withToken(`/api/speech?id=${encodeURIComponent(f.id)}${sumOn() ? '' : '&sum=0'}`));
      const j = await r.json().catch(() => ({}));
      if (!j.text) return { text: `${lead(false)} ${j.error || 'There is no reply to read yet.'}`, none: true };
      return { text: `${lead(isHebrew(j.text))} ${j.text}`, summary: !!j.summary };
    } catch { return { text: `${lead(false)} I could not get the reply.`, none: true }; }
  }
  async function readAloud(id) {
    const f = frames.get(id || currentSessionId()); if (!f) return;
    if (speaking && speaking.id === f.id) return stopSpeaking(); // the speaker again = stop
    unlockAudio();
    stopSpeaking();
    const wait = { id: f.id, text: '', loading: true }; speaking = wait; paintSpeaking();
    const s = await sessionSpeech(f);
    if (speaking !== wait) return; // stopped (or something else started) meanwhile
    speaking = null;
    speak(s.text, f.id);
  }

  // ---------- 🎧 Voice mode (2.0.58): hands free, one waiting session after another ----------
  // Like ⚡ Turbo, read aloud: each waiting session (orange first, then green) is read; you answer by voice.
  // A question/permission: say the number (or yes/no); "don't ask again"/always options are tap only. A finished
  // session: what you say is read back ("Sending: …") and sent 2 s later unless you say cancel / again.
  // A few commands (English and Hebrew): next, repeat, go to <name>, what's working, snooze, mark done, stop.
  // Nothing waiting: the mic is off ("All clear"), and a chime + reading when a session needs you again.
  // The screen stays on (Wake Lock). Hidden sessions are never read: "A hidden session needs you".
  const VP = {
    en: {
      start: (n, w) => (n ? `Voice mode. ${n} waiting${w ? `, ${w} working` : ''}.` : `Voice mode. Nothing needs you${w ? `; ${w} still working` : ''}.`),
      clear: (w) => `All clear${w ? `. ${w} still working` : ''}.`, hidden: 'A hidden session needs you.',
      sending: (t) => `Sending: ${t}`, sent: 'Sent.', again: 'Say it again.', cancelled: 'Cancelled.',
      notCaught: "I didn't catch that. Say it again, or say next.", tapOnly: 'That one is tap only. Choose it on screen, or say another number.',
      sayNumber: (n) => `Say a number from 1 to ${n}.`, chose: (n, l) => `${n}: ${l}.`,
      onScreen: 'This one has several questions: answer it on screen.', noMenu: 'Answer this one on screen.',
      skipped: 'Skipped.', snoozed: 'Snoozed for an hour.', done: 'Marked as done.', bye: 'Voice mode off.', limit: 'Your OpenAI spending limit is reached. Voice mode is off.',
      working: (n) => (n.length ? `Working: ${n.join(', ')}.` : 'Nothing is working right now.'), noSuch: (n) => `I couldn't find a session called ${n}.`,
      idleTalk: 'Nothing is waiting. Say "go to" and a name, or "what\'s working".', moving: 'Moving on.',
    },
    he: { // gender-neutral throughout: no "you" forms that are masculine or feminine (the user asked)
      start: (n, w) => (n ? `מצב קולי. ${n} מחכים${w ? `, ${w} בעבודה` : ''}.` : `מצב קולי. אין שום דבר שמחכה${w ? `, עוד ${w} בעבודה` : ''}.`),
      clear: (w) => `הכול נקי${w ? `. עוד ${w} בעבודה` : ''}.`, hidden: 'סשן מוסתר מחכה לתשובה.',
      sending: (t) => `לשליחה: ${t}`, sent: 'נשלח.', again: 'אפשר לומר שוב.', cancelled: 'בוטל.',
      notCaught: 'לא נשמע כלום. אפשר לומר שוב, או "הבא".', tapOnly: 'את האפשרות הזאת בוחרים רק בנגיעה. אפשר לבחור מספר אחר.',
      sayNumber: (n) => `מספר בין 1 ל-${n}, בבקשה.`, chose: (n, l) => `${n}: ${l}.`,
      onScreen: 'יש כאן כמה שאלות: עונים על המסך.', noMenu: 'על זה עונים על המסך.',
      skipped: 'דילגנו.', snoozed: 'נודניק לשעה.', done: 'סומן כבוצע.', bye: 'המצב הקולי כבוי.', limit: 'הגיעה מגבלת ההוצאה ב-OpenAI. המצב הקולי כבוי.',
      working: (n) => (n.length ? `בעבודה: ${n.join(', ')}.` : 'כרגע אין שום דבר בעבודה.'), noSuch: (n) => `אין סשן בשם ${n}.`,
      idleTalk: 'אין שום דבר שמחכה. אפשר לומר "לעבור ל" ושם, או "מה בעבודה".', moving: 'ממשיכים.',
    },
  };
  const vmNorm = (t) => String(t || '').toLowerCase().replace(/[.,!?;:"“”'׳״]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Hebrew commands in every form people use: masculine, feminine, infinitive (עצור / עצרי / לעצור)
  const VM_CMDS = [
    ['stop', /^(stop( voice( mode)?)?|exit|quit|turn off voice mode|עצור|עצרי|לעצור|עצירה|די|תפסיק|תפסיקי|להפסיק|כבה|כבי|לכבות|צא|צאי|לצאת)$/],
    ['next', /^(next|skip|next one|skip it|move on|הבא|הבאה|דלג|דלגי|תדלג|תדלגי|לדלג|הלאה|להמשיך|תמשיך|תמשיכי)$/],
    ['repeat', /^(repeat|say (that|it) again|again|what|pardon|חזור|חזרי|תחזור|תחזרי|לחזור|שוב|עוד פעם|מה)$/],
    ['working', /^(what s working|whats working|what is working|status|מה עובד|מה בעבודה|מה רץ|סטטוס|מצב)$/],
    ['snooze', /^(snooze( it)?( for)?( (one|an|1) hour)?|remind me (later|in an hour)|נודניק|תזכיר לי( בעוד שעה)?|תזכירי לי( בעוד שעה)?|להזכיר( בעוד שעה)?|דחה|דחי|לדחות)$/],
    ['done', /^(mark (it )?(as )?done|that s done|סמן כבוצע|סמני כבוצע|לסמן כבוצע|בוצע|סמן שבוצע|סמני שבוצע)$/],
  ];
  function vmCommand(text) {
    const t = vmNorm(text);
    for (const [cmd, re] of VM_CMDS) if (re.test(t)) return { cmd };
    const g = t.match(/^(?:go to|open|switch to|עבור ל|עברי ל|לעבור ל|מעבר ל|לך ל|לכי ל|ללכת ל|פתח את|פתחי את|לפתוח את|פתח|פתחי|לפתוח)\s*-?\s*(.+)$/);
    return g ? { cmd: 'goto', name: g[1] } : null;
  }
  const VM_NUM = { one: 1, first: 1, two: 2, second: 2, to: 2, too: 2, three: 3, third: 3, four: 4, for: 4, fourth: 4, five: 5, fifth: 5, six: 6, seven: 7, eight: 8, nine: 9,
    'אחת': 1, 'אחד': 1, 'ראשון': 1, 'ראשונה': 1, 'שתיים': 2, 'שתים': 2, 'שניים': 2, 'שני': 2, 'שנייה': 2, 'שלוש': 3, 'שלושה': 3, 'שלישי': 3, 'ארבע': 4, 'ארבעה': 4, 'חמש': 5, 'חמישה': 5, 'שש': 6, 'שבע': 7, 'שמונה': 8, 'תשע': 9 };
  function vmOption(text, opts) {
    let t = vmNorm(text).replace(/^(option|number|choose|pick|אפשרות|מספר|תבחר|תבחרי|בחר|בחרי|לבחור)\s+/, '').replace(/^ה/, (x) => (VM_NUM[t?.slice(1)] ? '' : x));
    const d = t.match(/^(\d{1,2})\b/); if (d) return +d[1];
    if (VM_NUM[t]) return VM_NUM[t];
    const yes = /^(yes|yeah|yep|sure|ok|okay|go ahead|do it|כן|בטח|אוקיי|סבבה|יאללה)$/.test(t), no = /^(no|nope|don t|לא|אל תעשה|אל תעשי|לא לעשות)$/.test(t);
    const pick = (re) => opts.find((o) => re.test(o.label) && !isAlways(o.label));
    if (yes) return (pick(/^yes\b|^כן/i) || {}).n || null;
    if (no) return (pick(/^no\b|^לא/i) || {}).n || null;
    const byLabel = opts.find((o) => vmNorm(o.label) === t);
    return byLabel ? byLabel.n : null;
  }
  const VM_CANCEL = /^(cancel|no|stop|again|wait|don t send|בטל|בטלי|לבטל|ביטול|לא|עצור|עצרי|לעצור|שוב|רגע|חכה|חכי|לחכות|אל תשלח|אל תשלחי|לא לשלוח)$/;

  let vmEl = null, wakeLock = null;
  function vmBuild() {
    if (vmEl) return vmEl;
    vmEl = document.createElement('div'); vmEl.id = 'vbar'; vmEl.hidden = true;
    vmEl.innerHTML = `<div class="vb-who">${ic('headphones')}<span class="vb-wave"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span><span class="vb-st"></span></div>
      <div class="vb-lines"><div class="vb-lab"></div><div class="vb-bot"></div><div class="vb-you" hidden><span class="vb-l">You</span><span class="vb-yt"></span></div>
        <div class="vb-send" hidden><span class="vb-sl"></span><span class="vb-bar"><b></b></span><span class="vb-sh"></span></div></div>
      <div class="vb-btns"><button type="button" class="vb-talk primary">${ic('mic')}<span>Talk</span><kbd>⌥Space</kbd></button>
        <button type="button" class="vb-next">${ic('forward')}<span>Next</span></button><button type="button" class="vb-stop">${ic('x')}<span>Stop voice mode</span></button></div>`;
    vmEl.querySelector('.vb-talk').onclick = () => vmTalk();
    vmEl.querySelector('.vb-next').onclick = () => vmNext();
    vmEl.querySelector('.vb-stop').onclick = () => stopVoiceMode(true);
    document.body.appendChild(vmEl);
    return vmEl;
  }
  const vmT = () => VP[voiceMode?.lang || 'en'];
  function vmPaint() {
    if (!vmEl) return;
    const vm = voiceMode;
    vmEl.hidden = !vm; document.body.classList.toggle('voice-mode', !!vm);
    document.getElementById('btn-voice')?.classList.toggle('on', !!vm);
    if (!vm) return;
    const he = vm.lang === 'he';
    vmEl.dir = he ? 'rtl' : 'ltr';
    vmEl.dataset.st = vm.state;
    const ST = he ? { speaking: 'הקראה', listening: 'הקשבה', thinking: 'רגע…', confirm: 'לשליחה…', idle: 'הכול נקי', waiting: 'המתנה' }
      : { speaking: 'Speaking', listening: 'Listening', thinking: 'One moment…', confirm: 'Sending…', idle: 'All clear', waiting: 'Waiting' };
    vmEl.querySelector('.vb-st').textContent = ST[vm.state] || '';
    const n = turboIds().length, f = vm.cur && frames.get(vm.cur);
    vmEl.querySelector('.vb-lab').textContent = `Claude Grid${f && isVisible(f.id) ? ` · ${f.meta.name}` : ''} · ${n ? (he ? `${n} מחכים` : `${n} waiting`) : (he ? 'אין המתנה' : 'nothing waiting')}`;
    vmEl.querySelector('.vb-bot').textContent = vm.bot || '';
    vmEl.querySelector('.vb-you').hidden = !vm.you;
    vmEl.querySelector('.vb-l').textContent = he ? 'מה שנאמר' : 'You';
    vmEl.querySelector('.vb-yt').textContent = vm.you ? `“${vm.you}”` : '';
    const s = vmEl.querySelector('.vb-send'); s.hidden = vm.state !== 'confirm';
    s.querySelector('.vb-sl').textContent = he ? 'נשלח בעוד 2 שניות…' : 'Sending in 2 s…';
    s.querySelector('.vb-sh').textContent = he ? 'אפשר לומר "ביטול" או "שוב"' : 'say “cancel” or “again” to stop it';
    const talk = vmEl.querySelector('.vb-talk span');
    talk.textContent = vm.state === 'listening' ? (he ? 'סיימתי' : 'Done') : vm.state === 'speaking' ? (he ? 'לדבר עכשיו' : 'Talk now') : (he ? 'לדבר' : 'Talk');
    vmEl.querySelector('.vb-next span').textContent = he ? 'הבא' : 'Next';
    vmEl.querySelector('.vb-stop span').textContent = he ? 'לעצור' : 'Stop voice mode';
  }
  const vmAlive = (gen) => voiceMode && voiceMode.gen === gen;
  async function vmSay(text) { const vm = voiceMode; if (!vm) return; vm.bot = text; vm.state = 'speaking'; vm.last = text; vmPaint(); await speak(text, null); }
  function vmListen(opts = {}) {
    const vm = voiceMode;
    return new Promise((resolve) => {
      if (!vm) return resolve(null);
      if (vm.pending) return resolve('');
      vm.state = opts.state || 'listening'; vmPaint();
      if (rec && !rec.done) stopVoice(); // a mic you started by hand
      startVoice(vm.cur || currentSessionId() || '', { done: (t) => resolve(t), silence: opts.silence || 1500, wait: opts.wait || 8000, max: opts.max || 90000,
        onStop: () => { if (voiceMode === vm) { vm.state = 'thinking'; vmPaint(); } } }).then(() => { if (!rec) resolve(null); });
    });
  }
  function vmLangFrom(t) { if (!voiceMode || !t) return; if (isHebrew(t)) voiceMode.lang = 'he'; else if (/[a-z]{2}/i.test(t)) voiceMode.lang = 'en'; }
  const vmWorking = () => shownIds().map((id) => frames.get(id)).filter((f) => f && (f.meta.status === 'working' || f.meta.status === 'starting'));
  const vmQueue = () => turboIds().filter((id) => voiceMode && voiceMode.skipped.get(id) !== frames.get(id).meta.since);
  const vmHiddenWaiting = () => order.map((id) => frames.get(id)).filter((f) => f && isWaiting(f) && !isVisible(f.id)).length;
  function vmChime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(), t = ctx.currentTime;
      for (const [i, hz] of [[0, 660], [1, 990]]) {
        const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0, t + i * 0.16); g.gain.linearRampToValueAtTime(0.18, t + i * 0.16 + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.16 + 0.35);
        o.start(t + i * 0.16); o.stop(t + i * 0.16 + 0.4);
      }
      setTimeout(() => ctx.close().catch(() => {}), 1200);
    } catch {}
  }
  async function keepAwake() {
    try { if (voiceMode && navigator.wakeLock && document.visibilityState === 'visible' && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {}
  }
  document.addEventListener('visibilitychange', keepAwake);

  function startVoiceMode() {
    if (voiceMode) return;
    if (!hasVoiceKey()) { toast('Voice mode needs your OpenAI key (to hear you): Settings → Voice', true); return openSettings('voice'); }
    unlockAudio();
    stopSpeaking();
    voiceMode = { gen: Date.now(), state: 'speaking', lang: /^he/i.test(navigator.language || '') ? 'he' : 'en', skipped: new Map(),
      bot: '', you: '', cur: null, pending: null, wake: null, hiddenSaid: 0, wasTurbo: turbo };
    vmBuild(); vmPaint();
    if (!turbo) toggleTurbo();
    keepAwake();
    vmRun(voiceMode.gen);
  }
  function stopVoiceMode(say) {
    const vm = voiceMode; if (!vm) return;
    voiceMode = null;
    cancelVoice(); stopSpeaking();
    if (vm.wake) vm.wake('stop');
    try { wakeLock?.release(); } catch {} wakeLock = null;
    vmPaint();
    if (!vm.wasTurbo && turbo) toggleTurbo();
    if (say) speak(VP[vm.lang].bye);
  }
  // 💸 the OpenAI key hit its spending limit: say so once, plainly, with the way out (never a guess at the amount)
  let limitShown = 0;
  function limitNotice() {
    if (Date.now() - limitShown < 60000) return; limitShown = Date.now();
    toast('OpenAI spending limit reached: voice is paused until you raise the limit (or the month starts again).', true,
      { label: 'Open OpenAI limits', run: () => openLink('https://platform.openai.com/settings/organization/limits') });
    const vm = voiceMode;
    if (vm) { stopVoiceMode(false); speak(VP[vm.lang].limit); }
  }
  const toggleVoiceMode = () => (voiceMode ? stopVoiceMode(true) : startVoiceMode());
  // the Talk button / ⌥Space: interrupt the voice and listen, finish listening, or wake it up when idle
  function vmTalk() {
    const vm = voiceMode; if (!vm) return startVoiceMode();
    unlockAudio();
    if (vm.state === 'listening' || vm.state === 'confirm') return stopVoice();
    if (vm.state === 'speaking') { vm.barge = true; return stopSpeaking(); }
    if (vm.wake) vm.wake('talk');
  }
  function vmNext() {
    const vm = voiceMode; if (!vm) return;
    vm.pending = 'next';
    if (rec && rec.done) cancelVoice(); else stopSpeaking();
    if (vm.wake) vm.wake('next');
  }
  // from renderAttention (every status change): wake an idle Voice mode when something waits
  function vmCheck() {
    const vm = voiceMode; if (!vm) return;
    for (const [id, since] of vm.skipped) if (!frames.has(id) || frames.get(id).meta.since !== since) vm.skipped.delete(id);
    if (vm.wake && (vmQueue().length || vmHiddenWaiting() > vm.hiddenSaid)) vm.wake('wake');
    vmPaint();
  }
  function vmIdle() { return new Promise((resolve) => { const vm = voiceMode; if (!vm) return resolve('stop'); vm.wake = (why) => { vm.wake = null; resolve(why); }; }); }

  async function vmRun(gen) {
    let first = true;
    while (vmAlive(gen)) {
      const vm = voiceMode;
      let id = vm.forced || vmQueue()[0];
      vm.forced = null;
      if (vm.pending === 'next') vm.pending = null;
      const hid = vmHiddenWaiting();
      if (!id) {
        const w = vmWorking().length;
        if (hid > vm.hiddenSaid) { vm.hiddenSaid = hid; await vmSay(vmT().hidden); }
        else if (hid < vm.hiddenSaid) vm.hiddenSaid = hid;
        if (!vmAlive(gen)) return;
        await vmSay(first ? vmT().start(0, w) : vmT().clear(w)); first = false;
        if (!vmAlive(gen)) return;
        vm.cur = null; vm.you = ''; vm.state = 'idle'; vmPaint();
        const why = await vmIdle();
        if (!vmAlive(gen)) return;
        if (why === 'wake') { vmChime(); await new Promise((r) => setTimeout(r, 500)); continue; }
        if (why === 'talk') { const t = await vmListen(); if (!vmAlive(gen)) return; if (t) await vmHandle(null, t, gen); }
        continue;
      }
      if (first) { first = false; await vmSay(vmT().start(vmQueue().length, vmWorking().length)); if (!vmAlive(gen)) return; }
      const f = frames.get(id); if (!f) continue;
      vm.cur = id; vm.you = ''; turboGo(id); vmPaint();
      vm.state = 'thinking'; vmPaint();
      const sp = await sessionSpeech(f);
      if (!vmAlive(gen)) return;
      if (vm.pending === 'next') { vm.skipped.set(id, f.meta.since); continue; }
      if (sp.menu && (sp.menu.tabs || sp.menu.multi)) { await vmSay(`${sp.text} ${vmT().onScreen}`); vm.skipped.set(id, f.meta.since); continue; }
      vmLangFrom(sp.text.replace(f.meta.name, ''));
      vm.lastSession = sp.text;
      await vmSay(sp.text);
      if (!vmAlive(gen)) return;
      if (vm.pending === 'next') { vm.skipped.set(id, f.meta.since); continue; }
      await vmConverse(f, gen);
    }
  }
  // listen and act until this session is answered, skipped or left
  async function vmConverse(f, gen) {
    const vm = voiceMode;
    let quiet = 0;
    for (let turn = 0; turn < 8 && vmAlive(gen); turn++) {
      const t = await vmListen();
      if (!vmAlive(gen)) return;
      if (vm.pending === 'next') { vm.skipped.set(f.id, f.meta.since); return; }
      if (t === null) { vm.skipped.set(f.id, f.meta.since); return; } // couldn't hear (error shown): don't loop on it
      if (!t.trim()) {
        if (++quiet >= 2) { vm.skipped.set(f.id, f.meta.since); await vmSay(vmT().moving); return; } // nobody there: leave it
        await vmSay(vmT().notCaught); continue;
      }
      const r = await vmHandle(f, t, gen);
      if (r !== 'retry') return;
    }
  }
  // what you said: a command, an answer to a question, or a prompt to send. → 'next' | 'retry' | 'stop'
  async function vmHandle(f, text, gen) {
    const vm = voiceMode; if (!vm) return 'stop';
    vmLangFrom(text); vm.you = text.trim(); vmPaint();
    const c = vmCommand(text);
    if (c) {
      if (c.cmd === 'stop') { stopVoiceMode(true); return 'stop'; }
      if (c.cmd === 'next') { if (f) vm.skipped.set(f.id, f.meta.since); await vmSay(vmT().skipped); return 'next'; }
      if (c.cmd === 'repeat') { await vmSay(vm.lastSession || vm.last || ''); return 'retry'; }
      if (c.cmd === 'working') { await vmSay(vmT().working(vmWorking().map((x) => x.meta.name))); return 'retry'; }
      if (c.cmd === 'snooze' && f) { send({ t: 'snooze', id: f.id, ms: 3600e3 }); await vmSay(vmT().snoozed); return 'next'; }
      if (c.cmd === 'done' && f) { markDone(f.id); vm.skipped.set(f.id, f.meta.since); await vmSay(vmT().done); return 'next'; }
      if (c.cmd === 'goto') {
        const want = vmNorm(c.name), list = shownIds().map((id) => frames.get(id)).filter(Boolean);
        const hit = list.find((x) => vmNorm(x.meta.name) === want) || list.find((x) => vmNorm(x.meta.name).startsWith(want)) || list.find((x) => vmNorm(x.meta.name).includes(want) || want.includes(vmNorm(x.meta.name)));
        if (!hit) { await vmSay(vmT().noSuch(c.name)); return 'retry'; }
        vm.forced = hit.id; return 'next';
      }
    }
    if (!f) { await vmSay(vmT().idleTalk); return 'retry'; }
    if (f.meta.status === 'needs') {
      const m = readMenu(f);
      if (!m) { await vmSay(vmT().noMenu); vm.skipped.set(f.id, f.meta.since); return 'next'; }
      const n = vmOption(text, m.opts), o = n && m.opts.find((x) => x.n === n);
      if (!o) { await vmSay(vmT().sayNumber(m.opts.length)); return 'retry'; }
      if (isAlways(o.label)) { await vmSay(vmT().tapOnly); return 'retry'; }
      claimSize(f); send({ t: 'input', id: f.id, data: String(n) });
      await vmSay(vmT().chose(n, o.label));
      return 'next';
    }
    // a prompt: read it back, send it 2 s later unless you stop it
    let msg = text.trim();
    for (let round = 0; round < 4 && vmAlive(gen); round++) {
      await vmSay(vmT().sending(msg));
      if (!vmAlive(gen)) return 'stop';
      const t2 = await vmListen({ state: 'confirm', wait: 2200, silence: 900, max: 30000 });
      if (!vmAlive(gen)) return 'stop';
      if (vm.pending === 'next') { vm.skipped.set(f.id, f.meta.since); return 'next'; }
      if (t2 === null) return 'retry';
      if (!t2.trim()) { // quiet: send it
        claimSize(f); send({ t: 'input', id: f.id, data: msg });
        await new Promise((r) => setTimeout(r, 150));
        send({ t: 'input', id: f.id, data: '\r' });
        vm.you = msg; await vmSay(vmT().sent);
        return 'next';
      }
      vmLangFrom(t2);
      if (VM_CANCEL.test(vmNorm(t2))) {
        vm.you = ''; await vmSay(vmT().again);
        const t3 = await vmListen();
        if (!vmAlive(gen)) return 'stop';
        if (!t3 || !t3.trim()) { await vmSay(vmT().cancelled); return 'retry'; }
        if (vmCommand(t3)) return vmHandle(f, t3, gen);
        msg = t3.trim(); vm.you = msg; continue;
      }
      msg = t2.trim(); vm.you = msg; // you said something else: that is the new text
    }
    return 'retry';
  }

  // ---------- touch: key bar + swipe ----------
  const KEYS = { esc: '\x1b', tab: '\t', stab: '\x1b[Z', ctrlc: '\x03', up: '\x1b[A', down: '\x1b[B', left: '\x1b[D', right: '\x1b[C', enter: '\r', newline: '\x1b\r', slash: '/' };
  document.getElementById('touchkeys').addEventListener('pointerdown', (e) => e.preventDefault()); // keep the keyboard open
  document.getElementById('touchkeys').addEventListener('click', async (e) => {
    const k = e.target.closest('button')?.dataset.k;
    if (!k) return;
    const f = frames.get(currentSessionId());
    if (k === 'needing') return nextNeeding();
    if (!f) return;
    if (k === 'kbd') { f.term.blur(); document.activeElement?.blur(); return; }
    if (k === 'text') return textSheet(f);
    if (k === 'write') return writeSheet(f, lastPointer === 'pen');
    if (k === 'attach') { pickFor = f.id; imagePicker.click(); return; } // must open straight from the tap
    if (k === 'mic') { toggleMic(f.id); return; } // the mic prompt needs the tap too
    if (k === 'paste') {
      // Only one clipboard request per tap works on iOS (a second one, after waiting, is refused).
      // Other apps often copy as rich text (HTML) or a link, not plain text: take any of them.
      // Anything we can't read → a "Paste here" box, where iOS's own long-press → Paste always works.
      try {
        if (!navigator.clipboard?.read) {
          const t = await navigator.clipboard.readText();
          return t ? pasteText(f, t) : pasteSheet(f);
        }
        const items = await navigator.clipboard.read();
        const imgs = [];
        for (const it of items) { const t = it.types.find((x) => x.startsWith('image/')); if (t) imgs.push(new File([await it.getType(t)], `pasted.${t.split('/')[1]}`, { type: t })); }
        if (imgs.length) return attachFiles(f.id, imgs); // a copied screenshot/photo → attach it
        for (const type of ['text/plain', 'text/uri-list', 'text/html']) {
          const it = items.find((x) => x.types.includes(type));
          if (!it) continue;
          let t = await (await it.getType(type)).text();
          if (type === 'text/html') t = htmlToText(t);
          if (type === 'text/uri-list') t = t.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).join('\n');
          if (t.trim()) return pasteText(f, t);
        }
        pasteSheet(f);
      } catch { pasteSheet(f); }
      return;
    }
    claimSize(f);
    send({ t: 'input', id: f.id, data: KEYS[k] });
  });
  function pasteText(f, t) { claimSize(f); f.term.paste(t.replace(/\r\n/g, '\n')); }
  function htmlToText(html) { // rich text from another app → plain text with its line breaks
    const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|tr)>/gi, '$&\n'), 'text/html');
    return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }
  // a plain text box: long-press → Paste is the iPhone/iPad's own and always works there
  function pasteSheet(f) {
    sheetEl.innerHTML = `<form class="sheet-form"><div class="sheet-title"><b>Paste into the terminal</b></div>
      <textarea name="v" rows="5" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Touch and hold here, then tap Paste"></textarea>
      <p class="note">It goes into the prompt; nothing is sent until you press ↩.</p>
      <menu><button type="button" value="cancel">Cancel</button><button type="submit" class="primary">Insert</button></menu></form>`;
    const fm = sheetEl.querySelector('form');
    fm.onsubmit = (e) => { e.preventDefault(); const t = fm.v.value; sheetEl.close(); if (t) pasteText(f, t); };
    fm.querySelector('[value=cancel]').onclick = () => sheetEl.close();
    sheetEl.showModal();
    fm.v.focus();
  }

  // ✍︎ Write: a floating text box for the Apple Pencil (iPadOS Scribble turns handwriting into text there),
  // or for typing / dictating at leisure. Opens from ✍︎ in the key bar or a Pencil tap on the terminal.
  // Not modal: drag it by its title, resize it from the corner (remembered in cg-write-box), and the
  // terminal behind stays visible and scrollable. Unsent text stays as a draft for that session.
  const writeEl = document.getElementById('writebox');
  const writeTa = writeEl.querySelector('.wb-text');
  let writeF = null;
  function writeGeom(g) { // keep it on screen, whatever the window size is now
    const vw = innerWidth, vh = innerHeight;
    const w = clamp(Math.round(g.w || Math.min(620, vw - 24)), 260, vw - 8);
    const h = clamp(Math.round(g.h || 300), 170, vh - 8);
    const x = clamp(Math.round(g.x ?? (vw - w) / 2), 4, vw - w - 4);
    const y = clamp(Math.round(g.y ?? vh * 0.42), 4, vh - h - 4);
    Object.assign(writeEl.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    return { x, y, w, h };
  }
  const writeSaved = () => { try { return JSON.parse(localStorage.getItem('cg-write-box')) || {}; } catch { return {}; } };
  function writeSheet(f, byPen) {
    if (!f) return;
    if (writeEl.open && writeF === f) { if (!byPen) writeTa.focus(); return; }
    if (writeEl.open && writeF) writeF.draft = writeTa.value; // switching to another session's box
    writeF = f;
    writeEl.querySelector('.wb-title').innerHTML = icx(`✍︎ To ${isVisible(f.id) ? f.meta.name : 'a hidden session'}`); // never a hidden one's name
    writeTa.value = f.draft || '';
    writeGeom(writeSaved());
    if (!writeEl.open) writeEl.show();
    // With the Pencil, don't focus the box: you just write into it (focusing pops up the keyboard)
    if (!byPen) { writeTa.focus(); writeTa.setSelectionRange(writeTa.value.length, writeTa.value.length); }
  }
  function closeWrite(keepDraft = true) {
    if (writeF) writeF.draft = keepDraft ? writeTa.value : '';
    writeEl.close();
  }
  writeEl.querySelector('.wb-x').onclick = () => closeWrite();
  writeEl.querySelector('.wb-foot').addEventListener('click', (e) => {
    const k = e.target.closest('button')?.dataset.w, f = writeF && frames.get(writeF.id);
    if (!k) return;
    if (!f) { closeWrite(false); return toast('That session is closed', true); }
    if (k === 'kbd') { closeWrite(); claimSize(f); f.term.focus(); return; }
    const t = writeTa.value.replace(/\s+$/, '');
    closeWrite(false);
    if (t) pasteText(f, t);
    if (k === 'send' && t) setTimeout(() => send({ t: 'input', id: f.id, data: '\r' }), 60); // after the text arrives
  });
  writeEl.addEventListener('cancel', (e) => { e.preventDefault(); closeWrite(); }); // Esc: close, keep the draft
  // drag (title bar) and resize (corner) with a finger, the Pencil or a mouse
  function writeDrag(handle, resize) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const r = writeEl.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
      const move = (ev) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        writeGeom(resize ? { x: r.left, y: r.top, w: r.width + dx, h: r.height + dy } : { x: r.left + dx, y: r.top + dy, w: r.width, h: r.height });
      };
      const up = () => {
        handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
        const g = writeEl.getBoundingClientRect();
        localStorage.setItem('cg-write-box', JSON.stringify({ x: g.left, y: g.top, w: g.width, h: g.height }));
      };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
    });
  }
  writeDrag(writeEl.querySelector('.wb-head'), false);
  writeDrag(writeEl.querySelector('.wb-resize'), true);
  addEventListener('resize', () => { if (!writeEl.open) return; const g = writeEl.getBoundingClientRect(); writeGeom({ x: g.left, y: g.top, w: g.width, h: g.height }); });

  // swipe left/right with one finger in Focus mode to switch terminals
  let touch0 = null;
  grid.addEventListener('touchstart', (e) => { if (view === 'focus' && e.touches.length === 1) touch0 = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }; }, { passive: true });
  // a sideways swipe belongs to Claude Grid, not to the browser's "go back" gesture
  grid.addEventListener('touchmove', (e) => {
    if (!touch0 || view !== 'focus' || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - touch0.x, dy = e.touches[0].clientY - touch0.y;
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5) e.preventDefault();
  }, { passive: false });
  grid.addEventListener('touchend', (e) => {
    if (!touch0 || view !== 'focus') return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch0.x, dy = t.clientY - touch0.y, dt = Date.now() - touch0.t;
    const fromEdge = touch0.x < 28;
    touch0 = null;
    if (dt < 600 && Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 2) {
      if (fromEdge && dx > 0 && isPhone()) goHome(); else step(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  // menu actions from the Mac app
  native?.onAction((name, arg) => {
    const actions = {
      new: openNew, next: () => step(1), prev: () => step(-1), needing: nextNeeding, turbo: toggleTurbo, quick: openQuick, side: toggleSide,
      grid: () => setView('grid'), focus: () => { if (focusedId) currentId = focusedId; setView('focus'); },
      toggleView, goTo: () => goTo(arg), resetSizes: resetSizes,
      done: () => markDone(view === 'focus' ? currentId : (focusedId || currentId)),
      allDone: markAllDone,
      snooze: () => snoozeSheet(currentSessionId()),
      find: () => openFind(),
      talk: () => voiceKey(),
      readAloud: () => readAloud(),
      voiceMode: () => toggleVoiceMode(),
      allSessions: () => (apDlg.open ? apDlg.close() : openAll()),
      todos: () => (todoDlg.open ? todoDlg.close() : showTodos(currentSessionId())),
      prompts: () => (promptDlg.open ? promptDlg.close() : showPrompts(currentSessionId())),
      theme: () => setTheme(arg),
      tag: () => { const f = frames.get(currentSessionId()); if (f) startTagEdit(f, f.el.querySelector('.ftag')); },
      hide: () => hideSession(currentSessionId()),
      showAll,
      groupTags: groupByTag,
      themes: openThemes,
      settings: () => (stDlg.open ? stDlg.close() : openSettings()),
      shortcuts: () => (stDlg.open && stSection === 'keys' ? stDlg.close() : openSettings('keys')),
      moveLeft: () => moveCurrent(-1),
      moveRight: () => moveCurrent(1),
      fontBigger: () => { localStorage.setItem('cg-font-size', Math.min(20, fontSize() + 1)); applyTheme(); },
      fontSmaller: () => { localStorage.setItem('cg-font-size', Math.max(10, fontSize() - 1)); applyTheme(); },
      fontReset: () => { localStorage.setItem('cg-font-size', 12); applyTheme(); },
      rename: () => { const f = frames.get(view === 'focus' ? currentId : (focusedId || currentId)); if (f) startRename(f, f.el.querySelector('.fname')); },
    };
    actions[name]?.();
  });

  document.querySelectorAll('.theme-modes button[data-theme]').forEach((b) => (b.onclick = () => setTheme(b.dataset.theme)));
  document.getElementById('font-size').addEventListener('input', (e) => {
    localStorage.setItem('cg-font-size', e.target.value);
    document.getElementById('font-size-val').textContent = `${e.target.value}px`;
    applyTheme();
  });
  applyTheme();

  document.querySelectorAll('#view-switch button').forEach((b) => (b.onclick = () => {
    if (b.dataset.view === 'focus' && focusedId && view === 'grid') currentId = focusedId;
    setView(b.dataset.view);
  }));
  function resetSizes() { rows = defaultRows(shownIds()); saveRows(); rowsSig = ''; layout(); }
  document.getElementById('btn-group').onclick = groupByTag;
  // live server browser: loaded only while open (saves bandwidth on the iPad)
  const bPanel = document.getElementById('browser-panel'), bFrame = document.getElementById('browser-frame');
  const bHead = bPanel.querySelector('.bp-head');
  function showPanel(src, title, hint) {
    bHead.querySelector('b').innerHTML = icx(title); bHead.querySelector('.hint').textContent = hint; bHead.querySelector('a').href = src;
    bPanel.hidden = false;
    if (bFrame.getAttribute('src') !== src) bFrame.src = src;
  }
  const openBrowser = () => showPanel('/browser.html', '🖥 Server desktop', 'Claude\'s Chrome and the server\'s screen');
  // 🌐 Claude's own Chrome on a Mac (macbrowser.js there): only that browser window, streamed while open.
  // On the hub: each connected Mac; on a Mac's own page: this Mac. `open` = a link to open there first.
  function chromeMachines() {
    if (!isHub) return native || /Mac/.test(navigator.platform) ? [{ key: 'local', name: hubName || 'this Mac' }] : [];
    return machines.filter(([k]) => k !== 'local').map(([key, name]) => ({ key, name: name || 'Mac' }));
  }
  function openChrome(key, name, open) {
    showPanel(`/chrome.html?m=${encodeURIComponent(key)}&name=${encodeURIComponent(name)}${open ? `&open=${encodeURIComponent(open)}` : ''}`,
      `🌐 Claude's Chrome on ${name}`, 'Only that Chrome window, live. It opens watch-only: tap Control to click and type');
  }
  function pickChrome() {
    const list = chromeMachines();
    if (list.length === 1) return openChrome(list[0].key, list[0].name);
    sheet('Claude\'s Chrome on…', list.map((m) => ({ icon: '🌐', label: m.name, run: () => openChrome(m.key, m.name) })));
  }
  document.getElementById('btn-chrome').onclick = () => (bPanel.hidden || !/chrome\.html/.test(bFrame.getAttribute('src') || '') ? pickChrome() : closeBrowser());
  const closeBrowser = () => { bPanel.hidden = true; bFrame.removeAttribute('src'); };
  document.getElementById('btn-browser').onclick = () => (bPanel.hidden || !/browser\.html/.test(bFrame.getAttribute('src') || '') ? openBrowser() : closeBrowser());
  document.getElementById('browser-close').onclick = closeBrowser;
  document.getElementById('btn-hub').onclick = openHubDialog;
  document.getElementById('hub-form').addEventListener('submit', saveHub);
  document.getElementById('hub-disconnect').onclick = disconnectHub;
  document.getElementById('btn-machines').onclick = openMachines;
  document.getElementById('pair-form').addEventListener('submit', pairNew);
  // "Copy for the Mac": address and code together; the Mac's Hub dialog splits them when pasted into either field
  document.getElementById('pair-copy').onclick = () => navigator.clipboard?.writeText(`${document.getElementById('pair-url').textContent} ${document.getElementById('pair-code').textContent}`)
    .then(() => toast('Copied. On the Mac: Hub → paste it into “Hub address”.'));
  for (const n of ['url', 'token']) document.querySelector(`#hub-form [name=${n}]`).addEventListener('input', (e) => {
    const m = /^\s*(https?:\/\/\S+)\s+(cgm_[\w-]+)\s*$/.exec(e.target.value);
    if (!m) return;
    const f = document.getElementById('hub-form');
    f.querySelector('[name=url]').value = m[1]; f.querySelector('[name=token]').value = m[2];
    toast('Address and pairing code filled in.');
  });
  document.querySelectorAll('dialog [data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
  if (TOKEN) setTimeout(() => api('hub-config', {}).then((st) => paintHubState(st)), 0); // after everything below is set up
  document.getElementById('btn-hidden').onclick = openHiddenMenu;
  document.getElementById('btn-show-all').onclick = showAll;
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeHiddenMenu(); });
  document.getElementById('btn-settings').onclick = () => openSettings();
  document.getElementById('btn-awake').onclick = () => setAwake(!awakeOn);

  // ---------------- new session dialog ----------------
  const dlg = document.getElementById('new-dialog');
  const form = document.getElementById('new-form');
  const dirList = document.getElementById('dir-list');
  const convWarn = document.getElementById('conv-warn');
  let dirTimer, convTimer, convData = [];
  const api = (p, params) => fetch(`/api/${p}?${TOKEN ? `token=${encodeURIComponent(TOKEN)}&` : ''}${new URLSearchParams(params)}`).then((r) => (r.ok ? r.json() : {}));

  function openNew() {
    form.reset();
    const msel = form.machine;
    msel.innerHTML = machines.filter(([k]) => !order.some((id) => frames.get(id)?.meta.machineKey === k && frames.get(id)?.meta.offline))
      .map(([k, n]) => `<option value="${esc(k)}">${esc(n || (isHub ? 'This machine' : 'This Mac'))}</option>`).join('');
    if (isHub && !machines.some(([k]) => k === 'local')) msel.insertAdjacentHTML('afterbegin', `<option value="local">${esc(hubName || 'Server')}</option>`);
    if (!isHub && msel.options.length > 1 && !machines.some(([k]) => k === 'local')) msel.insertAdjacentHTML('afterbegin', '<option value="local">This Mac</option>'); // 🪟 other machines are listed: this one too
    const lastM = localStorage.getItem('cg-last-machine');
    if (lastM && [...msel.options].some((o) => o.value === lastM)) msel.value = lastM;
    document.getElementById('machine-row').hidden = msel.options.length < 2;
    paintAgent(localStorage.getItem('cg-last-agent') || 'claude');
    paintBox();
    form.tag.value = localStorage.getItem('cg-last-tag') || '';
    convWarn.hidden = true;
    form.conv.innerHTML = '<option value="">Start a new conversation</option>';
    const recent = [...new Set([...frames.values()].filter((f) => (f.meta.machineKey || 'local') === (form.machine.value || 'local')).map((f) => f.meta.cwd))];
    dirList.innerHTML = recent.map((d) => `<option value="${esc(d)}">`).join('');
    dlg.showModal();
    showStart();
    if (!isTouch) form.cwd.focus(); // on the iPad/phone don't pop up the keyboard: pick a folder instead
  }
  // ---------- folder browser ----------
  // Start: Recent (open sessions) + folders where Claude was used before, on the chosen machine.
  // Tap a folder: it becomes the project folder and its subfolders are listed; ⬆ goes up.
  const dirItems = document.getElementById('dir-items'), dirWhere = document.getElementById('dir-where');
  const machineOf = () => form.machine.value || 'local';
  const base = (p) => p.replace(/\/+$/, '').split('/').pop() || '/';
  let browseSeq = 0;
  const ltr = (t) => `\u200E${t}\u200E`; // paths are cut from the left (rtl trick); keep the slashes where they belong
  function dirButtons(list, label) {
    return list.map((d) => `<button type="button" data-dir="${esc(d)}">${ic('folder')} ${esc(label ? label(d) : base(d))}<span class="p">${esc(ltr(shortPath(d)))}</span></button>`).join('');
  }
  async function showStart() {
    const seq = ++browseSeq;
    dirWhere.textContent = 'Recent and Claude projects';
    const recent = [...new Set([...frames.values()].filter((f) => (f.meta.machineKey || 'local') === machineOf()).map((f) => f.meta.cwd))];
    dirItems.innerHTML = '<div class="empty">Loading…</div>';
    const { projects = [], home = '' } = await api('projects', { machine: machineOf() });
    if (seq !== browseSeq) return;
    const proj = projects.map((x) => x.cwd).filter((d) => !recent.includes(d));
    dirItems.innerHTML =
      (recent.length ? `<div class="sec">Open now</div>${dirButtons(recent)}` : '') +
      (proj.length ? `<div class="sec">Projects with Claude conversations</div>${dirButtons(proj)}` : '') +
      `<div class="sec">Browse</div><button type="button" data-dir="${esc(home || '~')}">${ic('home')} Home folder<span class="p">${esc(ltr(shortPath(home || '~')))}</span></button>`;
  }
  async function browse(dir) {
    const seq = ++browseSeq;
    form.cwd.value = dir;
    dirWhere.textContent = ltr(shortPath(dir));
    loadConversations();
    const { dirs = [] } = await api('dirs', { path: `${dir.replace(/\/+$/, '')}/`, machine: machineOf() });
    if (seq !== browseSeq) return;
    dirItems.innerHTML = dirs.length ? dirButtons(dirs) : '<div class="empty">No folders inside. Press Start to use this one.</div>';
  }
  dirItems.addEventListener('click', (e) => { const b = e.target.closest('button[data-dir]'); if (b) browse(b.dataset.dir); });
  document.getElementById('dir-up').addEventListener('click', () => {
    const cur = form.cwd.value.trim().replace(/\/+$/, '');
    if (!cur) return showStart();
    const up = cur.includes('/') ? cur.slice(0, cur.lastIndexOf('/')) || '/' : '';
    if (!up || up === '~') return showStart();
    browse(up);
  });
  form.machine.addEventListener('change', () => { form.cwd.value = ''; form.conv.innerHTML = '<option value="">Start a new conversation</option>'; paintAgent(form.agent.value); showStart(); });
  // 📦 Open | Boxed, only for Claude sessions on the hub (its sandbox); Open = like on a Mac, Boxed = only GitHub/Bitbucket/npm/PyPI
  const BOX_HINT = { open: 'Can use SSH, any website and dev servers. You approve new commands.', boxed: 'Only GitHub, Bitbucket, npm and PyPI. For unknown code or web research.' };
  function paintBox() {
    const show = boxable.includes(machineOf()) && form.agent.value !== 'codex' && !form.shell.checked;
    document.getElementById('box-row').hidden = !show;
    document.getElementById('box-hint').textContent = BOX_HINT[form.box.value] || '';
  }
  form.addEventListener('change', (e) => { if (['machine', 'agent', 'shell', 'box'].includes(e.target.name)) paintBox(); });
  // Claude | Codex (2.0.56): only where that machine has Codex installed
  const agentsOf = () => kindsMap[machineOf()] || ['claude'];
  function paintAgent(want) {
    const ks = agentsOf();
    document.getElementById('agent-row').hidden = ks.length < 2;
    form.agent.value = ks.includes(want) ? want : 'claude';
  }
  async function loadConversations() {
    const cwd = form.cwd.value.trim().replace(/\/+$/, '');
    if (!cwd) return;
    const { conversations = [] } = await api('conversations', { path: cwd, machine: form.machine.value || 'local' });
    convData = conversations;
    form.conv.innerHTML = '<option value="">Start a new conversation</option>' + conversations.map((c) =>
      `<option value="${esc(c.id)}">${c.open ? '● ' : ''}${c.kind === 'codex' ? 'Codex · ' : ''}${esc(ago(c.mtime))} — ${esc(c.title)}</option>`).join('');
  }
  form.cwd.addEventListener('input', () => {
    clearTimeout(dirTimer);
    dirTimer = setTimeout(async () => {
      const { dirs = [] } = await api('dirs', { path: form.cwd.value, machine: form.machine.value || 'local' });
      dirList.innerHTML = dirs.map((d) => `<option value="${esc(d)}/">`).join('');
    }, 120);
    clearTimeout(convTimer);
    convTimer = setTimeout(loadConversations, 400);
  });
  form.cwd.addEventListener('change', loadConversations);
  form.conv.addEventListener('change', () => {
    const c = convData.find((x) => x.id === form.conv.value);
    convWarn.hidden = !(c && c.open);
    if (form.conv.value) form.sid.value = '';
    if (c) paintAgent(c.kind === 'codex' ? 'codex' : 'claude'); // a past conversation picks its own agent
  });
  form.sid.addEventListener('input', () => { if (form.sid.value) form.conv.value = ''; convWarn.hidden = true; });
  // ↩ in a field = Start. On its own the browser presses the form's *first* button, which is Cancel.
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.target.tagName !== 'INPUT' || e.target.type === 'checkbox') return;
    e.preventDefault();
    clearTimeout(convTimer);
    form.requestSubmit(form.querySelector('button[value=ok]')); // checks "required" (folder) like a click does
  });
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'ok') return;
    pendingFocusNew = true;
    localStorage.setItem('cg-last-machine', form.machine.value || 'local');
    if (form.tag.value.trim()) localStorage.setItem('cg-last-tag', form.tag.value.trim()); else localStorage.removeItem('cg-last-tag');
    const conv = convData.find((x) => x.id === form.conv.value);
    const agent = conv ? (conv.kind === 'codex' ? 'codex' : 'claude') : form.agent.value || 'claude';
    if (!conv && !document.getElementById('agent-row').hidden) localStorage.setItem('cg-last-agent', agent);
    send({
      t: 'create',
      cwd: form.cwd.value.trim().replace(/\/+$/, '') || '~',
      name: form.name.value.trim(),
      mode: form.shell.checked ? 'shell' : agent,
      tag: form.tag.value.trim(),
      ...(!document.getElementById('box-row').hidden && form.box.value === 'boxed' && agent === 'claude' ? { boxed: true } : {}),
      machine: form.machine.value || 'local',
      resumeId: form.sid.value.trim() || form.conv.value || '',
    });
  });
  document.getElementById('btn-new').onclick = openNew;
  document.getElementById('btn-new-empty').onclick = openNew;


  // ---------------- ⌕ open any session (⌘K / Ctrl+Shift+K, or the search line on top of the list) ----------------
  // Type part of a name, folder, tag or machine: open sessions (waiting ones first), then past Claude conversations
  // in folders whose name matches (they start a new session that resumes it). Hidden sessions are never listed by
  // name (screen sharing): only a count that opens the hidden list.
  const quickDlg = document.getElementById('quick'), quickIn = document.getElementById('quick-in'), quickList = document.getElementById('quick-list');
  let quickItems = [], quickSel = 0, quickProj = null, quickConvs = [], quickSeq = 0, quickTimer;
  const quickRank = (f) => (f.meta.status === 'needs' && isWaiting(f) ? 0 : f.meta.status === 'done' && isWaiting(f) ? 1 : f.meta.status === 'working' ? 2 : 3);
  function quickMachines() {
    const ms = machines.filter(([k]) => !order.some((id) => frames.get(id)?.meta.machineKey === k && frames.get(id)?.meta.offline));
    if (isHub && !ms.some(([k]) => k === 'local')) ms.unshift(['local', hubName || 'Server']);
    return ms.length ? ms : [['local', '']];
  }
  function openQuick() {
    if (quickDlg.open) return quickDlg.close();
    sheetEl.open && sheetEl.close();
    quickIn.value = ''; quickSel = 0; quickConvs = []; quickProj = null;
    renderQuick();
    quickDlg.showModal();
    quickIn.focus();
    const seq = ++quickSeq, out = [], ms = quickMachines();
    Promise.all(ms.map(([k, n]) => api('projects', { machine: k }).catch(() => ({})).then(({ projects = [] }) => {
      for (const p of projects) out.push({ machine: k, mname: ms.length > 1 ? n : '', cwd: p.cwd, mtime: p.mtime });
    }))).then(() => { if (seq === quickSeq) { quickProj = out.sort((a, b) => b.mtime - a.mtime); findQuickConvs(); } });
  }
  const quickQ = () => quickIn.value.trim().toLowerCase();
  const quickHit = (q, ...xs) => !q || xs.some((x) => (x || '').toLowerCase().includes(q));
  // past conversations (2+ letters): in folders whose name matches (newest 3 folders), and — 2.0.47 — any conversation
  // whose first message or summary contains what you typed, on every machine (`search` on that machine; an older
  // Mac answers nothing and only the folder match works there). Open ones are left out: they're sessions already.
  function findQuickConvs() {
    clearTimeout(quickTimer);
    const q = quickQ(), seq = quickSeq;
    if (q.length < 2 || !quickProj) { quickConvs = []; return renderQuick(); }
    quickTimer = setTimeout(async () => {
      const ms = quickMachines();
      const ps = quickProj.filter((p) => base(p.cwd).toLowerCase().includes(q)).slice(0, 3);
      const [byFolder, byText] = await Promise.all([
        Promise.all(ps.map((p) => api('conversations', { path: p.cwd, machine: p.machine }).catch(() => ({}))
          .then(({ conversations = [] }) => conversations.filter((c) => !c.open).slice(0, 3).map((c) => ({ ...c, cwd: p.cwd, machine: p.machine, mname: p.mname }))))),
        Promise.all(ms.map(([k, n]) => api('search', { path: q, machine: k }).catch(() => ({}))
          .then(({ conversations = [] }) => conversations.filter((c) => !c.open).map((c) => ({ ...c, machine: k, mname: ms.length > 1 ? n : '', said: true }))))),
      ]);
      if (seq !== quickSeq || q !== quickQ()) return;
      const seen = new Set();
      quickConvs = [...byText.flat(), ...byFolder.flat()].filter((c) => !seen.has(c.machine + c.id) && seen.add(c.machine + c.id))
        .sort((a, b) => b.mtime - a.mtime).slice(0, 8);
      renderQuick();
    }, 250);
  }
  function renderQuick() {
    const q = quickQ();
    const sess = shownIds().map((id) => frames.get(id))
      .filter((f) => quickHit(q, f.meta.name, f.meta.cwd && base(f.meta.cwd), f.meta.tag, f.meta.machine))
      .sort((a, b) => quickRank(a) - quickRank(b));
    const hiddenN = order.length - shownIds().length;
    // ✎ saved prompts that match what you typed: ↩ types one into the session on screen
    const pr = q ? sortedPrompts().filter((p) => quickHit(q, p.title, p.text)).slice(0, 5) : [];
    quickItems = [...sess.map((f) => ({ k: 's', f })), ...(hiddenN ? [{ k: 'h', n: hiddenN }] : []), ...pr.map((p) => ({ k: 'p', p })), ...quickConvs.map((c) => ({ k: 'c', c }))];
    quickSel = Math.min(quickSel, Math.max(0, quickItems.length - 1));
    quickList.innerHTML = '';
    let sec = '';
    quickItems.forEach((it, i) => {
      const s = it.k === 'c' ? 'Past conversations' : it.k === 'p' ? 'Saved prompts' : 'Sessions';
      if (s !== sec) { sec = s; const h = document.createElement('div'); h.className = 'qsec'; h.textContent = s; quickList.appendChild(h); }
      const r = document.createElement('div');
      r.className = `qrow${i === quickSel ? ' sel' : ''}`;
      r.innerHTML = '<span class="dot"></span><b></b><span class="m"></span><span class="r"></span>';
      if (it.k === 's') {
        const f = it.f;
        r.classList.add(`s-${shownStatus(f)}`);
        r.querySelector('b').textContent = f.meta.name;
        r.querySelector('.m').innerHTML = icx([(snoozed(f) ? '💤 ' : '') + msgOf(f.meta), f.meta.tag, f.meta.machine, shortPath(f.meta.cwd)].filter(Boolean).join(' · '));
        r.querySelector('.r').textContent = f.id === currentId ? 'on screen' : '↵ open';
      } else if (it.k === 'p') {
        r.classList.add('s-prompt');
        r.querySelector('b').textContent = promptName(it.p);
        r.querySelector('.m').textContent = it.p.title ? oneLine(it.p.text).slice(0, 80) : '';
        r.querySelector('.r').textContent = '↵ type it in';
      } else if (it.k === 'h') {
        r.classList.add('s-hidden');
        r.querySelector('b').innerHTML = icx(`🙈 ${it.n} hidden session${it.n === 1 ? '' : 's'}`);
        r.querySelector('.r').textContent = 'show the list';
      } else {
        const c = it.c;
        r.classList.add('s-past');
        r.querySelector('b').textContent = base(c.cwd);
        r.querySelector('.m').textContent = [c.kind === 'codex' ? 'Codex' : '', `“${c.title}”`, ago(c.mtime), c.mname].filter(Boolean).join(' · ');
        r.querySelector('.r').textContent = 'resume';
      }
      r.onmousemove = () => { if (quickSel !== i) { quickSel = i; paintQuickSel(); } };
      r.onclick = () => { quickSel = i; runQuick(); };
      quickList.appendChild(r);
    });
    if (!quickItems.length) quickList.innerHTML = `<p class="qempty">${q ? 'Nothing matches' : 'No sessions yet'}</p>`;
  }
  function paintQuickSel() {
    quickList.querySelectorAll('.qrow').forEach((r, i) => r.classList.toggle('sel', i === quickSel));
    quickList.querySelectorAll('.qrow')[quickSel]?.scrollIntoView({ block: 'nearest' });
  }
  function runQuick() {
    const it = quickItems[quickSel];
    if (!it) return;
    quickDlg.close();
    if (it.k === 's') openSession(it.f.id);
    else if (it.k === 'h') openHiddenSheet();
    else if (it.k === 'p') { promptCtx = currentSessionId(); usePrompt(it.p, false); }
    else {
      pendingFocusNew = true;
      send({ t: 'create', cwd: it.c.cwd, name: '', mode: it.c.kind === 'codex' ? 'codex' : 'claude', tag: '', machine: it.c.machine, resumeId: it.c.id });
    }
  }
  quickIn.addEventListener('input', () => { quickSel = 0; renderQuick(); findQuickConvs(); });
  quickIn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (quickItems.length) { quickSel = (quickSel + (e.key === 'ArrowDown' ? 1 : -1) + quickItems.length) % quickItems.length; paintQuickSel(); }
    } else if (e.key === 'Enter') { e.preventDefault(); runQuick(); }
    else if (e.key === 'Escape') { e.preventDefault(); quickDlg.close(); } // one Esc always closes it
  });
  quickDlg.addEventListener('click', (e) => { if (e.target === quickDlg) quickDlg.close(); }); // click outside
  quickDlg.addEventListener('close', () => { quickSeq++; clearTimeout(quickTimer); });
  document.getElementById('home-search').onclick = openQuick;
  document.getElementById('home-search-key').textContent = native ? '⌘K' : 'Ctrl⇧K';

  // ---------------- phone & iPad app shell ----------------
  // Phone: two screens like a native app. Home = the list of sessions (#home); tap one → its
  // terminal full screen with a title bar (‹ Sessions · name/status · ⋯). The home screen is an
  // overlay, so the terminals underneath keep their size (never display:none a terminal).
  // iPad (Focus): the same list as a sidebar next to the terminal (docked when the screen is wide,
  // otherwise it slides over with ☰). Actions open as sheets instead of tiny buttons.
  let atHome = isPhone();
  const homeList = document.getElementById('home-list');
  const sheetEl = document.getElementById('sheet');
  const scrim = document.getElementById('scrim');
  const sideWide = () => window.innerWidth >= 1000;
  function applyShell() {
    if (isPhone()) return;
    if (!isTouch) { // Mac app / browser: docked list (never over the terminals); Grid has its own on/off
      document.body.classList.toggle('side', window.innerWidth >= 700 && (view === 'focus' ? sidePref : sideGridPref));
      return;
    }
    const canSide = view === 'focus', dock = canSide && sideWide() && touchDock;
    document.body.classList.toggle('side', dock);
    if (!canSide || dock) setOverlay(false);
  }
  function setOverlay(on) {
    document.body.classList.toggle('side-over', on);
    scrim.hidden = !on;
    if (on) renderHome();
  }
  function toggleSide() {
    if (isPhone()) return;
    if (!isTouch) {
      if (view === 'focus') { sidePref = !sidePref; localStorage.setItem('cg-side', sidePref ? 'on' : 'off'); }
      else { sideGridPref = !sideGridPref; localStorage.setItem('cg-side-grid', sideGridPref ? 'on' : 'off'); }
      return layout();
    }
    if (document.body.classList.contains('side')) { touchDock = false; localStorage.setItem('cg-side-dock', 'off'); layout(); } // ☰ on a docked list: put it away
    else setOverlay(!document.body.classList.contains('side-over'));
  }
  document.getElementById('btn-side').onclick = toggleSide;
  // Mac/browser: a window made narrow drops the list (and gets it back when wide again)
  window.addEventListener('resize', () => {
    if (isTouch) return;
    const was = document.body.classList.contains('side');
    applyShell();
    if (was !== document.body.classList.contains('side')) layout();
  });
  scrim.onclick = () => setOverlay(false);

  function goHome() {
    if (!isPhone()) return;
    if (turbo) setView('focus'); // ‹ Sessions = out of Turbo
    atHome = true;
    document.body.classList.add('at-home');
    document.activeElement?.blur(); // the keyboard goes away with the terminal
    renderHome();
  }
  function openSession(id) {
    if (!frames.has(id)) return;
    if (!isVisible(id)) showSession(id);
    setOverlay(false);
    if (isPhone()) { atHome = false; document.body.classList.remove('at-home'); }
    focusFrame(id);
    renderShell();
    requestAnimationFrame(() => { const f = frames.get(id); if (f) refit(f); });
  }

  function renderShell() { renderHome(); if (apDlg.open) renderAll(); if (isTouch) { renderNav(); scheduleChoices(); } }
  function renderNav() {
    if (heldBack(renderNav)) return; // 👆 not under a finger
    if (!isPhone()) return;
    const f = frames.get(currentId);
    const st = f ? shownStatus(f) : '';
    document.getElementById('navbar').className = (st ? `s-${st}` : '') + (turbo ? ' turbo' : '');
    document.getElementById('nav-name').innerHTML = icx(turbo && turboClear ? '⚡ All clear' : f ? `${turbo ? '⚡ ' : ''}${f.meta.name}` : '');
    const vis = turbo ? turboStrip() : shownIds();
    const pos = f && vis.length > 1 && vis.includes(f.id) ? `  ·  ${vis.indexOf(f.id) + 1}/${vis.length}` : '';
    document.getElementById('nav-status').innerHTML = icx(f ? (snoozed(f) ? `💤 until ${clock(f.meta.snoozeUntil)} · ` : '') + msgOf(f.meta) + pos : '');
    document.getElementById('nav-done').hidden = st !== 'done';
    document.getElementById('nav-snooze').hidden = !f || !(isWaiting(f) || snoozed(f));
    document.getElementById('nav-snooze').classList.toggle('on', !!f && snoozed(f));
    const others = vis.map((id) => frames.get(id)).filter((x) => x.id !== currentId && isWaiting(x));
    const badge = document.querySelector('#nav-back .badge');
    badge.hidden = !others.length;
    badge.textContent = others.length;
    badge.classList.toggle('urgent', others.some((x) => x.meta.status === 'needs'));
  }

  function card(f) {
    const c = document.createElement('div');
    const cur = view === 'grid' ? (focusedId || currentId) : currentId;
    c.className = `card s-${shownStatus(f)}${f.id === cur && !atHome ? ' current' : ''}${f.meta.offline ? ' offline' : ''}`;
    c.dataset.id = f.id;
    const tg = f.meta.tag || '';
    c.innerHTML = `<span class="dot"></span><div class="cbody"><div class="crow"><b class="cname"></b>${f.meta.mode === 'codex' ? '<span class="kind">Codex</span>' : ''}${f.meta.boxed ? '<span class="kind">Boxed</span>' : ''}<span class="cage"></span></div>
      <div class="cmsg"></div><div class="cmeta"></div></div>` +
      (f.meta.status === 'done' && !snoozed(f) ? '<button class="cack" aria-label="Mark as done" title="Mark as done">✓</button>' : '') +
      '<button class="cmore" aria-label="Actions" title="Actions">⋯</button>';
    c.querySelector('.cname').textContent = f.meta.name;
    c.querySelector('.cage').textContent = isWaiting(f) || f.meta.status === 'working' ? age(f.meta.since) : '';
    c.querySelector('.cmsg').innerHTML = icx((snoozed(f) ? `💤 until ${clock(f.meta.snoozeUntil)} · ` : '') + msgOf(f.meta));
    const meta = c.querySelector('.cmeta');
    if (tg) { const t = document.createElement('span'); t.className = 'ctag'; t.textContent = tg; t.style.setProperty('--tagc', tagColor(tg)); meta.appendChild(t); }
    const nTodo = sessionTodos(f.id).length;
    meta.insertAdjacentHTML('beforeend', icx([nTodo ? `☑ ${nTodo}` : '', f.meta.machine ? `💻 ${f.meta.machine}` : '', shortPath(f.meta.cwd)].filter(Boolean).join(' · ')));
    c.onclick = (e) => {
      if (e.target.closest('.cack')) return markDone(f.id);
      if (e.target.closest('.cmore')) return sessionActions(f.id);
      openSession(f.id);
    };
    return c;
  }
  // The list: what needs you, your turn, what's working, snoozed, the rest. ⚡ Turbo: its queue first.
  function renderHome() {
    if (heldBack(renderHome)) return; // 👆 not under a finger
    const side = document.body.classList.contains('side') || document.body.classList.contains('side-over');
    if (!isPhone() && !side) return;
    const homeList = document.getElementById('home-list');
    const vis = shownIds().map((id) => frames.get(id));
    const needs = vis.filter((f) => f.meta.status === 'needs' && isWaiting(f)), done = vis.filter((f) => f.meta.status === 'done' && isWaiting(f));
    const asleep = vis.filter(snoozed);
    const working = vis.filter((f) => f.meta.status === 'working' && !snoozed(f));
    const sum = document.getElementById('home-sum');
    sum.innerHTML = '';
    const part = (n, cls, txt) => { if (!n) return; const s = document.createElement('span'); s.className = cls; s.textContent = txt; sum.appendChild(s); };
    part(needs.length, 'needs', `${needs.length} need${needs.length === 1 ? 's' : ''} you`);
    part(done.length, 'done', `${done.length} your turn`);
    part(working.length, 'working', `${working.length} working`);
    if (!needs.length && !done.length && !working.length) part(1, 'calm', vis.length ? 'All quiet — nothing needs you' : '');
    homeList.innerHTML = '';
    const group = (title, list, cls) => {
      if (!list.length) return;
      let h = null;
      if (title) { h = document.createElement('div'); h.className = `hsec ${cls || ''}`; h.innerHTML = icx(title); homeList.appendChild(h); }
      homeList.appendChild(groupOf(list));
      return h;
    };
    const groupOf = (list) => { const g = document.createElement('div'); g.className = 'hgroup'; list.forEach((f) => g.appendChild(card(f))); return g; };
    const count = (h, n) => { const c = document.createElement('span'); c.className = 'n'; c.textContent = n; h.appendChild(c); };
    if (turbo && !isPhone()) { // ⚡ Turbo: the queue first, then the rest to look at without leaving Turbo
      const q = turboStrip().map((id) => frames.get(id)).filter(isWaiting);
      const h = document.createElement('div'); h.className = 'hsec turbo';
      h.innerHTML = icx('⚡ Up next'); if (q.length) count(h, q.length);
      const auto = document.createElement('button'); auto.type = 'button'; auto.className = 'hs-auto';
      auto.innerHTML = icx(turboAuto ? '⏩ Auto' : '✋ Manual');
      auto.title = turboAuto ? 'Auto: after you answer, the next one comes by itself (click for manual)' : 'Manual: you move on yourself — click for auto';
      auto.onclick = toggleTurboAuto;
      h.appendChild(auto);
      homeList.appendChild(h);
      if (q.length) homeList.appendChild(groupOf(q));
      else homeList.insertAdjacentHTML('beforeend', `<p class="home-calm">${ic('bolt')} All clear — nothing needs you</p>`);
      const wk = group('Working', working, 'working'); if (wk) count(wk, working.length);
      group('💤 Snoozed', asleep);
      group('Quiet', vis.filter((f) => !isWaiting(f) && !snoozed(f) && f.meta.status !== 'working'));
    } else {
      const rest = vis.filter((f) => !isWaiting(f) && !snoozed(f) && f.meta.status !== 'working');
      const many = needs.length || done.length || working.length || asleep.length;
      group('Needs you', needs);
      group('Your turn', done);
      const wk = group('Working', working, 'working'); if (wk) count(wk, working.length);
      group('💤 Snoozed', asleep);
      group(many ? 'Quiet' : '', rest);
    }
    const hiddenN = order.length - vis.length;
    if (hiddenN) {
      const h = document.createElement('button'); h.className = 'hidden-row';
      h.innerHTML = icx(`🙈 ${hiddenN} hidden session${hiddenN === 1 ? '' : 's'}`);
      h.onclick = openHiddenSheet; homeList.appendChild(h);
    }
    if (!order.length) {
      homeList.insertAdjacentHTML('beforeend', '<div class="home-empty"><div class="big">▦</div><p>No sessions yet</p><p class="sub">Start Claude in a project folder on any of your computers.</p><button class="primary">＋ New session</button></div>');
      homeList.querySelector('.home-empty button').onclick = openNew;
    }
  }

  // ---- sheets: a list of actions sliding up from the bottom (phone), a small panel on the iPad ----
  function sheet(title, items, sub) {
    sheetEl.innerHTML = '';
    if (title) { const h = document.createElement('div'); h.className = 'sheet-title'; h.innerHTML = '<b></b><span></span>'; h.querySelector('b').innerHTML = icx(title); h.querySelector('span').innerHTML = icx(sub || ''); sheetEl.appendChild(h); }
    const g = document.createElement('div'); g.className = 'sheet-group';
    for (const it of items) {
      if (!it) continue;
      if (it.node) { g.appendChild(it.node); continue; }
      const b = document.createElement('button'); b.type = 'button';
      b.className = `sheet-item${it.danger ? ' danger' : ''}`;
      b.innerHTML = '<span class="si-ic"></span><span class="si-l"></span><span class="si-r"></span>';
      if (EMOJI_IC[it.icon]) b.querySelector('.si-ic').innerHTML = ic(EMOJI_IC[it.icon]); else b.querySelector('.si-ic').textContent = it.icon || '';
      b.querySelector('.si-l').textContent = it.label;
      b.querySelector('.si-r').textContent = it.right || '';
      b.onclick = () => { if (!it.keep) sheetEl.close(); it.run(); }; // runs inside the tap (needed for prompts on iOS)
      g.appendChild(b);
    }
    sheetEl.appendChild(g);
    const x = document.createElement('button'); x.type = 'button'; x.className = 'sheet-cancel'; x.textContent = 'Cancel';
    x.onclick = () => sheetEl.close(); sheetEl.appendChild(x);
    sheetEl.dataset.opened = Date.now();
    sheetEl.showModal();
  }
  // tap outside closes it (not the tap that comes with lifting the finger after a long-press that opened it)
  sheetEl.addEventListener('click', (e) => { if (e.target === sheetEl && Date.now() - (+sheetEl.dataset.opened || 0) > 700) sheetEl.close(); });
  // a one-field form in a sheet (rename, tag); no prompt(): it doesn't work in the Mac app
  function sheetInput(title, value, opts = {}) {
    return new Promise((done) => {
      sheetEl.innerHTML = `<form class="sheet-form"><div class="sheet-title"><b></b></div>
        <input name="v" autocomplete="off" spellcheck="false"><p class="note"></p>
        <menu><button type="button" value="cancel">Cancel</button><button type="submit" class="primary">Save</button></menu></form>`;
      const fm = sheetEl.querySelector('form'), inp = fm.v;
      if (opts.type) inp.type = opts.type;
      if (opts.ok) fm.querySelector('[type=submit]').textContent = opts.ok;
      fm.querySelector('b').textContent = title;
      fm.querySelector('.note').textContent = opts.note || '';
      inp.value = value || ''; inp.placeholder = opts.placeholder || '';
      if (opts.list) inp.setAttribute('list', opts.list);
      let result = null;
      fm.onsubmit = (e) => { e.preventDefault(); result = inp.value; sheetEl.close(); };
      fm.querySelector('[value=cancel]').onclick = () => sheetEl.close();
      // the previous sheet's "close" event arrives after this one opened: ignore it while still open
      const onClose = () => { if (sheetEl.open) return; sheetEl.removeEventListener('close', onClose); done(result); };
      sheetEl.addEventListener('close', onClose);
      sheetEl.showModal();
      inp.focus(); inp.select();
    });
  }
  async function renameSheet(f) {
    const v = await sheetInput('Rename session', f.meta.name);
    if (v && v.trim() && v.trim() !== f.meta.name) send({ t: 'rename', id: f.id, name: v.trim() });
  }
  async function tagSheet(f) {
    const v = await sheetInput('Tag', f.meta.tag || '', { list: 'tag-list', placeholder: 'e.g. work, personal', note: 'Leave empty to remove the tag.' });
    if (v === null) return;
    const t = v.replace(/\s+/g, ' ').trim();
    if (t !== (f.meta.tag || '')) { send({ t: 'setTag', id: f.id, tag: t }); f.meta.tag = t; if (t) localStorage.setItem('cg-last-tag', t); paintTag(f); renderShell(); }
  }
  function sessionActions(id) {
    const f = frames.get(id);
    if (!f) return;
    sheet(f.meta.name, [
      f.meta.status === 'done' && !snoozed(f) && { icon: '✓', label: 'Mark as done', run: () => markDone(id) },
      { icon: '💤', label: snoozed(f) ? 'Snoozed' : 'Snooze — remind me later', right: snoozed(f) ? `until ${clock(f.meta.snoozeUntil)}` : '', run: () => snoozeSheet(id) },
      { icon: '💬', label: 'Saved prompts', right: promptList.length ? String(promptList.length) : '', run: () => showPrompts(id) },
      { icon: '☑', label: 'Todos for this session', right: sessionTodos(id).length ? String(sessionTodos(id).length) : '', run: () => showTodos(id) },
      (() => { // 🌐 the Chrome Claude uses on this session's Mac
        const key = isHub ? f.meta.machineKey : f.meta.remote ? '' : 'local', m = key && chromeMachines().find((x) => x.key === key);
        return m && { icon: '🌐', label: `Claude's Chrome on ${m.name}`, run: () => openChrome(m.key, m.name) };
      })(),
      (f.meta.mode === 'claude' || f.meta.mode === 'codex') && { icon: '🔊', label: 'Read aloud', run: () => readAloud(id) },
      filesOn(f) && { icon: '📁', label: 'Server files', run: () => openFiles(f.meta.cwd) },
      { icon: '⌕', label: 'Find in this session', run: () => { if (isPhone()) openSession(id); setTimeout(() => openFind(id), 350); } },
      { icon: '✎', label: 'Rename', run: () => renameSheet(f) },
      { icon: '🏷', label: 'Tag', right: f.meta.tag || '', run: () => tagSheet(f) },
      { icon: '🙈', label: 'Hide (for screen sharing)', run: () => hideSession(id) },
      { icon: '↻', label: 'Restart', run: () => { if (ask(`Restart "${f.meta.name}"? The Claude conversation will be resumed.`)) send({ t: 'restart', id }); } },
      { icon: '✕', label: 'Close session', danger: true, run: () => { if (ask(`Close "${f.meta.name}"? This ends the terminal.`)) send({ t: 'close', id }); } },
    ], [f.meta.machine ? `💻 ${f.meta.machine}` : '', shortPath(f.meta.cwd)].filter(Boolean).join(' · '));
  }
  // 💤 Snooze: "remind me in 5 min … tomorrow". The device works out the time (its own clock and time zone)
  // and sends how long from now; the machine that runs the session keeps it and reminds.
  function snoozeSheet(id) {
    const f = frames.get(id);
    if (!f) return;
    if (!('snoozeUntil' in f.meta)) return toast(`Snooze needs the newest Claude Grid on ${f.meta.machine || 'that computer'}: quit it there and run ./install-app.sh`, true);
    const go = (until) => { send({ t: 'snooze', id, ms: Math.max(1000, until - Date.now()) }); toast(`Snoozed · reminder ${clock(until)}`); };
    const at = (days, hour) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
    const inMin = (label, min) => ({ icon: '⏱', label, right: clock(Date.now() + min * 60e3), run: () => go(Date.now() + min * 60e3) });
    const toMonday = (8 - new Date().getDay()) % 7 || 7;
    const pick = async () => {
      const d = new Date(Date.now() + 3600e3 - new Date().getTimezoneOffset() * 60e3); // local time for the picker
      const v = await sheetInput('Remind me at', d.toISOString().slice(0, 16), { type: 'datetime-local', ok: 'Snooze' });
      if (!v) return;
      const t = new Date(v).getTime();
      if (!(t > Date.now())) return toast('Pick a time in the future', true);
      go(t);
    };
    sheet(snoozed(f) ? 'Snoozed' : 'Snooze — remind me…', [
      snoozed(f) && { icon: '⏰', label: 'Wake up now', right: `until ${clock(f.meta.snoozeUntil)}`, run: () => send({ t: 'snooze', id, ms: 0 }) },
      inMin('In 5 minutes', 5), inMin('In 10 minutes', 10), inMin('In 30 minutes', 30), inMin('In 1 hour', 60), inMin('In 4 hours', 240),
      new Date().getHours() < 17 && { icon: '🌆', label: 'This evening', right: clock(at(0, 18)), run: () => go(at(0, 18)) },
      { icon: '🌅', label: 'Tomorrow morning', right: clock(at(1, 9)), run: () => go(at(1, 9)) },
      toMonday > 1 && { icon: '📅', label: 'Monday morning', right: clock(at(toMonday, 9)), run: () => go(at(toMonday, 9)) },
      { icon: '🗓', label: 'Pick a time…', run: pick },
    ], `${isVisible(id) ? f.meta.name + ' · ' : ''}quiet until then, then a reminder`);
  }
  function snoozedSheet() {
    const list = order.map((id) => frames.get(id)).filter((f) => f && snoozed(f) && isVisible(f.id));
    if (!list.length) return;
    sheet('💤 Snoozed', [
      ...list.map((f) => ({ icon: '💤', label: f.meta.name, right: `until ${clock(f.meta.snoozeUntil)}`, run: () => snoozeSheet(f.id) })),
      list.length > 1 && { icon: '⏰', label: 'Wake all now', run: () => list.forEach((f) => send({ t: 'snooze', id: f.id, ms: 0 })) },
    ], 'Tap one to wake it or change its time');
  }
  // 📄 Text & links: the terminal's text where the iPhone/iPad's own selection and Copy work, and its links
  // as buttons. (Taps in Claude Code go to Claude Code as mouse clicks, so text can't be selected there.)
  function textSheet(f) {
    if (!f) return;
    const b = f.term.buffer.active, lines = [];
    for (let i = Math.max(0, b.length - 400); i < b.length; i++) {
      const ln = b.getLine(i); if (!ln) continue;
      const t = ln.translateToString(true);
      if (ln.isWrapped && lines.length) lines[lines.length - 1] += t; else lines.push(t);
    }
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const text = lines.join('\n').replace(/[ \t]+$/gm, '');
    const found = [...f.links].reverse();
    for (const m of text.matchAll(/https?:\/\/[^\s"'<>`)\]]+/g)) found.push(m[0].replace(/[.,;:!?]+$/, ''));
    const urls = [...new Set(found)].slice(0, 12);
    const pre = document.createElement('pre'); pre.className = 'sheet-pre'; pre.textContent = text || '(empty)';
    const copy = document.createElement('div'); copy.className = 'sheet-row';
    copy.innerHTML = `<span class="note">${isTouch ? 'Touch and hold the text to select and copy part of it.' : 'Select part of the text and press ⌘C (Ctrl+C), or copy all of it.'}</span><button type="button" class="primary">Copy all</button>`;
    copy.querySelector('button').onclick = async () => {
      try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Could not copy: select the text and use Copy', true); }
    };
    sheet('Text & links', [
      ...urls.map((u) => ({ icon: '🔗', label: u.replace(/^https?:\/\//, ''), run: () => openLink(u, f.id) })),
      { node: copy }, { node: pre },
    ], `${f.meta.name}: ${urls.length ? urls.length + ' link' + (urls.length === 1 ? '' : 's') + ' · ' : ''}${lines.length} lines`);
    sheetEl.classList.add('wide');
    sheetEl.addEventListener('close', () => sheetEl.classList.remove('wide'), { once: true });
    requestAnimationFrame(() => { pre.scrollTop = pre.scrollHeight; });
  }

  function openHiddenSheet() {
    const hidden = order.filter((id) => !isVisible(id));
    if (!hidden.length) return;
    sheet('Hidden sessions', [
      ...hidden.map((id) => { const f = frames.get(id); return { icon: '👁', label: f.meta.name, right: f.meta.tag || '', run: () => openSession(id) }; }),
      { icon: '👁', label: 'Show all', run: showAll },
    ]);
  }
  document.getElementById('nav-back').onclick = goHome;
  document.getElementById('nav-more').onclick = () => sessionActions(currentId);
  document.getElementById('nav-done').onclick = () => markDone(currentId);
  document.getElementById('nav-snooze').onclick = () => snoozeSheet(currentId);
  document.getElementById('home-settings').onclick = () => openSettings();
  document.getElementById('home-todos').onclick = () => showTodos(null);
  document.getElementById('home-all').onclick = () => openAll();
  document.getElementById('btn-todos').onclick = () => showTodos(null);
  document.getElementById('home-new').onclick = () => openNew();
  // tapping outside a dialog closes it on touch screens (there's no Esc key)
  if (isTouch) document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) d.close();
  }));

  // ---------------- ⏻ All sessions ----------------
  // Every session in one list, hidden and ended ones too (hidden ones without their name: screen sharing), with
  // what each uses on this Mac, and the Claude Code processes on this Mac that run outside Claude Grid (Terminal,
  // an editor, left-overs), which can be stopped here. The process part comes from this Mac's own server
  // (procs.js); the hub and the hub link never get it.
  const apList = document.getElementById('ap-list'), apOthers = document.getElementById('ap-others');
  const apCloseBtn = document.getElementById('ap-close');
  const fmtMem = (b) => (!b ? '' : b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : `${Math.max(1, Math.round(b / (1 << 20)))} MB`);
  const fmtFor = (sec) => (!sec ? '' : sec < 3600 ? `${Math.max(1, Math.round(sec / 60))} min` : sec < 172800 ? `${Math.round(sec / 3600)} h` : `${Math.round(sec / 86400)} days`);
  const apQuiet = (f) => ['idle', 'seen', 'shell', 'exited'].includes(f.meta.status) || f.meta.offline;
  // ---------- 📁 Server files (2.0.86): look at the server's files and download them to this device ----------
  // Only a server's sessions (the hub page's own, or the Mac app's h~ ones from its hub); a Mac's files are in Finder.
  function filesOn(f) { return !!f && (isHub ? f.meta.machineKey === 'local' : String(f.id).startsWith('h~') && f.meta.machineKey === 'hub'); }
  const flDlg = document.getElementById('files-dialog'), flList = document.getElementById('fl-list'), flPathEl = document.getElementById('fl-path');
  let flAt = '', flHome = '', flSeq = 0;
  const flQ = () => (isHub ? '' : 'machine=hub');
  const flJoin = (dir, name) => `${dir.replace(/\/+$/, '')}/${name}`;
  const flSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`);
  const flDate = (ms) => { const d = new Date(ms); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };
  function openFiles(dir) {
    if (!flDlg.open) flDlg.showModal();
    loadFiles(dir || '~');
  }
  async function loadFiles(p) {
    const seq = ++flSeq;
    flList.innerHTML = '<div class="fl-empty">Loading…</div>';
    let r = {};
    try { r = await (await fetch(withToken(`/api/files?${new URLSearchParams({ path: p })}${flQ() ? `&${flQ()}` : ''}`))).json(); } catch {}
    if (seq !== flSeq) return;
    if (!r.entries) {
      if (p !== '~' && !flAt) return loadFiles('~'); // the session's folder is gone: start at home
      flList.innerHTML = ''; const e = document.createElement('div'); e.className = 'fl-empty';
      e.textContent = r.error || "Can't reach the server's files right now"; flList.appendChild(e); return;
    }
    flAt = r.path; flHome = r.home;
    flPathEl.textContent = `\u200E${flAt === flHome ? '~' : flAt.startsWith(`${flHome}/`) ? `~${flAt.slice(flHome.length)}` : flAt}\u200E`; // marks keep the path left-to-right (the box is rtl so a long one cuts at its start)
    flPathEl.title = flAt;
    document.getElementById('fl-up').disabled = flAt === flHome;
    flList.innerHTML = '';
    if (!r.entries.length) { const e = document.createElement('div'); e.className = 'fl-empty'; e.textContent = 'This folder is empty'; flList.appendChild(e); }
    for (const en of r.entries) {
      const b = document.createElement('button'); b.type = 'button'; b.className = `flrow${en.dir ? ' dir' : ''}`;
      b.innerHTML = `${ic(en.dir ? 'folder' : 'page')}<span class="fl-n"></span><span class="fl-m"></span>`;
      b.querySelector('.fl-n').textContent = en.name;
      b.querySelector('.fl-m').textContent = en.dir ? flDate(en.mtime) : `${flSize(en.size)} · ${flDate(en.mtime)}`;
      b.title = en.dir ? `Open ${en.name}` : `Download ${en.name}`;
      b.onclick = () => (en.dir ? loadFiles(flJoin(flAt, en.name)) : downloadFile(flJoin(flAt, en.name)));
      flList.appendChild(b);
    }
    if (r.more) { const e = document.createElement('div'); e.className = 'fl-empty'; e.textContent = 'Only the first 3000 items are shown'; flList.appendChild(e); }
  }
  async function downloadFile(p) {
    let j = {};
    try {
      const res = await fetch(withToken(`/api/file-ticket${flQ() ? `?${flQ()}` : ''}`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) });
      j = await res.json();
    } catch {}
    if (!j.ticket) return toast(j.error || 'Could not download that', true);
    const a = document.createElement('a');
    a.href = withToken(`/api/download?t=${j.ticket}${flQ() ? `&${flQ()}` : ''}`);
    a.download = j.name || '';
    document.body.appendChild(a); a.click(); a.remove();
    toast(j.dir ? `Downloading ${j.name} (a folder is packed first, so it may take a moment)` : `Downloading ${j.name}`);
  }
  flDlg.querySelector('[data-close]').onclick = () => flDlg.close();
  document.getElementById('fl-up').onclick = () => { if (flAt && flAt !== flHome) loadFiles(flAt.replace(/\/[^/]+\/?$/, '') || '/'); };
  document.getElementById('fl-zip').onclick = () => { if (flAt) downloadFile(flAt); };
  function openAll() {
    if (!apDlg.open) apDlg.showModal();
    renderAll(); askProcs();
    clearInterval(apTimer); apTimer = setInterval(askProcs, 5000);
  }
  function askProcs() { if (canProcs && ws && ws.readyState === 1) send({ t: 'procs' }); }
  apDlg.addEventListener('close', () => { clearInterval(apTimer); apSel.clear(); });
  apDlg.querySelector('[data-close]').onclick = () => apDlg.close();
  function onProcs(m) { apData = m; if (apDlg.open) renderAll(); }
  function apRow(cls) { const r = document.createElement('div'); r.className = `aprow ${cls || ''}`; return r; }
  function renderAll() {
    if (heldBack(renderAll)) return; // 👆 not under a finger
    if (!apDlg.open) return;
    const ids = order.filter((id) => frames.has(id));
    for (const id of [...apSel]) if (!frames.has(id)) apSel.delete(id);
    apList.innerHTML = '';
    let mem = 0;
    for (const id of ids) {
      const f = frames.get(id), hid = !isVisible(id), per = apData?.per?.[id];
      const r = apRow(`s-${shownStatus(f)}`);
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = apSel.has(id);
      cb.setAttribute('aria-label', hid ? 'Select this hidden session' : `Select ${f.meta.name}`);
      cb.onchange = () => { if (cb.checked) apSel.add(id); else apSel.delete(id); paintApTools(); };
      r.appendChild(cb);
      r.insertAdjacentHTML('beforeend', '<span class="dot"></span><div class="apb"><div class="apn"></div><div class="apm"></div></div><div class="apr"></div>');
      const n = r.querySelector('.apn'), meta = r.querySelector('.apm');
      if (hid) { n.textContent = 'Hidden session'; n.classList.add('hid'); } else n.textContent = f.meta.name;
      const bits = [STATUS_LABEL[f.meta.status] || f.meta.status];
      if (snoozed(f)) bits[0] = 'Snoozed';
      if (per && !per.running) bits.push('terminal ended');
      else if (per && per.running && !per.claude && f.meta.status !== 'exited') bits.push('no Claude running');
      if (f.meta.machine) bits.push(hid ? '' : `on ${f.meta.machine}`);
      if (!hid && f.meta.cwd) bits.push(shortPath(f.meta.cwd));
      meta.textContent = bits.filter(Boolean).join(' · ');
      if (per?.mem) { mem += per.mem; r.querySelector('.apr').textContent = [fmtMem(per.mem), per.cpu >= 5 ? `${per.cpu}% CPU` : '', fmtFor(per.secs)].filter(Boolean).join(' · '); }
      if (!hid) { const o = document.createElement('button'); o.type = 'button'; o.textContent = 'Open'; o.onclick = () => { apDlg.close(); openSession(id); }; r.appendChild(o); }
      const c = document.createElement('button'); c.type = 'button'; c.className = 'stop'; c.textContent = 'Close';
      c.onclick = () => { if (ask(`Close "${hid ? 'this hidden session' : f.meta.name}"? This ends its terminal.`)) send({ t: 'close', id }); };
      r.appendChild(c);
      apList.appendChild(r);
    }
    if (!ids.length) apList.innerHTML = '<div class="ap-empty">No sessions in Claude Grid.</div>';
    apDlg.querySelector('.ap-tools').hidden = !ids.length;
    // other Claude Code on this Mac
    const oth = document.getElementById('ap-oth');
    oth.hidden = !canProcs;
    apOthers.innerHTML = '';
    const others = apData?.others || [];
    if (canProcs && !apData) apOthers.innerHTML = '<div class="ap-empty">Looking…</div>';
    else if (canProcs && !others.length) apOthers.innerHTML = '<div class="ap-empty">None: every Claude Code on this Mac is in the list above.</div>';
    for (const o of others) {
      const r = apRow('s-idle');
      r.insertAdjacentHTML('beforeend', '<span class="dot"></span><div class="apb"><div class="apn"></div><div class="apm"></div></div><div class="apr"></div>');
      r.querySelector('.apn').textContent = o.folder || 'Unknown folder';
      r.querySelector('.apm').textContent = [o.app === 'Claude Grid' ? 'in another copy of Claude Grid' : o.app ? `in ${o.app}` : o.tty ? 'in a terminal' : 'no terminal (background)', o.resume ? 'resumed conversation' : '', `process ${o.pid}`].filter(Boolean).join(' · ');
      r.querySelector('.apr').textContent = [fmtMem(o.mem), o.cpu >= 5 ? `${o.cpu}% CPU` : '', fmtFor(o.secs)].filter(Boolean).join(' · ');
      const b = document.createElement('button'); b.type = 'button'; b.className = 'stop'; b.textContent = 'Stop';
      b.onclick = () => { if (ask(`Stop the Claude Code in ${o.folder || 'this folder'}? Anything it is doing right now stops.`)) { b.disabled = true; b.textContent = 'Stopping…'; send({ t: 'procStop', pids: [o.pid] }); } };
      r.appendChild(b);
      apOthers.appendChild(r);
    }
    if (others.length > 1) {
      const all = document.createElement('button'); all.type = 'button'; all.className = 'stop'; all.textContent = `Stop all ${others.length}`;
      all.style.marginTop = '8px';
      all.onclick = () => { if (ask(`Stop all ${others.length} Claude Code processes outside Claude Grid?`)) { all.disabled = true; all.textContent = 'Stopping…'; send({ t: 'procStop', pids: others.map((o) => o.pid) }); } };
      apOthers.appendChild(all);
    }
    const nh = ids.filter((id) => !isVisible(id)).length;
    const oMem = others.reduce((a, o) => a + o.mem, 0);
    document.querySelector('#all-dialog .ap-sum').textContent = [
      `${ids.length} session${ids.length === 1 ? '' : 's'} in Claude Grid${nh ? ` (${nh} hidden)` : ''}${mem ? `, using ${fmtMem(mem)}` : ''}`,
      canProcs && apData ? `${others.length} other Claude Code${others.length ? `, using ${fmtMem(oMem)}` : ''}` : '',
    ].filter(Boolean).join(' · ');
    paintApTools();
  }
  function paintApTools() {
    apCloseBtn.disabled = !apSel.size;
    apCloseBtn.textContent = apSel.size ? `Close ${apSel.size} selected` : 'Close selected';
  }
  document.getElementById('ap-quiet').onclick = () => { for (const id of order) { const f = frames.get(id); if (f && apQuiet(f)) apSel.add(id); } renderAll(); };
  document.getElementById('ap-none').onclick = () => { apSel.clear(); renderAll(); };
  apCloseBtn.onclick = () => {
    const ids = [...apSel].filter((id) => frames.has(id));
    if (!ids.length || !ask(`Close ${ids.length} session${ids.length === 1 ? '' : 's'}? This ends ${ids.length === 1 ? 'its terminal' : 'their terminals'}.`)) return;
    for (const id of ids) send({ t: 'close', id });
    apSel.clear(); paintApTools();
  };

  // ---------------- ☑ todos ----------------
  // Things not to forget. A todo can be attached to a session: it then shows on that session (☑ in its
  // header) and, when it is your turn there, its first todo is offered as the next prompt (.fprop: a tap
  // types it into the prompt and ticks it off; you press ↩). A todo without a session is just a note.
  // The list lives on the machines (see server.js); this page only shows it and sends changes.
  // Todos of hidden sessions and hidden computers stay out of sight too (screen sharing).
  let todoDoneOpen = false, todoEscAt = 0, lastTodoTags = '';
  // the Todos panel's tag filter: '' = all, else a tagKey (NO_TAG = todos without a tag); kept per device
  let todoFilter = localStorage.getItem('cg-todo-filter') || '';
  const setTodoFilter = (k) => { todoFilter = k; if (k) localStorage.setItem('cg-todo-filter', k); else localStorage.removeItem('cg-todo-filter'); };
  const todoFilterEl = document.getElementById('todo-filter');
  // an older Mac (before 2.0.42) drops a todo's tag: say so instead of losing it quietly
  const oldMacFor = (key) => !!key && key !== 'local' && macVersions[key] === '';
  function warnOldMacTag(key, tag) {
    if (tag && oldMacFor(key)) toast(`That Mac runs an older Claude Grid and will drop the tag. Update it to keep tags on its todos.`, true);
  }
  const keyOfSession = (id) => (id && frames.get(id)?.meta.machineKey) || 'local';
  const todoFrame = (t) => (t.sessionId ? frames.get(t.sessionId) : null);
  // a todo's tag: its own, or (a todo from before tags existed) its session's
  function todoTag(t) { return t.tag || (t.sessionId && frames.get(t.sessionId)?.meta.tag) || ''; } // (no consts: the tag bar calls it early)
  const todoHidden = (t) => hiddenMachines.has(t.machineKey || 'local') || (!!todoFrame(t) && !isVisible(t.sessionId))
    || hiddenTags.has(tagKey(todoTag(t))); // hiding a tag hides its todos too (screen sharing)
  const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
  const sendTodo = (o) => { if (ws && ws.readyState === 1) { send({ t: 'todo', ...o }); return true; } toast('Not connected right now: try again in a moment', true); return false; };

  function onTodos(list) {
    const had = new Set(todos.map((t) => t.id));
    todos = Array.isArray(list) ? list : [];
    // a todo newly attached to a session is offered there, even after "not now" this turn
    for (const t of todos) if (!had.has(t.id) && !t.done) { const f = todoFrame(t); if (f) f.propOff = false; }
    const tagsNow = everyTag().join('\n');
    if (tagsNow !== lastTodoTags) { lastTodoTags = tagsNow; renderTagBar(); } // a new/removed tag used only on todos
    paintTodos();
  }
  function paintTodos() { // everything that shows todos
    const n = todos.filter((t) => !t.done && !todoHidden(t)).length;
    for (const el of document.querySelectorAll('#btn-todos .tcount, #home-todos .tcount')) { el.hidden = !n; el.textContent = n; }
    for (const f of frames.values()) paintFrameTodos(f);
    if (todoDlg.open) renderTodoList();
    renderShell();
  }
  function paintFrameTodos(f) {
    const open = sessionTodos(f.id);
    f.el.classList.toggle('has-todos', open.length > 0);
    f.el.querySelector('.ftodo .n').textContent = open.length || '';
    const p = f.el.querySelector('.fprop');
    // offered only while Claude waits for your next prompt (not during a question or a permission prompt)
    const show = open.length > 0 && !f.propOff && ['done', 'seen', 'idle'].includes(f.meta.status) && !snoozed(f) && !f.meta.offline;
    p.hidden = !show;
    if (!show) return;
    p.querySelector('.fp-t').textContent = oneLine(open[0].text);
    p.querySelector('.fp-use').title = `Type this todo into the prompt and tick it off. You press ↩ to send.\n\n${open[0].text}`;
    const more = p.querySelector('.fp-more');
    more.hidden = open.length < 2;
    more.textContent = `+${open.length - 1}`;
  }
  // "use as the next prompt": typed into that session's prompt like a paste, never sent by itself
  function useTodo(t) {
    const f = todoFrame(t);
    if (!f || f.meta.offline || f.meta.status === 'exited') return toast('That session is not running right now', true);
    // Claude is showing a question or a permission prompt there: typed text could answer it (a digit picks an option)
    if (f.meta.status === 'needs' && !ask(`Claude is asking something in "${isVisible(f.id) ? f.meta.name : 'that session'}" right now. Typing the todo there could answer its question. Type it anyway?`)) return;
    if (!sendTodo({ op: 'set', id: t.id, done: true })) return;
    if (todoDlg.open) todoDlg.close();
    if (currentSessionId() !== f.id || atHome) openSession(f.id);
    pasteText(f, t.text);
    if (!isTouch) f.term.focus();
    toast('In the prompt: press ↩ to send it. The todo is ticked off.');
  }

  function showTodos(id) {
    todoCtx = id && frames.has(id) && isVisible(id) ? id : null;
    todoBox.querySelector('textarea.tedit')?.remove(); // an edit left open last time
    if (todoCtx) setTodoFilter(frames.get(todoCtx).meta.tag ? tagKey(frames.get(todoCtx).meta.tag) : ''); // opened from a session: its tag
    fillTodoSessions(todoCtx || '');
    prefillTodoTag();
    renderTodoList();
    if (!todoDlg.open) todoDlg.showModal();
    if (!isTouch) todoForm.elements.text.focus(); // touch: no surprise keyboard
  }
  const sessionLabel = (f) => `${f.meta.name}${machines.length > 1 && f.meta.machine ? ` · on ${f.meta.machine}` : ''}`;
  function fillTodoSessions(want) {
    const sel = todoForm.elements.sid, was = want === undefined ? sel.value : want;
    sel.innerHTML = '';
    const opt = (v, label) => { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); };
    opt('', 'No session');
    for (const id of shownIds()) opt(id, `→ ${sessionLabel(frames.get(id))}`);
    sel.value = frames.has(was) && isVisible(was) ? was : '';
  }
  // the new todo's tag: the chosen session's tag, or (no session) the tag being filtered on
  function prefillTodoTag() {
    const sid = todoForm.elements.sid.value, f = sid && frames.get(sid);
    const byFilter = todoFilter && todoFilter !== NO_TAG ? everyTag().find((t) => tagKey(t) === todoFilter) || '' : '';
    todoForm.elements.tag.value = f ? f.meta.tag || '' : byFilter;
  }
  todoForm.elements.sid.addEventListener('change', prefillTodoTag);
  const growTodoInput = () => { const ta = todoForm.elements.text; ta.style.height = 'auto'; ta.style.height = `${Math.min(160, ta.scrollHeight + 2)}px`; };
  todoForm.elements.text.addEventListener('input', growTodoInput);
  todoForm.elements.text.addEventListener('keydown', (e) => { // Enter adds (⇧↩ = new line); on touch keyboards Enter is a new line and "Add" adds
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isTouch) { e.preventDefault(); todoForm.requestSubmit(); }
  });
  todoForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const ta = todoForm.elements.text, text = ta.value.trim();
    if (!text) return ta.focus();
    const sid = todoForm.elements.sid.value || null, tag = todoForm.elements.tag.value.replace(/\s+/g, ' ').trim();
    if (!sendTodo({ op: 'add', text, sessionId: sid, tag })) return;
    const sf = sid && frames.get(sid); // on the hub, for a Mac that's asleep: it's kept here until that Mac is back
    if (isHub && sf && sf.meta.status === 'offline' && sf.meta.machine) toast(`Todo saved. It reaches ${sf.meta.machine} when that Mac is back online.`);
    warnOldMacTag(sid ? keyOfSession(sid) : 'local', tag);
    ta.value = ''; growTodoInput();
    if (!isTouch) ta.focus();
  });
  // Esc while editing a todo ends the edit, not the whole panel
  todoDlg.addEventListener('cancel', (e) => { if (Date.now() - todoEscAt < 400 || todoBox.querySelector('textarea.tedit')) e.preventDefault(); });

  function renderTodoList() {
    if (heldBack(renderTodoList)) return; // 👆 not under a finger
    if (todoBox.querySelector('textarea.tedit')) return; // typing in a todo: don't redraw under the cursor
    fillTodoSessions();
    todoBox.innerHTML = '';
    const visible = todos.filter((t) => !todoHidden(t));
    renderTodoFilter(visible.filter((t) => !t.done));
    const shown = todoFilter ? visible.filter((t) => tagKey(todoTag(t)) === todoFilter) : visible;
    const open = shown.filter((t) => !t.done), done = shown.filter((t) => t.done).sort((a, b) => b.doneAt - a.doneAt);
    const hiddenN = todos.filter((t) => !t.done).length - visible.filter((t) => !t.done).length;
    const filteredOut = visible.filter((t) => !t.done).length - open.length;
    const note = (cls, txt) => { const p = document.createElement('p'); p.className = cls; p.innerHTML = icx(txt); todoBox.appendChild(p); return p; };
    const group = (title, list, go, emptyText) => {
      if (!list.length && !emptyText) return;
      const h = document.createElement(go ? 'button' : 'div');
      h.className = 'tsec'; h.innerHTML = icx(title);
      if (go) { h.type = 'button'; h.title = 'Go to this session'; h.onclick = go; }
      todoBox.appendChild(h);
      if (!list.length) return note('tnote', emptyText);
      const g = document.createElement('div'); g.className = 'tgroup';
      list.forEach((t) => g.appendChild(todoRow(t)));
      todoBox.appendChild(g);
    };
    const goTo = (id) => () => { todoDlg.close(); openSession(id); };
    const rest = new Set(open);
    const take = (fn) => { const l = [...rest].filter(fn); l.forEach((t) => rest.delete(t)); return l; };
    const ctx = todoCtx && frames.get(todoCtx);
    if (ctx) group(sessionLabel(ctx), take((t) => t.sessionId === todoCtx), goTo(todoCtx), 'Nothing for this session yet. Add one above: it is offered here as the next prompt.');
    group('No session', take((t) => !t.sessionId));
    for (const id of order) if (frames.has(id)) group(sessionLabel(frames.get(id)), take((t) => t.sessionId === id), goTo(id));
    // attached to a session of a computer that is not connected right now
    const away = new Map();
    for (const t of rest) { const k = `${t.from?.name || 'A session'} · on ${t.machine || 'another computer'}`; if (!away.has(k)) away.set(k, []); away.get(k).push(t); }
    for (const [k, l] of away) group(`${k} (not connected right now)`, l);
    if (!open.length && !ctx && !filteredOut) note('tnote tempty', 'Nothing to remember yet. Write a todo above. Attach it to a session and it is offered there as the next prompt.');
    if (filteredOut) note('tnote', `${filteredOut} more with other tags · tap “All” to see them`);
    if (hiddenN) note('tnote', `🙈 ${hiddenN} more in hidden sessions`); // no names: safe while sharing your screen
    if (done.length) {
      const d = document.createElement('details');
      d.className = 'tdone'; d.open = todoDoneOpen;
      const sm = document.createElement('summary'); sm.textContent = `Done (${done.length})`; d.appendChild(sm);
      d.addEventListener('toggle', () => { todoDoneOpen = d.open; });
      const g = document.createElement('div'); g.className = 'tgroup';
      done.forEach((t) => g.appendChild(todoRow(t)));
      const clr = document.createElement('button'); clr.type = 'button'; clr.className = 'tclear'; clr.textContent = 'Delete all finished';
      clr.onclick = () => { if (ask(`Delete ${done.length} finished todo${done.length === 1 ? '' : 's'}?`)) sendTodo({ op: 'del', ids: done.map((t) => t.id) }); };
      d.append(g, clr);
      todoBox.appendChild(d);
    }
  }
  // chips above the list: All · each tag the visible open todos use · no tag
  function renderTodoFilter(open) {
    const tags = new Map();
    for (const t of open) { const tg = todoTag(t); if (!tags.has(tagKey(tg))) tags.set(tagKey(tg), tg); }
    const hasTagged = [...tags.keys()].some((k) => k !== NO_TAG);
    if (todoFilter && !tags.has(todoFilter)) setTodoFilter(''); // that tag is gone (or hidden): show all
    todoFilterEl.innerHTML = '';
    todoFilterEl.hidden = !hasTagged;
    if (!hasTagged) return;
    const chip = (key, label) => {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'tagchip tfilt' + (todoFilter === key ? ' on' : '');
      c.style.setProperty('--tagc', key === '' ? 'transparent' : key === NO_TAG ? 'var(--muted)' : tagColor(label));
      c.innerHTML = `${key ? '<i></i>' : ''}<span></span><em>${open.filter((t) => !key || tagKey(todoTag(t)) === key).length}</em>`;
      c.querySelector('span').textContent = label;
      c.onclick = () => { setTodoFilter(key); if (!todoForm.elements.sid.value) prefillTodoTag(); renderTodoList(); };
      todoFilterEl.appendChild(c);
    };
    chip('', 'All');
    for (const [k, tg] of [...tags].filter(([k]) => k !== NO_TAG).sort((a, b) => a[1].localeCompare(b[1]))) chip(k, tg);
    if (tags.has(NO_TAG)) chip(NO_TAG, 'no tag');
  }
  function todoRow(t) {
    const f = todoFrame(t);
    const r = document.createElement('div');
    r.className = `trow${t.done ? ' done' : ''}`;
    r.innerHTML = '<button type="button" class="tchk"></button><div class="tbody"><div class="ttext" title="Click to edit"></div><div class="tfrom"><span class="ttag"></span><span class="tfrom-t"></span></div></div>'
      + '<button type="button" class="tuse" title="Type it into that session\'s prompt and tick it off. You press ↩ to send.">Use ▸</button>'
      + '<button type="button" class="tmore" aria-label="More" title="More">⋯</button>';
    const chk = r.querySelector('.tchk');
    chk.textContent = t.done ? '✓' : '';
    chk.title = t.done ? 'Not done yet' : 'Mark as done';
    chk.setAttribute('aria-label', chk.title);
    chk.onclick = () => sendTodo({ op: 'set', id: t.id, done: !t.done });
    const tx = r.querySelector('.ttext');
    tx.textContent = t.text;
    tx.onclick = () => editTodo(t, tx);
    // where it came from: a closed session's name and folder; the computer, when it isn't this one
    const from = [];
    if (!t.sessionId && t.from) from.push(`from ${t.from.name || 'a session'}`, shortPath(t.from.cwd), t.from.closed ? `session closed ${ago(t.from.closed)}` : '');
    if (t.done && f) from.push(`in ${f.meta.name}`);
    if (!f && (t.machineKey || 'local') !== 'local') from.push(`on ${t.machine || 'another computer'}${t.offline ? ' (offline: changes reach it when it is back)' : ''}`);
    const fr = r.querySelector('.tfrom'), tg = todoTag(t), tt = r.querySelector('.ttag');
    fr.querySelector('.tfrom-t').textContent = from.filter(Boolean).join(' · ');
    if (tg) { tt.textContent = tg; tt.style.setProperty('--tagc', tagColor(tg)); tt.title = 'Tag — click to change'; tt.onclick = () => todoTagSheet(t); } else tt.remove();
    fr.hidden = !fr.textContent;
    const use = r.querySelector('.tuse');
    use.hidden = !(f && !t.done && !f.meta.offline && f.meta.status !== 'exited');
    use.onclick = () => useTodo(t);
    r.querySelector('.tmore').onclick = () => todoActions(t);
    return r;
  }
  function editTodo(t, el) {
    if (todoBox.querySelector('textarea.tedit')) return;
    const ta = document.createElement('textarea');
    ta.className = 'tedit'; ta.maxLength = 2000; ta.value = t.text;
    ta.rows = clamp(t.text.split('\n').length + Math.floor(t.text.length / 60), 2, 8);
    el.replaceWith(ta);
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    let over = false;
    const finish = (save) => {
      if (over) return;
      over = true;
      const v = ta.value.trim();
      ta.remove(); // first, so the list may redraw
      if (save && v && v !== t.text) sendTodo({ op: 'set', id: t.id, text: v });
      renderTodoList();
    };
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isTouch) { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); todoEscAt = Date.now(); finish(false); }
    });
    ta.addEventListener('blur', () => finish(true));
  }
  function todoActions(t) {
    const f = todoFrame(t);
    sheet(oneLine(t.text).slice(0, 70), [
      f && !t.done && { icon: '▸', label: `Use as the next prompt in ${f.meta.name}`, run: () => useTodo(t) },
      { icon: '🏷', label: 'Tag…', right: todoTag(t), run: () => todoTagSheet(t) },
      { icon: '📎', label: t.sessionId ? 'Move to another session…' : 'Attach to a session…', run: () => todoAttach(t) },
      { icon: '💬', label: 'Save as a prompt', run: () => savePromptText(t.text) },
      t.sessionId && { icon: '⤫', label: 'Detach from its session', run: () => sendTodo({ op: 'set', id: t.id, sessionId: null }) },
      { icon: t.done ? '↺' : '✓', label: t.done ? 'Not done yet' : 'Mark as done', run: () => sendTodo({ op: 'set', id: t.id, done: !t.done }) },
      { icon: '✕', label: 'Delete', danger: true, run: () => sendTodo({ op: 'del', ids: [t.id] }) },
    ], f ? `attached to ${f.meta.name}` : 'no session');
  }
  // ---------------- ✎ saved prompts (2.0.65) ----------------
  // The ones you type again and again. One list for all your devices (on the hub when you use one). A pick types it
  // into the session like a paste: "Use" leaves ↩ to you, "Send" presses it too.
  let promptList = [], promptWhere = 'here', promptCtx = null, promptEdit = null;
  const promptDlg = document.getElementById('prompt-dialog'), promptBox = document.getElementById('prompt-list');
  const promptSearch = document.getElementById('prompt-search'), promptForm = document.getElementById('prompt-form');
  promptSearch.placeholder = `Find a prompt…  ↩ types it in · ${IS_APPLE_KEYS() ? '⌘↩' : 'Ctrl+↩'} sends it`;
  function IS_APPLE_KEYS() { return /Mac|iPhone|iPad/.test(navigator.platform || ''); }
  const promptName = (p) => p.title || oneLine(p.text).slice(0, 80);
  const sortedPrompts = () => promptList.slice().sort((a, b) => (b.uses - a.uses) || (b.used - a.used) || (b.created - a.created));
  function onPrompts(m) {
    promptList = Array.isArray(m.list) ? m.list : []; promptWhere = m.where || 'here';
    if (promptDlg.open) renderPrompts();
    if (quickDlg.open) renderQuick();
  }
  const sendPrompt = (o) => { if (ws && ws.readyState === 1) { send({ t: 'prompt', ...o }); return true; } toast('Not connected right now: try again in a moment', true); return false; };
  function promptTarget() { const f = promptCtx && frames.get(promptCtx); return f && isVisible(f.id) && !f.meta.offline && f.meta.status !== 'exited' ? f : null; }
  function usePrompt(p, enter) {
    const f = promptTarget();
    if (!f) return toast('Open a running session first, then pick the prompt', true);
    if (f.meta.status === 'needs' && !ask(`Claude is asking something in "${f.meta.name}" right now. Typing the prompt there could answer its question. Type it anyway?`)) return;
    if (promptDlg.open) promptDlg.close();
    if (currentSessionId() !== f.id || atHome) openSession(f.id);
    pasteText(f, p.text);
    if (enter) setTimeout(() => { claimSize(f); send({ t: 'input', id: f.id, data: '\r' }); }, 120); // after the paste has landed
    sendPrompt({ op: 'used', id: p.id });
    if (!isTouch) f.term.focus();
    toast(enter ? `Sent “${promptName(p).slice(0, 40)}”` : 'In the prompt: press ↩ to send it.');
  }
  function showPrompts(id) {
    promptCtx = id && frames.has(id) ? id : currentSessionId();
    promptSearch.value = ''; cancelPromptEdit();
    renderPrompts();
    if (!promptDlg.open) promptDlg.showModal();
    if (!isTouch) (promptList.length ? promptSearch : promptForm.text).focus();
    if (!promptList.length) document.getElementById('prompt-new').open = true;
  }
  function renderPrompts() {
    if (heldBack(renderPrompts)) return; // 👆 not under a finger
    const f = promptTarget();
    document.getElementById('prompt-into').textContent = f ? `Into: ${f.meta.name}${f.meta.machine && machines.length > 1 ? ` · on ${f.meta.machine}` : ''}` : 'Open a running session to use a prompt in it.';
    promptForm.querySelector('.pr-where').textContent = promptWhere === 'hub' ? 'Saved on your hub: every device has it' : 'Saved on this computer';
    const q = promptSearch.value.trim().toLowerCase();
    const list = sortedPrompts().filter((p) => !q || `${p.title} ${p.text}`.toLowerCase().includes(q));
    promptBox.innerHTML = '';
    for (const p of list) {
      const r = document.createElement('div');
      r.className = 'trow prow';
      r.innerHTML = '<div class="tbody"><div class="ttext"></div><div class="tfrom"></div></div>'
        + '<button type="button" class="tuse" title="Type it into the session’s prompt. You press ↩ to send.">Use ▸</button>'
        + '<button type="button" class="tuse psend" title="Type it in and press ↩">Send ↩</button>'
        + '<button type="button" class="tmore" aria-label="More" title="More">⋯</button>';
      r.querySelector('.ttext').textContent = promptName(p);
      r.querySelector('.ttext').title = p.text;
      const sub = r.querySelector('.tfrom');
      sub.textContent = [p.title ? oneLine(p.text).slice(0, 90) : '', p.uses ? `used ${p.uses}×` : ''].filter(Boolean).join(' · ');
      sub.hidden = !sub.textContent;
      r.querySelector('.tbody').onclick = () => usePrompt(p, false);
      r.querySelectorAll('.tuse')[0].onclick = () => usePrompt(p, false);
      r.querySelector('.psend').onclick = () => usePrompt(p, true);
      r.querySelectorAll('.tuse').forEach((b) => { b.disabled = !f; });
      r.querySelector('.tmore').onclick = () => sheet(promptName(p).slice(0, 70), [
        f && { icon: '▸', label: `Use in ${f.meta.name}`, run: () => usePrompt(p, false) },
        f && { icon: '↩', label: `Send in ${f.meta.name}`, run: () => usePrompt(p, true) },
        { icon: '✎', label: 'Edit…', run: () => editPrompt(p) },
        { icon: '📋', label: 'Copy the text', run: () => { navigator.clipboard?.writeText(p.text).then(() => toast('Copied'), () => toast('Could not copy', true)); } },
        { icon: '✕', label: 'Delete', danger: true, run: () => { if (ask(`Delete the prompt “${promptName(p).slice(0, 60)}”?`)) sendPrompt({ op: 'del', ids: [p.id] }); } },
      ]);
      promptBox.appendChild(r);
    }
    if (!list.length) promptBox.innerHTML = `<p class="tnote tempty">${q ? 'No prompt matches' : 'No saved prompts yet. Save one below: it is then one click away in every session.'}</p>`;
  }
  function editPrompt(p) {
    if (!promptDlg.open) showPrompts(promptCtx);
    promptEdit = p.id;
    const d = document.getElementById('prompt-new'); d.open = true;
    d.querySelector('summary').textContent = 'Edit the prompt';
    promptForm.title.value = p.title || ''; promptForm.text.value = p.text;
    promptForm.querySelector('[type=submit]').textContent = 'Save changes';
    promptForm.text.focus();
  }
  function cancelPromptEdit() {
    promptEdit = null; promptForm.reset();
    const d = document.getElementById('prompt-new'); d.open = false;
    d.querySelector('summary').textContent = 'Save a new prompt';
    promptForm.querySelector('[type=submit]').textContent = 'Save';
  }
  function savePromptText(text, title = '') { // also from a todo's ⋯ menu
    if (!text.trim()) return false;
    if (promptList.some((p) => p.text.trim() === text.trim())) { toast('That prompt is already saved'); return false; }
    if (sendPrompt({ op: 'add', id: todoNewId(), text, title })) { toast('Saved: ⌘⇧P (or Prompts) to use it'.replace('⌘⇧P', native ? '⌘⇧P' : 'Ctrl+Shift+P')); return true; }
    return false;
  }
  const todoNewId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  promptForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = promptForm.text.value, title = promptForm.title.value.trim();
    if (!text.trim()) return toast('Write the prompt first', true);
    if (promptEdit) { if (sendPrompt({ op: 'set', id: promptEdit, text, title })) cancelPromptEdit(); return; }
    if (savePromptText(text, title)) { promptForm.reset(); promptForm.text.focus(); } // stays open: saving several in a row
  });
  promptForm.text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); promptForm.requestSubmit(); } });
  promptSearch.addEventListener('input', renderPrompts);
  promptSearch.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = promptSearch.value.trim().toLowerCase(), p = sortedPrompts().find((x) => !q || `${x.title} ${x.text}`.toLowerCase().includes(q));
    if (p) usePrompt(p, e.metaKey || e.ctrlKey);
  });
  document.getElementById('btn-prompts').onclick = () => (promptDlg.open ? promptDlg.close() : showPrompts(currentSessionId()));
  function todoAttach(t) {
    const list = shownIds().filter((id) => id !== t.sessionId).map((id) => frames.get(id));
    if (!list.length) return toast('There is no other session to attach it to', true);
    const tg = todoTag(t);
    // the tag never changes by itself: a todo from before tags keeps the tag it showed (its old session's)
    sheet('Attach to…', list.map((f) => ({ icon: '→', label: f.meta.name, right: machines.length > 1 ? f.meta.machine || '' : '', run: () => {
      if (sendTodo({ op: 'set', id: t.id, sessionId: f.id, ...(tg && !t.tag ? { tag: tg } : {}) })) warnOldMacTag(keyOfSession(f.id), tg);
    } })),
      tg ? `It is offered there as the next prompt. The tag stays “${tg}” (change it in ⋯ → Tag).` : 'It is offered there as the next prompt');
  }
  async function todoTagSheet(t) {
    const v = await sheetInput('Todo tag', todoTag(t), { list: 'tag-list', placeholder: 'e.g. work, personal', note: 'The same tags as sessions. Leave empty for no tag.' });
    if (v === null) return;
    const tag = v.replace(/\s+/g, ' ').trim();
    if (tag === todoTag(t) && tag === (t.tag || '')) return;
    if (sendTodo({ op: 'set', id: t.id, tag })) warnOldMacTag(t.machineKey || 'local', tag);
  }

  // ---------------- ⚡ turbo ----------------
  // Focus that shows only what is waiting for you (orange "needs you" first, then green "your turn", oldest first;
  // a session back from a snooze is green again and gets ⏰). When the session on screen stops waiting (you answered,
  // sent a prompt, marked it done, snoozed it) Turbo moves on to the next one after 1 s — never while you are typing,
  // and a new orange never takes the screen away from one you are answering. ✋ Manual: you move on yourself.
  // A session you open yourself stays, even when it isn't waiting. Nothing left: "All clear", over the terminals.
  function turboIds() {
    return shownIds().map((id) => frames.get(id)).filter(turboWaiting)
      .sort((a, b) => (a.meta.status === b.meta.status ? a.meta.since - b.meta.since : a.meta.status === 'needs' ? -1 : 1))
      .map((f) => f.id);
  }
  // the strip: the queue, plus the session on screen if it isn't waiting (you answered it / opened it yourself)
  function turboStrip() {
    const ids = turboIds();
    if (!turboClear && currentId && frames.has(currentId) && isVisible(currentId) && !ids.includes(currentId)) ids.unshift(currentId);
    return ids;
  }
  function turboGo(id) { turboClear = false; turboLeft = null; focusFrame(id); if (isPhone()) openSession(id); }
  function showTurboClear() {
    if (turboClear) return;
    turboClear = true;
    playAllClear();
    const a = document.activeElement; // keys must not go to a terminal hidden under "All clear"
    if (a && a.classList.contains('xterm-helper-textarea')) a.blur();
    renderTabs(); paintTurbo(); renderShell();
  }
  // ⚡ All clear: a short animation, a saying (never the same twice in a row) and what's still working.
  const SAYINGS = [
    ['Well begun is half done.', 'Proverb'], ['Rest is not idleness.', 'Proverb'], ['Slow and steady wins the race.', 'Aesop'],
    ['A journey of a thousand miles begins with a single step.', 'Lao Tzu'], ['Fall seven times, stand up eight.', 'Japanese proverb'],
    ['Little by little, one travels far.', 'Spanish proverb'], ['A smooth sea never made a skilled sailor.', 'Proverb'],
    ['The best time to plant a tree was twenty years ago. The second best time is now.', 'Proverb'],
    ['Many hands make light work.', 'Proverb'], ['Patience is bitter, but its fruit is sweet.', 'Proverb'],
    ['He who is not satisfied with a little is satisfied with nothing.', 'Epicurus'], ['Well done is better than well said.', 'Benjamin Franklin'],
    ['Energy and persistence conquer all things.', 'Benjamin Franklin'], ['Lost time is never found again.', 'Benjamin Franklin'],
    ['It does not matter how slowly you go as long as you do not stop.', 'Confucius'], ['Knowing is not enough; we must apply.', 'Goethe'],
    ['Nothing is particularly hard if you divide it into small jobs.', 'Henry Ford'], ['Simplicity is the ultimate sophistication.', 'Saying'],
    ['Done is better than perfect.', 'Saying'], ['Measure twice, cut once.', 'Proverb'], ['Even a mountain is climbed one step at a time.', 'Proverb'],
    ['The early bird gets the worm.', 'Proverb'], ['Every expert was once a beginner.', 'Saying'], ['Great things are done by a series of small things brought together.', 'Vincent van Gogh'],
    ['Quality is not an act, it is a habit.', 'Saying'], ['Where there is a will, there is a way.', 'Proverb'], ['Do what you can, with what you have, where you are.', 'Theodore Roosevelt'],
    ['Happiness depends upon ourselves.', 'Aristotle'], ['We are what we repeatedly do.', 'Will Durant'], ['The secret of getting ahead is getting started.', 'Saying'],
    ['Make hay while the sun shines.', 'Proverb'], ['Calm seas are a good time to mend the sails.', 'Saying'], ['A goal without a plan is just a wish.', 'Saying'],
    ['When the going gets tough, the tough take a break and come back.', 'Claude Grid'], ['An empty queue is a full mind.', 'Claude Grid'],
    ['Simple things should be simple.', 'Alan Kay'], ['First, solve the problem. Then, write the code.', 'John Johnson'],
    ['Programs must be written for people to read.', 'Harold Abelson'], ['Talk is cheap. Show me the code.', 'Linus Torvalds'],
    ['Premature optimization is the root of all evil.', 'Donald Knuth'], ['Make it work, make it right, make it fast.', 'Kent Beck'],
    ['Weeks of coding can save you hours of planning.', 'Saying'], ['There is no place like 127.0.0.1.', 'Saying'],
    ['It works on my machine.', 'Every developer'], ['Every session answered. Water break?', 'Claude Grid'],
    ['The robots are busy. You have earned a coffee.', 'Claude Grid'], ['Stand up, stretch, look out of a window.', 'Claude Grid'],
    ['Inbox zero, mind zero.', 'Claude Grid'], ['Nothing to approve. Enjoy the quiet.', 'Claude Grid'], ['You are faster than the queue.', 'Claude Grid'],
    ['Breathe in, breathe out, ship it.', 'Claude Grid'], ['All quiet on the terminal front.', 'Claude Grid'],
    ['Small steps every day.', 'Saying'], ['What stands in the way becomes the way.', 'Marcus Aurelius'], ['Waste no more time arguing what a good person should be. Be one.', 'Marcus Aurelius'],
    ['He who has a why can bear almost any how.', 'Nietzsche'], ['Luck is what happens when preparation meets opportunity.', 'Saying'],
    ['While we are postponing, life speeds by.', 'Seneca'], ['No man ever steps in the same river twice.', 'Heraclitus'],
    ['The more you know, the more you know you don\'t know.', 'Saying'],
  ];
  function playAllClear() {
    let last = -1; try { last = +localStorage.getItem('cg-saying'); } catch {}
    let i = Math.floor(Math.random() * SAYINGS.length);
    if (i === last) i = (i + 1) % SAYINGS.length;
    try { localStorage.setItem('cg-saying', String(i)); } catch {}
    const say = turboClearEl.querySelector('.tc-say');
    say.textContent = `“${SAYINGS[i][0]}”`;
    const by = document.createElement('small'); by.textContent = SAYINGS[i][1]; say.appendChild(by);
    turboClearEl.classList.remove('go'); void turboClearEl.offsetWidth; turboClearEl.classList.add('go'); // replay the animation
  }
  function turboEnter() {
    const cur = currentId && frames.get(currentId), ids = turboIds();
    if (cur && isVisible(cur.id) && isWaiting(cur)) return paintTurbo();
    if (ids.length) turboGo(ids[0]); else showTurboClear();
  }
  // after every status change (via renderAttention)
  function turboCheck() {
    const now = Date.now();
    for (const f of frames.values()) {
      const w = turboWaiting(f) && isVisible(f.id);
      if (turbo && f.turboW && !w && f.id === currentId && !turboClear) turboLeft = { id: f.id, at: now }; // just answered
      if (!isWaiting(f) && f.meta.status !== 'done') f.reminded = false;
      f.turboW = w;
      if (f.id !== currentId) f.sentAt = 0; // counts only while you stay on it (coming back later never moves you away)
      if (f.seenStatus !== f.meta.status) { f.seenStatus = f.meta.status; if (f.meta.status === 'working') f.workAt = now; } // (local clock: the hub's may differ)
    }
    // ⚡ a message you just sent from here made Claude start working: that counts as answered
    const sc = turbo && currentId && frames.get(currentId);
    if (sc && !turboClear && !(turboLeft && turboLeft.id === sc.id) && sc.sentAt && now - sc.sentAt < 30000 && sc.meta.status === 'working' &&
        sc.workAt >= sc.sentAt - 300 && sc.workAt - sc.sentAt < 15000) { sc.sentAt = 0; turboLeft = { id: sc.id, at: now }; }
    if (!turbo) return;
    // not before the first session list is fully in (frames are made one by one): with no sessions yet it said "All clear" at every start (app restart, page
    // reload, update) and then stayed there, while sessions were waiting
    if (!listDone) return;
    const ids = turboIds(), cur = currentId && frames.get(currentId);
    const curOk = cur && isVisible(cur.id);
    if (curOk && turboWaiting(cur)) { turboLeft = null; return paintTurbo(); }
    if (turboClear) return paintTurbo(); // something new: All clear stays (you may be reading it) and shows a “Go to …” button
    if (curOk && !(turboLeft && turboLeft.id === cur.id)) return paintTurbo(); // opened by you: it stays
    if (curOk && !turboAuto && ids.length) return paintTurbo(); // ✋ manual
    const left = turboLeft ? turboLeft.at : 0;
    const wait = Math.max(left + 1000 - now, lastUserInput + 2500 - now); // see it worked; and not while typing
    clearTimeout(turboTimer);
    if (curOk && wait > 0) { turboTimer = setTimeout(turboCheck, wait + 20); return paintTurbo(); }
    const from = curOk && turboLeft && turboLeft.id === cur.id ? cur : null;
    turboLeft = null;
    if (!ids.length) return showTurboClear();
    turboGo(ids[0]);
    // Auto switch moved you: say where and why, with a way back (never names of hidden sessions: they aren't in ids)
    const to = frames.get(ids[0]);
    if (from && to && !isPhone()) toast(`Moved on to ${to.meta.name}: ${to.meta.status === 'needs' ? 'it needs you' : 'Claude finished there'}.`, false,
      { label: `Back to ${from.meta.name}`, run: () => frames.has(from.id) && turboGo(from.id) });
  }
  function paintTurbo() {
    if (heldBack(paintTurbo)) return; // 👆 not under a finger
    document.body.classList.toggle('turbo', turbo);
    const allWaiting = order.map((id) => frames.get(id)).filter((f) => f && isWaiting(f));
    const n = allWaiting.filter((f) => isVisible(f.id)).length, hiddenN = allWaiting.length - n;
    const cnt = document.querySelector('#view-switch .vcount');
    if (cnt) { cnt.textContent = n || ''; cnt.hidden = !n; cnt.classList.toggle('urgent', allWaiting.some((f) => f.meta.status === 'needs' && isVisible(f.id))); }
    document.getElementById('home-turbo').classList.toggle('has', n > 0);
    document.querySelector('#home-turbo .tcount').textContent = n || '';
    document.querySelector('#home-turbo .tcount').hidden = !n;
    turboClearEl.hidden = !(turbo && turboClear);
    const working = order.map((id) => frames.get(id)).filter((f) => f && isVisible(f.id) && (f.meta.status === 'working' || f.meta.status === 'starting') && !snoozed(f));
    turboClearEl.querySelector('.tc-work').textContent = working.length ? `${working.length} still working: ${working.slice(0, 4).map((f) => f.meta.name).join(', ')}${working.length > 4 ? '…' : ''}` : '';
    const q = turboIds(), next = q.length && frames.get(q[0]), nb = turboClearEl.querySelector('.tc-next');
    nb.hidden = !next;
    turboClearEl.classList.toggle('waiting', !!next);
    turboClearEl.querySelector('.tc-sub').textContent = next
      ? `${q.length} session${q.length === 1 ? ' is' : 's are'} waiting for you.`
      : 'Nothing needs you right now. When a session does, a button shows up here.';
    if (next) {
      nb.innerHTML = ic('bolt') + ' ';
      nb.append(`Go to ${next.meta.name}: ${next.meta.status === 'needs' ? 'needs you' : 'your turn'}`); // name as text, never HTML
      if (q.length > 1) { const m = document.createElement('small'); m.textContent = ` +${q.length - 1} more`; nb.appendChild(m); }
    }
    turboClearEl.querySelector('.tc-hidden').innerHTML = hiddenN ? icx(`🙈 ${hiddenN} hidden session${hiddenN === 1 ? '' : 's'} waiting`) : ''; // no names (screen sharing)
    if (!turbo) { turboLookEl.hidden = true; return; }
    const info = document.getElementById('turbo-info');
    info.innerHTML = icx(n ? `⚡ ${n} waiting` : '⚡ All clear');
    info.title = hiddenN ? `${hiddenN} hidden session${hiddenN === 1 ? '' : 's'} waiting too` : '';
    const auto = document.getElementById('turbo-auto');
    auto.innerHTML = icx(turboAuto ? '⏩ Auto' : '✋ Manual');
    auto.classList.toggle('on', turboAuto);
    auto.title = turboAuto ? 'Auto: after you answer, the next session comes by itself (click for manual)' : 'Manual: you move on yourself (› or ⌘J) — click for auto';
    // 👀 a session you opened that isn't waiting (from the list, ⌘K or a click): Turbo stays on it until you go back.
    // Not while Auto is about to move on from one you just answered.
    const cur = currentId && frames.get(currentId);
    const look = !turboClear && cur && isVisible(cur.id) && !turboWaiting(cur) && !(turboAuto && turboLeft && turboLeft.id === cur.id);
    turboLookEl.hidden = !look;
    if (look) {
      turboLookEl.querySelector('.tl-t').innerHTML = icx(`👀 ${cur.meta.name} isn't waiting for you — Turbo stays here`);
      turboLookEl.querySelector('button').innerHTML = icx(n ? `⚡ Back to queue · ${n}` : '⚡ Back to queue');
    }
  }
  function toggleTurbo() {
    if (turbo) return setView(isPhone() ? 'focus' : viewBeforeTurbo || 'focus');
    if (isPhone()) { atHome = false; document.body.classList.remove('at-home'); }
    setView('turbo');
  }
  function toggleTurboAuto() {
    turboAuto = !turboAuto;
    localStorage.setItem('cg-turbo-auto', turboAuto ? 'on' : 'off');
    paintTurbo();
    turboCheck();
    renderShell();
  }
  document.getElementById('turbo-auto').onclick = toggleTurboAuto;
  turboLookEl.querySelector('button').onclick = () => { const ids = turboIds(); if (ids.length) turboGo(ids[0]); else showTurboClear(); };
  turboClearEl.querySelector('[data-v=grid]').onclick = () => setView('grid');
  turboClearEl.querySelector('.tc-next').onclick = () => { const q = turboIds(); if (q.length) turboGo(q[0]); };
  turboClearEl.querySelector('[data-v=focus]').onclick = () => setView('focus');
  document.getElementById('home-turbo').onclick = toggleTurbo;
  document.getElementById('btn-voice').onclick = () => toggleVoiceMode();
  document.getElementById('home-voice').onclick = () => toggleVoiceMode();

  // ---------------- ⬆ updates ----------------
  // Mac app: electron/updater.js downloads a new release by itself and tells us; we show
  // "⬆ 2.0.43 is ready — Restart now · Later · What's new". Later = it installs the next time you quit.
  // Hub page: the server can't update itself from here, it asks a root helper (see /api/update in server.js).
  const updBar = document.getElementById('update-bar');
  const updLater = new Set(); // banners put away with "Later" on this page
  let appUpd = null, hubUpd = null;
  function whatsNew(title, notes, url) {
    sheetEl.innerHTML = '<div class="sheet-title"><b></b><span></span></div><pre class="upd-notes"></pre>';
    sheetEl.querySelector('b').textContent = title;
    sheetEl.querySelector('.upd-notes').textContent = notes || 'No notes for this version.'; // text from GitHub: never as HTML
    const g = document.createElement('div'); g.className = 'sheet-group';
    if (url) { const b = document.createElement('button'); b.type = 'button'; b.className = 'sheet-item'; b.innerHTML = '<span class="si-ic">' + ic('external') + '</span><span class="si-l">Open on GitHub</span><span class="si-r"></span>'; b.onclick = () => { sheetEl.close(); openLink(url); }; g.appendChild(b); }
    const x = document.createElement('button'); x.type = 'button'; x.className = 'sheet-cancel'; x.textContent = 'Close'; x.onclick = () => sheetEl.close();
    sheetEl.append(g, x);
    sheetEl.dataset.opened = Date.now();
    sheetEl.showModal();
  }
  function paintUpdates() {
    updBar.innerHTML = '';
    const row = (key, text, buttons) => {
      if (updLater.has(key)) return;
      const r = document.createElement('div'); r.className = 'upd-row';
      const t = document.createElement('span'); t.className = 'upd-t'; t.innerHTML = icx(text); r.appendChild(t);
      for (const [label, fn, cls] of buttons) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (cls) b.className = cls; b.onclick = fn; r.appendChild(b); }
      updBar.appendChild(r);
    };
    const later = (key, msg) => () => { updLater.add(key); if (msg) toast(msg); paintUpdates(); };
    if (appUpd && appUpd.status === 'ready') {
      row(`app-${appUpd.version}`, `⬆ Claude Grid ${appUpd.version} is ready`, [
        ['Restart now', () => native.update('restart'), 'primary'],
        ['Later', later(`app-${appUpd.version}`, 'It installs by itself the next time you quit Claude Grid.')],
        ['What’s new', () => whatsNew(`What’s new in ${appUpd.version}`, appUpd.notes, appUpd.url)],
      ]);
    } else if (appUpd && appUpd.manual && (appUpd.status === 'checking' || appUpd.status === 'downloading')) { // you clicked Check for Updates
      row('app-busy', appUpd.status === 'checking' ? '⬆ Checking for updates…'
        : appUpd.unpacking ? `⬆ Getting Claude Grid ${appUpd.version} ready…` : `⬆ Downloading Claude Grid ${appUpd.version}… ${Math.round((appUpd.progress || 0) * 100)}%`, []);
    } else if (appUpd && appUpd.manual && appUpd.status === 'error' && appUpd.error) {
      row(`app-err-${appUpd.error}`, `⬆ Could not update: ${appUpd.error}`, [['OK', later(`app-err-${appUpd.error}`)]]);
    } else if (appUpd && appUpd.status === 'available') { // automatic downloads are off
      row(`app-${appUpd.version}`, `⬆ Claude Grid ${appUpd.version} is available`, [
        ['Download', () => native.update('check'), 'primary'],
        ['Later', later(`app-${appUpd.version}`)],
        ['What’s new', () => whatsNew(`What’s new in ${appUpd.version}`, appUpd.notes, appUpd.url)],
      ]);
    }
    if (hubUpd) {
      const st = hubUpd.status || {}, lt = hubUpd.latest;
      const running = st.state === 'running' && Date.now() - (Number(st.at) || 0) < 20 * 60e3;
      if (running) row('hub-run', `⬆ Updating the server: ${st.message || 'working'}…`, []);
      else if (st.state === 'failed' && Date.now() - (Number(st.at) || 0) < 3600e3) row(`hub-fail-${st.at}`, `⬆ The server update failed: ${st.message || ''}`, [['OK', later(`hub-fail-${st.at}`)]]);
      else if (lt && lt.newer) {
        row(`hub-${lt.version}`, `⬆ Server update ${lt.version} available`, [
          ['Update server', updateServer, 'primary'],
          ['Later', later(`hub-${lt.version}`)],
          ['What’s new', () => whatsNew(`What’s new in ${lt.version}`, lt.notes, lt.url)],
        ]);
      }
    }
    updBar.hidden = !updBar.children.length;
    if (stDlg.open) renderSettings(); // the Updates section and its badge
  }
  async function updateServer() {
    if (!ask('Update the server now? It restarts at the end: its sessions come back by themselves, and Claude is interrupted if it is in the middle of a task.')) return;
    const r = await fetch('/api/update', { method: 'POST' }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) return toast(j.error || 'Could not start the update', true);
    toast('Updating the server: this page reloads by itself when it is done.');
    try { localStorage.setItem('cg-updating', String(Date.now())); } catch {}
    hubUpd = { ...hubUpd, status: { state: 'running', message: 'starting', at: Date.now() } };
    paintUpdates();
    pollHubUpdate(5000);
  }
  let hubUpdTimer = null;
  async function pollHubUpdate(ms) {
    clearTimeout(hubUpdTimer);
    if (!isHub) return;
    const r = await fetch('/api/update').catch(() => null);
    if (r && r.ok) { hubUpd = await r.json().catch(() => null); paintUpdates(); }
    const running = hubUpd?.status?.state === 'running';
    if (running) try { localStorage.setItem('cg-updating', String(Date.now())); } catch {} // the coming disconnect is the update
    hubUpdTimer = setTimeout(() => pollHubUpdate(running ? 5000 : 3600e3), ms || (running ? 5000 : 3600e3));
  }
  if (native?.onUpdate) { native.onUpdate((st) => { appUpd = st; paintUpdates(); }); native.update('state'); }
  // an older Mac (on the hub): lacks newer features (todo tags…), and the hub says so
  const verOlder = (a, b) => { const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0); return false; };
  function macBehind(m) { return isHub && uiVersion && (!m.version || verOlder(m.version, uiVersion)); }



  // ---------------- 👋 Welcome (first run) ----------------
  // Shown once on a device with no sessions yet (cg-welcomed), and again from Settings → About. The tour video is
  // public/tour.mp4 (recorded from the real app); if it's missing the welcome works without it.
  const wlDlg = document.getElementById('welcome');
  const wlVideo = document.getElementById('wl-video');
  wlVideo.addEventListener('error', () => wlVideo.classList.add('none'));
  function showWelcome() {
    if (wlDlg.open || stDlg.open) return;
    const box = document.getElementById('wl-choices');
    box.innerHTML = '';
    const go = (fn) => () => { wlDlg.close(); fn(); };
    const choices = isHub ? [
      ['plus', 'Start a session on this server', 'Claude works on the server; you watch and answer from any device.', go(openNew)],
      ['laptop', 'Add my Mac', 'Make a pairing code: your Mac’s sessions then show here too.', go(openMachines)],
      ['phone', 'Use it on my iPhone or iPad', 'Add it to the Home Screen and turn on notifications.', go(() => openSettings('devices'))],
    ] : [
      ['plus', 'Just this Mac', 'Start your first session: pick a project folder, Claude starts in it.', go(openNew)],
      ['phone', 'Also on my iPhone or iPad', 'Needs a hub: your own small server. We’ll show you how.', go(() => openSettings('devices'))],
      ['cloud', 'Connect to my hub', 'Already have a hub? Paste its address and pairing code.', go(TOKEN ? openHubDialog : () => openSettings('hub'))],
    ];
    for (const [icon, title, sub, run] of choices) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'wl-choice';
      b.innerHTML = ic(icon) + '<b></b><span></span>';
      b.querySelector('b').textContent = title; b.querySelector('span').textContent = sub;
      b.onclick = run; box.appendChild(b);
    }
    wlDlg.showModal();
    document.getElementById('wl-skip').focus({ preventScroll: true }); // Esc/Enter work at once, and the title stays in view
    wlDlg.scrollTop = 0;
  }
  wlDlg.addEventListener('close', () => { localStorage.setItem('cg-welcomed', '1'); wlVideo.pause(); });
  document.getElementById('wl-skip').onclick = () => wlDlg.close();

  // ---------------- Settings ----------------
  // One screen for everything that isn't a session (2.0.46): Look, Notifications, Updates, Hub & machines,
  // iPhone & iPad, Privacy, Voice, Shortcuts, About. Mac: ⌘, · browser: Ctrl+Shift+, · phone: the round button.
  // Drawn from scratch on every change (it's small); user text always goes in with textContent.
  const REPO_URL = 'https://github.com/MimonCopitman/claude-grid';
  function stOpen(sec) { return stDlg.open && (!sec || stSection === sec); }
  function stSections() {
    return [
      ['look', 'Look', 'palette'], ['notify', 'Notifications', 'bell'], ['updates', 'Updates', 'update'],
      ['hub', isHub ? 'Machines' : 'Hub & machines', isHub ? 'laptop' : 'cloud'], ['devices', 'iPhone & iPad', 'phone'],
      ['privacy', 'Privacy', 'lock'], (isHub || hubViewInfo.state === 'on') && ['conn', 'Connections', 'globe'], ['voice', 'Voice', 'mic'], !isTouch && ['keys', 'Shortcuts', 'keyboard'], ['about', 'About', 'info'],
    ].filter(Boolean);
  }
  function updateWaiting() {
    if (appUpd && (appUpd.status === 'ready' || appUpd.status === 'available')) return true;
    return !!(hubUpd && hubUpd.latest && hubUpd.latest.newer);
  }
  function openSettings(sec) {
    if (sec) stSection = sec;
    if (!stSections().some(([k]) => k === stSection)) stSection = 'look';
    renderSettings();
    if (!stDlg.open) stDlg.showModal();
    if (isHub) pollHubUpdate(); // fresh "is there a server update?"
  }
  stDlg.addEventListener('close', () => { localStorage.setItem('cg-settings-section', stSection); });
  stDlg.addEventListener('click', (e) => { if (e.target === stDlg) stDlg.close(); }); // click outside

  // small builders
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function stRow(title, sub, ...controls) {
    const r = el('div', 'st-row');
    const t = el('div', 'st-t'); t.appendChild(el('b', '', title)); if (sub) t.appendChild(typeof sub === 'string' ? el('span', '', sub) : sub);
    r.appendChild(t);
    const c = el('div', 'st-c'); controls.filter(Boolean).forEach((x) => c.appendChild(x)); r.appendChild(c);
    return r;
  }
  function stBtn(label, run, primary) { const b = el('button', primary ? 'primary' : '', label); b.type = 'button'; b.onclick = run; return b; }
  function stSeg(opts, cur, pick) {
    const g = el('div', 'seg st-seg');
    for (const [v, label] of opts) { const b = el('button', v === cur ? 'on' : '', label); b.type = 'button'; b.onclick = () => { pick(v); renderSettings(); }; g.appendChild(b); }
    return g;
  }
  function stToggle(on, set, label) {
    const b = el('button', 'st-tog' + (on ? ' on' : '')); b.type = 'button';
    b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', on ? 'true' : 'false'); b.setAttribute('aria-label', label);
    b.onclick = () => { set(!on); renderSettings(); };
    return b;
  }
  const stNote = (text) => el('p', 'st-note', text);

  const connWhere = (c) => `${c.host || c.ip} · ${c.port === 22 ? 'SSH' : c.port === 443 || c.port === 80 ? 'web' : `port ${c.port}`}`;
  function onConns(m) {
    const k = JSON.stringify(m);
    if (k === connKey) return; // 👆 nothing new: don't redraw under a finger for nothing
    connKey = k; connData = m;
    if (stOpen('conn')) renderSettings();
  }
  function onConnNew(c) {
    if (!c) return;
    const hidden = c.id && frames.has(c.id) && !isVisible(c.id);
    const name = hidden ? 'A hidden session' : frames.get(c.id)?.meta.name || 'A session';
    toast(hidden ? 'A hidden session connected to a new place' : `${name} connected to a new place: ${connWhere(c)}`, false, { label: 'See all', run: () => openSettings('conn') });
    if (stOpen('conn')) send({ t: 'conns' });
  }
  setInterval(() => { if (stOpen('conn')) send({ t: 'conns' }); }, 3000);
  function renderSettings() {
    if (heldBack(renderSettings)) return; // 👆 not under a finger
    if (stSection === 'conn' && !connData) send({ t: 'conns' });
    const tabs = document.getElementById('st-tabs'), body = document.getElementById('st-body');
    const secs = stSections();
    tabs.innerHTML = '';
    for (const [k, label, icon] of secs) {
      const b = el('button', 'st-tab' + (k === stSection ? ' on' : '')); b.type = 'button';
      b.innerHTML = ic(icon) + '<span></span>'; b.querySelector('span').textContent = label;
      if (k === 'updates' && updateWaiting()) b.appendChild(el('i', 'st-badge', '1'));
      b.onclick = () => { stSection = k; renderSettings(); body.parentElement.scrollTop = 0; };
      tabs.appendChild(b);
    }
    const [, title] = secs.find(([k]) => k === stSection) || secs[0];
    body.innerHTML = '';
    body.appendChild(el('h2', '', title));
    (ST[stSection] || ST.look)(body);
  }

  const ST = {
    look(b) {
      b.appendChild(el('p', 'st-lead', 'Theme and text size for this device.'));
      const p = TH.prefs();
      b.appendChild(stRow('Appearance', 'Auto follows your device: light by day, dark at night',
        stSeg([['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], p.mode, setTheme)));
      for (const fam of ['light', 'dark']) {
        const sw = el('div', 'st-swatches');
        for (const [id, t] of Object.entries(TH.THEMES)) {
          if (t.family !== fam) continue;
          const d = el('button', 'st-sw' + (p[fam] === id ? ' on' : '')); d.type = 'button'; d.title = t.name;
          d.setAttribute('aria-label', t.name);
          d.style.background = t.term.background; d.style.color = t.term.foreground; d.textContent = 'Aa';
          d.onclick = () => { pickTheme(id); renderSettings(); };
          sw.appendChild(d);
        }
        b.appendChild(stRow(fam === 'light' ? 'Light theme' : 'Dark theme', TH.THEMES[p[fam]]?.name || '', sw));
      }
      b.appendChild(stRow('', '', stBtn('See all themes with previews…', openThemes)));
      const rg = el('input'); rg.type = 'range'; rg.min = 10; rg.max = 20; rg.step = 1; rg.value = p.fontSize; rg.setAttribute('aria-label', 'Text size');
      const val = el('b', 'st-val', String(p.fontSize));
      rg.oninput = () => { localStorage.setItem('cg-font-size', rg.value); val.textContent = rg.value; applyTheme(); };
      b.appendChild(stRow('Text size', 'In the sessions', rg, val));
      if (!isPhone()) {
        if (isTouch) b.appendChild(stRow('Keep the sessions list open', 'Beside the session in Focus, on a wide screen. Off: ☰ slides it over, a tap outside closes it', stToggle(touchDock, (on) => { touchDock = on; localStorage.setItem('cg-side-dock', on ? 'on' : 'off'); layout(); }, 'Keep the sessions list open')));
        else {
          const cur = !sidePref ? 'never' : sideGridPref ? 'always' : 'focus';
          b.appendChild(stRow('Sessions list', `Down the left side. ${native ? '⌘\\' : 'Ctrl+Shift+\\'} shows or hides it`,
            stSeg([['focus', 'Focus & Turbo'], ['always', 'Always'], ['never', 'Never']], cur, (v) => {
              sidePref = v !== 'never'; sideGridPref = v === 'always';
              localStorage.setItem('cg-side', sidePref ? 'on' : 'off'); localStorage.setItem('cg-side-grid', sideGridPref ? 'on' : 'off');
              layout();
            })));
          if (document.body.classList.contains('can-awake')) b.appendChild(stRow('Keep the screen awake', 'Runs caffeinate -d on this Mac until you switch it off or quit. Same as Awake on top',
            stToggle(awakeOn, (on) => setAwake(on), 'Keep the screen awake')));
          b.appendChild(stRow('Grid layout', 'Make every session in the grid the same size again',
            stBtn('Even out', () => { if (ask('Reset the layout to an even grid?')) { resetSizes(); toast('The grid is even again.'); } })));
        }
      }
    },
    notify(b) {
      b.appendChild(el('p', 'st-lead', 'How Claude Grid tells you a session needs you or finished.'));
      b.appendChild(stRow('Sound', 'A short tone when a session needs you or finished', stToggle(soundOn, setSound, 'Sound')));
      const perm = notifPerm();
      if (pushSupported()) {
        b.appendChild(stRow('Notifications on this device', pushSub ? 'On: they arrive even when Claude Grid is closed'
          : perm === 'denied' ? 'Blocked. Allow them in the device’s Settings → Notifications → Claude Grid' : 'Off',
        pushSub ? stBtn('Send a test', async () => { const r = await syncPush(true); toast(r.ok ? 'A test notification was sent.' : 'The test could not be sent.', !r.ok); })
          : perm !== 'denied' && stBtn('Turn on', allowNotifications, true)));
      } else if (perm !== 'unavailable') {
        b.appendChild(stRow(native ? 'Mac notifications' : 'Browser notifications',
          perm === 'granted' ? 'On' : perm === 'denied' ? (native ? 'Blocked. Allow them in System Settings → Notifications → Claude Grid' : 'Blocked. Allow them in the browser’s site settings') : 'Off',
          perm === 'default' && stBtn('Turn on', allowNotifications, true)));
      } else if (isHub) b.appendChild(stNote('On an iPhone or iPad, add Claude Grid to the Home Screen first (Share → Add to Home Screen): notifications work from there.'));
      b.appendChild(stNote('A hidden session is announced without its name: “A hidden session needs you”. Snoozed sessions stay silent until their time is up.'));
    },
    updates(b) {
      b.appendChild(el('p', 'st-lead', 'Claude Grid updates itself from its GitHub releases. Your sessions are kept.'));
      if (native) {
        const u = appUpd || {};
        const cur = u.current || uiVersion;
        if (u.status === 'ready') b.appendChild(stRow(`Claude Grid ${u.version} is ready`, 'Downloaded. It installs when you restart the app (about 10 seconds).',
          stBtn('What’s new', () => whatsNew(`What’s new in ${u.version}`, u.notes, u.url)), stBtn('Restart now', () => native.update('restart'), true)));
        else if (u.status === 'available') b.appendChild(stRow(`Claude Grid ${u.version} is available`, 'About 230 MB.',
          stBtn('What’s new', () => whatsNew(`What’s new in ${u.version}`, u.notes, u.url)), stBtn('Download', () => native.update('check'), true)));
        const busy = u.status === 'checking' ? 'checking…' : u.status === 'downloading' ? (u.unpacking ? 'getting it ready…' : `downloading ${Math.round((u.progress || 0) * 100)}%`) : '';
        b.appendChild(stRow('This Mac', `${cur}${busy ? ' · ' + busy : u.status === 'error' && u.error ? ' · could not check: ' + u.error : u.status === 'idle' ? ' · up to date' : ''}`,
          !busy && u.status !== 'ready' && stBtn('Check now', () => native.update('check'))));
        if ('auto' in u) b.appendChild(stRow('Download updates automatically', u.auto ? 'On: new versions download by themselves and install when you quit.' : 'Off: you’ll be asked first. Downloads are about 230 MB.',
          stToggle(!!u.auto, (on) => native.update(on ? 'auto-on' : 'auto-off'), 'Download updates automatically')));
      } else if (!isHub) {
        b.appendChild(stRow('This page', `Claude Grid ${uiVersion}`));
        b.appendChild(stNote('This is the browser version. The Mac app updates itself; from a clone of the repository, run ./update.sh.'));
      }
      if (isHub) {
        const st = hubUpd?.status || {}, lt = hubUpd?.latest;
        const running = st.state === 'running' && Date.now() - (Number(st.at) || 0) < 20 * 60e3;
        b.appendChild(stRow(lt && lt.newer ? `Server update ${lt.version} available` : 'This server',
          `${uiVersion}${running ? ' · updating: ' + (st.message || 'working') + '…' : lt && lt.newer ? ' · it restarts at the end; sessions come back by themselves' : lt ? ' · up to date' : ''}`,
          lt && lt.newer && stBtn('What’s new', () => whatsNew(`What’s new in ${lt.version}`, lt.notes, lt.url)),
          lt && lt.newer && !running && stBtn('Update server', updateServer, true)));
        const box = el('div'); b.appendChild(box);
        api('machines', {}).then(({ machines: list = [] }) => {
          if (!stOpen('updates')) return;
          for (const m of list) {
            const old = macBehind(m);
            const r = stRow(m.name, m.online ? `${m.version || 'older than 2.0.42'}${old ? ' · open Claude Grid on that Mac → Check for Updates…' : ' · up to date'}` : 'offline');
            if (old && m.online) r.querySelector('.st-c').appendChild(el('span', 'st-warn', 'Out of date'));
            box.appendChild(r);
          }
        }).catch(() => {});
      }
    },
    hub(b) {
      if (isHub) {
        b.appendChild(el('p', 'st-lead', 'Your Macs connect to this hub, so you see every session in one place.'));
        const box = el('div'); b.appendChild(box);
        api('machines', {}).then(({ machines: list = [], hub = '' }) => {
          if (!stOpen('hub')) return;
          box.appendChild(stRow(hub || 'This server', 'this server'));
          for (const m of list) box.appendChild(stRow(m.name, m.online ? `online · ${m.sessions} session${m.sessions === 1 ? '' : 's'}` : 'offline'));
          if (!list.length) box.appendChild(stNote('No Macs connected yet.'));
        }).catch(() => {});
        b.appendChild(stRow('Add or remove a Mac', 'Make a pairing code for a Mac, or disconnect one', stBtn('Machines…', () => { stDlg.close(); openMachines(); }, true)));
        if (document.body.classList.contains('has-browser')) b.appendChild(stRow('Server desktop', 'Claude’s Chrome and the server’s screen', stBtn('Open', () => { stDlg.close(); openBrowser(); })));
        for (const m of chromeMachines()) b.appendChild(stRow(`Claude’s Chrome on ${m.name}`, 'Watch what Claude does in its browser', stBtn('Open', () => { stDlg.close(); openChrome(m.key, m.name); })));
        b.appendChild(stRow('Sign out', 'Sign out of Claude Grid on this device', stBtn('Sign out', () => {
          if (!ask('Sign out of Claude Grid on this device?')) return;
          const fm = document.createElement('form'); fm.method = 'post'; fm.action = '/logout'; document.body.appendChild(fm); fm.submit();
        })));
        return;
      }
      b.appendChild(el('p', 'st-lead', 'A hub is your own small server. Connected to one, this Mac’s sessions also show on your iPhone, iPad and other Macs.'));
      if (TOKEN) {
        const st = hubSt || { state: 'off' };
        b.appendChild(stRow('Hub', hubStateText(st), stBtn(st.state === 'off' ? 'Connect…' : 'Change…', () => { stDlg.close(); openHubDialog(); }, st.state === 'off')));
        // 🪟 the other machines' sessions in this window (2.0.63): signed in to the hub once, with the hub password
        const hv = hubViewInfo, conn = st.state && st.state !== 'off';
        if (native && conn) {
          if (hv.state === 'on') b.appendChild(stRow('Other machines', `Showing ${hv.n} session${hv.n === 1 ? '' : 's'} from ${hv.name || 'your hub'} and your other Macs, next to this Mac's.`,
            stBtn('Sign out', () => { if (ask('Stop showing the other machines’ sessions here? (Sign in again any time.)')) native.hub('signout'); })));
          else if (hv.state === 'connecting' || hv.state === 'error') b.appendChild(stRow('Other machines', hv.state === 'error' ? 'Can’t reach the hub right now: it tries again by itself.' : 'Connecting…'));
          else b.appendChild(stRow('Other machines', 'Sign in to your hub once (its password) to see and use the hub’s sessions and your other Macs’ right here.',
            stBtn('Sign in…', () => native.hub('signin'), true)));
        }
        if (!hubSt) api('hub-config', {}).then((x) => { hubSt = x; if (stOpen('hub')) renderSettings(); }).catch(() => {});
      }
      b.appendChild(stRow('Don’t have a hub yet?', 'A small Linux server (VPS) is enough. The guide takes about 20 minutes.', stBtn('Open the guide', () => openLink(`${REPO_URL}/blob/main/SERVER-SETUP.md`))));
      for (const m of chromeMachines()) b.appendChild(stRow('Claude’s Chrome on this Mac', 'Watch what Claude does in its browser', stBtn('Open', () => { stDlg.close(); openChrome(m.key, m.name); })));
    },
    devices(b) {
      b.appendChild(el('p', 'st-lead', 'Answer Claude from your iPhone or iPad: everything works there too, with big buttons for Claude’s questions.'));
      if (isHub) {
        const addr = location.origin;
        b.appendChild(stRow('1. Open this address on the iPhone or iPad', addr, stBtn('Copy', () => navigator.clipboard?.writeText(addr).then(() => toast('Copied')))));
        b.appendChild(stRow('2. Add it to the Home Screen', 'In Safari: Share → Add to Home Screen. It then opens like an app.'));
        b.appendChild(stRow('3. Turn on notifications', 'Open it from the Home Screen, then Settings → Notifications → Turn on.'));
        b.appendChild(stNote('Sign in with the same password as here.'));
      } else {
        if (hubSt && hubSt.state === 'connected') {
          b.appendChild(stRow('Through your hub', `This Mac is connected. On the iPhone or iPad, open ${hubSt.url} in Safari and add it to the Home Screen.`));
        } else {
          // the phone never talks to the Mac directly (the Mac only answers itself): say so, and how to get a hub
          b.appendChild(stNote('Your phone can’t reach this Mac directly: for safety, Claude Grid on the Mac only answers the Mac itself. Phones and iPads go through a hub, your own small server (a few euros a month), and this Mac connects out to it.'));
          b.appendChild(stRow('No hub yet?', 'Rent an Ubuntu server, then one command in Terminal sets it up and connects this Mac: bash hub.sh setup root@<server address>',
            stBtn('Step-by-step guide', () => openLink('https://github.com/MimonCopitman/claude-grid#set-up-the-hub-step-by-step-about-30-minutes-mostly-waiting'))));
          b.appendChild(stRow('Already have a hub?', 'Connect this Mac to it with its address and a pairing code.',
            stBtn('Connect to hub', () => { stSection = 'hub'; renderSettings(); }, true)));
        }
      }
    },
    privacy(b) {
      b.appendChild(el('p', 'st-lead', 'Sharing your screen? Hide a session first: its name and messages disappear from the screen, the tabs and the notifications.'));
      const hidden = order.filter((id) => !isVisible(id)).length;
      b.appendChild(stRow('Hidden sessions', hidden ? `${hidden} hidden on this device` : 'None. Use the crossed-out eye on a session to hide it (⌘⇧H).',
        hidden && stBtn('Choose…', () => { stDlg.close(); openHiddenSheet(); }), hidden && stBtn('Show all', () => { showAll(); renderSettings(); })));
      b.appendChild(stRow('What leaves your computer', el('span', '', 'Your sessions stay on your own machines and your own hub. Notifications carry only a session’s name and status, end-to-end encrypted. Voice is sent to OpenAI only when you press the microphone.')));
    },
    conn(b) {
      b.appendChild(el('p', 'st-lead', isHub ? 'Where this server’s sessions connect to: only the place and the time, never what was sent.'
        : `Where the sessions on ${hubViewInfo.name || 'your hub'} connect to: only the place and the time, never what was sent.`));
      if (!connData) { b.appendChild(stNote('Loading…')); return; }
      if (connData.none) { b.appendChild(stNote('Sign in to your hub to see its sessions’ connections.')); return; }
      b.appendChild(stRow('Alert me about new places', 'A notification the first time a session connects somewhere new (a website, a server over SSH)',
        stToggle(!!connData.alerts, (on) => { connData.alerts = on; send({ t: 'connAlerts', on }); }, 'Alert me about new places')));
      if (!connData.on) { b.appendChild(stNote('Not running on the server yet: update the server (Updates) to turn it on.')); return; }
      const list = (connData.list || []).slice().reverse();
      if (!list.length) { b.appendChild(stNote('Nothing yet. Connections appear here as sessions make them.')); return; }
      const box = el('div', 'conn-list');
      for (const c of list.slice(0, 120)) {
        const hidden = c.id && frames.has(c.id) && !isVisible(c.id);
        const who = c.src === 'chrome' ? 'Server’s Chrome' : c.src === 'other' ? 'Other program' : hidden ? 'Hidden session' : frames.get(c.id)?.meta.name || 'A closed session';
        const r = el('div', 'conn-row');
        r.appendChild(el('span', 'conn-t', Date.now() - c.at < 60000 ? 'just now' : ago(c.at)));
        r.appendChild(el('b', 'conn-who', who));
        r.appendChild(el('span', 'conn-where', hidden ? '—' : connWhere(c)));
        if (c.first) r.appendChild(el('span', 'kind conn-new', 'New'));
        box.appendChild(r);
      }
      b.appendChild(box);
      b.appendChild(stNote('Sessions on your Macs are not listed: this is about the server. Places are remembered: “New” marks the first visit.'));
    },
    voice(b) {
      // 🔑 one key for everything: on the hub, used by the hub and every Mac connected to it (2.0.59)
      const vi = vkInfo || {}, here = isHub ? 'the hub' : native || IS_MAC ? 'this Mac' : 'this computer';
      const shared = isHub || vi.linked;
      b.appendChild(el('p', 'st-lead', `Talk to your sessions and hear what they need. Your voice is turned into text by OpenAI with your own key${shared ? ', kept once on your hub and used by the hub and every Mac connected to it' : `, kept on ${here}`}. Replies are read by this device's own voice unless you pick OpenAI's.`));
      // the key: checked with OpenAI first, never shown again (only its end)
      if (!vkInfo) { vkInfo = { loading: true }; fetch(withToken('/api/voice-key')).then((r) => r.json()).then((j) => { vkInfo = j; }, () => { vkInfo = { set: false }; }).then(() => { if (stOpen('voice')) renderSettings(); }); }
      const post = async (body, okMsg) => {
        const r = await fetch(withToken('/api/voice-key'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        vkInfo = j; vkEdit = false; toast(okMsg);
      };
      const keyBox = () => {
        const w = el('div', 'st-key');
        const inp = el('input'); inp.type = 'password'; inp.placeholder = 'sk-…'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('aria-label', 'OpenAI API key');
        const save = stBtn('Save', async () => {
          save.disabled = true; save.textContent = 'Checking…';
          try { await post({ key: inp.value }, shared ? 'Key checked and saved on your hub' : 'Key checked and saved'); } catch (e) { toast(e.message, true); }
          renderSettings();
        }, true);
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save.click(); } });
        w.append(inp, save);
        if (vi.set) w.appendChild(stBtn('Cancel', () => { vkEdit = false; renderSettings(); }));
        setTimeout(() => inp.focus(), 0);
        return w;
      };
      const code = (t) => { const c = el('code', '', t || ''); return c; };
      if (vi.loading) b.appendChild(stRow('OpenAI key', 'Checking…'));
      else if (vi.set && !vkEdit) {
        const sub = el('span');
        if (vi.where === 'hub') sub.append('Saved on your hub · sk-…', code(vi.last4), ' · used by the hub and every Mac connected to it');
        else if (isHub) sub.append('Saved on the hub · sk-…', code(vi.last4), ' · used by every Mac connected to it too');
        else sub.append(`Saved on ${here} only · sk-…`, code(vi.last4));
        const from = vi.where === 'hub' || isHub ? 'your hub' : here;
        b.appendChild(stRow('OpenAI key', sub, stBtn('Replace', () => { vkEdit = true; renderSettings(); }),
          stBtn('Remove', async () => {
            if (!ask(from === 'your hub' ? 'Remove the OpenAI key from your hub? Voice stops on the hub and on every Mac connected to it, until you add a key again.' : `Remove the OpenAI key from ${here}? Voice typing stops here until you add one again.`)) return;
            const r = await fetch(withToken('/api/voice-key'), { method: 'DELETE' }).catch(() => null);
            const j = r ? await r.json().catch(() => ({})) : {};
            if (!r || !r.ok) toast(j.error || 'Could not remove the key', true); else vkInfo = j;
            renderSettings();
          })));
        // a key kept on this Mac (2.0.57) while connected to a hub: one copy is enough
        if (vi.where === 'here' && vi.linked) b.appendChild(stRow('Share it', vi.hubSet ? `Your hub has a key too (sk-…${vi.hubLast4}). Use that one, and remove this Mac's copy?` : 'Move this key to your hub, so the hub and all your Macs use it (this Mac keeps no copy).',
          stBtn(vi.hubSet ? 'Use the hub’s key' : 'Move to the hub', async () => {
            try {
              if (vi.hubSet) { const r = await fetch(withToken('/api/voice-key'), { method: 'DELETE' }); vkInfo = await r.json(); toast('Using your hub’s key'); }
              else await post({ move: true }, 'Moved to your hub');
            } catch (e) { toast(e.message, true); }
            renderSettings();
          })));
      } else {
        const sub = el('span'); sub.append(`An API key from platform.openai.com (not your ChatGPT sign-in)${shared ? '. Saved on your hub, for the hub and every Mac connected to it' : ''}. `);
        const a = el('a', '', 'Get a key'); a.href = '#'; a.onclick = (e) => { e.preventDefault(); openLink('https://platform.openai.com/api-keys'); }; sub.appendChild(a);
        b.appendChild(stRow('OpenAI key', sub));
        b.appendChild(keyBox());
      }
      // 💸 spending limit: shown until a call works again (or "Try again"); OpenAI itself knows the amount, we don't
      if (voiceLimitAt && vi.set) {
        const sub = el('span', 'st-warn', `Reached ${new Date(voiceLimitAt > 1 ? voiceLimitAt : Date.now()).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. Voice is paused${shared ? ' on the hub and every Mac' : ''}. Raise the limit on OpenAI (or wait for next month), then press Try again.`);
        b.appendChild(stRow('Spending limit reached', sub,
          stBtn('Open OpenAI limits', () => openLink('https://platform.openai.com/settings/organization/limits'), true),
          stBtn('Try again', async () => {
            const r = await fetch(withToken('/api/voice-key?retry=1'), { method: 'POST' }).catch(() => null);
            if (r && r.ok) { vkInfo = await r.json(); voiceLimitAt = 0; toast('OK: the next try will tell'); } else toast('Could not reach the server', true);
            renderSettings();
          })));
      } else if (vi.set) b.appendChild(stRow('Spending limit', 'Set a monthly budget for this key on OpenAI. When it runs out, Claude Grid tells you here and pauses voice.',
        stBtn('Open OpenAI limits', () => openLink('https://platform.openai.com/settings/organization/limits'))));
      b.appendChild(stRow('Voice typing', hasVoiceKey()
        ? (isTouch ? 'The microphone on the key bar: tap, talk, tap again. The text is typed into the prompt, not sent.' : 'The microphone in each session’s header, or ⌥Space: talk, then again. The text is typed into the prompt, not sent.')
        : 'Needs the OpenAI key above'));
      const tts = localStorage.getItem('cg-voice-tts') === 'openai' ? 'openai' : 'device';
      b.appendChild(stRow('Reading voice', tts === 'openai' ? 'OpenAI’s voice sounds more natural; it sends the text it reads to OpenAI.' : 'This device’s own voice: free, and the text stays here.',
        stSeg([['device', 'Device voice'], ['openai', 'OpenAI voice']], tts, (v) => {
          if (v === 'openai' && !hasVoiceKey()) return toast('OpenAI’s voice needs the key above', true);
          localStorage.setItem('cg-voice-tts', v); // stSeg repaints: the style and voice rows follow
        }),
        stBtn('Try', () => { unlockAudio(); speak(/^he/i.test(navigator.language || '') ? 'הכול רגוע. שלושה סשנים עובדים, ואחד מחכה להחלטה לגבי המיגרציה.' : 'All quiet for now. Three sessions are working, and one is waiting for your decision on the migration.'); })));
      if (tts === 'openai') { // 🔊 how OpenAI's voice sounds, per device
        const style = localStorage.getItem('cg-voice-style') || 'jarvis';
        b.appendChild(stRow('Speaking style', style === 'jarvis' ? 'Like a calm AI assistant briefing you: composed, crisp, a light British accent in English.' : 'Plain and neutral.',
          stSeg([['jarvis', 'Assistant'], ['plain', 'Plain']], style, (v) => localStorage.setItem('cg-voice-style', v))));
        const sel = document.createElement('select'); sel.className = 'st-select';
        const cur = localStorage.getItem('cg-voice-name') || '';
        for (const [v, n] of [['', 'Best for the style'], ['cedar', 'Cedar (deep, calm)'], ['marin', 'Marin (warm, clear)'], ['fable', 'Fable (British)'], ['onyx', 'Onyx (deep)'],
          ['ash', 'Ash'], ['ballad', 'Ballad'], ['echo', 'Echo'], ['sage', 'Sage'], ['verse', 'Verse'], ['alloy', 'Alloy'], ['coral', 'Coral'], ['nova', 'Nova'], ['shimmer', 'Shimmer']]) {
          const o = document.createElement('option'); o.value = v; o.textContent = n; if (v === cur) o.selected = true; sel.appendChild(o);
        }
        sel.onchange = () => { if (sel.value) localStorage.setItem('cg-voice-name', sel.value); else localStorage.removeItem('cg-voice-name'); };
        b.appendChild(stRow('Voice', 'Pick one, then Try above to hear it.', sel));
      }
      b.appendChild(stRow('Summaries', 'Long replies become 2–3 spoken sentences, made by the session’s own Claude (Haiku) or Codex with your account. Off: the start of the reply is read.',
        stSeg([['on', 'On'], ['off', 'Off']], sumOn() ? 'on' : 'off', (v) => localStorage.setItem('cg-voice-sum', v))));
      b.appendChild(stRow('Voice mode', `Hands free: each waiting session is read to you and you answer by voice; the screen stays on. Commands: next, repeat, go to <name>, what's working, snooze, mark done, stop (also in Hebrew).${native ? ' ⌘⇧V' : ''}`,
        stBtn(voiceMode ? 'Stop voice mode' : 'Start voice mode', () => { stDlg.close(); toggleVoiceMode(); }, true)));
      b.appendChild(stRow('Read aloud', isTouch ? 'A session’s ⋯ menu → Read aloud' : 'The speaker in each session’s header, or ⌥⇧Space'));
      b.appendChild(stRow('Hidden sessions', 'Never read aloud: you only hear “A hidden session needs you”.'));
    },
    keys(b) {
      b.appendChild(el('p', 'st-lead', native ? 'Every shortcut is also in the menus at the top of the screen.' : 'In the browser most shortcuts use Ctrl+Shift, so they don’t clash with the terminal.'));
      const list = el('div', 'st-keys st-keys-all');
      list.innerHTML = keysHTML(true); // our own fixed markup (esc'd labels)
      b.appendChild(list);
    },
    about(b) {
      b.appendChild(el('p', 'st-lead', 'Run many Claude Code sessions side by side and see at a glance which ones need you.'));
      b.appendChild(stRow('Version', uiVersion || '—', stBtn('What’s new', () => openLink(`${REPO_URL}/releases`))));
      b.appendChild(stRow('Source code', 'Open source (MIT license) on GitHub', stBtn('Open', () => openLink(REPO_URL))));
      b.appendChild(stRow('All sessions', 'Every session, hidden ones too, and other Claude Code on this Mac: close or stop them', stBtn('Open', () => { stDlg.close(); openAll(); })));
      b.appendChild(stRow('Welcome and tour', 'The first screen again, with the 1-minute tour video', stBtn('Show', () => { stDlg.close(); showWelcome(); })));
    },
  };

  // ---------------- helpers ----------------
  function ask(q) { return native?.confirm ? native.confirm(q) : confirm(q); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function shortPath(p) { return (p || '').replace(/^\/(Users|home)\/[^/]+/, '~'); }
  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function age(t) {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return 'now';
    if (s < 3600) return `${Math.round(s / 60)}m`;
    return `${Math.round(s / 3600)}h`;
  }
  function ago(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 80); });
  // iPad: Safari draws the on-screen keyboard over the page instead of making room for it.
  // visualViewport tells how much of the screen is still visible; lift the key bar by the rest.
  if (isTouch && window.visualViewport) {
    const vv = window.visualViewport;
    let lastKb = -1, lastRaw = -1;
    const onViewport = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      const open = kb > 80; // smaller differences are toolbars, not the keyboard
      // ⌨ With a hardware keyboard or the Pencil (no on-screen keyboard), iPadOS shows only its floating
      // shortcut bar while you type. It is small, but it covered the key bar's middle buttons: lift for it too,
      // only while a text field has the focus (Safari's own toolbars make small differences as well).
      // The bar floats over the page and may not change the viewport at all: then lift by its size (~70 pt
      // from the bottom edge on a real iPad). The hub's `kbraw` diag shows what the device reports.
      const typing = /^(TEXTAREA|INPUT)$/.test((document.activeElement || {}).tagName || '');
      const bar = !open && typing && !document.body.classList.contains('phone');
      const px = open ? kb : bar ? Math.max(kb, 70) : 0;
      if (typing && kb !== lastRaw) { lastRaw = kb; diag('kbraw', { ih: innerHeight, vvh: Math.round(vv.height), vvt: Math.round(vv.offsetTop), kb }); }
      if (px === lastKb) return;
      lastKb = px;
      document.documentElement.style.setProperty('--kb', `${px}px`);
      document.body.classList.toggle('kb-open', open);
      document.body.classList.toggle('kb-bar', bar);
      if (open && vv.offsetTop) window.scrollTo(0, 0); // Safari scrolled the page up; the bar handles it now
      clearTimeout(resizeTimer); resizeTimer = setTimeout(() => {
        layout();
        // keyboard open: show the line you're typing on (the bottom of the terminal)
        const f = frames.get(currentSessionId());
        if (open && f) {
          f.term.scrollToBottom();
          // Claude Code keeps its own scroll position (mouse mode): bring it back to the bottom, where you type
          if (f.term.modes.mouseTrackingMode !== 'none') wheelLines(f, 60);
        }
        setTimeout(() => {
          const g = document.getElementById('grid').getBoundingClientRect(), k = document.getElementById('touchkeys').getBoundingClientRect();
          const fr = f && f.el.querySelector('.fterm').getBoundingClientRect();
          diag('kb', { open, ih: innerHeight, vvh: Math.round(vv.height), vvt: Math.round(vv.offsetTop), kb: px, sy: Math.round(scrollY),
            grid: [Math.round(g.top), Math.round(g.bottom)], keys: [Math.round(k.top), Math.round(k.bottom)], term: fr ? [Math.round(fr.top), Math.round(fr.bottom)] : null,
            rows: f ? f.term.rows : 0, meta: f ? `${f.meta.cols}x${f.meta.rows}` : '', buf: f ? f.term.buffer.active.type : '' });
        }, 400);
      }, 60);
    };
    vv.addEventListener('resize', onViewport);
    vv.addEventListener('scroll', onViewport);
    // the floating bar comes and goes with the focus, sometimes without a viewport event
    for (const ev of ['focusin', 'focusout']) addEventListener(ev, () => setTimeout(onViewport, 350), true);
  }

  layout();
  connect();
})();
