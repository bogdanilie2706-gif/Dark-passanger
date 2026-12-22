// Do pictures the site blends with its light page (mix-blend-mode: multiply/darken) turn dark while the page loads? (4.147)
// node blend-frames.mjs <url> [--ext dir] [--visits 2] [--scroll]
// Logs, per frame, blend mode, filter, loaded state and the painted box behind each such picture; prints the
// moments anything changed and for how long a loaded picture was multiplied with a dark box ("dark for N ms").
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const visits = Number(opt('visits', 2));
const ext = path.resolve(opt('ext', '../extension'));
const scroll = args.includes('--scroll');
const url = args.find((a) => /^http/.test(a));

const RECORD = () => {
  const log = new Map();
  window.__blend = log;
  const watch = new Set();
  const behind = (el) => {
    for (let e = el.parentElement; e; e = e.parentElement) {
      const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number);
      if (m.length < 4 || m[3] > 0.5) return Math.round((m[0] + m[1] + m[2]) / 3);
    }
    return 255;
  };
  // After the frame's own callbacks and paint, so what is read is what was on screen.
  const tick = () => {
    requestAnimationFrame(() => setTimeout(tick, 0));
    for (const img of document.images) {
      if (watch.has(img)) continue;
      if (/multiply|darken/.test(getComputedStyle(img).mixBlendMode)) { watch.add(img); log.set(img, []); }
    }
    for (const img of watch) {
      if (!img.isConnected) continue;
      const cs = getComputedStyle(img), r = img.getBoundingClientRect();
      const s = { blend: cs.mixBlendMode, filter: cs.filter === 'none' ? '' : 'filter', loaded: img.complete && img.naturalWidth > 0, src: (img.currentSrc || '').slice(0, 5) === 'blob:' ? 'ours' : (img.currentSrc || '').slice(0, 5) === 'data:' ? 'ours' : 'site', back: behind(img), w: Math.round(r.width), seen: r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0 };
      const key = JSON.stringify(s), a = log.get(img);
      if (!a.length || a[a.length - 1].key !== key) a.push({ key, t: Math.round(performance.now()), ...s });
    }
  };
  tick();
};
const READ = () => [...window.__blend].map(([img, a]) => ({ alt: (img.alt || img.src.split('/').pop()).slice(0, 40), a: a.map(({ key, ...s }) => s), end: Math.round(performance.now()) }));

const browser = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 90000, extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light } });
try {
  if (ext !== path.resolve('none')) await browser.installExtension(ext);
  for (let v = 1; v <= visits; v++) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.evaluateOnNewDocument(RECORD);
    await page.goto(url, { waitUntil: 'load', timeout: 60000 }).catch((e) => console.log(String(e.message)));
    if (scroll) for (let i = 1; i <= 6; i++) { await page.evaluate((y) => scrollTo(0, y * innerHeight * 0.8), i); await new Promise((r) => setTimeout(r, 800)); }
    await new Promise((r) => setTimeout(r, 5000));
    const got = await page.evaluate(READ);
    const dark = got.map((g) => g.a.reduce((n, s, i) => n + (s.loaded && s.seen && /multiply|darken/.test(s.blend) && s.back < 128 ? (g.a[i + 1] ? g.a[i + 1].t : g.end) - s.t : 0), 0));
    console.log(`visit ${v}: ${got.length} blended pictures, ${dark.filter((d) => d > 0).length} seen dark, longest ${Math.max(0, ...dark)} ms`);
    for (const [i, g] of got.slice(0, 30).entries()) console.log(`  ${g.alt.padEnd(40)} dark ${dark[i]} ms | ${g.a.map((s) => `${s.t}:${s.blend === 'normal' ? 'n' : s.blend[0]}${s.filter ? 'F' : ''}${s.loaded ? 'L' : '-'}${s.src[0]}${s.back}${s.seen ? '' : '(off)'}`).join(' ')}`);
    await page.close();
  }
} finally { await browser.close(); }
