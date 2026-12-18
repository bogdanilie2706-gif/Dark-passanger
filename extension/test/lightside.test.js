'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib/lightside.js');

test('lightMedia: dark queries never match, light ones always do, the rest is untouched (4.114)', () => {
  assert.equal(L.lightMedia('(prefers-color-scheme: dark)'), '(max-width: 0px)');
  assert.equal(L.lightMedia('screen and (prefers-color-scheme:light) and (min-width: 40em)'), 'screen and (min-width: 0px) and (min-width: 40em)');
  assert.equal(L.lightMedia('not (prefers-color-scheme: dark)'), 'not (max-width: 0px)');
  assert.equal(L.lightMedia('(min-width: 600px)'), null);
});

test('lightScheme, lightWord, lightClasses: the light twin of a dark name (4.114)', () => {
  assert.equal(L.lightScheme('light dark'), 'light');
  assert.equal(L.lightScheme('light'), null);
  assert.equal(L.lightWord('dark'), 'light');
  assert.equal(L.lightWord('theme-dark'), 'theme-light');
  assert.equal(L.lightWord('dark-mode'), 'light-mode');
  assert.equal(L.lightWord('darkroom-gallery'), null); // not a theme name
  assert.equal(L.lightClasses('no-js dark dark:bg antialiased'), 'no-js light dark:bg antialiased');
  assert.equal(L.lightClasses('page home'), null);
});

test('lightenRules: nested media rules and color-scheme declarations (4.114)', () => {
  const style = (v) => ({ v, getPropertyValue: () => v, getPropertyPriority: () => '', setProperty(k, x) { this.v = x; } });
  const inner = { media: { mediaText: '(prefers-color-scheme: dark)' }, cssRules: [] };
  const root = { style: style('light dark') };
  const plain = { style: style('') };
  assert.equal(L.lightenRules([{ cssRules: [inner] }, root, plain], 0), 2);
  assert.equal(inner.media.mediaText, '(max-width: 0px)');
  assert.equal(root.style.v, 'light');
});
