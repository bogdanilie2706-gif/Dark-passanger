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

test('a vivid yellow button with a black label is kept; white-label or pale buttons are not', () => {
  const amber = { r: 243, g: 168, b: 30, a: 1 }; // who.int Donate #F3A81E
  const black = { r: 0, g: 0, b: 0, a: 1 };
  assert.equal(keepsBrightCta(amber, black), true);
  assert.equal(keepsBrightCta(amber, { r: 255, g: 255, b: 255, a: 1 }), false);
  assert.equal(keepsBrightCta({ r: 235, g: 235, b: 235, a: 1 }, black), false); // gray, not an accent
  assert.equal(keepsBrightCta({ r: 0, g: 85, b: 156, a: 1 }, black), false); // dark blue
  assert.equal(keepsBrightCta({ r: 243, g: 168, b: 30, a: 0.5 }, black), false); // translucent
});

