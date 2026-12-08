// v397 (owner): double tap the cover -> the album with a fluid animation (Fade & zoom, default; Cover glide; Slide down), chosen in Settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const R = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8'), M = R('src/main.js'), C = R('src/styles/app.css');
test('v397 Settings > Going to the album: three choices, Fade & zoom by default; exported with the other settings', () => {
  assert.match(M, /const NP_GO = \{ zoom: 'Fade & zoom', glide: 'Cover glide', slide: 'Slide down' \};/);
  assert.match(M, /const npGoMode = \(\) => NP_GO\[set\.npGo\] \? set\.npGo : 'zoom';/);
  assert.match(M, /<b>Going to the album<\/b>/); assert.match(M, /case 'npgo': if \(NP_GO\[d\.v\]\) \{ set\.npGo = d\.v; applySettings\(\); renderSub\(true\); \} break;/);
  assert.match(R('src/settingsio.js'), /npGo: 'Now Playing: going to the album'/);
});
test('v397 every way from Now Playing to the album / artist uses it', () => {
  assert.ok(M.includes("const albumNow = () => { const t = Native.current(); if (!t) return; goFromNP('album', t.albumId); };"));
  assert.ok(M.includes("goFromNP('artist', unesc(trackAlbum(t).artist))"));
  assert.ok(M.includes("if ($('#np').classList.contains('open')) goFromNP('album', t.albumId); else { closeNP(); push('album', t.albumId); }"));
});
test('v397 the animations: GPU only, short; the page skips its slide-in and the player its slide-down; Reduce Motion = a short fade; cleaned up after', () => {
  const i = C.indexOf('/* v397: Now Playing -> the album page'); assert.ok(i > 0 && i < C.indexOf('/* ===== v222'));
  const b = C.slice(i, C.indexOf('/* ===== v222'));
  assert.match(b, /html\.npgo \.screen\.sub\{animation:none\}/); assert.match(b, /html\.npgo \.np\{transition:none!important\}/);
  assert.match(b, /@keyframes lf-npgo-out\{from\{opacity:1;transform:none\}to\{opacity:0;transform:scale\(1\.07\)\}\}/);
  assert.match(b, /@keyframes lf-npgo-in\{from\{opacity:0;transform:scale\(\.94\)\}to\{opacity:1;transform:none\}\}/);
  for (const k of b.matchAll(/@keyframes [\w-]+\{([^@]*?)\}\}/g)) assert.doesNotMatch(k[1], /(width|height|top|left|margin|filter|clip)/, 'GPU only: ' + k[0]);
  assert.match(M, /let mode = reduced \? 'fade' : npGoMode\(\);/);
  assert.match(M, /const scr = \$\('#sub \.screen'\), D = mode === 'glide' \? 420 : mode === 'fade' \? 160 : 240;/);
  assert.match(M, /fly\.animate\(\[\{ transform: 'translate3d\(0,0,0\) scale\(1\)' \}, \{ transform: `translate3d\(\$\{r1\.left - r0\.left\}px,\$\{r1\.top - r0\.top\}px,0\) scale\(\$\{k\}\)` \}\]/);
  assert.match(M, /np\.classList\.remove\('open'\); void np\.offsetWidth;/); assert.match(M, /html\.classList\.remove\('npgo'\);/);
});
