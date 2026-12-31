'use strict';
/* Liquid Dark for Windows, online library: talking to servers. The same rules, the same song records and the same error codes as native-android/OnlineCore.java
 * (tests/online/desktop-probe.cjs runs this file against real Jellyfin, Navidrome and WebDAV servers). Only Node's own modules.
 * A Source: login() -> what to remember; songs() (servers with tags) or files() (folders); open(id, pos, len) -> { stream, size }; cover(id); lyrics(id). */
const net = require('node:net'), tls = require('node:tls'), http = require('node:http'), crypto = require('node:crypto');

class NetError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const md5 = s => crypto.createHash('md5').update(s, 'utf8').digest('hex'), sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- connections: straight, or through an HTTP / SOCKS5 proxy (with a login) ---------- */
let proxy = null, proxyRev = 0;
const setProxy = p => { proxy = p && p.host ? p : null; proxyRev++; };
const TIMEOUT = 12000;
const plainConnect = (host, port) => new Promise((res, rej) => { const s = net.connect({ host, port }); s.setTimeout(TIMEOUT, () => s.destroy(new Error('timeout'))); s.once('connect', () => { s.setTimeout(0); s.off('error', rej); s.setNoDelay(true); res(s); }); s.once('error', rej); });
/** exactly n bytes / up to a mark, without losing what comes after */
function reader(s) {
  let buf = Buffer.alloc(0), wake = null, dead = null; const on = d => { buf = Buffer.concat([buf, d]); wake && wake(); }, end = e => { dead = e instanceof Error ? e : new Error('the connection was closed'); wake && wake(); };
  s.on('data', on); s.on('error', end); s.on('close', end); const t = setTimeout(() => end(new Error('timeout')), TIMEOUT);
  const until = async f => { for (;;) { const n = f(); if (n > 0) { const x = buf.subarray(0, n); buf = buf.subarray(n); return x; } if (dead) throw dead; await new Promise(r => { wake = r; }); wake = null; } };
  return { n: k => until(() => (buf.length >= k ? k : 0)), head: () => until(() => { const i = buf.indexOf('\r\n\r\n'); return i < 0 ? 0 : i + 4; }), done() { clearTimeout(t); s.off('data', on); s.off('error', end); s.off('close', end); if (buf.length) s.unshift(buf); } };
}
async function dial(host, port) {
  const p = proxy; if (!p) return plainConnect(host, port);
  let s; try {
    s = await plainConnect(p.host, p.port); const r = reader(s);
    if (p.type === 'socks5') {
      s.write(Buffer.from(p.user ? [5, 2, 0, 2] : [5, 1, 0])); const m = await r.n(2); if (m[0] !== 5 || m[1] === 255) throw new Error('it wants a user name and password');
      if (m[1] === 2) { const u = Buffer.from(p.user || ''), w = Buffer.from(p.pass || ''); s.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([w.length]), w])); if ((await r.n(2))[1] !== 0) throw new Error('wrong user name or password'); }
      const h = Buffer.from(host); s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]));
      const a = await r.n(4); if (a[1] !== 0) throw new Error('it could not reach ' + host); await r.n(a[3] === 1 ? 6 : a[3] === 4 ? 18 : (await r.n(1))[0] + 2);
    } else {
      const h = host.includes(':') ? `[${host}]` : host; s.write(`CONNECT ${h}:${port} HTTP/1.1\r\nHost: ${h}:${port}\r\n${p.user ? 'Proxy-Authorization: Basic ' + Buffer.from(p.user + ':' + (p.pass || '')).toString('base64') + '\r\n' : ''}\r\n`);
      const c = +(/^HTTP\/1\.\d (\d+)/.exec((await r.head()).toString('latin1')) || [])[1]; if (c === 407) throw new Error('it wants a user name and password'); if (c !== 200) throw new Error('it answered ' + c);
    }
    r.done(); return s;
  } catch (e) { if (s) s.destroy(); throw new NetError('proxy', 'The proxy did not work: ' + e.message); }
}
const systemCa = (() => { let c = null; return () => { if (c) return c; try { c = [...tls.rootCertificates, ...tls.getCACertificates('system')]; } catch { c = [...tls.rootCertificates]; } return c; }; })();   // the certificates Windows trusts, too
/** The normal certificate check. One that fails is accepted only when its fingerprint is the one the person agreed to for THIS server. */
async function dialTls(host, port, pin) {
  const raw = await dial(host, port);
  return new Promise((res, rej) => {
    const s = tls.connect({ socket: raw, servername: net.isIP(host) ? '' : host, ca: systemCa(), rejectUnauthorized: false, checkServerIdentity: () => undefined }); const t = setTimeout(() => s.destroy(new Error('timeout')), TIMEOUT);
    s.once('error', e => { clearTimeout(t); rej(e); });
    s.once('secureConnect', () => { clearTimeout(t); const c = s.getPeerCertificate(), fp = c && c.raw ? sha256(c.raw) : ''; if ((s.authorized && !tls.checkServerIdentity(host, c)) || (pin && fp === pin)) return res(s); s.destroy(); rej(new NetError('cert', fp)); });
  });
}
class Http {
  constructor(pin) {
    const self = this; this.pin = pin || ''; this.rev = proxyRev;
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 12, timeout: 60000 }); this.agent.getName = o => o.lfKey; this.agent.createConnection = (o, cb) => { (o.lfTls ? dialTls(o.host, o.port, self.pin) : dial(o.host, o.port)).then(s => cb(null, s), e => cb(e)); };
  }
  /** -> { status, headers, stream, url }. Follows redirects (never from https to http; the sign-in is not taken along to another host). */
  async send(method, url, headers = {}, body = null, hop = 0) {
    const u = new URL(url), sec = u.protocol === 'https:', host = u.hostname.replace(/^\[|\]$/g, ''), port = +u.port || (sec ? 443 : 80), key = `${proxyRev}|${u.protocol}|${host}|${port}`;
    const once = () => new Promise((res, rej) => {
      const r = http.request({ agent: this.agent, method, host, port, path: u.pathname + u.search, lfTls: sec, lfKey: key, setHost: false, headers: { Host: u.host, 'User-Agent': 'LiquidDark', 'Accept-Encoding': 'identity', ...headers, ...(body ? { 'Content-Length': body.length } : {}) } }, res);
      r.setTimeout(25000, () => r.destroy(new Error('timeout'))); r.once('error', e => { e.reused = r.reusedSocket; rej(e); }); r.end(body || undefined);
    });
    let r; try { try { r = await once(); } catch (e) { if (!e.reused) throw e; r = await once(); } }   // a kept connection the server had closed meanwhile
    catch (e) { if (e instanceof NetError) throw e; throw new NetError('unreachable', e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN' ? 'No server was found at ' + host : `${host} did not answer (${e.code || e.message})`); }
    const loc = r.headers.location; if ([301, 302, 303, 307, 308].includes(r.statusCode) && loc && hop < 6 && method !== 'POST') { r.resume(); const n = new URL(loc, u); if (sec && n.protocol !== 'https:') throw new NetError('server', host + ' sends to an unprotected address'); const h = { ...headers }; if (n.host !== u.host) for (const k of Object.keys(h)) if (/^(authorization|x-goog-.*)$/i.test(k)) delete h[k]; return this.send(method, n.href, h, body, hop + 1); }
    return { status: r.statusCode, headers: r.headers, stream: r, url: u.href };
  }
  close() { this.agent.destroy(); }
}
async function all(r, max = 64 << 20) { if (!r.stream) return Buffer.alloc(0); const l = []; let n = 0; try { for await (const b of r.stream) { l.push(b); n += b.length; if (n > max) { r.stream.destroy(); throw new NetError('server', 'The answer was too big'); } } } catch (e) { if (e instanceof NetError) throw e; throw new NetError('unreachable', 'The connection was cut'); } return Buffer.concat(l); }
const good = r => r.status >= 200 && r.status < 300;
const status = (r) => { const c = r.status, h = new URL(r.url).hostname; r.stream.resume(); return c === 401 ? new NetError('auth', `The server refused the sign-in (${c})`) : c === 403 ? new NetError('forbidden', h + ' does not allow this (403)') : c === 404 || c === 410 ? new NetError('notfound', 'Not found on ' + h) : new NetError('server', `${h} answered with error ${c}`); };
const jsonOf = async (r, what) => { const b = await all(r); try { return JSON.parse(b.toString('utf8')); } catch { throw new NetError('server', what); } };

/** One file over HTTP with byte ranges -> { stream, size }. A server without ranges: the bytes before pos are read and dropped. */
async function openHttp(send, pos = 0, len = 0) {
  const h = { Range: `bytes=${pos}-${len ? pos + len - 1 : ''}` }; let r = await send(h); if (r.status >= 500) { r.stream.resume(); await sleep(400); r = await send(h); }   // Jellyfin can stumble over its very first songs
  if (r.status === 416) { r.stream.resume(); const m = /\/(\d+)/.exec(r.headers['content-range'] || ''); return { stream: null, size: m ? +m[1] : pos }; }
  if (!good(r)) throw status(r);
  if (/^(application\/json|text\/xml|text\/html)/i.test(r.headers['content-type'] || '')) { r.stream.destroy(); throw new NetError('server', 'The server sent a message instead of the song'); }
  const cl = +r.headers['content-length'] || 0;
  if (r.status === 206) { const m = /\/(\d+)/.exec(r.headers['content-range'] || ''); return { stream: len && cl !== len ? cut(r.stream, 0, len) : r.stream, size: m ? +m[1] : pos + cl }; }
  return { stream: pos || len ? cut(r.stream, pos, len) : r.stream, size: cl };
}
function cut(s, pos, len) { const { Readable } = require('node:stream'); return Readable.from((async function* () { let skip = pos, left = len || Infinity; for await (let b of s) { if (skip) { const k = Math.min(skip, b.length); skip -= k; b = b.subarray(k); } if (b.length > left) b = b.subarray(0, left); if (b.length) { left -= b.length; yield b; } if (left <= 0) { s.destroy(); return; } } })()); }

/* ---------- addresses ---------- */
function isLocalHost(h) {
  h = String(h).toLowerCase().replace(/^\[|\]$/g, ''); if (h === 'localhost' || /\.(local|lan|home|internal|home\.arpa)$/.test(h)) return true; if (h.includes(':')) return h === '::1' || /^(fe80:|fc|fd)/.test(h);
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return !h.includes('.'); const [a, b] = h.split('.').map(Number); return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}
/** Without http:// or https://: home network = http first, internet = https ONLY. */
function addresses(typed) {
  const s = String(typed || '').trim().replace(/\/+$/, ''); if (!s) throw new NetError('input', 'Type the server address'); const has = /^https?:\/\//i.test(s); if (!has && s.includes('://')) throw new NetError('input', 'The address has to start with http:// or https://');
  const mk = x => { try { const u = new URL(x); return u.hostname ? u.href.replace(/\/+$/, '') : null; } catch { return null; } }; let out = has ? [mk(s)] : [mk('http://' + s), mk('https://' + s)]; if (!has && out[0] && !isLocalHost(new URL(out[0]).hostname)) out = [out[1]];
  out = out.filter(Boolean); if (!out.length) throw new NetError('input', 'That is not a server address'); return out;
}
async function firstThatAnswers(typed, f) { let last = null; for (const u of addresses(typed)) { try { return await f(u); } catch (e) { if (!(e instanceof NetError)) throw e; if (!last || e.code !== 'unreachable') last = e; if (!['unreachable', 'notfound', 'server'].includes(e.code)) throw e; } } throw last; }
const addr = (base, segs, q = {}) => { const u = new URL(base.replace(/\/+$/, '') + segs.map(s => '/' + encodeURIComponent(s)).join('')); for (const [k, v] of Object.entries(q)) u.searchParams.append(k, String(v)); return u.href; };

/* ---------- song records ---------- */
function fmtOf(codec, box) {
  let c = String(codec || '').toLowerCase(); const k = String(box || '').toLowerCase(); if (c.startsWith('pcm')) return k.startsWith('wav') || !k ? 'WAV' : ''; if (!c) c = k;
  return { flac: k === 'ogg' || k === 'oga' ? '' : 'FLAC', mp3: 'MP3', aac: 'AAC', m4a: 'AAC', mp4: 'AAC', m4b: 'AAC', alac: 'ALAC', opus: 'Opus', vorbis: 'Vorbis', ogg: 'Vorbis', oga: 'Vorbis', wav: 'WAV' }[c] || '';
}
const extOf = (fmt, box) => { const k = String(box || '').toLowerCase().split(',')[0]; return /^(flac|mp3|m4a|aac|opus|ogg|oga|wav)$/.test(k) ? k : { FLAC: 'flac', MP3: 'mp3', AAC: 'm4a', ALAC: 'm4a', Opus: 'opus', Vorbis: 'ogg' }[fmt] || 'wav'; };
const piece = (s, or) => String(s || '').trim().replace(/[\\/]/g, '-') || or, str = v => (v == null || v === '[Unknown Artist]' || v === '[Unknown Album]' ? '' : String(v)), iso = s => Date.parse(s) || 0;
const joinN = (a, k) => (Array.isArray(a) ? a : []).map(x => str(k ? x && x[k] : x).trim()).filter(Boolean).join('; ');
const lrcTime = ms => { ms = Math.max(0, Math.floor(ms)); const p = (n, w = 2) => String(n).padStart(w, '0'); return `[${p(Math.floor(ms / 60000))}:${p(Math.floor(ms / 1000) % 60)}.${p(Math.floor(ms % 1000 / 10))}]`; };
const dirMaker = () => { const m = new Map(); return (al, artist, album) => { let d = al && m.get(al); if (!d) { d = piece(artist, 'Unknown Artist') + '/' + piece(album, 'Unknown Album'); m.set(al, d); } return d; }; };

class Jellyfin {
  constructor(c) { this.c = c; this.http = new Http(c.pin); this.base = c.base || ''; this.token = c.token || ''; this.user = c.userId || ''; }
  auth() { return { Authorization: `MediaBrowser Client="Liquid Dark", Device="Windows", DeviceId="${this.c.device || 'liquid-dark'}", Version="1.0"${this.token ? `, Token="${this.token}"` : ''}` }; }
  async json(segs, q, post) { const r = await this.http.send(post ? 'POST' : 'GET', addr(this.base, segs, q), { ...this.auth(), Accept: 'application/json', ...(post ? { 'Content-Type': 'application/json' } : {}) }, post ? Buffer.from(JSON.stringify(post)) : null); if (!good(r)) throw status(r); return jsonOf(r, 'This is not a Jellyfin server'); }
  login() {
    return firstThatAnswers(this.c.url, async u => {
      this.base = u; this.token = ''; const i = await this.json(['System', 'Info', 'Public']); if (!i.Id || !i.Version) throw new NetError('server', 'This is not a Jellyfin server');
      const a = await this.json(['Users', 'AuthenticateByName'], {}, { Username: this.c.user, Pw: this.c.pass }); this.token = a.AccessToken || ''; this.user = (a.User || {}).Id || ''; if (!this.token || !this.user) throw new NetError('auth', 'The server did not accept the sign-in');
      return { base: u, token: this.token, userId: this.user, serverId: i.Id, server: str(i.ServerName) };
    });
  }
  async songs(p) {
    const out = [], seen = new Set(), dir = dirMaker(); let at = 0, total = -1;
    while (total < 0 || at < total) {
      const r = await this.json(['Items'], { userId: this.user, recursive: true, includeItemTypes: 'Audio', fields: 'Genres,DateCreated,MediaSources', sortBy: 'SortName', sortOrder: 'Ascending', enableTotalRecordCount: true, startIndex: at, limit: 400 }), a = r.Items || []; total = r.TotalRecordCount || 0; if (!a.length) break;
      for (const it of a) if (!seen.has(it.Id)) {
        seen.add(it.Id); const src = (it.MediaSources || [])[0] || {}, au = (src.MediaStreams || []).find(s => s.Type === 'Audio') || {}, fmt = fmtOf(au.Codec, src.Container), artist = joinN(it.Artists), aa = str(it.AlbumArtist), album = str(it.Album), id = it.AlbumId || '';
        const t = { id: it.Id, ext: extOf(fmt, src.Container), vdir: dir(id, aa || artist, album), size: src.Size || 0, title: str(it.Name) || 'Unknown', artist: artist || aa || 'Unknown Artist', albumArtist: aa, aaTag: !!aa, album: album || 'Unknown Album', genre: joinN(it.Genres), label: '', composer: '', year: it.ProductionYear || 0, track: it.IndexNumber || 0, disc: it.ParentIndexNumber || 0,
          dur: Math.round((it.RunTimeTicks || 0) / 1e7), durMs: Math.round((it.RunTimeTicks || 0) / 1e4), bits: /FLAC|ALAC|WAV/.test(fmt) ? au.BitDepth || 0 : 0, khz: Math.round((au.SampleRate || 0) / 100) / 10, fmt, kbps: Math.round((au.BitRate || src.Bitrate || 0) / 1000), lyric: '', added: iso(it.DateCreated) };
        const own = (it.ImageTags || {}).Primary, alb = it.AlbumPrimaryImageTag; if (alb && id) { t.coverId = id; t.coverTag = alb; } else if (own) { t.coverId = it.Id; t.coverTag = own; } out.push(t);
      }
      at += a.length; p(Math.min(at, total), total);
    }
    return out;
  }
  open(id, pos, len) { return openHttp(h => this.http.send('GET', addr(this.base, ['Audio', id, 'stream'], { static: true }), { ...this.auth(), ...h }), pos, len); }
  async cover(id) { const r = await this.http.send('GET', addr(this.base, ['Items', id, 'Images', 'Primary'], { maxWidth: 1000, quality: 92 }), this.auth()); if (!good(r)) throw status(r); return all(r); }
  async lyrics(id) { let o; try { o = await this.json(['Audio', id, 'Lyrics']); } catch (e) { if (e.code === 'notfound') return ''; throw e; } return (o.Lyrics || []).map(l => (l.Start != null ? lrcTime(l.Start / 1e4) : '') + str(l.Text)).join('\n'); }
  close() { this.http.close(); }
}
class Subsonic {
  constructor(c) { this.c = c; this.http = new Http(c.pin); this.base = c.base || ''; this.salt = c.salt || ''; this.tok = c.token || ''; this.plain = c.plain || ''; }
  url(m, q = {}) { return addr(this.base, ['rest', m + '.view'], { u: this.c.user, v: '1.16.1', c: 'LiquidDark', f: 'json', ...(this.plain ? { p: 'enc:' + Buffer.from(this.plain).toString('hex') } : { t: this.tok, s: this.salt }), ...q }); }
  async get(m, q) {
    const r = await this.http.send('GET', this.url(m, q)); if (!good(r)) throw status(r); const o = (await jsonOf(r, 'This server does not speak the Subsonic language'))['subsonic-response']; if (!o) throw new NetError('server', 'This server does not speak the Subsonic language');
    if (o.status === 'ok') return o; const e = o.error || {}, c = e.code; throw new NetError(c === 41 || c === 42 ? 'tokenauth' : [40, 44, 50].includes(c) ? 'auth' : c === 70 ? 'notfound' : 'server', e.message || 'unknown error');
  }
  login() {
    return firstThatAnswers(this.c.url, async u => {
      this.base = u; this.salt = crypto.randomBytes(8).toString('hex'); this.tok = md5(this.c.pass + this.salt); this.plain = ''; let r;
      try { r = await this.get('ping'); } catch (e) { if (e.code !== 'tokenauth') throw e; this.plain = this.c.pass; r = await this.get('ping'); }
      return { base: u, salt: this.salt, token: this.plain ? '' : this.tok, plain: this.plain, server: r.type || '' };
    });
  }
  async songs(p) {
    const out = [], seen = new Set(), dir = dirMaker(), N = 500, add = l => { for (const it of l || []) if (!it.isDir && !it.isVideo && !seen.has(it.id)) { seen.add(it.id); out.push(this.song(it, dir)); } };
    try { for (let o = 0; ; o += N) { const a = ((await this.get('search3', { query: '', artistCount: 0, albumCount: 0, songCount: N, songOffset: o })).searchResult3 || {}).song || [], b = out.length; add(a); p(out.length, 0); if (a.length < N || out.length === b) break; } }
    catch (e) { if (['auth', 'unreachable', 'proxy'].includes(e.code)) throw e; out.length = 0; seen.clear(); }
    if (out.length) return out;
    for (let o = 0; ; o += N) { const al = ((await this.get('getAlbumList2', { type: 'alphabeticalByName', size: N, offset: o })).albumList2 || {}).album || []; for (const x of al) { add(((await this.get('getAlbum', { id: x.id })).album || {}).song); p(out.length, 0); } if (al.length < N) break; }
    return out;
  }
  song(it, dir) {
    const suf = str(it.suffix).toLowerCase(), fmt = fmtOf(suf === 'm4a' && it.bitDepth > 0 && it.bitRate > 400 ? 'alac' : suf, suf), artist = joinN(it.artists, 'name') || str(it.artist), aa = joinN(it.albumArtists, 'name') || str(it.displayAlbumArtist), album = str(it.album);
    const t = { id: it.id, ext: extOf(fmt, suf), vdir: dir(it.albumId || '', aa || artist, album), size: it.size || 0, title: str(it.title) || 'Unknown', artist: artist || 'Unknown Artist', albumArtist: aa, aaTag: !!aa, album: album || 'Unknown Album', genre: joinN(it.genres, 'name') || str(it.genre), label: '', composer: str(it.displayComposer), year: it.year || 0, track: it.track || 0, disc: it.discNumber || 0, dur: it.duration || 0,
      bits: /FLAC|ALAC|WAV/.test(fmt) ? it.bitDepth || 0 : 0, khz: Math.round((it.samplingRate || 0) / 100) / 10, fmt, kbps: it.bitRate || 0, lyric: '', added: iso(it.created) };
    if (it.coverArt) { t.coverId = it.coverArt; t.coverTag = it.coverArt; } return t;
  }
  open(id, pos, len) { return openHttp(h => this.http.send('GET', this.url('stream', { id, format: 'raw' }), h), pos, len); }
  async cover(id) { const r = await this.http.send('GET', this.url('getCoverArt', { id, size: 1000 })); if (!good(r)) throw status(r); if (/json/.test(r.headers['content-type'] || '')) { r.stream.resume(); throw new NetError('notfound', 'No cover'); } return all(r); }
  async lyrics(id) {
    let r; try { r = await this.get('getLyricsBySongId', { id }); } catch (e) { if (['unreachable', 'auth', 'proxy'].includes(e.code)) throw e; return ''; }
    const a = (r.lyricsList || {}).structuredLyrics || [], b = a.find(x => x.synced) || a[0]; if (!b) return ''; return (b.line || []).map(l => (b.synced ? lrcTime((l.start || 0) - (b.offset || 0)) : '') + str(l.value)).join('\n');
  }
  close() { this.http.close(); }
}
const unxml = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&#x([0-9a-f]+);/gi, (m, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d+);/g, (m, x) => String.fromCodePoint(+x)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const dec = s => { try { return decodeURIComponent(s); } catch { return s; } };
class WebDav {
  constructor(c) { this.c = c; this.http = new Http(c.pin); this.base = c.base || ''; this.dg = null; this.nc = 0; }
  digest(method, url) {
    const g = this.dg, u = new URL(url), uri = u.pathname + u.search, cn = crypto.randomBytes(8).toString('hex'), n = (++this.nc).toString(16).padStart(8, '0'); let h1 = md5(`${this.c.user}:${g.realm}:${this.c.pass}`); if (/^md5-sess$/i.test(g.algorithm || '')) h1 = md5(`${h1}:${g.nonce}:${cn}`);
    const h2 = md5(`${method}:${uri}`), res = g.qop ? md5(`${h1}:${g.nonce}:${n}:${cn}:auth:${h2}`) : md5(`${h1}:${g.nonce}:${h2}`);
    return Buffer.from(`Digest username="${this.c.user.replace(/(["\\])/g, '\\$1')}", realm="${g.realm}", nonce="${g.nonce}", uri="${uri}", response="${res}"${g.algorithm ? `, algorithm=${g.algorithm}` : ''}${g.opaque != null ? `, opaque="${g.opaque}"` : ''}${g.qop ? `, qop=auth, nc=${n}, cnonce="${cn}"` : ''}`, 'utf8').toString('latin1');
  }
  async send(method, url, h = {}, body = null) {
    for (let i = 0; ; i++) {
      const a = !this.c.user ? {} : { Authorization: this.dg ? this.digest(method, url) : 'Basic ' + Buffer.from(this.c.user + ':' + this.c.pass).toString('base64') }, r = await this.http.send(method, url, { ...h, ...a }, body); if (r.status !== 401 || !this.c.user || i) return r;
      const w = String(r.headers['www-authenticate'] || ''), at = w.search(/digest\s/i); if (at < 0) return r; const d = w.slice(at), par = k => { const m = new RegExp('(?:^|[\\s,])' + k + '\\s*=\\s*(?:"([^"]*)"|([^\\s,]+))', 'i').exec(d); return m ? m[1] ?? m[2] : null; }; if (/^sha-256/i.test(par('algorithm') || '')) return r;
      r.stream.resume(); this.dg = { nonce: par('nonce') || '', realm: par('realm') || '', opaque: par('opaque'), algorithm: par('algorithm') || '', qop: /(^|,\s*)auth(\s*,|$)/i.test(par('qop') || '') ? 'auth' : '' }; this.nc = 0;
    }
  }
  at(p) { return addr(this.base, p.split('/').filter(Boolean)); }
  async folder(p, out, dirs) {
    const r = await this.send('PROPFIND', this.at(p) + '/', { Depth: '1', 'Content-Type': 'application/xml' }, Buffer.from('<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>'));
    if (r.status === 405 || r.status === 501 || (good(r) && r.status !== 207)) { r.stream.resume(); throw new NetError('server', 'This address is not a WebDAV folder'); } if (r.status !== 207) throw status(r);
    const plain = h => { try { return '/' + new URL(h, r.url).pathname.split('/').filter(Boolean).map(dec).join('/'); } catch { return ''; } }, self = plain(r.url), xml = (await all(r)).toString('utf8'), one = (s, k) => { const m = new RegExp(`<(?:[\\w-]+:)?${k}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${k}>`, 'i').exec(s); return m ? unxml(m[1]).trim() : ''; };
    for (const [, e] of xml.matchAll(/<(?:[\w-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
      const x = plain(one(e, 'href')), pre = self === '/' ? '/' : self + '/'; if (!x || x === self || !x.startsWith(pre)) continue; const n = x.slice(pre.length); if (!n || n.includes('/')) continue; const rel = p ? p + '/' + n : n;
      if (/<(?:[\w-]+:)?collection[\s/>]/i.test(e)) dirs.push(rel); else out.push({ path: rel, size: +one(e, 'getcontentlength') || 0, modified: Date.parse(one(e, 'getlastmodified')) || 0 });
    }
  }
  login() { return firstThatAnswers(this.c.url, async u => { this.base = u; this.dg = null; await this.folder('', [], []); return { base: u, pass: this.c.pass, server: new URL(u).hostname }; }); }
  async files(p) { const out = [], dirs = [''], seen = new Set(); while (dirs.length) { const d = dirs.shift(); if (seen.has(d) || /(^|\/)\./.test(d) || d.includes('@eaDir')) continue; seen.add(d); try { await this.folder(d, out, dirs); } catch (e) { if (!d || !['forbidden', 'notfound'].includes(e.code)) throw e; } p(out.length, 0); } return out; }
  open(id, pos, len) { return openHttp(h => this.send('GET', this.at(id), h), pos, len); }
  async cover(id) { return all(await this.open(id, 0)); }
  async lyrics() { return ''; }
  close() { this.http.close(); }
}
const G = { api: 'https://www.googleapis.com', token: 'https://oauth2.googleapis.com/token', page: 'https://accounts.google.com/o/oauth2/v2/auth' };   // changed only by tests
const FOLDER = 'application/vnd.google-apps.folder';
async function googleToken(h, form) {
  const r = await h.send('POST', G.token, { 'Content-Type': 'application/x-www-form-urlencoded' }, Buffer.from(new URLSearchParams(form).toString())), ok = good(r), o = await jsonOf(r, 'Google answered with error ' + r.status); if (ok && o.access_token) return o; const e = String(o.error || '');
  throw new NetError('input', e === 'invalid_grant' ? 'Google signed this app out. Sign in with Google again. (A project in Testing is signed out every 7 days: the last step of the guide stops that.)' : e.startsWith('invalid_client') || e === 'unauthorized_client' ? 'Google does not know this client ID and secret. Copy both again.' : 'Google said: ' + (o.error_description || e));
}
class GDrive {
  constructor(c) {
    this.c = c; this.http = new Http(''); this.oauth = !!c.refresh; const u = String(c.url || '').trim(), m = /(?:\/folders\/|[?&]id=)([A-Za-z0-9_-]{10,})/.exec(u); this.root = m ? m[1] : /^[A-Za-z0-9_-]{10,}$/.test(u) ? u : !u && this.oauth ? 'root' : '';
    if (!this.root) throw new NetError('input', 'Paste the link of a Google Drive folder. It looks like drive.google.com/drive/folders/...'); this.rk = (/[?&]resourcekey=([A-Za-z0-9_-]+)/.exec(u) || [])[1] || ''; this.until = 0;
  }
  async token(fresh) { if (!fresh && this.acc && Date.now() < this.until) return this.acc; if (!this.tp) this.tp = googleToken(this.http, { grant_type: 'refresh_token', refresh_token: this.c.refresh, client_id: this.c.user, client_secret: this.c.pass }).then(o => { this.acc = o.access_token; this.until = Date.now() + Math.max(60, (o.expires_in || 3600) - 120) * 1000; }).finally(() => { this.tp = null; }); await this.tp; return this.acc; }
  async send(url, h = {}) {
    for (let i = 0; ; i++) {
      const a = this.oauth ? { Authorization: 'Bearer ' + await this.token(i > 0 && this.renew) } : { 'X-Goog-Api-Key': String(this.c.pass || '').trim() }; this.renew = false; if (this.rk) a['X-Goog-Drive-Resource-Keys'] = this.root + '/' + this.rk;
      const r = await this.http.send('GET', url, { ...h, ...a }); if (good(r) || r.status === 416) return r; const c = r.status; let why = '', msg = ''; try { const e = JSON.parse((await all(r)).toString('utf8')).error; msg = e.message || ''; why = ((e.errors || [])[0] || {}).reason || ''; } catch { }
      if (c === 401 && this.oauth && !i) { this.renew = true; continue; } if ((c === 429 || c >= 500 || why.includes('ateLimitExceeded')) && i < 5) { await sleep(700 << i); continue; }
      if (c === 404) throw new NetError('notfound', this.oauth ? 'Google Drive has no such folder or file for this account' : 'Google Drive can not open this folder. Share it as "Anyone with the link" and copy the link again.');
      if (msg.includes('API key not valid') || why === 'keyInvalid') throw new NetError('input', 'Google does not know this API key. Copy it again.');
      if (why === 'accessNotConfigured' || msg.includes('has not been used in project')) throw new NetError('input', 'The Google Drive API is not switched on in your Google Cloud project yet. Switch it on, wait a few minutes and try again.');
      if (why === 'downloadQuotaExceeded') throw new NetError('server', 'Google limits this file for now because it was opened too often. Try again later.'); throw new NetError(c === 401 ? 'input' : 'server', 'Google Drive said: ' + (msg || 'error ' + c));
    }
  }
  api(id, q) { return addr(G.api, ['drive', 'v3', 'files', ...(id ? [id] : [])], { supportsAllDrives: true, ...q }); }
  async json(id, q) { return jsonOf(await this.send(this.api(id, q)), 'Google Drive sent something unreadable'); }
  async login() {
    if (!this.oauth && !String(this.c.pass || '').trim()) throw new NetError('input', 'Paste your Google API key'); const f = await this.json(this.root, { fields: 'id,name,mimeType' }); if (f.mimeType !== FOLDER) throw new NetError('input', 'That link is a file, not a folder');
    return { base: 'drive:' + f.id, serverId: f.id, pass: this.c.pass || '', refresh: this.c.refresh || '', server: this.root === 'root' ? 'Google Drive' : f.name };
  }
  async files(p) {
    const out = [], dirs = [[this.root, '']], seen = new Set(), ids = new Set();
    while (dirs.length) {
      const [d, at] = dirs.shift(); if (seen.has(d)) continue; seen.add(d); let page = '';
      do {
        const r = await this.json('', { includeItemsFromAllDrives: true, q: `'${d}' in parents and trashed = false`, pageSize: 1000, orderBy: 'name', fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,shortcutDetails(targetId,targetMimeType))', ...(page ? { pageToken: page } : {}) }); page = r.nextPageToken || '';
        for (const f of r.files || []) { const s = f.shortcutDetails, id = s ? s.targetId : f.id, mt = s ? s.targetMimeType : f.mimeType, n = piece(f.name, 'file'), rel = at ? at + '/' + n : n; if (mt === FOLDER) dirs.push([id, rel]); else if (!String(mt).startsWith('application/vnd.google-apps') && !ids.has(id)) { ids.add(id); out.push({ path: rel, ref: id, size: +f.size || 0, modified: iso(f.modifiedTime) }); } }
        p(out.length, 0);
      } while (page);
    }
    return out;
  }
  open(id, pos, len) { return openHttp(h => this.send(this.api(id, { alt: 'media' }), h), pos, len); }
  async cover(id) { return all(await this.open(id, 0)); }
  async lyrics() { return ''; }
  close() { this.http.close(); }
}
/** "Sign in with Google": the browser comes back to a small address on this PC (127.0.0.1) with a one-time code. PKCE + state: nobody else can use it. */
async function googleLogin(id, secret, openBrowser, { onServer = () => {} } = {}) {
  id = String(id || '').trim(); secret = String(secret || '').trim(); if (!id || !secret) throw new NetError('input', 'Paste the client ID and the client secret'); const ver = crypto.randomBytes(32).toString('hex'), state = crypto.randomBytes(16).toString('hex'), srv = http.createServer();
  try {
    await new Promise((res, rej) => { srv.once('error', rej); srv.listen(0, '127.0.0.1', res); }); onServer(srv); const back = 'http://127.0.0.1:' + srv.address().port;
    const got = new Promise((res, rej) => {
      const t = setTimeout(() => rej(new NetError('input', 'Google sign-in took too long. Try again.')), 10 * 60000); srv.once('close', () => { clearTimeout(t); rej(new NetError('input', 'Google sign-in was cancelled')); });
      srv.on('request', (q, r) => { const p = new URL(q.url, back).searchParams, ours = p.get('state') === state, code = ours && p.get('code'), err = ours && p.get('error'); r.writeHead(ours ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' }); r.end(`<!doctype html><body style="background:#000;color:#fff;font:18px sans-serif;padding:2em">${code ? 'Signed in. Go back to Liquid Dark.' : ours ? 'Not signed in. Go back to Liquid Dark.' : 'Nothing here.'}`); if (code) { clearTimeout(t); res(code); } else if (err) { clearTimeout(t); rej(new NetError('input', err === 'access_denied' ? 'Google sign-in was cancelled' : 'Google said: ' + err)); } });
    }); got.catch(() => {});
    const u = new URL(G.page); for (const [k, v] of Object.entries({ client_id: id, redirect_uri: back, response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.readonly', code_challenge: crypto.createHash('sha256').update(ver).digest('base64url'), code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', state })) u.searchParams.set(k, v);
    await openBrowser(u.href); const code = await got, h = new Http(''); try { const o = await googleToken(h, { grant_type: 'authorization_code', code, client_id: id, client_secret: secret, redirect_uri: back, code_verifier: ver }); if (!o.refresh_token) throw new NetError('server', 'Google did not allow a lasting sign-in. Try again.'); return o.refresh_token; } finally { h.close(); }
  } finally { srv.close(); }
}
const make = c => { const K = { jellyfin: Jellyfin, subsonic: Subsonic, webdav: WebDav, gdrive: GDrive }[c.type]; if (!K) throw new NetError('input', 'Unknown kind of server: ' + c.type); return new K(c); };
module.exports = { NetError, setProxy, make, addresses, isLocalHost, googleLogin, Http, all, good, piece, sha256, G };
