// Screenshots for the morning report (Firefox only, 1280x800 viewport shots).
// Usage: node report-shots.js [--only host,host] [--url exact-address] [--out out/report] [--sites other-sites.json] [--dp-only]
// (--sites: same shape as report-sites.json, e.g. a quality-sweep batch; --dp-only: only the
// extension shots, e.g. to redo them after a failed launch; meta.json then lists only dp.png)
// Per site (out/report/<hostDir>/): light.png, dp.png (with the real extension, 2nd visit),
// baseline.png (rule-based theme), darkreader.png, and for ownDark sites also real-dark.png; plus meta.json
// (failed: {file: reason} for frames that could not be taken).
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { pageChallenge } from './challenge.js';
import { hideConsent } from './consent.js';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPage, findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { robotsAllows } from './robots.js';
import { hostDir } from './render.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const LIB_DIR = path.join(here, '..', 'extension', 'lib');
const require = createRequire(import.meta.url);
const EXT_DIR = path.join(here, '..', 'extension');
const VIEW = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// >= 1.1 s between page loads of the same host.
const lastLoad = new Map();
async function gap(url) {
  const host = new URL(url).hostname;
  const wait = (lastLoad.get(host) || 0) + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastLoad.set(host, Date.now());
}
async function load(page, url) {
  await gap(url);
  return page.goto(url, { waitUntil: 'load', timeout: 45000 }).catch((e) => { console.log(`    load warning: ${e.message}`); return null; });
}

// Visit a site; on a bot/human check mark it skipped (0.4e) and stop: never solve or retry.
async function loadChecked(page, s) {
  if (s.challenge) throw new Error(`skipped: bot check (${s.challenge})`);
  const res = await load(page, s.url);
  const why = await pageChallenge(page, res);
  if (why) {
    s.challenge = why;
    s.meta.skipped = `bot check: ${why}`;
    console.log(`  ${s.host}: SKIP, bot check (${why})`);
    throw new Error(`skipped: bot check (${why})`);
  }
  return res;
}

// 0.4h (khanacademy light shot was a blank skeleton): before a shot, wait until the first screen
// has real content: visible text or loaded images, no visible spinner/skeleton/aria-busy element,
// and the same content on two polls in a row. In-page probe, works with Playwright and puppeteer.
export const RENDER_PROBE = () => {
  const vh = innerHeight;
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > vh) return false; const c = getComputedStyle(e); return c.visibility !== 'hidden' && c.display !== 'none' && Number(c.opacity) > 0.05; };
  const busy = Array.from(document.querySelectorAll('[aria-busy="true"], [role="progressbar"], [class*="skeleton" i], [class*="spinner" i], [class*="loading" i], [class*="placeholder-glow" i]')).filter(vis).length;
  let text = 0;
  const w = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n && text < 2000; n = w.nextNode()) {
    const t = n.textContent.trim();
    if (!t || !n.parentElement || !vis(n.parentElement)) continue;
    text += t.length;
  }
  const imgs = Array.from(document.images).filter((i) => i.complete && i.naturalWidth > 0 && vis(i)).length;
  return { text, imgs, busy, sig: text + ':' + imgs + ':' + document.querySelectorAll('body *').length };
};

/** Pure: is a probe result (and the previous one) a rendered, settled page? Returns a reason or ''. */
export function notRenderedWhy(p, prev) {
  if (!p) return 'no probe';
  if (p.text < 80 && p.imgs === 0) return 'blank first screen';
  if (p.busy > 0) return `${p.busy} spinner/skeleton visible`;
  if (!prev || prev.sig !== p.sig) return 'still changing';
  return '';
}

/** Poll RENDER_PROBE every 500 ms up to `ms`; '' when rendered, else the last reason. */
export async function waitRendered(page, ms) {
  const end = Date.now() + ms;
  let prev = null;
  let why = 'timeout';
  while (Date.now() < end) {
    const p = await page.evaluate(RENDER_PROBE).catch(() => null);
    why = notRenderedWhy(p, prev);
    if (!why) return '';
    prev = p;
    await sleep(500);
  }
  return why;
}

