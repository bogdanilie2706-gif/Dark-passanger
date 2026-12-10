const test = require('node:test');
const assert = require('node:assert');
const D = require('../pdf/darken.js');
const M = require('../lib/model.js');

const hue = (rgb) => { const [, a, b] = D.rgbToOklab(...rgb); return Math.atan2(b, a) * 180 / Math.PI; };
const dh = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };

test('mapColor: white paper becomes the dark page, black ink light text with >= 7:1', () => {
  const page = D.mapColor(255, 255, 255);
  const ink = D.mapColor(0, 0, 0);
  assert.ok(M.rgbToOklab(page)[0] < 0.25, String(page));
  assert.ok(M.contrast(ink, page) >= 7, `${ink} on ${page}: ${M.contrast(ink, page)}`);
  assert.ok(M.contrast(D.mapColor(26, 26, 26), page) >= 7);
});

test('mapColor: chart colors keep their hue', () => {
  for (const c of [[217, 51, 51], [51, 153, 77], [51, 102, 217], [242, 166, 26], [0, 51, 204]]) {
    const out = D.mapColor(...c);
    assert.ok(dh(hue(c), hue(out)) < 8, `${c} -> ${out}: dH ${dh(hue(c), hue(out))}`);
  }
});

test('imageRects: images under nested transforms and form XObjects, masks ignored', () => {
  const OPS = { save: 10, restore: 11, transform: 12, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, paintImageXObject: 85, paintInlineImageXObject: 86, paintImageXObjectRepeat: 88, paintImageMaskXObject: 83 };
  const fnArray = [10, 12, 85, 11, 74, 12, 86, 75, 83];
  const argsArray = [null, [480, 0, 0, 320, 60, 420], ['img1'], null, [[1, 0, 0, 1, 100, 0], null], [10, 0, 0, 20, 0, 0], [{}], null, [{}]];
  const rects = D.imageRects({ fnArray, argsArray }, OPS);
  assert.deepStrictEqual(rects, [[60, 420, 540, 740], [100, 0, 110, 20]]);
});

test('darkenPixels: skipped rectangles stay identical, the rest is mapped', () => {
  const w = 4, h = 2;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  data.set([10, 200, 30, 255], (1 * w + 2) * 4); // inside the skip box
  D.darkenPixels(data, w, h, [[2, 0, 4, 2]]);
  assert.deepStrictEqual(Array.from(data.slice(0, 4)), [...D.mapColor(255, 255, 255), 255]);
  assert.deepStrictEqual(Array.from(data.slice((1 * w + 2) * 4, (1 * w + 2) * 4 + 4)), [10, 200, 30, 255]);
  assert.deepStrictEqual(Array.from(data.slice(2 * 4, 3 * 4)), [255, 255, 255, 255]);
});

test('mapColor: saturated colors keep their lightness (clamped readable), neutrals invert', () => {
  const L = (c) => M.rgbToOklab(c)[0];
  const orange = [242, 166, 26];
  assert.ok(Math.abs(L(D.mapColor(...orange)) - L(orange)) < 0.02);
  const darkRed = [179, 26, 26];
  assert.ok(L(D.mapColor(...darkRed)) >= 0.6, 'dark red text is lifted to stay readable');
  const gray = [237, 237, 237];
  assert.ok(L(D.mapColor(...gray)) < 0.3, 'light gray fills become dark');
});
