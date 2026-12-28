import { Disc, levels } from './disc.js';
import { Player } from './player.js';
import { device } from './device.js';
import { lens } from './lens.js';
import { KINDS, readBook } from './read.js';
import { VOICES, canRead, voiceOf } from './voices.mjs';
import { hours, left, sentenceAt, CPS } from './time.mjs';

const $ = id => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.filter(x => x != null && x !== false));
  return e;
};

let { books, prefs, making } = await device.load();
prefs = { voice: 'man', speed: 1, ...prefs };
let open = null;             // { id, book, state, made, heard: Set }
let panel = null, notice = null, reading = null;

const disc = new Disc($('map'), {
  onPick: hit => jump(hit.i, timeAt(hit.i, hit.f)),
  onPoint: (hit, e) => pointAt(hit, e),
  onChoose: id => choose(id),
  onFrame: s => placeNames(s),
});
const player = new Player(i => device.audio(open.id, open.state.voice, i));
player.speed(prefs.speed);

// ---------- books ----------

const timeAt = (i, f) => { const r = open.made[i]; if (!r) return 0; const t = f * r.d; return r.m.filter(m => m <= t).at(-1) || 0; };
const skipped = i => open.state.skip.includes(chapterOf(i)), wanted = i => !skipped(i);
// What follows a passage: the next one in this chapter, or in the next chapter that isn't skipped.
function after(i) {
  const k = chapterOf(i), n = open.book.passages.length;
  if (i + 1 < n && chapterOf(i + 1) === k) return i + 1;
  for (let c = k + 1; c < open.book.chapters.length; c++) if (!open.state.skip.includes(c)) return open.book.chapters[c].at;
  return null;
}
const tally = () => { let done = 0, all = 0; for (const [k] of open.book.chapters.entries()) if (!open.state.skip.includes(k)) { const [a, z] = span(k); for (let i = a; i <= z; i++) { all++; if (open.made[i]) done++; } } return { done, all }; };
const sync = () => { const s = books.find(b => b.id === open?.id); if (s) Object.assign(s, { voice: open.state.voice, at: open.state.at, ...tally(), levels: open.book.passages.map((_, i) => (open.made[i] ? 1 : 0)), heard: [...open.heard] }); };

async function choose(id) {
  if (open?.id === id) { shelf(false); return; }
  await leave();
  const got = await device.open(id);
  open = { ...got, heard: new Set(got.state.heard) };
  if (!open.state.voice) await setVoice(canRead(voiceOf(prefs.voice), open.book.lang) ? prefs.voice : 'man', false);
  const v = voiceOf(open.state.voice);
  document.body.style.setProperty('--c', v.color); disc.color(v.color);
  disc.open(id, open.book, open.made, open.heard);
  player.load({ has: i => !!open.made[i], count: open.book.passages.length, at: open.state.at, after });
  shelf(false); show(); where(); say();
  if (panel) panels[panel]();
}
async function leave() { if (!open) return; player.pause(); await keep(); device.listen(null); sync(); }

let saved = 0;
async function keep() {
  if (!open) return;
  saved = Date.now();
  open.state.at = { ...player.now() };
  await device.save(open.id, { at: open.state.at, heard: [...open.heard] });
}

async function add(files) {
  let last = null;
  for (const f of files) {
    if (!KINDS.test(f.name)) { say(`${f.name} isn’t an EPUB, PDF or text file.`); continue; }
    reading = { name: f.name.replace(/\.[^.]+$/, ''), share: 0 }; say();
    try {
      const { book, cover } = await readBook(f, share => { reading.share = share; say(); });
      reading = null;
      last = (await device.add(book, cover)).id;
    } catch (err) { reading = null; console.warn(err); say(err.message); await new Promise(r => setTimeout(r, files.length > 1 ? 2500 : 0)); last ??= null; continue; }
    say();
  }
  if (!last) return;
  ({ books } = await device.load());
  await choose(last);
  disc.shelve(books); names();
  const want = tally().done ? 'book' : 'voice';            // a new book starts with picking who reads it
  panel !== want && toggle(want);
}

async function remove() {
  const { id, book } = open;
  player.pause(); player.clear();
  await device.remove(id);
  open = null; books = books.filter(b => b.id !== id);
  toggle(null); disc.shelve(books); names();
  if (books.length) await choose(books[0].id); else empty();
  say(`${book.title} is in the Trash, with its audio.`);
}

