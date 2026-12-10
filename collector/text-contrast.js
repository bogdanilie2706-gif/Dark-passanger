// Text readability check on the themed page (task 4.19): every visible text run's contrast against
// what is actually painted behind it (background colors up the tree, gradient stops, inset box-shadows),
// plus text-shadows whose color is far from the text's background (e.g. white "halo" shadows that
// sites use to cut underlines; they turn into a white glow on a dark page).
// Usage: node text-contrast.js <url>... [--scheme light|dark] [--min 4.5] [--full] [--out dir] [--unthemed]
//   --full: whole page instead of the first screen. --unthemed: no extension (for comparison).
//   --ext dir: another copy of the extension (debug builds).
//   --at x,y: also print the element stack at that viewport point (bg, opacity, filter, mix-blend).
// Exits 1 if any run is below --min.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { hostDir } from './render.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.join(__dirname, '..', 'extension');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const urls = [];
  const opts = { scheme: 'light', min: 4.5, full: false, out: path.join(__dirname, 'out'), unthemed: false, at: null, ext: EXT_DIR, dumpMap: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--scheme') opts.scheme = argv[++i];
    else if (a === '--min') opts.min = Number(argv[++i]);
    else if (a === '--full') opts.full = true;
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--unthemed') opts.unthemed = true;
    else if (a === '--ext') opts.ext = path.resolve(argv[++i]);
    else if (a === '--at') opts.at = argv[++i].split(',').map(Number);
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else urls.push(a);
  }
  if (!urls.length) throw new Error('Usage: node text-contrast.js <url>... [--scheme light|dark] [--min 4.5] [--full] [--unthemed]');
  return { urls, opts };
}

// Runs in the page. Returns failing runs and counts.
const PROBE = (full, min) => {
  const parse = (css) => {
    const m = css && css.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const colorsIn = (s) => (s.match(/rgba?\([^)]+\)/g) || []).map(parse).filter(Boolean);
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const lin = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => {
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const hex = (c) => '#' + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const desc = (el) => {
    let s = el.localName;
    if (el.id) s += '#' + el.id;
    if (el.classList && el.classList.length) s += '.' + Array.from(el.classList).slice(0, 2).join('.');
    return s;
  };
  // Candidate backgrounds behind `el`: the nearest opaque bg color (composited with translucent ones
  // above it), plus every gradient stop / inset shadow color found on the way up (each a candidate).
  const backgrounds = (el) => {
    const layers = [];
    const extra = [];
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const line = /(^|[ ,])[0-3](\.\d+)?px/.test(cs.backgroundSize || ''); // thin gradient = underline, not a surface
      if (!line && cs.backgroundImage && cs.backgroundImage.includes('gradient')) {
        for (const c of colorsIn(cs.backgroundImage)) if (c.a > 0.3) extra.push({ c, from: desc(e) + ' gradient' });
      }
      if (cs.boxShadow && cs.boxShadow !== 'none' && cs.boxShadow.includes('inset')) {
        for (const part of cs.boxShadow.split(/,(?![^(]*\))/)) {
          if (!part.includes('inset')) continue;
          const c = colorsIn(part)[0];
          if (c && c.a > 0.3) extra.push({ c, from: desc(e) + ' inset-shadow' });
        }
      }
      const bg = parse(cs.backgroundColor);
      if (bg && bg.a > 0) {
        layers.push(bg);
        if (bg.a >= 0.99) {
          base = bg;
          layers.pop();
          break;
        }
      }
      if (e === document.documentElement) {
        const b = parse(getComputedStyle(document.documentElement).backgroundColor);
        if (!b || b.a === 0) {
          const bb = document.body && parse(getComputedStyle(document.body).backgroundColor);
          if (bb && bb.a > 0) base = over(bb, base);
        }
      }
    }
    let solid = base;
    for (let i = layers.length - 1; i >= 0; i--) solid = over(layers[i], solid);
    return { solid, extra: extra.map((x) => ({ c: over(x.c, solid), from: x.from })) };
  };
  const vh = innerHeight, vw = innerWidth;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  const fails = [];
  const shadows = [];
  let runs = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue.trim();
    if (text.length < 2) continue;
    const el = n.parentElement;
    if (!el || seen.has(el)) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (!full && (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw)) continue;
    // Elements clipped away (sr-only etc.)
    if (cs.clip && cs.clip.startsWith('rect(0')) continue;
    const fg = parse(cs.color);
    if (!fg || fg.a === 0) continue;
    runs++;
    const { solid, extra } = backgrounds(el);
    const fgc = fg.a < 1 ? over(fg, solid) : fg;
    let worst = { k: ratio(fgc, solid), bg: solid, from: 'bg' };
    for (const x of extra) {
      const k = ratio(fgc, x.c);
      if (k < worst.k) worst = { k, bg: x.c, from: x.from };
    }
    if (worst.k < min) {
      fails.push({ el: desc(el), parent: el.parentElement ? desc(el.parentElement) : '', text: text.slice(0, 40), fg: hex(fgc), bg: hex(worst.bg), from: worst.from, k: Math.round(worst.k * 100) / 100, y: Math.round(r.top + scrollY) });
    }
    if (cs.textShadow && cs.textShadow !== 'none') {
      for (const c of colorsIn(cs.textShadow)) {
        if (c.a < 0.3) continue;
        const k = ratio(over(c, solid), solid);
        if (k > 3) shadows.push({ el: desc(el), text: text.slice(0, 30), shadow: hex(c), bg: hex(solid), k: Math.round(k * 10) / 10 });
      }
    }
  }
  return { runs, fails, shadows: shadows.slice(0, 40), shadowCount: shadows.length };
};

