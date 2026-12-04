/* v324 (owner: "add all of these, and we can turn each on or off"): the pure parts of the extra features, so they can be tested in Node.
   Smart playlists, saved queues, tag edits kept in the app, the lyrics timing tool, and the audio settings sent to the phone. */

/* ---------- audio settings (crossfade, volume levelling, speed + pitch, skip silence) ---------- */
export const FX_DEF = { xfOn: false, xfSec: 6, rgMode: 'off', rgPre: 0, spdOn: false, speed: 1, pitch: 1, skipSil: false };
const num = (v, lo, hi, d) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? +v : NaN; return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const cleanXfSec = v => Math.round(num(v, 1, 12, FX_DEF.xfSec));
export const cleanRgMode = v => (['off', 'track', 'album'].includes(v) ? v : 'off');
export const cleanRgPre = v => Math.round(num(v, -6, 6, 0) * 2) / 2;   // half-dB steps
export const cleanRate = v => Math.round(num(v, 0.5, 2, 1) * 20) / 20;   // 0.05 steps
/** What the phone's player gets. A switch that is off sends its neutral value, so turning a feature off undoes it at once. */
export function fxFor(s) {
  return {
    crossfadeMs: s.xfOn === true ? cleanXfSec(s.xfSec) * 1000 : 0,
    rgMode: cleanRgMode(s.rgMode), rgPreDb: cleanRgPre(s.rgPre),
    speed: s.spdOn === true ? cleanRate(s.speed) : 1, pitch: s.spdOn === true ? cleanRate(s.pitch) : 1,
    skipSilence: s.skipSil === true,
  };
}
/** "-6.5 dB" / "+1.2" / "-6.5dB" -> -6.5 ; anything else -> null (the same rule the phone uses, see ReplayGainMath.java) */
export function parseGain(v) {
  const m = String(v == null ? '' : v).trim().replace(',', '.').match(/^([+-]?\d+(?:\.\d+)?)\s*(?:db)?$/i);
  if (!m) return null; const g = +m[1]; return Number.isFinite(g) && Math.abs(g) <= 60 ? g : null;
}
/** Linear volume for a gain in dB plus pre-amp, never above 1 (no clipping: loud songs are turned down, quiet ones are left alone). */
export const gainFactor = (db, preDb = 0) => (db == null ? 1 : Math.min(1, Math.pow(10, (db + preDb) / 20)));

/* ---------- smart playlists ---------- */
export const SMART = [
  { k: 'month', name: 'Most played this month', note: 'Songs you played in the last 30 days, most played first.' },
  { k: 'added', name: 'Recently added', note: 'Songs added to your music folder in the last 30 days, newest first.' },
  { k: 'never', name: 'Never played', note: 'Songs you have not played yet.' },
  { k: 'favartist', name: 'Favourites by artist', note: 'One list for each artist with 3 or more favourites.' },
];
const DAY = 86400000;
/** tracks: [{id, artistKey?, added}], stats: {id: {plays, last}}, favIds: Set|array of favourite ids, now: ms. Returns the songs of one smart list. */
/** Plays per song in the last 30 days, from the listening database's listens ({ i: song id, s: start ms, q: counted play }). */
export function monthCounts(segs, now) { const m = new Map(), from = now - 30 * DAY; for (const g of segs || []) if (g && g.q && typeof g.s === 'number' && g.s >= from && g.i) m.set(g.i, (m.get(g.i) || 0) + 1); return m; }
export function smartList(kind, tracks, stats, favIds, now, arg, month) {
  const st = stats || {}, fav = favIds instanceof Set ? favIds : new Set(favIds || []);
  if (kind === 'month' && month instanceof Map) return tracks.filter(t => month.get(t.id) > 0).sort((a, b) => month.get(b.id) - month.get(a.id) || (st[b.id] ? st[b.id].last : 0) - (st[a.id] ? st[a.id].last : 0));   // real plays of the last 30 days
  if (kind === 'month') return tracks.filter(t => st[t.id] && st[t.id].plays > 0 && now - (st[t.id].last || 0) <= 30 * DAY).sort((a, b) => st[b.id].plays - st[a.id].plays || st[b.id].last - st[a.id].last);
  if (kind === 'added') return tracks.filter(t => t.added > 0 && now - t.added <= 30 * DAY).sort((a, b) => b.added - a.added);
  if (kind === 'never') return tracks.filter(t => !(st[t.id] && st[t.id].plays > 0));
  if (kind === 'favartist') return tracks.filter(t => fav.has(t.id) && (t.artistKey || '') === arg);
  return [];
}
/** The artists that get a "Favourites by artist" list: 3 or more favourite songs, most favourites first. -> [{key, name, n}] */
export function favArtists(tracks, favIds, nameOf = t => t.artistKey) {
  const fav = favIds instanceof Set ? favIds : new Set(favIds || []), m = new Map();
  for (const t of tracks) if (fav.has(t.id) && t.artistKey) { const e = m.get(t.artistKey) || { key: t.artistKey, name: nameOf(t), n: 0 }; e.n++; m.set(t.artistKey, e); }
  return [...m.values()].filter(e => e.n >= 3).sort((a, b) => b.n - a.n || String(a.name).localeCompare(String(b.name)));
}

