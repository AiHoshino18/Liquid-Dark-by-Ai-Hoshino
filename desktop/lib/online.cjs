'use strict';
/* Liquid Dark for Windows, online library: the connected servers, their saved song lists, songs copied from Google Drive etc. Same calls, answers and song addresses as
 * native-android/OnlineHub.java, so src/online.js and the rest of the page run unchanged.
 *   <data>/online/sources.json   the servers; passwords and tokens are encrypted by Windows for this user (Electron safeStorage = DPAPI)
 *   <data>/online/<sid>.json     { at, skipped, failed, tracks }      <data>/online/covers, files (picked songs), cache (whole songs, for casting only)
 * The player's decoder (ffmpeg) gets a song from a server through a small address on this PC only (127.0.0.1 + a secret), which reconnects when the line drops.
 * A shared folder (SMB) is opened by Windows itself: its songs are normal files under \\server\share. */
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), http = require('node:http'), crypto = require('node:crypto'), { execFile, spawn } = require('node:child_process');
const C = require('./onlinecore.cjs'), { NetError } = C;
const AUTH = 'com.liquid.flacplayer.online', PRE = `content://${AUTH}/`, FILES = 'files', SECRET = ['pass', 'token', 'salt', 'plain', 'refresh'];
const isOnline = u => String(u || '').startsWith(PRE), enc = encodeURIComponent;
const songUri = (sid, id, ext) => `${PRE}${enc(sid)}/i/${enc(id)}/track.${ext}`, fileUri = (sid, p) => `${PRE}${enc(sid)}/f/${p.split('/').filter(Boolean).map(enc).join('/')}`;
const parts = u => { const p = String(u).slice(PRE.length).split('/').map(x => { try { return decodeURIComponent(x); } catch { return x; } }); return { sid: p[0], id: p[1] === 'i' ? p[2] : p.slice(2).join('/'), api: p[1] === 'i', name: p[p.length - 1] }; };
const AUDIO = /\.(flac|mp3|m4a|aac|opus|ogg|oga|wav)$/i, NOPLAY = /\.(wma|ape|wv|dsf|dff|tta|mpc|aif|aiff)$/i;
const picRank = n => { const m = /^(cover|folder|front|album|albumart)\.(jpe?g|png|webp)$/i.exec(n); return m ? ['cover', 'folder', 'front', 'album', 'albumart'].indexOf(m[1].toLowerCase()) : -1; };
const base = p => p.slice(p.lastIndexOf('/') + 1), dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''), noExt = p => p.replace(/\.[^./]+$/, '');
const pool = async (list, n, f) => { let i = 0; await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; await f(list[k], k); } })); };

