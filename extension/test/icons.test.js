const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

function buf(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b, a] = fn(i);
    d.set([r, g, b, a], i * 4);
  }
  return d;
}

test('black glyph on transparency is inverted', () => {
  const d = buf(16, 16, (i) => (i % 4 === 0 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  const r = A.classifyIconPixels(d, 16, 16);
  assert.strictEqual(r.invert, true);
  assert.ok(r.transparentFrac >= 0.3);
});

test('white glyph on transparency is not inverted', () => {
  const d = buf(16, 16, (i) => (i % 4 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  assert.strictEqual(A.classifyIconPixels(d, 16, 16).invert, false);
});

test('colorful opaque photo-like buffer is not inverted', () => {
  const d = buf(16, 16, (i) => [(i * 37) % 256, (i * 91) % 256, (i * 13) % 256, 255]);
  const r = A.classifyIconPixels(d, 16, 16);
  assert.strictEqual(r.invert, false);
  assert.strictEqual(r.transparentFrac, 0);
});

test('dark colorful icon on transparency is not inverted', () => {
  const d = buf(16, 16, (i) => (i % 4 === 0 ? [120, 0, 0, 255] : [0, 0, 0, 0]));
  assert.strictEqual(A.classifyIconPixels(d, 16, 16).invert, false);
});

test('fully transparent buffer is not inverted', () => {
  assert.strictEqual(A.classifyIconPixels(new Uint8ClampedArray(64), 4, 4).invert, false);
});

test('isLogoSized: wide-but-short wordmarks qualify, banners and photos do not', () => {
  assert.strictEqual(A.isLogoSized(140, 22, 300, 47), true);
  assert.strictEqual(A.isLogoSized(0, 0, 300, 47), true, 'not laid out: natural size');
  assert.strictEqual(A.isLogoSized(1200, 60, 1200, 60), false);
  assert.strictEqual(A.isLogoSized(300, 200, 300, 200), false);
  assert.strictEqual(A.isLogoSized(0, 0, 0, 0), false);
});

test('keepsSiteFilter: coloring filters are the site design, darkening ones are not (4.28)', () => {
  const moodle = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'><filter id='recolor'/></svg>#recolor\")";
  assert.strictEqual(A.keepsSiteFilter(moodle), true);
  assert.strictEqual(A.keepsSiteFilter('invert(1)'), true);
  assert.strictEqual(A.keepsSiteFilter('sepia(1) saturate(5) hue-rotate(200deg)'), true);
  assert.strictEqual(A.keepsSiteFilter('brightness(1.5)'), true);
  assert.strictEqual(A.keepsSiteFilter('brightness(150%)'), true);
  assert.strictEqual(A.keepsSiteFilter('none'), false);
  assert.strictEqual(A.keepsSiteFilter(''), false);
  assert.strictEqual(A.keepsSiteFilter('brightness(0)'), false);
  assert.strictEqual(A.keepsSiteFilter('grayscale(1) opacity(0.6)'), false);
});

test('colored mark + dark text on transparency gets a backdrop, not inversion (4.42)', () => {
  // half the visible pixels yellow (the "JS" badge), half near-black text, 50% transparent
  const d = buf(16, 16, (i) => (i % 2 ? [0, 0, 0, 0] : i % 4 === 0 ? [247, 223, 30, 255] : [20, 20, 30, 255]));
  const r = A.classifyIconPixels(d, 16, 16);
  assert.strictEqual(r.invert, false);
  assert.strictEqual(r.backdrop, true);
});

test('black glyph is inverted (no backdrop); colored-only logo gets neither', () => {
  const g = A.classifyIconPixels(buf(16, 16, (i) => (i % 4 === 0 ? [0, 0, 0, 255] : [0, 0, 0, 0])), 16, 16);
  assert.deepStrictEqual([g.invert, g.backdrop], [true, false]);
  const c = A.classifyIconPixels(buf(16, 16, (i) => (i % 2 ? [0, 0, 0, 0] : [66, 184, 131, 255])), 16, 16);
  assert.deepStrictEqual([c.invert, c.backdrop], [false, false]);
});

test('recolorIconPixels: neutral pixels get inverted lightness, colored pixels and transparency stay (4.53)', () => {
  const { recolorIconPixels } = require('../lib/apply.js');
  const d = new Uint8ClampedArray([
    20, 20, 30, 255, // dark navy-gray text -> light
    250, 250, 250, 255, // white -> near black
    65, 184, 131, 255, // vue green -> kept
    0, 0, 0, 0, // transparent -> kept
  ]);
  assert.deepStrictEqual(Array.from(recolorIconPixels(d)), [235, 235, 225, 255, 5, 5, 5, 255, 65, 184, 131, 255, 0, 0, 0, 0]);
});

test('recolorIconPixels: a very dark colored pixel gets a light color of the same hue (4.56)', () => {
  const { recolorIconPixels } = require('../lib/apply.js');
  const Color = require('../lib/color.js');
  const d = recolorIconPixels(new Uint8ClampedArray([13, 0, 49, 255]));
  const o = Color.rgbToOklch({ r: d[0], g: d[1], b: d[2], a: 1 });
  const n = Color.rgbToOklch({ r: 13, g: 0, b: 49, a: 1 });
  assert.ok(o.l > 0.75 && Math.abs(o.h - n.h) < 25, JSON.stringify([...d]));
});

test('blue mark with very dark navy lettering gets the recolor/backdrop path, not left as is (W3C, 4.58)', () => {
  // half transparent; of the rest 40% navy #002a56 lettering, 60% blue #005a9c mark
  const d = buf(20, 20, (i) => (i % 2 ? [0, 0, 0, 0] : (i % 10 < 4 ? [0, 42, 86, 255] : [0, 90, 156, 255])));
  const r = A.classifyIconPixels(d, 20, 20);
  assert.strictEqual(r.invert, false);
  assert.strictEqual(r.backdrop, true);
  // a mid blue mark alone stays as designed
  const blue = buf(20, 20, (i) => (i % 2 ? [0, 0, 0, 0] : [0, 90, 156, 255]));
  const b = A.classifyIconPixels(blue, 20, 20);
  assert.strictEqual(b.invert || b.backdrop, false);
});

test('bgLogoUrl: one no-repeat url() background is a logo candidate; tiles, gradients, lists and data: are not (4.61)', () => {
  const { bgLogoUrl } = require('../lib/apply.js');
  const cs = (backgroundImage, backgroundRepeat = 'no-repeat') => ({ backgroundImage, backgroundRepeat });
  assert.strictEqual(bgLogoUrl(cs('url("https://www.un.org/images/logo-en.svg")')), 'https://www.un.org/images/logo-en.svg');
  assert.strictEqual(bgLogoUrl(cs('url(/logo.png)')), '/logo.png');
  assert.strictEqual(bgLogoUrl(cs('url("/logo.png")', 'repeat')), null);
  assert.strictEqual(bgLogoUrl(cs('linear-gradient(red, blue)')), null);
  assert.strictEqual(bgLogoUrl(cs('url("/a.png"), url("/b.png")')), null);
  assert.strictEqual(bgLogoUrl(cs('url("data:image/png;base64,AAAA")')), null);
  assert.strictEqual(bgLogoUrl(cs('none')), null);
});

test('pseudoPaintsButton: a full-size pseudo paints the button; a hidden or thin underline does not (4.62)', () => {
  const { pseudoPaintsButton } = require('../lib/apply.js');
  const base = { display: 'block', visibility: 'visible', opacity: '1', transform: 'none', height: '40px' };
  assert.strictEqual(pseudoPaintsButton(base, { width: 200, height: 40 }), true); // duolingo-like button face
  assert.strictEqual(pseudoPaintsButton({ ...base, height: 'auto' }, { width: 200, height: 40 }), true);
  assert.strictEqual(pseudoPaintsButton({ ...base, height: '8px' }, { width: 200, height: 88 }), false); // rspb underline bar
  assert.strictEqual(pseudoPaintsButton({ ...base, width: '32px', height: '32px' }, { width: 204, height: 32 }), false); // mailchimp arrow circle (4.117)
  assert.strictEqual(pseudoPaintsButton({ ...base, opacity: '0' }, { width: 200, height: 40 }), false);
  assert.strictEqual(pseudoPaintsButton({ ...base, transform: 'matrix(0, 0, 0, 1, 0, 0)' }, { width: 200, height: 40 }), false);
  assert.strictEqual(pseudoPaintsButton({ ...base, transform: 'matrix(1, 0, 0, 0, 0, 0)' }, { width: 200, height: 40 }), false);
  assert.strictEqual(pseudoPaintsButton({ ...base, transform: 'matrix(1, 0, 0, 1, 0, 0)' }, { width: 200, height: 40 }), true);
  assert.strictEqual(pseudoPaintsButton({ ...base, display: 'none' }, { width: 200, height: 40 }), false);
  const box = { width: 212, height: 59 }; // eib.org's hover fill waits beside the button (4.151)
  const fill = { ...base, position: 'absolute', width: '207.7px', height: '55.2px', left: '-2px', top: '-2px' };
  assert.strictEqual(pseudoPaintsButton({ ...fill, transform: 'matrix(1, 0, 0, 1, -228.47, 0)' }, box), false);
  assert.strictEqual(pseudoPaintsButton({ ...fill, left: '-212px' }, box), false);
  assert.strictEqual(pseudoPaintsButton({ ...fill, transform: 'matrix(1, 0, 0, 1, 0, 60)' }, box), false);
  assert.strictEqual(pseudoPaintsButton(fill, box), true);
  assert.strictEqual(pseudoPaintsButton({ ...fill, left: '106px', top: '29px', transform: 'matrix(1, 0, 0, 1, -104, -27.6)' }, box), true); // centered
});

test('4.63: a flat wordmark on opaque white is a flat white logo', () => {
  // 40x10: white paper, a gray "ink" band in the middle rows.
  const d = buf(40, 10, (i) => {
    const x = i % 40;
    const y = Math.floor(i / 40);
    return y >= 3 && y <= 6 && x >= 4 && x < 36 && x % 3 !== 0 ? [60, 60, 60, 255] : [255, 255, 255, 255];
  });
  assert.strictEqual(A.isFlatWhiteLogo(d, 40, 10), true);
  const cls = A.classifyIconPixels(d, 40, 10);
  assert.strictEqual(cls.invert || cls.backdrop, false);
});

test('4.63: a photo on white (many colors) is not a flat white logo', () => {
  const d = buf(40, 40, (i) => {
    const x = i % 40;
    const y = Math.floor(i / 40);
    if (x < 3 || y < 3 || x > 36 || y > 36) return [255, 255, 255, 255];
    return [(x * 37 + y * 11) % 200, (x * 13 + y * 29) % 180, (x * 7 + y * 17) % 160, 255];
  });
  assert.strictEqual(A.isFlatWhiteLogo(d, 40, 40), false);
});

test('4.63: a transparent logo or an all-white box is not a flat white logo', () => {
  const t = buf(20, 20, (i) => (i % 3 === 0 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
  assert.strictEqual(A.isFlatWhiteLogo(t, 20, 20), false);
  const w = buf(20, 20, () => [255, 255, 255, 255]);
  assert.strictEqual(A.isFlatWhiteLogo(w, 20, 20), false);
});

test('4.63: clearWhite makes the white paper transparent and inverts the ink', () => {
  const d = new Uint8ClampedArray([255, 255, 255, 255, 40, 40, 40, 255, 230, 30, 30, 255]);
  A.recolorIconPixels(d, { clearWhite: true });
  assert.strictEqual(d[3], 0);
  assert.deepStrictEqual(Array.from(d.slice(4, 8)), [215, 215, 215, 255]);
  assert.deepStrictEqual(Array.from(d.slice(8, 12)), [230, 30, 30, 255]); // brand red kept
});

test('cutOutWhite: white around a product goes, white inside it and its colors stay (4.75)', () => {
  const A2 = require('../lib/apply.js');
  const w = 7, data = new Uint8ClampedArray(w * w * 4).fill(255);
  const set = (x, y, c) => { const p = (y * w + x) * 4; [data[p], data[p + 1], data[p + 2]] = c; };
  const get = (x, y) => Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 4));
  for (let y = 1; y <= 5; y++) for (let x = 1; x <= 5; x++) if (x === 1 || x === 5 || y === 1 || y === 5) set(x, y, [180, 20, 30]);
  set(6, 3, [230, 230, 230]); // soft shadow next to the cleared part
  const res = A2.cutOutWhite(data, w, w);
  assert.strictEqual(get(0, 0)[3], 0);
  assert.deepStrictEqual(get(1, 1), [180, 20, 30, 255]);
  assert.deepStrictEqual(get(3, 3), [255, 255, 255, 255]);
  assert.deepStrictEqual(get(6, 3), [0, 0, 0, 25]);
  assert.strictEqual(res.dark, 0);
});

test('a vivid mark beside black lettering: not inverted; the mark keeps its outlines, letters are recolored (4.76)', () => {
  const A2 = require('../lib/apply.js');
  const w = 20, h = 6, data = new Uint8ClampedArray(w * h * 4);
  const set = (x, y, c) => data.set([...c, 255], (y * w + x) * 4);
  for (let y = 1; y < 5; y++) for (let x = 1; x < 5; x++) set(x, y, x === 1 || x === 4 ? [0, 0, 0] : [255, 194, 26]);
  for (let x = 8; x < 18; x++) for (let y = 1; y < 4; y++) set(x, y, [0, 0, 0]);
  const cls = A2.classifyIconPixels(data, w, h);
  assert.strictEqual(cls.invert, false);
  assert.strictEqual(cls.backdrop, true);
  const keep = A2.colorMarkMask(data, w, h);
  assert.strictEqual(keep[w + 1], 1); // black outline of the mark
  assert.strictEqual(keep[w + 9], 0); // a letter
});

test('isBlackAndWhite: only neutral drawings with both white and black (4.77)', () => {
  const A2 = require('../lib/apply.js');
  assert.strictEqual(A2.isBlackAndWhite([{ L: 1, C: 0 }, { L: 0.1, C: 0.01 }]), true);
  assert.strictEqual(A2.isBlackAndWhite([{ L: 0.1, C: 0 }]), false);
  assert.strictEqual(A2.isBlackAndWhite([{ L: 1, C: 0 }, { L: 0.1, C: 0 }, { L: 0.6, C: 0.2 }]), false);
});

test('defaultSizeRect: undoes the 300x150 letterbox of an SVG without its own size (4.76)', () => {
  const A2 = require('../lib/apply.js');
  assert.deepStrictEqual(A2.defaultSizeRect(300, 100), [0, -25, 300, 150]);
  assert.deepStrictEqual(A2.defaultSizeRect(100, 100), [-50, 0, 200, 100]);
});

test('isSpritePosition: negative offsets move a sprite sheet; centered or zero positions do not (4.87)', () => {
  const { isSpritePosition } = require('../lib/apply.js');
  assert.strictEqual(isSpritePosition('-24px 0px'), true);
  assert.strictEqual(isSpritePosition('0px -120px'), true);
  assert.strictEqual(isSpritePosition('-0.5em 0%'), true);
  assert.strictEqual(isSpritePosition('50% 50%'), false);
  assert.strictEqual(isSpritePosition('0% 0%'), false);
  assert.strictEqual(isSpritePosition('center center'), false);
  assert.strictEqual(isSpritePosition('right 10px top 4px'), false);
  assert.strictEqual(isSpritePosition(''), false);
});

test('coversViewBox: a backdrop rect filling a <symbol> badge counts; small chips do not (4.90)', () => {
  const { coversViewBox } = require('../lib/apply.js');
  assert.strictEqual(coversViewBox('90.8563', '24', '0 0 91 24'), true);
  assert.strictEqual(coversViewBox('100%', '100%', '0,0,16,16'), true);
  assert.strictEqual(coversViewBox('8', '24', '0 0 91 24'), false);
  assert.strictEqual(coversViewBox('91', '24', null), false);
});

test('isIconBar: short dark bars on a light surface are icon strokes; long rules and light bars are not (4.92)', () => {
  const { isIconBar } = require('../lib/apply.js');
  const black = { r: 0, g: 0, b: 0, a: 1 }, white = { r: 255, g: 255, b: 255, a: 1 }, navy = { r: 20, g: 30, b: 60, a: 1 };
  assert.strictEqual(isIconBar(22, 3, black, white), true);
  assert.strictEqual(isIconBar(3, 22, black, white), true);
  assert.strictEqual(isIconBar(600, 2, black, white), false);
  assert.strictEqual(isIconBar(22, 3, black, navy), false);
  assert.strictEqual(isIconBar(22, 3, white, white), false);
  assert.strictEqual(isIconBar(3, 3, black, white), false);
});

test('classifyIconPixels + liftDarkInkPixels: a one-color dark blue wordmark is lifted, keeping its hue (4.93)', () => {
  const { classifyIconPixels, liftDarkInkPixels } = require('../lib/apply.js');
  const Color = require('../lib/color.js');
  const w = 10, h = 4, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) if (i % 2 === 0) data.set([0, 50, 153, 255], i * 4); // #003299 letters, half see-through
  const cls = classifyIconPixels(data, w, h);
  assert.strictEqual(cls.invert, false);
  assert.strictEqual(cls.darkInk, true);
  assert.strictEqual(liftDarkInkPixels(data), true);
  const before = Color.rgbToOklch({ r: 0, g: 50, b: 153, a: 1 });
  const after = Color.rgbToOklch({ r: data[0], g: data[1], b: data[2], a: 1 });
  assert.ok(after.l >= 0.7, 'light enough: ' + after.l);
  assert.ok(Math.abs(after.h - before.h) < 10, 'same hue');
  assert.strictEqual(data[7], 0); // see-through pixels untouched
});

test('classifyIconPixels: black letters under light gray shapes and a yellow line are lifted, not backdropped (4.94, ietf.org)', () => {
  const { classifyIconPixels, liftDarkInkPixels } = require('../lib/apply.js');
  const w = 20, h = 5, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (i % 2) continue; // half see-through
    const k = (i / 2) % 10;
    data.set(k < 2 ? [34, 30, 31, 255] : k < 9 ? [187, 188, 193, 255] : [253, 211, 79, 255], i * 4);
  }
  const cls = classifyIconPixels(data, w, h);
  assert.strictEqual(cls.invert, false);
  assert.strictEqual(cls.backdrop, false);
  assert.strictEqual(cls.darkInk, true);
  liftDarkInkPixels(data);
  assert.deepStrictEqual([...data.slice(16, 19)], [187, 188, 193]); // gray diamond untouched
  assert.ok(data[0] > 150, 'black letter lifted');
});

test('isNamedLogo: pictures that say they are logos count up to 400x160 (4.94)', () => {
  const { isNamedLogo } = require('../lib/apply.js');
  assert.strictEqual(isNamedLogo('https://static.ietf.org/logos/ietf.svg', null, null, 131, 75), true);
  assert.strictEqual(isNamedLogo('/img/hero.jpg', 'Company logo', null, 200, 100), true);
  assert.strictEqual(isNamedLogo('/img/hero.jpg', 'People at a table', 'photo', 200, 100), false);
  assert.strictEqual(isNamedLogo('/logo-wall.png', null, null, 1200, 400), false);
});

test('spriteCrop and bgLogoUrl: sprite sheets at their own size show one crop; a transparent gradient layer is skipped (4.96, wikipedia.org)', () => {
  const A = require('../lib/apply.js');
  assert.deepStrictEqual(A.spriteCrop('0px -304px', 'auto, auto', 176, 32), { x: 0, y: 304, w: 176, h: 32 });
  assert.deepStrictEqual(A.spriteCrop('0px 0px, -10px -262px', 'auto', 42, 42), { x: 10, y: 262, w: 42, h: 42 });
  assert.strictEqual(A.spriteCrop('-10% -20px', 'auto', 42, 42), null);
  assert.strictEqual(A.spriteCrop('0px -20px', '200px auto', 42, 42), null);
  assert.strictEqual(A.spriteCrop('10px -20px', 'auto', 42, 42), null);
  const cs = { backgroundImage: 'linear-gradient(rgba(0, 0, 0, 0), rgba(0, 0, 0, 0)), url("https://x.org/sprite.svg")', backgroundRepeat: 'no-repeat' };
  assert.strictEqual(A.bgLogoUrl(cs), 'https://x.org/sprite.svg');
  assert.strictEqual(A.bgLogoUrl({ ...cs, backgroundImage: 'linear-gradient(red, blue), url("https://x.org/a.svg")' }), null);
});
test('dark brand-colored letters beside a vivid mark get the dark-ink lift (4.98, ucl.ac.uk)', () => {
  // 27% see-through, 55% dark purple ink (#500778-like), 18% vivid purple mark.
  const d = buf(100, 1, (i) => (i < 27 ? [0, 0, 0, 0] : i < 82 ? [75, 20, 110, 255] : [160, 90, 250, 255]));
  const r = A.classifyIconPixels(d, 100, 1);
  assert.strictEqual(r.invert, false);
  assert.strictEqual(r.darkInk, true);
  // Neutral black letters beside a vivid mark still get the backdrop (VueMastery, 4.42).
  const v = buf(100, 1, (i) => (i < 35 ? [0, 0, 0, 0] : i < 75 ? [20, 20, 20, 255] : [60, 190, 130, 255]));
  const rv = A.classifyIconPixels(v, 100, 1);
  assert.strictEqual(rv.backdrop, true);
  assert.strictEqual(rv.darkInk, false);
});

test('colorMarkMask: navy lettering as dark as ink is recolored, the vivid mark beside it stays (4.130, plos.org)', () => {
  const A3 = require('../lib/apply.js');
  const w = 20, h = 4;
  const d = new Uint8ClampedArray(w * h * 4);
  const put = (x0, x1, c) => { for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) d.set([...c, 255], (y * w + x) * 4); };
  put(0, 8, [1, 21, 107]);
  put(12, 20, [240, 63, 16]);
  const keep = A3.colorMarkMask(d, w, h);
  assert.strictEqual(keep[0], 0);
  assert.strictEqual(keep[12], 1);
  A3.recolorIconPixels(d, { keep });
  assert.ok(d[2] > 180, 'letters are light now');
  assert.deepStrictEqual([d[48], d[49], d[50]], [240, 63, 16]);
});

test('drawnWidth: a contained logo in a wide row counts at its drawn size (4.131, dictionary.cambridge.org)', () => {
  const { drawnWidth } = require('../lib/apply.js');
  assert.strictEqual(drawnWidth('contain', 650, 45, 300, 100), 135);
  assert.strictEqual(drawnWidth('contain', 100, 45, 300, 100), 100);
  assert.strictEqual(drawnWidth('auto', 200, 45, 300, 100), 135); // our copy is fitted to the box
  assert.strictEqual(drawnWidth('auto', 1109, 48, 418, 179), 48 * 418 / 179); // embl.org: a row as wide as the page
  assert.strictEqual(drawnWidth('auto', 1109, 48, 100, 40), 100);
  assert.strictEqual(drawnWidth('50px', 200, 45, 300, 100), 200);
});

test('sampleScale: thin wordmarks keep 16 px of height, other pictures are sampled at 64 px (4.134, link.springer.com)', () => {
  const { sampleScale } = require('../lib/apply.js');
  assert.strictEqual(Math.round(23 * sampleScale(300, 23)), 16);
  assert.strictEqual(200 * sampleScale(200, 150), 64);
  assert.strictEqual(sampleScale(32, 10), 1);
  assert.ok(4000 * sampleScale(4000, 40) <= 320);
});

test('sizelessAt: where an SVG without a size is drawn in the default 300x150 box (4.137)', () => {

  const pic = (x0, y0, w, h) => { const d = new Uint8ClampedArray(300 * 150 * 4); for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) d[(y * 300 + x) * 4 + 3] = 255; return d; };
  assert.strictEqual(A.sizelessAt(pic(0, 61, 300, 28), 300, 28), 0.5);
  assert.strictEqual(A.sizelessAt(pic(0, 0, 300, 28), 300, 28), 0); // canada.ca: xMinYMin
  assert.strictEqual(A.sizelessAt(pic(250, 0, 50, 150), 50, 150), 1);
  assert.strictEqual(A.sizelessAt(pic(0, 0, 300, 150), 300, 28), null); // a real 300x28 picture fills the box
});

