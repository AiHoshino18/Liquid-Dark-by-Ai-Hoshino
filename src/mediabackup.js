// v325: pictures & videos backup (Settings > Backup & transfer). PURE helpers; the .zip itself is written / read on the phone by native-android/MediaBackup.java.
// Every picture / GIF / video you set is a file in filesDir/lfpics (name = picmirror key in hex) and every Canvas video a file in filesDir/canvas.
import { stamp } from './transfer.js';
export const MEDIA_KIND = 'liquid-dark-media';
export const mediaFileName = (now = new Date()) => `liquid-dark-pictures-${stamp(now)}.zip`;
export const MARKER_KEYS = ['lf.albpics', 'lf.songpics', 'lf.apics', 'lf.gpics'];
export const mediaManifest = (markers = {}, appVersion = '', now = new Date()) => JSON.stringify({ kind: MEDIA_KIND, version: 1, appVersion, exported: now.toISOString(), markers });
/** picmirror key 'lf-songpics:abc' -> { db: 'lf-songpics', k: 'abc' } (the IndexedDB copy to drop so the imported file wins), or null. */
export function dbOfKey(key) { const s = String(key || ''), i = s.indexOf(':'); if (i < 1 || !/^lf-[a-z-]+$/.test(s.slice(0, i)) || i === s.length - 1) return null; return { db: s.slice(0, i), k: s.slice(i + 1) }; }
/** Flags the app keeps beside the pictures: a profile / background picture is there. */
export const flagsOfKeys = keys => ({ haspf: keys.some(k => String(k).startsWith('lf-profile:')), hasbg: keys.some(k => String(k).startsWith('lf-background:')) });
/** The Canvas map from the backup, pointed at THIS phone's Canvas folder, on top of the current map. Only files that really came in are used. */
export function canvasMerge(current, importedText, files = [], dir = '') {
  const out = { ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}) }; let m = {};
  try { m = JSON.parse(importedText || '{}') || {}; } catch { m = {}; }
  if (typeof m !== 'object' || Array.isArray(m)) return out;
  const have = new Set(files), d = String(dir).replace(/\/+$/, '');
  for (const [id, p] of Object.entries(m)) { if (id === '__proto__' || typeof p !== 'string') continue; const base = p.split('/').pop(); if (have.has(base) && d) out[id] = d + '/' + base; }
  return out;
}
/** Markers from the backup merged into the phone's (lf.albpics ...): objects only, a value already on the phone wins. */
export function mergeMarkers(cur, inc) {
  const o = {}; for (const src of [inc, cur]) if (src && typeof src === 'object' && !Array.isArray(src)) for (const [k, v] of Object.entries(src)) if (k !== '__proto__' && (typeof v === 'string' || typeof v === 'number')) o[k] = v;
  return o;
}
export const mediaSummary = r => `${r.pics} picture${r.pics === 1 ? '' : 's'}, GIF${r.pics === 1 ? '' : 's'} and video${r.pics === 1 ? '' : 's'} · ${r.canvas} Canvas video${r.canvas === 1 ? '' : 's'}` + (r.skipped ? ` · ${r.skipped} unknown file${r.skipped === 1 ? '' : 's'} skipped` : '');
