import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSites, FRAMES } from '../report.js';

const all = (g) => FRAMES[g].map((f) => f.file);

test('groupSites splits groups and keeps incomplete sites with a failure reason', () => {
  const r = groupSites([
    { id: 'a.com', meta: { url: 'https://a.com/', group: 'noDark', label: 'A', applied: 'x' }, files: all('noDark') },
    { id: 'b.com', meta: { url: 'https://b.com/', group: 'ownDark', failed: { 'dp.png': 'timeout' } }, files: all('ownDark').filter((f) => f !== 'dp.png') },
    { id: 'c.com', meta: { url: 'https://c.com/', group: 'noDark' }, files: ['light.png'] },
    { id: 'junk', meta: null, files: [] },
  ]);
  assert.equal(r.noDark.length, 2);
  assert.equal(r.ownDark.length, 1);
  assert.ok(r.noDark[0].frames.every((f) => f.ok));
  const bad = r.ownDark[0].frames.find((f) => !f.ok);
  assert.equal(bad.file, 'dp.png');
  assert.equal(bad.reason, 'timeout');
  assert.equal(r.noDark[1].frames.filter((f) => !f.ok).length, 3);
  assert.equal(r.noDark[1].frames.find((f) => !f.ok).reason, 'screenshot missing');
});

test('ownDark puts their own dark theme first', () => {
  assert.equal(FRAMES.ownDark[0].id, 'real');
  assert.ok(FRAMES.ownDark[0].hl);
  assert.equal(FRAMES.noDark.length, 4);
});

test('speedSummary: off vs on per visit, red when on is clearly worse', async () => {
  const { speedSummary } = await import('../report.js');
  const u = 'https://x.test/';
  const rows = [
    { url: u, mode: 'off', visit: 'cached', load: 2000, cpuLoad: 5, scrollFps: 30, lateColorChanges: 0 },
    { url: u, mode: 'on', visit: 'cached', load: 2100, lastWrite: 6000, cpuLoad: 5.5, scrollFps: 12, ourMsScroll: 900, ourLong: 3, ourLongScroll: 0, lateColorChanges: 4 },
  ];
  const sp = speedSummary(rows, u);
  assert.strictEqual(sp.visits.length, 1);
  const bad = Object.fromEntries(sp.visits[0].items.map((i) => [i.k.split(' ')[0], i.bad]));
  assert.deepStrictEqual(bad, { Load: false, Last: true, CPU: false, Scroll: true, Extension: false, 'First-screen': true });
  assert.strictEqual(sp.visits[0].items[1].on, 6);
  // The site itself keeps changing styles (stripe's carousel): not our delay.
  const busy = speedSummary([{ ...rows[0], lastWrite: 21400 }, { ...rows[1], lastWrite: 21700 }], u);
  assert.strictEqual(busy.visits[0].items[1].bad, false);
  assert.strictEqual(speedSummary(rows, 'https://other.test/'), null);
  assert.strictEqual(speedSummary(null, u), null);
});

test('baselineSpeed: middle values per visit, a page without numbers is marked', async () => {
  const { baselineSpeed } = await import('../report.js');
  assert.equal(baselineSpeed(null), null);
  const r = baselineSpeed({ results: [
    { id: 'a.com', bad: false, ms: { ref: [[3, 1, 2], [10, 20]], now: [[5, 4, 6], [7]] } },
    { id: 'b.com', bad: true, ms: { ref: [[], []], now: [[], []] } },
  ] });
  assert.deepEqual(r[0], { id: 'a.com', bad: false, failed: false, visits: [{ visit: 'first', ref: 2, now: 5 }, { visit: 'later', ref: 15, now: 7 }] });
  assert.equal(r[1].failed, true);
});
