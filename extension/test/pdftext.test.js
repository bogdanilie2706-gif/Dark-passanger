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
