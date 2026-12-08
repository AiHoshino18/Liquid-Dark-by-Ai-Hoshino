'use strict';
/* Liquid Dark for Windows: song addresses.
 * On Android a song's address is a folder link like ".../tree/<folder>/document/<folder>/<path inside it>"; src/data.js takes the path INSIDE the music folder from it
 * (that path makes the song's id, so favourites, plays, playlists and history stay attached when the folder is picked again). Windows songs get addresses of the
 * same shape, so the app's own code works unchanged:  lfd:///tree/<encoded folder>/document/<encoded folder + "/" + path inside it>
 * uriOf(root, file) makes one, fileOf(uri) turns it back into the real file path. Forward slashes inside; Windows paths keep their drive letter. */
const path = require('node:path');
const PREFIX = 'lfd:///tree/';
const slash = p => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
function uriOf(root, file) {
  const r = slash(root), f = slash(file);
  const rel = f.toLowerCase().startsWith(r.toLowerCase() + '/') ? f.slice(r.length + 1) : path.basename(f);
  return PREFIX + encodeURIComponent(r) + '/document/' + encodeURIComponent(r + '/' + rel);
}
function fileOf(uri) {
  const s = String(uri || '');
  if (!s.startsWith(PREFIX)) return /^[a-zA-Z]:[\\/]|^\//.test(s) ? path.normalize(s) : '';   // a plain path (an .lrc or a cover) passes through
  const m = s.match(/\/document\/(.+)$/); if (!m) return '';
  try { return path.normalize(decodeURIComponent(m[1])); } catch { return ''; }
}
const rootOf = uri => { const m = String(uri || '').match(/^lfd:\/\/\/tree\/([^/]+)\/document\//); try { return m ? path.normalize(decodeURIComponent(m[1])) : ''; } catch { return ''; } };
const isUri = s => String(s || '').startsWith(PREFIX);
module.exports = { uriOf, fileOf, rootOf, isUri, PREFIX };
