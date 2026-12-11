'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../lib/storage.js');

const DAY = 86400000;
const NOW = 1_700_000_000_000;

function fakeArea(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(key) { return key in data ? { [key]: structuredClone(data[key]) } : {}; },
    async set(obj) { for (const k of Object.keys(obj)) data[k] = structuredClone(obj[k]); },
  };
}

test('cleanupSites removes old, keeps recent', () => {
  const sites = {
    old: { lastVisited: NOW - 31 * DAY },
    recent: { lastVisited: NOW - 5 * DAY },
  };
  assert.deepStrictEqual(Object.keys(S.cleanupSites(sites, NOW)), ['recent']);
});

test('cleanupSites keeps entry exactly at boundary', () => {
  const sites = {
    edge: { lastVisited: NOW - 30 * DAY },
    justOver: { lastVisited: NOW - 30 * DAY - 1 },
  };
  assert.deepStrictEqual(Object.keys(S.cleanupSites(sites, NOW)), ['edge']);
});

test('cleanupSites removes missing/invalid lastVisited', () => {
  const sites = { a: {}, b: { lastVisited: 'x' }, c: null, d: { lastVisited: NOW } };
  assert.deepStrictEqual(Object.keys(S.cleanupSites(sites, NOW)), ['d']);
});

test('cleanupSites does not mutate input and honors maxAgeDays', () => {
  const sites = { a: { lastVisited: NOW - 2 * DAY }, b: { lastVisited: NOW } };
  const copy = structuredClone(sites);
  const out = S.cleanupSites(sites, NOW, 1);
  assert.deepStrictEqual(sites, copy);
  assert.notStrictEqual(out, sites);
  assert.deepStrictEqual(Object.keys(out), ['b']);
});

test('invalidateForModel resets mapping on version change', () => {
  const e = { enabled: false, mapping: { a: 1 }, modelVersion: 'v1', lastVisited: 1, manualTweaks: { x: 2 } };
  const r = S.invalidateForModel(e, 'v2');
  assert.strictEqual(r.mapping, null);
  assert.strictEqual(r.modelVersion, 'v2');
  assert.deepStrictEqual(r.manualTweaks, { x: 2 });
  assert.strictEqual(r.enabled, false);
  assert.strictEqual(e.modelVersion, 'v1');
  assert.deepStrictEqual(e.mapping, { a: 1 });
});

test('invalidateForModel keeps mapping when version same', () => {
  const e = { enabled: true, mapping: { a: 1 }, modelVersion: 'v1', lastVisited: 1, manualTweaks: {} };
  assert.deepStrictEqual(S.invalidateForModel(e, 'v1'), e);
});

test('touchSite creates default entry then updates lastVisited', async () => {
  const area = fakeArea();
  const e1 = await S.touchSite(area, 'a.com', NOW);
  assert.deepStrictEqual(e1, S.defaultEntry(NOW));
  await S.setSite(area, 'a.com', { ...e1, enabled: false });
  const e2 = await S.touchSite(area, 'a.com', NOW + 10);
  assert.strictEqual(e2.lastVisited, NOW + 10);
  assert.strictEqual(e2.enabled, false);
  assert.strictEqual((await S.getSite(area, 'a.com', 0)).lastVisited, NOW + 10);
});

test('getSite returns default when missing', async () => {
  const e = await S.getSite(fakeArea(), 'x.com', NOW);
  assert.deepStrictEqual(e, S.defaultEntry(NOW));
});

test('runCleanup prunes stored sites', async () => {
  const area = fakeArea({ sites: {
    old: { lastVisited: NOW - 40 * DAY },
    fresh: { lastVisited: NOW - DAY },
  } });
  await S.runCleanup(area, NOW);
  assert.deepStrictEqual(Object.keys(area.data.sites), ['fresh']);
});

test('force (4.21): skipsTheme only for native sites without force', () => {
  const base = { enabled: true, manualTweaks: {} };
  assert.equal(S.skipsTheme({ ...base, native: true }), true);
  assert.equal(S.skipsTheme({ ...base, native: false }), false);
  assert.equal(S.skipsTheme({ ...base }), false);
  const forced = { ...base, native: true, manualTweaks: { force: true, bgL: 0.05 } };
  assert.equal(S.isForced(forced), true);
  assert.equal(S.skipsTheme(forced), false);
  assert.equal(S.isForced({ native: true }), false);
  assert.equal(S.skipsTheme(null), false);
});

