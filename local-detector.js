// local-detector.js — Local clothing detection via CLIP zero-shot classification.
//
// Used when no Anthropic API key is configured. Runs CLIP locally (no network,
// no API costs) and classifies the screenshot against CLOTHING_LABELS. Returns
// the same shape as clothing-detector's Claude path: { label, searchQuery, confidence }.
//
// Detection is HIERARCHICAL (two-stage), which narrows the gap with Claude:
//   Stage 1 — category: score the image against ~90 garment categories, keep
//             the top few that clear the confidence threshold.
//   Stage 2 — attributes: for each kept category, score "<color> <category>"
//             and "<material> <category>" phrases against the same image. Because
//             CLIP scores the *whole phrase*, the winning color/material is the
//             one that best matches that garment — turning a coarse "denim jacket"
//             into "navy blue denim jacket".
//
// Trade-offs vs Claude:
//   • Free, private, offline.
//   • Whole-image (not per-region) scoring, so attributes track the dominant
//     garment. Good for typical single-outfit screenshots.
//
// Model: defaults to Fashion-CLIP (ff13/fashion-clip, a transformers.js ONNX
// conversion of patrickjohncyh/fashion-clip), falling back to vanilla CLIP if
// unavailable. Override via configure({ localModel }) with any HF model id that
// ships a combined transformers.js ONNX, or a local export dir — see
// scripts/export-fashion-clip.py.

const path = require('path');
const os = require('os');
const { CLOTHING_LABELS, COLORS, MATERIALS, MATERIAL_WORDS } = require('./clothing-vocabulary');

// Fashion-specialized CLIP (a transformers.js ONNX conversion of
// patrickjohncyh/fashion-clip) — markedly sharper on clothing than vanilla CLIP
// (e.g. necktie 0.82 vs 0.24), same speed. Falls back to vanilla if unavailable.
const DEFAULT_MODEL_ID = 'ff13/fashion-clip';
const FALLBACK_MODEL_ID = 'Xenova/clip-vit-base-patch32';

// ------------------------------------------------------------------
// Configuration (settable from main.js via configure()).
// ------------------------------------------------------------------
let MODEL_ID = DEFAULT_MODEL_ID;
let dtype = 'q8';          // 8-bit quantized — ~4× smaller download, comparable accuracy
let hierarchical = true;   // enable stage-2 color/material enrichment
let maxCategories = 3;     // how many garments (stage-1 winners) to enrich

// Minimum stage-2 softmax probability required to attach an attribute. Below
// this, CLIP isn't confident enough about the color/material and we omit it
// rather than guess.
const COLOR_MIN = 0.16;
const MATERIAL_MIN = 0.22;

// Lazily-loaded pipeline + preload promise (shared so concurrent calls dedupe).
let pipelinePromise = null;
let RawImageRef = null;
let downloadProgress = null; // { file, percent } for sidebar to read
let lastLoggedPercent = -1;  // dedupe console spam from the progress callback
let coreMLDisabled = false;  // set true if CoreML fails inference; falls back to CPU for the session

/**
 * Update detector configuration from settings.
 * @param {Object} cfg
 * @param {string}  [cfg.localModel]        - HF model id (e.g. a Fashion-CLIP ONNX repo)
 * @param {string}  [cfg.localModelDtype]   - 'q8' | 'fp16' | 'fp32' | 'q4'
 * @param {boolean} [cfg.hierarchical]      - enable/disable stage-2 enrichment
 * @param {number}  [cfg.maxCategories]     - garments to enrich per detection
 */
function configure(cfg = {}) {
  if (cfg.localModel !== undefined) {
    // Empty string reverts to the built-in default model.
    const next = cfg.localModel || DEFAULT_MODEL_ID;
    if (next !== MODEL_ID) {
      MODEL_ID = next;
      pipelinePromise = null; // force a reload with the new model on next use
    }
  }
  if (cfg.localModelDtype) {
    if (cfg.localModelDtype !== dtype) pipelinePromise = null;
    dtype = cfg.localModelDtype;
  }
  if (typeof cfg.hierarchical === 'boolean') hierarchical = cfg.hierarchical;
  if (typeof cfg.maxCategories === 'number' && cfg.maxCategories > 0) {
    maxCategories = Math.min(8, Math.round(cfg.maxCategories));
  }
}

/** The model id currently in use (for status/UI). */
function getModelId() {
  return MODEL_ID;
}

/**
 * Load the CLIP pipeline. Subsequent calls return the cached promise.
 * @returns {Promise<Function>} the zero-shot-image-classification pipeline
 */
