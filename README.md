# 👔 Outfit Detector

A macOS menu-bar app that detects the clothing on your screen and shows you where to buy similar items — great for shopping outfits from movies, shows, or any on-screen content. Press a hotkey, get a sidebar of detected garments with **real products** (image, price, store, buy link).

## Features

- 🎬 **Screen Capture** — hotkey-triggered: full screen, a dragged region, or a window
- 🔍 **Two detection backends**
  - **Claude vision** (cloud) — rich descriptions like "navy wool blazer"
  - **Local Fashion-CLIP** (offline, free, private) — *hierarchical*: detects the
    garment, then its color and material → "navy blue denim jacket"
- 🛍️ **Real product matching** — with a SerpApi key, each item shows live Google
  Shopping products (image, price, store, rating). No key? Falls back to instant
  Amazon / Google Shopping / eBay / Google Images search links.
- 🔎 **Search by image (Google Lens)** — optional toggle: reverse-image search the
  capture via SerpApi Google Lens to find the *exact* on-screen item, not just
  similar-by-words. Opt-in (uploads the capture to a temporary host) with a
  consent prompt; falls back to text search on any failure.
- ✂️ **Crop to search** — drag a box on the captured image in the sidebar to
  re-run detection (and Lens, if enabled) on just that garment. More accurate,
  and only the cropped area is ever uploaded.
- 👁️ **Watch Mode** — periodically captures and accumulates every unique garment
  it sees during a session
- 🕘 **Watch history + export** — every session is saved; browse past sessions and
  export any one as **JSON** or **CSV**
- ⚙️ **Customizable** — hotkey, capture mode, backend, model, sidebar size, region
- 📦 **Lean bundle** — ~327 MB packaged app (model downloads on first use)

## Installation

