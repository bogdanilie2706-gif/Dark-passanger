// Is this version of the extension slower than another one? Our work (ms) while a saved baseline page loads, on one CPU.
//   node speed-check.mjs [id,id] --ref <git revision | extension folder> [--ext dir] [--rounds 3]
// Times differ a lot between runs and computers, so there are no stored numbers: both versions run in turns on the same
// pages and the medians are compared. A page that looks slower gets as many rounds again before it counts.
// Run it alone (nothing else on the computer). Exit 1 when a page is slower by more than both limits.
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostOf, serveItems } from './baseline.js';
import { launchTimed, timedCopy } from './load-phases.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = path.join(here, '..', 'eval', 'baseline');
export const LIMIT = { ratio: 1.25, ms: 200 };
const QUIET_MS = 2500; // no theme pass for this long = done

export const median = (list) => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** Pure: is `now` slower than `ref` (lists of ms) beyond both limits? */
export const slower = (ref, now, limit = LIMIT) => median(now) > median(ref) * limit.ratio && median(now) - median(ref) > limit.ms;

// Two visits in a fresh browser: [first (theme learned), later (theme from the cache)], our ms each.
async function visits(ext, url) {
  const b = await launchTimed(ext, true);
  try {
    const out = [];
    for (let v = 0; v < 2; v++) {
      const p = await b.newPage();
      await p.setViewport({ width: 1280, height: 800 });
      await p.goto(url, { waitUntil: 'load', timeout: 120000 });
      await p.waitForFunction((quiet) => {
        const h = document.documentElement, d = h.hasAttribute('data-dp-settled') && h.getAttribute('data-dp-phases'), t = performance.now();
        if (!d || d !== window.dpSeen) { window.dpSeen = d; window.dpSince = t; return false; }
        return t - window.dpSince > quiet;
      }, { timeout: 90000, polling: 250 }, QUIET_MS);
      const d = JSON.parse(await p.evaluate(() => document.documentElement.getAttribute('data-dp-phases')));
      // a pass: [at, elements, freeze, restyle, read, write, commit, ...]; a learning: [at, ms]
      out.push(d.passes.reduce((s, x) => s + x[2] + x[3] + x[4] + x[5] + x[6], 0) + d.learn.reduce((s, x) => s + x[1], 0));
      await p.close();
    }
    return out;
  } finally { await b.close().catch(() => {}); }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
  const ref = opt('ref'), now = path.resolve(opt('ext', path.join(here, '..', 'extension'))), rounds = Number(opt('rounds', 3));
  if (!ref) throw new Error('--ref <git revision | extension folder> is needed');
  const cfg = JSON.parse(await readFile(path.join(BASE, 'config.json'), 'utf8'));
  const ids = args[0] ? args[0].split(',') : cfg.speedItems;
  const items = cfg.items.filter((i) => ids.includes(i.id) && existsSync(path.join(BASE, 'items', i.id, 'index.html')));
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dp-speed-'));
  const copies = [];
  let server;
  try {
    let refDir = path.resolve(ref);
    if (!existsSync(path.join(refDir, 'manifest.json'))) {
      execFileSync('git', ['archive', '--format=tar', '-o', path.join(tmp, 'ref.tar'), ref, 'extension'], { cwd: path.join(here, '..') });
      execFileSync('tar', ['-xf', 'ref.tar'], { cwd: tmp });
      refDir = path.join(tmp, 'extension');
    }
    for (const dir of [refDir, now]) copies.push(await timedCopy(dir));
    server = await serveItems(items);
    const results = [];
    for (const it of items) {
      const url = `http://${hostOf(it.id)}:${server.address().port}/`;
      const ms = { ref: [[], []], now: [[], []] };
      const round = async (n) => {
        for (let i = 0; i < n; i++) {
          const order = i % 2 ? ['now', 'ref'] : ['ref', 'now'];
          for (const who of order) (await visits(copies[who === 'ref' ? 0 : 1], url)).forEach((x, v) => ms[who][v].push(x));
        }
      };
      const isSlower = () => [0, 1].some((v) => slower(ms.ref[v], ms.now[v]));
      let bad = true;
      try {
        await round(rounds);
        bad = isSlower();
        if (bad) { await round(rounds); bad = isSlower(); }
        const show = (v) => `${median(ms.ref[v])} -> ${median(ms.now[v])} ms [${ms.ref[v].join(' ')} | ${ms.now[v].join(' ')}]`;
        console.log(`${bad ? 'SLOWER' : 'ok    '} ${it.id}  first visit ${show(0)}  later ${show(1)}`);
      } catch (e) { console.log(`FAILED ${it.id}  ${String(e.message).slice(0, 150)}`); }
      results.push({ id: it.id, bad, ms });
    }
    await writeFile(path.join(BASE, 'last-speed.json'), JSON.stringify({ at: new Date().toISOString(), ref, limit: LIMIT, results }, null, 1));
    const n = results.filter((r) => r.bad).length;
    console.log(`Speed: ${results.length} pages, ${n ? `${n} slower or failed` : 'none slower'}`);
    if (n || !results.length) process.exitCode = 1;
  } finally {
    if (server) server.close();
    for (const d of [tmp, ...copies.map((c) => path.dirname(c))]) await rm(d, { recursive: true, force: true }).catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
