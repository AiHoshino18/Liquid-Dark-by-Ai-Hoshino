// T9: pure LRC parser (no DOM, no Capacitor), so it can be unit-tested in Node.
// Handles [mm:ss.xx] (and [mm:ss:xx]), several stamps on one line, [offset:+/-ms],
// enhanced <mm:ss.xx> word stamps, metadata tags ([ti:], [ar:] ...) and plain text.

const STAMP = /^\[\s*(\d{1,3}:\d{1,3}(?::\d{1,2}\.\d{1,3}|[.:]\d{1,3})?)\s*\]/;   // v326: a typo like [00:010.2] (3-digit seconds) still counts as 10.2 s, like other players   // v319: also [h:mm:ss.xx] (lyrics past an hour) and [ 00:01.00 ] with spaces
const WORD_SPLIT = /<(\d{1,3}:\d{1,2}(?::\d{1,2}\.\d{1,3}|[.:]\d{1,3})?)>/;

export const toSec = s => {
  const h = String(s).match(/^(\d+):(\d+):(\d+)\.(\d+)$/);   // v319: h:mm:ss.xx (a [mm:ss:xx] stamp has no dot, so it keeps its old meaning)
  if (h) return +h[2] < 60 && +h[3] < 60 ? +h[1] * 3600 + +h[2] * 60 + +h[3] + +('0.' + h[4]) : null;
  const m = String(s).match(/^(\d+):(\d+)(?:[.:](\d+))?$/);
  return m && +m[2] < 60 ? +m[1] * 60 + +m[2] + (m[3] ? +('0.' + m[3]) : 0) : null;
};

// "<00:01.00>Hello <00:01.50>world" -> [{t, w:'Hello '}, {t, w:'world'}]; null when the line has no word stamps
function wordsOf(rest, base) {
  const p = rest.split(WORD_SPLIT);
  if (p.length < 3) return null;
  const out = []; let t = base;
  for (let k = 0; k < p.length; k++) {
    if (k % 2) { const v = toSec(p[k]); if (v != null) t = v; }
    else if (p[k]) out.push({ t, w: p[k] });
  }
  return out;
}

