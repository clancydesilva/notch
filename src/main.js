const { app, BrowserWindow, ipcMain, screen, Tray, Menu, globalShortcut, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const https = require('https');
const { spawn } = require('child_process');

// Avoid noisy Chromium GPU cache warnings on Windows
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

// Single instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.showInactive();
      mainWindow.moveTop();
      setNotchExpanded(true, 'tray');
    }
  });
}

const DEFAULT_SETTINGS = {
  settingsVersion: 3,
  activationMode: 'hover', // 'hover' | 'click' | 'hotkey'
  triggerWidth: 65,        // thin & long: 65px wide (+20px each side from 25px)
  triggerHeight: 5,        // 5px tall flush at top edge
  triggerOffsetX: 0,       // horizontal offset from top-center (-500..500)
  hoverDelayMs: 180,       // dwell ms before opening (0..1500)
  closeBufferPx: 5,        // extra px around expanded border before immediate collapse
  glassOpacity: 88,        // expanded liquid glass darkness/opacity (30..100%)
  showTriggerPreview: false,
  hotkey: 'Alt+Space',
  hideInFullscreen: true,
  launchAtStartup: true,
  // Pomodoro
  pomoFocusMin: 25,
  pomoShortBreakMin: 5,
  pomoLongBreakMin: 15,
  pomoRoundsBeforeLong: 4,
  pomoAutoStartNext: false,
  pomoSoundEnabled: true,
  // To-Do
  todoSoundEnabled: true
};

const EXPANDED_WIDTH = 432;
const EXPANDED_HEIGHT = 184;
// Extra transparent headroom around the expanded card so bouncy spring overshoot never clips
const EXPANDED_WIN_W = 464;
const EXPANDED_WIN_H = 208;

let mainWindow = null;
let tray = null;
let mediaProcess = null;
let mediaCmdFile = null;
let cursorInterval = null;

let settings = { ...DEFAULT_SETTINGS };
let todos = [];
let lastMediaState = { hasMedia: false, isFullscreen: false };
let isFullscreen = false;

// Interaction state
let isExpanded = false;
let isPinned = false;
let hasActiveAlert = false;
let isInputFocused = false;
let hoverStartTime = null;
let cursorEnteredExpanded = false;
let lastClickThrough = true;
let registeredHotkey = null;
let opacityRestoreTimer = null;
let collapseAnimTimer = null;
let isClosingAnim = false;
const artworkCache = new Map();
const MAX_ARTWORK_CACHE = 100;

function getScriptPath(fileName) {
  return app.isPackaged
    ? path.join(process.resourcesPath, fileName)
    : path.join(__dirname, fileName);
}

function applyStartupSetting() {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: !!settings.launchAtStartup,
      path: process.execPath
    });
  } catch (e) {
    console.error('Failed to update Windows startup setting:', e);
  }
}

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function getTodosPath() {
  return path.join(app.getPath('userData'), 'todos.json');
}

