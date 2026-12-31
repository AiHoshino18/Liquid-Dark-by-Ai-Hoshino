'use strict';
/* Liquid Dark for Windows: the player. Runs inside the app window (loaded by preload.cjs) and answers the SAME calls and sends the SAME events as the
 * Android playback service (native-android/PlaybackService.java via LiquidNative), so src/native.js and the whole app work unchanged:
 *   calls  play pause resume next prev seek setRepeat addNext addToQueue moveItem removeItem clearQueue replaceTail restore setArtwork
 *          setSleepTimer cancelSleepTimer getSleepTimer setAudioFx vocalOnsets   (+ Windows: outputs setOutput; casting in lib/castctl.cjs)
 *   events onTrackChanged {index}  onState {playing}  onProgress {pos}  onPlayCounted  onSleepTimer {active, endOfSong, endsInMs, fired}
 * Sound (v405b): ffmpeg decodes every song in the main process (lib/pcm.cjs) and streams raw stereo float samples here; an AudioWorklet ("lf-stream",
 * one per deck) plays them. A deck holds a QUEUE of songs, so:
 *  - gapless: the next song is decoded ahead and its first sample follows the last sample of the current one (no gap, like ExoPlayer);
 *  - every format plays (ALAC too); speed and pitch are separate (ffmpeg rubberband, or asetrate + atempo);
 *  - crossfade: the second deck, AudioEdges.plan() (listens where the music really ends / starts; the next song of the same album is never blended);
 *  - skip silence: the next song starts where its sound starts, the current one ends where its sound ends (sample-exact, no seek);
 *  - volume levelling: ReplayGain / R128 (AudioFxMath rules, never above 1), per song inside the queue; the sleep timer fades the master;
 *  - the listening history: the ListenTracker rules, saved by the main process in the same SQLite tables as on Android;
 *  - Windows: media keys and the media overlay (Media Session), taskbar / tray / widget through 'np' state; any output device (setSinkId). */
const AE = require('./audioedges.cjs');

/* the AudioWorklet: a queue of segments (songs) per deck, each fed in chunks; plays them back to back, reports where it is */
const WORKLET = `
class LfStream extends AudioWorkletProcessor {
  constructor() {
    super(); this.q = []; this.playing = false; this.rep = 0;
    this.port.onmessage = e => { const m = e.data, s = m.id != null ? this.q.find(x => x.id === m.id) : null;
      switch (m.t) {
        case 'seg': this.q.push({ id: m.id, bufs: [], off: 0, ended: false, played: 0, avail: 0, gain: m.gain == null ? 1 : m.gain, limit: 0, started: false }); break;
        case 'data': if (s) { s.bufs.push(m.d); s.avail += m.d.length / 2; } break;
        case 'end': if (s) s.ended = true; break;
        case 'gain': if (s) s.gain = m.g; break;
        case 'limit': if (s) s.limit = m.frames; break;
        case 'drop': this.q = this.q.filter(x => x.id !== m.id); break;
        case 'flush': this.q = []; break;
        case 'play': this.playing = true; break;
        case 'pause': this.playing = false; break;
      } };
  }
  finish(s) { this.q.shift(); this.port.postMessage({ t: 'end', id: s.id, played: s.played }); }
  process(inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] || out[0], n = L.length; let i = 0;
    if (this.playing) {
      while (i < n && this.q.length) {
        const s = this.q[0];
        if (s.limit > 0 && s.played >= s.limit) { this.finish(s); continue; }
        if (!s.bufs.length) { if (s.ended) { this.finish(s); continue; } break; }   // waiting for samples (a moment after a seek)
        if (!s.started) { s.started = true; this.port.postMessage({ t: 'start', id: s.id }); }
        const b = s.bufs[0], g = s.gain, stop = s.limit > 0 ? s.limit : Infinity;
        while (i < n && s.off < b.length && s.played < stop) { L[i] = b[s.off] * g; R[i] = b[s.off + 1] * g; s.off += 2; i++; s.played++; s.avail--; }
        if (s.off >= b.length) { s.bufs.shift(); s.off = 0; }
      }
    }
    for (; i < n; i++) { L[i] = 0; R[i] = 0; }
    if (currentTime - this.rep >= 0.04) { this.rep = currentTime; this.port.postMessage({ t: 'pos', segs: this.q.map(s => [s.id, s.played, s.avail]) }); }
    return true;
  }
}
registerProcessor('lf-stream', LfStream);
class LfTap extends AudioWorkletProcessor {   // tests only (LF_TEST=1): records what the player sends to the speakers
  constructor() { super(); this.on = false; this.port.onmessage = e => { this.on = !!e.data.on; }; }
  process(inputs) { const a = inputs[0]; if (this.on && a && a[0]) this.port.postMessage([a[0].slice(), (a[1] || a[0]).slice()]); return true; }
}
registerProcessor('lf-tap', LfTap);`;

