// v396 (owner screenshot: the mini player still showed "Wand…"): a long name in the mini player scrolls endlessly, start to end, seamlessly; never "…".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const M = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), C = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
test('v396 mini player: the text twice with a gap, moving one way by exactly text + gap (the loop never jumps), about 30 px a second', () => {
  assert.match(M, /const gap = 44, dist = w \+ gap, sec = Math\.max\(6, Math\.round\(dist \/ 30 \* 10\) \/ 10 \+ 1\.2\);/);
  assert.match(M, /<span class="mq" style="--mq:\$\{-dist\}px;--mqs:\$\{sec\}s;--mqg:\$\{gap\}px"><span>\$\{e\.innerHTML\}<\/span><span aria-hidden="true">\$\{e\.innerHTML\}<\/span><\/span>/);
  assert.match(C, /\.mini \.meta \.mq\{display:inline-flex;gap:var\(--mqg,44px\);white-space:nowrap;overflow:visible;text-overflow:clip;font:inherit;color:inherit;[^}]*animation:lf-mq var\(--mqs,9s\) linear infinite\}/);
});
test('v396 mini player: the scrolling copy is never styled as the artist line (that rule made it grey, one line and cut with "…")', () => {
  // .mini .meta span (0,2,1) used to match the inner span; the marquee rules are (0,3,0) and (0,3,1): they win
  assert.match(C, /\.mini \.meta \.mq>span\{display:inline;flex:none;white-space:nowrap;overflow:visible;text-overflow:clip;font:inherit;color:inherit\}/);
  assert.match(C, /\.mini \.meta span\{display:block;font-size:0\.7812rem;color:var\(--text-2\);white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/, 'the artist line rule this has to beat');
});
