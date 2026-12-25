const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

const style = (...props) => Object.assign([...props], { length: props.length });
const rule = (selectorText, ...props) => ({ selectorText, style: style(...props) });
const el = (cls) => ({ nodeType: 1, getAttribute: () => cls });
const rec = (oldValue, now) => ({ type: 'attributes', attributeName: 'class', oldValue, target: el(now) });

test('colorClassIndex: classes of color rules only, escapes, @media and nesting walked', () => {
  const idx = A.colorClassIndex([{ cssRules: [
    rule('.header.is-dark a', 'color'),
    rule('.sticky', 'position', 'top'),
    rule('.rounded', 'border-top-left-radius'),
    rule('.hover\\:bg-red-500:hover', 'background-color'),
    { cssRules: [rule('.m', 'border-top-color')] },
    { ...rule('.card', 'padding'), cssRules: [rule('& .title', 'fill')] },
    rule('.theme', '--accent'),
  ] }]);
  assert.deepStrictEqual([...idx.color.keys()].sort(), ['card', 'header', 'hover:bg-red-500', 'is-dark', 'm', 'theme', 'title']);
  assert.deepStrictEqual(idx.classAttr, []);
});

test('colorClassIndex: unreadable sheet -> null; [class] selector flagged', () => {
  const cross = {};
  Object.defineProperty(cross, 'cssRules', { get() { throw new Error('SecurityError'); } });
  assert.strictEqual(A.colorClassIndex([{ cssRules: [] }, cross]), null);
  assert.deepStrictEqual(A.colorClassIndex([{ cssRules: [rule('[class*="btn-"] a, [class^=icon i]', 'color')] }]).classAttr,
    [{ op: '*=', v: 'btn-', i: false }, { op: '^=', v: 'icon', i: true }]);
});

test('changedClasses: symmetric difference of tokens', () => {
  assert.deepStrictEqual(A.changedClasses('a b  c', 'c b d'), ['a', 'd']);
  assert.deepStrictEqual(A.changedClasses(null, 'x'), ['x']);
  assert.deepStrictEqual(A.changedClasses('a b', 'b a'), []);
});

test('classChangeInert: only changes that no color rule names are dropped', () => {
  const idx = { color: new Set(['is-dark']), classAttr: [] };
  const get = () => idx;
  assert.strictEqual(A.classChangeInert(rec('header', 'header sticky'), get), true);
  assert.strictEqual(A.classChangeInert(rec('header', 'header is-dark'), get), false);
  assert.strictEqual(A.classChangeInert(rec('a b', 'b a'), () => null), true); // same tokens, no index needed
  assert.strictEqual(A.classChangeInert(rec('header', 'header sticky'), () => null), false); // no index: re-read
  const attr = { color: new Set(), classAttr: [{ op: '*=', v: 'btn-', i: false }] };
  assert.strictEqual(A.classChangeInert(rec('header', 'header btn-big'), () => attr), false); // [class*="btn-"] now matches
  assert.strictEqual(A.classChangeInert(rec('btn-a', 'btn-a sticky'), () => attr), true); // matched before and after
  assert.strictEqual(A.classChangeInert(rec('header', 'header sticky'), () => attr), true);
});

test('classAttrTest: the selector spec operators', () => {
  const T = (op, v, s, i = false) => A.classAttrTest({ op, v, i }, s);
  assert.strictEqual(T('=', 'cta', 'cta'), true);
  assert.strictEqual(T('=', 'cta', 'cta x'), false);
  assert.strictEqual(T('~=', 'x', 'cta x'), true);
  assert.strictEqual(T('|=', 'icon', 'icon-big a'), true);
  assert.strictEqual(T('^=', 'background', 'x background'), false);
  assert.strictEqual(T('*=', ' background', 'x background'), true);
  assert.strictEqual(T('$=', 'Dark', 'a is-dark', true), true);
  assert.strictEqual(T('*=', '', 'a'), false);
  assert.strictEqual(T('', '', 'a'), true);
});

