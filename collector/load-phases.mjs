// Where does our time go while a page loads? Phases of every theme pass, in the system Firefox (4.111).
// Usage: node load-phases.mjs <url>... [--slow] [--ext dir] [--window 20] [--visits 2]
// Runs a COPY of the extension with timers added to lib/apply.js and lib/theme.js (never shipped). Prints per visit: page load
// time, passes (count, elements, ms) split in freeze / blanket restyle / read / write / commit, learning time, image reads.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Copy of the extension in src with timers in it. Returns its folder; delete the parent when done. */
export async function timedCopy(src) {
  const ext = path.join(await mkdtemp(path.join(os.tmpdir(), 'dp-phases-')), 'ext');
  await cp(src, ext, { recursive: true, filter: (f) => !/node_modules|[\\/]test$/.test(f) });

  async function patch(file, edits) {
    let t = (await readFile(path.join(ext, file), 'utf8')).replace(/\r\n/g, '\n');
    for (const [from, to] of edits) {
      const all = from instanceof RegExp ? t.match(new RegExp(from.source, 'g')) || [] : t.split(from).slice(1);
      if (all.length !== 1) throw new Error(`${file}: marker not found once: ${String(from).slice(0, 60)}`);
      t = t.replace(from, (m) => (typeof to === 'function' ? to(m) : to));
    }
    await writeFile(path.join(ext, file), t);
  }
  const PRE = `const __P = globalThis.__dpT ||= { passes: [], learn: [], t: 0 }; `;
  await patch('lib/apply.js', [
    [/ {6}const frozen = (?:\[\]|new Map\(\));.*\n/, (m) => `      ${PRE}const __a = performance.now(); let __b, __c, __d, __e;\n${m}`],
    ["      const blanketMedia = blanket ? blanket.media : '';\n", "      __b = performance.now();\n      const blanketMedia = blanket ? blanket.media : '';\n"],
    ['      const cIdx = colorRuleIndexFor(doc);', '      win.getComputedStyle(html).color; __c = performance.now();\n      const cIdx = colorRuleIndexFor(doc);'],
    ['      // Pass 2: write.\n', '      __d = performance.now();\n      // Pass 2: write.\n'],
    ['      // Commit the new values (elements and pseudos)', '      __e = performance.now();\n      // Commit the new values (elements and pseudos)'],
    ['      stats.overrides = overrides;\n', `      stats.overrides = overrides;
        { const f = performance.now(), r = Math.round; __P.passes.push([r(__a), elements.length, r(__b - __a), r(__c - __b), r(__d - __c), r(__e - __d), r(f - __e), overrides, blanket ? 1 : 0]); html.setAttribute('data-dp-phases', JSON.stringify(__P)); }\n`],
  ]);
  await patch('lib/theme.js', [
    ['  function collectRows(doc, win, max = 3000) {', `  function collectRows(doc, win, max) { ${PRE}const t = performance.now(); try { return collectRows0(doc, win, max); } finally { __P.learn.push([Math.round(t), Math.round(performance.now() - t)]); } }\n  function collectRows0(doc, win, max = 3000) {`],
  ]);
  return ext;
}

/** Firefox with the timed copy installed; slow = everything on one CPU. */
export async function launchTimed(ext, slow) {
  const b = await puppeteer.launch({ timeout: 120000, browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 180000, extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light } });
  if (slow) pin(b.process().pid);
  await b.installExtension(ext);
  return b;
}

const pin = (pid) => execFileSync('powershell.exe', ['-NoProfile', '-Command', `$all = Get-CimInstance Win32_Process -Filter "Name='firefox.exe'"; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId }).ProcessId | Where-Object { $_ } | Select-Object -Unique) } while ($ids.Count -gt $n); Get-Process -Id $ids -ErrorAction SilentlyContinue | ForEach-Object { $_.ProcessorAffinity = 1 }`]);

async function main() {
  const args = process.argv.slice(2);
  const flag = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 && !!args.splice(i, 1); };
  const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
  const slow = flag('slow'), win = Number(opt('window', 20)), visits = Number(opt('visits', 2)), src = path.resolve(opt('ext', '../extension'));
  const ext = await timedCopy(src);
  try {
    for (const url of args) {
      const b = await launchTimed(ext, slow);
      try {
        for (let v = 1; v <= visits; v++) {
          const p = await b.newPage();
          await p.setViewport({ width: 1280, height: 800 });
          const t0 = Date.now();
          await p.goto(url, { waitUntil: 'load', timeout: 120000 });
          await sleep(Math.max(0, win * 1000 - (Date.now() - t0)));
          const r = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { load: Math.round(n.loadEventEnd), dcl: Math.round(n.domContentLoadedEventEnd), n: document.querySelectorAll('*').length, d: JSON.parse(document.documentElement.getAttribute('data-dp-phases') || 'null') }; });
          console.log(`${url} visit ${v}: ${r.n} elements, DCL ${r.dcl}, load ${r.load} ms`);
          if (r.d) {
            const P = r.d.passes, sum = (k, f = () => true) => P.filter(f).reduce((s, x) => s + x[k], 0);
            const line = (name, f) => { const q = P.filter(f); if (q.length) console.log(`  ${name}: ${q.length} passes, ${sum(1, f)} els, ${sum(7, f)} writes | freeze ${sum(2, f)} restyle ${sum(3, f)} read ${sum(4, f)} write ${sum(5, f)} commit ${sum(6, f)} = ${sum(2, f) + sum(3, f) + sum(4, f) + sum(5, f) + sum(6, f)} ms`); };
            line('before load', (x) => x[0] < r.load);
            line('after load ', (x) => x[0] >= r.load);
            if (r.d.learn.length) console.log('  learning (at, ms):', r.d.learn.map((x) => x.join(' ')).join(', '));
            console.log('  slowest [at, els, freeze, restyle, read, write, commit, writes, blanket]:', P.slice().sort((a, c) => (c[2] + c[3] + c[4] + c[5] + c[6]) - (a[2] + a[3] + a[4] + a[5] + a[6])).slice(0, 6).map((x) => JSON.stringify(x)).join(' '));
          }
          await p.close();
        }
      } catch (e) { console.log(url, 'failed:', String(e.message).slice(0, 150)); } finally { await b.close().catch(() => {}); }
    }
  } finally {
    await rm(path.dirname(ext), { recursive: true, force: true }).catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