function empty() {
  open = null; disc.blank(); player.load({ has: () => false, count: 0, at: { i: 0, t: 0 }, after: () => null });
  $('words').textContent = ''; show();
}

// ---------- listening ----------

function jump(i, t = 0) { if (!open) return; if (!open.made[i]) t = 0; player.go({ i, t }); }
function step(by) {
  const { i, t } = player.now(), r = open?.made[i];
  if (!open) return;
  const m = r?.m || [0], k = sentenceAt(m, t + .05);
  if (by > 0) { if (k + 1 < m.length) jump(i, m[k + 1]); else if (after(i) != null) jump(after(i)); return; }
  if (t - m[k] > 1.5) jump(i, m[k]);                       // like a music player: the start of this one first
  else if (k > 0) jump(i, m[k - 1]);
  else if (i > 0) jump(i - 1, open.made[i - 1]?.m.at(-1) || 0);
}
const chapterOf = i => { let k = 0; open.book.chapters.forEach((c, n) => { if (c.at <= i) k = n; }); return k; };
const span = k => [open.book.chapters[k].at, (open.book.chapters[k + 1]?.at ?? open.book.passages.length) - 1];

let spoken = '';
function where() {
  if (!open) return;
  const { i, t } = player.now(), r = open.made[i], p = open.book.passages[i], k = r ? sentenceAt(r.m, t) : 0;
  disc.at(i, r ? t / r.d : 0);
  const key = `${open.id}/${i}/${k}`;
  if (key !== spoken) {
    spoken = key;
    const w = $('words'), text = p.s[Math.min(k, p.s.length - 1)];
    w.classList.add('swap'); clearTimeout(w.wait);
    w.wait = setTimeout(() => { w.textContent = text; w.classList.remove('swap'); }, 120);
    follow(i, k); show(); lockScreen();
  }
}

player.addEventListener('place', () => { if (!open) return; device.listen(open.id, player.at.i); where(); if (!player.on) keep(); });
player.addEventListener('heard', e => { if (!open.heard.has(e.detail)) { open.heard.add(e.detail); disc.heard(e.detail); } keep(); });
player.addEventListener('state', () => {
  document.body.classList.toggle('playing', player.on);
  const b = $('b-play'); b.dataset.tip = player.on ? 'Pause' : 'Play'; b.setAttribute('aria-label', b.dataset.tip);
  if (navigator.mediaSession) navigator.mediaSession.playbackState = player.on ? 'playing' : 'paused';
  if (!player.on) { disc.live = 0; if (open) keep(); } else beat();
  say();
});
player.addEventListener('over', () => say('The end.'));
player.addEventListener('broken', () => { player.pause(); say('This part’s audio can’t be played.'); });

// While playing: move the needle, and let the voice's loudness ripple out from it.
let beating = false, env = null, envOf = '';
function beat() {
  if (beating) return;
  beating = true;
  const go = () => {
    if (!player.on || !open) { beating = false; disc.live = 0; return; }
    requestAnimationFrame(go);
    if (player.waiting) { disc.live = 0; return; }
    const { i, t } = player.now(), r = open.made[i];
    if (!r) return;
    if (envOf !== `${open.id}${open.state.voice}${i}`) { env = levels(r.e); envOf = `${open.id}${open.state.voice}${i}`; }
    disc.live = (env[Math.floor(t * 10)] || 0) / 255;
    where();
    if (Date.now() - saved > 10000) keep();
  };
  go();
}

function lockScreen() {
  if (!navigator.mediaSession || !open) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: open.book.chapters[chapterOf(player.at.i)].title, artist: open.book.author, album: open.book.title });
}
for (const [name, run] of [['play', () => player.play()], ['pause', () => player.pause()], ['previoustrack', () => step(-1)], ['nexttrack', () => step(1)], ['seekbackward', () => step(-1)], ['seekforward', () => step(1)]]) navigator.mediaSession?.setActionHandler(name, run);

// ---------- making ----------

