'use strict';
/* Liquid Dark for Windows: everything of the Android plugin (native-android/LiquidNative.java) that is not the player, in the main process.
 * Each method takes the same object and resolves the same answer as on Android, so src/native.js needs no changes beyond "use this instead".
 * Android-only things (home-screen widgets, battery / accessibility pages, notification permission, Android Auto, Chromecast, APK updates) answer
 * the way a phone that already allows them would, or say "not on Windows" where the app shows an error. */
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { fileOf } = require('./paths.cjs');
const { isOnline } = require('./online.cjs');

function create({ dataDir, electron, library, tags, db, emit, log, logLines, getWindow, allowFile, online }) {
  const net = u => !!online && isOnline(u), withNet = r => (online ? { ...r, tracks: [...r.tracks, ...online.tracks()] } : r);   // online library: the servers' songs come with the PC's own
  const { dialog, shell, clipboard, nativeImage } = electron;
  const P = (...a) => path.join(dataDir, ...a);
  for (const d of ['json', 'lfpics', 'canvas', 'stage', 'vocal', 'shared']) fs.mkdirSync(P(d), { recursive: true });
  const readJ = f => JSON.parse(fs.readFileSync(f, 'utf8'));
  const writeJ = (f, v) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, f); };
  const win = () => getWindow();
  const cancelled = () => { const e = new Error('cancelled'); e.code = 'cancelled'; return e; };
  const okName = n => typeof n === 'string' && /^[a-z0-9_-]{1,40}$/i.test(n);
  const picOk = n => typeof n === 'string' && /^[a-z0-9]{1,120}$/.test(n);
  const extOk = e => typeof e === 'string' && /^[a-z0-9]{1,8}$/i.test(e);
  const picFind = name => { try { const f = fs.readdirSync(P('lfpics')).find(n => n.startsWith(name + '.') && !n.endsWith('.part')); return f ? P('lfpics', f) : null; } catch { return null; } };
  const picDrop = (name, keep) => { try { for (const n of fs.readdirSync(P('lfpics'))) if (n.startsWith(name + '.') && n !== keep) fs.unlinkSync(P('lfpics', n)); } catch { } };
  const staged = new Map();   // saveFile pieces: id -> temp path

  const m = {
    /* ---------- music folder + library ---------- */
    async pickFolder() {
      const r = await dialog.showOpenDialog(win(), { title: 'Choose your music folder (you can pick more than one)', properties: ['openDirectory', 'multiSelections'] });
      if (r.canceled || !r.filePaths.length) throw cancelled();
      library.setFolders(r.filePaths); return { uri: r.filePaths[0], folders: r.filePaths };
    },
    async getLibrary() { return withNet(library.getLibrary()); },
    async scan(o = {}) { return withNet(await library.scan(o)); },
    async allFilesStatus() { return { granted: true }; }, async requestAllFiles() { return { granted: true }; },
    async allowWrite() { return {}; },
    async setAutoLibrary() { return {}; },
    /* ---------- playlists + small JSON files ---------- */
    async getPlaylists() {
      for (const f of [P('playlists.json'), P('playlists.bak')]) { try { const j = readJ(f); if (Array.isArray(j.playlists)) return { playlists: j.playlists }; } catch { } }
      return { playlists: [] };
    },
    async savePlaylists({ playlists = [] } = {}) { try { if (fs.existsSync(P('playlists.json'))) fs.copyFileSync(P('playlists.json'), P('playlists.bak')); } catch { } writeJ(P('playlists.json'), { playlists }); return {}; },
    async readJson({ name }) { if (!okName(name)) throw new Error('bad name'); const f = P('json', name + '.json'); if (!fs.existsSync(f)) return {}; try { return { data: readJ(f) }; } catch { throw new Error('could not read ' + name + ': the file is there but unreadable'); } },
    async writeJson({ name, data }) { if (!okName(name)) throw new Error('bad name'); writeJ(P('json', name + '.json'), data === undefined ? null : data); return {}; },
    /* ---------- counted plays + listening history (the player writes them, see engine.cjs) ---------- */
    async takePlays() { try { return { plays: readJ(P('plays.json')) }; } catch { return { plays: [] }; } },
    async ackPlays({ all = false, plays = [] } = {}) {
      if (all) { writeJ(P('plays.json'), []); return {}; }
      let cur = []; try { cur = readJ(P('plays.json')); } catch { }
      const done = new Set(plays.map(p => p.id + '|' + p.ts)); writeJ(P('plays.json'), cur.filter(p => !done.has(p.id + '|' + p.ts))); return {};
    },
    async getListens({ from = 0, to = 4e15 } = {}) { return { segs: db.query(from, to) }; },
    async getListenDays() { return { days: db.days() }; },
    async getListenSeen({ before = 4e15 } = {}) { return { seen: db.seen(before) }; },
    async clearListens(o = {}) { return { removed: db.clear(o.from ?? null, o.to ?? null, Array.isArray(o.ids) ? o.ids : null) }; },
    async importListens({ rows = [] } = {}) { return { added: db.importRows(rows) }; },
    /* ---------- your own pictures / GIFs / videos (src/picmirror.js) ---------- */
    async putPic({ name, ext = 'bin', base64 = '', append = false, done = false } = {}) {
      if (!picOk(name) || !extOk(ext)) throw new Error('bad name');
      const part = P('lfpics', name + '.' + ext + '.part'), b = Buffer.from(base64, 'base64');
      if (append) await fsp.appendFile(part, b); else await fsp.writeFile(part, b);
      if (done) { const fin = P('lfpics', name + '.' + ext); await fsp.rename(part, fin); picDrop(name, name + '.' + ext); return { path: fin }; }
      return {};
    },
    async picPath({ name }) { if (!picOk(name)) throw new Error('bad name'); const f = picFind(name); return f ? { path: f } : {}; },
    async delPic({ name }) { if (!picOk(name)) throw new Error('bad name'); picDrop(name, ''); return {}; },
    async listPics() {
      const names = [], files = [];
      for (const n of fs.readdirSync(P('lfpics'))) { const f = P('lfpics', n); if (n.endsWith('.part')) { try { if (Date.now() - fs.statSync(f).mtimeMs > 864e5) fs.unlinkSync(f); } catch { } continue; } const i = n.lastIndexOf('.'); if (i > 0) { names.push(n.slice(0, i)); files.push({ n: n.slice(0, i), p: f }); } }
      return { names, files };
    },
    /* ---------- Canvas (a short looping video / GIF per song or album) ---------- */
    async getCanvas() { for (const f of [P('canvas.json'), P('canvas.bak')]) { try { return { map: readJ(f) || {} }; } catch { } } return { map: {} }; },
    async saveCanvas({ map = {} } = {}) {
      try { if (fs.existsSync(P('canvas.json'))) fs.copyFileSync(P('canvas.json'), P('canvas.bak')); } catch { }
      writeJ(P('canvas.json'), map);
      const keep = new Set(Object.values(map).map(v => path.resolve(String(v))));
      for (const n of fs.readdirSync(P('canvas'))) { const f = path.resolve(P('canvas', n)); if (!keep.has(f)) { try { fs.unlinkSync(f); } catch { } } }
      return {};
    },
    async pickMedia() {
      const r = await dialog.showOpenDialog(win(), { title: 'Choose a video, GIF or picture', properties: ['openFile'], filters: [{ name: 'Videos, GIFs and pictures', extensions: ['mp4', 'webm', 'mov', 'm4v', 'gif', 'webp', 'png', 'jpg', 'jpeg'] }] });
      if (r.canceled || !r.filePaths.length) throw cancelled();
      const src = r.filePaths[0], ext = path.extname(src).toLowerCase() || '.bin', out = P('canvas', 'cv' + Date.now() + crypto.randomBytes(3).toString('hex') + ext);
      await fsp.copyFile(src, out); return { path: out, name: path.basename(src) };
    },
    /* ---------- files the person picks: export / import / backup ---------- */
    async exportPlaylists({ text = '', name = 'playlists.json' } = {}) { await saveAs(name, Buffer.from(String(text), 'utf8')); return {}; },
    async importPlaylists() { const f = await openOne([{ name: 'Playlists', extensions: ['json'] }]); return { text: fs.readFileSync(f, 'utf8') }; },
    async saveFileBegin() { const id = crypto.randomBytes(8).toString('hex'), f = P('stage', id); fs.writeFileSync(f, Buffer.alloc(0)); staged.set(id, f); return { id }; },
    async saveFileChunk({ id, base64 = '' }) { const f = staged.get(id); if (!f) throw new Error('unknown file'); await fsp.appendFile(f, Buffer.from(base64, 'base64')); return {}; },
    async saveFileDiscard({ id }) { const f = staged.get(id); staged.delete(id); if (f) { try { fs.unlinkSync(f); } catch { } } return {}; },
    async saveFile({ id, name = 'liquid-dark.bin' }) {
      const f = staged.get(id); if (!f) throw new Error('unknown file');
      try { await saveAs(name, null, f); return {}; } finally { staged.delete(id); try { fs.unlinkSync(f); } catch { } }
    },
    async openFiles({ multiple = false } = {}) {
      const r = await dialog.showOpenDialog(win(), { properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'] });
      if (r.canceled || !r.filePaths.length) throw cancelled();
      return { files: r.filePaths.map(f => /\.zip$/i.test(f) ? (allowFile(f), { name: path.basename(f), zip: true, path: f }) : { name: path.basename(f), text: fs.readFileSync(f, 'utf8') }) };
    },
    async releaseFiles() { allowFile(null); return {}; },
    async exportMedia({ name = 'liquid-dark-pictures.zip', manifest = '' } = {}) {
      const AdmZip = require('adm-zip'), z = new AdmZip();
      z.addFile('manifest.json', Buffer.from(manifest || JSON.stringify({ kind: 'liquid-dark-media' }), 'utf8'));   // always first: a backup is recognised by it
      if (fs.existsSync(P('canvas.json'))) z.addFile('canvas.json', fs.readFileSync(P('canvas.json')));
      let n = 0; const list = [...fs.readdirSync(P('lfpics')).filter(x => !x.endsWith('.part')).map(x => ['lfpics', x]), ...fs.readdirSync(P('canvas')).map(x => ['canvas', x])];
      list.forEach(([d, x], i) => { z.addFile(d + '/' + x, fs.readFileSync(P(d, x))); n++; emit('onMediaProgress', { done: i + 1, total: list.length }); });
      await saveAs(name, z.toBuffer());
      return { files: n };
    },
    async importMedia() {
      const f = await openOne([{ name: 'Liquid Dark pictures backup', extensions: ['zip'] }]), AdmZip = require('adm-zip'), z = new AdmZip(f), es = z.getEntries();
      if (!es.length || es[0].entryName !== 'manifest.json') throw new Error('Not a Liquid Dark pictures backup');
      const manifest = es[0].getData().toString('utf8'); if (!manifest.includes('liquid-dark-media')) throw new Error('Not a Liquid Dark pictures backup');
      const r = { pics: 0, canvas: 0, skipped: 0, names: [], canvasFiles: [], canvasDir: P('canvas'), manifest, canvasMap: '' };
      es.forEach((e, i) => {
        if (i === 0 || e.isDirectory) return; const n = e.entryName;
        if (n === 'canvas.json') { r.canvasMap = e.getData().toString('utf8'); return; }
        let mm = /^lfpics\/([a-z0-9]{1,120})\.([a-z0-9]{1,8})$/.exec(n);
        if (mm) { picDrop(mm[1], ''); fs.writeFileSync(P('lfpics', mm[1] + '.' + mm[2]), e.getData()); r.pics++; r.names.push(mm[1] + '.' + mm[2]); }
        else if ((mm = /^canvas\/([A-Za-z0-9._-]{1,120})$/.exec(n)) && !mm[1].includes('..')) { fs.writeFileSync(P('canvas', mm[1]), e.getData()); r.canvas++; r.canvasFiles.push(mm[1]); }
        else r.skipped++;
        emit('onMediaProgress', { done: i, total: es.length - 1 });
      });
      return r;
    },
    async shareImage({ data = '', name = '' } = {}) {
      const png = Buffer.from(data, 'base64'); if (!png.length) throw new Error('no image');
      try { clipboard.writeImage(nativeImage.createFromBuffer(png)); } catch { }
      await saveAs(name || 'liquid-dark.png', png).catch(e => { if (e.code !== 'cancelled') throw e; });   // the picture is also on the clipboard, ready to paste
      return { shared: true };
    },
    /* ---------- tags, lyrics, Song Info, .lrc files ---------- */
    readTags: o => tags.readTags(o), writeTags: o => tags.writeTags(o), getLyrics: o => (net(o.uri) ? online.song.getLyrics(o) : tags.getLyrics(o)), getSongInfo: async o => (net(o.uri) ? tags.infoOf(await online.tagsOf(o.uri), { size: 0 }) : tags.getSongInfo(o)),
    async lrcFiles(o) { return tags.lrcFiles(o); }, async writeLrc(o) { return tags.writeLrc(o); }, async deleteLrc(o) { return tags.deleteLrc(o); },
    async pickLrc({ uri = '' } = {}) {
      const f = fileOf(uri), r = await dialog.showOpenDialog(win(), { title: 'Choose the .lrc file for this song', defaultPath: f ? path.dirname(f) : undefined, properties: ['openFile'], filters: [{ name: 'Lyrics (.lrc)', extensions: ['lrc', 'txt'] }, { name: 'All files', extensions: ['*'] }] });
      if (r.canceled || !r.filePaths.length) throw cancelled();
      const p = r.filePaths[0]; return { uri: p, name: path.basename(p), text: fs.readFileSync(p, 'utf8').replace(/^﻿/, ''), write: true };
    },
    /* ---------- the computer ---------- */
    async getDeviceInfo() {
      const c = os.cpus() || [], mem = process.memoryUsage();
      return { cores: c.length, scanThreads: 8, processor: (c[0] && c[0].model || '').trim(), abi: process.arch, model: 'Windows PC (' + os.release() + ')', ramMb: Math.round(os.totalmem() / 1048576), availMb: Math.round(os.freemem() / 1048576),
        heapMb: Math.round(mem.heapTotal / 1048576), cpuMs: Math.round(process.cpuUsage().user / 1000), threads: 0, memTotalKb: Math.round(os.totalmem() / 1024), memAvailKb: Math.round(os.freemem() / 1024),
        coreFreq: c.map(x => ({ cur: (x.speed || 0) * 1000, max: (x.speed || 0) * 1000, online: true, cap: 1024 })), appPssKb: Math.round(mem.rss / 1024), desktop: true };
    },
    async getNativeLog() { return { log: logLines().join('\n') }; },
    async openEqualizer() { await shell.openExternal('ms-settings:sound'); return { via: 'settings', brand: 'windows' }; },
    async openBluetooth() { await shell.openExternal('ms-settings:bluetooth'); return {}; },
    async getBluetooth() { return { devices: [] }; }, async requestBluetooth() { return { granted: true }; },
    async insets() { return null; },
    async notificationStatus() { return { granted: true }; }, async requestNotifications() { return { granted: true }; },
    async openNotificationSettings() { await shell.openExternal('ms-settings:notifications'); return {}; },
    async notificationTest() { throw new Error('Not on Windows'); },
    async getLaunch() { return { tab: '' }; },
    async addWidget() { return { requested: false }; }, async setWidgetArtists() { return {}; }, async setWidgetCovers() { return {}; },
    async isBackgroundAllowed() { return { allowed: true }; }, async batteryAssistStatus() { return { enabled: true }; }, async restrictedStatus() { return { state: 'allowed' }; },
    async openBackgroundSettings() { return {}; }, async openAccessibilityList() { return {}; }, async openAccessibilitySettings() { return {}; },
    async canInstallUpdates() { return { allowed: true }; }, async openInstallSettings() { return {}; },
    async downloadUpdate() { throw new Error('Not on Windows'); }, async getUpdateStatus() { return { status: 'unknown' }; }, async installDownloadedUpdate() { throw new Error('Not on Windows'); },
    async exitApp() { electron.app.quit(); return { ok: true }; },
    async outputPicker() { await shell.openExternal('ms-settings:sound'); return {}; },
    async castPicker() { throw new Error('Casting is not available on Windows yet'); }, async castStop() { return {}; },
    /* ---------- used by the player (engine.cjs) ---------- */
    async gainText({ uri }) { return net(uri) ? online.song.gainText({ uri }) : tags.gainText(uri); },
    async listen(o) {
      if (o.op === 'insert') return db.insertSegment(o) || db.insertSegment(o);
      if (o.op === 'update') { const ok = db.updateSegment(o); return ok; }
      if (o.op === 'event') { db.event(o.ts, o.session, o.type); return true; }
      return false;
    },
    async recordPlay({ id, ts }) { let all = []; try { all = readJ(P('plays.json')); } catch { } all.push({ id: String(id), ts: +ts || Date.now() }); writeJ(P('plays.json'), all); return {}; },
    async vocalCache({ uri, put }) {
      const f = fileOf(uri); if (!f) return null; let st; try { st = fs.statSync(f); } catch { return null; }
      const key = crypto.createHash('sha1').update('v1|' + f + '|' + st.size + '|' + Math.round(st.mtimeMs)).digest('hex').slice(0, 24), cf = P('vocal', key + '.json');
      if (put) { writeJ(cf, put); try { const all = fs.readdirSync(P('vocal')).map(n => [n, fs.statSync(P('vocal', n)).mtimeMs]).sort((a, b) => a[1] - b[1]); for (const [n] of all.slice(0, Math.max(0, all.length - 300))) fs.unlinkSync(P('vocal', n)); } catch { } return {}; }
      try { return readJ(cf); } catch { return null; }
    },
  };
  async function saveAs(name, buf, fromFile) {
    const ext = path.extname(name).replace('.', '');
    const r = await dialog.showSaveDialog(win(), { defaultPath: path.join(electron.app.getPath('downloads'), name), filters: ext ? [{ name: ext.toUpperCase() + ' file', extensions: [ext] }, { name: 'All files', extensions: ['*'] }] : undefined });
    if (r.canceled || !r.filePath) throw cancelled();
    if (fromFile) await fsp.copyFile(fromFile, r.filePath); else await fsp.writeFile(r.filePath, buf);
    return r.filePath;
  }
  async function openOne(filters) {
    const r = await dialog.showOpenDialog(win(), { properties: ['openFile'], filters: [...filters, { name: 'All files', extensions: ['*'] }] });
    if (r.canceled || !r.filePaths.length) throw cancelled();
    return r.filePaths[0];
  }
  if (online) Object.assign(m, online.calls);
  return m;
}
module.exports = { create };
