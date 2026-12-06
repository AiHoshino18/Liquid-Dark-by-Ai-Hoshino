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
