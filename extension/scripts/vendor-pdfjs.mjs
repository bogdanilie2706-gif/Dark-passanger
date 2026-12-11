// Copy the PDF.js build the viewer needs from node_modules into pdf/vendor/ (no CDN, task 7.1).
// Usage (in extension/): node scripts/vendor-pdfjs.mjs
import { cp, mkdir, rm, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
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
// SHA-256 of every vendored file, keyed by its path inside the npm package (sha256sum format), so a
// reviewer can check them against `npm pack pdfjs-dist@<version>` (release/README.md, task 6.9).
const files = ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'LICENSE'];
for (const f of (await readdir(path.join(src, 'standard_fonts'))).sort()) files.push(`standard_fonts/${f}`);
const sums = [];
for (const f of files) {
  const local = f.startsWith('build/') ? path.basename(f) : f;
  const hash = createHash('sha256').update(await readFile(path.join(dst, local))).digest('hex');
  sums.push(`${hash}  ${f}`);
}
await writeFile(path.join(dst, 'VERSION'), `pdfjs-dist ${pkg.version} (${pkg.license}), copied unmodified by scripts/vendor-pdfjs.mjs\n${sums.join('\n')}\n`);
console.log(`pdfjs-dist ${pkg.version} -> ${path.relative(ext, dst)}`);
