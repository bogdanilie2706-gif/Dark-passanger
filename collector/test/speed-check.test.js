import test from 'node:test';
import assert from 'node:assert';
import { median, slower } from '../speed-check.mjs';

test('speed check: medians are compared, both limits must be passed', () => {
  assert.strictEqual(median([3, 1, 2]), 2);
  assert.strictEqual(median([4, 1, 2, 3]), 2.5);
  assert.strictEqual(slower([1000, 1000, 1000], [1400, 1300, 5000]), true);
  assert.strictEqual(slower([1000, 1000, 1000], [900, 1000, 5000]), false); // one slow run is noise
  assert.strictEqual(slower([100, 100, 100], [250, 250, 250]), false); // 2.5 times, but only 150 ms
  assert.strictEqual(slower([4000, 4000, 4000], [4500, 4500, 4500]), false); // 500 ms, but only 12%
});
