'use strict';
/* Liquid Dark for Windows: the bridge the page sees as window.lfDesktop. src/native.js uses lfDesktop.plugin exactly like the Android plugin
 * "LiquidNative" (same method names, same { ... } argument, same answers, same events through addListener). The player (lib/engine.cjs) runs here,
 * in the page's process, so audio never waits on another process; everything else goes to the main process (lib/backend.cjs). */
const { contextBridge, ipcRenderer } = require('electron');
const { fileOf } = require('./lib/paths.cjs');
const { createEngine } = require('./lib/engine.cjs');

const listeners = {};
const emit = (ev, data) => (listeners[ev] || []).forEach(f => { try { f(data); } catch (e) { console.error('listener failed', ev, e); } });
ipcRenderer.on('lf-ev', (e, ev, data) => emit(ev, data));
const fileSrc = p => (p ? 'app://local/f/' + Buffer.from(String(p), 'utf8').toString('base64url') + '/' + encodeURIComponent(String(p).split(/[\\/]/).pop() || 'file') : '');   // the path in base64: nothing on the way can re-encode it; the file name at the end keeps its type
const call = async (name, args) => { const r = await ipcRenderer.invoke('lf', name, args); if (r && r.__err !== undefined) throw new Error(r.__err); return r ? r.__ok : null; };
let engine = null;
/* v405g: drag a music folder (or songs) from File Explorer onto the window: the folder is added to the library (Settings > Music folder keeps the
   others) and scanned; songs already in the library start playing. webUtils gives the real path of a dropped file (the page itself never sees paths). */
