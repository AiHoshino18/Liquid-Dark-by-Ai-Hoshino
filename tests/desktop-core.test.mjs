// Liquid Dark for Windows (desktop/): the parts that must behave exactly like the Android app.
// - Perfect sync's listening (desktop/lib/vocalonsets.cjs) gives the SAME bytes as native-android/VocalOnsets.java (fixture made by the Java class);
// - the listening-history database (desktop/lib/listendb.cjs) has the same tables / indexes / triggers as native-android/ListenDb.java, and records plays the same way;
// - crossfade / levelling / sleep-fade maths (desktop/lib/audioedges.cjs) = AudioEdges / AudioFxMath / SleepTimer;
// - song addresses (desktop/lib/paths.cjs) give src/data.js the same path inside the music folder, so song ids match;
// - src/native.js uses the Windows bridge when it is there; the desktop layout, Settings > Windows and the Windows workflow are wired up.
// Only Node's own modules are needed (node:sqlite comes with Node 22.13+ / 24), so this runs in the Android build's npm test too.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { wfFile } from './workflow-file.mjs';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rd = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const VO = require('../desktop/lib/vocalonsets.cjs'), AE = require('../desktop/lib/audioedges.cjs'), P = require('../desktop/lib/paths.cjs'), LDB = require('../desktop/lib/listendb.cjs');
const LIB = require('../desktop/lib/library.cjs');

// the test signal of tests/fixtures/vocalonsets-java.json: integer noise + a sawtooth "voice" in 250 ms syllables (plain arithmetic, so Java and JS make the same samples)
function signal(rate) {
  const len = rate * 8, out = new Float64Array(len); let s = 12345n, ph = 0;
  for (let i = 0; i < len; i++) {
    s = (s * 1103515245n + 12345n) & 0x7fffffffn;
    const noise = (Number(s) / 2147483647.0 - 0.5) * 0.04, seg = Math.floor(i / Math.floor(rate / 4)), f = 140 + (seg % 7) * 37;
    ph += f / rate; if (ph >= 1) ph -= 1;
    const env = seg % 3 === 2 ? 0 : Math.min(1, (i % Math.floor(rate / 4)) / (rate * 0.02));
    out[i] = (ph * 2 - 1) * 0.5 * env + noise;
  }
  return out;
}
test('Perfect sync listening on Windows = the Java class, byte for byte (44.1, 48 and 22.05 kHz)', () => {
  const fx = JSON.parse(rd('tests/fixtures/vocalonsets-java.json'));
  for (const rate of [44100, 48000, 22050]) {
    const got = Buffer.from(VO.analyze(signal(rate), rate)).toString('hex');
    assert.equal(got.length, fx[rate].length, 'length at ' + rate);
    let diff = 0; for (let i = 0; i < got.length; i += 2) if (got.slice(i, i + 2) !== fx[rate].slice(i, i + 2)) diff++;
    assert.equal(diff, 0, rate + ' Hz: ' + diff + ' bytes differ');
  }
});

