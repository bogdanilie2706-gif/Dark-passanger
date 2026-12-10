// Usage: node sites-check.js [--limit N] [--concurrency 2] [--in sites-candidates.txt] [--out sites.json] [--recheck]
// Verifies that candidate sites have a native dark theme (light vs dark render in system Firefox).
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPage } from './browsers.js';
import { robotsAllows } from './robots.js';
import { parseCandidates, verifyRule, summarize } from './sites-lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DETECT_JS = path.resolve(__dirname, '../extension/lib/detect.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i === -1 ? def : process.argv[i + 1];
}
const limit = Number(arg('--limit', Infinity));
const concurrency = Math.min(3, Math.max(1, Number(arg('--concurrency', 2))));
const inFile = path.resolve(__dirname, arg('--in', 'sites-candidates.txt'));
const outFile = path.resolve(__dirname, arg('--out', 'sites.json'));
const recheck = process.argv.includes('--recheck');

// Per-host gate: page loads on the same host are >= 1.1 s apart.
const hostNext = new Map();
async function gate(host) {
  const now = Date.now();
  const at = Math.max(now, hostNext.get(host) ?? 0);
  hostNext.set(host, at + 1100);
  if (at > now) await sleep(at - now);
}

async function measure(url, scheme, detectSrc) {
  const host = new URL(url).hostname;
  await gate(host);
  const opened = await openPage('firefox', scheme, { width: 1280, height: 800 });
  try {
    const { page } = opened;
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await sleep(1500);
    await page.evaluate(detectSrc);
    const m = await page.evaluate(() => {
      const bg = (el) => (el ? getComputedStyle(el).backgroundColor : '');
      let text = 0;
      for (const el of document.body ? document.body.querySelectorAll('*') : []) {
        let has = false;
        for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) { has = true; break; }
        if (!has) continue;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none') text++;
      }
      return {
        lum: DPDetect.pageLooksDark(document, window).luminance,
        htmlBg: bg(document.documentElement),
        bodyBg: bg(document.body),
        prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
        support: DPDetect.hasDarkSchemeSupport(document),
        textElements: text,
      };
    });
    return { ...m, finalUrl: page.url() };
  } finally {
    await opened.close().catch(() => {});
  }
}

async function checkSite({ url, category }, detectSrc) {
  const base = { url, finalUrl: url, category, verified: false, reason: '', light: null, dark: null, support: null, textElements: 0, checkedAt: new Date().toISOString() };
  try {
    if (!(await robotsAllows(url))) return { ...base, reason: 'robots.txt disallows' };
    const l = await measure(url, 'light', detectSrc);
    const d = await measure(url, 'dark', detectSrc);
    const pick = (m) => ({ lum: +m.lum.toFixed(4), htmlBg: m.htmlBg, bodyBg: m.bodyBg, prefersDark: m.prefersDark });
    const light = pick(l);
    const dark = pick(d);
    const finalUrl = d.finalUrl;
    const v = verifyRule({ url, finalUrl, light, dark });
    return { ...base, finalUrl, ...v, light, dark, support: d.support.supported ? d.support.via : null, textElements: d.textElements };
  } catch (e) {
    return { ...base, reason: 'error: ' + String(e.message).split('\n')[0].slice(0, 160) };
  }
}

const candidates = parseCandidates(await readFile(inFile, 'utf8'));
let records = [];
if (existsSync(outFile) && !recheck) records = JSON.parse(await readFile(outFile, 'utf8'));
const done = new Set(records.map((r) => r.url));
const todo = candidates.filter((c) => !done.has(c.url)).slice(0, limit);
const catOf = new Map(candidates.map((c) => [c.url, c.category]));
const detectSrc = (await readFile(path.resolve(path.dirname(DETECT_JS), 'csscolor.js'), 'utf8')) + ' ;' + (await readFile(DETECT_JS, 'utf8'));
console.log(`${candidates.length} candidates, ${todo.length} to check, concurrency ${concurrency}`);

let saving = Promise.resolve();
const save = () => (saving = saving.then(() => writeFile(outFile, JSON.stringify(records, null, 1))));

let next = 0;
async function worker() {
  while (next < todo.length) {
    const c = todo[next++];
    const r = await checkSite(c, detectSrc);
    records = records.filter((x) => x.url !== r.url);
    records.push(r);
    await save();
    console.log(`${r.verified ? 'OK  ' : 'no  '}\t${r.category}\t${r.url}\t${r.reason}${r.light ? `\tL=${r.light.lum} D=${r.dark.lum}` : ''}`);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
await save();

const inScope = records.filter((r) => catOf.has(r.url));
const s = summarize(inScope);
console.log(`\nTotal ${s.total}, verified ${s.verified}, errors ${s.errors}, robots-skipped ${s.robots}`);
for (const [k, v] of Object.entries(s.byCategory).sort()) console.log(`  ${k}: ${v.verified}/${v.total}`);
