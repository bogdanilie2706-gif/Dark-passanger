const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../pdf/darken.js');

test('textPieces: clipped, cut into pieces about 3 heights wide', () => {
  const p = D.textPieces([[10, 5, 130, 15], [0, 0, 1, 1], [90, 95, 120, 130]], 100, 100);
  assert.deepStrictEqual(p, [[10, 5, 40, 15], [40, 5, 70, 15], [70, 5, 100, 15], [90, 95, 100, 100]]);
});

function page(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = fn(x, y); d.set([c[0], c[1], c[2], 255], (y * w + x) * 4); }
  return d;
}

test('unifyText: a word drawn half black, half white on an orange fill gets one readable color', () => {
  const w = 60, h = 20;
  const ink = (x, y) => y >= 6 && y < 14 && x % 4 < 2 && x >= 4 && x < 56; // letter stems
  const before = page(w, h, (x, y) => (ink(x, y) ? [0, 0, 0] : [255, 150, 0]));
  const after = page(w, h, (x, y) => (ink(x, y) ? ((x >> 3) % 2 ? [0, 0, 0] : [232, 232, 232]) : [255, 150, 0])); // letters alternate
  const n = D.unifyText(before, after, w, h, [[2, 4, 58, 16]]);
  assert.ok(n >= 1);
  const colors = new Set();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (ink(x, y)) { const i = (y * w + x) * 4; colors.add(after.slice(i, i + 3).join()); }
  assert.strictEqual(colors.size, 1);
  const c = [...colors][0].split(',').map(Number);
  assert.ok(D.contrast(c, [255, 150, 0]) >= 4.5);
});

test('unifyText: plain text that is already one readable color is left alone', () => {
  const w = 40, h = 16;
  const ink = (x, y) => y >= 4 && y < 12 && x % 3 === 0;
  const before = page(w, h, (x, y) => (ink(x, y) ? [0, 0, 0] : [255, 255, 255]));
  const after = page(w, h, (x, y) => (ink(x, y) ? [232, 232, 232] : [27, 27, 27]));
  const copy = after.slice();
  assert.strictEqual(D.unifyText(before, after, w, h, [[0, 2, 40, 14]]), 0);
  assert.deepStrictEqual(after, copy);
});

test('unifyText: text inside a kept picture is skipped', () => {
  const w = 40, h = 16;
  const ink = (x, y) => y >= 4 && y < 12 && x % 3 === 0;
  const before = page(w, h, (x, y) => (ink(x, y) ? [0, 0, 0] : [255, 150, 0]));
  const after = page(w, h, (x, y) => (ink(x, y) ? (x < 20 ? [0, 0, 0] : [232, 232, 232]) : [255, 150, 0]));
  assert.strictEqual(D.unifyText(before, after, w, h, [[0, 2, 40, 14]], [[0, 0, 40, 16]]), 0);
});

test('keepWhiteGlyphs: white letters on a kept colored fill keep their white; paper and gray fills are left alone', () => {
  const w = 200, h = 60;
  const glyph = (x, y) => y >= 14 && y < 26 && ((x >= 20 && x < 23) || (x >= 30 && x < 38 && (y < 16 || y >= 24 || x < 32 || x >= 36)));
  const red = [230, 40, 40];
  const before = page(w, h, (x, y) => (glyph(x, y) ? [255, 255, 255] : red));
  const after = page(w, h, (x, y) => (glyph(x, y) ? (x < 25 ? [27, 27, 27] : [255, 255, 255]) : red)); // the thin stem went dark
  assert.strictEqual(D.keepWhiteGlyphs(before, after, w, h), 1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (glyph(x, y)) { const i = (y * w + x) * 4; assert.deepStrictEqual([...after.slice(i, i + 3)], [255, 255, 255]); }
  // the same on a gray fill, or where the fill itself was remapped: untouched
  const grayB = page(w, h, (x, y) => (glyph(x, y) ? [255, 255, 255] : [120, 120, 120]));
  const grayA = page(w, h, (x, y) => (glyph(x, y) ? [27, 27, 27] : [120, 120, 120]));
  assert.strictEqual(D.keepWhiteGlyphs(grayB, grayA, w, h), 0);
  const movedA = page(w, h, (x, y) => (glyph(x, y) ? [27, 27, 27] : [120, 20, 20]));
  assert.strictEqual(D.keepWhiteGlyphs(before, movedA, w, h), 0);
});

test('keepWhiteGlyphs: the holes of bold colored letters on white paper are not white letters (7.33)', () => {
  const w = 200, h = 60;
  const orange = [232, 114, 36];
  const hole = (x, y) => x >= 34 && x < 38 && y >= 22 && y < 34;
  const letter = (x, y) => x >= 28 && x < 44 && y >= 16 && y < 40 && !hole(x, y);
  const make = (paper) => [page(w, h, (x, y) => (letter(x, y) ? orange : [255, 255, 255])), page(w, h, (x, y) => (letter(x, y) ? orange : paper))];
  const [before, after] = make([27, 27, 27]);
  assert.strictEqual(D.keepWhiteGlyphs(before, after, w, h, [], [[20, 12, 120, 44]]), 0);
  const i = (25 * w + 35) * 4;
  assert.deepStrictEqual([...after.slice(i, i + 3)], [27, 27, 27]);
});

test('see-through pictures: soft shadows are told from icons, the page shows dark through cut-outs (7.33, 7.34)', () => {
  const w = 60, h = 60;
  const rgba = (fn) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(fn(x, y), (y * w + x) * 4); return d; };
  const edge = (x, y) => Math.min(x, y, w - 1 - x, h - 1 - y);
  const shadow = rgba((x, y) => [0, 0, 0, Math.min(190, edge(x, y) * 14)]);
  const icon = rgba((x, y) => [0, 0, 0, edge(x, y) > 20 ? 255 : edge(x, y) === 20 ? 128 : 0]);
  assert.strictEqual(D.isSoftShadow(shadow, w, h), true);
  assert.strictEqual(D.isSoftShadow(icon, w, h), false);
  // a cut-out brown thing drawn on white: around it the dark page, itself as drawn, its edge a mix
  const cut = rgba((x, y) => [140, 100, 60, edge(x, y) > 20 ? 255 : edge(x, y) === 20 ? 128 : 0]);
  const over = (l) => rgba((x, y) => { const i = (y * w + x) * 4; const a = l[i + 3] / 255; return [0, 1, 2].map((k) => l[i + k] * a + 255 * (1 - a)).concat(255); });
  const before = over(cut);
  const data = before.slice();
  D.blendLayer(before, data, w, h, cut, [0, 0, w, h]);
  const at = (d, x, y) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  assert.deepStrictEqual(at(data, 2, 2), D.mapColor(255, 255, 255).map(Math.round));
  assert.deepStrictEqual(at(data, 30, 30), [140, 100, 60]);
  assert.ok(Math.max(...at(data, 20, 30)) < 100, String(at(data, 20, 30)));
  // boxes of photos that stay are not touched
  const kept = before.slice();
  D.blendLayer(before, kept, w, h, cut, [0, 0, w, h], [[0, 0, w, h]]);
  assert.deepStrictEqual([...kept], [...before]);
});

