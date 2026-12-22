'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

test('plainStyle: names and values, strings and data: addresses do not split', () => {
  const s = A.plainStyle(' background: url("data:image/png;base64,AA=="); color: red !important; --x: a;b: ; content: ";"; ');
  assert.deepStrictEqual([...s], ['background', 'color', '--x', 'b', 'content']);
  assert.strictEqual(s.getPropertyValue('color'), 'red');
  assert.strictEqual(s.getPropertyValue('content'), '";"');
  assert.strictEqual(s.getPropertyValue('margin'), '');
});

test('plainRule: a flat rule is read from its text, nested and other rules keep their parts', () => {
  const flat = A.plainRule({ selectorText: '.a:hover', cssText: '.a:hover { color: red; margin: 0px; }', get style() { throw new Error('not needed'); }, get cssRules() { throw new Error('not needed'); } });
  assert.deepStrictEqual([...flat.style], ['color', 'margin']);
  const style = { length: 1, 0: 'color' };
  const inner = { selectorText: '&:hover', cssText: '&:hover { color: blue; }' };
  const nested = A.plainRule({ selectorText: '.b', cssText: '.b {\n  color: red;\n  &:hover { color: blue; }\n}', style, cssRules: [inner] });
  assert.strictEqual(nested.style, style);
  assert.strictEqual(nested.cssRules[0].selectorText, '&:hover');
  const media = A.plainRule({ type: 4, media: { mediaText: 'print' }, cssRules: [inner] });
  assert.strictEqual(media.media.mediaText, 'print');
  assert.strictEqual(media.cssRules.length, 1);
});

test('the three indexes give the same answer from plain copies', () => {
  const rule = (sel, css) => {
    const names = css.split(';').map((d) => d.split(':')[0].trim()).filter(Boolean);
    const style = Object.assign([...names], { getPropertyValue: (n) => (css.split(';').find((d) => d.trim().startsWith(n + ':')) || ':').split(':')[1].trim() });
    return { selectorText: sel, cssText: `${sel} { ${css}; }`, style, cssRules: [] };
  };
  const sheet = { cssRules: [rule('.a, #b', 'color: red'), rule('.c::before', 'content: "x"; color: blue'), rule('.d', 'margin: 0'), rule('p[class^="t-"]', 'background-color: red')] };
  const plain = { cssRules: sheet.cssRules.map(A.plainRule) };
  for (const f of ['pseudoBoxIndex', 'colorRuleIndex', 'colorClassIndex']) assert.deepStrictEqual(A[f]([plain]), A[f]([sheet]), f);
});