const lengths = () => (open.lengths ??= open.book.passages.map(p => p.s.join(' ').length));
const speedOf = v => making.speeds?.[v.id] || v.speed;
function toMake(v = voiceOf(open.state.voice)) {
  const same = v.id === open.state.voice, n = lengths().reduce((a, l, i) => a + (skipped(i) || same && open.made[i] ? 0 : l), 0);
  return n / CPS / speedOf(v);
}
async function setVoice(id, now = true) {
  const again = player.on;
  if (now) { player.pause(); player.clear(); }
  open.made = await device.voice(open.id, id); open.state.voice = id;
  if (!now) return;
  prefs.voice = id; device.prefs(prefs);
  const c = voiceOf(id).color; document.body.style.setProperty('--c', c); disc.color(c);
  disc.remake(open.made, open.heard);
  player.at = { i: player.at.i, t: 0 }; spoken = '';
  if (again) player.play(); else where();
  show(); if (panel) panels[panel]();
}

device.on('made', m => {
  const s = books.find(b => b.id === m.id);
  if (open?.id === m.id && open.state.voice === m.voice) {
    open.made[m.i] = m.rec; disc.made(m.i, m.rec, open.heard.has(m.i)); player.arrived(m.i);
    if (panel === 'book') bookPanelLive();
  } else if (s) { s.done = Math.min(s.all, s.done + 1); s.levels[m.i] = 1; }
});
device.on('making', m => { making = m; say(); if (panel === 'book') bookPanelLive(); });
device.on('finished', ({ id }) => { const b = books.find(b => b.id === id); if (b) notify(`${b.title} is ready.`); if (panel === 'book') panels.book(); });
device.on('trouble', () => { player.pause(); notify('The voice stopped working. Try again, or pick another voice.'); if (panel === 'book') panels.book(); });

// ---------- words on the glass ----------

function notify(text) { notice = { text, until: Date.now() + 12000 }; say(); setTimeout(say, 12100); }
function say(text) {
  if (typeof text === 'string') notice = { text, until: Date.now() + (text.endsWith('…') ? 600000 : 9000) };
  else if (text === undefined && notice?.text.endsWith('…')) notice = null;
  const s = $('status');
  if (reading) { bar(s, reading.share, `Reading ${reading.name}: ${Math.round(reading.share * 100)}%`); return; }
  if (notice && notice.until > Date.now()) { s.textContent = notice.text; return; }
  if (!open) { s.textContent = ''; return; }
  if (making.loading && (player.waiting || making.full.length)) { s.textContent = `Waking ${voiceOf(making.loading).name}…`; return; }
  if (player.waiting) { s.textContent = 'Making this part…'; return; }
  const id = making.full[0], b = books.find(b => b.id === id);
  if (!b) { s.textContent = ''; return; }
  const { done, all } = id === open.id ? tally() : b;
  bar(s, done / all, `Making ${b.title}: ${Math.floor(done / all * 100)}%${id === open.id && done ? `, about ${hours(toMake())} to go` : ''}`, el('button', { onclick: () => device.pause(id) }, 'Stop'));
}
// A line of text with a progress bar under it. Changed in place, so its button can be clicked while it moves.
function bar(box, share, text, button) {
  if (!box.querySelector('.meter') || !!button !== !!box.querySelector('button')) box.replaceChildren(...[el('span'), button && ' ', button, el('div', { class: 'meter' })].filter(Boolean));
  box.firstChild.textContent = text;
  box.lastChild.style.setProperty('--v', `${share * 100}%`);
}

function show() {
  const t = $('title');
  $('b-play').disabled = $('b-back').disabled = $('b-next').disabled = $('b-text').disabled = $('b-book').disabled = $('b-voice').disabled = !open;
  $('b-shelf').disabled = !books.length;
  if (!open) { t.textContent = 'Nothing to read yet'; t.classList.remove('long'); $('author').textContent = 'Drop an EPUB, PDF or text file here, or press +.'; $('left').textContent = ''; return; }
  t.textContent = open.book.title; t.classList.toggle('long', open.book.title.length > 38);
  $('author').textContent = open.book.author;
  const at = player.at, c = open.book.chapters[chapterOf(at.i)];
  $('left').textContent = open.book.chapters.length > 1 ? `${c.title.length > 60 ? `${c.title.slice(0, 58)}…` : c.title}` : '';
  const more = left(open.book.passages, open.made, at, wanted) / prefs.speed;
  $('left').append(open.book.chapters.length > 1 ? el('br') : '', more > 1 ? `${hours(more)} left` : 'Finished');
}

