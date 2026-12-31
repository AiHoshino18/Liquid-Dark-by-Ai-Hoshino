// v381 (owner): "Some songs are not showing in search even though I typed correct lyrics, fix it for all music file formats and for both .lrc files and embedded lyrics"
// and "a separate tab for the listening stats which can be enabled and disabled like the Settings icon; View stats on Home takes you to that tab, its icon lit".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TAB_DEFS, DEF_TABS, visibleTabs, toggleTab, cleanTabOrder } from '../src/tabbar.js';
const rd = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const M = rd('src/main.js'), J = rd('native-android/LiquidNative.java'), L = rd('src/lstats.js'), IC = rd('src/icons.js');

// the real lyNorm / lrcPlainJs / lySearchSet join rule from main.js, run here
const grab = re => { const m = M.match(re); assert.ok(m, 'found ' + re); return m[0]; };
const lyNorm = new Function('return ' + grab(/const lyNorm = [^\n]*;/).replace(/^const lyNorm = /, '').replace(/;$/, ''))();
const lrcPlainJs = new Function('return ' + grab(/const lrcPlainJs = [^\n]*;/).replace(/^const lrcPlainJs = /, '').replace(/;$/, ''))();
const match = (lyrics, q) => { const low = lyrics.toLowerCase(), qq = q.trim().toLowerCase(), nq = lyNorm(qq); return low.includes(qq) || (!!nq && (' ' + lyNorm(lyrics) + ' ').includes(' ' + nq)); };

