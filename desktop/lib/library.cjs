'use strict';
/* Liquid Dark for Windows: the music library. Same job and the same song records as LiquidNative.scan() / getLibrary() on Android:
 * walk the chosen music folder(s), read every song's tags, picture, length and quality (music-metadata), match its .lrc file and folder picture,
 * keep a cache so an unchanged file (same time and size) is never read again, and report progress (phase walk -> read -> save).
 * Record: { uri, title, artist, albumArtist, aaTag, album, genre, label, composer, year, track, disc, dur, bits, khz, fmt, kbps, lyric, lyricEmb, lyricLrc, lrc, cover, coverSrc, added }. */
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
const { uriOf, fileOf } = require('./paths.cjs');

const AUDIO = new Set(['.flac', '.mp3', '.m4a', '.mp4', '.aac', '.ogg', '.oga', '.opus', '.wav', '.wave']);
const PICS = ['cover', 'folder', 'front', 'album', 'albumart', 'albumartsmall', 'thumb'];
const PIC_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const SKIP_DIR = /^(\$recycle\.bin|system volume information|\.|node_modules$)/i;
const CACHE_V = 3;   // v405b: 2 = ALAC plays now (ffmpeg); v405e: 3 = bit depth / kHz / format read again (v405b lost them from the record)
let mm = null;   // music-metadata is an ES module
const meta = async () => mm || (mm = await import('music-metadata'));

const stripExt = n => n.replace(/\.[^.]+$/, '');
const num = v => { const m = /\d+/.exec(String(v ?? '')); return m ? Number(m[0]) : 0; };
const join = v => (Array.isArray(v) ? v.filter(Boolean).map(String).join('; ') : v ? String(v) : '');
const normName = s => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, '');

/** Embedded lyrics of music-metadata -> LRC text (synced) or plain text. */
/* Lyrics stored under any tag name (LYRICS, UNSYNCEDLYRICS, SYNCEDLYRICS, TXXX:LYRICS, ...; LYRICIST is not lyrics), like lyricsFromTags() on Android:
   synced first, then text with [mm:ss] stamps, then plain. */
function lyricsFromNative(native) {
  let sync = '', stamped = '', plain = '';
  for (const list of Object.values(native || {})) for (const tg of list || []) {
    const k = String(tg && tg.id || '').toUpperCase().replace(/[^A-Z]/g, ''); if (!(k.includes('LYRICS') || k.includes('USLT') || k.includes('SYLT') || (k.includes('LYRIC') && !k.includes('LYRICIST')))) continue;
    const v = tg.value; const txt = typeof v === 'string' ? v : v && typeof v.text === 'string' ? v.text : ''; if (!txt.trim()) continue;
    if (!k.includes('UNSYNC') && (k.includes('SYNC') || k.includes('SYLT'))) sync = sync || txt; else if (/\[\d{1,3}:\d{2}/.test(txt)) stamped = stamped || txt; else plain = plain || txt;
  }
  return sync || stamped || plain;
}
function lyricsText(common, native) {
  const ls = (common && common.lyrics) || [];
  for (const l of ls) if (l && Array.isArray(l.syncText) && l.syncText.length && l.syncText.some(x => x && x.timestamp != null)) {
    return l.syncText.map(x => { const ms = Math.max(0, x.timestamp || 0), cs = Math.floor(ms / 10); return `[${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}]${x.text || ''}`; }).join('\n');
  }
  for (const l of ls) { const t = typeof l === 'string' ? l : l && (l.text || (Array.isArray(l.syncText) ? l.syncText.map(x => x.text).join('\n') : '')); if (t && t.trim()) return t; }
  return lyricsFromNative(native);
}
const plainLyrics = t => String(t || '').replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).join('\n');
const joinLy = (a, b) => [a, b].filter(s => s && s.trim()).join('\n');
function fmtOf(format, ext) {
  const c = String(format.codec || '').toLowerCase(), ct = String(format.container || '').toLowerCase();
  if (c.includes('flac') || ext === '.flac') return 'FLAC';
  if (c.includes('alac')) return 'ALAC';
  if (c.includes('mpeg') && c.includes('3') || ext === '.mp3') return 'MP3';
  if (c.includes('opus')) return 'Opus';
  if (c.includes('vorbis')) return 'Vorbis';
  if (c.includes('pcm') || ct.includes('wave') || ext === '.wav' || ext === '.wave') return 'WAV';
  return 'AAC';
}
const PLAYS = new Set(['FLAC', 'MP3', 'AAC', 'ALAC', 'Opus', 'Vorbis', 'WAV']);   // v405b: ffmpeg (lib/pcm.cjs) plays all of them, ALAC included

