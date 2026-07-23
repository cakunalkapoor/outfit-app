// sidebar.js — Renderer logic for outfit detection sidebar
// NOTE: This script runs in a context-isolated renderer.
// It accesses IPC through window.sidebarAPI (exposed by preload.js).

const contentDiv = document.getElementById('content');
const closeBtn = document.getElementById('closeBtn');
const historyBtn = document.getElementById('historyBtn');

console.log('Sidebar loaded, waiting for results...');

// Listen for outfit detection results via the exposed API
window.sidebarAPI.onResults((data) => {
  console.log('Received outfit results (push):', data);
  displayResults(data);
});

// Listen for errors
window.sidebarAPI.onError((err) => {
  console.error('Outfit error:', err);
  showError(err.message || 'An error occurred');
});

// Watch-mode live updates
window.sidebarAPI.onWatchUpdate((data) => {
  renderWatchMode(data);
});

// Handshake: pull initial watch state on load in case watch mode was active
// before the sidebar opened.
window.sidebarAPI.getWatchState().then((data) => {
  if (data && data.active) renderWatchMode(data);
}).catch(() => { /* ignore */ });

// Local-CLIP model load/download status
window.sidebarAPI.onLocalStatus((status) => {
  // Only update if we're still showing the spinner (i.e. no results yet).
  const spinner = contentDiv.querySelector('.loading');
  if (!spinner) return;
  const span = spinner.querySelector('span');
  if (!span) return;
  if (status.state === 'downloading') {
    const pct = typeof status.percent === 'number' ? status.percent : 0;
    span.textContent = `Loading CLIP model… ${pct}% (first run only)`;
  } else if (status.state === 'ready') {
    span.textContent = 'Analyzing outfit...';
  }
});

// Handshake: on load, fetch any latest results that main.js already has cached
// (covers the race where main.js sent results before sidebar.js was ready)
window.sidebarAPI.getLatestResults().then((data) => {
  if (!data) return;
  console.log('Fetched cached results on load:', data);
  if (data.error) {
    showError(data.error);
  } else {
    displayResults(data);
  }
});

closeBtn.addEventListener('click', () => {
  window.sidebarAPI.closeSidebar();
});

historyBtn.addEventListener('click', () => renderHistory());
window.sidebarAPI.onShowHistory(() => renderHistory());

/** Escape text for safe insertion into HTML (labels come from the model). */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Display outfit detection results
 */
function displayResults(data) {
  const { capture, detections, products, localDetector, realProductsPending } = data;

  let html = '';

  // Banner when detection ran locally (no API key configured)
  if (localDetector) {
    html += `
      <div style="background:rgba(255,255,255,0.95);border-radius:8px;padding:12px;margin-bottom:16px;color:#3a4a8a;font-size:12px;line-height:1.4;">
        <strong>Local detection</strong> — using CLIP on your machine (no API calls).
        Faster &amp; private, but coarser than Claude. Add an Anthropic API key in
        Settings for richer descriptions like "navy wool blazer".
      </div>
    `;
  }

  // Show captured image with a drag-to-crop tool
  if (capture && capture.dataUrl) {
    html += `
      <div class="capture-block">
        <div class="crop-wrap" id="cropWrap">
          <img src="${capture.dataUrl}" alt="Captured screen" class="captured-image" id="capturedImg" draggable="false">
          <div class="crop-selection" id="cropSelection" style="display:none;"></div>
        </div>
        <div class="crop-bar">
          <span class="crop-hint">✂️ Drag on the image to search just that item</span>
          <button class="mini-btn" id="cropSearchBtn" style="display:none;">🔍 Search crop</button>
        </div>
      </div>`;
  }

  // Show detected items
  if (detections && detections.length > 0) {
    html += '<div class="detections-section">';
    html += '<h2>Detected Items</h2>';

    for (const detection of detections) {
      const confidencePercent = Math.round(detection.confidence * 100);
      html += `
        <div class="detection-item">
          <span class="detection-label">${escapeHtml(detection.label)}</span>
          <span class="detection-confidence">${confidencePercent}%</span>
        </div>
      `;
    }

    html += '</div>';
  }

  // Show where to shop for each detected item
  if (products && products.length > 0) {
    html += '<div class="products-section"><h2>Shop Similar Items</h2>';

    if (realProductsPending) {
      html += '<div class="products-loading"><div class="spinner-sm"></div><span>Finding real products…</span></div>';
    }

    for (const group of products) {
      html += renderProductGroup(group);
    }

    html += '</div>';
  }

  // Show empty state
  if (!detections || detections.length === 0) {
    html = `
      <div class="empty-state">
        <div class="empty-state-icon">🔍</div>
        <h2>No items detected</h2>
        <p>Try capturing a different screen with visible clothing.</p>
      </div>
    `;
  }

  contentDiv.innerHTML = html;

  // Attach click handlers (avoids inline onclick which fails under CSP)
  const clickable = contentDiv.querySelectorAll('[data-url]');
  clickable.forEach((el) => {
    el.addEventListener('click', () => {
      const url = el.getAttribute('data-url');
      if (url) window.sidebarAPI.openExternalLink(url);
    });
  });

  setupCropTool();
}

