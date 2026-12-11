// Measures whether a page shows a light (white) frame while loading, with the extension installed.
// Usage: node flash-check.js <url-or-/path>... [--serve dir] [--ms 2500] [--out dir] [--raf | --scroll]
// --scroll: paint probe while scrolling to the bottom in ~1.6 s right after DOMContentLoaded;
// FLASH also when the page background changes after our first themed frame.
// Visit 1 = no cache (detection path), visit 2 = cached theme. Screenshots are taken in a loop
// from the start of navigation; PASS if the lightest frame has <= 10% light pixels.
import { mkdir, writeFile } from 'node:fs/promises';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { serveDir } from './ext-check.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.join(__dirname, '..', 'extension');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FLASH_LIMIT = 0.1;

// Decode an 8-bit RGB / RGBA non-interlaced PNG into raw pixel bytes.
export function decodePng(buf) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 8 || sig.some((b, i) => buf[i] !== b)) throw new Error('not a PNG');
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      bitDepth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error(`unsupported PNG (depth ${bitDepth}, color type ${colorType})`);
  if (interlace) throw new Error('interlaced PNG not supported');
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error('PNG data too short');
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i];
      const a = i >= channels ? data[dst + i - channels] : 0;
      const b = y > 0 ? data[dst - stride + i] : 0;
      const c = i >= channels && y > 0 ? data[dst - stride + i - channels] : 0;
      let v;
      if (ft === 0) v = x;
      else if (ft === 1) v = x + a;
      else if (ft === 2) v = x + b;
      else if (ft === 3) v = x + ((a + b) >> 1);
      else if (ft === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      } else throw new Error(`bad PNG filter ${ft}`);
      data[dst + i] = v & 255;
    }
  }
  return { width, height, channels, data };
}

const LIN = Array.from({ length: 256 }, (_, v) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});

// Share (0..1) of sampled pixels whose relative luminance is above `threshold`.
export function lightShare(pngBuffer, threshold = 0.5, step = 8) {
  const { width, height, channels, data } = decodePng(pngBuffer);
  let light = 0, total = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const o = (y * width + x) * channels;
      const l = 0.2126 * LIN[data[o]] + 0.7152 * LIN[data[o + 1]] + 0.0722 * LIN[data[o + 2]];
      total++;
      if (l > threshold) light++;
    }
  }
  return total ? light / total : 0;
}

export function parseArgs(argv) {
  const urls = [];
  const opts = { serve: null, ms: 2500, out: null, raf: false, scroll: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--serve') opts.serve = path.resolve(argv[++i]);
    else if (a === '--ms') opts.ms = Number(argv[++i]);
    else if (a === '--out') opts.out = path.resolve(argv[++i]);
    else if (a === '--raf') opts.raf = true;
    else if (a === '--scroll') opts.raf = opts.scroll = true;
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else urls.push(a);
  }
  if (!urls.length) throw new Error('Usage: node flash-check.js <url-or-/path>... [--serve dir] [--ms 2500] [--out dir]');
  if (!(opts.ms > 0)) throw new Error('--ms must be a positive number');
  return { urls, opts };
}


