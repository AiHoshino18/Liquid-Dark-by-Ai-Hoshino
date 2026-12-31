// v402 Perfect sync (owner: "an option which is perfectly in sync: when 'let's go' comes out of the speakers, the word fades in exactly on it;
// a custom speed is still possible, but choosing it turns Perfect sync off").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLrc, fillWords, voiceWords, voiceEnv, riseStart, VW } from '../src/lrc.js';
const R = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8'), M = R('src/main.js');
// a song where the voice starts words at known times: the onset peaks 30 ms after each start, the level rises from it
function env(times, sec = 20) {
  const n = sec * 100, on = new Uint8Array(n), lv = new Uint8Array(n).fill(30);
  for (const w of times) { const i = Math.round(w * 100); for (let m = 0; m < 30; m++) lv[i + m] = Math.max(lv[i + m], Math.round(40 + 160 * Math.min(1, (m + 1) / 5))); on[i + 2] = 120; on[i + 3] = 230; on[i + 4] = 100; }
  return { hop: .01, on, lv };
}
test('v402 the words are put where the voice starts them, not spread by an estimate', () => {
  const lines = fillWords(parseLrc('[00:04.00]hold me closer tonight\n[00:08.00]next').lines, 100), sung = [4.0, 4.3, 5.6, 6.4];
  const out = voiceWords(lines, env([...sung, 8.0]));
  out[0].words.forEach((w, k) => assert.ok(Math.abs(w.t - sung[k]) <= .04, `"${w.w.trim()}" at ${w.t} (voice ${sung[k]})`));
  assert.ok(out[0].voiced && out[0].autoWords);
  assert.ok(Math.abs(lines[0].words[3].t - 6.4) > .5, 'the estimate alone was far off for "tonight"');
});
test('v402 a drum hit between words is not taken for a word; the first word stays near the line time even when the file is a little off', () => {
  const lines = fillWords(parseLrc('[00:10.10]let us go now\n[00:15.00]x').lines, 100), sung = [10.0, 10.5, 11.0, 12.2];
  const e = env([...sung, 15]); for (const d of [11.6]) { const i = Math.round(d * 100); e.on[i + 3] = 90; }   // a weaker hit between "go" and "now"
  const out = voiceWords(lines, e);
  out[0].words.forEach((w, k) => assert.ok(Math.abs(w.t - sung[k]) <= .05, `"${w.w.trim()}" at ${w.t} (voice ${sung[k]})`));
});
test('v402 kept as they are: word-timed lyrics, lines with nothing to go on, unsynced text; never mutates', () => {
  const r = parseLrc('[00:01.00]<00:01.00>own <00:01.70>times\n[00:05.00]quiet line here\n[00:09.00]end');
  const lines = fillWords(r.lines, 100), copy = JSON.stringify(lines);
  const out = voiceWords(lines, { hop: .01, on: new Uint8Array(2000), lv: new Uint8Array(2000) });
  assert.deepEqual(out[0].words, lines[0].words, 'word-timed: exact already');
  assert.deepEqual(out[1].words, lines[1].words, 'no sound starts to go on: the estimate stays');
  assert.equal(JSON.stringify(lines), copy);
  assert.equal(voiceWords(lines, null), lines);
});
test('v402 the native result decodes; a rise is traced back to where it starts', () => {
  const on = [0, 0, 9, 200], lv = [10, 10, 60, 200], s = String.fromCharCode(...on, ...lv);
  const e = voiceEnv({ hop: 10, n: 4, data: Buffer.from(s, 'latin1').toString('base64') });
  assert.equal(e, null, 'too short to be a song');
  const n = 50, b = Buffer.alloc(100); b[20] = 255; for (let i = 0; i < 50; i++) b[50 + i] = i < 18 ? 10 : 200;
  const e2 = voiceEnv({ hop: 10, n, data: b.toString('base64') });
  assert.equal(e2.hop, .01); assert.equal(e2.on[20], 255); assert.equal(e2.lv[30], 200);
  assert.equal(riseStart(e2, 20), 18, 'the word starts where its level starts to rise, not at the sharpest point');
  assert.equal(voiceEnv(null), null); assert.equal(voiceEnv({ data: '%%%' }), null);
  assert.ok(VW.shift >= 0 && VW.shift <= .05);
});
test('v402 wired: listened once per song in the background, the line being sung keeps its timing, Settings switch on by default, custom speed turns it off', () => {
  assert.ok(M.includes('const i = order[q++]; if (i === lyrIdx) continue;') && M.includes('while (q < order.length && performance.now() - t0 < 6)'), 'a few lines a slice, the line being sung untouched');
  assert.ok(M.includes('syncLyrics(lyNow()); lyStart(); lyVoice(my, t);'));
  assert.ok(M.includes('function lyWordSpeedNow() { return lyPerfectOn() ? 100 : set.lyWordSpeed; }'));
  assert.ok(M.includes("set.lyPerfect = set.lyPerfect !== false;") && M.includes("'artCheck', 'lyPerfect'].includes(d.k)"));
  assert.ok(M.includes('if (set.lyPerfect !== false) { set.lyPerfect = false;'), 'moving the slider turns Perfect sync off');
  assert.match(R('src/native.js'), /vocalOnsets: t => \(N && N\.vocalOnsets \? N\.vocalOnsets\(\{ uri: t\.uri \}\)/);
  assert.match(R('src/settingsio.js'), /lyPerfect: 'Lyrics: word fade-in perfect sync'/);
  const J = R('native-android/LiquidNative.java'), S = R('native-android/VocalScanner.java'), V = R('native-android/VocalOnsets.java');
  assert.ok(J.includes('public void vocalOnsets(PluginCall call)') && J.includes('if (vocal != null) vocal.shutdown();'));
  assert.ok(S.includes('Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)') && S.includes('new File(ctx.getCacheDir(), "vocal")') && S.includes('MAX_WALL_MS = 30000'));
  assert.ok(V.includes('static final int HOP_MS = 10;') && V.includes('{ 200, 450 }, { 450, 1000 }, { 1000, 2200 }, { 2200, 4000 }'));
});
