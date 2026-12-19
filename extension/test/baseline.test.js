const test = require('node:test');
const assert = require('node:assert');
const C = require('../lib/color.js');
const B = require('../lib/baseline.js');

const WHITE = { r: 255, g: 255, b: 255, a: 1 };
const hueDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('white bg becomes dark with l about 0.18', () => {
  const m = B.mapColor('bg', WHITE);
  assert.ok(Math.abs(C.rgbToOklch(m).l - B.BG_L_MIN) < 0.01);
  assert.strictEqual(m.a, 1);
});

test('already dark bg is unchanged', () => {
  const d = { r: 20, g: 24, b: 30, a: 1 };
  assert.deepStrictEqual(B.mapColor('bg', d), d);
});

test('mid grey bg lands near 0.38', () => {
  const m = B.mapColor('bg', { r: 150, g: 150, b: 150, a: 1 });
  const l = C.rgbToOklch(m).l;
  assert.ok(l > 0.3 && l < 0.45, String(l));
});

test('black text on mapped white bg has contrast >= 4.5', () => {
  const bg = B.mapColor('bg', WHITE);
  const t = B.mapColor('text', { r: 0, g: 0, b: 0, a: 1 }, { bg });
  assert.ok(C.contrast(t, bg) >= B.MIN_CONTRAST);
  assert.ok(Math.abs(C.rgbToOklch(t).l - B.TEXT_L_MAX) < 0.02);
});

test('blue link keeps hue and is readable', () => {
  const bg = B.mapColor('bg', WHITE);
  const src = C.parse('#1a0dab');
  const t = B.mapColor('text', src, { bg });
  assert.ok(C.contrast(t, bg) >= B.MIN_CONTRAST);
  assert.ok(hueDiff(C.rgbToOklch(t).h, C.rgbToOklch(src).h) < 5);
});

test('light text is kept', () => {
  const t = { r: 230, g: 230, b: 230, a: 1 };
  assert.deepStrictEqual(B.mapColor('text', t), t);
});

test('alpha preserved for every role', () => {
  for (const role of ['bg', 'text', 'border']) {
    assert.strictEqual(B.mapColor(role, { r: 240, g: 240, b: 240, a: 0.37 }).a, 0.37);
    assert.strictEqual(B.mapColor(role, { r: 10, g: 10, b: 10, a: 0.37 }).a, 0.37);
  }
});

test('border is darker than text and lighter than bg floor', () => {
  const m = B.mapColor('border', { r: 221, g: 221, b: 221, a: 1 });
  const l = C.rgbToOklch(m).l;
  assert.ok(l > B.BG_L_MIN && l < 0.5, String(l));
});

test('clearCanvasScheme: a see-through frame keeps the scheme of the frame element, a painted one is ours (4.125)', () => {
  const { clearCanvasScheme } = require('../lib/apply.js');
  const win = (dark) => ({ matchMedia: () => ({ matches: dark }) });
  const none = { r: 0, g: 0, b: 0, a: 0 }, white = { r: 255, g: 255, b: 255, a: 1 };
  assert.strictEqual(clearCanvasScheme(win(true), none, none, 'none'), 'dark');
  assert.strictEqual(clearCanvasScheme(win(false), none, null, 'none'), 'light');
  assert.strictEqual(clearCanvasScheme(win(true), white, none, 'none'), '');
  assert.strictEqual(clearCanvasScheme(win(true), none, white, 'none'), '');
  assert.strictEqual(clearCanvasScheme(win(true), none, none, 'url(a.png)'), '');
});