function loadPersistedData() {
  try {
    if (fs.existsSync(getSettingsPath())) {
      const raw = JSON.parse(fs.readFileSync(getSettingsPath(), 'utf8'));
      settings = { ...DEFAULT_SETTINGS, ...raw };
      // Upgrade older settings to new width / buffer defaults
      if (!raw.settingsVersion || raw.settingsVersion < 3) {
        settings.settingsVersion = 3;
        settings.triggerWidth = DEFAULT_SETTINGS.triggerWidth;
        settings.triggerHeight = DEFAULT_SETTINGS.triggerHeight;
        settings.closeBufferPx = DEFAULT_SETTINGS.closeBufferPx;
        saveSettingsToDisk();
      }
    }
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
  try {
    if (fs.existsSync(getTodosPath())) {
      const raw = JSON.parse(fs.readFileSync(getTodosPath(), 'utf8'));
      if (Array.isArray(raw)) todos = raw;
    }
  } catch (e) {
    console.error('Failed to load todos:', e);
  }
}

function saveSettingsToDisk() {
  try {
    fs.writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
}

function saveTodosToDisk() {
  try {
    fs.writeFileSync(getTodosPath(), JSON.stringify(todos, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to save todos:', e);
  }
}

function getAnchorCenterX() {
  const display = screen.getPrimaryDisplay();
  const centerX = display.bounds.x + Math.round(display.bounds.width / 2) + (settings.triggerOffsetX || 0);
  const minX = display.bounds.x + Math.round(EXPANDED_WIN_W / 2);
  const maxX = display.bounds.x + display.bounds.width - Math.round(EXPANDED_WIN_W / 2);
  return Math.max(minX, Math.min(maxX, centerX));
}

function applyWindowShape() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (isExpanded) {
    mainWindow.setShape([]);
  } else {
    const w = Math.max(1, Math.round(settings.triggerWidth || 65));
    const h = Math.max(1, Math.round(settings.triggerHeight || 5));
    mainWindow.setShape([{ x: 0, y: 0, width: w, height: h }]);
  }
}

function positionWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const centerX = getAnchorCenterX();
  const w = isExpanded ? EXPANDED_WIN_W : Math.max(1, Math.round(settings.triggerWidth || 65));
  const h = isExpanded ? EXPANDED_WIN_H : Math.max(1, Math.round(settings.triggerHeight || 5));
  const x = Math.round(centerX - w / 2);
  const y = display.bounds.y;
  mainWindow.setBounds({ x, y, width: w, height: h });
  applyWindowShape();
}

function setClickThrough(ignore) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (lastClickThrough === ignore) return;
  lastClickThrough = ignore;
  if (ignore) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    mainWindow.setIgnoreMouseEvents(false);
  }
}

function setNotchExpanded(expanded, reason = 'auto') {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  if (expanded) {
    const wasClosing = isClosingAnim;
    if (collapseAnimTimer) {
      clearTimeout(collapseAnimTimer);
      collapseAnimTimer = null;
      isClosingAnim = false;
    }
    if (isExpanded && !wasClosing && reason !== 'force') return;
    isExpanded = true;
    hoverStartTime = null;

    if (opacityRestoreTimer) {
      clearTimeout(opacityRestoreTimer);
      opacityRestoreTimer = null;
    }

    // Hide during the 1-frame bounds resize, then show and let CSS spring pop-in play cleanly
    mainWindow.setOpacity(0);
    cursorEnteredExpanded = (reason === 'hover' || reason === 'click');
    mainWindow.webContents.send('notch:expand-state', { expanded: true, pinned: isPinned, reason });
    positionWindow();
    setClickThrough(false);
    if (reason === 'hotkey' || reason === 'tray' || reason === 'alert') {
      mainWindow.showInactive();
      mainWindow.moveTop();
    }

    opacityRestoreTimer = setTimeout(() => {
      opacityRestoreTimer = null;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setOpacity(1);
      }
    }, 28);
  } else {
    if (!isExpanded || isClosingAnim) return;
    isClosingAnim = true;
    hoverStartTime = null;
    isPinned = false;
    isInputFocused = false;
    cursorEnteredExpanded = false;
    setClickThrough(true);

    // Play smooth pop-out animation in renderer first, then shrink window bounds invisibly
    mainWindow.webContents.send('notch:closing');
    collapseAnimTimer = setTimeout(() => {
      collapseAnimTimer = null;
      isClosingAnim = false;
      isExpanded = false;
      if (!mainWindow || mainWindow.isDestroyed()) return;

      if (opacityRestoreTimer) {
        clearTimeout(opacityRestoreTimer);
        opacityRestoreTimer = null;
      }
      mainWindow.setOpacity(0);
      mainWindow.webContents.send('notch:expand-state', { expanded: false, pinned: false, reason });
      positionWindow();

      opacityRestoreTimer = setTimeout(() => {
        opacityRestoreTimer = null;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setOpacity(1);
        }
      }, 28);
    }, 180);
  }
}

