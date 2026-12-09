// Predict dark colors on hold-out sites with invertL, baseline and the full model pipeline.
// Dark Reader set: --pairs eval/data/darkreader-pairs.jsonl --out eval/data/predictions-dr.jsonl
// node eval/predict.js [--pairs collector/data/pairs.jsonl] [--split model/data/split.json] [--out eval/data/predictions.jsonl]
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const lib = (n) => require(path.join(ROOT, 'extension/lib', n));
const M = lib('model.js');
const baseline = lib('baseline.js');
const theme = lib('theme.js');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const pairsPath = path.resolve(ROOT, opt('pairs', 'collector/data/pairs.jsonl'));
const splitPath = path.resolve(ROOT, opt('split', 'model/data/split.json'));
const outPath = path.resolve(ROOT, opt('out', 'eval/data/predictions.jsonl'));

const model = JSON.parse(fs.readFileSync(path.resolve(ROOT, opt('model', 'extension/model/model.json')), 'utf8'));
const split = JSON.parse(fs.readFileSync(splitPath, 'utf8')).sites;

// Same filter as model/features.py read_rows.
const rows = [];
for (const line of fs.readFileSync(pairsPath, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  let o;
  try { o = JSON.parse(line); } catch { continue; }
  if (o.meta || !o.light || !o.dark) continue;
  rows.push(o);
}
const bySite = new Map();
for (const r of rows) {
  if (!split[r.site] || split[r.site].split !== 'test') continue;
  if (!bySite.has(r.site)) bySite.set(r.site, []);
  bySite.get(r.site).push(r);
}

const obj = (c) => ({ r: c[0], g: c[1], b: c[2], a: c[3] === undefined ? 1 : c[3] });
const arr = (o) => [o.r, o.g, o.b];
const invertL = (c) => { const [L, a, b] = M.rgbToOklab(c); return M.oklabToRgb([1 - L, a, b]); };
const WHITE = [255, 255, 255, 1];

const out = [];
for (const [site, srows] of bySite) {
  // The extension sees rows without the dark field.
  const visible = srows.map(({ dark, darkreader, darkreaderBg, ...rest }) => rest);
  // --map-opts '{"big":{...}}' overrides buildMapping options (experiments).
  const mapping = theme.buildMapping(model, visible, { weight: opt('weight', undefined), ...JSON.parse(opt('map-opts', '{}')) });
  const methods = {
    invertL: (role, c) => obj([...invertL([c.r, c.g, c.b]), c.a]),
    baseline: baseline.mapColor,
    model: theme.mapFnFromMapping(mapping.mapping, baseline.mapColor),
  };
  for (const r of srows) {
    const ctx = r.ctx || {};
    const fs_ = ctx.fontSize === undefined ? 16 : ctx.fontSize;
    const fw = ctx.fontWeight === undefined ? 400 : ctx.fontWeight;
    const isText = r.prop === 'text' || r.prop === 'link';
    // Body text (Q6) approximated without text length: paragraph-like tag, normal size and weight.
    const body = r.prop === 'text' && ctx.hasText && fs_ >= 14 && fs_ < 24 && fw < 600 && ['p', 'li', 'dd', 'td', 'blockquote', 'div', 'span', 'article', 'section'].includes(ctx.tag);
    const role = isText ? 'text' : r.prop;
    const bgLight = ctx.bgLight || WHITE;
    const pred = {};
    const bg = {};
    for (const [name, fn] of Object.entries(methods)) {
      let bgDark = null;
      if (isText) { bgDark = fn('bg', obj(bgLight), {}); bg[name] = arr(bgDark); }
      pred[name] = arr(fn(role, obj(r.light), isText ? (body ? { bg: bgDark, body: true } : { bg: bgDark }) : {}));
    }
    // Rows from collector/darkreader-pairs.js also carry Dark Reader's rendered colors.
    if (r.darkreader) {
      pred.darkreader = r.darkreader.slice(0, 3);
      if (isText) bg.darkreader = (r.darkreaderBg || [0, 0, 0]).slice(0, 3);
    }
    const rec = { site, category: r.category, prop: r.prop, light: r.light, dark: r.dark, bgLight, area: ctx.areaFrac || 0, large: fs_ >= 24 || (fs_ >= 18.66 && fw >= 700), pred };
    if (isText) rec.bg = bg;
    out.push(rec);
  }
}
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, out.map((o) => JSON.stringify(o)).join('\n') + '\n');
console.log(`rows ${out.length}, sites ${bySite.size}, model ${model.name} v${model.version} -> ${path.relative(ROOT, outPath)}`);
