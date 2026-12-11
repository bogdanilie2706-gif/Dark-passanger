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

  // A cached entry is data the page's styles are built from: a mapping whose keys or colors are not
  // what buildMapping writes is dropped (the theme is learned again) and a bad saved page color is
  // forgotten, instead of reaching CSS text (6.9).
  const MAP_KEY = /^(bg|text|link|border)\|\d{1,3},\d{1,3},\d{1,3},(\d|\d?\.\d+)$/;
  const SAFE_PAGE_BG = /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/;
  function validMapping(m) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
    for (const k of Object.keys(m)) {
      const v = m[k];
      if (!MAP_KEY.test(k) || !Array.isArray(v) || v.length < 3 || v.length > 4) return false;
      for (const x of v) if (typeof x !== 'number' || !Number.isFinite(x) || x < -1 || x > 256) return false;
    }
    return true;
  }
  function sanitizeEntry(entry) {
    if (!entry || typeof entry !== 'object') return entry;
    let out = entry;
    if (out.mapping != null && !validMapping(out.mapping)) out = { ...out, mapping: null };
    if (out.pageBg !== undefined && !(typeof out.pageBg === 'string' && SAFE_PAGE_BG.test(out.pageBg))) {
      out = { ...out };
      delete out.pageBg;
    }
    return out;
  }

  async function readAll(area) {
    const res = await area.get(KEY);
    return (res && res[KEY]) || {};
  }

  async function getSite(area, host, now) {
    const sites = await readAll(area);
    return sites[host] ? sanitizeEntry(sites[host]) : defaultEntry(now);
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
      ? { ...sanitizeEntry(sites[host]), lastVisited: now }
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

  // Private browsing (6.11a): site entries made in a private window never reach storage.local.
  // `store` = { get(): Promise<{host: entry}>, put(changed): Promise } keeps them in memory
  // (the background's storage.session, cleared when the last private window closes). Reads see
  // normal-browsing entries with the private ones on top; a write of the sites map keeps only the
  // hosts that differ from storage.local. Other keys (global settings, the PDF switch) are not
  // site data and go to storage.local as usual.
  function privateArea(local, store) {
    const wantsSites = (keys) => keys == null || keys === KEY ||
      (Array.isArray(keys) && keys.includes(KEY)) ||
      (typeof keys === 'object' && !Array.isArray(keys) && Object.prototype.hasOwnProperty.call(keys, KEY));
    return {
      async get(keys) {
        const res = { ...((await local.get(keys)) || {}) };
        if (wantsSites(keys)) res[KEY] = { ...(res[KEY] || {}), ...((await store.get()) || {}) };
        return res;
      },
      async set(obj) {
        const rest = { ...obj };
        delete rest[KEY];
        if (Object.keys(rest).length) await local.set(rest);
        if (!obj || !obj[KEY]) return;
        const base = ((await local.get(KEY)) || {})[KEY] || {};
        const priv = (await store.get()) || {};
        const changed = {};
        for (const host of Object.keys(obj[KEY])) {
          const e = obj[KEY][host];
          if (Object.prototype.hasOwnProperty.call(priv, host) || JSON.stringify(e) !== JSON.stringify(base[host])) changed[host] = e;
        }
        if (Object.keys(changed).length) await store.put(changed);
      },
    };
  }

  /** Store for privateArea that keeps entries in the background page (runtime messages). */
  function messageStore(runtime) {
    return {
      get: () => runtime.sendMessage({ type: 'dp-private-get' }).then((r) => r || {}, () => ({})),
      put: (sites) => runtime.sendMessage({ type: 'dp-private-put', sites }),
    };
  }

  const api = {
    MAX_AGE_DAYS,
    privateArea,
    messageStore,
    SETTINGS_KEY,
    BG_L_LIMIT,
    getSettings,
    setSettings,
    combineTweaks,
    defaultEntry,
    cleanupSites,
    invalidateForModel,
    sanitizeEntry,
    validMapping,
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
