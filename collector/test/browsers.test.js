import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findFirefox, FIREFOX_SCHEME_PREF, openPage } from '../browsers.js';

test('findFirefox prefers FIREFOX_PATH', () => {
  assert.equal(findFirefox({ FIREFOX_PATH: 'X:/ff.exe' }, () => false), 'X:/ff.exe');
});

test('findFirefox returns first existing candidate', () => {
  const p = findFirefox({}, (c) => c.includes('(x86)'));
  assert.match(p, /\(x86\)/);
});

test('findFirefox throws when nothing found', () => {
  assert.throws(() => findFirefox({}, () => false), /Firefox not found/);
});

test('scheme pref: 0 = dark, 1 = light', () => {
  assert.deepEqual(FIREFOX_SCHEME_PREF, { dark: 0, light: 1 });
});

test('openPage rejects unknown browser and scheme', async () => {
  await assert.rejects(openPage('safari', 'dark'), /Unknown browser/);
  await assert.rejects(openPage('firefox', 'sepia'), /Unknown scheme/);
});
