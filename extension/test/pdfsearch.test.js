'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../pdf/search.js');

test('countIn ignores case and spacing', () => {
  assert.strictEqual(S.countIn('Dark  Passenger dark\npassenger', 'dark passenger'), 2);
  assert.strictEqual(S.countIn('abc', '  '), 0);
});

test('findPage searches forward/backward with wrap-around', () => {
  const texts = ['alpha', 'beta', 'alpha beta', 'gamma'];
  assert.strictEqual(S.findPage(texts, 'alpha', 1), 3);
  assert.strictEqual(S.findPage(texts, 'alpha', 3), 1); // wraps
  assert.strictEqual(S.findPage(texts, 'alpha', 1, 1, true), 1);
  assert.strictEqual(S.findPage(texts, 'beta', 2, -1), 3); // backward wraps to the end
  assert.strictEqual(S.findPage(texts, 'delta', 1), 0);
});

test('pageText joins items with line ends', () => {
  assert.strictEqual(S.pageText({ items: [{ str: 'a', hasEOL: true }, { str: 'b' }] }), 'a\nb');
});