test('isStylesheetLink: only stylesheet links re-read the page when they load', () => {
  const link = (rel) => ({ getAttribute: () => rel });
  assert.strictEqual(A.isStylesheetLink(link('stylesheet')), true);
  assert.strictEqual(A.isStylesheetLink(link('alternate StyleSheet')), true);
  for (const rel of ['preload', 'prefetch', 'modulepreload', 'icon', 'preconnect', null]) assert.strictEqual(A.isStylesheetLink(link(rel)), false);
});

test('subjectKey: a key the subject must carry', () => {
  assert.strictEqual(A.subjectKey('.nav > li.item.active'), 'c:item');
  assert.strictEqual(A.subjectKey('ul a:not(.x)'), 't:a');
  assert.strictEqual(A.subjectKey('#top'), 'i:top');
  assert.strictEqual(A.subjectKey('.a [data-x="1 2"]'), '');
  assert.strictEqual(A.subjectKey(':is(.a, .b)'), '');
  assert.strictEqual(A.subjectKey('.icon-\\31 0'), 'c:icon-10');
});

test('pseudoBoxIndex: only rules that set content; universal ones disable the index', () => {
  const r = (sel, content, ...props) => ({ selectorText: sel, style: Object.assign(['content', ...props], { getPropertyValue: (p) => (p === 'content' ? content : '') }) });
  const idx = A.pseudoBoxIndex([{ cssRules: [r('.icon::before, a.ext::after', '"x"'), r('*, ::before, ::after', '', 'box-sizing'), r('.n::before', 'none')] }]);
  assert.deepStrictEqual([...idx.keys.keys()].sort(), ['c:ext', 'c:icon', 't:q']);
  assert.deepStrictEqual(idx.keys.get('c:ext'), ['a.ext']);
  assert.strictEqual(idx.any, false);
  const el = (cls, tag = 'span', matches) => ({ localName: tag, id: '', classList: cls, matches });
  assert.strictEqual(A.mayHavePseudoBox(idx, el(['icon', 'big'])), true);
  assert.strictEqual(A.mayHavePseudoBox(idx, el(['plain'])), false);
  assert.strictEqual(A.mayHavePseudoBox(null, el([])), true);
  // 4.104: subjects are tested with matches(): span.ext is not a.ext
  assert.strictEqual(A.mayHavePseudoBox(idx, el(['ext'], 'span', (s) => s.split(', ').includes('span.ext'))), false);
  assert.strictEqual(A.mayHavePseudoBox(idx, el(['ext'], 'a', (s) => s.split(', ').includes('a.ext'))), true);
  // universal or attribute-only subjects: tested on every element, not 'read everything'
  const u = A.pseudoBoxIndex([{ cssRules: [r('*::before', '""'), r('[data-tip]:hover::after, .x > ::before', '"t"')] }]);
  assert.strictEqual(u.any, false);
  assert.deepStrictEqual(u.anySels, ['*', '[data-tip]:hover', '.x > *']);
  assert.strictEqual(A.mayHavePseudoBox(u, el([], 'p', () => false)), false);
  assert.strictEqual(A.mayHavePseudoBox(u, el([], 'p', (s) => s.split(', ').includes('.x > *'))), true);
});

