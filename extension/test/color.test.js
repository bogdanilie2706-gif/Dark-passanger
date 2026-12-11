const test = require('node:test');
const assert = require('node:assert');
const C = require('../lib/color.js');

test('parse', () => {
  assert.deepStrictEqual(C.parse('rgb(1, 2, 3)'), { r: 1, g: 2, b: 3, a: 1 });
  assert.deepStrictEqual(C.parse('rgba(10,20,30,0.5)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.deepStrictEqual(C.parse('rgb(10 20 30)'), { r: 10, g: 20, b: 30, a: 1 });
  assert.deepStrictEqual(C.parse('rgb(10 20 30 / 0.25)'), { r: 10, g: 20, b: 30, a: 0.25 });
  assert.deepStrictEqual(C.parse('rgb(10 20 30 / 50%)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.deepStrictEqual(C.parse('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepStrictEqual(C.parse('#1a0dab'), { r: 26, g: 13, b: 171, a: 1 });
  assert.deepStrictEqual(C.parse('#00000080'), { r: 0, g: 0, b: 0, a: 0.502 });
  assert.deepStrictEqual(C.parse('transparent'), { r: 0, g: 0, b: 0, a: 0 });
  assert.strictEqual(C.parse('currentcolor'), null);
  assert.strictEqual(C.parse('oklch(0.5 0.1)'), null);
  assert.strictEqual(C.parse('rgb(1,2)'), null);
  assert.strictEqual(C.parse(null), null);
});

test('toCss', () => {
  assert.strictEqual(C.toCss({ r: 1, g: 2, b: 3, a: 1 }), 'rgb(1, 2, 3)');
  assert.strictEqual(C.toCss({ r: 1, g: 2, b: 3, a: 0.12345 }), 'rgba(1, 2, 3, 0.123)');
});

test('oklch round trip', () => {
  for (let i = 0; i < 50; i++) {
    const c = {
      r: Math.floor(Math.random() * 256),
      g: Math.floor(Math.random() * 256),
      b: Math.floor(Math.random() * 256),
    };
    const back = C.oklchToRgb(C.rgbToOklch(c));
    assert.ok(Math.abs(back.r - c.r) <= 1 && Math.abs(back.g - c.g) <= 1 && Math.abs(back.b - c.b) <= 1, JSON.stringify([c, back]));
  }
});

test('oklch known values and gamut clamp', () => {
  const w = C.rgbToOklch({ r: 255, g: 255, b: 255 });
  assert.ok(Math.abs(w.l - 1) < 1e-3);
  assert.ok(C.rgbToOklch({ r: 0, g: 0, b: 0 }).l < 1e-6);
  const o = C.oklchToRgb({ l: 0.5, c: 0.5, h: 150 });
  for (const k of ['r', 'g', 'b']) assert.ok(o[k] >= 0 && o[k] <= 255);
});

test('luminance and contrast', () => {
  const W = { r: 255, g: 255, b: 255 };
  const K = { r: 0, g: 0, b: 0 };
  assert.ok(Math.abs(C.contrast(W, K) - 21) < 1e-9);
  assert.ok(Math.abs(C.contrast(K, W) - 21) < 1e-9);
  assert.strictEqual(C.contrast(W, W), 1);
});

test('extractColors / replaceColors', () => {
  const g = 'linear-gradient(to right, rgb(255, 255, 255) 0%, rgba(0, 0, 0, 0.5) 100%)';
  const ex = C.extractColors(g);
  assert.strictEqual(ex.length, 2);
  assert.strictEqual(ex[0].css, 'rgb(255, 255, 255)');
  assert.strictEqual(ex[1].css, 'rgba(0, 0, 0, 0.5)');
  for (const e of ex) assert.strictEqual(g.substr(e.index, e.length), e.css);
  assert.strictEqual(
    C.replaceColors(g, (c) => (c.startsWith('rgba') ? 'X' : 'Y')),
    'linear-gradient(to right, Y 0%, X 100%)'
  );
  const url = 'url("a.png"), radial-gradient(circle, rgb(1, 2, 3), rgba(4, 5, 6, 0.1))';
  assert.strictEqual(C.extractColors(url).length, 2);
  assert.strictEqual(C.replaceColors(url, () => 'Z'), 'url("a.png"), radial-gradient(circle, Z, Z)');
  assert.deepStrictEqual(C.extractColors('none'), []);
  assert.strictEqual(C.replaceColors('none', () => 'Z'), 'none');
});

test('safeCssColor: only our own rgb()/rgba() form, hex or transparent reach CSS text (6.9)', () => {
  for (const ok of ['rgb(1, 2, 3)', 'rgba(10, 20, 30, 0.5)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, .25)', '#fff', '#a1b2c3d4', 'transparent']) assert.equal(C.safeCssColor(ok), ok);
  for (const bad of ['red;}body{display:none', 'rgb(1, 2, 3);}html{}', '</style><script>', 'rgb(1, 2, 3)"', "rgb(1,2,3)'", 'rgb(NaN, 0, 0)', 'url(x)', 'rgb(1, 2, 3) !important', '', null, undefined, 5, {}]) {
    assert.equal(C.safeCssColor(bad), null, String(bad));
  }
});

test('safeCssValue: gradients and quoted data URLs pass; anything that can end a declaration does not (6.9)', () => {
  for (const ok of ['linear-gradient(rgb(1, 2, 3), rgba(4, 5, 6, 0.5))', 'url("data:image/svg+xml;base64,AAAA"), linear-gradient(red, blue)']) assert.equal(C.safeCssValue(ok), ok);
  for (const bad of ['red;}body{display:none', 'linear-gradient(red, blue)}', 'url("x</style>")', 'url("a\\"); }")', 'url("unterminated', "url('a\nb')", 'url(a;b)', 'x !important', null]) {
    assert.equal(C.safeCssValue(bad), null, String(bad));
  }
});

test('cssUrl: quotes, backslashes and newlines are escaped (6.9)', () => {
  assert.equal(C.cssUrl('data:image/png;base64,AAA'), 'url("data:image/png;base64,AAA")');
  assert.equal(C.cssUrl('a"b\\c\nd'), 'url("a\\"b\\\\c\\a d")');
  const u = C.cssUrl('x");background:red;("');
  const inner = u.slice(5, -2); // between url(" and ")
  assert.ok(!/(^|[^\\])"/.test(inner), u); // every quote inside is escaped
});
