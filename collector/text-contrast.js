// Text readability check on the themed page (task 4.19): every visible text run's contrast against
// what is actually painted behind it (background colors up the tree, gradient stops, inset box-shadows),
// plus text-shadows whose color is far from the text's background (e.g. white "halo" shadows that
// sites use to cut underlines; they turn into a white glow on a dark page).
// Usage: node text-contrast.js <url>... [--scheme light|dark] [--min 4.5] [--full] [--out dir] [--unthemed]
//   --full: whole page instead of the first screen. --unthemed: no extension (for comparison).
//   --ext dir: another copy of the extension (debug builds).
//   --at x,y: also print the element stack at that viewport point (bg, opacity, filter, mix-blend).
// A run that fails on the computed styles is checked again on the real pixels behind it (a picture, an empty
// box that paints the button, a thin inset ring: 4.123); it is dropped only when the pixels clearly pass
// or when its ancestors clip it away.
// Exits 1 if any run is below --min.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { PNG } from 'pngjs';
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

/** Pure: the most common color of RGBA pixels and its share, { r, g, b, share }; null without pixels. */
export function dominantColor(data) {
  const bins = new Map();
  for (let i = 0; i + 3 < data.length; i += 4) {
    const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const s = bins.get(k) || [0, 0, 0, 0];
    s[0]++; s[1] += data[i]; s[2] += data[i + 1]; s[3] += data[i + 2];
    bins.set(k, s);
  }
  let best = null;
  for (const s of bins.values()) if (!best || s[0] > best[0]) best = s;
  return best && { r: best[1] / best[0], g: best[2] / best[0], b: best[3] / best[0], share: best[0] / (data.length >> 2) };
}

/** Pure: WCAG contrast of two { r, g, b }. */
export function contrast(a, b) {
  const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [x, y] = [a, b].map((c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * Pure: do the pixels of a text box (text color fg) prove it readable? A busy background proves nothing,
 * and neither does a box where the text color is not to be seen (something lies over it).
 */
export function pixelsPass(fg, data, min) {
  const bg = dominantColor(data);
  return !!bg && bg.share >= 0.4 && contrast(fg, bg) >= min && inkShare(fg, data) >= 0.01;
}

/**
 * Pure: text over a picture (fine by its CSS colors) fails only when the pixels prove it: one color fills
 * the box, the text color is there and too close to it. Returns { k, bg } or null (4.149).
 */
export function pictureFail(fg, data, min) {
  const bg = dominantColor(data);
  if (!bg || bg.share < 0.4 || inkShare(fg, data) < 0.01) return null;
  const k = contrast(fg, bg);
  return k < min ? { k, bg } : null;
}

/** Pure: share of the pixels that show (nearly) the text color. */
export function inkShare(fg, data) {
  let ink = 0;
  for (let i = 0; i + 3 < data.length; i += 4) if (Math.abs(data[i] - fg.r) + Math.abs(data[i + 1] - fg.g) + Math.abs(data[i + 2] - fg.b) < 48) ink++;
  return data.length ? ink / (data.length >> 2) : 0;
}

// Scrolls failing run i into view, hides a fixed dialog lying over it, and waits until its place and color
// rest. Null when it is gone, { hidden } when an ancestor clips it away or is transparent (carousel slides).
const SETTLE_RUN = async (i) => {
  const el = window.dpFailed && window.dpFailed[i];
  if (!el || !el.isConnected) return null;
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const frame = () => new Promise((r) => setTimeout(r, 100));
  const state = () => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height, getComputedStyle(el).color].join(); };
  for (let last = '', same = 0, n = 0; same < 5 && n < 40; n++) { const s = state(); same = s === last ? same + 1 : 0; last = s; await frame(); }
  const r = el.getBoundingClientRect();
  const box = { x: Math.max(0, r.left), y: Math.max(0, r.top) };
  box.width = Math.min(innerWidth, r.right) - box.x;
  box.height = Math.min(innerHeight, r.bottom) - box.y;
  if (box.width < 2 || box.height < 2) return null;
  let [x0, y0, x1, y1] = [r.left, r.top, r.right, r.bottom];
  for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
    const cs = getComputedStyle(e);
    if (Number(cs.opacity) === 0) return { hidden: true };
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const b = e.getBoundingClientRect();
    [x0, y0, x1, y1] = [Math.max(x0, b.left), Math.max(y0, b.top), Math.min(x1, b.right), Math.min(y1, b.bottom)];
  }
  if (x1 - x0 < 2 || y1 - y0 < 2) return { hidden: true };
  let covered = false;
  for (let n = 0; n < 5; n++) {
    let top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const at = top;
    while (top && !top.contains(el) && getComputedStyle(top).position !== 'fixed') top = top.parentElement;
    if (!top || top.contains(el)) { covered = !!at && !el.contains(at) && !at.contains(el); break; }
    top.style.setProperty('display', 'none', 'important');
  }
  const c = (getComputedStyle(el).color.match(/[\d.]+/g) || []).map(Number);
  return /^rgb/.test(getComputedStyle(el).color) && !(c[3] < 1) ? { covered, box: { ...box, x: box.x + scrollX, y: box.y + scrollY }, fg: { r: c[0], g: c[1], b: c[2] } } : null;
};
const CHECK_MAX = 80;