test('rootClassTargets: only elements the rules for the changed class reach', () => {
  const idx = A.colorClassIndex([{ cssRules: [
    rule('.below-title .sticky-header, .below-title > .bar:hover', 'box-shadow'),
    rule('body.night', '--bg'),
    rule('div.below-title.wide p', 'color'),
  ] }]);
  const asked = [];
  const doc = { documentElement: 'html', body: 'body', querySelectorAll: (sel) => { asked.push(sel); return sel === 'body' ? ['body'] : ['h1', 'h2']; } };
  const esc = (c) => c;
  assert.deepStrictEqual(A.rootClassTargets(doc, idx, ['below-title'], esc), ['h1', 'h2']);
  assert.deepStrictEqual(asked, ['.sticky-header,*>.bar', 'div.wide p']);
  assert.strictEqual(A.rootClassTargets(doc, idx, ['night'], esc), null); // body itself: whole page
  assert.deepStrictEqual(A.rootClassTargets(doc, idx, ['unrelated'], esc), []);
  assert.strictEqual(A.rootClassTargets(doc, null, ['below-title'], esc), null);
  // Other selectors of the same list are not touched by the change (one naming body is no reason to re-read all).
  const idx2 = A.colorClassIndex([{ cssRules: [rule('body, .below-title .sticky-header', 'color')] }]);
  asked.length = 0;
  assert.deepStrictEqual(A.rootClassTargets(doc, idx2, ['below-title'], esc), ['h1', 'h2']);
  assert.deepStrictEqual(asked, ['.sticky-header']);
  // workspace.google.com: the class inside :not() of a rule for the header; `html > .c b` must not become `html > b` (4.111).
  const idx3 = A.colorClassIndex([{ cssRules: [
    rule('.up:not(.at-top) .header', 'border-color'),
    rule('html > .at-top b', 'color'),
    rule(':is(.at-top, .low) i', 'color'),
    rule('.at-top a:not(:hover):focus-visible', 'color'),
  ] }]);
  asked.length = 0;
  assert.deepStrictEqual(A.rootClassTargets(doc, idx3, ['at-top'], esc), ['h1', 'h2']);
  assert.deepStrictEqual(asked, ['.up .header', 'html>* b', ':is(*, .low) i', 'a']);
});

test('recolorTest: only elements with a changed color, a changed background with its content (4.111)', () => {
  const reach = A.recolorTest(['text|83,58,253,1', 'link|10,20,30,0.5', 'bg|235,235,235,0.406', 'border|1,2,3,1']);
  assert.strictEqual(reach('rgb(83, 58, 253)', 'rgba(0, 0, 0, 0)'), 'own');
  assert.strictEqual(reach('rgba(10, 20, 30, 0.5)', ''), 'own');
  assert.strictEqual(reach('rgb(0, 0, 0)', 'rgba(235, 235, 235, 0.406)'), 'tree');
  assert.strictEqual(reach('rgb(0, 0, 0)', 'rgb(83, 58, 253)', new Map([['color', 'red']])), '');
  assert.strictEqual(reach('rgb(0, 0, 0)', '', new Map([['border-top-color', 'red']])), 'own');
  assert.strictEqual(reach(undefined, undefined), ''); // never read (a closed menu)
  const stale = A.recolorTest(['text|1,1,1,1'], ['text|1,1,1,1', 'link|2,2,2,1', 'bg|3,3,3,1']);
  assert.strictEqual(stale('rgb(2, 2, 2)', ''), '');
  assert.strictEqual(stale('rgb(3, 3, 3)', ''), 'own'); // the page has no such text any more
});

test('perSheetIndex: built per sheet, cached while its rule count holds, same result as one build (4.104)', () => {
  const decl = (o) => Object.assign(Object.keys(o), { getPropertyValue: (k) => o[k] });
  const r = (sel, o) => ({ selectorText: sel, style: decl(o) });
  const s1 = { cssRules: [r('.a .b', { color: 'red' }), r('[class*="btn-"]', { background: '#fff' })] };
  const s2 = { cssRules: [r('.a', { 'border-color': 'blue' }), r('.c', { margin: '0' })] };
  const cache = new WeakMap();
  let builds = 0;
  const build = (sheets) => { builds++; return A.colorClassIndex(sheets); };
  const merged = A.perSheetIndex(cache, [s1, s2], build, A.mergeClassIndex);
  const whole = A.colorClassIndex([s1, s2]);
  assert.deepStrictEqual([...merged.color.keys()].sort(), [...whole.color.keys()].sort());
  assert.deepStrictEqual(merged.color.get('a'), whole.color.get('a'));
  assert.deepStrictEqual(merged.classAttr, whole.classAttr);
  assert.strictEqual(builds, 2);
  A.perSheetIndex(cache, [s1, s2], build, A.mergeClassIndex);
  assert.strictEqual(builds, 2);
  s2.cssRules.push(r('.d', { fill: 'red' }));
  assert.ok(A.perSheetIndex(cache, [s1, s2], build, A.mergeClassIndex).color.has('d'));
  assert.strictEqual(builds, 3);
  const bad = {};
  Object.defineProperty(bad, 'cssRules', { get() { throw new Error('SecurityError'); } });
  assert.strictEqual(A.perSheetIndex(cache, [s1, bad], build, A.mergeClassIndex), null);
});

