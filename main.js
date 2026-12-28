const { app, BrowserWindow, ipcMain, nativeTheme, net, powerSaveBlocker, protocol, shell } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const addGlass = require('./shell/glass');
const exportBook = require('./shell/export');
const { Library, readJSON, write } = require('./shell/library');
const Maker = require('./shell/maker');

app.setName('Lector');
process.on('unhandledRejection', err => console.error('unhandled:', err?.stack || err));
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';
nativeTheme.themeSource = 'dark';

// Dev aids. LECTOR_DATA=/dir uses a throwaway library. LECTOR_SHOT=/path.png
// captures the window as it looks on screen, then quits; LECTOR_SHOT_JS runs a
// snippet in the page first (awaited if it returns a promise). LECTOR_SIZE=390x844.
const SHOT = process.env.LECTOR_SHOT;
const HOME = app.getPath('userData');
if (process.env.LECTOR_DATA) app.setPath('userData', path.resolve(process.env.LECTOR_DATA));
const DATA = app.getPath('userData');
const MODELS = path.join(path.dirname(HOME), 'Lector', 'models');
const PHONE = process.env.LECTOR_DATA ? path.join(DATA, 'phone') : path.join(os.homedir(), 'Library/Mobile Documents/com~apple~CloudDocs/Lector');
const [WIDTH, HEIGHT] = (process.env.LECTOR_SIZE || '1180x780').split('x').map(Number);

const BLUR = 6;          // softens the desktop behind the glass; 0 is clear, 20+ is frosted
const RADIUS = 26;       // window corners; keep in step with --radius in style.css

protocol.registerSchemesAsPrivileged([{ scheme: 'lector', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

let win = null, library = null, maker = null, awake = null;
const QUEUE = () => path.join(DATA, 'making.json');
const tell = (what, data) => {
  if (what === 'making') {
    // A book takes hours: keep the Mac from dozing off, and remember it if the app is quit.
    if (data.full.length && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension');
    if (!data.full.length && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
    const full = data.full.join();
    if (full !== tell.full) { tell.full = full; write(QUEUE(), data.full); }
  }
  if (!win || win.isDestroyed()) return;
  win.webContents.send(what, data);
  if (what !== 'making') return;
  const c = data.full.length ? library.count(data.full[0]) : null;
  win.setProgressBar(c ? Math.max(.01, c.done / c.all) : -1);             // the bar on the Dock icon
};

// ---------- the page's requests; app/src/device.js is the other end ----------

const PREFS = () => path.join(DATA, 'prefs.json');
const handlers = {
  load: () => ({ books: library.list(), prefs: readJSON(PREFS(), {}), making: maker.now() }),
  open: id => { library.save(id, { opened: Date.now() }); const { book, state, made } = library.get(id); return { id, book, state, made: made[state.voice] || {} }; },
  add: (book, cover) => library.add(book, cover),
  save: (id, change) => { library.save(id, change); if (change.skip) { maker.status(); maker.go(); } },
  voice: (id, voice) => { library.save(id, { voice }); maker.status(); maker.go(); return library.get(id).made[voice] || {}; },
  prefs: prefs => write(PREFS(), prefs),
  listen: (id, i) => maker.listen(id, i),
  make: id => maker.make(id),
  pause: id => maker.pause(id),
  remove: async id => { maker.drop(id); await shell.trashItem(library.folder(id)); library.forget(id); },
  toPhone: async id => {
    if (!process.env.LECTOR_DATA && !fs.existsSync(path.dirname(PHONE))) throw new Error('iCloud Drive is off on this Mac.');
    return exportBook(library, id, PHONE);
  },
  show: file => { if (path.dirname(file) === PHONE) shell.showItemInFolder(file); },
};
for (const [name, run] of Object.entries(handlers)) {
  ipcMain.handle(name, async (_e, ...args) => {
    try { return { ok: await run(...args) }; } catch (err) { console.error(`${name}:`, err.stack || err); return { error: err.message }; }
  });
}

function serve(request) {
  const parts = decodeURIComponent(new URL(request.url).pathname).split('/').filter(Boolean);
  try {
    if (parts[0] === 'book') return net.fetch(pathToFileURL(library.audio(...parts.slice(1))).href);
    const root = path.join(__dirname, 'app'), file = path.join(root, ...parts);
    if (file.startsWith(root + path.sep)) return net.fetch(pathToFileURL(file).href);
  } catch { /* falls through to not found */ }
  return new Response('Not found', { status: 404 });
}

// ---------- window ----------

function createWindow() {
  win = new BrowserWindow({
    width: WIDTH, height: HEIGHT, minWidth: 360, minHeight: 480,
    title: 'Lector',
    show: false,
    titleBarStyle: 'hidden',          // only the native window buttons
    trafficLightPosition: { x: 20, y: 20 },
    transparent: true,                // real Liquid Glass goes behind the page, see shell/glass.js
    hasShadow: false,                 // the system draws its own, tighter corners with the shadow
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      backgroundThrottling: !SHOT,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  if (SHOT) win.webContents.setAudioMuted(true);
  win.once('ready-to-show', () => {
    if (SHOT) { win.setAlwaysOnTop(true, 'screen-saver'); win.showInactive(); } else win.show();
    addGlass(win, { radius: RADIUS, blur: BLUR });
  });
  win.on('closed', () => { win = null; maker.listen(null); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('console-message', e => {
    if (e.level === 'warning' || e.level === 'error') console.error(`lector[page] ${e.sourceId}:${e.lineNumber} ${e.message}`);
  });
  win.loadURL('lector://app/index.html');
  if (SHOT) win.webContents.once('did-finish-load', shoot);
}

async function shoot() {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  await wait(Number(process.env.LECTOR_SHOT_WAIT) || 1500);
  if (process.env.LECTOR_SHOT_JS) {
    try {
      const r = await win.webContents.executeJavaScript(process.env.LECTOR_SHOT_JS);
      if (r !== undefined) console.log('shot js:', r);
    } catch (err) { console.error('shot js:', err.message); }
    await wait(1200);
  }
  const b = win.getBounds(), m = 24;
  execFile('/usr/sbin/screencapture', ['-x', `-R${b.x - m},${b.y - m},${b.width + 2 * m},${b.height + 2 * m}`, path.resolve(SHOT)], err => {
    if (err) console.error('shot:', err.message);
    app.quit();
  });
}

if (!SHOT && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return createWindow();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    protocol.handle('lector', serve);
    library = new Library(DATA);
    const unfinished = readJSON(QUEUE(), []);
    maker = new Maker(library, { models: MODELS, tell });
    for (const id of unfinished) if (library.has(id)) maker.make(id);
    createWindow();
  });
  app.on('activate', () => { if (app.isReady() && !win) createWindow(); });
  app.on('before-quit', () => maker?.stop());
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' || SHOT) app.quit(); });
}
