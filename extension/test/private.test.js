'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../lib/storage.js');

function memArea(init = {}) {
  const data = JSON.parse(JSON.stringify(init));
  return {
    data,
    async get(keys) {
      if (keys == null) return JSON.parse(JSON.stringify(data));
      const ks = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of ks) if (k in data) out[k] = JSON.parse(JSON.stringify(data[k]));
      return out;
    },
    async set(obj) { Object.assign(data, JSON.parse(JSON.stringify(obj))); },
  };
}
function memStore() {
  const st = { sites: {}, puts: 0 };
  return { st, get: async () => ({ ...st.sites }), put: async (c) => { st.puts++; Object.assign(st.sites, c); } };
}

test('6.11a: a new site in a private window never reaches storage.local', async () => {
  const local = memArea({ sites: { 'a.com': { enabled: true, lastVisited: 1, manualTweaks: {}, mapping: null } } });
  const before = JSON.stringify(local.data);
  const store = memStore();
  const area = S.privateArea(local, store);
  const e = await S.touchSite(area, 'new.org', 100);
  assert.strictEqual(e.lastVisited, 100);
  await S.updateSite(area, 'new.org', 101, (x) => ({ ...x, native: false }));
  assert.strictEqual(JSON.stringify(local.data), before);
  assert.strictEqual(store.st.sites['new.org'].native, false);
  assert.ok(!('a.com' in store.st.sites));
});

test('6.11a: visiting a known site privately keeps its normal entry and lastVisited untouched', async () => {
  const local = memArea({ sites: { 'a.com': { enabled: true, lastVisited: 1, manualTweaks: { bgL: 0.05 }, mapping: null } } });
  const store = memStore();
  const area = S.privateArea(local, store);
  const e = await S.touchSite(area, 'a.com', 500);
  assert.deepStrictEqual(e.manualTweaks, { bgL: 0.05 }); // reads normal-browsing data
  assert.strictEqual(local.data.sites['a.com'].lastVisited, 1);
  assert.strictEqual(store.st.sites['a.com'].lastVisited, 500);
  // A private toggle stays private and is read back.
  await S.setSite(area, 'a.com', { ...e, enabled: false });
  assert.strictEqual(local.data.sites['a.com'].enabled, true);
  assert.strictEqual((await S.getSite(area, 'a.com', 600)).enabled, false);
});

test('6.11a: global settings still go to storage.local', async () => {
  const local = memArea({});
  const store = memStore();
  const area = S.privateArea(local, store);
  await S.setSettings(area, { globalBgL: 0.1 });
  assert.deepStrictEqual(local.data.settings, { globalBgL: 0.1 });
  assert.deepStrictEqual(await S.getSettings(area), { globalBgL: 0.1 });
  assert.strictEqual(store.st.puts, 0);
});

test('6.11a: unchanged writes are not copied into private memory', async () => {
  const local = memArea({ sites: { 'a.com': { enabled: true, lastVisited: 1 } } });
  const store = memStore();
  const area = S.privateArea(local, store);
  await area.set({ sites: { 'a.com': { enabled: true, lastVisited: 1 } } });
  assert.strictEqual(store.st.puts, 0);
});
