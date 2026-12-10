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

test('gridPoints', () => {
  const pts = D.gridPoints({ width: 600, height: 800 });
  assert.strictEqual(pts.length, 48);
  assert.deepStrictEqual(pts[0], [50, 50]);
  assert.deepStrictEqual(pts[47], [550, 750]);
  assert.strictEqual(D.gridPoints(undefined).length, 48);
});

test('luminanceFromSamples', () => {
  assert.strictEqual(D.luminanceFromSamples([]).dark, true);
  assert.strictEqual(D.luminanceFromSamples([1, 1, 1]).dark, false);
  assert.strictEqual(D.luminanceFromSamples([0.05, 0.05, 1]).dark, false);
  const r = D.luminanceFromSamples([{ lum: 0.02, weight: 3 }, { lum: 1, weight: 1 }]);
  assert.ok(Math.abs(r.luminance - 0.265) < 1e-9);
  assert.strictEqual(r.dark, false);
  assert.strictEqual(D.luminanceFromSamples([0.01, 0.2, 0.3].map((l) => l / 3)).dark, true);
});

test('opaqueLum', () => {
  assert.strictEqual(D.opaqueLum('rgba(0, 0, 0, 0)'), null);
  assert.strictEqual(D.opaqueLum('rgba(255, 255, 255, 0.4)'), null);
  assert.strictEqual(D.opaqueLum('transparent'), null);
  assert.ok(Math.abs(D.opaqueLum('rgb(255, 255, 255)') - 1) < 1e-9);
});

test('decide', () => {
  assert.deepStrictEqual(D.decide(true, false, false), { skip: true, reason: 'already dark' });
  // Dark rules + dark preference but a light-looking page: not skipped, looked at again after load.
  assert.strictEqual(D.decide(false, true, true).skip, false);
  assert.strictEqual(D.decide(false, true, true).recheck, true);
  assert.strictEqual(D.decide(true, true, true).skip, true);
  assert.strictEqual(D.decide(false, true, false).skip, false);
  assert.strictEqual(D.decide(false, false, true).skip, false);
});

test('hasDarkSchemeSupport ignores our own style elements', () => {
  const own = { id: 'dark-passenger-style', getAttribute: () => '(prefers-color-scheme: dark)' };
  const doc = {
    styleSheets: [{ ownerNode: own, media: { mediaText: '(prefers-color-scheme: dark)' }, cssRules: [] }],
    querySelectorAll: (sel) => (sel.includes('[media]') ? [own] : []),
  };
  assert.strictEqual(D.hasDarkSchemeSupport(doc).supported, false);
});

test('canvasLum: <meta name=color-scheme content="light dark"> + dark preference -> dark canvas', () => {
  const meta = { getAttribute: () => 'light dark' };
  const doc = { documentElement: {}, querySelectorAll: () => [meta] };
  const win = { matchMedia: () => ({ matches: true }), getComputedStyle: () => ({ colorScheme: 'normal' }) };
  assert.ok(D.canvasLum(doc, win) < 0.05);
  const light = { matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ colorScheme: 'normal' }) };
  assert.strictEqual(D.canvasLum(doc, light), 1);
});