test('v381 search: lyrics match loosely (case, apostrophes, curly quotes, accents, punctuation, line breaks)', () => {
  const ly = "All I want to do is go on tour\nWe don’t need nobody, baby\nCafé, oh-oh!";
  assert.ok(match(ly, 'All i want'), 'the owner\'s search');
  assert.ok(match(ly, 'all I WANT to do'));
  assert.ok(match(ly, "we don't need"), 'straight apostrophe finds the curly one');
  assert.ok(match(ly, 'we dont need'), 'no apostrophe at all');
  assert.ok(match(ly, 'go on tour we don'), 'across a line break');
  assert.ok(match(ly, 'cafe oh oh'), 'accents and dashes do not matter');
  assert.ok(!match(ly, 'nothing like this'));
});
test('v381 search: .lrc text without timestamps, embedded + .lrc joined like the library scan', () => {
  assert.equal(lrcPlainJs('[ar:The Weeknd]\n[00:12.30]All I want <00:13.10>to do\n\n[00:15.00][00:40.00]is go on tour'), 'All I want to do\nis go on tour');
  assert.match(M, /lySearchSet\(t, embText, lrcText\);/, 'the editor reading the files sets the search text');
  assert.match(M, /lyt\.dirty = false; lyt\.base = text; lyt\.src = lytSrcLabel\(t\); lySearchNow\(t\);/, 'after ✓ save');
  assert.match(M, /if \(u\.embed\) lyt\.embText = txt; else lyt\.lrcText = txt; lySearchNow\(t\);/, 'after Undo');
  assert.match(M, /lyt\.lrcText = p\.text \|\| ''; lySearchNow\(t\);/, 'after choosing an .lrc file');
  assert.match(M, /t\.lyric = escH\(j\); const r = rawOf\(t\.uri\); if \(r\) r\.lyric = j;/);
  assert.match(M, /Native\.getLyrics\(t, 'lrc'\), Native\.getLyrics\(t, 'embedded'\)\]\); lySearchSet\(/, 'songs with a chosen .lrc read its words for search');
  assert.match(M, /lyOf\(t\)\.low\.includes\(q\) \|\| \(nq && lyOf\(t\)\.norm\.includes\(' ' \+ nq\)\)/);
});
test('v381 scan: the search text holds the embedded lyrics AND the .lrc text (every format), older songs are read once more', () => {
  assert.match(J, /static String joinLy\(String a, String b\)/);
  assert.match(J, /else if \(!from\.equals\(stamp \+ "\|" \+ lr\)\) \{ pt\.put\("lyric", joinLy\(emb, lrcPlain\(lr\)\)\);/, 'a reused song');
  assert.match(J, /String emb0 = t\.optString\("lyric", ""\); t\.put\("lyricEmb", emb0\);/);
  assert.match(J, /t\.put\("lyric", joinLy\(emb0, lrcPlain\(lrN\)\)\);/, 'a newly read song: no longer only when it has no embedded lyrics');
  assert.match(J, /e\.put\("lv", 2\);/); assert.match(J, /prev\.optLong\("lv"\) >= 2/);
});
test('v381 Stats icon: off by default, can be shown / hidden / moved like Settings, never the only icon', () => {
  assert.deepEqual(TAB_DEFS.find(t => t[0] === 'stats'), ['stats', 'Stats']); assert.equal(DEF_TABS.stats, false);
  assert.equal(toggleTab(DEF_TABS, 'stats').ok, true); assert.equal(toggleTab(DEF_TABS, 'stats').tabs.stats, true);
  const onlyStats = toggleTab({ home: true, albums: false, library: false, search: false, stats: true }, 'home'); assert.equal(onlyStats.ok, false, 'Stats alone would leave no page');
  assert.deepEqual(visibleTabs({ stats: true, settings: true }).map(t => t[0]), ['home', 'albums', 'library', 'search', 'stats', 'settings']);
  assert.deepEqual(cleanTabOrder(['home', 'albums', 'library', 'search', 'settings']), ['home', 'albums', 'library', 'search', 'stats', 'settings']);
  assert.match(IC, /I\.stats = F\(/);
  assert.match(M, /k === 'stats' \? '<span>Listening Stats\. Even when this is off, View All Stats on Home opens it and shows the Stats icon in the glass bar \(lit\) until you leave Listening Stats\.<\/span>'/);
  assert.match(M, /Even when this is off, opening Settings with the Settings button on Home shows the Settings icon in the glass bar \(lit\) until you leave Settings\./);
});
test('v381 Stats page: the icon, Home\'s Your Listening Stats and the widgets open it as its own page with Stats lit (an icon is added while it is open)', () => {
  assert.match(M, /function openStatsPage\(\) \{\n  if \(!TABS\.some\(t => t\[0\] === 'stats'\)\) \{ statTabTemp = true; TABS = barTabs\(\); buildBar\(\); \}/);
  assert.match(M, /stack = \[\{ t: 'lstats' \}\]; renderSub\(\); \}\n  barLast = null; barSync\(\);/);
  assert.match(M, /if \(k === 'stats'\) \{ openStatsPage\(\); return; \}/);
  assert.match(M, /if \(k === 'lstats'\) \{ closeTop\(\); openStatsPage\(\); return; \}/, 'a stats widget');
  assert.match(M, /openStats: \(\) => openStatsPage\(\),/); assert.match(L, /case 'ls-open': if \(D\.openStats\) \{ D\.openStats\(\); return true; \}/);
  assert.match(M, /const LS_PAGES = \['lstats', 'lall', 'ldetail', 'lwrap'\];/, 'its All / detail pages (and v385 Wrapped) keep Stats lit');
  assert.match(M, /if \(statTabTemp && k !== 'stats'\) \{ statTabTemp = false; ch = true; \}/, 'the added icon goes when Listening Stats is left');
});
import { aggregate } from '../src/listenstats.js';
test('v381 stats accuracy: one artist / genre counted once per song, a twice-read row once, a song whose id changed counts for its library song', () => {
  const meta = g => ({ id: g.i, title: g.t, artists: ['A', 'A', 'B'], albumKey: 'al', album: 'Al', genres: ['R&B', 'R&B'] });
  const g = { i: 's1', t: 'Song', s: 1000, d: 60000, f: 1, q: 1, sid: 'x', pid: 'p1' };
  const A = aggregate([g, { ...g }], 0, 1e9, meta);
  assert.equal(A.plays, 1); assert.equal(A.totalMs, 60000);
  assert.equal(A.artists.get('A').plays, 1); assert.equal(A.artists.get('A').ms, 60000); assert.equal(A.genres.get('R&B').plays, 1);
  const L = readFileSync(new URL('../src/lstats.js', import.meta.url), 'utf8');
  assert.match(L, /const t = byId\(g\.i\) \|\| twinOf\(g\), al = t \? D\.trackAlbum\(t\) : null;/);
  assert.match(L, /if \(t\) return \{ id: t\.id, title: t\.title, artists: \[\.\.\.new Set\(D\.trackArtists\(t\)\)\],/);
  assert.match(L, /twinMap\.get\('3:' \+ twinKey\(g\.t, g\.a, g\.al\)\) \|\| twinMap\.get\('2:' \+ twinKey\(g\.t, g\.a\)\) \|\| null/);
  assert.match(L, /songs: new Set\(ms\.map\(m => m\.id\)\)/);
});
