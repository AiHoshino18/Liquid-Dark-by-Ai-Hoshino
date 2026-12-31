/* v399 Artist Check (owner: "choose an artist, type their name, and it shows which albums and songs don't have that artist: if 3 more songs belong there
 * it would be 449 but the page shows 446, so show those 3 left-out ones"). Pure functions; main.js draws the page (Search > Artist Check).
 *
 * A song is "left out" for an artist when it is NOT counted on the artist's page but its ARTIST TAG names the artist, anywhere as whole words
 * ("The Weeknd, A$AP Rocky, Young Thug", "Lana Del Rey · The Weeknd"). v400 (owner: "it should look only in the artist tag"): the title, the album name
 * and the album artist are not looked at.
 * The artist tag is also checked for the same name spelled a little differently ("The Weekend", "TheWeeknd", "The Weeknd."): each artist in the tag
 * (split at , ; & / | · + and, x, feat., with, vs, pres.) is compared whole, allowing 1 wrong letter (2 for names of 10+ letters; names under 6 letters
 * must match exactly, so Drakeo is not Drake), so "Vampire Weekend" is not The Weeknd.
 * Names are compared loosely: case, accents, apostrophes and punctuation do not matter, "&" = "and", "$" = "s" (A$AP = ASAP, Ty Dolla $ign),
 * and a leading "The" is optional (The Weeknd = Weeknd). Whole words only: "Drake" does not find "Drakeo". */
export const acNorm = s => ' ' + String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/['’‘`´ʼ]/g, '').replace(/\$/g, 's').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

/** The loose forms one artist can appear as (each spelling, with and without a leading "The"). Forms shorter than 2 characters are dropped. */
export function acKeys(names) {
  const out = new Set();
  for (const n of names || []) {
    const k = acNorm(n).trim(); if (k.length < 2) continue;
    out.add(k);
    if (k.startsWith('the ') && k.length > 5) out.add(k.slice(4));
  }
  return [...out];
}

const WHERE = { artist: 'artist tag' };
export const whereLabel = k => WHERE[k] || k;
/** The line under a left-out song (plain text). */
export const whyText = where => where.map(([k, v]) => k === 'spelling' ? `Spelled differently in the artist tag “${v}”` : `Named in the ${whereLabel(k)} “${v}”`).join(' · ');

/** Edit distance, giving up past `max`. */
export function lev(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let lo = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); lo = Math.min(lo, cur[j]); }
    if (lo > max) return max + 1; prev = cur;
  }
  return prev[b.length];
}
const PIECES = /\s*(?:[,;&\/|·•+]|\b(?:and|x|feat\.?|ft\.?|featuring|with|vs\.?|pres\.?|presents)\b)\s*/i;
const squash = s => acNorm(s).replace(/ /g, '');
/** Does one artist in the tag spell the artist a little differently? keys = acKeys(names). */
export function spelledLike(tag, keys) {
  const sq = keys.map(k => k.replace(/ /g, '')).filter(k => k.length >= 6);
  if (!sq.length) return false;
  return String(tag || '').split(PIECES).some(p => { const x = squash(p); return x.length >= 5 && sq.some(k => lev(x, k, k.length >= 10 ? 2 : 1) <= (k.length >= 10 ? 2 : 1)); });
}

/**
 * Songs that name the artist but are not counted on the artist's page.
 * @param names   the artist's spellings (raw text): what was typed plus the merged spellings
 * @param list    every song
 * @param get     song -> { artist } as raw (unescaped) text (the song's own artist tag)
 * @param counted Set of song ids already on the artist's page
 * @returns [{ t, where: [['artist', text]] }] in library order
 */
export function findMissing(names, list, get, counted) {
  const keys = acKeys(names); if (!keys.length) return [];
  const hit = s => { if (!s) return false; const n = acNorm(s); return keys.some(k => n.includes(' ' + k + ' ')); };
  const out = [];
  for (const t of list || []) {
    if (counted && counted.has(t.id)) continue;
    const f = get(t) || {}, where = [];
    if (hit(f.artist)) where.push(['artist', f.artist]); else if (f.artist && spelledLike(f.artist, keys)) where.push(['spelling', f.artist]);
    if (where.length) out.push({ t, where });
  }
  return out;
}

/** Left-out songs grouped by album: [{ albumId, n }] biggest first, then in library order. */
export function missingAlbums(miss) {
  const m = new Map(); miss.forEach(({ t }, i) => { const e = m.get(t.albumId); if (e) e.n++; else m.set(t.albumId, { albumId: t.albumId, n: 1, i }); });
  return [...m.values()].sort((a, b) => b.n - a.n || a.i - b.i).map(({ albumId, n }) => ({ albumId, n }));
}

/** Artist names for the suggestions under the box: starts-with matches first, then contains; at most `max`. Names in `all` may be escaped HTML; `raw` turns them into text. */
export function acSuggest(typed, all, raw = s => s, max = 8) {
  const q = acNorm(typed).trim(); if (!q) return [];
  const a = [], b = [];
  for (const n of all || []) { const k = acNorm(raw(n)).trim(); if (k === q) a.unshift(n); else if (k.startsWith(q) || k.startsWith('the ' + q)) a.push(n); else if (k.includes(q)) b.push(n); }
  return [...a, ...b].slice(0, max);
}
