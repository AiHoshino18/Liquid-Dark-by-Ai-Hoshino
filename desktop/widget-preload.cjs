'use strict';
/* Liquid Dark for Windows: the desktop widget's bridge (widget.html). It only receives the now-playing state and sends play / pause / next / previous,
 * "open the app" and "show the menu" to the main process; it can not reach files or the player otherwise. */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lfWidget', {
  onState: f => { ipcRenderer.on('w-state', (e, s) => f(s)); ipcRenderer.send('w-ready'); },
  cmd: c => ipcRenderer.send('w-cmd', c),
  open: () => ipcRenderer.send('w-open'),
  menu: () => ipcRenderer.send('w-menu'),
});