test('isMaskIcon: a small box cut by a mask picture, not a gradient fade or a big surface (4.139)', () => {
  assert.strictEqual(A.isMaskIcon(20, 20, 'url("a.svg")'), true);
  assert.strictEqual(A.isMaskIcon(20, 20, 'none'), false);
  assert.strictEqual(A.isMaskIcon(20, 20, 'linear-gradient(black, transparent)'), false);
  assert.strictEqual(A.isMaskIcon(600, 300, 'url("a.svg")'), false);
  assert.strictEqual(A.isMaskIcon(93, 24, 'url("a.svg")'), true); // netlify.com's wordmark
  assert.strictEqual(A.isMaskIcon(240, 200, 'url("a.svg")'), false);
  assert.strictEqual(A.isMaskIcon(NaN, NaN, 'url("a.svg")'), false);
});

test('isCssTriangle: an arrow drawn with borders is a glyph, a framed box is not (4.146, vatican.va)', () => {
  const { isCssTriangle } = require('../lib/apply.js');
  const box = (width, w, colors, boxSizing = 'content-box') => ({
    width, height: width, boxSizing,
    getPropertyValue(n) {
      const side = ['top', 'right', 'bottom', 'left'].findIndex((x) => n.includes(x));
      return n.endsWith('width') ? w[side] + 'px' : colors[side];
    },
  });
  const black = 'rgb(0, 0, 0)', clear = 'rgba(0, 0, 0, 0)';
  assert.strictEqual(isCssTriangle(box('0px', [5, 5, 0, 5], [black, clear, black, clear])), true);
  assert.strictEqual(isCssTriangle(box('10px', [5, 5, 5, 5], [black, clear, clear, clear], 'border-box')), true);
  assert.strictEqual(isCssTriangle(box('0px', [5, 5, 5, 5], [black, black, black, black])), false);
  assert.strictEqual(isCssTriangle(box('40px', [5, 5, 5, 5], [black, clear, clear, clear])), false);
  assert.strictEqual(isCssTriangle(box('0px', [1, 1, 1, 1], [black, clear, clear, clear])), false);
});