// The names beside the records, moved along with them.
function names() {
  $('shelf').replaceChildren(...books.map(b => el('button', { onclick: () => choose(b.id), 'data-id': b.id }, el('b', {}, b.title), el('span', {}, b.author || ' '))));
}
function placeNames(s) {
  const box = $('shelf');
  box.hidden = s < .02; $('head').style.opacity = $('words').style.opacity = s > .02 ? Math.max(0, 1 - s * 3) : '';
  if (box.hidden) return;
  const phone = innerWidth <= 760;
  disc.spots().forEach(({ at: [x, y], off }, k) => {
    const e = box.children[k]; if (!e) return;
    const o = s * Math.max(0, 1 - Math.max(0, off - .4) / 3.2);
    e.style.opacity = o; e.style.pointerEvents = o > .2 ? '' : 'none'; e.tabIndex = o > .2 ? 0 : -1;
    e.style.transform = phone ? `translate(calc(${innerWidth / 2}px - 50%), ${y}px)` : `translate(${Math.min(x + 14, innerWidth - 330)}px, calc(${y}px - 50%))`;
  });
}
function shelf(on = !disc.shelfTo) {
  if (on && !books.length) return;
  if (on) { sync(); toggle(null); names(); disc.shelve(books); }
  disc.setShelf(on); $('b-shelf').setAttribute('aria-pressed', on);
}

function pointAt(hit, e) {
  const tip = $('tip');
  if (!hit) { disc.point(null); if (tip.classList.contains('words')) tip.classList.remove('on'); $('map').style.cursor = ''; return; }
  const k = chapterOf(hit.i), p = open.book.passages[hit.i];
  disc.point(open.book.chapters.length > 1 ? span(k) : [hit.i, hit.i]);
  $('map').style.cursor = 'pointer';
  const text = p.s.join(' ');
  tip.textContent = `${open.book.chapters.length > 1 ? `${open.book.chapters[k].title}: ` : ''}${text.length > 90 ? `${text.slice(0, 88)}…` : text}`;
  tip.classList.add('on', 'words');
  tip.style.transform = `translate(${Math.min(innerWidth - tip.offsetWidth - 10, Math.max(10, e.clientX + 14))}px, ${Math.max(10, e.clientY - tip.offsetHeight - 12)}px)`;
}

// ---------- panels ----------

function toggle(name) {
  panel = name === panel ? null : name;
  document.body.classList.toggle('panel', !!panel);
  const wide = innerWidth > 760, side = panel && wide ? 354 : 0;
  document.body.style.setProperty('--side', `${side}px`); disc.setSide(side);
  for (const n of ['text', 'book', 'voice']) $(`b-${n}`).setAttribute('aria-pressed', panel === n);
  if (panel) { if (disc.shelfTo) shelf(false); panels[panel](); $('panel').scrollTop = panel === 'text' ? $('panel').scrollTop : 0; }
  $('panel').hidden = !panel;
  if (panel === 'text') follow(player.at.i, 0, true);
}

