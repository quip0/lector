// Opens an EPUB, PDF or text file and returns a book: see text.mjs for its shape.

import { unzipSync, strFromU8 } from '../vendor/fflate.mjs';
import { build, decode, fromPages, fromPlain, language, tidy } from './text.mjs';

export const KINDS = /\.(epub|pdf|txt|text|md)$/i;

// progress(share) is called as the file is read, from 0 to 1.
export async function readBook(file, progress = () => {}) {
  const bytes = new Uint8Array(await file.arrayBuffer()), name = file.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ');
  const sniff = String.fromCharCode(...bytes.slice(0, 5));
  const read = sniff.startsWith('PK') ? epub : sniff === '%PDF-' ? pdf : /\.(txt|text|md)$/i.test(file.name) ? plain : null;
  if (!read) throw new Error('Lector reads EPUB, PDF and text files.');
  const { blocks, title, author, lang, cover } = await read(bytes, progress);
  const book = build(blocks, { title: title || name, author, lang: lang || language(blocks.map(b => b.text).slice(0, 400).join(' ')) });
  if (!book.passages.length) throw new Error(read === pdf ? 'This PDF has no text in it, only pictures of pages.' : 'There is no text in this file.');
  return { book, cover };
}

const plain = async bytes => fromPlain(decode(bytes));

// ---------- EPUB ----------

const BLOCK = new Set('p div section article blockquote li dt dd h1 h2 h3 h4 h5 h6 pre figcaption td th tr table ul ol dl header footer main aside body hr figure center'.split(' '));
const SKIP = new Set('script style nav svg math head rt rp iframe audio video template'.split(' '));
const note = e => /noteref|pagebreak/.test(e.getAttribute('epub:type') || '') || /doc-(noteref|pagebreak)/.test(e.getAttribute('role') || '');

async function epub(bytes, progress) {
  let zip;
  try { zip = unzipSync(bytes, { filter: f => !/\.(ttf|otf|woff2?|mp3|m4a|mp4)$/i.test(f.name) }); } catch { throw new Error('This EPUB is damaged and can’t be opened.'); }
  const has = p => zip[p] || zip[Object.keys(zip).find(k => k.toLowerCase() === p.toLowerCase())];
  const xml = (p, type = 'application/xml') => { const b = has(p); return b && new DOMParser().parseFromString(decode(b), type); };
  const all = (d, tag) => [...d.getElementsByTagNameNS('*', tag)];
  const join = (base, rel) => { const u = new URL(rel, `http://x/${base}`); return { path: decodeURIComponent(u.pathname.slice(1)), id: decodeURIComponent(u.hash.slice(1)) }; };

  const locked = has('META-INF/encryption.xml');
  if (locked && /EncryptedData/.test(strFromU8(locked)) && /\.x?html?["<]/i.test(strFromU8(locked))) throw new Error('This EPUB is locked by its shop (DRM), so it can’t be read here.');
  const opfPath = all(xml('META-INF/container.xml') || new Document(), 'rootfile')[0]?.getAttribute('full-path');
  const opf = opfPath && xml(opfPath);
  if (!opf) throw new Error('This EPUB is damaged and can’t be opened.');

  const items = new Map(all(opf, 'item').map(e => [e.getAttribute('id'), { path: join(opfPath, e.getAttribute('href')).path, type: e.getAttribute('media-type'), props: e.getAttribute('properties') || '' }]));
  const spine = all(opf, 'itemref').filter(e => e.getAttribute('linear') !== 'no').map(e => items.get(e.getAttribute('idref'))).filter(Boolean);

  // Chapter names and where they start, from the book's own contents page.
  const nav = [...items.values()].find(i => /\bnav\b/.test(i.props)), ncx = [...items.values()].find(i => i.type === 'application/x-dtbncx+xml');
  const toc = new Map();
  const put = (base, href, title) => { if (!href || !tidy(title)) return; const { path, id } = join(base, href); if (!toc.has(path)) toc.set(path, new Map()); if (!toc.get(path).has(id)) toc.get(path).set(id, tidy(title)); };
  let begin = null;
  if (nav) {
    const d = xml(nav.path, 'text/html');
    const navs = [...d.querySelectorAll('nav')], kind = n => n.getAttribute('epub:type') || '';
    for (const a of (navs.find(n => /toc/.test(kind(n))) || navs[0])?.querySelectorAll('a[href]') || []) put(nav.path, a.getAttribute('href'), a.textContent);
    const mark = navs.find(n => /landmarks/.test(kind(n)))?.querySelector('a[*|type~="bodymatter"], a[epub\\:type~="bodymatter"]');
    if (mark) begin = join(nav.path, mark.getAttribute('href'));
  }
  if (!toc.size && ncx) for (const p of all(xml(ncx.path), 'navPoint')) put(ncx.path, all(p, 'content')[0]?.getAttribute('src'), all(p, 'text')[0]?.textContent || '');
  if (!begin) { const g = all(opf, 'reference').find(r => /^(text|start)$/i.test(r.getAttribute('type'))); if (g) begin = join(opfPath, g.getAttribute('href')); }

  const blocks = [];
  let shown = performance.now();
  for (const [n, item] of spine.entries()) {
    if (performance.now() - shown > 50) { progress(n / spine.length); await new Promise(r => setTimeout(r)); shown = performance.now(); }
    if (item === nav) continue;
    const doc = xml(item.path, 'text/html');                // forgiving: many books are not valid XML
    if (!doc?.body) continue;
    const marks = toc.get(item.path) || new Map();
    let text = '', head = false, start = marks.get('') ?? null, first = begin?.path === item.path;
    const flush = () => {
      if (tidy(text)) {
        blocks.push({ text, ...(head && { head: true }), ...(start != null && { start }), ...(first && { begin: true }) });
        start = null; first = false;
      }
      text = '';
    };
    const walk = node => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) { text += c.data; continue; }
        if (c.nodeType !== 1) continue;
        const tag = c.localName;
        if (c.id && marks.has(c.id)) { flush(); start = marks.get(c.id); }
        if (SKIP.has(tag) || c.hidden || note(c) || /^pg-(header|footer|machine-header)$/.test(c.id)) continue;
        if ((tag === 'sup' || tag === 'a') && /^\s*[[(]?[\d*†‡]{1,3}[\])]?\s*$/.test(c.textContent) && (tag === 'sup' || c.closest('sup') || c.querySelector('sup'))) continue;
        if (tag === 'br') { text += ' '; continue; }
        if (!BLOCK.has(tag)) { walk(c); continue; }
        flush();
        const was = head; head = head || /^h[1-6]$/.test(tag);
        walk(c); flush(); head = was;
      }
    };
    walk(doc.body); flush();
    if (start != null && marks.size) toc.pending = start;   // a picture-only title page: its name goes to what follows
    if (toc.pending && blocks.length && blocks.at(-1).start) toc.pending = null;
  }
  const dc = tag => tidy(all(opf, tag)[0]?.textContent || '');
  const art = [...items.values()].find(i => /cover-image/.test(i.props)) || items.get(all(opf, 'meta').find(m => m.getAttribute('name') === 'cover')?.getAttribute('content'));
  const cover = art && /jpe?g|png/.test(art.type) ? has(art.path) : null;
  return { blocks, title: dc('title'), author: all(opf, 'creator').map(e => tidy(e.textContent)).slice(0, 2).join(', '), lang: dc('language').slice(0, 2).toLowerCase() || null, cover };
}

