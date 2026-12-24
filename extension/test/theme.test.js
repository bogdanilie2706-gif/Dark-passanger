const test = require('node:test');
const assert = require('node:assert');
const M = require('../lib/model.js');
const T = require('../lib/theme.js');
const A = require('../lib/apply.js');
const model = require('../model/model.json');

const ctx = (o) => ({
  bgLight: [255, 255, 255, 1], parentBgLight: [255, 255, 255, 1], areaFrac: 0.01, depth: 3, tag: 'div',
  fontSize: 16, fontWeight: 400, isLink: false, isButton: false, isHeading: false, isInput: false, hasText: false, ...o,
});
const rows = [
  { prop: 'bg', light: [255, 255, 255, 1], ctx: ctx({ areaFrac: 1, depth: 0, tag: 'body' }) },
  { prop: 'text', light: [0, 0, 0, 1], ctx: ctx({ tag: 'span', hasText: true }) },
  { prop: 'link', light: [3, 102, 214, 1], ctx: ctx({ tag: 'a', isLink: true, hasText: true }) },
  { prop: 'border', light: [221, 221, 221, 1], ctx: ctx({}) },
];
const hueDeg = (rgb) => {
  const l = M.rgbToOklab(rgb);
  return (Math.atan2(l[2], l[1]) * 180) / Math.PI;
};

test('buildMapping: dark bg, light text, link keeps hue', () => {
  const r = T.buildMapping(model, rows);
  assert.strictEqual(r.version, T.mappingVersion(model));
  assert.ok(r.version.startsWith(model.version));
  assert.strictEqual(r.rows, 4);
  for (const k of ['bg|255,255,255,1', 'text|0,0,0,1', 'link|3,102,214,1', 'border|221,221,221,1']) {
    assert.ok(r.mapping[k], k);
  }
  assert.ok(M.rgbToOklab(r.mapping['bg|255,255,255,1'])[0] < 0.4);
  assert.ok(M.rgbToOklab(r.mapping['text|0,0,0,1'])[0] > 0.7);
  const dh = Math.abs(hueDeg(r.mapping['link|3,102,214,1']) - hueDeg([3, 102, 214]));
  assert.ok(Math.min(dh, 360 - dh) < 3, 'hue diff ' + dh);
});

test('mapFnFromMapping: hit keeps alpha, miss uses fallback', () => {
  const fb = (role) => ({ r: 1, g: 2, b: 3, a: 1, role });
  const fn = T.mapFnFromMapping({ 'bg|255,255,255,0.5': [20, 20, 20] }, fb);
  assert.deepStrictEqual(fn('bg', { r: 255, g: 255, b: 255, a: 0.5 }, {}), { r: 20, g: 20, b: 20, a: 0.5 });
  assert.strictEqual(fn('bg', { r: 9, g: 9, b: 9, a: 1 }, {}).role, 'bg');
  // 'text' falls back to a link key
  const fn2 = T.mapFnFromMapping({ 'link|1,2,3,1': [200, 200, 255] }, fb);
  assert.strictEqual(fn2('text', { r: 1, g: 2, b: 3, a: 1 }, {}).r, 200);
});

test('mapFnFromMapping: text contrast enforced on dark bg', () => {
  const fn = T.mapFnFromMapping({ 'text|0,0,0,1': [40, 40, 40] }, () => null);
  const bg = { r: 20, g: 20, b: 20, a: 1 };
  const out = fn('text', { r: 0, g: 0, b: 0, a: 1 }, { bg });
  assert.ok(M.contrast([out.r, out.g, out.b], [20, 20, 20]) >= 4.5);
});

test('mapFnFromMapping: text contrast enforced on light bg', () => {
  const fn = T.mapFnFromMapping({ 'text|0,0,0,1': [230, 230, 230] }, () => null);
  const out = fn('text', { r: 0, g: 0, b: 0, a: 1 }, { bg: { r: 250, g: 250, b: 250, a: 1 } });
  assert.ok(M.contrast([out.r, out.g, out.b], [250, 250, 250]) >= 4.5);
});

