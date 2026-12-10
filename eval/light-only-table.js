// Task 5.0 table: eval/data/light-only.json (+ light-only-reference.json) -> eval/RESULTS-light-only.md
// node eval/light-only-table.js
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (f) => {
  const p = path.join(ROOT, 'eval/data', f);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
};
const themed = read('light-only.json');
if (!themed) throw new Error('run collector/light-only-eval.js first');
const ref = read('light-only-reference.json');
const refBy = new Map(((ref && ref.results) || []).map((r) => [r.url, r]));
const pct = (v) => (v === null || v === undefined ? '-' : (100 * v).toFixed(1) + '%');
const host = (u) => new URL(u).hostname.replace(/^www\./, '');

const ok = themed.results.filter((r) => !r.error && r.textN);
const mean = (rows, k) => {
  const v = rows.map((r) => r[k]).filter((x) => typeof x === 'number');
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const lines = [];
lines.push('# Sites without a dark theme (5.0)', '');
lines.push(`Measured ${themed.date} in Firefox with the extension (dark OS scheme, second visit = cached theme), ${ok.length} of ${themed.results.length} sites loaded. No designer theme exists here, so these are quality checks, not ΔE.`);
lines.push('', '- **WCAG**: share of visible text elements (first 3 screens) whose color passes 4.5:1 (3:1 large text) against the background actually painted behind them. "light page" = the same page untouched.');
lines.push('- **left light**: share of the first screen (grid of points, images excluded) whose background is still light (luminance > 0.4): parts the theme missed.');
lines.push('- **photos inverted**: images larger than 150 px that got an invert filter (should be 0). Owner 👍/👎 per site: in the report.', '');
const refOk = ok.map((r) => refBy.get(r.url)).filter((r) => r && r.textN);
lines.push('| | sites | WCAG pass (mean) | left light (mean) | sites with > 5% left light | photos inverted |', '|---|---|---|---|---|---|');
lines.push(`| Dark Passenger | ${ok.length} | ${pct(mean(ok, 'wcag'))} | ${pct(mean(ok, 'light'))} | ${ok.filter((r) => r.light > 0.05).length} | ${ok.reduce((a, r) => a + (r.photosInverted || 0), 0)} |`);
if (refOk.length) lines.push(`| light page (no theme) | ${refOk.length} | ${pct(mean(refOk, 'wcag'))} | ${pct(mean(refOk, 'light'))} | - | - |`);
lines.push('', '| site | category | theme | WCAG | WCAG light page | left light | images | inverted (photos) |', '|---|---|---|---|---|---|---|---|');
for (const r of themed.results) {
  const f = refBy.get(r.url);
  if (r.error) { lines.push(`| ${host(r.url)} | ${r.category} | error | - | - | - | - | - |`); continue; }
  lines.push(`| ${host(r.url)} | ${r.category} | ${r.applied || 'none'} | ${pct(r.wcag)} | ${f ? pct(f.wcag) : '-'} | ${pct(r.light)} | ${r.imgs} | ${r.inverted} (${r.photosInverted}) |`);
}
lines.push('', 'Commands: `cd collector && node light-only-eval.js` (and `--no-ext --out ../eval/data/light-only-reference.json`), then `node eval/light-only-table.js`. Site list: `eval/light-only-sites.json` (`node eval/pick-light-only.js`).');
fs.writeFileSync(path.join(ROOT, 'eval/RESULTS-light-only.md'), lines.join('\n') + '\n');
console.log(lines.slice(9, 12).join('\n'));
