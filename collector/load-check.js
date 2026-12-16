// Cost of the extension while a page loads and scrolls (4.104), in the system Firefox.
// Usage: node load-check.js <url>... [--slow] [--mode off|on|both] [--visit first|cached|both] [--window 20]
//        [--scroll 10] [--ext dir] [--json out.json]
// For each page and mode: CPU seconds of all browser processes in a fixed window from navigation, DOMContentLoaded
// and load times, style-attribute writes per phase (a page-side observer: on - off = ours), "theme final" (last
// style write before the scroll), elements in the first screen whose colors change between load+1 s and the end
// of the window (late restyling the owner sees), our callback time (collector/perf-probe.js), then a 10 s
// scripted scroll: fps, slow frames, CPU, our time and style writes during it.
// --slow pins Firefox to one logical CPU from launch (child processes inherit it), like a slow laptop.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';
import { instrument } from './perf-check.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (cmd) => execFileSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();
const tree = (pid) => `$all = Get-CimInstance Win32_Process -Filter "Name='firefox.exe'"; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId }).ProcessId | Where-Object { $_ } | Select-Object -Unique) } while ($ids.Count -gt $n); $p = Get-Process -Id $ids -ErrorAction SilentlyContinue;`;
const cpuSeconds = (pid) => Number(ps(`${tree(pid)} [string]::Format([Globalization.CultureInfo]::InvariantCulture, '{0}', ($p | Measure-Object CPU -Sum).Sum)`));
const pinToOneCpu = (pid) => ps(`${tree(pid)} $p | ForEach-Object { $_.ProcessorAffinity = 1 }`);

// Page side, injected before the page's scripts: counts style-attribute writes per second since navigation start.
const WATCH = `(() => {
  if (window.__dpWatch) return;
  const W = window.__dpWatch = { writes: {}, last: 0, who: {}, sample: {} };
  const name = (n) => n.localName + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\\s+/)[0] : '');
  const start = () => new MutationObserver((rs) => {
    const s = Math.floor(performance.now() / 1000);
    W.writes[s] = (W.writes[s] || 0) + rs.length; W.last = performance.now();
    for (const r of rs) {
      const k = name(r.target); W.who[k] = (W.who[k] || 0) + 1;
      const sm = W.sample[k] || (W.sample[k] = []);
      if (sm.length < 2) sm.push([String(r.oldValue).slice(0, 80), String(r.target.getAttribute('style')).slice(0, 80), (r.target.getAttribute('href') || '').slice(0, 60)]);
    }
  }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true });
  if (document.documentElement) start(); else document.addEventListener('readystatechange', start, { once: true });
})()`;

// Colors of the elements in the first screen (sampled on a grid), keyed by element index.
const SNAP = `(() => {
  const seen = new Set(), out = {};
  window.__dpEls = window.__dpEls || [];
  for (let y = 5; y < innerHeight; y += 40) for (let x = 5; x < innerWidth; x += 40) {
    let el = document.elementFromPoint(x, y);
    for (let i = 0; el && i < 4; i++, el = el.parentElement) {
      if (seen.has(el)) continue; seen.add(el);
      let k = window.__dpEls.indexOf(el); if (k < 0) { k = window.__dpEls.length; window.__dpEls.push(el); }
      const cs = getComputedStyle(el); out[k] = cs.color + '|' + cs.backgroundColor + '|' + cs.backgroundImage.slice(0, 60) + '|' + cs.filter;
    }
  }
  return out;
})()`;
const diff = (a, b) => Object.keys(a).filter((k) => k in b && a[k] !== b[k]).length;

const SCROLL = (ms) => `new Promise((done) => {
  const t0 = performance.now(), gaps = []; let last = t0;
  const maxY = Math.min(document.documentElement.scrollHeight - innerHeight, innerHeight * 15);
  const step = (t) => {
    const n = performance.now(); gaps.push(n - last); last = n;
    const f = (n - t0) / ${ms};
    window.scrollTo(0, Math.round(maxY * (f < 0.5 ? 2 * f : 2 - 2 * f)));
    if (n - t0 < ${ms}) requestAnimationFrame(step); else {
      gaps.sort((a, b) => a - b);
      done({ fps: +(gaps.length * 1000 / (n - t0)).toFixed(1), p95: Math.round(gaps[Math.floor(gaps.length * 0.95)]), slow: gaps.filter((g) => g > 50).length });
    }
  };
  requestAnimationFrame(step);
})`;

