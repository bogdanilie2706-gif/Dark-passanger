// End-to-end check of the extension in the system Firefox (puppeteer-core, WebDriver BiDi).
// Usage: node ext-check.js <url>... [--shots 3] [--out dir] [--scheme light|dark] [--dyn-wait 300] [--ext dir] [--force] [--global 0.1]
//   [--serve dir] [--eval file.js]
// --serve dir: serve a local folder on http://127.0.0.1:<port>/ (urls may then be paths like /page.htm).
// --eval file: a JS expression evaluated on the cached visit; its JSON result is printed.
// --force: test copy of the extension where every new site starts with manualTweaks.force (task 4.21).
// --global v: test copy whose global settings start with globalBgL = v (task 4.18).
// Visit 1 = detection path (no cache), visit 2 = cached path. Screenshots go to
// out/<host>/ext-visit<N>-<ms>.png; prints data-dp-applied, #[data-dp-orig-style] and html bg per shot.
import { mkdir, cp, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { hostDir } from './render.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.join(__dirname, '..', 'extension');
const SHOT_TIMES = [100, 500, 2000, 4000, 8000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseArgs(argv) {
  const urls = [];
  const opts = { shots: 3, out: path.join(__dirname, 'out'), scheme: 'light', dynWait: 300, ext: EXT_DIR, force: false, global: 0, serve: null, evalFile: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--shots') opts.shots = Math.min(SHOT_TIMES.length, Math.max(1, Number(argv[++i])));
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--scheme') opts.scheme = argv[++i];
    else if (a === '--dyn-wait') opts.dynWait = Number(argv[++i]);
    else if (a === '--ext') opts.ext = path.resolve(argv[++i]);
    else if (a === '--force') opts.force = true;
    else if (a === '--global') opts.global = Number(argv[++i]);
    else if (a === '--serve') opts.serve = path.resolve(argv[++i]);
    else if (a === '--eval') opts.evalFile = path.resolve(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else urls.push(a);
  }
  if (!urls.length) throw new Error('Usage: node ext-check.js <url>... [--shots 3] [--out dir] [--scheme light|dark] [--dyn-wait 300] [--ext dir] [--force]');
  if (!(opts.scheme in FIREFOX_SCHEME_PREF)) throw new Error('--scheme must be light or dark');
  return { urls, opts };
}

const PROBE = `(() => ({
  applied: document.documentElement.getAttribute('data-dp-applied'),
  debug: [document.documentElement.getAttribute('data-dp-debug-verdict'), document.documentElement.getAttribute('data-dp-debug-verdict-late'), document.documentElement.getAttribute('data-dp-debug-samples'), document.documentElement.getAttribute('data-dp-debug-enter')].filter(Boolean).join(' | late: '),
  styled: document.querySelectorAll('[data-dp-orig-style]').length,
  htmlBg: getComputedStyle(document.documentElement).backgroundColor,
  ttfb: Math.round(performance.timing.responseStart - performance.timing.navigationStart),
}))()`;

const INJECT = `(() => {
  const host = document.createElement('section');
  host.id = 'dp-dyn';
  for (let i = 0; i < 50; i++) {
    const d = document.createElement('div');
    d.innerHTML = '<p style="background:#fff;color:#222">dynamic</p>';
    host.appendChild(d);
  }
  document.body.appendChild(host);
})()`;

const CHECK_DYN = `(() => {
  const lum = (css) => {
    const m = css.match(/[0-9.]+/g);
    return m ? (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255 : 1;
  };
  const ps = Array.from(document.querySelectorAll('#dp-dyn p'));
  const dark = ps.filter((p) => lum(getComputedStyle(p).backgroundColor) < 0.35).length;
  // Readable = WCAG contrast >= 4.5 against the p's own background (sites may keep gray text, e.g. HN).
  const rel = (css) => {
    const m = css.match(/[0-9.]+/g).slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
  };
  const ratio = (a, b) => (Math.max(rel(a), rel(b)) + 0.05) / (Math.min(rel(a), rel(b)) + 0.05);
  const lightText = ps.filter((p) => { const c = getComputedStyle(p); return lum(c.color) > lum(c.backgroundColor) && ratio(c.color, c.backgroundColor) >= 4.5; }).length;
  return { total: ps.length, dark, lightText, sample: ps.map((p) => getComputedStyle(p).backgroundColor).filter((v, i, a) => a.indexOf(v) === i).join(" / "), text: ps.map((p) => getComputedStyle(p).color).filter((v, i, a) => a.indexOf(v) === i).join(" / ") };
})()`;

// Children added under elements we recolored must inherit our color, not re-map it (task 4.6).
const INJECT_INHERIT = `(() => {
  const hosts = Array.from(document.querySelectorAll('[data-dp-orig-style]'))
    .filter((e) => e.style.getPropertyValue('color') && e.localName !== 'html' && e.localName !== 'body' && e.getBoundingClientRect().width > 0)
    .slice(0, 20);
  window.__dpInherit = hosts.map((h) => {
    const s = document.createElement('span');
    s.textContent = ' inherit-check';
    h.appendChild(s);
    return [h, s];
  });
  return hosts.length;
})()`;

const CHECK_INHERIT = `window.__dpInherit
  .map(([h, s]) => [getComputedStyle(h).color, getComputedStyle(s).color])
  .filter(([a, b]) => a !== b)
  .map(([a, b]) => a + ' -> ' + b)`;

async function probe(page) {
  try {
    return await page.evaluate(PROBE);
  } catch (e) {
    return null;
  }
}

const LATE_WAIT_MS = 8000;

// Poll until data-dp-applied is set, up to `ms`; returns the probe or null.
async function waitApplied(page, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const info = await probe(page);
    if (info && info.applied) return info;
    await sleep(250);
  }
  return null;
}

async function visit(browser, url, n, { shots, outDir }) {
  // Fresh tab per visit so probes never read the previous document.
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const t0 = Date.now();
  const nav = page.goto(url, { waitUntil: 'load', timeout: 45000 }).catch((e) => e);
  const rows = [];
  for (const target of SHOT_TIMES.slice(0, shots)) {
    const wait = t0 + target - Date.now();
    if (wait > 0) await sleep(wait);
    const at = Date.now() - t0;
    const info = await probe(page);
    let file = `ext-visit${n}-${target}.png`;
    try {
      await page.screenshot({ path: path.join(outDir, file) });
    } catch (e) {
      file = `(screenshot failed: ${e.message})`;
    }
    rows.push({ target, at, info, file });
    console.log(
      `  visit ${n} @${String(target).padStart(4)}ms (actual ${at}ms): applied=${info ? info.applied : 'n/a'} ` +
        `orig-style=${info ? info.styled : 'n/a'} htmlBg=${info ? info.htmlBg : 'n/a'} ttfb=${info ? info.ttfb : 'n/a'}` +
        (info && info.debug ? `\n    debug: ${info.debug}` : ''),
    );
  }
  const res = await nav;
  if (res instanceof Error) console.log(`  visit ${n}: navigation warning: ${res.message}`);
  // A slow page can still be unthemed at the last shot: tell that apart from "never applied".
  const last = rows.length ? rows[rows.length - 1].info : null;
  if (!last || !last.applied) {
    const late = await waitApplied(page, LATE_WAIT_MS);
    console.log(
      late
        ? `  visit ${n}: applied=${late.applied} after ${Date.now() - t0}ms (slow page, not a failure)`
        : `  visit ${n}: NOT applied after ${Date.now() - t0}ms`,
    );
  }
  return { rows, page };
}

// Copy of the extension (no node_modules) whose default site entry has force on and/or whose
// global settings start with a background shift.
export async function forcedCopy(extDir, { force = true, global = 0 } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dp-force-'));
  await cp(extDir, dir, { recursive: true, filter: (src) => !src.includes('node_modules') });
  const file = path.join(dir, 'lib', 'storage.js');
  const src = await readFile(file, 'utf8');
  let out = src;
  if (force) {
    out = out.replace('manualTweaks: {},', 'manualTweaks: { force: true },');
    if (out === src) throw new Error('--force: defaultEntry not found in storage.js');
  }
  if (global) {
    const before = out;
    out = out.replace('return (res && res[SETTINGS_KEY]) || {};', `return (res && res[SETTINGS_KEY]) || { globalBgL: ${Number(global)} };`);
    if (out === before) throw new Error('--global: getSettings not found in storage.js');
  }
  await writeFile(file, out);
  return dir;
}

const MIME = { '.htm': 'text/html', '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.php': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.pdf': 'application/pdf' };

// Minimal static file server on a free localhost port (only files inside root).
export function serveDir(root) {
  const server = http.createServer(async (req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(root, rel);
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function main() {
  const { urls, opts } = parseArgs(process.argv.slice(2));
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless: true,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF[opts.scheme] },
  });
  let failed = false;
  let server = null;
  if (opts.serve) {
    server = await serveDir(opts.serve);
    const base = `http://127.0.0.1:${server.address().port}`;
    for (let i = 0; i < urls.length; i++) if (urls[i].startsWith('/')) urls[i] = base + urls[i];
    console.log(`serving ${opts.serve} at ${base}`);
  }
  const evalSrc = opts.evalFile ? await readFile(opts.evalFile, 'utf8') : null;
  const extDir = opts.force || opts.global ? await forcedCopy(opts.ext, { force: opts.force, global: opts.global }) : opts.ext;
  try {
    if (typeof browser.installExtension !== 'function') throw new Error('browser.installExtension is not available in this puppeteer-core');
    if (opts.force) console.log(`force on (test copy ${extDir})`);
    if (opts.global) console.log(`global bg shift ${opts.global} (test copy ${extDir})`);
    const id = await browser.installExtension(extDir);
    console.log(`extension installed (id ${id})`);
    let first = true;
    for (const url of urls) {
      const outDir = path.join(path.resolve(opts.out), hostDir(url));
      await mkdir(outDir, { recursive: true });
      console.log(url);
      let page = null;
      for (const n of [1, 2]) {
        if (!first) await sleep(1100);
        first = false;
        const prev = page;
        ({ page } = await visit(browser, url, n, { shots: opts.shots, outDir }));
        if (prev) await prev.close();
      }
      if (evalSrc && page) {
        const out = await page.evaluate(evalSrc).catch((e) => ({ error: e.message }));
        console.log(`  eval: ${JSON.stringify(out)}`);
      }
      // Dynamic content on the second (cached) visit.
      if (await probe(page).then((p) => p && p.applied)) {
        await page.evaluate(INJECT);
        await sleep(opts.dynWait);
        const d = await page.evaluate(CHECK_DYN);
        const ok = d.total === 50 && d.dark === d.total && d.lightText === d.total;
        if (!ok) failed = true;
        console.log(`  dynamic: ${ok ? 'PASS' : 'FAIL'} (dark bg ${d.dark}/${d.total}, readable light text ${d.lightText}/${d.total}, sample bg ${d.sample}, text ${d.text})`);
        const hosts = await page.evaluate(INJECT_INHERIT);
        await sleep(opts.dynWait);
        const diff = await page.evaluate(CHECK_INHERIT);
        if (diff.length) failed = true;
        console.log(`  inherit: ${diff.length ? 'FAIL' : 'PASS'} (${hosts - diff.length}/${hosts} children keep the parent's color${diff.length ? '; ' + diff.slice(0, 3).join(', ') : ''})`);
      } else {
        console.log('  dynamic: skipped (extension not applied on this site)');
      }
      if (page) await page.close();
    }
  } finally {
    await browser.close();
    if (server) server.close();
    if (extDir !== opts.ext) await rm(extDir, { recursive: true, force: true }).catch(() => {});
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`ext-check failed: ${err.message}`);
    process.exitCode = 1;
  });
}
