// Forced theme on sites with their own dark theme (4.114): with a dark browser preference the result
// must look like our theme of the light page. Loads each site twice with the popup's force switch on,
// preferring light and preferring dark, and compares the two.
// Usage: node force-check.mjs <url>... [--out dir] [--limit 5]
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { hideConsent } from './consent.js';
import { forcedCopy } from './ext-check.js';
import { hostDir } from './render.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args.splice(i, 2)[1] : d; };
const out = path.resolve(opt('out', path.join(here, 'out', 'force')));
const limit = Number(opt('limit', 5)); // % of texts that may differ in color
if (!args.length) throw new Error('Usage: node force-check.mjs <url>... [--out dir] [--limit 5]');
await mkdir(out, { recursive: true });

// Colors of the visible texts by their path in the page, plus what the page says about itself.
const READ = () => {
  const texts = {};
  const pathOf = (e) => { let s = ''; for (let p = e; p && p !== document.body; p = p.parentElement) s = `/${p.localName}${[...p.parentElement.children].indexOf(p)}${s}`; return s; };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const e = n.parentElement;
    if (!n.textContent.trim() || e.closest('script,style,noscript,template') || !e.getClientRects().length) continue;
    texts[pathOf(e)] = getComputedStyle(e).color;
  }
  const h = document.documentElement;
  return { texts, bg: [getComputedStyle(document.body).backgroundColor, getComputedStyle(h).backgroundColor], applied: h.getAttribute('data-dp-applied'), cls: h.className, theme: h.dataset.theme || h.dataset.colorMode || '' };
};
const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);

const ext = await forcedCopy(path.join(here, '..', 'extension'));
const seen = {};
try {
  for (const scheme of ['light', 'dark']) {
    const browser = await puppeteer.launch({
      browser: 'firefox', executablePath: findFirefox(), headless: true,
      extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF[scheme] },
    });
    try {
      await browser.installExtension(ext);
      for (const url of args) {
        try {
          let page;
          for (let visit = 1; visit <= 2; visit++) { // the second visit uses the learned theme
            if (page) await page.close();
            page = await browser.newPage();
            await page.setViewport({ width: 1280, height: 900 });
            await page.goto(url, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
            await page.waitForFunction((v) => document.documentElement.hasAttribute('data-dp-settled') && (v === 1 || document.documentElement.getAttribute('data-dp-applied') === 'model'), { timeout: 20000 }, visit).catch(() => {});
            await new Promise((r) => setTimeout(r, 1500)); // late sheets and the learned theme being saved
          }
          await hideConsent(page).catch(() => {});
          (seen[url] ||= {})[scheme] = await page.evaluate(READ);
          await page.screenshot({ path: path.join(out, `${hostDir(url)}-${scheme}.png`) });
          await page.close();
        } catch (e) { console.log(`${url} (${scheme}): ${e.message}`); }
      }
    } finally { await browser.close().catch(() => {}); }
  }
} finally { await rm(ext, { recursive: true, force: true }).catch(() => {}); }

let bad = 0;
for (const url of args) {
  const { light, dark } = seen[url] || {};
  if (!light || !dark) { bad++; console.log(`MISSING ${url}`); continue; }
  const keys = Object.keys(light.texts).filter((k) => dark.texts[k]);
  const diff = keys.filter((k) => { const a = rgb(light.texts[k]); return rgb(dark.texts[k]).some((v, i) => Math.abs(v - a[i]) > 12); });
  const share = keys.length ? (100 * diff.length) / keys.length : 100;
  const ok = share <= limit && light.bg.join() === dark.bg.join();
  if (!ok) bad++;
  console.log(`${ok ? 'SAME  ' : 'DIFFER'} ${url}  ${share.toFixed(1)}% of ${keys.length} texts differ | bg ${light.bg} vs ${dark.bg} | applied ${light.applied}/${dark.applied} | class "${light.cls.slice(0, 40)}" vs "${dark.cls.slice(0, 40)}" theme ${light.theme}/${dark.theme}`);
}
if (bad) process.exitCode = 1;