/* ---------- saved queues ---------- */
export const QUEUE_MAX = 20;
export function cleanQueues(v) {
  if (!Array.isArray(v)) return [];
  return v.filter(q => q && typeof q.id === 'string' && Array.isArray(q.ids)).map(q => ({ id: q.id, name: String(q.name || 'Queue').slice(0, 80), ids: q.ids.filter(x => typeof x === 'string').slice(0, 5000), at: +q.at || 0 })).filter(q => q.ids.length).slice(0, QUEUE_MAX);
}
/** Newest first; saving the same songs again just renames / moves that queue to the top. */
export function saveQueue(list, name, ids, now, makeId) {
  const sig = ids.join('|'), rest = cleanQueues(list).filter(q => q.ids.join('|') !== sig);
  return cleanQueues([{ id: makeId(), name: String(name || '').trim() || 'Queue', ids: ids.slice(), at: now }, ...rest]);
}
export const autoQueueName = (firstTitle, n, date) => `${firstTitle || 'Queue'}${n > 1 ? ` + ${n - 1} more` : ''} · ${date}`;

/* ---------- tag edits (kept in the app) ---------- */
export const TAG_KEYS = ['title', 'artist', 'album', 'albumArtist', 'genre', 'year', 'track', 'composer', 'lyricist', 'disc', 'comment', 'label'];   // v347: + label (record label / publisher)   // v345: + composer, lyricist, disc, comment (what other apps' Song info shows)
export function cleanTagEdit(e) {
  const o = {};
  if (!e || typeof e !== 'object') return o;
  for (const k of TAG_KEYS) {
    if (!(k in e)) continue;
    if (k === 'year' || k === 'track' || k === 'disc') { const n = parseInt(e[k], 10); if (Number.isFinite(n) && n >= 0 && n < 10000) o[k] = n; }
    else if (k === 'comment' && typeof e[k] === 'string') o[k] = e[k].replace(/[ \t]+/g, ' ').trim().slice(0, 2000);   // v345: a comment may have line breaks (a link, notes)
    else if (typeof e[k] === 'string') o[k] = e[k].replace(/\s+/g, ' ').trim().slice(0, 300);
  }
  if (e._file && Object.keys(o).length) o._file = 1;   // v344: also written into the file (dropped once the file, read again, says the same)
  return o;
}
export function cleanTagEdits(v) { const out = {}; if (v && typeof v === 'object') for (const [uri, e] of Object.entries(v)) { const c = cleanTagEdit(e); if (Object.keys(c).length) out[uri] = c; } return out; }
/** Applies the edits to the phone's raw library records ({uri, title, artist, album, albumArtist, genre, year, track}) BEFORE the library is built, so albums / artists regroup. */
export function applyTagEdits(raw, edits) {
  if (!edits || !Object.keys(edits).length) return raw;
  return raw.map(r => { const e = edits[r.uri]; if (!e) return r; const o = { ...r }; for (const k of TAG_KEYS) if (k in e && e[k] !== '') o[k] = e[k]; if ('albumArtist' in e && e.albumArtist) o.aaTag = true; return o; });
}

