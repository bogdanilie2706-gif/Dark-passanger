// How long do our own functions take while a page opens and while it scrolls? (Firefox, a timed temp copy of the extension)
// With --slow it also lists the frames over 100 ms and our calls inside them.
// node func-times.mjs <url>... [--slow] [--ext dir] [--names a,b|all] [--top 9] [--visits 2]   times are inclusive (a function counts what it calls)
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import os from 'node:os';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const args = process.argv.slice(2).filter((a) => a !== '--slow');
const listSlow = process.argv.includes('--slow');
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const ext = path.resolve(opt('ext', '../extension'));
const visits = Number(opt('visits', 1));
const top = Number(opt('top', 9));
let names = opt('names', 'flush,expandRoots,splitBatch,parkHidden,parkBoxes,applyToElements,watchImages,applyIconSlice,readImageBox,applyIconToImage,dimWhiteBoxImage,unblendImage,recolorIcon,checkCrossOriginIcon,applyBgLogos,drainRecords,routeRecords,pseudoIndexFor,colorRuleIndexFor,classIndexFor,stylesheetsPending,onOpened,watchHosts,observeAll,withOriginalLook,withoutTransitions,recolor,applyBaseline').split(',');
const dir = await mkdtemp(path.join(os.tmpdir(), 'dp-func-'));
await cp(ext, dir, { recursive: true, filter: (f) => !/node_modules|[\\/]test$/.test(f) });
const file = path.join(dir, 'lib', 'apply.js');
let src = await readFile(file, 'utf8');
if (names[0] === 'all') names = [...src.matchAll(/\n {2}function (\w+)\(/g)].map((m) => m[1]);
const missing = [];
for (const n of names) {
  const re = new RegExp(`(\\n\\s*)function ${n}\\(`);
  if (!re.test(src)) { missing.push(n); continue; }
  src = src.replace(re, `$1function ${n}(...x) { const t = performance.now(); try { return ${n}__(...x); } finally { DPPROF('${n}', performance.now() - t); } }$1function ${n}__(`);
}
if (missing.length) console.log(`not found: ${missing.join(', ')}`);
src = `const DPP = {}; DPP.log = []; let DPT = 0; function DPPROF(n, ms) { const k = (window.scrollY > 0 ? 'scroll ' : 'opening ') + n; const p = DPP[k] || (DPP[k] = [0, 0, 0]); p[0]++; p[1] += ms; if (ms > 8) DPP.log.push([Math.round(performance.now() - ms), Math.round(ms), n]); if (ms > p[2]) p[2] = ms; if (!DPT) DPT = setTimeout(() => { DPT = 0; document.documentElement.setAttribute('data-dp-prof', JSON.stringify(DPP)); }, 400); }\n` + src;
await writeFile(file, src);
try {
  for (const url of args) {
    const browser = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 90000, extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light } });
    try {
      await browser.installExtension(dir);
      for (let v = 1; v <= visits; v++) {
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 800 });
        await page.evaluateOnNewDocument(() => {
          const slow = window.__slow = [];
          let last = 0;
          const tick = () => { requestAnimationFrame(tick); const now = performance.now(); if (last && now - last > 100) slow.push([Math.round(last), Math.round(now - last), Math.round(scrollY)]); last = now; };
          tick();
        });
        await page.goto(url, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
        await page.evaluate(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          await sleep(2500);
          for (let i = 0; i < 24; i++) { scrollBy(0, innerHeight / 4); await sleep(250); }
          await sleep(1500);
        });
        const got = JSON.parse(await page.evaluate(() => document.documentElement.getAttribute('data-dp-prof')) || '{}');
        console.log(`${url} visit ${v}`);
        const log = got.log || [];
        delete got.log;
        if (listSlow) for (const [at, ms, y] of await page.evaluate(() => window.__slow)) {
          console.log(`  slow frame at ${at}, ${ms} ms, scrolled ${y}: ${log.filter(([t, d]) => t < at + ms && t + d > at).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([, d, n]) => `${n} ${d}`).join(', ') || 'none of ours'}`);
        }
        for (const part of ['opening', 'scroll']) {
          const rows = Object.entries(got).filter(([k]) => k.startsWith(part)).sort((a, b) => b[1][1] - a[1][1]).slice(0, top);
          console.log(`  ${part}: ${rows.map(([k, r]) => `${k.split(' ')[1]} ${Math.round(r[1])}/${r[0]} (max ${Math.round(r[2])})`).join(', ')}`);
        }
        await page.close();
      }
    } finally { await browser.close(); }
  }
} finally { await rm(dir, { recursive: true, force: true }); }