test('oklchClamp stays in gamut', () => {
  const rgb = T.oklchClamp(0.9, 0.4, 2);
  assert.ok(rgb.every((v) => v >= 0 && v <= 255));
});

test('apply setMapFn/getMapFn', () => {
  assert.strictEqual(A.getMapFn(), null);
  const f = () => ({ r: 0, g: 0, b: 0, a: 1 });
  A.setMapFn(f, 'model');
  assert.strictEqual(A.getMapFn(), f);
  A.setMapFn(null);
  assert.strictEqual(A.getMapFn(), null);
});

test('parseColor matches collector', () => {
  assert.deepStrictEqual(T.parseColor('rgba(1, 2, 3, 0.5)'), [1, 2, 3, 0.5]);
  assert.deepStrictEqual(T.parseColor('transparent'), [0, 0, 0, 0]);
  assert.strictEqual(T.parseColor('lab(1 2)'), null);
});

test('withTweaks: no tweak returns same function', () => {
  const f = () => ({ r: 1, g: 2, b: 3, a: 1 });
  assert.strictEqual(T.withTweaks(f, null), f);
  assert.strictEqual(T.withTweaks(f, {}), f);
  assert.strictEqual(T.withTweaks(f, { bgL: 0 }), f);
});

test('withTweaks: lightens dark bg/border by ~bgL, leaves light untouched, keeps alpha', () => {
  const inner = (role, rgba) => rgba;
  const w = T.withTweaks(inner, { bgL: 0.05 });
  const dark = { r: 30, g: 30, b: 34, a: 0.5 };
  for (const role of ['bg', 'border']) {
    const out = w(role, dark, {});
    const dL = M.rgbToOklab([out.r, out.g, out.b])[0] - M.rgbToOklab([30, 30, 34])[0];
    assert.ok(Math.abs(dL - 0.05) < 0.01, 'dL=' + dL);
    assert.strictEqual(out.a, 0.5);
  }
  const light = { r: 240, g: 240, b: 240, a: 1 };
  assert.deepStrictEqual(w('bg', light, {}), light);
});

test('withTweaks: negative bgL clamps at 0', () => {
  const w = T.withTweaks((r, c) => c, { bgL: -0.1 });
  const out = w('bg', { r: 5, g: 5, b: 5, a: 1 }, {});
  assert.ok(M.rgbToOklab([out.r, out.g, out.b])[0] >= -0.001);
  assert.ok(out.r <= 5);
});

test('withTweaks: text keeps contrast >= 4.5 against tweaked bg', () => {
  const inner = (role, c) => (role === 'text' ? { r: 120, g: 120, b: 120, a: 1 } : c);
  const w = T.withTweaks(inner, { bgL: 0.1 });
  const bg = w('bg', { r: 40, g: 40, b: 40, a: 1 }, {});
  const t = w('text', { r: 0, g: 0, b: 0, a: 1 }, { bg });
  assert.ok(M.contrast([t.r, t.g, t.b], [bg.r, bg.g, bg.b]) >= 4.5);
});

test('buildMapping: area weighting lets the big surface dominate a shared color', () => {
  const big = { prop: 'bg', light: [255, 255, 255, 1], ctx: ctx({ areaFrac: 40, depth: 1, tag: 'div' }) };
  const small = Array.from({ length: 20 }, () => ({ prop: 'bg', light: [255, 255, 255, 1], ctx: ctx({ areaFrac: 0.002, depth: 12, tag: 'input', isInput: true }) }));
  const all = [big, ...small];
  const pal = M.sitePalette(all);
  const bigL = M.predictVector(model, M.features(big, pal))[0];
  const L = (w) => M.rgbToOklab(T.buildMapping(model, all, { weight: w, big: null, canvas: false, separate: false }).mapping['bg|255,255,255,1'])[0];
  assert.ok(Math.abs(L('area') - bigL) < 0.01, `area-weighted L ${L('area')} vs big ${bigL}`);
  assert.ok(Math.abs(L('area') - bigL) <= Math.abs(L('uniform') - bigL));
});

