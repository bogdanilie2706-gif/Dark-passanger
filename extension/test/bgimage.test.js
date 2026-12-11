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
