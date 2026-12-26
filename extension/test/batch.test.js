const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

test('splitBatch de-duplicates and keeps first-seen order', () => {
  const a = {}, b = {}, c = {};
  const { batch, rest } = A.splitBatch([a, b, a, c, b]);
  assert.deepStrictEqual(batch, [a, b, c]);
  assert.deepStrictEqual(rest, []);
});

test('splitBatch caps the batch and queues the rest', () => {
  const items = Array.from({ length: 5000 }, (_, i) => ({ i }));
  const { batch, rest } = A.splitBatch(items);
  assert.strictEqual(batch.length, A.MAX_BATCH);
  assert.strictEqual(rest.length, 5000 - A.MAX_BATCH);
  assert.strictEqual(rest[0], items[A.MAX_BATCH]);
  const again = A.splitBatch(rest, 2000);
  assert.strictEqual(again.batch.length, 2000);
  assert.strictEqual(again.rest.length, 5000 - A.MAX_BATCH - 2000);
});

test('collectFromRecords takes added elements and attribute targets, not text nodes', () => {
  const el1 = { nodeType: 1 }, el2 = { nodeType: 1 }, txt = { nodeType: 3 }, el3 = { nodeType: 1 };
  const out = A.collectFromRecords([
    { type: 'childList', addedNodes: [el1, txt], target: {} },
    { type: 'attributes', target: el2 },
    { type: 'attributes', target: el1 },
    { type: 'childList', addedNodes: [], removedNodes: [el3] },
  ], new Set());
  assert.deepStrictEqual(Array.from(out), [el1, el2]);
});

test('stopObserver is safe without a running observer', () => {
  A.stopObserver();
  assert.strictEqual(A.isObserving(), false);
  assert.strictEqual(A.flushObserver(), null);
});

test('originalTextColor: a child showing the parent recolor reads the parent original (4.6)', () => {
  const parent = {};
  const st = { textColor: new WeakMap([[parent, 'rgb(15, 108, 191)']]) };
  const win = { getComputedStyle: () => ({ color: 'rgb(57, 140, 225)' }) }; // our mapped value
  assert.strictEqual(A.originalTextColor(st, win, parent, 'rgb(57, 140, 225)'), 'rgb(15, 108, 191)');
  // own different color: kept
  assert.strictEqual(A.originalTextColor(st, win, parent, 'rgb(1, 2, 3)'), 'rgb(1, 2, 3)');
  // same as the recorded original (full pass, nothing written yet): kept
  assert.strictEqual(A.originalTextColor(st, win, parent, 'rgb(15, 108, 191)'), 'rgb(15, 108, 191)');
  // unknown parent / no parent: kept
  assert.strictEqual(A.originalTextColor(st, win, {}, 'rgb(57, 140, 225)'), 'rgb(57, 140, 225)');
  assert.strictEqual(A.originalTextColor(st, win, null, 'rgb(57, 140, 225)'), 'rgb(57, 140, 225)');
});

test('prioritize: mutation subtrees go first, then a whole-page re-read before the old carry (4.17, 4.86)', () => {
  const A2 = require('../lib/apply.js');
  const html = { id: 'html' };
  const body = { id: 'body' };
  const p = { id: 'p' };
  const expand = (rs) => rs.flatMap((r) => [r.id, r.id + '/child']);
  const out = A2.prioritize(['old1', 'old2'], [body, p], html, body, expand);
  assert.deepStrictEqual(out.first, ['p', 'p/child']);
  assert.deepStrictEqual(out.carry, ['body', 'body/child', 'old1', 'old2']);
  // The old carry is part of the page: after splitBatch's de-duplication body comes before it.
  const again = A2.prioritize(['body/child'], [body], html, body, expand);
  assert.deepStrictEqual(A2.splitBatch(again.carry).batch, ['body', 'body/child']);
  // While a page re-read is queued, small roots bring their ancestors (stale recolor otherwise).
  const up = (r) => [html, body, { id: r.id + '-parent' }];
  const withUp = A2.prioritize([], [body, p], html, body, expand, up);
  assert.deepStrictEqual(withUp.first.map((x) => x.id || x), ['html', 'body', 'p-parent', 'p', 'p/child']);
  const carryUp = A2.prioritize(['old'], [p], html, body, expand, up);
  assert.strictEqual(carryUp.first.length, 5);
  const idle = A2.prioritize([], [p], html, body, expand, up);
  assert.deepStrictEqual(idle.first, ['p', 'p/child']);
  const none = A2.prioritize(['x'], [], html, body, expand);
  assert.deepStrictEqual(none, { first: [], carry: ['x'] });
});