export function parseLrc(src) {
  const text = String(src ?? '').replace(/^\uFEFF/, '').replace(/\r/g, '');
  let offset = 0, synced = false;
  const out = [];
  for (const raw of text.split('\n')) {   // BUG-365: the [offset:] tag counts wherever it stands in the file
    const o = raw.trim().match(/^\[offset:\s*([+-]?\d+)\]$/i);
    if (o) offset = +o[1] / 1000;
  }
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const off = line.match(/^\[offset:\s*([+-]?\d+)\]$/i);
    if (off) { offset = +off[1] / 1000; continue; }
    const stamps = []; let rest = line, m;
    while ((m = rest.match(STAMP)) && toSec(m[1]) != null) { stamps.push(toSec(m[1])); rest = rest.slice(m[0].length); }   // BUG-373: [00:75] is not a time (it stays lyric text, not a silently dropped line)
    if (!stamps.length) {
      if (/^\[(ti|ar|al|au|by|re|ve|length|la|id|hash|tool|offset|total|#):.*\]$/i.test(line)) continue;      // metadata tag, not a lyric line
      out.push({ t: null, text: line, words: null });
      continue;
    }
    rest = rest.replace(/^\s*(?:v\d{1,2}|bg)\s*:\s*/i, '');   // v325: voice tags ("v1:", "v2:", "bg:") from word-timed lyric files are not words to show
    const base = stamps[0] ?? 0;
    const words = wordsOf(rest, base);
    const txt = words ? words.map(x => x.w).join('').trim() : rest.trim();
    for (const s of stamps) {
      if (s == null) continue;
      synced = true;
      const d = s - base;   // B8: word times belong to the FIRST stamp; every repeat is shifted by its own distance
      out.push({ t: Math.max(0, s - offset), text: txt, words: words ? words.map(x => ({ t: Math.max(0, x.t + d - offset), w: x.w })) : null });
    }
  }
  // BUG-212: an unstamped line keeps its place: it takes the time of the line above it
  let lastT = 0;
  const filled = out.map(l => (l.t != null ? (lastT = l.t, l) : { ...l, t: lastT }));
  const lines = synced
    ? filled.sort((a, b) => a.t - b.t)
    : out;
  return { synced, lines };
}

// index of the last timed line whose time has been reached (-1 before the first line)
export function currentIndex(lines, pos) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
/** v298 (owner: "Apple Music's word-by-word fade-in isn't working"): most lyric files are timed per LINE only, so there were no words to fade.
 *  This gives such lines word timings: the words share the line's singing time by their length (about 75 ms a letter, at least 0.8 s, never past
 *  the next line). Lines that already have word timings are left as they are. Returns new line objects; never mutates. */
export function fillWords(lines, speed = 100) {   // v299: speed 50-200 % (Settings > Lyrics animation > Fade-in speed): 100 = normal
  /* v391 (owner: "the Apple Music fade-in is a little bit off, the timing"): the words used to get a fixed 75 ms a letter, whatever the line's real length:
     on a line sung over 4 s the fill was done after 2.7 s and waited; on fast rap it lagged and then jumped at the next line. Now a line's words are
     spread over the time the line is really sung: up to just before the next line starts (a normal line is sung until the next one comes), weighted by
     syllables (how long a word takes to sing), not letters. A line followed by a long break (an instrumental) fills at a natural singing pace instead of
     crawling through the whole break. The Fade-in speed still makes it faster / slower (never past the next line). */
  const k = 100 / Math.max(50, Math.min(200, +speed || 100));
  return (lines || []).map((l, i) => {
    if (!l || l.t == null || (l.words && l.words.length) || !String(l.text || '').trim()) return l;
    const parts = String(l.text).match(/\S+\s*/g) || []; if (!parts.length) return l;
    let nx = null; for (let j = i + 1; j < lines.length; j++) if (lines[j] && lines[j].t != null) { nx = lines[j].t; break; }
    const wts = parts.map(p => sylOf(p) + .3), tot = wts.reduce((a, b) => a + b, 0) || 1;
    const sung = Math.max(.8, wts.reduce((a, b) => a + b - .3, 0) * .24);   // about 4 syllables a second when nothing else tells
    let dur = Math.min(nx != null ? (nx - l.t) * .92 : Infinity, sung * 1.6) * k;   // up to just before the next line; a long break: a natural pace
    if (nx != null) dur = Math.max(.2, Math.min(dur, nx - l.t - .1));
    let acc = 0; const words = parts.map((p, n) => { const w = { t: +(l.t + dur * acc / tot).toFixed(3), w: p }; acc += wts[n]; return w; });
    return { ...l, words, autoWords: true };
  });
}
/** v391: how many syllables a word has (how long it takes to sing). Latin letters: groups of vowels (a silent final "e" not counted); other scripts:
 *  one per letter, marks (Hindi vowel signs, accents) not counted, so Hindi / Japanese / Korean / Chinese count about one a syllable. At least 1. */
export function sylOf(word) {
  const w = String(word || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, ''); if (!w) return 1;
  if (/[a-z\u00c0-\u024f]/.test(w)) {
    let n = (w.match(/[aeiouy\u00e0-\u00e6\u00e8-\u00ef\u00f2-\u00f6\u00f8-\u00fc]+/g) || []).length;
    if (n > 1 && /[^aeiouyl]e$/.test(w)) n--;
    if (!n) n = /\d/.test(w) ? Math.ceil(w.length / 1.5) : 1;
    return n;
  }
  return Math.max(1, (w.match(/[\p{L}\p{N}]/gu) || []).length);
}

/** v402 Perfect sync (owner: "an option which is perfectly in sync, so the words fade in at the correct time: when 'let's go' comes out of the
 *  speakers, the word fades in exactly on 'let's go'"). The phone listens to the song once (native-android/VocalOnsets.java): env = { hop (s),
 *  on: onset strengths 0..255, lv: voice-band levels 0..255 }, one value per hop. For every line timed only per LINE, each word is put on a moment
 *  where a new sound starts in the voice, choosing for the whole line together (dynamic programming):
 *   - the first word near the line's own time (lyric files can be a little early or late),
 *   - the words in order, each on a clear new sound where there is one,
 *   - the gaps between words in step with how long each word takes to sing (syllables), at one steady pace through the line,
 *   - everything before the next line starts.
 *  Lines that already have their own word times (word-timed lyrics) are kept exactly. Where the song gives nothing to go on (no clear sounds), the
 *  line keeps its estimated timing. Returns new line objects; never mutates. */
/** The fitted constants (tests/java-probe-vocal.py measures them on songs with a voice at known word times). */
export const VW = { thr: 22, beta: 1.1, gamma: 12, virt: -.4, rise: .15, maxPeaks: 36, shift: .02, pace: .3, pause: .4, rstep: 1.28, grid: .12 };
export function voiceWords(lines, env) {
  if (!env || !env.on || !env.on.length || !Array.isArray(lines)) return lines;
  return lines.map((l, i) => voiceLine(lines, i, env));
}
/** One line of voiceWords (the app does a few lines at a time, so the lyrics never stutter while a song's words are placed). */
export function voiceLine(lines, i, env) {
  const on = env && env.on, N = on ? on.length : 0, hop = (env && env.hop) || .01, l = lines && lines[i];
  if (!N || !l) return l;
  const idx = s => Math.max(0, Math.min(N - 1, Math.round(s / hop)));
  {
    if (!l || l.t == null || !String(l.text || '').trim()) return l;
    if (l.words && l.words.length && !l.autoWords) return l;
    const parts = String(l.text).match(/\S+\s*/g) || []; if (!parts.length) return l;
    let nx = null; for (let j = i + 1; j < lines.length; j++) if (lines[j] && lines[j].t != null) { nx = lines[j].t; break; }
    const t0 = l.t, wts = parts.map(p => sylOf(p) + .3), K = parts.length;
    const sung = Math.max(.8, wts.reduce((a, b) => a + b - .3, 0) * .24);
    const t1 = nx != null ? Math.min(nx - .06, t0 + Math.max(sung * 5, 6)) : t0 + Math.max(sung * 2.5, 2.5);   // a long break before the next line is not singing
    const a = idx(t0 - .3), b = idx(t1);
    if (b - a < 8) return l;
    let peaks = [];
    for (let k = a; k <= b; k++) { const v = on[k]; if (v >= VW.thr && (k === 0 || v >= on[k - 1]) && (k === N - 1 || v > on[k + 1])) peaks.push({ t: riseStart(env, k) * hop - VW.shift, s: v }); }
    if (peaks.length < Math.min(2, K)) return l;
    const top = Math.max(...peaks.map(p => p.s));
    if (peaks.length > VW.maxPeaks) peaks = peaks.sort((x, y) => y.s - x.s).slice(0, VW.maxPeaks).sort((x, y) => x.t - y.t);
    const C = peaks.map(p => ({ t: p.t, s: p.s / top }));
    for (let g = t0 - .3; g <= t1; g += VW.grid) C.push({ t: +g.toFixed(3), s: VW.virt });   // a word may also sit where no clear sound starts (sung smoothly into it)
    C.sort((x, y) => x.t - y.t);
    const n = C.length, gmin = .07, BETA = VW.beta, GAMMA = VW.gamma;
    let best = null;
    for (let r = .09; r <= .75; r *= VW.rstep) {   // the line's pace: seconds per syllable-weight unit
      const sc = Array.from({ length: K }, () => new Float64Array(n).fill(-Infinity)), from = Array.from({ length: K }, () => new Int32Array(n).fill(-1));
      for (let c = 0; c < n; c++) { const d = C[c].t - t0; if (d >= -.3 && d <= .45) sc[0][c] = C[c].s - GAMMA * d * d; }
      for (let k = 1; k < K; k++) {
        const want = r * wts[k - 1];
        for (let c = 0; c < n; c++) {
          let bv = -Infinity, bi = -1;
          for (let p = c - 1; p >= 0; p--) {
            const gap = C[c].t - C[p].t; if (gap < gmin) continue; if (gap > want * 3 + .6) break;
            if (sc[k - 1][p] === -Infinity) continue;
            const lr = Math.log(gap / want), v = sc[k - 1][p] - (lr > 0 ? BETA * VW.pause : BETA) * lr * lr;   // a singer may pause inside a line: longer gaps cost less than rushed ones
            if (v > bv) { bv = v; bi = p; }
          }
          if (bi >= 0) { sc[k][c] = bv + C[c].s; from[k][c] = bi; }
        }
      }
      // the last word still has time to be sung before the next line
      const lastWant = r * (wts[K - 1] - .3 + .4);
      for (let c = 0; c < n; c++) {
        if (sc[K - 1][c] === -Infinity) continue;
        const room = t1 + .06 - C[c].t; if (room < Math.min(.15, lastWant * .5)) continue;
        const lp = Math.log(r / .24), v = sc[K - 1][c] - VW.pace * lp * lp * Math.max(1, K - 1) / 2;   // a natural singing pace is likelier than a very slow or fast one
        if (!best || v > best.v) best = { v, c, from, K };
      }
    }
    if (!best) return l;
    const pick = new Array(K); let c = best.c;
    for (let k = K - 1; k >= 0; k--) { pick[k] = C[c].t; c = best.from[k][c]; if (k > 0 && c < 0) return l; }
    const words = parts.map((p, k) => ({ t: +Math.max(0, pick[k]).toFixed(3), w: p }));
    return { ...l, words, autoWords: true, voiced: true };
  }
}
/** v402: an onset peak is where a sound rises FASTEST, a little after it starts (30 - 70 ms for a voice). The word starts where the rise begins:
 *  walk back from the peak while the voice level is still clearly above where the rise began (at most 80 ms). */
export function riseStart(env, k) {
  const lv = env.lv; if (!lv) return Math.max(0, k - 4);
  let lo = k; for (let j = k; j >= Math.max(0, k - 8); j--) if (lv[j] < lv[lo]) lo = j;
  const top = lv[Math.min(lv.length - 1, k + 2)], base = lv[lo], th = base + (top - base) * VW.rise;
  let j = k; while (j > lo && lv[j - 1] > th) j--;
  return j;
}
/** The native result ({ hop, n, data: base64 of n onset bytes then n level bytes }) -> { hop, on, lv }, or null. */
export function voiceEnv(r) {
  try {
    if (!r || !r.data) return null;
    const bin = atob(r.data), n = +r.n || (bin.length >> 1); if (n < 10 || bin.length < 2 * n) return null;
    const on = new Uint8Array(n), lv = new Uint8Array(n);
    for (let i = 0; i < n; i++) { on[i] = bin.charCodeAt(i); lv[i] = bin.charCodeAt(n + i); }
    return { hop: (+r.hop || 10) / 1000, on, lv };
  } catch { return null; }
}