test('force (4.21): survives a model version change and is reversible', () => {
  const e = { native: true, mapping: { x: 1 }, modelVersion: 'a', manualTweaks: { force: true } };
  const next = S.invalidateForModel(e, 'b');
  assert.equal(S.isForced(next), true);
  const { force, ...rest } = next.manualTweaks;
  assert.equal(S.skipsTheme({ ...next, manualTweaks: rest }), true);
});

test('combineTweaks: global + site bg shift, clamped, other tweaks kept (4.18)', () => {
  const S = require('../lib/storage.js');
  assert.deepStrictEqual(S.combineTweaks({}, {}), {});
  assert.deepStrictEqual(S.combineTweaks({ bgL: 0.05 }, {}), { bgL: 0.05 });
  assert.deepStrictEqual(S.combineTweaks({}, { globalBgL: -0.04 }), { bgL: -0.04 });
  assert.deepStrictEqual(S.combineTweaks({ bgL: 0.03, force: true }, { globalBgL: -0.05 }), { bgL: -0.02, force: true });
  assert.deepStrictEqual(S.combineTweaks({ bgL: 0.1 }, { globalBgL: 0.1 }), { bgL: S.BG_L_LIMIT });
  assert.deepStrictEqual(S.combineTweaks({ bgL: -0.1 }, { globalBgL: -0.1 }), { bgL: -S.BG_L_LIMIT });
  assert.deepStrictEqual(S.combineTweaks({ bgL: 0.05 }, { globalBgL: -0.05 }), {});
  const site = { bgL: 0.02 };
  S.combineTweaks(site, { globalBgL: 0.05 });
  assert.deepStrictEqual(site, { bgL: 0.02 });
});

test('updateSite serializes read-modify-write so concurrent updates keep both fields', async () => {
  let data = {};
  const area = {
    get: async () => JSON.parse(JSON.stringify(data)),
    set: async (o) => { await new Promise((r) => setTimeout(r, 5)); data = { ...data, ...JSON.parse(JSON.stringify(o)) }; },
  };
  await Promise.all([
    S.updateSite(area, 'a.test', 1, (e) => ({ ...e, native: false })),
    S.updateSite(area, 'a.test', 1, (e) => ({ ...e, pageBg: 'rgb(1, 2, 3)' })),
  ]);
  const e = await S.getSite(area, 'a.test', 1);
  assert.strictEqual(e.native, false);
  assert.strictEqual(e.pageBg, 'rgb(1, 2, 3)');
});

test('sanitizeEntry: a tampered mapping is dropped (learned again) and a bad page color forgotten (6.9)', () => {
  const good = { mapping: { 'bg|255,255,255,1': [27, 27, 27], 'text|0,0,0,1': [230.4, 230, 230] }, pageBg: 'rgb(27, 27, 27)', manualTweaks: { bgShift: 1 } };
  assert.deepStrictEqual(S.sanitizeEntry(good), good);
  const badVal = S.sanitizeEntry({ ...good, mapping: { 'bg|255,255,255,1': ['red;}body{display:none', 0, 0] } });
  assert.equal(badVal.mapping, null);
  assert.deepStrictEqual(badVal.manualTweaks, { bgShift: 1 }); // tweaks survive
  assert.equal(S.sanitizeEntry({ ...good, mapping: { '</style>': [1, 2, 3] } }).mapping, null);
  assert.equal(S.sanitizeEntry({ ...good, mapping: [[1, 2, 3]] }).mapping, null);
  assert.equal(S.sanitizeEntry({ ...good, mapping: { 'bg|1,2,3,1': [1, 2, Infinity] } }).mapping, null);
  const badBg = S.sanitizeEntry({ ...good, pageBg: 'red;}html{display:none' });
  assert.equal('pageBg' in badBg, false);
  assert.deepStrictEqual(badBg.mapping, good.mapping);
});

test('getSite and touchSite return sanitized entries; touchSite stores the cleaned one', async () => {
  let store = { sites: { 'a.test': { mapping: { x: 1 }, pageBg: '</style>', enabled: true } } };
  const area = { get: async () => store, set: async (o) => { store = { ...store, ...o }; } };
  const e = await S.getSite(area, 'a.test', 1);
  assert.equal(e.mapping, null);
  await S.touchSite(area, 'a.test', 2);
  assert.equal(store.sites['a.test'].mapping, null);
  assert.equal('pageBg' in store.sites['a.test'], false);
});