test('isMotionOnly: moving or fading is ignored, colors and sizes are not (4.80)', () => {
  assert.ok(A.isMotionOnly('transform: translateX(-1px);', 'transform: translateX(-2px);'));
  assert.ok(A.isMotionOnly('', 'opacity: 0.5; transform: none'));
  assert.ok(A.isMotionOnly('width: 396px;', 'width: 396px; margin-right: 16px;')); // slider libraries write it on every slide (specialized.com, 4.180)
  assert.ok(A.isMotionOnly('color: red; left: 1px', 'left: 2px; color: red;'));
  assert.ok(!A.isMotionOnly('transform: none; color: red', 'transform: none; color: blue'));
  assert.ok(!A.isMotionOnly('background-color: white !important; left: 1px', 'left: 2px')); // our override wiped
  assert.ok(!A.isMotionOnly('border-left: 1px solid red', 'border-left: 1px solid blue'));
  assert.ok(!A.isMotionOnly('--left: 1px', '--left: 2px'));
  assert.ok(!A.isMotionOnly('display: none', 'display: block'));
});

test('collectFromRecords skips motion-only style records, keeps the others (4.80)', () => {
  const el = (style) => ({ nodeType: 1, getAttribute: () => style });
  const moving = el('transform: none'), colored = el('color: blue');
  const out = A.collectFromRecords([
    { type: 'attributes', attributeName: 'style', oldValue: 'transform: scale(2)', target: moving },
    { type: 'attributes', attributeName: 'style', oldValue: 'color: red', target: colored },
  ], new Set());
  assert.deepStrictEqual(Array.from(out), [colored]);
});

test('churnDelay: a few changes at once, then one at the end of the window (4.80)', () => {
  const seen = new WeakMap(), el = {};
  assert.deepStrictEqual([0, 10, 20].map((t) => A.churnDelay(seen, el, t)), [0, 0, 0]);
  assert.strictEqual(A.churnDelay(seen, el, 400), 600);
  assert.strictEqual(A.churnDelay(seen, el, 1000), 0);
});

test('show/hide: an element is re-read the first time it is shown, then left alone (4.80)', () => {
  assert.ok(A.isShowHide('display: none', 'display: block; transform: none'));
  assert.ok(!A.isShowHide('display: none; color: red', 'display: block; color: blue'));
  let boxes = [];
  const g = { nodeType: 1, getAttribute: () => 'display: block', getClientRects: () => boxes };
  const rec = [{ type: 'attributes', attributeName: 'style', oldValue: 'display: none', target: g }];
  const shown = new WeakSet();
  assert.strictEqual(A.collectFromRecords(rec, new Set(), shown).size, 0); // not visible yet
  boxes = [{}];
  assert.strictEqual(A.collectFromRecords(rec, new Set(), shown).size, 1);
  assert.strictEqual(A.collectFromRecords(rec, new Set(), shown).size, 0);
});