test('body text gets contrast >= 7, other text >= 4.5 (Q6)', () => {
  const dim = [110, 110, 110];
  const map = T.mapFnFromMapping({ 'text|34,34,34,1': dim }, () => { throw new Error('miss'); });
  const bg = { r: 14, g: 16, b: 17, a: 1 };
  const plain = map('text', { r: 34, g: 34, b: 34, a: 1 }, { bg });
  const body = map('text', { r: 34, g: 34, b: 34, a: 1 }, { bg, body: true });
  const cr = (o) => M.contrast([o.r, o.g, o.b], [bg.r, bg.g, bg.b]);
  assert.ok(cr(plain) >= 4.5 && cr(plain) < 7, `plain ${cr(plain)}`);
  assert.ok(cr(body) >= 7, `body ${cr(body)}`);
});

test('isBodyText: paragraph yes, short/bold/link/heading no', () => {
  const el = (localName, text) => ({ localName, childNodes: [{ nodeType: 3, nodeValue: text }] });
  const cs = (fontSize = '16px', fontWeight = '400') => ({ fontSize, fontWeight });
  const long = 'This is a paragraph of text that is long enough to count.';
  assert.strictEqual(A.isBodyText(el('p', long), cs()), true);
  assert.strictEqual(A.isBodyText(el('span', '3 hours ago'), cs()), false);
  assert.strictEqual(A.isBodyText(el('p', long), cs('16px', '700')), false);
  assert.strictEqual(A.isBodyText(el('a', long), cs()), false);
  assert.strictEqual(A.isBodyText(el('h2', long), cs('22px')), false);
  assert.strictEqual(A.isBodyText(el('p', long), cs('12px')), false);
});

test('isInlineBodyLink: inline link in paragraph text only (4.7)', () => {
  const a = { localName: 'a' };
  assert.strictEqual(A.isInlineBodyLink(a, { display: 'inline' }, true), true);
  assert.strictEqual(A.isInlineBodyLink(a, { display: 'inline' }, false), false);
  assert.strictEqual(A.isInlineBodyLink(a, { display: 'block' }, true), false);
  assert.strictEqual(A.isInlineBodyLink({ localName: 'span' }, { display: 'inline' }, true), false);
});

// ---- 4.9 layout separation ----
const Lof = (rgb) => M.rgbToOklab(rgb)[0];
const sepRows = (childLight, area = 0.6, parent = [255, 255, 255, 1]) => [
  { prop: 'bg', light: childLight, ctx: ctx({ areaFrac: area, depth: 2, parentBgLight: parent, bgLight: childLight }) },
];

test('separateSurfaces: inner big surface ends lighter than the page by the gap', () => {
  const mapping = { 'bg|255,255,255,1': [40, 40, 40], 'bg|246,246,239,1': [40, 40, 40] };
  T.separateSurfaces(mapping, sepRows([246, 246, 239, 1]));
  const gap = Lof(mapping['bg|246,246,239,1']) - Lof(mapping['bg|255,255,255,1']);
  assert.ok(gap >= 0.018, 'gap ' + gap);
  // The page was darkened (not the content lifted) because it was above the floor.
  assert.ok(Lof(mapping['bg|255,255,255,1']) < Lof([40, 40, 40]));
});

