/* v399 Artist Check (owner: "choose an artist, type their name, and it shows which albums and songs don't have that artist: if 3 more songs belong there
 * it would be 449 but the page shows 446, so show those 3 left-out ones"). Pure functions; main.js draws the page (Search > Artist Check).
 *
 * A song is "left out" for an artist when it is NOT counted on the artist's page but one of its tags names the artist:
 *   - the artist tag or the album artist tag, anywhere as whole words ("The Weeknd, A$AP Rocky, Young Thug", "Kygo x The Weeknd")
 *   - the title or the album name, but only in a credit part: inside ( ) [ ] { }, after " - ", or after feat. / ft. / featuring / with / w/
 *     ("Pray For Me (with Kendrick Lamar)", "Blinding Lights - Chromatics Remix"), so "Back to the Future" is not a song by Future.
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

/** The parts of a title / album name that can hold artist credits. */
export function creditParts(s) {
  s = String(s || ''); const out = [];
  s.replace(/[(\[{]([^)\]}]*)[)\]}]/g, (_, x) => { out.push(x); return ''; });
  const dash = s.split(/\s[-–—]\s/); if (dash.length > 1) out.push(dash.slice(1).join(' '));
  const m = s.match(/(?:^|\s)(?:feat\.?|ft\.?|featuring|with|w\/)\s+(.+)$/i); if (m) out.push(m[1]);
  return out;
}

const WHERE = { artist: 'artist tag', albumArtist: 'album artist', title: 'title', album: 'album name' };
export const whereLabel = k => WHERE[k] || k;

/**
 * Songs that name the artist but are not counted on the artist's page.
 * @param names   the artist's spellings (raw text): what was typed plus the merged spellings
 * @param list    every song
 * @param get     song -> { artist, albumArtist, title, album } as raw (unescaped) text
 * @param counted Set of song ids already on the artist's page
 * @returns [{ t, where: [[field, text], ...] }] in library order
 */
export function findMissing(names, list, get, counted) {
  const keys = acKeys(names); if (!keys.length) return [];
  const hit = s => { if (!s) return false; const n = acNorm(s); return keys.some(k => n.includes(' ' + k + ' ')); };
  const out = [];
  for (const t of list || []) {
    if (counted && counted.has(t.id)) continue;
    const f = get(t) || {}, where = [];
    if (hit(f.artist)) where.push(['artist', f.artist]);
    if (hit(f.albumArtist)) where.push(['albumArtist', f.albumArtist]);
    if (creditParts(f.title).some(hit)) where.push(['title', f.title]);
    if (creditParts(f.album).some(hit)) where.push(['album', f.album]);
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
