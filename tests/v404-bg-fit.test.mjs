// v404 Smart fit (owner: "GIFs and pictures are not fitting correctly in the home screen background, no matter what the resolution; fix this").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bgSizeFor, cleanFit, SMART_CLOSE } from '../src/bgmedia.js';
const R = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8'), M = R('src/main.js'), C = R('src/styles/app.css');
test('v404 Smart fit: a shape close to the screen fills it, any other shape is shown whole', () => {
  const ph = [390, 844];
  assert.equal(bgSizeFor('smart', 498, 280, ...ph), 'contain', 'the wide GIF from the screenshot was blown up about 4x by Fill');
  assert.equal(bgSizeFor('smart', 800, 800, ...ph), 'contain');
  assert.equal(bgSizeFor('smart', 120, 90, ...ph), 'contain');
  assert.equal(bgSizeFor('smart', 300, 2000, ...ph), 'contain');
  assert.equal(bgSizeFor('smart', 1080, 2400, ...ph), 'cover');
  assert.equal(bgSizeFor('smart', 1080, 1920, ...ph), 'cover');
  assert.equal(bgSizeFor('smart', 498, 280, 844, 390), 'cover', 'turned sideways the wide GIF matches');
  assert.equal(bgSizeFor('smart', 1080, 2400, 844, 390), 'contain');
  assert.equal(bgSizeFor('smart', 0, 0, ...ph), 'cover', 'size not known yet');
  assert.equal(bgSizeFor('fill', 498, 280, ...ph), 'cover'); assert.equal(bgSizeFor('fit', 1080, 2400, ...ph), 'contain');
  assert.equal(SMART_CLOSE, 1.25); assert.equal(cleanFit(undefined), 'smart');
});
test('v404 wired: measured once, redone on every resize, a blurred copy behind, the old default moved once, three choices', () => {
  assert.ok(M.includes("var bgNat = null, bgBlur = \"\", bgSeq = 0;"), 'var: applySettings() runs before it at start-up');
  assert.ok(M.includes("addEventListener('resize', () => { requestAnimationFrame(bgFitApply); });"));
  assert.ok(M.includes("h.style.setProperty('--bgblurv', fit !== 'fit' && bgBlur ? `url(\"${bgBlur}\")` : 'none');"));
  assert.ok(M.includes("if (set.bgFit === 'fill') set.bgFit = 'smart'; localStorage.setItem('lf-bgfit-v404', '1');"));
  assert.ok(M.includes("seg('bgfit', [['smart', 'Smart fit'], ['fill', 'Fill screen'], ['fit', 'Fit whole picture']], cleanFit(set.bgFit))"));
  assert.ok(M.includes('bgSetUrl(u) {') && M.includes('bgMeasure(u); }') && M.includes('bgMeasure(bgUrl); }'));
  assert.ok(C.includes('var(--bgimg) center/var(--bgsize,cover) no-repeat,var(--bgblurv,none) center/cover no-repeat,#000;'));
  assert.ok(C.includes('var(--bgimg) center/contain no-repeat,var(--bgblurv,none) center/cover no-repeat,#000;'), 'behind the lyrics too');
});
