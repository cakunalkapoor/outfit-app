// main.js — Electron main process for Outfit Detector
const { app, BrowserWindow, globalShortcut, ipcMain, desktopCapturer, shell, Menu, Tray, nativeImage, Notification, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const screenCapture = require('./screen-capture');
const clothingDetector = require('./clothing-detector');
const localDetector = require('./local-detector');
const productFinder = require('./product-finder');
const history = require('./history');
const timezoneCountry = require('./timezone-country');

let mainWindow = null;
let sidebarWindow = null;
let settingsWindow = null;
let tray = null;
let settings = store.load();
let lastCaptureData = null;
let latestResults = null; // cache the most recent results for sidebar to fetch on load

// Watch-mode state — set by startWatchMode(); read by sidebar via watch-update events.
let watchModeState = {
  active: false,
  intervalHandle: null,
  startedAt: null,
  captureCount: 0,
  errorCount: 0,
  items: new Map(), // labelLower -> { label, searchQuery, confidence, firstSeenAt, lastSeenAt, count, stores }
};

// Push current settings into the detector + product modules.
function applyConfig() {
  clothingDetector.configure({
    anthropicApiKey: settings.anthropicApiKey,
    detectionModel: settings.detectionModel,
    detectionSensitivity: settings.detectionSensitivity,
    detectionBackend: settings.detectionBackend,
    localModel: settings.localModel,
    localModelDtype: settings.localModelDtype,
    localHierarchical: settings.localHierarchical,
  });
  // Auto-detect location for shopping region. Prefer the system *timezone*
  // (Asia/Kolkata → IN) over the locale, since a US-English Mac used in India
  // reports locale US but the correct timezone. Fall back to the locale country
  // code when the timezone isn't in our map. (Electron's locale APIs are only
  // ready after app.on('ready'); applyConfig runs again then to refine.)
  const timezone = timezoneCountry.detectTimezone();
  let countryCode = timezoneCountry.countryFromTimezone(timezone);
  if (!countryCode) {
    try {
      countryCode = (app.getLocaleCountryCode && app.getLocaleCountryCode()) || null;
    } catch (_e) { /* app not ready yet */ }
  }
  productFinder.configure({
    amazonRegion: settings.amazonRegion,
    detectedCountryCode: countryCode,
    detectedTimezone: timezone,
    serpApiKey: settings.serpApiKey,
    productProvider: settings.productProvider,
    imageHostExpiry: settings.imageHostExpiry,
  });
}
applyConfig();

// ============================================================
// Main (hidden) window
// ============================================================
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Load a blank page (this is just for IPC, not visible to user)
  mainWindow.loadFile('index.html');
  mainWindow.on('closed', () => { mainWindow = null; });
}

// ============================================================
// Sidebar window (where results are displayed)
// ============================================================
function createSidebar() {
  if (sidebarWindow && !sidebarWindow.isDestroyed()) {
    sidebarWindow.focus();
    return;
  }

  const { width } = require('electron').screen.getPrimaryDisplay().workAreaSize;

  sidebarWindow = new BrowserWindow({
    width: settings.sidebarWidth || 400,
    height: settings.sidebarHeight || 600,
    x: width - (settings.sidebarWidth || 400),
    y: 50,
    show: true,
    alwaysOnTop: true,
    resizable: true,
    minimizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  sidebarWindow.loadFile('sidebar.html');
  sidebarWindow.on('closed', () => { sidebarWindow = null; });
}

// ============================================================
// IPC Handlers
// ============================================================

// Screen capture
ipcMain.handle('capture-screen', async () => {
  try {
    const result = await screenCapture.captureScreen();
    if (result.success) {
      lastCaptureData = result.data;
    }
    return result;
  } catch (err) {
    console.error('Screen capture error:', err);
    return { success: false, error: err.message };
  }
});

// Clothing detection
ipcMain.handle('detect-clothing', async (_event, imageData) => {
  try {
    const result = await clothingDetector.detect(imageData);
    return result;
  } catch (err) {
    console.error('Detection error:', err);
    return { success: false, error: err.message };
  }
});

// Product search
ipcMain.handle('search-products', async (_event, items) => {
  try {
    const result = await productFinder.searchProducts(items);
    return result;
  } catch (err) {
    console.error('Product search error:', err);
    return { success: false, error: err.message };
  }
});

// Settings
ipcMain.handle('get-settings', () => settings);

ipcMain.handle('set-settings', (_event, partial) => {
  settings = Object.assign({}, settings, partial);
  store.save(settings);
  applyConfig();
  registerHotkey(); // re-register in case the hotkey changed
  rebuildTrayMenu();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('config-updated', settings);
  }
  return settings;
});

ipcMain.handle('reset-settings', () => {
  settings = { ...store.DEFAULTS };
  store.save(settings);
  applyConfig();
  registerHotkey();
  rebuildTrayMenu();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('config-updated', settings);
  }
  return settings;
});

