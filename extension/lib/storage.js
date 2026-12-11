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

  // Owner override (task 4.21): theme the site even when it was detected as natively dark.
  function isForced(entry) {
    return !!(entry && entry.manualTweaks && entry.manualTweaks.force);
  }

  // True when the site is left alone because it has its own dark theme (and is not forced).
  function skipsTheme(entry) {
    return !!entry && entry.native === true && !isForced(entry);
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

  // Read-modify-write of one entry, serialized within this page: two concurrent getSite/setSite
  // pairs (late detection verdict + saved page color) would drop one of the writes.
  let chain = Promise.resolve();
  function updateSite(area, host, now, fn) {
    const run = chain.then(async () => {
      const entry = await getSite(area, host, now);
      const next = fn(entry);
      if (next) await setSite(area, host, next);
      return { entry, next };
    });
    chain = run.catch(() => {});
    return run;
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

  // Global settings (task 4.18): { globalBgL } applies to every themed site.
  const SETTINGS_KEY = 'settings';
  const BG_L_LIMIT = 0.15; // |global + site| shift of the dark background lightness

  async function getSettings(area) {
    const res = await area.get(SETTINGS_KEY);
    return (res && res[SETTINGS_KEY]) || {};
  }

  async function setSettings(area, settings) {
    await area.set({ [SETTINGS_KEY]: settings });
    return settings;
  }

  /** Pure: the site's tweaks with the global bg shift added (final = global + site, clamped). */
  function combineTweaks(siteTweaks, settings) {
    const t = { ...(siteTweaks || {}) };
    const sum = (Number(settings && settings.globalBgL) || 0) + (Number(t.bgL) || 0);
    const bgL = Math.round(Math.max(-BG_L_LIMIT, Math.min(BG_L_LIMIT, sum)) * 1000) / 1000;
    if (bgL) t.bgL = bgL;
    else delete t.bgL;
    return t;
  }

  const api = {
    MAX_AGE_DAYS,
    SETTINGS_KEY,
    BG_L_LIMIT,
    getSettings,
    setSettings,
    combineTweaks,
    defaultEntry,
    cleanupSites,
    invalidateForModel,
    isForced,
    skipsTheme,
    getSite,
    updateSite,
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
