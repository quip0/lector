// Joins a book's passages into one .m4b audiobook with chapters and cover,
// without encoding again.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(p => fs.existsSync(p)) || 'ffmpeg';
const esc = s => String(s).replace(/[=;#\\\n]/g, c => (c === '\n' ? ' ' : `\\${c}`));
const safe = s => s.replace(/[/\\:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^\.+/, '').trim().slice(0, 120) || 'Untitled';

function image(file) {
  const b = fs.readFileSync(file).subarray(0, 4);
  return b[0] === 0xff && b[1] === 0xd8 ? 'mjpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'png' : null;
}

module.exports = async function exportBook(library, id, folder) {
  const { book, state, made } = library.get(id), mine = made[state.voice] || {};
  const wanted = library.wanted(id), order = book.passages.map((_, i) => i).filter(i => wanted[i]);
  if (!order.length || order.some(i => !mine[i])) throw new Error('This book isn’t finished yet.');

  fs.mkdirSync(folder, { recursive: true });
  const work = path.join(library.folder(id), 'export');
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work);
  try {
    const joined = path.join(work, 'all.aac'), out = await fs.promises.open(joined, 'w');
    try { for (const i of order) await out.write(await fs.promises.readFile(library.audio(id, state.voice, i))); } finally { await out.close(); }

    const starts = [0];
    book.passages.forEach((_, i) => starts.push(starts[i] + (wanted[i] ? mine[i].d : 0)));
    const meta = [';FFMETADATA1', `title=${esc(book.title)}`, `album=${esc(book.title)}`, `artist=${esc(book.author || 'Unknown')}`, 'genre=Audiobook'];
    book.chapters.forEach((c, k) => {
      if (state.skip.includes(k)) return;
      const end = starts[book.chapters[k + 1]?.at ?? book.passages.length];
      meta.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${Math.round(starts[c.at] * 1000)}`, `END=${Math.round(end * 1000)}`, `title=${esc(c.title)}`);
    });
    fs.writeFileSync(path.join(work, 'meta.txt'), meta.join('\n') + '\n');

    const cover = path.join(library.folder(id), 'cover'), art = fs.existsSync(cover) && image(cover);
    const made4b = path.join(work, 'book.m4b');
    await new Promise((ok, no) => {
      const p = spawn(FFMPEG, ['-v', 'error', '-y', '-f', 'aac', '-i', joined, '-f', 'ffmetadata', '-i', path.join(work, 'meta.txt'),
        ...(art ? ['-f', art === 'png' ? 'png_pipe' : 'jpeg_pipe', '-i', cover, '-map', '0:a', '-map', '2:v', '-disposition:v:0', 'attached_pic'] : ['-map', '0:a']),
        '-map_metadata', '1', '-map_chapters', '1', '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', '-f', 'mp4', '-brand', 'M4B ', made4b]);
      let err = '';
      p.stderr.on('data', d => { err += d; });
      p.on('error', no);
      p.on('exit', code => (code ? no(new Error(`ffmpeg: ${err.trim().slice(-300)}`)) : ok()));
    });
    const file = path.join(folder, `${safe(book.author ? `${book.title} - ${book.author}` : book.title)}.m4b`);
    fs.copyFileSync(made4b, file + '.part');
    fs.renameSync(file + '.part', file);
    return file;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
};
