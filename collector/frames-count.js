// Frame cost (6.11b): how many frames of a page the extension themes, by size and origin, and the
// page's load time. Usage: node frames-count.js <url>... [--ext dir] [--wait 8000]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = process.argv.slice(2);
  let ext = path.join(__dirname, '..', 'extension');
  let wait = 8000;
  const urls = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--ext') ext = path.resolve(args[++i]);
    else if (args[i] === '--wait') wait = Number(args[++i]);
    else urls.push(args[i]);
  }
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true });
  try {
    await browser.installExtension(ext);
    for (const url of urls) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 900 });
      const t0 = Date.now();
      await page.goto(url, { waitUntil: 'load', timeout: 45000 }).catch((e) => console.log(`  nav: ${e.message.split('\n')[0]}`));
      const loadMs = Date.now() - t0;
      await sleep(wait);
      const rows = [];
      for (const f of page.frames()) {
        if (f === page.mainFrame()) continue;
        const r = await f.evaluate(() => ({
          w: innerWidth, h: innerHeight,
          host: location.hostname || location.protocol,
          applied: document.documentElement ? document.documentElement.getAttribute('data-dp-applied') : null,
          style: !!document.getElementById('dark-passenger-style'),
          blanket: !!document.getElementById('dark-passenger-style') && !document.documentElement.hasAttribute('data-dp-settled'),
        })).catch(() => null);
        if (r) rows.push(r);
      }
      const touched = rows.filter((r) => r.style || r.applied);
      const tiny = rows.filter((r) => r.w < 80 || r.h < 80);
      const large = rows.filter((r) => r.w >= 350 && r.h >= 250);
      console.log(`${url}\n  load ${loadMs} ms · frames ${rows.length} (tiny ${tiny.length}, large ${large.length}) · touched by us ${touched.length} · themed ${rows.filter((r) => r.applied).length} · blanket left ${rows.filter((r) => r.blanket).length}`);
      for (const r of touched) console.log(`    ${r.w}x${r.h} ${r.host} applied=${r.applied}`);
      await page.close();
      await sleep(1500);
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => { console.error(`frames-count failed: ${e.message}`); process.exitCode = 1; });