test('isRootStyleInert: a size stored in a variable on <html> is no reason to read the page again (4.111)', () => {
  assert.ok(A.isRootStyleInert(null, '--bar-height: 0px;'));
  assert.ok(A.isRootStyleInert('--vh: 8px; top: 0', '--vh: 7.5px; --t: 200ms'));
  assert.ok(!A.isRootStyleInert(null, '--bg: #fff'));
  assert.ok(!A.isRootStyleInert('--hue: 200', '--hue: 20')); // hsl(var(--hue) ...)
  assert.ok(!A.isRootStyleInert('--l: 90%', '--l: 10%'));
  assert.ok(!A.isRootStyleInert('', 'color-scheme: dark'));
  // scroll locks and scrollbar measuring (allrecipes.com, popups)
  assert.ok(A.isRootStyleInert('color: red !important;', 'color: red !important; overflow: scroll;'));
  assert.ok(A.isRootStyleInert('', 'overflow-y: hidden; padding-right: 17px; position: fixed; width: 100%; top: -300px'));
  assert.ok(!A.isRootStyleInert('overflow: hidden', 'overflow: hidden; background: red'));
  assert.ok(!A.isRootStyleInert('', 'border-width: 3px'));
});

test('sheetApplies: a sheet loaded as media=print paints nothing yet (4.111, sanity.io, airbnb.com)', () => {
  const win = { matchMedia: (q) => ({ matches: q === 'all' || q === 'screen' }) };
  assert.equal(A.sheetApplies(win, { media: 'print' }), false);
  for (const media of ['', 'all', 'screen', undefined]) assert.equal(A.sheetApplies(win, { media }), true);
  assert.equal(A.sheetApplies({}, { media: 'print' }), true);
});

test('isInertSheet: web font services and the Google sign-in button only (4.111)', () => {
  for (const u of ['https://fonts.googleapis.com/css2?family=Inter', 'https://fonts.googleapis.com/icon?family=Material+Icons', 'https://use.typekit.net/abc.css', 'https://fonts.bunny.net/css?family=x', 'https://accounts.google.com/gsi/style']) assert.ok(A.isInertSheet(u), u);
  for (const u of ['https://accounts.google.com/gsi/styles.css', 'https://example.com/fonts.googleapis.com/css', 'https://use.fontawesome.com/all.css', '', null]) assert.ok(!A.isInertSheet(u), String(u));
});

test('isSizeVarUpdate: new values of stored sizes are no color change; a first value or a color is (4.111, stripe.com)', () => {
  const { isSizeVarUpdate } = require('../lib/apply.js');
  assert.ok(isSizeVarUpdate('--card-shift-x: -4.78px; --card-shift-y: -4px', '--card-shift-x: 0px; --card-shift-y: 2.5px'));
  assert.ok(!isSizeVarUpdate('', '--card-shift-x: 4px'));
  assert.ok(!isSizeVarUpdate('--w: 1px; color: red', '--w: 2px; color: blue'));
  assert.ok(!isSizeVarUpdate('--w: 1px; --c: red', '--w: 2px; --c: blue'));
  assert.ok(!isSizeVarUpdate('color: red', 'color: blue'));
});

test('isMotionOnly: aspect-ratio switched on and off changes no color (4.111, stripe.com)', () => {
  const { isMotionOnly } = require('../lib/apply.js');
  assert.ok(isMotionOnly('color: red; aspect-ratio: initial;', 'color: red;'));
  assert.ok(!isMotionOnly('color: red; aspect-ratio: initial;', 'color: blue;'));
});

test('isSizeVarUpdate and added nodes: a progress number and <link>/<script> need no new pass (4.104, ikea.com)', () => {
  const { isSizeVarUpdate, collectFromRecords } = require('../lib/apply.js');
  assert.ok(isSizeVarUpdate('--carousel-progress: 0.3;', '--carousel-progress: 0.45;'));
  assert.ok(isSizeVarUpdate('--p: 10%', '--p: 12.5%'));
  assert.ok(!isSizeVarUpdate('--rgb: 255 0 0', '--rgb: 0 0 0'));
  assert.ok(!isSizeVarUpdate('--rgb: 255, 0, 0', '--rgb: 0, 0, 0'));
  const n = (localName) => ({ nodeType: 1, localName });
  const div = n('div'), style = n('style');
  const out = collectFromRecords([{ type: 'childList', addedNodes: [n('link'), div, n('script'), style] }], new Set());
  assert.deepStrictEqual([...out], [div, style]);
});

