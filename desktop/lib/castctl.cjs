'use strict';
/* Liquid Dark for Windows: the page side of casting (v405b). While a cast device plays, the player (lib/engine.cjs) sends play / pause / seek / the next
 * song here instead of to its own decks; the device's status (every second, from lib/cast.cjs in the main process) moves the progress bar, the play button
 * and, when a song finishes, the queue. Casting starts: the song goes on on the device from the same second. It stops (or the device is lost): back on the PC. */
function createRemote({ ipc, emit, engine }) {
  const R = { on: false, name: '', pos: 0, posAt: 0, playing: false, seq: 0, endedSeq: -1, loaded: false };
  const remote = {
    active: () => R.on,
    async load(it, start = 0, playing = true) {
      R.pos = start; R.posAt = Date.now(); R.playing = !!playing; R.loaded = true;
      const r = await ipc.invoke('cast-load', { uri: it.uri, cover: it.cover || '', title: it.title || '', artist: it.artist || '', album: it.album || '', start, autoplay: !!playing });
      R.seq = r && r.seq; R.endedSeq = -1;
    },
    async pause() { R.pos = remote.posMs() / 1000; R.posAt = Date.now(); R.playing = false; await ipc.invoke('cast-pause', {}).catch(() => {}); },
    async resume(it, pos) { if (!R.loaded) return remote.load(it, pos || 0, true); R.playing = true; R.posAt = Date.now(); await ipc.invoke('cast-play', {}).catch(() => {}); },
    async seek(sec) { R.pos = sec; R.posAt = Date.now(); await ipc.invoke('cast-seek', { sec }).catch(() => {}); },
    posMs: () => Math.round((R.pos + (R.playing ? (Date.now() - R.posAt) / 1000 : 0)) * 1000),
    setVolumeFade: k => ipc.invoke('cast-fade', { k }).catch(() => {}),
  };
  ipc.on('cast-status', async s => {
    if (!s.on) {
      if (!R.on) return;
      const pos = remote.posMs() / 1000, playing = R.playing;
      R.on = false; R.loaded = false;
      emit('onCast', { on: false, name: s.name || R.name });
      try { await engine.fromRemote(pos, playing); } catch { }
      return;
    }
    if (!R.on) { R.on = true; R.name = s.name || ''; R.loaded = false; emit('onCast', { on: true, name: R.name }); try { await engine.toRemote(); } catch { } return; }
    if (s.seq !== R.seq) return;                       // the status of an older song
    if (typeof s.pos === 'number') { R.pos = s.pos; R.posAt = Date.now(); }
    if (s.state === 'PLAYING' && !R.playing) { R.playing = true; engine.remoteState(true); }
    else if (s.state === 'PAUSED' && R.playing) { R.playing = false; engine.remoteState(false); }
    else if (s.state === 'IDLE' && s.idleReason === 'FINISHED' && R.endedSeq !== R.seq) { R.endedSeq = R.seq; R.playing = true; engine.remoteEnded(); }
  });
  return remote;
}
module.exports = { createRemote };