// Sidebar control
ipcMain.on('close-sidebar', () => {
  if (sidebarWindow && !sidebarWindow.isDestroyed()) {
    sidebarWindow.close();
  }
});

ipcMain.on('open-external-link', (_event, url) => {
  shell.openExternal(url);
});

// Sidebar requests the latest results when it finishes loading
ipcMain.handle('get-latest-results', () => latestResults);

// Sidebar sends a user-cropped region of the capture to search just that item.
ipcMain.handle('analyze-crop', async (_event, dataUrl) => {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return { success: false, error: 'No crop image provided' };
  }
  const captureData = { dataUrl, timestamp: new Date().toISOString(), source: 'crop' };
  await analyzeImageAndShow(captureData, { fromCrop: true });
  return { success: true };
});

// Settings window asks for region info to render "Auto-detect (currently amazon.XX)"
ipcMain.handle('get-region-info', () => productFinder.getRegionInfo());

// Sidebar asks for the current watch-mode snapshot on load (handshake)
ipcMain.handle('get-watch-state', () => watchModeSnapshot());

// ---- Watch history ----
ipcMain.handle('get-history', () => history.listSessions());
ipcMain.handle('get-history-session', (_event, id) => history.getSession(id));
ipcMain.handle('delete-history-session', (_event, id) => history.deleteSession(id));
ipcMain.handle('clear-history', () => { history.clearAll(); return true; });

