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
  // 6.11a: in a private window the site entry lives only in memory (background storage.session).
  const isPrivate = !!(browser.extension && browser.extension.inIncognitoContext);
  const area = isPrivate
    ? DPStorage.privateArea(browser.storage.local, DPStorage.messageStore(browser.runtime))
    : browser.storage.local;

  const STYLE_ID = 'dark-passenger-style';
  const HOLD_ID = 'dark-passenger-hold';

  // Tiny anti-flash style; the real theme is the baseline mapping in DPApply. Until the first theme
  // pass starts (html[data-dp-settled]) it also paints body dark and makes every other box
  // transparent with light text: the storage read takes ~0.5 s and pages paint before that
  // (Wikipedia's white content boxes, 4.29). It is inserted synchronously at document_start and
  // removed at once if the site is skipped. Readers of original colors switch it off (media).
  const PRE = 'html:not([data-dp-settled])';
  // Elements a theme pass has read leave the blanket one by one (DPApply.leaveBlanket); <html> only while it is read.
  // The page color is the one saved from the last themed visit when there is one (4.30: the page
  // background never changes between the blanket and the theme).
  // Sites look for Windows' high contrast mode by adding an empty box with a color of its own and reading it back at
  // once (lmu.de, Angular); under the blanket that said "yes", and lmu.de showed words instead of its menu icons (4.168).
  const PROBE = ':not(:where(div[style*="color"]:empty:not([class],[id])))';
  const earlyCss = (bg) => 'html:not([data-dp-read]){background:' + bg + ' !important;color-scheme:dark}' +
    PRE + '>body:not([data-dp-read]){background-color:' + bg + ' !important;color:#dcdcdc !important}' +
    PRE + '>body *:not([data-dp-read])' + PROBE + ':not(img):not(video):not(picture):not(canvas):not(iframe):not(svg *)' +
    '{background-color:transparent !important;color:#dcdcdc !important;border-color:#3a3a3a !important}';
  const EARLY_CSS = earlyCss('#1b1b1b');
  const RGB_RE = /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/;
  const SETTLED_ATTR = 'data-dp-settled';
  const SETTLE_MAX_MS = 8000;
  const LEARN_MAX_MS = 8000; // learn-first: if no mapping arrived by then, learn from what is there, or the baseline theme
  const LEARN_EARLY_MIN = 500; // elements a page still loading needs for that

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
    if (!document.documentElement || document.documentElement.hasAttribute(SETTLED_ATTR)) return;
    document.documentElement.setAttribute(SETTLED_ATTR, '');
    getComputedStyle(document.documentElement).backgroundColor; // our values in, transitions still off
    dropHold();
    rememberPageBg();
    guardSettled();
    // The index of class changes is needed next: build it in an idle moment, from the copies the first pass made.
    setTimeout(() => warmLater(), 0);
  }

  // A page may strip every attribute from <html> and <body> and build its content again (React 19 when the server's
  // HTML doesn't match: sephora.ro). Without our mark the blanket came back over the whole page and stayed.
  let settledGuard = null;
  function guardSettled() {
    if (settledGuard) return;
    settledGuard = new MutationObserver(() => {
      const html = document.documentElement;
      if (!html || html.hasAttribute(SETTLED_ATTR) || !themeEnabled()) return;
      html.setAttribute(SETTLED_ATTR, '');
      DPApply.rereadPage(document);
    });
    settledGuard.observe(document.documentElement, { attributes: true, attributeFilter: [SETTLED_ATTR] });
  }

  // Safety net for a page that never goes idle (a stylesheet that never loads): drop the blanket
  // after SETTLE_MAX_MS, but not while batches are still being themed (Wikipedia: ~10 s here).
  function settleLater() {
    setTimeout(() => {
      if (DPApply.pendingWork() > 0) settleLater();
      else settle();
    }, SETTLE_MAX_MS);
  }

  // Blanket in the cached page color (saved by rememberPageBg on an earlier themed visit).
  function tintBlanket(entry) {
    const el = document.getElementById(STYLE_ID);
    if (el && entry && entry.mapping && DPColor.safeCssColor(entry.pageBg) && RGB_RE.test(entry.pageBg)) el.textContent = earlyCss(entry.pageBg);
  }

  function rememberPageBg() {
    if (!isTop || !hasMapping || !lastEntry || !document.body) return;
    let bg = getComputedStyle(document.body).backgroundColor;
    if (!RGB_RE.test(bg)) bg = getComputedStyle(document.documentElement).backgroundColor;
    if (!RGB_RE.test(bg) || bg === lastEntry.pageBg) return;
    lastEntry = { ...lastEntry, pageBg: bg };
    DPStorage.updateSite(area, host, Date.now(), (e) =>
      (!e.mapping || e.pageBg === bg ? null : { ...e, pageBg: bg })).catch(() => {});
  }

  function themeEnabled() {
    // Style element present means the theme is enabled for this site.
    return notNative && !!document.getElementById(STYLE_ID);
  }

  // Nothing of ours in the page yet (only the blanket).
  function untouched() {
    return !DPApply.isObserving() && !document.documentElement.hasAttribute('data-dp-applied');
  }

  // First theming of a parsed page: the observer's initial pass works through it in batches, one
  // per frame (Wikipedia: 13k elements were one 2.3 s task), under the blanket; settle when done.
  function themeInBatches() {
    try {
      if (!DPApply.startObserver(document, window, { onIdle: settle })) return false;
      DPApply.applyIconRules(document, window).catch(() => {});
      settleLater();
      return true;
    } catch (e) {
      return false;
    }
  }

  // Full pass over the current DOM, then watch for later changes.
  function runBaseline() {
    if (!themeEnabled()) return;
    if (untouched() && document.body && themeInBatches()) return;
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
    settleLater();
    whenDomReady(() => {
      if (!themeEnabled()) return;
      try {
        DPApply.flushObserver(true);
      } catch (e) {
        // ignore
      }
      // 4.65: logos drawn as CSS backgrounds (and their rescans) are only found by the icon pass;
      // cached visits start here and never ran it.
      DPApply.applyIconRules(document, window).catch(() => {});
    });
  }

  // Collect light-render rows (our theme switched off for one synchronous task), ask the
  // background page for a mapping, store it and re-apply with the learned colors.
  // 4.86: the first build can catch the page half laid out (mailchimp: 22 screens tall instead of
  // 9, extra light text rows), and that theme is cached for the site. The page height at learning
  // time is kept; if it moved by the load event, the theme is learned once more. The new one is always
  // saved, so later visits get the same theme every time; this page only changes where one would see it.
  const RELEARN_HEIGHT_CHANGE = 0.02; // 0.1 missed mailchimp.com's late footer layout: 7%, one of two themes at random (4.115)
  const RELEARN_DELAY_MS = 500;
  let learnedHeight = 0;
  let relearnWatched = false;
  function watchRelearn() {
    if (relearnWatched) return;
    relearnWatched = true;
    const check = () => setTimeout(() => {
      const h = document.documentElement ? document.documentElement.scrollHeight : 0;
      if (learnedHeight > 0 && h > 0 && Math.abs(h - learnedHeight) / Math.max(h, learnedHeight) >= RELEARN_HEIGHT_CHANGE) buildLearned(true);
    }, RELEARN_DELAY_MS);
    if (document.readyState === 'complete') check();
    else window.addEventListener('load', check, { once: true });
  }

  function buildLearned(again, ready) {
    if (!isTop || (hasMapping && !again) || building || !themeEnabled()) return;
    building = true;
    let rows = ready || [];
    // Nothing themed yet in the learn-first case (only the blanket): no revert needed (4.30).
    const themed = DPApply.isObserving() || document.documentElement.hasAttribute('data-dp-applied');
    if (!rows.length) DPApply.withoutTransitions(document, window, () => {
      try {
        DPApply.withOriginalLook(document, () => {
          rows = DPTheme.collectRows(document, window);
          learnedHeight = document.documentElement.scrollHeight;
        });
      } catch (e) {
        rows = [];
      }
    });
    if (!rows.length) {
      building = false;
      if (!themed) runBaseline();
      return;
    }
    const asked = browser.runtime.sendMessage({ type: 'dp-build-mapping', rows });
    // The background process computes now: prepare what the first pass needs meanwhile.
    try { DPApply.warmSheets(document, Infinity); } catch (e) { /* the pass does it */ }
    asked.then(async (res) => {
      if (!res || !res.mapping) {
        if (themeEnabled() && !DPApply.isObserving()) runBaseline();
        return;
      }
      const shown = again && lastEntry ? lastEntry.mapping : null;
      const moved = DPTheme.movedColors(shown, res.mapping);
      const { entry, next } = await DPStorage.updateSite(area, host, Date.now(),
        (e) => ({ ...e, mapping: res.mapping, modelVersion: res.version }));
      if (DPStorage.skipsTheme(entry) || !themeEnabled()) return;
      if (moved && DPApply.isObserving()) { // the open page keeps its colors, only the moved and new ones change
        if (!moved.length) return;
        const mapping = { ...shown };
        for (const k of moved) mapping[k] = res.mapping[k];
        useEntry({ ...next, mapping });
        DPApply.recolor(document, moved, Object.keys(res.mapping));
        return;
      }
      useEntry(next);
      if (!again) watchRelearn();
      if (untouched() && themeInBatches()) return;
      DPApply.stopObserver();
      DPApply.applyBaseline(document, window);
      settle();
      DPApply.applyIconRules(document, window).catch(() => {});
      DPApply.startObserver(document, window, { initialPass: false });
    }).catch(() => {
      // No mapping: the baseline theme.
      if (themeEnabled() && !DPApply.isObserving()) runBaseline();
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
    // Page transitions stay off until settled: theme passes switch the blanket off to read, and a
    // transition (vuejs.org body: background-color .5s) would report the blanket color (4.35).
    if (!document.documentElement.hasAttribute(SETTLED_ATTR) && !document.getElementById(HOLD_ID)) {
      const hold = document.createElement('style');
      hold.id = HOLD_ID;
      hold.textContent = '*,*::before,*::after{transition:none !important}';
      document.documentElement.appendChild(hold);
    }
  }

  function dropHold() {
    const el = document.getElementById(HOLD_ID);
    if (el) el.remove();
  }

  // Site skipped or theme off: the anti-flash style goes before anything else is done.
  function dropEarlyStyle() {
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
    dropHold();
    if (document.documentElement) document.documentElement.removeAttribute(SETTLED_ATTR);
  }

  let stopBlended = null; // pictures blended with the page are cut out while it loads (4.147)
  function applyStyle() {
    insertEarlyStyle();
    if (!notNative) return;
    if (DPApply.isObserving()) return;
    if (!stopBlended) stopBlended = DPApply.watchBlended(document, window);
    if (isTop && !hasMapping) {
      // No mapping yet: keep only the dark blanket until the learned one is built, then theme
      // once (one background for the whole visit, one full pass instead of three; 4.30).
      scheduleAfterSheets(() => {
        if (decided && notNative) buildLearned();
      });
      setTimeout(() => {
        if (hasMapping || building || !themeEnabled() || DPApply.isObserving()) return;
        // Slow pages (workspace.google.com: parsed after 13 s) got the baseline theme here and the learned one
        // later, so the whole page was read and recolored twice (4.111). If it differs by load, watchRelearn() corrects it.
        if (document.body && !sheetsPending() && document.body.getElementsByTagName('*').length >= LEARN_EARLY_MIN) buildLearned();
        else runBaseline();
      }, LEARN_MAX_MS);
      return;
    }
    if (document.readyState === 'loading') startEarly();
    else runBaseline();
  }

  function removeStyle() {
    if (stopBlended) stopBlended();
    stopBlended = null;
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
    dropHold();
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
  // Sheets in <head> hold back the page's first paint, so waiting for them shows nothing later. With 400 ms for all of
  // them, developer.mozilla.org (20 sheets) was judged unstyled on a slow line: "not dark", for good (4.160).
  const HEAD_SHEETS_MAX_WAIT_MS = 2500;
  const DETECT_POLL_MS = 25;
  let decided = false;

  const RECHECK_AFTER_LOAD_MS = 1500;
  const RECHECK_MAX_WAIT_MS = 2500; // from the first verdict, if `load` has not fired by then

  function detectNative(enabled, late) {
    if (decided && !late) return;
    decided = true;
    let verdict;
    let rows = null;
    try {
      DPApply.flushObserver(); // read anything still queued (or re-queued by late stylesheets)
      const judge = () => {
        const look = DPApply.originalLook(document, window);
        const sup = DPDetect.hasDarkSchemeSupport(document);
        verdict = DPDetect.decide(look.dark, sup.supported, DPDetect.prefersDarkNow(window));
      };
      // First visit: the colors to learn from are read under the same lifted cover.
      if (!late && enabled && isTop && !hasMapping && !building && untouched()) {
        DPApply.readUncovered(document, window, () => {
          judge();
          if (verdict.skip) return;
          try {
            rows = DPTheme.collectRows(document, window);
            learnedHeight = document.documentElement.scrollHeight;
          } catch (e) { rows = null; }
        });
      } else judge();
    } catch (e) {
      verdict = { skip: false, reason: 'detect failed' };
    }
    // Dark rules but a light page: keep the optimistic theme and look once more after load
    // (a dark theme switched on by a script would show up by then).
    // Same when stylesheets are still missing: nothing is stored before the loaded page was seen.
    if (!late && (verdict.recheck || (!verdict.skip && sheetsPending(true)))) {
      if (enabled && isTop && !hasMapping) buildLearned(false, rows); // reverted if the recheck finds it native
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
        // While its stylesheets are missing there is nothing to look at yet.
        let waits = 0;
        const bounded = () => {
          if (sheetsPending(true) && ++waits < 6) setTimeout(bounded, RECHECK_MAX_WAIT_MS);
          else again();
        };
        setTimeout(bounded, RECHECK_MAX_WAIT_MS);
      }
      return;
    }
    if (verdict.skip && !forced) {
      notNative = false;
      removeStyle();
      // Our early style hid this frame's own color-scheme until now (Google's sign-in popup had white
      // corners for 1.5 s on wix.com, 4.129).
      if (!isTop) matchEmbedderScheme().catch(() => {});
      else if (enabled) recheckMark();
    } else {
      notNative = true;
      if (enabled && isTop && !hasMapping) buildLearned(false, rows);
      else if (enabled && !DPApply.isObserving()) runBaseline();
    }
    // Only the top frame records the verdict: a small transparent frame must not overwrite the site's.
    if (!isTop) return;
    DPStorage.updateSite(area, host, Date.now(), (entry) => {
      const next = { ...entry, native: verdict.skip };
      if (!verdict.skip && entry.nativeSeen) delete next.native; // a light page of a dark site: every visit decides (4.160)
      if (verdict.skip) next.nativeReason = verdict.reason;
      else delete next.nativeReason;
      return next;
    }).catch(() => {});
  }

  // 4.160: the mark "has its own dark theme" was never looked at again, so one wrong verdict stayed for good. It can be
  // wrong when the stylesheets come late: github.com's light home page is an empty dark canvas until then. So the loaded
  // page is asked: still dark = confirmed (nativeSeen), clearly light = the mark goes and the page is judged like on a
  // first visit. A site once confirmed as dark never gets the opposite mark: it has pages of both kinds.
  let markLooked = false;
  function recheckMark() {
    if (markLooked) return;
    markLooked = true;
    const look = () => {
      if (document.hidden) {
        document.addEventListener('visibilitychange', look, { once: true });
        return;
      }
      if (forced || notNative) return;
      const says = DPDetect.checkNativeMark(document, window);
      if (!says) return;
      DPStorage.updateSite(area, host, Date.now(), (e) => {
        if (e.native !== true || (says === 'right' && e.nativeSeen)) return null;
        const next = { ...e };
        if (says === 'right') next.nativeSeen = true;
        else {
          delete next.native;
          delete next.nativeReason;
        }
        return next;
      }).then(({ next }) => {
        if (says !== 'wrong' || !next || notNative || !next.enabled) return;
        decided = false;
        begin(next);
      }).catch(() => {});
    };
    const later = () => setTimeout(look, RECHECK_AFTER_LOAD_MS);
    if (document.readyState === 'complete') later();
    else window.addEventListener('load', later, { once: true });
  }

  // Stylesheets are indexed for the theme passes as they arrive, when the browser has nothing better to do.
  let warming = false;
  function warmLater() {
    if (warming || !themeEnabled() || typeof window.requestIdleCallback !== 'function') return;
    warming = true;
    window.requestIdleCallback((d) => {
      warming = false;
      try { if (themeEnabled() && DPApply.warmSheets(document, d.timeRemaining())) warmLater(); } catch (e) { /* the pass does it */ }
    });
  }
  document.addEventListener('load', (e) => { if (e.target && e.target.localName === 'link') warmLater(); }, true);
  const failedSheets = new WeakSet();
  document.addEventListener('error', (e) => { if (e.target && e.target.localName === 'link') failedSheets.add(e.target); }, true);
  const sheetsPending = (inHead) => Array.from(document.querySelectorAll(inHead ? 'head link[rel~="stylesheet"]' : 'link[rel~="stylesheet"]'))
    .some((l) => !l.disabled && !l.sheet && !failedSheets.has(l) && !!l.getAttribute('href') && DPApply.sheetApplies(window, l));
  function scheduleAfterSheets(fn) {
    const run = () => {
      const t0 = Date.now();
      const tick = () => {
        const waited = Date.now() - t0;
        if (waited < DETECT_MAX_WAIT_MS ? sheetsPending() : waited < HEAD_SHEETS_MAX_WAIT_MS && sheetsPending(true)) setTimeout(tick, DETECT_POLL_MS);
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

  function begin(entry) {
    try {
      useEntry(entry);
    } catch (e) {
      hasMapping = false;
    }
    if (forced && entry.enabled) turnLight(entry);
    // First visit: theme optimistically until detection decides.
    if (forced || entry.native === false || (entry.native === undefined && entry.enabled)) notNative = true;
    if (entry.enabled) {
      tintBlanket(entry);
      applyStyle();
    } else dropEarlyStyle();
    if (forced) decided = true; // the switch decides; the page is being turned light, nothing to detect
    else if (entry.native === undefined) scheduleDetect(entry.enabled);
    else decided = true;
    if ((forced || entry.native === false) && entry.enabled && !entry.mapping && isTop) scheduleAfterSheets(buildLearned);
  }

  // 4.114: a forced site with its own dark theme is themed from its light version. When the page
  // stays dark anyway (sheets we can't read, a script that insists) the popup says so.
  function turnLight(entry) {
    DPLightSide.start(document, window);
    if (!isTop) return;
    scheduleAfterSheets(() => {
      let stuck = false;
      try {
        DPApply.flushObserver();
        stuck = DPApply.originalLook(document, window).dark;
      } catch (e) { return; }
      if (stuck === !!entry.lightStuck) return;
      DPStorage.updateSite(area, host, Date.now(), (e) => {
        const next = { ...e, lightStuck: true };
        if (!stuck) delete next.lightStuck;
        return next;
      }).catch(() => {});
    });
  }

  // 6.11b: sub-frames cost a storage read, a blanket and a theme pass each (ads, trackers, consent
  // widgets). Tiny frames (< 80 px a side) are left alone; frames from another origin only when
  // large (>= 350x250: embedded docs, editors, consent dialogs). Frames often start at 0x0 or
  // hidden and grow later, so a frame too small at document_start is checked again on each resize
  // and on load until it is big enough (a listener, no polling).
  const FRAME_MIN = 80;
  const XFRAME_MIN_W = 350;
  const XFRAME_MIN_H = 250;
  function frameBigEnough() {
    if (isTop) return true;
    let cross = false;
    try {
      void window.parent.location.href;
    } catch (e) {
      cross = true;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    return cross ? w >= XFRAME_MIN_W && h >= XFRAME_MIN_H : w >= FRAME_MIN && h >= FRAME_MIN;
  }
  if (frameBigEnough()) {
    start();
  } else {
    const recheck = () => {
      if (!frameBigEnough()) return;
      window.removeEventListener('resize', recheck);
      window.removeEventListener('load', recheck);
      start();
    };
    window.addEventListener('resize', recheck);
    window.addEventListener('load', recheck);
  }

  // 4.71: a frame with its own dark style (Google's sign-in popup on mailchimp.com) turns dark
  // inside our dark page, but when its root declares no color-scheme Firefox paints an opaque white
  // canvas behind its see-through parts. Declaring 'dark' there keeps them see-through. Only when the
  // page around it is themed by us: with a dark system theme, frames on light pages match 'dark' too.
  async function matchEmbedderScheme() {
    const root = document.documentElement;
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    const clear = (el) => /^(transparent|rgba\(.*, 0\))$/.test(getComputedStyle(el).backgroundColor);
    if (!root || !document.body) return;
    const cover = [window.innerWidth, window.innerHeight];
    if (root.hasAttribute('data-dp-applied')) {
      // Themed frame laid over the whole window (cookie consent): it must not hide the page behind it (4.125).
      // Widgets inside the page (khanacademy.org's donate form) keep the dark surface their texts were themed for.
      if (window.parent === window.top && (await browser.runtime.sendMessage({ type: 'dp-page-themed', cover }))) DPApply.keepCanvasClear(document);
      return;
    }
    if (!dark.matches) return;
    if (getComputedStyle(root).colorScheme !== 'normal' || !clear(root) || !clear(document.body)) return;
    const ownDark = DPDetect.hasDarkSchemeSupport(document).supported;
    // A frame too small to be themed (who.int's Donate button, 4.144) lost its see-through canvas the same
    // way: a white box on our dark page. Only when its texts or its icon stand on boxes of their own.
    const tiny = (window.innerWidth < FRAME_MIN || window.innerHeight < FRAME_MIN) && DPApply.textOnOwnBoxes(document.body, window);
    if (!(await browser.runtime.sendMessage({ type: 'dp-page-themed', cover: ownDark || tiny ? null : cover })) || root.hasAttribute('data-dp-applied')) return;
    const set = [];
    const put = (el, prop, val) => { if (!el.style.getPropertyValue(prop)) { el.style.setProperty(prop, val, 'important'); set.push([el, prop]); } };
    // A light frame we left alone (sciencenews.org's consent dialog) keeps its light look: only its root,
    // which decides the canvas, says 'dark'; default text color and fields stay as they were (4.125).
    if (!ownDark) {
      put(root, 'color', getComputedStyle(root).color);
      put(document.body, 'color-scheme', 'light');
    }
    put(root, 'color-scheme', 'dark');
    dark.addEventListener('change', () => { for (const [el, prop] of set) el.style.removeProperty(prop); }, { once: true });
  }
  // `cover`: [width, height] of a frame that asks whether it lies over the whole window (scrollbar aside).
  const coversWindow = (c) => !c || (c[0] >= window.innerWidth * 0.95 && c[1] >= window.innerHeight * 0.95);
  if (isTop) {
    browser.runtime.onMessage.addListener((msg) => (msg && msg.type === 'dp-page-themed'
      ? Promise.resolve(document.documentElement.hasAttribute('data-dp-applied') && coversWindow(msg.cover)) : undefined));
  } else {
    // Such popups fill in after load: look again a little later.
    const look = () => matchEmbedderScheme().catch(() => {});
    window.addEventListener('load', () => { look(); setTimeout(look, 1500); setTimeout(look, 4000); });
    // The page may be themed later than that: its color-scheme then flips this frame to 'dark'.
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => { if (e.matches) setTimeout(look, 300); });
  }

  function start() {
    // Anti-flash first, synchronously: storage answers only after the first paint on fast pages.
    // 6.10d: nothing may leave the blanket behind (sandboxed/srcdoc frames, storage errors).
    const giveUp = () => { try { decided = true; removeStyle(); } catch (e) { /* ignore */ } };
    try {
      DPApply.cleanLeftovers(document);
      insertEarlyStyle();
    } catch (e) {
      giveUp();
      return;
    }

    Promise.all([
      DPStorage.touchSite(area, host, Date.now()),
      DPStorage.getSettings(area).catch(() => ({})),
    ]).then(([entry, s]) => {
      settings = s || {};
      forced = DPStorage.isForced(entry);
      if (DPStorage.skipsTheme(entry)) {
        decided = true;
        dropEarlyStyle();
        if (isTop && entry.enabled) recheckMark();
        return;
      }
      begin(entry);
    }).catch(giveUp);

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
      if (!changes.sites || isPrivate) return;
      onSiteChange((changes.sites.oldValue || {})[host], (changes.sites.newValue || {})[host]);
    });
    // The popup of a private window tells its tab directly (no storage event for private entries).
    if (isPrivate) {
      browser.runtime.onMessage.addListener((msg) => {
        if (msg && msg.type === 'dp-private-changed' && msg.host === host) onSiteChange(msg.oldValue, msg.newValue);
      });
    }

    function onSiteChange(oldE, rawNew) {
      const newE = DPStorage.sanitizeEntry(rawNew);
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
      if (!now) removeStyle();
      else if (notNative) applyStyle(); // else only the cover would come, and stay (a tab left alone as dark)
    }
  }
})();
