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
  assert.strictEqual(idx.classAttr, false);
});

test('colorClassIndex: unreadable sheet -> null; [class] selector flagged', () => {
  const cross = {};
  Object.defineProperty(cross, 'cssRules', { get() { throw new Error('SecurityError'); } });
  assert.strictEqual(A.colorClassIndex([{ cssRules: [] }, cross]), null);
  assert.strictEqual(A.colorClassIndex([{ cssRules: [rule('[class*="btn-"]', 'color')] }]).classAttr, true);
});

test('changedClasses: symmetric difference of tokens', () => {
  assert.deepStrictEqual(A.changedClasses('a b  c', 'c b d'), ['a', 'd']);
  assert.deepStrictEqual(A.changedClasses(null, 'x'), ['x']);
  assert.deepStrictEqual(A.changedClasses('a b', 'b a'), []);
});

test('classChangeInert: only changes that no color rule names are dropped', () => {
  const idx = { color: new Set(['is-dark']), classAttr: false };
  const get = () => idx;
  assert.strictEqual(A.classChangeInert(rec('header', 'header sticky'), get), true);
  assert.strictEqual(A.classChangeInert(rec('header', 'header is-dark'), get), false);
  assert.strictEqual(A.classChangeInert(rec('a b', 'b a'), () => null), true); // same tokens, no index needed
  assert.strictEqual(A.classChangeInert(rec('header', 'header sticky'), () => null), false); // no index: re-read
  assert.strictEqual(A.classChangeInert(rec('header', 'header sticky'), () => ({ color: new Set(), classAttr: true })), false);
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
  assert.deepStrictEqual([...idx.keys].sort(), ['c:ext', 'c:icon']);
  assert.strictEqual(idx.any, false);
  assert.strictEqual(A.pseudoBoxIndex([{ cssRules: [r('*::before', '""')] }]).any, true);
  const el = (cls, tag = 'span') => ({ localName: tag, id: '', classList: cls });
  assert.strictEqual(A.mayHavePseudoBox(idx, el(['icon', 'big'])), true);
  assert.strictEqual(A.mayHavePseudoBox(idx, el(['plain'])), false);
  assert.strictEqual(A.mayHavePseudoBox(null, el([])), true);
});

test('nextBatchSize: about one frame of work, within bounds', () => {
  assert.strictEqual(A.nextBatchSize(1000, 1500), 50); // slow CPU: 1.5 ms per element -> minimum
  assert.strictEqual(A.nextBatchSize(200, 20), 250);
  assert.strictEqual(A.nextBatchSize(500, 0), 1000); // too fast to measure -> maximum
  assert.strictEqual(A.nextBatchSize(0, 10), 200);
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
});
