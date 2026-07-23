// scripts/test-serpapi-lens.js — unit test for the Google Lens (image) path:
// image-host upload, serpapi.searchByImage parsing, and product-finder's lens
// branch incl. graceful fallback to text. Uses a mocked fetch (no network).
//
//   node scripts/test-serpapi-lens.js

const assert = require('assert');
const imageHost = require('../image-host');
const serpapi = require('../serpapi-shopping');
const productFinder = require('../product-finder');

const UPLOADED_URL = 'https://files.catbox.moe/abc123.png';
let failUpload = false;

const LENS_SAMPLE = {
  visual_matches: [
    { position: 1, title: 'Levi Trucker Jacket', link: 'https://shop.example/levi',
      source: 'Levi', thumbnail: 'https://img/levi.jpg', image: 'https://img/levi-big.jpg',
      price: { value: '$98.00', extracted_value: 98, currency: '$' }, rating: 4.5, reviews: 1200 },
    { position: 2, title: 'Wrangler Jacket', link: 'https://shop.example/wrangler',
      source: 'Amazon', thumbnail: 'https://img/wr.jpg',
      price: { value: '$45.99', extracted_value: 45.99, currency: '$' } },
    { position: 3, title: '', link: 'https://x' }, // no title → filtered out
  ],
};

const SHOPPING_SAMPLE = {
  shopping_results: [
    { title: 'Text Jacket', product_link: 'https://shop/text', source: 'Store',
      price: '$50.00', extracted_price: 50, thumbnail: 'https://img/t.jpg' },
  ],
};

// Mock global fetch, dispatching by URL.
global.fetch = async (url) => {
  const u = String(url);
  if (u.includes('litterbox.catbox.moe')) {
    const text = failUpload ? 'ERROR: something went wrong' : UPLOADED_URL;
    return { ok: true, status: 200, text: async () => text, json: async () => ({}) };
  }
  if (u.includes('serpapi.com') && u.includes('engine=google_lens')) {
    assert.ok(u.includes(`url=${encodeURIComponent(UPLOADED_URL)}`), 'lens passes uploaded url');
    return { ok: true, status: 200, json: async () => LENS_SAMPLE };
  }
  if (u.includes('serpapi.com') && u.includes('engine=google_shopping')) {
    return { ok: true, status: 200, json: async () => SHOPPING_SAMPLE };
  }
  throw new Error('unexpected fetch: ' + u);
};

const DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  // 1. image-host upload.
  const up = await imageHost.uploadTempImage(DATA_URL);
  assert.ok(up.success && up.url === UPLOADED_URL, 'uploadTempImage returns hosted URL');

  // 2. serpapi.searchByImage parses visual_matches (lens price object normalized).
  serpapi.clearCache();
  serpapi.configure({ serpApiKey: 'TEST_KEY', country: 'US' });
  const r = await serpapi.searchByImage(UPLOADED_URL, { num: 12 });
  assert.ok(r.success, 'searchByImage ok');
  assert.strictEqual(r.products.length, 2, 'titleless match filtered out');
  assert.strictEqual(r.products[0].title, 'Levi Trucker Jacket');
  assert.strictEqual(r.products[0].price, '$98.00', 'lens price.value → price string');
  assert.strictEqual(r.products[0].extractedPrice, 98, 'lens extracted_value → number');
  assert.strictEqual(r.products[0].link, 'https://shop.example/levi');
  assert.strictEqual(r.products[0].rating, 4.5);
  assert.strictEqual(r.products[1].extractedPrice, 45.99);

  // 3. product-finder lens branch → single "Visual matches" group.
  serpapi.clearCache();
  productFinder.configure({ serpApiKey: 'TEST_KEY', amazonRegion: 'US', productProvider: 'lens' });
  const det = [
    { label: 'denim jacket', searchQuery: 'navy denim jacket', confidence: 0.4 },
    { label: 'sneakers', searchQuery: 'white sneakers', confidence: 0.2 },
  ];
  const lens = await productFinder.fetchShopping(det, { imageDataUrl: DATA_URL });
  assert.strictEqual(lens.provider, 'serpapi-lens', 'lens provider');
  assert.strictEqual(lens.results.length, 1, 'single visual-matches group');
  assert.strictEqual(lens.results[0].item, 'Visual matches');
  assert.strictEqual(lens.results[0].products.length, 2, 'group carries products');
  assert.strictEqual(lens.results[0].query, 'navy denim jacket', 'top label as query');
  assert.strictEqual(lens.results[0].stores.length, 4, 'still has store links');

  // 4. Fallback: upload fails → text search.
  serpapi.clearCache();
  failUpload = true;
  const fb = await productFinder.fetchShopping(det, { imageDataUrl: DATA_URL });
  assert.strictEqual(fb.provider, 'serpapi', 'falls back to text provider');
  assert.ok(fb.results.length >= 1 && fb.results[0].item === 'denim jacket', 'text per-item groups');
  failUpload = false;

  // 5. Lens mode but no image (e.g. watch mode) → text search.
  serpapi.clearCache();
  const noimg = await productFinder.fetchShopping(det);
  assert.strictEqual(noimg.provider, 'serpapi', 'no image → text path');

  // 6. No key → no-key reason (unchanged).
  productFinder.configure({ serpApiKey: '', amazonRegion: 'US', productProvider: 'lens' });
  const nokey = await productFinder.fetchShopping(det, { imageDataUrl: DATA_URL });
  assert.deepStrictEqual(nokey, { success: false, reason: 'no-key' });

  console.log('All Lens tests passed ✓');
})().catch((e) => {
  console.error('TEST FAILED:', e.message);
  process.exit(1);
});
