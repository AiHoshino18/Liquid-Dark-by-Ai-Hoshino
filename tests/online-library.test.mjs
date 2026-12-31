// Online library: the wording and rules of src/online.js, how data.js places a server's songs, and the promises the Java must keep. The servers themselves: tests/online/ (run by online-library-test.yml).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitErr, errText, ago, progressText, statusText, doneText, dueForCheck, proxyText, formOf, KINDS, demoOnline } from '../src/online.js';
import { setLibrary, tracks, albums, folderEntries, albumTracks } from '../src/data.js';
const rd = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), core = rd('native-android/OnlineCore.java'), hub = rd('native-android/OnlineHub.java'), plug = rd('native-android/LiquidNative.java'), main = rd('src/main.js');

test('errors become one sentence a person can act on', () => {
  assert.deepEqual(splitErr(new Error('auth: The server refused')), { code: 'auth', text: 'The server refused' });
  assert.equal(splitErr('odd text').code, '');
  assert.match(errText('auth', 'x'), /user name or password/); assert.match(errText('unreachable', 'x', 'Home'), /^Home can not be reached/); assert.equal(errText('input', 'Google does not know this API key. Copy it again.'), 'Google does not know this API key. Copy it again.');
});
test('status, progress and result lines', () => {
  const now = 1e12, s = { type: 'jellyfin', on: true, count: 1234, at: now - 5 * 60000 };
  assert.equal(statusText(s, null, now), 'Jellyfin · 1,234 songs · checked 5 minutes ago'); assert.equal(statusText({ ...s, on: false }, null, now), 'Jellyfin · off'); assert.equal(ago(0), 'not read yet');
  assert.equal(progressText({ phase: 'songs', done: 5, total: 2000 }), 'Reading songs… 5 of 2,000');
  assert.equal(doneText({ added: 1, removed: 0, skipped: 2, failed: 0, count: 9 }, 'NAS'), 'NAS: 1 new song, 2 songs in a format the app can not play'); assert.equal(doneText({ count: 0 }, 'NAS'), 'NAS: no songs found');
  assert.equal(proxyText({ on: false }), 'Off - using a direct connection'); assert.equal(proxyText({ on: true, type: 'socks5', host: 'h', port: 1 }), 'SOCKS5 · h:1');
});
test('the quiet check: only servers that are on, due, and not waiting for a sign-in', () => {
  const now = 1e12, o = { type: 'smb', on: true, at: now - 3600000, error: '' }, l = [{ ...o, id: 'a' }, { ...o, id: 'b', on: false }, { ...o, id: 'c', at: now - 1000 }, { ...o, id: 'd', error: 'auth: no' }, { ...o, id: 'files', type: 'files' }, { ...o, id: 'e' }];
  assert.deepEqual(dueForCheck(l, now, { e: now - 1000 }), ['a']);
});
test('Google Drive has its own forms: folder link and sign-in', () => { assert.equal(KINDS.gdrivelink.type, 'gdrive'); assert.equal(formOf({ type: 'gdrive', user: '' }), 'gdrivelink'); assert.equal(formOf({ type: 'gdrive', user: 'id' }), 'gdrive'); assert.equal(formOf({ type: 'smb' }), 'smb'); });
test('songs of a server: own albums, own ids, a place in the folder view', () => {
  const r = (src, srcName, uri, vdir, album, title) => ({ src, srcName, uri, vdir, album, title, artist: 'A', dur: 10, fmt: 'FLAC' });
  setLibrary([r('s1', 'Home', 'content://com.liquid.flacplayer.online/s1/i/77/track.flac', 'A/X', 'X', 'AC/DC'), r('s2', 'NAS', 'content://com.liquid.flacplayer.online/s2/f/A/X/01%20Song.flac', 'A/X', 'X', 'Song'), r('s2', 'NAS', 'content://com.liquid.flacplayer.online/s2/f/tree/x/document/y.flac', 'tree/x/document', 'Y', 'Odd')]);
  assert.equal(tracks.length, 3); assert.equal(albums.filter(a => a.title === 'X').length, 2, 'the same album on two servers stays two albums');
  assert.deepEqual(tracks.map(t => t.path).sort(), ['Home/A/X/AC-DC.flac', 'NAS/A/X/01 Song.flac', 'NAS/tree/x/document/y.flac']); assert.deepEqual(folderEntries('').subs.map(x => x.name), ['Home', 'NAS']);
  const was = tracks.find(t => /01 Song/.test(t.path)), id = was.id, al = was.albumId; setLibrary([r('s2', 'New name', 'content://com.liquid.flacplayer.online/s2/f/A/X/01%20Song.flac', 'A/X', 'X', 'Song')]); assert.equal(tracks[0].id, id, 'renaming the server keeps favourites and playlists'); assert.equal(tracks[0].albumId, al); assert.equal(albumTracks(al).length, 1);
});
test('songs on a server are never written to', () => { assert.match(main, /const canEmbed = t => !!t && [^\n]*split\('\?'\)\[0\]\) && !t\.src;/); assert.match(main, /\$\{t\.src \? '' : set\.tagEdit !== false \? item\('tm-tags'/); assert.match(rd('native-android/OnlineProvider.java'), /if \(!"r"\.equals\(mode\)\) throw/); });
test('passwords: encrypted on the phone, never in an address, never shown or exported', () => {
  assert.match(hub, /AndroidKeyStore/); assert.match(hub, /AES\/GCM\/NoPadding/); for (const k of ['pass', 'token', 'salt', 'plain', 'refresh']) assert.ok(hub.includes('SECRET = Arrays.asList') && new RegExp('SECRET = Arrays\\.asList\\([^)]*"' + k + '"').test(hub), k);
  const view = hub.slice(hub.indexOf('synchronized JSONArray view()'), hub.indexOf('private static boolean local(')); assert.ok(!/unseal|"sec"|"pass"/.test(view)); assert.ok(!/online/i.test(rd('src/settingsio.js')));
  assert.match(core, /X-Goog-Api-Key/); assert.ok(!/addQueryParameter\("key"/.test(core));
});
test('certificates: the phone decides, only a fingerprint the person accepted is let through', () => { assert.match(core, /if \(pinned\(c\[0\]\)\) return;\s*\n\s*sys\.checkServerTrusted\(c, a\);/); assert.match(core, /if \(def\.verify\(host, s\)\) return true;/); });
test('the Android project gets the libraries, the provider and http for home servers', () => { const sh = rd('scripts/install-native.sh'), v = rd('scripts/verify-native-patches.py'); for (const x of ['com.squareup.okhttp3:okhttp:', 'com.hierynomus:smbj:', '.OnlineProvider', 'usesCleartextTraffic']) { assert.ok(sh.includes(x), x); assert.ok(v.includes(x), 'verified: ' + x); } assert.match(sh, /OnlineProvider"[^>]*android:exported="false"/); });
test('every native call answers: they all go through online(), which resolves or rejects', () => { const m = plug.match(/private void online\(final PluginCall call[\s\S]*?\n  }/)[0]; assert.match(m, /call\.resolve\(o\)/); assert.match(m, /catch \(Throwable t\)[\s\S]*call\.reject\(/); });
test('browser preview works without a phone', async () => { const d = demoOnline(), r = await d('Connect', { type: 'jellyfin', url: 'x', user: 'u', pass: 'p' }); assert.equal(r.sources.length, 1); await assert.rejects(d('Connect', { type: 'jellyfin', url: 'x', pass: 'wrong' }), /auth:/); });
test('Windows app: the same calls as the phone, encrypted sign-ins, http only for home servers', () => {
  const pre = rd('desktop/preload.cjs'), on = rd('desktop/lib/online.cjs'); for (const [, m] of plug.matchAll(/public void (online\w+)\(PluginCall/g)) { assert.ok(pre.includes("'" + m + "'"), 'preload: ' + m); assert.match(on, new RegExp('async ' + m + '\\(')); }
  assert.match(on, /safeStorage/); assert.ok(!/isDesktop \?[^\n]*data-sub="online"/.test(main)); assert.match(rd('desktop/lib/engine.cjs'), /emit\('onPlayError', seg\.why\)/);
});
test('Windows server code: the same rules for addresses as the phone', async () => {
  const { createRequire } = await import('node:module'), C = createRequire(import.meta.url)('../desktop/lib/onlinecore.cjs');
  assert.deepEqual(C.addresses('192.168.1.5:8096'), ['http://192.168.1.5:8096', 'https://192.168.1.5:8096']); assert.deepEqual(C.addresses('music.example.com/x/'), ['https://music.example.com/x']); assert.throws(() => C.addresses('ftp://x'), /http/); assert.throws(() => C.addresses(' '), /address/);
});
test('the phone log never holds a password: the bridge does not log calls', () => assert.equal(JSON.parse(rd('capacitor.config.json')).android.loggingBehavior, 'none'));
test('Windows installer is published from the main branch only', () => { for (const f of ['.github/workflows/windows.yml', 'desktop/Windows.yml']) assert.match(rd(f), /head_branch == github\.event\.repository\.default_branch/); });
test('hiding a server never moves its favourites to a song on the phone', async () => {
  const { keyOf } = await import('../src/idrelink.js'); assert.equal(keyOf({ src: 's1', path: 'NAS/A/X/01.flac' }), ''); assert.equal(keyOf({ path: 'A/X/01.flac' }), 'a/x/01.flac');
});
test('a folder the account may not open does not stop the others, and is not a wrong password', () => { assert.deepEqual(splitErr('forbidden: no'), { code: 'forbidden', text: 'no' }); assert.match(core, /if \(d\.isEmpty\(\) \|\| !skippable\(e\)\) throw e;/); assert.match(rd('desktop/lib/online.cjs'), /EACCES\|EPERM\|ENOENT/); });
