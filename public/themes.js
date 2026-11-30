/* Claude Grid color themes.
 * Each theme sets the terminal palette plus a few interface colors; everything
 * else (buttons, highlights, headers) is derived from these in style.css. */
(function () {
  const T = (family, name, desc, ui, term) => ({ family, name, desc, ui, term });

  const THEMES = {
    // ---------------- light ----------------
    'claude-light': T('light', 'Claude Light', 'High contrast — best in bright sun',
      { bg: '#e9ecf0', panel: '#ffffff', line: '#c3c9d2', muted: '#47505c', working: '#1a5fd8', needs: '#e05300', done: '#10803d' },
      { background: '#ffffff', foreground: '#0d1117', cursor: '#0d1117', selectionBackground: '#b6d4fe',
        black: '#24292f', red: '#c21d2a', green: '#0f6b2e', yellow: '#7a4d00', blue: '#0757c2', magenta: '#7438d1', cyan: '#0e6f78', white: '#6e7781',
        brightBlack: '#4f5761', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#8a5a00', brightBlue: '#1a6fe0', brightMagenta: '#8a4fe0', brightCyan: '#167f8a', brightWhite: '#3d444d' }),

    'paper': T('light', 'Paper', 'Warm sepia, soft on the eyes for long reading',
      { panel: '#ebe1c9', line: '#d3c5a3', muted: '#6b5d48', working: '#2f5f8f', needs: '#b54a00', done: '#3f7a20' },
      { background: '#f4ecd8', foreground: '#2f271e', cursor: '#2f271e', selectionBackground: '#e0d0a8',
        black: '#3b3228', red: '#b3261e', green: '#4f7a28', yellow: '#8a6100', blue: '#2f5f8f', magenta: '#7a3e8a', cyan: '#2b7a78', white: '#6e604c',
        brightBlack: '#5c5040', brightRed: '#c8382c', brightGreen: '#5e8f30', brightYellow: '#a37300', brightBlue: '#3b72a8', brightMagenta: '#8f4fa0', brightCyan: '#33908d', brightWhite: '#3b3228' }),

    'solarized-light': T('light', 'Solarized Light', 'Classic low-glare palette',
      { panel: '#eee8d5', line: '#d6cfb8', muted: '#586e75', working: '#268bd2', needs: '#cb4b16', done: '#5f7a00' },
      { background: '#fdf6e3', foreground: '#3c4f57', cursor: '#3c4f57', selectionBackground: '#e4ddc8',
        black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#657b83',
        brightBlack: '#586e75', brightRed: '#cb4b16', brightGreen: '#6c7c00', brightYellow: '#946f00', brightBlue: '#1f6fae', brightMagenta: '#6c71c4', brightCyan: '#1f8079', brightWhite: '#002b36' }),

    'gruvbox-light': T('light', 'Gruvbox Light', 'Retro, warm and gentle',
      { panel: '#f2e5bc', line: '#d5c4a1', muted: '#665c54', working: '#076678', needs: '#af3a03', done: '#79740e' },
      { background: '#fbf1c7', foreground: '#282828', cursor: '#282828', selectionBackground: '#ebdbb2',
        black: '#3c3836', red: '#cc241d', green: '#98971a', yellow: '#b57614', blue: '#458588', magenta: '#b16286', cyan: '#689d6a', white: '#7c6f64',
        brightBlack: '#928374', brightRed: '#9d0006', brightGreen: '#79740e', brightYellow: '#b57614', brightBlue: '#076678', brightMagenta: '#8f3f71', brightCyan: '#427b58', brightWhite: '#3c3836' }),

    'catppuccin-latte': T('light', 'Catppuccin Latte', 'Soft pastels',
      { panel: '#e6e9ef', line: '#ccd0da', muted: '#5c5f77', working: '#1e66f5', needs: '#fe640b', done: '#40a02b' },
      { background: '#eff1f5', foreground: '#4c4f69', cursor: '#4c4f69', selectionBackground: '#ccd0da',
        black: '#5c5f77', red: '#d20f39', green: '#40a02b', yellow: '#df8e1d', blue: '#1e66f5', magenta: '#ea76cb', cyan: '#179299', white: '#acb0be',
        brightBlack: '#6c6f85', brightRed: '#d20f39', brightGreen: '#40a02b', brightYellow: '#df8e1d', brightBlue: '#1e66f5', brightMagenta: '#ea76cb', brightCyan: '#179299', brightWhite: '#bcc0cc' }),

    'github-light': T('light', 'GitHub Light', 'Clean and neutral',
      { panel: '#f6f8fa', line: '#d0d7de', muted: '#59636e', working: '#0969da', needs: '#bc4c00', done: '#1a7f37' },
      { background: '#ffffff', foreground: '#1f2328', cursor: '#1f2328', selectionBackground: '#b6d4fe',
        black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#4d2d00', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
        brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f' }),

    // ---------------- dark ----------------
    'claude-dark': T('dark', 'Claude Dark', 'The original',
      { bg: '#0e1013', panel: '#16191e', line: '#262a31', muted: '#7d8590', working: '#4c8dff', needs: '#ff8a1f', done: '#2fbf71' },
      { background: '#0b0d10', foreground: '#d7dae0', cursor: '#d7dae0', selectionBackground: '#3a4250' }),

    'nord': T('dark', 'Nord', 'Calm arctic blues, low contrast glare',
      { panel: '#3b4252', line: '#434c5e', muted: '#9aa3b5', working: '#88c0d0', needs: '#d08770', done: '#a3be8c' },
      { background: '#2e3440', foreground: '#d8dee9', cursor: '#d8dee9', selectionBackground: '#4c566a',
        black: '#3b4252', red: '#bf616a', green: '#a3be8c', yellow: '#ebcb8b', blue: '#81a1c1', magenta: '#b48ead', cyan: '#88c0d0', white: '#e5e9f0',
        brightBlack: '#616e88', brightRed: '#bf616a', brightGreen: '#a3be8c', brightYellow: '#ebcb8b', brightBlue: '#81a1c1', brightMagenta: '#b48ead', brightCyan: '#8fbcbb', brightWhite: '#eceff4' }),

    'tokyo-night': T('dark', 'Tokyo Night', 'Deep blue night, popular for coding',
      { panel: '#16161e', line: '#292e42', muted: '#8089b3', working: '#7aa2f7', needs: '#ff9e64', done: '#9ece6a' },
      { background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', selectionBackground: '#33467c',
        black: '#15161e', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68', blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
        brightBlack: '#565f89', brightRed: '#f7768e', brightGreen: '#9ece6a', brightYellow: '#e0af68', brightBlue: '#7aa2f7', brightMagenta: '#bb9af7', brightCyan: '#7dcfff', brightWhite: '#c0caf5' }),

    'catppuccin-mocha': T('dark', 'Catppuccin Mocha', 'Soft pastels on dark',
      { panel: '#181825', line: '#313244', muted: '#9399b2', working: '#89b4fa', needs: '#fab387', done: '#a6e3a1' },
      { background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', selectionBackground: '#45475a',
        black: '#45475a', red: '#f38ba8', green: '#a6e3a1', yellow: '#f9e2af', blue: '#89b4fa', magenta: '#f5c2e7', cyan: '#94e2d5', white: '#bac2de',
        brightBlack: '#585b70', brightRed: '#f38ba8', brightGreen: '#a6e3a1', brightYellow: '#f9e2af', brightBlue: '#89b4fa', brightMagenta: '#f5c2e7', brightCyan: '#94e2d5', brightWhite: '#a6adc8' }),

    'gruvbox-dark': T('dark', 'Gruvbox Dark', 'Retro, warm and easy on the eyes',
      { panel: '#32302f', line: '#45403d', muted: '#a89984', working: '#83a598', needs: '#fe8019', done: '#b8bb26' },
      { background: '#282828', foreground: '#ebdbb2', cursor: '#ebdbb2', selectionBackground: '#504945',
        black: '#282828', red: '#cc241d', green: '#98971a', yellow: '#d79921', blue: '#458588', magenta: '#b16286', cyan: '#689d6a', white: '#a89984',
        brightBlack: '#928374', brightRed: '#fb4934', brightGreen: '#b8bb26', brightYellow: '#fabd2f', brightBlue: '#83a598', brightMagenta: '#d3869b', brightCyan: '#8ec07c', brightWhite: '#ebdbb2' }),

    'solarized-dark': T('dark', 'Solarized Dark', 'Classic low-glare palette',
      { panel: '#073642', line: '#0d4654', muted: '#93a1a1', working: '#268bd2', needs: '#cb4b16', done: '#859900' },
      { background: '#002b36', foreground: '#c5cfcf', cursor: '#c5cfcf', selectionBackground: '#0d4654',
        black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#eee8d5',
        brightBlack: '#586e75', brightRed: '#cb4b16', brightGreen: '#93a51a', brightYellow: '#c99a10', brightBlue: '#4aa0e0', brightMagenta: '#6c71c4', brightCyan: '#3bbcb2', brightWhite: '#fdf6e3' }),

    'dracula': T('dark', 'Dracula', 'Vivid colors on dark purple',
      { panel: '#21222c', line: '#44475a', muted: '#8f97c4', working: '#8be9fd', needs: '#ffb86c', done: '#50fa7b' },
      { background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', selectionBackground: '#44475a',
        black: '#21222c', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c', blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd', white: '#f8f8f2',
        brightBlack: '#6272a4', brightRed: '#ff6e6e', brightGreen: '#69ff94', brightYellow: '#ffffa5', brightBlue: '#d6acff', brightMagenta: '#ff92df', brightCyan: '#a4ffff', brightWhite: '#ffffff' }),

    'one-dark': T('dark', 'One Dark', 'Balanced, from the Atom editor',
      { panel: '#21252b', line: '#3a3f4b', muted: '#8b919c', working: '#61afef', needs: '#d19a66', done: '#98c379' },
      { background: '#282c34', foreground: '#abb2bf', cursor: '#abb2bf', selectionBackground: '#3e4451',
        black: '#282c34', red: '#e06c75', green: '#98c379', yellow: '#e5c07b', blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#abb2bf',
        brightBlack: '#5c6370', brightRed: '#e06c75', brightGreen: '#98c379', brightYellow: '#e5c07b', brightBlue: '#61afef', brightMagenta: '#c678dd', brightCyan: '#56b6c2', brightWhite: '#ffffff' }),
  };

  const DEFAULTS = { light: 'claude-light', dark: 'claude-dark' };

  function prefs() {
    return {
      mode: localStorage.getItem('cg-theme') || 'auto',             // auto | light | dark
      light: localStorage.getItem('cg-theme-light') || DEFAULTS.light,
      dark: localStorage.getItem('cg-theme-dark') || DEFAULTS.dark,
      // phones: 11 px by default so Claude's screen gets a few more columns
      fontSize: Number(localStorage.getItem('cg-font-size')) || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600 ? 11 : 12),
    };
  }

  function current() {
    const p = prefs();
    const family = p.mode === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : p.mode;
    const id = THEMES[p[family]] ? p[family] : DEFAULTS[family];
    return { id, family, theme: THEMES[id], prefs: p };
  }

  // write the theme's colors into CSS variables on <html>
  function applyVars() {
    const { theme, family, id } = current();
    const r = document.documentElement;
    const u = theme.ui, t = theme.term;
    r.dataset.theme = family;
    r.dataset.themeId = id;
    const set = (k, v) => (v ? r.style.setProperty(k, v) : r.style.removeProperty(k));
    set('--term-bg', t.background);
    set('--text', u.text || t.foreground);
    set('--panel', u.panel);
    set('--line', u.line);
    set('--muted', u.muted);
    set('--working', u.working);
    set('--needs', u.needs);
    set('--done', u.done);
    set('--bg', u.bg || null); // otherwise derived in CSS
    // iPad/iPhone home-screen app: the system bar above the page (clock, battery) takes this
    // color, so it matches the top bar in every theme, light or dark.
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta); }
    meta.content = u.panel || t.background;
    return current();
  }

  window.CG_THEMES = { THEMES, DEFAULTS, prefs, current, applyVars };
})();
