'use strict';
/* Liquid Dark for Windows: tags, covers and lyrics INSIDE the music files, and the .lrc files next to them.
 * Same calls and answers as on Android (LiquidNative readTags / writeTags / getLyrics / getSongInfo / lrcFiles / writeLrc / deleteLrc):
 *  - readTags({ uri }) -> { kind, title, artist, album, albumArtist, genre, year, track, composer, disc, comment, label, lyrics } as the FILE has them now;
 *  - writeTags({ uri, ...fields, cover | coverFile | coverRemove, emptyLyrics }) -> { kind, moved: false, inPlace: true, oldCover? }: a copy of the song is kept
 *    while writing, the result is read back, and the old file is put back if anything went wrong (never a half-written song);
 *  - getLyrics({ uri, lrc, only }) -> { text, from: 'lrc' | 'embedded' | '', lrc? };
 *  - getSongInfo({ uri, lrc }) -> { tags, tech, pics, lrc } for Song Info;
 *  - lrcFiles / writeLrc / deleteLrc on real .lrc files in the song's own folder.
 * Writing uses node-taglib-sharp (FLAC, MP3, M4A, Ogg Vorbis / Opus, WAV); reading uses music-metadata. */
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
const { fileOf } = require('./paths.cjs');
const { lyricsText } = require('./library.cjs');
let mm = null; const meta = async () => mm || (mm = await import('music-metadata'));
let TL = null; const tl = () => TL || (TL = require('node-taglib-sharp'));
const EMPTY_LYRICS_MARK = ' ';   // v382 on Android writes an empty lyrics tag on purpose; a single space is the closest every format keeps

function kindOf(file, format) {
  const ext = path.extname(file).toLowerCase(), c = String((format && format.container) || '').toLowerCase();
  if (ext === '.flac' || c.includes('flac')) return 'flac';
  if (ext === '.mp3') return 'mp3';
  if (ext === '.m4a' || ext === '.mp4' || ext === '.aac' || c.includes('mp4') || c.includes('m4a')) return 'm4a';
  if (ext === '.opus') return 'opus';
  if (ext === '.ogg' || ext === '.oga') return 'ogg';
  if (ext === '.wav' || ext === '.wave') return 'wav';
  return '';
}
const join = v => (Array.isArray(v) ? v.filter(x => x != null && String(x).trim()).map(String).join('; ') : v != null ? String(v) : '');
const { readLrc, readLrcText } = require('./lrctext.cjs');   // v405e: .lrc encodings found like the phone (UTF-8 BOM / UTF-16 / UTF-8 / GBK / Latin-1)
const readText = readLrcText;

