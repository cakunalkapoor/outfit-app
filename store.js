// store.js — Settings persistence for Outfit Detector
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const USERDATA = app.getPath('userData');
const STORE_PATH = path.join(USERDATA, 'outfit-settings.json');

const DEFAULTS = {
  hotkey: 'CommandOrControl+Alt+O',
  sidebarWidth: 400,
  sidebarHeight: 600,
  detectionSensitivity: 0.5,
  detectionBackend: 'auto', // 'auto' | 'claude' | 'local'
  anthropicApiKey: '', // Required for the Claude backend (or set ANTHROPIC_API_KEY env var)
  detectionModel: 'claude-haiku-4-5',
  localModel: '', // HF model id (or local path) for local CLIP; '' = built-in default (ff13/fashion-clip)
  localModelDtype: 'q8', // quantization for the local model: 'q8' | 'fp16' | 'fp32' | 'q4'
  localHierarchical: true, // two-stage local detection (category → color/material)
  amazonRegion: 'auto', // 'auto' (use system locale) or country code: 'US' | 'IN' | 'CA' | 'GB' | ...
  serpApiKey: '', // SerpApi key for real Google Shopping products (or set SERPAPI_KEY env var). Empty = search links only.
  productProvider: 'shopping', // 'shopping' (text → Google Shopping) | 'lens' (image → Google Lens)
  lensUploadConsent: false, // remembers consent to upload full-screen captures in Lens mode
  imageHostExpiry: '1h', // temp image-host expiry for Lens uploads: '1h' | '12h' | '24h' | '72h'
  captureMode: 'fullscreen', // 'fullscreen' | 'region' | 'window'
  watchModeInterval: 15, // seconds between captures in watch mode
  watchModeMaxDuration: 7200, // seconds (2h) — watch mode auto-stops after this
  showNotifications: true,
};

function load() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const data = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8'));
      return Object.assign({}, DEFAULTS, data);
    }
  } catch (err) {
    console.error('Error loading settings:', err);
  }
  return { ...DEFAULTS };
}

function save(settings) {
  try {
    fs.mkdirSync(USERDATA, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(settings, null, 2));
  } catch (err) {
    console.error('Error saving settings:', err);
  }
}

module.exports = {
  load,
  save,
  DEFAULTS,
  STORE_PATH,
};