### Prerequisites
- Node.js 18+ (download from [nodejs.org](https://nodejs.org))
- macOS (Apple Silicon for Local CLIP; Claude backend works anywhere Electron runs)

### Setup

```bash
cd outfit-app
npm install
npm start
```

The app lives in the menu bar (look for **👔 Outfit**). Press `Cmd+Alt+O` to detect.

### Detection backends

The app works **out of the box with no API key** using Local Fashion-CLIP. The
model (~150 MB) downloads once on first detection to your user data dir.

For richer text descriptions, add an **Anthropic API key** (Settings → Detection,
or the `ANTHROPIC_API_KEY` env var). Backend is selectable: *Automatic* (Claude if
a key is set, else Local CLIP), *Claude*, or *Local CLIP*.

For **real products** (instead of search links), add a **SerpApi key** (Settings →
Real Products, or `SERPAPI_KEY`). Free tier is 100 searches/month.

## Usage

1. **Press the hotkey** — `Cmd+Alt+O` (macOS), customizable
2. **See results** — a sidebar opens with the captured image, detected items, and
   products. Store links paint instantly; real products fill in a moment later.
   **Drag a box on the image** to search just that garment (re-runs detection /
   Lens on the crop).
3. **Click a product or store** to open it in your browser
4. **Watch Mode** (tray menu) — leave it running while you watch something; it
   collects every garment it sees. Stop it and the session is saved to history.
5. **Watch history** (🕘 in the sidebar, or the tray menu) — view past sessions,
   export as JSON/CSV, or delete them.

## Settings

- **Hotkey** — the global shortcut (e.g. `CommandOrControl+Alt+O`)
- **Capture mode** — full screen / region / window
- **Detection mode** — Automatic / Claude / Local CLIP
- **Anthropic API key & Claude model** — Haiku 4.5 (default), Sonnet 4.6, Opus 4.8
- **Local CLIP model (advanced)** — HF model id or a local folder. Default
  `ff13/fashion-clip`; blank reverts to default. (See *Fashion-CLIP* below.)
- **Hierarchical local detection** — toggle the color/material second pass
- **Detection sensitivity** — minimum confidence to show an item
- **Watch mode** — capture interval and auto-stop duration
- **Amazon region** — Amazon storefront for links + country for real products.
  *Auto* derives your country from the system **timezone** (e.g. `Asia/Kolkata` →
  India → `amazon.in`, `gl=in`), falling back to the OS locale.
- **SerpApi key** — enables real products (Google Shopping / Lens)
- **Product matching** — *Search by text* (Google Shopping, default) or *Search by
  image* (Google Lens). Image mode finds the exact item but uploads the capture to
  a temporary host (consent-gated); single-detection only, not Watch Mode

## How it works

```
hotkey → capture → detect ─┬─ Claude vision ──────────────► [{label, query, confidence}]
                           └─ Local Fashion-CLIP (2-stage) ─┘
                                                            │
                          ┌─ SerpApi Google Shopping (real products) ─┐
        products ◄────────┤                                           ├──► sidebar
                          └─ search-link builder (fallback, instant) ─┘
```

- **Screen capture**: Electron `desktopCapturer` (full screen) or macOS
  `screencapture` (region/window), downscaled to a 1568px long edge.
- **Local detection** (`local-detector.js`): transformers.js zero-shot CLIP.
  Stage 1 scores ~90 garment categories; stage 2 scores `"<color> <category>"` and
  `"<material> <category>"` against the same image and composes a rich label.
- **Claude detection** (`clothing-detector.js`): Claude vision with a JSON schema.
- **Products** (`serpapi-shopping.js` + `product-finder.js`): SerpApi when a key is
  set (cached, so Watch Mode doesn't burn quota), else search links. Text mode →
  `engine=google_shopping` on the label; image mode → `image-host.js` uploads the
  capture, then `engine=google_lens` reverse-image search returns `visual_matches`.
- **History** (`history.js`): sessions persisted to
  `~/Library/Application Support/Outfit Detector/watch-history.json`.

## Fashion-CLIP

Local detection defaults to **`ff13/fashion-clip`** — a transformers.js ONNX build
of [patrickjohncyh/fashion-clip](https://huggingface.co/patrickjohncyh/fashion-clip),
markedly sharper on clothing than vanilla CLIP. If it's ever unavailable the app
falls back to `Xenova/clip-vit-base-patch32`.

To export your own from the original PyTorch weights:

```bash
pip install "optimum[exporters]>=1.20" onnx "onnxruntime>=1.17"   # Python 3.10–3.12
python scripts/export-fashion-clip.py            # → models/fashion-clip
```

Then set **Settings → Local CLIP Model** to the absolute path of `models/fashion-clip`
(or upload it to the Hub and use the repo id). See the script header for details.

## Building for distribution

```bash
npm run dist          # → dist/mac-arm64/Outfit Detector.app  (~327 MB)
npm run dist:dmg      # → .dmg installer
```

The build (`package.json` → `build.files`) excludes the transformers.js model
cache, `onnxruntime-web` wasm (unused in Electron), and non-darwin
`onnxruntime-node` binaries, keeping the app ~73% smaller than a naïve package.

## Project structure

```
outfit-app/
├── main.js                 # Electron main: windows, hotkey, IPC, watch mode, history
├── preload.js              # Secure context bridge
├── screen-capture.js       # Full-screen / region / window capture
├── clothing-detector.js    # Claude vision detection (routes to local when no key)
├── local-detector.js       # Local hierarchical Fashion-CLIP detection
├── clothing-vocabulary.js  # Category, color & material label sets
├── product-finder.js       # Store search links + SerpApi orchestration
├── serpapi-shopping.js     # SerpApi Google Shopping client (cached)
├── history.js              # Watch-session persistence + JSON/CSV export
├── sidebar.html / .js      # Results, watch, and history UI
├── settings.html / .js     # Settings UI
├── store.js                # Settings persistence
├── scripts/
│   ├── export-fashion-clip.py   # PyTorch → ONNX exporter
│   └── test-*.js                # Module tests (detector, serpapi, history)
└── package.json
```

## Troubleshooting

- **Hotkey not working (macOS)**: grant Accessibility to your terminal/app in
  System Settings → Privacy & Security → Accessibility, then restart.
- **Empty screenshot**: grant Screen Recording permission in the same place.
- **First local detection is slow**: it's downloading the model (~150 MB) once.
- **No real products**: add a SerpApi key in Settings (otherwise you get search links).

## License

MIT
