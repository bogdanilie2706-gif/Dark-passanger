const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');
const { shouldDropBgImage, gradientAt } = A;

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

test('an SVG ground of middle tones under dark text gets dark in all its fills, hue kept (manchester.ac.uk)', () => {
  const { isLightGroundPixels, darkenSvgGround } = require('../lib/apply.js');
  const Color = require('../lib/color.js');
  const px = [[214, 142, 209], [110, 208, 152], [244, 239, 233], [60, 184, 97]].flatMap((c) => [...c, 255]);
  assert.strictEqual(isLightGroundPixels(px), false);
  assert.strictEqual(isLightGroundPixels(px, 0.6, 0.85), true);
  const src = '<stop stop-color="#6ED098"/><stop stop-color="#F4EFE9"/><path fill="#1C1C50"/>';
  const same = (css) => css;
  const out = darkenSvgGround(src, same, true);
  const got = [...out.matchAll(/rgb\([^)]*\)/g)].map((m) => Color.parse(m[0]));
  assert.strictEqual(got.length, 2);
  for (const c of got) assert.ok(Color.contrast({ r: 227, g: 230, b: 233, a: 1 }, c) >= 7, JSON.stringify(c));
  assert.ok(got[0].g > got[0].r, 'still green');
  assert.ok(out.includes('#1C1C50'), 'dark drawing kept');
  assert.ok(darkenSvgGround(src, same).includes('#6ED098'), 'light-ground rule unchanged');
});

test('the sideways-repeated light skin of a button with a dark label is dropped (manchester.ac.uk Search)', () => {
  const b = { isRoot: false, repeat: 'repeat-x', size: 'auto', hasText: true, width: 126, height: 46, vw: 1280, darkButton: true };
  assert.strictEqual(shouldDropBgImage(b), true);
  assert.strictEqual(shouldDropBgImage({ ...b, darkButton: false }), false);
  assert.strictEqual(shouldDropBgImage({ ...b, repeat: 'repeat' }), false);
  assert.strictEqual(shouldDropBgImage({ ...b, width: 24 }), false);
});

test('lightTextIn: the heading decides, by its color before we wrote ours (zotero.org hero)', () => {
  const { lightTextIn } = require('../lib/apply.js');
  const h = { color: 'rgb(255, 255, 255)' };
  const box = { color: 'rgb(0, 0, 0)', querySelector: () => h };
  const win = { getComputedStyle: (e) => ({ color: e.color }) };
  assert.strictEqual(lightTextIn(box, win), true);
  assert.strictEqual(lightTextIn(box, win, new Map([[h, 'rgb(20, 20, 20)']])), false);
  assert.strictEqual(lightTextIn({ color: 'rgb(0, 0, 0)', querySelector: () => null }, win), false);
});

test('gradientAt: a see-through gradient at the height of the text (4.166, polimi.it)', () => {
  const box = { left: 0, top: 35, right: 1279, bottom: 715 };
  const at = (img, top, bottom, left = 82, right = 658) => { const c = gradientAt(img, box, { left, right, top, bottom }); return c && { r: Math.round(c.r), a: Math.round(c.a * 100) / 100 }; };
  const fade = 'linear-gradient(to top, rgb(255, 255, 255) 2.74%, rgba(255, 255, 255, 0) 60.44%)';
  assert.deepStrictEqual(at(fade, 485, 702), { r: 255, a: 0.74 }); // the headline, in the strong part
  assert.strictEqual(at(fade, 60, 120).a, 0); // a text at the top lies on the clear photo
  assert.strictEqual(at('linear-gradient(90deg, rgba(255, 255, 255, 0.95), rgba(255, 255, 255, 0.7) 30%)', 58, 103, 1000, 1100).a, 0.7);
  assert.deepStrictEqual(at('linear-gradient(rgb(0, 0, 0), rgb(100, 100, 100), rgb(200, 200, 200))', 375, 375), { r: 100, a: 1 }); // stops without a place, downwards
  assert.strictEqual(at('linear-gradient(45deg, rgb(0, 0, 0), rgb(255, 255, 255))', 60, 120), null);
  assert.strictEqual(at('radial-gradient(rgb(0, 0, 0), rgb(255, 255, 255))', 60, 120), null);
});

test('strips: a gradient drawn as a thin repeated picture is mapped, a dark one stays (4.169, edecon.ro)', () => {
  assert.strictEqual(A.mayBeStrip('repeat', 186, 28), true);
  assert.strictEqual(A.mayBeStrip('repeat-x', 186, 28), true);
  assert.strictEqual(A.mayBeStrip('no-repeat', 186, 28), false);
  assert.strictEqual(A.mayBeStrip('repeat', 186, 4), false);
  const map = () => 'rgb(20, 21, 22)';
  const light = Uint8ClampedArray.from([255, 255, 255, 255, 242, 242, 242, 255, 200, 200, 200, 0]);
  assert.strictEqual(A.darkenStripPixels(light, map), true);
  assert.deepStrictEqual(Array.from(light), [20, 21, 22, 255, 20, 21, 22, 255, 200, 200, 200, 0]);
  const dark = Uint8ClampedArray.from([30, 60, 30, 255, 40, 80, 40, 255]);
  assert.strictEqual(A.darkenStripPixels(dark, map), false);
  assert.deepStrictEqual(Array.from(dark), [30, 60, 30, 255, 40, 80, 40, 255]);
});

test('weakestStop: a radial veil is at least as strong as its weakest color (4.170, uffizi.it)', () => {
  const f = A.weakestStop;
  assert.strictEqual(f('radial-gradient(rgb(255, 255, 255), rgba(255, 255, 255, 0.6))').a, 0.6);
  assert.strictEqual(f('linear-gradient(35deg, rgb(255, 255, 255), rgba(255, 255, 255, 0))').a, 0); // clear at one end
  assert.strictEqual(f('radial-gradient(rgb(255, 255, 255), rgb(0, 0, 0))'), null); // light and dark
  assert.strictEqual(f('radial-gradient(rgb(255, 255, 255), rgb(250, 250, 250)), url("a.jpg")'), null);
  assert.strictEqual(f('none'), null);
});
