// v405h: Recommended Albums on Home (src/albumreco.js) and the Settings > Bluetooth devices row that showed raw code on the phone.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { recommendAlbums } from '../src/albumreco.js';
import { cleanHome, KEYS, DEFAULT_HIDDEN } from '../src/homecfg.js';
const rng = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);
const day = 864e5, now = 1e12;
const albums = [
  { id: 'a', artist: 'Kira', genre: 'Jazz' }, { id: 'b', artist: 'Kira', genre: 'Jazz' }, { id: 'c', artist: 'Kira', genre: 'Pop' }, { id: 'd', artist: 'Kira', genre: 'Jazz' },
  { id: 'e', artist: 'Orin', genre: 'Jazz' }, { id: 'f', artist: 'Zed', genre: 'Metal' }, { id: 'g', artist: 'Zed', genre: 'Metal' }, { id: 'h', artist: 'Mira', genre: 'Ambient' }, { id: 'empty', artist: 'X', genre: 'Y' }];
const tr = {}; for (const a of albums) tr[a.id] = a.id === 'empty' ? [] : [1, 2, 3].map(n => ({ id: a.id + n, trackArtist: a.artist }));
const base = { albums, tracksOf: id => tr[id], artistsOf: t => [t.trackArtist], now, limit: 30 };
test('v405h: albums by the artists and genres you play come first; an album just played is pushed back; empty albums never show', () => {
  const stats = { a1: { plays: 40, last: now - 2 * day }, a2: { plays: 30, last: now - 2 * day } };   // lots of Kira / Jazz, album a played 2 days ago
  const ids = recommendAlbums({ ...base, stats, rng }).map(a => a.id);
  assert.ok(!ids.includes('empty')); assert.equal(ids.length, 8);
  assert.ok(['b', 'd'].includes(ids[0]), 'a Kira jazz album you have not just played leads: ' + ids);
  assert.ok(ids.indexOf('a') > ids.indexOf('b') && ids.indexOf('a') > ids.indexOf('d'), 'the album played this week waits');
  assert.ok(ids.indexOf('e') < ids.indexOf('f') && ids.indexOf('e') < ids.indexOf('h'), 'same genre beats an unrelated one');
});
test('v405h: at most 2 albums of one artist in the first 12; favourites count; no history = a daily shuffle of every album', () => {
  const stats = { a1: { plays: 100, last: now - 30 * day }, b1: { plays: 90, last: now - 30 * day }, c1: { plays: 80, last: now - 30 * day }, d1: { plays: 80, last: now - 30 * day } };
  const ids = recommendAlbums({ ...base, stats, rng }).map(a => a.id), kira = ids.slice(0, 6).filter(x => 'abcd'.includes(x));
  assert.equal(kira.length, 2, 'two Kira albums up front, the rest later: ' + ids); assert.equal(ids.length, 8);
  const favd = recommendAlbums({ ...base, stats: {}, isFav: id => id.startsWith('h'), rng: () => 0.5 }).map(a => a.id);
  assert.equal(favd[0], 'h', 'an album full of hearted songs is recommended');
  const s1 = recommendAlbums({ ...base, stats: {}, rng: (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(1) }).map(a => a.id);
  const s2 = recommendAlbums({ ...base, stats: {}, rng: (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(99) }).map(a => a.id);
  assert.equal(s1.length, 8); assert.deepEqual([...s1].sort(), [...s2].sort()); assert.notDeepEqual(s1, s2, 'a different day, a different order');
});
test('v405h: Home has a Recommended Albums row (on by default), right under Recommended Today, also in a Home you already arranged', () => {
  assert.equal(KEYS[KEYS.indexOf('daily') + 1], 'dailyalb'); assert.ok(!DEFAULT_HIDDEN.includes('dailyalb'));
  const old = cleanHome({ lv: 2, order: ['recent', 'daily', 'playlists'], hidden: ['fav'] });
  assert.deepEqual(old.order.slice(0, 4), ['recent', 'daily', 'dailyalb', 'playlists']); assert.ok(!old.hidden.includes('dailyalb'));
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /dailyalb: sec\(T\('dailyalb', 'Recommended Albums'\), recAl\.slice\(0, N\)\.map\(a => albumCard\(a\)\)\.join\(''\), 'alb:dailyalb'\)/);
  assert.match(main, /'alb:dailyalb': \(\) => push\('albHome', 'dailyalb'\)/); assert.match(main, /k === 'dailyalb' \? snap\.dailyalb/);
});
test('v405h: no escaped ${...} left in the app\'s screens (Settings > Bluetooth devices showed "${I.chev}" and "${bt.length ? ..." as text)', () => {
  for (const f of fs.readdirSync(new URL('../src/', import.meta.url)).filter(f => f.endsWith('.js'))) {
    const s = fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
    assert.ok(!s.includes('\\${'), f + ' has an escaped \\${ that would show as text');
  }
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /A device that connects shows up here\.<\/span><\/span>\$\{I\.chev\}<\/button>\n      \$\{bt\.length \? bt\.map/);
});