test('parkHidden: closed boxes are left out of the queue, with everything queued inside them (4.111)', () => {
  const { parkHidden } = require('../lib/apply.js');
  let checks = 0;
  const el = (name, shown, inside = [], more = {}) => ({ name, localName: 'div', isConnected: true, display: shown ? 'block' : 'none',
    contains: (x) => inside.includes(x), checkVisibility: () => { checks++; return shown; }, ...more });
  const win = { getComputedStyle: (e) => ({ display: e.display }) };
  const a = el('a', false), b = el('b', false), part = el('part', false, [], { namespaceURI: 'http://www.w3.org/2000/svg' });
  const menu = el('menu', false, [a, b, part]);
  const body = el('body', true), main = el('main', true);
  const open = el('contents', false, [], { display: 'contents' }), option = el('option', false, [], { localName: 'option' });
  const { now, boxes } = parkHidden([body, menu, a, part, b, main, open, option], win);
  // A picture's parts can be shown through <use>, an option has no box in a closed list, display: contents is open.
  assert.deepStrictEqual(now.map((e) => e.name), ['body', 'part', 'main', 'contents', 'option']);
  assert.deepStrictEqual([...boxes].map(([box, els]) => [box.name, els.map((e) => e.name)]), [['menu', ['menu', 'a', 'b']]]);
  assert.strictEqual(checks, 4); // nothing inside the hidden menu is checked
});

test('parkBoxes: a box queued again while closed keeps what was waiting in it (4.111)', () => {
  const { parkBoxes } = require('../lib/apply.js');
  const watched = [];
  const a = { parked: new WeakMap(), opened: { observe: (el) => watched.push(el), unobserve() {} }, seen: null };
  const kid = { localName: 'p' }, deep = { localName: 'a' }, late = { localName: 'b' };
  const box = { localName: 'div', children: [kid] };
  parkBoxes(a, new Map([[box, [box, kid, deep]]]));
  parkBoxes(a, new Map([[box, [box, late]]]));
  parkBoxes(a, new Map([[kid, [kid]]])); // a child of it alone: the same entry
  assert.deepStrictEqual([...a.parked.get(box).els], [box, kid, deep, late]);
  assert.strictEqual(a.parked.get(kid), a.parked.get(box));
  assert.deepStrictEqual(watched, [box, kid]);
  parkBoxes(a, new Map([[{ localName: 'script' }, []]]));
  assert.strictEqual(watched.length, 2, 'a script is never shown');
});

test('runSlice: stops when the time is up, always does one, Infinity does all (4.111, ikea.com pictures)', () => {
  const { runSlice } = require('../lib/apply.js');
  const go = (limit, cost) => { let t = 0; const did = []; const rest = runSlice([1, 2, 3, 4], (x) => { did.push(x); t += cost; }, limit, () => t); return [did, rest]; };
  assert.deepStrictEqual(go(24, 10), [[1, 2, 3], [4]]);
  assert.deepStrictEqual(go(24, 100), [[1], [2, 3, 4]]);
  assert.deepStrictEqual(go(Infinity, 100), [[1, 2, 3, 4], []]);
  assert.deepStrictEqual(runSlice([], () => assert.fail(), 24, () => 0), []);
});

const styleOf = (decls) => ({
  length: Object.keys(decls).length,
  ...Object.keys(decls),
  getPropertyValue: (p) => (decls[p] || '').replace(' !important', ''),
  getPropertyPriority: (p) => (/!important/.test(decls[p] || '') ? 'important' : ''),
});