const panels = {
  book() {
    const { book } = open, k = chapterOf(player.at.i);
    $('panel').replaceChildren(
      el('h1', {}, book.title), book.author && el('p', { class: 'soft' }, book.author),
      el('div', { id: 'audio' }),
      el('section', {}, el('h2', {}, 'Chapters'), el('div', { class: 'chapters' }, ...book.chapters.map((c, n) => {
        const [a, z] = span(n); let done = true; for (let i = a; i <= z; i++) if (!open.heard.has(i)) { done = false; break; }
        const out = open.state.skip.includes(n);
        return el('div', { class: `row${n === k ? ' on' : ''}${done ? ' done' : ''}${out ? ' out' : ''}`, onpointerenter: () => disc.point([a, z]), onpointerleave: () => disc.point(null) },
          el('i', { class: 'meter', 'data-chapter': n }), el('button', { class: 'name', onclick: () => { jump(c.at); panels.book(); } }, c.title),
          el('span', { class: 'long' }, out ? 'skipped' : hours(left(book.passages, open.made, { i: a, t: 0 }, undefined, z + 1))),
          el('button', { class: 'skip', 'aria-label': `${out ? 'Include' : 'Skip'} ${c.title}`, onclick: () => skip(n) }, out ? 'Include' : 'Skip'));
      }))),
      device.makes && el('section', {}, el('button', { class: 'link small', onclick: remove }, 'Move this book to the Trash')),
    );
    bookPanelLive();
  },
  voice() {
    $('panel').replaceChildren(
      el('h1', {}, 'Voice'),
      device.makes ? el('div', {}, ...VOICES.map(v => {
        const ok = canRead(v, open.book.lang);
        return el('button', { class: 'voice', 'aria-pressed': v.id === open.state.voice, disabled: !ok, style: { '--v': v.color }, onclick: () => pick(v.id) },
          el('b', {}, v.name), el('span', {}, v.about), ok && el('span', {}, timeTo(v)));
      })) : null,
      el('section', {}, el('h2', {}, 'Speed'), el('div', { class: 'speeds' }, ...[.8, 1, 1.15, 1.3, 1.5, 1.75].map(s =>
        el('button', { 'aria-pressed': s === prefs.speed, onclick: () => { prefs.speed = s; player.speed(s); device.prefs(prefs); show(); panels.voice(); } }, `${s}×`)))),
    );
  },
  text() {
    const { book } = open, k = chapterOf(player.at.i), [a, z] = span(k), out = [];
    let p = null;
    for (let i = a; i <= z; i++) {
      const q = book.passages[i];
      if (q.para || !p) out.push(p = el('p', q.head ? { class: 'head' } : {}));
      q.s.forEach((s, n) => p.append(el('span', { 'data-at': `${i}/${n}`, onclick: () => jump(i, open.made[i]?.m[n] || 0) }, s), ' '));
    }
    $('panel').replaceChildren(el('div', { class: 'text', 'data-chapter': k }, ...out));
  },
};
// Picking a voice is all it takes: the book starts being made with it.
async function pick(voice) {
  if (voice !== open.state.voice) await setVoice(voice);
  if (tally().done < tally().all) await device.make(open.id);
  panel !== 'book' && toggle('book');
}
const timeTo = v => { const t = toMake(v); return t < 1 ? 'The audio is made.' : `About ${hours(t)} to make this book.`; };

function bookPanelLive() {
  const box = $('audio'); if (!box) return;
  const { done, all: n } = tally(), on = making.full.includes(open.id), first = making.full[0] === open.id;
  const v = voiceOf(open.state.voice), key = `${done === n}/${done > 0}/${on}/${first}/${v.id}`;
  const line = done === n ? `Read by ${v.name}, ${hours(left(open.book.passages, open.made, { i: 0, t: 0 }, wanted))} long.`
    : on ? (first ? `About ${hours(toMake())} to go.` : 'Waiting for the book before it.') : done ? `${Math.floor(done / n * 100)}% made. About ${hours(toMake())} to finish.` : `About ${hours(toMake())} to make with ${v.name}.`;
  if (box.dataset.key !== key || !box.children.length) {
    box.dataset.key = key;
    box.replaceChildren(...[el('div', { class: 'meter', style: { '--v': '0%' } }), el('p', { class: 'soft small' }),
      done === n ? el('button', { class: 'wide', onclick: e => toPhone(e.target) }, 'Send to phone')
        : on ? el('button', { class: 'wide quiet', onclick: () => device.pause(open.id) }, 'Stop')
          : done > 0 && el('button', { class: 'wide', onclick: () => device.make(open.id) }, 'Carry on'),
      done < n && !on && el('button', { class: 'wide quiet', onclick: () => toggle('voice') }, done ? 'Choose another voice' : 'Choose a voice')].filter(Boolean));
  }
  box.children[0].style.setProperty('--v', `${done / n * 100}%`); box.children[1].textContent = line;
  for (const m of $('panel').querySelectorAll('.row .meter')) {          // one for each chapter still being made
    const [a, z] = span(+m.dataset.chapter); let have = 0;
    for (let i = a; i <= z; i++) if (open.made[i]) have++;
    m.hidden = have === z - a + 1 || (!have && !done && !on) || (!have && open.state.skip.includes(+m.dataset.chapter));
    m.style.setProperty('--v', `${have / (z - a + 1) * 100}%`);
  }
}
function skip(k) {
  const s = open.state.skip; open.state.skip = s.includes(k) ? s.filter(x => x !== k) : [...s, k];
  device.save(open.id, { skip: open.state.skip }); panels.book(); show();
}
async function toPhone(b) {
  b.disabled = true; b.textContent = 'Joining the chapters…';
  try {
    const file = await device.toPhone(open.id);
    b.replaceWith(el('p', { style: { 'margin-top': '12px' } }, 'Saved in iCloud Drive, in the Lector folder. It will appear in Files on your phone. '), el('button', { class: 'link', onclick: () => device.show(file) }, 'Show it here'));
  } catch (err) { b.disabled = false; b.textContent = 'Send to phone'; say(err.message); }
}

