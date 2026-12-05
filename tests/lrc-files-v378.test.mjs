// v378 (owner, screenshot of the Save lyrics list): "remove Always save this way, we choose it in Settings"; "an .lrc I deleted in the Files app: give me
// Make a new LRC file, overwrite fails because the file does not exist"; "several .lrc files of one song: let me choose which to overwrite";
// "let me choose a specific .lrc from the Files app"; "delete lyrics saved only in the app, permanently". Browser check: tests/lrc-files-v378-check.py
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const M = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const N = fs.readFileSync(new URL('../src/native.js', import.meta.url), 'utf8');
const J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8');
const ban = M.slice(M.indexOf('const lytBanner = t =>'), M.indexOf('const lrcName = t =>'));
const chooser = M.slice(M.indexOf('async function lrcChooseSheet('), M.indexOf('/* v379: a failed write says what went wrong'));

test('v379 (owner): one way to save: ✓ writes straight into the file; no list, no app copy, no Settings choice', () => {
  assert.doesNotMatch(M, /data-act="lyt-remember"|lytRemember|Always save this way<\/b>|const lytPick|function lyTimeSave\(|data-act="lyquick"|data-act="lyt-save-ask"/);
  assert.match(M, /function lytSaveNow\(\)/); assert.match(M, /case 'lyt-save': lytSaveNow\(\); break;/); assert.doesNotMatch(M, /There are no words to save/, 'v382 (owner): empty lyrics can be saved');
  assert.match(M, /<b>Saving edited lyrics<\/b><span>✓ in the lyrics editor saves straight into the file you are editing/);
});

test('v378 / v379: the editor reads the phone fresh; an .lrc deleted in the Files app: ✓ makes a new one; deleted while open: a new one instead of an error', () => {
  assert.match(M, /async function lyScan\(t\)/); assert.match(M, /lf = await Native\.lrcFiles\(\{ uri: t\.uri, lrc: t\.lrc \|\| '' \}\)/, 'the editor asks the phone whether the .lrc is still there');
  assert.match(M, /if \(t\.lrc && lf && lf\.exists === false\) \{/); assert.match(M, /const sc = await lyScan\(t\)/);
  assert.match(ban, /is no longer on your phone \(deleted in the Files app\?\): ✓ makes a new LRC file/);
  assert.match(M, /if \(\/lrc-missing\/\.test\(m\) && !embed && lu\) \{/);
  const W = J.slice(J.indexOf('public void writeLrc('), J.indexOf('private boolean docExists('));
  assert.match(W, /if \(!fresh && !lrc\.isEmpty\(\) && !docExists\(Uri\.parse\(lrc\)\)\) \{ call\.reject\("lrc-missing"\); return; \}/);
  assert.match(N, /lrcFiles: o => \(N \? N\.lrcFiles\(o\)/);
});

test('v379: a new .lrc is named exactly like the song ("Song.flac" -> "Song.lrc", never "Song (1).lrc")', () => {
  assert.match(M, /const lytExactName = t => \(songFile\(t\) \|\| 'lyrics'\)\.replace\(\/\\\.\[\^\.\]\+\$\/, ''\) \+ '\.lrc';/);
  assert.match(J, /target = childNamed\(tree, parentId, base \+ "\.lrc"\);/);
});

test('v378 / v379: choose which .lrc belongs to the song: only its own folder, same version, never another song\'s; remembered', () => {
  assert.match(chooser, /row\('lrcc-use'/); assert.match(chooser, /row\('lrcc-new', 'Make a new LRC file'/); assert.match(chooser, /row\('lrcc-pick', 'Choose from the Files app…'/); assert.match(chooser, /row\('lrcc-auto', 'Forget the file I chose'/);
  const L = J.slice(J.indexOf('public void lrcFiles('), J.indexOf('public void pickLrc('));
  assert.match(L, /if \(isAudioName\(nm\)\) \{ String k = normName\(stripExt\(nm\)\); if \(!k\.equals\(songKey\)\) others\.add\(k\); continue; \}/, 'the other songs in the folder are known');
  assert.match(L, /if \(!mine \|\| others\.contains\(k\) \|\| !versionMarks\(b\)\.equals\(songMarks\)\) continue;/, 'another song\'s .lrc or another version is never offered');
  assert.match(J, /private static String lrcCopyBase\(String base\) \{ return base\.replaceAll\("\\\\s\*\\\\\(\\\\d\{1,3\}\\\\\)\$", ""\)\.trim\(\); \}/, 'only "(1)" counts as a copy mark, not "Song 2"');
  assert.match(M, /function lrcPinApply\(\)/); assert.match(M, /setLibrary\(r\.tracks\); tagPrune\(\); lrcPinApply\(\);/, 'the choice survives a rescan');
  assert.match(J, /public void pickLrc\(PluginCall call\)/); assert.match(J, /takePersistableUriPermission\(u, Intent\.FLAG_GRANT_READ_URI_PERMISSION \| Intent\.FLAG_GRANT_WRITE_URI_PERMISSION\)/);
  assert.match(M, /case 'lyt-lrcchoose':/); assert.match(M, /case 'lysrc-lrc': lrcChooseSheet\(/);
});

test('v379 (owner): nothing saved in the app: no app lyrics, no app tags; old ones are removed once', () => {
  assert.match(M, /try \{ localStorage\.removeItem\('lf\.mylyrics'\); \} catch \{\}/); assert.match(M, /try \{ localStorage\.removeItem\('lf\.tagedits'\); \} catch \{\}/);
  assert.doesNotMatch(M, /lsSet\('lf\.(mylyrics|tagedits)'/, 'never written again');
  assert.doesNotMatch(M, /data-act="(tag-save|lyt-save-app|lyt-remove|lyt-delmine|mylyr-list)"/);
  const C = M.slice(M.indexOf('async function lyTimeCommit('), M.indexOf('function lytUndoSave('));
  assert.match(C, /toast\('Not saved: ' \+ fileErr\(m\) \+ '\. Your changes are still here', 5200\);/, 'a failed write keeps the text in the editor, nothing in the app');
  const T = M.slice(M.indexOf('function tagSave()'), M.indexOf('function tagUndoLast('));
  assert.match(T, /const n = \{ \.\.\.tagEditsNow \}; if \(prevEdit\) n\[t\.uri\] = prevEdit; else delete n\[t\.uri\]; tagEditsNow = n; tagRefresh\(\);/, 'a failed tag write leaves nothing behind');
  assert.match(M, /case 'cov-save': if \(covPending\) covConfirm\(\); break;/, 'v380 (owner): the cover asks "Replace the cover?" first');
  assert.match(M, /case 'tag-write': tagAsk\(\); break;/, 'v380 (owner): tags ask first'); assert.match(M, /case 'tag-write-ok': tagSave\(\); break;/);
});

test('v379 (owner): both places can be loaded, saved and deleted: the .lrc file and the lyrics inside the music file', () => {
  assert.match(M, /case 'lyt-place': lytPlace\(/); assert.match(M, /case 'lyt-fdel': lytDelAsk\(\); break;/); assert.match(M, /case 'lyt-fdel-ok': lytDel\(\); break;/);
  assert.match(M, /isLrc \? Native\.deleteLrc\(\{ lrc: u \}\) : Native\.writeTags\(\{ uri: t\.uri, lyrics: '', id: t\.id \}\)/);
  assert.match(J, /public void deleteLrc\(final PluginCall call\)/); assert.match(N, /deleteLrc: o => \(N \? N\.deleteLrc\(o\)/);
  assert.match(M, /if \(!u\.embed && u\.newFile\) return Native\.deleteLrc\(\{ lrc: u\.lrc \}\)/, 'Undo of a brand-new .lrc deletes it');
});

test('v379 (owner): ⋯ > Lyrics from… switches between the .lrc file and the lyrics inside the music file; "Choose which LRC file…" only with LRC file', () => {
  assert.match(M, /item\('lysrc', 'Choose lyrics from…'\)/); assert.match(M, /async function lySrcSheet\(t\)/); assert.match(M, /case 'lysrc-set':/);
  assert.match(M, /<div class="lysrcdeep" id="lysrcdeep" hidden>\s*<button class="row" data-act="lysrc-lrc" data-id="\$\{id\}">/, 'v382: the specific .lrc is behind More options');
  assert.match(M, /async function lyricsOf\(t\) \{\n  const want = lySrcOf\(t\);/); assert.match(N, /getLyrics: \(t, only = ''\) =>/);
  assert.ok(fs.existsSync(new URL('./lrc-files-v378-check.py', import.meta.url)), 'the browser check');
});

test('v380 (owner): the cover inside the file is a PICTURE only (a clear step, GIF / video refused) and asks first; tags ask first, showing old -> new', () => {
  const P = M.slice(M.indexOf('function coverPick(list, label) {'), M.indexOf('/* JPEG / PNG up to 8 MB'));
  assert.match(P, /data-act="cov-choose">Choose a picture<\/button>/); assert.match(P, /inp\.accept = 'image\/jpeg,image\/png,image\/webp';/);
  assert.match(P, /That is a GIF \/ video: the cover inside a music file must be a picture/);
  assert.match(M, /<b>Write these tags into the file\?<\/b>/); assert.match(M, /\$\{show\(before\[k\]\)\} → \$\{show\(c\[k\] \?\? ''\)\}/);
  assert.match(M, /function tagBack\(\)/, 'Back keeps what you typed');
});

test('v380 (owner): after a cover change the lyrics background, player, notification and widgets follow at once (no stale colours)', () => {
  assert.match(M, /async function afterCoverChange\(ids\)/); assert.match(M, /afterCoverChange\(done\.map\(d => d\.id\)\);/); assert.match(M, /afterCoverChange\(items\.map\(it => it\.id\)\);/);
  assert.match(M, /const done = \(c, pl, g\) => \{ c\.ck = ck; c\.src0 = S\.src;/, 'a colour remembers the picture it came from');
  assert.match(M, /if \(!hit \|\| !hit\.src0 \|\| hit\.src0 === S\.src\) return Promise\.resolve\(hit\); covTint\.delete\(key\);/, 'colours of an old picture are never used');
});

test('v380 (owner): the snapshot can show the original covers or your own pictures / GIFs', () => {
  const L = fs.readFileSync(new URL('../src/lstats.js', import.meta.url), 'utf8');
  assert.match(L, /data-act="ls-snap-cov" data-v="orig"/); assert.match(L, /data-act="ls-snap-cov" data-v="own"/); assert.match(L, /case 'ls-snap-cov':/);
  assert.match(L, /own = D\.ownCover\(kind, e\) \|\| ''/); assert.match(M, /function snapOwnCover\(kind, e\)/); assert.match(M, /ownCover: snapOwnCover,/);
});

test('v380: the scan keeps each song\'s record label (FLAC / Ogg / Opus / WAV) and reads older songs once more; Settings stays lit on its sub pages', () => {
  assert.match(J, /static String labelOf\(Map<String, String> tag\) \{ for \(String k : new String\[\] \{ "LABEL", "ORGANIZATION", "PUBLISHER" \}\)/);
  assert.equal((J.match(/t\.put\("genre", tag\.containsKey\("GENRE"\) \? tag\.get\("GENRE"\) : ""\); t\.put\("label", labelOf\(tag\)\);/g) || []).length, 2, 'both readers keep the label');
  assert.match(J, /prev\.optLong\("lv"\) >= 2 && prev\.optLong\("m"\) == d\.m/); assert.match(J, /e\.put\("lv", 2\);/);   // v381: 2 = the search text holds both lyrics
  const D = fs.readFileSync(new URL('../src/data.js', import.meta.url), 'utf8'); assert.match(D, /gRaw: genresOf\(r\.genre, r\.label\)/);
  assert.match(M, /const inSettings = \(\) => pageKey\(\) === 'settings';/); assert.match(M, /if \(setTabTemp && k !== 'settings'\) \{ setTabTemp = false; ch = true; \}/);
});
