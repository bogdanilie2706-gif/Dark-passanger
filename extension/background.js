/* global DPStorage, DPTheme, DPPdfRoute, browser */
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

// Dark PDFs (7.3): top-level PDF responses open in our viewer (off switch in the popup).
const PDF_VIEWER = browser.runtime.getURL('pdf/viewer.html');
const pdfBypass = new Set(); // PDFs the reader chose to open in Firefox's own viewer (used once)
// 6.10c: after the event page wakes, a PDF waits for the stored switch instead of assuming "on".
const pdfSetting = { loaded: false, enabled: true, ready: null };
pdfSetting.ready = browser.storage.local.get('darkPdfs').then((r) => {
  if (!pdfSetting.loaded) pdfSetting.enabled = r.darkPdfs !== false;
}, () => {}).then(() => { pdfSetting.loaded = true; });
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.darkPdfs) {
    pdfSetting.enabled = changes.darkPdfs.newValue !== false;
    pdfSetting.loaded = true;
  }
});
browser.webRequest.onHeadersReceived.addListener((details) =>
  DPPdfRoute.blockingResponse(details, pdfSetting, { bypass: pdfBypass, viewer: PDF_VIEWER }), { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] }, ['blocking', 'responseHeaders']);

// Private browsing (6.11a): site entries from private windows live only in storage.session
// (memory) and are forgotten when the last private window closes.
const PRIVATE_KEY = 'privateSites';
let privateChain = Promise.resolve();
function privateSites() {
  if (!browser.storage.session) return Promise.resolve({});
  return browser.storage.session.get(PRIVATE_KEY).then((r) => (r && r[PRIVATE_KEY]) || {}, () => ({}));
}
function putPrivateSites(changed) {
  const run = privateChain.then(async () => {
    if (!browser.storage.session) return false;
    const cur = await privateSites();
    await browser.storage.session.set({ [PRIVATE_KEY]: { ...cur, ...changed } });
    return true;
  });
  privateChain = run.catch(() => {});
  return run;
}
// Only private tabs and the add-on's own pages (popup) may write private entries.
function privateSender(sender) {
  if (sender && sender.tab) return !!sender.tab.incognito;
  return !!(sender && typeof sender.url === 'string' && sender.url.startsWith(browser.runtime.getURL('')));
}
if (browser.windows && browser.windows.onRemoved) {
  browser.windows.onRemoved.addListener(() => {
    browser.windows.getAll().then((wins) => {
      if (!wins.some((w) => w.incognito) && browser.storage.session) browser.storage.session.remove(PRIVATE_KEY);
    }, () => {});
  });
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return undefined;
  if (msg.type === 'dp-private-get') return privateSites();
  if (msg.type === 'dp-private-put') {
    if (!privateSender(sender) || !msg.sites || typeof msg.sites !== 'object') return Promise.resolve(false);
    return putPrivateSites(msg.sites);
  }
  if (msg.type === 'dp-pdf-bypass' && typeof msg.url === 'string' && /^https?:/i.test(msg.url)) {
    pdfBypass.add(msg.url);
    return Promise.resolve(true);
  }
  if (msg.type === 'dp-build-mapping') {
    return loadModel().then((model) => {
      const { rows, ...rest } = DPTheme.buildMapping(model, msg.rows || []);
      return rest;
    });
  }
  // A frame asks whether the page around it is themed (4.71).
  if (msg.type === 'dp-page-themed' && sender.tab) {
    return browser.tabs.sendMessage(sender.tab.id, { type: 'dp-page-themed', cover: msg.cover }, { frameId: 0 }).then(Boolean, () => false);
  }
  if (msg.type === 'dp-model-version') {
    return loadModel().then((m) => ({ version: m.version }));
  }
  return undefined;
});
