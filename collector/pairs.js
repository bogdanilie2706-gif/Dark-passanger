// Collect (light color, context) -> dark color pairs per element for verified native-dark sites.
// node pairs.js [--limit N] [--concurrency 2] [--browser chromium|firefox] [--out data/pairs.jsonl] [--sites sites.json]
import { readFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import path, { dirname } from 'node:path';
import { openPage } from './browsers.js';
import { robotsAllows } from './robots.js';
import { buildRows, siteHost } from './pairs-lib.js';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const VIEW = { width: 1280, height: 800 };
const MAX_ELEMENTS = 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs inside the page. Returns per-element colors and numeric features (no text content). */
export function collectInPage(max) {
  const opaque = (c) => {
    if (!c || c === 'transparent') return false;
    const m = /^rgba\(([^)]*)\)$/.exec(c);
    if (!m) return true;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    return parts.length < 4 || parseFloat(parts[3]) >= 0.99;
  };
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE', 'BR', 'WBR']);
  const out = [];
  const root = document.documentElement;
  const rs = getComputedStyle(root).backgroundColor;
  const bs = getComputedStyle(document.body).backgroundColor;
  const base = opaque(rs) ? rs : opaque(bs) ? bs : 'rgb(255, 255, 255)';
  function visit(el, path, depth, parentBg, inSvg) {
    if (out.length >= max) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    const myBg = cs.backgroundColor;
    const effBg = opaque(myBg) ? myBg : parentBg;
    const isSvgInner = inSvg && el.tagName.toLowerCase() !== 'svg';
    if (!isSvgInner && cs.visibility !== 'hidden') {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const tag = el.tagName.toLowerCase();
        let hasText = false;
        for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) { hasText = true; break; }
        const bw = parseFloat(cs.borderTopWidth) || 0;
        out.push({
          key: path + (el.id ? '#' + el.id : ''),
          tag,
          isLink: tag === 'a' && el.hasAttribute('href'),
          isButton: tag === 'button' || el.getAttribute('role') === 'button' || (tag === 'input' && ['button', 'submit', 'reset'].includes(el.type)),
          isHeading: /^h[1-6]$/.test(tag),
          isInput: ['input', 'textarea', 'select'].includes(tag),
          bg: myBg,
          color: cs.color,
          border: bw > 0 && cs.borderTopStyle !== 'none' ? cs.borderTopColor : null,
          effBg,
          parentBg,
          x: Math.round(r.left), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height),
          depth,
          fs: parseFloat(cs.fontSize) || 0,
          fw: parseInt(cs.fontWeight, 10) || 400,
          hasText,
        });
      }
    }
    const counts = {};
    for (const c of el.children) {
      if (SKIP.has(c.tagName)) continue;
      const t = c.tagName.toLowerCase();
      counts[t] = (counts[t] || 0) + 1;
      visit(c, `${path}>${t}[${counts[t]}]`, depth + 1, effBg, inSvg || t === 'svg');
    }
  }
  visit(document.body, 'body', 0, base, false);
  return out;
}

const hostGate = new Map(); // host -> promise chain; >= 1 s between page loads per host
function gate(host) {
  const prev = hostGate.get(host) || Promise.resolve();
  const next = prev.then(() => sleep(1000));
  hostGate.set(host, next);
  return prev;
}

async function render(browser, scheme, url, host) {
  const { page, close } = await openPage(browser, scheme, VIEW);
  try {
    await gate(host);
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await sleep(1500);
    return await page.evaluate(collectInPage, MAX_ELEMENTS);
  } finally {
    await close().catch(() => {});
  }
}

export async function readSites(file) {
  for (let i = 0; i < 5; i++) {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      if (i === 4) throw e;
      await sleep(2000);
    }
  }
}

function doneUrls(out) {
  if (!existsSync(out)) return new Set();
  const s = new Set();
  for (const l of readFileSync(out, 'utf8').split('\n')) {
    if (!l.startsWith('{"meta"')) continue;
    try { s.add(JSON.parse(l).url); } catch { /* partial line */ }
  }
  return s;
}

async function main() {
  const browser = opt('browser', 'chromium');
  const out = opt('out', 'data/pairs.jsonl');
  const limit = +opt('limit', 0) || Infinity;
  const conc = +opt('concurrency', 2);
  mkdirSync(dirname(out), { recursive: true });
  const done = doneUrls(out);
  const todo = (await readSites(opt('sites', 'sites.json'))).filter((s) => s.verified && !done.has(s.url)).slice(0, limit);
  console.log(`${todo.length} sites to process (${done.size} already done), browser ${browser}`);
  let i = 0;
  const worker = async () => {
    while (i < todo.length) {
      const s = todo[i++];
      const target = s.finalUrl || s.url;
      const site = siteHost(s.url);
      const meta = { meta: true, site, url: s.url, category: s.category, browser, at: new Date().toISOString() };
      try {
        if (!(await robotsAllows(target))) {
          appendFileSync(out, JSON.stringify({ ...meta, skipped: 'robots' }) + '\n');
          console.log(`skip (robots) ${site}`);
          continue;
        }
        const light = await render(browser, 'light', target, site);
        const dark = await render(browser, 'dark', target, site);
        const b = buildRows(site, s.category, light, dark, VIEW);
        const lines = b.rows.map((r) => JSON.stringify(r));
        lines.push(JSON.stringify({ ...meta, lightTotal: b.total, darkTotal: b.darkTotal, matched: b.matched, rows: b.rows.length }));
        appendFileSync(out, lines.join('\n') + '\n');
        console.log(`${site}: ${b.matched}/${b.total} matched (dark ${b.darkTotal}), ${b.rows.length} rows`);
      } catch (e) {
        console.error(`FAIL ${site}: ${e.message.split('\n')[0]}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, conc) }, worker));
}

if (process.argv[1] && path.basename(process.argv[1]) === 'pairs.js') await main();