test('separateSurfaces: near-black page lifts the inner surface to a visible, neutral gray', () => {
  const mapping = { 'bg|255,255,255,1': [0, 0, 0], 'bg|246,246,239,1': [5, 1, 1] };
  T.separateSurfaces(mapping, sepRows([246, 246, 239, 1]));
  const inner = mapping['bg|246,246,239,1'];
  assert.ok(Lof(inner) >= 0.155, 'L ' + Lof(inner));
  assert.ok(Math.max(...inner) - Math.min(...inner) <= 6, 'no red tint: ' + inner);
  assert.deepStrictEqual(mapping['bg|255,255,255,1'], [0, 0, 0]);
});

test('separateSurfaces: small, dark or already separated surfaces are left alone', () => {
  const m1 = { 'bg|255,255,255,1': [40, 40, 40], 'bg|246,246,239,1': [40, 40, 40] };
  T.separateSurfaces(m1, sepRows([246, 246, 239, 1], 0.01));
  assert.deepStrictEqual(m1['bg|246,246,239,1'], [40, 40, 40]);
  const m2 = { 'bg|255,255,255,1': [40, 40, 40], 'bg|30,30,30,1': [60, 60, 60] };
  T.separateSurfaces(m2, sepRows([30, 30, 30, 1]));
  assert.deepStrictEqual(m2['bg|255,255,255,1'], [40, 40, 40]);
  const m3 = { 'bg|255,255,255,1': [30, 30, 30], 'bg|246,246,239,1': [60, 60, 60] };
  T.separateSurfaces(m3, sepRows([246, 246, 239, 1]));
  assert.deepStrictEqual(m3, { 'bg|255,255,255,1': [30, 30, 30], 'bg|246,246,239,1': [60, 60, 60] });
});

test('buildMapping: transparent body -> the white canvas is mapped as a page surface', () => {
  // Only a tiny white input and a big #f6f6ef table: the canvas key exists and the table is lighter.
  const r = T.buildMapping(model, [
    { prop: 'bg', light: [255, 255, 255, 1], ctx: ctx({ areaFrac: 0.001, depth: 6, tag: 'input', isInput: true, bgLight: [255, 255, 255, 1] }) },
    { prop: 'bg', light: [246, 246, 239, 1], ctx: ctx({ areaFrac: 1.2, depth: 1, tag: 'table', bgLight: [246, 246, 239, 1] }) },
    { prop: 'text', light: [0, 0, 0, 1], ctx: ctx({ depth: 5, tag: 'span', hasText: true, bgLight: [246, 246, 239, 1], parentBgLight: [246, 246, 239, 1] }) },
  ]);
  const page = r.mapping['bg|255,255,255,1'];
  const table = r.mapping['bg|246,246,239,1'];
  assert.ok(page && table);
  assert.ok(Lof(table) >= Lof(page) + 0.018, `table ${table} page ${page}`);
  assert.ok(T.pageCanvasRow([]) === null);
});

// ---- 5.1f big-surface prior ----
test('buildMapping: big light surfaces are pulled toward the designers\' page shade, small ones are not', () => {
  const mk = (area, tag) => ({ prop: 'bg', light: [250, 250, 250, 1], ctx: ctx({ areaFrac: area, depth: 1, tag, bgLight: [250, 250, 250, 1] }) });
  const off = T.buildMapping(model, [mk(0.8, 'main')], { big: null, separate: false, canvas: false });
  const on = T.buildMapping(model, [mk(0.8, 'main')], { separate: false, canvas: false });
  const Loff = Lof(off.mapping['bg|250,250,250,1']);
  const Lon = Lof(on.mapping['bg|250,250,250,1']);
  assert.ok(Math.abs(Lon - 0.22) <= Math.abs(Loff - 0.22) + 1e-3, `on ${Lon} off ${Loff}`);
  assert.ok(Lon > Loff, `model predicts near black here; the prior lifts it: ${Lon} > ${Loff}`);
  const small = T.buildMapping(model, [mk(0.02, 'div')], { separate: false, canvas: false });
  const smallOff = T.buildMapping(model, [mk(0.02, 'div')], { big: null, separate: false, canvas: false });
  assert.deepStrictEqual(small.mapping, smallOff.mapping);
});

