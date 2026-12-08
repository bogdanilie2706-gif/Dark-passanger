const test = require('node:test');
const assert = require('node:assert');
const D = require('../lib/detect.js');

test('mediaMentionsDark', () => {
  assert.strictEqual(D.mediaMentionsDark('(prefers-color-scheme:dark)'), true);
  assert.strictEqual(D.mediaMentionsDark('screen and (prefers-color-scheme: dark)'), true);
  assert.strictEqual(D.mediaMentionsDark('SCREEN AND ( Prefers-Color-Scheme :  DARK )'), true);
  assert.strictEqual(D.mediaMentionsDark('print, (prefers-color-scheme: dark)'), true);
  assert.strictEqual(D.mediaMentionsDark('(prefers-color-scheme: light)'), false);
  assert.strictEqual(D.mediaMentionsDark('not (prefers-color-scheme: dark)'), false);
  assert.strictEqual(D.mediaMentionsDark('not all and (prefers-color-scheme: dark)'), false);
  assert.strictEqual(D.mediaMentionsDark('(not (prefers-color-scheme: dark))'), false);
  assert.strictEqual(D.mediaMentionsDark('screen'), false);
  assert.strictEqual(D.mediaMentionsDark(''), false);
  assert.strictEqual(D.mediaMentionsDark(undefined), false);
});

test('parseRgb', () => {
  assert.deepStrictEqual(D.parseRgb('rgb(1, 2, 3)'), { r: 1, g: 2, b: 3, a: 1 });
  assert.deepStrictEqual(D.parseRgb('rgba(10,20,30,0.5)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.deepStrictEqual(D.parseRgb('rgb(10 20 30 / 0.25)'), { r: 10, g: 20, b: 30, a: 0.25 });
  assert.deepStrictEqual(D.parseRgb('rgb(10 20 30 / 50%)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.deepStrictEqual(D.parseRgb('rgba(0, 0, 0, 0)'), { r: 0, g: 0, b: 0, a: 0 });
  assert.strictEqual(D.parseRgb('transparent'), null);
  assert.strictEqual(D.parseRgb('#fff'), null);
  assert.strictEqual(D.parseRgb('rgb(1,2)'), null);
  assert.strictEqual(D.parseRgb(null), null);
});

test('relativeLuminance', () => {
  assert.strictEqual(D.relativeLuminance([0, 0, 0]), 0);
  assert.ok(Math.abs(D.relativeLuminance([255, 255, 255]) - 1) < 1e-9);
  assert.ok(Math.abs(D.relativeLuminance([255, 0, 0]) - 0.2126) < 1e-9);
  assert.ok(Math.abs(D.relativeLuminance([128, 128, 128]) - 0.2158605) < 1e-5);
});

test('weightedLuminance', () => {
  assert.strictEqual(D.weightedLuminance([]), 0);
  assert.strictEqual(D.weightedLuminance([{ lum: 1, weight: 1 }, { lum: 0, weight: 3 }]), 0.25);
  assert.strictEqual(D.weightedLuminance([{ lum: 0.5, weight: 2 }]), 0.5);
});
