// Plays a book's passages one after another through a single <audio>, which is
// what phones need to keep going with the screen off.

export class Player extends EventTarget {
  constructor(audioOf) {
    super();
    this.audioOf = audioOf; this.el = new Audio(); this.el.preservesPitch = true;
    this.at = { i: 0, t: 0 }; this.on = false; this.waiting = false; this.token = 0; this.ready = new Map();
    this.el.addEventListener('ended', () => this.next());
    this.el.addEventListener('error', () => { if (this.on && this.el.src) this.say('broken', this.at.i); });
  }
  say(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // has(i): is passage i made?  count: how many there are
  // after(i): the passage that follows i, or null at the end
  load({ has, count, at, after }) {
    this.on = false; this.clear();
    Object.assign(this, { has, count, after, at: { ...at } });
    this.pause();                          // last: it makes the page save the place, which must be the new one
  }
  clear() { this.token++; for (const p of this.ready.values()) p.then(u => u && URL.revokeObjectURL(u)); this.ready.clear(); this.loaded = -1; this.el.pause(); this.el.removeAttribute('src'); }

  fetch(i) {
    if (i >= this.count || !this.has(i)) return null;
    if (!this.ready.has(i)) this.ready.set(i, fetch(this.audioOf(i)).then(r => { if (!r.ok) throw new Error('missing'); return r.blob(); }).then(b => URL.createObjectURL(new Blob([b], { type: 'audio/aac' }))).catch(() => null));
    return this.ready.get(i);
  }
  async play(at) {
    if (at) this.at = { i: at.i, t: at.t || 0 };
    this.on = true;
    const { i, t } = this.at, mine = ++this.token;
    this.say('place');
    if (!this.has(i)) { this.el.pause(); this.waiting = true; this.say('state'); return; }
    this.waiting = false;
    if (this.loaded !== i) {
      const url = await this.fetch(i);
      if (mine !== this.token) return;
      if (!url) { this.on = false; this.say('state'); this.say('broken', i); return; }
      this.el.src = url; this.loaded = i;
      for (const [k, p] of this.ready) if (k !== i && k !== this.after(i)) { this.ready.delete(k); p.then(u => u && URL.revokeObjectURL(u)); }
    }
    this.el.playbackRate = this.el.defaultPlaybackRate = this.rate || 1;
    if (Math.abs(this.el.currentTime - t) > .05) this.el.currentTime = t;
    try { await this.el.play(); } catch (err) { if (mine === this.token && err.name !== 'AbortError') this.on = false; }
    this.say('state');
    const then = this.after(i);
    if (then != null) this.fetch(then);
  }
  pause() { if (this.on) this.now(); this.on = this.waiting = false; this.token++; this.el.pause(); this.say('state'); }
  toggle() { if (this.on) this.pause(); else this.play(); }
  go(at) { if (this.on) this.play(at); else { this.at = { i: at.i, t: at.t || 0 }; this.say('place'); } }
  next() {
    const i = this.at.i, to = this.after(i);
    this.say('heard', i);
    if (to == null) { this.at = { i, t: 0 }; this.on = false; this.say('state'); this.say('over'); return; }
    this.play({ i: to, t: 0 });
  }
  arrived(i) { if (this.waiting && i === this.at.i) this.play(); }
  speed(r) { this.rate = r; this.el.playbackRate = this.el.defaultPlaybackRate = r; }
  now() { if (this.on && !this.waiting && this.loaded === this.at.i && this.el.readyState) this.at.t = this.el.currentTime; return this.at; }
}
