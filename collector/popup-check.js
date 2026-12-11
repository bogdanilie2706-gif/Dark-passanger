// Popup without the `tabs` permission (6.10a), in the system Firefox with the extension installed:
// tab.url of web pages is still readable (host permission <all_urls>), tabs.reload works, and the
// popup on a page without a web address says "Not available on this page" without an error.
// Usage: node popup-check.js   (serves out/pdfs from make-test-pdfs.mjs on 127.0.0.1)
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';
import { serveDir } from './ext-check.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.join(__dirname, '..', 'extension');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const href = (page) => page.evaluate(() => location.href).catch(() => page.url());

async function main() {
  const { default: puppeteer } = await import('puppeteer-core');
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
    await writeFile(path.join(__dirname, 'out', 'pdfs', 'site.html'),
      '<!doctype html><title>site</title><p>light page</p><script>window.loads = (window.name = String(Number(window.name || 0) + 1));</script>');
    // The extension's origin, from the PDF viewer redirect.
    const probe = await browser.newPage();
    await probe.goto(`${base}/text.pdf`, { waitUntil: 'load' }).catch(() => {});
    await sleep(1500);
    const origin = (await href(probe)).split('/pdf/')[0];
    check('extension origin found', origin.startsWith('moz-extension://'), origin);

    const site = await browser.newPage();
    await site.goto(`${base}/site.html`, { waitUntil: 'load' });
    const popup = await browser.newPage();
    const errors = [];
    popup.on('pageerror', (e) => errors.push(String(e.message || e)));
    await popup.goto(`${origin}/popup/popup.html`, { waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
    await sleep(500);
    const hostText = await popup.evaluate(() => document.getElementById('host').textContent);
    check('popup on its own page: not available, no error', /not available/i.test(hostText) && errors.length === 0,
      `${hostText}; errors=${errors.join(' | ')}`);
    const urls = await popup.evaluate(async () => (await browser.tabs.query({})).map((t) => t.url || ''));
    check('web page tab url readable without the tabs permission', urls.includes(`${base}/site.html`), urls.join(', '));
    const before = await site.evaluate(() => window.name);
    await popup.evaluate(async (u) => {
      const t = (await browser.tabs.query({})).find((x) => x.url === u);
      await browser.tabs.reload(t.id);
    }, `${base}/site.html`);
    await sleep(1500);
    const after = await site.evaluate(() => window.name).catch(() => '?');
    check('tabs.reload works', Number(after) === Number(before) + 1, `${before} -> ${after}`);
  } finally {
    await browser.close();
    server.close();
  }
  const ok = results.every(Boolean);
  console.log(ok ? 'popup-check: PASS' : 'popup-check: FAIL');
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`popup-check failed: ${e.message}`);
  process.exitCode = 1;
});