// Java string literals joined with + -> whole statements
function javaStrings(src) { const out = []; const re = /"((?:[^"\\]|\\.)*)"(\s*\+\s*(?="))?/g; let m, cur = ''; while ((m = re.exec(src))) { cur += m[1].replace(/\\"/g, '"'); if (!m[2]) { out.push(cur); cur = ''; } } return out; }
test('listening history: same tables, indexes and triggers as ListenDb.java', () => {
  const { DatabaseSync } = require('node:sqlite');
  const java = javaStrings(rd('native-android/ListenDb.java')).filter(s => /^\s*CREATE (TABLE|INDEX|UNIQUE INDEX)/i.test(s));
  assert.ok(java.length >= 5);
  const j = new DatabaseSync(':memory:'); java.forEach(q => j.exec(q));
  const norm = d => d.prepare("SELECT type,name,sql FROM sqlite_master WHERE type IN ('table','index') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.type + ' ' + r.name + ' ' + r.sql.replace(/\s+/g, ' '));
  const db = LDB.open(':memory:');
  assert.deepEqual(norm(db.db), norm(j));
  const javaTriggers = [...rd('native-android/ListenDb.java').matchAll(/CREATE TRIGGER IF NOT EXISTS (\w+)/g)].map(m => m[1]).sort();
  const ours = db.db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name").all().map(r => r.name);
  assert.deepEqual(ours, javaTriggers);
  assert.equal(db.db.prepare('PRAGMA user_version').get().user_version, LDB.VERSION);
  db.close();
});
test('listening history: a play is recorded, closed, counted per day; a tiny unqualified one is dropped', () => {
  const db = LDB.open(':memory:'), t0 = Date.UTC(2026, 11, 8, 10, 0, 0);
  const base = { session: 's1', play: 'p1', seq: 0, song: 'music/a.flac', title: 'A', artist: 'X', album: 'Al', albumArtist: 'X', start: t0, fg: 1, startPos: 0, trackDur: 200000, tz: 330 };
  assert.equal(db.insertSegment(base), true);
  assert.equal(db.insertSegment(base), false, 'the same segment twice is ignored');
  assert.equal(db.updateSegment({ ...base, end: t0 + 15000, dur: 15000, endPos: 15000, qualified: true, closing: true }), true);
  const rows = db.query(t0 - 1000, t0 + 60000);
  assert.equal(rows.length, 1); assert.equal(rows[0].d, 15000); assert.equal(rows[0].q, 1); assert.equal(rows[0].i, 'music/a.flac');
  assert.equal(db.days().length, 1);
  db.insertSegment({ ...base, play: 'p2', start: t0 + 20000 });
  db.updateSegment({ ...base, play: 'p2', end: t0 + 20300, dur: 300, endPos: 300, qualified: false, closing: true });
  assert.equal(db.query(t0 - 1000, t0 + 60000).length, 1, 'under 0.5 s and not counted -> deleted');
  db.close();
});

test('crossfade plan, volume levelling and sleep fade = AudioEdges / AudioFxMath / SleepTimer', () => {
  assert.equal(AE.WIN_MS, 50); assert.equal(AE.TAIL_SCAN_MS, 40000); assert.equal(AE.HEAD_SCAN_MS, 15000);
  // next track of the same album: no blend; crossfade off: no blend
  assert.equal(AE.plan(null, null, 200000, 6000, true).blend, false);
  assert.equal(AE.plan(null, null, 200000, 0, false).blend, false);
  const p = AE.plan({ ok: true, silenceMs: 2000, fadeMs: 0, natural: false }, { ok: true, startMs: 800, soft: false }, 200000, 6000, false);
  assert.deepEqual([p.blend, p.startAt, p.lengthMs, p.nextStart, p.fadeOut, p.fadeIn], [true, 192000, 6000, 800, true, true]);
  const n = AE.plan({ ok: true, silenceMs: 0, fadeMs: 4000, natural: true }, { ok: true, startMs: 0, soft: true }, 200000, 8000, false);
  assert.deepEqual([n.lengthMs, n.fadeOut, n.fadeIn], [4000, false, false], 'a song that fades out by itself keeps its fade; a soft intro is not faded again');
  const [o, i] = AE.gains({ fadeOut: true, fadeIn: true }, 0.5); assert.ok(Math.abs(o * o + i * i - 1) < 1e-9, 'equal-power');
  // a real envelope: 3 s of tone, 2 s silence -> the tail finds the silence
  const rate = 8000, mono = new Float32Array(rate * 5); for (let k = 0; k < rate * 3; k++) mono[k] = Math.sin(k / 3) * 0.5;
  const t = AE.tail(AE.envelope(mono, rate)); assert.ok(t.ok && t.silenceMs >= 1800 && t.silenceMs <= 2100, 'silence ' + t.silenceMs);
  assert.equal(AE.factor(-6, 0).toFixed(4), Math.pow(10, -6 / 20).toFixed(4)); assert.equal(AE.factor(6, 0), 1, 'never louder than the file'); assert.equal(AE.factor(NaN, 0), 1);
  assert.equal(AE.gainAfter('REPLAYGAIN_TRACK_GAIN=-7.25 dB\n', 'replaygain_track_gain'), -7.25);
  assert.equal(AE.sleepFade(20000, 10000), 1); assert.equal(AE.sleepFade(5000, 10000), 0.5); assert.equal(AE.sleepFade(0, 10000), 0);
});

test('song addresses: the path inside the music folder is what src/data.js reads (so song ids match the phone)', async () => {
  const { relPath } = await import('../src/data.js');
  const u = P.uriOf('/home/me/Music', '/home/me/Music/The Weeknd/After Hours/01 Alone Again.flac');
  assert.ok(P.isUri(u)); assert.ok(u.startsWith(P.PREFIX));
  assert.equal(P.fileOf(u), path.normalize('/home/me/Music/The Weeknd/After Hours/01 Alone Again.flac'));
  assert.equal(P.rootOf(u), path.normalize('/home/me/Music'));
  assert.equal(relPath(u), 'The Weeknd/After Hours/01 Alone Again.flac');
  const w = P.uriOf('C:\\Users\\me\\Music', 'C:\\Users\\me\\Music\\B\\song #1 (live) 100%.mp3');
  assert.equal(relPath(w), 'B/song #1 (live) 100%.mp3', 'Windows paths and odd characters');
  assert.equal(P.fileOf('/tmp/x.lrc'), path.normalize('/tmp/x.lrc'), 'a plain path passes through');
  assert.equal(P.fileOf('https://example.com/a.mp3'), '');
});

test('lyrics inside the files are found under any tag name (like the phone)', () => {
  assert.equal(LIB.lyricsFromNative({ 'ID3v2.4': [{ id: 'TXXX:USLT', value: 'la la' }] }), 'la la');
  assert.equal(LIB.lyricsFromNative({ vorbis: [{ id: 'LYRICIST', value: 'Someone' }, { id: 'UNSYNCEDLYRICS', value: 'plain' }, { id: 'SYNCEDLYRICS', value: '[00:01.00]a' }] }), '[00:01.00]a');
  assert.equal(LIB.lyricsText({ lyrics: [{ syncText: [{ timestamp: 1500, text: 'hi' }, { timestamp: 61230, text: 'there' }] }] }, {}), '[00:01.50]hi\n[01:01.23]there');
  assert.ok(LIB.AUDIO.has('.flac') && LIB.AUDIO.has('.opus') && LIB.AUDIO.has('.m4a') && !LIB.AUDIO.has('.wma'));
});

test('src/native.js talks to the Windows app when its bridge is there', async () => {
  const calls = [];
  const plugin = new Proxy({}, { get: (o, k) => (k === 'then' ? undefined : async a => { calls.push([k, a]); return k === 'getLibrary' ? { tracks: [] } : {}; }) });
  const saved = globalThis.window; globalThis.window = { ...(saved || {}), lfDesktop: { plugin, fileSrc: p => 'app://local/f/' + Buffer.from(p).toString('base64url') + '/x', test: false } };
  try {
    const N = await import('../src/native.js?desk=' + Date.now());
    assert.equal(N.isDesktop, true); assert.equal(N.isNative, true);
    const ev = calls.filter(c => c[0] === 'addListener').map(c => c[1]);
    assert.ok(ev.includes('onTrackChanged') && ev.includes('onProgress'), 'the player events come from the Windows app: ' + ev.join(','));
    calls.length = 0; await N.Native.pause();
    assert.deepEqual(calls.map(c => c[0]), ['pause']);
  } finally { if (saved === undefined) delete globalThis.window; else globalThis.window = saved; }
});

test('Windows app wiring: desktop layout, Settings > Windows, updates, popups, Electron entry', () => {
  const main = rd('src/main.js'), css = rd('src/styles/desktop.css'), pkg = JSON.parse(rd('desktop/package.json'));
  assert.match(main, /import '\.\/styles\/desktop\.css'/);
  assert.match(main, /if \(Native\.isDesktop\) document\.documentElement\.dataset\.desk = '1'/);
  // every desktop rule is scoped to the Windows app, so the phone layout never changes
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]*\{/g, '').split('}').map(s => s.trim()).filter(s => s.includes('{'));
  assert.ok(rules.length > 20);
  for (const r of rules) for (const sel of r.split('{')[0].split(',')) assert.match(sel.trim(), /^html\[data-desk="1"\]/, 'unscoped: ' + sel);
  assert.match(css, /\.mini\{[^}]*width:auto/);   // v405e: the lens is no longer hidden on the sidebar (see the v405e tests)
  assert.match(main, /function deskCard\(row\)/); assert.match(main, /data-k="trayOnClose"|t\('trayOnClose'/); assert.match(main, /startWithWindows/);
  assert.match(main, /Native\.isDesktop \? '' : row\('Android Auto'/);
  assert.match(main, /Native\.isDesktop \? row\('Casting & speakers', 'Adds a speaker button to Now Playing: choose this PC/, 'v405b: casting works on Windows, the switch is back');
  assert.match(main, /if \(!Native\.isNative \|\| Native\.isDesktop \|\| updBusy/, 'the APK update gate never runs on Windows');
  assert.match(main, /if \(Native\.isDesktop\) \{ toast\('Checking…'\); window\.lfDesktop\.checkUpdate\(\)/);
  assert.match(main, /if \(!pic && Native\.isDesktop\) return;/);
  assert.equal(pkg.main, 'main.cjs'); assert.equal(pkg.build.win.target[0].target || pkg.build.win.target[0], 'nsis');
  for (const f of ['main.cjs', 'preload.cjs', 'lib/engine.cjs', 'lib/backend.cjs', 'lib/library.cjs', 'lib/tags.cjs', 'build/icon.png']) assert.ok(fs.existsSync(path.join(ROOT, 'desktop', f)), f);
  const pre = rd('desktop/preload.cjs'); assert.match(pre, /contextBridge\.exposeInMainWorld\('lfDesktop'/);
  const m = rd('desktop/main.cjs'); assert.match(m, /Liquid-Dark-Setup-\(\\d\{10\}\)\\\.exe/); assert.match(m, /sha256/); assert.match(m, /requestSingleInstanceLock/);
});

test('Windows workflow (Windows.yml = .github/workflows/windows.yml): builds after the Android run, never touches the APK, keeps no secrets', () => {
  // the project keeps a copy at desktop/Windows.yml (a zip never writes .github/); once the owner has added it on GitHub, that file must be the same
  const w = rd('desktop/Windows.yml');
  assert.match(w, /^\s+check:\n\s+if: github\.event_name == 'workflow_dispatch' \|\| \(github\.event\.workflow_run\.conclusion == 'success' && github\.event\.workflow_run\.head_branch == github\.event\.repository\.default_branch\)[^\n]*\n\s+runs-on: ubuntu-latest/m, 'the quick check runs on Linux first');
  assert.match(w, /\n\s+windows:\n\s+needs: check\n\s+if: needs\.check\.outputs\.go == 'yes'\n\s+runs-on: windows-latest/, 'the Windows machine only when there is something new');
  assert.match(w, /default branch \(main\)/, 'says the file must be on the default branch');
  assert.match(w, /require\('ffmpeg-static'\)/, 'checks that the Windows ffmpeg arrived');
  // v405d: the copy on GitHub may be one version older while the owner pastes the new one (pasting it starts a run before the zip arrives), so it is only checked for being this recipe
  for (const n of ['windows.yml', 'Windows.yml']) { const f = path.join(ROOT, '.github', 'workflows', n); if (fs.existsSync(f)) assert.match(fs.readFileSync(f, 'utf8'), /^name: Liquid Dark Windows$/m, n + ' on GitHub is not the Liquid Dark Windows recipe'); }
  assert.match(w, /\{ gh release view latest --json assets --jq '\.assets\[\]\.name' \| grep -E [^\n]*\|\| true; \} \| while read -r old/, 'v405e: no older installer to delete must not fail the step (bash -e -o pipefail: an empty grep exits 1)');
  assert.match(w, /grep -vxF -e "\$EXE" -e "\$EXE\.sha256" \|\| true; \} \| while read -r old/, 'nothing to clean up must not fail the step (bash -e -o pipefail)');
  assert.equal((w.match(/GH_REPO: \$\{\{ github\.repository \}\}/g) || []).length, 2, 'both jobs tell gh the repository (the release upload runs outside the checkout: "fatal: not a git repository")');
  assert.match(w, /^name: Liquid Dark Windows$/m);
  assert.match(w, /workflow_run:\s*\n\s*workflows: \["Liquid Dark build"\]\s*\n\s*types: \[completed\]/);
  assert.match(w, /core\.autocrlf false/);
  assert.match(w, /npx electron-builder --win nsis --x64 --publish never/);
  assert.match(w, /build-info\.json/); assert.match(w, /Liquid-Dark-Setup-\$BUILD\.exe/); assert.match(w, /sha256sum/);
  assert.match(w, /\^Liquid-Dark-Setup-\[0-9\]\{10\}\\\.exe\(\\\.sha256\)\?\$/, 'old installers are cleaned up by an exact pattern');
  assert.doesNotMatch(w.replace(/^\s*#.*$/gm, ''), /\.apk|release edit|KEYSTORE|secrets\./i, 'never touches the APK, the notes or the signing key');
  // v406: the Android recipe is andriod.yml on the owner's GitHub (any of WF_NAMES), never only android.yml: reading android.yml by name failed the build there
  const AWF = wfFile(ROOT);
  if (fs.existsSync(AWF)) assert.equal(fs.readFileSync(AWF, 'utf8').match(/^name: (.+)$/m)[1].trim(), 'Liquid Dark build', 'the workflow_run name matches the Android workflow');
  assert.match(w, /workflows: \[\s*["']?Liquid Dark build["']?\s*\]/, 'Windows.yml waits for the Android workflow by its name');
  // the release names the Windows app's own update check looks for
  const pkg = JSON.parse(rd('desktop/package.json'));
  assert.ok(pkg.build.files.includes('build-info.json') && pkg.build.files.includes('build/*.png'));
  assert.match(pkg.build.nsis.artifactName || pkg.build.artifactName || 'Liquid-Dark-Setup-${version}.${ext}', /^Liquid-Dark-Setup/);
});

/* ---------------- v405b: the new player (ffmpeg streaming), casting, widget, updates ---------------- */
const PCM = require('../desktop/lib/pcm.cjs'), CAST = require('../desktop/lib/cast.cjs'), ENG = require('../desktop/lib/engine.cjs');

test('decoder: speed and pitch are separate (rubberband, or asetrate + atempo), atempo steps stay in range', () => {
  assert.deepEqual(PCM.filterChain(1, 1, 48000), ['aresample=48000']);
  assert.deepEqual(PCM.filterChain(1.5, 1, 48000, { rubberband: true }), ['aresample=48000', 'rubberband=tempo=1.500000:pitch=1.000000:pitchq=quality:transients=smooth']);
  assert.deepEqual(PCM.filterChain(1, 1.5, 44100, {}), ['aresample=44100', 'asetrate=66150', 'aresample=44100', 'atempo=0.666667'], 'higher pitch, same time: faster+higher, then the tempo put back');
  assert.deepEqual(PCM.filterChain(1.5, 1, 44100, {}), ['aresample=44100', 'atempo=1.500000']);
  const prod = list => list.reduce((a, f) => a * +f.split('=')[1], 1);
  for (const t of [0.25, 0.3, 0.5, 0.75, 1.9, 2, 3, 4]) { const c = PCM.atempoChain(t); assert.ok(c.every(f => { const v = +f.split('=')[1]; return v >= 0.5 && v <= 2; }), String(c)); assert.ok(Math.abs(prod(c) - t) < 1e-5, t + ': ' + c); }
  assert.deepEqual(PCM.atempoChain(1), []);
});
test('decoder: ffmpeg is asked for the first audio stream, from a point, maybe to a point, as raw stereo float at the page rate', () => {
  const a = PCM.ffArgs({ file: 'C:\\Music\\a.m4a', start: 12.5, len: 3, rate: 48000 });
  const i = a.indexOf('-i');
  assert.ok(a.indexOf('-ss') < i && a[a.indexOf('-ss') + 1] === '12.500', 'seek before -i (fast and exact for audio)');
  assert.ok(a.indexOf('-t') < i && a[a.indexOf('-t') + 1] === '3.000', 'the length limit reads only that much of the song (skip silence)');
  assert.equal(a[i + 1], 'C:\\Music\\a.m4a');
  for (const x of ['-map', '0:a:0', '-vn', '-ac', '2', '-ar', '48000', '-f', 'f32le', 'pipe:1', '-nostdin']) assert.ok(a.includes(x), x);
  assert.ok(!PCM.ffArgs({ file: 'x', rate: 44100 }).includes('-ss'), 'no seek from 0');
});

function worklet() {   // runs the AudioWorklet code in Node with tiny stand-ins
  const vm = require('node:vm'), msgs = [], reg = {};
  const ctx = { currentTime: 0, registerProcessor: (n, c) => { reg[n] = c; }, AudioWorkletProcessor: class { constructor() { this.port = { postMessage: m => msgs.push(m), onmessage: null }; } } };
  vm.runInNewContext(ENG.WORKLET, ctx);
  const P = new reg['lf-stream'](), send = m => P.port.onmessage({ data: m });
  const run = q => { const L = new Float32Array(128), R = new Float32Array(128); const out = []; for (let k = 0; k < q; k++) { ctx.currentTime += 128 / 48000; P.process([], [[L, R]]); out.push(...L); } return out; };
  return { P, send, run, msgs };
}
const ramp = (n, from) => { const f = new Float32Array(2 * n); for (let i = 0; i < n; i++) f[2 * i] = f[2 * i + 1] = from + i; return f; };
test('player worklet: two songs in the queue play back to back with no gap (gapless), each reports start and end', () => {
  const w = worklet();
  w.send({ t: 'seg', id: 'a' }); w.send({ t: 'data', id: 'a', d: ramp(300, 1) }); w.send({ t: 'end', id: 'a' });
  w.send({ t: 'seg', id: 'b' }); w.send({ t: 'data', id: 'b', d: ramp(200, 1001) }); w.send({ t: 'end', id: 'b' });
  w.send({ t: 'play' });
  const out = w.run(5);
  const want = [...Array(300)].map((_, i) => 1 + i).concat([...Array(200)].map((_, i) => 1001 + i));
  assert.deepEqual(out.slice(0, 500), want, 'the last sample of A is followed directly by the first of B');
  assert.ok(out.slice(500).every(v => v === 0));
  const ev = w.msgs.filter(m => m.t !== 'pos').map(m => m.t + ':' + m.id);
  assert.deepEqual(ev, ['start:a', 'end:a', 'start:b', 'end:b']);
});
test('player worklet: a song can be cut where its sound ends (skip silence), dropped from the queue, paused, and gets its own volume', () => {
  const w = worklet();
  w.send({ t: 'seg', id: 'a', gain: 0.5 }); w.send({ t: 'data', id: 'a', d: ramp(300, 2) }); w.send({ t: 'limit', id: 'a', frames: 100 });
  w.send({ t: 'seg', id: 'x' }); w.send({ t: 'data', id: 'x', d: ramp(50, 7000) }); w.send({ t: 'drop', id: 'x' });
  w.send({ t: 'seg', id: 'b' }); w.send({ t: 'data', id: 'b', d: ramp(300, 500) }); w.send({ t: 'end', id: 'b' });
  assert.ok(w.run(1).every(v => v === 0), 'nothing before play');
  w.send({ t: 'play' }); const out = w.run(2);
  assert.deepEqual(out.slice(0, 100), [...Array(100)].map((_, i) => (2 + i) * 0.5), 'A at half volume, only its first 100 frames');
  assert.equal(out[100], 500, 'then B straight away (the dropped song never plays)');
  w.send({ t: 'pause' }); assert.ok(w.run(20).every(v => v === 0), 'paused = silence, nothing moves on');
  const pos = w.msgs.filter(m => m.t === 'pos').pop(); assert.ok(pos.segs.some(([id, played]) => id === 'b' && played === 156), JSON.stringify(pos.segs)); // 2 blocks of 128 = 256 frames: 100 of A, 156 of B
});

test('casting: Chromecast / Google speakers found from mDNS answers; this PC\'s address on the device\'s network', () => {
  const found = CAST.parseAnswers({ answers: [{ name: '_googlecast._tcp.local', type: 'PTR', data: 'Living-Room-abc._googlecast._tcp.local' }], additionals: [
    { name: 'Living-Room-abc._googlecast._tcp.local', type: 'SRV', data: { port: 8009, target: 'abc.local' } },
    { name: 'Living-Room-abc._googlecast._tcp.local', type: 'TXT', data: [Buffer.from('id=abc123'), Buffer.from('fn=Living Room speaker'), Buffer.from('md=Google Nest Audio')] },
    { name: 'abc.local', type: 'A', data: '192.168.1.40' }] }, new Map());
  assert.deepEqual([...found.values()], [{ id: 'abc123', name: 'Living Room speaker', host: '192.168.1.40', port: 8009, model: 'Google Nest Audio' }]);
  assert.equal(CAST.parseAnswers({ answers: [{ name: '_googlecast._tcp.local', type: 'PTR', data: 'x._googlecast._tcp.local' }] }, new Map()).size, 0, 'no address = not listed');
  assert.match(CAST.lanIp('192.168.1.40'), /^\d+\.\d+\.\d+\.\d+$/);
  const c = rd('desktop/lib/cast.cjs');
  assert.match(c, /'_googlecast\._tcp\.local'/); assert.match(c, /DefaultMediaReceiver/); assert.match(c, /'-c:a', 'flac'/, 'ALAC is turned into FLAC for the device');
  assert.match(c, /if \(!allowed\(file\)\) throw/, 'only songs from the music folders are served');
});

test('v405b wiring: ALAC plays, gapless engine, casting, speakers, desktop widget, update card with the Update Popup picture', () => {
  const lib = rd('desktop/lib/library.cjs'), eng = rd('desktop/lib/engine.cjs'), pre = rd('desktop/preload.cjs'), m = rd('desktop/main.cjs'), main = rd('src/main.js'), css = rd('src/styles/desktop.css');
  assert.match(lib, /const PLAYS = new Set\(\['FLAC', 'MP3', 'AAC', 'ALAC', 'Opus', 'Vorbis', 'WAV'\]\)/); assert.match(lib, /const CACHE_V = [3-9];/, 'songs skipped before are read again');
  assert.match(lib, /durMs: Math\.round\(\(f\.duration \|\| 0\) \* 1000\)/);
  assert.match(eng, /addModule\('app:\/\/local\/__lf\/stream-worklet\.js'\)/); assert.match(m, /'\/__lf\/stream-worklet\.js'\) return new Response\(require\('\.\/lib\/engine\.cjs'\)\.WORKLET/);
  assert.doesNotMatch(eng, /new Audio\(\)|decodeAudioData/, 'no <audio> element and no whole-song decoding in the page any more');
  for (const ch of ['pcm-open', 'pcm-edges', 'pcm-vocal', 'pcm-dur', 'cast-scan', 'cast-connect', 'cast-load', 'cast-stop', 'desk-install']) assert.ok(m.includes(`'${ch}'`), ch);
  assert.match(m, /function widgetOpen\(\)/); assert.match(m, /'\/__lf\/widget\.html'\) return serveFile\(path\.join\(__dirname, 'widget\.html'\)/);
  assert.match(m, /sandbox: true/, 'the widget window is sandboxed');
  for (const k of ['castScan', 'castConnect', 'outputs', 'setOutput', 'installUpdate']) assert.ok(pre.includes(k + ':'), k);
  assert.match(main, /if \(Native\.isDesktop\) \{ deskSpeakerSheet\(\); return; \}/); assert.match(main, /async function deskUpd\(e\)/); assert.match(main, /await updPicLoad\(true\)/, 'the update card waits for the Update Popup picture');
  assert.match(main, /'Desktop widget'/);
  assert.doesNotMatch(css, /\.spkbtn\{display:none\}/, 'the speaker button is back on Windows');
  const pkg = JSON.parse(rd('desktop/package.json'));
  assert.ok('publish' in pkg.build && pkg.build.publish === null, 'v405c: electron-builder never publishes or writes update info (with GH_TOKEN set it tried GitHub, could not find the repo and crashed: "Cannot read properties of null (reading \'channel\')"); the app updates itself');
  assert.equal(pkg.dependencies['ffmpeg-static'], '5.3.0'); assert.equal(pkg.dependencies['castv2-client'], '1.2.0'); assert.equal(pkg.dependencies['multicast-dns'], '7.2.5');
  assert.ok(pkg.build.asarUnpack.includes('node_modules/ffmpeg-static/**') && pkg.build.asarUnpack.includes('lib/pcmwork.cjs'), 'ffmpeg and the listening worker run from outside app.asar');
  for (const f of ['widget.html', 'widget-preload.cjs']) { assert.ok(pkg.build.files.includes(f), f); assert.ok(fs.existsSync(path.join(ROOT, 'desktop', f)), f); }
  assert.match(rd('desktop/lib/pcm.cjs'), /replace\('app\.asar' \+ path\.sep, 'app\.asar\.unpacked' \+ path\.sep\)/);
});

/* ---------------- v405e: the PC layout follows the customization options ---------------- */
test('v405e: the glass lens runs on the standing sidebar too (clicks land on the tab under the pointer, up and down)', () => {
  const g = rd('src/glidebar.js');
  assert.match(g, /const isVert = \(\) => \{ try \{ return getComputedStyle\(root\)\.flexDirection === 'column'/);
  assert.match(g, /const ptr = e => \(V \? e\.clientY : e\.clientX\);/);
  assert.doesNotMatch(g.replace(/const ptr = [^\n]*/, ''), /e\.clientX/, 'every pointer position goes through ptr() (a sidebar click picked Home every time)');
  assert.match(g, /lens\.style\.width = \(V \? H : W\) \+ 'px'; lens\.style\.height = \(V \? W : H\) \+ 'px';/, 'the pill is drawn turned');
  assert.match(g, /const along = \(\) =>/, 'a standing bar measures the length its tabs use');
});
test('v405e: desktop.css follows Glass bar size, Now Playing cover size, Immersive, Lyrics landscape mode, Home card size; clear mini player; only the real sidebar', () => {
  const css = rd('src/styles/desktop.css'), app = rd('src/styles/app.css');
  assert.doesNotMatch(css, /html\[data-desk="1"\] \.tabbar/, 'the sidebar rules hit only #tabs (not the Animation page test bar)');
  assert.doesNotMatch(css, /#tabs>\.lens\{display:none\}/, 'the liquid lens is back on the sidebar');
  assert.match(css, /--dk:clamp\(\.7,var\(--tabk,1\),1\.6\)/); assert.match(css, /--side:calc\(248px \* var\(--dk\)\)/); assert.match(css, /\.mini\{[^}]*height:calc\(74px \* var\(--dk\)\)/);
  assert.match(css, /#tabs \.lens-mag\{flex-direction:column/, 'the magnified copy is laid out like the sidebar');
  assert.doesNotMatch(css, /#app \.mini\{background:[^}]*rgba\(16,16,18,\.9\)/, 'no solid mini player on the PC');
  assert.match(css, /calc\(min\(100cqw,100cqh,720px\) \* var\(--npk,1\)\)/, 'Now Playing cover size');
  assert.match(css, /\[data-immersive="1"\] \.np \.art \.cover\{width:100%;height:100%/, 'Immersive on the PC');
  assert.match(css, /data-homecard="small"\] \.hscroll \.card/); assert.match(css, /data-homecard="large"\] \.hscroll \.card/);
  assert.match(css, /\.np \.grabbtn\{[^}]*width:180px!important/, 'the handle is not a line across the window');
  // Lyrics > Landscape mode: the phone's sideways rules, copied for the PC (same properties, the cover may be bigger)
  const phone = app.split('\n').filter(l => /^\s+html\[data-lyland="1"\]/.test(l)).map(l => l.trim().replaceAll('html[data-lyland="1"]', '').replace('280px)', '420px)'));
  const pc = css.split('\n').filter(l => /^\s+html\[data-desk="1"\]\[data-lyland="1"\]/.test(l)).map(l => l.trim().replaceAll('html[data-desk="1"][data-lyland="1"]', ''));
  assert.ok(phone.length >= 14); for (const l of phone) assert.ok(pc.includes(l), 'missing on the PC: ' + l.slice(0, 80));
});
test('v405e: Windows "Animation effects" off no longer switches the app\'s animations off; quality badge has bits / kHz again', () => {
  const m = rd('desktop/main.cjs'), main = rd('src/main.js'), lib = rd('desktop/lib/library.cjs');
  assert.match(m, /Emulation\.setEmulatedMedia', \{ features: \[\{ name: 'prefers-reduced-motion', value: want \}\] \}/);
  assert.match(m, /desk\(\)\.followOsMotion \? '' : 'no-preference'/); assert.match(m, /followOsMotion: false/);
  assert.match(main, /'Follow Windows animation effects'/);
  assert.match(main, /\$\{Native\.isDesktop \? '' : `<div class="sethead">Landscape mini player<\/div>/, 'the phone-sideways-only section is not shown on the PC');
  assert.match(lib, /\n\s+bits: fmt === 'FLAC' \|\| fmt === 'WAV' \? f\.bitsPerSample \|\| 0 : 0, khz: f\.sampleRate/, 'bits and kHz are real code, not inside a comment');
  assert.match(lib, /const CACHE_V = 3;/, 'songs read without them are read again');
});
test('v405e: Song info: LRC encoding found on the PC like on the phone (UTF-8 BOM / UTF-16 / UTF-8 / GBK / Latin-1); no Block size on either', async () => {
  const L = require('../desktop/lib/lrctext.cjs'), line = '[00:01.00]你好 world é\n';
  assert.equal(L.encOf(Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(line)])), 'UTF-8 BOM');
  const u16 = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(line, 'utf16le')]); assert.equal(L.encOf(u16), 'UTF-16'); assert.equal(L.decode(u16, 'UTF-16'), line);
  assert.equal(L.encOf(Buffer.from(line)), 'UTF-8');
  const gbk = Buffer.from([0x5b, 0x30, 0x30, 0x3a, 0x30, 0x31, 0x2e, 0x30, 0x30, 0x5d, 0xC4, 0xE3, 0xBA, 0xC3, 0x0a]); assert.equal(L.encOf(gbk), 'GBK'); assert.equal(L.decode(gbk, 'GBK'), '[00:01.00]你好\n');
  const lat = Buffer.from([0x5b, 0x5d, 0x63, 0x61, 0x66, 0xe9, 0x0a]); assert.equal(L.encOf(lat), 'Latin-1'); assert.equal(L.decode(lat, 'Latin-1'), '[]café\n');
  const java = rd('native-android/LiquidNative.java'); for (const e of ['UTF-8 BOM', 'UTF-16', 'UTF-8', 'GBK', 'Latin-1']) assert.ok(java.includes(`"${e}"`), 'same names as the phone: ' + e);
  assert.match(rd('desktop/lib/tags.cjs'), /lrcInfo = \{ path: lp, name: path\.basename\(lp\), size: st\.size, encoding: r\.encoding,/);
  const { buildSongInfo } = await import('../src/songinfo.js');
  const s = JSON.stringify(buildSongInfo({ tags: { TITLE: 'x' }, tech: { format: 'FLAC', bits: 24, rate: 96000, channels: 2, samples: 96000 * 10, dur: 10, size: 1000, minBlock: 4096, maxBlock: 4096 }, pics: [], lrc: { name: 'x.lrc', size: 10, encoding: 'GBK', text: '[00:01.00]a' } }, { title: 'x' }));
  assert.ok(!s.includes('Block size'), 'no Block size tile'); assert.ok(s.includes('LRC encoding') && s.includes('GBK'), 'the LRC encoding tile shows');
});
test('v405f: Windows updates like the phone: checked at start / every 6 h / back at the window, downloaded by themselves, Update ready + Install (no Later), silent install that reopens the app', () => {
  const m = rd('desktop/main.cjs'), main = rd('src/main.js');
  assert.match(m, /toPage\('onDeskUpdate', \{ found: true[^\n]*\n\s+downloadUpdate\(\);/, 'the download starts by itself');
  assert.match(m, /setTimeout\(\(\) => checkUpdate\(false\), 15000\); setInterval\(\(\) => checkUpdate\(false\), 6 \* 3600 \* 1000\);/);
  assert.match(m, /win\.on\('focus', \(\) => \{ if \(Date\.now\(\) - lastFocusCheck > 30 \* 60000\)/);
  assert.match(m, /const args = \['--updated', '\/S', '--force-run'\];/, 'silent NSIS install, the app opens again');
  assert.match(m, /want !== h\.digest\('hex'\)\) throw new Error\('the download is damaged \(checksum\)'\)/);
  assert.match(main, /'Downloading in the background'/); assert.match(main, /'<button data-act="desk-upd-go">Install<\/button>'/); assert.match(main, /desk-upd-retry">Retry download/);
  const card = main.slice(main.indexOf('function deskUpdView()'), main.indexOf('async function deskUpd(e)'));
  assert.ok(card.length > 100 && !/Later/.test(card), 'no Later on the PC either');
});
test('v405g: Windows volume (player bar + Now Playing, even loudness curve, kept in desktop.json, follows to a cast device)', () => {
  const e = rd('desktop/lib/engine.cjs'), pre = rd('desktop/preload.cjs'), m = rd('desktop/main.cjs'), main = rd('src/main.js'), css = rd('src/styles/desktop.css');
  assert.match(e, /master\.connect\(volNode\); volNode\.connect\(ctx\.destination\);/, 'the volume is the last step before the speakers');
  assert.match(e, /const g = vol\.muted \? 0 : vol\.v \* vol\.v;/, 'squared: half way sounds half as loud');
  assert.match(e, /ipc\.send\('desk-vol', \{ v: vol\.v, muted: vol\.muted \}\)/); assert.match(e, /ipc\.invoke\('cast-volume'/);
  assert.match(e, /volNode\.connect\(tap\)/, 'the test tap hears what the speakers hear');
  assert.match(pre, /volGet: \(\) => ipcRenderer\.sendSync\('desk-vol-get'\)/); assert.match(pre, /setVolume: \(v, muted\) => eng\(\)\.setVolume\(\{ v, muted \}\)/);
  assert.match(m, /ipcMain\.on\('desk-vol-get', e => \{ e\.returnValue = desk\(\)\.volume/); assert.match(m, /deskSave\(\{ volume: volLast \}\)/);
  assert.match(main, /\$\{deskVolHtml\(\)\}<button class="mb" data-act="next"/, 'in the mini player'); assert.match(main, /<div class="npvol">\$\{deskVolHtml\(\)\}<\/div>/, 'in Now Playing');
  assert.match(css, /html\[data-desk="1"\] \.dvol\{display:none\}/); assert.match(main, /function deskVolHtml\(\) \{\n  if \(!Native\.isDesktop\) return '';/, "never on the phone");
});
test('v405g: Windows keyboard shortcuts (Space, arrows, Ctrl+arrows, M, N, L, Ctrl+F, ?) are listed in a sheet and in Settings > Windows', () => {
  const main = rd('src/main.js');
  for (const k of ['Space', 'Ctrl + → / Ctrl + ←', '↑ / ↓', 'M', 'Ctrl + F or /', '?']) assert.ok(main.includes(`['${k}'`), 'listed: ' + k);
  assert.match(main, /case 'desk-keys': deskKeysSheet\(\); break;/); assert.match(main, /data-act="desk-keys"/);
  assert.match(main, /const closeSheet = \(\) => \{ if \(\(updPending \|\| deskU\) && updSheetOpen\(\)\) return;/, 'the PC update card is not closed by Escape / outside clicks, like the phone');
});
test('v405g: drag songs or folders from File Explorer onto the window; the song is in the window title', () => {
  const os = require('node:os'), D = require('../desktop/lib/drop.cjs');
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'lfdrop-')), a = path.join(t, 'Music'), b = path.join(t, 'More'), out = path.join(t, 'Loose');
  for (const d of [a, b, out, path.join(a, 'Album')]) fs.mkdirSync(d, { recursive: true });
  for (const f of [path.join(a, 'Album', 'one.flac'), path.join(out, 'two.mp3'), path.join(t, 'notes.txt')]) fs.writeFileSync(f, 'x');
  let folders = [a]; const lib = { folders: () => folders, setFolders: f => { folders = f; } };
  const r = D.dropPaths([b, b, a, path.join(a, 'Album', 'one.flac'), path.join(out, 'two.mp3'), path.join(t, 'notes.txt'), path.join(t, 'gone.flac')], lib);
  assert.deepEqual(folders, [a, b], 'a new folder joins once; a known one is not added again');
  assert.equal(r.added, 1); assert.deepEqual(r.uris, [P.uriOf(a, path.join(a, 'Album', 'one.flac'))], 'a song inside a music folder is played');
  assert.deepEqual(r.outside, ['two.mp3'], 'a song outside asks for its folder'); 
  fs.rmSync(t, { recursive: true, force: true });
  assert.match(rd('desktop/preload.cjs'), /webUtils\.getPathForFile/); assert.match(rd('src/main.js'), /lfDesktop\.on\('onDeskDrop'/);
  assert.match(rd('desktop/main.cjs'), /win\.setTitle\(np\.has && np\.title \? `\$\{np\.title\}\$\{np\.artist \? ' · ' \+ np\.artist : ''\} — Liquid Dark` : 'Liquid Dark'\)/);
});