test('isFullInvert: only a filter that is one full invert (4.143, inkscape.org)', () => {
  const { isFullInvert } = require('../lib/apply.js');
  assert.strictEqual(isFullInvert('invert(1)'), true);
  assert.strictEqual(isFullInvert('invert(100%)'), true);
  assert.strictEqual(isFullInvert('invert(1) hue-rotate(180deg)'), false);
  assert.strictEqual(isFullInvert('invert(0.5)'), false);
  assert.strictEqual(isFullInvert('none'), false);
});

test('bgLayerUrls: several small pictures as one background; gradients, big, repeated or sprite layers are left alone (4.153)', () => {
  const { bgLayerUrls } = require('../lib/apply.js');
  const cs = { backgroundImage: 'url("https://a.uk/l.svg"), url("https://a.uk/r.svg")', backgroundPosition: '0px 100%, 100% 0px', backgroundSize: '21px auto, 21px auto', backgroundRepeat: 'no-repeat, no-repeat' };
  assert.deepStrictEqual(bgLayerUrls(cs), [{ url: 'https://a.uk/l.svg', width: 21 }, { url: 'https://a.uk/r.svg', width: 21 }]);
  assert.strictEqual(bgLayerUrls({ ...cs, backgroundImage: 'url("https://a.uk/l.svg")' }), null);
  assert.strictEqual(bgLayerUrls({ ...cs, backgroundImage: 'url("https://a.uk/l.svg"), linear-gradient(rgb(0, 0, 0), rgb(9, 9, 9))' }), null);
  assert.strictEqual(bgLayerUrls({ ...cs, backgroundSize: '21px auto, cover' }), null);
  assert.strictEqual(bgLayerUrls({ ...cs, backgroundRepeat: 'no-repeat, repeat-x' }), null);
  assert.strictEqual(bgLayerUrls({ ...cs, backgroundPosition: '-20px 0px, 0px 0px' }), null);
});