export function parseArgs(argv) {
  const o = { only: null, out: path.join(here, 'out', 'report'), sites: path.join(here, 'report-sites.json') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--only') o.only = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    else if (argv[i] === '--url') o.url = argv[++i];
    else if (argv[i] === '--out') o.out = path.resolve(argv[++i]);
    else if (argv[i] === '--sites') o.sites = path.resolve(argv[++i]);
    else if (argv[i] === '--dp-only') o.dpOnly = true;
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  return o;
}

export function selectSites(cfg, only) {
  const all = [...(cfg.noDark || []).map((e) => ({ ...e, group: 'noDark' })), ...(cfg.ownDark || []).map((e) => ({ ...e, group: 'ownDark' }))];
  return all.map((s) => ({ ...s, host: new URL(s.url).hostname })).filter((s) => !only || only.some((h) => s.host.toLowerCase().includes(h)));
}

async function shotsWithPlainBrowser(scheme, sites, run) {
  const { page, close } = await openPage('firefox', scheme, VIEW);
  try { for (const s of sites) await run(page, s); } finally { await close().catch(() => {}); }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = JSON.parse(await readFile(opts.sites, 'utf8'));
  let sites = selectSites(cfg, opts.only).filter((s) => !opts.url || s.url === opts.url);
    for (const s of sites) {
    s.dir = path.join(opts.out, hostDir(s.url));
    s.meta = { url: s.url, label: s.label || '', host: s.host, group: s.group, applied: null, shots: [], failed: {}, at: new Date().toISOString() };
    s.errors = [];
    await mkdir(s.dir, { recursive: true });
    s.ok = await robotsAllows(s.url).catch(() => true);
    if (!s.ok) s.errors.push('robots.txt disallows');
  }
  sites = sites.filter((s) => s.ok || (console.log(`${s.host}: SKIP (robots.txt)`), false));
  const shot = async (s, page, file) => {
    // Wait for real content; one longer second try ("retake"), then shoot anyway and flag it.
    let why = await waitRendered(page, 12000);
    if (why) why = await waitRendered(page, 15000);
    if (why) {
      s.meta.notRendered = { ...(s.meta.notRendered || {}), [file]: why };
      console.log(`  ${s.host} ${file}: not fully rendered (${why})`);
    }
    const hidden = await hideConsent(page); // 0.4f: CSS only, nothing clicked
    if (hidden.length && !s.meta.consentHidden) s.meta.consentHidden = hidden.slice(0, 5);
    await page.screenshot({ path: path.join(s.dir, file) });
    s.meta.shots.push(file);
  };
  const guard = (s, file, fn) => fn().catch((e) => { const r = String(e.message).split('\n')[0].slice(0, 120); s.meta.failed[file] = r; s.errors.push(`${file}: ${r}`); console.log(`  ${s.host} ${file} failed: ${r}`); });

  // 1. light scheme, no extension: light.png, baseline.png, darkreader.png.
  const libSrc = [];
  for (const f of ['csscolor.js', 'detect.js', 'color.js', 'baseline.js', 'apply.js']) libSrc.push(await readFile(path.join(LIB_DIR, f), 'utf8'));
  const drSrc = await readFile(require.resolve('darkreader/darkreader.js'), 'utf8');
  if (!opts.dpOnly) await shotsWithPlainBrowser('light', sites, async (page, s) => {
    await guard(s, 'light.png', async () => { await loadChecked(page, s); await sleep(1500); await shot(s, page, 'light.png'); });
    await guard(s, 'baseline.png', async () => {
      await loadChecked(page, s);
      await sleep(1500);
      for (const src of libSrc) await page.evaluate(src);
      await page.evaluate('DPApply.applyBaseline(document, window)');
      await sleep(1000);
      await shot(s, page, 'baseline.png');
    });
    await guard(s, 'darkreader.png', async () => {
      await loadChecked(page, s);
      await sleep(1500);
      await page.evaluate(`(() => { const d = window.define; window.define = undefined; try { ${drSrc}
; } finally { window.define = d; } DarkReader.setFetchMethod(window.fetch); DarkReader.enable({ brightness: 100, contrast: 100, sepia: 0 }); })()`);
      await sleep(2500);
      await shot(s, page, 'darkreader.png');
    });
  });
  // 2. dark scheme, no extension: real-dark.png.
  const own = opts.dpOnly ? [] : sites.filter((s) => s.group === 'ownDark');
  if (own.length) {
    await shotsWithPlainBrowser('dark', own, (page, s) => guard(s, 'real-dark.png', async () => { await loadChecked(page, s); await sleep(1500); await shot(s, page, 'real-dark.png'); }));
  }
  // 3. extension, light scheme: two visits per site.
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ timeout: 120000,
    browser: 'firefox', executablePath: findFirefox(), headless: true,
    protocolTimeout: 180000, // a slow first session on a busy machine (low free RAM)
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light },
  });
  try {
    await browser.installExtension(EXT_DIR);
    for (const s of sites) {
      await guard(s, 'dp.png', async () => {
        let page = await browser.newPage();
        await page.setViewport(VIEW);
        await loadChecked(page, s);
        await sleep(3500);
        await page.close();
        await sleep(1200);
        page = await browser.newPage();
        await page.setViewport(VIEW);
        await loadChecked(page, s);
        await sleep(4000);
        s.meta.applied = await page.evaluate(() => document.documentElement.getAttribute('data-dp-applied')).catch(() => null);
        await shot(s, page, 'dp.png');
        await page.close();
      });
    }
  } finally {
    await browser.close().catch(() => {});
  }
  for (const s of sites) {
    s.meta.at = new Date().toISOString();
    await writeFile(path.join(s.dir, 'meta.json'), JSON.stringify(s.meta, null, 2));
    console.log(`${s.host} [${s.group}]: applied=${s.meta.applied} shots=${s.meta.shots.join(',') || 'none'}${s.errors.length ? ' errors=' + s.errors.join('; ') : ''}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`report-shots failed: ${e.message}`); process.exitCode = 1; });
}
