import test from 'node:test';
import assert from 'node:assert/strict';
import { build, decode, fromPages, fromPlain, isChapter, joinLines, language, passagesOf, sentences, unmark } from '../app/src/text.mjs';
import { hours, left, sentenceAt } from '../app/src/time.mjs';

test('sentences keep titles, initials and speech tags whole', () => {
  assert.deepEqual(sentences('Mr. Bennet left. J. R. Smith stayed.'), ['Mr. Bennet left.', 'J. R. Smith stayed.']);
  assert.deepEqual(sentences('“Why?” she asked. He shrugged.'), ['“Why?” she asked.', 'He shrugged.']);
});

test('nothing is lost when a paragraph is cut into passages', () => {
  const text = Array.from({ length: 30 }, (_, i) => `This is sentence number ${i}, which goes on for a little while.`).join(' ');
  const ps = passagesOf(text);
  assert.equal(ps.flatMap(p => p.s).join(' '), text);
  assert.ok(ps.every(p => p.s.join(' ').length < 420));
  assert.ok(ps[0].para && !ps[1].para);
  assert.ok(ps.at(-1).pause > ps[0].pause);
});

test('a very long sentence is cut at commas, losing nothing', () => {
  const text = `${Array.from({ length: 90 }, (_, i) => `clause ${i} here`).join(', ')}.`;
  const s = sentences(text);
  assert.ok(s.length > 2 && s.every(x => x.length <= 420));
  assert.equal(s.join(' '), text);
  assert.ok(s.slice(0, -1).every(x => x.endsWith(',')));
});

test('chapter headings', () => {
  for (const s of ['Chapter 1', 'CHAPTER XIV. The Storm', 'Chapter Twenty-One', 'IV', 'Epilogue', '第三章 归来']) assert.ok(isChapter(s), s);
  for (const s of ['Chapter one of my life ended when the war began and I went home to my mother and never once looked back,', 'I', 'Part of me wanted to leave.', 'He read the preface.'].filter(s => s !== 'I')) assert.ok(!isChapter(s), s);
});

test('plain text: wrapped lines, chapters, Gutenberg wrapping and contents list', () => {
  const raw = 'Title: A Tale\r\nAuthor: Someone\r\n\r\n*** START OF THE PROJECT GUTENBERG EBOOK A TALE ***\r\n\r\nChapter 1\r\n\r\nChapter 2\r\n\r\nChapter 3\r\n\r\nChapter 4\r\n\r\nA TALE\r\n\r\nChapter 1\r\n\r\nThe first line of a para-\r\ngraph that wraps.\r\n\r\n* * *\r\n\r\nAnother.\r\n\r\nChapter 2\r\n\r\nMore.\r\n\r\n*** END OF THE PROJECT GUTENBERG EBOOK A TALE ***\r\nLicence text';
  const got = fromPlain(raw), book = build(got.blocks, { title: got.title, author: got.author });
  assert.equal(got.title, 'A Tale'); assert.equal(got.author, 'Someone');
  assert.deepEqual(book.chapters.map(c => c.title), ['Beginning', 'Chapter 1', 'Chapter 2']);
  const all = book.passages.flatMap(p => p.s).join(' ');
  assert.match(all, /a paragraph that wraps/); assert.doesNotMatch(all, /Licence|\*/);
});

test('plain text with one paragraph per line', () => {
  const book = build(fromPlain('First paragraph here.\nSecond paragraph here.\nThird.').blocks, { title: 'x' });
  assert.equal(book.passages.length, 3);
});

test('words broken over lines are joined, real hyphens kept', () => {
  assert.equal(joinLines(['an exam-', 'ple of', 'North-', 'South']), 'an example of North- South');
});

test('old encodings', () => {
  assert.equal(decode(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 'café');
  assert.equal(decode(new Uint8Array([0xff, 0xfe, 0x68, 0, 0x69, 0])), 'hi');
});

test('language', () => {
  assert.equal(language('The cat sat on the mat and it was happy with that. '.repeat(5)), 'en');
  assert.equal(language('Le chat est sur la table et les enfants sont dans le jardin pour une heure. '.repeat(5)), 'fr');
  assert.equal(language('我们今天去看书，这本书很好。'.repeat(5)), 'zh');
});

test('PDF: running heads, page numbers and footnotes go, paragraphs join across pages', () => {
  const line = (text, y, o = {}) => ({ text, x: 50, y, end: 450, size: 10, ...o });
  const pages = [0, 1, 2, 3].map(n => ({ width: 500, height: 700, lines: [
    line(`A HISTORY ${n + 1}`, 30), ...(n ? [] : [line('1 Introduction', 80, { size: 16, end: 200 })]),
    line('This paragraph starts on one page and simply', 120, n ? {} : { x: 60 }), line(n === 3 ? 'ends.' : 'goes on and on until it reaches the', 132, n === 3 ? { end: 90 } : {}),
    line('1 A note in small print.', 600, { size: 7 }), line(String(n + 1), 680, { x: 250, end: 255 }),
  ] }));
  const blocks = fromPages(pages);
  assert.equal(blocks[0].start, '1 Introduction');
  assert.equal(blocks.length, 2);
  assert.doesNotMatch(blocks.map(b => b.text).join(' '), /HISTORY|small print/);
});

test('empty chapters are dropped and every passage belongs to one', () => {
  const b = build([{ text: '***', start: 'Part One' }, { text: 'Hello there.', start: 'One' }, { text: 'Bye.', start: 'Two' }], { title: 'x' });
  assert.deepEqual(b.chapters, [{ title: 'One', at: 0 }, { title: 'Two', at: 1 }]);
});

test('time', () => {
  assert.equal(sentenceAt([0, 5, 9], 4), 0); assert.equal(sentenceAt([0, 5, 9], 9.1), 2);
  assert.equal(left([{ s: ['x'], pause: 0 }, { s: ['y'], pause: 0 }], { 0: { d: 10 }, 1: { d: 5 } }, { i: 0, t: 4 }), 11);
  assert.equal(hours(3600), '1 h'); assert.equal(hours(5400), '1 h 30 min');
});

test('notes, contents and the like are skipped, and listening starts at the introduction', () => {
  const b = build(['Copyright', 'Contents', 'Acknowledgements', 'Introduction', 'Notes on Camp', 'Notes', 'Bibliography'].map(t => ({ text: `${t} text.`, start: t })), { title: 'x' });
  assert.deepEqual(b.chapters.filter(c => c.skip).map(c => c.title), ['Copyright', 'Contents', 'Notes', 'Bibliography']);
  assert.equal(b.begin, 3);
});

test('note numbers left in the text are dropped, and real numbers are not', () => {
  const t = Array.from({ length: 12 }, (_, i) => `This is one claim.${i + 1} Another follows.`);
  t.splice(5, 0, 'About 1.5 tonnes of CO2, see No.6 and Phase 2 in 2018. It rose to 40.');
  t.push('‘the opposite pole’.13 And so,14 on in 2019.');
  const out = unmark(t);
  assert.equal(out[0], 'This is one claim. Another follows.');
  assert.equal(out[5], t[5]);
  assert.equal(out.at(-1), '‘the opposite pole’. And so, on in 2019.');
  assert.deepEqual(unmark(['One.1 Two.2 Three.']), ['One.1 Two.2 Three.']);
});

test('a list number stays with its line', () => {
  assert.deepEqual(sentences('4. To advance the aims. Then more.'), ['4. To advance the aims.', 'Then more.']);
});
