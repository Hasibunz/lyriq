(() => {
  const SETTINGS_KEY = 'lyriq-settings';
  const ACCENTS = ['#7c5cff', '#1db954', '#ff4d6d', '#ff9f1c', '#00a6d6', '#ef4444'];

  // The little preview colors are fixed here so every card looks right whichever theme is active
  const THEMES = [
    { id: 'normal', name: 'Normal', preview: 'linear-gradient(135deg, #17161e 50%, #7c5cff 50%)' },
    { id: 'aero', name: 'Frutiger Aero', preview: 'linear-gradient(135deg, #46b7f5 0%, #ffffff 48%, #35b523 100%)' },
    { id: 'anime', name: 'Anime', preview: 'linear-gradient(135deg, #34185f 0%, #ff6fb5 62%, #9fe4ff 100%)' },
  ];

  const root = document.documentElement;

  function loadSettings() {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
    } catch {
      return {};
    }
  }
  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (err) {
      console.error('Could not save settings:', err);
    }
  }

  const settings = loadSettings();
  if (!THEMES.some((t) => t.id === settings.theme)) settings.theme = 'normal';

  const overlay = document.getElementById('settings-overlay');
  const themeBox = document.getElementById('themes');
  const swatchBox = document.getElementById('swatches');

  // ---------- open / close the popup (set up first, so it always works) ----------
  const open = () => overlay.classList.add('open');
  const close = () => overlay.classList.remove('open');

  document.getElementById('settings-btn').addEventListener('click', open);
  document.getElementById('settings-close').addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close(); // clicked the dark area, not the panel
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });

  // The accent that is on screen right now (a custom one, or the theme's own)
  function currentAccent() {
    return getComputedStyle(root).getPropertyValue('--accent').trim().toLowerCase();
  }

  // ---------- accent color ----------
  function markSelected() {
    const current = currentAccent();
    swatchBox.querySelectorAll('.swatch').forEach((el) => {
      el.classList.toggle('selected', el.dataset.color === current);
    });
  }

  function applyAccent(color) {
    root.style.setProperty('--accent', color);
    settings.accent = color;
    saveSettings();
    markSelected();
  }

  ACCENTS.forEach((color) => {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.dataset.color = color;
    b.style.background = color;
    b.title = color;
    b.addEventListener('click', () => applyAccent(color));
    swatchBox.appendChild(b);
  });

  // A free color picker for any other color
  const custom = document.createElement('input');
  custom.type = 'color';
  custom.id = 'custom-color';
  custom.title = 'Pick any color';
  custom.addEventListener('input', () => applyAccent(custom.value));
  swatchBox.appendChild(custom);

  function syncAccentUI() {
    // the color input only accepts #rrggbb, so ignore anything else
    const c = currentAccent();
    if (/^#[0-9a-f]{6}$/.test(c)) custom.value = c;
    markSelected();
  }

  // ---------- themes ----------
  function markTheme() {
    themeBox.querySelectorAll('.theme-card').forEach((el) => {
      el.classList.toggle('selected', el.dataset.id === settings.theme);
    });
  }

  function applyTheme(id) {
    root.dataset.theme = id;
    settings.theme = id;

    // each theme has its own accent, so drop any custom one
    delete settings.accent;
    root.style.removeProperty('--accent');

    saveSettings();
    markTheme();
    syncAccentUI();
  }

  THEMES.forEach((t) => {
    const card = document.createElement('button');
    card.className = 'theme-card';
    card.dataset.id = t.id;

    const prev = document.createElement('span');
    prev.className = 'prev';
    prev.style.background = t.preview;

    const name = document.createElement('span');
    name.textContent = t.name;

    card.append(prev, name);
    card.addEventListener('click', () => applyTheme(t.id));
    themeBox.appendChild(card);
  });

  // ---------- startup: show the saved theme + accent ----------
  root.dataset.theme = settings.theme;
  if (settings.accent) root.style.setProperty('--accent', settings.accent);
  markTheme();
  syncAccentUI();

  // ---------- background picture / video ----------
  const bgChoose = document.getElementById('bg-choose');
  const bgRemove = document.getElementById('bg-remove');
  const dimSlider = document.getElementById('bg-dim');
  const bgVideo = document.getElementById('bg-video');

  // The video never makes sound: it is muted and its volume is zero
  bgVideo.muted = true;
  bgVideo.defaultMuted = true;
  bgVideo.volume = 0;

  function stopVideo() {
    delete root.dataset.bgtype;
    bgVideo.pause();
    bgVideo.removeAttribute('src');
    delete bgVideo.dataset.src;
    bgVideo.load(); // lets go of the file
  }

  function applyBackground() {
    if (settings.background) {
      root.dataset.bg = '1';
      root.style.setProperty('--bg-dim', (settings.bgDim ?? 35) / 100);

      if (settings.bgType === 'video') {
        root.style.removeProperty('--bg-image');
        root.dataset.bgtype = 'video';
        if (bgVideo.dataset.src !== settings.background) {
          bgVideo.dataset.src = settings.background;
          bgVideo.src = settings.background;
        }
        bgVideo.muted = true;
        bgVideo.volume = 0;
        bgVideo.play().catch(() => {});
      } else {
        stopVideo();
        root.style.setProperty('--bg-image', `url("${settings.background}")`);
      }
    } else {
      stopVideo();
      root.style.removeProperty('--bg-image');
      root.style.removeProperty('--bg-dim');
      delete root.dataset.bg;
    }

    if (dimSlider) {
      dimSlider.value = settings.bgDim ?? 35;
      dimSlider.style.setProperty('--progress', (dimSlider.value / 80) * 100 + '%');
      dimSlider.disabled = !settings.background;
    }
  }

  if (bgChoose) {
    bgChoose.addEventListener('click', async () => {
      if (!window.api || !window.api.pickBackground) {
        console.error('pickBackground is missing: update main.js and preload.js, then restart the app');
        return;
      }
      const res = await window.api.pickBackground();
      if (!res) return; // cancelled
      if (res.error) {
        if (typeof toast === 'function') toast(res.error);
        return;
      }
      settings.background = res.url;
      settings.bgType = res.type; // 'image' or 'video'
      if (settings.bgDim == null) settings.bgDim = 35;
      saveSettings();
      applyBackground();
    });
  }

  if (bgRemove) {
    bgRemove.addEventListener('click', () => {
      delete settings.background;
      delete settings.bgType;
      saveSettings();
      applyBackground(); // releases the video file first
      setTimeout(() => {
        if (window.api && window.api.removeBackground) window.api.removeBackground();
      }, 300);
    });
  }

  if (dimSlider) {
    dimSlider.addEventListener('input', () => {
      settings.bgDim = Number(dimSlider.value);
      root.style.setProperty('--bg-dim', settings.bgDim / 100);
      dimSlider.style.setProperty('--progress', (dimSlider.value / 80) * 100 + '%');
      saveSettings();
    });
  }

  // save power: pause the video while the window is minimized or hidden
  document.addEventListener('visibilitychange', () => {
    if (settings.bgType !== 'video' || !settings.background) return;
    if (document.hidden) bgVideo.pause();
    else bgVideo.play().catch(() => {});
  });

  applyBackground();

  // ---------- compact mode (thin panel on the left) ----------
  const compactBtn = document.getElementById('compact-toggle');

  function applyCompact(on) {
    root.classList.toggle('compact', on);
    compactBtn.classList.toggle('on', on);
    compactBtn.title = on ? 'Back to the full layout' : 'Thin panel on the left (shows more background)';
  }

  compactBtn.addEventListener('click', () => {
    settings.compact = !root.classList.contains('compact');
    saveSettings();
    applyCompact(settings.compact);
  });

  applyCompact(!!settings.compact);

  // ---------- download folder ----------
  const dlPath = document.getElementById('dl-path');
  const dlReset = document.getElementById('dl-reset');

  function showDownloadDir(info) {
    if (!info) return;
    dlPath.textContent = info.dir + (info.isDefault ? '  (default)' : '');
    dlReset.disabled = info.isDefault;
  }

  if (window.api && window.api.getDownloadDir) window.api.getDownloadDir().then(showDownloadDir);

  document.getElementById('dl-choose').addEventListener('click', async () => {
    if (!window.api || !window.api.pickDownloadDir) {
      console.error('pickDownloadDir is missing: update main.js and preload.js, then restart the app');
      return;
    }
    const res = await window.api.pickDownloadDir();
    if (!res) return; // cancelled
    if (res.error) {
      if (typeof toast === 'function') toast(res.error);
      return;
    }
    showDownloadDir(res);
    if (typeof toast === 'function') toast('New downloads will go to that folder');
  });

  document.getElementById('dl-open').addEventListener('click', () => {
    if (window.api && window.api.openDownloadDir) window.api.openDownloadDir();
  });

  dlReset.addEventListener('click', async () => {
    if (window.api && window.api.resetDownloadDir) showDownloadDir(await window.api.resetDownloadDir());
  });

  // ---------- developer tools ----------
  document.getElementById('devtools-btn').addEventListener('click', () => {
    window.api.toggleDevTools();
  });

  // ---------- reset all data (needs two clicks) ----------
  const resetBtn = document.getElementById('reset-all');
  let armed = false;
  let timer;

  resetBtn.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      resetBtn.textContent = 'Click again to confirm';
      timer = setTimeout(() => {
        armed = false;
        resetBtn.textContent = 'Reset all data';
      }, 3000);
      return;
    }
    clearTimeout(timer);
    [
      'lyriq-library',
      'lyriq-playlists',
      'lyriq-eq',
      'hasiplayer-eq',
      'lyriq-playmode',
      'lyriq-lyrics-open',
      'lyriq-history',
      'lyriq-dismissed',
    ].forEach((k) => localStorage.removeItem(k));
    if (window.api && window.api.clearCovers) window.api.clearCovers(); // deletes the saved song pictures
    if (window.api && window.api.clearLyrics) window.api.clearLyrics(); // deletes the saved lyrics
    location.reload(); // restart the page with everything empty
  });
})();