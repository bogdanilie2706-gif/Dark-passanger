import test from 'node:test';
import assert from 'node:assert';
import { trainingRows, diffRows } from '../rows-parity.js';

const el = { tag: 'a', isLink: true, hasText: true, bg: 'rgba(0, 0, 0, 0)', color: 'rgb(3, 102, 214)', border: null,
  effBg: 'rgb(255, 255, 255)', parentBg: 'rgb(255, 255, 255)', w: 100, h: 20, depth: 3, fs: 16, fw: 400 };

test('trainingRows: link row only, transparent bg skipped', () => {
  const rows = trainingRows([el]);
  assert.deepStrictEqual(rows.map((r) => r.prop), ['link']);
  assert.deepStrictEqual(rows[0].light, [3, 102, 214, 1]);
});

test('diffRows is a multiset diff', () => {
  const r = trainingRows([el])[0];
  assert.deepStrictEqual(diffRows([r, r], [r, r]), { onlyA: [], onlyB: [] });
  const d = diffRows([r, r], [r]);
  assert.strictEqual(d.onlyA.length, 1);
  assert.strictEqual(d.onlyB.length, 0);
});
