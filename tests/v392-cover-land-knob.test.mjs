// v392 (owner): a switch for "Cover inside the files" (like Tag editing); a landscape layout for the lyrics screen; the playing-line knob never flies off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const M = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), C = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
test('v392 Cover inside the files: a Settings > Library switch, on by default; off = nowhere offers writing a cover into the files', () => {
  assert.ok(M.includes("${row('Cover inside the files', 'Put a picture into the music files themselves") && M.includes("Off = album pages only have Album picture or GIF.', tg('coverIn', set.coverIn !== false))}"));
  assert.match(M, /const coverOn = \(\) => set\.coverIn !== false;/);
  assert.match(M, /case 'tg': \{ const dflt = \['smartPl', 'savedQ', 'tagEdit', 'coverIn', 'lyLand',/, 'on by default: the first tap turns it off');
  for (const g of ['Album picture or GIF</button>${coverOn() && ts.some(canEmbed) ?', 'const cw = coverOn() && albumTracks(id).some(canEmbed)', "${coverOn() && canEmbed(t) ? item('tm-cover'", "x.edit === 'cover' ? coverOn()",
    "case 'tm-cover': if (coverOn() && menuTrack())", "case 'alc-cover': if (coverOn()) coverChoose", "case 'cov-all': if (coverOn() && covSel)", "else if (k === 'cover') { if (!coverOn()) break;"]) assert.ok(M.includes(g), g);
  assert.match(readFileSync(new URL('../src/settingsio.js', import.meta.url), 'utf8'), /coverIn: 'Library: cover inside the files', lyLand: 'Lyrics: landscape mode'/);
});
test('v392 start-up: the on-by-default switches are cleaned by real code (it was inside a // comment)', () => {
  assert.match(M, /\n  \['smartPl', 'savedQ', 'tagEdit', 'lyTimer', 'autoOn', 'castOn', 'coverIn', 'lyLand'\]\.forEach\(k => \{ set\[k\] = set\[k\] !== false; \}\);/);
});
test('v392 Lyrics Landscape mode: a switch (on by default); sideways = cover / song / buttons on the left, lyrics on the right; the playing line re-centred on rotate', () => {
  assert.match(M, /h\.dataset\.lyland = set\.lyLand === false \? '0' : '1';/);
  assert.match(M, /\$\{row\('Landscape mode', '[^']*', tg\('lyLand', set\.lyLand !== false\)\)\}/);
  const L = C.slice(C.indexOf('/* ===== v392'));
  assert.match(L, /@media \(orientation:landscape\) and \(max-height:520px\)\{/);
  assert.match(L, /html\[data-lyland="1"\] \.lyr\.open\{display:grid;grid-template-columns:minmax\(190px,34%\) minmax\(0,1fr\)/);
  assert.match(L, /grid-template-areas:"art art art art" "t t t t" "\. fav more \."/);
  assert.match(L, /html\[data-lyland="1"\] \.lyr-body\{grid-column:2;grid-row:1;/);
  assert.match(M, /let lyRotT = 0; window\.addEventListener\('resize', \(\) => \{ clearTimeout\(lyRotT\);/);
});
test('v392 playing-line knob: placed with translate (a scale can never multiply its place); no swell, no spring when pressed', () => {
  assert.match(M, /th\.style\.translate = `\$\{\(p \* scr\.w\)\.toFixed\(2\)\}px 0`;/); assert.doesNotMatch(M, /th\.style\.transform = /);
  assert.match(C, /\.scrub \.thumb,\.scrub:active \.thumb\{transition:none!important;scale:none!important;animation:none!important\}/);
  assert.doesNotMatch(C, /\.scrub:active \.thumb\{scale:calc/);
});
