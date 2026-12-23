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

test('speedSummary: red only when clearly worse than in the last report (0.20)', async () => {
  const { speedSummary } = await import('../report.js');
  const u = 'https://x.test/';
  const off = { url: u, mode: 'off', visit: 'cached', load: 2000, cpuLoad: 5, scrollFps: 30, lateColorChanges: 0 };
  const on = { url: u, mode: 'on', visit: 'cached', load: 4100, lastWrite: 6000, cpuLoad: 9, scrollFps: 12, ourMsScroll: 900, ourLong: 3, ourLongScroll: 1, lateColorChanges: 4 };
  const red = (rows, prev) => speedSummary(rows, u, prev).visits[0].items.filter((i) => i.bad).map((i) => i.k.split(' ')[0]);
  assert.deepStrictEqual(red([off, on]), []); // much slower than without us, but nothing to compare with
  assert.strictEqual(speedSummary([off, on], u).compared, false);
  assert.deepStrictEqual(red([off, on], [off, on]), []);
  assert.deepStrictEqual(red([off, { ...on, load: 4600, cpuLoad: 10, scrollFps: 10 }], [off, on]), []); // noise
  assert.deepStrictEqual(red([off, { ...on, load: 7000, lastWrite: 9000, cpuLoad: 14, scrollFps: 5, ourMsScroll: 2000, ourLongScroll: 9, lateColorChanges: 40 }], [off, on]).length, 7);
  assert.deepStrictEqual(red([{ ...off, load: 5000 }, { ...on, load: 7100, lastWrite: 7100 }], [off, on]), []); // the site itself got slower
  const item = speedSummary([off, on], u, [off, { ...on, load: 3000 }]).visits[0].items[0];
  assert.deepStrictEqual([item.off, item.was, item.on], [2, 3, 4.1]);
  assert.strictEqual(speedSummary([off, on], 'https://other.test/'), null);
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