test('classifyIconPixels: navy letters beside a bronze seal, nothing light: the dark ink is lifted (lunduniversity.lu.se)', () => {
  const { classifyIconPixels } = require('../lib/apply.js');
  const px = [];
  for (let i = 0; i < 100; i++) px.push(...(i < 60 ? [0, 0, 0, 0] : i < 78 ? [17, 55, 125, 255] : [147, 86, 14, 255]));
  const c = classifyIconPixels(px, 10, 10);
  assert.strictEqual(c.darkInk, true);
  assert.strictEqual(c.invert || c.backdrop, false);
});

test('widthOnlyAt: an SVG with only a width leaves even empty rows in the default box (lunduniversity.lu.se)', () => {
  const { widthOnlyAt } = require('../lib/apply.js');
  const box = (y0, y1) => { const d = new Uint8ClampedArray(300 * 150 * 4); for (let y = y0; y < y1; y++) for (let x = 0; x < 300; x++) d[(y * 300 + x) * 4 + 3] = 255; return d; };
  assert.strictEqual(widthOnlyAt(box(20, 130), 109), 0.5);
  assert.strictEqual(widthOnlyAt(box(0, 109), 109), 0);
  assert.strictEqual(widthOnlyAt(box(0, 150), 109), null); // a file with its full size fills the box
  assert.strictEqual(widthOnlyAt(box(8, 142), 109), null); // the same, with a margin of its own
});

