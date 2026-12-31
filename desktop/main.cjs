'use strict';
/* Liquid Dark for Windows 10 / 11 (Electron). The same app as on Android: the page (built by Vite into app/) runs unchanged; this file gives it
 *  - the app:// address (the page, and the user's music / covers / pictures under app://local/f/<path>, with seeking for audio),
 *  - the "LiquidNative" backend (lib/backend.cjs, lib/library.cjs, lib/tags.cjs, lib/listendb.cjs) over IPC; the player itself runs in the page (lib/engine.cjs),
 *  - Windows integration: taskbar buttons (previous / play-pause / next), a tray icon, start with Windows, keep playing in the tray when closed (Settings > Windows),
 *    media keys and the Windows media overlay (through the page's Media Session), one window only, its size and place remembered,
 *  - updates: a newer installer on the GitHub release is offered, downloaded, checked (SHA-256) and started. */
const electron = require('electron');
const { app, BrowserWindow, protocol, ipcMain, Tray, Menu, nativeImage, dialog, shell, net } = electron;
const path = require('node:path'), fs = require('node:fs'), fsp = require('node:fs/promises'), crypto = require('node:crypto'), { Readable } = require('node:stream');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.env.LF_NO_SANDBOX === '1') app.commandLine.appendSwitch('no-sandbox');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
if (process.env.LF_DATA_DIR) app.setPath('userData', process.env.LF_DATA_DIR);   // tests use their own data folder
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const dataDir = () => app.getPath('userData');
const APP_DIR = [path.join(__dirname, 'app'), path.join(__dirname, '..', 'dist')].find(d => fs.existsSync(path.join(d, 'index.html')));
const BUILD = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'build-info.json'), 'utf8')); } catch { return {}; } })();
const lines = [];
const log = s => { const l = new Date().toISOString() + ' ' + s; lines.push(l); if (lines.length > 400) lines.shift(); try { fs.appendFileSync(path.join(dataDir(), 'log.txt'), l + '\n'); } catch { } };
let win = null, tray = null, widget = null, quitting = false, np = { title: '', artist: '', playing: false, has: false }, backend = null, online = null, pendingUpd = null;
const deskFile = () => path.join(dataDir(), 'desktop.json');
const DESK_DEF = { followOsMotion: false, trayOnClose: false, startWithWindows: false, startHidden: false, updates: true, widget: false, widgetTop: true, widgetBounds: null };
const desk = () => { try { return { ...DESK_DEF, ...JSON.parse(fs.readFileSync(deskFile(), 'utf8')) }; } catch { return { ...DESK_DEF }; } };
const deskSave = o => { const d = { ...desk(), ...o }; try { fs.writeFileSync(deskFile(), JSON.stringify(d)); } catch { } return d; };
const icon = n => nativeImage.createFromPath(path.join(__dirname, 'build', n));

/* ---------- files the page may read: the music folders, the app's own data, and files the person just picked ---------- */
let picked = new Set();
function allowed(p) {
  const f = path.resolve(p).toLowerCase(), under = d => { const r = path.resolve(d).toLowerCase(); return f === r || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep); };
  return under(dataDir()) || (backend && backend.__folders().some(under)) || (online && online.roots().some(under)) || picked.has(f);
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4',
  '.flac': 'audio/flac', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.wave': 'audio/wav', '.lrc': 'text/plain', '.txt': 'text/plain', '.zip': 'application/zip' };