test('pseudoBoxIndex: nested rules resolve & to their parent (4.104)', () => {
  const r = (sel, content, nested) => ({ selectorText: sel, style: Object.assign(content ? ['content'] : ['color'], { getPropertyValue: (p) => (p === 'content' ? content : '') }), cssRules: nested || [] });
  const idx = A.pseudoBoxIndex([{ cssRules: [r('.card', '', [r('&::before', '""'), r('.tag::after', '"x"')])] }]);
  assert.strictEqual(idx.any, false);
  assert.deepStrictEqual(idx.keys.get('c:tag'), [':is(.card) .tag']);
  assert.deepStrictEqual(idx.anySels, [':is(.card)']);
});

test('colorRuleIndex / colorOnlyInherited: elements no color rule can reach only inherit (4.104)', () => {
  const r = (sel, ...props) => ({ selectorText: sel, style: Object.assign(props, { getPropertyValue: () => '' }) });
  const idx = A.colorRuleIndex([{ cssRules: [r('.nav a:hover, .x :focus', 'color'), r('p.lead', 'color', 'margin'), r('.box::before', 'color'), r('.m', 'margin')] }]);
  assert.deepStrictEqual(idx.keys.get('t:a'), ['.nav a']);
  assert.deepStrictEqual(idx.anySels, ['.x *']);
  assert.ok(!idx.keys.has('c:box') && !idx.keys.has('c:m'));
  const el = (tag, cls, matches, extra = {}) => ({ localName: tag, id: '', classList: cls, matches, namespaceURI: 'http://www.w3.org/1999/xhtml',
    hasAttribute: () => false, getRootNode: () => ({}), style: { getPropertyValue: () => '' }, ...extra });
  assert.strictEqual(A.colorOnlyInherited(idx, el('span', [], () => false)), true);
  assert.strictEqual(A.colorOnlyInherited(idx, el('p', ['lead'], (s) => s === 'p.lead' || s === '.x *')), false);
  assert.strictEqual(A.colorOnlyInherited(idx, el('a', [], () => false)), false); // browser link color
  assert.strictEqual(A.colorOnlyInherited(idx, el('span', [], () => false, { style: { getPropertyValue: (p) => (p === 'color' ? 'red' : '') } })), false);
  assert.strictEqual(A.colorOnlyInherited(null, el('span', [], () => false)), false);
});

test('withoutHas: the selector that matches whatever the descendants are (4.104, ikea.com)', () => {
  assert.strictEqual(A.withoutHas('.a .b'), '.a .b');
  assert.strictEqual(A.withoutHas('.dots:has(.btn:focus-visible)'), '.dots');
  assert.strictEqual(A.withoutHas('.box:has(+ .overlay:not(.x)) .wrap'), '.box .wrap');
  assert.strictEqual(A.withoutHas('select:has(option[value=""]:checked):has(a) b'), 'select b');
  assert.strictEqual(A.withoutHas('div > :has(img)'), 'div > *');
  assert.strictEqual(A.withoutHas(':is(:has(a), .c) p'), ':is(*, .c) p');
  assert.strictEqual(A.withoutHas('.a:not(:has(b))'), '', 'fewer conditions inside :not() match less');
  assert.strictEqual(A.withoutHas('.a:has(b'), '');
});

