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
  assert.strictEqual(r.version, model.version);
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
  assert.strictEqual(T.parseColor('lab(1 2 3)'), null);
});