ipcMain.handle('export-history-session', async (_event, { id, format }) => {
  const out = history.exportSession(id, format);
  if (!out) return { success: false, error: 'Session not found' };

  const session = history.getSession(id);
  const stamp = new Date(session.startedAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const res = await dialog.showSaveDialog({
    title: 'Export Watch Session',
    defaultPath: `outfit-session-${stamp}.${out.ext}`,
    filters: [{ name: out.ext.toUpperCase(), extensions: [out.ext] }],
  });
  if (res.canceled || !res.filePath) return { success: false, canceled: true };

  try {
    fs.writeFileSync(res.filePath, out.content);
    return { success: true, path: res.filePath };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ============================================================
// Settings window
// ============================================================
// The app hides its Dock icon to live in the menu bar, which makes macOS treat
// it as a background "accessory" app — windows then open WITHOUT keyboard focus,
// so the user can't type. Temporarily switch to a regular (focusable) app while
// a real window is open, and switch back to accessory when it closes.
function setForegroundMode(on) {
  if (process.platform !== 'darwin' || !app.setActivationPolicy) return;
  app.setActivationPolicy(on ? 'regular' : 'accessory');
  if (on) app.focus({ steal: true });
}

function createSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    setForegroundMode(true);
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 440,
    height: 600,
    resizable: false,
    minimizable: true,
    maximizable: false,
    title: 'Outfit Detector Settings',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  settingsWindow.removeMenu();
  settingsWindow.loadFile('settings.html');
  settingsWindow.once('ready-to-show', () => {
    setForegroundMode(true);
    settingsWindow.show();
    settingsWindow.focus();
  });
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    // Return to tray-only mode unless the sidebar is still on screen.
    const stillOpen = sidebarWindow && !sidebarWindow.isDestroyed() && sidebarWindow.isVisible();
    if (!stillOpen) setForegroundMode(false);
  });
}

// ============================================================
// Hotkey registration
// ============================================================
function registerHotkey() {
  try {
    globalShortcut.unregisterAll();
    const hotkey = settings.hotkey || 'CommandOrControl+Alt+O';

    const ret = globalShortcut.register(hotkey, () => {
      console.log(`🎯 ${hotkey} pressed — triggering detection`);
      handleHotkeyPress();
    });

    if (!ret) {
      console.error(`❌ Failed to register hotkey: ${hotkey}`);
      console.error('   → On macOS, grant Accessibility permission to Terminal/iTerm');
      console.error('   → System Settings → Privacy & Security → Accessibility');
    } else {
      console.log(`✅ Hotkey registered: ${hotkey}`);
    }
  } catch (err) {
    console.error('Hotkey registration error:', err);
  }
}

async function handleHotkeyPress() {
  console.log('Hotkey triggered - starting outfit detection flow');

  const mode = settings.captureMode || 'fullscreen';
  console.log(`Capture mode: ${mode}`);

  // For fullscreen, open the sidebar immediately (capture is instant). For
  // region/window modes the user needs to interact with the macOS selector
  // first — opening the sidebar before that would steal focus.
  if (mode === 'fullscreen') {
    createSidebar();
  }

  // If running local CLIP, periodically push model-download status to the
  // sidebar so the spinner shows real progress instead of looking frozen.
  const hasKey = !!(settings.anthropicApiKey || process.env.ANTHROPIC_API_KEY);
  const willUseLocal = settings.detectionBackend === 'local'
    || ((settings.detectionBackend || 'auto') === 'auto' && !hasKey);
  let statusInterval = null;
  if (willUseLocal && mode === 'fullscreen') {
    statusInterval = setInterval(() => {
      const status = localDetector.getStatus();
      sendToSidebar('local-status', status);
      if (status.state === 'ready') {
        clearInterval(statusInterval);
        statusInterval = null;
      }
    }, 800);
  }

  // Step 2: Capture screen using selected mode.
  let captureResult;
  if (mode === 'region') captureResult = await screenCapture.captureRegion();
  else if (mode === 'window') captureResult = await screenCapture.captureWindow();
  else captureResult = await screenCapture.captureScreen();

  // User pressed Esc during region/window selection — quietly bail.
  if (captureResult.cancelled) {
    console.log('Capture cancelled by user');
    if (statusInterval) clearInterval(statusInterval);
    return;
  }
  // For region/window, open sidebar now that capture is done (and start
  // local-CLIP status polling here if we hadn't earlier).
  if (mode !== 'fullscreen') {
    createSidebar();
    if (willUseLocal) {
      statusInterval = setInterval(() => {
        const status = localDetector.getStatus();
        sendToSidebar('local-status', status);
        if (status.state === 'ready') {
          clearInterval(statusInterval);
          statusInterval = null;
        }
      }, 800);
    }
  }

  if (!captureResult.success) {
    console.error('Capture failed:', captureResult.error);
    latestResults = { error: captureResult.error };
    sendToSidebar('outfit-error', { message: captureResult.error });
    if (statusInterval) clearInterval(statusInterval);
    return;
  }
  console.log('Screen captured successfully');

  console.log('Screen captured successfully');

  // Steps 3–5 (detect → products → real products → sidebar) — shared with crop search.
  await analyzeImageAndShow(captureResult.data);
  if (statusInterval) clearInterval(statusInterval);
}

/**
 * Detect → products → sidebar for an already-captured image. Shared by the hotkey
 * flow and the manual crop search (analyze-crop IPC). Paints instant store-link
 * results first, then upgrades to real products (Shopping or Lens) if configured.
 */
async function analyzeImageAndShow(captureData, opts = {}) {
  const detectionResult = await clothingDetector.detect(captureData);
  if (!detectionResult.success) {
    console.error('Detection failed:', detectionResult.error);
    latestResults = { error: detectionResult.error };
    sendToSidebar('outfit-error', { message: detectionResult.error });
    return;
  }
  console.log('Clothing detected:', detectionResult.detections.length, 'items');

  const linkResult = productFinder.searchProducts(detectionResult.detections);
  if (!linkResult.success) {
    console.error('Product search failed:', linkResult.error);
    latestResults = { error: linkResult.error };
    sendToSidebar('outfit-error', { message: linkResult.error });
    return;
  }
  console.log('Products found:', linkResult.results.length, 'groups');

  const wantReal = productFinder.realProductsEnabled();
  latestResults = {
    capture: captureData,
    detections: detectionResult.detections,
    products: linkResult.results,
    localDetector: detectionResult.localDetector === true,
    realProductsPending: wantReal,
    fromCrop: opts.fromCrop === true,
  };
  sendToSidebar('outfit-results', latestResults);

  if (wantReal) {
    latestResults = await enrichWithRealProducts(detectionResult.detections, latestResults);
    sendToSidebar('outfit-results', latestResults);
  }
}

/**
 * Decide whether to hand the capture to Lens (image) search. Returns the image
 * data URL to upload, or null to stay on text search. For full-screen captures
 * we ask for one-time consent before uploading (region/window are user-selected
 * areas, so they upload without the extra prompt).
 */
async function resolveLensImage(results) {
  if ((settings.productProvider || 'shopping') !== 'lens') return null;
  if (!results.capture || !results.capture.dataUrl) return null;

  // A manual crop, or a region/window capture, is already a deliberate selection
  // of a sub-area — only the whole-screen capture warrants the upload warning.
  const userSelected = results.fromCrop === true
    || results.capture.source === 'crop'
    || (settings.captureMode || 'fullscreen') !== 'fullscreen';

  if (!userSelected && !settings.lensUploadConsent) {
    const res = await dialog.showMessageBox({
      type: 'warning',
      title: 'Search by Image — Upload Notice',
      message: 'Image search uploads your capture to find visually similar products.',
      detail: 'Google Lens needs a hosted image, so your full-screen capture will be '
        + 'uploaded to a temporary image host (auto-expires). For more privacy, use '
        + 'Region or Window capture so only the selected area is sent.\n\n'
        + 'Upload full-screen captures for image search?',
      buttons: ['Upload & Continue', 'Use Text Search Instead'],
      defaultId: 0,
      cancelId: 1,
    });
    if (res.response !== 0) return null; // declined → fall back to text
    settings.lensUploadConsent = true;
    store.save(settings);
  }
  return results.capture.dataUrl;
}

/**
 * Fetch real products for the top detections and merge them into a results
 * payload (matching by item label). Always resolves — on failure it just clears
 * the pending flag so the sidebar stops showing the loading hint.
 */
async function enrichWithRealProducts(detections, results) {
  try {
    const imageDataUrl = await resolveLensImage(results);
    const shop = await productFinder.fetchShopping(detections, imageDataUrl ? { imageDataUrl } : {});
    if (shop.success) {
      if (shop.provider === 'serpapi-lens') {
        // One "Visual matches" group from the image — show it above the per-item
        // store-link groups (which still give text search per detected item).
        const merged = [...shop.results, ...results.products];
        return { ...results, products: merged, realProductsPending: false, provider: 'serpapi-lens' };
      }
      // Text mode: merge each item's products into its matching link group.
      const byItem = new Map(shop.results.map((r) => [r.item, r]));
      const merged = results.products.map((group) => {
        const real = byItem.get(group.item);
        return real
          ? { ...group, products: real.products, productsError: real.error }
          : group;
      });
      return { ...results, products: merged, realProductsPending: false, provider: 'serpapi' };
    }
    console.warn('Real product fetch unavailable:', shop.error || shop.reason);
  } catch (err) {
    console.warn('Real product fetch failed:', err.message);
  }
  return { ...results, realProductsPending: false };
}

// Helper: send a message to sidebar — waits for did-finish-load if still loading
function sendToSidebar(channel, data) {
  if (!sidebarWindow || sidebarWindow.isDestroyed()) return;

  const wc = sidebarWindow.webContents;

  if (wc.isLoading()) {
    // Wait for the page (and preload+sidebar.js) to finish loading
    wc.once('did-finish-load', () => {
      console.log(`Sidebar loaded — sending ${channel}`);
      // Small delay to ensure sidebar.js listeners are attached
      setTimeout(() => {
        if (!wc.isDestroyed()) wc.send(channel, data);
      }, 100);
    });
  } else {
    console.log(`Sending ${channel} to sidebar (already loaded)`);
    wc.send(channel, data);
  }
}

// ============================================================
// Watch mode — periodic capture+detect, accumulating unique items
// ============================================================

// Rough cost per detection for Claude Haiku 4.5 (1568px image ≈ 1600 input tokens
// + 150 prompt + 150 output; Haiku is $1/M in, $5/M out).
const CLAUDE_HAIKU_COST_PER_DETECTION = 0.0025;

function watchModeSnapshot() {
  return {
    watchMode: true,
    active: watchModeState.active,
    startedAt: watchModeState.startedAt,
    captureCount: watchModeState.captureCount,
    errorCount: watchModeState.errorCount,
    items: Array.from(watchModeState.items.values()).sort(
      (a, b) => (b.lastSeenAt - a.lastSeenAt)
    ),
  };
}

function pushWatchUpdate() {
  sendToSidebar('watch-update', watchModeSnapshot());
}

async function watchModeTick() {
  if (!watchModeState.active) return;

  // Auto-stop check.
  const elapsedSec = (Date.now() - watchModeState.startedAt) / 1000;
  if (elapsedSec >= (settings.watchModeMaxDuration || 7200)) {
    console.log('Watch mode hit max duration, auto-stopping');
    stopWatchMode();
    return;
  }

  // Capture (use current capture mode — but region/window prompts the user
  // each cycle, which is intentional; user can switch to fullscreen).
  const mode = settings.captureMode || 'fullscreen';
  let cap;
  try {
    if (mode === 'region') cap = await screenCapture.captureRegion();
    else if (mode === 'window') cap = await screenCapture.captureWindow();
    else cap = await screenCapture.captureScreen();
  } catch (err) {
    watchModeState.errorCount++;
    console.warn('Watch capture failed:', err.message);
    return;
  }

  if (cap.cancelled || !cap.success) {
    watchModeState.errorCount++;
    return;
  }
  watchModeState.captureCount++;

  // Detect
  const det = await clothingDetector.detect(cap.data);
  if (!det.success || !det.detections) {
    watchModeState.errorCount++;
    pushWatchUpdate();
    return;
  }

  // Accumulate unique items (dedup on lowercase label).
  for (const item of det.detections) {
    const key = String(item.label || '').toLowerCase().trim();
    if (!key) continue;
    if (watchModeState.items.has(key)) {
      const existing = watchModeState.items.get(key);
      existing.lastSeenAt = Date.now();
      existing.count += 1;
    } else {
      // New item — build shopping links for it.
      const sr = productFinder.searchProducts([item]);
      const stores = (sr.success && sr.results[0] && sr.results[0].stores) || [];
      const entry = {
        label: item.label,
        searchQuery: item.searchQuery || item.label,
        confidence: item.confidence,
        firstSeenAt: Date.now(),
        lastSeenAt: Date.now(),
        count: 1,
        stores,
      };
      watchModeState.items.set(key, entry);

      // Upgrade to real products (SerpApi) if configured — fire and forget so
      // the watch loop stays responsive. Mutates the stored entry then re-pushes.
      if (productFinder.realProductsEnabled()) {
        productFinder.fetchShopping([item], { maxItems: 1 })
          .then((shop) => {
            if (shop.success && shop.results[0] && shop.results[0].products.length) {
              entry.products = shop.results[0].products;
              pushWatchUpdate();
            }
          })
          .catch(() => { /* keep link-only fallback */ });
      }
    }
  }

  pushWatchUpdate();
}

async function startWatchMode() {
  if (watchModeState.active) return;

  // Cost guard: if backend will use Claude, warn before starting.
  const hasKey = !!(settings.anthropicApiKey || process.env.ANTHROPIC_API_KEY);
  const backend = settings.detectionBackend || 'auto';
  const willUseClaude = backend === 'claude' || (backend === 'auto' && hasKey);

  if (willUseClaude) {
    const interval = settings.watchModeInterval || 15;
    const maxDur = settings.watchModeMaxDuration || 7200;
    const detPerHour = 3600 / interval;
    const perHour = (detPerHour * CLAUDE_HAIKU_COST_PER_DETECTION).toFixed(2);
    const maxCost = ((maxDur / 3600) * detPerHour * CLAUDE_HAIKU_COST_PER_DETECTION).toFixed(2);

    const result = await dialog.showMessageBox({
      type: 'warning',
      title: 'Watch Mode — Cost Estimate',
      message: 'Watch mode will use Claude detection.',
      detail: `Capturing every ${interval}s ≈ $${perHour}/hour.\nAuto-stops after ${Math.round(maxDur / 60)} min ≈ $${maxCost} max.\n\nSwitch to "Local CLIP" in Settings for $0 cost (coarser detection).`,
      buttons: ['Start with Claude', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    });
    if (result.response !== 0) return;
  }

  watchModeState.active = true;
  watchModeState.startedAt = Date.now();
  watchModeState.captureCount = 0;
  watchModeState.errorCount = 0;
  watchModeState.items = new Map();

  const interval = (settings.watchModeInterval || 15) * 1000;
  watchModeState.intervalHandle = setInterval(watchModeTick, interval);

  createSidebar();
  pushWatchUpdate();
  rebuildTrayMenu();
  console.log(`Watch mode started — interval ${interval / 1000}s`);

  // Fire first tick immediately so user sees something.
  watchModeTick();
}

function stopWatchMode() {
  if (!watchModeState.active) return;
  if (watchModeState.intervalHandle) clearInterval(watchModeState.intervalHandle);
  watchModeState.active = false;
  watchModeState.intervalHandle = null;

  // Persist this session to history (skips empty sessions).
  try {
    const saved = history.saveSession({
      startedAt: watchModeState.startedAt,
      endedAt: Date.now(),
      captureCount: watchModeState.captureCount,
      errorCount: watchModeState.errorCount,
      items: Array.from(watchModeState.items.values()),
    });
    if (saved) console.log(`Watch session saved to history (${saved.items.length} items)`);
  } catch (err) {
    console.warn('Failed to save watch session:', err.message);
  }

  pushWatchUpdate(); // final state — sidebar shows session summary
  rebuildTrayMenu();
  console.log('Watch mode stopped');
}

// ============================================================
// Tray icon (menu bar)
// ============================================================
function makeTrayIcon() {
  // Use an empty native image — we'll rely on the text title instead
  return nativeImage.createEmpty();
}

function createTray() {
  try {
    tray = new Tray(makeTrayIcon());
    tray.setTitle('👔 Outfit'); // visible text in menu bar
    tray.setToolTip('Outfit Detector — click to detect outfit');
    rebuildTrayMenu();
    console.log('✅ Tray icon created — look for "👔 Outfit" in menu bar');
  } catch (err) {
    console.error('❌ Failed to create tray:', err);
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  const watchEntry = watchModeState.active
    ? { label: '■ Stop Watch Mode', click: () => stopWatchMode() }
    : { label: '▶ Start Watch Mode', click: () => startWatchMode() };
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: '👔 Detect Outfit Now',
      click: () => handleHotkeyPress(),
    },
    {
      label: 'Show Sidebar',
      click: () => createSidebar(),
    },
    { type: 'separator' },
    watchEntry,
    {
      label: 'Watch History…',
      click: () => { createSidebar(); sendToSidebar('show-history', {}); },
    },
    { type: 'separator' },
    {
      label: `Hotkey: ${settings.hotkey || 'Cmd+Alt+O'}`,
      enabled: false,
    },
    {
      label: 'Settings…',
      click: () => createSettings(),
    },
    { type: 'separator' },
    { label: 'Quit', role: 'quit' },
  ]));
}

