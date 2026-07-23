// preload.js — Secure context bridge between main and renderer
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('outfitAPI', {
  // Screen capture
  captureScreen: () => ipcRenderer.invoke('capture-screen'),

  // Clothing detection
  detectClothing: (imageData) => ipcRenderer.invoke('detect-clothing', imageData),

  // Product search
  searchProducts: (items) => ipcRenderer.invoke('search-products', items),

  // Settings
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (partial) => ipcRenderer.invoke('set-settings', partial),
  resetSettings: () => ipcRenderer.invoke('reset-settings'),
  getRegionInfo: () => ipcRenderer.invoke('get-region-info'),

  // Listeners
  onConfigUpdated: (callback) => ipcRenderer.on('config-updated', (_event, settings) => callback(settings)),
});

// Sidebar-specific APIs
contextBridge.exposeInMainWorld('sidebarAPI', {
  closeSidebar: () => ipcRenderer.send('close-sidebar'),
  openExternalLink: (url) => ipcRenderer.send('open-external-link', url),

  // Search a user-cropped region of the captured image
  searchCrop: (dataUrl) => ipcRenderer.invoke('analyze-crop', dataUrl),

  // Listen for results sent from main process
  onResults: (callback) => ipcRenderer.on('outfit-results', (_event, data) => callback(data)),
  onError: (callback) => ipcRenderer.on('outfit-error', (_event, err) => callback(err)),
  onLocalStatus: (callback) => ipcRenderer.on('local-status', (_event, status) => callback(status)),
  onWatchUpdate: (callback) => ipcRenderer.on('watch-update', (_event, data) => callback(data)),
  getWatchState: () => ipcRenderer.invoke('get-watch-state'),

  // Watch history
  getHistory: () => ipcRenderer.invoke('get-history'),
  getHistorySession: (id) => ipcRenderer.invoke('get-history-session', id),
  deleteHistorySession: (id) => ipcRenderer.invoke('delete-history-session', id),
  clearHistory: () => ipcRenderer.invoke('clear-history'),
  exportHistorySession: (id, format) => ipcRenderer.invoke('export-history-session', { id, format }),
  onShowHistory: (callback) => ipcRenderer.on('show-history', () => callback()),

  // Fetch latest results on load (handshake — covers race conditions)
  getLatestResults: () => ipcRenderer.invoke('get-latest-results'),
});