/* ---------- a shared folder: Windows signs in, then it is a folder like any other ---------- */
class Smb {
  constructor(c) {
    this.c = c; const p = String(c.url || '').trim().replace(/\\/g, '/').replace(/^smb:/i, '').split('/').map(s => s.trim()).filter(Boolean);
    if (!p.length) throw new NetError('input', 'Type the address of the PC or NAS'); if (p.length < 2) throw new NetError('input', 'Add the name of the shared folder, like 192.168.1.5/Music'); if (p.some(x => /["<>|?*\0-\x1f]/.test(x) || x === '..')) throw new NetError('input', 'That is not a server address');
    this.host = p[0]; this.share = `\\\\${p[0]}\\${p[1]}`; this.root = process.env.LF_TEST_SMB_ROOT ? path.join(process.env.LF_TEST_SMB_ROOT, ...p.slice(2)) : [this.share, ...p.slice(2)].join('\\');   // LF_TEST_SMB_ROOT: checks on Linux only
  }
  /** check = the person just typed the sign-in: it is tried for real, even when Windows is signed in to this folder already (else a typing mistake shows only after the next restart). */
  ensure(check = false) { if (!check && this.run) return this.run; const r = this.signIn(check).finally(() => { if (this.run === r) this.run = null; }); this.run = r; return r; }   // one at a time
  async signIn(check) {
    const there = () => fsp.readdir(this.root).then(() => null, e => e); let e = check && process.platform === 'win32' && this.c.user ? new Error('to be checked') : await there(); if (!e) return;
    if (process.platform === 'win32' && this.c.user) {   // the password goes to PowerShell through its input, never on a command line
      const q = s => "'" + String(s).replace(/['\u2018-\u201b]/g, '$&$&') + "'", out = await new Promise(res => { const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { windowsHide: true }); let o = ''; p.stdout.on('data', b => { o += b; }); p.stderr.on('data', b => { o += b; }); p.on('error', x => res(x.message)); p.on('close', () => res(o)); const t = setTimeout(() => p.kill(), 30000); p.on('close', () => clearTimeout(t));
        p.stdin.on('error', () => {}); p.stdin.end(`[Console]::InputEncoding=[Text.Encoding]::UTF8\n$d={param($x)[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($x))}\n$r=& $d ${q(Buffer.from(this.share).toString('base64'))}; $u=& $d ${q(Buffer.from(this.c.user).toString('base64'))}; $p=& $d ${q(Buffer.from(this.c.pass || '').toString('base64'))}\nGet-SmbMapping -RemotePath $r -ErrorAction SilentlyContinue | Where-Object { -not $_.LocalPath } | Remove-SmbMapping -Force -ErrorAction SilentlyContinue\ntry { New-SmbMapping -RemotePath $r -UserName $u -Password $p -ErrorAction Stop | Out-Null; 'LFOK' } catch { 'LFERR ' + $_.Exception.HResult + ' ' + $_.Exception.NativeErrorCode + ' ' + $_.FullyQualifiedErrorId + ' ' + $_.Exception.Message }\n\n`); });
      const m = /LFERR ([\s\S]*)/.exec(out); e = m && check && !/System Error 1219\b/i.test(m[1]) ? new Error('refused') : await there(); if (!e) return; const x = m ? m[1].trim() : out.trim();
      if (/Windows System Error (86|1326|1327|1330|1331|1907|1909|5)\b|password|logon|denied/i.test(x)) throw new NetError('auth', 'The PC or NAS refused the sign-in'); if (/System Error (67|2)\b/i.test(x)) throw new NetError('notfound', 'There is no shared folder called ' + this.share); if (/System Error 1219\b/i.test(x)) throw new NetError('input', 'Windows is already signed in to this PC or NAS with another user. Disconnect it in File Explorer first.'); if (/LFOK/.test(out)) throw new NetError('notfound', 'That folder is not on the server');
      throw new NetError('unreachable', this.host + ' did not answer' + (x ? ' (' + x.slice(0, 160) + ')' : ''));
    }
    if (/EACCES|EPERM/.test(e.code)) throw new NetError('auth', 'The PC or NAS refused the sign-in'); if (process.env.LF_TEST_SMB_ROOT || (e.code === 'ENOENT' && await fsp.readdir(this.share).then(() => true, () => false))) throw new NetError('notfound', 'That folder is not on the server');
    throw new NetError('unreachable', `${this.host} did not answer, or it has no shared folder ${this.share} for guests (${e.code})`);
  }
  async login() { await this.ensure(true); return { base: this.c.url, pass: this.c.pass, server: this.host }; }
  path(id) { const f = path.join(this.root, ...id.split('/')); if (!f.toLowerCase().startsWith(this.root.toLowerCase())) throw new NetError('notfound', 'bad address'); return f; }
  async files(p) {
    await this.ensure(); const out = [], dirs = [''];
    while (dirs.length) {
      const d = dirs.shift(); let l; try { l = await fsp.readdir(this.path(d), { withFileTypes: true }); } catch (e) { if (!d) throw new NetError('unreachable', this.host + ' did not answer'); if (/EACCES|EPERM|ENOENT/.test(e.code)) { if (e.code === 'ENOENT') await fsp.readdir(this.root).catch(() => { throw new NetError('unreachable', this.host + ' did not answer'); }); p(out.length, 0); continue; } throw new NetError('unreachable', d + ' can not be opened (' + e.code + ')'); }
      for (const e of l) { if (/^\./.test(e.name) || /^(@eaDir|\$RECYCLE\.BIN|System Volume Information)$/i.test(e.name)) continue; const rel = d ? d + '/' + e.name : e.name; if (e.isDirectory()) dirs.push(rel); else if (e.isFile() && (AUDIO.test(rel) || NOPLAY.test(rel) || /\.lrc$/i.test(rel) || picRank(e.name) >= 0)) { const st = await fsp.stat(this.path(rel)); out.push({ path: rel, size: st.size, modified: Math.round(st.mtimeMs) }); } }
      p(out.length, 0);
    }
    return out;
  }
  async cover(id) { return fsp.readFile(this.path(id)); }
  async lyrics() { return ''; }
  close() { }
}
const make = c => (c.type === 'smb' ? new Smb(c) : C.make(c));

function create({ dataDir, electron, emit, log = () => {}, library, getWindow = () => null }) {
  const P = (...a) => path.join(dataDir, 'online', ...a); for (const d of ['covers', FILES, 'cache']) fs.mkdirSync(P(d), { recursive: true });
  const readJ = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }, writeJ = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f); };
  const conf = readJ(P('sources.json')) || {}; if (!Array.isArray(conf.sources)) conf.sources = []; const save = () => writeJ(P('sources.json'), conf);
  if (!conf.device) { conf.device = crypto.randomBytes(10).toString('hex'); save(); }
  const seal = o => { const s = electron.safeStorage; if (!s || !s.isEncryptionAvailable()) throw new NetError('server', 'Windows could not protect the password'); return s.encryptString(JSON.stringify(o)).toString('base64'); };
  const unseal = s => { if (!s) return {}; try { return JSON.parse(electron.safeStorage.decryptString(Buffer.from(s, 'base64'))); } catch { return null; } };
  const find = sid => conf.sources.find(s => s.id === sid), live = new Map(), lists = new Map(), busy = new Set(), errors = new Map(), lastErr = new Map(); let durs = null;
  const list = sid => { if (!lists.has(sid)) lists.set(sid, readJ(P(sid + '.json')) || {}); return lists.get(sid); };
  const setList = (sid, tracks, skipped, failed) => { if (!find(sid)) return; const l = { at: Date.now(), skipped, failed, tracks }; writeJ(P(sid + '.json'), l); lists.set(sid, l); durs = null; };
  const client = sid => { let c = live.get(sid); if (c) return c; const s = find(sid); if (!s) throw new NetError('notfound', 'This server was removed'); const sec = unseal(s.sec); if (!sec) throw new NetError('auth', 'Sign in to this server again'); c = make({ ...s, sec: undefined, ...sec, device: conf.device }); live.set(sid, c); return c; };
  const drop = sid => { const c = live.get(sid); live.delete(sid); if (c) c.close(); };
  const applyProxy = () => { const p = conf.proxy; C.setProxy(p && p.on ? { ...p, pass: (unseal(p.sec) || {}).pass || '' } : null); }; applyProxy();
  const code = e => (e instanceof NetError ? `${e.code}: ${e.message}` : 'server: ' + (e && e.message || e));

