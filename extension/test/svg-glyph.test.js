const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

const R = (left, top, width, height) => ({ left, top, width, height });

test('glyphOnShapes: dark letter on a yellow chip keeps its color (4.31, python.org)', () => {
  const chip = { rect: R(0, 0, 120, 30), L: 0.85, C: 0.16 };
  assert.strictEqual(A.glyphOnShapes(0.2, R(10, 8, 12, 14), [chip]), true);
});

test('glyphOnShapes: glyph outside the chip, light glyph, dark chip -> mapped as usual', () => {
  const chip = { rect: R(0, 0, 120, 30), L: 0.85, C: 0.16 };
  assert.strictEqual(A.glyphOnShapes(0.2, R(200, 8, 12, 14), [chip]), false);
  assert.strictEqual(A.glyphOnShapes(0.8, R(10, 8, 12, 14), [chip]), false);
  assert.strictEqual(A.glyphOnShapes(0.2, R(10, 8, 12, 14), [{ rect: R(0, 0, 120, 30), L: 0.3, C: 0.02 }]), false);
});

test('glyphOnShapes: a tiny dot is not a backdrop for a bigger glyph', () => {
  assert.strictEqual(A.glyphOnShapes(0.2, R(0, 0, 40, 40), [{ rect: R(18, 18, 4, 4), L: 0.9, C: 0.2 }]), false);
});

test('isMulticolorArtwork: two saturated hues = artwork, one hue or grays = icon', () => {
  assert.strictEqual(A.isMulticolorArtwork([{ C: 0.15, h: 250 }, { C: 0.17, h: 85 }, { C: 0, h: 0 }]), true);
  assert.strictEqual(A.isMulticolorArtwork([{ C: 0.15, h: 250 }, { C: 0.14, h: 252 }]), false);
  assert.strictEqual(A.isMulticolorArtwork([{ C: 0.01, h: 0 }, { C: 0.02, h: 90 }]), false);
});

test('sameInk: pieces of one wordmark are not each other\'s backdrop (4.82)', () => {
  assert.strictEqual(A.sameInk({ r: 54, g: 66, b: 184 }, { r: 54, g: 66, b: 184 }), true);
  assert.strictEqual(A.sameInk({ r: 255, g: 212, b: 59 }, { r: 30, g: 65, b: 94 }), false);
});

test('a line drawing with white surfaces is black and white too (4.79)', () => {
  const white = { L: 1, C: 0 };
  assert.equal(A.isBlackAndWhite([white], [{ L: 0.13, C: 0.02 }]), true);
  assert.equal(A.isBlackAndWhite([white], []), false); // a plain white icon
  assert.equal(A.isBlackAndWhite([white], [{ L: 0.6, C: 0.2 }]), false); // colored outline
  assert.equal(A.isBlackAndWhite([], [{ L: 0.13, C: 0 }]), false); // lines only: nothing to invert
});