function registerGlobalHotkey() {
  if (registeredHotkey) {
    try { globalShortcut.unregister(registeredHotkey); } catch {}
    registeredHotkey = null;
  }
  const accel = (settings.hotkey || '').trim();
  if (!accel) return;
  try {
    const ok = globalShortcut.register(accel, () => {
      setNotchExpanded(!isExpanded, 'hotkey');
    });
    if (ok) registeredHotkey = accel;
  } catch (e) {
    console.warn('Could not register hotkey:', accel, e.message);
  }
}

function startCursorWatcher() {
  if (cursorInterval) clearInterval(cursorInterval);

  cursorInterval = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (isClosingAnim) return;
    if (settings.hideInFullscreen && isFullscreen && !hasActiveAlert) return;

    const cursor = screen.getCursorScreenPoint();
    const display = screen.getPrimaryDisplay();
    const centerX = getAnchorCenterX();

    const halfW = Math.max(1, settings.triggerWidth) / 2;
    const trigH = Math.max(1, settings.triggerHeight);

    const inTrigger =
      cursor.x >= centerX - halfW &&
      cursor.x <= centerX + halfW &&
      cursor.y >= display.bounds.y &&
      cursor.y <= display.bounds.y + trigH;

    if (!isExpanded) {
      if (settings.activationMode === 'click') {
        setClickThrough(!inTrigger);
        return;
      }

      setClickThrough(true);

      if (settings.activationMode === 'hover') {
        if (inTrigger) {
          if (hoverStartTime === null) {
            hoverStartTime = Date.now();
          }
          const elapsed = Date.now() - hoverStartTime;
          const delay = Math.max(0, settings.hoverDelayMs);
          const progress = delay === 0 ? 1 : Math.min(1, elapsed / delay);
          mainWindow.webContents.send('notch:trigger-progress', progress);
          if (elapsed >= delay) {
            mainWindow.webContents.send('notch:trigger-progress', 0);
            setNotchExpanded(true, 'hover');
          }
        } else if (hoverStartTime !== null) {
          hoverStartTime = null;
          mainWindow.webContents.send('notch:trigger-progress', 0);
        }
      }
    } else {
      // Expanded: keep open while inside the fixed 432x184 card border + closeBufferPx (default 5px).
      // The instant mouse leaves that buffered border, immediately collapse with 0ms delay!
      const buf = Math.max(0, settings.closeBufferPx ?? 5);
      const cardHalfW = (EXPANDED_WIDTH / 2) + buf;
      const cardBottom = display.bounds.y + EXPANDED_HEIGHT + buf;

      const inExpandedCard =
        cursor.x >= centerX - cardHalfW &&
        cursor.x <= centerX + cardHalfW &&
        cursor.y >= display.bounds.y &&
        cursor.y <= cardBottom;

      setClickThrough(!inExpandedCard);

      if (inExpandedCard) {
        cursorEnteredExpanded = true;
        return;
      }

      if (isPinned || hasActiveAlert || isInputFocused) {
        return;
      }

      // Immediately collapse once cursor moves outside the +5px buffered border
      if (cursorEnteredExpanded) {
        setNotchExpanded(false, 'leave');
      }
    }
  }, 25);
}

function startMediaBridge() {
  const scriptPath = getScriptPath('media-bridge.ps1');
  mediaCmdFile = path.join(os.tmpdir(), `notch-lite-cmd-${process.pid}.txt`);
  try { if (fs.existsSync(mediaCmdFile)) fs.unlinkSync(mediaCmdFile); } catch {}

  mediaProcess = spawn('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-WindowStyle', 'Hidden',
    '-File', scriptPath,
    '-CmdFile', mediaCmdFile
  ], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });

  let buffer = '';
  mediaProcess.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).replace(/^\uFEFF/, '').trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        const data = JSON.parse(line);
        lastMediaState = data;
        const newFs = !!data.isFullscreen;
        if (newFs !== isFullscreen) {
          isFullscreen = newFs;
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('notch:fullscreen', isFullscreen);
            if (isFullscreen && settings.hideInFullscreen && isExpanded && !hasActiveAlert) {
              setNotchExpanded(false, 'fullscreen');
            }
          }
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('media:update', data);
        }
      } catch (err) {
        console.error('[MediaBridge] JSON parse error:', err.message);
      }
    }
  });

  mediaProcess.stderr.on('data', (chunk) => {
    const msg = chunk.toString('utf8').trim();
    if (msg) console.error('[MediaBridge stderr]', msg);
  });

  mediaProcess.on('exit', () => {
    mediaProcess = null;
  });
}

function createTrayIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="2" y="10" width="28" height="12" rx="6" fill="#09090b" stroke="#ffffff" stroke-width="2.2"/>
    <circle cx="11" cy="16" r="2.5" fill="#22c55e"/>
    <rect x="17" y="13.5" width="7" height="5" rx="2.5" fill="#ffffff" opacity="0.85"/>
  </svg>`;
  const img = nativeImage.createFromDataURL('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'));
  tray = new Tray(img.resize({ width: 16, height: 16 }));
  tray.setToolTip('NotchLite');

  const updateTrayMenu = () => {
    const contextMenu = Menu.buildFromTemplate([
      {
        label: isExpanded ? 'Collapse Notch' : 'Expand Notch',
        click: () => setNotchExpanded(!isExpanded, 'tray')
      },
      {
        label: 'Sensitivity & Settings',
        click: () => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          isPinned = true;
          setNotchExpanded(true, 'tray');
          mainWindow.webContents.send('notch:open-tab', 'settings');
        }
      },
      {
        label: 'Launch at Windows Startup',
        type: 'checkbox',
        checked: !!settings.launchAtStartup,
        click: (menuItem) => {
          settings.launchAtStartup = !!menuItem.checked;
          saveSettingsToDisk();
          applyStartupSetting();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('settings:update', settings);
          }
        }
      },
      { type: 'separator' },
      {
        label: 'Quit NotchLite',
        click: () => app.quit()
      }
    ]);
    tray.setContextMenu(contextMenu);
  };

  updateTrayMenu();
  tray.on('click', () => {
    setNotchExpanded(!isExpanded, 'tray');
    updateTrayMenu();
  });
  tray.on('right-click', updateTrayMenu);
}

function stripWin32WindowFrame(win) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    const buf = win.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? buf.readBigInt64LE(0).toString() : buf.readInt32LE(0).toString();
    const scriptPath = getScriptPath('strip-frame.ps1');
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-WindowStyle', 'Hidden',
      '-File', scriptPath,
      '-Hwnd', hwnd
    ], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    child.stderr.on('data', (d) => {
      const msg = d.toString('utf8').trim();
      if (msg) console.error('[FrameStrip stderr]', msg);
    });
  } catch (e) {
    console.error('[FrameStrip error]', e);
  }
}

function createWindow() {
  const display = screen.getPrimaryDisplay();
  const centerX = getAnchorCenterX();
  const initW = Math.max(1, Math.round(settings.triggerWidth || 65));
  const initH = Math.max(1, Math.round(settings.triggerHeight || 5));

  mainWindow = new BrowserWindow({
    x: Math.round(centerX - initW / 2),
    y: display.bounds.y,
    width: initW,
    height: initH,
    minWidth: 1,
    minHeight: 1,
    title: '',
    type: 'toolbar',
    frame: false,
    thickFrame: false,
    transparent: true,
    roundedCorners: false,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.setMenu(null);

  mainWindow.once('ready-to-show', () => {
    stripWin32WindowFrame(mainWindow);
    applyWindowShape();
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.showInactive();
    mainWindow.moveTop();
  });

  mainWindow.on('blur', () => {
    applyWindowShape();
  });

  mainWindow.setIgnoreMouseEvents(true, { forward: true });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  screen.on('display-metrics-changed', positionWindow);
  screen.on('display-added', positionWindow);
  screen.on('display-removed', positionWindow);
}

function cacheArtwork(key, val) {
  if (artworkCache.size >= MAX_ARTWORK_CACHE) {
    const firstKey = artworkCache.keys().next().value;
    artworkCache.delete(firstKey);
  }
  artworkCache.set(key, val);
}

function fetchItunesArtwork(title, artist) {
  const key = `${title}|${artist}`;
  if (artworkCache.has(key)) return Promise.resolve(artworkCache.get(key));
  const query = encodeURIComponent(`${title} ${artist}`.trim());
  if (!query) return Promise.resolve(null);

  return new Promise((resolve) => {
    const url = `https://itunes.apple.com/search?term=${query}&entity=song&limit=1`;
    const req = https.get(url, { timeout: 4000 }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          const art = parsed?.results?.[0]?.artworkUrl100?.replace('100x100', '300x300') || null;
          cacheArtwork(key, art);
          resolve(art);
        } catch {
          cacheArtwork(key, null);
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

// IPC handlers
ipcMain.handle('state:get', () => ({
  settings,
  todos,
  media: lastMediaState,
  isFullscreen
}));

ipcMain.handle('settings:save', (_e, partial) => {
  const prevOffset = settings.triggerOffsetX;
  const prevW = settings.triggerWidth;
  const prevH = settings.triggerHeight;
  const prevHotkey = settings.hotkey;
  const prevStartup = settings.launchAtStartup;
  settings = { ...settings, ...partial };
  saveSettingsToDisk();
  if (settings.triggerOffsetX !== prevOffset || settings.triggerWidth !== prevW || settings.triggerHeight !== prevH) {
    positionWindow();
  }
  if (settings.hotkey !== prevHotkey) {
    registerGlobalHotkey();
  }
  if (settings.launchAtStartup !== prevStartup) {
    applyStartupSetting();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('settings:update', settings);
  }
  return settings;
});

ipcMain.handle('todos:save', (_e, newTodos) => {
  if (Array.isArray(newTodos)) {
    todos = newTodos;
    saveTodosToDisk();
  }
  return todos;
});

ipcMain.handle('media:artwork', async (_e, { title, artist }) => {
  return fetchItunesArtwork(title, artist);
});

ipcMain.on('notch:set-expanded', (_e, { expanded, reason }) => {
  setNotchExpanded(!!expanded, reason || 'renderer');
});

ipcMain.on('notch:set-pinned', (_e, pinned) => {
  isPinned = !!pinned;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('notch:expand-state', { expanded: isExpanded, pinned: isPinned, reason: 'pin' });
  }
});

