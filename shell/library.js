// Books on disk. Each has its own folder, which is all a phone would need:
//   books/<id>/book.json    the text, in chapters and passages
//   books/<id>/state.json   the chosen voice, the place reached, what has been heard
//   books/<id>/made.jsonl   one line per passage of audio, added as it is made
//   books/<id>/audio/<voice>/<n>.aac

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function write(file, value) {                 // beside the real file, then renamed, so a crash can't cut it short
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value));
  fs.renameSync(tmp, file);
}
const readJSON = (file, or) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return or; } };

class Library {
  constructor(dir) {
    this.dir = path.join(dir, 'books');
    fs.mkdirSync(this.dir, { recursive: true });
    this.open = new Map();
  }

  folder(id) {
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error('No such book');
    return path.join(this.dir, id);
  }

  audio(id, voice, n) {
    if (!/^[a-z]+$/.test(voice)) throw new Error('No such voice');
    return path.join(this.folder(id), 'audio', voice, `${parseInt(n, 10)}.aac`);
  }

  get(id) {
    if (this.open.has(id)) return this.open.get(id);
    const dir = this.folder(id), book = readJSON(path.join(dir, 'book.json'));
    if (!book) throw new Error('This book is missing its text');
    const state = { voice: null, at: { i: book.begin || 0, t: 0 }, heard: [], opened: 0, ...readJSON(path.join(dir, 'state.json'), {}) };
    const made = {};                          // { voice: { n: { d: seconds, m: sentence starts, e: loudness } } }
    let log = '';
    try { log = fs.readFileSync(path.join(dir, 'made.jsonl'), 'utf8'); } catch { /* nothing made yet */ }
    for (const line of log.split('\n')) {
      try { const { v, i, ...rec } = JSON.parse(line); (made[v] ??= {})[i] = rec; } catch { /* the last line, cut short */ }
    }
    state.skip ??= book.chapters.flatMap((c, k) => (c.skip ? [k] : []));   // chapters left out
    const b = { id, book, state, made };
    this.open.set(id, b);
    return b;
  }

  // Is each passage in a chapter that is to be read?
  wanted(id) {
    const { book, state } = this.get(id), out = new Array(book.passages.length).fill(true);
    for (const k of state.skip) if (book.chapters[k]) out.fill(false, book.chapters[k].at, book.chapters[k + 1]?.at ?? out.length);
    return out;
  }

  // What the shelf needs of each book: its shape, without its words.
  list() {
    const out = [];
    for (const id of fs.readdirSync(this.dir)) {
      if (!/^[a-f0-9]{16}$/.test(id)) continue;
      try { out.push(this.summary(id)); } catch (err) { console.error(`library: ${id}: ${err.message}`); }
    }
    return out.sort((a, b) => b.opened - a.opened);
  }

  summary(id) {
    const { book, state, made } = this.get(id), mine = made[state.voice] || {};
    return {
      id, title: book.title, author: book.author, lang: book.lang, voice: state.voice, at: state.at, opened: state.opened,
      sizes: book.passages.map(p => p.s.join(' ').length), chapters: book.chapters.map(c => c.at), ...this.count(id),
      levels: book.passages.map((_, i) => (mine[i] ? 1 : 0)), heard: state.heard,
    };
  }

  count(id) {
    const { state, made } = this.get(id), mine = made[state.voice] || {}, want = this.wanted(id);
    return { done: want.reduce((n, w, i) => n + (w && mine[i] ? 1 : 0), 0), all: want.filter(Boolean).length };
  }

  add(book, cover) {
    // The same text always gets the same folder, so adding a book twice opens the first.
    const id = crypto.createHash('sha256').update(JSON.stringify([book.title, book.passages.map(p => p.s)])).digest('hex').slice(0, 16);
    const dir = this.folder(id);
    if (fs.existsSync(path.join(dir, 'book.json'))) return { id, already: true };
    fs.mkdirSync(dir, { recursive: true });
    if (cover) write(path.join(dir, 'cover'), Buffer.from(cover));
    write(path.join(dir, 'book.json'), { ...book, added: Date.now() });
    return { id };
  }

  save(id, change) {
    const b = this.get(id);
    for (const k of ['voice', 'at', 'heard', 'opened', 'skip']) if (k in change) b.state[k] = change[k];
    write(path.join(this.folder(id), 'state.json'), b.state);
  }

  keep(id, voice, i, rec) {
    const b = this.get(id);
    (b.made[voice] ??= {})[i] = rec;
    fs.appendFileSync(path.join(this.folder(id), 'made.jsonl'), JSON.stringify({ v: voice, i, ...rec }) + '\n');
  }

  has(id) { return fs.existsSync(path.join(this.folder(id), 'book.json')); }
  forget(id) { this.open.delete(id); }
}

module.exports = { Library, write, readJSON };
