// clothing-detector.js — Clothing detection using Claude's vision API
//
// Sends the captured screenshot to Claude and asks it to identify the clothing
// items, footwear, and fashion accessories that are actually visible in the
// image. Returns structured detections with a search query for each item.
//
// If no Anthropic API key is configured, falls back to a small simulated set so
// the app still demos end-to-end (clearly flagged via `simulated: true`).

const AnthropicImport = require('@anthropic-ai/sdk');
// Support both CommonJS interop shapes across SDK versions.
const Anthropic = AnthropicImport.default || AnthropicImport;

const localDetector = require('./local-detector');

// ------------------------------------------------------------------
// Configuration (populated by main.js from saved settings)
// ------------------------------------------------------------------
let apiKey = process.env.ANTHROPIC_API_KEY || null;
let model = 'claude-haiku-4-5';
let minConfidence = 0.5;
let backend = 'auto'; // 'auto' | 'claude' | 'local'

/**
 * Update detector configuration from settings.
 * @param {Object} cfg - { anthropicApiKey, detectionModel, detectionSensitivity, detectionBackend }
 */
function configure(cfg = {}) {
  if (cfg.anthropicApiKey !== undefined) {
    apiKey = cfg.anthropicApiKey || process.env.ANTHROPIC_API_KEY || null;
  }
  if (cfg.detectionModel) {
    model = cfg.detectionModel;
  }
  if (typeof cfg.detectionSensitivity === 'number' && !Number.isNaN(cfg.detectionSensitivity)) {
    minConfidence = cfg.detectionSensitivity;
  }
  if (cfg.detectionBackend === 'auto' || cfg.detectionBackend === 'claude' || cfg.detectionBackend === 'local') {
    backend = cfg.detectionBackend;
  }
  // Forward local-CLIP configuration (model, hierarchical mode) to the local
  // detector so Settings can control offline detection too.
  localDetector.configure({
    localModel: cfg.localModel,
    localModelDtype: cfg.localModelDtype,
    hierarchical: cfg.localHierarchical,
  });
}

// JSON schema that constrains Claude's response (structured outputs).
const DETECTION_SCHEMA = {
  type: 'object',
  properties: {
    detections: {
      type: 'array',
      description: 'Distinct clothing items, footwear and fashion accessories visible on people in the image.',
      items: {
        type: 'object',
        properties: {
          label: {
            type: 'string',
            description: 'Short human-readable name including color/style, e.g. "navy wool blazer".',
          },
          searchQuery: {
            type: 'string',
            description: 'Concise shopping search phrase for finding similar items, e.g. "navy wool blazer men".',
          },
          confidence: {
            type: 'number',
            description: 'Confidence from 0 to 1 that this item is present and correctly identified.',
          },
        },
        required: ['label', 'searchQuery', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['detections'],
  additionalProperties: false,
};

const SYSTEM_PROMPT = [
  'You are a fashion and clothing detection system for a desktop app.',
  'The user gives you a screenshot of their screen (a movie, show, photo, or web page).',
  'Identify the distinct clothing items, footwear, and fashion accessories worn by',
  'people visible in the image. Focus on wearable fashion — ignore furniture,',
  'backgrounds, logos, and UI chrome.',
  '',
  'For each item, give a short descriptive label (include color and material when',
  'clear) and a concise shopping search phrase someone could use to find a similar',
  'item. Set confidence honestly based on how clearly the item is visible.',
  'Return at most 8 items, ordered by prominence. If no clothing is visible, return',
  'an empty detections array.',
].join('\n');

/**
 * Detect clothing items in an image.
 * @param {Object} imageData - { dataUrl, timestamp, source }
 * @returns {Promise<Object>} - { success, detections: [{label, confidence, searchQuery}], simulated? }
 */
async function detect(imageData) {
  if (!imageData || !imageData.dataUrl) {
    return { success: false, error: 'Invalid image data' };
  }

  const key = apiKey || process.env.ANTHROPIC_API_KEY;

  // Route based on user-chosen backend.
  //   'local' → always CLIP (no API call, no key needed, private)
  //   'claude' → always Claude (errors if no key)
  //   'auto'  → Claude if key set, else CLIP (sensible default)
  const useLocal = backend === 'local' || (backend === 'auto' && !key);
  if (useLocal) {
    return localDetector.detect(imageData);
  }
  if (!key) {
    return {
      success: false,
      error: 'Claude detection selected but no API key set. Add one in Settings, or switch Detection Mode to Local CLIP.',
    };
  }

  // Parse the base64 payload out of the data URL.
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(imageData.dataUrl);
  if (!match) {
    return { success: false, error: 'Unsupported image format (expected a base64 data URL)' };
  }
  const mediaType = match[1];
  const base64 = match[2];

  try {
    const client = new Anthropic({ apiKey: key });

    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      // Perception/extraction task in a latency-sensitive desktop flow — keep it
      // fast and bounded. Structured outputs constrain the response either way.
      thinking: { type: 'disabled' },
      output_config: {
        format: { type: 'json_schema', schema: DETECTION_SCHEMA },
      },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } },
            { type: 'text', text: 'Detect the clothing items, footwear, and accessories visible in this screenshot.' },
          ],
        },
      ],
    });

    if (response.stop_reason === 'refusal') {
      return { success: false, error: 'The model declined to analyze this image.' };
    }

    const textBlock = response.content.find((b) => b.type === 'text');
    if (!textBlock || !textBlock.text) {
      return { success: false, error: 'No detection result returned by the model.' };
    }

    let parsed;
    try {
      parsed = JSON.parse(textBlock.text);
    } catch (parseErr) {
      console.error('Failed to parse detection JSON:', parseErr, textBlock.text);
      return { success: false, error: 'Could not parse detection result.' };
    }

    const detections = filterByConfidence(
      (parsed.detections || []).map((d) => ({
        label: String(d.label || '').trim(),
        searchQuery: String(d.searchQuery || d.label || '').trim(),
        confidence: clampConfidence(d.confidence),
      })).filter((d) => d.label.length > 0)
    );

    return {
      success: true,
      detections,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    // Typed SDK errors give clearer messages than raw exceptions.
    if (err instanceof Anthropic.AuthenticationError) {
      return { success: false, error: 'Invalid Anthropic API key — check it in Settings.' };
    }
    if (err instanceof Anthropic.RateLimitError) {
      return { success: false, error: 'Rate limited by the Anthropic API — try again in a moment.' };
    }
    if (err instanceof Anthropic.APIError) {
      return { success: false, error: `Anthropic API error (${err.status}): ${err.message}` };
    }
    console.error('Detection error:', err);
    return { success: false, error: err.message || 'Detection failed' };
  }
}

/** Normalize a confidence value to the 0–1 range (handles 0–100 inputs). */
function clampConfidence(value) {
  let c = Number(value);
  if (Number.isNaN(c)) return 0.5;
  if (c > 1) c = c / 100;
  return Math.max(0, Math.min(1, c));
}

/** Keep only detections at or above the configured sensitivity threshold. */
function filterByConfidence(detections) {
  return detections.filter((d) => d.confidence >= minConfidence);
}

module.exports = {
  detect,
  configure,
};
