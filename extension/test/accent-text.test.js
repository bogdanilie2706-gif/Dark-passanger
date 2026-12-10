const test = require('node:test');
const assert = require('node:assert');
const T = require('../lib/theme.js');
const M = require('../lib/model.js');

const BG = { r: 18, g: 17, b: 29, a: 1 }; // Wikipedia page bg (themed)
const L = (rgb) => M.rgbToOklab(rgb)[0];

test('accent text: Wikipedia link blue gets darker but keeps 4.5:1 and its hue (4.32)', () => {
  const link = [109, 159, 255];
  assert.ok(T.isAccentText(link, BG));
  const out = T.darkenAccentText(link, BG, 4.5);
  assert.ok(L(link) - L(out) >= 0.05, `dL ${L(link) - L(out)}`);
  assert.ok(M.contrast(out, [BG.r, BG.g, BG.b]) >= 4.5);
  const h = (rgb) => { const [, a, b] = M.rgbToOklab(rgb); return Math.atan2(b, a); };
  assert.ok(Math.abs(h(out) - h(link)) < 0.05);
});

test('accent text: never below the target contrast', () => {
  const dim = [80, 110, 200];
  const out = T.darkenAccentText(dim, BG, 4.5);
  assert.ok(M.contrast(out, [BG.r, BG.g, BG.b]) >= Math.min(4.5, M.contrast(dim, [BG.r, BG.g, BG.b])));
});

test('accent text: gray text and light backgrounds are not accents', () => {
  assert.strictEqual(T.isAccentText([200, 200, 200], BG), false);
  assert.strictEqual(T.isAccentText([30, 60, 200], { r: 250, g: 250, b: 250, a: 1 }), false);
});

test('accent text: inline links in body text need 6:1, plain body text 7:1', () => {
  assert.strictEqual(T.accentTarget({ body: true }), 6);
  assert.strictEqual(T.accentTarget({}), 4.5);
  assert.strictEqual(T.textTarget({ body: true }), 7);
});

test('accent text on an inline highlight chip needs 7:1 (4.34)', () => {
  assert.strictEqual(T.accentTarget({ body: true, hl: true }), 7);
});
