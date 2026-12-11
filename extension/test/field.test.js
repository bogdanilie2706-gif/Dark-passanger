const test = require('node:test');
const assert = require('node:assert');
const Color = require('../lib/color.js');
const { fieldSurface, keepsBrightCta } = require('../lib/apply.js');

const header = { r: 27, g: 27, b: 27, a: 1 }; // who.int header, dark
const midGray = { r: 114, g: 115, b: 116, a: 1 }; // what the model gave its rgb(235,235,235) search box

test('a field that glows over its dark parent sits one step above it, with a ring (4.44)', () => {
  const out = fieldSurface(midGray, header);
  assert.ok(out);
  const p = Color.rgbToOklch(header).l;
  const b = Color.rgbToOklch(out.bg).l;
  const r = Color.rgbToOklch(out.border).l;
  assert.ok(b > p + 0.03 && b < p + 0.09, `bg L ${b} vs parent ${p}`);
  assert.ok(r > b + 0.1, `ring L ${r} vs bg ${b}`);
  assert.ok(Color.rgbToOklch(out.bg).c <= 0.021);
});

test('a field already close to its parent, or on a light parent, is left alone', () => {
  assert.equal(fieldSurface({ r: 40, g: 40, b: 40, a: 1 }, header), null);
  assert.equal(fieldSurface(midGray, { r: 240, g: 240, b: 240, a: 1 }), null);
});

test('a vivid button with a black (4.5:1) or white (2:1) label is kept; pale or gray-label buttons are not', () => {
  const amber = { r: 243, g: 168, b: 30, a: 1 }; // who.int Donate #F3A81E
  const black = { r: 0, g: 0, b: 0, a: 1 };
  assert.equal(keepsBrightCta(amber, black), true);
  assert.equal(keepsBrightCta({ r: 88, g: 204, b: 2, a: 1 }, { r: 255, g: 255, b: 255, a: 1 }), true); // duolingo, white label (4.54)
  assert.equal(keepsBrightCta({ r: 255, g: 212, b: 0, a: 1 }, { r: 255, g: 255, b: 255, a: 1 }), false); // white on yellow: < 2:1
  assert.equal(keepsBrightCta(amber, { r: 200, g: 200, b: 200, a: 1 }), false); // gray label
  assert.equal(keepsBrightCta({ r: 235, g: 235, b: 235, a: 1 }, black), false); // gray, not an accent
  assert.equal(keepsBrightCta({ r: 0, g: 85, b: 156, a: 1 }, black), false); // dark blue
  assert.equal(keepsBrightCta({ r: 243, g: 168, b: 30, a: 0.5 }, black), false); // translucent
});


test('blendStack: stripe hero copies (yellow under 50% blue, hard-light) blend to the gray seen on white (4.47)', () => {
  const { blendStack } = require('../lib/apply.js');
  const out = blendStack({ r: 221, g: 214, b: 0, a: 1 }, { r: 0, g: 14, b: 255, a: 0.5 }, 'hard-light');
  const o = Color.rgbToOklch(out);
  assert.ok(o.c < 0.04, `near gray, chroma ${o.c}`);
  assert.ok(o.l > 0.5 && o.l < 0.65, `mid gray, L ${o.l}`);
  assert.deepStrictEqual(blendStack({ r: 255, g: 255, b: 255, a: 1 }, { r: 10, g: 20, b: 30, a: 1 }, 'normal'), { r: 10, g: 20, b: 30, a: 1 });
  assert.deepStrictEqual(blendStack({ r: 200, g: 100, b: 50, a: 1 }, { r: 0, g: 0, b: 0, a: 0 }, 'overlay'), { r: 200, g: 100, b: 50, a: 1 });
});

test('a strong outline keeps >= 3:1 on the dark page; faint separators are left alone (4.55)', () => {
  const { visibleOutline } = require('../lib/apply.js');
  const Color = require('../lib/color.js');
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const darkBg = { r: 24, g: 24, b: 24, a: 1 };
  const out = visibleOutline({ r: 0, g: 0, b: 0, a: 1 }, white, { r: 40, g: 40, b: 40, a: 1 }, darkBg);
  assert.ok(out && Color.contrast(out, darkBg) >= 3, JSON.stringify(out));
  assert.equal(visibleOutline({ r: 221, g: 221, b: 221, a: 1 }, white, { r: 40, g: 40, b: 40, a: 1 }, darkBg), null);
  assert.equal(visibleOutline({ r: 0, g: 0, b: 0, a: 1 }, white, { r: 120, g: 120, b: 120, a: 1 }, darkBg), null);
});

test('keepsTextOverMedia: white-ish text over a photo keeps its color; vivid, gray or dark text is mapped (4.57)', () => {
  const { keepsTextOverMedia } = require('../lib/apply.js');
  assert.equal(keepsTextOverMedia(Color.parse('rgb(255, 255, 255)')), true);
  assert.equal(keepsTextOverMedia(Color.parse('rgb(245, 245, 240)')), true); // off-white
  assert.equal(keepsTextOverMedia(Color.parse('rgb(221, 214, 0)')), false); // vivid light yellow (stripe's blend copy)
  assert.equal(keepsTextOverMedia(Color.parse('rgb(150, 150, 150)')), false);
  assert.equal(keepsTextOverMedia(Color.parse('rgb(17, 17, 17)')), false);
  assert.equal(keepsTextOverMedia(Color.parse('rgba(255, 255, 255, 0.3)')), false);
  assert.equal(keepsTextOverMedia(null), false);
});

test('opaqueShare: the part of an image under a text box that is opaque (4.59)', () => {
  const { opaqueShare } = require('../lib/apply.js');
  const w = 32;
  const h = 32;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[(y * w + x) * 4 + 3] = x < 16 ? 255 : 0; // left half opaque
  assert.equal(opaqueShare(d, w, h, [0, 0, 0.5, 1]), 1);
  assert.equal(opaqueShare(d, w, h, [0.5, 0, 1, 1]), 0);
  assert.ok(Math.abs(opaqueShare(d, w, h, [0.25, 0.25, 0.75, 0.75]) - 0.5) < 1e-9);
});
