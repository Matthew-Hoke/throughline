'use strict';
// The only bridge between the board page and the app: one request call and
// one event stream. The page gets no Node or Electron access.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('throughlineHost', {
  request: (method, params) => ipcRenderer.invoke('tl:request', String(method), params || {}),
  onEvent: cb => { ipcRenderer.on('tl:event', (_e, event, data) => cb(event, data)); },
});