async function loadPipeline() {
  if (pipelinePromise) return pipelinePromise;

  pipelinePromise = (async () => {
    const transformers = await import('@huggingface/transformers');
    const { pipeline, env, RawImage } = transformers;
    RawImageRef = RawImage;

    // Cache downloaded models inside the user data dir. IMPORTANT: never let
    // transformers.js fall back to its default cache, which lives *inside the
    // package* (node_modules/@huggingface/transformers/.cache). A stray CLI run
    // once downloaded a 726MB fp32 CLIP there and it got swept into the shipped
    // app bundle. Always redirect to a writable user/OS location.
    try {
      const { app } = require('electron');
      env.cacheDir = path.join(app.getPath('userData'), 'transformers-cache');
    } catch (_e) {
      // Running outside Electron (e.g. CLI test / export tooling).
      env.cacheDir = path.join(os.homedir(), '.cache', 'outfit-detector', 'transformers-cache');
    }

    // Allow pointing at a locally-exported model directory (e.g.
    // models/fashion-clip produced by scripts/export-fashion-clip.py) without
    // uploading it to the Hub. A leading / . or ~ is treated as a path.
    let modelToLoad = MODEL_ID;
    if (/^(\.|\/|~)/.test(MODEL_ID)) {
      const abs = path.resolve(MODEL_ID.replace(/^~(?=\/|$)/, os.homedir()));
      env.allowLocalModels = true;
      env.localModelPath = path.dirname(abs);
      modelToLoad = path.basename(abs);
      console.log(`[CLIP] Using local model dir: ${abs}`);
    }

    const pipelineOpts = {
      dtype,
      progress_callback: (data) => {
        // transformers.js emits {status, name, file, progress, loaded, total}
        if (data.status === 'progress') {
          downloadProgress = {
            file: data.file,
            percent: Math.round(data.progress || 0),
            loaded: data.loaded,
            total: data.total,
          };
          // Log only when the integer percent actually advances past the next
          // 10% mark (transformers fires the callback per chunk → very noisy).
          if (downloadProgress.percent !== lastLoggedPercent && downloadProgress.percent % 10 === 0) {
            lastLoggedPercent = downloadProgress.percent;
            console.log(`[CLIP download] ${data.file}: ${downloadProgress.percent}%`);
          }
        } else if (data.status === 'done' || data.status === 'ready') {
          console.log(`[CLIP] ${data.status}: ${data.file || data.model || ''}`);
          downloadProgress = null;
          lastLoggedPercent = -1;
        }
      },
    };

    // CoreML execution provider scaffolding (Apple Silicon).
    //
    // Empirically, onnxruntime-node 1.24's CoreML EP accepts the q8 CLIP graph
    // at load time but errors at inference with code -1 ("Unable to compute
    // the prediction... broken/unsupported model") — not every ONNX op pattern
    // in this quantized CLIP is supported.
    //
    // Also, the CPU path is already ~55ms per inference for this model — fast
    // enough that the marginal speedup from CoreML isn't worth the failed-
    // attempt overhead on the first detection.
    //
    // We keep the wiring here so it activates automatically if/when CoreML EP
    // support improves. Opt in with `OUTFIT_USE_COREML=1` (off by default).
    // detect() also detects inference-time CoreML failures and falls back to
    // CPU + sets coreMLDisabled for the rest of the session.
    const isAppleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
    const wantCoreML = isAppleSilicon && !coreMLDisabled && process.env.OUTFIT_USE_COREML === '1';
    if (wantCoreML) {
      pipelineOpts.session_options = { executionProviders: ['coreml', 'cpu'] };
      console.log('[CLIP] Enabling CoreML execution provider (experimental — OUTFIT_USE_COREML=1)');
    }

    // Load a model, with the CoreML→CPU retry baked in.
    const attempt = async (mid) => {
      try {
        return await pipeline('zero-shot-image-classification', mid, pipelineOpts);
      } catch (err) {
        if (wantCoreML && pipelineOpts.session_options) {
          console.warn('[CLIP] CoreML pipeline init failed, falling back to CPU:', err.message);
          coreMLDisabled = true;
          delete pipelineOpts.session_options;
          return pipeline('zero-shot-image-classification', mid, pipelineOpts);
        }
        throw err;
      }
    };

    try {
      return await attempt(modelToLoad);
    } catch (err) {
      // If the (default) fashion model can't be fetched — repo gone, offline
      // mid-download — fall back to the rock-solid base CLIP so detection still
      // works. Don't override an explicit user model choice.
      if (MODEL_ID === DEFAULT_MODEL_ID && modelToLoad !== FALLBACK_MODEL_ID) {
        console.warn(`[CLIP] '${MODEL_ID}' failed to load (${err.message}); falling back to ${FALLBACK_MODEL_ID}`);
        MODEL_ID = FALLBACK_MODEL_ID;
        return attempt(FALLBACK_MODEL_ID);
      }
      throw err;
    }
  })();

  return pipelinePromise;
}

/** Status snapshot for the sidebar UI. */
function getStatus() {
  if (pipelinePromise === null) {
    return { state: 'idle' };
  }
  if (downloadProgress) {
    return { state: 'downloading', ...downloadProgress };
  }
  return { state: 'ready' };
}

/**
 * Convert a `data:image/...;base64,...` URL into a RawImage that the pipeline
 * can consume. transformers.js does not parse data URLs directly in Node.
 */
async function dataUrlToImage(dataUrl) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) throw new Error('Unsupported image format (expected base64 data URL)');
  const buffer = Buffer.from(match[2], 'base64');
  const blob = new Blob([buffer], { type: match[1] });
  return RawImageRef.fromBlob(blob);
}