  async function connect(o, browser) {
    const old = o.id && find(o.id), c = { type: old ? old.type : o.type, url: String(o.url || '').trim(), user: String(o.user || '').trim(), pass: String(o.pass || ''), pin: String(o.pin || ''), device: conf.device };
    if (browser) c.refresh = await browser(c); const s = make(c); let r; try { r = await s.login(); } finally { s.close(); }
    const src = { type: c.type, url: c.url, user: c.user, pin: c.pin }, sec = {}; for (const [k, v] of Object.entries(r)) (SECRET.includes(k) ? sec : src)[k] = v;
    const at = r.serverId || String(r.base || '').toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\\/g, '/').replace(/\/+$/, ''), id = old ? old.id : 's' + C.sha256(Buffer.from(`${c.type}|${at}|${c.user.toLowerCase()}`)).slice(0, 12), sv = String(r.server || '');
    const name = String(o.name || '').trim() || (c.type === 'jellyfin' ? sv || 'Jellyfin' : c.type === 'subsonic' ? (sv ? sv[0].toUpperCase() + sv.slice(1) : 'Music server') : sv || 'Music folder');
    Object.assign(src, { id, name, on: true, sec: seal(sec) }); const i = conf.sources.findIndex(x => x.id === id); if (i < 0) conf.sources.push(src); else conf.sources[i] = src; save(); drop(id); errors.delete(id); return id;
  }
  const plainHttp = b => { try { const u = new URL(b); return u.protocol === 'http:' && !C.isLocalHost(u.hostname); } catch { return false; } };
  const view = () => conf.sources.map(s => { const l = list(s.id); return { id: s.id, type: s.type, name: s.name, url: s.url || '', user: s.user || '', on: s.on !== false, count: (l.tracks || []).length, at: l.at || 0, skipped: l.skipped || 0, failed: l.failed || 0, syncing: busy.has(s.id), error: errors.get(s.id) || '', plainHttp: plainHttp(s.base || '') }; });
  const state = (x = {}) => { const p = conf.proxy || {}; return { ...x, sources: view(), proxy: { on: !!p.on, type: p.type || 'http', host: p.host || '', port: p.port || 0, user: p.user || '', hasPass: !!p.sec }, supported: true }; };

  /* ---------- reading ---------- */
  let told = 0; const tell = (id, phase, done, total) => { const n = Date.now(); if (n - told < 100 && done !== total) return; told = n; emit('onOnline', { id, phase, done, total }); };
  async function saveCover(b) { const f = P('covers', C.sha256(b).slice(0, 24) + (b[0] === 0x89 ? '.png' : b.subarray(0, 4).toString('latin1') === 'RIFF' ? '.webp' : '.jpg')); if (!b.length) return ''; if (!fs.existsSync(f)) { const t = f + crypto.randomBytes(4).toString('hex') + '.tmp'; await fsp.writeFile(t, b); await fsp.rename(t, f).catch(async e => { await fsp.unlink(t).catch(() => {}); if (!fs.existsSync(f)) throw e; }); } return f; }
  /** a song on a server as something the tag reader can read piece by piece (only the pieces it needs are fetched) */
  const blob = (s, id, size, name) => { const B = 131072, m = new Map(); const block = k => { if (!m.has(k)) { const p = (async () => { for (let i = 0; ; i++) { try { const len = Math.min(B, size - k * B), b = await C.all(await s.open(id, k * B, len)); if (b.length !== len) throw new NetError('unreachable', 'The connection was cut'); return b; } catch (e) { if (i >= 2 || e.code !== 'unreachable') throw e; await new Promise(r => setTimeout(r, 400 * (i + 1))); } } })(); m.set(k, p); if (m.size > 24) m.delete(m.keys().next().value); } return m.get(k); };
    return { size, type: { flac: 'audio/flac', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav' }[name.split('.').pop().toLowerCase()] || 'audio/ogg', slice: (a, z) => ({ arrayBuffer: async () => { const l = []; for (let k = Math.floor(a / B); k * B < z; k++) l.push(await block(k)); const x = Buffer.concat(l), o = a - Math.floor(a / B) * B, y = Uint8Array.from(x.subarray(o, o + z - a)); return y.buffer; } }) }; };
  const parsed = async (sid, id, name, size) => { const { parseFile, parseBlob } = await import('music-metadata'), s = client(sid); if (s instanceof Smb) { await s.ensure(); return parseFile(s.path(id), { duration: true, skipPostHeaders: true }); } if (!size) { const o = await s.open(id, 0, 1); size = o.size; if (o.stream) o.stream.destroy(); } return parseBlob(blob(s, id, size, name), { duration: true, skipPostHeaders: true }); };

  async function sync(sid) {
    if (busy.has(sid)) throw new NetError('busy', 'This server is being read already'); if (!find(sid)) throw new NetError('notfound', 'This server was removed'); if (sid === FILES) return {}; busy.add(sid);
    try { tell(sid, 'list', 0, 0); const s = client(sid), old = new Map((list(sid).tracks || []).map(t => [t.id, t])), p = (d, n) => tell(sid, 'list', d, n), r = s.songs ? await readApi(sid, s, await s.songs(p), old) : await readFiles(sid, s, await s.files(p), old); errors.delete(sid); return r; }
    catch (e) { errors.set(sid, code(e)); throw e; } finally { busy.delete(sid); cleanCovers(); }
  }
  async function readApi(sid, s, songs, old) {
    let skipped = 0, added = 0; const out = [], have = new Map(), need = new Map();
    for (const t of songs) { if (!t.fmt) { skipped++; continue; } const o = old.get(t.id); if (!o) added++; t.uri = songUri(sid, t.id, t.ext); if (o && t.coverTag && t.coverTag === o.coverTag && o.cover && fs.existsSync(o.cover)) { t.cover = o.cover; have.set(t.vdir, o.cover); } out.push(t); }
    for (const t of out) if (!t.cover && t.coverId) { if (have.has(t.vdir)) t.cover = have.get(t.vdir); else (need.get(t.vdir) || need.set(t.vdir, []).get(t.vdir)).push(t); }
    setList(sid, out, skipped, 0); emit('onOnline', { id: sid, phase: 'ready' }); let done = 0; tell(sid, 'covers', 0, need.size);
    await pool([...need.values()], 6, async l => { try { const c = await saveCover(await s.cover(l[0].coverId)); if (c) l.forEach(t => { t.cover = c; }); } catch (e) { log('online: cover not read: ' + e.message); } tell(sid, 'covers', ++done, need.size); });
    setList(sid, out, skipped, 0); const now = new Set(out.map(t => t.id)); return { count: out.length, added, removed: [...old.keys()].filter(k => !now.has(k)).length, skipped, failed: 0 };
  }
  async function readFiles(sid, s, files, old) {
    const songs = [], lrc = new Map(), pic = new Map(); let skipped = 0, failed = 0, bad = 0, added = 0, done = 0, lost = null, last = Date.now(); const key = e => e.ref || e.path, res = [], dirPic = new Map();
    for (const e of files) { const n = base(e.path); if (AUDIO.test(n)) songs.push(e); else if (/\.lrc$/i.test(n)) lrc.set(noExt(e.path).toLowerCase(), e); else if (NOPLAY.test(n)) skipped++; else if (picRank(n) >= 0) { const d = dirOf(e.path), h = pic.get(d); if (!h || picRank(n) < picRank(base(h.path))) pic.set(d, e); } }
    const sig = e => (e ? e.modified + ':' + e.size : ''), uri = e => (e.ref ? songUri(sid, e.ref, e.path.split('.').pop().toLowerCase()) : fileUri(sid, e.path)); tell(sid, 'songs', 0, songs.length);
    await pool(songs, 6, async (e, i) => {
      const k = key(e), o = old.get(k), d = dirOf(e.path), n = base(e.path), l = lrc.get(noExt(e.path).toLowerCase()), pc = pic.get(d);
      try {
        if (!find(sid)) lost = lost || new NetError('notfound', 'This server was removed'); if (lost) throw lost;
        if (o && o.m === e.modified && o.s === e.size && o.vdir === d && o.lsig === sig(l) && o.psig === sig(pc) && (!o.cover || fs.existsSync(o.cover))) { res[i] = o; return; }
        const { t, pic: pd } = library.recordOf(await parsed(sid, k, n, e.size), { uri: uri(e), name: n, size: e.size }) || {}; if (!t) { bad++; return; }
        if (pd) t.cover = await saveCover(pd); else if (pc) { if (!dirPic.has(d)) dirPic.set(d, s.cover(key(pc)).then(saveCover).catch(() => '')); t.cover = await dirPic.get(d); } if (!t.cover) delete t.cover;
        let lbad = false; if (l) try { const b = s instanceof Smb ? await fsp.readFile(s.path(l.path)) : await C.all(await s.open(key(l), 0), 4 << 20); t.lyric = [t.lyric, library.plainLyrics(decodeLrc(b))].filter(Boolean).join('\n'); t.lrc = uri(l); } catch (x) { if (['unreachable', 'proxy', 'auth'].includes(x.code)) throw x; lbad = true; log('online: .lrc not read: ' + x.message); }   // read again at the next check
        Object.assign(t, { id: k, vdir: d, m: e.modified, s: e.size, size: e.size, added: e.modified, lsig: lbad ? '' : sig(l), psig: sig(pc) }); res[i] = t; if (!o) added++;
      } catch (x) { res[i] = o; failed++; log(`online: ${e.path} not read: ${x.message}`); if (!lost && ['unreachable', 'auth', 'proxy'].includes(x.code)) lost = x; if (!lost && s instanceof Smb) await s.ensure().catch(y => { lost = y; }); }
      finally { tell(sid, 'songs', ++done, songs.length); if (done < songs.length && Date.now() - last > 15000) { last = Date.now(); setList(sid, songs.map((q, j) => res[j] || old.get(key(q))).filter(Boolean), 0, 0); emit('onOnline', { id: sid, phase: 'ready' }); } }
    });
    const all = res.filter(Boolean), albumPic = new Map(), ak = t => t.vdir + '|' + t.album; for (const t of all) if (t.cover && !albumPic.has(ak(t))) albumPic.set(ak(t), t.cover); for (const t of all) if (!t.cover && albumPic.has(ak(t))) t.cover = albumPic.get(ak(t));   // a song without its own picture shows its album's, like on the phone
    const now = new Set(songs.map(key)); setList(sid, all, skipped + bad, failed); if (lost) throw lost; return { count: all.length, added, removed: [...old.keys()].filter(k => !now.has(k)).length, skipped: skipped + bad, failed };
  }
  const decodeLrc = b => { const f = path.join(P('cache'), 'l' + crypto.randomBytes(6).toString('hex')); fs.writeFileSync(f, b); try { return require('./lrctext.cjs').readLrcText(f); } finally { fs.unlinkSync(f); } };   // the same encoding detection as for .lrc files on this PC
  function cleanCovers() { if (busy.size) return; try { const used = new Set(); for (const s of conf.sources) for (const t of list(s.id).tracks || []) if (t.cover) used.add(path.basename(t.cover)); for (const n of fs.readdirSync(P('covers'))) if (!used.has(n) && Date.now() - fs.statSync(P('covers', n)).mtimeMs > 60000) fs.unlinkSync(P('covers', n)); } catch { } }

  /* ---------- playing ---------- */
  const secret = crypto.randomBytes(24).toString('hex'); let srv = null;
  const server = () => srv || (srv = new Promise((res, rej) => { const h = http.createServer(serve); h.once('error', rej); h.listen(0, '127.0.0.1', () => { h.unref(); res(h.address().port); }); }));
  async function serve(q, r) {
    const m = new RegExp(`^/${secret}/([A-Za-z0-9_-]+)/`).exec(q.url || ''); if (!m || !['GET', 'HEAD'].includes(q.method)) { r.writeHead(404); return r.end(); }
    const uri = Buffer.from(m[1], 'base64url').toString('utf8'), { sid, id } = parts(uri), rg = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''); let at = rg ? +rg[1] : 0, gone = false, cur = null, size = 0, fails = 0; r.on('close', () => { gone = true; if (cur) cur.destroy(); });
    const open = async max => { for (;;) { try { const o = await client(sid).open(id, at); fails = 0; return o; } catch (e) { if (gone || !['unreachable', 'proxy'].includes(e.code) || ++fails > max) throw e; await new Promise(x => setTimeout(x, Math.min(1000 * fails, 5000))); } } };   // a short gap is waited out
    try {
      let o = await open(3); size = o.size; if (gone) { if (o.stream) o.stream.destroy(); return; } if (!o.stream) { r.writeHead(416, { 'Content-Range': `bytes */${size}` }); return r.end(); } const end = rg && rg[2] ? Math.min(+rg[2], size - 1) : size - 1;
      r.writeHead(rg ? 206 : 200, { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': end - at + 1, ...(rg ? { 'Content-Range': `bytes ${at}-${end}/${size}` } : {}) }); lastErr.delete(uri); if (q.method === 'HEAD') { o.stream.destroy(); return r.end(); }
      while (at <= end && !gone) { cur = o.stream; try { for await (let b of o.stream) { if (gone) break; if (b.length > end - at + 1) b = b.subarray(0, end - at + 1); at += b.length; if (!r.write(b)) await new Promise(x => { const f = () => { r.off('drain', f); r.off('close', f); x(); }; r.on('drain', f); r.on('close', f); }); if (at > end) break; } } catch { } if (cur) cur.destroy(); if (at <= end && !gone) { await new Promise(x => setTimeout(x, 300)); o = await open(9); if (!o.stream) break; } }
      if (at > end) r.end(); else r.destroy();
    } catch (e) { lastErr.set(uri, e); log('online: ' + code(e)); if (!r.headersSent) r.writeHead(e.code === 'notfound' ? 404 : 502); r.end(); }
  }
  const localFile = u => { const { id } = parts(u), f = P(FILES, path.basename(id)); if (!fs.existsSync(f)) throw new NetError('notfound', 'This song was removed'); return f; };
  /** What ffmpeg opens for a song: a real file, or the address on this PC. */
  async function playable(uri) { const { sid, id, name } = parts(uri); try { if (sid === FILES) return localFile(uri); const c = client(sid); if (c instanceof Smb) { await c.ensure(); const f = c.path(id); await fsp.access(f).catch(() => { throw new NetError('notfound', 'Not found on ' + c.host); }); return f; } return `http://127.0.0.1:${await server()}/${secret}/${Buffer.from(uri).toString('base64url')}/${enc(name)}`; } catch (e) { lastErr.set(uri, e); throw e; } }
  /** The whole song as a file (casting serves files). The newest 20 are kept. */
  async function wholeFile(uri) {
    const p = await playable(uri); if (!p.startsWith('http://127.0.0.1:')) return p; const f = P('cache', C.sha256(Buffer.from(uri)).slice(0, 24) + path.extname(parts(uri).name)); if (fs.existsSync(f)) { fs.utimesSync(f, new Date(), new Date()); return f; }
    const t = f + '.' + crypto.randomBytes(4).toString('hex') + '.part', r = await fetch(p); if (!r.ok) throw lastErr.get(uri) || new NetError('server', 'could not be loaded'); try { await require('node:stream/promises').pipeline(require('node:stream').Readable.fromWeb(r.body), fs.createWriteStream(t)); fs.renameSync(t, f); } catch (e) { try { fs.unlinkSync(t); } catch { } throw e; }
    const l = fs.readdirSync(P('cache')).map(n => [n, fs.statSync(P('cache', n)).mtimeMs]).sort((a, b) => b[1] - a[1]); for (const [n] of l.slice(20)) try { fs.unlinkSync(P('cache', n)); } catch { } return f;
  }
  const nameOf = uri => (find(parts(uri).sid) || { name: 'the server' }).name;
  /** Why a song could not be played, in the page's words; null = it is the file itself (the player goes on with the next song). */
  const why = uri => { const e = lastErr.get(uri); lastErr.delete(uri); return e ? { code: e.code || '', message: e.message, source: nameOf(uri) } : null; };
  const rec = uri => { if (!durs) { durs = new Map(); for (const s of conf.sources) for (const t of list(s.id).tracks || []) durs.set(t.uri, t); } return durs.get(uri); };

  const tagsOf = async uri => { const { sid, id, name } = parts(uri); if (sid === FILES) { const { parseFile } = await import('music-metadata'); return parseFile(localFile(uri), { duration: true }); } return parsed(sid, id, name, (rec(uri) || {}).size || 0); };
  const lrcText = async u => { const { sid, id } = parts(u), s = client(sid); return decodeLrc(s instanceof Smb ? (await s.ensure(), await fsp.readFile(s.path(id))) : await C.all(await s.open(id, 0), 4 << 20)); };
  /** Calls about a song (lyrics, Song info, levelling) for a song on a server; anything else goes on to lib/tags.cjs. */
  const song = {
    async getLyrics({ uri, lrc = '', only = '' }) {
      let text = '', from = ''; if (lrc && only !== 'embedded') { try { text = isOnline(lrc) ? await lrcText(lrc) : require('./lrctext.cjs').readLrcText(lrc); from = 'lrc'; } catch (e) { log('online: .lrc not read: ' + e.message); } }
      if (!text.trim() && only !== 'lrc') { const { sid, id, api } = parts(uri); from = ''; if (api && sid !== FILES) text = await client(sid).lyrics(id).catch(e => { log('online: lyrics: ' + e.message); return ''; }); if (!text.trim()) { const r = await tagsOf(uri); text = library.lyricsText(r.common, r.native) || ''; } if (text.trim()) from = 'embedded'; }
      return { text, from, ...(from === 'lrc' ? { lrc } : {}) };
    },
    async gainText({ uri }) { const r = await tagsOf(uri); let s = ''; for (const l of Object.values(r.native || {})) for (const g of l || []) { const v = g && g.value; if (typeof v === 'string' || typeof v === 'number') s += `${g.id}=${v}\n`; } const c = r.common || {}; if (c.replaygain_track_gain) s += `replaygain_track_gain=${c.replaygain_track_gain.dB}\n`; if (c.replaygain_album_gain) s += `replaygain_album_gain=${c.replaygain_album_gain.dB}\n`; return s; },
  };
  const api = {
    async onlineState() { return state(); },
    async onlineConnect(o) { return state({ id: await connect(o) }); },
    async onlineGoogle(o) { if (api.g) api.g.close(); return state({ id: await connect(o, c => C.googleLogin(c.user, c.pass, a => electron.shell.openExternal(a), { onServer: s => { api.g = s; } })) }); },
    async onlineSync({ id }) { return state({ result: await sync(id) }) ; },
    async onlineChange({ id, on, name }) { const s = find(id); if (s) { if (on !== undefined) s.on = !!on; if (name && name.trim()) s.name = name.trim(); save(); } return state(); },
    async onlineRemove({ id }) { conf.sources = conf.sources.filter(s => s.id !== id); save(); drop(id); lists.delete(id); errors.delete(id); durs = null; try { fs.unlinkSync(P(id.replace(/[^a-z0-9]/gi, '') + '.json')); } catch { } if (id === FILES) for (const n of fs.readdirSync(P(FILES))) fs.unlinkSync(P(FILES, n)); return state(); },
    async onlineRemoveSong({ uri }) { const { id } = parts(uri); try { fs.unlinkSync(P(FILES, path.basename(id))); } catch { } setList(FILES, (list(FILES).tracks || []).filter(t => t.id !== id), 0, 0); return state(); },
    async onlineProxy({ on, type, host, port, user, pass }) { host = String(host || '').trim(); port = +port || 0; if (on && (!host || port < 1 || port > 65535)) throw new NetError('input', "Type the proxy's address and port"); conf.proxy = { on: !!on, type: type === 'socks5' ? 'socks5' : 'http', host, port, user: String(user || '').trim(), sec: pass === undefined ? (conf.proxy || {}).sec || '' : pass ? seal({ pass }) : '' }; save(); applyProxy(); for (const k of [...live.keys()]) drop(k); return state(); },
    async onlineProxyTest() { const s = conf.sources.find(x => /^http/.test(x.base || '')), u = s ? s.base : 'https://api.github.com/zen', h = new C.Http(''); try { const r = await h.send('GET', u); r.stream.resume(); } catch (e) { if (e.code !== 'cert') throw e; } finally { h.close(); } return state({ host: new URL(u).hostname }); },
    async onlineAddFiles({ paths } = {}) {
      if (!(process.env.LF_TEST === '1' && paths)) { const r = await electron.dialog.showOpenDialog(getWindow(), { title: 'Pick songs (Google Drive, OneDrive, Dropbox or any folder)', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Music', extensions: ['flac', 'mp3', 'm4a', 'aac', 'opus', 'ogg', 'oga', 'wav'] }] }); if (r.canceled || !r.filePaths.length) throw new Error('cancelled'); paths = r.filePaths; }
      if (busy.has(FILES)) throw new NetError('busy', 'Songs are being added already'); busy.add(FILES);
      try {
        const t = [...(list(FILES).tracks || [])], have = new Set(t.map(x => x.id)), errs = []; let added = 0, had = 0, i = 0; if (!find(FILES)) { conf.sources.push({ id: FILES, type: 'files', name: 'Google Drive & files', on: true }); save(); }
        for (const p of paths) {
          tell(FILES, 'copy', i++, paths.length); const n = C.piece(path.basename(p), 'song'), part = P(FILES, '.part');
          try { if (!AUDIO.test(n)) throw new Error('not a music file the app plays'); await fsp.copyFile(p, part); const h = crypto.createHash('sha256'); for await (const b of fs.createReadStream(part)) h.update(b); const id = h.digest('hex').slice(0, 10) + ' ' + n.slice(-120); if (have.has(id)) { had++; continue; }
            const { parseFile } = await import('music-metadata'), st = await fsp.stat(part); await fsp.rename(part, P(FILES, id)); let r = null; try { r = library.recordOf(await parseFile(P(FILES, id), { duration: true, skipPostHeaders: true }), { uri: fileUri(FILES, id), name: n, size: st.size }); } catch { } if (!r) { await fsp.unlink(P(FILES, id)); throw new Error('it can not be played'); }
            if (r.pic) r.t.cover = await saveCover(r.pic); t.push({ ...r.t, id, vdir: '', size: st.size, added: Date.now() }); have.add(id); added++; }
          catch (e) { errs.push(`${path.basename(p)}: ${e.message}`); } finally { await fsp.unlink(part).catch(() => {}); }
        }
        setList(FILES, t, 0, 0); tell(FILES, 'copy', paths.length, paths.length); return state({ result: { added, had, failed: errs.length, errors: errs, count: t.length } });
      } finally { busy.delete(FILES); }
    },
  };
  const calls = {}; for (const [k, f] of Object.entries(api)) if (typeof f === 'function') calls[k] = o => f(o || {}).catch(e => { throw new Error(e.message === 'cancelled' ? 'cancelled' : code(e)); });
  const tracks = () => conf.sources.filter(s => s.on !== false).flatMap(s => (list(s.id).tracks || []).map(t => { const x = { ...t, src: s.id, srcName: s.name }; for (const k of ['coverId', 'coverTag', 'm', 's', 'id', 'ext', 'lsig', 'psig']) delete x[k]; return x; }));
  return { calls, tracks, playable, wholeFile, why, song, tagsOf, durOf: u => { const t = rec(u); return t ? t.durMs || t.dur * 1000 : 0; }, roots: () => conf.sources.filter(s => s.type === 'smb').map(s => { try { return client(s.id).root; } catch { return ''; } }).filter(Boolean) };
}
module.exports = { create, isOnline, parts, Smb };
