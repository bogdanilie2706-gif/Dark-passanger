import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSites } from '../report.js';
import { baselineItems, pendingApprovals } from '../approved.mjs';
import { freeDate, shotsProblem, summaryText } from '../make-report.mjs';

test('approved items never come back in the review part (0.8)', () => {
  const items = baselineItems();
  const approved = new Set(items.map((i) => i.id));
  assert.ok(approved.has('pdf-fda-infographic-p1') && approved.has('pdf-slides-p2'));
  const entries = [...approved, 'new.example'].map((id) => ({ id, meta: { url: '', group: id.startsWith('pdf-') ? 'pdf' : 'noDark' }, files: [] }));
  const g = groupSites(entries, approved);
  assert.deepEqual([...g.noDark, ...g.ownDark, ...g.pdf].map((s) => s.id), ['new.example']);
});

test('decisions of every report date count, the newest one per item wins', () => {
  const d = (item, decision, savedAt) => ({ data: { item, decision, savedAt } });
  const p = pendingApprovals([
    d('old', 'approve', '2026-12-13T10:00:00Z'), // approved two reports ago, never applied
    d('have', 'approve', '2026-12-13T10:00:00Z'),
    d('flip', 'bug', '2026-12-15T10:00:00Z'), d('flip', 'approve-new', '2026-12-16T10:00:00Z'),
    d('worse', 'approve', '2026-12-13T10:00:00Z'), d('worse', 'bug', '2026-12-16T10:00:00Z'),
    d('undone', 'approve', '2026-12-13T10:00:00Z'), d('undone', null, '2026-12-14T10:00:00Z'),
  ], [{ id: 'have', approved: '2026-12-13' }, { id: 'flip', approved: '2026-12-13' }, { id: 'worse', approved: '2026-12-13' }]);
  assert.deepEqual(p, { add: ['old'], reapprove: ['flip'], bugs: ['worse'] });
});

test('report names, retry rule and the short summary', () => {
  assert.equal(freeDate('2026-12-18', ['2026-12-16']), '2026-12-18');
  assert.equal(freeDate('2026-12-18', ['2026-12-18', '2026-12-18b']), '2026-12-18c');
  assert.equal(shotsProblem({ failed: {} }), '');
  assert.match(shotsProblem({ skipped: 'bot check: x', failed: { 'dp.png': 'y' } }), /^skip:/);
  assert.match(shotsProblem({ failed: { 'dp.png': 'timeout' } }), /dp\.png: timeout/);
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const text = summaryText({
    date: 'd', minutes: 1, files: 2, folder: 'f', zip: 'z',
    sites: { ok: 0, failed: many(30, (i) => ({ id: `s${i}`, reason: 'x'.repeat(500) })) }, pdfs: { ok: 0, failed: [] },
    baseline: { items: 40, regressions: many(30, (i) => ({ id: `b${i}`, reasons: ['r'] })) },
    speed: { measured: 14, failed: [], flags: many(14, (i) => ({ id: `p${i}`, what: ['w'] })) },
  }).split('\n');
  assert.ok(text.length <= 20, `${text.length} lines`);
  assert.ok(text.every((l) => l.length <= 200));
});
