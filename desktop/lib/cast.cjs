'use strict';
/* Liquid Dark for Windows: casting (v405b). Chromecast, Google / Nest speakers and displays, TVs with Chromecast built in, on the same Wi-Fi / network.
 *  - finding them: mDNS "_googlecast._tcp" (multicast-dns, plain JavaScript);
 *  - talking to them: the Cast v2 protocol (castv2-client), the Default Media Receiver (Google's own player on the device);
 *  - the music: a small web server on this PC (only while casting, only the song being cast, through a random secret address); the device downloads it.
 *    Songs the device can not decode (ALAC) are turned into FLAC first (ffmpeg, kept in the app's cast folder);
 *  - control: play / pause / seek / stop / volume; the status every second goes to the page (position, playing, finished).
 * Windows asks once to allow Liquid Dark on private networks (Windows Defender Firewall): Allow is needed for the device to fetch the music. */
const http = require('node:http'), os = require('node:os'), fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const TYPES = { '.flac': 'audio/flac', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.wave': 'audio/wav',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' };
/** pick this PC's address on the same network as the device */
function lanIp(deviceIp) {
  const all = []; for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) all.push(a);
  const n = s => s.split('.').map(Number), same = (a, b, mask) => { const x = n(a), y = n(b), m = n(mask); return x.every((v, i) => (v & m[i]) === (y[i] & m[i])); };
  const hit = deviceIp && all.find(a => a.netmask && same(a.address, deviceIp, a.netmask));
  return (hit || all[0] || { address: '127.0.0.1' }).address;
}
/** mDNS answers -> devices { id, name, host, port, model } */
function parseAnswers(packet, found) {
  const rr = [...(packet.answers || []), ...(packet.additionals || [])];
  const srv = {}, txt = {}, a = {};
  for (const r of rr) {
    if (r.type === 'SRV') srv[r.name] = r.data;
    else if (r.type === 'TXT') { const o = {}; for (const b of [].concat(r.data || [])) { const s = Buffer.isBuffer(b) ? b.toString() : String(b); const k = s.indexOf('='); if (k > 0) o[s.slice(0, k)] = s.slice(k + 1); } txt[r.name] = o; }
    else if (r.type === 'A') a[r.name] = r.data;
  }
  for (const r of rr) if (r.type === 'PTR' && /_googlecast\._tcp/.test(r.name)) {
    const inst = r.data, s = srv[inst], t = txt[inst] || {}, host = s && a[s.target];
    if (!s || !host) continue;
    const id = t.id || inst;
    found.set(id, { id, name: t.fn || inst.split('._googlecast')[0], host, port: s.port || 8009, model: t.md || '' });
  }
  return found;
}

