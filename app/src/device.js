// Everything the page needs from the machine it runs on. On the Mac that is the
// Electron shell. A phone would offer the same calls over a folder of finished
// books, with `makes: false`, and the page hides what only the Mac can do.

const shell = window.lector;
const call = name => async (...args) => { const r = await shell[name](...args); if (r.error) throw new Error(r.error); return r.ok; };

export const device = {
  makes: true,
  ...Object.fromEntries(['load', 'open', 'add', 'save', 'voice', 'prefs', 'listen', 'make', 'pause', 'remove', 'toPhone', 'show'].map(n => [n, call(n)])),
  on: shell.on,
  audio: (id, voice, i) => `/book/${id}/${voice}/${i}.aac`,
};
