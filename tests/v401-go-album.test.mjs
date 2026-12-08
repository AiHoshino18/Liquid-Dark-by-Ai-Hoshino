// v401 (owner picked 1, 2, 3, 6 in the Album Transition Picker: "remove the annoying snapping and opening to the right side, and the double showing, double animation").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const R = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8'), M = R('src/main.js'), C = R('src/styles/app.css');
test('v401 Settings > Going to the album: Shared cover (default), Fold into cover, Soft blur, Depth zoom; the v397 three are gone, their saved choices carried over', () => {
  assert.ok(M.includes("const NP_GO = { cover: 'Shared cover', fold: 'Fold into cover', blur: 'Soft blur', depth: 'Depth zoom', spring: 'Spring cover', cascade: 'Cascade', ripple: 'Liquid ripple', through: 'Through the cover' };"), 'v403: the round-2 picks after the round-1 four');
  assert.ok(M.includes("const NP_GO_OLD = { zoom: 'depth', glide: 'cover', slide: 'cover' };"));
  assert.ok(M.includes("const npGoMode = () => NP_GO[set.npGo] ? set.npGo : NP_GO_OLD[set.npGo] || 'cover';"));
  for (const old of ['Fade &amp; zoom', 'Cover glide', 'Slide down', 'npgo-in', 'npgo-out']) assert.ok(!M.includes(old), old);
  assert.ok(!/lf-npgo|npgo-in|npgo-out/.test(C));
  assert.match(M, /case 'npgo': if \(NP_GO\[d\.v\]\) \{ set\.npGo = d\.v; applySettings\(\); renderSub\(true\); \} break;/);
  assert.match(R('src/settingsio.js'), /npGo: 'Now Playing: going to the album'/);
});
test('v401 no slide-in from the right, no second animation: the album page is drawn still from its first frame and nothing switches its slide-in back on', () => {
  assert.ok(M.includes("push(page, id);\n  const scr = $('#sub .screen'); if (scr) scr.classList.add('still');"));
  assert.ok(C.includes('.screen.sub.still{animation:none}'));
  assert.ok(!C.includes('html.npgo .screen.sub{animation:none}'), 'no temporary switch that could restart the slide-in when removed');
  const body = M.slice(M.indexOf('function goFromNP('), M.indexOf("const scroller = () => $('#sub .screen');"));
  assert.ok(!/classList\.remove\('still'\)/.test(body));
  assert.ok(!/translateX|closeNP\(\); push\(page, id\); return; \}\n.*slide/.test(body), 'nothing sideways');
});
test('v401 the four animations: short, cleaned up at the end, cover lands on the page cover; every way from Now Playing to the album uses it', () => {
  assert.ok(M.includes("last = Math.max(last, delay + ms);") && M.includes('npGoEnd = end; tm = setTimeout(end, last + 40);'), 'v403: the cleanup waits for the last animation (cascade rows included)');
  assert.ok(M.includes("cancelAnimationFrame(raf); np.style.transformOrigin = ''; np.style.webkitMaskImage = ''; np.style.maskImage = '';"), 'v403: the ripple mask is taken away at the end');
  assert.ok(M.includes("np.classList.remove('open'); void np.offsetWidth;") && M.includes("anims.forEach(a => { try { a.cancel(); } catch { } });"));
  assert.ok(M.includes("translate3d(${r1.left - r0.left}px,${r1.top - r0.top}px,0) scale(${k})"), 'Shared cover ends exactly on the album cover');
  assert.ok(C.includes('.npgo-fly{will-change:transform}') && !C.includes('.npgo-fly{will-change:transform;box-shadow'), 'no extra shadow that vanishes at the end');
  assert.ok(M.includes("const albumNow = () => { const t = Native.current(); if (!t) return; goFromNP('album', t.albumId); };"));
  assert.ok(M.includes("goFromNP('artist', unesc(trackAlbum(t).artist))"));
});
