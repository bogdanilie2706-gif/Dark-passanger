const test = require('node:test');
const assert = require('node:assert');
const { isFlagField } = require('../lib/apply.js');

const rect = (left, top, width, height) => ({ left, top, width, height });
const star = (x, y) => ({ rect: rect(x, y, 2, 2), L: 0.9, C: 0.18 });
const blue = { l: 0.35, c: 0.18, h: 262 };

test('the blue field of an EU flag keeps its color under its stars', () => {
  const field = rect(0, 0, 30, 20);
  assert.strictEqual(isFlagField(blue, field, [star(5, 5), star(15, 3), star(20, 9)]), true);
  assert.strictEqual(isFlagField(blue, field, [star(5, 5), star(15, 3)]), false, 'too few');
  assert.strictEqual(isFlagField(blue, field, [star(35, 5), star(45, 3), star(50, 9)]), false, 'beside it');
  assert.strictEqual(isFlagField({ l: 0.2, c: 0.01, h: 0 }, field, [star(5, 5), star(15, 3), star(20, 9)]), false, 'black ink');
});
