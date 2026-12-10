// Copy the PDF.js build the viewer needs from node_modules into pdf/vendor/ (no CDN, task 7.1).
// Usage (in extension/): node scripts/vendor-pdfjs.mjs
import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(ext, 'node_modules', 'pdfjs-dist');
const dst = path.join(ext, 'pdf', 'vendor');

const pkg = JSON.parse(await readFile(path.join(src, 'package.json'), 'utf8'));
await rm(dst, { recursive: true, force: true });
await mkdir(dst, { recursive: true });
for (const f of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'LICENSE']) {
  await cp(path.join(src, f), path.join(dst, path.basename(f)));
}
await cp(path.join(src, 'standard_fonts'), path.join(dst, 'standard_fonts'), { recursive: true });
await writeFile(path.join(dst, 'VERSION'), `pdfjs-dist ${pkg.version} (${pkg.license}), copied by scripts/vendor-pdfjs.mjs\n`);
console.log(`pdfjs-dist ${pkg.version} -> ${path.relative(ext, dst)}`);
