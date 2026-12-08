// v398 (owner: "three songs that include The Weeknd are not listed under The Weeknd"): "(with X)" title credits, "A, B & C" credit lists, "A/B", "A + B".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { songArtists, splitArtists, featFromTitle, artistKey, PROTECTED_KEYS } from '../src/artistnames.js';
const known = new Set(['The Weeknd', 'Daft Punk', 'Ariana Grande', 'Future', 'Earth', 'Drake'].map(artistKey)), sm = { keyOf: artistKey, protect: PROTECTED_KEYS };
const on = (a, t, aa) => songArtists(a, t, aa, known, sm);
test('v398 a "(with X)" / "[w/ X]" credit in the title counts when a name in it is a known artist', () => {
  assert.deepEqual(on('Swedish House Mafia', 'Moth To A Flame (with The Weeknd)', 'Swedish House Mafia'), ['Swedish House Mafia', 'The Weeknd']);
  assert.deepEqual(on('Metro Boomin', "Creepin' (with The Weeknd & 21 Savage)", 'Metro Boomin'), ['Metro Boomin', 'The Weeknd', '21 Savage']);
  assert.deepEqual(on('Calvin Harris', 'Over Now [w/ The Weeknd]', 'Calvin Harris'), ['Calvin Harris', 'The Weeknd']);
  assert.deepEqual(on('The Beatles', 'Eleanor Rigby (with Strings)', 'The Beatles'), ['The Beatles'], '"(with Strings)" is not an artist');
  assert.deepEqual(featFromTitle('Moth To A Flame (with The Weeknd)'), [], 'without the known artists (old callers): feat. only, as before');
});
test('v398 a credit list "A, B & C" splits when one name is known; "A/B" and "A + B" split like "A & B"; one-name acts never split', () => {
  assert.deepEqual(on('Metro Boomin, The Weeknd & 21 Savage', "Creepin'", ''), ['Metro Boomin', 'The Weeknd', '21 Savage']);
  assert.deepEqual(on('The Weeknd, Playboi Carti & Madonna', 'Popular', 'Various Artists'), ['The Weeknd', 'Playboi Carti', 'Madonna']);
  assert.deepEqual(on('The Weeknd/Daft Punk', 'I Feel It Coming', ''), ['The Weeknd', 'Daft Punk']);
  assert.deepEqual(on('Drake + Future', 'X', ''), ['Drake', 'Future']);
  for (const a of ['Earth, Wind & Fire', 'Florence + The Machine', 'Tyler, The Creator', 'AC/DC', 'Crosby, Stills, Nash & Young']) assert.deepEqual(splitArtists(a, known, artistKey), [a], a);
  assert.deepEqual(splitArtists('Earth, Wind & Fire', new Set(['earth'])), ['Earth, Wind & Fire'], 'one-name acts stay whole even without smart grouping');
  assert.deepEqual(splitArtists('Peter, Paul and Mary', new Set()), ['Peter, Paul and Mary'], 'no known name: never split');
});
test('v398 the home-screen widgets split the same way (StatsWidgets.java mirrors artistnames.js)', () => {
  const J = readFileSync(new URL('../native-android/StatsWidgets.java', import.meta.url), 'utf8');
  assert.ok(J.includes('|\\\\s*/\\\\s*|\\\\s+\\\\+\\\\s+|'), 'A/B and A + B');
  assert.ok(J.includes('Pattern WITH_TITLE = Pattern.compile("[(\\\\[]\\\\s*(?:with|w/)\\\\s+([^)\\\\]]+)[)\\\\]]"'));
  assert.ok(J.includes('boolean list = pieces.size() >= 3 && part.contains(",");'));
  assert.ok(J.includes('(known * 2 >= pieces.size() || list)'));
  assert.ok(J.includes('boolean protectedAct = knownProtect.contains(artistKey(part));'));
});