function create({ dataDir, library, log = () => {} }) {
  const undoDir = path.join(dataDir, 'cover-undo'); fs.mkdirSync(undoDir, { recursive: true });
  const need = uri => { const f = fileOf(uri); if (!f) throw new Error('no song'); if (!fs.existsSync(f)) throw new Error('the song is no longer there'); return f; };

  async function readTags({ uri }) {
    const f = need(uri), { parseFile } = await meta(), r = await parseFile(f, { skipCovers: true }), c = r.common || {}, o = { kind: kindOf(f, r.format) };
    const put = (k, v) => { const s = join(v).trim(); if (s) o[k] = s; };
    put('title', c.title); put('artist', c.artists && c.artists.length > 1 ? c.artists : c.artist); put('album', c.album); put('albumArtist', c.albumartist); put('genre', c.genre);
    put('year', c.date || c.year); put('track', c.track && c.track.no); put('disc', c.disk && c.disk.no); put('composer', c.composer); put('lyricist', c.lyricist);
    put('comment', (c.comment || []).map(x => (typeof x === 'string' ? x : x && x.text) || '')); put('label', c.label);
    const ly = lyricsText(c, r.native); if (ly && ly.trim()) o.lyrics = ly;
    return o;
  }

  async function writeTags(o) {
    const f = need(o.uri), kind = kindOf(f); if (!kind) throw new Error('the app can not write into this kind of file');
    const { File, Picture, PictureType, ByteVector } = tl();
    const bak = f + '.liquid-backup';
    await fsp.copyFile(f, bak);   // the song as it was: put back if anything below fails
    let oldCover;
    try {
      const t = File.createFromPath(f), tag = t.tag, has = k => Object.prototype.hasOwnProperty.call(o, k), str = k => String(o[k] ?? '').trim();
      if (has('title')) tag.title = str('title') || undefined;
      if (has('artist')) tag.performers = str('artist') ? [str('artist')] : [];
      if (has('album')) tag.album = str('album') || undefined;
      if (has('albumArtist')) tag.albumArtists = str('albumArtist') ? [str('albumArtist')] : [];
      if (has('genre')) tag.genres = str('genre') ? [str('genre')] : [];
      if (has('year')) tag.year = Number((/\d{4}/.exec(str('year')) || [0])[0]) || 0;
      if (has('track')) tag.track = Number((/\d+/.exec(str('track')) || [0])[0]) || 0;
      if (has('disc')) tag.disc = Number((/\d+/.exec(str('disc')) || [0])[0]) || 0;
      if (has('composer')) tag.composers = str('composer') ? [str('composer')] : [];
      if (has('comment')) tag.comment = str('comment') || undefined;
      if (has('label')) { try { tag.publisher = str('label') || undefined; } catch { } }
      if (o.emptyLyrics) tag.lyrics = EMPTY_LYRICS_MARK; else if (has('lyrics')) tag.lyrics = String(o.lyrics ?? '') || undefined;
      const coverB64 = o.cover, coverFile = o.coverFile;
      if (coverB64 || coverFile || o.coverRemove) {
        const pics = tag.pictures || [], front = pics.find(p => p.type === PictureType.FrontCover) || pics[0];
        oldCover = '';
        if (front && front.data && front.data.length > 0) {
          const bytes = Buffer.from(front.data.toByteArray()), png = bytes[0] === 0x89 && bytes[1] === 0x50;
          oldCover = path.join(undoDir, 'c' + Date.now() + (png ? '.png' : '.jpg')); fs.writeFileSync(oldCover, bytes);
        }
        let data = null;
        if (coverB64) { const s = String(coverB64), c = s.indexOf(','); data = Buffer.from(s.startsWith('data:') && c > 0 ? s.slice(c + 1) : s, 'base64'); if (!data.length) throw new Error('the picture is empty'); }
        else if (coverFile) { const p = path.resolve(String(coverFile)); if (!p.startsWith(path.resolve(undoDir) + path.sep) || !fs.existsSync(p)) throw new Error('that picture is no longer there'); data = fs.readFileSync(p); }
        const rest = pics.filter(p => p !== front);
        if (data) {
          const pic = Picture.fromData(ByteVector.fromByteArray(data)); pic.type = PictureType.FrontCover;
          pic.mimeType = data[0] === 0x89 && data[1] === 0x50 ? 'image/png' : data[0] === 0x47 ? 'image/gif' : data[0] === 0x52 && data[8] === 0x57 ? 'image/webp' : 'image/jpeg';
          tag.pictures = [pic, ...rest];
        } else tag.pictures = rest;
      }
      t.save(); t.dispose();
      const { parseFile } = await meta(); const chk = await parseFile(f, { duration: true, skipCovers: true });   // the song still reads, with its sound
      if (!chk || !chk.format || !(chk.format.duration > 0 || chk.format.numberOfSamples > 0 || chk.format.sampleRate > 0)) throw new Error('the song did not read back after writing');
      await fsp.unlink(bak);
    } catch (e) {
      try { await fsp.copyFile(bak, f); await fsp.unlink(bak); } catch (e2) { log('could not put the song back: ' + e2.message + ' (copy kept at ' + bak + ')'); }
      throw e;
    }
    try { if (library) await library.refresh(f); } catch (e) { log('refresh after writeTags: ' + e.message); }
    const r = { kind, moved: false, inPlace: true }; if (oldCover !== undefined) r.oldCover = oldCover; return r;
  }

  async function getLyrics({ uri, lrc = '', only = '' }) {
    let text = '', from = '';
    if (only !== 'embedded' && lrc) { try { const p = fileOf(lrc) || lrc; if (fs.existsSync(p)) { text = readText(p); from = 'lrc'; } } catch { } }
    if (!text.trim() && only !== 'lrc') {
      const f = fileOf(uri);
      if (f && fs.existsSync(f)) { const { parseFile } = await meta(); try { const r = await parseFile(f, { skipCovers: true }); const t = lyricsText(r.common, r.native); if (t && t.trim()) { text = t === EMPTY_LYRICS_MARK ? '' : t; from = 'embedded'; } } catch (e) { log('lyrics: ' + e.message); } }
    }
    const o = { text, from }; if (from === 'lrc') o.lrc = lrc; return o;
  }

  /** Song Info: every tag the file has (UPPER-case names like on Android), the audio details, the pictures and the matched .lrc. */
  async function getSongInfo({ uri, lrc = '' }) {
    const f = need(uri), { parseFile } = await meta(); let size = 0; try { size = fs.statSync(f).size; } catch { }
    const o = infoOf(await parseFile(f, { duration: true }), { size }), lp = lrc && (fileOf(lrc) || lrc);
    if (lp && fs.existsSync(lp)) { const st = fs.statSync(lp), r = readLrc(lp), lrcInfo = { path: lp, name: path.basename(lp), size: st.size, encoding: r.encoding, text: r.text.slice(0, 200000) }; o.lrc = lrcInfo; }
    return o;
  }
  /** the same for tags read already (online library) */
  function infoOf(r, { size = 0 }) {
    const fm = r.format || {}, tags = {};
    for (const list of Object.values(r.native || {})) for (const tg of list || []) {
      if (!tg || tg.id == null) continue; const id = String(tg.id).replace(/^TXXX:/, '').toUpperCase(), v = tg.value;
      if (v && typeof v === 'object' && (v.data || v.format)) continue;   // pictures are listed below
      const s = typeof v === 'string' || typeof v === 'number' ? String(v) : v && typeof v.text === 'string' ? v.text : Array.isArray(v) ? v.join('/') : v && v.no != null ? `${v.no}${v.of ? '/' + v.of : ''}` : '';
      if (!s) continue; tags[id] = tags[id] ? tags[id] + '; ' + s : s;
    }
    const tech = { bits: fm.bitsPerSample || 0, rate: fm.sampleRate || 0, channels: fm.numberOfChannels || 0, samples: fm.numberOfSamples || Math.round((fm.duration || 0) * (fm.sampleRate || 0)), dur: fm.duration || 0,
      kbps: fm.bitrate ? Math.round(fm.bitrate / 1000) : 0, size, codec: fm.codec || '', container: fm.container || '', lossless: !!fm.lossless, minBlock: 0, maxBlock: 0, md5: '' };
    const pics = ((r.common && r.common.picture) || []).map(p => ({ type: p.type || 'Other', mime: p.format || '', size: p.data ? p.data.length : 0, desc: p.description || '' }));
    return { tags, tech, pics, lrc: null };
  }

  /* ---------- .lrc files in the song's own folder ---------- */
  const stripExt = n => n.replace(/\.[^.]+$/, '');
  const entry = p => { const st = fs.statSync(p); return { uri: p, name: path.basename(p), size: st.size, m: Math.round(st.mtimeMs), here: true }; };
  function lrcFiles({ uri, lrc = '' }) {
    const f = fileOf(uri), o = { song: !!(f && fs.existsSync(f)), files: [] }, lp = lrc && (fileOf(lrc) || lrc);
    o.exists = !!(lp && fs.existsSync(lp));
    if (!f) return o;
    const dir = path.dirname(f), base = stripExt(path.basename(f)).toLowerCase(), seen = new Set();
    if (o.exists) { o.files.push(entry(lp)); seen.add(path.resolve(lp).toLowerCase()); }
    let names = []; try { names = fs.readdirSync(dir); } catch { }
    for (const n of names) {
      if (!/\.lrc$/i.test(n)) continue; const b = stripExt(n).toLowerCase().replace(/\s*\(\d+\)$/, '');
      if (b !== base) continue; const p = path.join(dir, n); if (seen.has(path.resolve(p).toLowerCase())) continue; seen.add(path.resolve(p).toLowerCase()); o.files.push(entry(p));
    }
    return o;
  }
  /** fresh = always a NEW file next to the song ("Song.lrc", else "Song (1).lrc"); otherwise the given .lrc is overwritten (never re-created when it was deleted). */
  function writeLrc({ uri, lrc = '', text = '', fresh = false }) {
    const f = fileOf(uri); if (!f) throw new Error('nothing to write');
    const lp = lrc && (fileOf(lrc) || lrc);
    let target;
    if (!fresh && lp) { if (!fs.existsSync(lp)) throw new Error('lrc-missing'); target = lp; }
    else { const dir = path.dirname(f), base = stripExt(path.basename(f)); target = path.join(dir, base + '.lrc'); for (let i = 1; fs.existsSync(target); i++) target = path.join(dir, `${base} (${i}).lrc`); }
    const tmp = target + '.tmp'; fs.writeFileSync(tmp, String(text), 'utf8'); fs.renameSync(tmp, target);
    return { lrc: target, scanned: target };
  }
  function deleteLrc({ lrc = '' }) {
    const lp = fileOf(lrc) || lrc; if (!lp || !/\.lrc$/i.test(lp)) throw new Error('not an .lrc file');
    if (!fs.existsSync(lp)) return { gone: true };
    fs.unlinkSync(lp); return {};
  }
  /** All tag text of a song (for volume levelling: REPLAYGAIN_* / R128_* keys are searched in it like on Android). */
  async function gainText(uri) {
    const f = fileOf(uri); if (!f || !fs.existsSync(f)) return '';
    const { parseFile } = await meta(); const r = await parseFile(f, { skipCovers: true }); let s = '';
    for (const list of Object.values(r.native || {})) for (const tg of list || []) { const v = tg && tg.value; s += String(tg && tg.id || '') + '=' + (typeof v === 'string' || typeof v === 'number' ? v : v && v.text ? v.text : '') + '\n'; }
    const c = r.common || {}; if (c.replaygain_track_gain) s += 'replaygain_track_gain=' + c.replaygain_track_gain.dB + '\n'; if (c.replaygain_album_gain) s += 'replaygain_album_gain=' + c.replaygain_album_gain.dB + '\n';
    return s;
  }
  return { readTags, writeTags, getLyrics, getSongInfo, infoOf, lrcFiles, writeLrc, deleteLrc, gainText, kindOf };
}
module.exports = { create, kindOf };