test('mapFnFromMapping: translucent text gets contrast as blended, then becomes opaque (4.20)', () => {
  const fn = T.mapFnFromMapping({ 'text|60,60,60,0.33': [235, 235, 235] }, () => null);
  const bg = { r: 28, g: 31, b: 35, a: 1 };
  const out = fn('text', { r: 60, g: 60, b: 60, a: 0.33 }, { bg });
  assert.strictEqual(out.a, 1);
  assert.ok(M.contrast([out.r, out.g, out.b], [28, 31, 35]) >= 4.5);
  // A translucent text that is readable as blended keeps its alpha.
  const fn2 = T.mapFnFromMapping({ 'text|60,60,60,0.9': [235, 235, 235] }, () => null);
  assert.strictEqual(fn2('text', { r: 60, g: 60, b: 60, a: 0.9 }, { bg }).a, 0.9);
});

test('buildMapping: backgrounds already dark in the light theme keep their color (4.22)', () => {
  const T2 = require('../lib/theme.js');
  const model = require('../model/model.json');
  const ctx = { bgLight: [12, 75, 51, 1], parentBgLight: [255, 255, 255, 1], areaFrac: 0.15, depth: 2, tag: 'header', fontSize: 16, fontWeight: 400, isLink: false, isButton: false, isHeading: false, isInput: false, hasText: true };
  const rows = [
    { prop: 'bg', light: [12, 75, 51, 1], ctx },
    { prop: 'bg', light: [255, 255, 255, 1], ctx: { ...ctx, bgLight: [255, 255, 255, 1], areaFrac: 0.8, depth: 1, tag: 'main' } },
  ];
  const { mapping } = T2.buildMapping(model, rows);
  assert.deepStrictEqual(mapping['bg|12,75,51,1'], [12, 75, 51]);
  assert.ok(M.rgbToOklab(mapping['bg|255,255,255,1'])[0] < 0.4);
});

test('buildMapping: accent bars get darker than the light theme, small accents no lighter (4.24)', () => {
  const T2 = require('../lib/theme.js');
  const model = require('../model/model.json');
  const ctx = { bgLight: [255, 102, 0, 1], parentBgLight: [255, 255, 255, 1], areaFrac: 0.03, depth: 3, tag: 'td', fontSize: 13, fontWeight: 400, isLink: false, isButton: false, isHeading: false, isInput: false, hasText: true };
  const rows = [
    { prop: 'bg', light: [255, 102, 0, 1], ctx },
    { prop: 'bg', light: [15, 108, 191, 1], ctx: { ...ctx, bgLight: [15, 108, 191, 1], areaFrac: 0.001, tag: 'button', isButton: true } },
    { prop: 'bg', light: [255, 255, 255, 1], ctx: { ...ctx, bgLight: [255, 255, 255, 1], areaFrac: 0.8, depth: 1, tag: 'main' } },
  ];
  const { mapping } = T2.buildMapping(model, rows);
  const L = (rgb) => M.rgbToOklab(rgb)[0];
  assert.ok(L(mapping['bg|255,102,0,1']) <= L([255, 102, 0]) - 0.075, 'bar darker');
  assert.ok(L(mapping['bg|15,108,191,1']) <= L([15, 108, 191]) + 0.005, 'button not lighter');
});

test('ensureContrast: flips to dark text when light text cannot reach the target on a mid-tone bg', () => {
  const out = T.ensureContrast([245, 249, 253], { r: 5, g: 149, b: 98 }, 4.5);
  assert.ok(M.contrast(out, [5, 149, 98]) >= 4.5);
});

