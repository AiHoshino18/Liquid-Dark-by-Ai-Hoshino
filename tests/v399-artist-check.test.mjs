// v399 Artist Check (owner: "type an artist and it shows which albums and songs don't have that artist: 449 vs 446, show the left-out ones; near Search, with an on / off option").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { acNorm, acKeys, creditParts, findMissing, missingAlbums, acSuggest } from '../src/artistcheck.js';
const T = (id, title, artist, album = 'A', albumArtist = '', albumId = album) => ({ id, title, artist, album, albumArtist, albumId });
const get = t => t;
test('v399 names are compared loosely, whole words, "The" optional', () => {
  assert.equal(acNorm('A$AP Rocky'), acNorm('ASAP Rocky'));
  assert.equal(acNorm('Beyoncé & JAY-Z'), ' beyonce and jay z ');
  assert.deepEqual(acKeys(['The Weeknd']).sort(), ['the weeknd', 'weeknd']);
  assert.deepEqual(acKeys(['X', '']), [], 'one-letter names are too loose to search');
  assert.deepEqual(creditParts('Pray For Me (with Kendrick Lamar) - Remix'), ['with Kendrick Lamar', 'Remix']);
  assert.deepEqual(creditParts('Back to the Future'), []);
});
test('v399 a song is left out when a tag names the artist but the page does not count it', () => {
  const L = [T('1', 'Starboy', 'The Weeknd'), T('2', 'Lust For Life', 'Lana Del Rey · The Weeknd'), T('3', 'Blinding Lights - The Weeknd Cover', 'Chromatics'),
    T('4', 'Intro', 'DJ Spinz', 'Mixtape [Hosted by The Weeknd]'), T('5', 'Weekend', 'Mac Miller'), T('6', 'The Weeknd Is Overrated', 'Some Band'), T('7', 'Hey', 'Weeknd x Kygo')];
  const m = findMissing(['The Weeknd'], L, get, new Set(['1']));
  assert.deepEqual(m.map(x => x.t.id), ['2', '3', '4', '7'], 'a plain title naming the artist is not a credit; counted songs are never listed');
  assert.deepEqual(m.map(x => x.where[0][0]), ['artist', 'title', 'album', 'artist']);
  assert.deepEqual(findMissing(['Future'], [T('a', 'Back to the Future', 'Huey Lewis', 'Back to the Future'), T('b', 'Mask Off', 'Future')], get, new Set(['b'])), []);
  assert.deepEqual(findMissing(['Drake'], [T('a', 'X', 'Drakeo the Ruler')], get, new Set()), [], 'whole words only');
  assert.deepEqual(findMissing(['A$AP Rocky'], [T('a', 'X', 'The Weeknd, ASAP Rocky')], get, new Set()).length, 1);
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
  assert.ok(M.includes("tg('artCheck', set.artCheck !== false)") && M.includes("'albCount', 'artCheck'].includes(d.k)") && M.includes('set.artCheck = set.artCheck !== false;'));
  assert.ok(M.includes("h.dataset.artcheck = set.artCheck === false ? '0' : '1';") && C.includes('html[data-artcheck="0"] .accheck{display:none}'));
  assert.ok(C.indexOf('.accheck{') < C.indexOf('/* ===== v222 (third pass)'));
  assert.ok(M.includes("if (key === 'acheck') return snap.acheck || [];"));
  assert.match(readFileSync(new URL('../src/settingsio.js', import.meta.url), 'utf8'), /artCheck: 'Artist Check button'/);
});
