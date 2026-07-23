// scripts/test-timezone.js — unit test for timezone→country detection and its
// effect on Amazon region. Run: node scripts/test-timezone.js

const assert = require('assert');
const tz = require('../timezone-country');
const productFinder = require('../product-finder');

// --- mapping ---
assert.strictEqual(tz.countryFromTimezone('Asia/Kolkata'), 'IN');
assert.strictEqual(tz.countryFromTimezone('Asia/Calcutta'), 'IN', 'legacy alias');
assert.strictEqual(tz.countryFromTimezone('America/New_York'), 'US');
assert.strictEqual(tz.countryFromTimezone('America/Toronto'), 'CA');
assert.strictEqual(tz.countryFromTimezone('Europe/London'), 'GB');
assert.strictEqual(tz.countryFromTimezone('Australia/Sydney'), 'AU');
assert.strictEqual(tz.countryFromTimezone('America/Sao_Paulo'), 'BR');
assert.strictEqual(tz.countryFromTimezone('Made/Up'), null, 'unknown → null');
assert.strictEqual(tz.countryFromTimezone(null), null, 'null → null');
assert.strictEqual(tz.countryFromTimezone(undefined), null, 'undefined → null');

// --- live system timezone ---
const live = tz.detectTimezone();
assert.ok(typeof live === 'string' && live.length > 0, 'detects a system timezone');
console.log(`This machine: timezone=${live} → country=${tz.countryFromTimezone(live) || '(unmapped, will use locale)'}`);

// --- effect on Amazon storefront + region info (auto mode) ---
productFinder.configure({ amazonRegion: 'auto', detectedCountryCode: 'IN', detectedTimezone: 'Asia/Kolkata' });
let info = tz; // shadow guard
const region = productFinder.getRegionInfo();
assert.strictEqual(region.detectedCountry, 'IN');
assert.strictEqual(region.detectedTimezone, 'Asia/Kolkata');
assert.strictEqual(region.autoTld, 'in', 'India → amazon.in');

const links = productFinder.searchProducts([{ label: 'denim jacket', searchQuery: 'denim jacket', confidence: 0.5 }]);
const amazon = links.results[0].stores.find((s) => s.name === 'Amazon');
assert.ok(amazon.url.includes('amazon.in'), `Amazon link uses amazon.in (${amazon.url})`);

// A US timezone flips the storefront.
productFinder.configure({ amazonRegion: 'auto', detectedCountryCode: 'US', detectedTimezone: 'America/New_York' });
const links2 = productFinder.searchProducts([{ label: 'sneakers', searchQuery: 'sneakers', confidence: 0.5 }]);
assert.ok(links2.results[0].stores.find((s) => s.name === 'Amazon').url.includes('amazon.com'));

// Manual override beats auto-detection.
productFinder.configure({ amazonRegion: 'CA', detectedCountryCode: 'US', detectedTimezone: 'America/New_York' });
assert.strictEqual(productFinder.getRegionInfo().currentTld, 'ca', 'manual region overrides timezone');

console.log('All timezone tests passed ✓');
