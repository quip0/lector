// Turns the raw text of a book into chapters and passages. A passage is what a
// voice reads in one breath of work: whole sentences from one paragraph, long
// enough to sound natural and short enough to start quickly.
// Readers hand over blocks: { text, head?: true, start?: 'Chapter title' }.

const LONG = 280;            // characters; about 18 seconds
const TOO_LONG = 420;        // a single sentence past this is cut at a comma

export const tidy = s => s
  .replace(/\u00ad|\u200b|\ufeff/g, '')
  .replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl').replace(/ﬀ/g, 'ff').replace(/ﬃ/g, 'ffi').replace(/ﬄ/g, 'ffl')
  .replace(/\s+/g, ' ').trim();

const ABBR = /(?:^|[\s("“‘'])(?:Mr|Mrs|Ms|Dr|Prof|Rev|Hon|St|Sr|Jr|Gen|Col|Capt|Lt|Sgt|vs|etc|e\.g|i\.e|cf|viz|vol|no|pp?|ch|fig|ed|eds|trans|approx|M|MM|Mme|Mlle|[A-Z])\.["”’')]*$/i;
const segmenters = {};

export function sentences(text, lang = 'en') {
  segmenters[lang] ??= new Intl.Segmenter(lang, { granularity: 'sentence' });
  const out = [];
  let number = '';                                        // "4." at the head of a list item
  for (const { segment } of segmenters[lang].segment(text)) {
    const s = number + segment.trim(), last = out.at(-1);
    if (!s) continue;
    number = '';
    if (!last && /^\(?(?:\d{1,3}|\p{L})[.)]$/u.test(s)) { number = `${s} `; continue; }
    // The segmenter stops at "Mr." and at "“Why?” she asked"; neither ends a sentence.
    if (last && (ABBR.test(last) || /^[\p{Ll},;:)\]”’]/u.test(s) || !/[\p{L}\p{N}]/u.test(s))) out[out.length - 1] = `${last} ${s}`;
    else out.push(s);
  }
  if (number) out.push(number.trim());
  return out.flatMap(cut);
}

function cut(s) {
  if (s.length <= TOO_LONG) return [s];
  const mid = s.length / 2;
  let at = -1;
  for (const re of [/[;:。；：] ?/g, /[,，、—] ?/g, / /g]) {
    for (const m of s.matchAll(re)) {
      const i = m.index + m[0].length;
      if (i > 60 && i < s.length - 60 && (at < 0 || Math.abs(i - mid) < Math.abs(at - mid))) at = i;
    }
    if (at > 0 && Math.abs(at - mid) < mid * .7) break;
  }
  if (at < 0) at = Math.floor(mid);
  return [...cut(s.slice(0, at).trim()), ...cut(s.slice(at).trim())];
}

// Some books lose the markup on their note numbers, leaving "in your organs.1 If".
// Real numbers don't count up through a book one at a time, so that is how they are told apart.
export function unmark(texts) {
  let last = 0, found = 0;
  // sure: how far ahead the count may jump, less where the number could be a real one
  const next = (n, sure) => { if (n !== 1 && (n <= last || n > last + sure) || n === 1 && sure === 1) return false; last = n; found++; return true; };
  const out = texts.map(text => {
    if (/^\s*\d{1,3}\s*$/.test(text)) return last && +text > 1 && next(+text, 4) ? '' : text;
    return text
      .replace(/([\p{L}\d%)\]][.,;:!?…]?[’”"')\]]*[.,;:!?]?)(\d{1,3})(?=\s|$|[—–,;:.)](?!\d))/gu, (all, before, n, at) => {
        const lead = text.slice(0, at) + before, then = text.slice(at + all.length);
        if (/(?:^|[^\p{L}])(?:no|pp?|vols?|v|ch|figs?|art|sec)\.?$/iu.test(lead) || /[\p{Lu}\d]$/u.test(before)) return all;
        const figure = /\d[.,]$/.test(lead) && !/(?:^|\D)\d{4}[.,]$/.test(lead);       // "1.5 million", but "504.31 There is"
        if (figure && !/^\s*$|^\s+[\p{Lu}‘“]/u.test(then)) return all;
        return next(+n, figure || /(?:^|[^\p{L}])\p{Lu}\.$/u.test(lead) ? 1 : 4) ? before : all;
      })
      .replace(/([.!?][’”"')]*) (\d{1,3})$/u, (all, before, n) => (next(+n, 1) ? before : all));
  });
  return found >= 10 ? out : texts;
}

const sayable = s => /[\p{L}\p{N}]/u.test(s);

// passages: { s: sentences, pause: seconds of quiet after, para?: true, head?: true }
export function passagesOf(text, { head = false, lang = 'en' } = {}) {
  text = tidy(text);
  if (!sayable(text)) return [];
  const out = [];
  let now = [], size = 0;
  const flush = () => { if (now.length) out.push({ s: now, pause: .12 }); now = []; size = 0; };
  for (const s of sentences(text, lang)) {
    if (size && size + s.length > LONG) flush();
    now.push(s); size += s.length;
  }
  flush();
  out[0].para = true;
  out.at(-1).pause = head ? .9 : .45;
  if (head) for (const p of out) p.head = true;
  return out;
}

// Parts of a book nobody wants read out, and the opening pages listening should start after.
const SKIP = /^(?:(?:end|foot)?notes(?: to .*)?|bibliography|(?:select(?:ed)? )?references|works cited|index|copyright.*|(?:table of )?contents|list of .*|also by .*|about the (?:author|publisher|type).*|cover|title page|half[- ]title.*|colophon|credits|permissions|(?:image|photo|picture) credits|newsletter.*|praise.*|sources|imprint)$/i;
const OPENING = /^(?:beginning|acknowledge?ments?|dedication|epigraph|part (?:one|1|i))$/i;

export function build(blocks, { title, author = '', lang = 'en' }) {
  // "1" on one line and its title on the next are read as one heading.
  blocks = blocks.reduce((out, b) => {
    const last = out.at(-1);
    if (last?.head && b.head && b.start == null && /^(?:(?:chapter|part) )?[\divxlc]+[.:]?$/i.test(tidy(last.text))) out[out.length - 1] = { ...last, text: `${tidy(last.text).replace(/[.:]$/, '')}. ${tidy(b.text)}` };
    else out.push(b);
    return out;
  }, []);
  const clean = unmark(blocks.map(b => tidy(b.text)));
  blocks = blocks.map((b, i) => ({ ...b, text: clean[i] }));
  const chapters = [], passages = [];
  let at = 0;
  for (const b of blocks) {
    if (b.begin) at = passages.length;
    if (b.start != null || !chapters.length) {
      // A title with nothing under it (a part page, say) joins the next chapter's start.
      if (passages.length) passages.at(-1).pause = 1.6;
      chapters.push({ title: tidy(b.start || '') || (chapters.length ? `Part ${chapters.length + 1}` : 'Beginning'), at: passages.length });
    }
    passages.push(...passagesOf(b.text, { head: b.head, lang }));
  }
  const kept = chapters.filter((c, i) => c.at < (chapters[i + 1]?.at ?? passages.length));
  if (kept.length) kept[0].at = 0;
  const long = i => (kept[i + 1]?.at ?? passages.length) - kept[i].at;
  if (kept.length > 1) kept.forEach((c, i) => { if (SKIP.test(c.title) || (i === 0 && c.title === 'Beginning' && kept.length > 3 && long(0) < 20)) c.skip = true; });
  if (kept.every(c => c.skip)) for (const c of kept) delete c.skip;
  const first = kept.find(c => !c.skip && !OPENING.test(c.title)) || kept.find(c => !c.skip);
  return { title: tidy(title) || 'Untitled', author: tidy(author), lang, begin: at || first?.at || 0, chapters: kept, passages };
}

// ---------- language ----------

const COMMON = {
  en: 'the and of to in that was is it for with his her not but', fr: 'le la les des et est une dans que qui pour pas sur au',
  de: 'der die und das ist nicht ein den mit von zu sich auf', es: 'el los las que una por con para del se no es su',
  it: 'il che di una per non con del sono gli della si', pt: 'que não uma para com os em do da se por mais',
};
export function language(text) {
  const some = text.slice(0, 60000), letters = (some.match(/\p{L}/gu) || []).length || 1;
  const share = re => (some.match(re) || []).length / letters;
  if (share(/[\u3040-\u30ff]/g) > .1) return 'ja';
  if (share(/[\uac00-\ud7af]/g) > .2) return 'ko';
  if (share(/\p{Script=Han}/gu) > .2) return 'zh';
  if (share(/\p{Script=Cyrillic}/gu) > .3) return 'ru';
  const words = some.toLowerCase().match(/\p{L}+/gu) || [], count = {};
  for (const [lang, list] of Object.entries(COMMON)) { const set = new Set(list.split(' ')); count[lang] = words.filter(w => set.has(w)).length; }
  const [best, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return n > words.length * .04 ? best : 'en';
}

// ---------- plain text ----------

export function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

const NUMBER = '(?:\\d{1,3}|[IVXLC]{1,8}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[- ]\\w+)?|the (?:first|last))';
const CHAPTER = new RegExp(`^(?:(?:chapter|chapitre|book|part|canto|act|letter|stave|section)\\s+${NUMBER}\\b.{0,80}|prologue|epilogue|preface|introduction|foreword|afterword|conclusion|[IVXLC]{1,7}\\.?|第[一二三四五六七八九十百千零〇\\d]+[章回节卷部].{0,30})$`, 'i');
export const isChapter = line => line.length < 100 && CHAPTER.test(line) && !/[,;]$/.test(line);

export function fromPlain(raw) {
  let text = raw.replace(/\r\n?/g, '\n');
  const pg = { start: text.match(/\*\*\* ?START OF (?:THE|THIS) PROJECT GUTENBERG.*?\*\*\*/s), end: text.search(/\*\*\* ?END OF (?:THE|THIS) PROJECT GUTENBERG/) };
  const meta = pg.start ? { title: text.match(/^Title: *(.+)/m)?.[1], author: text.match(/^Author: *(.+)/m)?.[1] } : {};
  if (pg.start) text = text.slice(pg.start.index + pg.start[0].length, pg.end > 0 ? pg.end : undefined);

  // Paragraphs are split by blank lines if the file has them, by indents or single lines if not.
  const lines = text.split('\n'), blanks = lines.filter(l => !l.trim()).length, full = lines.length - blanks;
  const wrapped = lines.filter(l => l.trim().length > 50 && l.length < 100).length > full * .35;
  const paras = blanks > full * .04 || wrapped
    ? text.split(/\n[ \t]*\n+|\n(?=[ \t]{2,}\S)/)
    : lines;
  const blocks = [];
  for (const p of paras) {
    const rows = p.split('\n').map(tidy).filter(Boolean);
    if (!rows.length) continue;
    if (/^(?:[*•·\-_=~#] ?)+$/.test(rows.join(''))) continue;                     // a row of asterisks
    if (isChapter(rows[0])) {
      const name = rows.length > 1 && rows.join(' ').length < 120 ? rows.join('. ').replace(/([.:])\. /g, '$1 ') : rows[0];
      blocks.push({ text: name, head: true, start: name });
      if (name === rows[0] && rows.length > 1) blocks.push({ text: rows.slice(1).join(' ') });
    } else blocks.push({ text: joinLines(rows) });
  }
  return { blocks: dropContents(blocks), ...meta };
}

// Rejoins words broken over a line end.
export const joinLines = rows => rows.reduce((a, b) => (/\p{Ll}-$/u.test(a) && /^\p{Ll}/u.test(b) ? a.slice(0, -1) + b : `${a} ${b}`), '').trim();

// A table of contents looks like chapters with nothing in them; keep only the real ones.
function dropContents(blocks) {
  const run = blocks.findIndex((b, i) => b.start && blocks[i + 1]?.start && blocks[i + 2]?.start && blocks[i + 3]?.start);
  if (run < 0) return blocks;
  let end = run; while (blocks[end]?.start) end++;
  return [...blocks.slice(0, run), ...blocks.slice(end)];
}

// ---------- PDF ----------

// pages: [{ width, height, lines: [{ text, x, y (from the top), end, size }] }] in reading order.
export function fromPages(pages, outline = []) {
  const sizes = new Map();
  for (const p of pages) for (const l of p.lines) sizes.set(Math.round(l.size * 2) / 2, (sizes.get(Math.round(l.size * 2) / 2) || 0) + l.text.length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;

  // Running heads and page numbers: the same words (numbers aside) in the margin of many pages.
  const key = l => l.text.toLowerCase().replace(/[\divxlc]+/g, '#').replace(/\s+/g, '');
  const seen = new Map();
  const edge = (p, l) => l.y < p.height * .1 || l.y > p.height * .9;
  for (const p of pages) for (const k of new Set(p.lines.filter(l => edge(p, l)).map(key))) seen.set(k, (seen.get(k) || 0) + 1);
  const furniture = (p, l) => edge(p, l) && (/^[\divxlc\s\-–—|.]+$/i.test(l.text) || seen.get(key(l)) >= Math.max(3, pages.length * .08));

  const starts = new Map();
  for (const o of outline) starts.set(o.page, [...(starts.get(o.page) || []), o.title]);
  const blocks = [];
  let open = null;
  const close = () => { if (open) blocks.push({ text: joinLines(open.rows), ...(open.head && { head: true }) }); open = null; };
  pages.forEach((p, n) => {
    let lines = p.lines.filter(l => !furniture(p, l));
    // Small print at the foot of the page is footnotes, which would break into the reading.
    let foot = lines.length;
    while (foot > 0 && lines[foot - 1].size < body * .88 && lines[foot - 1].y > p.height * .5) foot--;
    if (foot > 0) lines = lines.slice(0, foot);
    if (starts.has(n)) { close(); blocks.push({ marks: starts.get(n) }); }
    const right = lines.length ? lines.map(l => l.end).sort((a, b) => a - b)[Math.floor(lines.length * .8)] : 0;
    let last = null;
    for (const l of lines) {
      const head = l.size > body * 1.15 && l.text.length < 120, chapter = isChapter(l.text);
      const gap = last ? l.y - last.y : 0;
      const fresh = !open || open.head !== (head || chapter) || (last
        ? gap > l.size * 2.1 || gap < 0 && l.x < last.x - 40 || (l.x > last.x + l.size * .8 && l.x < last.x + l.size * 5 && last.x <= last.left + 2) || (last.end < right - l.size * 4 && /[.!?:"”’]$/.test(last.text) && !open.head)
        : /[.!?"”’]$/.test(open.rows.at(-1)) && l.x > Math.min(...lines.map(k => k.x)) + l.size * .8);
      if (fresh) { close(); open = { rows: [], head: head || chapter }; }
      open.rows.push(l.text);
      last = { ...l, left: Math.min(...lines.map(k => k.x)) };
    }
  });
  close();

  // The outline says which page a chapter starts on; its heading says where on the
  // page. Without a matching heading it starts at the top. Without an outline,
  // the headings are the chapters.
  const bare = t => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), out = [];
  const names = (b, title) => b.head !== undefined || b.text.length < title.length + 40 ? bare(b.text).replace(/^[\divxlc]+(?=\p{L}{3})/u, '').startsWith(bare(title).replace(/^[\divxlc]+(?=\p{L}{3})/u, '').slice(0, 40)) : false;
  blocks.forEach((b, at) => {
    if (b.marks) {
      let next = blocks.findIndex((x, i) => i > at && x.marks); if (next < 0) next = blocks.length;
      let from = at + 1;
      for (const title of b.marks) {
        let k = from; while (k < next && !names(blocks[k], title)) k++;
        if (k < next) { blocks[k].start = title; from = k + 1; } else if (title === b.marks[0] && blocks[at + 1] && !blocks[at + 1].marks) blocks[at + 1].start ??= title;
      }
      return;
    }
    const start = b.start ?? (!outline.length && b.head && (isChapter(b.text) || b.text.length < 80) ? b.text : null);
    out.push(start != null ? { ...b, start } : b);
  });
  return out;
}