test('isBannerShaped: a wide strip of lettering, not a diagram (loveandlemons.com)', () => {
  const { isBannerShaped } = require('../lib/apply.js');
  assert.strictEqual(isBannerShaped(795, 128), true);
  assert.strictEqual(isBannerShaped(795, 300), false);
  assert.strictEqual(isBannerShaped(400, 128), false);
});

test('visibleOutline: a light frame on a mid-blue ground stays lighter than it (scribus.net)', () => {
  const A2 = require('../lib/apply.js');
  const C = require('../lib/color.js');
  const c = (r, g, b) => ({ r, g, b, a: 1 });
  const blue = c(70, 102, 143);
  const out = A2.visibleOutline(c(255, 255, 255), blue, c(24, 24, 24), blue);
  assert.ok(out && C.luminance(out) > C.luminance(blue) && C.contrast(out, blue) >= 3);
  assert.strictEqual(A2.visibleOutline(c(220, 220, 220), c(255, 255, 255), c(50, 50, 50), c(24, 24, 24)), null); // a separator
  assert.strictEqual(A2.visibleOutline(c(60, 60, 60), c(20, 20, 20), c(50, 50, 50), c(24, 24, 24)), null); // a faint light one
});

test('isIconBar: white arrow strokes on a black bar are icon strokes (leeds.ac.uk)', () => {
  const { isIconBar } = require('../lib/apply.js');
  const c = (r, g, b) => ({ r, g, b, a: 1 });
  assert.strictEqual(isIconBar(8, 2.08, c(255, 251, 245), c(10, 0, 0)), true);
  assert.strictEqual(isIconBar(300, 2, c(255, 251, 245), c(10, 0, 0)), false);
  assert.strictEqual(isIconBar(8, 2, c(255, 251, 245), c(128, 128, 128)), false);
});

test('smallDrawnWidth: only pictures drawn small (nature.org menu arrows)', () => {
  const { smallDrawnWidth } = require('../lib/apply.js');
  assert.strictEqual(smallDrawnWidth('auto', 10), 10);
  assert.strictEqual(smallDrawnWidth('auto', 300), null);
  assert.strictEqual(smallDrawnWidth('auto', 600, 640), 600); // a logo (4.155)
  assert.strictEqual(smallDrawnWidth('12px', 300), 12);
  assert.strictEqual(smallDrawnWidth('20px 16px', 300), 20);
  assert.strictEqual(smallDrawnWidth('auto 24px', 300), 24);
  assert.strictEqual(smallDrawnWidth('contain', 10), null);
  assert.strictEqual(smallDrawnWidth('100% 100%', 10), null);
});

test('isFadePixels: a light strip fading sideways, not a white icon (clevelandclinic.org)', () => {
  const make = (w, h, px) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(px(x, y), (y * w + x) * 4); return d; };
  assert.strictEqual(A.isFadePixels(make(16, 40, (x) => [240, 240, 240, 255 - x * 17]), 16, 40), true);
  assert.strictEqual(A.isFadePixels(make(16, 40, (x) => [240, 240, 240, x * 17]), 16, 40), true);
  assert.strictEqual(A.isFadePixels(make(16, 40, (x) => [20, 20, 20, 255 - x * 17]), 16, 40), false);
  assert.strictEqual(A.isFadePixels(make(16, 16, (x, y) => [255, 255, 255, Math.hypot(x - 8, y - 8) < 6 ? 255 : 0]), 16, 16), false);
  assert.strictEqual(A.isFadePixels(make(16, 16, () => [255, 255, 255, 255]), 16, 16), false);
});

test('isIconRing: a small light circle on a dark ground (the magnifier of g4media.ro)', () => {
  const white = { r: 255, g: 255, b: 255, a: 1 }, navy = { r: 16, g: 28, b: 60, a: 1 };
  assert.strictEqual(A.isIconRing(14, 14, '100%', white, navy), true);
  assert.strictEqual(A.isIconRing(14, 14, '100%', navy, white), false);
  assert.strictEqual(A.isIconRing(14, 14, '3px', white, navy), false);
  assert.strictEqual(A.isIconRing(60, 60, '50%', white, navy), false);
  assert.strictEqual(A.isIconBar(2, 7, white, navy), false);
  assert.strictEqual(A.isIconBar(2, 7, white, navy, 5), true);
});

test('fieldMask: a flag beside lettering keeps its blue, the letters are lifted (europa.eu)', () => {
  const w = 60, h = 20, blue = [0, 51, 153, 255];
  const d = new Uint8ClampedArray(w * h * 4);
  const put = (x, y, c) => d.set(c, (y * w + x) * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < 28; x++) put(x, y, blue);
  for (const x of [8, 14, 20]) for (const y of [6, 12]) { put(x, y, [255, 204, 0, 255]); put(x + 1, y, [255, 204, 0, 255]); }
  for (let y = 4; y < 16; y++) put(40, y, blue); // a letter
  const m = A.fieldMask(d, w, h);
  assert.ok(m && m[0] === 1 && m[8 * w + 40] === 0);
  assert.strictEqual(A.liftDarkInkPixels(d, w, h), true);
  assert.deepStrictEqual([...d.slice(0, 3)], blue.slice(0, 3));
  assert.ok(d[(8 * w + 40) * 4 + 2] > 200);
  const plain = new Uint8ClampedArray(20 * 20 * 4);
  for (let i = 0; i < 400; i++) plain.set(blue, i * 4);
  assert.strictEqual(A.fieldMask(plain, 20, 20), null); // nothing on it: could be a letter
});