window.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
window.addEventListener('drop', e => {
  if (!e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault();
  let paths = []; try { const { webUtils } = require('electron'); paths = [...e.dataTransfer.files].map(f => webUtils.getPathForFile(f)).filter(Boolean); } catch { }
  if (paths.length) ipcRenderer.invoke('desk-drop', { paths }).then(r => emit('onDeskDrop', r || {})).catch(() => {});
});
const ipc = {   // the player's own channel to the decoder (lib/pcm.cjs in the main process)
  on: (ch, f) => ipcRenderer.on(ch, (e, ...a) => f(...a)),
  invoke: async (ch, a) => { const r = await ipcRenderer.invoke(ch, a); if (r && r.__err !== undefined) throw new Error(r.__err); return r; },
  send: (ch, a) => ipcRenderer.send(ch, a),
  volGet: () => ipcRenderer.sendSync('desk-vol-get'),
};
const { createRemote } = require('./lib/castctl.cjs');
const eng = () => engine || (engine = attachCast(createEngine({ invoke: call, send: (ch, d) => ipcRenderer.send(ch, d), emit, fileUrl: u => fileSrc(fileOf(u) || u), ipc, test: process.env.LF_TEST === '1' })));
function attachCast(e) { e.attachRemote(createRemote({ ipc, emit, engine: e })); return e; }
ipcRenderer.on('lf-cmd', (e, c) => { try { eng().command(c); } catch (err) { console.error(err); } });

const PLAYER = ['play', 'pause', 'resume', 'next', 'prev', 'seek', 'setShuffle', 'setRepeat', 'addNext', 'addToQueue', 'moveItem', 'removeItem', 'clearQueue', 'replaceTail', 'restore', 'setArtwork',
  'setSleepTimer', 'cancelSleepTimer', 'getSleepTimer', 'setAudioFx', 'vocalOnsets'];
const BACKEND = ['pickFolder', 'getLibrary', 'scan', 'getPlaylists', 'savePlaylists', 'getLaunch', 'addWidget', 'allFilesStatus', 'requestAllFiles', 'takePlays', 'ackPlays', 'getListens', 'getListenDays',
  'getListenSeen', 'clearListens', 'shareImage', 'setWidgetArtists', 'setWidgetCovers', 'getLyrics', 'exportPlaylists', 'importPlaylists', 'saveFileBegin', 'saveFileChunk', 'saveFileDiscard', 'saveFile',
  'openFiles', 'releaseFiles', 'importListens', 'downloadUpdate', 'getUpdateStatus', 'isBackgroundAllowed', 'batteryAssistStatus', 'restrictedStatus', 'exitApp', 'openAccessibilityList',
  'openAccessibilitySettings', 'openBackgroundSettings', 'canInstallUpdates', 'openInstallSettings', 'installDownloadedUpdate', 'pickMedia', 'getCanvas', 'saveCanvas', 'getSongInfo', 'exportMedia',
  'importMedia', 'putPic', 'picPath', 'delPic', 'listPics', 'readJson', 'writeJson', 'openEqualizer', 'getDeviceInfo', 'getBluetooth', 'requestBluetooth', 'openBluetooth', 'setAutoLibrary', 'allowWrite',
  'writeTags', 'readTags', 'writeLrc', 'deleteLrc', 'lrcFiles', 'pickLrc', 'outputPicker', 'castPicker', 'castStop', 'getNativeLog', 'insets', 'notificationStatus', 'requestNotifications',
  'openNotificationSettings', 'notificationTest',
  'onlineState', 'onlineConnect', 'onlineGoogle', 'onlineSync', 'onlineChange', 'onlineRemove', 'onlineRemoveSong', 'onlineProxy', 'onlineProxyTest', 'onlineAddFiles'];   // online library (lib/online.cjs)
const plugin = {};
PLAYER.forEach(n => { plugin[n] = args => Promise.resolve().then(() => eng()[n](args || {})); });
BACKEND.forEach(n => { plugin[n] = args => call(n, args || {}); });
// casting on Windows: the list and the connection are the app's own (Settings / the speaker button), Android's picker calls answer here
plugin.castStop = () => ipc.invoke('cast-stop', {});
plugin.castPicker = () => Promise.reject(new Error('use the list'));
plugin.outputPicker = () => Promise.reject(new Error('use the list'));
plugin.addListener = (ev, f) => { (listeners[ev] = listeners[ev] || []).push(f); return Promise.resolve({ remove: () => { listeners[ev] = (listeners[ev] || []).filter(x => x !== f); } }); };

contextBridge.exposeInMainWorld('lfDesktop', {
  plugin,
  fileSrc,
  platform: process.platform,
  test: process.env.LF_TEST === '1',   // the browser checks drive the real app through window.__lf (never set in a normal start)
  /** Settings > Windows */
  settings: () => ipcRenderer.invoke('desk-get'),
  setSettings: o => ipcRenderer.invoke('desk-set', o),
  checkUpdate: () => ipcRenderer.invoke('desk-update'),
  installUpdate: () => ipcRenderer.invoke('desk-install'),
  retryUpdate: () => ipcRenderer.invoke('desk-retry'),
  /** Windows-only events: onDeskUpdate { found | none | failed | dev | progress | installing | error }, onDesk (desktop settings changed from the widget) */
  on: (ev, f) => { (listeners[ev] = listeners[ev] || []).push(f); },
  open: what => ipcRenderer.invoke('desk-open', what),
  /** the Windows-only player extras: sound outputs (speakers / headphones / Bluetooth / HDMI) */
  outputs: () => eng().outputs(),
  setOutput: id => eng().setOutput({ id }),
  /** v405g: volume (0..1) / mute of the app itself (the cast device's while casting) */
  volume: () => eng().getVolume(),
  setVolume: (v, muted) => eng().setVolume({ v, muted }),
  /** casting: find devices on the network, connect to one (the song goes on there), stop */
  castScan: () => ipc.invoke('cast-scan', {}),
  castConnect: id => ipc.invoke('cast-connect', { id }),
  castVolume: level => ipc.invoke('cast-volume', { level }),
  ...(process.env.LF_TEST === '1' ? { testTap: c => eng().testTap(c), engineState: () => eng().state() } : {}),
});
window.addEventListener('DOMContentLoaded', () => { try { eng(); } catch (e) { console.error('player', e); } });
