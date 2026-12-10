const test = require('node:test');
const assert = require('node:assert');
const Color = require('../lib/color.js');
const { isTextHighlight, subtleHighlight, mapShadowColors, isLineSize } = require('../lib/apply.js');

const white = { r: 255, g: 255, b: 255, a: 1 };
const chip = { r: 243, g: 244, b: 245, a: 1 }; // scikit-learn inline code

test('inline code chip on white is a highlight', () => {
  assert.strictEqual(isTextHighlight({ tag: 'code', display: 'inline', textLength: 12, ownBg: chip, parentBg: white }), true);
});

test('block, long text, same-as-parent and form controls are not highlights', () => {
  assert.strictEqual(isTextHighlight({ tag: 'div', display: 'block', textLength: 12, ownBg: chip, parentBg: white }), false);
  assert.strictEqual(isTextHighlight({ tag: 'span', display: 'inline', textLength: 500, ownBg: chip, parentBg: white }), false);
  assert.strictEqual(isTextHighlight({ tag: 'span', display: 'inline', textLength: 12, ownBg: white, parentBg: white }), false);
  assert.strictEqual(isTextHighlight({ tag: 'button', display: 'inline-block', textLength: 4, ownBg: chip, parentBg: white }), false);
});

test('highlight ends just above the dark parent, with little chroma', () => {
  const parent = { r: 28, g: 30, b: 37, a: 1 };
  const pl = Color.rgbToOklch(parent).l;
  for (const mapped of [{ r: 200, g: 200, b: 60, a: 1 }, { r: 61, g: 69, b: 82, a: 1 }, { r: 20, g: 20, b: 20, a: 1 }]) {
    const out = Color.rgbToOklch(subtleHighlight(mapped, parent));
    assert.ok(out.l >= pl + 0.025 && out.l <= pl + 0.085, `L ${out.l} vs parent ${pl}`);
    assert.ok(out.c <= 0.065, `C ${out.c}`);
  }
});

test('highlight on a light parent is left alone', () => {
  const m = { r: 200, g: 200, b: 60, a: 1 };
  assert.deepStrictEqual(subtleHighlight(m, white), m);
});

test('white text-shadow halos are mapped, dark drop shadows kept', () => {
  const v = 'rgb(255, 255, 255) 0px 1px 0px, rgb(255, 255, 255) -1px 1px 0px, rgba(0, 0, 0, 0.3) 0px 2px 4px';
  const out = mapShadowColors(v, () => 'rgb(18, 18, 18)');
  assert.strictEqual(out, 'rgb(18, 18, 18) 0px 1px 0px, rgb(18, 18, 18) -1px 1px 0px, rgba(0, 0, 0, 0.3) 0px 2px 4px');
  assert.strictEqual(mapShadowColors('none', () => 'x'), 'none');
});

test('thin background-size is a line', () => {
  assert.strictEqual(isLineSize('1px 1px'), true);
  assert.strictEqual(isLineSize('100% 2px'), true);
  assert.strictEqual(isLineSize('auto'), false);
  assert.strictEqual(isLineSize('100% 40px'), false);
});

test('box-shadow layer roles: thin rings are borders, fills and glows are backgrounds', () => {
  const { shadowLayerRole } = require('../lib/apply.js');
  assert.strictEqual(shadowLayerRole('rgb(221, 221, 221) 0px 0px 0px 1px'), 'border');
  assert.strictEqual(shadowLayerRole('rgb(255, 255, 255) -1200px 0px 0px 0px'), 'bg');
  assert.strictEqual(shadowLayerRole('rgba(255, 255, 255, 0.8) 0px 0px 12px 0px'), 'bg');
  assert.strictEqual(shadowLayerRole('rgb(255, 235, 59) 0px -6px 0px 0px inset'), 'bg');
});

test('lineGray clamps neutral rules into L 0.30-0.50 and leaves colored ones', () => {
  const { lineGray } = require('../lib/apply.js');
  const l = Color.rgbToOklch(lineGray({ r: 122, g: 123, b: 124, a: 1 })).l;
  assert.ok(l <= 0.505 && l >= 0.295, String(l));
  assert.ok(Color.rgbToOklch(lineGray({ r: 20, g: 20, b: 20, a: 1 })).l >= 0.295);
  assert.strictEqual(lineGray({ r: 200, g: 30, b: 30, a: 1 }), null);
});