function createEngine({ invoke, send, emit, fileUrl, ipc, test = false }) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
  const RATE = ctx.sampleRate, HIGH = RATE * 8, LOW = RATE * 4;   // frames held ahead per song: ffmpeg waits above 8 s, goes on below 4 s
  const master = ctx.createGain(), volNode = ctx.createGain(); master.connect(volNode); volNode.connect(ctx.destination);   // master = sleep fade; volNode = v405g: the app's own volume (Windows)
  const vol = { v: 1, muted: false }; try { const o = ipc.volGet ? ipc.volGet() : {}; if (o && o.v >= 0 && o.v <= 1) vol.v = o.v; vol.muted = !!(o && o.muted); } catch { }   // kept in the Windows app's desktop.json (written at once; a page's localStorage can be lost when Windows stops the app)
  const volApply = () => { const g = vol.muted ? 0 : vol.v * vol.v; volNode.gain.setTargetAtTime(g, ctx.currentTime, 0.03); try { ipc.send('desk-vol', { v: vol.v, muted: vol.muted }); } catch { } if (remote && remote.active()) ipc.invoke('cast-volume', { level: vol.muted ? 0 : vol.v }).catch(() => {}); };   // squared = sounds even (ears hear loudness roughly that way)
  const ready = ctx.audioWorklet.addModule('app://local/__lf/stream-worklet.js');   // served by main.cjs from WORKLET below (a blob: address is refused for worklets here)
  const decks = [0, 1].map(k => ({ k, node: null, gain: ctx.createGain(), segs: [] }));
  decks.forEach(d => d.gain.connect(master));
  const nodeOf = async d => { if (d.node) return d.node; await ready; d.node = new AudioWorkletNode(ctx, 'lf-stream', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] }); d.node.connect(d.gain); d.node.port.onmessage = e => fromWorklet(d, e.data); return d.node; };
  const post = (d, m, tr) => { if (d.node) d.node.port.postMessage(m, tr || []); };
  let cur = 0, segN = 0;
  const A = () => decks[cur], B = () => decks[1 - cur];
  const segs = new Map();            // id -> seg
  const S = { items: [], index: -1, repeat: 'off', playing: false, seg: null, next: null, restorePos: 0, blend: null, fails: 0 };
  const fx = { crossfadeMs: 0, rgMode: 'off', rgPreDb: 0, speed: 1, pitch: 1, skipSilence: false };
  const sleep = { active: false, endOfSong: false, endsAt: 0 };
  let xf = null;                     // a running crossfade { from, to, until }
  const edgesCache = new Map();
  const item = () => S.items[S.index] || null;
  const segPos = s => s.start + (s.played / RATE) * s.speed;   // seconds in the song
  const posMs = () => Math.round((S.seg ? segPos(S.seg) : S.restorePos) * 1000);
  const durMs = () => { const it = item(); return it ? (it.durMs || (it.dur || 0) * 1000) : 0; };
  async function knowDur(it) { if (!it || it.durMs || it.durTried) return; it.durTried = true; try { const r = await ipc.invoke('pcm-dur', { uri: it.uri }); if (r && r.durMs) it.durMs = r.durMs; } catch { } }   // queue items carry no length: the library knows it
  let remote = null;                 // casting (lib/castctl.cjs): when set, the calls go to the cast device
  const R = () => remote && remote.active();

  /* ---------- segments: a song (from a point, maybe to a point) decoded by ffmpeg into a deck's queue ---------- */
  async function openSeg(d, it, index, startSec = 0, o = {}) {
    const id = 's' + (++segN) + '-' + Date.now().toString(36);
    const seg = { id, d, it, index, start: Math.max(0, startSec), speed: fx.speed, played: 0, avail: 0, held: false, decoded: false, failed: false, started: false, rg: 1, loopOf: o.loopOf || null, gotData: false };
    segs.set(id, seg); d.segs.push(seg);
    await nodeOf(d);
    post(d, { t: 'seg', id, gain: 1 });
    levelFor(seg);
    ipc.invoke('pcm-open', { id, uri: it.uri, start: seg.start, len: o.len || 0, speed: fx.speed, pitch: fx.pitch, rate: RATE }).then(r => { if (r && r.durMs && !it.durMs) it.durMs = r.durMs; }).catch(e => onPcmEnd(id, false, e.message));
    return seg;
  }
  function dropSeg(seg) {
    if (!seg || !segs.has(seg.id)) return;
    segs.delete(seg.id); seg.d.segs = seg.d.segs.filter(x => x !== seg);
    post(seg.d, { t: 'drop', id: seg.id }); ipc.send('pcm-close', { id: seg.id });
  }
  function flushDeck(d) { for (const s of d.segs.slice()) { segs.delete(s.id); ipc.send('pcm-close', { id: s.id }); } d.segs = []; post(d, { t: 'flush' }); }
  async function levelFor(seg) {
    let g = 1;
    if (fx.rgMode !== 'off') { try { const text = await invoke('gainText', { uri: seg.it.uri }); g = AE.factor(AE.pickGain(text, fx.rgMode), fx.rgPreDb); } catch { g = 1; } }
    seg.rg = g; if (segs.has(seg.id)) post(seg.d, { t: 'gain', id: seg.id, g });
  }
  ipc.on('pcm', (id, bytes) => {
    const seg = segs.get(id); if (!seg) return;
    const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const f = new Float32Array(u.byteLength / 4); new Uint8Array(f.buffer).set(u);
    seg.avail += f.length / 2; seg.gotData = true;
    post(seg.d, { t: 'data', id, d: f }, [f.buffer]);
    if (!seg.held && seg.avail > HIGH) { seg.held = true; ipc.send('pcm-flow', { id, go: false }); }
  });
  ipc.on('pcm-end', (id, ok, err, why) => onPcmEnd(id, ok, err, why));
  function onPcmEnd(id, ok, err, why) {
    const seg = segs.get(id); if (!seg) return;
    seg.decoded = true; if (!ok && !seg.gotData) { seg.failed = true; seg.why = why || null; send('log', 'could not play ' + (seg.it.title || seg.it.uri) + ': ' + err); }
    post(seg.d, { t: 'end', id });
  }
  function fromWorklet(d, m) {
    if (m.t === 'pos') {
      for (const [id, played, avail] of m.segs) { const s = segs.get(id); if (!s) continue; s.played = played; s.avail = avail; if (s.held && avail < LOW) { s.held = false; ipc.send('pcm-flow', { id, go: true }); } }
    } else if (m.t === 'start') { const s = segs.get(m.id); if (s) { s.started = true; onSegStart(s); } }
    else if (m.t === 'end') { const s = segs.get(m.id); if (s) { s.played = m.played; onSegEnd(s); } }
  }
  /* a song in the queue began playing: the gapless change of song (or a Repeat One loop) */
  function onSegStart(seg) {
    if (seg === S.seg || seg.d !== A()) return;
    const prev = S.seg; S.seg = seg; S.fails = 0; if (S.next === seg) S.next = null;
    if (seg.loopOf) { tLoop(prev ? Math.round(segPos(prev) * 1000) : posMs()); return; }
    tStop(); S.index = seg.index; trackChanged(); sendState(); tStart();
  }
  function onSegEnd(seg) {
    const wasCur = seg === S.seg; segs.delete(seg.id); seg.d.segs = seg.d.segs.filter(x => x !== seg); ipc.send('pcm-close', { id: seg.id });
    if (seg.d !== A()) return;                       // the old deck after a crossfade
    if (seg.failed) {   // could not be decoded: go on with the song after it (never round and round)
      if (S.next === seg) S.next = null;
      /* online library: the server is off or refuses the sign-in: stop here and say so, instead of running through the whole queue; Play tries this song again */
      if (seg.why) { emit('onPlayError', seg.why); if (seg.why.code !== 'notfound') { S.index = seg.index; S.seg = null; S.fails = 0; tStop(); S.playing = false; S.restorePos = seg.start * 1000; trackChanged(); sendState(); return; } }
      if (wasCur || seg.index === nextIndex(true)) { S.index = seg.index; S.seg = null; if (++S.fails >= Math.max(1, S.items.length) || S.repeat === 'one') { S.fails = 0; tStop(); S.playing = false; sendState(); return; } advance(false); }
      return;
    }
    if (!wasCur) return;
    if (A().segs.length) return;                     // the next song is already playing (onSegStart did the change)
    S.seg = null;
    if (sleep.active && sleep.endOfSong) { sleepFire(); tStop(); S.playing = false; S.restorePos = 0; sendState(); return; }
    const ni = nextIndex(true);
    if (ni < 0) { tStop(); S.playing = false; S.restorePos = 0; sendState(); emit('onProgress', { pos: 0 }); return; }   // end of the list
    advance(true);                                    // not queued in time (a very short song): straight on
  }

  /* ---------- the song's edges (smart crossfade, skip silence): the first 15 s and the last 40 s, listened to off the main thread ---------- */
  function edges(it) {
    if (!it) return Promise.resolve(null);
    if (edgesCache.has(it.uri)) return edgesCache.get(it.uri);
    const p = ipc.invoke('pcm-edges', { uri: it.uri, durMs: it.durMs || 0 }).then(r => { if (r && r.durMs && !it.durMs) it.durMs = r.durMs; return r; }).catch(() => null);
    edgesCache.set(it.uri, p); if (edgesCache.size > 40) edgesCache.delete(edgesCache.keys().next().value);
    return p;
  }
  const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
  async function headStart(it) { if (!fx.skipSilence) return 0; const e = await withTimeout(edges(it), 2500); return e && e.head && e.head.ok && e.head.startMs > 300 ? e.head.startMs / 1000 : 0; }

  /* ---------- the listening history (ListenTracker rules) ---------- */
  const T = { session: null, lastEndWall: 0, play: null, song: '', seq: 0, playedBefore: 0, qualified: false, open: false, segSeq: 0, segStartWall: 0, segStartMono: 0, segStartPos: 0, segFg: false, segQual: false, curDur: 0, beat: 0, qual: 0, meta: null, closePos: -1 };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const fg = () => document.visibilityState === 'visible';
  const tPos = () => (R() ? remote.posMs() : posMs());
  function tStart() {
    const it = item(); if (T.open || !S.playing || !it) return;
    const now = Date.now();
    if (!T.session || now - T.lastEndWall > 30 * 60000) { T.session = uuid(); invoke('listen', { op: 'event', ts: now, session: T.session, type: 'session_start' }).catch(() => {}); }
    if (!T.play || T.song !== String(it.id)) { T.play = uuid(); T.song = String(it.id); T.seq = 0; T.playedBefore = 0; T.qualified = false; T.meta = { title: it.title || '', artist: it.artist || '', album: it.album || '', albumArtist: it.albumArtist || '' }; }
    T.segStartWall = now; T.segStartMono = performance.now(); T.segStartPos = tPos(); T.segFg = fg(); T.segQual = false; T.curDur = Math.round(durMs());
    T.segSeq = T.seq++; T.open = true;
    const tz = -new Date(now).getTimezoneOffset();
    invoke('listen', { op: 'insert', session: T.session, play: T.play, seq: T.segSeq, song: T.song, ...T.meta, start: now, startPos: T.segStartPos, trackDur: T.curDur, fg: T.segFg, tz }).catch(() => {});
    clearTimeout(T.beat); T.beat = setTimeout(tBeat, 1500);
    clearTimeout(T.qual); if (!T.qualified) T.qual = setTimeout(() => { if (T.open && !T.qualified) { tQualify(); tFlush(false); } }, Math.max(0, AE.threshold(T.curDur) - T.playedBefore) + 30);
  }
  function tQualify() { if (T.qualified) return; T.qualified = true; T.segQual = true; invoke('recordPlay', { id: T.song, ts: Date.now() }).then(() => emit('onPlayCounted', {})).catch(() => {}); }
  function tFlush(closing) {
    if (!T.open) return;
    const dur = Math.max(0, Math.round(performance.now() - T.segStartMono)), end = T.segStartWall + dur;
    const d = durMs(); if (d > 0 && !closing) T.curDur = Math.round(d);
    if (!T.qualified && T.playedBefore + dur >= AE.threshold(T.curDur)) tQualify();
    invoke('listen', { op: 'update', session: T.session, play: T.play, seq: T.segSeq, end, dur, endPos: closing && T.closePos >= 0 ? T.closePos : tPos(), qualified: T.segQual, closing }).catch(() => {});
    T.lastEndWall = end;
    if (closing) { T.playedBefore += dur; T.open = false; T.closePos = -1; clearTimeout(T.beat); clearTimeout(T.qual); }
  }
  function tBeat() { if (!T.open) return; tFlush(false); T.beat = setTimeout(tBeat, 5000); }
  function tStop() { tFlush(true); }
  /** A song repeated (Repeat One, the A-B loop): the pass so far is closed and the next pass is a new play. */
  function tLoop(endPos) { if (!T.open) return; T.closePos = endPos; tStop(); T.play = null; tStart(); }
  document.addEventListener('visibilitychange', () => { if (T.open && T.segFg !== fg()) { tStop(); tStart(); } });

  /* ---------- state out ---------- */
  let lastProg = 0;
  function npState() { const it = item(); return { title: it ? it.title : '', artist: it ? it.artist : '', album: it ? it.album : '', cover: it && it.cover ? fileUrl(it.cover) : '', playing: S.playing, has: !!it, pos: tPos() / 1000, dur: durMs() / 1000 }; }
  function sendState() {
    emit('onState', { playing: S.playing });
    send('np', npState());
    try { navigator.mediaSession.playbackState = item() ? (S.playing ? 'playing' : 'paused') : 'none'; } catch { }
  }
  function trackChanged() {
    emit('onTrackChanged', { index: S.index });
    const it = item();
    try { navigator.mediaSession.metadata = it ? new MediaMetadata({ title: it.title || '', artist: it.artist || '', album: it.album || '', artwork: it.cover ? [{ src: fileUrl(it.cover), sizes: '512x512' }] : [] }) : null; } catch { }
  }
  setInterval(() => {
    if (!S.playing || !item()) return;
    const pos = tPos() / 1000;
    emit('onProgress', { pos });
    if (Date.now() - lastProg > 1000) { lastProg = Date.now(); send('np', npState()); try { const d = durMs() / 1000; if (d > 0) navigator.mediaSession.setPositionState({ duration: d, position: Math.min(pos, d), playbackRate: R() ? 1 : fx.speed }); } catch { } }
    if (!R()) watch();
  }, 250);

  /* ---------- what comes next: queued gapless, or a crossfade on the other deck ---------- */
  function nextIndex(auto) {
    if (S.repeat === 'one' && auto) return S.index;
    const i = S.index + 1; if (i < S.items.length) return i;
    return S.repeat === 'all' && S.items.length ? 0 : -1;
  }
  let preparing = null;
  function watch() {
    const it = item(), seg = S.seg; if (!it || !seg || xf) return;
    // sleep timer: fade over the last 10 s, then pause
    if (sleep.active && !sleep.endOfSong) { const rem = sleep.endsAt - Date.now(); master.gain.setValueAtTime(AE.sleepFade(rem, 10000), ctx.currentTime); if (rem <= 0) { sleepFire(); doPause(); return; } }
    if (S.blend) { if (posMs() >= S.blend.plan.startAt) startBlend(); return; }
    if (S.next || preparing || (sleep.active && sleep.endOfSong)) return;
    if (!it.durMs) { knowDur(it); return; }
    const d = durMs(), left = d - posMs(), ni = nextIndex(true);
    if (ni < 0 || left > 20000) return;
    prepare(it, seg, ni);
  }
  async function prepare(it, seg, ni) {
    const key = seg.id + '>' + ni; preparing = key;
    try {
      const nx = S.items[ni], wantEdges = fx.crossfadeMs > 0 || fx.skipSilence;
      await Promise.all([knowDur(it), knowDur(nx)]);
      const [e1, e2] = wantEdges ? await Promise.all([withTimeout(edges(it), 8000), withTimeout(edges(nx), 8000)]) : [null, null];
      if (preparing !== key || S.seg !== seg || item() !== it) return;
      const loop = ni === S.index && S.repeat === 'one';
      const sameAlbum = !!(nx && it.album && nx.album === it.album && (nx.albumArtist || '') === (it.albumArtist || ''));
      const d = durMs();
      if (fx.crossfadeMs > 0 && !loop && d > 2 * fx.crossfadeMs) {
        const pl = AE.plan(e1 && e1.tail, e2 && e2.head, d, fx.crossfadeMs, sameAlbum);
        if (pl.blend) { const to = await openSeg(B(), nx, ni, (pl.nextStart || 0) / 1000); if (S.seg !== seg) { dropSeg(to); return; } S.blend = { plan: pl, ni, seg: to }; return; }
      }
      // gapless: the end of this song (where its sound ends, with skip silence) and the start of the next one, joined sample-exactly
      if (fx.skipSilence && e1 && e1.tail && e1.tail.ok && e1.tail.silenceMs > 400) {
        const endSec = Math.max(segPos(seg) + 0.2, (d - e1.tail.silenceMs) / 1000), frames = Math.round(((endSec - seg.start) / seg.speed) * RATE);
        post(seg.d, { t: 'limit', id: seg.id, frames });
      }
      const st = fx.skipSilence && e2 && e2.head && e2.head.ok && e2.head.startMs > 300 ? e2.head.startMs / 1000 : 0;
      S.next = await openSeg(A(), nx, ni, loop ? 0 : st, { loopOf: loop ? seg : null });
      if (S.seg !== seg) { dropSeg(S.next); S.next = null; }
    } finally { if (preparing === key) preparing = null; }
  }
  function invalidateNext() {
    preparing = null;
    if (S.next && !S.next.started) dropSeg(S.next); S.next = null;
    if (S.blend) { dropSeg(S.blend.seg); S.blend = null; }
    if (S.seg) post(S.seg.d, { t: 'limit', id: S.seg.id, frames: 0 });
  }
  async function startBlend() {
    const bl = S.blend; S.blend = null; if (!bl || !segs.has(bl.seg.id)) return;
    const from = A(), to = B(), pl = bl.plan;
    tStop();
    const len = pl.lengthMs / 1000, steps = 48, outC = new Float32Array(steps), inC = new Float32Array(steps);
    for (let k = 0; k < steps; k++) { const g = AE.gains(pl, k / (steps - 1)); outC[k] = g[0]; inC[k] = g[1]; }
    const t0 = ctx.currentTime + 0.02;
    from.gain.gain.cancelScheduledValues(t0); to.gain.gain.cancelScheduledValues(t0);
    from.gain.gain.setValueCurveAtTime(outC, t0, len); to.gain.gain.setValueCurveAtTime(inC, t0, len);
    xf = { from, to };
    post(to, { t: 'play' });
    cur = 1 - cur; S.index = bl.ni; S.seg = bl.seg; S.next = null; trackChanged(); sendState(); tStart();
    setTimeout(() => { if (xf && xf.from === from) { flushDeck(from); post(from, { t: 'pause' }); from.gain.gain.cancelScheduledValues(ctx.currentTime); from.gain.gain.setValueAtTime(1, ctx.currentTime); to.gain.gain.cancelScheduledValues(ctx.currentTime); to.gain.gain.setValueAtTime(1, ctx.currentTime); xf = null; } }, pl.lengthMs + 120);
  }
  function killBlend() {
    if (S.blend) { dropSeg(S.blend.seg); S.blend = null; }
    if (!xf) return; flushDeck(xf.from); post(xf.from, { t: 'pause' });
    decks.forEach(d => { d.gain.gain.cancelScheduledValues(ctx.currentTime); d.gain.gain.setValueAtTime(1, ctx.currentTime); }); xf = null;
  }

  /* ---------- moving around ---------- */
  async function startAt(index, sec, o = {}) {   // the song at index, from sec, on deck A (everything else on A thrown away)
    killBlend(); invalidateNext(); flushDeck(A()); B().segs.length && flushDeck(B());
    S.index = index; S.seg = null;
    const it = item(); if (!it) return null;
    await knowDur(it);   // the length first: play counting and the end of the song depend on it
    const seg = await openSeg(A(), it, index, sec);
    S.seg = seg; S.restorePos = sec;
    if (S.playing) await playOut(); else post(A(), { t: 'pause' });
    if (o.announce !== false) trackChanged();
    return seg;
  }
  async function playOut() {
    try { if (ctx.state !== 'running') await ctx.resume(); } catch { }
    await nodeOf(A()); post(A(), { t: 'play' });
  }
  async function advance(auto) {
    const ni = nextIndex(auto);
    tStop();
    if (ni < 0) { killBlend(); invalidateNext(); flushDeck(A()); S.seg = null; S.playing = false; S.restorePos = 0; sendState(); return; }
    const it = S.items[ni]; const st = await headStart(it);
    if (R()) { S.index = ni; await knowDur(it); trackChanged(); await remote.load(it, st, S.playing); sendState(); tStart(); return; }
    await startAt(ni, st);
    sendState(); tStart();
  }
  function doPause() {
    tStop(); S.playing = false;
    if (R()) remote.pause(); else { killBlend(); decks.forEach(d => post(d, { t: 'pause' })); if (S.seg) S.restorePos = segPos(S.seg); }
    sendState();
  }

  /* ---------- sleep timer ---------- */
  function sleepEmit(fired) { emit('onSleepTimer', { active: sleep.active, endOfSong: sleep.endOfSong, endsInMs: sleep.active && !sleep.endOfSong ? Math.max(0, sleep.endsAt - Date.now()) : 0, fired: !!fired }); }
  function sleepFire() { sleep.active = false; sleep.endOfSong = false; sleep.endsAt = 0; master.gain.setValueAtTime(1, ctx.currentTime); sleepEmit(true); if (R()) remote.setVolumeFade(1); }
  setInterval(() => { if (R() && S.playing && sleep.active && !sleep.endOfSong) { const rem = sleep.endsAt - Date.now(); remote.setVolumeFade(AE.sleepFade(rem, 10000)); if (rem <= 0) { sleepFire(); doPause(); } } }, 500);

  /* ---------- tests only: a recorder on the output ---------- */
  let tap = null; const tapBufs = [];
  async function testTap(cmd) {
    if (!test) throw new Error('tests only');
    if (!tap) { await ready; tap = new AudioWorkletNode(ctx, 'lf-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }); volNode.connect(tap); const z = ctx.createGain(); z.gain.value = 0; tap.connect(z); z.connect(ctx.destination); tap.port.onmessage = e => tapBufs.push(e.data); }
    if (cmd === 'start') { tapBufs.length = 0; tap.port.postMessage({ on: true }); return { rate: RATE }; }
    tap.port.postMessage({ on: false });
    const n = tapBufs.reduce((a, b) => a + b[0].length, 0), L = new Float32Array(n); let o = 0; for (const b of tapBufs) { L.set(b[0], o); o += b[0].length; }
    return { rate: RATE, left: Array.from(L) };
  }

  /* ---------- the calls ---------- */
  const api = {
    async play({ items = [], index = 0 } = {}) {
      tStop(); S.items = items.slice(); S.index = Math.max(0, Math.min(index | 0, S.items.length - 1));
      const it = item(); if (!it) return {};
      const st = await headStart(it);
      S.playing = true;
      if (R()) { await knowDur(it); trackChanged(); await remote.load(it, st, true); sendState(); tStart(); return {}; }
      const seg = await startAt(S.index, st); if (!seg) throw new Error('could not open ' + (it.title || 'the song'));
      sendState(); tStart(); return {};
    },
    async pause() { doPause(); return {}; },
    async resume() {
      if (!item()) return {};
      S.playing = true;
      if (R()) { await remote.resume(item(), S.restorePos); sendState(); tStart(); return {}; }
      if (!S.seg) await startAt(S.index, S.restorePos || 0, { announce: false }); else await playOut();
      sendState(); tStart(); return {};
    },
    async next() { if (!S.items.length) return {}; const i = S.index + 1; if (i >= S.items.length && S.repeat !== 'all') return {}; await advance(false); return {}; },
    async prev() {
      if (!S.items.length) return {};
      if (tPos() > 3000 || S.index === 0 && S.repeat !== 'all') { await api.seek({ sec: 0 }); return {}; }
      tStop(); const ni = S.index > 0 ? S.index - 1 : S.items.length - 1;
      if (R()) { S.index = ni; trackChanged(); await remote.load(item(), 0, S.playing); sendState(); tStart(); return {}; }
      await startAt(ni, 0); sendState(); tStart(); return {};
    },
    async seek({ sec = 0, loop = false } = {}) {
      const was = tPos(), to = Math.max(0, +sec || 0);
      if (loop && T.open) tLoop(was);   // the A-B loop jumped back: a new pass
      emit('onProgress', { pos: to });
      if (R()) { await remote.seek(to); return {}; }
      if (!item()) return {};
      await startAt(S.index, to, { announce: false });
      return {};
    },
    async setShuffle() { return {}; },   // the page reorders the queue itself (replaceTail), like on Android
    async setRepeat({ mode = 'off' } = {}) { S.repeat = ['all', 'one'].includes(mode) ? mode : 'off'; invalidateNext(); return {}; },
    async addNext({ item: it }) { if (S.index < 0) return api.play({ items: [it], index: 0 }); S.items.splice(S.index + 1, 0, it); invalidateNext(); return {}; },
    async addToQueue({ item: it }) { if (S.index < 0) return api.play({ items: [it], index: 0 }); S.items.push(it); if (!S.next) invalidateNext(); return {}; },
    async moveItem({ from, to }) { const [x] = S.items.splice(from, 1); S.items.splice(to, 0, x); if (from === S.index) S.index = to; else if (from < S.index && to >= S.index) S.index--; else if (from > S.index && to <= S.index) S.index++; if (S.seg) S.seg.index = S.index; invalidateNext(); return {}; },
    async removeItem({ index }) { if (index === S.index) throw new Error('the playing song can not be removed'); S.items.splice(index, 1); if (index < S.index) S.index--; if (S.seg) S.seg.index = S.index; invalidateNext(); return {}; },
    async clearQueue() { const it = item(); S.items = it ? [it] : []; S.index = it ? 0 : -1; if (S.seg) S.seg.index = S.index; invalidateNext(); return {}; },
    async replaceTail({ items = [] } = {}) { S.items = S.items.slice(0, S.index + 1).concat(items); invalidateNext(); return {}; },
    async restore({ items = [], index = 0, pos = 0 } = {}) {
      S.items = items.slice(); S.index = Math.max(0, Math.min(index | 0, S.items.length - 1)); S.playing = false; S.seg = null; S.restorePos = Math.max(0, +pos || 0);
      if (item()) trackChanged();
      sendState(); return { alive: false };
    },
    async setArtwork({ items = [] } = {}) { const m = new Map(items.map(x => [x.id, x.cover])); S.items.forEach(x => { if (m.has(x.id)) x.cover = m.get(x.id); }); trackChanged(); send('np', npState()); return {}; },
    async setSleepTimer({ minutes = 0, endOfSong = false, ms = 0 } = {}) {
      if (!item()) throw new Error('Nothing is playing');
      sleep.active = true; sleep.endOfSong = !!endOfSong; sleep.endsAt = endOfSong ? 0 : Date.now() + (ms > 0 ? ms : minutes * 60000);
      if (endOfSong) invalidateNext();
      sleepEmit(false); return {};
    },
    async cancelSleepTimer() { const was = sleep.active; sleep.active = false; sleep.endOfSong = false; sleep.endsAt = 0; master.gain.setValueAtTime(1, ctx.currentTime); if (R()) remote.setVolumeFade(1); if (was) sleepEmit(false); return {}; },
    async getSleepTimer() { return { active: sleep.active, endOfSong: sleep.endOfSong, endsInMs: sleep.active && !sleep.endOfSong ? Math.max(0, sleep.endsAt - Date.now()) : 0 }; },
    async setAudioFx(o = {}) {
      const was = { ...fx };
      fx.crossfadeMs = Math.max(0, Math.min(12000, +o.crossfadeMs || 0)); fx.rgMode = ['track', 'album'].includes(o.rgMode) ? o.rgMode : 'off'; fx.rgPreDb = Math.max(-6, Math.min(6, +o.rgPreDb || 0));
      fx.speed = Math.max(0.5, Math.min(2, +o.speed || 1)); fx.pitch = Math.max(0.5, Math.min(2, +o.pitch || 1)); fx.skipSilence = !!o.skipSilence;
      const sound = Math.abs(was.speed - fx.speed) > 1e-4 || Math.abs(was.pitch - fx.pitch) > 1e-4;
      if (was.rgMode !== fx.rgMode || was.rgPreDb !== fx.rgPreDb) for (const s of segs.values()) levelFor(s);
      if (sound && S.seg && !R()) { const p = segPos(S.seg); await startAt(S.index, p, { announce: false }); }   // the song goes on from the same place at the new speed / pitch
      else if (sound || was.crossfadeMs !== fx.crossfadeMs || was.skipSilence !== fx.skipSilence) invalidateNext();
      return {};
    },
    /** Perfect sync: the song "listened to" (VocalOnsets port, off the main thread), cached on disk by the main process. */
    async vocalOnsets({ uri }) {
      const hit = await invoke('vocalCache', { uri }); if (hit && hit.data) return hit;
      const r0 = await ipc.invoke('pcm-vocal', { uri }); const r = { hop: r0.hop, n: r0.n, data: r0.data };
      invoke('vocalCache', { uri, put: r }).catch(() => {});
      return r;
    },
    /** Windows: the sound outputs (speakers, headphones, Bluetooth, HDMI ...) and choosing one */
    async outputs() {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput');
      const sink = typeof ctx.sinkId === 'string' ? ctx.sinkId : '';
      return { current: sink || 'default', devices: list.map(d => ({ id: d.deviceId, name: d.label || (d.deviceId === 'default' ? 'Default speaker' : 'Speaker') })) };
    },
    /** v405g: the app's own volume (0..1) and mute; while casting it is the cast device's volume */
    getVolume: () => ({ v: vol.v, muted: vol.muted }),
    setVolume({ v, muted } = {}) { if (typeof v === 'number' && isFinite(v)) { vol.v = Math.max(0, Math.min(1, v)); if (vol.v > 0) vol.muted = false; } if (typeof muted === 'boolean') vol.muted = muted; volApply(); emit('onVolume', { v: vol.v, muted: vol.muted }); return { v: vol.v, muted: vol.muted }; },
    async setOutput({ id = '' } = {}) { if (!('setSinkId' in ctx)) throw new Error('not supported'); await ctx.setSinkId(id === 'default' ? '' : id); return { ok: true }; },
    testTap,
    state: () => ({ ...S, seg: undefined, next: undefined, blend: undefined, pos: tPos() / 1000, gapless: !!S.next, decks: decks.map(d => d.segs.map(s => s.it.title)) }),
    /** Windows taskbar / tray / media keys / widget */
    command(c) { if (c === 'toggle') return S.playing ? api.pause() : api.resume(); if (c === 'next') return api.next(); if (c === 'prev') return api.prev(); if (c === 'play') return api.resume(); if (c === 'pause') return api.pause(); },
    shutdown() { tStop(); },
    /* casting (lib/castctl.cjs) */
    attachRemote(r) { remote = r; },
    localPos: () => posMs(),
    async toRemote() {   // casting starts: the song goes on on the cast device from here
      const p = S.seg ? segPos(S.seg) : S.restorePos, playing = S.playing;   // this PC's own place (the device is already marked as active)
      killBlend(); invalidateNext(); decks.forEach(d => { flushDeck(d); post(d, { t: 'pause' }); }); S.seg = null; S.restorePos = p;
      if (item()) await remote.load(item(), p, playing);
    },
    async fromRemote(posSec, playing) {   // casting stopped: back on this PC from the same place
      S.restorePos = Math.max(0, posSec || 0); S.playing = !!playing;
      if (item()) { await startAt(S.index, S.restorePos, { announce: false }); } sendState();
    },
    remoteEnded() { tStop(); advance(true); },
    remoteState(playing) { if (S.playing !== playing) { S.playing = playing; if (playing) tStart(); else tStop(); sendState(); } },
    current: () => item(),
  };
  try {
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => api.resume()); ms.setActionHandler('pause', () => api.pause());
    ms.setActionHandler('previoustrack', () => api.prev()); ms.setActionHandler('nexttrack', () => api.next());
    ms.setActionHandler('seekto', d => { if (d && d.seekTime != null) api.seek({ sec: d.seekTime }); });
  } catch { }
  window.addEventListener('beforeunload', () => { try { tStop(); ipc.send('pcm-close-all', {}); } catch { } });
  volNode.gain.value = vol.muted ? 0 : vol.v * vol.v;
  return api;
}
module.exports = { createEngine, WORKLET };