test('pictures inside a soft mask are not on the page; white shapes keep their place in the drawing order (7.34)', () => {
  const OPS = { save: 1, restore: 2, transform: 3, beginGroup: 4, endGroup: 5, paintImageXObject: 6, setFillRGBColor: 7, constructPath: 8, fill: 9, paintFormXObjectBegin: 10, paintFormXObjectEnd: 11 };
  const ops = [
    [OPS.save], [OPS.transform, [100, 0, 0, 50, 10, 20]], [OPS.paintImageXObject, ['photo']], [OPS.restore],
    [OPS.beginGroup, [{ smask: { subtype: 'Luminosity' } }]], [OPS.transform, [600, 0, 0, 800, 0, 0]], [OPS.paintImageXObject, ['mask']], [OPS.endGroup, []],
  ];
  const list = { fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1]) };
  assert.deepStrictEqual(D.imageDraws(list, OPS).map((d) => [d.src, d.box]), [['photo', [10, 20, 110, 70]]]);
  const shapes = [[OPS.setFillRGBColor, ['#ffffff']], [OPS.constructPath, [OPS.fill, [], [1, 2, 30, 40]]], [OPS.setFillRGBColor, ['#ff0000']], [OPS.constructPath, [OPS.fill, [], [5, 5, 9, 9]]]];
  assert.deepStrictEqual(D.whiteFills({ fnArray: shapes.map((o) => o[0]), argsArray: shapes.map((o) => o[1]) }, OPS), [{ box: [1, 2, 30, 40], order: 1 }]);
});

test('edges of a kept photo: a half-white outer line turns dark, white paper drawn over its corner too (7.33, 7.34)', () => {
  const w = 60, h = 60;
  const inBox = (x, y) => x >= 10 && x < 50 && y >= 10 && y < 50;
  const at = (d, x, y) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  const dark = D.mapColor(255, 255, 255).map(Math.round);
  const photo = [40, 90, 140];
  const half = [148, 173, 198];
  const before = page(w, h, (x, y) => (!inBox(x, y) ? [255, 255, 255] : y === 10 ? half : photo));
  const data = page(w, h, (x, y) => (!inBox(x, y) ? dark : y === 10 ? half : photo));
  D.trimEdges(before, data, w, h, [10, 10, 50, 50]);
  assert.ok(Math.max(...at(data, 30, 10)) < 110, String(at(data, 30, 10)));
  assert.deepStrictEqual(at(data, 30, 30), photo);
  assert.deepStrictEqual(at(data, 30, 49), photo);
  // a white sheet over the left part runs on into the paper; a white spot inside the photo does not
  const sheet = (x, y) => x < 18;
  const spot = (x, y) => x >= 30 && x < 36 && y >= 30 && y < 36;
  const colors = (x, y) => (!inBox(x, y) || sheet(x, y) || spot(x, y) ? [255, 255, 255] : photo);
  const b2 = page(w, h, colors);
  const d2 = page(w, h, (x, y) => (inBox(x, y) ? colors(x, y) : dark));
  D.uncoverPaper(b2, d2, w, h, [10, 10, 50, 50], [[0, 0, 18, 60], [28, 28, 38, 38]]);
  assert.deepStrictEqual(at(d2, 14, 30), dark);
  assert.deepStrictEqual(at(d2, 32, 32), [255, 255, 255]);
  assert.deepStrictEqual(at(d2, 24, 30), photo);
});
