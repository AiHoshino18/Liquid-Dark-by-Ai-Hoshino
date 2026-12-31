// v322 (owner: "the song does not switch at once when I tap / drag the line"): faster resume after a seek, and the song follows the finger while dragging.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const J = fs.readFileSync(new URL('../native-android/PlaybackService.java', import.meta.url), 'utf8'), M = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
test('after a seek the player waits for 0.25 s of sound (was 1.5 s; 0.5 s after a stall, was 3 s)', () => {
  assert.match(J, /setLoadControl\(OnlineDataSource\.load\(bufBytes\)\)/); assert.match(fs.readFileSync(new URL('../native-android/OnlineDataSource.java', import.meta.url), 'utf8'), /30_000, 120_000, 250, 500, bytes/); assert.ok(!J.includes('1_500, 3_000'));
});
test('dragging seeks live (throttled 150 ms / 0.3 s), only for the finger that started, only for the same song', () => {
  assert.match(M, /now - liveAt < 150 \|\| Math\.abs\(scr\.dpos - liveTo\) < 0\.3\) return; liveAt = now; liveTo = scr\.dpos; Native\.seek\(scr\.dpos\);/);
  assert.match(M, /const mv = ev => \{ if \(ev\.pointerId !== pid\) return; scr\.dpos = at\(ev\); scrubKick\(\); live\(\); \};/);
  assert.match(M, /c\.id !== t\.id \|\| now - liveAt/);
});
test('v323: pressing the line seeks at once (on touch, not on lift); the lift does not seek the same place again', () => {
  assert.match(M, /if \(Math\.abs\(scr\.dpos - liveTo\) >= 0\.3\) Native\.seek\(scr\.dpos\);/);
  assert.match(M, /scrubKick\(\); live\(\); \};\n  live\(\);/);
});
