import test from 'node:test';
import assert from 'node:assert/strict';
import { ciede2000Lab, deltaE, pixelDiff } from '../deltae.js';
import { compareRecords } from '../baseline.js';
import { assetName, rewriteCss } from '../snapshot.js';

const T = { deltaE: 5, surfaceMinArea: 0.02, textShare: 0.03, contrastMin: 4.5, contrastSlack: 0.05, pixelShare: 0.01 };
const rec = (o = {}) => ({ applied: 'model', elements: [
  { k: 'page', a: 1, bg: [20, 22, 25] },
  { k: '/p[1]', a: 0.01, fg: [220, 220, 220], c: 12, ...o.text },
  { k: '/div[2]', a: 0.3, bg: [30, 32, 35], ...o.box },
] });

test('CIEDE2000 matches published reference pairs (Sharma et al.)', () => {
  assert.ok(Math.abs(ciede2000Lab([50, 2.6772, -79.7751], [50, 0, -82.7485]) - 2.0425) < 1e-4);
  assert.ok(Math.abs(ciede2000Lab([50, 2.5, 0], [73, 25, -18]) - 27.1492) < 1e-4);
  assert.ok(Math.abs(ciede2000Lab([60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387]) - 1.2644) < 1e-4);
  assert.ok(Math.abs(deltaE([0, 0, 0], [255, 255, 255]) - 100) < 0.01);
});

test('pixelDiff counts visible changes and size differences', () => {
  const img = (w, h, px) => ({ width: w, height: h, data: Uint8Array.from(Array.from({ length: w * h }, (_, i) => [...(px[i] || [0, 0, 0]), 255]).flat()) });
  assert.equal(pixelDiff(img(2, 2, []), img(2, 2, [])), 0);
  assert.equal(pixelDiff(img(2, 2, []), img(2, 2, [[1, 1, 1]])), 0);
  assert.equal(pixelDiff(img(2, 2, []), img(2, 2, [[255, 0, 0]])), 0.25);
  assert.equal(pixelDiff(img(2, 1, []), img(2, 2, [])), 0.5);
});

test('compareRecords: unchanged is OK, each limit trips', () => {
  assert.equal(compareRecords(rec(), rec(), 0, T).regression, false);
  assert.match(compareRecords(rec(), rec({ box: { bg: [90, 92, 95] } }), 0, T).reasons[0], /large surface/);
  assert.match(compareRecords(rec(), rec({ text: { fg: [120, 160, 220] } }), 0, T).reasons[0], /100.0% of texts/);
  assert.match(compareRecords(rec(), rec({ text: { c: 3 } }), 0, T).reasons[0], /fell below 4.5:1/);
  assert.match(compareRecords(rec(), rec(), 0.02, T).reasons[0], /2.0% of the picture/);
  assert.match(compareRecords(rec(), { ...rec(), applied: null }, 0, T).reasons[0], /no longer themes/);
});

test('snapshot helpers: css urls are resolved and renamed, data urls kept', () => {
  const css = 'a{background:url("../i/a.png?x=1")}b{background:url(data:image/png;base64,AA)}@import "b.css";';
  const out = rewriteCss(css, 'https://x.test/c/s.css', (u) => u.split('/').pop().split('?')[0]);
  assert.equal(out, 'a{background:url("a.png")}b{background:url(data:image/png;base64,AA)}@import "b.css";');
  assert.match(assetName('https://x.test/logo', 'image/svg+xml; charset=utf-8'), /^[0-9a-f]{16}\.svg$/);
  assert.match(assetName('https://x.test/f.woff2?v=1', ''), /\.woff2$/);
});
