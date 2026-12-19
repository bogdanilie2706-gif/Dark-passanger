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

test('sheetColorSelectors: unreadable or @import -> null', () => {
  const cross = {};
  Object.defineProperty(cross, 'cssRules', { get() { throw new Error('SecurityError'); } });
  assert.strictEqual(A.sheetColorSelectors(cross), null);
  assert.strictEqual(A.sheetColorSelectors({ cssRules: [{ href: 'x.css', styleSheet: {} }] }), null);
});

test('sheetColorSelectors: custom properties that hold numbers or sizes are not colors (4.104)', () => {
  const decl = (o) => Object.assign(Object.keys(o), { getPropertyValue: (k) => o[k] });
  const r = (sel, o) => ({ selectorText: sel, style: decl(o) });
  const sheet = { cssRules: [
    r('.a', { '--skapa-characterset-multiplier': '1' }),
    r('.b', { '--skapa-font-size': 'calc(1rem * 1.2)', '--skapa-font-weight': 'var(--w)' }),
    r('.c', { '--fg': '255 0 0' }),
    r('.d', { '--brand': 'var(--blue)' }),
    r('.e', { '--x': '#fff' }),
    r('.f', { '--pad': '8px 16px' }),
  ] };
  assert.deepStrictEqual(A.sheetColorSelectors(sheet), ['.c', '.d', '.e']);
});

test('sameSheetLoaded: a second <link> to a file already applied', () => {
  const mk = (href, extra = {}) => ({ href, media: '', sheet: {}, disabled: false, getAttribute: (n) => (n === 'rel' ? 'stylesheet' : null), ...extra });
  const a = mk('https://x/a.css'), b = mk('https://x/a.css'), c = mk('https://x/c.css'), p = mk('https://x/c.css', { getAttribute: () => 'preload' });
  const doc = (links) => ({ querySelectorAll: () => links });
  assert.strictEqual(A.sameSheetLoaded(doc([a, b]), b), true);
  assert.strictEqual(A.sameSheetLoaded(doc([a, c]), c), false);
  assert.strictEqual(A.sameSheetLoaded(doc([p, c]), c), false);
  assert.strictEqual(A.sameSheetLoaded(doc([mk('https://x/a.css', { media: 'print' }), b]), b), false);
});

test('sheetColorSelectors: container-unit sizes on :root are not colors (4.111, stripe.com)', () => {
  const style = { length: 1, 0: '--pricing-card-aside-compact', getPropertyValue: () => '32.1429cqw' };
  assert.deepStrictEqual(A.sheetColorSelectors({ cssRules: [{ selectorText: ':root', style }] }), []);
});

test('nested CSS: full selectors, and the bare declarations of a nested @media belong to the outer rule (4.111, sanity.io)', () => {
  const bare = (...props) => ({ style: style(...props) }); // CSSNestedDeclarations: no selectorText
  const sheet = { cssRules: [
    { ...rule('.n', 'margin-top'), cssRules: [rule('&:hover', 'color'), rule('.in', 'color'), { cssRules: [bare('color')] }] },
    { ...rule('.m', 'width'), cssRules: [{ cssRules: [bare('height')] }] },
    { style: style('color') }, // @font-face and the like: not inside a style rule
  ] };
  assert.deepStrictEqual(A.sheetColorSelectors(sheet), [':is(.n):hover', ':is(.n) .in', '.n']);
  assert.ok(A.colorClassIndex([{ cssRules: [{ ...rule('.only', 'width'), cssRules: [{ cssRules: [bare('color')] }] }] }]).color.has('only'));
  assert.ok(A.colorRuleIndex([{ cssRules: [{ ...rule('.only', 'width'), cssRules: [{ cssRules: [bare('color')] }] }] }]).keys.size > 0);
});