test('samePageStyle: our colors written back by the page, or wiped, are no change of its own (4.180, miele.com)', () => {
  const ours = new Map([['color', 'rgb(246, 245, 245)']]);
  const was = styleOf({ opacity: '0', color: 'rgb(246, 245, 245) !important' });
  assert.ok(A.samePageStyle(was, styleOf({ opacity: '0.4', transform: 'none', color: 'rgb(246, 245, 245)' }), ours));
  assert.ok(A.samePageStyle(was, styleOf({ opacity: '0.4', 'margin-right': '24px' }), ours));
  assert.ok(!A.samePageStyle(was, styleOf({ opacity: '0.4', color: 'red' }), ours));
  assert.ok(!A.samePageStyle(was, styleOf({ color: 'rgb(246, 245, 245)', width: '10px' }), ours));
  // The page's own inline color, which ours replaced, is back.
  assert.ok(A.samePageStyle(was, styleOf({ color: 'navy' }), ours, new Map([['color', ['navy', '']]])));
  assert.ok(!A.samePageStyle(was, styleOf({ color: 'teal' }), ours, new Map([['color', ['navy', '']]])));
});

test('samplePage: first and last of each kind, in page order; null when nearly all differ (4.180, trekbikes.com)', () => {
  const el = (localName, cls, parentElement) => ({ localName, parentElement, getAttribute: () => cls });
  const ul = el('ul', 'list', null);
  const items = Array.from({ length: 10 }, () => el('li', 'item', ul));
  const odd = el('li', 'item last', ul);
  assert.deepStrictEqual(A.samplePage(A.kindsOf([ul, ...items, odd])), [ul, items[0], items[9], odd]);
  assert.strictEqual(A.samplePage(A.kindsOf([ul, odd])), null);
});

test('gray logos: which filters take the color, which logos are dark without it, and our copy of the rule (4.181)', () => {
  const A = require('../lib/apply.js');
  assert.ok(A.graysOut('grayscale(1)') && A.graysOut('grayscale(100%) opacity(0.5)') && A.graysOut('grayscale()'));
  assert.ok(!A.graysOut('grayscale(0)') && !A.graysOut('grayscale(20%)') && !A.graysOut('none') && !A.graysOut(''));
  const px = (fn) => { const d = new Uint8ClampedArray(20 * 20 * 4); for (let i = 0; i < 400; i++) d.set(fn(i % 20, Math.floor(i / 20)), i * 4); return d; };
  const mark = (c, back) => px((x, y) => (x > 5 && x < 14 && y > 5 && y < 14 ? c : back));
  assert.ok(A.isDarkWhenGray(mark([226, 0, 116, 255], [0, 0, 0, 0]), 20, 20)); // magenta on nothing
  assert.ok(A.isDarkWhenGray(mark([226, 0, 116, 255], [255, 255, 255, 255]), 20, 20)); // on a white box
  assert.ok(!A.isDarkWhenGray(mark([250, 210, 60, 255], [0, 0, 0, 0]), 20, 20)); // yellow
  assert.ok(!A.isDarkWhenGray(px((x, y) => [x * 9, y * 9, 60, 255]), 20, 20)); // a photo
  assert.strictEqual(A.grayCss([{ sel: '.logos img', value: 'grayscale(1)', media: ['(min-width: 1px)'], important: '' }]),
    '@media (min-width: 1px){.logos img:where([data-dp-gray]){filter:grayscale(1) invert(1)}}');
});

test('calmTint: a pale pink pill on white stays a quiet dark red, other boxes are left as mapped (4.182)', () => {
  const A = require('../lib/apply.js');
  const C = require('../lib/color.js');
  const rgb = (r, g, b) => ({ r, g, b, a: 1 });
  const white = () => rgb(255, 255, 255);
  const card = rgb(25, 29, 30);
  const out = A.calmTint(rgb(253, 238, 238), white, rgb(76, 64, 60), card);
  assert.ok(out && C.contrast(out, card) < 1.35 && out.r > out.g, JSON.stringify(out));
  assert.strictEqual(A.calmTint(rgb(245, 245, 245), white, rgb(76, 76, 76), card), null); // neutral
  assert.strictEqual(A.calmTint(rgb(253, 238, 238), white, rgb(40, 34, 34), card), null); // close already
  assert.strictEqual(A.calmTint(rgb(255, 200, 200), white, rgb(90, 50, 50), card), null); // clearly pink
  assert.ok(A.sameColor(rgb(255, 255, 255), rgb(254, 253, 255)) && !A.sameColor(rgb(255, 255, 255), rgb(245, 245, 245)));
});