test('colorRuleIndex: a :has() rule reaches its own subject only, not every element (4.104)', () => {
  const idx = A.colorRuleIndex([{ cssRules: [rule('.label:has(input:disabled):hover', 'color'), rule('.card:has(img) .title', 'color')] }]);
  assert.deepStrictEqual(idx.anySels, []);
  assert.deepStrictEqual([...idx.keys], [['c:label', ['.label']], ['c:title', ['.card .title']]]);
  assert.deepStrictEqual([...A.colorRuleIndex([{ cssRules: [rule('p:not(:has(a))', 'color')] }]).keys], [['t:p', ['p']]]);
});

test('withoutLooseNot: conditions that may change are dropped, so the rest matches at least as much (4.104)', () => {
  assert.strictEqual(A.withoutLooseNot('.btn:not(:disabled):not(.x)'), '.btn:not(.x)');
  assert.strictEqual(A.withoutLooseNot('.a > input:not(:focus, :focus-visible) + label'), '.a > input + label');
  assert.strictEqual(A.withoutLooseNot('.a :not(:hover) b'), '.a * b');
  assert.strictEqual(A.withoutLooseNot('.a :not(:hover).b'), '.a .b');
  assert.strictEqual(A.withoutLooseNot('.a:not(:is(.b:has(i), .c))'), '.a');
});

test('colorRuleIndex: print blocks and :focus-visible (4.104)', () => {
  const print = { media: { mediaText: 'print' }, cssRules: [rule('*', 'color')] };
  const idx = A.colorRuleIndex([{ cssRules: [print, rule('.a:focus-visible', 'color')] }]);
  assert.deepStrictEqual(idx.anySels, []);
  assert.deepStrictEqual([...idx.keys], [['c:a', ['.a']]]);
  assert.ok(A.isPrintOnly('only print and (orientation: landscape)'));
  assert.ok(!A.isPrintOnly('screen, print'));
  assert.ok(!A.isPrintOnly(''));
});

test('classIndexFor: a sheet that came a moment ago makes other classes wait, a class on <html> does not (4.111, ikea.com)', () => {
  const sheet = (...rules) => ({ cssRules: rules, media: { mediaText: '' }, disabled: false });
  const doc = { styleSheets: [sheet(rule('.a', 'color'))], adoptedStyleSheets: [] };
  const a = { doc, classIdx: null };
  assert.ok(A.classIndexFor(a).color.has('a'));
  doc.styleSheets = [...doc.styleSheets, sheet(rule('.b', 'color'))];
  assert.strictEqual(A.classIndexFor(a), null);
  assert.ok(A.classIndexFor(a, true).color.has('b'));
  assert.ok(A.classIndexFor(a).color.has('b')); // and the others have it from then on
});

test('rootClassTargets with a root: a wrapper given breakpoint classes (nationalgeographic.com)', () => {
  const idx = A.colorClassIndex([{ cssRules: [
    rule('.bp-tablet .card', 'border-color'),
    rule('.wide .page', 'color'),
  ] }]);
  const inside = { contains: () => false };
  const outside = { contains: () => false };
  const root = { contains: (e) => e === root };
  root.parentNode = { contains: (e) => e === inside || e === root };
  const doc = { documentElement: {}, body: {}, querySelectorAll: (s) => (s.includes('card') ? [inside, outside] : [root]) };
  const esc = (c) => c;
  const got = A.rootClassTargets(doc, idx, ['bp-tablet'], esc, root);
  assert.ok(got.length === 1 && got[0] === inside);
  assert.strictEqual(A.rootClassTargets(doc, idx, ['wide'], esc, root), null); // the wrapper's own color
});
