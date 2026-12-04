// v324 (owner): crossfade, volume levelling, speed & pitch, skip silence, smart playlists, saved queues, tag editing, lyrics editor (+ versions), Android Auto, casting. Each has its own switch.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { fxFor, parseGain, gainFactor, smartList, favArtists, monthCounts, cleanQueues, saveQueue, cleanTagEdit, cleanTagEdits, applyTagEdits, rowsFrom, buildLrc, linesToTime, nudge, lrcStamp } from '../src/extras.js';
import { parseLrc } from '../src/lrc.js';
const M = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), N = fs.readFileSync(new URL('../src/native.js', import.meta.url), 'utf8');
const J = f => fs.readFileSync(new URL('../native-android/' + f, import.meta.url), 'utf8');
test('audio settings: a switch that is off sends the neutral value', () => {
  assert.deepEqual(fxFor({}), { crossfadeMs: 0, rgMode: 'off', rgPreDb: 0, speed: 1, pitch: 1, skipSilence: false });
  assert.deepEqual(fxFor({ xfOn: true, xfSec: 99, rgMode: 'album', rgPre: 2.3, spdOn: true, speed: 1.27, pitch: 0.1, skipSil: true }), { crossfadeMs: 12000, rgMode: 'album', rgPreDb: 2.5, speed: 1.25, pitch: 0.5, skipSilence: true });
  assert.equal(fxFor({ xfOn: false, xfSec: 8 }).crossfadeMs, 0); assert.equal(fxFor({ spdOn: false, speed: 2 }).speed, 1);
  assert.equal(parseGain('-6.20 dB'), -6.2); assert.equal(parseGain('+1,5'), 1.5); assert.equal(parseGain('x'), null);
  assert.equal(gainFactor(6), 1); assert.ok(Math.abs(gainFactor(-6) - 0.501) < 0.01);   // never louder than the file
});
test('smart playlists', () => {
  const now = 100 * 864e5, tr = [{ id: 'a', artistKey: 'x', added: now - 2 * 864e5 }, { id: 'b', artistKey: 'x', added: now - 40 * 864e5 }, { id: 'c', artistKey: 'y', added: 0 }, { id: 'd', artistKey: 'x', added: 0 }];
  const st = { a: { plays: 3, last: now - 864e5 }, b: { plays: 9, last: now - 50 * 864e5 } };
  assert.deepEqual(smartList('never', tr, st, [], now).map(t => t.id), ['c', 'd']);
  assert.deepEqual(smartList('added', tr, st, [], now).map(t => t.id), ['a']);
  const month = monthCounts([{ i: 'b', s: now - 864e5, q: 1 }, { i: 'b', s: now - 2 * 864e5, q: 1 }, { i: 'a', s: now - 864e5, q: 1 }, { i: 'c', s: now - 40 * 864e5, q: 1 }, { i: 'd', s: now, q: 0 }], now);
  assert.deepEqual(smartList('month', tr, st, [], now, undefined, month).map(t => t.id), ['b', 'a']);   // real plays of the last 30 days
  assert.deepEqual(favArtists(tr, ['a', 'b', 'd', 'c']).map(e => [e.key, e.n]), [['x', 3]]);
  assert.deepEqual(smartList('favartist', tr, st, ['a', 'b', 'c'], now, 'x').map(t => t.id), ['a', 'b']);
});
test('saved queues: newest first, same songs saved again = one entry, max 20, bad data dropped', () => {
  let l = []; let n = 0; const id = () => 'q' + (n++);
  l = saveQueue(l, 'A', ['1', '2'], 1, id); l = saveQueue(l, 'B', ['3'], 2, id); l = saveQueue(l, 'A2', ['1', '2'], 3, id);
  assert.deepEqual(l.map(q => q.name), ['A2', 'B']);
  for (let i = 0; i < 30; i++) l = saveQueue(l, 'x' + i, ['s' + i], 10 + i, id); assert.equal(l.length, 20);
  assert.deepEqual(cleanQueues([null, { id: 1 }, { id: 'a', ids: [] }, { id: 'b', ids: ['x', 3] }]), [{ id: 'b', name: 'Queue', ids: ['x'], at: 0 }]);
});
test('tag edits regroup the library before it is built', () => {
  assert.deepEqual(cleanTagEdit({ title: '  Hi   there ', year: '2021x', track: 'a', bogus: 1 }), { title: 'Hi there', year: 2021 });
  assert.deepEqual(cleanTagEdits({ u: { nope: 1 }, v: { album: 'X' } }), { v: { album: 'X' } });
  const raw = [{ uri: 'u1', title: 'T', album: 'Old', artist: 'A' }, { uri: 'u2', title: 'Z' }];
  const out = applyTagEdits(raw, { u1: { album: 'New', albumArtist: 'B' } });
  assert.equal(out[0].album, 'New'); assert.equal(out[0].aaTag, true); assert.equal(out[1], raw[1]); assert.equal(raw[0].album, 'Old');
});
test('lyrics editor: rows from synced / plain lyrics, add / remove / retime, LRC out', () => {
  const text = '[ar:X]\n[00:01.00]one\n[00:03.50]two';
  assert.deepEqual(rowsFrom(parseLrc(text), text), [{ t: 1, text: 'one' }, { t: 3.5, text: 'two' }]);
  assert.deepEqual(rowsFrom(parseLrc('one\ntwo'), 'one\ntwo'), [{ t: null, text: 'one' }, { t: null, text: 'two' }]);
  assert.deepEqual(linesToTime('[00:01.00]a <00:01.50>b\n\n[ti:x]\nc'), ['a b', 'c']);
  assert.equal(buildLrc([{ t: null, text: 'a' }, { t: null, text: 'b' }]), 'a\nb');   // nothing timed = plain lyrics
  const l = buildLrc([{ t: 2, text: 'a' }, { t: null, text: 'new line' }, { t: 1, text: 'c' }, { t: 5, text: '   ' }], { title: 'S' });
  assert.equal(l, '[ti:S]\n[by:Liquid Dark lyrics editor]\n[00:02.00]a\n[00:02.00]new line\n[00:02.00]c');   // never backwards, empty line dropped
  assert.equal(nudge(1, -0.1), 0.9); assert.equal(nudge(0.05, -0.1), 0); assert.equal(nudge(null, 1), null); assert.equal(lrcStamp(3723.456), '[62:03.46]');
  assert.deepEqual(parseLrc(l).lines.map(x => x.text), ['a', 'new line', 'c']);   // the app reads its own output
});
test('lyrics: save in app or overwrite / write the .lrc file; old text kept 24 h as previous versions', () => {
  assert.match(M, /const LYH_MS = 24 \* 3600 \* 1000/);
  assert.match(M, /lyHistAdd\(t\.id, lyt\.fileText, lyt\.lrcUri \? 'The \.lrc file before your edit' : 'The song\\'s own lyrics before your edit'\)/);   // v337
  assert.match(M, /src\.kind === 'lrc' \? 'Overwrite the existing LRC file' : 'Overwrite the embedded lyrics'/); assert.match(M, /rows\.push\(row\('lyt-save-file', 'Write a new LRC file'/);   // v337 / v339: its own option 
  assert.match(M, /case 'lyt-ver': lyTimeVersion\(d\.i\)/); assert.match(M, /case 'lyt-discard': lyTimeDiscard\(\)/);
  assert.match(M, /text = myLyricsOf\(t\);   \/\/ v324/);   // your saved lyrics are what the lyrics screen shows
});
test('every feature has its switch, and the switches are exported', () => {
  for (const k of ['xfOn', 'spdOn', 'skipSil', 'autoOn', 'castOn', 'smartPl', 'savedQ', 'tagEdit', 'lyTimer']) assert.match(M, new RegExp(`tg\\('${k}'`), k);
  assert.match(M, /data-act="rgmode"/);
  const IO = fs.readFileSync(new URL('../src/settingsio.js', import.meta.url), 'utf8'); for (const k of ['xfOn', 'rgMode', 'speed', 'autoOn', 'castOn', 'lyTimer']) assert.ok(IO.includes(k + ": '"), k);
  assert.match(M, /set\.tagEdit !== false \? item\('tm-tags'/); assert.match(M, /set\.lyTimer !== false \? item\('tm-lytime'/); assert.match(M, /npButtons\(ui, set\.castOn !== false\)/); assert.match(M, /spk: \(\) => `<button class="spkbtn/);   // v325: the speaker button goes through the Player screen list
});
test('phone side is wired: plugin methods, events, library service, cast, manifest patches', () => {
  for (const m of ['setAudioFx', 'writeTags', 'writeLrc', 'allowWrite', 'outputPicker', 'castPicker', 'castStop', 'setAutoLibrary']) { assert.match(N, new RegExp(`${m}: `), m); assert.match(J('LiquidNative.java'), new RegExp(`public void ${m}\\(`), m); }
  const P = J('PlaybackService.java'); assert.match(P, /extends MediaLibraryService/); assert.match(P, /onGetChildren/); assert.match(P, /setPlaybackParameters\(new PlaybackParameters\(speed, pitch\)\)/); assert.match(P, /setSkipSilenceEnabled\(skipSil\)/); assert.match(P, /session\.setPlayer\(cp\)/);
  const S = fs.readFileSync(new URL('../scripts/install-native.sh', import.meta.url), 'utf8'); for (const k of ['media3-cast', 'play-services-cast-framework', 'mediarouter', 'android.media.browse.MediaBrowserService', 'com.google.android.gms.car.application', 'OPTIONS_PROVIDER_CLASS_NAME']) assert.ok(S.includes(k), k);
  assert.ok(fs.existsSync(new URL('../native-android/res/xml/automotive_app_desc.xml', import.meta.url)));
});
