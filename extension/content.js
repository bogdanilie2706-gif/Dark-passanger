/* global DPStorage, DPDetect, DPApply, browser */
(function () {
  'use strict';
  const host = location.hostname;
  if (!host) return;

  const STYLE_ID = 'dark-passenger-style';

  // Tiny anti-flash style; the real theme is the baseline mapping in DPApply.
  const EARLY_CSS = 'html{background:#1b1b1b !important;color-scheme:dark}';

  // True once we know the site is not natively dark (cached or detected).
  let notNative = false;

  function whenDomReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  function runBaseline() {
    // Style element present means the theme is enabled for this site.
    if (!notNative || !document.getElementById(STYLE_ID)) return;
    try {
      DPApply.applyBaseline(document, window);
      DPApply.applyIconRules(document, window).catch(() => {});
    } catch (e) {
      // Leave the page with only the anti-flash style.
    }
  }

  function applyStyle() {
    if (!document.getElementById(STYLE_ID)) {
      const el = document.createElement('style');
      el.id = STYLE_ID;
      el.textContent = EARLY_CSS;
      document.documentElement.appendChild(el);
    }
    if (notNative) whenDomReady(runBaseline);
  }

  function removeStyle() {
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
    try {
      DPApply.revertBaseline(document);
    } catch (e) {
      // ignore
    }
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
    else {
      notNative = true;
      runBaseline();
    }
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
    if (entry.native === false) notNative = true;
    if (entry.enabled) applyStyle();
    if (entry.native === undefined) scheduleDetect();
    else decided = true;
  });

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes.sites) return;
    const oldE = (changes.sites.oldValue || {})[host];
    const newE = (changes.sites.newValue || {})[host];
    if (newE && newE.native === true) {
      notNative = false;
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
