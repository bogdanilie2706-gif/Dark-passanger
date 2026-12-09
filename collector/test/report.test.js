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