let hands = 0;
function follow(i, k, now = false) {
  if (panel !== 'text' || !open) return;
  const c = chapterOf(i);
  if ($('panel').firstChild?.dataset.chapter !== String(c)) { panels.text(); now = true; }
  $('panel').querySelector('.on')?.classList.remove('on');
  const e = $('panel').querySelector(`[data-at="${i}/${k}"]`); if (!e) return;
  e.classList.add('on');
  if (now || Date.now() - hands > 4000) { const box = $('panel'), y = e.getBoundingClientRect().top - box.getBoundingClientRect().top; box.scrollTo({ top: box.scrollTop + y - box.clientHeight * .38, behavior: now ? 'auto' : 'smooth' }); }
}
$('panel').addEventListener('wheel', () => { hands = Date.now(); }, { passive: true });
$('panel').addEventListener('touchmove', () => { hands = Date.now(); }, { passive: true });

// ---------- controls ----------

const acts = { shelf: () => shelf(), back: () => step(-1), play: () => player.toggle(), next: () => step(1), text: () => toggle('text'), book: () => toggle('book'), voice: () => toggle('voice'), add: () => $('file').click() };
for (const [n, run] of Object.entries(acts)) $(`b-${n}`).addEventListener('click', run);
$('file').addEventListener('change', e => { add([...e.target.files]); e.target.value = ''; });
if (!device.makes) $('b-add').hidden = true;

addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) { if (e.key === 'o' && e.metaKey) { e.preventDefault(); acts.add(); } return; }
  if (e.key === 'Escape') { if (panel) toggle(null); else if (disc.shelfTo) shelf(false); return; }
  if (disc.shelfTo && /^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); disc.scroll(e.key === 'ArrowDown' ? 1 : -1); return; }
  if (disc.shelfTo && e.key === 'Enter' && document.activeElement === document.body) { choose(books[Math.round(disc.placeTo)].id); return; }
  if (e.key === ' ' && document.activeElement?.tagName === 'BUTTON' && document.activeElement.matches(':focus-visible')) return;
  const run = { ' ': acts.play, ArrowLeft: acts.back, ArrowRight: acts.next, l: acts.shelf, t: acts.text, c: acts.book, v: acts.voice, '+': acts.add }[e.key];
  if (!run || (!open && !['l', '+'].includes(e.key))) return;
  e.preventDefault(); run();
});

let deep = 0;
addEventListener('dragenter', e => { e.preventDefault(); if (e.dataTransfer?.types.includes('Files')) { deep++; $('drop').hidden = false; } });
addEventListener('dragleave', () => { if (--deep <= 0) { deep = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); deep = 0; $('drop').hidden = true; if (e.dataTransfer.files.length) add([...e.dataTransfer.files]); });

const tip = $('tip');
$('buttons').addEventListener('pointerover', e => {
  const b = e.target.closest('button'); if (!b || e.pointerType === 'touch') return;
  tip.textContent = b.dataset.tip; tip.classList.remove('words'); tip.classList.add('on');
  const r = b.getBoundingClientRect(), d = $('dock').getBoundingClientRect();
  tip.style.transform = `translate(${Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2))}px, ${d.top - tip.offsetHeight - 8}px)`;
});
$('buttons').addEventListener('pointerleave', () => tip.classList.remove('on'));
addEventListener('resize', () => { const side = panel && innerWidth > 760 ? 354 : 0; document.body.style.setProperty('--side', `${side}px`); disc.setSide(side); });
addEventListener('pagehide', keep);

lens($('dock')); lens($('panel'));
disc.shelve(books); names();
if (books.length) await choose(books[0].id); else empty();
window.lectorApp = { disc, player, add, choose, toggle, shelf, step, jump, get open() { return open; }, get making() { return making; } };
