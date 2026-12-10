/* global DPStorage, DPTheme, browser */
'use strict';

const ALARM = 'dp-cleanup';

let modelPromise = null;
function loadModel() {
  if (!modelPromise) {
    modelPromise = fetch(browser.runtime.getURL('model/model.json'))
      .then((r) => r.json())
      .catch((e) => {
        modelPromise = null;
        throw e;
      });
  }
  return modelPromise;
}

// Drop cached mappings built by an older model (manual tweaks are kept).
async function invalidateStale() {
  try {
    const model = await loadModel();
    const res = await browser.storage.local.get('sites');
    const sites = (res && res.sites) || {};
    const out = {};
    for (const host of Object.keys(sites)) {
      const e = DPStorage.invalidateForModel(sites[host], DPTheme.mappingVersion(model));
      // Verdicts from the old rule ("has dark rules" = skip, even when the page stayed light) are
      // detected again with the after-load look test.
      if (e.native === true && e.nativeReason === 'native dark theme') {
        delete e.native;
        delete e.nativeReason;
      }
      out[host] = e;
    }
    await browser.storage.local.set({ sites: out });
  } catch (e) {
    // Model unavailable: keep what is stored.
  }
}

function ensureAlarm() {
  browser.alarms.create(ALARM, { periodInMinutes: 1440 });
}

function cleanup() {
  return DPStorage.runCleanup(browser.storage.local, Date.now());
}

browser.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  invalidateStale();
});
browser.runtime.onStartup.addListener(() => {
  ensureAlarm();
  cleanup().then(invalidateStale, invalidateStale);
});
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) cleanup();
});

browser.runtime.onMessage.addListener((msg) => {
  if (!msg) return undefined;
  if (msg.type === 'dp-build-mapping') {
    return loadModel().then((model) => {
      const { rows, ...rest } = DPTheme.buildMapping(model, msg.rows || []);
      return rest;
    });
  }
  if (msg.type === 'dp-model-version') {
    return loadModel().then((m) => ({ version: m.version }));
  }
  return undefined;
});