const probe = async (page) => JSON.parse((await page.evaluate(`document.documentElement.getAttribute('data-dp-probe')`)) || 'null');
const watch = (page) => page.evaluate(`JSON.stringify(window.__dpWatch || null)`).then((s) => JSON.parse(s));
const sumFrom = (perSec, fromS, toS = Infinity) => Object.entries(perSec || {}).reduce((t, [s, v]) => (+s >= fromS && +s < toS ? t + v : t), 0);

async function prepareExtension(src) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dp-load-'));
  await cp(src, dir, { recursive: true, filter: (s) => !s.includes('node_modules') });
  await cp(path.join(HERE, 'perf-probe.js'), path.join(dir, 'perf-probe.js'));
  const mf = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  mf.content_scripts[0].js.unshift('perf-probe.js');
  const f = path.join(dir, 'lib', 'apply.js');
  let code = instrument(await readFile(f, 'utf8')); // observer record kinds in html[data-dp-perf]
  // Why whole subtrees get re-read: stylesheet loads (whole body or targets) and html/body class changes.
  const count = (pre, stmt, key) => { const from = pre + stmt; if (code.split(from).length === 2) code = code.replace(from, () => `${pre}{ PERF.why = PERF.why || {}; PERF.why['${key}'] = (PERF.why['${key}'] || 0) + 1; ${stmt} }`); else console.log(`  (no counter for ${key})`); };
  const rootFrom = "if (r.type === 'attributes' && t && (t === a.doc.documentElement || t === a.doc.body)) {";
  if (code.split(rootFrom).length === 2) code = code.replace(rootFrom, () => rootFrom + " PERF.rootRecs = PERF.rootRecs || []; if (PERF.rootRecs.length < 12) PERF.rootRecs.push([Math.round(performance.now()), t.localName, r.attributeName, r.attributeName === 'class' ? changedClasses(r.oldValue, t.getAttribute('class')).join(' ') : String(r.oldValue).slice(0, 80) + ' => ' + String(t.getAttribute(r.attributeName)).slice(0, 80)]);");
  else console.log('  (no root record log)');
  count('', 'a.lastSheetBody = now;', 'sheetBody');
  count('} else ', 'markRootDirty(a);', 'sheetBurst');
  count('else ', 'for (const el of targets) a.roots.add(el);', 'sheetTargets');
  count('', 'a.roots.add(a.doc.documentElement);', 'rootDirty');
  count('if (e.isConnected) ', 'a.roots.add(e);', 'lateChurn');
  await writeFile(f, code);
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(mf, null, 2));
  return dir;
}