async function serveFile(file, req) {
  let st; try { st = await fsp.stat(file); } catch { return new Response('not found', { status: 404 }); }
  if (!st.isFile()) return new Response('not found', { status: 404 });
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', size = st.size, range = req.headers.get('range');
  const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (m && size > 0) {
    let a = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]), b = m[1] !== '' && m[2] !== '' ? Number(m[2]) : size - 1;
    if (a >= size || a > b) return new Response(null, { status: 416, headers: { ...head, 'Content-Range': `bytes */${size}` } });
    b = Math.min(b, size - 1);
    return new Response(Readable.toWeb(fs.createReadStream(file, { start: a, end: b })), { status: 206, headers: { ...head, 'Content-Length': String(b - a + 1), 'Content-Range': `bytes ${a}-${b}/${size}` } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...head, 'Content-Length': String(size) } });
}
function setupProtocol() {
  protocol.handle('app', async req => {
    const u = new URL(req.url);
    if (u.pathname.startsWith('/f/')) {
      let f; try { f = Buffer.from(u.pathname.slice(3).split('/')[0], 'base64url').toString('utf8'); } catch { return new Response('bad', { status: 400 }); }
      if (!path.isAbsolute(f) || !allowed(f)) { log('blocked a file outside the music folders: ' + f); return new Response('not allowed', { status: 403 }); }
      return serveFile(f, req);
    }
    if (u.pathname === '/__lf/widget.html') return serveFile(path.join(__dirname, 'widget.html'), req);
    if (u.pathname === '/__lf/stream-worklet.js') return new Response(require('./lib/engine.cjs').WORKLET, { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' } });   // the player's AudioWorklet
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    const f = path.resolve(APP_DIR, rel); if (!f.startsWith(path.resolve(APP_DIR))) return new Response('not allowed', { status: 403 });
    return serveFile(fs.existsSync(f) ? f : path.join(APP_DIR, 'index.html'), req);
  });
}

/* ---------- the window ---------- */
/* v405e: Windows' "Animation effects" switch (Settings > Accessibility > Visual effects) is off on many PCs (performance mode, remote desktop, some laptops);
   Chromium then tells the page "prefers reduced motion" and Liquid Dark turned nearly every animation into a plain fade (the liquid glass lens jumped, pages did
   not slide, the album transitions were gone). The app has its own Reduce Motion switch (Settings), so by default the PC's switch is not followed:
   the page is told "no preference". Settings > Windows > Follow Windows animation effects (followOsMotion) gives Windows the say again. */
function motionFix(wc) {
  const want = process.env.LF_TEST === '1' && process.env.LF_TEST_MOTION ? process.env.LF_TEST_MOTION : desk().followOsMotion ? '' : 'no-preference';
  const apply = () => {
    try {
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
      wc.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: want }] }).catch(e => log('motion: ' + e.message));
    } catch (e) { log('motion: ' + e.message); }
  };
  apply(); wc.on('did-navigate', apply);
  if (process.env.LF_TEST === '1') wc.on('did-finish-load', () => setTimeout(() => wc.executeJavaScript("matchMedia('(prefers-reduced-motion: reduce)').matches + ' ' + document.documentElement.dataset.motion").then(r => log('motion check: ' + r)).catch(() => {}), 2500));
}
function createWindow() {
  let b = {}; try { b = JSON.parse(fs.readFileSync(path.join(dataDir(), 'window.json'), 'utf8')); } catch { }
  win = new BrowserWindow({
    width: b.width || 1280, height: b.height || 820, x: b.x, y: b.y, minWidth: 380, minHeight: 600, backgroundColor: '#000000', title: 'Liquid Dark', icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: false, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  if (b.max) win.maximize();
  motionFix(win.webContents);
  win.once('ready-to-show', () => { if (!(process.argv.includes('--hidden') && desk().startHidden)) win.show(); thumbar(); });
  const save = () => { if (!win || win.isMinimized()) return; const r = win.getNormalBounds(); try { fs.writeFileSync(path.join(dataDir(), 'window.json'), JSON.stringify({ ...r, max: win.isMaximized() })); } catch { } };
  win.on('resize', save); win.on('move', save);
  win.on('close', e => { save(); if (!quitting && desk().trayOnClose && np.has) { e.preventDefault(); win.hide(); trayUpdate(); } });
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.webContents.on('render-process-gone', (e, d) => log('page stopped: ' + d.reason));
  win.loadURL('app://local/index.html');
}
const showWin = () => { if (!win) createWindow(); else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } };
const cmd = c => { if (win) win.webContents.send('lf-cmd', c); };
function thumbar() {
  if (!win || process.platform !== 'win32') return;
  try {
    win.setThumbarButtons(np.has ? [
      { tooltip: 'Previous', icon: icon('t-prev.png'), click: () => cmd('prev') },
      { tooltip: np.playing ? 'Pause' : 'Play', icon: icon(np.playing ? 't-pause.png' : 't-play.png'), click: () => cmd('toggle') },
      { tooltip: 'Next', icon: icon('t-next.png'), click: () => cmd('next') },
    ] : []);
    win.setTitle(np.has && np.title ? `${np.title} · ${np.artist} - Liquid Dark` : 'Liquid Dark');
  } catch (e) { log('thumbar: ' + e.message); }
}
function trayUpdate() {
  try {
    if (!tray) { tray = new Tray(icon('tray.png')); tray.on('click', showWin); }
    tray.setToolTip(np.has && np.title ? `${np.title} - ${np.artist}`.slice(0, 120) : 'Liquid Dark');
    tray.setContextMenu(Menu.buildFromTemplate([
      ...(np.has ? [{ label: (np.title || 'Liquid Dark').slice(0, 60), enabled: false }, { type: 'separator' },
        { label: np.playing ? 'Pause' : 'Play', click: () => cmd('toggle') }, { label: 'Next', click: () => cmd('next') }, { label: 'Previous', click: () => cmd('prev') }, { type: 'separator' }] : []),
      { label: 'Show Liquid Dark', click: showWin }, { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
  } catch (e) { log('tray: ' + e.message); }
}
/* ---------- the desktop widget (v405b): Settings > Windows > Desktop widget ---------- */
function widgetOpen() {
  if (widget && !widget.isDestroyed()) { widget.showInactive(); return; }
  const d = desk(), b = d.widgetBounds || {};
  const { screen } = electron, wa = screen.getPrimaryDisplay().workArea, W = 400, H = 136;
  widget = new BrowserWindow({ width: W, height: H, x: Number.isFinite(b.x) ? b.x : wa.x + wa.width - W - 24, y: Number.isFinite(b.y) ? b.y : wa.y + wa.height - H - 24,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, show: false, hasShadow: false,
    alwaysOnTop: !!d.widgetTop, title: 'Liquid Dark widget', backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'widget-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: true, spellcheck: false } });
  widget.loadURL('app://local/__lf/widget.html');
  widget.once('ready-to-show', () => widget && widget.showInactive());
  widget.on('moved', () => { if (widget) { const r = widget.getBounds(); deskSave({ widgetBounds: { x: r.x, y: r.y } }); } });
  widget.on('closed', () => { widget = null; });
}
function widgetClose() { if (widget && !widget.isDestroyed()) widget.destroy(); widget = null; }
function widgetSend() { if (widget && !widget.isDestroyed()) widget.webContents.send('w-state', np); }
function widgetMenu() {
  const d = desk();
  Menu.buildFromTemplate([
    { label: 'Open Liquid Dark', click: showWin },
    { label: 'Keep on top', type: 'checkbox', checked: !!d.widgetTop, click: m => { deskSave({ widgetTop: m.checked }); if (widget) widget.setAlwaysOnTop(m.checked); } },
    { type: 'separator' },
    { label: 'Close widget', click: () => { deskSave({ widget: false }); widgetClose(); if (win) win.webContents.send('lf-ev', 'onDesk', desk()); } },
  ]).popup({ window: widget || undefined });
}
function applyLogin() { try { const d = desk(); app.setLoginItemSettings({ openAtLogin: !!d.startWithWindows, args: ['--hidden'] }); } catch (e) { log('login item: ' + e.message); } }

/* ---------- updates: a newer installer on the GitHub release "latest" ----------
   v405b: what is found is shown in the app's own update card (the same box as on the phone, with the picture from update-popup-gif-pic/), not a Windows dialog.
   Update now: the installer downloads (progress in the card and on the taskbar button), its SHA-256 is checked, it starts and Liquid Dark closes;
   the installer updates the app in place and opens it again. Your library, playlists, history and settings stay. */
const toPage = (ev, data) => { if (win && !win.isDestroyed()) win.webContents.send('lf-ev', ev, data); };
async function checkUpdate(manual) {
  const repo = BUILD.repo || process.env.LF_TEST_REPO, mine = Number(BUILD.build) || Number(process.env.LF_TEST_BUILD) || 0;   // LF_TEST_*: the update checks only
  if (!repo || !mine) { if (manual) toPage('onDeskUpdate', { dev: true }); return { state: 'dev' }; }
  if (!desk().updates && !manual) return { state: 'off' };
  try {
    const api = process.env.LF_TEST === '1' && process.env.LF_TEST_UPDATE_API ? process.env.LF_TEST_UPDATE_API : `https://api.github.com/repos/${repo}/releases/tags/latest`;
    const r = await net.fetch(api, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'liquid-dark-desktop' } });
    if (!r.ok) throw new Error('GitHub answered ' + r.status);
    const j = await r.json(), assets = j.assets || [];
    let best = null; for (const a of assets) { const m = /^Liquid-Dark-Setup-(\d{10})\.exe$/.exec(a.name); if (m && Number(m[1]) > mine && (!best || Number(m[1]) > best.build)) best = { build: Number(m[1]), a }; }
    if (!best) { if (manual) toPage('onDeskUpdate', { none: true }); return { state: 'none' }; }
    if (!pendingUpd || pendingUpd.build !== best.build) pendingUpd = { ...best, sha: assets.find(a => a.name === best.a.name + '.sha256') || null };
    toPage('onDeskUpdate', { found: true, build: best.build, size: best.a.size || 0, manual: !!manual });
    downloadUpdate();   // like the phone: the download starts by itself
    return { state: 'found', build: best.build };
  } catch (e) { log('update: ' + e.message); if (manual) toPage('onDeskUpdate', { failed: true, message: e.message }); return { state: 'error', message: e.message }; }
}
/* v405f (owner: "make sure windows one gets auto updates like the phone one too"): the same flow as the phone. Found -> the update downloads by itself in
   the background (progress in the card and on the taskbar button), its SHA-256 is checked -> "Update ready" with Install (no Later, like the phone;
   Retry download if it failed). Install runs the installer SILENTLY (/S: no wizard, same folder) with --force-run, so Liquid Dark opens again by itself. */
let dl = null;   // { build, file, done, busy }
async function downloadUpdate() {
  const best = pendingUpd; if (!best) return;
  if (dl && dl.build === best.build && (dl.busy || dl.done)) { if (dl.done) toPage('onDeskUpdate', { ready: true, build: best.build }); return; }
  dl = { build: best.build, file: path.join(app.getPath('temp'), best.a.name), done: false, busy: true };
  try {
    const res = await net.fetch(best.a.browser_download_url);
    if (!res.ok) throw new Error('download failed: ' + res.status);
    const total = Number(res.headers.get('content-length')) || best.a.size || 0, h = crypto.createHash('sha256'), f = fs.createWriteStream(dl.file); let got = 0, lastPct = -1;
    for await (const chunk of res.body) {
      const b = Buffer.from(chunk); h.update(b); if (!f.write(b)) await new Promise(r2 => f.once('drain', r2)); got += b.length;
      const pct = total ? Math.floor(100 * got / total) : 0; if (pct !== lastPct) { lastPct = pct; toPage('onDeskUpdate', { progress: pct }); if (win) win.setProgressBar(got / (total || got)); }
    }
    await new Promise(r2 => f.end(r2)); if (win) win.setProgressBar(-1);
    if (best.sha) { const want = (await (await net.fetch(best.sha.browser_download_url)).text()).trim().split(/\s+/)[0].toLowerCase(); if (want && want !== h.digest('hex')) throw new Error('the download is damaged (checksum)'); }
    dl.done = true; dl.busy = false;
    toPage('onDeskUpdate', { ready: true, build: best.build });
  } catch (e) { log('update: ' + e.message); if (win) win.setProgressBar(-1); dl = null; toPage('onDeskUpdate', { error: e.message }); }
}
let installing = false;
async function installUpdate() {
  if (installing) return { busy: true };
  if (!dl || !dl.done) { downloadUpdate(); return { downloading: true }; }
  installing = true;
  try {
    toPage('onDeskUpdate', { installing: true });
    const args = ['--updated', '/S', '--force-run'];   // what electron-updater itself passes: update mode, NSIS silent install into the same folder, then start Liquid Dark again
    if (process.env.LF_TEST === '1' && process.env.LF_TEST_NO_INSTALL === '1') { log('update: test, not installing ' + dl.file + ' ' + args.join(' ')); return { ok: true, test: dl.file, args }; }
    await new Promise((res, rej) => { const c = require('node:child_process').spawn(dl.file, args, { detached: true, stdio: 'ignore' }); c.once('error', rej); c.once('spawn', () => { c.unref(); res(); }); });
    setTimeout(() => { quitting = true; app.quit(); }, 600);
    return { ok: true };
  } catch (e) { log('update: ' + e.message); toPage('onDeskUpdate', { error: e.message }); throw e; }
  finally { installing = false; }
}

/* ---------- start ---------- */
app.on('second-instance', showWin);
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (!(desk().trayOnClose && np.has && tray) || quitting) app.quit(); });
app.whenReady().then(() => {
  fs.mkdirSync(dataDir(), { recursive: true });
  app.setAppUserModelId('com.liquid.dark.desktop');
  const emit = (ev, data) => { if (win && !win.isDestroyed()) win.webContents.send('lf-ev', ev, data); };
  const library = require('./lib/library.cjs').create({ dataDir: dataDir(), emit, log });
  if (process.env.LF_TEST === '1' && process.platform === 'linux') electron.safeStorage.setUsePlainTextEncryption(true);   // the checks on Linux only: no key store there
  online = require('./lib/online.cjs').create({ dataDir: dataDir(), electron, emit, log, library, getWindow: () => win });   // online library: Jellyfin, Navidrome, WebDAV, shared folders, Google Drive
  if (process.env.LF_TEST === '1' && process.env.LF_TEST_DRIVE) Object.assign(require('./lib/onlinecore.cjs').G, { api: process.env.LF_TEST_DRIVE, token: process.env.LF_TEST_DRIVE + '/token' });   // tests only: a pretend Google Drive
  const tags = require('./lib/tags.cjs').create({ dataDir: dataDir(), library, log });
  const db = require('./lib/listendb.cjs').open(path.join(dataDir(), 'listening.db'));
  try { db.repairOpen(); } catch (e) { log('history repair: ' + e.message); }
  backend = require('./lib/backend.cjs').create({ dataDir: dataDir(), electron, library, tags, db, emit, log, online, logLines: () => lines.slice(), getWindow: () => win, allowFile: f => { if (f === null) picked = new Set(); else picked.add(path.resolve(f).toLowerCase()); } });
  backend.__folders = () => library.folders();
  if (process.env.LF_TEST_FOLDERS) library.setFolders(process.env.LF_TEST_FOLDERS.split(path.delimiter).filter(Boolean));   // tests only: no folder dialog
  ipcMain.handle('lf', async (e, name, args) => {
    const fn = backend[name]; if (typeof fn !== 'function') return { __err: 'unknown call ' + name };
    try { return { __ok: (await fn(args || {})) ?? null }; } catch (err) { const msg = (err && err.message) || String(err); if (msg !== 'cancelled' && msg !== 'busy') log(name + ' failed: ' + msg); return { __err: msg }; }
  });
  const pcm = require('./lib/pcm.cjs').create({ log, allowed, durOf: f => library.durOf(f), online, send: (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); } });
  const safe = fn => async (e, a) => { try { return await fn(a || {}); } catch (err) { return { __err: (err && err.message) || String(err) }; } };
  ipcMain.handle('pcm-open', safe(a => pcm.open(a)));
  ipcMain.handle('pcm-edges', safe(a => pcm.edges(a)));
  ipcMain.handle('pcm-vocal', safe(a => pcm.vocal(a)));
  ipcMain.handle('pcm-dur', safe(a => pcm.duration(a)));
  const cast = require('./lib/cast.cjs').create({ log, dataDir: dataDir(), allowed, ffmpeg: pcm.ffmpeg, onStatus: s => { if (win && !win.isDestroyed()) win.webContents.send('cast-status', s); } });
  const { fileOf } = require('./lib/paths.cjs'), { isOnline } = require('./lib/online.cjs');
  ipcMain.handle('cast-scan', safe(async () => ({ devices: await cast.scan() })));
  ipcMain.handle('cast-connect', safe(a => cast.connect(a.id)));
  ipcMain.handle('cast-load', safe(async a => cast.load({ ...a, file: isOnline(a.uri) ? await online.wholeFile(a.uri) : fileOf(a.uri) || a.uri, cover: a.cover ? (fileOf(a.cover) || a.cover) : '' })));
  ipcMain.handle('cast-play', safe(() => cast.play()));
  ipcMain.handle('cast-pause', safe(() => cast.pause()));
  ipcMain.handle('cast-seek', safe(a => cast.seek(a.sec)));
  ipcMain.handle('cast-stop', safe(() => cast.stop()));
  ipcMain.handle('cast-volume', safe(a => cast.setVolume(+a.level)));
  ipcMain.handle('cast-fade', safe(a => cast.fade(+a.k)));
  app.on('before-quit', () => cast.close());
  ipcMain.on('pcm-flow', (e, a) => pcm.flow(a || {}));
  ipcMain.on('pcm-close', (e, a) => pcm.close(a || {}));
  ipcMain.on('pcm-close-all', () => pcm.closeAll());
  app.on('before-quit', () => pcm.closeAll());
  ipcMain.on('np', (e, s) => { const was = np.title + '|' + np.playing + '|' + np.has; np = { ...np, ...s }; if (was !== np.title + '|' + np.playing + '|' + np.has) { thumbar(); if (tray || desk().trayOnClose) trayUpdate(); if (win && !win.isDestroyed()) win.setTitle(np.has && np.title ? `${np.title}${np.artist ? ' · ' + np.artist : ''} — Liquid Dark` : 'Liquid Dark'); } widgetSend(); });   // v405g: the song in the window title (taskbar, Alt+Tab)
  ipcMain.on('w-ready', widgetSend);
  ipcMain.on('w-cmd', (e, c) => { if (['toggle', 'next', 'prev'].includes(c)) cmd(c); });
  ipcMain.on('w-open', showWin);
  ipcMain.on('w-menu', widgetMenu);
  ipcMain.on('log', (e, s) => log('page: ' + s));
  ipcMain.handle('desk-get', () => ({ ...desk(), version: app.getVersion(), build: BUILD.build || 0, platform: process.platform }));
  ipcMain.handle('desk-set', (e, o) => {
    const d = deskSave(o || {}); applyLogin(); if (d.trayOnClose) trayUpdate(); else if (tray) { tray.destroy(); tray = null; }
    if (d.widget) widgetOpen(); else widgetClose(); if (widget) widget.setAlwaysOnTop(!!d.widgetTop);
    if (o && 'followOsMotion' in o && win) motionFix(win.webContents);
    return d;
  });
  ipcMain.handle('desk-update', () => checkUpdate(true));
  ipcMain.handle('desk-install', () => installUpdate());
  ipcMain.on('desk-vol-get', e => { e.returnValue = desk().volume || { v: 1, muted: false }; });   // v405g: the app's volume, kept between starts
  let volT = 0, volLast = null; ipcMain.on('desk-vol', (e, o) => { volLast = { v: Math.max(0, Math.min(1, +o.v || 0)), muted: !!o.muted }; clearTimeout(volT); volT = setTimeout(() => deskSave({ volume: volLast }), 150); });
  /* v405g: files / folders dropped on the window (preload.cjs): folders join the music folders; songs inside them are answered with their uri so the page can play them */
  ipcMain.handle('desk-drop', (e, { paths = [] } = {}) => require('./lib/drop.cjs').dropPaths(paths, library));
  ipcMain.handle('desk-retry', () => { dl = null; downloadUpdate(); return {}; });
  ipcMain.handle('desk-open', (e, what) => { if (what === 'data') shell.openPath(dataDir()); if (what === 'log') shell.openPath(path.join(dataDir(), 'log.txt')); return true; });
  setupProtocol();
  try { electron.session.defaultSession.setPermissionCheckHandler((wc, perm) => perm === 'media' || perm === 'speaker-selection' || perm === 'clipboard-sanitized-write'); } catch { }   // the names of the speakers (Settings > the speaker button)
  createWindow();
  if (desk().trayOnClose) trayUpdate();
  if (desk().widget) widgetOpen();
  applyLogin();
  setTimeout(() => checkUpdate(false), 15000); setInterval(() => checkUpdate(false), 6 * 3600 * 1000);
  let lastFocusCheck = Date.now();   // like the phone when it comes back to the front: coming back to the window checks again (at most every 30 minutes)
  win.on('focus', () => { if (Date.now() - lastFocusCheck > 30 * 60000) { lastFocusCheck = Date.now(); checkUpdate(false); } });
  log('started ' + app.getVersion() + ' build ' + (BUILD.build || 'dev'));
});
