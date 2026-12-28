// Copies the browser libraries into app/vendor, so app/ is a complete web page
// that runs with nothing around it.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..'), out = path.join(root, 'app', 'vendor');
fs.mkdirSync(out, { recursive: true });
for (const [from, to] of [
  ['fflate/esm/browser.js', 'fflate.mjs'], ['pdfjs-dist/build/pdf.min.mjs', 'pdf.min.mjs'], ['pdfjs-dist/build/pdf.worker.min.mjs', 'pdf.worker.min.mjs'],
  ['pdfjs-dist/cmaps', 'cmaps'], ['pdfjs-dist/standard_fonts', 'standard_fonts'],
]) fs.cpSync(path.join(root, 'node_modules', from), path.join(out, to), { recursive: true });