test('ensureContrast: white on a vivid red that almost reaches 4.5:1 stays white (4.182)', () => {
  const T = require('../lib/theme.js');
  assert.deepStrictEqual(T.ensureContrast([249, 251, 250], { r: 239, g: 33, b: 0 }), [255, 255, 255]);
  assert.ok(Math.max(...T.ensureContrast([255, 255, 255], { r: 5, g: 149, b: 98 })) < 60); // 3.6:1: dark text
  assert.ok(Math.max(...T.ensureContrast([20, 20, 20], { r: 239, g: 33, b: 0 })) < 60); // dark text stays dark
});

test('filterPaint: the color a filter chain paints an icon in (nordsee.com)', () => {
  const navy = 'brightness(0) saturate(1) invert(0.15) sepia(0.26) saturate(26.78) hue-rotate(178deg) brightness(0.96) contrast(1.09)';
  const c = A.filterPaint(navy);
  assert.ok(c.r < 20 && c.g > 25 && c.g < 60 && c.b > 50 && c.b < 100, JSON.stringify(c)); // #00274f
  assert.strictEqual(A.paintsDark(navy), true);
  assert.deepStrictEqual(A.filterPaint('brightness(0) invert(1)'), { r: 255, g: 255, b: 255, a: 1 });
  assert.strictEqual(A.paintsDark('brightness(0) invert(1)'), false);
  assert.strictEqual(A.paintsDark('brightness(0)'), true);
  for (const f of ['none', '', 'brightness(0.5)', 'invert(1)', 'brightness(0) drop-shadow(0 0 1px red)', 'url(#a)']) assert.strictEqual(A.filterPaint(f), null, f);
  assert.strictEqual(A.grayCss([{ sel: '.i', value: 'brightness(0)', media: [], important: '' }]), '.i:where([data-dp-gray]){filter:brightness(0) invert(1) hue-rotate(180deg)}');
});

test('collectFromRecords: a first inline style that only moves the element is no change (specialized.com, 4.180)', () => {
  const el = (style) => ({ nodeType: 1, localName: 'div', getAttribute: () => style, getClientRects: () => [1] });
  const got = (style) => A.collectFromRecords([{ type: 'attributes', attributeName: 'style', oldValue: null, target: el(style) }], new Set()).size;
  assert.strictEqual(got('transform: translate3d(0px, 0px, 0px);'), 0);
  assert.strictEqual(got('margin-right: 24px;'), 0);
  assert.strictEqual(got('color: red;'), 1);
  assert.strictEqual(got('width: 396px;'), 1);
});

test('isCopiedColor: our colors on a copied element go, the page\'s own and our pictures stay (muuto.com)', () => {
  const A = require('../lib/apply.js');
  assert.strictEqual(A.isCopiedColor('background-color', 'rgb(0, 73, 18)', 'important', ''), true);
  assert.strictEqual(A.isCopiedColor('border-top-color', 'rgb(1, 2, 3)', 'important', 'red'), true);
  assert.strictEqual(A.isCopiedColor('--dp-b1', 'rgb(1, 2, 3)', 'important', ''), true);
  assert.strictEqual(A.isCopiedColor('background-image', 'linear-gradient(red, blue)', 'important', ''), true);
  assert.strictEqual(A.isCopiedColor('background-image', 'url("data:image/png;base64,AA")', 'important', ''), false);
  assert.strictEqual(A.isCopiedColor('background-color', 'red', 'important', 'red'), false);
  assert.strictEqual(A.isCopiedColor('color', 'red', '', ''), false);
  assert.strictEqual(A.isCopiedColor('width', '10px', 'important', ''), false);
});
