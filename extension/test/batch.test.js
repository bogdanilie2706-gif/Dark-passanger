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