async function measure(url, mode, visit, o) {
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox', executablePath: findFirefox(), headless: !o.headful,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': 1 },
  });
  const pid = browser.process().pid;
  let dir = null;
  try {
    if (mode === 'on') {
      dir = await prepareExtension(o.ext);
      await browser.installExtension(dir);
    }
    if (visit === 'cached') {
      const first = await browser.newPage();
      await first.setViewport({ width: 1280, height: 800 });
      await first.goto(url, { waitUntil: 'load', timeout: 90000 }).catch(() => {});
      await sleep(12000);
      await first.close();
    }
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.evaluateOnNewDocument(WATCH);
    if (o.slow) pinToOneCpu(pid);
    await sleep(1500);
    const c0 = cpuSeconds(pid), t0 = Date.now();
    await page.goto(url, { waitUntil: 'load', timeout: 90000 }).catch((e) => console.log(`  navigation: ${e.message}`));
    const nav = await page.evaluate(`(() => { const n = performance.getEntriesByType('navigation')[0] || {}; return { dcl: Math.round(n.domContentLoadedEventEnd || 0), load: Math.round(n.loadEventEnd || 0) }; })()`);
    await sleep(1000);
    const s1 = await page.evaluate(SNAP);
    const rest = o.window * 1000 - (Date.now() - t0);
    if (rest > 0) await sleep(rest);
    const s2 = await page.evaluate(SNAP);
    const c1 = cpuSeconds(pid);
    const w1 = await watch(page), p1 = await probe(page);
    const winS = Math.round((Date.now() - t0) / 1000);
    const row = {
      mode, visit, dcl: nav.dcl, load: nav.load,
      cpuLoad: +(c1 - c0).toFixed(1), winS,
      writesLoad: w1 ? sumFrom(w1.writes, 0) : null,
      writesLate: w1 ? sumFrom(w1.writes, Math.ceil((nav.load + 1000) / 1000)) : null,
      lastWrite: w1 ? Math.round(w1.last) : null,
      lateColorChanges: diff(s1, s2), firstScreenEls: Object.keys(s1).length,
    };
    if (p1) Object.assign(row, { ourMsLoad: Math.round(p1.ms), ourLong: p1.long, ourMax: Math.round(p1.max), imgReads: p1.img, imgMs: Math.round(p1.imgMs), kinds: p1.kinds });
    // Scroll.
    const k0 = JSON.parse((await page.evaluate(`document.documentElement.getAttribute('data-dp-perf')`)) || 'null');
    if (k0) { row.kinds0 = k0.kinds; row.els0 = k0.els; }
    const c2 = cpuSeconds(pid), tS = Date.now();
    const frames = await page.evaluate(SCROLL(o.scroll * 1000));
    await sleep(1000);
    const c3 = cpuSeconds(pid), scrollS = (Date.now() - tS) / 1000;
    const w2 = await watch(page), p2 = await probe(page);
    const s3 = await page.evaluate(SNAP);
    Object.assign(row, {
      scrollFps: frames.fps, scrollP95: frames.p95, scrollSlow: frames.slow,
      cpuScrollPct: Math.round((100 * (c3 - c2)) / scrollS),
      writesScroll: w1 && w2 ? sumFrom(w2.writes, 0) - sumFrom(w1.writes, 0) : null,
      changedAfterScroll: diff(s2, s3),
    });
    if (w2 && o.samples) row.samples = Object.fromEntries(Object.entries(w2.sample).filter(([k]) => o.samples.includes(k)));
    if (w1 && w2) row.whoScroll = Object.entries(w2.who).map(([k, v]) => [k, v - (w1.who[k] || 0)]).filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const k1 = JSON.parse((await page.evaluate(`document.documentElement.getAttribute('data-dp-perf')`)) || 'null');
    if (k1 && row.kinds0) row.recScroll = Object.entries(k1.kinds).map(([k, v]) => [k, v - (row.kinds0[k] || 0)]).filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (k1 && row.kinds0) row.elsScroll = k1.els - row.els0;
    if (k1) row.why = k1.why || {};
    if (k1 && o.samples) row.rootRecs = k1.rootRecs;
    delete row.kinds0; delete row.els0;
    if (p1 && p2) Object.assign(row, { ourMsScroll: Math.round(p2.ms - p1.ms), ourLongScroll: p2.long - p1.long });
    return row;
  } finally {
    await browser.close().catch(() => {});
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function main() {
  const args = process.argv.slice(2), urls = [];
  const o = { slow: false, headful: false, mode: 'both', visit: 'both', window: 20, scroll: 10, ext: path.join(HERE, '..', 'extension'), json: '' };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--window' || a === '--scroll') o[a.slice(2)] = Number(args[++i]);
    else if (a === '--slow' || a === '--headful') o[a.slice(2)] = true;
    else if (a === '--mode' || a === '--visit' || a === '--json') o[a.slice(2)] = args[++i];
    else if (a === '--samples') o.samples = args[++i].split(',');
    else if (a === '--ext') o.ext = path.resolve(args[++i]);
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else urls.push(a);
  }
  if (!urls.length) throw new Error('Usage: node load-check.js <url>... [--slow] [--mode off|on|both] [--visit first|cached|both]');
  const all = [];
  for (const url of urls) {
    console.log(url);
    const runs = [];
    for (const mode of o.mode === 'both' ? ['off', 'on'] : [o.mode]) {
      const visits = mode === 'off' ? ['first'] : o.visit === 'both' ? ['first', 'cached'] : [o.visit];
      for (const visit of visits) runs.push([mode, visit]);
    }
    for (const [mode, visit] of runs) {
      try {
        const row = await measure(url, mode, visit, o);
        all.push({ url, ...row });
        console.log(`  ${JSON.stringify(row)}`);
      } catch (e) {
        console.log(`  ${mode}/${visit} failed: ${e.message}`);
      }
    }
  }
  if (o.json) await writeFile(o.json, JSON.stringify(all, null, 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`load-check failed: ${e.message}`); process.exitCode = 1; });
}
