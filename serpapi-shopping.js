// serpapi-shopping.js — Real product matching via SerpApi's Google Shopping API.
//
// Given a search query (e.g. "navy blue denim jacket"), returns real products
// with title, price, image, store, and a buy link. Requires a SerpApi key
// (https://serpapi.com — free tier is 100 searches/month). When no key is set,
// callers fall back to product-finder's plain search links.
//
// Results are cached per normalized query for CACHE_TTL_MS so that watch mode
// (which re-detects the same garments every cycle) doesn't burn API quota.

const SERPAPI_ENDPOINT = 'https://serpapi.com/search.json';
const REQUEST_TIMEOUT_MS = 12000;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 min

let apiKey = process.env.SERPAPI_KEY || '';
let gl = 'us'; // country code for Google Shopping
let hl = 'en'; // UI language

// query(normalized) -> { at: epochMs, products: [...] }
const cache = new Map();

/**
 * @param {Object} cfg
 * @param {string} [cfg.serpApiKey]
 * @param {string} [cfg.country] - ISO 3166-1 alpha-2 (e.g. 'US', 'IN'); lower-cased for gl
 * @param {string} [cfg.language] - e.g. 'en'
 */
function configure(cfg = {}) {
  const prevKey = apiKey;
  const prevGl = gl;
  if (cfg.serpApiKey !== undefined) {
    apiKey = (cfg.serpApiKey || process.env.SERPAPI_KEY || '').trim();
  }
  if (cfg.country) gl = String(cfg.country).toLowerCase();
  if (cfg.language) hl = String(cfg.language).toLowerCase();
  // Cached results are key- and region-specific; drop them if either changed.
  if (apiKey !== prevKey || gl !== prevGl) clearCache();
}

/** Whether a usable API key is configured. */
function isEnabled() {
  return !!apiKey;
}

function normalizeQuery(q) {
  return String(q || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Normalize a result's price across engines:
 *   Google Shopping → `price` string ("$24.99") + `extracted_price` number
 *   Google Lens     → `price` object { value, extracted_value, currency }
 * @returns {{price:string, extractedPrice:(number|null)}}
 */
function normalizePrice(item) {
  const p = item.price;
  if (p && typeof p === 'object') {
    const ev = typeof p.extracted_value === 'number' ? p.extracted_value : null;
    return { price: p.value || (ev != null ? String(ev) : ''), extractedPrice: ev };
  }
  let ev = typeof item.extracted_price === 'number' ? item.extracted_price : null;
  if (ev == null) {
    const m = /([\d,]+(?:\.\d+)?)/.exec(String(p || ''));
    ev = m ? Number(m[1].replace(/,/g, '')) : null;
  }
  return { price: (typeof p === 'string' ? p : '') || (ev != null ? String(ev) : ''), extractedPrice: ev };
}

/** Map a raw SerpApi result (shopping or lens) into our product-card shape. */
function toProduct(item, query) {
  const { price, extractedPrice } = normalizePrice(item);
  return {
    title: item.title || '',
    price,
    extractedPrice,
    source: item.source || '',
    thumbnail: item.thumbnail || '',
    link: bestLink(item, query),
    rating: typeof item.rating === 'number' ? item.rating : null,
    reviews: typeof item.reviews === 'number' ? item.reviews : null,
  };
}

/** Best available buy/view link for a shopping result. */
function bestLink(item, query) {
  return (
    item.product_link ||
    item.link ||
    item.serpapi_product_api ||
    `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(query)}`
  );
}

/**
 * Search Google Shopping for a single query.
 * @param {string} query
 * @param {Object} [opts] - { num: max products to return }
 * @returns {Promise<{success:boolean, products?:Array, error?:string, reason?:string}>}
 */
async function searchShopping(query, opts = {}) {
  const num = Math.max(1, Math.min(opts.num || 6, 20));
  const q = normalizeQuery(query);
  if (!q) return { success: false, error: 'Empty query' };
  if (!apiKey) return { success: false, reason: 'no-key' };

  // Serve from cache when fresh.
  const cached = cache.get(q);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { success: true, products: cached.products.slice(0, num), cached: true };
  }

  const params = new URLSearchParams({
    engine: 'google_shopping',
    q,
    api_key: apiKey,
    gl,
    hl,
    num: String(num),
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${SERPAPI_ENDPOINT}?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const body = await res.json().catch(() => ({}));

    if (!res.ok) {
      // SerpApi puts a human-readable message in `error`.
      return { success: false, error: body.error || `SerpApi HTTP ${res.status}` };
    }
    if (body.error) {
      return { success: false, error: body.error };
    }

    const raw = Array.isArray(body.shopping_results) ? body.shopping_results : [];
    const products = raw.slice(0, num).map((item) => toProduct(item, q)).filter((p) => p.title);

    cache.set(q, { at: Date.now(), products });
    return { success: true, products };
  } catch (err) {
    if (err.name === 'AbortError') {
      return { success: false, error: 'SerpApi request timed out' };
    }
    return { success: false, error: err.message || 'SerpApi request failed' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reverse-image product search via Google Lens. Takes a *publicly reachable*
 * image URL (Lens doesn't accept base64 — see image-host.js) and returns
 * visually-matched products in the same shape as searchShopping().
 * @param {string} imageUrl
 * @param {Object} [opts] - { type: 'products'|'all', num }
 */
async function searchByImage(imageUrl, opts = {}) {
  const num = Math.max(1, Math.min(opts.num || 12, 50));
  const type = opts.type || 'products';
  if (!imageUrl) return { success: false, error: 'Empty image URL' };
  if (!apiKey) return { success: false, reason: 'no-key' };

  const cacheKey = `lens:${type}:${imageUrl}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { success: true, products: cached.products.slice(0, num), cached: true };
  }

  // Note: google_lens uses `country` (2-letter) + `hl`, not `gl`.
  const params = new URLSearchParams({
    engine: 'google_lens',
    url: imageUrl,
    type,
    api_key: apiKey,
    country: gl,
    hl,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${SERPAPI_ENDPOINT}?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { success: false, error: body.error || `SerpApi HTTP ${res.status}` };
    if (body.error) return { success: false, error: body.error };

    const raw = Array.isArray(body.visual_matches) ? body.visual_matches : [];
    const products = raw.slice(0, num).map((item) => toProduct(item, '')).filter((p) => p.title);
    cache.set(cacheKey, { at: Date.now(), products });
    return { success: true, products };
  } catch (err) {
    if (err.name === 'AbortError') return { success: false, error: 'SerpApi request timed out' };
    return { success: false, error: err.message || 'SerpApi request failed' };
  } finally {
    clearTimeout(timer);
  }
}

/** Clear the in-memory query cache (e.g. on key change). */
function clearCache() {
  cache.clear();
}

module.exports = {
  configure,
  isEnabled,
  searchShopping,
  searchByImage,
  clearCache,
};