test('mapFnFromMapping: an unseen bg color close to a learned one borrows its output (4.23)', () => {
  const fn = T.mapFnFromMapping({ 'bg|197,234,252,1': [0, 20, 32] }, () => ({ r: 1, g: 2, b: 3, a: 1 }));
  const near = fn('bg', { r: 190, g: 230, b: 252, a: 1 }, {});
  assert.ok(Math.abs(near.r - 0) + Math.abs(near.g - 20) + Math.abs(near.b - 32) < 12, JSON.stringify(near));
  const far = fn('bg', { r: 255, g: 0, b: 0, a: 1 }, {});
  assert.deepStrictEqual(far, { r: 1, g: 2, b: 3, a: 1 });
});

test('mapFnFromMapping: accents are not spread to neighbouring colors (4.23, scikit-learn hero)', () => {
  const fn = T.mapFnFromMapping({ 'bg|247,147,30,1': [200, 110, 20] }, () => ({ r: 1, g: 2, b: 3, a: 1 }));
  assert.deepStrictEqual(fn('bg', { r: 245, g: 150, b: 35, a: 1 }, {}), { r: 1, g: 2, b: 3, a: 1 });
});

test('buildMapping: muted tints are not treated as accents (4.23, joshwcomeau clouds)', () => {
  const model = require('../model/model.json');
  const ctx = { bgLight: [255, 255, 255, 1], parentBgLight: [255, 255, 255, 1], areaFrac: 0.2, depth: 3, tag: 'div', fontSize: 16, fontWeight: 400, isLink: false, isButton: false, isHeading: false, isInput: false, hasText: false };
  const rows = [{ prop: 'bg', light: [102, 140, 179, 1], ctx }];
  const on = T.buildMapping(model, rows).mapping['bg|102,140,179,1'];
  const off = T.buildMapping(model, rows, { accentDarken: false }).mapping['bg|102,140,179,1'];
  assert.deepStrictEqual(on, off);
});

test('buildMapping: the page canvas is held near the page target even when the model says lighter (4.45)', () => {
  const rows = [
    { prop: 'bg', light: [255, 255, 255, 1], ctx: ctx({ areaFrac: 0.4, depth: 4, tag: 'div', bgLight: [255, 255, 255, 1], parentBgLight: [255, 255, 255, 1] }) },
    { prop: 'text', light: [0, 0, 0, 1], ctx: ctx({ depth: 5, tag: 'span', hasText: true, bgLight: [255, 255, 255, 1], parentBgLight: [255, 255, 255, 1] }) },
  ];
  // keep 1: the prior does nothing, only the cap can pull it.
  const big = { minArea: 0.1, lightMin: 0.85, target: 0.21, keep: 1 };
  const capped = T.buildMapping(model, rows, { big, separate: false });
  assert.ok(Lof(capped.mapping['bg|255,255,255,1']) <= 0.235, `canvas L ${Lof(capped.mapping['bg|255,255,255,1'])}`);
  // Without a canvas row nothing is capped.
  const free = T.buildMapping(model, rows, { big, separate: false, canvas: false });
  assert.ok(Lof(free.mapping['bg|255,255,255,1']) >= Lof(capped.mapping['bg|255,255,255,1']) - 1e-6);
});

test('buildMapping: a big accent band is darkened by at most 0.2 OKLab L (4.50, Django Documentation band)', () => {
  const light = [68, 183, 139, 1];
  const rows = [{ prop: 'bg', light, ctx: ctx({ areaFrac: 0.09, depth: 2, tag: 'section', bgLight: light, parentBgLight: [255, 255, 255, 1] }) }];
  const out = T.buildMapping(model, rows, { separate: false, canvas: false }).mapping['bg|68,183,139,1'];
  const lo = M.rgbToOklab(out)[0];
  const li = M.rgbToOklab(light)[0];
  assert.ok(lo >= li - 0.2 - 1e-3 && lo <= li, `L ${lo} vs light ${li}`);
});