// ---- Drag-to-crop on the captured image ----
let cropState = null;        // { img, sel, btn, dragging, startX, startY, rect }
let cropGlobalsBound = false;

function clampNum(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/** Wire the crop overlay for the currently-rendered captured image (if any). */
function setupCropTool() {
  const wrap = document.getElementById('cropWrap');
  const img = document.getElementById('capturedImg');
  const sel = document.getElementById('cropSelection');
  const btn = document.getElementById('cropSearchBtn');
  if (!wrap || !img || !sel || !btn) { cropState = null; return; }

  cropState = { img, sel, btn, dragging: false, startX: 0, startY: 0, rect: null };
  img.addEventListener('mousedown', onCropDown);
  btn.addEventListener('click', onCropSearch);

  // Bind move/up on window once; they read the live cropState.
  if (!cropGlobalsBound) {
    window.addEventListener('mousemove', onCropMove);
    window.addEventListener('mouseup', onCropUp);
    cropGlobalsBound = true;
  }
}

function onCropDown(e) {
  if (!cropState) return;
  const { img, sel, btn } = cropState;
  const r = img.getBoundingClientRect();
  cropState.dragging = true;
  cropState.startX = clampNum(e.clientX - r.left, 0, r.width);
  cropState.startY = clampNum(e.clientY - r.top, 0, r.height);
  cropState.rect = null;
  btn.style.display = 'none';
  sel.style.display = 'block';
  sel.style.left = `${cropState.startX}px`;
  sel.style.top = `${cropState.startY}px`;
  sel.style.width = '0px';
  sel.style.height = '0px';
  e.preventDefault();
}

function onCropMove(e) {
  if (!cropState || !cropState.dragging) return;
  const { img, sel } = cropState;
  const r = img.getBoundingClientRect();
  const x = clampNum(e.clientX - r.left, 0, r.width);
  const y = clampNum(e.clientY - r.top, 0, r.height);
  const left = Math.min(cropState.startX, x);
  const top = Math.min(cropState.startY, y);
  const w = Math.abs(x - cropState.startX);
  const h = Math.abs(y - cropState.startY);
  sel.style.left = `${left}px`;
  sel.style.top = `${top}px`;
  sel.style.width = `${w}px`;
  sel.style.height = `${h}px`;
  cropState.rect = { left, top, w, h, dispW: r.width, dispH: r.height };
}

function onCropUp() {
  if (!cropState || !cropState.dragging) return;
  cropState.dragging = false;
  const { sel, btn, rect } = cropState;
  if (rect && rect.w > 8 && rect.h > 8) {
    btn.style.display = 'inline-block';
  } else {
    sel.style.display = 'none';
    btn.style.display = 'none';
    cropState.rect = null;
  }
}

function onCropSearch() {
  if (!cropState || !cropState.rect) return;
  const dataUrl = cropImageToDataUrl(cropState.img, cropState.rect);
  if (!dataUrl) return;
  showCropLoading();
  window.sidebarAPI.searchCrop(dataUrl).catch(() => {
    showError('Crop search failed. Please try again.');
  });
}

/** Crop the source image to the selection (mapped to natural pixels) → data URL. */
function cropImageToDataUrl(img, rect) {
  const scaleX = img.naturalWidth / rect.dispW;
  const scaleY = img.naturalHeight / rect.dispH;
  const sx = Math.round(rect.left * scaleX);
  const sy = Math.round(rect.top * scaleY);
  const sw = Math.round(rect.w * scaleX);
  const sh = Math.round(rect.h * scaleY);
  if (sw < 1 || sh < 1) return null;
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  try {
    return canvas.toDataURL('image/png');
  } catch (_e) {
    return null; // tainted canvas — shouldn't happen for same-origin data URLs
  }
}

function showCropLoading() {
  contentDiv.innerHTML = '<div class="loading"><div class="spinner"></div><span>Searching your crop…</span></div>';
}

/**
 * Render one detected item's shopping block: real product cards (when SerpApi
 * returned them) plus the store search-link row as a fallback / "search more".
 */
function renderProductGroup(group) {
  const hasReal = group.products && group.products.length > 0;
  const badgeText = group.item === 'Visual matches' ? 'Google Lens' : 'live prices';
  let h = '<div class="product-category">';
  h += `<div class="product-category-title">${escapeHtml(group.item)}`
    + `${hasReal ? `<span class="real-badge">${badgeText}</span>` : ''}</div>`;

  if (hasReal) {
    h += '<div class="product-grid">';
    for (const p of group.products) h += renderProductCard(p);
    h += '</div>';
    h += '<div class="store-label">Search more</div>';
  } else if (group.productsError) {
    h += `<div class="products-error">Couldn’t load live products (${escapeHtml(group.productsError)}). Showing search links.</div>`;
  }

  h += '<div class="store-grid">';
  for (const store of (group.stores || [])) {
    h += `<button class="store-btn" data-url="${escapeHtml(store.url)}">${escapeHtml(store.name)}</button>`;
  }
  h += '</div></div>';
  return h;
}

/** A single real product card (image, title, price, source, rating). */
function renderProductCard(p) {
  const img = p.thumbnail
    ? `<img class="product-image" src="${escapeHtml(p.thumbnail)}" alt="">`
    : '<div class="product-image"></div>';
  const price = p.price ? `<div class="product-price">${escapeHtml(p.price)}</div>` : '';
  const source = p.source ? `<div class="product-source">${escapeHtml(p.source)}</div>` : '';
  const rating = p.rating
    ? `<div class="product-rating">★ ${escapeHtml(String(p.rating))}${p.reviews ? ` (${escapeHtml(String(p.reviews))})` : ''}</div>`
    : '';
  return `
    <div class="product-card" data-url="${escapeHtml(p.link || '')}">
      ${img}
      <div class="product-info">
        <div class="product-title">${escapeHtml(p.title)}</div>
        ${price}
        ${source}
        ${rating}
      </div>
    </div>
  `;
}

/**
 * Show error message
 */
function showError(message) {
  contentDiv.innerHTML = `
    <div class="error">
      <h2>Error</h2>
      <p>${escapeHtml(message)}</p>
    </div>
  `;
}

/** Format seconds to "Xm Ys" or "Xh Ym". */
function fmtElapsed(seconds) {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

/** Format an absolute timestamp as "Xs ago". */
function fmtAgo(ts) {
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  return `${Math.floor(sec / 3600)}h ago`;
}

/** Format an absolute timestamp as a readable local date-time. */
function fmtDate(ts) {
  try { return new Date(ts).toLocaleString(); } catch (_e) { return String(ts); }
}

/** Render the list of saved watch sessions. */
async function renderHistory() {
  let sessions = [];
  try { sessions = await window.sidebarAPI.getHistory(); } catch (_e) { /* ignore */ }

  let html = '<div class="section-bar"><h2>Watch History</h2>';
  if (sessions.length) {
    html += '<button class="link-btn" data-action="clear-history">Clear all</button>';
  }
  html += '</div>';

  if (!sessions.length) {
    html += `
      <div class="empty-state">
        <div class="empty-state-icon">🕘</div>
        <h2>No saved sessions</h2>
        <p>Run Watch Mode, then stop it — the session is saved here.</p>
      </div>
    `;
  } else {
    for (const s of sessions) {
      const dur = Math.max(0, Math.round(((s.endedAt || s.startedAt) - s.startedAt) / 1000));
      html += `
        <div class="history-session">
          <div class="history-title">${escapeHtml(fmtDate(s.startedAt))}</div>
          <div class="history-meta">${s.itemCount} items · ${s.captureCount} captures · ${fmtElapsed(dur)}${s.errorCount ? ` · ${s.errorCount} errors` : ''}</div>
          <div class="history-actions">
            <button class="mini-btn" data-action="view" data-id="${escapeHtml(s.id)}">View</button>
            <button class="mini-btn secondary" data-action="export-json" data-id="${escapeHtml(s.id)}">JSON</button>
            <button class="mini-btn secondary" data-action="export-csv" data-id="${escapeHtml(s.id)}">CSV</button>
            <button class="mini-btn danger" data-action="delete" data-id="${escapeHtml(s.id)}">Delete</button>
          </div>
        </div>
      `;
    }
  }

  contentDiv.innerHTML = html;
  bindHistoryActions();
}

/** Render one saved session's items (store links + any product cards). */
async function renderHistorySession(id) {
  let session = null;
  try { session = await window.sidebarAPI.getHistorySession(id); } catch (_e) { /* ignore */ }
  if (!session) { renderHistory(); return; }

  let html = '<div class="section-bar">'
    + '<button class="link-btn" data-action="back-history">← History</button>'
    + `<button class="link-btn" data-action="export-json" data-id="${escapeHtml(id)}">Export JSON</button>`
    + '</div>';
  html += '<div class="history-meta" style="color:rgba(255,255,255,0.85);margin-bottom:12px;">'
    + `${escapeHtml(fmtDate(session.startedAt))} · ${session.items.length} items · ${session.captureCount} captures</div>`;

  if (!session.items.length) {
    html += '<div class="empty-state"><p>No items in this session.</p></div>';
  } else {
    for (const item of session.items) {
      const confPct = Math.round((item.confidence || 0) * 100);
      html += `<div class="product-category"><div class="product-category-title">${escapeHtml(item.label)}`
        + ` <span style="opacity:0.7;font-weight:400;font-size:11px;">· ${item.count}× · ${confPct}%</span></div>`;
      if (item.products && item.products.length) {
        html += '<div class="product-grid">';
        for (const p of item.products) html += renderProductCard(p);
        html += '</div>';
      }
      html += '<div class="store-grid">';
      for (const store of (item.stores || [])) {
        html += `<button class="store-btn" data-url="${escapeHtml(store.url)}">${escapeHtml(store.name)}</button>`;
      }
      html += '</div></div>';
    }
  }

  contentDiv.innerHTML = html;
  bindHistoryActions();
  contentDiv.querySelectorAll('[data-url]').forEach((el) => {
    el.addEventListener('click', () => {
      const url = el.getAttribute('data-url');
      if (url) window.sidebarAPI.openExternalLink(url);
    });
  });
}

/** Wire up the data-action buttons used by the history views. */
function bindHistoryActions() {
  contentDiv.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const action = el.getAttribute('data-action');
      const id = el.getAttribute('data-id');
      if (action === 'view') {
        renderHistorySession(id);
      } else if (action === 'back-history') {
        renderHistory();
      } else if (action === 'delete') {
        await window.sidebarAPI.deleteHistorySession(id);
        renderHistory();
      } else if (action === 'clear-history') {
        if (confirm('Delete all saved watch sessions?')) {
          await window.sidebarAPI.clearHistory();
          renderHistory();
        }
      } else if (action === 'export-json' || action === 'export-csv') {
        const fmt = action === 'export-csv' ? 'csv' : 'json';
        const orig = el.textContent;
        const res = await window.sidebarAPI.exportHistorySession(id, fmt);
        if (res && res.success) {
          el.textContent = 'Saved ✓';
          setTimeout(() => { el.textContent = orig; }, 1500);
        } else if (res && res.error) {
          alert('Export failed: ' + res.error);
        }
      }
    });
  });
}

