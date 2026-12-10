// Task 5.0: how the extension does on sites WITHOUT a dark theme (no ground truth there).
// Per site, in the system Firefox with the extension, light OS scheme off -> dark scheme, cached visit:
//   wcag     share of visible text elements whose color vs the painted bg behind them passes
//            WCAG (4.5, or 3 for large text); measured on the themed page
//   light    share of the viewport (grid of points) whose painted bg is still light (lum > 0.4),
//            media (img/video/canvas/svg/picture, bg images) excluded
//   imgs     visible images > 24 px; inverted = images we put an invert filter on (photos > 150 px
//            that are inverted are counted as "photosInverted": should be 0)
// Only colors, sizes and counts are read, never text. Also saves one screenshot per site.
// node light-only-eval.js [--no-ext] [--sites ../eval/light-only-sites.json] [--out ../eval/data/light-only.json] [--only host]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { hostDir } from './render.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const EXT_DIR = path.join(ROOT, 'extension');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const MEASURE = `(() => {
  const parse = (css) => {
    const m = /rgba?\\(([^)]*)\\)/.exec(css || '');
    if (!m) return null;
    const p = m[1].split(/[\\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const blend = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  // Painted bg behind an element: blend semi-transparent layers up to the first opaque one.
  const canvasBg = () => {
    for (const el of [document.documentElement, document.body]) {
      const c = el && parse(getComputedStyle(el).backgroundColor);
      if (c && c.a > 0) return { ...c, a: 1 };
    }
    // Transparent html/body: the canvas follows the page's color-scheme (dark with "light dark").
    const probe = document.createElement('div');
    probe.style.cssText = 'background-color:Canvas;position:absolute;width:0;height:0';
    document.documentElement.appendChild(probe);
    const c = parse(getComputedStyle(probe).backgroundColor);
    probe.remove();
    return c ? { ...c, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  };
  const base = canvasBg();
  const paintedBg = (el) => {
    const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
    }
    let out = layers.length && layers[layers.length - 1].a >= 0.99 ? { ...layers.pop(), a: 1 } : base;
    while (layers.length) out = blend(layers.pop(), out);
    return out;
  };
  const vw = innerWidth, vh = innerHeight;
  // 1. text contrast
  let textN = 0, textPass = 0;
  const all = document.body ? document.body.getElementsByTagName('*') : [];
  for (const el of all) {
    let has = false;
    for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) { has = true; break; }
    if (!has) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > vh * 3) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    const fg = parse(cs.color);
    if (!fg || fg.a === 0) continue;
    const bg = paintedBg(el);
    const size = parseFloat(cs.fontSize) || 16;
    const large = size >= 24 || (size >= 18.66 && (parseInt(cs.fontWeight, 10) || 400) >= 700);
    textN++;
    if (ratio(blend(fg, bg), bg) >= (large ? 3 : 4.5)) textPass++;
  }
  // 2. share of the viewport left light
  const MEDIA = new Set(['IMG', 'VIDEO', 'CANVAS', 'PICTURE', 'svg', 'IFRAME']);
  let pts = 0, lightPts = 0;
  for (let y = 20; y < vh; y += 40) for (let x = 20; x < vw; x += 40) {
    const el = document.elementFromPoint(x, y);
    if (!el) continue;
    if (MEDIA.has(el.tagName) || el.closest('svg')) continue;
    const bi = getComputedStyle(el).backgroundImage;
    if (bi && bi.includes('url(')) continue;
    pts++;
    if (lum(paintedBg(el)) > 0.4) lightPts++;
  }
  // 3. images
  let imgs = 0, inverted = 0, photosInverted = 0, dimmed = 0;
  for (const img of document.images) {
    const r = img.getBoundingClientRect();
    if (r.width <= 24 || r.height <= 24 || r.bottom < 0 || r.top > vh * 3) continue;
    imgs++;
    const f = getComputedStyle(img).filter || '';
    if (f.includes('invert')) { inverted++; if (r.width > 150 && r.height > 150) photosInverted++; }
    else if (f.includes('brightness')) dimmed++;
  }
  return {
    applied: document.documentElement.getAttribute('data-dp-applied'),
    textN, wcag: textN ? textPass / textN : null,
    pts, light: pts ? lightPts / pts : null,
    imgs, inverted, photosInverted, dimmed,
  };
})()`;

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
  const sitesPath = path.resolve(__dirname, opt('sites', '../eval/light-only-sites.json'));
  const outPath = path.resolve(__dirname, opt('out', '../eval/data/light-only.json'));
  const only = opt('only', null);
  const noExt = args.includes('--no-ext'); // reference: the untouched light page
  const shotDir = path.join(__dirname, 'out', 'light-only');
  await mkdir(shotDir, { recursive: true });
  let sites = JSON.parse(await readFile(sitesPath, 'utf8')).sites;
  if (only) sites = sites.filter((s) => new URL(s.url).hostname.includes(only));
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless: true,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF[noExt ? 'light' : 'dark'] },
  });
  const results = [];
  try {
    if (!noExt) await browser.installExtension(EXT_DIR);
    for (const s of sites) {
      const row = { url: s.url, category: s.category };
      try {
        // Visit 1 builds and caches the learned mapping; visit 2 is what a returning user sees.
        for (const n of noExt ? [2] : [1, 2]) {
          const page = await browser.newPage();
          await page.setViewport({ width: 1280, height: 800 });
          await page.goto(s.url, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
          const t0 = Date.now();
          let applied = null;
          while (!noExt && Date.now() - t0 < 8000) {
            applied = await page.evaluate(`document.documentElement.getAttribute('data-dp-applied')`).catch(() => null);
            if (applied === 'model' || applied === 'native') break;
            await sleep(400);
          }
          await sleep(n === 2 ? 1500 : 500);
          if (n === 2) {
            Object.assign(row, await page.evaluate(MEASURE));
            row.shot = path.join('out', 'light-only', hostDir(s.url) + (noExt ? '-light' : '') + '.png');
            await page.screenshot({ path: path.join(__dirname, row.shot) }).catch(() => { row.shot = null; });
          }
          await page.close();
          await sleep(1100); // gentle: >= 1 s between requests to a site
        }
      } catch (e) {
        row.error = e.message.slice(0, 200);
      }
      results.push(row);
      const pct = (v) => (v === null || v === undefined ? '-' : (100 * v).toFixed(1) + '%');
      console.log(`${s.url}: applied=${row.applied} wcag ${pct(row.wcag)} (${row.textN}) light ${pct(row.light)} imgs ${row.imgs} inv ${row.inverted} photoInv ${row.photosInverted}${row.error ? ' ERROR ' + row.error : ''}`);
    }
  } finally {
    await browser.close();
  }
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify({ date: new Date().toISOString().slice(0, 10), results }, null, 2) + '\n');
  console.log(`-> ${path.relative(ROOT, outPath)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