/** The failing runs that the pixels do not clear; a run that can't be checked stays a failure. */
async function confirmFails(page, fails, min, outDir) {
  const left = [];
  for (const [i, f] of fails.entries()) {
    let ok = false;
    try {
      const s = i < CHECK_MAX ? await page.evaluate(SETTLE_RUN, i) : null;
      if (!s) f.note = 'not checked';
      if (s && s.hidden) continue;
      const png = s && Buffer.from(await page.screenshot({ clip: s.box, captureBeyondViewport: false }));
      if (png) {
        const { data } = PNG.sync.read(png);
        if (f.picture) {
          const bad = pictureFail(s.fg, data, min);
          if (!bad || s.covered) continue;
          f.k = bad.k;
          f.bg = '#' + [bad.bg.r, bad.bg.g, bad.bg.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
        } else ok = pixelsPass(s.fg, data, min) || (s.covered && inkShare(s.fg, data) < 0.02); // another slide lies over it
      }
      if (png && !ok) await writeFile(path.join(outDir, f.shot = `fail-${i}.png`), png);
    } catch (e) { f.note = e.message.slice(0, 80); }
    if (f.picture && !f.shot) continue; // nothing proven
    if (!ok) left.push(f);
  }
  return left;
}

// Runs in the page. Returns failing runs and counts.
/** Pure: does this inset box-shadow (computed style text) reach the text, or is it only a thin ring or edge line (rei.com's buttons)? */
export function insetReachesText(part, w, h) {
  const [x = 0, y = 0, blur = 0, spread = 0] = (part.replace(/[a-z-]+\([^)]*\)/gi, '').match(/-?[\d.]+(?=px)/g) || []).map(Number);
  const reach = Math.max(Math.abs(x), Math.abs(y)) + blur + spread;
  return reach > 4 && reach >= 0.2 * Math.min(w, h);
}

