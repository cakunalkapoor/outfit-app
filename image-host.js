// image-host.js — Upload an image to a temporary host and return a public URL.
//
// SerpApi's Google Lens API matches on an image *URL* (no base64 upload), so the
// "search by image" mode has to put the capture somewhere public first. We use an
// ephemeral, no-key host (Litterbox by default — files auto-expire) to minimize
// how long the screenshot lives off-device. This is only ever called in Lens mode,
// which is opt-in and gated by a consent dialog (see main.js).

const DEFAULT_ENDPOINT = 'https://litterbox.catbox.moe/resources/internals/api.php';
const DEFAULT_EXPIRY = '1h'; // Litterbox supports 1h | 12h | 24h | 72h
const REQUEST_TIMEOUT_MS = 20000;

let endpoint = DEFAULT_ENDPOINT;
let expiry = DEFAULT_EXPIRY;

/**
 * @param {Object} cfg
 * @param {string} [cfg.imageHostEndpoint]
 * @param {string} [cfg.imageHostExpiry] - '1h' | '12h' | '24h' | '72h'
 */
function configure(cfg = {}) {
  if (cfg.imageHostEndpoint) endpoint = cfg.imageHostEndpoint;
  if (cfg.imageHostExpiry) expiry = cfg.imageHostExpiry;
}

function dataUrlToBuffer(dataUrl) {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
  if (!m) return null;
  return { buffer: Buffer.from(m[2], 'base64'), mime: m[1] };
}

/**
 * Upload an image (Buffer or data URL) to the temporary host.
 * @param {Buffer|string} input
 * @param {Object} [opts] - { endpoint, expiry }
 * @returns {Promise<{success:boolean, url?:string, error?:string}>}
 */
async function uploadTempImage(input, opts = {}) {
  let buffer;
  let mime = 'image/png';
  if (typeof input === 'string') {
    const parsed = dataUrlToBuffer(input);
    if (!parsed) return { success: false, error: 'Unsupported image data URL' };
    buffer = parsed.buffer;
    mime = parsed.mime;
  } else if (Buffer.isBuffer(input)) {
    buffer = input;
  } else {
    return { success: false, error: 'uploadTempImage expects a Buffer or data URL' };
  }

  const ext = (mime.split('/')[1] || 'png').replace('+xml', '');
  const form = new FormData();
  form.append('reqtype', 'fileupload');
  form.append('time', opts.expiry || expiry);
  form.append('fileToUpload', new Blob([buffer], { type: mime }), `outfit.${ext}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(opts.endpoint || endpoint, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    const text = (await res.text()).trim();
    if (!res.ok) return { success: false, error: `Image host HTTP ${res.status}` };
    // These hosts return the bare URL on success, or an error string otherwise.
    if (!/^https?:\/\/\S+$/.test(text)) {
      return { success: false, error: `Image host returned: ${text.slice(0, 120)}` };
    }
    return { success: true, url: text };
  } catch (err) {
    if (err.name === 'AbortError') return { success: false, error: 'Image upload timed out' };
    return { success: false, error: err.message || 'Image upload failed' };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { configure, uploadTempImage, DEFAULT_ENDPOINT, DEFAULT_EXPIRY };
