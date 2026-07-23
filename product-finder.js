// product-finder.js — Build shopping links for detected clothing items.
//
// No API key required. Each detected item links out to real product searches
// (Amazon, Google Shopping, eBay) plus a Google Images visual search. Amazon
// TLD is chosen by `amazonRegion` setting (or auto-detected from the system
// locale via Electron's app.getLocaleCountryCode()).

const serpapi = require('./serpapi-shopping');
const imageHost = require('./image-host');

// Country (ISO 3166-1 alpha-2) → Amazon TLD. Fallback to '.com'.
const AMAZON_TLDS = {
  US: 'com', IN: 'in', CA: 'ca', GB: 'co.uk', UK: 'co.uk',
  DE: 'de', FR: 'fr', JP: 'co.jp', AU: 'com.au',
  IT: 'it', ES: 'es', NL: 'nl', BR: 'com.br', MX: 'com.mx',
  AE: 'ae', SG: 'sg', SA: 'sa', SE: 'se', PL: 'pl', TR: 'com.tr',
};

let amazonTld = 'com';
let detectedCountry = null;   // set from main.js (timezone-derived, locale fallback)
let detectedTimezone = null;  // system IANA timezone, for the Settings label
let resolvedCountry = 'US';   // effective country for SerpApi gl
let productProvider = 'shopping'; // 'shopping' (text) | 'lens' (image)

// Defaults for how many detected items / products-per-item to fetch from SerpApi.
const DEFAULT_MAX_ITEMS = 4;
const DEFAULT_PER_ITEM = 6;

/**
 * Update product finder configuration.
 * @param {Object} cfg
 * @param {string} [cfg.amazonRegion] - 'auto' or an ISO country code (e.g. 'IN', 'CA')
 * @param {string} [cfg.detectedCountryCode] - country code from app.getLocaleCountryCode()
 */
function configure(cfg = {}) {
  if (cfg.detectedCountryCode !== undefined) {
    detectedCountry = cfg.detectedCountryCode || null;
  }
  if (cfg.detectedTimezone !== undefined) {
    detectedTimezone = cfg.detectedTimezone || null;
  }
  const region = (cfg.amazonRegion || 'auto').toUpperCase();
  if (region === 'AUTO') {
    amazonTld = AMAZON_TLDS[detectedCountry] || 'com';
    resolvedCountry = detectedCountry || 'US';
  } else {
    amazonTld = AMAZON_TLDS[region] || 'com';
    resolvedCountry = region;
  }
  if (cfg.productProvider === 'shopping' || cfg.productProvider === 'lens') {
    productProvider = cfg.productProvider;
  }
  // Forward SerpApi config (key + region) so real product matching follows the
  // same country the user shops in.
  serpapi.configure({
    serpApiKey: cfg.serpApiKey,
    country: resolvedCountry,
  });
  imageHost.configure({
    imageHostEndpoint: cfg.imageHostEndpoint,
    imageHostExpiry: cfg.imageHostExpiry,
  });
}

/** Whether real-product matching (SerpApi) is configured and available. */
function realProductsEnabled() {
  return serpapi.isEnabled();
}

/** Used by the Settings UI to render "Auto-detect (currently amazon.XX)". */
function getRegionInfo() {
  return {
    detectedCountry,
    detectedTimezone,
    autoTld: AMAZON_TLDS[detectedCountry] || 'com',
    currentTld: amazonTld,
  };
}

/**
 * Build shopping links for each detected item.
 * @param {Array} detections - [{label, confidence, searchQuery}, ...]
 * @returns {Object} - { success, results: [{item, query, confidence, stores:[{name,url}]}] }
 */
