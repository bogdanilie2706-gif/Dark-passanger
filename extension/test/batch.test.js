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

test('prioritize: mutation subtrees go first, whole-page roots queue behind the carry (4.17)', () => {
  const A2 = require('../lib/apply.js');
  const html = { id: 'html' };
  const body = { id: 'body' };
  const p = { id: 'p' };
  const expand = (rs) => rs.flatMap((r) => [r.id, r.id + '/child']);
  const out = A2.prioritize(['old1', 'old2'], [body, p], html, body, expand);
  assert.deepStrictEqual(out.first, ['p', 'p/child']);
  assert.deepStrictEqual(out.carry, ['old1', 'old2', 'body', 'body/child']);
  const none = A2.prioritize(['x'], [], html, body, expand);
  assert.deepStrictEqual(none, { first: [], carry: ['x'] });
});
