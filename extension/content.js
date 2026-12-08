/* global DPStorage, DPDetect, browser */
(function () {
  'use strict';
  const host = location.hostname;
  if (!host) return;

  const STYLE_ID = 'dark-passenger-style';

  // PLACEHOLDER theme: will be replaced by the model mapping.
  const PLACEHOLDER_CSS =
    'html{background:#121212 !important;color-scheme:dark}' +
    'body{background:#121212 !important;color:#e6e6e6 !important}';

  function applyStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = PLACEHOLDER_CSS;
    document.documentElement.appendChild(el);
  }

  function removeStyle() {
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
  }

  const DETECT_DELAY_MS = 300;
  let decided = false;

  function detectNative() {
    if (decided) return;
    decided = true;
    const el = document.getElementById(STYLE_ID);
    // Hide our own style while measuring, so we see the page's real look.
    if (el) el.media = 'not all';
    let verdict;
    try {
      verdict = DPDetect.shouldSkip(document, window);
    } catch (e) {
      verdict = { skip: false, reason: 'detect failed' };
    }
    const el2 = document.getElementById(STYLE_ID);
    if (el2) el2.media = '';
    if (verdict.skip) removeStyle();
    DPStorage.getSite(browser.storage.local, host, Date.now()).then((entry) => {
      const next = { ...entry, native: verdict.skip };
      if (verdict.skip) next.nativeReason = verdict.reason;
      else delete next.nativeReason;
      return DPStorage.setSite(browser.storage.local, host, next);
    });
  }

  function scheduleDetect() {
    const run = () => setTimeout(detectNative, DETECT_DELAY_MS);
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run, { once: true });
    } else {
      run();
    }
  }

  DPStorage.touchSite(browser.storage.local, host, Date.now()).then((entry) => {
    if (entry.native === true) {
      decided = true;
      return;
    }
    if (entry.enabled) applyStyle();
    if (entry.native === undefined) scheduleDetect();
    else decided = true;
  });

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.sites) return;
    const oldE = (changes.sites.oldValue || {})[host];
    const newE = (changes.sites.newValue || {})[host];
    if (newE && newE.native === true) {
      removeStyle();
      return;
    }
    const was = oldE ? oldE.enabled : undefined;
    const now = newE ? newE.enabled : undefined;
    const wasNative = oldE ? oldE.native === true : false;
    if (was === now && !wasNative) return;
    if (now) applyStyle();
    else removeStyle();
  });
})();
