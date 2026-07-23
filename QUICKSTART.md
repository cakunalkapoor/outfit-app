# Quick Start Guide

## 🚀 Getting Started (2 minutes)

### 1. Navigate to the outfit-app directory
```bash
cd /Users/kunalkapoor/Downloads/Project\ Screensaver/outfit-app
```

### 2. Install dependencies
```bash
npm install
```
*(Already done if you followed the setup above)*

### 3. Start the app
```bash
npm start
```

The app will launch with a hidden main window and register the hotkey.

## 🎯 Using the App

### Trigger outfit detection:
- **Press**: `Cmd+Alt+O` (macOS) or `Ctrl+Alt+O` (Windows/Linux)
- Or use the menu: **Tools → Detect Outfit**

### What happens next:
1. Screen captures the current display
2. ML detects clothing items (currently simulated for MVP)
3. Sidebar appears on the right with:
   - The captured screenshot
   - Detected items with confidence scores
   - Shopping links (Amazon, Google Shopping, eBay, Google Images)
4. Click any store button to search for that item

### Open Settings:
- Menu: **Outfit Detector → Settings** or `Cmd+,`
- Customize hotkey, sidebar size, detection sensitivity

## 📁 Project Structure

```
outfit-app/
├── main.js                  # Core Electron app
├── preload.js              # Secure IPC bridge
├── store.js                # Settings persistence
├── screen-capture.js       # Screenshot capture
├── clothing-detector.js    # ML detection (MVP)
├── product-finder.js       # Shopping link builder
├── index.html              # Main window (hidden)
├── sidebar.html            # Results panel UI
├── sidebar.js              # Results renderer
├── settings.html           # Settings window
├── settings.js             # Settings logic
├── package.json            # Dependencies
└── README.md               # Full documentation
```

## ✅ MVP Features (Complete)

- ✓ Screen capture on hotkey press
- ✓ Simulated clothing detection
- ✓ Sidebar panel with results
- ✓ Shopping links for each detected item
- ✓ Settings management
- ✓ Persistent configuration

## 🔄 Next Steps (Phase 2)

To add real ML detection, replace the simulated detector in `clothing-detector.js`:

### Option 1: TensorFlow.js + COCO-SSD
```bash
npm install @tensorflow/tfjs @tensorflow-models/coco-ssd
```

### Option 2: YOLO v8 via Python subprocess
```python
# clothing-detector.py
from ultralytics import YOLO
model = YOLO('yolov8n.pt')
# ... detect clothing ...
```

### Option 3: Google Cloud Vision API
- Set up API credentials
- Use authenticated requests in `product-finder.js`

## 🐛 Troubleshooting

### App won't start?
```bash
# Check Node/npm versions
node --version  # Should be 18+
npm --version

# Try clearing cache and reinstalling
rm -rf node_modules package-lock.json
npm install
npm start
```

### Hotkey not working?
- **macOS**: System Preferences → Security & Privacy → Accessibility
  - Add Terminal/VS Code to the allow list
  - Restart the app

### No shopping links shown?
- Make sure at least one clothing item was detected
- Set your Anthropic API key in Settings (otherwise it runs in demo mode)

### Screenshots not appearing?
- Make sure you have active content on screen (not blank desktop)
- Try a different area with more visual content

## 📚 Learn More

- See **README.md** for full documentation
- Electron docs: https://electronjs.org/docs
- Anthropic API: https://docs.anthropic.com

## 💡 Tips

- Use the **Tools** menu to quickly detect outfits
- Customize the hotkey in Settings for easier access
- Add your Anthropic API key in Settings to enable real detection

---

Happy detecting! 👔✨
