// v394 bug sweep: the phone held sideways in Wrapped and in the lyrics editor; the story fits the slide again when the phone turns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const R = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('v394 Wrapped sideways: quiz answers in one row, top songs and the summary card in two columns', () => {
  const C = R('src/styles/wrapped.css'), L = C.slice(C.indexOf('/* v394: phone held sideways'));
  assert.match(L, /@media \(orientation:landscape\) and \(max-height:520px\)\{/);
  assert.match(L, /\.wrqgrid\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\);width:min\(100%,600px\)/);
  assert.match(L, /\.wrlist \.wrrows\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(L, /\.wrsumcard\{display:grid;grid-template-columns:minmax\(0,\.9fr\) minmax\(0,1\.1fr\)/);
  assert.match(L, /\.wrsumcols\{grid-column:2;grid-row:2 \/ span 2;margin-top:0\}/);
});
test('v394 Wrapped: turning the phone fits the slide on screen again; the listener goes when the story closes', () => {
  const W = R('src/wrapped.js');
  assert.match(W, /const onResize = \(\) => \{ clearTimeout\(fitT\); fitT = setTimeout\(\(\) => \{ const sec = slidesEl\.querySelector\('\.ws\.in'\), c = sec && sec\.querySelector\('\.wrc'\); if \(!c\) return; c\.style\.transform = ''; fitSlide\(sec\); \}, 150\); \};/);
  assert.match(W, /window\.addEventListener\('resize', onResize\);/);
  assert.match(W, /clearTimeout\(fitT\); window\.removeEventListener\('resize', onResize\);/);
});
test('v394 lyrics editor sideways: the player bar is one row, so more lines fit above it', () => {
  const C = R('src/styles/app.css'), L = C.slice(C.indexOf('/* v394: phone held sideways: the lyrics editor'));
  assert.match(L, /\.lyedplay\{display:flex;align-items:center;gap:12px;padding:6px 10px;margin-top:8px\}/);
  assert.match(L, /\.lyedplay input\[type=range\]\{flex:1;min-width:0\}/);
});