test('isLetterPlate: a box under light lettering is a plate (prosport.ro)', () => {
  const el = (d) => ({ localName: 'path', getAttribute: () => d });
  assert.strictEqual(A.isBoxShape(el('M97.535 38.042H0V.162h97.535v37.88Z')), true);
  assert.strictEqual(A.isBoxShape(el('M19.2 5c3 0 4 1 4 3v9h-3z')), false);
  assert.strictEqual(A.isBoxShape(el('M0,38.3 L100,38.3 L100,0 L0,0 z')), true); // miele.com
  assert.strictEqual(A.isBoxShape(el('M0,38 L50,0 L100,38 L0,38 z')), false); // a triangle
  const box = { left: 97, top: 0, width: 152, height: 38 };
  assert.strictEqual(A.isLetterPlate(box, [{ rect: { left: 5, top: 4, width: 240, height: 30 } }]), true);
  assert.strictEqual(A.isLetterPlate(box, [{ rect: { left: 5, top: 4, width: 60, height: 30 } }]), false);
  assert.strictEqual(A.isLetterPlate(box, []), false);
  const disc = { left: 43, top: 34, width: 142, height: 142 }; // nivea.com's logo (4.171)
  assert.strictEqual(A.isLetterPlate(disc, [{ rect: { left: 60, top: 91, width: 112, height: 28 } }], 0.1), true);
  assert.strictEqual(A.isLetterPlate(disc, [{ rect: { left: 60, top: 91, width: 40, height: 28 } }], 0.1), false);
});

test('isIconBar: white menu lines on a middle-red bar (csid.ro); classifyIconPixels reports light parts', () => {
  const c = (r, g, b) => ({ r, g, b, a: 1 });
  assert.strictEqual(A.isIconBar(25, 3, c(255, 255, 255), c(196, 26, 60)), true);
  const d = new Uint8ClampedArray(20 * 10 * 4);
  for (let i = 0; i < 100; i++) d.set(i < 50 ? [255, 255, 255, 255] : [10, 10, 30, 255], i * 4);
  assert.strictEqual(A.classifyIconPixels(d, 20, 10).lightFrac, 0.5);
});

test('colorMarkMask: a dark part standing free beside the color is lifted, details inside stay (nature.org)', () => {
  const w = 40, h = 20, d = new Uint8ClampedArray(w * h * 4);
  const box = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set(c, (y * w + x) * 4); };
  box(2, 2, 22, 18, [40, 160, 60, 255]); // green leaf
  box(8, 7, 14, 12, [10, 10, 10, 255]); // black detail inside
  box(22, 8, 36, 12, [10, 20, 50, 255]); // navy digit touching the leaf at one side
  const m = A.colorMarkMask(d, w, h);
  assert.strictEqual(m[4 * w + 4], 1);
  assert.strictEqual(m[9 * w + 10], 1);
  assert.strictEqual(m[10 * w + 30], 0);
});

test('onDarkGround: a dark bar counts, the page wearing our own color does not (digisport.ro, nature.org)', () => {
  const html = { bg: 'rgb(27, 27, 27)' }, body = { bg: 'rgb(27, 27, 27)', parentElement: html };
  const nav = { bg: 'rgba(10, 9, 31, 0.8)', parentElement: body }, plain = { bg: 'rgba(0, 0, 0, 0)', parentElement: body };
  const doc = { body, documentElement: html };
  const win = { getComputedStyle: (e) => ({ backgroundColor: e.bg }) };
  const st = { origBgCss: new Map() };
  assert.strictEqual(A.onDarkGround(st, win, { parentElement: nav, ownerDocument: doc }), true);
  assert.strictEqual(A.onDarkGround(st, win, { parentElement: plain, ownerDocument: doc }), false);
});

test('textShowsOn: white text on a white ground means a picture lies between (eib.org language button)', () => {
  const white = { r: 255, g: 255, b: 255, a: 1 };
  assert.equal(A.textShowsOn(white, white), false);
  assert.equal(A.textShowsOn({ r: 64, g: 64, b: 64, a: 1 }, white), true);
  assert.equal(A.textShowsOn(null, white), false);
});

test('recolorIconPixels: dull navy lettering is lifted, a strong brand blue is not (4.157)', () => {
  const A = require('../lib/apply.js');
  const C = require('../lib/color.js');
  const d = A.recolorIconPixels(new Uint8ClampedArray([28, 74, 106, 255, 0, 51, 153, 255]));
  const bar = { r: 30, g: 33, b: 38, a: 1 };
  assert.ok(C.contrast({ r: d[0], g: d[1], b: d[2], a: 1 }, bar) >= 4);
  assert.ok(d[2] > d[1] && d[1] > d[0]); // still blue
  assert.deepStrictEqual(Array.from(d.slice(4)), [0, 51, 153, 255]);
});

test('pseudoCrop: a small icon cut from a sheet by ::before (4.168, lmu.de)', () => {
  const ps = { backgroundPosition: '-245px -385px', backgroundSize: '495px 465px', width: '21px', height: '21px', paddingLeft: '0px' };
  assert.deepStrictEqual(A.pseudoCrop(ps), { x: 245, y: 385, w: 21, h: 21, sheetW: 495 });
  assert.deepStrictEqual(A.pseudoCrop({ ...ps, backgroundSize: 'auto' }), { x: 245, y: 385, w: 21, h: 21, sheetW: null });
  assert.strictEqual(A.pseudoCrop({ ...ps, backgroundSize: 'contain' }), null);
  assert.strictEqual(A.pseudoCrop({ ...ps, backgroundPosition: '0px 0px' }), null); // not a sheet
  assert.strictEqual(A.pseudoCrop({ ...ps, width: '200px' }), null); // too big for an icon
  assert.strictEqual(A.pseudoCrop({ ...ps, width: '200px' }, 640).w, 200); // a logo (4.171, glossier.com)
  assert.strictEqual(A.pseudoCrop({ ...ps, paddingLeft: '4px' }), null);
});

