// v321 (owner: "the knob goes crazy when I tap / drag the playing line"): stale reports of the old place after a seek no longer pull the knob back.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { makeHold, seekFilter, HOLD_MIN_MS, HOLD_MAX_MS } from '../src/seekhold.js';
const run = (reports, playing = true) => { let h = makeHold(100, 0); return reports.map(([t, pos]) => { const r = seekFilter(h, pos, t, playing); h = r.hold; return r.keep; }); };
test('a stale old-place report AFTER a report at the target is dropped (the old 0.8 s hold let it through)', () => {
  assert.deepEqual(run([[150, 100.1], [300, 30], [450, 30.2], [600, 100.6], [1700, 101.7]]), [true, false, false, true, true]);
});
test('only reports far from target + elapsed time are dropped; near ones keep flowing', () => {
  assert.deepEqual(run([[150, 100.15], [500, 100.5], [900, 100.9]]), [true, true, true]);
});
test('the hold always ends: after 4 s, or 1.5 s after a near report', () => {
  assert.deepEqual(run([[500, 30], [2000, 31], [HOLD_MAX_MS + 1, 34]]), [false, false, true]);   // the seek never happened: after 4 s the real place shows
  let h = makeHold(10, 0); h = seekFilter(h, 10.1, 100).hold; assert.ok(h && h.near); assert.equal(seekFilter(h, 50, HOLD_MIN_MS + 10).hold, null);
  assert.deepEqual(seekFilter(null, 5, 0), { keep: true, hold: null });
});
test('paused: the target does not move', () => { assert.deepEqual(run([[2000, 100.2], [2500, 40]], false), [true, true]); });
test('wired: native.js uses it; the scrub keeps the player from rebuilding under a long drag', () => {
  const N = fs.readFileSync(new URL('../src/native.js', import.meta.url), 'utf8'), M = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(N, /seekHold = makeHold\(sec, performance\.now\(\)\)/); assert.match(N, /const r = seekFilter\(seekHold, e\.pos, performance\.now\(\), s\.playing\); seekHold = r\.hold; if \(!r\.keep\) return;/);
  assert.match(M, /scrubKick\(\); if \(sc\.dataset\) sc\.dataset\.down = '1';/); assert.match(M, /#scrub\[data-down\]'\)\.forEach\(x => \{ delete x\.dataset\.down; \}\)/);
});
