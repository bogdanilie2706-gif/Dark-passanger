const test = require('node:test');
const assert = require('node:assert');
const CC = require('../lib/csscolor.js');
const C = require('../lib/color.js');
const D = require('../lib/detect.js');
const T = require('../lib/theme.js');

const near = (got, want, tol = 2) => {
  assert.ok(got && want.every((w, i) => Math.abs(got[i] - w) <= (i === 3 ? 0.001 : tol)), `${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
};

test('oklch', () => {
  near(CC.parse('oklch(0.628 0.2577 29.23)'), [255, 0, 0, 1]);
  near(CC.parse('oklch(1 0 0)'), [255, 255, 255, 1], 0);
  near(CC.parse('oklch(0 0 0)'), [0, 0, 0, 1], 0);
  near(CC.parse('oklch(0.145 0 none)'), [10, 10, 10, 1], 1);
  near(CC.parse('oklch(100% 0 0)'), [255, 255, 255, 1], 0);
  near(CC.parse('oklch(0.628 0.2577 29.23 / 0.5)'), [255, 0, 0, 0.5]);
  near(CC.parse('oklch(0.628 0.2577 29.23 / 50%)'), [255, 0, 0, 0.5]);
  near(CC.parse('oklch(0.628 0.2577 0.0812turn)'), [255, 0, 0, 1], 4);
  // Tailwind v4 slate-900 is about #0f172b
  near(CC.parse('oklch(0.208 0.042 265.755)'), [15, 23, 43, 1], 3);
  // out of gamut: chroma is reduced, result stays a valid color
  const g = CC.parse('oklch(0.5 0.5 150)');
  assert.ok(g.slice(0, 3).every((v) => v >= 0 && v <= 255));
});

test('oklab', () => {
  near(CC.parse('oklab(1 0 0)'), [255, 255, 255, 1], 0);
  near(CC.parse('oklab(0.628 0.2249 0.1258)'), [255, 0, 0, 1]);
  near(CC.parse('oklab(0.5 0.1 -0.05 / 0.8)').slice(3), [0.8], 0);
});

test('lab / lch (D50)', () => {
  near(CC.parse('lab(54.29 80.8 69.89)'), [255, 0, 0, 1], 2);
  near(CC.parse('lab(100 0 0)'), [255, 255, 255, 1], 1);
  near(CC.parse('lab(0 0 0 / 25%)'), [0, 0, 0, 0.25], 0);
  near(CC.parse('lch(54.29 106.84 40.85)'), [255, 0, 0, 1], 2);
  near(CC.parse('lch(100% 0 none)'), [255, 255, 255, 1], 1);
});

test('color()', () => {
  assert.deepStrictEqual(CC.parse('color(srgb 1 0 0)'), [255, 0, 0, 1]);
  assert.deepStrictEqual(CC.parse('color(srgb 0.5 0.5 0.5 / 0.25)'), [128, 128, 128, 0.25]);
  assert.deepStrictEqual(CC.parse('color(srgb 100% 0% 0% / 50%)'), [255, 0, 0, 0.5]);
  near(CC.parse('color(srgb-linear 0.2140 0.2140 0.2140)'), [128, 128, 128, 1]);
  near(CC.parse('color(display-p3 1 1 1)'), [255, 255, 255, 1], 1);
  near(CC.parse('color(display-p3 1 0 0)'), [255, 0, 0, 1]); // outside sRGB -> clamped
  near(CC.parse('color(display-p3 0.5 0.5 0.5)'), [128, 128, 128, 1], 2);
  assert.strictEqual(CC.parse('color(rec2020 1 0 0)'), null);
});

test('garbage -> null', () => {
  for (const s of ['oklch(0.5 0.1)', 'oklch(a b c)', 'lab(1 2 3 4)', 'color(srgb 1 0)', 'oklch(0.5 0.1 20 / )', 'oklch(0.5 0.1 20 / 1 2)', 'oklch(0.5 10% 20%)', 'rgb(1,2,3)', '', null, 5]) {
    assert.strictEqual(CC.parse(s), null, String(s));
  }
});

test('wired into color.js, detect.js, theme.js with their own shapes', () => {
  assert.deepStrictEqual(C.parse('oklch(1 0 0 / 0.5)'), { r: 255, g: 255, b: 255, a: 0.5 });
  assert.deepStrictEqual(D.parseRgb('oklch(1 0 0)'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepStrictEqual(T.parseColor('OKLCH(1 0 0 / 0.5)'), [255, 255, 255, 0.5]);
  assert.deepStrictEqual(T.parseColor('color(srgb 1 0 0 / 0.25)'), [255, 0, 0, 0.25]);
  assert.strictEqual(T.parseColor('oklch(1 0)'), null);
});

test('gradient helpers see modern colors', () => {
  const g = 'linear-gradient(rgb(1, 2, 3), oklch(1 0 0) 50%, color(srgb 1 0 0 / 0.5))';
  assert.strictEqual(C.extractColors(g).length, 3);
  assert.strictEqual(C.replaceColors(g, () => 'X'), 'linear-gradient(X, X 50%, X)');
});
