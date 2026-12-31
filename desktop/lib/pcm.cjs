'use strict';
/* Liquid Dark for Windows: the decoder. Every song is decoded by ffmpeg (bundled: ffmpeg-static) in the main process and streamed to the page as raw
 * 32-bit float stereo PCM at the page's audio rate; the page's player (lib/engine.cjs + its AudioWorklet) plays the samples back to back. So:
 *  - every format plays, ALAC (Apple Lossless .m4a) included (Chromium itself has no ALAC decoder);
 *  - songs join sample-exactly (true gapless), like ExoPlayer on the phone;
 *  - speed and pitch are separate: rubberband when this ffmpeg has it, else asetrate + atempo (both keep the other one where it is);
 *  - only files inside the music folders (or picked by the person) are opened (allowed()).
 * The page asks:  pcm-open {id, uri, start, len, speed, pitch, rate} -> 'pcm' (id, bytes) ... 'pcm-end' (id, ok, error)
 *                 pcm-flow {id, go}  (back-pressure: the page holds a few seconds, ffmpeg waits)      pcm-close {id}
 * Also, off the main thread (lib/pcmwork.cjs): edges() for smart crossfade / skip silence, vocal() for Perfect sync. */
const { spawn, execFile } = require('node:child_process');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { fileOf } = require('./paths.cjs');
const { isOnline } = require('./online.cjs');

function ffmpegPath() {
  if (process.env.LF_FFMPEG) return process.env.LF_FFMPEG;   // tests / development
  try { return require('ffmpeg-static').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep).replace('app.asar/', 'app.asar.unpacked/'); } catch { return 'ffmpeg'; }
}
/** atempo accepts 0.5 .. 2 per step on every ffmpeg version: chain steps for anything else */
function atempoChain(t) { const out = []; t = Math.max(0.1, Math.min(10, t)); while (t < 0.5 - 1e-9) { out.push('atempo=0.5'); t /= 0.5; } while (t > 2 + 1e-9) { out.push('atempo=2'); t /= 2; } if (Math.abs(t - 1) > 1e-4) out.push('atempo=' + t.toFixed(6)); return out; }
/** the ffmpeg audio filter chain for a speed and a pitch (both 0.5 .. 2, 1 = as recorded); rate = the output rate */
function filterChain(speed, pitch, rate, caps = {}) {
  const sp = Math.max(0.5, Math.min(2, +speed || 1)), pi = Math.max(0.5, Math.min(2, +pitch || 1));
  const f = ['aresample=' + rate];
  if (Math.abs(sp - 1) < 1e-4 && Math.abs(pi - 1) < 1e-4) return f;
  if (caps.rubberband) { f.push(`rubberband=tempo=${sp.toFixed(6)}:pitch=${pi.toFixed(6)}:pitchq=quality:transients=smooth`); return f; }
  if (Math.abs(pi - 1) >= 1e-4) { f.push('asetrate=' + Math.round(rate * pi), 'aresample=' + rate); f.push(...atempoChain(sp / pi)); }   // faster+higher, then the tempo put back
  else f.push(...atempoChain(sp));
  return f;
}
function ffArgs({ file, start = 0, len = 0, speed = 1, pitch = 1, rate = 48000, caps = {} }) {
  const a = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (start > 0.001) a.push('-ss', (+start).toFixed(3));
  if (len > 0.001) a.push('-t', (+len).toFixed(3));   // before -i: read only this much of the song (skip silence at the end)
  a.push('-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn', '-af', filterChain(speed, pitch, rate, caps).join(','), '-ac', '2', '-ar', String(rate), '-f', 'f32le', 'pipe:1');
  return a;
}

