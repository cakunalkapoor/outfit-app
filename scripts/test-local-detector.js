// scripts/test-local-detector.js — smoke test for hierarchical local detection.
//
// Runs the real CLIP pipeline (downloads the model on first run to
// ~/.cache/outfit-detector). Tries a remote clothing photo, falls back to the
// app icon if offline. Prints flat vs hierarchical output so we can eyeball the
// color/material enrichment.
//
//   node scripts/test-local-detector.js [imagePathOrUrl]

const fs = require('fs');
const path = require('path');
const detector = require('../local-detector');

const CLOTHING_SAMPLES = [
  // Wikimedia Commons — person in a denim jacket (stable, permissively licensed).
  'https://upload.wikimedia.org/wikipedia/commons/thumb/3/3f/Denim_jacket.jpg/480px-Denim_jacket.jpg',
];

async function toDataUrl(src) {
  if (/^https?:\/\//.test(src)) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get('content-type') || 'image/jpeg';
    return `data:${ct};base64,${buf.toString('base64')}`;
  }
  const buf = fs.readFileSync(src);
  const ext = path.extname(src).slice(1) || 'png';
  return `data:image/${ext};base64,${buf.toString('base64')}`;
}

async function resolveImage(arg) {
  const candidates = arg ? [arg] : [...CLOTHING_SAMPLES, path.join(__dirname, '..', 'build', 'icon.png')];
  for (const c of candidates) {
    try {
      const dataUrl = await toDataUrl(c);
      console.log(`Using image: ${c}`);
      return dataUrl;
    } catch (e) {
      console.warn(`  (skip ${c}: ${e.message})`);
    }
  }
  throw new Error('No usable test image');
}

(async () => {
  // Optional model override: OUTFIT_LOCAL_MODEL=Marqo/marqo-fashionCLIP
  if (process.env.OUTFIT_LOCAL_MODEL) {
    detector.configure({ localModel: process.env.OUTFIT_LOCAL_MODEL });
    console.log(`Model override: ${process.env.OUTFIT_LOCAL_MODEL}`);
  }

  const dataUrl = await resolveImage(process.argv[2]);
  const imageData = { dataUrl };

  console.log('\n=== FLAT (hierarchical off) ===');
  const flat = await detector.detect(imageData, { hierarchical: false });
  console.dir(flat.detections, { depth: null });

  console.log('\n=== HIERARCHICAL (category → color/material) ===');
  const hier = await detector.detect(imageData, { hierarchical: true });
  console.dir(hier.detections, { depth: null });

  console.log(`\nmodel: ${detector.getModelId()}`);
  console.log('OK');
})().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});