/** Build the per-item store search links (always available, no API key). */
function buildStores(query) {
  const q = encodeURIComponent(query);
  return [
    { name: 'Amazon', url: `https://www.amazon.${amazonTld}/s?k=${q}` },
    { name: 'Google Shopping', url: `https://www.google.com/search?tbm=shop&q=${q}` },
    { name: 'eBay', url: `https://www.ebay.com/sch/i.html?_nkw=${q}` },
    { name: 'Google Images', url: `https://www.google.com/search?tbm=isch&q=${q}` },
  ];
}

function searchProducts(detections) {
  if (!detections || detections.length === 0) {
    return { success: false, error: 'No detections provided' };
  }

  const results = detections.map((d) => {
    const query = (d.searchQuery || d.label || '').trim();
    return {
      item: d.label,
      query,
      confidence: d.confidence,
      stores: buildStores(query),
    };
  });

  return { success: true, results };
}

/**
 * Fetch real products (image, price, store, buy link) for the top detections
 * via SerpApi Google Shopping. Bounded to maxItems API calls (one per item),
 * run in parallel. Falls back gracefully: returns reason:'no-key' when SerpApi
 * isn't configured, so the caller can use searchProducts() links instead.
 *
 * @param {Array} detections - [{label, confidence, searchQuery}, ...]
 * @param {Object} [opts] - { maxItems, perItem }
 * @returns {Promise<Object>} - { success, provider, results:[{item, query, confidence, products, stores, error?}] }
 */
async function fetchShopping(detections, opts = {}) {
  if (!detections || detections.length === 0) {
    return { success: false, error: 'No detections provided' };
  }
  if (!serpapi.isEnabled()) {
    return { success: false, reason: 'no-key' };
  }

  const maxItems = opts.maxItems || DEFAULT_MAX_ITEMS;
  const perItem = opts.perItem || DEFAULT_PER_ITEM;

  // Highest-confidence items first; bound the number of API calls per detection.
  const items = [...detections]
    .sort((a, b) => (b.confidence || 0) - (a.confidence || 0))
    .slice(0, maxItems);

  // Image (Google Lens) mode: upload the capture and reverse-image search it,
  // returning a single "Visual matches" group. Any failure falls through to the
  // text path below so the user still gets products.
  if (productProvider === 'lens' && opts.imageDataUrl) {
    const lensGroup = await fetchByImage(items, opts.imageDataUrl, perItem);
    if (lensGroup) return { success: true, provider: 'serpapi-lens', results: [lensGroup] };
  }

  // Text (Google Shopping) mode — query per detected label.
  const results = await Promise.all(items.map(async (d) => {
    const query = (d.searchQuery || d.label || '').trim();
    const stores = buildStores(query);
    const r = await serpapi.searchShopping(query, { num: perItem });
    return {
      item: d.label,
      query,
      confidence: d.confidence,
      stores,
      products: r.success ? r.products : [],
      error: r.success ? undefined : r.error,
    };
  }));

  return { success: true, provider: 'serpapi', results };
}

/**
 * Lens helper: upload the capture → reverse-image search → one "Visual matches"
 * group. Returns null on any failure so fetchShopping falls back to text search.
 */
async function fetchByImage(items, imageDataUrl, perItem) {
  const up = await imageHost.uploadTempImage(imageDataUrl);
  if (!up.success) {
    console.warn('Lens image upload failed, falling back to text search:', up.error);
    return null;
  }
  const r = await serpapi.searchByImage(up.url, { num: Math.max(perItem * 2, 12) });
  if (!r.success || !r.products || r.products.length === 0) {
    if (r && r.error) console.warn('Lens search failed, falling back to text search:', r.error);
    return null;
  }
  const top = items[0] || {};
  const topLabel = (top.searchQuery || top.label || 'detected item').trim();
  return {
    item: 'Visual matches',
    query: topLabel,
    confidence: top.confidence,
    stores: buildStores(topLabel),
    products: r.products,
    imageUrl: up.url,
  };
}

module.exports = {
  searchProducts,
  fetchShopping,
  realProductsEnabled,
  configure,
  getRegionInfo,
  AMAZON_TLDS,
};