function create({ log = () => {}, allowed = () => true, send, durOf = () => 0, online = null }) {   // online: lib/online.cjs (songs on a server)
  const FF = ffmpegPath();
  let capsP = null;
  const caps = () => capsP || (capsP = new Promise(res => execFile(FF, ['-hide_banner', '-filters'], { maxBuffer: 4 << 20, windowsHide: true }, (e, out) => res({ rubberband: !e && process.env.LF_NO_RUBBERBAND !== '1' && /\brubberband\b/.test(String(out)), ok: !e }))));
  const streams = new Map();   // id -> { proc, rest, paused }
  const isNet = uri => !!online && isOnline(uri), srcOf = async uri => (isNet(uri) ? online.playable(uri) : resolveFile(uri)), lenOf = (uri, file) => (isNet(uri) ? online.durOf(uri) : durOf(file));
  const env = { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };   // ffmpeg reads a server's song from this PC, never through a proxy
  const resolveFile = uri => { const f = fileOf(uri) || uri; if (!f || !path.isAbsolute(f)) throw new Error('not a file'); if (!allowed(f)) throw new Error('not allowed'); return f; };

  async function open({ id, uri, start = 0, len = 0, speed = 1, pitch = 1, rate = 48000 }) {
    close({ id });
    let file; const st0 = { closed: false, proc: { kill() { }, stdout: { resume() { }, pause() { } } } }; streams.set(id, st0);
    try { file = await srcOf(uri); } catch (e) { if (streams.get(id) === st0) streams.delete(id); if (st0.closed) return { ok: false }; const w = isNet(uri) && online.why(uri); send('pcm-end', id, false, e.message, w || null); return { ok: false }; }
    const c = await caps(); if (st0.closed || streams.get(id) !== st0) return { ok: false };   // closed while the server was asked
    const proc = spawn(FF, ffArgs({ file, start, len, speed, pitch, rate, caps: c }), { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const st = { proc, rest: null, err: '', got: 0, closed: false }; streams.set(id, st);
    proc.stdout.on('data', b => {
      if (st.closed) return;
      if (st.rest) { b = Buffer.concat([st.rest, b]); st.rest = null; }
      const whole = b.length - (b.length % 8); if (whole < b.length) st.rest = Buffer.from(b.subarray(whole));   // 8 bytes = one stereo float frame
      if (whole > 0) { st.got += whole; send('pcm', id, b.subarray(0, whole)); }
    });
    proc.stderr.on('data', b => { st.err = (st.err + b).slice(-600); });
    proc.on('error', e => { st.err += ' ' + e.message; });
    proc.on('close', code => { if (streams.get(id) === st) streams.delete(id); if (st.closed) return; const ok = st.got > 0 || code === 0; if (!ok) log('decoder: ' + path.basename(file) + ': ' + (st.err.trim() || 'exit ' + code)); const w = !ok && isNet(uri) ? online.why(uri) : null; send('pcm-end', id, ok, ok ? '' : w ? w.message : (st.err.trim() || 'could not decode'), w); });
    return { ok: true, rubberband: c.rubberband, durMs: lenOf(uri, file) };
  }
  function flow({ id, go }) { const st = streams.get(id); if (!st) return; try { if (go) st.proc.stdout.resume(); else st.proc.stdout.pause(); } catch { } }
  function close({ id }) { const st = streams.get(id); if (!st) return; st.closed = true; streams.delete(id); try { st.proc.kill(); } catch { } }
  function closeAll() { for (const id of [...streams.keys()]) close({ id }); }

  /* heavy listening (smart crossfade edges, Perfect sync) runs in a worker thread, so the music never waits on it */
  let worker = null, seq = 0; const waiting = new Map();
  function work(kind, args) {
    if (!worker) {
      const wf = path.join(__dirname, 'pcmwork.cjs').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);   // the installed app: unpacked next to app.asar (package.json asarUnpack)
      worker = new Worker(wf, { workerData: { ff: FF } });
      worker.on('message', m => { const w = waiting.get(m.n); if (!w) return; waiting.delete(m.n); m.err ? w.rej(new Error(m.err)) : w.res(m.r); });
      worker.on('error', e => { log('listening worker: ' + e.message); for (const w of waiting.values()) w.rej(e); waiting.clear(); worker = null; });
    }
    return new Promise((res, rej) => { const n = ++seq; waiting.set(n, { res, rej }); worker.postMessage({ n, kind, args }); });
  }
  const edges = async ({ uri, durMs }) => { const file = await srcOf(uri); return work('edges', { file, durMs: +durMs || lenOf(uri, file) }); };
  const duration = ({ uri }) => { try { return { durMs: isNet(uri) ? online.durOf(uri) : durOf(resolveFile(uri)) }; } catch { return { durMs: 0 }; } };
  const vocal = async ({ uri }) => work('vocal', { file: await srcOf(uri) });
  return { open, flow, close, closeAll, caps, edges, vocal, duration, ffmpeg: FF };
}
module.exports = { create, filterChain, atempoChain, ffArgs, ffmpegPath };
