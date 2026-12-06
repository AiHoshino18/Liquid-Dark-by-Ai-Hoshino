// v387 (owner): "Rescan art and the library scan say 100% and keep going: it is really at 85%". The card waits for every picture to fly into the disc,
// so the percentage counts the pictures that have landed as well as the work done; 100% only when both are finished.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shownPct } from '../src/scanview.js';
const S = readFileSync(new URL('../src/scanview.js', import.meta.url), 'utf8');
test('v387 scan card: the percentage = the smaller of the work done and the pictures landed', () => {
  assert.equal(shownPct(100, 85, 100), 85, 'work finished, 85 of 100 pictures in the disc: 85%');
  assert.equal(shownPct(100, 100, 100), 100);
  assert.equal(shownPct(40, 100, 100), 40, 'pictures in, work at 40%: 40%');
  assert.equal(shownPct(100, 0, 0), 100, 'no pictures fly (Reduce Motion): the work alone');
  assert.equal(shownPct(100, 449, 449, 534), 84, 'Rescan art: 449 of 534 pictures in: 84%');
  assert.equal(shownPct(100, 534, 534, 534), 100);
});
test('v387 scan card: every landed picture repaints the ring, the bar and the count; Saving / Reloading only says 100% at the end', () => {
  assert.match(S, /chips = Math\.max\(0, chips - 1\); landed\+\+;[^\n]*paint\(\); \};/);
  assert.match(S, /const pct = shownPct\(lastWork, landed, asked, listMode \? \(artTotal \|\| feedList\.length\) : 0\);/);
  assert.match(S, /refs\.count\.textContent = `\$\{n\(Math\.min\(artDone, Math\.floor\(artTotal \* pct \/ 100\)\)\)\} \/ \$\{n\(artTotal\)\} pictures and GIFs`/);
  assert.match(S, /else paint\(\);   \/\/ v387: the work AND the pictures still flying/);
});
