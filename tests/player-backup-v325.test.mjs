// v325 (owner): Settings > Now Playing > Player screen (buttons, order, show / hide) + everything that can be backed up really is (settings extras, Favorites-only backup, pictures & videos .zip).
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { NP_BTNS, NP_FLAGS, cleanNpUi, npButtons, npMove, npToggle, SPEEDS } from '../src/extras.js';
import { buildExport, parseImport, exportExtra, mergeExtra, groupLabel, NOT_INCLUDED } from '../src/settingsio.js';
import { dbOfKey, flagsOfKeys, canvasMerge, mergeMarkers, mediaManifest, mediaFileName, mediaSummary, MEDIA_KIND } from '../src/mediabackup.js';
const M = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), N = fs.readFileSync(new URL('../src/native.js', import.meta.url), 'utf8'), J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8');

test('player screen: defaults, cleaning, order, toggles', () => {
  const d = cleanNpUi(null);
  assert.deepEqual(d.order, Object.keys(NP_BTNS)); assert.deepEqual(d.off, ['speed', 'eq']);
  for (const k of Object.keys(NP_FLAGS)) assert.equal(d[k], true);
  assert.deepEqual(npButtons(null), ['lyrics', 'spk', 'canvas', 'sleep', 'ab', 'queue']);
  assert.deepEqual(npButtons(null, false), ['lyrics', 'canvas', 'sleep', 'ab', 'queue'], 'Casting off hides the speaker button');
  const odd = cleanNpUi({ order: ['queue', 'bogus', 'queue', 'lyrics'], off: ['lyrics', 'nope'], shuf: false, fav: 0 });
  assert.deepEqual(odd.order.slice(0, 2), ['queue', 'lyrics']); assert.equal(odd.order.length, Object.keys(NP_BTNS).length);
  assert.deepEqual(odd.off, ['lyrics']); assert.equal(odd.shuf, false); assert.equal(odd.fav, true, 'only false turns a flag off');
  let u = npMove(null, 'queue', -1); assert.deepEqual(u.order.slice(4, 6), ['queue', 'ab']);
  assert.deepEqual(npMove(null, 'lyrics', -1).order, d.order, 'first cannot move up');
  u = npToggle(null, 'speed'); assert.ok(npButtons(u).includes('speed'));
  u = npToggle(u, 'lyrics'); assert.ok(!npButtons(u).includes('lyrics'));
  u = npToggle(u, 'rep'); assert.equal(u.rep, false);
  assert.ok(SPEEDS.includes(1) && SPEEDS[0] === 0.5 && SPEEDS.at(-1) === 2);
});
test('player screen is wired: settings page, Now Playing render, export label', () => {
  assert.match(M, /data-sub="npui"/); assert.match(M, /npui: \(\) =>/); assert.match(M, /case 'npui-tg'/); assert.match(M, /case 'npui-mv'/); assert.match(M, /case 'npui-reset'/);
  assert.match(M, /npButtons\(ui, set\.castOn !== false\)\.map\(k => npBtnHtml\(k, t\)\)/);
  assert.match(M, /ui\.fav \?/); assert.match(M, /ui\.more \?/); assert.match(M, /ui\.badge \?/); assert.match(M, /ui\.shuf \?/);
  assert.match(M, /set\.npUi = cleanNpUi\(set\.npUi\)/); assert.match(M, /castOn: true, npUi: null/);
  assert.match(M, /case 'np-speed'/); assert.match(M, /case 'spd-set'/);
  assert.match(groupLabel('npUi'), /Player screen/);
});
test('settings backup carries every small item: lyrics versions, album-linked artist photos; merged on import', () => {
  const ap = JSON.stringify({ Adele: 'album:a1', Bjork: 'gif:1' }), lh = JSON.stringify({ s1: [{ at: 1, text: 'x', label: 'y' }] });
  const o = buildExport({ a: 1 }, { 'lf.apics': ap, 'lf.lyhist': lh });
  assert.deepEqual(JSON.parse(o.extras['lf.apics']), { Adele: 'album:a1' }, 'photo / GIF markers stay out (files travel in the pictures backup)');
  assert.equal(o.extras['lf.lyhist'], lh);
  assert.equal(buildExport({ a: 1 }, { 'lf.apics': JSON.stringify({ B: 'gif:1' }) }).extras['lf.apics'], undefined);
  const back = parseImport(JSON.stringify(o)); assert.ok(back.extras['lf.apics'] && back.extras['lf.lyhist']);
  assert.equal(parseImport(JSON.stringify({ ...o, extras: { 'lf.apics': JSON.stringify({ X: 'data:image/png' }) } })).extras['lf.apics'], undefined, 'only album links are accepted');
  const merged = JSON.parse(mergeExtra('lf.apics', JSON.stringify({ Adele: 'album:a2', Cher: 'album:c' }), JSON.stringify({ Adele: 'gif:1', Dido: 'album:d' })));
  assert.deepEqual(merged, { Adele: 'gif:1', Dido: 'album:d', Cher: 'album:c' }, 'a photo already on the phone wins');
  assert.equal(mergeExtra('lf.queues', '[1]', '[2]'), '[1]');
  assert.equal(exportExtra('lf.queues', '[]'), '[]');
  assert.ok(NOT_INCLUDED.some(x => /Export pictures/.test(x)));
  assert.match(M, /SIO\.mergeExtra\(k, v, localStorage\.getItem\(k\)\)/);
  assert.doesNotMatch(M, /'Canvas switch'/, 'the extras row names everything');
});
test('Favorites-only playlist backup is allowed', () => {
  assert.match(M, /if \(!src\.length && \(pid \|\| ids \|\| fmt !== 'json' \|\| !favs\.length\)\)/);
  assert.match(M, /case 'xp-pick': if \(!playlists\.length\) \{ closeSheet\(\); exportPl\(d\.f\); break; \}/);
});
test('pictures & videos backup helpers', () => {
  assert.deepEqual(dbOfKey('lf-songpics:abc:1'), { db: 'lf-songpics', k: 'abc:1' });
  assert.deepEqual(dbOfKey('lf-profile:media'), { db: 'lf-profile', k: 'media' });
  assert.equal(dbOfKey('nokey'), null); assert.equal(dbOfKey('lf-x:'), null); assert.equal(dbOfKey('../x:y'), null);
  assert.deepEqual(flagsOfKeys(['lf-profile:media', 'lf-songpics:1']), { haspf: true, hasbg: false });
  const m = canvasMerge({ s0: '/old/c0.mp4', s1: '/keep.mp4' }, JSON.stringify({ s1: '/data/other/files/canvas/cA.mp4', s2: '/x/cB.webm', s3: '/x/missing.mp4', __proto__: 'x' }), ['cA.mp4', 'cB.webm'], '/data/me/files/canvas/');
  assert.deepEqual(m, { s0: '/old/c0.mp4', s1: '/data/me/files/canvas/cA.mp4', s2: '/data/me/files/canvas/cB.webm' });
  assert.deepEqual(canvasMerge({ a: 1 }, 'not json', [], '/d'), { a: 1 });
  assert.deepEqual(mergeMarkers({ a: 1 }, { a: 'x', b: 1, c: {} }), { a: 1, b: 1 });
  const man = JSON.parse(mediaManifest({ 'lf.albpics': { x: 1 } }, '0.210.0', new Date('2026-11-30T00:00:00Z')));
  assert.equal(man.kind, MEDIA_KIND); assert.equal(man.appVersion, '0.210.0'); assert.ok(man.markers['lf.albpics']);
  assert.match(mediaFileName(new Date(2026, 10, 30)), /^liquid-dark-pictures-20261130\.zip$/);
  assert.match(mediaSummary({ pics: 2, canvas: 1, skipped: 0 }), /2 pictures.*1 Canvas video$/);
});
test('pictures backup is wired end to end', () => {
  assert.match(M, /data-act="mdexport"/); assert.match(M, /data-act="mdimport"/); assert.match(M, /case 'mdexport': exportMedia\(\)/);
  assert.match(M, /mirrorUntomb\(k\); const d = MB\.dbOfKey\(k\); if \(d\) await idbDrop/);
  assert.match(M, /r\.transaction\.abort\(\)/, 'a missing database is never created by the import');
  assert.match(M, /Native\.saveCanvas\(MB\.canvasMerge\(/);
  assert.match(N, /exportMedia: \(name, manifest\) =>/); assert.match(N, /importMedia: \(\) =>/); assert.match(N, /onMediaProgress/);
  assert.match(J, /public void exportMedia\(PluginCall call\)/); assert.match(J, /public void importMedia\(PluginCall call\)/); assert.match(J, /MediaBackup\.read\(/); assert.match(J, /MediaBackup\.write\(/);
});
test('lyrics editor (owner: like the reference app): Simple / Synced, raw lines kept', async () => {
  const { splitLrc, joinLrc, shiftWords, plainOf, stampOf } = await import('../src/extras.js');
  const { parseLrc } = await import('../src/lrc.js');
  const src = '[ar:X]\n[00:18.74]v1: <00:18.744>P1 <00:19.387>cleaner\n[00:16.34][00:40.00]I\'m tryna\n\nplain';
  const s = splitLrc(src);
  assert.deepEqual(s.head, ['[ar:X]']);
  assert.deepEqual(s.rows.map(r => r.t), [16.34, 18.74, 40, null], 'several stamps = several rows, in time order');
  assert.equal(s.rows[1].raw, 'v1: <00:18.744>P1 <00:19.387>cleaner', 'word timings and voice tag kept');
  assert.equal(joinLrc(s.head, s.rows), '[ar:X]\n[00:16.34]I\'m tryna\n[00:18.74]v1: <00:18.744>P1 <00:19.387>cleaner\n[00:40.00]I\'m tryna\n[00:40.00]plain');
  assert.equal(joinLrc([], splitLrc('a\nb').rows), 'a\nb', 'untimed stays plain');
  assert.equal(shiftWords('v1: <00:18.744>P1 <00:19.38>x', 1.5), 'v1: <00:20.244>P1 <00:20.88>x');
  assert.equal(shiftWords('<00:00.50>a', -2), '<00:00.000>a'.replace('.000', '.00'), 'never below zero');
  assert.equal(plainOf('v1: <00:18.744>P1 <00:19.387>cleaner'), 'P1 cleaner');
  assert.equal(stampOf(65.5), '01:05.50');
  assert.equal(parseLrc('[00:18.74]v1: <00:18.744>P1 <00:19.387>cleaner').lines[0].text, 'P1 cleaner', 'the lyrics screen hides voice tags');
  const C = fs.readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
  assert.match(M, /data-act="lyt-mode" data-m="simple">Simple<\/button>/); assert.match(M, /data-act="lyt-mode" data-m="synced">Synced<\/button>/);
  assert.match(M, /class="lyedstamp" data-act="lyt-set"/); assert.match(M, /class="lyedgo" data-act="lyt-go"/); assert.match(M, /id="lyedseek" data-lyseek/); assert.match(M, /class="lyedclock" data-act="lyt-tap"/);
  assert.match(M, /case 'lyt-close': if \(lyt && lyt\.dirty\)/, 'leaving with changes asks first');
  assert.match(M, /let text = lytText\(\)\.trim\(\)/, 'save writes the text exactly as edited');
  assert.match(C, /#app\.lyedit \.tabbar,#app\.lyedit \.mini\{opacity:0/);
});
test('Settings lights its own gear icon in the glass bar', () => {
  assert.match(M, /case 'settings': if \(!TABS\.some\(t => t\[0\] === 'settings'\)\) \{ setTabTemp = true; TABS = visibleTabs\(\{ \.\.\.set\.tabs, settings: true \}, set\.tabOrder\); buildBar\(\); \} openSettingsPage\(\);/);
  assert.match(M, /function setTabSync\(\)/); assert.match(M, /try \{ setTabSync\(\); \} catch \{\}/);
});
test('player screen: live preview + drag and drop (arrows only for TalkBack)', () => {
  assert.match(M, /<div class="npuiprev" aria-hidden="true">/); assert.match(M, /data-dkind="np" data-drow="\$\{i\}"/);
  assert.match(M, /if \(kind === 'np'\) \{ if \(ok\) \{ const u = cleanNpUi\(set\.npUi\); set\.npUi = \{ \.\.\.u, order: moveIn\(u\.order, from, to\) \}/);
  assert.match(M, /class="gbtn sm sr" data-act="npui-mv"/, 'the up / down buttons are screen-reader only');
});
test('lyrics editor: an exact time can be typed for a line (owner)', async () => {
  const { parseClock } = await import('../src/extras.js');
  assert.equal(parseClock('1:8.0'), 68); assert.equal(parseClock('1:03.27'), 63.27); assert.equal(parseClock('01:03.270'), 63.27); assert.equal(parseClock('0:09.21'), 9.21); assert.equal(parseClock('12:00.00'), 720);
  for (const bad of ['1.03.27', '63.27', '1:03', '1:75.0', '1.8:0', 'abc', '', '[02:05.50]', '1:8.', ':8.0']) assert.equal(parseClock(bad), null, 'refused: ' + bad);   // v329 (owner): only m:s.f
  assert.match(M, /<input id="lytshtime" inputmode="text"/); assert.match(M, /function lytEditApply\(\)/); assert.match(M, /const v = tv === '' \? null : parseClock\(tv\)/);
});
test('v326 (owner video): edit from the lyrics screen, line sheet, save INTO the song, hand-typed stamps', async () => {
  const { splitLrc } = await import('../src/extras.js'); const { parseLrc } = await import('../src/lrc.js');
  assert.equal(parseLrc('[00:010.2]hey').lines[0].t, 10.2); assert.equal(splitLrc('[00:010.2]hey').rows[0].t, 10.2);
  assert.equal(splitLrc('[00:75]x').rows[0].t, null, 'seconds past 59 are not a time');
  assert.match(M, /item\('tm-lytime', 'Edit lyrics…'\)/); assert.match(M, /case 'tm-lytime': [^\n]*lyTimeOpen\(menuTrack\(\), fromLyr\)/);   // v341: from the ⋮ menu
  assert.match(M, /class="lyedtxt" data-act="lyt-edit"/); for (const a of ['lyt-sh-nudge', 'lyt-sh-now', 'lyt-sh-ok', 'lyt-sh-del', 'lyt-sh-add', 'lyt-addend']) assert.match(M, new RegExp(`case '${a}'`));
  assert.match(M, /'Overwrite the embedded lyrics'/); assert.match(M, /row\('lyt-save-embed', 'Write the lyrics inside the music file'/);   // v337 / v339 wording assert.match(M, /Native\.writeTags\(\{ uri: t\.uri, lyrics: text, id: t\.id \}\)/);
  const J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8'), W = fs.readFileSync(new URL('../native-android/TagWriter.java', import.meta.url), 'utf8');
  assert.match(J, /"track", "composer", "lyricist", "disc", "comment", "label", "lyrics" \}\) if \(call\.getData\(\)\.has\(k\)\)/); assert.match(J, /the new lyrics did not read back/);
  assert.match(W, /static byte\[\] usltFrame\(String v, int major\)/); assert.match(W, /comments\.add\("LYRICS=" \+/);
});
test('v327: editor opens on top (Now Playing / lyrics step away), Simple tools, back to the lyrics screen', () => {
  assert.match(M, /closeSheet\(\); closeLyrics\(\); closeNP\(\);   \/\/ v327/);
  for (const a of ['lyt-find', 'lyt-selall', 'lyt-copy', 'lyt-paste']) assert.match(M, new RegExp(`case '${a}'`));
  assert.match(M, /function lytExit\(\)/); assert.match(M, /lyTimeOpen\(menuTrack\(\), fromLyr\)/);   // v341: from the lyrics screen's ⋮ menu
  assert.match(M, /like <em class="lyedfmt">1:8\.0<\/em>/); assert.match(M, /case 'lyt-key'/); assert.match(M, /<input id="lytshtime" inputmode="text"/);
});
test('v330: crossfade listens to the songs (AudioEdges + EdgeScanner), no loading at the blend', () => {
  const S = fs.readFileSync(new URL('../native-android/PlaybackService.java', import.meta.url), 'utf8'), E = fs.readFileSync(new URL('../native-android/EdgeScanner.java', import.meta.url), 'utf8');
  assert.match(M, /It listens to both songs first/);
  assert.match(S, /private void xfStudySoon\(\) \{ main\.removeCallbacks\(xfStudyTick\); if \(xfMs > 0\) main\.postDelayed\(xfStudyTick, 2500\); \}/, 'studied 2.5 s after a song starts, never at its loading');
  assert.match(S, /if \(left <= 6000 && left > 250 && xfWarm == null\) xfMakeWarm\(p, at\);/, 'the helper is buffered before the blend');
  assert.match(S, /p\.seekTo\(ni, Math\.max\(0, xfPlan\.nextStart\)\)/); assert.match(S, /AudioEdges\.gains\(xfRun, k\); xfOutVol = v\[0\]; xfIn = v\[1\]; applyVolume\(\);/);
  assert.match(E, /THREAD_PRIORITY_BACKGROUND/); assert.match(E, /MAX_WALL_MS = 6000/);
  for (const l of S.split('\n').filter(l => /\/\/ .*;\s*\w+\s*=.*;/.test(l) && /xf/.test(l))) assert.doesNotMatch(l.slice(l.indexOf('//')), /xfIn = |applyVolume\(\);\s*$/, 'no code hidden behind a // comment: ' + l.trim().slice(0, 80));
});
test('v331: every combination of the sound switches: a switch that is off sends its neutral value (normal playback)', async () => {
  const { fxFor } = await import('../src/extras.js');
  for (let m = 0; m < 16; m++) {
    const s = { xfOn: !!(m & 1), xfSec: 9, rgMode: (m & 2) ? 'album' : 'off', rgPre: -4, spdOn: !!(m & 4), speed: 0.7, pitch: 1.3, skipSil: !!(m & 8) }, f = fxFor(s);
    assert.equal(f.crossfadeMs, m & 1 ? 9000 : 0, 'crossfade ' + m); assert.equal(f.rgMode, m & 2 ? 'album' : 'off', 'levelling ' + m);
    assert.equal(f.speed, m & 4 ? 0.7 : 1, 'speed ' + m); assert.equal(f.pitch, m & 4 ? 1.3 : 1, 'pitch ' + m); assert.equal(f.skipSilence, !!(m & 8), 'skip ' + m);
  }
  const all = fxFor({}); assert.deepEqual([all.crossfadeMs, all.rgMode, all.speed, all.pitch, all.skipSilence], [0, 'off', 1, 1, false], 'nothing set = normal playback');
  const S = fs.readFileSync(new URL('../native-android/PlaybackService.java', import.meta.url), 'utf8');
  assert.match(S, /if \(xfMs == 0\) xfKill\(\); else xfStudySoon\(\);/, 'crossfade off: a running blend stops, nothing is studied');
  assert.match(S, /rgFactor = "off"\.equals\(rgMode\) \? 1f :/, 'levelling off: full volume');
});
test('v332: press and hold anything for its picture, album song numbers, song count, untagged albums told apart', async () => {
  assert.match(M, /const HOLD_SEL = '\[data-act="artist"\]\[data-id\],\[data-act="genre"\]\[data-id\],\[data-act="album"\]\[data-id\],\[data-act="playlist"\]\[data-id\],\[data-act="play"\]\[data-list\]'/);
  assert.match(M, /if \(set\.holdPics === false \|\| \(e\.button \|\| 0\) > 0 \|\| e\.isPrimary === false\) return;/, 'the switch turns it off');
  assert.match(M, /apicHoldEl && apicHoldEl\.contains\(e\.target\)/, 'only the released card\'s click is swallowed (a quick tap in the new sheet works)');
  assert.match(M, /holdPics: true, albNum: 'tag', albCount: true,/); assert.match(M, /case 'albnum':/);
  assert.match(M, /num: mode === 'tag' && t\.no > 0 \? t\.no : null/); assert.match(M, /<span class="idx">\$\{num \?\? i \+ 1\}<\/span>/);
  const IO = fs.readFileSync(new URL('../src/settingsio.js', import.meta.url), 'utf8'); for (const k of ['holdPics', 'albNum', 'albCount']) assert.ok(IO.includes(k + ": '"), k);
  const D = await import('../src/data.js');
  D.setLibrary([{ uri: 'content://x/tree/p%3AM/document/p%3AM%2FRecordings%2Fa.mp3', title: 'A', album: 'Unknown Album', artist: 'Unknown Artist', dur: 1 },
    { uri: 'content://x/tree/p%3AM/document/p%3AM%2FWhatsApp%2Fb.mp3', title: 'B', album: 'Unknown Album', artist: 'Unknown Artist', dur: 1 }]);
  assert.deepEqual(D.albums.map(a => a.title).sort(), ['Unknown Album · Recordings', 'Unknown Album · WhatsApp']);
});
test('v334: Rescan library / Rescan art: All = Original + Yours, each picture once, nothing else flies in', () => {
  const S = fs.readFileSync(new URL('../src/scanview.js', import.meta.url), 'utf8');
  const lc = M.slice(M.indexOf('function libCovers('), M.indexOf('async function runScan('));
  assert.match(lc, /const out = \[\], own = show !== 'original', org = show !== 'custom';/);
  assert.match(lc, /if \(own\) \{ const c = spUrls\.get\(t\.id\) \|\| \(soHas\(t\) \? '' : alpUrls\.get\(t\.albumId\)\); if \(c\) out\.push\(c\); \}/);
  assert.match(lc, /if \(org && t && t\.cover\) out\.push\(Native\.fileUrl\(t\.cover\)\);/);
  const ri = M.slice(M.indexOf('function refreshItems('), M.indexOf('const coverOfAny'));
  assert.match(ri, /if \(org\) add\(orig\(t\), 'Song covers'\);/); assert.match(ri, /if \(own\) \{\s*const am = apicMap\(\)/); assert.match(ri, /v\.startsWith\('album:'\)/);
  assert.match(S, /if \(feedI >= feedList\.length\) \{ clearInterval\(feedT\); feedT = 0; break; \} chip\(feedList\[feedI\+\+\], true\);/, 'each cover exactly once');
  assert.match(S, /if \(p\.cover && !listMode\) chip\(p\.cover, true\);/, 'a chosen list is all that flies in (v348: without a list, every song\'s cover flies, shared ones too)');
});
test('v335: overwrite the .lrc file you are editing (button, list first, remembered ✓)', () => {
  assert.match(M, /src\.kind === 'lrc' \? 'Overwrite the existing LRC file' : 'Overwrite the embedded lyrics'/);   // v343: in the Save list (the banner no longer saves on its own) assert.match(M, /case 'lyt-overwrite':[^\n]*lyTimeCommit\(s\.kind === 'lrc' \? true : 'embed'\)/);   // v339: one button, both kinds
  assert.match(M, /function lytQuickSave\(\)/);
  assert.match(M, /if \(q === 'file' && src\) \{ lytQuickNote = true; return lyTimeCommit\(src\.kind === 'lrc' \? true : 'embed'\); \}/); assert.match(M, /lyQuick: 'ask'/); assert.match(M, /case 'lyquick':/);
  assert.ok(fs.readFileSync(new URL('../src/settingsio.js', import.meta.url), 'utf8').includes("lyQuick: '"));
});
test('v336: no red lines around a typing box when it is tapped', () => {
  const C = fs.readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8'), tail = C.slice(C.lastIndexOf('/* v336'), C.indexOf('/* ===== v222 (third pass)'));
  assert.match(tail, /\.searchpill:focus-within\{outline:none!important;box-shadow:var\(--spec\)!important\}/);
  assert.match(tail, /\.searchpill input:focus,\.searchpill input:focus-visible\{outline:none!important;box-shadow:none!important\}/);
});

test('v337 (owner: Starboy): "Overwrite the existing LRC file" is its own first option and changes THAT file on the phone, no copy kept in the app', () => {
  const N = fs.readFileSync(new URL('../src/native.js', import.meta.url), 'utf8'), J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8');
  assert.match(J, /o\.put\("from", from\); if \("lrc"\.equals\(from\)\) o\.put\("lrc", lrc\);/, 'the phone says where the lyrics came from');
  assert.match(N, /from: 'twin'/); assert.match(N, /from: t\.lrc \? 'lrc'/);
  assert.match(M, /lrcUri = fr\.from === 'lrc' \? \(fr\.lrc \|\| t\.lrc \|\| ''\)/); assert.match(M, /lrcUri, lyFrom: fr\.from/);
  const save = M.slice(M.indexOf('function lyTimeSave()'), M.indexOf('function lytQuickSave()'));
  assert.ok(save.indexOf("'Overwrite the existing LRC file'") < save.indexOf("'Save in app only'"), 'the Overwrite option comes first');
  assert.match(M, /const lytSource = t => lyt && lyt\.lrcUri \? \{ kind: 'lrc'[^\n]*lyt\.lyFrom === 'embedded' && canEmbed\(t\) \? \{ kind: 'embed'/, 'the embedded option only for lyrics that ARE inside the music file; an .lrc wins');
  assert.match(save, /if \(src\) rows\.push\([^\n]*\);\n  else \{/, 'a song with lyrics of its own gets ONLY its Overwrite option (+ Save in app only)');
  const commit = M.slice(M.indexOf('function lyTimeCommit('), M.indexOf('function lyTimeRemove()'));
  assert.match(commit, /Native\.writeLrc\(\{ uri: t\.uri, lrc: lu, text \}\)/); assert.match(commit, /lu = embed \? '' : \(lyt\.lrcUri \|\| t\.lrc \|\| ''\)/);
  assert.match(commit, /const n = \{ \.\.\.myLy \}; delete n\[t\.id\]; myLy = n; lsSet\('lf\.mylyrics', n\);/, 'after the file is written, no app copy');
  assert.ok(commit.indexOf('delete n[t.id]') > commit.indexOf('write().then('), 'the app copy is dropped only after a successful write');
  const W = J.slice(J.indexOf('public void writeLrc('), J.indexOf('public void outputPicker('));
  assert.match(W, /if \(!lrc\.isEmpty\(\)\) target = Uri\.parse\(lrc\);/, 'the existing .lrc is the target'); assert.match(W, /cr\.openOutputStream\(target, "wt"\)/, 'that file is emptied and rewritten in place');
});

test('v338 (owner): overwriting keeps the .lrc file name: same file, rewritten in place, never renamed, moved or copied', () => {
  const J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8'), W = J.slice(J.indexOf('public void writeLrc('), J.indexOf('public void outputPicker('));
  assert.doesNotMatch(W, /renameDocument|moveDocument|renameTo|deleteDocument|\.delete\(\)/, 'writeLrc never renames, moves or deletes');
  assert.match(W, /if \(lrc\.startsWith\("\/"\)\) \{ try \(FileOutputStream o = new FileOutputStream\(new File\(lrc\)\)\)/, 'a file path: the same file is written');
  const ex = W.slice(W.indexOf('if (!lrc.isEmpty()) target = Uri.parse(lrc);'), W.indexOf('else {'));
  assert.doesNotMatch(ex, /createDocument/, 'an existing .lrc is never re-created under a new name');
  const commit = M.slice(M.indexOf('function lyTimeCommit('), M.indexOf('function lyTimeRemove()'));
  assert.match(commit, /if \(!embed && r && r\.lrc && !lu\) \{ t\.lrc = r\.lrc; lyt\.lrcUri = r\.lrc; \}/, 'the song keeps pointing at its own .lrc; only a brand-new file is remembered');
});

test('v339 (owner): .lrc and embedded lyrics are edited the same way, for every format (FLAC, MP3, M4A AAC / ALAC, raw AAC, Opus, Ogg)', () => {
  assert.match(M, /const canEmbed = t => !!t && \/\\\.\(flac\|mp3\|m4a\|mp4\|m4b\|aac\|opus\|ogg\|oga\|wav\)\$\/i/, 'every format TagWriter writes (v357: WAV too)');
  const b = M.slice(M.indexOf('const lytBanner = t =>'), M.indexOf('let lytRemember'));
  assert.match(b, /Editing <b>\$\{escH\(s\.name\)\}<\/b> on your phone/); assert.match(b, /Editing the lyrics inside <b>\$\{escH\(s\.name\)\}<\/b> on your phone/, 'the same banner for both');
  assert.match(M, /set\.lyQuick = set\.lyQuick === 'lrc' \|\| set\.lyQuick === 'embed' \? 'file'/, 'the old remembered choices become the one "Overwrite" choice');
  assert.match(M, /\[\['ask', 'Ask every time'\], \['file', 'Always overwrite'\], \['app', 'Always in the app'\]\]/);   // v343 wording
  assert.match(M, /canWrite = canEmbed\(t\), file = songFile\(t\);   \/\/ v339/, 'tag editing writes into the same formats');
  const J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8'), W = fs.readFileSync(new URL('../native-android/TagWriter.java', import.meta.url), 'utf8');
  assert.match(J, /String kind = TagWriter\.sniff\(readHead\(u, 12\), name\);/, 'the kind comes from the file content');
  assert.match(J, /inPlace = !moved && writeChangedBytes\(u, tmp\);/, 'audio not moved: only the changed bytes are written');
  assert.match(J, /if \(moved\) held = holdIfPlaying\(songId\);/); assert.match(J, /if \(held != null\) resumeHeld\(held\);/, 'a playing song whose audio moved is reloaded at its position');
  assert.match(J, /l\.endsWith\("\.opus"\) \|\| l\.endsWith\("\.ogg"\) \|\| l\.endsWith\("\.oga"\) \|\| l\.endsWith\("\.wav"\)/, 'Opus / Ogg / WAV are scanned');
  assert.match(J, /if \(!canDecode\(mime\)\)/, 'ALAC etc. are kept when the phone can decode them');
  assert.match(J, /r = readOggLyrics\(uri\);/); assert.match(J, /TagWriter\.isLyricTxxx\(desc\)/, 'ffmpeg-style TXXX "USLT" lyrics are read');
  for (const k of ['private static boolean mp4(', 'private static boolean ogg(', 'static String sniff(', 'private static int shiftOffsets(']) assert.ok(W.includes(k), k);
});

test('v340 (owner): explanations in sheets are never cut off with "…" (they wrap); song names in song rows stay one line', () => {
  const C = fs.readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8'), head = C.slice(0, C.indexOf('/* ===== v222 (third pass)'));
  assert.match(head, /#sheet \.row \.meta span,#sheet \.row \.meta small\{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere\}/);
  assert.match(head, /#sheet \.row:not\(\.song\) \.meta b\{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere\}/);
  assert.ok(fs.existsSync(new URL('./text-cut-check.py', import.meta.url)), 'the browser check that opens the sheets and looks for "…"');
  for (const f of ['lyrics-formats-lrc.png', 'lyrics-formats-embedded.png']) assert.ok(fs.existsSync(new URL('../docs/screenshots/' + f, import.meta.url)), f);
});

test('v341 (owner): no ✎ button on the lyrics screen (Apple style header or the plain one); Edit lyrics lives in the ⋮ song menu', () => {
  const h = M.slice(M.indexOf('function lyTopHtml(t)'), M.indexOf('\n}\n', M.indexOf('function lyTopHtml(t)')));
  assert.doesNotMatch(h, /lyr-edit|I\.pencil/, 'no pencil in either header');
  assert.equal((h.match(/data-act="lyh-more"/g) || []).length, 2, 'both headers have ⋮');
  assert.doesNotMatch(M, /case 'lyr-edit'/);
  assert.match(M, /case 'lyh-more': \{ const c = Native\.current\(\); if \(c\) trackMenuSheet\(c\);/);
  assert.match(M, /\$\{set\.lyTimer !== false \? item\('tm-lytime', 'Edit lyrics…'\) : ''\}/);
});

test('v342 (owner): the editor play bar sits at the real bottom; while typing nothing covers the text box (play bar, glass bar, mini player step away)', () => {
  const C = fs.readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8'), head = C.slice(0, C.indexOf('/* ===== v222 (third pass)'));
  assert.match(head, /#app\.lyedit \.screen\{padding-bottom:calc\(env\(safe-area-inset-bottom,0px\) \+ 14px\)!important\}/, 'no glass-bar room in the editor, so the sticky bar is at the bottom');
  assert.match(head, /html\.typing \.lyedplay\{display:none!important\}/);
  assert.match(head, /html\.typing \.tabbar,html\.typing \.mini,html\.typing \.gearfab\{opacity:0!important;visibility:hidden!important;pointer-events:none!important/);
  assert.match(head, /#sheet \.sheetbox\{max-height:calc\(100dvh[^}]*overflow-y:auto/, 'a tall sheet scrolls above the keyboard');
  assert.match(M, /document\.addEventListener\('focusin', e => \{ if \(!\(e\.target && e\.target\.matches && e\.target\.matches\(TYPE_SEL\)\)\) return; document\.documentElement\.classList\.add\('typing'\);/);
  assert.match(M, /document\.addEventListener\('focusout', \(\) => setTimeout\(\(\) => document\.documentElement\.classList\.toggle\('typing', typingNow\(\)\), 0\)\);/);
  assert.ok(!/type=range/.test(M.slice(M.indexOf("const TYPE_SEL"), M.indexOf("const typingNow"))), 'a slider is not typing');
  assert.ok(fs.existsSync(new URL('./typing-overlay-check.py', import.meta.url)));
});

test('v343 (owner): every lyrics change is ASKED how to save, unless a way is chosen in Settings (Ask every time / Always overwrite / Always in the app)', () => {
  assert.match(M, /lyQuick: 'ask'/, 'Ask every time is the normal setting');
  const b = M.slice(M.indexOf('const lytBanner = t =>'), M.indexOf('let lytRemember'));
  assert.doesNotMatch(b, /data-act="lyt-overwrite"/, 'the banner has no button that saves on its own');
  assert.match(b, /'✓ asks how to save'/); assert.match(b, /data-act="lyt-save-ask">Save options…<\/button>/);
  const q = M.slice(M.indexOf('function lytQuickSave()'), M.indexOf('const lytPick'));
  assert.match(q, /lyTimeSave\(\);   \/\/ "ask"/, '✓ shows the list unless a way was chosen');
  assert.match(M, /const note = s => quick \? s \+ ' \(without asking: Settings > Lyrics\)' : s;/, 'a save done without asking says so');
  assert.match(M, /<b>Saving edited lyrics<\/b>/);
});

test('v344 (owner): tags written into the file reach other apps (media rescan); Edit tags undo (file too); undo everywhere', () => {
  const J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8'), P = fs.readFileSync(new URL('../native-android/MediaPaths.java', import.meta.url), 'utf8');
  assert.match(J, /String scanned = mediaRescan\(u\);/, 'after writing tags into a song');
  assert.match(J, /String scanned = mediaRescan\(target\);/, 'after writing an .lrc');
  assert.match(J, /android\.media\.MediaScannerConnection\.scanFile\(getContext\(\), new String\[\] \{ path \}/);
  assert.match(P, /"primary"\.equalsIgnoreCase\(vol\) \? primaryRoot : "\/storage\/" \+ vol/);
  const W = fs.readFileSync(new URL('../native-android/TagWriter.java', import.meta.url), 'utf8');
  assert.match(W, /if \(key\.equals\("DATE"\)\) comments\.add\("YEAR=" \+ v\.trim\(\)\)/, 'v345: YEAR is now always written next to DATE');
  // Edit tags
  assert.match(M, /<button data-act="tag-save">Save in app only<\/button>/); assert.match(M, /<button class="primary" data-act="tag-write">Overwrite the file<\/button>/);
  assert.match(M, /for \(const k of changed\) vals\[k\] = c\[k\] == null \? '' : String\(c\[k\]\);/, 'v345: the changed tags are sent (the year too when changed)');
  assert.match(M, /function tagUndoLast\(uri\)/); assert.match(M, /tagWriteFile\(t, vals, '', ok =>/, 'Undo writes the old tags back into the file');
  assert.match(M, /setLibrary\(r\.tracks\); tagPrune\(\);/, 'an app edit the file now says too is dropped after the app reads the files again');
  // undo everywhere
  assert.match(M, /const toastUndo = \(msg, fn, ms = 8000\)/); assert.match(M, /case 'toast-undo':/);
  assert.match(M, /function lytUndoStep\(dir\)/); assert.match(M, /data-act="lyt-undo"/); assert.match(M, /data-act="lyt-redo"/);
  assert.match(M, /function lytUndoSave\(t, u\)/);
  assert.match(M, /toastUndo\('Removed from Up Next'/); assert.match(M, /toastUndo\('Up Next cleared'/); assert.match(M, /toastUndo\(`“\$\{unescHtml\(p\.name\)\}” deleted`/); assert.match(M, /toastUndo\('Removed from the playlist'/);
  const C = fs.readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8'), head = C.slice(0, C.indexOf('/* ===== v222 (third pass)'));
  assert.match(head, /#sheet \.tagacts\{display:grid;grid-template-columns:1fr 1fr;gap:8px\}/, 'Edit tags buttons: two a row, whole labels');
  assert.match(head, /\.toast\{pointer-events:none\}\.toast\.show\.act\{pointer-events:auto/);
  assert.ok(fs.existsSync(new URL('./undo-check.py', import.meta.url)));
});

test('v345 (owner): Musicolet showed Year 0; edit every tag other apps show (composer, lyricist, disc, comment); only changed tags are written', () => {
  const W = fs.readFileSync(new URL('../native-android/TagWriter.java', import.meta.url), 'utf8'), J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8');
  assert.match(W, /if \(key\.equals\("DATE"\)\) comments\.add\("YEAR=" \+ v\.trim\(\)\)/, 'Vorbis: the year as DATE and YEAR (Android reads YEAR)');
  assert.match(W, /if \(!hasYear && date != null\)/, 'repair: a DATE-only file gets YEAR on any write');
  assert.match(W, /if \(major == 4 && frames\.containsKey\("TDRC"\) && !frames\.containsKey\("TYER"\)\)/, 'ID3v2.4: TYER next to TDRC (Android skips TDRC)');
  for (const k of ['{ "composer", "COMPOSER" }', '{ "lyricist", "LYRICIST" }', '{ "disc", "DISCNUMBER" }', '{ "comment", "COMMENT" }', '{ "composer", "TCOM" }', '{ "lyricist", "TEXT" }', '{ "disc", "TPOS" }', '{ "composer", "\\u00A9wrt" }', '{ "comment", "\\u00A9cmt" }']) assert.ok(W.includes(k), k);
  assert.match(W, /n\.add\(langFrame\("COMM", v\.trim\(\), major\)\)/); assert.match(W, /static Map<String, String> fields\(List<String> lines, String kind\)/);
  assert.match(J, /public void readTags\(final PluginCall call\)/); assert.match(J, /"composer", "lyricist", "disc", "comment", "label", "lyrics" \}\) if \(call\.getData\(\)\.has\(k\)\) tags\.put\(/, 'the write list keeps its code on the line (no comment swallowing it)');
  const X = fs.readFileSync(new URL('../src/extras.js', import.meta.url), 'utf8');
  assert.match(X, /export const TAG_KEYS = \['title', 'artist', 'album', 'albumArtist', 'genre', 'year', 'track', 'composer', 'lyricist', 'disc', 'comment', 'label'\];/);   // v347: + label
  assert.match(M, /function tagFill\(t\)/); assert.match(M, /Native\.readTags\(\{ uri: t\.uri \}\)/, 'Edit tags shows what the file says');
  assert.match(M, /for \(const k of changed\) vals\[k\]/, 'only the changed tags are written, nothing untouched is erased');
  assert.match(M, /if \(!changed\.length && before\.year\) vals\.year = String\(before\.year\);/, 'Overwrite with nothing changed puts the year where every app finds it');
});

test('v346 (owner review): a tag write can never leave a half-written song; the music is checked on the phone; mini ⏮; Song info shows everything', () => {
  const J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8'), W = fs.readFileSync(new URL('../native-android/TagWriter.java', import.meta.url), 'utf8');
  const w = J.slice(J.indexOf('public void writeTags('), J.indexOf('public void readTags('));
  assert.match(W, /static String audioDigest\(InputStream in0, String kind\)/); assert.match(W, /static String sha256\(InputStream in\)/);
  const a = w.indexOf('if (!audioOld.equals(audioNew)) throw'), bk = w.indexOf('File bak = new File(bdir'), wr = w.indexOf('inPlace = !moved && writeChangedBytes(u, tmp);');
  assert.ok(a > 0 && bk > a && wr > bk, 'order: music checked -> safety copy -> only then the song is written');
  assert.match(w, /if \(bdir\.getUsableSpace\(\) < tmp\.length\(\) \+ \(16L << 20\)\) throw/, 'no room for a safety copy = the song is not touched');
  assert.match(w, /o\.getFD\(\)\.sync\(\)/, 'the note is on disk before the song is written');
  assert.match(w, /if \(!newSha\.equals\(now\)\) throw new java\.io\.IOException\("the written song did not read back exactly"\)/, 'the whole file is checked after writing');
  assert.match(w, /String back = putBack\(u, bak, bakSha\);/, 'a failed write puts the original back');
  assert.match(J, /private void recoverTagWrites\(\)/); assert.match(J, /try \{ recoverTagWrites\(\); \} catch \(Throwable ignored\) \{ \}/, 'a cut-off write is finished at the next start');
  assert.match(J, /File d = new File\(getContext\(\)\.getFilesDir\(\), "tag-backups"\)/, 'safety copies are not in the cache (Android may empty it)');
  assert.match(M, /<button class="mb" data-act="prev" aria-label="Previous song">\$\{I\.prev\}<\/button><button class="mb" data-act="pp"/, 'mini player: ⏮ before play / pause');
  assert.match(M, /case 'prev': e\.stopPropagation\(\);/);
  assert.doesNotMatch(M, /data-act="info-extra"|'Extra details'|case 'info-extra'/, 'Song info: no Extra details toggle');
  assert.match(M, /\$\{empty \? 'Not set' : E\(x\.value\)\}/, 'v347: an empty detail shows "Not set" in its place (nothing hidden)');
  assert.ok(fs.existsSync(new URL('./mini-info-check.py', import.meta.url)));
});

test('v346 guard: no "//" note in the middle of a code line in tagWriteFile (it swallowed the success message and the error handler once)', () => {
  const f = M.slice(M.indexOf('function tagWriteFile('), M.indexOf('function tagSave('));
  assert.match(f, /after && after\(true, r\); okMsg && toastUndo\(okMsg, \(\) => tagUndoLast\(t\.uri\)\); \}\)\.catch\(e => \{/);
});

test('v347 guard: native code runs on Android 5.1 (minSdk 22): no Android 7/8-only Java calls', () => {
  for (const f of fs.readdirSync(new URL('../native-android/', import.meta.url)).filter(n => n.endsWith('.java'))) {
    const code = fs.readFileSync(new URL('../native-android/' + f, import.meta.url), 'utf8').split('\n').map(l => l.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '')).join('\n');
    for (const bad of [/String\.join\(/, /\.removeIf\(/, /java\.util\.Base64/, /\.getOrDefault\(/, /\.computeIfAbsent\(/, /\.stream\(\)/, /\bMap\.of\(/, /\bList\.of\(/]) assert.doesNotMatch(code, bad, `${f}: ${bad}`);
    for (const m of code.matchAll(/\bMap<[^;=]*>\s+(\w+)\s*=/g)) assert.doesNotMatch(code, new RegExp('\\b' + m[1] + '\\.putIfAbsent\\('), `${f}: ${m[1]} is typed Map: Map.putIfAbsent is Android 7+`);
  }
});

test('v347 (owner): the cover INSIDE music files (off by default, deep in Settings, asks first, Undo); Song info: every detail shown and editable; Label', () => {
  const W = fs.readFileSync(new URL('../native-android/TagWriter.java', import.meta.url), 'utf8'), J = fs.readFileSync(new URL('../native-android/LiquidNative.java', import.meta.url), 'utf8');
  for (const k of ['static Pic readCover(', 'static byte[] flacPictureBody(', 'static byte[] apicFrame(', '"METADATA_BLOCK_PICTURE=" + b64enc(', 'box("covr"', '{ "label", "TPUB" }', '{ "label", "LABEL" }', 'freeItem("LABEL"']) assert.ok(W.includes(k), k);
  assert.match(J, /boolean ok = cov\.data\.length > 0 \? got != null && java\.util\.Arrays\.equals\(got\.data, cov\.data\)/, 'the new cover must read back before the song is replaced');
  assert.match(J, /r\.put\("oldCover", oldCover\)/, 'the old cover is kept for Undo');
  assert.match(J, /f\.getCanonicalPath\(\)\.startsWith\(coverUndoDir\(\)\.getCanonicalPath\(\) \+ File\.separator\)/, 'Undo only reads covers the app saved');
  assert.match(M, /\['xfOn', 'spdOn', 'skipSil', 'coverWrite'\]\.forEach\(k => \{ set\[k\] = set\[k\] === true; \}\);/, 'off by default');
  assert.match(M, /row\('Covers inside music files'/); assert.match(M, /set\.coverWrite && canEmbed\(t\) \? item\('tm-cover', 'Cover inside the file…'\)/);
  const cf = M.slice(M.indexOf('function covConfirm()'), M.indexOf('async function coverWrite()'));
  assert.match(cf, /Replace the cover\?/); assert.match(M, /case 'cov-ok': coverWrite\(\); break;/, 'written only after "Replace the cover"');
  assert.match(M, /toastUndo\(`Cover replaced in/); assert.match(M, /coverFile: it\.old/);
  assert.match(M, /const tileHtml = x => \{ const ed = infoEditable\(x\)/); assert.match(M, /case 'info-edit':/);
  const S = fs.readFileSync(new URL('../src/songinfo.js', import.meta.url), 'utf8');
  for (const k of ["'title'", "'year'", "'label'", "'comment'", "'composer'", "'lyricist'", "'disc'", "'track'", "'cover'", "'lyrics'"]) assert.ok(S.includes(`false, ${k})`) || S.includes(`, ${k})`), k);
  assert.ok(fs.existsSync(new URL('./cover-info-check.py', import.meta.url)));
});

test('v348 (owner): rescan / rescan art never dropped while another scan runs; every song with a shared cover flies in; covers inside files never touch custom pictures', () => {
  const V = fs.readFileSync(new URL('../src/scanview.js', import.meta.url), 'utf8');
  assert.match(V, /if \(p\.cover && !listMode\) chip\(p\.cover, true\);/, 'library scan: no de-duplication of covers');
  assert.match(M, /const waitScanIdle = async \(ms = 90000\) =>/);
  const L = M.slice(M.indexOf('async function loadLib('), M.indexOf('async function loadLib(') + 600);
  assert.doesNotMatch(L, /toast\('A scan is already running'\); return;/, 'a rescan is not dropped any more');
  assert.match(L, /if \(!\(await waitScanIdle\(\)\)\)/);
  const R = M.slice(M.indexOf('async function refreshArtRun()'), M.indexOf('async function refreshArtRun()') + 700);
  assert.doesNotMatch(R, /if \(artRunning \|\| plBusy \|\| scanning\) return;/, 'Rescan art no longer does nothing silently');
  assert.match(R, /toast\('Pictures and GIFs are already being reloaded'\)/); assert.match(R, /await waitScanIdle\(\)/);
  const C = M.slice(M.indexOf('async function coverWrite()'), M.indexOf('async function coverUndo('));
  assert.doesNotMatch(C, /spUrls\.(set|delete)|alpUrls\.(set|delete)|ppDrop|lf-songpics|lf-albumpics/, 'writing a cover into a file never changes your own pictures / GIFs');
  assert.match(M, /const hasOwnPic = list =>/); assert.match(M, /Your own picture \/ GIF stays/);
});