/* ---------- lyrics editor + timing tool (v324b, owner: "change timings, add or remove words and lines, save in the app or overwrite the real .lrc") ---------- */
const STAMP_RE = /\[\s*\d{1,3}:\d{1,2}(?::\d{1,2}\.\d{1,3}|[.:]\d{1,3})?\s*\]/g, WORD_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, META_RE = /^\[(ar|ti|al|by|offset|length|re|ve|au|la|#):/i;
/** The text of every non-empty line, without time stamps or tags. */
export function linesToTime(text) {
  return String(text || '').replace(/\r/g, '').split('\n').filter(l => !META_RE.test(l.trim())).map(l => l.replace(STAMP_RE, '').replace(WORD_RE, '').trim()).filter(Boolean);
}
/** Rows for the editor: [{t: seconds | null, text}]. Synced lyrics keep their times; plain lyrics start with no times. parsed = parseLrc(text) */
export function rowsFrom(parsed, text) {
  if (parsed && parsed.synced && parsed.lines.length) return parsed.lines.filter(l => l && typeof l.text === 'string').map(l => ({ t: typeof l.t === 'number' ? l.t : null, text: l.text }));
  return linesToTime(text).map(x => ({ t: null, text: x }));
}
export const lrcStamp = sec => { const cs = Math.max(0, Math.round(sec * 100)), m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60, c = cs % 100; return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}]`; };
/** rows -> LRC text. No row timed = plain lyrics. A row without a time gets the time of the row before it; times never go backwards. Empty rows are dropped. */
export function buildLrc(rows, meta = {}) {
  const rs = (rows || []).map(r => ({ t: typeof r.t === 'number' && Number.isFinite(r.t) ? Math.max(0, r.t) : null, text: String(r.text == null ? '' : r.text).replace(/\s+/g, ' ').trim() })).filter(r => r.text);
  if (!rs.some(r => r.t != null)) return rs.map(r => r.text).join('\n');
  const head = [meta.title ? `[ti:${meta.title}]` : '', meta.artist ? `[ar:${meta.artist}]` : '', '[by:Liquid Dark lyrics editor]'].filter(Boolean);
  let last = 0; const body = rs.map(r => { const v = r.t == null ? last : Math.max(r.t, last); last = v; return lrcStamp(v) + r.text; });
  return [...head, ...body].join('\n');
}
export const nudge = (t, d) => (typeof t === 'number' ? Math.max(0, Math.round((t + d) * 100) / 100) : null);
export function cleanMyLyrics(v) { const o = {}; if (v && typeof v === 'object') for (const [k, t] of Object.entries(v)) if (typeof t === 'string' && t.trim()) o[k] = t.slice(0, 200000); return o; }

/* ---------- v325: Player screen (Now Playing) customisation. One object in the settings: set.npUi ---------- */
export const NP_BTNS = { lyrics: 'Lyrics', spk: 'Speakers & casting', canvas: 'Canvas', sleep: 'Sleep timer', ab: 'A-B loop', queue: 'Up Next (queue)', speed: 'Playback speed', eq: 'Equalizer' };
export const NP_FLAGS = { shuf: 'Shuffle button', rep: 'Repeat button', fav: 'Heart (Favourites)', more: '⋯ More button', badge: 'Quality badge (FLAC, MP3 ...)', bt: 'Bluetooth device chip', times: 'Times under the playing bar' };
export const NP_DEF = () => ({ order: Object.keys(NP_BTNS), off: ['speed', 'eq'], ...Object.fromEntries(Object.keys(NP_FLAGS).map(k => [k, true])) });
/** Any value -> a full, valid npUi: every known button once (unknown / repeated ones dropped, missing ones added at the end), booleans default on. */
export function cleanNpUi(v) {
  const d = NP_DEF(), o = v && typeof v === 'object' && !Array.isArray(v) ? v : {}, known = Object.keys(NP_BTNS);
  const order = []; for (const k of Array.isArray(o.order) ? o.order : d.order) if (known.includes(k) && !order.includes(k)) order.push(k);
  for (const k of known) if (!order.includes(k)) order.push(k);
  const off = Array.isArray(o.off) ? known.filter(k => o.off.includes(k)) : d.off;
  const out = { order, off }; for (const k of Object.keys(NP_FLAGS)) out[k] = o[k] !== false;
  return out;
}
/** The buttons the bottom row shows, in order. castOn = Settings > Casting & speakers. */
export const npButtons = (ui, castOn = true) => cleanNpUi(ui).order.filter(k => !cleanNpUi(ui).off.includes(k) && (k !== 'spk' || castOn));
/** Move one button up (-1) or down (+1); returns a new npUi. */
export function npMove(ui, k, dir) { const u = cleanNpUi(ui), i = u.order.indexOf(k), j = i + dir; if (i < 0 || j < 0 || j >= u.order.length) return u; const o = u.order.slice(); [o[i], o[j]] = [o[j], o[i]]; return { ...u, order: o }; }
export function npToggle(ui, k) { const u = cleanNpUi(ui); if (k in NP_BTNS) return { ...u, off: u.off.includes(k) ? u.off.filter(x => x !== k) : [...u.off, k] }; if (k in NP_FLAGS) return { ...u, [k]: !u[k] }; return u; }
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/* ---------- v325: lyrics editor, Simple / Synced (owner's reference app). The text of each line is kept RAW: word timings <mm:ss.xx>, "v1:" voice tags ... are never lost. ---------- */
const STAMP = /^\[\s*(\d{1,3}):(\d{1,3}(?:[.:]\d{1,3})?)\s*\]/;   // v326: [00:010.2] typed by hand = 10.2 s
const HEAD = /^\[(ti|ar|al|au|by|offset|length|re|ve|tool|#)\s*:.*\]$/i;
const secOf = (m, s) => +m * 60 + +String(s).replace(':', '.');
/** LRC / plain text -> { head: [tag lines], rows: [{ t, raw }] }. A line with several stamps becomes one row per stamp. Plain text = rows with t null. Blank lines are dropped. */
export function splitLrc(text) {
  const head = [], rows = [];
  for (const line0 of String(text || '').replace(/^﻿/, '').split(/\r?\n/)) {
    const line = line0.trim(); if (!line) continue;
    if (HEAD.test(line)) { head.push(line); continue; }
    let rest = line, ts = [], m;
    while ((m = STAMP.exec(rest)) && parseFloat(String(m[2]).replace(':', '.')) < 60) { ts.push(Math.round(secOf(m[1], m[2]) * 1000) / 1000); rest = rest.slice(m[0].length); }
    if (ts.length) for (const t of ts) rows.push({ t, raw: rest.trim() }); else rows.push({ t: null, raw: line });
  }
  if (rows.some(r => r.t != null)) rows.sort((a, b) => (a.t == null ? Infinity : a.t) - (b.t == null ? Infinity : b.t));   // several stamps on one line: back into time order (untimed rows go last)
  return { head, rows };
}
export const stampOf = sec => { const cs = Math.max(0, Math.round(sec * 100)), m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60, c = cs % 100; return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`; };
/** Moves every word timing <mm:ss.xx> inside a line by d seconds (so a line moved in time keeps its words with it). */
export const shiftWords = (raw, d) => (!d ? raw : String(raw).replace(/<(\d{1,3}):(\d{1,2}(?:\.\d{1,3})?)>/g, (_, m, s) => { const v = Math.max(0, secOf(m, s) + d), digits = (String(s).split('.')[1] || '').length; const cs = Math.round(v * 1000), mm = Math.floor(cs / 60000), ss = (cs % 60000) / 1000; return `<${String(mm).padStart(2, '0')}:${digits === 3 ? ss.toFixed(3).padStart(6, '0') : ss.toFixed(2).padStart(5, '0')}>`; }));
/** { head, rows } -> text. No times at all = plain lines. Otherwise every row gets a stamp; an untimed row takes the time before it (times never go back). */
export function joinLrc(head, rows) {
  const rs = (rows || []).filter(r => r && String(r.raw || '').trim());
  if (!rs.some(r => typeof r.t === 'number')) return [...(head || []), ...rs.map(r => String(r.raw).trim())].join('\n').trim();
  let last = 0; const body = rs.map(r => { const v = typeof r.t === 'number' ? Math.max(r.t, last) : last; last = v; return `[${stampOf(v)}]${String(r.raw).trim()}`; });
  return [...(head || []), ...body].join('\n');
}
/** The words only (for screen readers / previews): stamps and voice tags removed. */
export const plainOf = raw => String(raw || '').replace(/<\d{1,3}:\d{1,2}(?:\.\d{1,3})?>/g, '').replace(/^\s*v\d+:\s*/i, '').replace(/\s+/g, ' ').trim();
/** v329 (owner: "it's 1:8.0 like this: first ':' then '.'"): a time typed by hand -> seconds (rounded to hundredths), or null.
 *  ONLY minutes:seconds.fraction is taken: 1:8.0, 1:08.27, 01:03.270, 0:09.21. Anything else (1.03.27, 63.27, 1:03, 1:75.0, letters) is refused. */
export function parseClock(s) {
  const m = /^(\d{1,3}):(\d{1,2})\.(\d{1,3})$/.exec(String(s ?? '').trim()); if (!m || +m[2] >= 60) return null;
  return Math.round((+m[1] * 60 + +m[2] + +('0.' + m[3])) * 100) / 100;
}