async function main() {
  const { urls, opts } = parseArgs(process.argv.slice(2));
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless: true,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF[opts.scheme] },
  });
  let bad = false;
  try {
    if (!opts.unthemed) await browser.installExtension(opts.ext);
    for (const url of urls) {
      const outDir = path.join(path.resolve(opts.out), hostDir(url));
      await mkdir(outDir, { recursive: true });
      let page = null;
      // Visit twice: the second visit uses the cached learned mapping (what users see).
      for (const n of opts.unthemed ? [1] : [1, 2]) {
        if (page) await page.close();
        await sleep(1100);
        page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 800 });
        await page.goto(url, { waitUntil: 'load', timeout: 45000 }).catch((e) => console.log(`  nav warning: ${e.message}`));
        await sleep(n === 1 ? 4000 : 3000);
      }
      const applied = await page.evaluate(() => document.documentElement.getAttribute('data-dp-applied')).catch(() => null);
      if (opts.at) {
        const stack = await page.evaluate(([x, y]) => document.elementsFromPoint(x, y).map((e) => {
          const c = getComputedStyle(e);
          return `${e.localName}${e.id ? '#' + e.id : ''}${e.classList.length ? '.' + Array.from(e.classList).slice(0, 2).join('.') : ''} bg=${c.backgroundColor} op=${c.opacity} filter=${c.filter} blend=${c.mixBlendMode} bd=${c.backdropFilter}`;
        }), opts.at);
        console.log(`  stack at ${opts.at}:\n    ` + stack.join('\n    '));
        const htmlInfo = await page.evaluate(() => [document.documentElement.className, document.documentElement.getAttribute('style'), getComputedStyle(document.documentElement).filter, getComputedStyle(document.documentElement).colorScheme]);
        console.log('  html class/style/filter/scheme: ' + JSON.stringify(htmlInfo));
        // Debug builds (--ext) may expose the learned mapping on <html data-dp-debug-map>.
        const dbg = await page.evaluate(() => document.documentElement.getAttribute('data-dp-debug-map'));
        if (dbg) for (const [k, v] of Object.entries(JSON.parse(dbg))) if (k.startsWith('bg|')) console.log(`    map ${k} -> ${v}`);
      }
      const res = await page.evaluate(PROBE, opts.full, opts.min);
      const shot = path.join(outDir, opts.unthemed ? 'contrast-unthemed.png' : 'contrast-themed.png');
      await page.screenshot({ path: shot }).catch(() => {});
      console.log(`${url}  applied=${applied}  runs=${res.runs}  below ${opts.min}: ${res.fails.length}  strong text-shadows: ${res.shadowCount}`);
      for (const f of res.fails.slice(0, 30)) {
        console.log(`  ${f.k.toFixed(2)}  ${f.fg} on ${f.bg} (${f.from})  ${f.parent} > ${f.el}  y=${f.y}  "${f.text}"`);
      }
      if (res.fails.length > 30) console.log(`  ... ${res.fails.length - 30} more`);
      const imgs = await page.evaluate(() => {
        const f = Array.from(document.images).map((i) => getComputedStyle(i).filter);
        return { total: f.length, dimmed: f.filter((x) => x.includes('brightness')).length, inverted: f.filter((x) => x.includes('invert')).length };
      }).catch(() => null);
      if (imgs && (imgs.dimmed || imgs.inverted)) console.log(`  images: ${imgs.total}, dimmed ${imgs.dimmed}, inverted ${imgs.inverted}`);
      for (const s of res.shadows.slice(0, 8)) console.log(`  shadow ${s.shadow} on ${s.bg} (${s.k}:1)  ${s.el}  "${s.text}"`);
      if (res.fails.length) bad = true;
      await page.close();
    }
  } finally {
    await browser.close();
  }
  if (bad) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`text-contrast failed: ${err.message}`);
  process.exitCode = 1;
});
