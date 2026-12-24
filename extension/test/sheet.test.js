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
  const mk = (href, extra = {}) => ({ localName: 'link', href, media: '', disabled: false, ...extra });
  const a = mk('https://x/a.css'), b = mk('https://x/a.css'), c = mk('https://x/c.css'), p = mk('https://x/c.css', { preload: true });
  // A preload link has no sheet, so it is not in the list.
  const doc = (links) => ({ styleSheets: links.filter((l) => !l.preload).map((l) => ({ href: l.href, ownerNode: l, disabled: !!l.off })) });
  assert.strictEqual(A.sameSheetLoaded(doc([a, b]), b), true);
  assert.strictEqual(A.sameSheetLoaded(doc([a, c]), c), false);
  assert.strictEqual(A.sameSheetLoaded(doc([p, c]), c), false);
  assert.strictEqual(A.sameSheetLoaded(doc([mk('https://x/a.css', { media: 'print' }), b]), b), false);
  assert.strictEqual(A.sameSheetLoaded(doc([mk('https://x/a.css', { off: true }), b]), b), false);
  // Both switched on at once: a link nobody looked at does not vouch for the other (imobiliare.ro).
  assert.strictEqual(A.sameSheetLoaded(doc([a, b]), b, new WeakSet()), false);
  assert.strictEqual(A.sameSheetLoaded(doc([a, b]), b, new WeakSet([a])), true);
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

test('a size variable set for the first time: only rules that use it for more than movement matter (4.111, lonelyplanet.com)', () => {
  const { firstSizeVars, varUse, varUseSelectors } = A;
  assert.deepStrictEqual(firstSizeVars(null, '--nav-overlay-top: 74px;'), ['--nav-overlay-top']);
  assert.deepStrictEqual(firstSizeVars('--a: 1px', '--a: 2px; --b: 0.5'), ['--b']);
  assert.strictEqual(firstSizeVars('--a: 1px', '--a: 2px'), null); // nothing new
  assert.strictEqual(firstSizeVars('--a: 1px', '--b: 2px'), null); // one went away
  assert.strictEqual(firstSizeVars('', '--a: 1px; color: red'), null);
  assert.strictEqual(firstSizeVars('', '--c: red'), null);
  assert.strictEqual(varUse('top: calc(var(--a) + 1px); color: red', '--a'), '');
  assert.strictEqual(varUse('color: rgb(0 0 0 / var(--a))', '--a'), 'use');
  assert.strictEqual(varUse('height: var(--ab)', '--a'), '');
  assert.strictEqual(varUse('--b: var(--a); top: 0', '--a'), 'alias');
  const css = (selectorText, cssText, cssRules) => ({ selectorText, style: { cssText, length: 0 }, cssRules });
  assert.deepStrictEqual(varUseSelectors([{ cssRules: [css('.m', 'top: var(--a);'), css('.h::before', 'height: var(--a);'), css('.o', 'margin: 0;', [css('& .i', 'width: var(--a);')])] }], '--a'), ['.h', ':is(.o) .i']);
  assert.strictEqual(varUseSelectors([{ cssRules: [css('.x', '--b: var(--a);')] }], '--a'), null);
  assert.strictEqual(varUseSelectors([{ cssRules: [{ conditionText: 'style(--a: 1px)', cssRules: [] }] }], '--a'), null);
});

test('subtreesReach: many small boxes count together (stripe.com cards, 4.104)', () => {
  const box = (n) => ({ getElementsByTagName: () => ({ length: n }) });
  assert.strictEqual(A.subtreesReach([box(100), box(120)], 300), false);
  assert.strictEqual(A.subtreesReach([box(100), box(120), box(80)], 300), true);
  assert.strictEqual(A.subtreesReach([], 300), false);
});

test('leaveBlanket: an element leaves the anti-flash blanket only after its parent did (4.104)', () => {
  const el = (parentElement) => ({ isConnected: true, parentElement, parentNode: parentElement, attrs: new Set(), closest: () => null,
    getRootNode: () => ({}), hasAttribute(n) { return this.attrs.has(n); }, setAttribute(n) { this.attrs.add(n); } });
  const html = el(null), body = el(html), box = el(body), text = el(box), other = el(el(body));
  const out = (e) => e.attrs.has('data-dp-read');
  assert.strictEqual(A.leaveBlanket([text], html), false); // its ancestors are still covered
  assert.strictEqual(out(text), false);
  assert.strictEqual(A.leaveBlanket([html, body, box], html), true); // <html> has no text color in the blanket
  assert.ok(out(html) && out(body) && out(box));
  assert.strictEqual(A.leaveBlanket([text], html), true);
  assert.ok(out(text));
  assert.strictEqual(A.leaveBlanket([other], html), false);
});

