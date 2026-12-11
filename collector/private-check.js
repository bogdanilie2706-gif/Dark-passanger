// Private browsing (6.11a), in the system Firefox with the extension installed and every window
// private (browser.privatebrowsing.autostart): a new site is themed, but storage.local is unchanged
// after the visit; its entry lives in the background's storage.session only.
// Usage: node private-check.js   (serves out/pdfs from make-test-pdfs.mjs on 127.0.0.1)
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
    extraPrefsFirefox: {
      'browser.privatebrowsing.autostart': true,
    },
  });
  const server = await serveDir(path.join(__dirname, 'out', 'pdfs'));
  const base = `http://127.0.0.1:${server.address().port}`;
  const results = [];
  const check = (name, ok, detail) => {
    results.push(ok);
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  };
  try {
    // Allowed in private windows, as a user would allow it (Firefox's BiDi extension).
    await browser.connection.send('webExtension.install', {
      extensionData: { type: 'path', path: EXT_DIR }, 'moz:allowPrivateBrowsing': true,
    });
    await writeFile(path.join(__dirname, 'out', 'pdfs', 'private.html'),
      '<!doctype html><title>private</title><body style="background:#fff;color:#222"><p>A light page.</p></body>');
    const probe = await browser.newPage();
    await probe.goto(`${base}/text.pdf`, { waitUntil: 'load' }).catch(() => {});
    await sleep(1500);
    const origin = (await href(probe)).split('/pdf/')[0];
    check('extension runs in the private window', origin.startsWith('moz-extension://'), origin);
    const ext = await browser.newPage();
    await ext.goto(`${origin}/popup/popup.html`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(300);
    const localBefore = await ext.evaluate(async () => JSON.stringify(await browser.storage.local.get(null)));

    const page = await browser.newPage();
    await page.goto(`${base}/private.html`, { waitUntil: 'load' });
    await sleep(4000);
    const state = await page.evaluate(() => ({
      applied: document.documentElement.getAttribute('data-dp-applied'),
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    check('page themed', !!state.applied && state.bg !== 'rgb(255, 255, 255)', JSON.stringify(state));
    const localAfter = await ext.evaluate(async () => JSON.stringify(await browser.storage.local.get(null)));
    check('storage.local unchanged after visiting a new site', localAfter === localBefore,
      localAfter === localBefore ? '' : `${localBefore.slice(0, 200)} -> ${localAfter.slice(0, 200)}`);
    const priv = await ext.evaluate(async () => (await browser.runtime.sendMessage({ type: 'dp-private-get' })) || {});
    check('entry kept in memory only', !!priv['127.0.0.1'], Object.keys(priv).join(','));
    await page.goto(`${base}/private.html`, { waitUntil: 'load' });
    await sleep(2500);
    const again = await page.evaluate(() => document.documentElement.getAttribute('data-dp-applied'));
    check('second private visit uses the in-memory entry', again === 'model', again);
    // Popup switch off in the private window: same calls as popup.js (private area + tab message).
    const pageUrl = `${base}/private.html`;
    await ext.evaluate(async (u) => {
      const t = (await browser.tabs.query({})).find((x) => x.url === u);
      const area = DPStorage.privateArea(browser.storage.local, DPStorage.messageStore(browser.runtime));
      const before = await DPStorage.getSite(area, '127.0.0.1', Date.now());
      const next = { ...before, enabled: false };
      await DPStorage.setSite(area, '127.0.0.1', next);
      await browser.tabs.sendMessage(t.id, { type: 'dp-private-changed', host: '127.0.0.1', oldValue: before, newValue: next });
    }, pageUrl);
    await sleep(800);
    const off = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check('private switch off un-themes the page', off === 'rgb(255, 255, 255)', off);
    const localEnd = await ext.evaluate(async () => JSON.stringify(await browser.storage.local.get(null)));
    check('storage.local still unchanged after the private switch', localEnd === localBefore);
  } finally {
    await browser.close();
    server.close();
  }
  const ok = results.every(Boolean);
  console.log(ok ? 'private-check: PASS' : 'private-check: FAIL');
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`private-check failed: ${e.message}`);
  process.exitCode = 1;
});
