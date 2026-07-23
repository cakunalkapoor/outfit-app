// history.js — Persistence + export for watch-mode sessions.
//
// Each completed watch session (the set of unique garments seen, with counts and
// timestamps) is appended to a single JSON file in userData. The sidebar lists
// past sessions and can export any of them as JSON or CSV.

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const HISTORY_PATH = path.join(app.getPath('userData'), 'watch-history.json');
const MAX_SESSIONS = 100; // keep the most recent N; older sessions are dropped

function readAll() {
  try {
    if (fs.existsSync(HISTORY_PATH)) {
      const data = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf-8'));
      if (Array.isArray(data.sessions)) return data.sessions;
    }
  } catch (err) {
    console.error('Error reading watch history:', err);
  }
  return [];
}

function writeAll(sessions) {
  try {
    fs.mkdirSync(path.dirname(HISTORY_PATH), { recursive: true });
    fs.writeFileSync(HISTORY_PATH, JSON.stringify({ sessions }, null, 2));
  } catch (err) {
    console.error('Error writing watch history:', err);
  }
}

/**
 * Persist a finished watch session. Returns the stored session (with id), or
 * null if it was empty (nothing captured) and therefore skipped.
 * @param {Object} session - { startedAt, endedAt, captureCount, errorCount, items: [...] }
 */
function saveSession(session) {
  const items = Array.isArray(session.items) ? session.items : [];
  if (items.length === 0 && !session.captureCount) return null;

  const stored = {
    id: `${session.startedAt || Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    startedAt: session.startedAt || Date.now(),
    endedAt: session.endedAt || Date.now(),
    captureCount: session.captureCount || 0,
    errorCount: session.errorCount || 0,
    items,
  };

  const sessions = readAll();
  sessions.unshift(stored); // newest first
  writeAll(sessions.slice(0, MAX_SESSIONS));
  return stored;
}

/** List sessions as lightweight summaries (no per-item detail), newest first. */
function listSessions() {
  return readAll().map((s) => ({
    id: s.id,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    captureCount: s.captureCount,
    errorCount: s.errorCount,
    itemCount: Array.isArray(s.items) ? s.items.length : 0,
  }));
}

/** Full session (with items) by id, or null. */
function getSession(id) {
  return readAll().find((s) => s.id === id) || null;
}

function deleteSession(id) {
  const sessions = readAll();
  const next = sessions.filter((s) => s.id !== id);
  writeAll(next);
  return next.length !== sessions.length;
}

function clearAll() {
  writeAll([]);
}

/** Escape a value for safe inclusion in a CSV cell. */
function csvCell(value) {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Serialize a session for export.
 * @param {string} id
 * @param {'json'|'csv'} format
 * @returns {{ content: string, ext: string } | null}
 */
function exportSession(id, format) {
  const session = getSession(id);
  if (!session) return null;

  if (format === 'csv') {
    const headers = [
      'label', 'search_query', 'confidence', 'times_seen',
      'first_seen', 'last_seen',
      'top_product_title', 'top_product_price', 'top_product_link',
      'amazon_url', 'google_shopping_url',
    ];
    const rows = [headers.join(',')];
    for (const item of session.items) {
      const top = (item.products && item.products[0]) || {};
      const amazon = (item.stores || []).find((s) => s.name === 'Amazon');
      const gshop = (item.stores || []).find((s) => s.name === 'Google Shopping');
      rows.push([
        csvCell(item.label),
        csvCell(item.searchQuery),
        csvCell(item.confidence != null ? item.confidence.toFixed(3) : ''),
        csvCell(item.count),
        csvCell(item.firstSeenAt ? new Date(item.firstSeenAt).toISOString() : ''),
        csvCell(item.lastSeenAt ? new Date(item.lastSeenAt).toISOString() : ''),
        csvCell(top.title),
        csvCell(top.price),
        csvCell(top.link),
        csvCell(amazon && amazon.url),
        csvCell(gshop && gshop.url),
      ].join(','));
    }
    return { content: rows.join('\n'), ext: 'csv' };
  }

  // Default: JSON.
  return { content: JSON.stringify(session, null, 2), ext: 'json' };
}

module.exports = {
  saveSession,
  listSessions,
  getSession,
  deleteSession,
  clearAll,
  exportSession,
  HISTORY_PATH,
};