test('parseWait: small pieces of a page still being parsed are grouped, under the blanket only (4.104)', () => {
  const base = { loading: true, covered: true, carry: 0, roots: 5, since: 100 };
  assert.strictEqual(A.parseWait(base), 400);
  for (const now of [{ loading: false }, { covered: false }, { carry: 10 }, { roots: 250 }, { since: 500 }]) assert.strictEqual(A.parseWait({ ...base, ...now }), 0);
});

test('leaveBlanket: hidden ancestors that wait to be read leave with their child, visible ones do not (4.104)', () => {
  const el = (parentElement, visible) => ({ isConnected: true, parentElement, parentNode: parentElement, attrs: new Set(), closest: () => null, checkVisibility: () => visible,
    getRootNode: () => ({}), hasAttribute(n) { return this.attrs.has(n); }, setAttribute(n) { this.attrs.add(n); } });
  const html = el(null, true), body = el(html, true), shown = el(body, true), menu = el(body, false), item = el(menu, false), svg = el(item, false);
  A.leaveBlanket([html, body], html);
  assert.strictEqual(A.leaveBlanket([svg], html), true);
  for (const e of [menu, item, svg]) assert.ok(e.attrs.has('data-dp-read'));
  assert.strictEqual(A.leaveBlanket([el(shown, true)], html), false);
  assert.strictEqual(shown.attrs.has('data-dp-read'), false);
});

test('isJpegUrl: only formats without transparency (4.136)', () => {
  for (const u of ['https://a.com/x.jpg', 'https://a.com/x.JPEG?w=1', '//a.com/is/image/x?fmt=jpeg&w=2']) assert.strictEqual(A.isJpegUrl(u), true, u);
  for (const u of ['https://a.com/x.png', 'https://a.com/x.jpg.webp', 'https://a.com/p?from=x.jpg', '', undefined]) assert.strictEqual(A.isJpegUrl(u), false, String(u));
});

test('addedStyles: <style> elements a script adds or rewrites, also inside an added box; not those of a shadow root (4.177)', () => {
  const doc = {}, shadow = {};
  const el = (localName, root = doc, styles = []) => ({ localName, ownerDocument: doc, getRootNode: () => root, getElementsByTagName: () => styles });
  const add = (target, ...addedNodes) => ({ type: 'childList', target, addedNodes });
  const head = el('head'), a = el('style'), b = el('style'), c = el('style'), inShadow = el('style', shadow), gone = el('style', el('div'));
  const records = [add(head, a, el('script')), add(b, { nodeType: 3 }), add(head, el('div', doc, [c])), add(head, inShadow), add(head, gone), add(head, a), add(head),
    { type: 'attributes', target: el('style') }];
  assert.deepStrictEqual(A.addedStyles(records), [a, b, c]);
});

test('a late rule for :root or * matters only when it can recolor what other rules paint (4.104, sanity.io)', () => {
  const decl = (o) => Object.assign(Object.keys(o), { getPropertyValue: (k) => o[k] || '' });
  const r = (selectorText, o) => ({ selectorText, style: decl(o) });
  const page = A.varPart([{ cssRules: [
    r('*, ::before', { '--tw-ring-color': 'initial' }),
    r(':root', { '--brand': 'red', '--twice': 'red' }), r(':root', { '--twice': 'blue' }),
    r('.a', { color: 'var(--brand)', background: 'var(--tw-ring-color, #fff) none', fill: 'var( --twice )' }),
  ] }]);
  const matters = (sel, o, path = '') => A.rootRuleMatters({ sel, style: decl(o), path }, page);
  assert.strictEqual(matters(':root', { '--osano-button-color': '#f36458' }), false); // nobody else uses it
  assert.strictEqual(matters('*, *', { '--tw-ring-color': 'initial' }), false); // the reset each Tailwind file repeats
  assert.strictEqual(matters(':root', { '--brand': 'red' }), false);
  assert.strictEqual(matters(':root', { '--brand': 'blue' }), true);
  assert.strictEqual(matters(':root', { '--brand': 'red' }, '/(prefers-color-scheme: dark)'), true);
  assert.strictEqual(matters(':root', { '--twice': 'blue' }), true); // two values: the order decides
  assert.strictEqual(matters('html', { 'font-size': '10px' }), false);
  assert.strictEqual(matters('body', { color: 'red' }), true);
  assert.strictEqual(matters(':root, .dark', { '--brand': 'red' }), true);
});

test('sheetColorSelectors: lists of pseudo-elements stay valid selectors (Tailwind reset)', () => {
  const sheet = { cssRules: [rule('*, ::before, ::after, ::backdrop', '--tw-ring-color'), rule('.a > ::before, .b', 'color'), rule('::before, ::after', 'border')] };
  assert.deepStrictEqual(A.sheetColorSelectors(sheet), ['*, *, *, *', '.a > *, .b', '*, *']);
});
