const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

const style = (...props) => Object.assign([...props], { length: props.length });
const rule = (selectorText, ...props) => ({ selectorText, style: style(...props) });

test('sheetColorSelectors: color rules only, pseudo-elements stripped, @media walked', () => {
  const sheet = { cssRules: [
    rule('.a', 'color'),
    rule('.b', 'margin-top'),
    rule('.c::after', 'background-image'),
    { cssRules: [rule('.d', 'border-top-color')] }, // @media
    rule('.e', '--accent'),
  ] };
  assert.deepStrictEqual(A.sheetColorSelectors(sheet), ['.a', '.c', '.d', '.e']);
});

test('sheetColorSelectors: unreadable, @import or nested rules -> null', () => {
  const cross = {};
  Object.defineProperty(cross, 'cssRules', { get() { throw new Error('SecurityError'); } });
  assert.strictEqual(A.sheetColorSelectors(cross), null);
  assert.strictEqual(A.sheetColorSelectors({ cssRules: [{ href: 'x.css', styleSheet: {} }] }), null);
  assert.strictEqual(A.sheetColorSelectors({ cssRules: [{ ...rule('.n', 'color'), cssRules: [rule('&:hover', 'color')] }] }), null);
});
