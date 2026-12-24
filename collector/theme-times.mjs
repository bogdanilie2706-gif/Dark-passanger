// When does a visitor see the final theme? Milliseconds from the start of the visit until our cover goes (data-dp-settled),
// and from the moment the page is parsed, for two versions of the extension in turns. (4.163)
// node theme-times.mjs <url>... --ref <git revision | extension folder> [--rounds 3] [--ext dir] [--scheme light]
// Live pages differ from visit to visit: compare medians, run it alone and on AC power.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args.splice(i, 2)[1] : d; };
const rounds = Number(opt('rounds', 3));
const scheme = opt('scheme', 'light');
const now = path.resolve(opt('ext', path.join(here, '..', 'extension')));
const ref = opt('ref', null);
const tmp = mkdtempSync(path.join(os.tmpdir(), 'dp-times-'));
const versions = [['new', now]];
if (ref && existsSync(ref)) versions.unshift(['old', path.resolve(ref)]);
else if (ref) {
  execFileSync('git', ['-C', path.join(here, '..'), 'archive', '-o', path.join(tmp, 'ref.zip'), ref, 'extension']);
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${path.join(tmp, 'ref.zip')}' -DestinationPath '${tmp}'`]);
  versions.unshift(['old', path.join(tmp, 'extension')]);
}
const median = (l) => { const s = l.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? Math.round(s[s.length >> 1]) : null; };
const WATCH = () => {
  if (window !== top) return;
  const w = window.__t = { settled: null };
  new MutationObserver(() => { if (w.settled === null && document.documentElement && document.documentElement.hasAttribute('data-dp-settled')) w.settled = performance.now(); })
    .observe(document, { attributes: true, subtree: true, attributeFilter: ['data-dp-settled'] });
};
async function run(ext, url) {
  const browser = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF[scheme] } });
  const out = [];
  try {
    await browser.installExtension(ext);
    for (let v = 0; v < 2; v++) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 800 });
      await page.evaluateOnNewDocument(WATCH);
      page.goto(url, { waitUntil: 'load', timeout: 30000 }).catch(() => {});
      let r = null;
      for (const end = Date.now() + 15000; Date.now() < end;) {
        await new Promise((ok) => setTimeout(ok, 250));
        r = await page.evaluate(() => ({ settled: window.__t && window.__t.settled, dcl: performance.timing.domContentLoadedEventStart - performance.timing.navigationStart })).catch(() => null);
        if (r && r.settled && r.dcl > 0) break;
      }
      out.push(r && r.settled ? r : { settled: null, dcl: null });
      await new Promise((ok) => setTimeout(ok, 1500));
      await page.close();
    }
  } finally { await browser.close().catch(() => {}); }
  return out;
}
try {
  for (const url of args) {
    const got = Object.fromEntries(versions.map(([n]) => [n, []]));
    for (let i = 0; i < rounds; i++) for (const [n, dir] of i % 2 ? [...versions].reverse() : versions) {
      const r = await run(dir, url);
      got[n].push(r);
      console.log(`  round ${i + 1} ${n}: ${r.map((x) => (x.settled === null ? '-' : `${Math.round(x.settled)} (parsed ${x.dcl})`)).join(', ')}`);
    }
    for (const [n] of versions) {
      const col = (v, f) => got[n].map((r) => f(r[v]));
      const text = [0, 1].map((v) => `${v ? 'later' : 'first'} visit: theme at ${median(col(v, (r) => r.settled))} ms, ${median(col(v, (r) => (r.settled === null ? null : r.settled - r.dcl)))} after parsing [${col(v, (r) => (r.settled === null ? '-' : Math.round(r.settled - r.dcl))).join(' ')}]`);
      console.log(`${url} ${n}: ${text.join(' | ')}`);
    }
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
