// v395 (owner video + screenshot): Settings switches change the page at once; long names are never cut with "…".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const R = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const M = R('src/main.js'), C = R('src/styles/app.css');
test('v395 switches: after a switch the page is worked out again and redrawn at once when its rows changed (scroll kept, the switch keeps its look)', () => {
  assert.match(M, /function syncPage\(b\) \{/);
  assert.match(M, /if \(toggleless\(html\) === toggleless\(subInner\)\) \{ subInner = html; return; \}/);
  assert.match(M, /renderSub\(true\);\n  if \(sel && cls\) \{ const nb = document\.querySelector\('#sub ' \+ sel\); if \(nb\) nb\.className = cls; \}/);
  assert.match(M, /const inner = sub\[top\.t\]\(top\.id\); subInner = inner;/);
  assert.match(M, /'Smart artist grouping off'\); \} syncPage\(b\); break; \}/, 'every tg switch');
  assert.match(M, /case 'hs-opt': [^\n]*renderMain\(\); syncPage\(b\); break;/);
});
test('v395 names: nothing in the app CSS cuts a name with "…" any more; the player title gets smaller when long; the mini player slides a long name', () => {
  const i = C.indexOf('/* ===== v395'), blk = C.slice(i, C.indexOf('/* ===== v222'));
  assert.ok(i > 0 && i < C.indexOf('/* ===== v222'), 'before the landscape-only section');
  assert.match(blk, /white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:break-word;word-break:normal\}/);
  for (const sel of ['.card .t', '.row .meta b', '.np .titles b', '.np .titles span', '.lyh-t b', '.lyr-t b', '.lsrow .meta b', '#sheet .row.covsel .lbl']) assert.ok(blk.includes(sel), sel);
  // every ellipsis rule in the file is overridden by that list (or is the mini player, which slides)
  const ell = [...C.slice(0, i).matchAll(/([^}\n]+)\{[^}]*text-overflow:ellipsis/g)].flatMap(m => m[1].split(',').map(s => s.trim())).filter(s => !s.startsWith('.mini'));
  for (const s of ell) assert.ok(blk.includes(s), 'still cut: ' + s);
  assert.match(M, /class="t\$\{titleLen\(t\.title\) > 40 \? ' xlong' : titleLen\(t\.title\) > 22 \? ' long' : ''\}"/);
  assert.match(blk, /\.np \.titles \.t\.long b\{font-size:1\.375rem\}/);
  assert.match(M, /function marquee\(root\) \{/); assert.match(M, /el\._h = h; keepFocus\(el, \(\) => \{ el\.innerHTML = h; \}\); marqueeSoon\(el\);/);
  assert.match(blk, /@keyframes lf-mq\{0%,20%\{transform:translate3d\(0,0,0\)\}55%,75%\{transform:translate3d\(var\(--mq,0px\),0,0\)\}100%\{transform:translate3d\(0,0,0\)\}\}/);
});
test('v395 share picture: a long name is drawn smaller before anything is cut', async () => {
  const { fitName } = await import('../src/snapshot.js');
  const mk = () => ({ font: '700 28px x', measureText(t) { const px = +/(\d+(?:\.\d+)?)px/.exec(this.font)[1]; return { width: t.length * px * .55 }; } });
  const c = mk(); assert.equal(fitName(c, 'Life Of The Party (Original)', 300), 'Life Of The Party (Original)'); assert.ok(/(\d+)px/.exec(c.font)[1] < 28, 'drawn smaller, not cut');
  const d = mk(); assert.equal(fitName(d, 'Short', 300), 'Short'); assert.equal(d.font, '700 28px x');
  const S = readFileSync(new URL('../src/snapshot.js', import.meta.url), 'utf8');
  for (const s of ['fitName(c, it.name, tw)', 'fitName(c, it.name, room - sw - 24)', 'fitName(c, it.sub, room)', 'fitName(c, it.sub, tw)']) assert.ok(S.includes(s), s);
});