// ============================================================
// App lifecycle
// ============================================================
app.on('ready', () => {
  console.log('==========================================');
  console.log('  Outfit Detector starting up');
  console.log('==========================================');

  // Re-run applyConfig now that app is ready (so app.getLocaleCountryCode()
  // returns a valid value for the Amazon region auto-detect).
  applyConfig();

  createMainWindow();
  registerHotkey();
  createTray();

  console.log('✅ App ready. Look for shirt icon in menu bar (top-right)');
  console.log(`✅ Press ${settings.hotkey || 'Cmd+Alt+O'} to trigger detection`);
  console.log('   Or click the tray icon → "Detect Outfit Now"');

  // Hide from dock on macOS (tray-only app)
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }

  // Preload CLIP if we're going to need it: when backend is explicitly 'local',
  // or 'auto' without a key. Otherwise skip (no need to download ~150MB).
  const hasKey = !!(settings.anthropicApiKey || process.env.ANTHROPIC_API_KEY);
  const backend = settings.detectionBackend || 'auto';
  const willUseLocal = backend === 'local' || (backend === 'auto' && !hasKey);
  if (willUseLocal) {
    console.log(`Preloading local CLIP model (backend=${backend})...`);
    localDetector.preload();
  }

  // Create application menu
  const template = [
    {
      label: 'Outfit Detector',
      submenu: [
        {
          label: 'Settings',
          accelerator: 'CmdOrCtrl+,',
          click: () => createSettings(),
        },
        { type: 'separator' },
        {
          label: 'Quit',
          role: 'quit',
        },
      ],
    },
    {
      // Required on macOS for Cmd+C/V/X to work in text fields (the
      // clipboard shortcuts are wired through these Edit-menu roles).
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Tools',
      submenu: [
        {
          label: 'Detect Outfit',
          accelerator: 'CmdOrCtrl+Alt+O',
          click: () => handleHotkeyPress(),
        },
        {
          label: 'Show Sidebar',
          click: () => createSidebar(),
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // On macOS, apps stay active until explicitly quit
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) {
    createMainWindow();
  }
});
