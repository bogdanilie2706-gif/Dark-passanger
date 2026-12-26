// When are the pictures on a page loaded, with the extension off and on?
// node image-times.mjs <url>... [--runs 3] [--ext dir] [--vs dir]   (--vs: a second copy of the extension, measured as "vs")
// Opens the page and scrolls six screens down like a reader. For pictures bigger than 80 px, medians in ms:
// request-after-view (request start minus coming into view; negative = asked for earlier), network time, shown-late (file here
// and in view, but the page was too busy to show it), EMPTY (in view until decoded and drawn), and the frames over 100 ms.
// Off and on alternate, each in a fresh browser. Alone and on AC power.
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { hideConsent } from './consent.js';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const runs = Number(opt('runs', 3));
const ext = path.resolve(opt('ext', '../extension'));
const vs = opt('vs', null);
const MODES = vs ? ['off', 'on', 'vs'] : ['off', 'on'];
const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];

// Before the page: per frame, when each picture first is in view, loaded and drawn; also the frames that took long.
const WATCH = () => {
  const seen = new Map();
  const w = window.__pics = { seen, slow: [], last: 0 };
  const tick = () => {
    requestAnimationFrame(() => setTimeout(tick, 0)); // after the paint of this frame
    const now = performance.now();
    if (w.last && now - w.last > 100) w.slow.push([now, now - w.last]);
    w.last = now;
    for (const m of document.images) {
      const e = seen.get(m) || {};
      if (e.drawn) continue;
      const r = m.getBoundingClientRect();
      if (r.width < 80 || r.height < 80 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      e.view = e.view || now;
      if (m.complete && m.naturalWidth && m.decode && !e.wait) { e.loaded = now; e.wait = true; m.decode().then(() => { e.drawn = performance.now(); }, () => { e.drawn = performance.now(); }); }
      seen.set(m, e);
    }
  };
  tick();
};
const READ = async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(1500);
  const first = performance.now();
  for (let i = 0; i < 24; i++) { scrollBy(0, innerHeight / 4); await sleep(250); }
  await sleep(2500);
  const t = new Map(performance.getEntriesByType('resource').map((e) => [e.name, e]));
  const rows = [...window.__pics.seen].map(([m, e]) => {
    const n = t.get(m.currentSrc);
    return { early: e.view < first, req: n && n.startTime - e.view, net: n && n.responseEnd - n.startTime, wait: n && e.loaded ? Math.max(0, e.loaded - Math.max(e.view, n.responseEnd)) : null, empty: e.drawn ? e.drawn - e.view : null, drawn: e.drawn };
  });
  return { rows, slow: window.__pics.slow.map(([at, ms]) => ({ early: at < first, ms })), load: performance.timing.loadEventEnd - performance.timing.navigationStart };
};

for (const url of args) {
  const got = Object.fromEntries(MODES.map((m) => [m, []]));
  for (let n = 0; n < runs; n++) {
    for (const mode of MODES.map((_, i) => MODES[(i + n) % MODES.length])) { // another one first in each round
      const browser = await puppeteer.launch({ timeout: 120000, browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 90000, extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light } });
      try {
        if (mode !== 'off') await browser.installExtension(mode === 'vs' ? path.resolve(vs) : ext);
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 800 });
        await page.evaluateOnNewDocument(WATCH);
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
  const p90 = (l) => l.slice().sort((x, y) => x - y)[Math.floor(l.length * 0.9)] || 0;
  const n = (v) => String(Math.round(v || 0)).padStart(6);
  console.log('                 pics  request-after-view  network  shown-late  EMPTY median   p90 | frames>100ms: count  sum  worst');
  for (const mode of MODES) for (const early of [true, false]) {
    const g = got[mode];
    if (!g.length) continue;
    const rows = g.flatMap((r) => r.rows).filter((r) => r.early === early);
    const col = (k) => rows.map((r) => r[k]).filter((v) => v !== null && v !== undefined);
    const slow = g.flatMap((r) => r.slow).filter((x) => x.early === early).map((x) => x.ms);
    console.log(`  ${mode.padEnd(3)} ${early ? 'opening ' : 'scroll  '} ${n(rows.length / g.length)} ${n(median(col('req')))} ${n(median(col('net')))} ${n(median(col('wait')))} ${n(median(col('empty')))} ${n(p90(col('empty')))} (last drawn ${n(median(g.map((r) => Math.max(0, ...r.rows.filter((x) => x.early === early && x.drawn).map((x) => x.drawn)))))})${` | ${n(slow.length / g.length)} ${n(slow.reduce((a, v) => a + v, 0) / g.length)} ${n(Math.max(0, ...slow))}  load ${n(median(g.map((r) => r.load)))}`}`);
  }
}
