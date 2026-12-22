'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isUnreadable } = require('../lib/apply.js');

test('isUnreadable: only a picture of another host loaded without CORS (4.148)', () => {
  const page = 'https://www.shop.com/gb/';
  assert.strictEqual(isUnreadable('https://cdn.shop.com/a.jpg', null, page), true);
  assert.strictEqual(isUnreadable('https://cdn.shop.com/a.jpg', 'anonymous', page), false);
  assert.strictEqual(isUnreadable('https://www.shop.com/a.jpg', null, page), false);
  assert.strictEqual(isUnreadable('/a.jpg', null, page), false);
  assert.strictEqual(isUnreadable('data:image/png;base64,AA', null, page), false);
  assert.strictEqual(isUnreadable('blob:https://www.shop.com/1', null, page), false);
  assert.strictEqual(isUnreadable('', null, page), false);
});
