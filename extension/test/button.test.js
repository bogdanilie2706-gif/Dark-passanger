const test = require('node:test');
const assert = require('node:assert');
const Color = require('../lib/color.js');
const { liftAccentButton } = require('../lib/apply.js');

const green = { r: 88, g: 204, b: 2, a: 1 }; // duolingo "Get started"
const sharedDark = { r: 40, g: 103, b: 0, a: 1 }; // what the big green footer maps to
const white = { r: 255, g: 255, b: 255, a: 1 };

test('small accent button keeps its green, label still 4.5:1 (4.36)', () => {
  const out = liftAccentButton(green, sharedDark, white);
  const o = Color.rgbToOklch(out);
  const g = Color.rgbToOklch(green);
  assert.ok(o.l >= 0.53 && o.l > Color.rgbToOklch(sharedDark).l + 0.08, `L ${o.l}`);
  assert.ok(o.c >= 0.6 * g.c, `chroma ${o.c} vs ${g.c}`);
  assert.ok(o.l <= g.l, 'never lighter than the light color');
  assert.ok(Color.contrast(out, white) >= 4.5, `contrast ${Color.contrast(out, white)}`);
  assert.ok(Math.abs(o.h - g.h) < 3, 'hue kept');
});

test('dark label, gray button or already-lighter mapping: unchanged', () => {
  assert.strictEqual(liftAccentButton(green, sharedDark, { r: 20, g: 20, b: 20, a: 1 }), sharedDark);
  const gray = { r: 200, g: 200, b: 200, a: 1 };
  const grayOut = { r: 60, g: 60, b: 60, a: 1 };
  assert.strictEqual(liftAccentButton(gray, grayOut, white), grayOut);
  const moodle = { r: 15, g: 108, b: 191, a: 1 }; // L 0.52: mapping already within the 0.12 step
  const moodleOut = { r: 14, g: 84, b: 150, a: 1 };
  assert.strictEqual(liftAccentButton(moodle, moodleOut, white), moodleOut);
});

test('outlineRole: thick outlines are a fill, thin ones a border, none is skipped (4.95, wikipedia.org)', () => {
  const A = require('../lib/apply.js');
  assert.strictEqual(A.outlineRole('solid', '16px'), 'bg');
  assert.strictEqual(A.outlineRole('solid', '2px'), 'border');
  assert.strictEqual(A.outlineRole('none', '3px'), null);
  assert.strictEqual(A.outlineRole('auto', '0px'), null);
});

test('a button made lighter than it was stops where its white label can still be read (verywellhealth.com)', () => {
  const { holdForLabel } = require('../lib/apply.js');
  const teal = { r: 29, g: 115, b: 139, a: 1 };
  const lifted = { r: 60, g: 141, b: 165, a: 1 };
  const out = holdForLabel(teal, lifted, white);
  assert.ok(Color.contrast(out, white) >= 4.5, `contrast ${Color.contrast(out, white)}`);
  assert.ok(Color.rgbToOklch(out).l >= Color.rgbToOklch(teal).l - 0.005, 'not darker than it was');
  assert.strictEqual(holdForLabel(teal, lifted, { r: 20, g: 20, b: 20, a: 1 }), lifted); // dark label
  const orange = { r: 251, g: 159, b: 0, a: 1 }; // too light for white already on the light page
  assert.strictEqual(holdForLabel(orange, lifted, white), lifted);
});