// ---------- PDF ----------

async function pdf(bytes, progress) {
  const lib = await import('../vendor/pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
  const at = p => new URL(`../vendor/${p}/`, import.meta.url).href;
  let doc;
  try { doc = await lib.getDocument({ data: bytes, cMapUrl: at('cmaps'), cMapPacked: true, standardFontDataUrl: at('standard_fonts'), isEvalSupported: false }).promise; }
  catch (err) { throw new Error(err.name === 'PasswordException' ? 'This PDF is locked with a password.' : 'This PDF is damaged and can’t be opened.'); }
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), [x0, y0, x1, y1] = page.view, { items } = await page.getTextContent();
    const lines = [];
    let l = null;
    for (const t of items) {
      if (!t.str) { if (t.hasEOL) l = null; continue; }
      const size = Math.hypot(t.transform[2], t.transform[3]) || t.height, x = t.transform[4] - x0, y = y1 - t.transform[5];
      if (l && Math.abs(y - l.y) < l.size * .6 && x > l.end - size * 2 && x < l.end + size * 6) {
        if (size < l.size * .8 && y < l.y - 1 && /^[\d,*†‡]+$/.test(t.str.trim())) { l.end = x + t.width; continue; }   // a footnote number
        if (x - l.end > size * .18 && !/\s$/.test(l.text) && !/^\s/.test(t.str)) l.text += ' ';
        l.text += t.str; l.end = x + t.width; if (t.str.trim()) l.size = Math.max(l.size, size);
      } else if (t.str.trim()) { l = { text: t.str, x, y, end: x + t.width, size }; lines.push(l); }
      if (t.hasEOL) l = null;
    }
    pages.push({ width: x1 - x0, height: y1 - y0, lines: lines.map(k => ({ ...k, text: tidy(k.text) })).filter(k => k.text) });
    page.cleanup();
    progress(n / doc.numPages);
  }
  const outline = [];
  const top = await doc.getOutline().catch(() => null) || [];
  // One level of chapters; a book split into a few parts keeps its chapters one level down.
  for (const o of top.length < 4 && top.some(t => t.items?.length > 2) ? top.flatMap(t => [t, ...t.items]) : top) {
    try {
      const dest = typeof o.dest === 'string' ? await doc.getDestination(o.dest) : o.dest;
      if (dest) outline.push({ title: tidy(o.title), page: typeof dest[0] === 'object' ? await doc.getPageIndex(dest[0]) : dest[0] });
    } catch { /* an entry that points nowhere */ }
  }
  const { info = {} } = await doc.getMetadata().catch(() => ({}));
  await doc.loadingTask.destroy();
  const good = s => (s && !/^(untitled|microsoft word|.*\.(docx?|indd|tex|dvi|pdf))/i.test(s) ? s : '');
  return { blocks: fromPages(pages, outline), title: good(info.Title), author: good(info.Author) };
}
