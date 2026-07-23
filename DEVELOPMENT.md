# Development Guide

Guide for extending and enhancing the Outfit Detector app.

## Environment Setup

### Requirements
- Node.js 18+
- npm 9+
- macOS 10.13+ (for building)
- Code editor (VS Code recommended)

### First Time Setup
```bash
# Clone/navigate to project
cd outfit-app

# Install dependencies
npm install

# Start dev server
npm start

# Open DevTools
# In the app: Cmd+Option+I (when focused)
```

## Architecture Overview

### Main Process (`main.js`)
Runs in the background and manages:
- Window lifecycle
- Hotkey registration
- IPC communication
- Settings persistence
- File system access

**Key functions:**
- `createMainWindow()` - Hidden main window for IPC
- `createSidebar()` - Results panel window
- `createSettings()` - Settings window
- `registerHotkey()` - Global hotkey listener
- `handleHotkeyPress()` - Main detection pipeline

### Renderer Process (Sidebar)
Displays results to the user:
- `sidebar.html` - UI markup and styles
- `sidebar.js` - Event handling and rendering
- Uses `window.outfitAPI` and `window.sidebarAPI` from preload

### Settings Window
User configuration interface:
- `settings.html` - Form UI
- `settings.js` - Form logic and IPC
- Stores to `store.js` on save

## Extending the App

### 1. Adding Real ML Detection

Replace simulated detection in `clothing-detector.js`:

#### Option A: TensorFlow.js + COCO-SSD
```bash
npm install @tensorflow/tfjs @tensorflow-models/coco-ssd
```

```javascript
// clothing-detector.js
const tf = require('@tensorflow/tfjs');
const cocoSsd = require('@tensorflow-models/coco-ssd');

let model = null;

async function initializeModel() {
  model = await cocoSsd.load();
}

async function detect(imageData) {
  if (!model) await initializeModel();
  
  const img = new Image();
  img.src = imageData.dataUrl;
  
  const predictions = await model.detect(img);
  
  // Filter for clothing classes
  return predictions.filter(p => isClothing(p.class));
}
```

#### Option B: YOLO via Python
```bash
# Install yolo
pip install ultralytics
```

```javascript
// clothing-detector.js
const { spawn } = require('child_process');

async function detect(imageData) {
  return new Promise((resolve, reject) => {
    const python = spawn('python', ['yolo-detector.py']);
    
    python.stdin.write(imageData);
    
    python.stdout.on('data', (data) => {
      resolve(JSON.parse(data));
    });
  });
}
```

### 2. Adding E-Commerce APIs

Extend `product-finder.js` to support multiple sources:

```javascript
// product-finder.js
async function searchProducts(detections) {
  const results = [];
  
  for (const detection of detections) {
    // Try multiple sources
    const google = await searchGoogleShopping(detection.searchQuery);
    const shopify = await searchShopify(detection.label);
    const amazon = await searchAmazon(detection.label);
    
    results.push({
      item: detection.label,
      sources: {
        google,
        shopify,
        amazon,
      },
    });
  }
  
  return results;
}

async function searchShopify(query) {
  // Implementation
}

async function searchAmazon(query) {
  // Implementation
}
```

### 3. Adding Settings

Add new setting in `store.js`:

```javascript
// store.js
const DEFAULTS = {
  // ... existing settings ...
  enableAmazonSearch: false,
  shopifyApiKey: '',
  aiModel: 'simulated', // or 'yolo', 'tensorflow'
};
```

Then add UI in `settings.html`:

```html
<div class="setting-item">
  <label for="aiModel">AI Model</label>
  <select id="aiModel">
    <option value="simulated">Simulated (Demo)</option>
    <option value="yolo">YOLO v8</option>
    <option value="tensorflow">TensorFlow.js</option>
  </select>
</div>
```

### 4. Styling Changes

The UI uses CSS in `sidebar.html`. To customize:

```html
<style>
  /* Modify color scheme */
  body {
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  }
  
  /* Adjust layout */
  .product-grid {
    grid-template-columns: repeat(3, 1fr); /* 3 columns instead of 2 */
  }
</style>
```

### 5. Adding New Windows

Create a new window in `main.js`:

```javascript
let myWindow = null;

function createMyWindow() {
  if (myWindow && !myWindow.isDestroyed()) {
    myWindow.focus();
    return;
  }
  
  myWindow = new BrowserWindow({
    width: 600,
    height: 400,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  
  myWindow.loadFile('my-window.html');
  myWindow.on('closed', () => { myWindow = null; });
}

// Add to menu
{
  label: 'Open My Window',
  click: () => createMyWindow(),
}
```

