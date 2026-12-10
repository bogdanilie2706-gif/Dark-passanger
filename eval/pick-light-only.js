// Pick ~N public light-only sites (no native dark theme) from collector/sites.json for task 5.0.
// Round-robin over categories so the set is varied; at most one page per host.
// node eval/pick-light-only.js [--n 30] [--out eval/light-only-sites.json]
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const N = Number(opt('n', 30));
const out = path.resolve(ROOT, opt('out', 'eval/light-only-sites.json'));

const sites = JSON.parse(fs.readFileSync(path.join(ROOT, 'collector/sites.json'), 'utf8'));
// Clearly no dark theme: the dark-scheme render is still light, and the light render is light.
const cand = sites.filter((s) => {
  const m = /^no dark theme \(dark lum ([\d.]+)\)$/.exec(s.reason || '');
  return m && Number(m[1]) >= 0.85 && s.light && s.light.lum >= 0.85;
});
const byCat = new Map();
for (const s of cand) {
  const c = s.category || 'other';
  if (!byCat.has(c)) byCat.set(c, []);
  byCat.get(c).push(s);
}
const picked = [];
const hosts = new Set();
// The report's light-only sites (owner's examples: LMS, forums, old-style pages) always come first.
const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'collector/report-sites.json'), 'utf8'));
for (const s of report.noDark || []) {
  hosts.add(new URL(s.url).hostname);
  picked.push({ url: s.url, category: 'report' });
}
let added = true;
while (picked.length < N && added) {
  added = false;
  for (const list of byCat.values()) {
    while (list.length) {
      const s = list.shift();
      const host = new URL(s.finalUrl || s.url).hostname;
      if (hosts.has(host)) continue;
      hosts.add(host);
      picked.push({ url: s.url, category: s.category });
      added = true;
      break;
    }
    if (picked.length >= N) break;
  }
}
fs.writeFileSync(out, JSON.stringify({ _comment: 'Light-only sites for task 5.0, picked by eval/pick-light-only.js from collector/sites.json (no native dark theme). Owner-editable.', sites: picked }, null, 2) + '\n');
console.log(`${cand.length} candidates in ${byCat.size} categories -> ${picked.length} sites -> ${path.relative(ROOT, out)}`);
