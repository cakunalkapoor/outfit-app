// scripts/test-serpapi.js — unit test for serpapi-shopping + product-finder
// integration, using a mocked fetch (no network / real key required).
//
//   node scripts/test-serpapi.js

const assert = require('assert');
const serpapi = require('../serpapi-shopping');
const productFinder = require('../product-finder');

let fetchCalls = 0;
let nextResponse = null;

// Mock global fetch.
global.fetch = async (url) => {
  fetchCalls++;
  assert.ok(url.includes('engine=google_shopping'), 'uses google_shopping engine');
  assert.ok(url.includes('api_key=TEST_KEY'), 'passes api key');
  return {
    ok: nextResponse.ok !== false,
    status: nextResponse.status || 200,
    json: async () => nextResponse.body,
  };
};

const SAMPLE = {
  shopping_results: [
    {
      position: 1,
      title: 'Levi’s Denim Trucker Jacket',
      product_link: 'https://example.com/levis',
      source: 'Levi’s',
      price: '$98.00',
      extracted_price: 98,
      thumbnail: 'https://img.example.com/levis.jpg',
      rating: 4.5,
      reviews: 1200,
    },
    {
      position: 2,
      title: 'Wrangler Denim Jacket',
      link: 'https://example.com/wrangler',
      source: 'Amazon',
      price: '$45.99',
      extracted_price: 45.99,
      thumbnail: 'https://img.example.com/wrangler.jpg',
    },
  ],
};

(async () => {
  // 1. No key → graceful no-key reason.
  serpapi.clearCache();
  serpapi.configure({ serpApiKey: '' });
  assert.strictEqual(serpapi.isEnabled(), false, 'disabled without key');
  let r = await serpapi.searchShopping('denim jacket');
  assert.deepStrictEqual(r, { success: false, reason: 'no-key' }, 'no-key reason');
  assert.strictEqual(fetchCalls, 0, 'no fetch without key');

  // 2. With key → parses products.
  serpapi.configure({ serpApiKey: 'TEST_KEY', country: 'US' });
  assert.strictEqual(serpapi.isEnabled(), true, 'enabled with key');
  nextResponse = { ok: true, body: SAMPLE };
  r = await serpapi.searchShopping('denim jacket', { num: 6 });
  assert.ok(r.success, 'search succeeds');
  assert.strictEqual(r.products.length, 2, 'two products');
  assert.strictEqual(r.products[0].title, 'Levi’s Denim Trucker Jacket');
  assert.strictEqual(r.products[0].extractedPrice, 98);
  assert.strictEqual(r.products[0].link, 'https://example.com/levis', 'prefers product_link');
  assert.strictEqual(r.products[1].link, 'https://example.com/wrangler', 'falls back to link');
  assert.strictEqual(r.products[0].rating, 4.5);
  assert.strictEqual(fetchCalls, 1, 'one fetch');

  // 3. Cache hit → no extra fetch.
  r = await serpapi.searchShopping('denim jacket');
  assert.ok(r.success && r.cached, 'served from cache');
  assert.strictEqual(fetchCalls, 1, 'still one fetch (cached)');

  // 4. API error body → success:false with message.
  serpapi.clearCache();
  nextResponse = { ok: true, body: { error: 'Invalid API key.' } };
  r = await serpapi.searchShopping('leather boots');
  assert.strictEqual(r.success, false, 'error surfaced');
  assert.strictEqual(r.error, 'Invalid API key.');

  // 5. Configure change clears cache (region switch).
  nextResponse = { ok: true, body: SAMPLE };
  await serpapi.searchShopping('sneakers');
  const before = fetchCalls;
  serpapi.configure({ country: 'IN' }); // region change → cache cleared
  await serpapi.searchShopping('sneakers');
  assert.strictEqual(fetchCalls, before + 1, 'cache cleared on region change');

  // 6. product-finder.fetchShopping merges products + keeps store links.
  productFinder.configure({ serpApiKey: 'TEST_KEY', amazonRegion: 'US' });
  nextResponse = { ok: true, body: SAMPLE };
  const det = [
    { label: 'denim jacket', searchQuery: 'navy blue denim jacket', confidence: 0.4 },
    { label: 'sneakers', searchQuery: 'white sneakers', confidence: 0.2 },
  ];
  const pf = await productFinder.fetchShopping(det, { maxItems: 4, perItem: 6 });
  assert.ok(pf.success && pf.provider === 'serpapi', 'fetchShopping ok');
  assert.strictEqual(pf.results.length, 2, 'two groups');
  assert.ok(pf.results[0].products.length === 2, 'group has products');
  assert.ok(pf.results[0].stores.length === 4, 'group keeps 4 store links');
  assert.strictEqual(pf.results[0].item, 'denim jacket', 'sorted by confidence');

  // 7. fetchShopping with no key → reason no-key (fallback path).
  productFinder.configure({ serpApiKey: '', amazonRegion: 'US' });
  const none = await productFinder.fetchShopping(det);
  assert.deepStrictEqual(none, { success: false, reason: 'no-key' });

  console.log('All SerpApi tests passed ✓');
})().catch((e) => {
  console.error('TEST FAILED:', e.message);
  process.exit(1);
});
