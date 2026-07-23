// scripts/test-history.js — unit test for history.js (save / list / get / export
// / delete), with a mocked Electron `app` so it runs under plain node.
//
//   node scripts/test-history.js

const os = require('os');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

// Inject a fake `electron` module exposing app.getPath → a fresh temp dir.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outfit-hist-'));
const electronPath = require.resolve('electron');
require.cache[electronPath] = {
  id: electronPath,
  filename: electronPath,
  loaded: true,
  exports: { app: { getPath: () => tmp } },
};

const history = require('../history');

(function run() {
  history.clearAll();
  assert.strictEqual(history.listSessions().length, 0, 'starts empty');

  const session = {
    startedAt: Date.now() - 60000,
    endedAt: Date.now(),
    captureCount: 4,
    errorCount: 1,
    items: [
      {
        label: 'navy blue denim jacket',
        searchQuery: 'navy blue denim jacket',
        confidence: 0.42,
        count: 3,
        firstSeenAt: Date.now() - 50000,
        lastSeenAt: Date.now(),
        stores: [
          { name: 'Amazon', url: 'https://amazon.com/s?k=denim' },
          { name: 'Google Shopping', url: 'https://google.com/shop' },
        ],
        products: [{ title: 'Levi Jacket, Blue', price: '$98', link: 'https://x.com/levi' }],
      },
      {
        label: 'white sneakers',
        searchQuery: 'white sneakers',
        confidence: 0.2,
        count: 1,
        firstSeenAt: Date.now(),
        lastSeenAt: Date.now(),
        stores: [{ name: 'Amazon', url: 'https://amazon.com/s?k=sneakers' }],
      },
    ],
  };

  const saved = history.saveSession(session);
  assert.ok(saved && saved.id, 'saveSession returns id');
  assert.strictEqual(history.listSessions().length, 1, 'one session listed');

  const summary = history.listSessions()[0];
  assert.strictEqual(summary.itemCount, 2, 'summary item count');
  assert.strictEqual(summary.captureCount, 4, 'summary capture count');

  // Empty session is skipped.
  assert.strictEqual(history.saveSession({ items: [] }), null, 'empty session skipped');
  assert.strictEqual(history.listSessions().length, 1, 'still one session');

  const full = history.getSession(saved.id);
  assert.strictEqual(full.items.length, 2, 'getSession returns items');

  // JSON export.
  const json = history.exportSession(saved.id, 'json');
  assert.strictEqual(json.ext, 'json');
  const parsed = JSON.parse(json.content);
  assert.strictEqual(parsed.items.length, 2, 'json round-trips');

  // CSV export — header + 2 rows, with comma-containing field quoted.
  const csv = history.exportSession(saved.id, 'csv');
  assert.strictEqual(csv.ext, 'csv');
  const lines = csv.content.split('\n');
  assert.strictEqual(lines.length, 3, 'header + 2 rows');
  assert.ok(lines[0].startsWith('label,search_query,confidence'), 'csv header');
  assert.ok(lines[1].includes('"Levi Jacket, Blue"'), 'csv quotes comma field');
  assert.ok(lines[1].includes('$98'), 'csv includes price');

  // Delete.
  assert.strictEqual(history.deleteSession(saved.id), true, 'delete returns true');
  assert.strictEqual(history.listSessions().length, 0, 'empty after delete');

  // Cleanup.
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('All history tests passed ✓');
})();
