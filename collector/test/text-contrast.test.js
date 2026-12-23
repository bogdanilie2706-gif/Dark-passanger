import test from 'node:test';
import assert from 'node:assert';
import { contrast, dominantColor, pixelsPass, pictureFail, inkShare, insetReachesText } from '../text-contrast.js';

const px = (...runs) => Uint8Array.from(runs.flatMap(([n, r, g, b]) => Array(n).fill([r, g, b, 255]).flat()));
const BLACK = { r: 0, g: 0, b: 0 };

test('dominantColor: the most common color and its share', () => {
  const d = dominantColor(px([70, 255, 204, 0], [20, 0, 0, 0], [10, 120, 100, 0]));
  assert.deepStrictEqual(d, { r: 255, g: 204, b: 0, share: 0.7 });
  assert.strictEqual(dominantColor(new Uint8Array(0)), null);
});

test('contrast: WCAG ends', () => {
  assert.strictEqual(Math.round(contrast(BLACK, { r: 255, g: 255, b: 255 })), 21);
  assert.strictEqual(contrast(BLACK, BLACK), 1);
});

test('pixelsPass: clears text on a painted button, never unreadable text or a busy photo (4.123)', () => {
  assert.strictEqual(pixelsPass(BLACK, px([80, 255, 204, 0], [20, 0, 0, 0]), 4.5), true); // black on yellow
  assert.strictEqual(pixelsPass(BLACK, px([80, 21, 21, 21], [20, 0, 0, 0]), 4.5), false); // black on dark
  assert.strictEqual(pixelsPass(BLACK, px([100, 0, 0, 0]), 4.5), false); // only the text color to be seen
  assert.strictEqual(pixelsPass(BLACK, px([35, 255, 255, 255], [33, 90, 20, 20], [32, 20, 60, 90]), 4.5), false); // no clear background
  assert.strictEqual(pixelsPass(BLACK, px([100, 255, 255, 255]), 4.5), false); // the text itself is not to be seen
  assert.strictEqual(pixelsPass(BLACK, new Uint8Array(0), 4.5), false);
});

test('inkShare: share of pixels near the text color', () => {
  assert.strictEqual(inkShare(BLACK, new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255])), 0.5);
  assert.strictEqual(inkShare(BLACK, new Uint8Array(0)), 0);
});

test('insetReachesText: a 1px ring or a bottom line is no surface; a shadow that fills the box is', () => {
  assert.strictEqual(insetReachesText('rgb(75, 74, 72) 0px 0px 0px 1px inset', 120, 44), false);
  assert.strictEqual(insetReachesText('rgba(0, 0, 0, 0.5) 0px -2px 0px 0px inset', 120, 44), false);
  assert.strictEqual(insetReachesText('rgb(255, 240, 0) 0px -20px 0px 0px inset', 120, 24), true);
  assert.strictEqual(insetReachesText('rgb(0, 80, 0) 0px 0px 0px 100px inset', 120, 44), true);
});

test('pictureFail: text on a picture fails only with proof in the pixels (4.149)', () => {
  const LIGHT = { r: 241, g: 241, b: 241 };
  assert.strictEqual(Math.round(pictureFail(LIGHT, px([80, 229, 246, 255], [20, 241, 241, 241]), 4.5).k), 1); // near white on light blue
  assert.strictEqual(pictureFail(LIGHT, px([80, 0, 32, 61], [20, 241, 241, 241]), 4.5), null); // readable
  assert.strictEqual(pictureFail(LIGHT, px([35, 229, 246, 255], [33, 90, 20, 20], [32, 20, 60, 90]), 4.5), null); // a busy photo
  assert.strictEqual(pictureFail(LIGHT, px([100, 0, 98, 254]), 4.5), null); // hidden label of an icon
});
