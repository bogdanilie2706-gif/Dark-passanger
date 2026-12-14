// Cost of the extension on animated pages (4.80), in the system Firefox.
// Usage: node perf-check.js <url>... [--secs 8] [--settle 12] [--slow] [--headful] [--mode off|on|both] [--ext dir] [--js file.js]
// For each page, extension off then on (cached visit): after --settle seconds it watches the idle page for --secs:
// frames per second and slow frames (requestAnimationFrame), CPU of the browser processes, and, with the extension
// on, our own observer: callbacks, records per attribute, theme passes, elements re-read, script ms per second.
// --slow pins the browser to one logical CPU (BiDi has no CPU throttling). --js runs a script in the page first (to test a cause).
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Replace exactly one occurrence, or fail: a silent miss would report a cost of 0. */
export function replaceOnce(src, from, to) {
  if (src.split(from).length !== 2) throw new Error(`instrument: expected one "${from}"`);
  return src.replace(from, () => to);
}

/** apply.js with counters, published as JSON in html[data-dp-perf] (not an observed attribute). */
export function instrument(raw) {
  const src = raw.replace(/\r\n/g, '\n');
  let out = replaceOnce(src, '  function flush(force) {', `  const PERF = { cb: 0, records: 0, flushes: 0, els: 0, ms: 0, kinds: {} };
  const perfName = (n) => (n && n.localName ? n.localName + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\\s+/)[0] : '') : '?');
  function perfRecords(records) {
    PERF.cb++; PERF.records += records.length;
    for (const r of records) { const k = (r.attributeName || r.type) + ' ' + perfName(r.target); PERF.kinds[k] = (PERF.kinds[k] || 0) + 1; }
  }
  setInterval(() => { if (document.documentElement) document.documentElement.setAttribute('data-dp-perf', JSON.stringify(PERF)); }, 250);
  // A --js script can stop our observer first, so that styles it removes stay removed.
  if (typeof document !== 'undefined') document.addEventListener('dp-perf-stop', () => stopObserver());
  function flush(force) {
    const t = performance.now();
    try { return flushTimed(force); } finally { PERF.ms += performance.now() - t; PERF.flushes++; }
  }
  function flushTimed(force) {`);
  // routeRecords is timed on its own: it runs per callback, a flush only when something has to be re-read.
  const after = out.includes('if (a.roots.size) scheduleFlush();\n    };') ? 'if (a.roots.size) scheduleFlush();' : 'scheduleFlush();'; // before / after 4.80
  out = replaceOnce(out, `      routeRecords(a, records);\n      ${after}`, '      perfRecords(records);\n      const t = performance.now();\n      routeRecords(a, records);\n      PERF.cbMs = (PERF.cbMs || 0) + performance.now() - t;\n      ' + after);
  return replaceOnce(out, '        stats = applyToElements(a.doc, a.win, split.batch);', '        PERF.els += split.batch.length;\n        stats = applyToElements(a.doc, a.win, split.batch);');
}

const FRAMES = (ms) => `new Promise((done) => {
  const t0 = performance.now(), gaps = []; let last = t0;
  const step = (t) => { const n = performance.now(); gaps.push(n - last); last = n; if (n - t0 < ${ms}) requestAnimationFrame(step); else {
    gaps.sort((a, b) => a - b);
    done({ fps: +(gaps.length * 1000 / (n - t0)).toFixed(1), p95: Math.round(gaps[Math.floor(gaps.length * 0.95)]), slow: gaps.filter((g) => g > 50).length });
  } };
  requestAnimationFrame(step);
})`;
const READ = `document.documentElement.getAttribute('data-dp-perf')`;

