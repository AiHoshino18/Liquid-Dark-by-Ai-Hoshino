'use strict';
/* Liquid Dark for Windows (v405g): what to do with files / folders dropped on the window (File Explorer drag and drop).
 * Folders join the music folders (never twice); songs inside a music folder are answered with their uri (the page plays them); songs outside one
 * are named in "outside" (the page asks for their folder instead). */
const fs = require('node:fs'), path = require('node:path');
const { uriOf } = require('./paths.cjs');
const SONG = /\.(flac|mp3|m4a|mp4|aac|ogg|oga|opus|wav|wave)$/i;
const same = (a, b) => path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
const inside = (file, root) => file.toLowerCase().startsWith(path.normalize(root).toLowerCase().replace(/[\\/]+$/, '') + path.sep);
function dropPaths(paths, library) {
  const dirs = [], songs = [], outside = [];
  for (const p of paths || []) { try { const st = fs.statSync(p); if (st.isDirectory()) dirs.push(p); else if (SONG.test(p)) songs.push(p); } catch { } }
  const had = library.folders(), fresh = dirs.filter((d, i) => !had.some(h => same(h, d)) && dirs.findIndex(x => same(x, d)) === i);
  if (fresh.length) library.setFolders([...had, ...fresh]);
  const roots = library.folders(), uris = [];
  for (const s of songs) { const r = roots.find(rt => inside(s, rt)); if (r) uris.push(uriOf(r, s)); else outside.push(path.basename(s)); }
  return { added: fresh.length, dirs: dirs.map(d => path.basename(d)), uris, outside };
}
module.exports = { dropPaths };
