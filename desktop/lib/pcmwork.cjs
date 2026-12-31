'use strict';
/* Liquid Dark for Windows: listening work off the main thread (started by lib/pcm.cjs).
 *  edges  {file, durMs} -> { head, tail, durMs }   the first 15 s and the last 40 s, mono 16 kHz, through AudioEdges (smart crossfade, skip silence)
 *  vocal  {file}        -> { hop, n, data }         the whole song, mono at its own rate, through VocalOnsets (Perfect sync, same bytes as the phone) */
const { parentPort, workerData } = require('node:worker_threads');
const { spawn } = require('node:child_process');
const AE = require('./audioedges.cjs'), VO = require('./vocalonsets.cjs');
const FF = workerData.ff;

function decodeMono(file, { start = 0, fromEnd = 0, len = 0, rate = 0 } = {}) {
  return new Promise((res, rej) => {
    const a = ['-hide_banner', '-nostdin', '-loglevel', 'info'];
    if (fromEnd > 0) a.push('-sseof', '-' + fromEnd.toFixed(3)); else if (start > 0) a.push('-ss', start.toFixed(3));
    if (len > 0) a.push('-t', len.toFixed(3));
    a.push('-i', file, '-map', '0:a:0', '-vn', '-ac', '1'); if (rate) a.push('-ar', String(rate)); a.push('-f', 'f32le', 'pipe:1');
    const p = spawn(FF, a, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), bufs = []; let err = '', got = 0;
    p.stdout.on('data', b => { bufs.push(b); got += b.length; });
    p.stderr.on('data', b => { err = (err + b).slice(-4000); });
    p.on('error', rej);
    p.on('close', code => {
      if (!got) return rej(new Error((err.split('\n').filter(Boolean).pop() || 'could not decode').trim()));
      const all = Buffer.concat(bufs), n = Math.floor(all.length / 4), f = new Float32Array(n);
      for (let i = 0; i < n; i++) f[i] = all.readFloatLE(i * 4);
      const m = /Output #0[\s\S]*?Audio:[^\n]*?(\d{4,6}) Hz/.exec(err);
      res({ mono: f, rate: rate || (m ? +m[1] : 44100) });
    });
  });
}
async function edges({ file, durMs }) {
  const R = 16000;
  const [h, t] = await Promise.all([decodeMono(file, { len: AE.HEAD_SCAN_MS / 1000, rate: R }), decodeMono(file, { fromEnd: AE.TAIL_SCAN_MS / 1000, rate: R })]);
  const head = AE.head(AE.envelope(h.mono, R)), tail = AE.tail(AE.envelope(t.mono, R));
  return { head, tail, durMs };
}
async function vocal({ file }) {
  const { mono, rate } = await decodeMono(file);
  const bytes = VO.analyze(mono, rate);
  return { hop: VO.HOP_MS, n: bytes.length / 2, data: Buffer.from(bytes).toString('base64'), rate };
}
parentPort.on('message', async m => {
  try { const r = m.kind === 'edges' ? await edges(m.args) : m.kind === 'vocal' ? await vocal(m.args) : null; parentPort.postMessage({ n: m.n, r }); }
  catch (e) { parentPort.postMessage({ n: m.n, err: (e && e.message) || String(e) }); }
});
