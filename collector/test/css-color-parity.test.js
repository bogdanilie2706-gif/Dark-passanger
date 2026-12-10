import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseColor } from '../pairs-lib.js';

const T = createRequire(import.meta.url)('../../extension/lib/theme.js');

// pairs-lib.js parseColor must behave exactly like extension/lib/theme.js parseColor (rows-parity relies on it).
const SAMPLES = [
  'rgb(1, 2, 3)', 'rgba(10, 20, 30, 0.5)', 'rgb(10 20 30 / 50%)', 'transparent', 'TRANSPARENT', '', null, 'red', '#fff',
  'oklch(0.628 0.2577 29.23)', 'oklch(0.21 0.034 264.665)', 'oklch(0.145 0 none)', 'oklch(1 0 0 / 0.5)', 'oklch(50% 0.1 120 / 20%)',
  'oklch(0.5 0.5 150)', 'oklch(0.5 0.1 0.25turn)', 'oklab(1 0 0)', 'oklab(0.5 0.1 -0.05 / 0.8)', 'oklab(0.7 -0.2 0.2)',
  'lab(54.29 80.8 69.89)', 'lab(50% 40 -60 / 0.3)', 'lab(-5 0 0)', 'lch(54.29 106.84 40.85)', 'lch(20 130 300)', 'lch(100 0 none)',
  'color(srgb 1 0 0)', 'color(srgb 0.931373 0.921569 0.915686)', 'color(srgb 1.2 -0.1 0.5 / 0.25)', 'color(srgb-linear 0.2 0.3 0.4)',
  'color(display-p3 1 0 0)', 'color(display-p3 0.2 0.4 0.9 / 0.5)', 'color(rec2020 1 0 0)',
  'oklch(0.5 0.1)', 'oklch(a b c)', 'lab(1 2 3 4)', 'color(srgb 1 0)', 'oklch(0.5 0.1 20 / )',
];

test('pairs-lib parseColor == extension theme.js parseColor', () => {
  for (const s of SAMPLES) assert.deepEqual(parseColor(s), T.parseColor(s), String(s));
});

test('known values', () => {
  assert.deepEqual(parseColor('oklab(1 0 0)'), [255, 255, 255, 1]);
  assert.deepEqual(parseColor('color(srgb 1 0 0 / 0.25)'), [255, 0, 0, 0.25]);
  assert.equal(parseColor('oklch(0.5 0.1)'), null);
});
