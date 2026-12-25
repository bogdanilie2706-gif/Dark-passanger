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

test('twoToneInk: light text on the dark page, deep blue >= 4.5:1 on bright artwork (4.72)', () => {
  const { twoToneInk } = require('../lib/apply.js');
  const Color = require('../lib/color.js');
  const page = { r: 20, g: 20, b: 20, a: 1 };
  const draw = (bg, ink) => {
    const below = Color.parse(ink.below);
    const above = Color.parse(ink.above);
    const ch = (k) => {
      const d = bg[k] === 0 ? 0 : below[k] >= 255 ? 255 : Math.min(255, (bg[k] * 255) / (255 - below[k]));
      return Math.abs(above[k] - d);
    };
    return { r: ch('r'), g: ch('g'), b: ch('b'), a: 1 };
  };
  for (const text of [{ r: 230, g: 232, b: 236, a: 1 }, { r: 175, g: 177, b: 182, a: 1 }]) {
    const ink = twoToneInk(text, page);
    const onPage = draw(page, ink);
    assert.ok(Color.contrast(onPage, page) >= 7, JSON.stringify(onPage));
    for (const art of [{ r: 180, g: 200, b: 255, a: 1 }, { r: 250, g: 130, b: 230, a: 1 }, { r: 255, g: 150, b: 20, a: 1 }]) {
      assert.ok(Color.contrast(draw(art, ink), art) >= 4.5, `${JSON.stringify(art)} ${Color.contrast(draw(art, ink), art)}`);
    }
  }
  assert.equal(twoToneInk({ r: 230, g: 230, b: 230, a: 1 }, { r: 240, g: 240, b: 240, a: 1 }), null);
  assert.equal(twoToneInk({ r: 60, g: 60, b: 60, a: 1 }, page), null);
});

test('isPaleOn: white text on a light page still loading waits for the photo under it (uffizi.it, 4.176)', () => {
  const { isPaleOn } = require('../lib/apply.js');
  assert.equal(isPaleOn(Color.parse('rgba(255, 255, 255, 0.7)'), Color.parse('rgb(255, 255, 255)')), true);
  assert.equal(isPaleOn(Color.parse('rgb(255, 255, 255)'), Color.parse('rgb(245, 245, 245)')), true);
  assert.equal(isPaleOn(Color.parse('rgb(255, 255, 255)'), Color.parse('rgb(20, 40, 90)')), false); // a dark bar
  assert.equal(isPaleOn(Color.parse('rgb(255, 255, 255)'), null), false);
});

test('lightGroundColor: a light title-bar picture is the ground of its text; photos and see-through pictures are not (edecon.ro, 4.175)', () => {
  const { lightGroundColor } = require('../lib/apply.js');
  const px = (list) => list.flat();
  const light = [230, 230, 230, 255], line = [180, 180, 180, 255], dark = [40, 60, 30, 255], clear = [0, 0, 0, 0];
  assert.equal(lightGroundColor(px([...Array(18).fill(light), line, line])), 'rgb(230, 230, 230)');
  assert.equal(lightGroundColor(px([...Array(10).fill(light), ...Array(10).fill(dark)])), null);
  assert.equal(lightGroundColor(px([...Array(10).fill(light), ...Array(10).fill(clear)])), null);
  assert.equal(lightGroundColor([]), null);
});

test('isLightTextGradient: dark-to-middle gradients keep light text (mariadb.org); light, even-dark-to-light ones do not', () => {
  const { isLightTextGradient } = require('../lib/apply.js');
  assert.equal(isLightTextGradient({ r: 116, g: 164, b: 199, a: 1 }, { r: 53, g: 88, b: 114, a: 1 }), true);
  assert.equal(isLightTextGradient({ r: 250, g: 220, b: 200, a: 1 }, { r: 53, g: 88, b: 114, a: 1 }), false);
  assert.equal(isLightTextGradient({ r: 180, g: 190, b: 199, a: 1 }, { r: 150, g: 164, b: 199, a: 1 }), false);
});

test('isPaleBar: white menu lines on a "white" page lie on another layer (nextcloud.com)', () => {
  const { isPaleBar } = require('../lib/apply.js');
  const white = { r: 255, g: 255, b: 255, a: 1 };
  assert.equal(isPaleBar(31, 4, white, white), true);
  assert.equal(isPaleBar(31, 4, { r: 200, g: 200, b: 200, a: 1 }, white), false);
  assert.equal(isPaleBar(300, 1, white, white), false);
  assert.equal(isPaleBar(31, 4, white, { r: 20, g: 60, b: 120, a: 1 }), false);
});
