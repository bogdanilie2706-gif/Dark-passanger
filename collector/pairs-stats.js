// Stats over the pairs dataset: node pairs-stats.js [--in data/pairs.jsonl] [--out data/pairs-stats.json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { computeStats } from './pairs-lib.js';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const inFile = opt('in', 'data/pairs.jsonl');
const outFile = opt('out', 'data/pairs-stats.json');

const objs = readFileSync(inFile, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
  try { return [JSON.parse(l)]; } catch { return []; }
});
const st = computeStats(objs);
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(st, null, 2) + '\n');
console.log(`sites ${st.sites}, rows ${st.rows}`);
console.log('per property', st.perProperty);
console.log('per category', st.perCategory);
for (const [s, m] of Object.entries(st.matchRate)) console.log(`  ${s}: matched ${m.matched}/${m.lightElements} (${(m.rate * 100).toFixed(1)}%), rows ${st.perSite[s] || 0}`);
console.log('sanity', st.sanity);
