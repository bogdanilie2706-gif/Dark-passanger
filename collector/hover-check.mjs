// Looks at elements found by their text, at rest and while hovered, with and without the extension (4.106, 4.112, 4.113).
// Usage: node hover-check.mjs <url> --text "Read story,View itinerary" [--out dir] [--mode on|off|both] [--max 2]
//        [--scheme light|dark] [--no-hover] [--html]
// Prints color, background (first painted box around the text, ::before/::after included) and contrast for each element at
// rest and at 60/150/300/900 ms of hover; saves a crop per moment as <out>/<mode>-<n>-<moment>.png.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { hideConsent } from './consent.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const url = args[0], texts = opt('text', '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
if (!url || !texts.length) { console.error('Usage: node hover-check.mjs <url> --text "a,b" [--out dir] [--mode on|off|both]'); process.exit(1); }
const out = path.resolve(opt('out', path.join(here, 'out', 'hover'))), max = Number(opt('max', 2));
await mkdir(out, { recursive: true });
const { default: puppeteer } = await import('puppeteer-core');

const FIND = (texts, max) => {
  const hits = [];
  for (const t of texts) {
    let n = 0;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let x = w.nextNode(); x && n < max; x = w.nextNode()) {
      if (!x.textContent.trim().toLowerCase().includes(t)) continue;
      const el = x.parentElement;
      if (!el || el.closest('script,style,noscript')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || getComputedStyle(el).visibility === 'hidden') continue;
      el.setAttribute('data-hover-check', String(hits.length)); hits.push(t); n++;
    }
  }
  return hits;
};
const LOOK = (i) => {
  const el = document.querySelector(`[data-hover-check="${i}"]`);
  if (!el) return null;
  const parse = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const cs = getComputedStyle(el), chain = [];
  let bg = null;
  for (let e = el, k = 0; e && k < 12; e = e.parentElement, k++) {
    const s = getComputedStyle(e), layers = [];
    for (const p of ['::before', '::after']) {
      const q = getComputedStyle(e, p);
      if (q.content !== 'none' && q.content !== 'normal' && (parse(q.backgroundColor)?.[3] || q.backgroundImage !== 'none')) layers.push(`${p} ${q.backgroundColor} ${q.backgroundImage.slice(0, 60)} ${q.width}x${q.height} tf=${q.transform.slice(0, 50)} op=${q.opacity} z=${q.zIndex}`);
    }
    const b = parse(s.backgroundColor);
    if (k < 3 || s.mixBlendMode !== 'normal' || layers.length || (b && b[3] > 0) || s.backgroundImage !== 'none') chain.push(`${s.mixBlendMode !== 'normal' ? `BLEND ${s.mixBlendMode} ` : ''}${e.localName}.${String(e.className.baseVal ?? e.className).trim().split(/\s+/).slice(0, 3).join('.')} bg=${s.backgroundColor} img=${s.backgroundImage.slice(0, 70)} tr=${s.transitionProperty.slice(0, 40)}/${s.transitionDuration.slice(0, 12)}${layers.length ? ' [' + layers.join(' | ') + ']' : ''}`);
    if (!bg && b && b[3] > 0.5) { bg = b; if (k > 3) break; }
  }
  const c = parse(cs.color);
  const ratio = c && bg ? (Math.max(lum(c), lum(bg)) + 0.05) / (Math.min(lum(c), lum(bg)) + 0.05) : null;
  return { text: el.textContent.trim().slice(0, 30), color: cs.color, fill: cs.webkitTextFillColor, opacity: cs.opacity, contrast: ratio && +ratio.toFixed(2), chain, html: (el.closest('a,button') || el).outerHTML.slice(0, 700) };
};

for (const mode of opt('mode', 'both') === 'both' ? ['off', 'on'] : [opt('mode')]) {
  const browser = await puppeteer.launch({
    browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 120000,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF[opt('scheme', 'light')] },
  });
  try {
    if (mode === 'on') await browser.installExtension(path.resolve(opt('ext', path.join(here, '..', 'extension'))));
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(url, { waitUntil: 'load', timeout: 60000 }).catch((e) => console.log(`load warning: ${e.message}`));
    // Fonts in, and with the extension on: its theme settled (or the page left alone); 15 s at most.
    await page.waitForFunction((on) => document.fonts.status === 'loaded' && (!on || document.documentElement.hasAttribute('data-dp-settled')), { timeout: 15000, polling: 200 }, mode === 'on').catch(() => console.log('not settled after 15 s'));
    await hideConsent(page).catch(() => {});
    // Walk the page once so lazy sections exist.
    await page.evaluate(async () => { for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 16000); y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 250)); } });
    await sleep(1500);
    const hits = await page.evaluate(FIND, texts, max);
    console.log(`== ${mode} (applied=${await page.evaluate(() => document.documentElement.getAttribute('data-dp-applied'))}): ${hits.length} element(s)`);
    for (let i = 0; i < hits.length; i++) {
      await page.mouse.move(2, 2);
      await page.evaluate((k) => document.querySelector(`[data-hover-check="${k}"]`)?.scrollIntoView({ block: 'center' }), i);
      await sleep(1200);
      const r = await page.evaluate((k) => { const e = document.querySelector(`[data-hover-check="${k}"]`); if (!e) return null; const b = (e.closest('a,button') || e).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, sx: scrollX, sy: scrollY }; }, i);
      if (!r) continue;
      const clip = { x: r.sx + Math.max(0, r.x - 60), y: r.sy + Math.max(0, r.y - 60), // document coordinates
        width: Math.min(1280, r.w + 120), height: Math.min(800, r.h + 120) };
      const snap = async (name, full) => {
        const l = await page.evaluate(LOOK, i);
        await page.screenshot({ path: path.join(out, `${mode}-${i}-${name}.png`), clip, captureBeyondViewport: false });
        console.log(`  #${i} ${name}: ${l ? `"${l.text}" ${l.color} op=${l.opacity} contrast=${l.contrast}` : 'gone'}`);
        if (full && name === 'rest' && l) { for (const c of l.chain) console.log(`      ${c}`); if (args.includes('--html')) console.log(`      ${l.html}`); }
      };
      await snap('rest', true);
      if (args.includes('--no-hover')) continue;
      await page.mouse.move(r.x + r.w / 2, r.y + r.h / 2);
      const t0 = Date.now();
      for (const t of [60, 150, 300, 900]) { const left = t - (Date.now() - t0); if (left > 0) await sleep(left); await snap(`h${t}`, t === 900); }
    }
  } finally { await browser.close().catch(() => {}); }
}
