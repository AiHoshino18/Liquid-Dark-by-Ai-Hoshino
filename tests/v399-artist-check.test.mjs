// v399 Artist Check (owner: "type an artist and it shows which albums and songs don't have that artist: 449 vs 446, show the left-out ones; near Search, with an on / off option").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { acNorm, acKeys, findMissing, missingAlbums, acSuggest, spelledLike, whyText, lev } from '../src/artistcheck.js';
const T = (id, title, artist, album = 'A', albumArtist = '', albumId = album) => ({ id, title, artist, album, albumArtist, albumId });
const get = t => t;
test('v399 names are compared loosely, whole words, "The" optional', () => {
  assert.equal(acNorm('A$AP Rocky'), acNorm('ASAP Rocky'));
  assert.equal(acNorm('Beyoncé & JAY-Z'), ' beyonce and jay z ');
  assert.deepEqual(acKeys(['The Weeknd']).sort(), ['the weeknd', 'weeknd']);
  assert.deepEqual(acKeys(['X', '']), [], 'one-letter names are too loose to search');
});
test('v400 a song is left out when its ARTIST TAG names the artist but the page does not count it; title, album and album artist are not looked at', () => {
  const L = [T('1', 'Starboy', 'The Weeknd'), T('2', 'Lust For Life', 'Lana Del Rey · The Weeknd'), T('3', 'Blinding Lights - The Weeknd Cover', 'Chromatics'),
    T('4', 'Intro', 'DJ Spinz', 'Mixtape [Hosted by The Weeknd]'), T('5', 'Weekend', 'Mac Miller'), T('6', 'Hey', 'Weeknd x Kygo'),
    T('7', 'Song', 'Someone', 'Album', 'The Weeknd'), T('8', 'Pray (with The Weeknd)', 'Kendrick Lamar')];
  const m = findMissing(['The Weeknd'], L, get, new Set(['1']));
  assert.deepEqual(m.map(x => x.t.id), ['2', '6'], 'only the artist tag; counted songs are never listed');
  assert.ok(m.every(x => x.where.length === 1 && x.where[0][0] === 'artist'));
  assert.deepEqual(findMissing(['Future'], [T('a', 'Back to the Future', 'Huey Lewis', 'Back to the Future'), T('b', 'Mask Off', 'Future')], get, new Set(['b'])), []);
  assert.deepEqual(findMissing(['Drake'], [T('a', 'X', 'Drakeo the Ruler')], get, new Set()), [], 'whole words only');
  assert.deepEqual(findMissing(['A$AP Rocky'], [T('a', 'X', 'The Weeknd, ASAP Rocky')], get, new Set()).length, 1);
  const M = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(M.includes("const acGet = t => ({ artist: unesc(t.trackArtist || '') });"), 'the page passes only the artist tag');
});
test('v400 the artist tag with the name spelled a little differently is found too ("The Weekend", "TheWeeknd"), whole artists only', () => {
  const k = acKeys(['The Weeknd']);
  for (const a of ['The Weekend', 'TheWeeknd', 'The Weekend, Drake', 'Theweeknd x Kygo']) assert.ok(spelledLike(a, k), a);
  for (const a of ['Vampire Weekend', 'Mac Miller', 'The Weekends Band', '']) assert.ok(!spelledLike(a, k), a);
  assert.ok(!spelledLike('Drak', acKeys(['Drake'])) && !spelledLike('Drakeo', acKeys(['Drake'])), 'short names must match exactly');
  assert.equal(lev('weeknd', 'weekend'), 1);
  const m = findMissing(['The Weeknd'], [T('1', 'a', 'The Weekend'), T('2', 'b', 'Lana Del Rey · The Weeknd'), T('3', 'c', 'Vampire Weekend'), T('4', 'Weeknd Song', 'X', 'The Weekend')], get, new Set());
  assert.deepEqual(m.map(x => [x.t.id, x.where[0][0]]), [['1', 'spelling'], ['2', 'artist']], 'title and album are still not looked at');
  assert.equal(whyText(m[0].where), 'Spelled differently in the artist tag “The Weekend”');
  assert.equal(whyText(m[1].where), 'Named in the artist tag “Lana Del Rey · The Weeknd”');
});
test('v399 albums of the left-out songs, biggest first; suggestions', () => {
  const m = findMissing(['The Weeknd'], [T('1', 'a', 'The Weeknd · X', 'P'), T('2', 'b', 'The Weeknd · X', 'Q'), T('3', 'c', 'The Weeknd · X', 'Q')], get, new Set());
  assert.deepEqual(missingAlbums(m), [{ albumId: 'Q', n: 2 }, { albumId: 'P', n: 1 }]);
  assert.deepEqual(acSuggest('weeknd', ['Lana Del Rey · The Weeknd', 'The Weeknd', 'Future']), ['The Weeknd', 'Lana Del Rey · The Weeknd']);
  assert.deepEqual(acSuggest('', ['The Weeknd']), []);
});
test('v399 wired in: a button under the Search box, its own page, a Settings switch (on by default) that hides it, exported', () => {
  const M = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), C = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
  assert.ok(M.includes('<button class="chip accheck" data-act="artcheck"'));
  assert.ok(M.includes("case 'artcheck': push('artcheck', '');") && M.includes('  artcheck: () => `'));
  assert.ok(M.includes("tg('artCheck', set.artCheck !== false)") && M.includes("'albCount', 'artCheck', 'lyPerfect'].includes(d.k)") && M.includes('set.artCheck = set.artCheck !== false;'));
  assert.ok(M.includes("h.dataset.artcheck = set.artCheck === false ? '0' : '1';") && C.includes('html[data-artcheck="0"] .accheck{display:none}'));
  assert.ok(C.indexOf('.accheck{') < C.indexOf('/* ===== v222 (third pass)'));
  assert.ok(M.includes("if (key === 'acheck') return snap.acheck || [];"));
  assert.match(readFileSync(new URL('../src/settingsio.js', import.meta.url), 'utf8'), /artCheck: 'Artist Check button'/);
});
