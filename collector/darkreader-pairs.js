// Dark Reader comparison data (task 5.1b): for each hold-out test site, render light, then enable
// Dark Reader (npm `darkreader`, default dynamic theme) in the same page, and render the site's
// own dark theme; match elements by key across the three. Output rows like pairs.jsonl plus
// `darkreader` (Dark Reader's color) and `darkreaderBg` (its effective bg behind the element).
// node darkreader-pairs.js [--split ../model/data/split.json] [--out ../eval/data/darkreader-pairs.jsonl]
//                          [--browser chromium|firefox] [--limit N]
import { readFileSync, appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { openPage } from './browsers.js';
import { robotsAllows } from './robots.js';
import { collectInPage, readSites } from './pairs.js';
import { contextOf, parseColor, siteHost } from './pairs-lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const VIEW = { width: 1280, height: 800 };
const MAX = 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const uniqByKey = (list) => {
  const map = new Map();
  const dup = new Set();
  for (const e of list) (map.has(e.key) ? dup.add(e.key) : map.set(e.key, e));
  for (const k of dup) map.delete(k);
  return map;
};

/** Rows for elements present (uniquely) in all three renders. */
export function buildDrRows(site, category, light, dr, dark, viewport = VIEW) {
  const L = uniqByKey(light);
  const R = uniqByKey(dr);
  const D = uniqByKey(dark);
  const rows = [];
  for (const [k, l] of L) {
    const r = R.get(k);
    const d = D.get(k);
    if (!r || !d) continue;
    const ctx = contextOf(l, viewport);
    const add = (prop, lc, rc, dc, rbg) => {
      const a = parseColor(lc);
      const b = parseColor(dc);
      const c = parseColor(rc);
      if (!a || !b || !c || (a[3] === 0 && b[3] === 0)) return;
      rows.push({ site, category, prop, light: a, dark: b, darkreader: c, darkreaderBg: parseColor(rbg), ctx });
    };
    add('bg', l.bg, r.bg, d.bg, r.effBg);
    if (l.hasText) add(l.isLink ? 'link' : 'text', l.color, r.color, d.color, r.effBg);
    if (l.border && d.border && r.border) add('border', l.border, r.border, d.border, r.effBg);
  }
  return rows;
}

async function render(browserName, scheme, url, withDarkReader) {
  const { page, close } = await openPage(browserName, scheme, VIEW);
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await sleep(1500);
    const light = await page.evaluate(collectInPage, MAX);
    if (!withDarkReader) return { light };
    const src = readFileSync(require.resolve('darkreader/darkreader.js'), 'utf8');
    // Hide AMD `define` while loading: on pages with an AMD loader the UMD bundle registers as a module, not a global.
    await page.evaluate(`(() => { const d = window.define; window.define = undefined; try { ${src}\n; } finally { window.define = d; } DarkReader.setFetchMethod(window.fetch); DarkReader.enable({ brightness: 100, contrast: 100, sepia: 0 }); })()`);
    await sleep(2500);
    const dr = await page.evaluate(collectInPage, MAX);
    const active = await page.evaluate(() => !!document.querySelector('style.darkreader'));
    return { light, dr, active };
  } finally {
    await close().catch(() => {});
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
  const browserName = opt('browser', 'chromium'); // pairs.jsonl was collected with chromium
  const out = opt('out', path.join(__dirname, '..', 'eval', 'data', 'darkreader-pairs.jsonl'));
  const split = JSON.parse(readFileSync(opt('split', path.join(__dirname, '..', 'model', 'data', 'split.json')), 'utf8')).sites;
  const limit = +opt('limit', 0) || Infinity;
  const only = opt('only', '') ? new Set(opt('only', '').split(',')) : null; // e.g. --only a.com,b.org (appends)
  const seen = new Set();
  const todo = (await readSites(path.join(__dirname, 'sites.json')))
    .filter((s) => s.verified && split[siteHost(s.url)]?.split === 'test')
    .filter((s) => (seen.has(siteHost(s.url)) ? false : seen.add(siteHost(s.url)))) // one page per site
    .filter((s) => !only || only.has(siteHost(s.url)))
    .slice(0, limit);
  mkdirSync(path.dirname(out), { recursive: true });
  if (!only) writeFileSync(out, '');
  console.log(`${todo.length} test sites, browser ${browserName}`);
  for (const s of todo) {
    const site = siteHost(s.url);
    const url = s.finalUrl || s.url;
    try {
      if (!(await robotsAllows(url))) {
        console.log(`skip (robots) ${site}`);
        continue;
      }
      const a = await render(browserName, 'light', url, true);
      await sleep(1000);
      const b = await render(browserName, 'dark', url, false);
      const rows = buildDrRows(site, s.category, a.light, a.dr, b.light);
      if (rows.length) appendFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
      console.log(`${site}: ${rows.length} rows${a.active ? '' : ' (Dark Reader style not found!)'}`);
    } catch (e) {
      console.error(`FAIL ${site}: ${e.message.split('\n')[0]}`);
    }
    await sleep(1000);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