test('buildMapping: a bright saturated bar the model leaves light takes a deep shade of its hue (4.108)', () => {
  const light = [255, 226, 124, 1];
  const key = 'bg|255,226,124,1';
  for (const depth of [1, 2, 3, 5, 8]) {
    const rows = [{ prop: 'bg', light, ctx: ctx({ areaFrac: 0.05, depth, tag: 'div', bgLight: light, parentBgLight: [255, 255, 255, 1] }) }];
    const plain = M.rgbToOklab(T.buildMapping(model, rows, { separate: false, canvas: false, accentDarken: false }).mapping[key]);
    const out = M.rgbToOklab(T.buildMapping(model, rows, { separate: false, canvas: false }).mapping[key]);
    if (plain[0] > 0.65) {
      assert.ok(Math.abs(out[0] - 0.45) < 0.01, `depth ${depth}: L ${out[0]}`);
      assert.ok(Math.hypot(out[1], out[2]) > 0.05, 'keeps its hue');
    } else {
      assert.ok(Math.abs(out[0] - plain[0]) < 1e-3, `depth ${depth}: untouched below the trigger`);
    }
  }
});

test('siteNearBlackBg: a neutral near-black bg over a whole viewport is found; a small one or pure black is not (4.107)', () => {
  const b = (light, areaFrac) => ({ prop: 'bg', light, ctx: ctx({ areaFrac }) });
  const hit = T.siteNearBlackBg([b([11, 11, 11, 1], 0.9), b([11, 11, 11, 1], 0.75), b([255, 255, 255, 1], 15)]);
  assert.ok(hit && hit.key === '11,11,11' && Math.abs(hit.ink[0] - 0.15) < 0.01, JSON.stringify(hit));
  assert.equal(T.siteNearBlackBg([b([11, 11, 11, 1], 0.5)]), null); // a footer band, not the design's page
  assert.equal(T.siteNearBlackBg([b([0, 0, 0, 1], 2)]), null); // video/overlay black
  assert.equal(T.siteNearBlackBg([b([11, 11, 11, 0.5], 2)]), null); // translucent scrim
});

test('siteTint: tinted dark text grays give a hue; neutral or colored text gives none (4.52)', () => {
  const t = (light) => ({ prop: 'text', light, ctx: ctx({ hasText: true }) });
  const slate = T.siteTint([t([3, 7, 18, 1]), t([75, 85, 99, 1]), t([17, 24, 39, 1]), t([37, 99, 235, 1])]);
  assert.ok(slate && Math.cos(slate.h - (-1.7)) > 0.9, JSON.stringify(slate));
  assert.equal(T.siteTint([t([0, 0, 0, 1]), t([51, 51, 51, 1]), t([3, 7, 18, 1])]), null);
  assert.equal(T.siteTint([t([12, 60, 38, 1]), t([12, 60, 38, 1])]), null); // dark green text is a color, not a gray
});

test('siteNearBlack: a tinted near-black ink is found; neutral black or a lighter slate is not (4.70)', () => {
  const t = (light) => ({ prop: 'text', light, ctx: ctx({ hasText: true }) });
  const ink = T.siteNearBlack([t([3, 7, 18, 1]), t([75, 85, 99, 1]), t([17, 24, 39, 1])]);
  assert.ok(ink && ink[0] < 0.2 && ink[2] < -0.015, JSON.stringify(ink));
  assert.equal(T.siteNearBlack([t([0, 0, 0, 1]), t([51, 51, 51, 1])]), null);
  assert.equal(T.siteNearBlack([t([33, 53, 71, 1]), t([33, 53, 71, 1])]), null);
});

