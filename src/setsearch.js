// Search inside Settings (owner: "there are a lot of settings, so it's hard to find one"): finds a row on the Settings page or on any of its sub-pages.
// Pure: main.js reads the rows from the pages' own HTML (setIndex), so a new setting can be found without touching this file.
export const sNorm = s => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Other words people type -> words that are on the page. */
export const ALIAS = { eq: 'equalizer', bass: 'equalizer', normalize: 'levelling', normalization: 'levelling', replaygain: 'levelling', loudness: 'levelling', wallpaper: 'background', theme: 'look', font: 'text size', restore: 'import', gapless: 'crossfade', fade: 'crossfade', nas: 'shared folder', server: 'connect a server', cloud: 'google drive', drive: 'google drive', subsonic: 'navidrome', chromecast: 'casting', cast: 'casting', car: 'android auto', tempo: 'speed', about: 'version', update: 'updates', scan: 'rescan', gestures: 'shortcuts', tabs: 'navigation', navbar: 'navigation', accent: 'colour', color: 'colour', log: 'copy log', bug: 'copy log', pc: 'windows' };
const hit = (text, w) => { const t = ' ' + text + ' '; return w.length < 3 ? t.includes(' ' + w) : t.includes(w); };
/** rows: [{ title, text, section, page, pageName }] -> the matching ones, best first. Every typed word (or its other name) must be there. */
export function findSettings(rows, q, max = 40) {
  const words = sNorm(q).split(' ').filter(Boolean); if (!words.length) return [];
  const full = words.join(' '), out = [];
  (rows || []).forEach((r, i) => {
    const title = sNorm(r.title), all = title + ' ' + sNorm([r.section, r.pageName, r.text].join(' ')); let score = 0;
    for (const w of words) { const a = Object.hasOwn(ALIAS, w) ? sNorm(ALIAS[w]) : ''; if (hit(title, w)) score += (' ' + title).includes(' ' + w) ? 30 : 20; else if (a && hit(title, a)) score += 18; else if (hit(all, w)) score += 6; else if (a && hit(all, a)) score += 5; else return; }
    if (title === full) score += 60; else if (title.startsWith(full)) score += 30; else if (title.includes(full)) score += 15;
    out.push({ r, i, score });
  });
  return out.sort((x, y) => y.score - x.score || x.i - y.i).slice(0, max).map(x => x.r);
}
