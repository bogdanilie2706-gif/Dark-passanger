const test = require('node:test');
const assert = require('node:assert');
const Color = require('../lib/color.js');
const A = require('../lib/apply.js');
const { isTextHighlight, subtleHighlight, mapShadowColors, isLineSize } = A;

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
    assert.ok(out.l >= pl + 0.015 && out.l <= pl + 0.055, `L ${out.l} vs parent ${pl}`);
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

test('isWhiteBoxPixels: white-framed figure yes, photo and transparent no (4.26)', () => {
  const make = (w, h, fn) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(fn(x, y), (y * w + x) * 4); return d; };
  const figure = make(10, 10, (x, y) => (x > 2 && x < 7 && y > 2 && y < 7 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  assert.strictEqual(A.isWhiteBoxPixels(figure, 10, 10), true);
  const photo = make(10, 10, (x, y) => [x * 25, 120, y * 25, 255]);
  assert.strictEqual(A.isWhiteBoxPixels(photo, 10, 10), false);
  const clear = make(10, 10, () => [255, 255, 255, 0]);
  assert.strictEqual(A.isWhiteBoxPixels(clear, 10, 10), false);
});

test('evenGradientAnchor/shiftLike: subtle light gradients follow the bg color (0.4c, python.org)', () => {
  const own = { r: 255, g: 211, b: 67, a: 1 };
  assert.strictEqual(A.evenGradientAnchor('linear-gradient(rgb(255, 223, 118) 10%, rgb(255, 211, 67) 90%)', own), true);
  assert.strictEqual(A.evenGradientAnchor('linear-gradient(rgb(21, 104, 140), rgb(255, 234, 217))', own), false);
  assert.strictEqual(A.evenGradientAnchor('linear-gradient(rgba(255, 211, 67, 0), rgb(255, 211, 67))', own), false);
  const out = A.shiftLike({ r: 192, g: 154, b: 0, a: 1 }, own, { r: 255, g: 223, b: 118, a: 1 });
  assert.ok(Math.abs(out.r - 192) + Math.abs(out.g - 154) < 20, JSON.stringify(out));
});

test('accent inline-block is a button, not a highlight; accent inline run still is (4.37)', () => {
  const blue = { r: 15, g: 108, b: 191, a: 1 }; // Moodle .btn-primary
  assert.strictEqual(isTextHighlight({ tag: 'a', display: 'inline-block', textLength: 7, ownBg: blue, parentBg: white }), false);
  assert.strictEqual(isTextHighlight({ tag: 'mark', display: 'inline', textLength: 7, ownBg: { r: 255, g: 230, b: 0, a: 1 }, parentBg: white }), true);
  assert.strictEqual(isTextHighlight({ tag: 'code', display: 'inline-block', textLength: 7, ownBg: chip, parentBg: white }), true);
});

test('needsHalo: only text turned from dark to light (4.78, 4.80)', () => {
  const A2 = require('../lib/apply.js');
  const c = (v) => ({ r: v, g: v, b: v, a: 1 });
  assert.strictEqual(A2.needsHalo(c(20), c(230)), true);
  assert.strictEqual(A2.needsHalo(c(255), c(255)), false);
  assert.strictEqual(A2.needsHalo(c(20), c(90)), false);
});

test('isTextClip: only a background cut to the text in every layer paints letters (4.124, stripe.com numbers)', () => {
  assert.strictEqual(A.isTextClip('text'), true);
  assert.strictEqual(A.isTextClip('text, text'), true);
  for (const no of ['border-box', 'text, padding-box', '', undefined]) assert.strictEqual(A.isTextClip(no), false);
});

test('isLineSize: a 4px progress strip is a line, not the card behind the text (todoist.com)', () => {
  assert.strictEqual(isLineSize('4px 0%'), true);
  assert.strictEqual(isLineSize('8px 8px'), false);
});

test('plateBefore: an empty painted box under the text is what it stands on (fashiondays.ro)', () => {
  const box = (bg, l, t, r, b, text) => ({ childElementCount: 0, textContent: text || '', bg, getBoundingClientRect: () => ({ left: l, top: t, right: r, bottom: b }) });
  const win = { getComputedStyle: (e) => ({ backgroundColor: e.bg }) };
  const r = { left: 10, top: 10, right: 60, bottom: 27 };
  const at = (s) => A.plateBefore({ previousElementSibling: s }, r, win);
  assert.strictEqual(at(box('rgb(247, 247, 247)', 4, 7, 72, 30)), true);
  assert.strictEqual(at(box('rgba(0, 0, 0, 0)', 4, 7, 72, 30)), false);
  assert.strictEqual(at(box('rgb(247, 247, 247)', 4, 7, 30, 30)), false);
  assert.strictEqual(at(box('rgb(247, 247, 247)', 4, 7, 72, 30, 'New')), false);
  assert.strictEqual(at(null), false);
});

test('plateBefore: the field after a floating label is what the label stands on (nationalrail.co.uk)', () => {
  const field = (name, bg, w) => ({ localName: name, bg, getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: 56 }) });
  const win = { getComputedStyle: (e) => ({ backgroundColor: e.bg }) };
  const r = { left: 10, top: 10, right: 60, bottom: 27 };
  const at = (tag, next) => A.plateBefore({ localName: tag, nextElementSibling: next, previousElementSibling: null }, r, win);
  assert.strictEqual(at('label', field('input', 'rgb(255, 255, 255)', 355)), true);
  assert.strictEqual(at('label', field('input', 'rgba(0, 0, 0, 0)', 355)), false);
  assert.strictEqual(at('label', field('input', 'rgb(255, 255, 255)', 40)), false);
  assert.strictEqual(at('span', field('input', 'rgb(255, 255, 255)', 355)), false);
  assert.strictEqual(at('label', field('div', 'rgb(255, 255, 255)', 355)), false);
});