/**
 * Render the watch-mode view (live-updating list of unique items seen).
 */
function renderWatchMode(data) {
  const { active, startedAt, captureCount, errorCount, items } = data;
  const elapsed = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;

  let html = '';

  // Status banner
  const statusBg = active ? '#28a745' : '#6c757d';
  const statusText = active ? 'Watch mode running' : 'Watch mode stopped';
  html += `
    <div style="background:${statusBg};color:white;border-radius:8px;padding:12px;margin-bottom:16px;">
      <strong>${statusText}</strong>
      <div style="font-size:12px;opacity:0.9;margin-top:4px;">
        ${captureCount} captures · ${items.length} unique items · running ${fmtElapsed(elapsed)}${errorCount ? ` · ${errorCount} errors` : ''}
      </div>
    </div>
  `;

  if (items.length === 0) {
    html += `
      <div class="empty-state">
        <div class="empty-state-icon">⏱️</div>
        <h2>${active ? 'Looking for outfits...' : 'No items found this session'}</h2>
        <p>Items will appear here as they're detected.</p>
      </div>
    `;
  } else {
    html += '<h2 style="color:white;margin:8px 0 12px;font-size:14px;text-transform:uppercase;letter-spacing:0.5px;">Items Seen This Session</h2>';
    for (const item of items) {
      const seenAgo = fmtAgo(item.lastSeenAt);
      const confPct = Math.round((item.confidence || 0) * 100);
      html += `
        <div class="product-category">
          <div class="product-category-title">${escapeHtml(item.label)}
            <span style="opacity:0.7;font-weight:400;font-size:11px;">· ${seenAgo} · ${item.count}× · ${confPct}%</span>
          </div>
      `;
      if (item.products && item.products.length > 0) {
        html += '<div class="product-grid">';
        for (const p of item.products) html += renderProductCard(p);
        html += '</div>';
      }
      html += '<div class="store-grid">';
      for (const store of (item.stores || [])) {
        html += `<button class="store-btn" data-url="${escapeHtml(store.url)}">${escapeHtml(store.name)}</button>`;
      }
      html += '</div></div>';
    }
  }

  contentDiv.innerHTML = html;
  contentDiv.querySelectorAll('[data-url]').forEach((el) => {
    el.addEventListener('click', () => {
      const url = el.getAttribute('data-url');
      if (url) window.sidebarAPI.openExternalLink(url);
    });
  });
}