ipcMain.on('notch:set-alert-active', (_e, active) => {
  hasActiveAlert = !!active;
  if (hasActiveAlert) {
    setNotchExpanded(true, 'alert');
  }
});

ipcMain.on('notch:set-input-focused', (_e, focused) => {
  isInputFocused = !!focused;
});

ipcMain.on('media:command', (_e, cmd) => {
  if (mediaCmdFile && cmd) {
    try {
      fs.appendFileSync(mediaCmdFile, String(cmd).trim() + '\n', 'utf8');
    } catch {}
  }
});

ipcMain.on('app:quit', () => {
  app.quit();
});

app.whenReady().then(() => {
  if (!gotLock) return;
  loadPersistedData();
  applyStartupSetting();
  createWindow();
  createTrayIcon();
  registerGlobalHotkey();
  startMediaBridge();
  startCursorWatcher();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (cursorInterval) clearInterval(cursorInterval);
  if (opacityRestoreTimer) clearTimeout(opacityRestoreTimer);
  if (collapseAnimTimer) clearTimeout(collapseAnimTimer);
  if (mediaProcess) {
    try { if (mediaCmdFile) fs.appendFileSync(mediaCmdFile, 'quit\n', 'utf8'); } catch {}
    setTimeout(() => {
      if (mediaProcess) {
        try { mediaProcess.kill(); } catch {}
      }
      try { if (mediaCmdFile && fs.existsSync(mediaCmdFile)) fs.unlinkSync(mediaCmdFile); } catch {}
    }, 250);
  }
});