const ps = (cmd) => execFileSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();
const tree = (pid) => `$all = Get-CimInstance Win32_Process -Filter "Name='firefox.exe'"; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId }).ProcessId | Where-Object { $_ } | Select-Object -Unique) } while ($ids.Count -gt $n); $p = Get-Process -Id $ids -ErrorAction SilentlyContinue;`;
const cpuSeconds = (pid) => Number(ps(`${tree(pid)} [string]::Format([Globalization.CultureInfo]::InvariantCulture, '{0}', ($p | Measure-Object CPU -Sum).Sum)`));
const pinToOneCpu = (pid) => ps(`${tree(pid)} $p | ForEach-Object { $_.ProcessorAffinity = 1 }`);

async function measure(url, mode, o) {
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox', executablePath: findFirefox(), headless: !o.headful,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': 1 },
  });
  let dir = null;
  try {
    if (mode === 'on') {
      dir = await mkdtemp(path.join(os.tmpdir(), 'dp-perf-'));
      await cp(o.ext, dir, { recursive: true, filter: (s) => !s.includes('node_modules') });
      const f = path.join(dir, 'lib', 'apply.js');
      await writeFile(f, instrument(await readFile(f, 'utf8')));
      await browser.installExtension(dir);
      const first = await browser.newPage(); // learn the theme, so the measured visit is a cached one
      await first.setViewport({ width: 1280, height: 800 });
      await first.goto(url, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
      await sleep(10000);
      await first.close();
    }
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    const pid = browser.process().pid;
    await page.goto(url, { waitUntil: 'load', timeout: 60000 }).catch((e) => console.log(`  navigation: ${e.message}`));
    await sleep(o.settle * 1000);
    if (o.js) console.log(`  js: ${JSON.stringify(await page.evaluate(o.js))}`);
    if (o.slow) { pinToOneCpu(pid); await sleep(2000); }
    const p0 = JSON.parse((await page.evaluate(READ)) || 'null');
    const c0 = cpuSeconds(pid), t0 = Date.now();
    const frames = await page.evaluate(FRAMES(o.secs * 1000));
    const p1 = JSON.parse((await page.evaluate(READ)) || 'null');
    const c1 = cpuSeconds(pid), secs = (Date.now() - t0) / 1000;
    const row = { mode, ...frames, cpuPct: Math.round((100 * (c1 - c0)) / secs) };
    if (p0 && p1) {
      const per = (k) => +((p1[k] - p0[k]) / o.secs).toFixed(1);
      Object.assign(row, { cbPerS: per('cb'), recPerS: per('records'), flushPerS: per('flushes'), elsPerS: per('els'), msPerS: per('ms'), cbMsPerS: per('cbMs') });
      row.kinds = Object.entries(p1.kinds).map(([k, v]) => [k, v - (p0.kinds[k] || 0)]).filter((e) => e[1]).sort((a, b) => b[1] - a[1]).slice(0, 8);
    }
    row.applied = await page.evaluate(`document.documentElement.getAttribute('data-dp-applied')`);
    return row;
  } finally {
    await browser.close().catch(() => {});
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function main() {
  const args = process.argv.slice(2), urls = [];
  const o = { secs: 8, settle: 12, slow: false, headful: false, mode: 'both', ext: path.join(HERE, '..', 'extension'), js: '' };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--secs' || a === '--settle') o[a.slice(2)] = Number(args[++i]);
    else if (a === '--slow' || a === '--headful') o[a.slice(2)] = true;
    else if (a === '--mode') o.mode = args[++i];
    else if (a === '--ext') o.ext = path.resolve(args[++i]);
    else if (a === '--js') o.js = await readFile(args[++i], 'utf8');
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else urls.push(a);
  }
  if (!urls.length) throw new Error('Usage: node perf-check.js <url>... [--secs 8] [--settle 12] [--slow] [--headful] [--mode off|on|both]');
  for (const url of urls) {
    console.log(url);
    for (const mode of o.mode === 'both' ? ['off', 'on'] : [o.mode]) console.log(`  ${JSON.stringify(await measure(url, mode, o))}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`perf-check failed: ${e.message}`); process.exitCode = 1; });
}
