const { contextBridge, ipcRenderer } = require('electron');

const calls = ['load', 'open', 'add', 'save', 'voice', 'prefs', 'listen', 'make', 'pause', 'remove', 'toPhone', 'show'];
contextBridge.exposeInMainWorld('lector', {
  ...Object.fromEntries(calls.map(name => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  on: (what, run) => { if (['made', 'making', 'finished', 'trouble'].includes(what)) ipcRenderer.on(what, (_e, data) => run(data)); },
});
