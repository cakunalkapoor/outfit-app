// screen-capture.js — Handle desktop screen capture
//
// Three modes:
//   • captureScreen()  — full primary display, via Electron's desktopCapturer
//   • captureRegion()  — user drags to select a region; uses macOS's built-in
//                        `screencapture -i` crosshair (same UI as Cmd+Shift+4)
//   • captureWindow()  — user clicks a window to capture; uses `screencapture -w`
//
// All three return the same shape: { success, data: { dataUrl, timestamp, source }, cancelled? }

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

// Cap long edge for vision API payload size / latency.
const MAX_EDGE = 1568;
const SCREENCAPTURE_BIN = '/usr/sbin/screencapture';

async function captureScreen() {
  try {
    const { desktopCapturer, nativeImage, screen } = require('electron');
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.size;

    // IMPORTANT: thumbnailSize must be set or screenshots will be empty
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width, height },
    });

    if (sources.length === 0) {
      return { success: false, error: 'No screen sources available. Check Screen Recording permission in System Settings.' };
    }

    const source = sources[0];

    // thumbnail is already a NativeImage (not a promise)
    let image = source.thumbnail;

    if (!image || image.isEmpty()) {
      return {
        success: false,
        error: 'Screenshot is empty. Please grant Screen Recording permission: System Settings → Privacy & Security → Screen Recording → add Terminal (or your IDE).',
      };
    }

    image = downscaleToMaxEdge(image, MAX_EDGE);
    return wrapAsResult(image.toPNG(), source.name);
  } catch (err) {
    console.error('Error capturing screen:', err);
    return { success: false, error: err.message };
  }
}

/** Region selection — native macOS crosshair. */
async function captureRegion() {
  return shellCapture(['-i', '-x', '-t', 'png'], 'Region selection');
}

/** Window selection — user clicks a window. */
async function captureWindow() {
  return shellCapture(['-w', '-x', '-t', 'png'], 'Window selection');
}

/**
 * Shared helper: shell out to `screencapture`, read result, downscale.
 * Detects user cancel (Esc) by checking whether the output file was actually
 * written.
 */
async function shellCapture(args, sourceName) {
  const tmpPath = path.join(os.tmpdir(), `outfit-${crypto.randomUUID()}.png`);
  const fullArgs = [...args, tmpPath];

  try {
    await new Promise((resolve, reject) => {
      execFile(SCREENCAPTURE_BIN, fullArgs, (err) => {
        // screencapture returns exit 0 even on user cancel (Esc); we detect
        // cancel by checking whether the file was actually written.
        if (err) reject(err);
        else resolve();
      });
    });

    if (!fs.existsSync(tmpPath) || fs.statSync(tmpPath).size === 0) {
      return { success: false, cancelled: true, error: 'Capture cancelled' };
    }

    const { nativeImage } = require('electron');
    let image = nativeImage.createFromPath(tmpPath);
    if (!image || image.isEmpty()) {
      return { success: false, error: 'Captured image was empty.' };
    }
    image = downscaleToMaxEdge(image, MAX_EDGE);

    return wrapAsResult(image.toPNG(), sourceName);
  } catch (err) {
    console.error('Shell capture error:', err);
    return { success: false, error: err.message };
  } finally {
    // Best-effort cleanup of the temp file.
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_e) { /* ignore */ }
  }
}

/** Downscale an Electron nativeImage so the long edge is at most MAX_EDGE. */
function downscaleToMaxEdge(image, maxEdge) {
  const size = image.getSize();
  if (Math.max(size.width, size.height) <= maxEdge) return image;
  return size.width >= size.height
    ? image.resize({ width: maxEdge })
    : image.resize({ height: maxEdge });
}

/** Standard success result shape. */
function wrapAsResult(buffer, sourceName) {
  const base64 = buffer.toString('base64');
  const dataUrl = `data:image/png;base64,${base64}`;
  console.log(`Captured: ${sourceName} (${buffer.length} bytes)`);
  return {
    success: true,
    data: {
      dataUrl,
      timestamp: new Date().toISOString(),
      source: sourceName,
    },
  };
}

module.exports = {
  captureScreen,
  captureRegion,
  captureWindow,
};
