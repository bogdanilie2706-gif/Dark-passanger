// Do the page's own movements (slides, popups) still play with the extension on?
// node motion-check.mjs <url> --find "<text>" [--click "<button selector inside the section>"] [--hover "<selector>"] [--up 2] [--seconds 10] [--ext dir]
// Scrolls to the text, then watches the section (the text's ancestor, --up levels above it) frame by
// frame, with the extension off and on: how many movement transitions started, how many ran to their
// end, how many were cut short (the thing then jumps to its final place), in how many frames a box in
// the section had a new place or size (movement made by scripts counts too), and the longest frame.
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { hideConsent } from './consent.js';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const find = opt('find', '');
const click = opt('click', '');
const hover = opt('hover', '');
const up = Number(opt('up', 2));
const seconds = Number(opt('seconds', 10));
const ext = path.resolve(opt('ext', '../extension'));
const url = args[0];
if (!url) throw new Error('Usage: node motion-check.mjs <url> --find "<text>" [--click sel] [--up n] [--seconds n] [--ext dir]');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WATCH = (find, up, click, seconds) => new Promise((resolve) => {
  let box = document.body;
  if (find) {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.textContent.toLowerCase().includes(find.toLowerCase()) && n.parentElement.getClientRects().length) { box = n.parentElement; break; }
    }
    if (box === document.body) { resolve({ error: 'text not found' }); return; }
    for (let i = 0; i < up && box.parentElement !== document.body; i++) box = box.parentElement;
  }
  box.scrollIntoView({ block: 'center' });
  const MOVES = /^(transform|translate|rotate|scale|opacity|left|top|right|bottom|width|height|max-height|margin.*|flex.*|max-width)$/;
  const out = { box: box.localName + '.' + String(box.className).slice(0, 40), started: 0, ended: 0, cut: 0, props: {}, cutAt: [], frames: 0, moving: 0, biggestJump: 0, longest: 0 };
  const on = (type, f) => document.addEventListener(type, (e) => { if (box.contains(e.target) && MOVES.test(e.propertyName)) f(e); }, true);
  on('transitionstart', (e) => { out.started++; out.props[e.propertyName] = (out.props[e.propertyName] || 0) + 1; });
  on('transitionend', () => out.ended++);
  on('transitioncancel', (e) => { out.cut++; out.cutAt.push(`${e.target.localName}.${String(e.target.className).slice(0, 30)} ${e.propertyName} at ${e.elapsedTime.toFixed(2)} s`); });
  if (click) {
    const press = () => { const b = [...box.querySelectorAll(click)].find((x) => x.getClientRects().length && !x.disabled); if (b) { b.click(); out.clicks = (out.clicks || 0) + 1; } };
    for (let i = 0; i < Math.floor(seconds / 2); i++) setTimeout(press, 1000 + i * 2000);
  }
  const parts = [...box.querySelectorAll('*')].filter((e) => e.getClientRects().length && e.offsetWidth > 60).slice(0, 60);
  const places = () => parts.map((e) => { const q = e.getBoundingClientRect(); return [q.left, q.width, q.height]; });
  let was = places();
  const t0 = performance.now();
  let last = t0;
  const tick = (t) => {
    out.longest = Math.max(out.longest, Math.round(t - last));
    last = t;
    const now = places();
    const jump = Math.max(0, ...now.map((q, i) => Math.max(...q.map((v, j) => Math.abs(v - was[i][j])))));
    was = now;
    if (jump > 0.5) { out.moving++; out.biggestJump = Math.max(out.biggestJump, Math.round(jump)); }
    out.frames++;
    if (t - t0 < seconds * 1000) requestAnimationFrame(tick);
    else { out.cutAt = out.cutAt.slice(0, 6); out.fps = Math.round(out.frames / seconds); resolve(out); }
  };
  requestAnimationFrame(tick);
});

for (const on of [false, true]) {
  const browser = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 120000, extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light } });
  try {
    if (on) await browser.installExtension(ext);
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(url, { waitUntil: 'load', timeout: 60000 });
    if (on) await page.waitForFunction(() => document.documentElement.hasAttribute('data-dp-settled'), { timeout: 20000 }).catch(() => console.log('  not settled in 20 s'));
    await sleep(3000);
    await hideConsent(page);
    console.log(on ? 'extension on ' : 'extension off', JSON.stringify(await (async () => {
      const watched = page.evaluate(WATCH, find, up, click, seconds);
      if (hover) {
        await sleep(800);
        const spots = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.top >= 0 && r.top < innerHeight).map((r) => [r.left + r.width / 2, Math.min(innerHeight - 5, r.top + r.height / 2)]), hover);
        for (let i = 0; spots.length && i < Math.floor(seconds / 1.5) - 1; i++) {
          await page.mouse.move(...spots[i % spots.length], { steps: 3 });
          await sleep(1300);
        }
      }
      return watched;
    })()));
  } finally {
    await browser.close();
  }
}