function create({ log = () => {}, dataDir, allowed = () => true, ffmpeg = 'ffmpeg', onStatus = () => {} }) {
  let mdns = null, found = new Map(), scanning = null;
  let client = null, player = null, device = null, server = null, port = 0, poll = 0, last = null, files = new Map(), loadSeq = 0, vol = 1, volFade = 1;

  function scan(ms = 3500) {
    if (scanning) return scanning;
    scanning = new Promise(res => {
      try { if (!mdns) { mdns = require('multicast-dns')(); mdns.on('response', p => parseAnswers(p, found)); mdns.on('error', e => log('cast search: ' + e.message)); } } catch (e) { log('cast search: ' + e.message); res([]); scanning = null; return; }
      const ask = () => { try { mdns.query({ questions: [{ name: '_googlecast._tcp.local', type: 'PTR' }] }); } catch { } };
      ask(); const t = setInterval(ask, 1000);
      setTimeout(() => { clearInterval(t); scanning = null; res([...found.values()]); }, ms);
    });
    return scanning;
  }
  /* ---------- the music server ---------- */
  async function serve() {
    if (server) return port;
    server = http.createServer(async (req, resp) => {
      const m = /^\/(m|c)\/([0-9a-f]{32})\//.exec(req.url || ''), f = m && files.get(m[2]);
      if (!f) { resp.writeHead(404); return resp.end(); }
      let st; try { st = await fsp.stat(f); } catch { resp.writeHead(404); return resp.end(); }
      const type = TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', size = st.size, range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
      if (range) {
        let a = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1]), b = range[1] !== '' && range[2] !== '' ? Number(range[2]) : size - 1; b = Math.min(b, size - 1);
        if (a >= size) { resp.writeHead(416, { 'Content-Range': `bytes */${size}` }); return resp.end(); }
        resp.writeHead(206, { ...head, 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${size}` });
        if (req.method === 'HEAD') return resp.end();
        return fs.createReadStream(f, { start: a, end: b }).pipe(resp);
      }
      resp.writeHead(200, { ...head, 'Content-Length': size }); if (req.method === 'HEAD') return resp.end();
      fs.createReadStream(f).pipe(resp);
    });
    await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '0.0.0.0', res); });
    port = server.address().port; return port;
  }
  const share = (kind, f) => { const tok = crypto.randomBytes(16).toString('hex'); files.set(tok, f); if (files.size > 40) files.delete(files.keys().next().value); return `http://${lanIp(device && device.host)}:${port}/${kind}/${tok}/${encodeURIComponent(path.basename(f))}`; };
  /** ALAC (and anything else a cast device can not decode) -> FLAC, once per file version */
  async function castable(file) {
    const ext = path.extname(file).toLowerCase();
    if (ext !== '.m4a' && ext !== '.mp4') return file;
    const codec = await new Promise(res => execFile(ffmpeg, ['-hide_banner', '-i', file], { windowsHide: true }, (e, o, err) => { const m = /Audio:\s*(\w+)/.exec(String(err)); res(m ? m[1] : ''); }));
    if (codec !== 'alac') return file;
    const st = fs.statSync(file), dir = path.join(dataDir, 'cast'), out = path.join(dir, crypto.createHash('sha1').update(file + '|' + st.size + '|' + st.mtimeMs).digest('hex') + '.flac');
    if (fs.existsSync(out)) return out;
    fs.mkdirSync(dir, { recursive: true });
    for (const n of fs.readdirSync(dir)) if (Date.now() - fs.statSync(path.join(dir, n)).mtimeMs > 86400000) try { fs.unlinkSync(path.join(dir, n)); } catch { }
    await new Promise((res, rej) => execFile(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-map', '0:a:0', '-c:a', 'flac', out + '.part.flac'], { windowsHide: true }, e => (e ? rej(e) : res())));
    fs.renameSync(out + '.part.flac', out); return out;
  }
  /* ---------- the device ---------- */
  function cleanup(reason) {
    clearInterval(poll); poll = 0;
    try { client && client.close(); } catch { }
    const was = device; client = null; player = null; device = null; last = null;
    if (server) { try { server.close(); } catch { } server = null; files.clear(); }
    if (was) onStatus({ on: false, name: was.name, reason: reason || '' });
  }
  async function connect(id) {
    if (!found.has(id)) await scan(2500);
    const d = found.get(id); if (!d) throw new Error('That device is gone. Search again.');
    if (device) cleanup('switch');
    const { Client, DefaultMediaReceiver } = require('castv2-client');
    const c = new Client();
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('The device did not answer')), 10000); c.on('error', e => { clearTimeout(t); rej(e); }); c.connect({ host: d.host, port: d.port }, () => { clearTimeout(t); res(); }); });
    c.removeAllListeners('error'); c.on('error', e => { log('cast: ' + e.message); cleanup('lost'); });
    const p = await new Promise((res, rej) => c.launch(DefaultMediaReceiver, (e, pl) => (e ? rej(e) : res(pl))));
    client = c; player = p; device = d;
    p.on('status', s => status(s));
    try { const v = await new Promise(res => c.getVolume((e, x) => res(e ? null : x))); if (v && typeof v.level === 'number') vol = v.level; } catch { }
    await serve();
    clearInterval(poll); poll = setInterval(() => { if (player) player.getStatus((e, s) => { if (!e && s) status(s); }); }, 1000);
    onStatus({ on: true, name: d.name });
    return { name: d.name };
  }
  function status(s) {
    if (!s) return;
    last = { ...(last || {}), ...s, at: Date.now() };
    onStatus({ on: true, name: device && device.name, state: s.playerState, idleReason: s.idleReason || '', pos: s.currentTime, seq: loadSeq });
  }
  async function load({ file, cover, title, artist, album, start = 0, autoplay = true }) {
    if (!player) throw new Error('not casting');
    if (!allowed(file)) throw new Error('not allowed');
    const src = await castable(file), seq = ++loadSeq;
    const media = { contentId: share('m', src), contentType: TYPES[path.extname(src).toLowerCase()] || 'audio/mpeg', streamType: 'BUFFERED',
      metadata: { type: 0, metadataType: 3, title: title || '', artist: artist || '', albumName: album || '', images: cover && fs.existsSync(cover) ? [{ url: share('c', cover) }] : [] } };
    await new Promise((res, rej) => player.load(media, { autoplay: !!autoplay, currentTime: Math.max(0, +start || 0) }, (e, s) => (e ? rej(e) : res(s))));
    return { seq };
  }
  const cmd = (fn, ...a) => new Promise((res, rej) => { if (!player) return rej(new Error('not casting')); player[fn](...a, (e, s) => (e ? rej(e) : res(s || {}))); });
  function setVolume(level) { vol = Math.max(0, Math.min(1, level)); return applyVol(); }
  function fade(k) { volFade = Math.max(0, Math.min(1, k)); return applyVol(); }
  function applyVol() { return new Promise(res => { if (!client) return res({}); client.setVolume({ level: vol * volFade }, () => res({})); }); }
  async function stop() { if (!client) return {}; try { await new Promise(res => client.stop(player, () => res())); } catch { } const pos = last ? last.currentTime || 0 : 0; cleanup('stopped'); return { pos }; }
  return {
    scan, connect, load, stop, setVolume, fade,
    play: () => cmd('play'), pause: () => cmd('pause'), seek: sec => cmd('seek', Math.max(0, +sec || 0)),
    state: () => ({ on: !!device, name: device ? device.name : '', pos: last ? last.currentTime || 0 : 0, playerState: last ? last.playerState : '' }),
    close: () => { cleanup(''); try { mdns && mdns.destroy(); } catch { } mdns = null; },
  };
}
module.exports = { create, parseAnswers, lanIp };
