// Phases of our work on a saved baseline page, two versions in turns on one CPU (4.104).
//   node phase-compare.mjs <baseline id> --ref <extension folder> [--ext dir] [--rounds 4]
// Prints per version and visit: passes, elements, ms split in freeze / blanket restyle / read / write / commit, learning. Run it alone.
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostOf, serveItems } from './baseline.js';
import { launchTimed, timedCopy } from './load-phases.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const ref = opt('ref'), ext = opt('ext', path.join(here, '..', 'extension')), rounds = Number(opt('rounds', 4));
const cfg = JSON.parse(await readFile(path.join(here, '..', 'eval', 'baseline', 'config.json'), 'utf8'));
const item = cfg.items.find((i) => i.id === args[0]);
if (!item || !ref) throw new Error('usage: phase-compare.mjs <baseline id> --ref <extension folder>');
const copies = { ref: await timedCopy(path.resolve(ref)), now: await timedCopy(path.resolve(ext)) };
const server = await serveItems([item]);
const url = `http://${hostOf(item.id)}:${server.address().port}/`;
try {
  for (let r = 0; r < rounds; r++) for (const who of r % 2 ? ['now', 'ref'] : ['ref', 'now']) {
    const b = await launchTimed(copies[who], true);
    try {
      for (const visit of ['first', 'later']) {
        const p = await b.newPage();
        await p.setViewport({ width: 1280, height: 800 });
        await p.goto(url, { waitUntil: 'load', timeout: 120000 });
        await p.waitForFunction(() => {
          const h = document.documentElement, d = h.hasAttribute('data-dp-settled') && h.getAttribute('data-dp-phases'), t = performance.now();
          if (!d || d !== window.dpSeen) { window.dpSeen = d; window.dpSince = t; return false; }
          return t - window.dpSince > 2500;
        }, { timeout: 90000, polling: 250 });
        const d = JSON.parse(await p.evaluate(() => document.documentElement.getAttribute('data-dp-phases')));
        const sum = (k) => d.passes.reduce((s, x) => s + x[k], 0);
        console.log(`${r + 1} ${who} ${visit}: ${d.passes.length} passes ${sum(1)} els | freeze ${sum(2)} restyle ${sum(3)} read ${sum(4)} write ${sum(5)} commit ${sum(6)} | learn ${d.learn.reduce((s, x) => s + x[1], 0)} | total ${[2, 3, 4, 5, 6].reduce((s, k) => s + sum(k), 0)}`);
        await p.close();
      }
    } finally { await b.close().catch(() => {}); }
  }
} finally {
  server.close();
  for (const c of Object.values(copies)) await rm(path.dirname(c), { recursive: true, force: true }).catch(() => {});
}
