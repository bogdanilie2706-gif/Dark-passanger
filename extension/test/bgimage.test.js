const test = require('node:test');
const assert = require('node:assert');
const { shouldDropBgImage } = require('../lib/apply.js');

const base = { isRoot: false, repeat: 'repeat', size: 'auto', hasText: false, width: 300, height: 150, vw: 1280 };

test('Moodle course card image (no text of its own, default repeat) is kept', () => {
  assert.strictEqual(shouldDropBgImage({ ...base }), false);
});

test('Moodle course card pattern sized cover is kept even with text', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, size: 'cover', hasText: true, width: 900 }), false);
});

test('contain-sized banner is kept', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, size: 'contain', hasText: true }), false);
});

test('big repeating texture behind text is dropped', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, hasText: true }), true);
});

test('small icon sprite with text (default repeat) is kept', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, hasText: true, width: 20, height: 20 }), false);
});

test('wide no-repeat box behind text is dropped', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, repeat: 'no-repeat', hasText: true, width: 700, height: 40 }), true);
});

test('html/body background image is always dropped', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, isRoot: true, size: 'cover' }), true);
});

test('an illustration drawn at an explicit size well under its wide text box is kept (data.gov hero, 4.59)', () => {
  const hero = { isRoot: false, repeat: 'no-repeat', hasText: true, width: 1280, height: 400, vw: 1280 };
  assert.strictEqual(shouldDropBgImage({ ...hero, size: '35% auto' }), false);
  assert.strictEqual(shouldDropBgImage({ ...hero, size: '420px 300px' }), false);
  // full-width or natural-size images behind the text still go
  assert.strictEqual(shouldDropBgImage({ ...hero, size: '100% auto' }), true);
  assert.strictEqual(shouldDropBgImage({ ...hero, size: 'auto' }), true);
  assert.strictEqual(shouldDropBgImage({ ...hero, size: '1200px auto' }), true);
});

// 4.84: near-white flat texture pictures behind text are dropped.
const { isLightTexturePixels } = require('../lib/apply.js');
function px(n, f) {
  const d = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { const [r, g, b, a] = f(i); d.set([r, g, b, a], i * 4); }
  return d;
}

test('near-white flat texture (investopedia sidebar) is a light texture', () => {
  assert.strictEqual(isLightTexturePixels(px(576, (i) => [240 + (i % 9), 242 + (i % 7), 250, 255])), true);
});

test('a bright sky photo with darker parts is not a light texture', () => {
  assert.strictEqual(isLightTexturePixels(px(576, (i) => (i % 10 === 0 ? [60, 80, 90, 255] : [235, 240, 248, 255]))), false);
});

test('a mid-tone photo is not a light texture', () => {
  assert.strictEqual(isLightTexturePixels(px(576, () => [150, 160, 170, 255])), false);
});

test('a see-through picture is not a texture', () => {
  assert.strictEqual(isLightTexturePixels(px(576, () => [250, 250, 250, 120])), false);
});

test('textureCrop: the shown part of a sprite without its edges (4.103, itu.int)', () => {
  const { textureCrop } = require('../lib/apply.js');
  assert.deepStrictEqual(textureCrop({ x: 0, y: 0, w: 940, h: 370 }), { x: 12, y: 12, w: 916, h: 346 });
  assert.deepStrictEqual(textureCrop({ x: 10, y: 5, w: 40, h: 20 }), { x: 15, y: 10, w: 30, h: 10 });
  assert.strictEqual(textureCrop(null), null);
});

test('a drawing on a light ground: light fills go dark, the drawing stays (4.149, careers.ibm.com)', () => {
  const { isLightGroundPixels, darkenSvgGround } = require('../lib/apply.js');
  const banner = px(576, (i) => (i % 5 === 0 ? [15, 98, 254, 255] : [229, 246, 255, 255]));
  assert.strictEqual(isLightTexturePixels(banner), false);
  assert.strictEqual(isLightGroundPixels(banner), true);
  assert.strictEqual(isLightGroundPixels(px(576, (i) => (i % 2 ? [15, 98, 254, 255] : [229, 246, 255, 255]))), false, 'half dark');
  assert.strictEqual(isLightGroundPixels(px(576, () => [229, 246, 255, 100])), false, 'see-through');
  const out = darkenSvgGround('<path fill="#E5F6FF"/><path style="fill:white" stroke="#0F62FE"/><path fill="#123456"/><g fill="none"/>', () => 'rgb(0, 32, 61)');
  assert.strictEqual(out, '<path fill="rgb(0, 32, 61)"/><path style="fill:rgb(0, 32, 61)" stroke="#0F62FE"/><path fill="#123456"/><g fill="none"/>');
});
