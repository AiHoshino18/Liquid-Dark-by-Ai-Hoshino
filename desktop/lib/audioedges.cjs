'use strict';
/* Liquid Dark for Windows: smart crossfade and silence skipping. A line-by-line port of native-android/AudioEdges.java (pure maths, no Electron):
 * a loudness envelope (one dBFS value per 50 ms) -> where a song's music really ends (tail), where the next one's music starts (head), and the blend plan.
 * Like on the phone, the next song of the same album is never blended: it follows gaplessly. Tested in tests/desktop-audio.test.mjs against the Java rules. */
const WIN_MS = 50, TAIL_SCAN_MS = 40000, HEAD_SCAN_MS = 15000, HEAD_MAX_MS = 12000, PREROLL_MS = 60, FLOOR_DB = -100;
const db = v => (v <= 1e-9 ? FLOOR_DB : Math.max(FLOOR_DB, 20 * Math.log10(v)));

/** Envelope of mono samples (Float32Array -1..1) at `rate`. */
function envelope(mono, rate) {
  const per = Math.max(1, Math.floor(rate * WIN_MS / 1000)), w = Math.ceil(mono.length / per), out = new Float32Array(w);
  for (let k = 0; k < w; k++) { let s = 0; const a = k * per, b = Math.min(mono.length, a + per); for (let i = a; i < b; i++) s += mono[i] * mono[i]; out[k] = db(Math.sqrt(s / Math.max(1, b - a))); }
  return out;
}
function pct(v, from, to, p) {
  from = Math.max(0, from); to = Math.min(v.length, to); if (to <= from) return FLOOR_DB;
  const s = Array.prototype.slice.call(v, from, to).sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
}
const silenceDb = loud => Math.max(-65, Math.min(-45, loud - 35));
function smooth(v, k) { const o = new Float32Array(v.length); for (let i = 0; i < v.length; i++) { let s = 0, c = 0; for (let j = Math.max(0, i - k); j <= Math.min(v.length - 1, i + k); j++) { s += v[j]; c++; } o[i] = s / c; } return o; }
function avg(v, a, b) { let s = 0, c = 0; for (let i = Math.max(0, a); i < Math.min(v.length, b); i++) { s += v[i]; c++; } return c === 0 ? FLOOR_DB : s / c; }

function tail(env) {
  const t = { silenceMs: 0, fadeMs: 0, natural: false, ok: false }, n = env.length; if (n < 20) return t;
  const bodyEnd = Math.max(Math.floor(n / 3), n - 10000 / WIN_MS), loud = pct(env, 0, bodyEnd, 0.85), quiet = silenceDb(loud);
  if (loud < -55) return t;
  let last = -1; for (let i = n - 1; i >= 0; i--) if (env[i] > quiet) { last = i; break; }
  if (last < 0) return t;
  t.silenceMs = (n - 1 - last) * WIN_MS;
  const sm = smooth(env, 10), body = pct(sm, 0, bodyEnd, 0.6);
  let start = last; while (start > 0 && sm[start] < body - 6) start--;
  t.fadeMs = (last - start) * WIN_MS;
  if (t.fadeMs >= 2500) { const mid = Math.floor((start + last) / 2), a = avg(sm, start, mid), b = avg(sm, mid, last + 1); t.natural = b < a - 4; }
  if (!t.natural) t.fadeMs = 0;
  t.ok = true; return t;
}
function head(env) {
  const h = { startMs: 0, soft: false, ok: false }, n = env.length; if (n < 10) return h;
  const loud = pct(env, 0, n, 0.85), quiet = silenceDb(loud);
  if (loud < -55) return h;
  let first = -1; for (let i = 0; i < n; i++) if (env[i] > quiet) { first = i; break; }
  if (first < 0) { h.ok = true; return h; }
  const s = Math.max(0, first * WIN_MS - PREROLL_MS); h.startMs = s <= HEAD_MAX_MS ? s : 0;
  const a = Math.floor(h.startMs / WIN_MS), opening = avg(env, a, a + 2000 / WIN_MS);
  h.soft = opening < loud - 12; h.ok = true; return h;
}
function plan(t, h, durMs, settingMs, albumNext) {
  const p = { blend: false, startAt: 0, lengthMs: 0, nextStart: 0, fadeOut: true, fadeIn: true };
  if (settingMs <= 0 || durMs <= 0) return p;
  if (albumNext) return p;
  let end = durMs, len = settingMs;
  if (t && t.ok) { end = Math.max(1000, durMs - t.silenceMs); if (t.natural) { len = Math.min(settingMs, Math.max(1500, t.fadeMs)); p.fadeOut = false; } }
  if (h && h.ok) { p.nextStart = h.startMs; p.fadeIn = !h.soft; }
  if (len > end / 2) len = end / 2;
  if (len < 500) return p;
  p.startAt = end - len; p.lengthMs = len; p.blend = p.startAt > 0 && p.startAt < durMs - 300;
  return p;
}
function gains(p, k) {
  k = Math.max(0, Math.min(1, k));
  const out = p.fadeOut ? Math.cos(k * Math.PI / 2) : (k < 0.92 ? 1 : Math.max(0, (1 - k) / 0.08));
  const inn = p.fadeIn ? Math.sin(k * Math.PI / 2) : 1;
  return [out, inn];
}
/* AudioFxMath.java: volume levelling (ReplayGain / Opus R128) */
function gainAfter(text, key) {
  if (!text) return NaN; const low = text.toLowerCase(), i = low.indexOf(key.toLowerCase()); if (i < 0) return NaN;
  const re = /([+-]?\d+(?:[.,]\d+)?)\s*(?:db)?/ig; re.lastIndex = i + key.length; const m = re.exec(text); if (!m || m.index - (i + key.length) > 40) return NaN;
  const g = parseFloat(m[1].replace(',', '.')); return Math.abs(g) <= 60 ? g : NaN;
}
function r128After(text, key) {
  if (!text) return NaN; const low = text.toLowerCase(), i = low.indexOf(key.toLowerCase()); if (i < 0) return NaN;
  const re = /([+-]?\d+)/g; re.lastIndex = i + key.length; const m = re.exec(text); if (!m || m.index - (i + key.length) > 12) return NaN;
  return parseInt(m[1], 10) / 256 + 5;
}
function pickGain(all, mode) {
  let t = gainAfter(all, 'replaygain_track_gain'), a = gainAfter(all, 'replaygain_album_gain');
  if (Number.isNaN(t)) t = r128After(all, 'r128_track_gain'); if (Number.isNaN(a)) a = r128After(all, 'r128_album_gain');
  if (mode === 'album') return Number.isNaN(a) ? t : a; if (mode === 'track') return Number.isNaN(t) ? a : t; return NaN;
}
const factor = (gainDb, preDb) => (Number.isNaN(gainDb) ? 1 : Math.min(1, Math.pow(10, (gainDb + preDb) / 20)));
/* SleepTimer.java */
const sleepFade = (remainingMs, fadeMs) => (fadeMs <= 0 || remainingMs >= fadeMs ? 1 : remainingMs <= 0 ? 0 : remainingMs / fadeMs);
/* LoopWatch.java: listening needed for a play = 10 s, or half the song when that is shorter */
const threshold = base => (base > 0 ? Math.min(10000, base / 2) : 10000);
module.exports = { WIN_MS, TAIL_SCAN_MS, HEAD_SCAN_MS, HEAD_MAX_MS, envelope, pct, silenceDb, tail, head, plan, gains, gainAfter, r128After, pickGain, factor, sleepFade, threshold };