test('buildMapping: a few big heading boxes do not decide the color of all body text (4.86, mailchimp)', () => {
  const brown = [35, 30, 21, 1];
  const page = (h3Area) => [
    { prop: 'bg', light: [255, 255, 255, 1], ctx: ctx({ areaFrac: 8.8, depth: 0, tag: 'body' }) },
    ...Array.from({ length: 20 }, () => ({ prop: 'text', light: brown, ctx: ctx({ tag: 'p', areaFrac: 0.002, depth: 6, hasText: true }) })),
    ...Array.from({ length: 5 }, () => ({ prop: 'text', light: brown, ctx: ctx({ tag: 'h3', areaFrac: h3Area, depth: 5, fontSize: 28, fontWeight: 700, isHeading: true, hasText: true }) })),
  ];
  const dist = (opts) => {
    const a = M.rgbToOklab(T.buildMapping(model, page(0.012), opts).mapping['text|35,30,21,1']);
    const b = M.rgbToOklab(T.buildMapping(model, page(0.029), opts).mapping['text|35,30,21,1']);
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  };
  // Heading boxes past the cap (0.012 vs 0.029 of the viewport) no longer move the text color.
  assert.ok(dist({}) < 0.002, 'default ' + dist({}));
  assert.ok(dist({ weight: 'area' }) > 0.005, 'plain area weights: ' + dist({ weight: 'area' }));
});

test('ensureContrast: the walk up reaches pure white before flipping to dark text (4.99, libreoffice.org)', () => {
  const out = T.ensureContrast([230, 230, 230], { r: 15, g: 135, b: 0 });
  assert.ok(out[0] >= 250 && out[1] >= 250 && out[2] >= 250, String(out));
  // A green where even white fails still flips to dark text (vuejs, #059562).
  const v = T.ensureContrast([255, 255, 255], { r: 5, g: 149, b: 98 });
  assert.ok(v[0] < 60, String(v));
});

test('movedColors: small shade moves do not count, a visible move or a new color does (4.115)', () => {
  const a = { 'text|35,30,21,1': [212, 206, 197], 'bg|255,255,255,1': [20, 20, 20] };
  assert.deepStrictEqual(T.movedColors(a, { ...a, 'text|35,30,21,1': [204, 198, 190] }), []);
  assert.deepStrictEqual(T.movedColors(a, { 'bg|255,255,255,1': [20, 20, 20] }), []); // a color that is gone
  assert.deepStrictEqual(T.movedColors(a, { ...a, 'text|35,30,21,1': [188, 183, 176] }), ['text|35,30,21,1']);
  assert.deepStrictEqual(T.movedColors(a, { ...a, 'bg|240,240,240,1': [30, 30, 30] }), ['bg|240,240,240,1']);
  assert.strictEqual(T.movedColors(null, a), null);
});

test('buildMapping: see-through neutral boxes end dark, dark ones stay (4.128, espn.com labels on photos)', () => {
  const pill = (light) => ({ prop: 'bg', light, ctx: ctx({ areaFrac: 0.001, depth: 14, tag: 'div', hasText: true }) });
  const page = { prop: 'bg', light: [255, 255, 255, 1], ctx: ctx({ areaFrac: 5, depth: 0, tag: 'body' }) };
  const m = T.buildMapping(model, [page, pill([255, 255, 255, 0.8]), pill([72, 73, 74, 0.7]), pill([255, 255, 255, 0.2])]).mapping;
  const L = (k) => M.rgbToOklab(m[k])[0];
  assert.ok(L('bg|255,255,255,0.8') <= 0.31, `light glass L ${L('bg|255,255,255,0.8')}`);
  assert.deepStrictEqual([...m['bg|72,73,74,0.7']], [72, 73, 74]);
});

test('whiteTextBars: bars whose text is all white, links included (sport.ro)', () => {
  const T = require('../lib/theme.js');
  const green = [38, 179, 75, 1], orange = [240, 150, 20, 1];
  const row = (prop, light, bgLight) => ({ prop, light, ctx: { bgLight } });
  const s = T.whiteTextBars([row('link', [255, 255, 255, 1], green), row('text', [255, 255, 255, 1], orange), row('text', [20, 20, 20, 1], orange)]);
  assert.strictEqual(s.size, 1);
  assert.ok([...s][0].includes('38'));
});
