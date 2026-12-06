const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notchAPI', {
  // Initial state & persistence
  getInitialState: () => ipcRenderer.invoke('state:get'),
  saveSettings: (partial) => ipcRenderer.invoke('settings:save', partial),
  saveTodos: (todos) => ipcRenderer.invoke('todos:save', todos),

  // Notch expansion / interaction state
  setExpanded: (expanded, reason) => ipcRenderer.send('notch:set-expanded', { expanded, reason }),
  setPinned: (pinned) => ipcRenderer.send('notch:set-pinned', pinned),
  setAlertActive: (active) => ipcRenderer.send('notch:set-alert-active', active),
  setInputFocused: (focused) => ipcRenderer.send('notch:set-input-focused', focused),

  // Media controls
  mediaCommand: (cmd) => ipcRenderer.send('media:command', cmd),
  fetchArtwork: (title, artist) => ipcRenderer.invoke('media:artwork', { title, artist }),

  // App controls
  quitApp: () => ipcRenderer.send('app:quit'),

  // Listeners from main process
  onMediaUpdate: (cb) => ipcRenderer.on('media:update', (_e, data) => cb(data)),
  onExpandState: (cb) => ipcRenderer.on('notch:expand-state', (_e, data) => cb(data)),
  onClosing: (cb) => ipcRenderer.on('notch:closing', () => cb()),
  onSettingsUpdate: (cb) => ipcRenderer.on('settings:update', (_e, data) => cb(data)),
  onOpenTab: (cb) => ipcRenderer.on('notch:open-tab', (_e, tab) => cb(tab)),
  onFullscreenChange: (cb) => ipcRenderer.on('notch:fullscreen', (_e, isFs) => cb(isFs)),
  onTriggerHoverProgress: (cb) => ipcRenderer.on('notch:trigger-progress', (_e, progress) => cb(progress))
});
