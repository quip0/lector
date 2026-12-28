// Keeps the voice engine busy: one passage at a time, nearest the listener first.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const AHEAD = 12;             // passages kept ready while listening to a book that isn't being made in full
const ENGINE = path.join(__dirname, '..', 'engine');

class Maker {
  constructor(library, { models, tell }) {
    Object.assign(this, { library, models, tell });
    this.full = [];           // books to make from end to end, in order
    this.near = null;         // { id, i }: where someone is listening, which comes first
    this.busy = null;         // the passage being made now
    this.fails = 0;
    this.speeds = {};         // voice: times faster than listening, measured
    this.count = 0;
  }

  // ---------- what to do next ----------

  missing(id, from, limit = Infinity, wrap = false) {
    const { state, made } = this.library.get(id), mine = made[state.voice] || {}, want = this.library.wanted(id);
    for (let i = from; i < want.length && limit > 0; i++) {
      if (!want[i] && (wrap || i !== from)) continue;       // a skipped chapter is still made if someone starts one
      if (!mine[i]) return i;
      limit--;
    }
    if (wrap) for (let i = 0; i < Math.min(from, want.length); i++) if (want[i] && !mine[i]) return i;
    return -1;
  }

  next() {
    if (this.near && this.library.get(this.near.id).state.voice) {
      const i = this.missing(this.near.id, this.near.i, AHEAD);
      if (i >= 0) return { id: this.near.id, i };
    }
    while (this.full.length) {
      const id = this.full[0], from = this.near?.id === id ? this.near.i : this.library.get(id).state.at.i;   // the part they'll hear next comes first
      const i = this.missing(id, from, Infinity, true);
      if (i >= 0) return { id, i };
      this.full.shift();
      this.tell('finished', { id });
      this.status();
    }
    return null;
  }

  go() {
    if (this.busy) return;
    const job = this.next();
    if (!job) { this.rest(); return; }
    clearTimeout(this.resting); this.resting = null;
    const { book, state } = this.library.get(job.id), p = book.passages[job.i];
    const out = this.library.audio(job.id, state.voice, job.i);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    this.busy = { ...job, voice: state.voice, n: ++this.count, since: Date.now() };
    this.start();
    this.child.stdin.write(JSON.stringify({ id: this.busy.n, voice: state.voice, lang: book.lang, sentences: p.s, pause: p.pause, out }) + '\n');
  }

  // ---------- the engine ----------

  start() {
    if (this.child) return;
    const python = path.join(ENGINE, '.venv', 'bin', 'python');
    // Once the voices are here nothing needs the network, so the engine doesn't look.
    const child = this.child = spawn(python, ['engine.py'], { cwd: ENGINE, env: { ...process.env, HF_HOME: this.models, HF_HUB_DISABLE_TELEMETRY: '1', PYTHONUNBUFFERED: '1' } });
    let last = '';
    child.stderr.on('data', d => { last = (last + d).slice(-3000); });
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', line => { if (child === this.child) this.hear(JSON.parse(line)); });
    const gone = why => {
      if (child !== this.child) return;
      this.child = null;
      if (this.busy) { console.error('engine:', why, last); this.failed('The voice stopped unexpectedly.'); }
    };
    child.on('error', err => gone(err.message));
    child.on('exit', code => gone(`exit ${code}`));
  }

  hear(m) {
    if (m.loading) { this.loading = m.loading; return this.status(); }
    if (m.ready) { this.loading = null; if (this.busy) this.busy.since = Date.now(); return this.status(); }
    const job = this.busy;
    if (!job || m.id !== job.n) return;
    if (m.error) return this.failed(m.error);
    this.fails = 0; this.trouble = null;
    const rec = { d: m.dur, m: m.marks, e: m.env };
    const speed = m.dur / Math.max(.01, (Date.now() - job.since) / 1000), was = this.speeds[job.voice];
    this.speeds[job.voice] = was ? was * .9 + speed * .1 : speed;
    this.busy = null;
    if (this.dropped !== job.id) {
      this.library.keep(job.id, job.voice, job.i, rec);
      this.tell('made', { id: job.id, voice: job.voice, i: job.i, rec });
    }
    this.dropped = null;
    this.status();
    this.go();
  }

  // One retry with a fresh engine, then stop and say so instead of looping.
  failed(why) {
    console.error('maker:', why);
    this.stop();
    if (this.dropped) { this.dropped = null; return this.go(); }
    if (++this.fails < 2) return this.go();
    this.fails = 0; this.full = []; this.near = null;
    this.trouble = why;
    this.status();
    this.tell('trouble', { why });
  }

  stop() { const c = this.child; this.child = this.busy = this.loading = null; c?.kill(); }
  // The models take gigabytes of memory, so hand it back after a quiet minute.
  rest() { if (this.child && !this.resting) this.resting = setTimeout(() => { this.resting = null; if (!this.busy) this.stop(); }, 60000); }

  // ---------- requests ----------

  listen(id, i) { this.near = id ? { id, i } : null; this.go(); }
  make(id) { if (!this.full.includes(id)) this.full.push(id); this.status(); this.go(); }
  pause(id) { this.full = this.full.filter(x => x !== id); this.status(); }
  drop(id) { this.pause(id); if (this.near?.id === id) this.near = null; if (this.busy?.id === id) this.dropped = id; }

  now() { return { full: [...this.full], busy: this.busy && { id: this.busy.id, i: this.busy.i }, loading: this.loading || null, speeds: this.speeds }; }
  status() { this.tell('making', this.now()); }
}

module.exports = Maker;
