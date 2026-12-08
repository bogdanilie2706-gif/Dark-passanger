/* Per-site cache helpers. Browser: global DPStorage. Node: module.exports. */
(function (root) {
  'use strict';

  const MAX_AGE_DAYS = 30;
  const DAY_MS = 86400000;
  const KEY = 'sites';

  function defaultEntry(now) {
    return {
      enabled: true,
      mapping: null,
      modelVersion: null,
      lastVisited: now,
      manualTweaks: {},
    };
  }

  function cleanupSites(sites, now, maxAgeDays = MAX_AGE_DAYS) {
    const cutoff = now - maxAgeDays * DAY_MS;
    const out = {};
    for (const host of Object.keys(sites || {})) {
      const e = sites[host];
      const lv = e && e.lastVisited;
      if (typeof lv !== 'number' || !Number.isFinite(lv)) continue;
      if (lv < cutoff) continue;
      out[host] = e;
    }
    return out;
  }

  function invalidateForModel(entry, modelVersion) {
    if (entry.modelVersion !== modelVersion) {
      return { ...entry, mapping: null, modelVersion };
    }
    return { ...entry };
  }

  async function readAll(area) {
    const res = await area.get(KEY);
    return (res && res[KEY]) || {};
  }

  async function getSite(area, host, now) {
    const sites = await readAll(area);
    return sites[host] || defaultEntry(now);
  }

  async function setSite(area, host, entry) {
    const sites = await readAll(area);
    sites[host] = entry;
    await area.set({ [KEY]: sites });
    return entry;
  }

  async function touchSite(area, host, now) {
    const sites = await readAll(area);
    const entry = sites[host]
      ? { ...sites[host], lastVisited: now }
      : defaultEntry(now);
    sites[host] = entry;
    await area.set({ [KEY]: sites });
    return entry;
  }

  async function runCleanup(area, now) {
    const sites = await readAll(area);
    const cleaned = cleanupSites(sites, now);
    await area.set({ [KEY]: cleaned });
    return cleaned;
  }

  const api = {
    MAX_AGE_DAYS,
    defaultEntry,
    cleanupSites,
    invalidateForModel,
    getSite,
    setSite,
    touchSite,
    runCleanup,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.DPStorage = api;
  }
})(typeof self !== 'undefined' ? self : this);
