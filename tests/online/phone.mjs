// The online library on a REAL Android (emulator): drives the app's own page through its WebView and checks that servers connect, songs play, seek, show lyrics and covers.
// Needs: adb + a running emulator, the APK installed, servers.sh and proxy.py running on this computer (10.0.2.2 seen from the emulator).
import { execFileSync, execSync } from 'node:child_process';
const PKG = 'com.liquid.flacplayer', adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 }), sh = c => adb('shell', c), wait = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, bad = 0; const t = (c, m) => { c ? ok++ : bad++; console.log((c ? 'ok    ' : 'FAIL  ') + m); if (!c) try { console.log('   on the screen: ' + sh('dumpsys activity activities | grep -m1 topResumedActivity').trim()); } catch { } return c; };
let ws, seq = 0, open = new Map();
async function attach() {
  for (let i = 0; i < 60; i++) { try {
    const pid = sh(`pidof ${PKG}`).trim(); adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
    const l = await (await fetch('http://127.0.0.1:9333/json')).json(), pg = l.find(x => x.type === 'page' && /localhost/.test(x.url)); if (!pg) throw 0;
    ws = new WebSocket(pg.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); ws.onmessage = e => { const m = JSON.parse(e.data), f = open.get(m.id); if (f) { open.delete(m.id); f(m); } };
    if (await js('!!(window.Capacitor && document.querySelector("#main"))')) { await js(`(() => { const P = Capacitor.Plugins.LiquidNative || Capacitor.registerPlugin('LiquidNative'); window.P = P; window.E = { pos: 0, err: null }; P.addListener('onProgress', e => { E.pos = e.pos; }); P.addListener('onPlayError', e => { E.err = e; }); return 1; })()`); return; }
  } catch { } await wait(1000); if (i % 15 === 14) try { sh(`am start -n ${PKG}/.MainActivity`); } catch { } }   // a phone that is still starting up can lose the first one
  try { console.log('pid ' + sh(`pidof ${PKG} || true`), sh('dumpsys package com.google.android.webview | grep versionName | head -2'), sh('dumpsys activity activities | grep -m3 -i resumed'), sh('cat /proc/net/unix | grep -i devtools || true')); } catch (e) { console.log(String(e).slice(0, 300)); }
  try { console.log((await (await fetch('http://127.0.0.1:9333/json')).text()).slice(0, 800)); } catch (e) { console.log('devtools: ' + e.message); } console.log(adb('logcat', '-d').split('\n').filter(l => /AndroidRuntime|flacplayer|chromium|LiquidNative|Capacitor/.test(l)).slice(-60).join('\n'));
  throw new Error('the page never came up');
}
const js = async x => { const id = ++seq; const p = new Promise(r => open.set(id, r)); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: x, awaitPromise: true, returnByValue: true } })); const m = await Promise.race([p, wait(90000).then(() => ({ result: { exceptionDetails: 'timeout' } }))]), r = m.result; if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception ? r.exceptionDetails.exception.description || r.exceptionDetails.exception.value : r.exceptionDetails).slice(0, 400)); return r.result.value; };
const call = (m, a = {}) => js(`P.${m}(${JSON.stringify(a)}).then(x => JSON.stringify(x))`).then(x => JSON.parse(x || '{}')), fails = (m, a) => call(m, a).then(() => 'no error', e => e.message);
const until = async (f, ms = 20000) => { const e = Date.now() + ms; while (Date.now() < e) { const v = await f(); if (v) return v; await wait(250); } return null; };
const start = async () => { sh(`am start -n ${PKG}/.MainActivity`); await attach(); await wait(3000); };
const click = s => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(s)})].find(x => !x.closest('.tabbar')); if (!e) throw new Error('nothing to tap: ' + ${JSON.stringify(s)}); e.click(); return 1; })()`);
const fill = (id, v) => js(`(document.getElementById('${id}').value = ${JSON.stringify(v)}, 1)`), text = s => js(`(document.querySelector(${JSON.stringify(s)}) || {}).innerText || ''`);
const item = x => ({ id: x.uri, uri: x.uri, title: x.title, artist: x.artist, album: x.album, albumArtist: x.albumArtist || '', no: 1, cover: x.cover || '' });
const songs = async sid => (await call('getLibrary')).tracks.filter(x => x.src === sid);
/** The app's own permission questions may have opened a settings screen: back to the app, as a person would. */
const front = async () => { for (let i = 0; i < 6 && !/flacplayer/.test(sh('dumpsys activity activities | grep -m1 -i resumedActivity')); i++) { sh(i % 2 ? `am start -n ${PKG}/.MainActivity` : 'input keyevent KEYCODE_BACK'); await wait(1500); } };
const quiet = async () => { await front(); await call('pause'); await wait(700); await js('(E.pos = 0, E.err = null, 1)'); };   // the song before must not speak any more
async function plays(x, label) {
  await quiet();
  await js('(E.pos = 0, E.err = null, 1)'); await call('play', { items: [item(x)], index: 0 }); const a = await until(() => js('E.pos > 1.5 && E.pos < 12'), 25000); let b = null;
  if (a) { const to = Math.floor(x.dur * .7); await call('seek', { sec: to }); b = await until(() => js(`E.pos > ${to + 1} && E.pos < ${to + 9}`), 20000); }
  return t(a && b, `${label}: plays and jumps to 70 %${a ? '' : ' (no sound)'}${a && b ? '' : ' ' + JSON.stringify(await js('E')) + ' dur ' + x.dur}`);
}

for (const p of ['MANAGE_EXTERNAL_STORAGE', 'POST_NOTIFICATION']) try { sh(`appops set ${PKG} ${p} allow`); } catch { } try { sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); } catch { }
adb('logcat', '-c'); await start(); const sdk = +sh('getprop ro.build.version.sdk'); console.log('Android API', sdk);
// 1. Jellyfin through the page itself, like a person
await click('[data-act="settings"]'); await wait(500); await click('[data-act="setsub"][data-sub="online"]'); await wait(800);
await click('[data-act="onl-add"][data-kind="jellyfin"]'); await fill('onl-url', '10.0.2.2:8096'); await fill('onl-user', 'ann'); await fill('onl-pass', 'nope'); await click('[data-act="onl-connect"]');
t(await until(async () => /Wrong user name/.test(await text('#onlmsg'))), 'page: wrong password is said'); await fill('onl-pass', 'p@ss wörd'); await click('[data-act="onl-connect"]');
t(await until(async () => /songs · checked just now/.test(await text('.screen.sub')), 60000), 'page: Jellyfin connected: ' + (await text('.screen.sub')).slice(0, 90).replace(/\n/g, ' '));
const S = {}; S.Jellyfin = (await call('onlineState')).sources[0].id;
// 2. the others through the same calls the page makes
const D = { url: 'https://drive.google.com/drive/folders/FOLDER_ROOT_1', user: '', pass: 'KEY' };
for (const [n, a] of Object.entries({ Navidrome: { type: 'subsonic', url: '10.0.2.2:4533', user: 'ann', pass: 'p@ss wörd' }, 'WebDAV digest': { type: 'webdav', url: 'http://10.0.2.2:8081', user: 'ann', pass: 'p@ss wörd' }, 'WebDAV basic': { type: 'webdav', url: 'http://10.0.2.2:8082/', user: 'ann', pass: 'p@ssword' }, 'Shared folder': { type: 'smb', url: '10.0.2.2/Music', user: 'ann', pass: 'p@ssword' }, 'Shared folder guest': { type: 'smb', url: 'smb://10.0.2.2/Public', user: '', pass: '' } })) {
  try { S[n] = (await call('onlineConnect', a)).id; const r = (await call('onlineSync', { id: S[n] })).result; t(r.count >= 9 && !r.failed, `${n}: read ${JSON.stringify(r)}`); } catch (e) { t(false, `${n}: ${e.message}`); }
}
const g = await fails('onlineConnect', { type: 'gdrive', ...D }); t(/input: .*API key/.test(g), 'Google Drive answers the phone (wrong key): ' + g);
// 3. every song of every server
for (const [n, id] of Object.entries(S)) {
  await front();
  const l = await songs(id); t(l.length >= 9, `${n}: ${l.length} songs in the library`); t(l.filter(x => x.cover).length >= 8, `${n}: covers ${l.filter(x => x.cover).length}`);
  const u = l.find(x => /cödé/.test(x.title)); t(u && u.artist.includes('Kira Vale') && u.album === 'Aftergløw #1', `${n}: odd letters and tags ${u && u.title}`);
  const lo = l.find(x => x.title === 'Long One'); if (lo) { const y = await call('getLyrics', { uri: lo.uri, lrc: lo.lrc || '' }); t(/\[00:01\.00\]Red tail lamps/.test(y.text), `${n}: lyrics`); const i = await call('getSongInfo', { uri: lo.uri, lrc: '' }); t(i.tech && Math.round(i.tech.dur || i.tech.samples / i.tech.rate) === 300, `${n}: song info`); }
  const all = n === 'Jellyfin' || n === 'Shared folder' || n === 'WebDAV digest', pick = all ? l : l.filter(x => ['FLAC', 'MP3'].includes(x.fmt)).slice(0, 2); for (const x of pick) await plays(x, `${n}: ${x.title} (${x.fmt})`);
}
// 4. one tap in the app's own song list
await js(`document.querySelectorAll('.tabbar [data-tab]').length`); const row = await js(`(() => { const e = document.querySelector('#main [data-act="play"]'); if (e) { E.pos = 0; e.click(); } return !!e; })()`); if (row) t(await until(() => js('E.pos > 1')), 'a tap on a song in the app plays it');
// 5. the proxy, both kinds, with a login
const jl = (await songs(S.Jellyfin)).find(x => x.title === 'Song in mp3');
for (const type of ['http', 'socks5']) { await call('onlineProxy', { on: true, type, host: '10.0.2.2', port: 3128, user: 'u', pass: 'p' }); const h = await fails('onlineProxyTest'); t(h === 'no error', `${type} proxy: test (${h})`); await plays(jl, `${type} proxy`); await call('onlineProxy', { on: true, type, host: '10.0.2.2', port: 3128, user: 'u', pass: 'bad' }); t(/proxy|unreachable/.test(await fails('onlineProxyTest')), `${type} proxy: wrong password is refused`); }
await call('onlineProxy', { on: false, type: 'http', host: '', port: 0, user: '', pass: '' });
// 6. the server goes away for a moment, then for good
const long = (await songs(S.Navidrome)).find(x => x.title === 'Long One'); await quiet(); await call('play', { items: [item(long)], index: 0 }); await until(() => js('E.pos > 1')); execSync('docker pause nd'); await wait(6000); execSync('docker unpause nd'); const p0 = await js('E.pos'); t(await until(() => js(`E.pos > ${p0} + 2`)), 'a short cut in the connection does not stop the song');
execSync('docker stop -t 1 nd'); await call('seek', { sec: 290 }); await js('(E.err = null, 1)'); const nv = (await songs(S.Navidrome)).find(x => x.title === 'Song in wav'); await call('play', { items: [item(nv)], index: 0 }); const er = await until(() => js('E.err && JSON.stringify(E.err)'), 80000); t(er && /unreachable/.test(er), 'server off: the app says so: ' + er);
t(/unreachable/.test(await fails('onlineSync', { id: S.Navidrome })), 'server off: check says so'); t((await songs(S.Navidrome)).length >= 9, 'server off: its songs stay in the library'); execSync('docker start nd'); await wait(6000); await js('(E.pos = 0, 1)'); await call('resume'); t(await until(() => js('E.pos > 1'), 30000), 'server back: play goes on');
// 6b. the person leaves the app: Android 15 cuts the internet of an app that is not on the screen
{ const a = { type: 'webdav', url: 'http://10.0.2.2:8081', user: 'ann', pass: 'p@ss wörd' }; await quiet(); await call('onlineRemove', { id: S['WebDAV digest'] }); await call('onlineConnect', a); execSync('docker pause dav'); await js(`(window.G = null, P.onlineSync({ id: '${S['WebDAV digest']}' }).then(r => { G = JSON.stringify(r.result); }, e => { G = String(e.message); }), 1)`); await wait(5000); sh('input keyevent KEYCODE_HOME'); await wait(9000); execSync('docker unpause dav');
  const inBg = await until(() => js('G').catch(() => null), 40000); t(/"count":9/.test(inBg || ''), 'the reading goes on while the app is not on the screen: ' + inBg); sh(`am start -n ${PKG}/.MainActivity`); const g = await until(() => js('G'), 40000); t(g && /"count":9/.test(g) && /"failed":0/.test(g), 'left the app while a server is read: ' + g);
  const x = (await songs(S.Jellyfin)).find(y => y.title === 'Long One'); sh('input keyevent KEYCODE_HOME'); await wait(20000); await js(`(window.G = null, P.getLyrics({ uri: ${JSON.stringify(x.uri)}, lrc: '' }).then(r => { G = 'text ' + r.text; }, e => { G = String(e.message); }), 1)`).catch(() => {}); await wait(3000); console.log('away for 20 s: ' + await js('G').catch(() => 'asleep')); sh(`am start -n ${PKG}/.MainActivity`); const y = await until(() => js('G').catch(() => null), 60000); t(/Red tail lamps/.test(y || ''), 'asked while away, answered when back: ' + String(y).slice(0, 80)); }
// 7. closed and opened again: everything is still there, the saved sign-in works
sh(`am force-stop ${PKG}`); await start(); t((await songs(S.Jellyfin)).length >= 9, 'after a restart the songs are there'); for (const n of ['Jellyfin', 'Shared folder', 'WebDAV digest']) await plays((await songs(S[n])).find(x => x.fmt === 'FLAC'), `after a restart, ${n}`);
const again = (await call('onlineSync', { id: S['WebDAV digest'] })).result; t(again.added === 0 && again.removed === 0, 'second check finds nothing new');
let conf = ''; try { conf = sh(`run-as ${PKG} cat files/online/sources.json`); } catch { } t(conf && !/p@ss/.test(conf), 'no readable password on the phone'); let logs = ''; for (let i = 0; i < 3 && !logs; i++) try { logs = adb('logcat', '-d'); } catch { await wait(2000); } t(logs && !/p@ss|FATAL EXCEPTION/.test(logs), 'no password and no crash in the log');
// 8. Android's file picker (what Google Drive uses)
try {
  sh('mkdir -p /sdcard/Download'); adb('push', 'music/Mira Sol/Glass Hours/02 Track mp3.mp3', '/sdcard/Download/drivesong.mp3'); sh('am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/drivesong.mp3'); await front();
  await js(`(window.R = null, P.onlineAddFiles({}).then(r => { R = r.result; }, e => { R = { e: String(e.message || e) }; }), 1)`); await wait(4000);
  const tap = re => { sh('uiautomator dump /sdcard/u.xml'); const x = sh('cat /sdcard/u.xml'), m = [...x.matchAll(/<node [^>]*>/g)].map(q => q[0]).find(q => re.test(q)); if (!m) return false; const b = m.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number); sh(`input tap ${(b[0] + b[2]) >> 1} ${(b[1] + b[3]) >> 1}`); return true; };
  const seen = () => [...sh('cat /sdcard/u.xml').matchAll(/(?:text|content-desc)="([^"]+)"/g)].map(m => m[1]).join(' | ').slice(0, 600);
  if (!tap(/text="drivesong/)) { console.log('picker shows: ' + seen()); tap(/Show roots/); await wait(1500); tap(/text="Downloads"/); await wait(2000); tap(/text="drivesong/); } let r = await until(() => js('R && JSON.stringify(R)'), 6000); if (!r) { sh('uiautomator dump /sdcard/u.xml'); console.log('picker shows: ' + seen()); tap(/text="(SELECT|Select|OPEN|Open)"/); r = await until(() => js('R && JSON.stringify(R)'), 12000); } t(r && /"added":1/.test(r), 'file picker: ' + r); await plays((await songs('files'))[0], 'a picked song');
} catch (e) { t(false, 'file picker: ' + e.message); }
// 9. removing
for (const id of Object.values(S)) await call('onlineRemove', { id }); t((await call('getLibrary')).tracks.length === 1, 'removed servers leave the library, the picked song stays');
if (bad) console.log(adb('logcat', '-d').split('\n').filter(l => / [WEF] LiquidNative|AndroidRuntime|avc: denied.*fuse|ExoPlayerImplInternal/.test(l)).slice(-150).join('\n'));
console.log(`${ok} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
