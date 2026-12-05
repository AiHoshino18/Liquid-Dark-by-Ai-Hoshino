// v382 (owner): "only two options, LRC file and embedded lyrics; no Automatic; remember a choice even when it is empty (No lyrics); the specific .lrc a bit hidden;
// Delete LRC file / Remove lyrics bigger and more accessible; empty .lrc files and empty embedded lyrics can be saved".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const rd = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const M = rd('src/main.js'), J = rd('native-android/LiquidNative.java'), T = rd('native-android/TagWriter.java'), C = rd('src/styles/app.css');

test('v382: a chosen place is used ALONE (empty or missing = No lyrics); nothing chosen = whatever the song has', () => {
  const f = M.slice(M.indexOf('async function lyricsOf(t) {'), M.indexOf('/* v379: the .lrc text, the embedded text'));
  assert.match(f, /if \(want\) \{ try \{ const r = await Native\.getLyrics\(t, want\); return \{ text: r && r\.from === want \? r\.text \|\| '' : '', from: want/);
  assert.match(f, /catch \{ return \{ text: '', from: want \}; \} \}\n  return Native\.getLyrics\(t\);/);
  assert.doesNotMatch(f, /if \(r && r\.text && r\.text\.trim\(\)\) return r;/, 'no falling back to the other place');
});
test('v382: the Lyrics sheet has two big choices, no Automatic; the specific .lrc is behind More options; Edit or delete lyrics…', () => {
  const s = M.slice(M.indexOf('async function lySrcSheet(t) {'), M.indexOf('function trackMenuSheet(t) {'));
  assert.equal((s.match(/\$\{opt\('/g) || []).length, 2); assert.match(s, /opt\('lrc', I\.lyrics, 'LRC file'/); assert.match(s, /opt\('embedded', I\.song, 'Embedded lyrics'/);
  assert.doesNotMatch(s, /Automatic|automatic/); assert.match(s, /role="radio" aria-checked="\$\{cur === v\}"/);
  assert.match(s, /data-act="lysrc-more" aria-expanded="false" aria-controls="lysrcdeep">More options/); assert.match(s, /<div class="lysrcdeep" id="lysrcdeep" hidden>/);
  assert.doesNotMatch(M, /lysrc-edit|Edit or delete lyrics…/, 'v383 (owner): editing stays in ⋯ > Edit lyrics…, the form only chooses'); assert.match(M, /case 'lysrc-more':/);
  const deep = s.slice(s.indexOf('<div class="lysrcdeep"'), s.indexOf('<div class="actions">')); assert.equal((deep.match(/data-act="/g) || []).length, 1, 'More options holds ONLY Choose a specific LRC file…'); assert.match(deep, /data-act="lysrc-lrc"/);
  assert.match(M, /const lyIds = \[\.\.\.Object\.keys\(lySrcAll\(\)\), \.\.\.Object\.keys\(lrcPins\(\)\)\];/, 'v383: the choice follows the song when its id changes');
  assert.match(M, /if \(lc\) lsSet\('lf\.lysrc', ls\); if \(pc\) lsSet\('lf\.lrcpin', lp\);/);
  assert.match(M, /if \(!t2 \|\| \(d\.v !== 'lrc' && d\.v !== 'embedded'\)\) break; lySrcSet\(t2, d\.v\);/, 'only the two places can be chosen');
  assert.match(M, /closeSheet\(\); if \(!ed\) lySrcSet\(t, 'lrc'\);/, 'a specific .lrc also chooses LRC file');
  assert.match(C, /#sheet \.lysrcopt\{[^}]*min-height:72px/);
});
test('v382: the editor: a big Delete this LRC file / Remove lyrics from the music file button; Choose a specific LRC file… behind More…', () => {
  assert.match(M, /class="lyedbigdel" data-act="lyt-fdel" aria-label="/); assert.match(M, /'Delete this LRC file' : 'Remove lyrics from the music file'/);
  assert.match(M, /data-act="lyt-more" aria-expanded=/); assert.match(M, /<div class="lyedmorebox" id="lyedmorebox"\$\{lyt\.more \? '' : ' hidden'\}><button class="row" data-act="lyt-lrcchoose">/);
  assert.match(M, /case 'lyt-more': if \(lyt\) \{ lyt\.more = !lyt\.more; renderSub\(true\); \} break;/);
  assert.match(C, /\.lyedbigdel\{[^}]*min-height:60px/); assert.match(rd('src/icons.js'), /I\.trash = S\(/);
});
test('v382: empty lyrics can be saved: an empty .lrc, and an EMPTY lyrics tag inside the music file (not a removal)', () => {
  assert.doesNotMatch(M, /There are no words to save/);
  assert.match(M, /lyrics: text, id: t\.id, \.\.\.\(empty \? \{ emptyLyrics: true \} : \{\}\)/);
  assert.match(J, /if \(uri\.isEmpty\(\)\) \{ call\.reject\("nothing to write"\); return; \}   \/\/ v382/); assert.doesNotMatch(J, /uri\.isEmpty\(\) \|\| text\.trim\(\)\.isEmpty\(\)/);
  assert.match(J, /if \(Boolean\.TRUE\.equals\(call\.getBoolean\("emptyLyrics", false\)\)\) tags\.put\("lyrics", TagWriter\.EMPTY_LYRICS\);/);
  assert.match(T, /static final String EMPTY_LYRICS = "\\u0001liquid-empty-lyrics";/);
  assert.match(T, /if \(EMPTY_LYRICS\.equals\(v\)\) comments\.add\("LYRICS="\);/); assert.match(T, /boolean none = EMPTY_LYRICS\.equals\(v\);/); assert.match(T, /if \(EMPTY_LYRICS\.equals\(ly\)\) \{ byte\[\] i = textItem\("\\u00A9lyr", ""\);/);
  assert.match(M, /was saved empty/); assert.match(M, /Empty lyrics were saved inside/);
  assert.ok(existsSync(new URL('./lyrics-choice-v382-check.py', import.meta.url)), 'the browser check');
});
