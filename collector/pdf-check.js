// End-to-end check of the extension's PDF viewer (Phase 7) in the system Firefox.
// Usage: node pdf-check.js [--ext dir] [--out dir]
// Serves out/pdfs (make-test-pdfs.mjs) on 127.0.0.1, opens pdf/viewer.html?file=..., checks that
// every test PDF renders, page navigation (button + keyboard) and zoom work, and saves screenshots
// to out/pdf-viewer/<name>-p<page>.png.
import http from 'node:http';
import { access, mkdir, readFile, writeFile, cp, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_ID = 'dark-passenger@local';
const EXT_UUID = '5d1c3e2a-7b9f-4c61-9d0e-2f8a6b4c1e37'; // fixed internal UUID for the test profile
const PDF_DIR = path.join(__dirname, 'out', 'pdfs');

function parseArgs(argv) {
  const o = { ext: path.join(__dirname, '..', 'extension'), out: path.join(__dirname, 'out', 'pdf-viewer') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ext') o.ext = path.resolve(argv[++i]);
    else if (argv[i] === '--out') o.out = path.resolve(argv[++i]);
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  return o;
}

// WebDriver BiDi may not navigate to moz-extension:// itself. The test copy of the extension
// lets 127.0.0.1 pages open the viewer (web_accessible_resources); the real manifest does not.
async function testCopy(extDir) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dp-pdf-'));
  await cp(extDir, dir, { recursive: true, filter: (src) => !src.includes('node_modules') });
  const mf = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  mf.web_accessible_resources = [{ resources: ['pdf/*'], matches: ['http://127.0.0.1/*'] }];
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(mf, null, 2));
  return dir;
}

async function open(page, base, url) {
  if (!page.url().startsWith('moz-extension:')) await page.goto(base + 'start', { waitUntil: 'load' });
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'load' }).catch(() => {}),
    page.evaluate((u) => { location.href = u; }, url),
  ]);
}

function serve(dir) {
  const server = http.createServer(async (req, res) => {
    const name = path.basename(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (name === 'start') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!DOCTYPE html><title>start</title>');
      return;
    }
    try {
      const body = await readFile(path.join(dir, name));
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Access-Control-Allow-Origin': '*' });
      res.end(body);
    } catch (e) {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function waitRendered(page, want, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const s = await page.evaluate(() => ({ ...document.documentElement.dataset })).catch(() => ({}));
    if (s.error) return s;
    if (s.rendered && (!want || s.rendered === want)) return s;
    await new Promise((r) => setTimeout(r, 100));
  }
  return page.evaluate(() => ({ ...document.documentElement.dataset })).catch(() => ({}));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  try {
    await access(path.join(opts.ext, 'pdf', 'vendor', 'pdf.min.mjs'));
  } catch (e) {
    throw new Error('PDF.js not vendored: run `node scripts/vendor-pdfjs.mjs` in extension/ (after npm install)');
  }
  try {
    await access(path.join(PDF_DIR, 'text.pdf'));
  } catch (e) {
    throw new Error('test PDFs missing: run `node make-test-pdfs.mjs` in collector/');
  }
  await mkdir(opts.out, { recursive: true });
  const server = await serve(PDF_DIR);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless: true,
    // Scripting and screenshots of moz-extension:// pages need this in the (throwaway) test browser.
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    extraPrefsFirefox: { 'extensions.webextensions.uuids': JSON.stringify({ [EXT_ID]: EXT_UUID }) },
  });
  let failed = false;
  let extDir = null;
  const check = (ok, what) => {
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${what}`);
    if (!ok) failed = true;
  };
  try {
    extDir = await testCopy(opts.ext);
    await browser.installExtension(extDir);
    const page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 900 });
    const viewer = (file) => `moz-extension://${EXT_UUID}/pdf/viewer.html?file=${encodeURIComponent(base + file)}`;
    for (const [name, pages] of [['text.pdf', 6], ['chart.pdf', 1], ['image.pdf', 1]]) {
      console.log(name);
      await open(page, base, viewer(name));
      let s = await waitRendered(page, '1@1');
      check(!s.error && s.rendered === '1@1' && Number(s.pages) === pages, `renders page 1 of ${pages} (${s.error || s.rendered}, pages ${s.pages})`);
      await page.screenshot({ path: path.join(opts.out, `${name.replace('.pdf', '')}-p1.png`) });
      if (pages > 1) {
        await page.click('#next');
        s = await waitRendered(page, '2@1');
        check(s.rendered === '2@1', `next button -> page 2 (${s.rendered})`);
        await page.keyboard.press('ArrowRight');
        s = await waitRendered(page, '3@1');
        check(s.rendered === '3@1', `ArrowRight -> page 3 (${s.rendered})`);
        await page.evaluate(() => {
          const i = document.getElementById('pageNum');
          i.value = '6';
          i.dispatchEvent(new Event('change'));
        });
        s = await waitRendered(page, '6@1');
        check(s.rendered === '6@1', `page box -> page 6 (${s.rendered})`);
        await page.screenshot({ path: path.join(opts.out, `${name.replace('.pdf', '')}-p6.png`) });
      }
      const w1 = await page.evaluate(() => document.getElementById('page').getBoundingClientRect().width);
      await page.click('#zoomIn');
      s = await waitRendered(page, `${s.page}@1.25`);
      const w2 = await page.evaluate(() => document.getElementById('page').getBoundingClientRect().width);
      check(s.rendered && s.rendered.endsWith('@1.25') && Math.abs(w2 / w1 - 1.25) < 0.02, `zoom in -> 125% (width ${Math.round(w1)} -> ${Math.round(w2)})`);
    }
    await open(page, base, viewer('missing.pdf'));
    const s = await waitRendered(page, null, 8000);
    check(!!s.error, `missing file shows an error (${s.error})`);
  } finally {
    await browser.close().catch(() => {});
    server.close();
    if (extDir) await rm(extDir, { recursive: true, force: true }).catch(() => {});
  }
  console.log(failed ? 'FAIL' : 'PASS');
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