// Paint-timing probe (--raf): runs before the page's own scripts; before every frame it records
// what a 3x3 grid of points would show (first opaque background up the tree; none = white
// canvas) and whether our anti-flash style is in the page.
export const RAF_PROBE = `(() => {
  const out = window.__dpFrames = [];
  const lum = (css) => { const m = css && css.match(/[0-9.]+/g); if (!m || (m.length > 3 && +m[3] < 0.5)) return null;
    const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(+m[0]) + 0.7152 * f(+m[1]) + 0.0722 * f(+m[2]); };
  // Sample after every rAF callback of the frame (ours included), right before paint: a
  // ResizeObserver on a 1px box resized every frame fires in that step.
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;opacity:0';
  const sample = () => {
    if (out.length < 400 && document.documentElement) {
      let light = 0, n = 0, le = '';
      for (const fx of [0.17, 0.5, 0.83]) for (const fy of [0.17, 0.5, 0.83]) {
        n++;
        let e = document.elementFromPoint(innerWidth * fx, innerHeight * fy), L = null;
        for (; e && L === null; e = e.parentElement) { L = lum(getComputedStyle(e).backgroundColor); if (L !== null) break; }
        if (L === null) L = lum(getComputedStyle(document.documentElement).backgroundColor);
        if (L === null) L = 1; // transparent all the way: the white default canvas
        if (L > 0.5) { light++; if (!le) le = e ? (e.outerHTML.slice(0, 140) + ' ' + getComputedStyle(e).backgroundColor + (e.hasAttribute('data-dp-orig-style') ? ' themed' : '')) : 'canvas'; }
      }
      out.push({ t: Math.round(performance.now()), light: light / n, s: !!document.getElementById('dark-passenger-style'), r: document.readyState[0], a: document.documentElement.getAttribute('data-dp-applied') || '', o: document.querySelectorAll('[data-dp-orig-style]').length, bg: getComputedStyle(document.body || document.documentElement).backgroundColor, y: Math.round(scrollY), le, st: document.documentElement.hasAttribute('data-dp-settled') });
    }
  };
  const ro = new ResizeObserver(sample);
  ro.observe(box);
  const tick = () => {
    if (!box.isConnected && document.documentElement) document.documentElement.appendChild(box);
    box.style.width = box.style.width === '1px' ? '2px' : '1px';
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

export const SCROLL_DOWN = `(async () => {
  for (let i = 1; i <= 10; i++) {
    scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * i / 10);
    await new Promise((r) => setTimeout(r, 160));
  }
})()`;

/** Longest time between two painted frames (ms): how long the page was blocked. */
export function longestGap(frames) {
  let g = 0;
  for (let i = 1; i < frames.length; i++) g = Math.max(g, frames[i].t - frames[i - 1].t);
  return g;
}

/** How often the page background changes after the first dark frame (0 = stable, the 4.30 goal). */
export function pageBgChanges(frames) {
  let last = null, changes = 0;
  for (const f of frames) {
    if (!f.bg || !f.a) continue; // before our theme is applied
    if (last !== null && f.bg !== last) changes++;
    last = f.bg;
  }
  return changes;
}

async function visitRaf(browser, url, n, opts) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.evaluateOnNewDocument(RAF_PROBE);
  await page.goto(url, { waitUntil: opts.scroll ? 'domcontentloaded' : 'load', timeout: 45000 }).catch((e) => console.log(`  visit ${n}: navigation warning: ${e.message}`));
  if (opts.scroll) {
    // Fast scroll: top to bottom in ~1.6 s, the way a reader flicks through a long page (4.30).
    await page.evaluate(SCROLL_DOWN).catch(() => {});
    await sleep(3000);
  } else await sleep(1000);
  const frames = await page.evaluate(() => window.__dpFrames || []).catch(() => []);
  const lightOnes = frames.filter((f) => f.light > FLASH_LIMIT);
  for (const f of lightOnes.slice(0, 3)) console.log(`      light @${f.t} ms: ${f.le}`);
  const bgs = pageBgChanges(frames);
  const verdict = frames.length && !lightOnes.length && (!opts.scroll || bgs <= 0) ? 'PASS' : 'FLASH';
  console.log(`  visit ${n} (raf): frames=${frames.length} light frames=${lightOnes.length}${opts.scroll ? ` bg changes=${bgs} bottom=${Math.max(0, ...frames.map((f) => f.y))}px` : ''} longest gap=${longestGap(frames)} ms settled=${(frames.find((f) => f.st) || { t: 'never' }).t} first=${frames.length ? frames[0].t : 'n/a'} ms ${verdict}`);
  console.log(`    ${frames.slice(0, Number(process.env.DP_FRAMES || 12)).map((f) => `${f.t}:${f.light.toFixed(2)}${f.s ? "S" : "-"}${f.r}${f.a ? "A" : ""}#${f.o}`).join(' ')}`);
  if (process.env.DP_BGLOG) { let l=null; for (const f of frames) if (f.bg!==l) { console.log(`      ${f.t} ms bg=${f.bg} a=${f.a}`); l=f.bg; } }
  return { page, flash: verdict === 'FLASH' };
}

async function visit(browser, url, n, opts) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const t0 = Date.now();
  const nav = page.goto(url, { waitUntil: 'load', timeout: 45000 }).catch((e) => e);
  const frames = [];
  let best = null;
  while (Date.now() - t0 < opts.ms) {
    const href = await page.evaluate(() => document.URL).catch(() => '');
    if (!href || href === 'about:blank') { await sleep(20); continue; }
    const t = Date.now() - t0;
    try {
      const png = Buffer.from(await page.screenshot({ type: 'png' }));
      const light = lightShare(png);
      // DOM state right after the capture: tells a real light paint from a capture before our style.
      const dom = await page.evaluate(() => (document.getElementById('dark-passenger-style') ? 'S' : '-') + document.readyState[0]).catch(() => '?');
      frames.push({ t, light, dom });
      if (!best || light > best.light) best = { light, png };
    } catch { /* tab mid-navigation: skip this frame */ }
  }
  const res = await nav;
  if (res instanceof Error) console.log(`  visit ${n}: navigation warning: ${res.message}`);
  const max = frames.reduce((m, f) => (f.light > m.light ? f : m), { light: 0, t: 0 });
  const verdict = max.light <= FLASH_LIMIT ? 'PASS' : 'FLASH';
  console.log(
    `  visit ${n}: frames=${frames.length} maxLight=${max.light.toFixed(2)} at=${max.t} ms ` +
      `firstFrame=${frames.length ? frames[0].t : 'n/a'} ms lastLight=${frames.length ? frames[frames.length - 1].light.toFixed(2) : 'n/a'} ${verdict}`,
  );
  if (frames.length) console.log(`    ${frames.map((f) => `${f.t}:${f.light.toFixed(2)}${f.dom || ''}`).join(' ')}`);
  if (opts.out && best) {
    await mkdir(opts.out, { recursive: true });
    const host = new URL(url).host.replace(/[^a-zA-Z0-9._-]+/g, '-');
    await writeFile(path.join(opts.out, `${host}-visit${n}-max.png`), best.png);
  }
  return { page, flash: verdict === 'FLASH' };
}

async function main() {
  const { urls, opts } = parseArgs(process.argv.slice(2));
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless: true,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light },
  });
  let server = null;
  let failed = false;
  try {
    if (opts.serve) {
      server = await serveDir(opts.serve);
      const base = `http://127.0.0.1:${server.address().port}`;
      for (let i = 0; i < urls.length; i++) if (urls[i].startsWith('/')) urls[i] = base + urls[i];
      console.log(`serving ${opts.serve} at ${base}`);
    }
    if (typeof browser.installExtension !== 'function') throw new Error('browser.installExtension is not available in this puppeteer-core');
    const id = await browser.installExtension(EXT_DIR);
    console.log(`extension installed (id ${id})`);
    let first = true;
    for (const url of urls) {
      console.log(url);
      let prev = null;
      for (const n of [1, 2]) {
        if (!first) await sleep(1100);
        first = false;
        const { page, flash } = await (opts.raf ? visitRaf : visit)(browser, url, n, opts);
        if (flash) failed = true;
        if (prev) await prev.close().catch(() => {});
        prev = page;
      }
      if (prev) await prev.close().catch(() => {});
    }
  } finally {
    await browser.close();
    if (server) server.close();
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`flash-check failed: ${err.message}`);
    process.exitCode = 1;
  });
}