function create({ dataDir, emit, log = () => {} }) {
  const coversDir = path.join(dataDir, 'covers'), cacheFile = path.join(dataDir, 'library.json'), cfgFile = path.join(dataDir, 'folders.json');
  fs.mkdirSync(coversDir, { recursive: true });
  let scanning = false;
  const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const writeJson = (f, v) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, f); };
  const folders = () => { const c = readJson(cfgFile); return Array.isArray(c && c.folders) ? c.folders.filter(x => typeof x === 'string' && x) : []; };
  const setFolders = list => writeJson(cfgFile, { folders: [...new Set(list.map(f => path.normalize(f)))] });
  const loadCache = () => { const c = readJson(cacheFile); return c && c.v === CACHE_V && c.files ? c : { v: CACHE_V, files: {} }; };
  const tracksOf = c => Object.values(c.files).filter(e => e && e.t).map(e => ({ ...e.t, added: e.m }));

  async function saveCover(data, fmt) {
    const h = crypto.createHash('sha1').update(data).digest('hex').slice(0, 24), ext = /png/i.test(fmt) ? '.png' : /webp/i.test(fmt) ? '.webp' : /gif/i.test(fmt) ? '.gif' : '.jpg';
    const f = path.join(coversDir, h + ext);
    if (!fs.existsSync(f)) {   // two songs of one album share a picture and may be read at the same moment: each writes its own temp file
      const tmp = f + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
      await fsp.writeFile(tmp, data);
      try { await fsp.rename(tmp, f); } catch (e) { try { await fsp.unlink(tmp); } catch { } if (!fs.existsSync(f)) throw e; }
    }
    return f;
  }
  /** Folder picture of a directory (cover.jpg, folder.png ...), or ''. */
  function folderCover(dirFiles, dir) {
    let best = '', rank = 99;
    for (const n of dirFiles) { const ext = path.extname(n).toLowerCase(); if (!PIC_EXT.has(ext)) continue; const b = stripExt(n).toLowerCase(), r = PICS.findIndex(p => b === p || b.startsWith(p + ' ') || b.startsWith(p + '_')); if (r >= 0 && r < rank) { rank = r; best = path.join(dir, n); } }
    return best;
  }
  /** The .lrc of a song in its own folder: same name ("Song.flac" -> "Song.lrc"), else "Artist - Title.lrc" / "Title.lrc". */
  function lrcFor(dirFiles, dir, file, title, artist) {
    const lrcs = dirFiles.filter(n => /\.lrc$/i.test(n)); if (!lrcs.length) return '';
    const base = stripExt(path.basename(file)).toLowerCase();
    let hit = lrcs.find(n => stripExt(n).toLowerCase() === base);
    if (!hit && title) { const want = [normName(artist + title), normName(title)]; hit = lrcs.find(n => want.includes(normName(stripExt(n).replace(/\s+-\s+/, '')))) || ''; }
    return hit ? path.join(dir, hit) : '';
  }
  const readText = require('./lrctext.cjs').readLrcText;   // v405e: the phone's encoding detection

  /** What music-metadata read -> { t: the song record, pic: its embedded picture or null }; null = a format the player can not play. Also used by the online library (lib/online.cjs). */
  function recordOf(r, { uri, name, size = 0 }) {
    const ext = path.extname(name).toLowerCase();
    const f = r.format || {}, c = r.common || {};
    const fmt = fmtOf(f, ext); if (!PLAYS.has(fmt)) { log('skip (Windows can not play ' + fmt + '): ' + name); return null; }
    const tagAA = c.albumartist && String(c.albumartist).trim();
    const title = c.title && String(c.title).trim() ? String(c.title) : stripExt(name);
    const artist = c.artist && String(c.artist).trim() ? String(c.artist) : 'Unknown Artist';
    const t = {
      uri, title, artist, albumArtist: tagAA || (c.compilation ? 'Various Artists' : ''), aaTag: !!tagAA,
      album: c.album && String(c.album).trim() ? String(c.album) : 'Unknown Album', genre: join(c.genre), label: join(c.label), composer: join(c.composer),
      year: c.year || num(c.date || c.originaldate), track: (c.track && c.track.no) || 0, disc: (c.disk && c.disk.no) || 0,
      dur: Math.round(f.duration || 0), durMs: Math.round((f.duration || 0) * 1000),   // v405b: durMs = the exact length, for the player (skip silence ends the song where its sound ends)
      bits: fmt === 'FLAC' || fmt === 'WAV' ? f.bitsPerSample || 0 : 0, khz: f.sampleRate ? Math.round(f.sampleRate / 100) / 10 : 0, fmt,
      kbps: f.bitrate ? Math.round(f.bitrate / 1000) : 0,
    };
    if (!t.kbps && t.dur > 0) t.kbps = Math.round(size * 8 / t.dur / 1000);
    const emb = lyricsText(c, r.native); t.lyricEmb = plainLyrics(emb); t.lyric = t.lyricEmb;
    const pics = c.picture || [], pic = pics.find(p => /front/i.test(p.type || '')) || pics[0];
    return { t, pic: pic && pic.data && pic.data.length ? Buffer.from(pic.data) : null, picFmt: pic && pic.format || '' };
  }

  async function readTrack(file, root, dirFiles) {
    const { parseFile } = await meta();
    const r = await parseFile(file, { duration: true, skipPostHeaders: true });
    let size = 0; try { size = fs.statSync(file).size; } catch { }
    const o = recordOf(r, { uri: uriOf(root, file), name: path.basename(file), size }); if (!o) return null;
    const { t } = o, dir = path.dirname(file), { title, artist } = t;
    if (o.pic) { t.cover = await saveCover(o.pic, o.picFmt); t.coverSrc = 'file'; }
    else { const fc = folderCover(dirFiles, dir); if (fc) { t.cover = fc; t.coverSrc = 'folder'; } }
    const lr = lrcFor(dirFiles, dir, file, title, artist);
    if (lr) { t.lrc = lr; t.lyric = joinLy(t.lyricEmb, plainLyrics(readText(lr))); t.lyricLrc = lr; }
    return t;
  }

  async function walk(roots) {
    const out = [], dirs = new Map();
    const go = async (root, dir, depth) => {
      if (depth > 40) return;
      let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
      dirs.set(dir, ents.filter(e => e.isFile()).map(e => e.name));
      for (const e of ents) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP_DIR.test(e.name)) await go(root, p, depth + 1); }
        else if (e.isFile() && AUDIO.has(path.extname(e.name).toLowerCase())) { out.push({ root, file: p, dir }); if (out.length % 200 === 0) emit('onScanProgress', { done: 0, total: 0, phase: 'walk', found: out.length }); }
      }
    };
    for (const r of roots) await go(r, r, 0);
    return { files: out, dirs };
  }

  async function scan(opts = {}) {
    const roots = folders().filter(f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } });
    if (!folders().length) throw new Error('no folder');
    if (scanning) throw new Error('busy');
    scanning = true;
    try {
      const old = loadCache(), fresh = { v: CACHE_V, files: {} };
      emit('onScanProgress', { done: 0, total: 0, phase: 'walk' });
      const { files, dirs } = await walk(roots);
      const total = files.length; let done = 0, added = 0, reused = 0, newSongs = 0, touched = 0, lastEmit = 0, cover = '', name = '';
      emit('onScanProgress', { done: 0, total, phase: 'read' });
      const tick = force => { const now = Date.now(); if (!force && now - lastEmit < 70) return; lastEmit = now; const o = { done, total, phase: 'read', name }; if (cover) { o.cover = cover; cover = ''; } emit('onScanProgress', o); };
      let next = 0;
      const worker = async () => {
        while (next < files.length) {
          const { root, file, dir } = files[next++]; const key = file;
          try {
            const st = await fsp.stat(file), m = Math.round(st.mtimeMs), s = st.size, prev = old.files[key];
            const dirFiles = dirs.get(dir) || [];
            if (!opts.forceArt && prev && prev.m === m && prev.s === s && prev.skip) fresh.files[key] = prev;
            else if (!opts.forceArt && prev && prev.m === m && prev.s === s && prev.t) {
              const t = { ...prev.t }, lrB = t.lrc || '', cvB = t.cover || '';
              t.uri = uriOf(root, file);
              const lr = lrcFor(dirFiles, dir, file, t.title, t.artist);
              if (lr) { t.lrc = lr; t.lyric = joinLy(t.lyricEmb, plainLyrics(readText(lr))); t.lyricLrc = lr; } else { delete t.lrc; delete t.lyricLrc; t.lyric = t.lyricEmb || ''; }
              const fc = folderCover(dirFiles, dir);
              if (fc && (!t.cover || t.coverSrc === 'folder')) { t.cover = fc; t.coverSrc = 'folder'; } else if (!fc && t.coverSrc === 'folder') { delete t.cover; delete t.coverSrc; }
              if (t.cover && t.coverSrc === 'file' && !fs.existsSync(t.cover)) { const r2 = await readTrack(file, root, dirFiles); if (r2) Object.assign(t, r2); }
              if (lrB !== (t.lrc || '') || cvB !== (t.cover || '')) touched++;
              fresh.files[key] = { m, s, t }; reused++; cover = t.cover || cover;
            } else {
              const t = await readTrack(file, root, dirFiles);
              fresh.files[key] = t ? { m, s, t } : { m, s, skip: true };
              if (t) { added++; if (!prev) newSongs++; cover = t.cover || cover; }
            }
          } catch (e) { log('scan: skipped ' + file + ': ' + (e && e.message)); if (old.files[key]) fresh.files[key] = old.files[key]; }
          name = stripExt(path.basename(file)); done++; tick(done === total);
        }
      };
      await Promise.all(Array.from({ length: Math.min(8, Math.max(1, files.length)) }, worker));
      emit('onScanProgress', { done: total, total, phase: 'save' });
      let removed = 0; for (const k of Object.keys(old.files)) if (!fresh.files[k]) removed++;
      writeJson(cacheFile, fresh);
      cleanupCovers(fresh);
      return { tracks: tracksOf(fresh), added, reused, newSongs, removed, touched };
    } finally { scanning = false; }
  }
  function cleanupCovers(cache) {
    try {
      const used = new Set(Object.values(cache.files).map(e => e && e.t && e.t.cover).filter(Boolean).map(p => path.normalize(p)));
      for (const n of fs.readdirSync(coversDir)) { const p = path.join(coversDir, n); if (!used.has(p) && Date.now() - fs.statSync(p).mtimeMs > 60000) fs.unlinkSync(p); }
    } catch { }
  }
  function getLibrary() {
    const exists = fs.existsSync(cacheFile), c = loadCache();
    return { tracks: tracksOf(c), cached: exists, hasFolder: folders().length > 0 };
  }
  /** One song read again after its tags changed (Edit tags): the cache entry is replaced so the next start shows the new tags. */
  async function refresh(file) {
    const c = loadCache(), prev = c.files[file]; if (!prev) return null;
    const root = (folders().find(r => file.toLowerCase().startsWith(path.normalize(r).toLowerCase() + path.sep))) || path.dirname(file);
    let dirFiles = []; try { dirFiles = fs.readdirSync(path.dirname(file)); } catch { }
    const st = fs.statSync(file), t = await readTrack(file, root, dirFiles);
    c.files[file] = t ? { m: Math.round(st.mtimeMs), s: st.size, t } : { m: Math.round(st.mtimeMs), s: st.size, skip: true };
    writeJson(cacheFile, c); return t;
  }
  /** v405b: a song's exact length in ms (the player's queue items carry none), from the library cache */
  let durMap = null, durAt = 0;
  function durOf(file) {
    try { const m = fs.statSync(cacheFile).mtimeMs; if (!durMap || m !== durAt) { durAt = m; durMap = new Map(); const c = loadCache(); for (const [k, v] of Object.entries(c.files)) if (v && v.t) durMap.set(path.normalize(k).toLowerCase(), v.t.durMs || (v.t.dur || 0) * 1000); } } catch { return 0; }
    return durMap.get(path.normalize(file).toLowerCase()) || 0;
  }
  return { scan, getLibrary, folders, durOf, setFolders, refresh, readTrack, recordOf, lyricsText, plainLyrics, isScanning: () => scanning, fileOf };
}
module.exports = { create, lyricsText, lyricsFromNative, plainLyrics, fmtOf, AUDIO };
