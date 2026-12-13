// Downloads the freely licensed PDFs of the review set (decks, brochures, infographics, forms, papers)
// into out/pdfs-review/ (git-ignored). List + licenses: review-pdfs.json. Usage: node fetch-review-pdfs.mjs
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'out', 'pdfs-review');
const UA = { 'user-agent': 'pdf-test-collector/0.1' };
await mkdir(dir, { recursive: true });
for (const p of JSON.parse(await readFile(path.join(here, 'review-pdfs.json'), 'utf8')).pdfs) {
  const file = path.join(dir, `${p.id}.pdf`);
  if (existsSync(file)) continue;
  const url = p.url || `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(p.commons)}`;
  const res = await fetch(url, { headers: UA });
  const body = Buffer.from(await res.arrayBuffer());
  if (!res.ok || body.subarray(0, 5).toString() !== '%PDF-') { console.log(`${p.id}: FAILED (HTTP ${res.status})`); continue; }
  await writeFile(file, body);
  console.log(`${p.id}: ${Math.round(body.length / 1024)} KB`);
  await new Promise((r) => setTimeout(r, 1500));
}
