// v298 (owner: "Apple Music's word-by-word fade-in isn't working"): line-timed lyrics get word timings so the fade-in runs for every synced song.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseLrc, fillWords } from '../src/lrc.js';
const M = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
test('v298 fillWords: words share the line time by length, start at the line, stay before the next line; word-timed lines unchanged', () => {
  const r = parseLrc('[00:10.00]Neon rivers running down\n[00:11.00]Hold on\n[00:20.00]Stay');
  const L = fillWords(r.lines);
  assert.equal(L[0].words[0].t, 10); assert.equal(L[0].words.map(w => w.w).join(''), 'Neon rivers running down');
  assert.ok(L[0].words.every((w, i, a) => !i || w.t > a[i - 1].t)); assert.ok(L[0].words.at(-1).t < 11, 'never past the next line');
  assert.equal(L[2].words.length, 1); assert.ok(L[0].autoWords);
  const wt = parseLrc('[00:01.00]<00:01.00>a <00:02.00>b'); assert.deepEqual(fillWords(wt.lines)[0].words, wt.lines[0].words);
  assert.deepEqual(fillWords([{ t: null, text: 'x', words: null }]), [{ t: null, text: 'x', words: null }]);
});
test('v298 wired: only with Word fade-in on and synced lyrics', () => {
  assert.match(M, /lyr = parseLrc\(text\); if \(lyr\.synced && set\.lyWordFade !== false\) lyr = \{ \.\.\.lyr, lines: fillWords\(lyr\.lines, lyWordSpeedNow\(\)\) \};/);   // v402: lyWordSpeedNow() = the slider, or 100 % with Perfect sync
});
test('v299 Fade-in speed: 50-200 % (default 100), faster = shorter, saved + exported, slider only while Word fade-in is on', () => {
  const r = parseLrc('[00:10.00]Neon rivers running down the avenue\n[00:30.00]x');
  const end = sp => fillWords(r.lines, sp)[0].words.at(-1).t;
  assert.ok(end(200) < end(100) && end(100) < end(50)); assert.equal(end('x'), end(100)); assert.equal(end(999), end(200));
  assert.match(M, /lyWordSpeed: 100/); assert.match(M, /function lyWordSpeedNow\(\) \{ return lyPerfectOn\(\) \? 100 : set\.lyWordSpeed; \}/);
  assert.equal((M.match(/set\.lyWordSpeed = Math\.max\(50, Math\.min\(200, Math\.round\(\+set\.lyWordSpeed\) \|\| 100\)\);/g) || []).length, 2, 'cleaned at start-up and on import');
  assert.match(M, /\$\{set\.lyWordFade !== false \? `<div class="setrow"><div class="tx"><b>Perfect sync<\/b>/); assert.match(M, /data-lwrow><b>Fade-in speed/);
  assert.match(readFileSync(new URL('../src/settingsio.js', import.meta.url), 'utf8'), /lyWordSpeed: 'Lyrics: word fade-in speed'/);
});
test('v391 timing: a line\'s words are spread over the time it is really sung (until just before the next line), by syllables; a line before a long break fills at a singing pace', async () => {
  const { sylOf } = await import('../src/lrc.js');
  assert.deepEqual(['All', 'albums', 'avenue', 'love', 'superpowers', 'thousand'].map(sylOf), [1, 2, 3, 1, 4, 2]);
  assert.equal(sylOf('愛してる'), 4); assert.equal(sylOf('사랑해'), 3); assert.equal(sylOf('...'), 1);
  const r = parseLrc('[01:00.00]All I want to do is go on tour and drop albums\n[01:03.90]And if I live forever probably drop a hundred thousand\n[01:06.40]Oh baby\n[01:30.00]y');
  const L = fillWords(r.lines);
  const span = l => l.words.at(-1).t - l.t;
  assert.ok(span(L[0]) > 2.9 && L[0].words.at(-1).t < 63.9 - .3, `a 3.9 s line: the last word starts near its end, not after 2.7 s and waiting (${span(L[0]).toFixed(2)})`);
  assert.ok(span(L[1]) < 2.4 && L[1].words.at(-1).t < 66.4, 'fast rap (2.5 s for 15 syllables) keeps up: done before the next line');
  assert.ok(L[2].words.at(-1).t - 66.4 < 1.5, 'a line before a 23 s break fills at a singing pace, not over the whole break');
  const w = L[1].words, gap = n => w[n + 1].t - w[n].t;
  assert.ok(gap(4) > gap(3) * 2, '"forever" (3 syllables) takes longer than "live" (1)');
  const end = sp => fillWords(r.lines, sp)[0].words.at(-1).t; assert.ok(end(200) < end(100) && end(100) <= end(50) && end(50) < 63.9, 'Fade-in speed still works, never past the next line');
});
