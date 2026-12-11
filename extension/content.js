/* global DPStorage, DPDetect, DPApply, DPTheme, DPBaseline, browser */
(function () {
  'use strict';
  const isTop = window === window.top;
  // about:blank / srcdoc frames have no hostname: use the (same-origin) parent's.
  function siteHost() {
    if (location.hostname) return location.hostname;
    try {
      return window.parent.location.hostname || '';
    } catch (e) {
      return '';
    }
  }
  const host = siteHost();
  if (!host) return;

  const STYLE_ID = 'dark-passenger-style';

  // Tiny anti-flash style; the real theme is the baseline mapping in DPApply. Until the first theme
  // pass starts (html[data-dp-settled]) it also paints body dark and makes every other box
  // transparent with light text: the storage read takes ~0.5 s and pages paint before that
  // (Wikipedia's white content boxes, 4.29). It is inserted synchronously at document_start and
  // removed at once if the site is skipped. Readers of original colors switch it off (media).
  const PRE = 'html:not([data-dp-settled])';
  const EARLY_CSS = 'html{background:#1b1b1b !important;color-scheme:dark}' +
    PRE + '>body{background-color:#1b1b1b !important;color:#dcdcdc !important}' +
    PRE + '>body *:not(img):not(video):not(picture):not(canvas):not(iframe):not(svg *)' +
    '{background-color:transparent !important;color:#dcdcdc !important;border-color:#3a3a3a !important}';
  const SETTLED_ATTR = 'data-dp-settled';
  const SETTLE_MAX_MS = 8000;

  // True once we know the site is not natively dark (cached or detected).
  let notNative = false;
  // Owner forced our theme on this site (popup, manualTweaks.force): ignore the native verdict.
  let forced = false;

  function whenDomReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  // Learned mapping: built once per page load in the top frame, when none is cached.
  let hasMapping = false;
  let building = false;

  // Global settings (popup, task 4.18): the default background shift for every site.
  let settings = {};
  let lastEntry = null;

  function currentMapFn(entry) {
    const base = entry.mapping ? DPTheme.mapFnFromMapping(entry.mapping, DPBaseline.mapColor) : DPBaseline.mapColor;
    return DPTheme.withTweaks(base, DPStorage.combineTweaks(entry.manualTweaks, settings));
  }

  function useEntry(entry) {
    lastEntry = entry;
    DPApply.setMapFn(currentMapFn(entry), entry.mapping ? 'model' : 'baseline');
    hasMapping = !!entry.mapping;
  }

  // Every element has been themed once: from now on our inline colors do the work, so the blanket
  // part of the anti-flash style goes (theme passes read the page with it switched off).
  function settle() {
    if (document.documentElement) document.documentElement.setAttribute(SETTLED_ATTR, '');
  }

  function themeEnabled() {
    // Style element present means the theme is enabled for this site.
    return notNative && !!document.getElementById(STYLE_ID);
  }

  // Full pass over the current DOM, then watch for later changes.
  function runBaseline() {
    if (!themeEnabled()) return;
    try {
      DPApply.applyBaseline(document, window);
      settle();
      DPApply.applyIconRules(document, window).catch(() => {});
      DPApply.startObserver(document, window, { initialPass: false });
    } catch (e) {
      settle(); // never leave the blanket on
      // Leave the page with only the anti-flash style.
    }
  }

  // Cached path (site known to be not natively dark): start the observer at document_start so
  // elements are themed as the parser adds them; at DOMContentLoaded just flush what is queued
  // (the observer saw every element, so no second full pass is needed).
  function startEarly() {
    let started = false;
    try {
      started = DPApply.startObserver(document, window, { onIdle: settle });
    } catch (e) {
      started = false;
    }
    if (!started) {
      whenDomReady(runBaseline);
      return;
    }
    // Safety net: a page that never goes idle still loses the blanket.
    setTimeout(settle, SETTLE_MAX_MS);
    whenDomReady(() => {
      if (!themeEnabled()) return;
      try {
        DPApply.flushObserver();
      } catch (e) {
        // ignore
      }
    });
  }

  // Collect light-render rows (our theme switched off for one synchronous task), ask the
  // background page for a mapping, store it and re-apply with the learned colors.
  function buildLearned() {
    if (!isTop || hasMapping || building || !themeEnabled()) return;
    building = true;
    let rows = [];
    DPApply.withoutTransitions(document, window, () => {
      try {
        DPApply.stopObserver();
        DPApply.revertBaseline(document);
        const early = document.getElementById(STYLE_ID);
        const prev = early ? early.media : '';
        if (early) early.media = 'not all';
        try {
          rows = DPTheme.collectRows(document, window);
        } finally {
          if (early) early.media = prev;
        }
      } catch (e) {
        rows = [];
      }
      runBaseline();
    });
    if (!rows.length) {
      building = false;
      return;
    }
    browser.runtime.sendMessage({ type: 'dp-build-mapping', rows }).then(async (res) => {
      if (!res || !res.mapping) return;
      const entry = await DPStorage.getSite(browser.storage.local, host, Date.now());
      const next = { ...entry, mapping: res.mapping, modelVersion: res.version };
      await DPStorage.setSite(browser.storage.local, host, next);
      if (DPStorage.skipsTheme(entry) || !themeEnabled()) return;
      useEntry(next);
      DPApply.stopObserver();
      DPApply.applyBaseline(document, window);
      DPApply.applyIconRules(document, window).catch(() => {});
      DPApply.startObserver(document, window, { initialPass: false });
    }).catch(() => {
      // Stay on the baseline.
    }).finally(() => {
      building = false;
    });
  }

  function insertEarlyStyle() {
    if (document.getElementById(STYLE_ID) || !document.documentElement) return;
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = EARLY_CSS;
    document.documentElement.appendChild(el);
  }

  // Site skipped or theme off: the anti-flash style goes before anything else is done.
  function dropEarlyStyle() {
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
    if (document.documentElement) document.documentElement.removeAttribute(SETTLED_ATTR);
  }

  function applyStyle() {
    insertEarlyStyle();
    if (!notNative) return;
    if (DPApply.isObserving()) return;
    if (document.readyState === 'loading') startEarly();
    else runBaseline();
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

  // First visit (no cache): theme optimistically from document_start (observer, as for cached
  // not-native sites). At DOMContentLoaded (plus a bounded wait for pending stylesheets) decide:
  // dark-scheme support comes from the page's CSS/meta (our style elements are ignored), the
  // "already looks dark" part from the original backgrounds DPApply recorded before writing.
  // If the site turns out natively dark, the theme is reverted and the site cached as native.
  // Wait (bounded) while the page's stylesheets are still loading: measuring before they
  // arrive misses dark-scheme rules and the real look (seen on developer.mozilla.org).
  const DETECT_DELAY_MS = 30;
  const DETECT_MAX_WAIT_MS = 400;
  const DETECT_POLL_MS = 25;
  let decided = false;

  const RECHECK_AFTER_LOAD_MS = 1500;
  const RECHECK_MAX_WAIT_MS = 2500; // from the first verdict, if `load` has not fired by then

  function detectNative(enabled, late) {
    if (decided && !late) return;
    decided = true;
    let verdict;
    try {
      DPApply.flushObserver(); // read anything still queued (or re-queued by late stylesheets)
      const look = DPApply.originalLook(document, window);
      const sup = DPDetect.hasDarkSchemeSupport(document);
      verdict = DPDetect.decide(look.dark, sup.supported, DPDetect.prefersDarkNow(window));
    } catch (e) {
      verdict = { skip: false, reason: 'detect failed' };
    }
    // Dark rules but a light page: keep the optimistic theme and look once more after load
    // (a dark theme switched on by a script would show up by then).
    if (verdict.recheck && !late) {
      let queued = false;
      const again = () => {
        if (queued) return;
        queued = true;
        setTimeout(() => detectNative(enabled, true), RECHECK_AFTER_LOAD_MS);
      };
      if (document.readyState === 'complete') again();
      else {
        window.addEventListener('load', again, { once: true });
        // Pages with a very late load event (Wikipedia: many images) must not stay on the
        // baseline: recheck after a bounded wait anyway.
        setTimeout(again, RECHECK_MAX_WAIT_MS);
      }
      return;
    }
    if (verdict.skip && !forced) {
      notNative = false;
      removeStyle();
    } else {
      notNative = true;
      if (enabled && isTop && !hasMapping) buildLearned();
      else if (enabled && !DPApply.isObserving()) runBaseline();
    }
    // Only the top frame records the verdict: a small transparent frame must not overwrite the site's.
    if (!isTop) return;
    DPStorage.getSite(browser.storage.local, host, Date.now()).then((entry) => {
      const next = { ...entry, native: verdict.skip };
      if (verdict.skip) next.nativeReason = verdict.reason;
      else delete next.nativeReason;
      return DPStorage.setSite(browser.storage.local, host, next);
    });
  }

  function scheduleAfterSheets(fn) {
    const sheetsPending = () =>
      Array.from(document.querySelectorAll('link[rel~="stylesheet"]')).some((l) => !l.disabled && !l.sheet);
    const run = () => {
      const t0 = Date.now();
      const tick = () => {
        if (sheetsPending() && Date.now() - t0 < DETECT_MAX_WAIT_MS) setTimeout(tick, DETECT_POLL_MS);
        else fn();
      };
      setTimeout(tick, DETECT_DELAY_MS);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run, { once: true });
    } else {
      run();
    }
  }

  function scheduleDetect(enabled) {
    scheduleAfterSheets(() => detectNative(enabled));
  }

  // Anti-flash first, synchronously: storage answers only after the first paint on fast pages.
  insertEarlyStyle();

  Promise.all([
    DPStorage.touchSite(browser.storage.local, host, Date.now()),
    DPStorage.getSettings(browser.storage.local).catch(() => ({})),
  ]).then(([entry, s]) => {
    settings = s || {};
    forced = DPStorage.isForced(entry);
    if (DPStorage.skipsTheme(entry)) {
      decided = true;
      dropEarlyStyle();
      return;
    }
    try {
      useEntry(entry);
    } catch (e) {
      hasMapping = false;
    }
    // First visit: theme optimistically until detection decides.
    if (forced || entry.native === false || (entry.native === undefined && entry.enabled)) notNative = true;
    if (entry.enabled) applyStyle();
    else dropEarlyStyle();
    if (entry.native === undefined) scheduleDetect(entry.enabled);
    else decided = true;
    if ((forced || entry.native === false) && entry.enabled && !entry.mapping && isTop) scheduleAfterSheets(buildLearned);
  });

  // Re-theme in place with the current entry + settings (tweak changes need no regeneration).
  function reapply(entry) {
    try {
      useEntry(entry);
      DPApply.stopObserver();
      DPApply.applyBaseline(document, window);
      DPApply.applyIconRules(document, window).catch(() => {});
      DPApply.startObserver(document, window, { initialPass: false });
    } catch (e) {
      // ignore
    }
  }

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.settings) {
      settings = changes.settings.newValue || {};
      if (lastEntry && !DPStorage.skipsTheme(lastEntry) && themeEnabled()) reapply(lastEntry);
    }
    if (!changes.sites) return;
    const oldE = (changes.sites.oldValue || {})[host];
    const newE = (changes.sites.newValue || {})[host];
    if (newE) forced = DPStorage.isForced(newE);
    if (newE && DPStorage.skipsTheme(newE)) {
      notNative = false;
      removeStyle();
      return;
    }
    const tweakKey = (e) => JSON.stringify((e && e.manualTweaks) || {});
    if (newE && tweakKey(oldE) !== tweakKey(newE) && themeEnabled()) reapply(newE);
    const was = oldE ? oldE.enabled : undefined;
    const now = newE ? newE.enabled : undefined;
    const wasNative = oldE ? oldE.native === true : false;
    if (was === now && !wasNative) return;
    if (now) applyStyle();
    else removeStyle();
  });
})();