const PROBE = (full, min, insetSrc) => {
  const insetReachesText = new Function('return ' + insetSrc)();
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
  // Gradient stops that paint the text itself (background-clip: text), e.g. stripe.com's numbers.
  const textStops = (cs) => (/^text(, text)*$/.test(cs.backgroundClip || '') && cs.backgroundImage.includes('gradient') ? colorsIn(cs.backgroundImage).filter((c) => c.a > 0.3) : []);
  const backgrounds = (el) => {
    const layers = [];
    const extra = [];
    let base = { r: 255, g: 255, b: 255, a: 1 };
    let picture = null; // a url() background nearer than the first opaque color: only the pixels tell (4.149)
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const line = /(^|[ ,])[0-3](\.\d+)?px/.test(cs.backgroundSize || ''); // thin gradient = underline, not a surface
      if (!line && !textStops(cs).length && cs.backgroundImage && cs.backgroundImage.includes('gradient')) {
        for (const c of colorsIn(cs.backgroundImage)) if (c.a > 0.3) extra.push({ c, from: desc(e) + ' gradient' });
      }
      if (!picture && /url\(/.test(cs.backgroundImage || '')) {
        const b = e.getBoundingClientRect();
        if (b.width >= 64 && b.height >= 24) picture = desc(e) + ' picture';
      }
      if (cs.boxShadow && cs.boxShadow !== 'none' && cs.boxShadow.includes('inset')) {
        for (const part of cs.boxShadow.split(/,(?![^(]*\))/)) {
          if (!part.includes('inset')) continue;
          const c = colorsIn(part)[0];
          const box = e.getBoundingClientRect();
          if (c && c.a > 0.3 && insetReachesText(part, box.width, box.height)) extra.push({ c, from: desc(e) + ' inset-shadow' });
        }
      }
      const bg = /^text(, text)*$/.test(cs.backgroundClip || '') ? null : parse(cs.backgroundColor);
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
    return { solid, picture, extra: extra.map((x) => ({ c: over(x.c, solid), from: x.from })) };
  };
  const vh = innerHeight, vw = innerWidth;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  const fails = [];
  const onPicture = []; // [element, run]: fine by the colors, checked on the pixels after the real suspects
  window.dpFailed = []; // their elements, for SETTLE_RUN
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
    if (el.checkVisibility && !el.checkVisibility()) continue; // in a closed <details>: not shown, themed when it opens (nodejs.org)
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (!full && (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw)) continue;
    // Elements clipped away (sr-only etc.)
    if (cs.clip && cs.clip.startsWith('rect(0')) continue;
    const fg = parse(cs.color);
    const stops = textStops(cs);
    if (!stops.length && (!fg || fg.a === 0)) continue;
    runs++;
    const { solid, picture, extra } = backgrounds(el);
    let fgc = fg.a < 1 ? over(fg, solid) : fg;
    if (stops.length) { // the faintest stop, over the element's own color (it paints the letters too)
      const ink = over(parse(cs.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 }, solid);
      fgc = stops.map((c) => over(c, ink)).reduce((a, b) => (ratio(b, solid) < ratio(a, solid) ? b : a));
    }
    let worst = { k: ratio(fgc, solid), bg: solid, from: 'bg' };
    for (const x of extra) {
      const k = ratio(fgc, x.c);
      if (k < worst.k) worst = { k, bg: x.c, from: x.from };
    }
    if (worst.k < min || picture) {
      const run = { el: desc(el), parent: el.parentElement ? desc(el.parentElement) : '', text: text.slice(0, 40), fg: hex(fgc), bg: hex(worst.bg), from: worst.from, k: Math.round(worst.k * 100) / 100, y: Math.round(r.top + scrollY) };
      if (worst.k < min) { window.dpFailed.push(el); fails.push(run); } else { run.from = picture; run.picture = true; onPicture.push([el, run]); }
    }
    if (cs.textShadow && cs.textShadow !== 'none') {
      for (const c of colorsIn(cs.textShadow)) {
        if (c.a < 0.3) continue;
        const k = ratio(over(c, solid), solid);
        if (k > 3) shadows.push({ el: desc(el), text: text.slice(0, 30), shadow: hex(c), bg: hex(solid), k: Math.round(k * 10) / 10 });
      }
    }
  }
  for (const [el, run] of onPicture.slice(0, Math.max(0, 80 - fails.length))) { window.dpFailed.push(el); fails.push(run); }
  return { runs, fails, shadows: shadows.slice(0, 40), shadowCount: shadows.length };
};

async function main() {
  const { urls, opts } = parseArgs(process.argv.slice(2));
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ timeout: 120000,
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
      const res = await page.evaluate(PROBE, opts.full, opts.min, insetReachesText.toString());
      const shot = path.join(outDir, opts.unthemed ? 'contrast-unthemed.png' : 'contrast-themed.png');
      await page.screenshot({ path: shot }).catch(() => {});
      const suspects = res.fails.length;
      res.fails = await confirmFails(page, res.fails, opts.min, outDir);
      const cleared = suspects - res.fails.length;
      console.log(`${url}  applied=${applied}  runs=${res.runs}  below ${opts.min}: ${res.fails.length}${cleared ? ` (${cleared} more are fine on the real pixels or never visible)` : ''}  strong text-shadows: ${res.shadowCount}`);
      for (const f of res.fails.slice(0, 30)) {
        console.log(`  ${f.k.toFixed(2)}  ${f.fg} on ${f.bg} (${f.from})  ${f.parent} > ${f.el}  y=${f.y}  "${f.text}"${f.shot || f.note ? `  (${f.shot || f.note})` : ''}`);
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((err) => {
  console.error(`text-contrast failed: ${err.message}`);
  process.exitCode = 1;
});
