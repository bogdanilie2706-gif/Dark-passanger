const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

function buf(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b, a] = fn(i);
    d.set([r, g, b, a], i * 4);
  }
  return d;
}

test('black glyph on transparency is inverted', () => {
  const d = buf(16, 16, (i) => (i % 4 === 0 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  const r = A.classifyIconPixels(d, 16, 16);
  assert.strictEqual(r.invert, true);
  assert.ok(r.transparentFrac >= 0.3);
});

test('white glyph on transparency is not inverted', () => {
  const d = buf(16, 16, (i) => (i % 4 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  assert.strictEqual(A.classifyIconPixels(d, 16, 16).invert, false);
});

test('colorful opaque photo-like buffer is not inverted', () => {
  const d = buf(16, 16, (i) => [(i * 37) % 256, (i * 91) % 256, (i * 13) % 256, 255]);
  const r = A.classifyIconPixels(d, 16, 16);
  assert.strictEqual(r.invert, false);
  assert.strictEqual(r.transparentFrac, 0);
});

test('dark colorful icon on transparency is not inverted', () => {
  const d = buf(16, 16, (i) => (i % 4 === 0 ? [120, 0, 0, 255] : [0, 0, 0, 0]));
  assert.strictEqual(A.classifyIconPixels(d, 16, 16).invert, false);
});

test('fully transparent buffer is not inverted', () => {
  assert.strictEqual(A.classifyIconPixels(new Uint8ClampedArray(64), 4, 4).invert, false);
});

test('isLogoSized: wide-but-short wordmarks qualify, banners and photos do not', () => {
  assert.strictEqual(A.isLogoSized(140, 22, 300, 47), true);
  assert.strictEqual(A.isLogoSized(0, 0, 300, 47), true, 'not laid out: natural size');
  assert.strictEqual(A.isLogoSized(1200, 60, 1200, 60), false);
  assert.strictEqual(A.isLogoSized(300, 200, 300, 200), false);
  assert.strictEqual(A.isLogoSized(0, 0, 0, 0), false);
});
