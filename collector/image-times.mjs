// When are the pictures on a page loaded, with the extension off and on?
// node image-times.mjs <url>... [--runs 3] [--ext dir]
// Scrolls down three screens like a reader (one per second) and prints, for pictures bigger than 80 px
// there, the median over the runs of: how long a picture takes from its request to loaded, the time the
// last one was loaded, and how many never were. Off and on alternate, each in a fresh browser.
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { hideConsent } from './consent.js';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const runs = Number(opt('runs', 3));
const ext = path.resolve(opt('ext', '../extension'));
const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];

const READ = async () => {
  for (let i = 1; i <= 3; i++) { scrollTo(0, i * innerHeight); await new Promise((r) => setTimeout(r, 1000)); }
  const seen = [...document.images].filter((m) => { const r = m.getBoundingClientRect(); return r.width > 80 && r.height > 80 && r.top + scrollY < 4 * innerHeight; });
  const until = performance.now() + 15000;
  while (performance.now() < until && seen.some((m) => !m.complete)) await new Promise((r) => setTimeout(r, 100));
  const t = new Map(performance.getEntriesByType('resource').map((e) => [e.name, e]));
  const times = seen.map((m) => t.get(m.currentSrc)).filter(Boolean);
  return { pictures: seen.length, missing: seen.filter((m) => !m.complete || !m.naturalWidth).length,
    each: times.map((e) => e.responseEnd - e.startTime), last: Math.max(0, ...times.map((e) => e.responseEnd)), load: performance.timing.loadEventEnd - performance.timing.navigationStart };
};

for (const url of args) {
  const got = { off: [], on: [] };
  for (let n = 0; n < runs; n++) {
    for (const mode of n % 2 ? ['on', 'off'] : ['off', 'on']) {
      const browser = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 90000, extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light } });
      try {
        if (mode === 'on') await browser.installExtension(ext);
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 800 });
        await page.goto(url, { waitUntil: 'load', timeout: 60000 });
        await hideConsent(page);
        got[mode].push(await page.evaluate(READ));
      } catch (e) {
        console.log(`  ${mode} run ${n + 1} failed: ${String(e.message).slice(0, 100)}`);
      } finally {
        await browser.close();
      }
    }
  }
  console.log(url);
  for (const mode of ['off', 'on']) {
    const g = got[mode];
    if (!g.length) continue;
    const each = g.flatMap((r) => r.each);
    console.log(`  ${mode.padEnd(3)} ${median(g.map((r) => r.pictures))} pictures, one takes ${Math.round(median(each) || 0)} ms, last loaded at ${Math.round(median(g.map((r) => r.last)))} ms (runs: ${g.map((r) => Math.round(r.last)).join(', ')}), page load ${median(g.map((r) => r.load))} ms, never loaded ${median(g.map((r) => r.missing))}`);
  }
}
