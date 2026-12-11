// End-to-end check of Dark PDFs (7.3) in the system Firefox with the extension installed:
// a link to a PDF opens in our viewer; the popup switch off leaves it to Firefox's viewer; the
// viewer's "Firefox viewer" button opens that one PDF in Firefox's viewer.
// Usage: node pdf-route-check.js   (serves out/pdfs from make-test-pdfs.mjs on 127.0.0.1)
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';
import { serveDir } from './ext-check.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.join(__dirname, '..', 'extension');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// page.url() stays on the old URL after a redirect into the extension: ask the page.
const href = (page) => page.evaluate(() => location.href).catch(() => page.url());

async function main() {
  const { default: puppeteer } = await import('puppeteer-core');
  // Extension pages (viewer, popup) need system access over WebDriver BiDi (as in pdf-check.js).
  const browser = await puppeteer.launch({
    browser: 'firefox', executablePath: findFirefox(), headless: true,
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
  });
  const server = await serveDir(path.join(__dirname, 'out', 'pdfs'));
  const base = `http://127.0.0.1:${server.address().port}`;
  const results = [];
  const check = (name, ok, detail) => {
    results.push(ok);
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  };
  try {
    await browser.installExtension(EXT_DIR);
    await writeFile(path.join(__dirname, 'out', 'pdfs', 'links.html'),
      '<!doctype html><title>links</title><a id="l" href="/text.pdf">paper</a>');
    const page = await browser.newPage();

    // 1. Link click -> our viewer.
    await page.goto(`${base}/links.html`, { waitUntil: 'load' });
    await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.click('#l')]);
    await sleep(1500);
    const u1 = await href(page);
    check('PDF link opens the dark viewer', u1.startsWith('moz-extension://') && u1.includes('viewer.html?file='), u1);
    const viewerOrigin = u1.split('/pdf/')[0]; // Node's URL gives origin 'null' for moz-extension:
    const pages = await page.evaluate(() => document.getElementById('pageCount').textContent).catch(() => '?');
    check('viewer rendered the PDF', /^\d+$/.test(pages), `pages=${pages}`);

    // 2. "Firefox viewer" button -> the original URL, not redirected again.
    await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.click('#original')]);
    await sleep(1500);
    check('"Firefox viewer" opens the PDF itself', (await href(page)) === `${base}/text.pdf`, await href(page));

    // 3. Popup switch off -> Firefox's viewer.
    const popup = await browser.newPage();
    await popup.goto(`${viewerOrigin}/popup/popup.html`, { waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
    await sleep(300);
    const was = await popup.evaluate(() => document.getElementById('darkPdfs').checked);
    check('switch defaults to on', was === true);
    await popup.click('#darkPdfs');
    await sleep(300);
    await page.goto(`${base}/links.html`, { waitUntil: 'load' });
    await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.click('#l')]);
    await sleep(1500);
    check('switch off leaves PDFs to Firefox', (await href(page)) === `${base}/text.pdf`, await href(page));

    // 4. Back on.
    await popup.click('#darkPdfs');
    await sleep(300);
    await page.goto(`${base}/text.pdf`, { waitUntil: 'load' }).catch(() => {});
    await sleep(1000);
    const u4 = await href(page);
    check('switch on again redirects', u4.startsWith(viewerOrigin), u4);
  } finally {
    await browser.close();
    server.close();
  }
  const ok = results.every(Boolean);
  console.log(ok ? 'pdf-route-check: PASS' : 'pdf-route-check: FAIL');
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`pdf-route-check failed: ${e.message}`);
  process.exitCode = 1;
});
