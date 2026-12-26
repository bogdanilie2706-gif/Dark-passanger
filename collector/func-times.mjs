// How long do our own functions take while a page opens and while it scrolls? (Firefox, a timed temp copy of the extension)
// With --slow it also lists the frames over 100 ms and our calls inside them.
// With --causes it lists every pass while the page opens and scrolls: elements read, how many of them again, and the changes that queued them (WHOLE PAGE / SHEET: who asked).
// node func-times.mjs <url>... [--slow] [--causes] [--ext dir] [--names a,b|all] [--top 9] [--visits 2]   times are inclusive (a function counts what it calls)
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import os from 'node:os';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const args = process.argv.slice(2).filter((a) => a !== '--slow' && a !== '--causes');
const causes = process.argv.includes('--causes');
const listSlow = process.argv.includes('--slow');
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args.splice(i, 2)[1]; };
const ext = path.resolve(opt('ext', '../extension'));
const visits = Number(opt('visits', 1));
const top = Number(opt('top', 9));
let names = opt('names', 'flush,expandRoots,splitBatch,parkHidden,parkBoxes,applyToElements,watchImages,applyIconSlice,readImageBox,applyIconToImage,dimWhiteBoxImage,unblendImage,recolorIcon,checkCrossOriginIcon,applyBgLogos,drainRecords,routeRecords,pseudoIndexFor,colorRuleIndexFor,classIndexFor,stylesheetsPending,onOpened,watchHosts,observeAll,withOriginalLook,withoutTransitions,recolor,applyBaseline').split(',');
const dir = await mkdtemp(path.join(os.tmpdir(), 'dp-func-'));
await cp(ext, dir, { recursive: true, filter: (f) => !/node_modules|[\\/]test$/.test(f) });
const file = path.join(dir, 'lib', 'apply.js');
let src = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
if (names[0] === 'all') names = [...src.matchAll(/\n {2}function (\w+)\(/g)].map((m) => m[1]);
const missing = [];
for (const n of names) {
  const re = new RegExp(`(\\n\\s*)function ${n}\\(`);
  if (!re.test(src)) { missing.push(n); continue; }
  src = src.replace(re, `$1function ${n}(...x) { const t = performance.now(); try { return ${n}__(...x); } finally { DPPROF('${n}', performance.now() - t); } }$1function ${n}__(`);
}
if (missing.length) console.log(`not found: ${missing.join(', ')}`);
src = `const DPP = {}; DPP.log = []; DPP.log.passes = []; let DPT = 0; function DPPROF(n, ms) { const k = (window.scrollY > 0 ? 'scroll ' : 'opening ') + n; const p = DPP[k] || (DPP[k] = [0, 0, 0]); p[0]++; p[1] += ms; if (ms > 8) DPP.log.push([Math.round(performance.now() - ms), Math.round(ms), n]); if (ms > p[2]) p[2] = ms; if (!DPT) DPT = setTimeout(() => { DPT = 0; document.documentElement.setAttribute('data-dp-prof', JSON.stringify({ ...DPP, passes: DPP.log.passes })); }, 400); }\n` + src;
if (causes) {
  const swap = (from, to) => { if (!src.includes(from)) throw new Error('--causes: apply.js has changed: ' + from); src = src.replace(from, () => to); };
  swap('stats = applyToElements(a.doc, a.win, split.batch);', `const again = split.batch.filter((el) => st.effBg.has(el)).length; const t = performance.now(); stats = applyToElements(a.doc, a.win, split.batch);
        DPP.log.passes.push([Math.round(t), Math.round(performance.now() - t), split.batch.length, again, split.rest.length, roots.length, roots.slice(0, 4).map(DPNAME).join(' '), Object.entries(DPREC).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, n]) => n + 'x ' + k).join(' ; ')]); DPREC = {};`);
  swap('if (active !== a) return;\n      routeRecords(a, records);', `if (active !== a) return;
      for (const r of records) { const k = r.type === 'childList' ? 'add to ' + DPNAME(r.target) + ' ' + Array.from(r.addedNodes).slice(0, 2).map(DPNAME).join('+') : r.attributeName + ' ' + DPNAME(r.target) + ' ' + String(r.oldValue).slice(-70) + ' -> ' + String(r.target.getAttribute(r.attributeName)).slice(-70); DPREC[k] = (DPREC[k] || 0) + 1; }
      routeRecords(a, records);`);
  swap('function markRootDirty(a) {', `function markRootDirty(a) { DPREC['WHOLE PAGE asked by ' + new Error().stack.split('\\n').slice(1, 3).map((l) => l.split('@')[0]).join(' < ')] = 1e6;`);
  swap('const targets = sheetTargets(a.doc, sheet);', `const targets = sheetTargets(a.doc, sheet); DPREC['SHEET reaches ' + (targets ? targets.length : 'ALL') + ' ' + (sheet && sheet.ownerNode ? DPNAME(sheet.ownerNode) + ' ' + (sheet.href || String(sheet.ownerNode.textContent).slice(0, 80)) : sheet)] = 1e5 + (targets ? targets.length : 9e4);`);
  swap('const moved = now.filter((el, i) => look(el) !== before[i]);', `const moved = now.filter((el, i) => look(el) !== before[i]); const texts = now.flatMap((el, i) => { const l = look(el); return l === before[i] ? [] : [DPNAME(el) + ' ' + before[i].slice(0, 260) + ' => ' + l.slice(0, 260)]; });
    DPREC['SAMPLE of ' + now.length + ': ' + moved.length + ' changed; ' + texts.slice(0, 3).join(' ## ')] = 9e6;`);
  src = 'let DPREC = {}; const DPNAME = (e) => e.nodeType === 1 ? e.localName + (e.getAttribute("class") ? "." + e.getAttribute("class").trim().split(/\\s+/)[0] : "") + "<" + e.getElementsByTagName("*").length + ">" : "#";\n' + src;
}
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
        const passes = got.passes || [];
        delete got.passes;
        if (causes) for (const [at, ms, size, again, left, roots, what, why] of passes) console.log(`  pass at ${at}: ${ms} ms, ${size} elements (${again} again, ${left} left), ${roots} roots: ${what}\n      ${why}`);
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
