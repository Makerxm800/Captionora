'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('captionora', {
  minimize: () => ipcRenderer.send('win:minimize'),
  toggleMaximize: () => ipcRenderer.send('win:toggle-maximize'),
  close: () => ipcRenderer.send('win:close'),
  onMaximized: cb => ipcRenderer.on('win:maximized', (_e, v) => cb(v)),
  info: () => ipcRenderer.invoke('app:info'),
  saveFile: (name, filters, base64) => ipcRenderer.invoke('file:save', { name, filters, base64 }),
  openMedia: () => ipcRenderer.invoke('file:open-media'),
  openProject: () => ipcRenderer.invoke('file:open-project'),
  copyImage: dataUrl => ipcRenderer.invoke('clipboard:image', dataUrl),
  openRelease: url => ipcRenderer.invoke('shell:open', url),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: asset => ipcRenderer.invoke('update:install', asset),
  onUpdateProgress: cb => ipcRenderer.on('update:progress', (_e, p) => cb(p)),
});