/**
 * Preload the model in the background so the first detection isn't slow.
 * Call from app startup. Errors are swallowed (preload is best-effort).
 */
async function preload() {
  try {
    await loadPipeline();
    console.log('Local CLIP model ready');
  } catch (err) {
    console.warn('Local model preload failed (will retry on first use):', err.message);
    pipelinePromise = null;
  }
}

/** Run the classifier with one CoreML→CPU retry on the very first inference. */
async function classifyWithFallback(classifierRef, image, labels) {
  let classifier = classifierRef.current;
  try {
    return { result: await classifier(image, labels), classifier };
  } catch (inferErr) {
    const msg = String((inferErr && inferErr.message) || '');
    if (!coreMLDisabled && msg.includes('CoreML')) {
      console.warn('[CLIP] CoreML inference failed, falling back to CPU for this session:', msg);
      coreMLDisabled = true;
      pipelinePromise = null; // force rebuild on next loadPipeline()
      classifier = await loadPipeline();
      classifierRef.current = classifier;
      return { result: await classifier(image, labels), classifier };
    }
    throw inferErr;
  }
}

/** Highest-scoring label from a zero-shot result set. */
function topResult(results) {
  let best = null;
  for (const r of results) {
    if (!best || r.score > best.score) best = r;
  }
  return best;
}

/**
 * Stage 2: find the best attribute (color or material) for a garment category
 * by scoring "<value> <category>" phrases against the image.
 * @returns {Promise<{value:string, score:number}|null>}
 */
async function bestAttribute(classifier, image, category, values) {
  const phraseToValue = new Map();
  const phrases = values.map((v) => {
    const phrase = `${v} ${category}`;
    phraseToValue.set(phrase, v);
    return phrase;
  });
  const res = await classifier(image, phrases);
  const top = topResult(res);
  if (!top) return null;
  return { value: phraseToValue.get(top.label), score: top.score };
}

/** Compose a shopping-friendly label, skipping empty parts. */
function composeLabel(color, material, category) {
  return [color, material, category].filter(Boolean).join(' ');
}

/**
 * Run local clothing detection on a captured screenshot.
 * @param {Object} imageData - { dataUrl, ... }
 * @param {Object} opts - { minConfidence: 0..1, topK: number }
 * @returns {Promise<Object>} - { success, detections, localDetector?: true, hierarchical?: boolean }
 */
async function detect(imageData, opts = {}) {
  const minConfidence = typeof opts.minConfidence === 'number' ? opts.minConfidence : 0.05;
  const topK = opts.topK || maxCategories;
  const useHierarchical = opts.hierarchical !== undefined ? opts.hierarchical : hierarchical;

  if (!imageData || !imageData.dataUrl) {
    return { success: false, error: 'Invalid image data' };
  }

  try {
    const classifier = await loadPipeline();
    const classifierRef = { current: classifier };
    const image = await dataUrlToImage(imageData.dataUrl);
    const t0 = Date.now();

    // Stage 1 — categories. (Wrapped with the CoreML→CPU fallback since this is
    // the first inference; later passes reuse the resolved classifier.)
    const { result: stage1, classifier: activeClassifier } =
      await classifyWithFallback(classifierRef, image, CLOTHING_LABELS);

    const categories = [...stage1]
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(topK, maxCategories))
      .filter((r) => r.score >= minConfidence)
      .slice(0, maxCategories);

    const detections = [];
    const seen = new Set();
    for (const cat of categories) {
      let color = null;
      let material = null;

      if (useHierarchical) {
        const c = await bestAttribute(activeClassifier, image, cat.label, COLORS);
        if (c && c.score >= COLOR_MIN) color = c.value;

        // Skip material if the category already names one (avoid "denim denim jacket").
        const catLower = cat.label.toLowerCase();
        const alreadyHasMaterial = MATERIAL_WORDS.some((w) => catLower.includes(w));
        if (!alreadyHasMaterial) {
          const m = await bestAttribute(activeClassifier, image, cat.label, MATERIALS);
          if (m && m.score >= MATERIAL_MIN) material = m.value;
        }
      }

      const label = composeLabel(color, material, cat.label);
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      detections.push({
        label,
        searchQuery: label,
        confidence: cat.score,
        category: cat.label,
        color: color || undefined,
        material: material || undefined,
      });
    }

    const coreMLActive = !coreMLDisabled && process.env.OUTFIT_USE_COREML === '1'
      && process.platform === 'darwin' && process.arch === 'arm64';
    console.log(
      `[CLIP] detect: ${Date.now() - t0}ms (${detections.length} items, `
      + `hierarchical=${useHierarchical}, provider=${coreMLActive ? 'coreml' : 'cpu'}, model=${MODEL_ID})`
    );

    return {
      success: true,
      detections,
      localDetector: true,
      hierarchical: useHierarchical,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    console.error('Local detection error:', err);
    return { success: false, error: err.message || 'Local detection failed' };
  }
}

module.exports = {
  detect,
  preload,
  getStatus,
  configure,
  getModelId,
};