## IPC Communication

### Main → Renderer
```javascript
// main.js
if (sidebarWindow && !sidebarWindow.isDestroyed()) {
  sidebarWindow.webContents.send('update-results', data);
}

// sidebar.js
ipcRenderer.on('update-results', (_event, data) => {
  console.log('Received:', data);
});
```

### Renderer → Main (Handle)
```javascript
// main.js
ipcMain.handle('my-async-operation', async (event, data) => {
  return { result: 'done' };
});

// sidebar.js
const result = await window.outfitAPI.myOperation?.(data);
```

### Renderer → Main (Send)
```javascript
// sidebar.js
ipcRenderer.send('log-event', { action: 'click' });

// main.js
ipcMain.on('log-event', (event, data) => {
  console.log(data);
});
```

## Testing

### Unit Testing
```bash
npm install --save-dev jest
```

Create `__tests__/clothing-detector.test.js`:
```javascript
const detector = require('../clothing-detector');

test('detect returns array of items', async () => {
  const result = await detector.detect(mockImage);
  expect(Array.isArray(result.detections)).toBe(true);
});
```

### Manual Testing
1. **Start app**: `npm start`
2. **Check console**: Press `Cmd+Option+I` in main window
3. **Test hotkey**: `Cmd+Alt+O`
4. **Verify results**: Check sidebar panel

## Performance Optimization

### Reduce Memory
```javascript
// Cache heavy operations
let cachedModel = null;

async function getModel() {
  if (!cachedModel) {
    cachedModel = await loadExpensiveModel();
  }
  return cachedModel;
}
```

### Faster Detection
```javascript
// Downscale image before detection
function downscaleImage(dataUrl, maxWidth = 640) {
  // Reduce resolution for faster processing
}
```

### Lazy Load APIs
```javascript
// Only load when needed
let productFinder = null;

async function getProductFinder() {
  if (!productFinder) {
    productFinder = require('./product-finder');
  }
  return productFinder;
}
```

## Debugging

### Enable Detailed Logging
```javascript
// main.js
const DEBUG = true;

function log(msg, data) {
  if (DEBUG) {
    console.log(`[${new Date().toISOString()}]`, msg, data);
  }
}
```

### Check IPC Messages
```javascript
// preload.js
ipcRenderer.on('*', (event, data) => {
  console.log('IPC:', event, data);
});
```

### Monitor Settings Changes
```javascript
// store.js
function save(settings) {
  console.log('Settings saved:', settings);
  fs.writeFileSync(STORE_PATH, JSON.stringify(settings, null, 2));
}
```

## Building for Distribution

### Create macOS App
```bash
npm run dist
# Creates: dist/Outfit Detector.app
```

### Create DMG Installer
```bash
npm run dist:dmg
# Creates: dist/Outfit\ Detector\ 1.0.0.dmg
```

### Sign the App (Production)
Update `package.json`:
```json
{
  "build": {
    "mac": {
      "identity": "Developer ID Application: ...",
      "certificateFile": "path/to/cert.p12",
      "certificatePassword": "..."
    }
  }
}
```

## Deployment

### GitHub Actions CI/CD
Create `.github/workflows/build.yml`:
```yaml
name: Build & Release

on: [push]

jobs:
  build:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v2
      - uses: actions/setup-node@v2
      - run: npm install
      - run: npm run dist:dmg
      - uses: softprops/action-gh-release@v1
```

## Code Style

### Formatting
```bash
npm install --save-dev prettier
npm run format
```

### Linting
```bash
npm install --save-dev eslint
npm run lint
```

## Common Issues

### IPC Timeout
**Problem**: Renderer waiting for main process response  
**Solution**: Add timeout and error handling
```javascript
const timeout = new Promise((_, reject) => 
  setTimeout(() => reject(new Error('Timeout')), 5000)
);
await Promise.race([ipcCall, timeout]);
```

### Model Too Large
**Problem**: ML model loading is slow  
**Solution**: Download separately, lazy load, or use quantized version

### Memory Leak
**Problem**: App memory grows over time  
**Solution**: Properly clean up listeners and close windows

## Resources

- [Electron Docs](https://electronjs.org/docs)
- [TensorFlow.js](https://www.tensorflow.org/js)
- [YOLO Documentation](https://docs.ultralytics.com/)
- [Anthropic API](https://docs.anthropic.com)

---

Happy developing! 🚀