test('inlineIcons: small dark icons written in the styles are made light (Bootstrap, bayer.com)', () => {
  const ground = { r: 27, g: 27, b: 26, a: 1 };
  const ink = () => 'rgb(230, 230, 230)';
  const svg = (inner, root = "viewBox='0 0 16 16'") => `<svg xmlns='http://www.w3.org/2000/svg' ${root}>${inner}</svg>`;
  const uri = (t) => `url("data:image/svg+xml,${encodeURIComponent(t)}")`;
  const cs = (size = '16px 12px', repeat = 'no-repeat') => ({ backgroundSize: size, backgroundRepeat: repeat });
  const box = { w: 240, h: 38 };
  const run = (t, c = cs(), b = box) => { const v = A.inlineIcons(uri(t), c, b, ground, ink); return v && decodeURIComponent(v); };
  const arrow = svg("<path fill='none' stroke='#343a40' d='m2 5 6 6 6-6'/>");
  assert.match(run(arrow), /fill='none' stroke='rgb\(230, 230, 230\)'/);
  assert.match(run(svg("<path d='M0 0h9'/>")), /<svg fill="rgb\(230, 230, 230\)"/); // no paint: black
  assert.match(run(svg("<path style='stroke:#000;fill:none' d='M0 0h9'/>")), /stroke:rgb\(230, 230, 230\);fill:none/);
  assert.match(run(svg("<style>.a{fill:currentColor}</style><path class='a' d='M0 0h9'/>")), /\.a\{fill:rgb/);
  assert.strictEqual(run(svg("<path fill='#fff' d='M0 0h9'/>")), null);
  assert.strictEqual(run(svg("<circle fill='#111' r='8'/><path fill='#fff' d='M0 0h9'/>")), null); // light sign on its own disc
  assert.strictEqual(run(svg("<path d='M0 0h5v3H0z'/><path fill='#D00' d='M0 1h5'/><path fill='#FFCE00' d='M0 2h5'/>")), null); // a flag
  assert.match(run(svg("<mask id='m' fill='#fff'><path d='M0 0h9'/></mask><g mask='url(#m)' fill='#000'><path d='M0 0h9'/></g>")), /<mask id='m' fill='#fff'>.*fill='rgb/);
  assert.strictEqual(run(arrow, cs('400px')), null); // an illustration
  assert.strictEqual(run(arrow, cs('16px 12px', 'repeat')), null); // a pattern
  assert.strictEqual(A.inlineIcons(uri(arrow), cs(), box, { r: 250, g: 250, b: 250, a: 1 }, ink), null); // shows as it is
  const b64 = `url("data:image/svg+xml;base64,${Buffer.from(arrow).toString('base64')}")`;
  assert.match(decodeURIComponent(A.inlineIcons(b64, cs(), box, ground, ink)), /stroke='rgb/);
  assert.strictEqual(A.inlineIcons(uri(arrow), cs(), box, null, null), uri(arrow));
  assert.strictEqual(A.inlineIcons(uri(arrow), cs('400px'), box, null, null), null);
  const two = A.inlineIcons('url("https://a.b/x.png"), ' + uri(arrow), cs('20px, 16px'), box, ground, ink);
  assert.ok(two.startsWith('url("https://a.b/x.png"), url("data:image/svg+xml;charset=utf-8,%3Csvg'));
});

test('layerDrawnSize: how big a background picture is drawn', () => {
  const box = { w: 200, h: 40 };
  assert.deepStrictEqual(A.layerDrawnSize('auto', box, { w: 16, h: 16, ratio: false }), { w: 16, h: 16 });
  assert.deepStrictEqual(A.layerDrawnSize('auto', box, { w: 16, h: 16, ratio: true }), { w: 40, h: 40 });
  assert.deepStrictEqual(A.layerDrawnSize('auto 20px', box, { w: 10, h: 5, ratio: true }), { w: 40, h: 20 });
  assert.deepStrictEqual(A.layerDrawnSize('50% auto', box, { w: 10, h: 5, ratio: true }), { w: 100, h: 50 });
});

test('isSwitchKnob: the light circle in the pill of a switch (nordsee.com cookie dialog)', () => {
  const c = (r, g, b, a = 1) => ({ r, g, b, a });
  const knob = { width: '26px', height: '26px', radius: '50%', bg: c(255, 255, 255) };
  const track = { width: '60px', height: '34px', radius: '34px', bg: c(204, 204, 204) };
  assert.strictEqual(A.isSwitchKnob(knob, track), true);
  assert.strictEqual(A.isSwitchKnob({ ...knob, radius: '9999px' }, { ...track, bg: c(0, 39, 79) }), true);
  assert.strictEqual(A.isSwitchKnob({ ...knob, bg: c(80, 80, 80) }, track), false);
  assert.strictEqual(A.isSwitchKnob({ ...knob, radius: '4px' }, track), false);
  assert.strictEqual(A.isSwitchKnob(knob, { ...track, width: '300px' }), false); // a round button in a bar
  assert.strictEqual(A.isSwitchKnob(knob, { ...track, radius: '0px' }), false);
  assert.strictEqual(A.isSwitchKnob(knob, { ...track, bg: null }), false);
  assert.strictEqual(A.isSwitchKnob({ ...knob, width: 'auto' }, track), false);
});

test('switchTrack: a black track on a dark dialog is made visible, others stay (leifheit.com)', () => {
  const Color = require('../lib/color.js');
  const c = (r, g, b) => ({ r, g, b, a: 1 });
  const got = A.switchTrack(c(20, 20, 20), c(28, 28, 29));
  assert.ok(Color.contrast(got, c(28, 28, 29)) >= 1.5 && Color.contrast(got, c(255, 255, 255)) > 4);
  assert.strictEqual(A.switchTrack(c(0, 110, 180), c(28, 28, 29)), null);
  assert.strictEqual(A.switchTrack(c(20, 20, 20), c(255, 255, 255)), null);
  assert.strictEqual(A.switchTrack(c(20, 20, 20), undefined), null);
});

test('tickedParts: a ticked box re-reads its small surroundings, a radio button its group', () => {
  const box = (type, name, inside, next) => {
    const e = { localName: 'input', type, name, form: null, labels: [], nextElementSibling: next || null, getElementsByTagName: () => [] };
    e.parentElement = { localName: 'label', getElementsByTagName: () => ({ length: inside }) };
    e.getRootNode = () => ({ querySelectorAll: () => all });
    return e;
  };
  const slider = { localName: 'span', nextElementSibling: null, getElementsByTagName: () => [] };
  const one = box('checkbox', '', 1), wide = box('checkbox', '', 500, slider), a = box('radio', 'x', 1), b = box('radio', 'x', 1), c = box('radio', 'y', 1);
  const all = [a, b, c];
  assert.deepStrictEqual(A.tickedParts(one), [one.parentElement]);
  assert.deepStrictEqual(A.tickedParts(wide), [wide, slider]);
  assert.deepStrictEqual(A.tickedParts(a), [a.parentElement, b.parentElement]);
  assert.deepStrictEqual(A.tickedParts({ localName: 'input', type: 'text' }), []);
});

test('isCssCorner: a tick or chevron of two borders on a small turned box', () => {
  const cs = (w, transform, t, r, b, l) => ({ width: w, height: '10px', transform, getPropertyValue: (p) => ({ top: t, right: r, bottom: b, left: l })[p.split('-')[1]] + 'px' });
  const turned = 'matrix(0.707, 0.707, -0.707, 0.707, 0, 0)';
  assert.strictEqual(A.isCssCorner(cs('5px', turned, 0, 3, 3, 0)), true);
  assert.strictEqual(A.isCssCorner(cs('5px', 'none', 0, 3, 3, 0)), false);
  assert.strictEqual(A.isCssCorner(cs('5px', 'matrix(1, 0, 0, 1, 5, 0)', 0, 3, 3, 0)), false);
  assert.strictEqual(A.isCssCorner(cs('5px', turned, 1, 1, 1, 1)), false);
  assert.strictEqual(A.isCssCorner(cs('5px', turned, 3, 0, 3, 0)), false);
  assert.strictEqual(A.isCssCorner(cs('80px', turned, 0, 3, 3, 0)), false);
  assert.strictEqual(A.isCssCorner(cs('auto', turned, 0, 3, 3, 0)), false);
});

test('sheerControlLine: the see-through black outline of an unticked box turns light on dark (staedtler.com)', () => {
  const dark = { r: 21, g: 22, b: 27, a: 1 };
  const line = { r: 0, g: 0, b: 0, a: 0.4 };
  assert.deepStrictEqual(A.sheerControlLine(line, dark), { r: 235, g: 235, b: 235, a: 0.4 });
  assert.strictEqual(A.sheerControlLine(line, { r: 255, g: 255, b: 255, a: 1 }), null);
  assert.strictEqual(A.sheerControlLine({ r: 0, g: 90, b: 200, a: 0.5 }, dark), null);
  assert.strictEqual(A.sheerControlLine(line, null), null);
});

test('freezeColors: a transition the site set inline is held back and comes back as it was (haba-play.com)', () => {
  const el = (own) => {
    const props = new Map(own ? [['transition-property', own]] : []);
    return { props, style: {
      getPropertyValue: (p) => (props.get(p) || [''])[0],
      getPropertyPriority: (p) => (props.get(p) || ['', ''])[1],
      setProperty: (p, v, i) => props.set(p, [v, i || '']),
      removeProperty: (p) => props.delete(p),
    } };
  };
  const frozen = new Map();
  const a = el(['all', '']);
  const b = el(null);
  for (const e of [a, b]) A.freezeColors(e, 'transform', frozen);
  for (const e of [a, b]) assert.deepStrictEqual(e.props.get('transition-property'), ['transform', 'important']);
  for (const [e, own] of frozen) A.unfreezeColors(e, own);
  assert.deepStrictEqual(a.props.get('transition-property'), ['all', '']);
  assert.strictEqual(b.props.size, 0);
});

test('pillUnder: a white label finds the colored pill it lies on, the other half does not (slovenia.info)', () => {
  const box = (left, extra) => Object.assign({ localName: 'label', childElementCount: 0, textContent: 'I allow', getBoundingClientRect: () => ({ left, right: left + 128, top: 0, bottom: 30, width: 128, height: 30 }) }, extra);
  const a = box(0);
  const b = box(128);
  const pill = box(128, { localName: 'span', textContent: '', bg: 'rgb(215, 0, 11)' });
  const parent = { children: [a, b, pill] };
  for (const e of parent.children) e.parentElement = parent;
  const win = { getComputedStyle: (e) => ({ backgroundColor: e.bg || 'rgba(0, 0, 0, 0)' }) };
  const white = { r: 255, g: 255, b: 255, a: 1 };
  assert.strictEqual(A.pillUnder(b, win, white, () => undefined), 'rgb(215, 0, 11)');
  assert.strictEqual(A.pillUnder(a, win, white, () => undefined), null);
});

test('isCssStroke: half of a plus sign drawn with a border, not a divider or a box (iittala.com)', () => {
  const box = (width, height, borders) => ({ width, height, getPropertyValue: (p) => borders[/border-(\w+)-/.exec(p)[1]] || '0px' });
  assert.strictEqual(A.isCssStroke(box('16px', '0px', { top: '1px' })), true);
  assert.strictEqual(A.isCssStroke(box('16px', '1px', { top: '1px' })), true);
  assert.strictEqual(A.isCssStroke(box('1px', '14px', { left: '1px' })), true);
  assert.strictEqual(A.isCssStroke(box('300px', '0px', { top: '1px' })), false);
  assert.strictEqual(A.isCssStroke(box('16px', '16px', { top: '1px' })), false);
  assert.strictEqual(A.isCssStroke(box('16px', '0px', { top: '1px', left: '1px' })), false);
});

test('iconOnOwnDisc: a chat icon on its own disc, not a bare glyph (delonghi.com)', () => {
  const shape = (size, fill, opacity = '1') => ({ namespaceURI: 'http://www.w3.org/2000/svg', getBoundingClientRect: () => ({ width: size, height: size }), cs: { fill, fillOpacity: opacity } });
  const win = { innerWidth: 60, innerHeight: 60, getComputedStyle: (e) => e.cs };
  const frame = (...s) => ({ querySelectorAll: () => s });
  assert.strictEqual(A.iconOnOwnDisc(frame(shape(52, 'rgb(93, 95, 105)')), win), true);
  assert.strictEqual(A.iconOnOwnDisc(frame(shape(20, 'rgb(93, 95, 105)')), win), false);
  assert.strictEqual(A.iconOnOwnDisc(frame(shape(52, 'none')), win), false);
  assert.strictEqual(A.iconOnOwnDisc(frame(shape(52, 'rgb(93, 95, 105)', '0')), win), false);
  assert.strictEqual(A.iconOnOwnDisc(frame(), win), false);
});

test('lightKnob: a switch knob never gets darker than its track (ecco.com)', () => {
  const gray = { r: 134, g: 134, b: 134, a: 1 };
  assert.deepStrictEqual(A.lightKnob({ css: 'rgb(29, 27, 27)', same: false }, 'rgb(255, 255, 255)', gray), { css: 'rgb(255, 255, 255)', same: true });
  const light = { css: 'rgb(199, 197, 197)', same: false };
  assert.strictEqual(A.lightKnob(light, 'rgb(255, 255, 255)', { r: 0, g: 94, b: 3, a: 1 }), light);
});

test('isHomeAddress and isNamedLogo: a picture alone in the link to the start page is a logo (triennale.org)', () => {
  const here = 'https://triennale.org/en/visit?x=1';
  for (const h of ['/', '/en', '/en-gb/', 'https://triennale.org']) assert.strictEqual(A.isHomeAddress(h, here), true, h);
  for (const h of ['#', '/visit', '/en/shop', 'https://example.org/', 'mailto:a@b.c', '/?q=1']) assert.strictEqual(A.isHomeAddress(h, here), false, h);
  assert.strictEqual(A.isNamedLogo('/m/triennale.svg', 'Triennale Milano', 'w-11', 108, 108, ' to-home-page'), true);
  assert.strictEqual(A.isNamedLogo('/m/triennale.svg', 'Triennale Milano', 'w-11', 108, 108, ''), false);
  assert.strictEqual(A.isNamedLogo('/m/hero.jpg', '', '', 1200, 160, ' to-home-page'), false);
});

test('percentCrop: the part of a sheet placed in percent (brabantia.com)', () => {
  const c = A.percentCrop('50% 25%', 20, 20, 2020, 1020);
  assert.deepStrictEqual(c, { x: 1000, y: 250, w: 20, h: 20 });
  assert.deepStrictEqual(A.percentCrop('0% 0%', 20, 20, 200, 200), { x: 0, y: 0, w: 20, h: 20 });
  assert.strictEqual(A.percentCrop('50% 50%', 20, 20, 24, 24), null); // one centered picture
  assert.strictEqual(A.percentCrop('50% 50%', 20, 20, 16, 16), null);
  assert.strictEqual(A.percentCrop('-20px 0px', 20, 20, 200, 200), null);
});

test('isUnderPanel: which pseudo panels lie under the texts of their box (rosendahl.com)', () => {
  assert.strictEqual(A.isUnderPanel('::after', '-1'), true);
  assert.strictEqual(A.isUnderPanel('::before', 'auto'), true);
  assert.strictEqual(A.isUnderPanel('::after', 'auto'), false);
  assert.strictEqual(A.isUnderPanel('::before', '2'), false);
});
