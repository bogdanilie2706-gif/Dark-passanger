/* DOM application of the baseline mapping. Browser: global DPApply. Node: module.exports. */
(function (root) {
  'use strict';

  const inNode = typeof module !== 'undefined' && module.exports;
  const Color = inNode ? require('./color.js') : root.DPColor;
  const Baseline = inNode ? require('./baseline.js') : root.DPBaseline;
  const Detect = inNode ? require('./detect.js') : root.DPDetect;

  const ATTR = 'dpOrigStyle';
  const NONE = '__none__';
  // mask and clipPath contents are shapes, not paint: their luminance cuts holes (stripe's knockout Sign in, 4.48).
  const SKIP_SEL = 'img, video, picture, canvas, iframe, svg image, mask, clipPath, head, script, style, noscript, link, meta, template, source, track';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const NOT_PAINTED = 'mask, clipPath';
  const NO_PAINT = new Set(['link', 'script', 'meta', 'title', 'base', 'template']);
  const PSEUDO_STYLE_ID = 'dark-passenger-pseudo';
  // First rule of every pseudo sheet: pseudos of elements being re-read never transition (4.104).
  const HOLD_RULE = '[data-dp-hold]::before,[data-dp-hold]::after,[data-dp-hold]::placeholder{transition:none !important}';
  // Colors of ::before/::after/::placeholder: a fixed sheet with one rule per pseudo and property. An
  // element names the rules it needs in data-dp-id and has the colors inline, in custom properties.
  // One rule per element made every pass rewrite the sheet, and that restyles the whole page (notion.com:
  // ~400 ms per pass on a slow CPU, 4.111).
  const PSEUDO_PROPS = ['background-color', 'background-image', 'color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'background-size', 'background-position', 'content'];
  const pseudoToken = (pseudo, prop) => pseudo[2] + PSEUDO_PROPS.indexOf(prop); // '::before', 'color' -> 'b2'
  // NOT_ID: the weight of an id, so a page's own `.icon-x::before{color:... !important}` loses (lenovo.com, 4.140).
  const NOT_ID = '#dark-passenger-none';
  const PSEUDO_CSS = HOLD_RULE + '\n' + ['::before', '::after', '::placeholder'].flatMap((ps) => PSEUDO_PROPS.map((prop) => {
    const k = pseudoToken(ps, prop);
    return `[data-dp-id~="${k}"]:not(${NOT_ID})${ps}{${prop}:var(--dp-${k}) !important}`;
  })).join('\n') +
    // A component's own `::slotted(h2){color:... !important}` beats even our inline color on the page's <h2> (ns.nl's
    // tile titles, 4.172): answered from inside the component.
    `\n::slotted([data-dp-id~="s2"]:not(${NOT_ID})){color:var(--dp-s2) !important}`;
  const slottedForce = new WeakMap(); // shadow root -> { n, yes }: sheets seen, does one force a color on slotted elements
  /** Does a sheet of this shadow root set an !important color with ::slotted()? */
  function forcesSlotted(root) {
    let sheets = [];
    try { sheets = Array.from(root.styleSheets).concat(Array.from(root.adoptedStyleSheets || [])); } catch (e) { /* what is there */ }
    const known = slottedForce.get(root);
    if (known && known.n === sheets.length) return known.yes;
    const yes = sheets.some((sh) => {
      try {
        return Array.from(sh.cssRules).some((q) => q.selectorText && q.selectorText.includes('::slotted(') && !q.selectorText.includes('data-dp-id') &&
          q.style.getPropertyPriority('color') === 'important');
      } catch (e) { return false; }
    });
    slottedForce.set(root, { n: sheets.length, yes });
    return yes;
  }
  const hasPseudoId = (el) => el.hasAttribute('data-dp-id') || el.hasAttribute('data-dp-hold');
  const SIDES = ['top', 'right', 'bottom', 'left'];
  const EARLY_STYLE_ID = 'dark-passenger-style';
  const HOLD_STYLE_ID = 'dark-passenger-hold'; // content.js: transitions off until settled
  const READ_ATTR = 'data-dp-read'; // themed while the page was unsettled: the blanket no longer covers it
  const SETTLED_ATTR = 'data-dp-settled'; // set by content.js once the anti-flash blanket can go

  // ---- current map function (baseline unless a learned mapping is set) ----
  let currentMapFn = null;
  let currentLabel = 'baseline';

  function setMapFn(fn, label) {
    currentMapFn = fn || null;
    currentLabel = fn ? label || 'baseline' : 'baseline';
  }

  function getMapFn() {
    return currentMapFn;
  }

  // ---- per-document state (one document per content script) ----
  const states = new WeakMap();

  function getState(doc) {
    let st = states.get(doc);
    if (!st) {
      st = {
        effBg: new WeakMap(), // element -> effective (mapped) background context
        written: new WeakMap(), // element -> Map(prop -> value we wrote inline)
        siteInline: new WeakMap(), // element -> Map(prop -> [value, priority] the page had inline there)
        after: new WeakMap(), // element -> its style attribute right after we wrote
        imgRun: false, // a picture check is scheduled
        imgQueue: [], // loaded pictures waiting for the next batch check (4.104)
        shownColor: new WeakMap(), // element -> the text color it shows with our theme (written or inherited)
        cache: new Map(),
        cacheMap: null,
        htmlDone: false,
        iconSeen: new WeakSet(),
        photos: new Set(), // big pictures waiting to be read in idle time (4.148)
        photoRun: false,
        onPseudoFace: new WeakSet(), // labels on a button face painted by a ::before/::after
        bgPics: new WeakSet(), // elements read with a url() background (for applyBgLogos)
        bgQueue: [], // the new ones of these, for queueBgLogos
        sprites: new Map(), // address of an external <use> picture -> { els } while it loads, then { dark } (darkSpriteUse)
        lightLogos: new Set(), // changed logos with light parts, looked at again when the bar under them is read (madeForDark)
        keptLabels: new Map(), // kept button -> its label color, until the pass is written (holdKeptLabels)
        lateMedia: new WeakMap(), // picture still loading -> texts drawn over it (readWhenLoaded)
        pseudoPics: new Map(), // picture of a ::before/::after -> { els } while it loads, then { copy } (pseudoPicture)
        origBg: new WeakMap(), // element -> original opaque background luminance, or null
        origBgCss: new WeakMap(), // element -> original computed background-color (4.19 highlights)
        seeThrough: false, // a frame inside a page we themed: a canvas the site left see-through stays so (4.125)
        canvasClear: '', // the color-scheme html got to keep it see-through ('' = we paint the canvas)
        origCanvas: null, // original canvas luminance (html transparent), read before our early style
        hosts: new Set(), // custom elements without a shadow root yet (lateShadowHosts)
        shadowRoots: new Set(), // open shadow roots found so far (their content is themed too)
        textColor: new WeakMap(), // element -> original computed text color (to see what children inherit)
        bodyText: new WeakMap(), // element -> is (or inherits) paragraph text
        faces: new WeakMap(), // box that paints a button from under its label -> its mapped color (4.113)
        stateColors: null,
        stateBig: new Map(), // state rule selector -> its element is bigger than a button (4.118)
        keptOnMedia: new WeakSet(), // texts on a photo that keep the site's color
        photoText: new Set(), // texts kept for a photo behind them, until one look at them on the screen (watchPhotoText)
        photoSeen: new WeakSet(),
        paleText: new Set(), // white text read on a light page that was still loading (readPaleText)
        keptCta: new WeakSet(), // bright accent buttons kept as they are, with their content (4.44)
      };
      states.set(doc, st);
    }
    return st;
  }

  // ---- pure batching helpers ----
  const MAX_BATCH = 1000;

  /** De-duplicate (keeping first-seen order) and split into {batch, rest} with batch.length <= max. */
  function splitBatch(items, max = MAX_BATCH) {
    const seen = new Set();
    const uniq = [];
    for (const it of items) {
      if (seen.has(it)) continue;
      seen.add(it);
      uniq.push(it);
    }
    return { batch: uniq.slice(0, max), rest: uniq.slice(max) };
  }

  /**
   * Pure: split queued work into `first` (expanded small roots, processed first) and `carry`
   * (expanded whole-page roots in document order, then the previous carry).
   */
  function prioritize(carry, roots, html, body, expand, ancestors) {
    const whole = roots.filter((r) => r === html || r === body);
    const parts = roots.filter((r) => r !== html && r !== body);
    // A new whole-page re-read goes before what is left of the old one (4.86): the old carry is a
    // tail of the page (no body, no early ancestors); re-reading it first, its elements inherit the
    // stale recolor of ancestors that are not re-read yet and keep it (mailchimp: body's color came
    // with a late stylesheet, the cards below kept the color body had before). The old items are in
    // the new expansion, so after de-duplication everything is read once, parents first.
    // Same for small roots read while a page re-read is still queued (a late sheet recolors body and
    // some cards at once): their ancestors are read first too (the batch is sorted in document order).
    let first = parts.length ? expand(parts) : [];
    if (first.length && ancestors && (whole.length || carry.length)) {
      const up = [];
      for (const r of parts) up.push(...ancestors(r));
      first = up.concat(first);
    }
    return { first, carry: whole.length ? expand(whole).concat(carry) : carry };
  }

  // ---- animations (4.80) ----
  // Inline properties that move or fade an element without changing any color we read. Scripts write
  // them on every frame (stripe.com's logo carousel: transform on a <ul> with 175 descendants).
  const MOTION_DECL = /(^|;)\s*(?:-webkit-|-moz-)?(?:transform(?:-[a-z]+)?|translate|rotate|scale|perspective(?:-origin)?|opacity|top|right|bottom|left|inset(?:-[a-z-]+)?|will-change|offset(?:-[a-z]+)?|clip-path|background-position(?:-[xy])?|stroke-dash(?:offset|array)|transition(?:-[a-z]+)?|animation(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|z-index|aspect-ratio|cursor|pointer-events|user-select)\s*:[^;]*(?=;|$)/gi;

  function withoutMotion(style) {
    return (style || '').replace(MOTION_DECL, '$1').replace(/[;\s]+/g, ' ').trim();
  }

  /** Pure: do two values of a style attribute differ only in properties that move or fade? */
  function isMotionOnly(before, after) {
    return before === after || withoutMotion(before) === withoutMotion(after);
  }

  // A script that stores a measured size on <html> (workspace.google.com: --gws-action-bar-height: 0px) changes no color.
  const SIZE_VAR = /(^|;)\s*--[\w-]+\s*:\s*-?[\d.]+(?:px|r?em|[sld]?v[hw]|m?s)\s*(?=;|$)/gi;
  // Scroll locks and scrollbar measuring (allrecipes.com sets overflow: scroll on <html> for a moment; popups set
  // overflow: hidden and a padding on <body>) only change the layout of the page box.
  const ROOT_LAYOUT_DECL = /(^|;)\s*(?:overflow(?:-[xy])?|overscroll-behavior(?:-[xy])?|scroll-behavior|scrollbar-gutter|(?:scroll-)?padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|(?:min-|max-)?(?:width|height)|position|touch-action|pointer-events|(?:-webkit-|-moz-)?user-select|cursor)\s*:[^;]*(?=;|$)/gi;
  /** Pure: isMotionOnly for the style of <html>/<body>, where any other change re-reads the whole page. */
  function isRootStyleInert(before, after) {
    const rest = (s) => (s || '').replace(SIZE_VAR, '$1').replace(ROOT_LAYOUT_DECL, '$1');
    return isMotionOnly(rest(before), rest(after));
  }

  const NUMBER_VAR = /((?:^|;)\s*--[\w-]+\s*:\s*-?[\d.]+)%?\s*(?=;|$)/g;
  /**
   * Pure: sizes (or plain numbers: a carousel's progress, 0.34, on ikea.com) the element already had stored in custom properties got new values (stripe.com's cards store
   * their offset, --card-shift-x: -4.8px, again and again, each time with 400 elements inside). The first time one
   * is set still counts as a change: the box may have had no size before.
   */
  function isSizeVarUpdate(before, after) {
    before = (before || '').replace(NUMBER_VAR, '$1px');
    after = (after || '').replace(NUMBER_VAR, '$1px');
    const names = (s) => ((s || '').match(SIZE_VAR) || []).map((d) => d.split(':')[0].replace(/[;\s]/g, '')).sort().join();
    const n = names(before);
    const rest = (s) => s.replace(SIZE_VAR, '$1');
    return n !== '' && n === names(after) && isMotionOnly(rest(before), rest(after));
  }

  /** Pure: names of the size (or plain number) custom properties a style change sets for the first time; null when anything else changed too. */
  function firstSizeVars(before, after) {
    before = (before || '').replace(NUMBER_VAR, '$1px');
    after = (after || '').replace(NUMBER_VAR, '$1px');
    const names = (s) => (s.match(SIZE_VAR) || []).map((d) => d.split(':')[0].replace(/[;\s]/g, ''));
    const had = new Set(names(before));
    const has = names(after);
    const rest = (s) => s.replace(SIZE_VAR, '$1');
    if (!isMotionOnly(rest(before), rest(after)) || [...had].some((n) => !has.includes(n))) return null;
    const out = has.filter((n) => !had.has(n));
    return out.length ? out : null;
  }

  /** Pure: what a declaration block does with var(name): '' nothing or only movement, 'use', or 'alias' (stored in another custom property). */
  function varUse(css, name) {
    if (!css || !css.includes(name)) return '';
    const used = (s) => new RegExp('var\\(\\s*' + name + '(?![\\w-])').test(s);
    const left = withoutMotion(css);
    if (!used(left)) return '';
    return left.split(';').some((d) => /^\s*--/.test(d) && used(d)) ? 'alias' : 'use';
  }

  const SHOW_DECL = /(^|;)\s*(?:display|visibility)\s*:[^;]*(?=;|$)/gi;

  /**
   * Pure: a style change that only moves, fades, hides or shows. Frame-by-frame SVG animations
   * (duolingo.com's characters) toggle display on their groups all the time; colors stay the same.
   * Size rules saw a hidden element as 0x0, so the first time it is shown it is still re-read.
   */
  function isShowHide(before, after) {
    return isMotionOnly((before || '').replace(SHOW_DECL, '$1'), (after || '').replace(SHOW_DECL, '$1'));
  }

  // Properties that change no color we read, besides the moving ones of MOTION_DECL.
  const LAYOUT_ONLY = /^(?:margin|transition|animation)(?:-|$)/;
  const motionProps = new Map(); // property name -> it only moves, fades or spaces
  function movesOnly(prop) {
    let is = motionProps.get(prop);
    if (is === undefined) motionProps.set(prop, (is = !prop.startsWith('--') && (LAYOUT_ONLY.test(prop) || withoutMotion(prop + ': 0') === '')));
    return is;
  }
  /**
   * Pure: is the page's own part of an inline style the same before and after? miele.com's animation library reads the
   * whole style attribute, our colors with it, and writes it back on every frame without their !important: each frame
   * had up to 300 elements read again (4.180). before/after: style objects; written: property -> our value;
   * site: property -> [the page's own value we replaced, priority].
   */
  function samePageStyle(before, after, written, site) {
    const own = (style) => {
      const out = [];
      for (let i = 0; i < style.length; i++) {
        const p = style[i];
        if (movesOnly(p)) continue;
        const v = style.getPropertyValue(p);
        if (written.has(p)) {
          if (v === written.get(p)) continue; // ours, or a copy of it
          const was = site && site.get(p);
          if (was && was[0] === v) continue; // the page's own value is back
        }
        out.push(p + ':' + v + '!' + style.getPropertyPriority(p));
      }
      return out.sort().join(';');
    };
    return own(before) === own(after);
  }

  const REPAIRS_MAX = 200; // per element and CHURN_WINDOW_MS: a page that answers each of our writes with its own
  /** For an element whose style the page rewrote without changing its own part: adds our lost colors to `fixes`. false: read it again. */
  function repairStyle(a, el, before, fixes) {
    const st = getState(a.doc);
    const w = st.written.get(el);
    if (!w || !w.size || !el.style || !el.isConnected) return false;
    if (!a.scratch) a.scratch = a.doc.createElement('i');
    a.scratch.style.cssText = before || '';
    const site = st.siteInline.get(el);
    if (!samePageStyle(a.scratch.style, el.style, w, site)) return false;
    const lost = [];
    for (const [p, v] of w) if (el.style.getPropertyValue(p) !== v || el.style.getPropertyPriority(p) !== 'important') lost.push([p, v]);
    if (!lost.length) return true;
    const now = Date.now();
    const c = a.repairs.get(el);
    if (!c || now - c.t >= CHURN_WINDOW_MS) a.repairs.set(el, { t: now, n: 1 });
    else if (++c.n > REPAIRS_MAX) return false;
    fixes.push([el, lost]);
    return true;
  }

  // An element whose class/style keeps changing is re-read at once CHURN_FREE times per window, then
  // once at the end of the window. Our colors stay on it meanwhile, so nothing flashes.
  const CHURN_WINDOW_MS = 1000;
  const CHURN_FREE = 3;

  /** Pure: 0 = re-read now, else how many ms to wait. `seen` maps element -> { t, n }. */
  function churnDelay(seen, el, now) {
    const c = seen.get(el);
    if (!c || now - c.t >= CHURN_WINDOW_MS) {
      seen.set(el, { t: now, n: 1 });
      return 0;
    }
    c.n++;
    return c.n <= CHURN_FREE ? 0 : c.t + CHURN_WINDOW_MS - now;
  }

  /** Add the roots to re-process from MutationRecords: added elements and elements whose class/style changed. */
  function collectFromRecords(records, out, shown) {
    for (const r of records) {
      if (r.type === 'childList') {
        // Clip paths and masks are shapes, not colors we theme: animated SVGs (duolingo.com's
        // characters) add them every frame, which kept the observer busy (4.104).
        // <link>, <script>... paint nothing: ikea.com adds hundreds while scrolling, and each burst cost a
        // whole pass (a loaded sheet is looked at in sheetListener).
        for (const n of Array.from(r.addedNodes || [])) if (n && n.nodeType === 1 && !NO_PAINT.has(n.localName) && !(n.closest && n.closest(NOT_PAINTED))) out.add(n);
      } else if (r.type === 'attributes') {
        const t = r.target;
        if (!t || t.nodeType !== 1 || out.has(t)) continue;
        // The first inline style of an element, and it only moves it: a slider's wrapper with all its slides (specialized.com, 4.180).
        if (r.attributeName === 'style' && r.oldValue === null && isMotionOnly('', t.getAttribute('style'))) continue;
        if (r.attributeName === 'style' && typeof r.oldValue === 'string' && isSizeVarUpdate(r.oldValue, t.getAttribute('style'))) continue;
        if (r.attributeName === 'style' && typeof r.oldValue === 'string' && isShowHide(r.oldValue, t.getAttribute('style'))) {
          if (isMotionOnly(r.oldValue, t.getAttribute('style'))) continue;
          // Frames of an SVG animation (duolingo.com's characters: hundreds of groups shown one after
          // another) were themed with the rest of the picture while hidden; showing one changes no
          // color, and re-reading each frame's subtree kept the page busy for seconds (4.104/4.105).
          if (t.namespaceURI === SVG_NS && t.localName !== 'svg') continue;
          if (shown && (shown.has(t) || !t.getClientRects().length)) continue;
          if (shown) shown.add(t);
        }
        out.add(t);
      }
    }
    return out;
  }

  // ---- observer plumbing (declared early: applyToElements pauses it while writing) ----
  let active = null; // { doc, win, mo, roots:Set, carry:[], scheduled, pausedDepth, waitSince, ... }

  // Components that show their state only by an attribute (Radix, ARIA tabs): the page's rules recolor them by it.
  const STATE_ATTRS = ['aria-selected', 'aria-checked', 'aria-pressed', 'aria-current', 'aria-expanded', 'aria-disabled', 'data-state', 'data-active', 'data-selected', 'data-checked', 'disabled', 'open'];
  const TICK_PART_MAX = 60; // elements inside: a part of a form, not the page
  const STATE_ATTR = new Set(STATE_ATTRS);
  /** A state attribute got another value on a control or another small part of the page. */
  function stateChanged(r) {
    const t = r.target;
    return t.nodeType === 1 && t.localName !== 'html' && t.localName !== 'body' && r.oldValue !== t.getAttribute(r.attributeName) &&
      t.getElementsByTagName('*').length <= TICK_PART_MAX;
  }
  function observeOpts() {
    return { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', ...STATE_ATTRS], attributeOldValue: true };
  }

  function drainRecords() {
    if (!active) return;
    routeRecords(active, active.mo.takeRecords());
    for (const mo of active.shadowMos.values()) routeRecords(active, mo.takeRecords());
  }

  // A class/style change on <html> or <body> means "re-read the whole page" (sites switch themes
  // that way), but pages often toggle several such classes while loading (Wikipedia: 3 times in
  // 2 s, each pass ~2-4 s on a slow CPU). Coalesce them: one full pass after a quiet period.
  const ROOT_QUIET_MS = 600;
  const ROOT_MAX_WAIT_MS = 2500;

  function routeRecords(a, records) {
    const rest = [];
    let idx;
    const getIdx = () => (idx === undefined ? (idx = classIndexFor(a)) : idx);
    for (const r of records) {
      // A script opens a closed box we left alone: themed in the next frame, before it is painted (4.111).
      const closed = r.type === 'attributes' && a.parked.get(r.target);
      if (closed && closed.els && r.target.checkVisibility()) a.roots.add(closed.box);
      if (r.type === 'attributes' && r.attributeName === 'class' && classChangeInert(r, getIdx)) continue; // 4.104
      if (r.type === 'attributes' && STATE_ATTR.has(r.attributeName) && !stateChanged(r)) continue;
      const t = r.target;
      if (r.type === 'attributes' && t && (t === a.doc.documentElement || t === a.doc.body)) {
        if (r.attributeName === 'class') {
          const esc = a.win.CSS && a.win.CSS.escape ? (c) => a.win.CSS.escape(c) : null;
          const now = t.getAttribute('class');
          const idx = esc ? classIndexFor(a, true) : null; // ikea.com: js-focus-visible set while its sheets arrive (4.111)
          const targets = idx && !classAttrFlips(idx, r.oldValue, now) ? rootClassTargets(a.doc, idx, changedClasses(r.oldValue, now), esc) : null;
          if (targets) for (const el of targets) a.roots.add(el);
          else markRootDirty(a);
        } else if (r.attributeName !== 'style' || !isRootStyleInert(r.oldValue, t.getAttribute('style'))) markRootDirty(a);
      } else {
        const targets = wrapperClassTargets(a, r);
        if (targets) for (const el of targets) a.roots.add(el);
        else rest.push(r);
      }
    }
    lateStyles(a, rest);
    const added = new Set();
    const changed = [];
    const varsOf = new Map(); // record -> size variables it sets for the first time
    for (const r of rest) {
      if (r.type !== 'attributes' || r.attributeName !== 'style' || !r.target || r.target.nodeType !== 1) continue;
      const vars = firstSizeVars(r.oldValue, r.target.getAttribute('style'));
      if (vars) varsOf.set(r, vars);
    }
    // Many small boxes at once cost as much as a big one (stripe.com's cards: 38 boxes, 536 elements read again, 4.104).
    const many = varsOf.size > 0 && subtreesReach(new Set(Array.from(varsOf.keys(), (r) => r.target)), BIG_SUBTREE);
    const allVars = many ? new Set([].concat(...varsOf.values())) : null;
    const kept = new Map(); // element -> its style is as we left it, but for movement and our colors (first record: the state we knew)
    const fixes = [];
    for (const r of rest) {
      if (r.type === 'attributes') {
        if (r.attributeName === 'style' && r.target && r.target.nodeType === 1) {
          if (!kept.has(r.target)) kept.set(r.target, repairStyle(a, r.target, r.oldValue, fixes));
          if (kept.get(r.target)) continue;
        }
        const vars = many ? varsOf.get(r) : null;
        const targets = vars && sizeVarTargets(a, r.target, vars, allVars);
        if (targets) for (const el of targets) added.add(el);
        else changed.push(r);
      } else collectFromRecords([r], added);
    }
    for (const el of added) a.roots.add(el);
    const now = Date.now();
    for (const el of collectFromRecords(changed, new Set(), a.shown)) {
      if (a.roots.has(el)) continue;
      const wait = churnDelay(a.churn, el, now);
      if (!wait) a.roots.add(el);
      else postpone(a, el, wait);
    }
    if (fixes.length) withPaused(() => { for (const [el, lost] of fixes) for (const [p, v] of lost) el.style.setProperty(p, v, 'important'); });
  }

  /**
   * A class change on an element that holds much of the page (nationalgeographic.com puts its breakpoint classes on
   * one wrapper after load: 2112 elements read again, 4.104): the elements to read again, null for all in it.
   */
  function wrapperClassTargets(a, r) {
    const t = r.target;
    if (r.type !== 'attributes' || r.attributeName !== 'class' || !t || t.nodeType !== 1 || !t.isConnected || t.getRootNode() !== a.doc) return null;
    if (a.roots.has(t) || !getState(a.doc).effBg.has(t) || !subtreesReach([t], BIG_SUBTREE)) return null;
    const idx = classIndexFor(a, true);
    const now = t.getAttribute('class');
    if (!idx || !(a.win.CSS && a.win.CSS.escape) || classAttrFlips(idx, r.oldValue, now)) return null;
    return rootClassTargets(a.doc, idx, changedClasses(r.oldValue, now), (c) => a.win.CSS.escape(c), t);
  }

  /**
   * Notes <style> elements a script added or rewrote after we began to read: they fire no `load` we listen to, so what
   * they recolor stayed as it was read before (wikihow.com's banner, white on every later visit, 4.177). A page that
   * keeps writing styles is looked at like any element that keeps changing.
   */
  function lateStyles(a, records) {
    if (!getState(a.doc).htmlDone) return; // nothing is read yet
    let found = false;
    for (const el of addedStyles(records)) {
      if (el.id && el.id.startsWith('dark-passenger')) continue; // ours
      a.styles.add(el);
      found = true;
    }
    if (!found || a.stylesTimer) return;
    const read = () => {
      a.stylesTimer = 0;
      if (active !== a) return;
      const styles = Array.from(a.styles).filter((s) => s.isConnected && s.sheet && sheetApplies(a.win, s));
      a.styles.clear();
      for (const s of styles) queueSheetTargets(a, s.sheet);
      if (a.roots.size || a.doubt.size || a.unsure) scheduleFlush();
    };
    const wait = churnDelay(a.churn, a, Date.now());
    if (wait) a.stylesTimer = a.win.setTimeout(read, wait);
    else read();
  }

  /** Pure: the <style> elements of the page itself (not of a shadow root) that records add, or put text in. */
  function addedStyles(records) {
    const out = new Set();
    for (const r of records) {
      if (r.type !== 'childList' || !r.addedNodes || !r.addedNodes.length) continue;
      const t = r.target;
      if (t && t.localName === 'style') out.add(t);
      else for (const n of Array.from(r.addedNodes)) {
        if (n && n.localName === 'style') out.add(n);
        else if (n && n.getElementsByTagName) for (const s of Array.from(n.getElementsByTagName('style'))) out.add(s);
      }
    }
    return Array.from(out).filter((s) => s.getRootNode && s.getRootNode() === s.ownerDocument);
  }

  /** Queues what a sheet that arrived late can recolor; the whole page when we can't tell. Returns the targets, null = all. */
  function queueSheetTargets(a, sheet) {
    const targets = sheetTargets(a.doc, sheet);
    // Unreadable (cross-origin) sheets arrive in bursts while a page loads its chunks
    // (duolingo.com: 7 whole-page re-reads): the first one re-reads at once, the rest of the
    // burst once, after they settle (4.104).
    if (targets === null) {
      const now = Date.now();
      if (now - a.lastSheetBody > ROOT_MAX_WAIT_MS) {
        a.lastSheetBody = now;
        if (sheet && !isBlind(readableSheet(sheet))) a.roots.add(a.doc.body);
        else a.unsure = true;
      } else markRootDirty(a);
    } else {
      // Many sites write part of a style file into the page and load the whole file later: the same rules again.
      const set = targets.length && subtreesReach(targets, BIG_SUBTREE) ? a.doubt : a.roots;
      for (const el of targets) set.add(el);
    }
    return targets;
  }

  function postpone(a, el, wait) {
    a.late.add(el);
    if (a.lateTimer) return;
    a.lateTimer = a.win.setTimeout(() => {
      a.lateTimer = 0;
      if (active !== a) return;
      for (const e of a.late) if (e.isConnected) a.roots.add(e);
      a.late.clear();
      if (a.roots.size) scheduleFlush();
    }, wait);
  }

  function markRootDirty(a) {
    const now = Date.now();
    if (!a.rootDirtySince) a.rootDirtySince = now;
    if (a.rootTimer) a.win.clearTimeout(a.rootTimer);
    const wait = Math.max(0, Math.min(ROOT_QUIET_MS, a.rootDirtySince + ROOT_MAX_WAIT_MS - now));
    a.rootTimer = a.win.setTimeout(() => {
      a.rootTimer = 0;
      a.rootDirtySince = 0;
      if (active !== a || !a.doc.body) return;
      a.unsure = true;
      scheduleFlush();
    }, wait);
  }

  /** Pure: which elements a change of these mapping keys ('text|r,g,b,a') reaches, by their recorded colors. */
  function recolorTest(keys, found) {
    const text = new Set(), bg = new Set();
    const known = found && new Set(found.filter((k) => /^(text|link)\|/.test(k)).map((k) => k.split('|')[1]));
    for (const k of keys) {
      const [role, light] = k.split('|');
      if (role === 'bg') bg.add(light);
      else if (role !== 'border') text.add(light);
    }
    const seen = new Map(); // css color -> 'r,g,b,a'
    const lightOf = (css) => {
      let l = seen.get(css);
      if (l === undefined) {
        const c = Color.parse(css);
        seen.set(css, (l = c ? [c.r, c.g, c.b, c.a === undefined ? 1 : Math.round(c.a * 1000) / 1000].join(',') : ''));
      }
      return l;
    };
    /** 'tree': its background changes, which its content depends on; 'own': the element alone; '': not touched. */
    return (textCss, bgCss, written) => {
      if (bgCss && bg.has(lightOf(bgCss))) return 'tree';
      if (textCss && text.has(lightOf(textCss))) return 'own';
      // A text color the page no longer has: it was restyled since we read it (khanacademy.org, 73 elements).
      if (textCss && known && !known.has(lightOf(textCss))) return 'own';
      // Borders, shadows, drawings: their original colors are not recorded.
      if (written) for (const p of written.keys()) if (p !== 'color' && p !== 'background-color') return 'own';
      return '';
    };
  }

  /**
   * The map function changed for these colors only (theme learned again, `found` = all colors it has now): read again
   * just the elements that use them.
   * coursera.org and airbnb.com read the whole page twice for 1 and 4 new colors (4.111).
   */
  function recolor(doc, keys, found) {
    const a = active;
    if (!a || a.doc !== doc) return;
    const st = getState(doc);
    const reach = recolorTest(keys, found);
    const own = [];
    for (const root of [doc, ...st.shadowRoots]) {
      for (const el of Array.from(root.querySelectorAll('*'))) {
        const hit = reach(st.textColor.get(el), st.origBgCss.get(el), st.written.get(el)) || (hasPseudoId(el) ? 'own' : '');
        if (hit === 'tree') a.roots.add(el);
        else if (hit) own.push(el);
      }
    }
    a.carry = a.carry.concat(own);
    if (a.carry.length || a.roots.size) scheduleFlush();
  }

  function observeAll(a) {
    a.mo.observe(a.doc.documentElement, observeOpts());
    for (const [root, mo] of a.shadowMos) mo.observe(root, observeOpts());
  }

  /** Remember an open shadow root; when the observer runs, watch it too (own observer, same callback). */
  function registerShadow(doc, sr) {
    getState(doc).shadowRoots.add(sr);
    const a = active;
    if (!a || a.doc !== doc || a.shadowMos.has(sr)) return;
    const mo = new a.win.MutationObserver(a.onRecords);
    a.shadowMos.set(sr, mo);
    if (a.pausedDepth === 0) mo.observe(sr, observeOpts()); // else resumed by withPaused
  }

  /**
   * Append the content of open shadow roots (recursively) after the given elements.
   * Roots seen for the first time are registered (and observed); known ones are not re-queued.
   */
  function withShadows(doc, list) {
    const st = getState(doc);
    const out = list.slice();
    for (let i = 0; i < out.length; i++) {
      const sr = out[i].shadowRoot;
      if (!sr && st.hosts.size < HOSTS_MAX && /-/.test(out[i].localName || '') && !st.hosts.has(out[i])) {
        st.hosts.add(out[i]);
        if (active && active.doc === doc) watchHosts(active, true);
      }
      if (!sr || st.shadowRoots.has(sr)) continue;
      registerShadow(doc, sr);
      for (const d of Array.from(sr.querySelectorAll('*'))) out.push(d);
    }
    return out;
  }

  // A component's script can attach the shadow root long after we saw its element, and that is no DOM
  // change (bcr.ro's cookie dialog stayed white, 4.133): look again a few times, less and less often.
  const HOSTS_MAX = 500;
  const HOST_CHECK_MS = [300, 700, 1500, 3000, 6000, 12000];
  /** The hosts that have an open root by now; those and the removed ones leave the set. Unit-tested. */
  function lateShadowHosts(hosts) {
    const found = [];
    for (const el of Array.from(hosts)) {
      if (el.isConnected && !el.shadowRoot) continue;
      hosts.delete(el);
      if (el.isConnected) found.push(el);
    }
    return found;
  }
  function watchHosts(a, restart) {
    if (restart) a.hostStep = 0;
    const { hosts } = getState(a.doc);
    if (a.hostTimer || !hosts.size || a.hostStep >= HOST_CHECK_MS.length) return;
    a.hostTimer = a.win.setTimeout(() => {
      a.hostTimer = 0;
      if (active !== a) return;
      const found = lateShadowHosts(hosts);
      for (const el of found) a.roots.add(el);
      if (found.length) scheduleFlush();
      watchHosts(a);
    }, HOST_CHECK_MS[a.hostStep++]);
  }

  /** Run fn with the observer disconnected so our own writes never come back as mutations. */
  function withPaused(fn) {
    if (!active || active.pausedDepth > 0) return fn();
    drainRecords();
    const a = active;
    a.mo.disconnect();
    for (const mo of a.shadowMos.values()) mo.disconnect();
    a.pausedDepth++;
    try {
      return fn();
    } finally {
      a.pausedDepth--;
      if (active === a && a.pausedDepth === 0) observeAll(a);
    }
  }

  // Stop the color transitions of one element for the time of a pass. A site can set its own transition inline
  // (haba-play.com's arrow: all 200ms): it is held back too, else the read gets our color, still fading out, for the
  // site's, and the element is left without a color of ours.
  function freezeColors(el, value, frozen) {
    const own = el.style.getPropertyValue('transition-property');
    frozen.set(el, own ? [own, el.style.getPropertyPriority('transition-property')] : null);
    el.style.setProperty('transition-property', value, 'important');
  }
  function unfreezeColors(el, own) {
    if (own) el.style.setProperty('transition-property', own[0], own[1]);
    else el.style.removeProperty('transition-property');
  }

  // Elements whose own style we saved ourselves. Pages also copy elements with our colors and our marks on them
  // (muuto.com puts a copy in place of each section on later visits, sliders repeat their slides): the copy's dark
  // color was then taken for the page's own and mapped once more, a dark green came out lighter.
  const marked = new WeakSet();
  function markOrig(el) {
    if (el.dataset[ATTR] === undefined) el.dataset[ATTR] = el.hasAttribute('style') ? el.getAttribute('style') : NONE;
    marked.add(el);
  }
  const isCopy = (el) => !!el.hasAttribute && el.hasAttribute('data-dp-orig-style') && !marked.has(el);

  /** Pure: did we write this value (only color properties; a picture we drew stays, like in the element it was copied from)? */
  function isCopiedColor(prop, value, priority, own) {
    if (priority !== 'important' || own === value) return false;
    if (prop === 'background-image') return /gradient\(/.test(value) && !/url\(/.test(value);
    return /(^|-)color$|^(fill|stroke|box-shadow|text-shadow)$|^--dp-/.test(prop);
  }
  function dropCopiedColors(el) {
    if (el.tagName === 'IMG') { marked.add(el); return; } // its picture was drawn for the dark page already
    const orig = el.dataset[ATTR];
    const own = el.ownerDocument.createElement('i').style;
    if (orig !== NONE) own.cssText = orig;
    for (const p of Array.from(el.style)) {
      const was = own.getPropertyValue(p);
      if (!isCopiedColor(p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p), was)) continue;
      if (was) el.style.setProperty(p, was, own.getPropertyPriority(p));
      else el.style.removeProperty(p);
    }
    for (const a of ['data-dp-id', 'data-dp-hold']) el.removeAttribute(a);
    if (el.getAttribute('style') === '') el.removeAttribute('style');
    const bg = el.style.getPropertyValue('background-image');
    if (bg && bg !== own.getPropertyValue('background-image')) { marked.add(el); ownBg.add(el); } else delete el.dataset[ATTR];
  }

  // Undo our own inline writes on one element, keeping any style the page set meanwhile.
  function restoreOwn(st, el) {
    const w = st.written.get(el);
    if (!w) { if (isCopy(el)) dropCopiedColors(el); return; }
    const orig = el.dataset[ATTR];
    const site = st.siteInline.get(el);
    if (orig !== undefined && orig !== NONE && st.after.get(el) === el.getAttribute('style')) {
      el.setAttribute('style', orig); // the page didn't touch it since
    } else {
      for (const [prop, val] of w) {
        if (el.style.getPropertyValue(prop) !== val) continue;
        el.style.removeProperty(prop);
        // Give the page its own inline value back (airbnb.com's icons: stroke: currentcolor, 4.73).
        const own = site && site.get(prop);
        if (own) el.style.setProperty(prop, own[0], own[1]);
      }
    }
    st.siteInline.delete(el);
    st.after.delete(el);
    const cur = el.getAttribute('style');
    if (cur !== null && cur.trim() === '') el.removeAttribute('style');
    if (!keepsOwnBg(el)) delete el.dataset[ATTR];
    st.written.delete(el);
  }

  // Elements whose background image our logo/icon/texture rules replaced (they write outside the
  // batch's own bookkeeping): while that write is there, the saved page style must stay, or turning
  // the theme off would leave the recolored copy behind (4.87).
  const ownBg = new WeakSet();
  const flipped = new WeakSet(); // the same for a site filter we switched off (4.143)
  function keepsOwnBg(el) {
    return (ownBg.has(el) && el.style.getPropertyValue('background-image') !== '') || (flipped.has(el) && el.style.getPropertyValue('filter') !== '');
  }

  // Parent element, crossing a shadow root boundary to its host.
  function parentOf(el) {
    if (el.parentElement) return el.parentElement;
    return shadowHost(el.getRootNode ? el.getRootNode() : null);
  }

  /**
   * The element a shadow root belongs to, else null. Pure, unit-tested. The root of a removed piece of page is its top
   * element, and a link has a `host` of its own, the site's name as text: garmin.com removes links while it starts, that
   * text got into the queue, sorting it failed, and everything that waited was never themed (white header, 4.167).
   */
  function shadowHost(root) {
    return root && root.nodeType === 11 && root.host ? root.host : null;
  }

  // The page's own text color of an element. When the element is re-read while its parent still
  // carries our recolor (partial re-read: added child, late stylesheet, class change), an inherited
  // color is OUR mapped value; mapping it again drifts (task 4.6). In that case the element
  // inherits, so its original is the parent's recorded original. In a full pass parents are
  // restored first, so the parent's current color equals its recorded one and nothing changes.
  function originalTextColor(st, win, pEl, css) {
    if (!pEl) return css;
    const rec = st.textColor.get(pEl);
    if (rec === undefined || rec === css) return css;
    // The parent's current color differs from its recorded original only because of our styles
    // (its own or inherited from further up); a child showing exactly that color inherits it.
    return win.getComputedStyle(pEl).color === css ? rec : css;
  }

  // Effective background for `el`'s parent: nearest ancestor with a cached value, else
  // computed by walking ancestors' computed backgrounds (mapped).
  function parentBg(st, win, el, map, defaultBg) {
    const chain = [];
    let p = parentOf(el);
    while (p && !st.effBg.has(p)) {
      chain.push(p);
      p = parentOf(p);
    }
    let eff = p ? st.effBg.get(p) : defaultBg;
    for (let i = chain.length - 1; i >= 0; i--) {
      const a = chain[i];
      const bg = Color.parse(win.getComputedStyle(a).backgroundColor);
      if (bg && bg.a > 0) {
        const m = map('bg', bg, {});
        if (m && (m.a === undefined ? 1 : m.a) > 0.5) eff = m;
      }
      st.effBg.set(a, eff);
    }
    return eff;
  }

  /** True when the computed style animates some property (any non-zero transition duration). */
  function hasTransition(cs) {
    const d = cs.transitionDuration;
    return !!d && /[1-9]/.test(d);
  }

  /**
   * Take the elements of a pass out of the anti-flash blanket for good: this pass reads and themes them.
   * Switching the whole sheet off and on restyled every element of the page twice per pass, ~40% of the first
   * theming on wikipedia.org and notion.com (4.104). Only elements whose parent is out already can go, or they
   * would inherit the blanket's text color. <html> has no text color there; its own rule is off only during the
   * read (themePass puts it back). False: some could not, switch the sheet off for this pass. Unit-tested.
   */
  function leaveBlanket(elements, html) {
    let all = true;
    // A drawing in a closed menu is read while the menu itself waits until it opens (parkBoxes): what is not shown
    // can leave the blanket unread, it is themed before its first paint.
    const outOrHidden = (p) => {
      const up = [];
      for (let q = p; q && q !== html && !q.hasAttribute(READ_ATTR); q = parentOf(q)) {
        if (typeof q.checkVisibility !== 'function' || q.checkVisibility()) return false;
        up.push(q);
      }
      for (const q of up) q.setAttribute(READ_ATTR, '');
      return true;
    };
    const leave = (el) => {
      const p = el === html ? null : parentOf(el);
      if (p && !outOrHidden(p)) all = false;
      else if (!el.hasAttribute(READ_ATTR)) el.setAttribute(READ_ATTR, '');
    };
    for (const el of elements) if (el.isConnected && el.hasAttribute) leave(el);
    // A button is read together with its content, which may be in the next batch.
    const last = elements[elements.length - 1];
    const btn = last && last.isConnected && last.closest && last.closest('a, button, [role="button"]');
    if (btn) for (const el of Array.from(btn.querySelectorAll('*'))) leave(el);
    return all;
  }

  /** Run read() with our early (anti-flash) style switched off. */
  function readWithoutEarly(doc, read) {
    const early = doc.getElementById(EARLY_STYLE_ID);
    const prev = early ? early.media : '';
    if (early && prev !== 'not all') early.media = 'not all';
    try {
      return read();
    } finally {
      if (early && prev !== 'not all') early.media = prev;
    }
  }

  // Our early style forces html background and color-scheme; read html's original values with it off.
  /**
   * A dialog laid over the whole page in a frame (cookie consent on w3schools.com, livescience.com) leaves its canvas
   * see-through. The browser keeps it so only when the frame's root has the color-scheme of the <iframe> around it,
   * which is what prefers-color-scheme says inside the frame. Returns that scheme, '' when the canvas has a color.
   */
  function clearCanvasScheme(win, htmlBg, bodyBg, image) {
    const clear = (c) => !c || c.a === 0;
    if (!clear(htmlBg) || !clear(bodyBg) || (image && image !== 'none')) return '';
    return win.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  /** The page around this frame is themed by us: a see-through canvas may stay see-through (4.125). */
  function keepCanvasClear(doc) {
    const st = getState(doc);
    if (st.seeThrough || !active || active.doc !== doc) return;
    st.seeThrough = true;
    active.roots.add(doc.documentElement);
    scheduleFlush();
  }

  function readHtmlOriginal(doc, win) {
    const html = doc.documentElement;
    const early = html.hasAttribute(READ_ATTR) ? null : doc.getElementById(EARLY_STYLE_ID);
    const prev = early ? early.media : '';
    if (early && prev !== 'not all') early.media = 'not all';
    try {
      const bgCss = win.getComputedStyle(html).backgroundColor;
      return {
        bgCss,
        lum: Detect.opaqueLum(bgCss),
        canvas: Detect.canvasLum(doc, win),
      };
    } finally {
      if (early && prev !== 'not all') early.media = prev;
    }
  }

  /**
   * Current original background luminance of `els` (Map el -> lum|null): our early style and our
   * inline backgrounds off, transitions frozen, one batch. Detection needs this because the first
   * read of an element is often at document_start, before the page's stylesheets (4.27).
   */
  function freshOrigLums(doc, win, els) {
    const out = new Map();
    withPaused(() => withoutTransitions(doc, win, () => {
      const early = doc.getElementById(EARLY_STYLE_ID);
      const prev = early ? early.media : '';
      if (early && prev !== 'not all') early.media = 'not all';
      const saved = [];
      for (const el of els) {
        if (!el || !el.style) continue;
        for (const prop of ['background-color', 'background-image']) {
          const v = el.style.getPropertyValue(prop);
          if (!v) continue;
          saved.push([el, prop, v, el.style.getPropertyPriority(prop)]);
          el.style.removeProperty(prop);
        }
      }
      try {
        for (const el of els) if (el) out.set(el, Detect.opaqueLum(win.getComputedStyle(el).backgroundColor));
      } finally {
        for (const [el, prop, v, prio] of saved) el.style.setProperty(prop, v, prio);
        if (early && prev !== 'not all') early.media = prev;
      }
    }));
    return out;
  }

  /**
   * Run fn (synchronous, read only) with our cover off once for everything it reads. On a first visit the page is judged
   * and then learned: each lifted the cover alone, two more restyles of the whole page (4.164).
   */
  function readUncovered(doc, win, fn) {
    return withPaused(() => withoutTransitions(doc, win, () => readWithoutEarly(doc, fn)));
  }

  /** Canvas luminance as the page itself sets it (our early style and inline color-scheme off). */
  function pageCanvasLum(doc, win) {
    return withPaused(() => {
      const html = doc.documentElement;
      const early = doc.getElementById(EARLY_STYLE_ID);
      const prev = early ? early.media : '';
      const val = html.style.getPropertyValue('color-scheme');
      const prio = html.style.getPropertyPriority('color-scheme');
      if (early && prev !== 'not all') early.media = 'not all';
      if (val) html.style.removeProperty('color-scheme');
      try {
        return Detect.canvasLum(doc, win);
      } finally {
        if (val) html.style.setProperty('color-scheme', val, prio);
        if (early && prev !== 'not all') early.media = prev;
      }
    });
  }

  /**
   * The page's look before theming (same verdict as DPDetect.pageLooksDark on the unthemed page),
   * from original backgrounds recorded in the read pass; elements not read yet are read now.
   * Returns {dark, luminance}.
   */
  function originalLook(doc, win) {
    // Learn-first visits detect with only the blanket in the page: read the page without it (4.30).
    return readWithoutEarly(doc, () => originalLookNow(doc, win));
  }

  function originalLookNow(doc, win) {
    const st = getState(doc);
    const html = doc.documentElement;
    if (!html) return Detect.luminanceFromSamples([1]);
    // The canvas read at document_start misses a later <meta name=color-scheme> (danluu.com is
    // dark through it alone): read it again now, without our own color-scheme on <html>.
    st.origCanvas = pageCanvasLum(doc, win);
    const pts = Detect.gridPoints({ width: win.innerWidth, height: win.innerHeight });
    const chains = pts.map(([x, y]) => {
      const chain = [];
      for (let cur = doc.elementFromPoint(x, y) || html; cur && cur.nodeType === 1; cur = cur.parentElement) chain.push(cur);
      return chain;
    });
    // Elements were usually first read at document_start, before the page's stylesheets (MDN:
    // html transparent then, dark later; Wikipedia's containers white): read them again now.
    const fresh = freshOrigLums(doc, win, new Set([html, doc.body, ...chains.flat()]));
    for (const [el, lum] of fresh) st.origBg.set(el, lum);
    const samples = chains.map((chain) => {
      for (const cur of chain) {
        const lum = st.origBg.get(cur);
        if (lum !== null && lum !== undefined && !(cur === chain[0] && Detect.isDimmer(cur, win))) return lum;
      }
      return st.origCanvas;
    });
    const look = Detect.luminanceFromSamples(samples);
    if (!look.dark) return look;
    // Dark first screen: check the rest of the page too (light sections below a dark hero).
    const lumOf = (el) => (Detect.isDimmer(el, win) ? null : st.origBg.has(el) ? st.origBg.get(el) : Detect.opaqueLum(win.getComputedStyle(el).backgroundColor));
    // Outside every box the canvas shows: html's bg, else body's (it propagates), else the canvas.
    let fallback = lumOf(html);
    if ((fallback === null || fallback === undefined) && doc.body) fallback = lumOf(doc.body);
    if (fallback === null || fallback === undefined) fallback = st.origCanvas;
    return Detect.combineLook(look, Detect.pageWideLook(doc, win, lumOf, fallback));
  }

  const NOT_BODY_TAGS = /^(a|button|h[1-6]|label|input|select|textarea|option|small|code|pre|kbd|samp|time|figcaption|caption|th|nav|header|footer)$/;
  const BODY_MIN_CHARS = 40;

  /** Paragraph-like text: normal size and weight, not a control/heading/link, at least ~a line of its own text. */
  function isBodyText(el, cs) {
    if (NOT_BODY_TAGS.test(el.localName || '')) return false;
    const fs = parseFloat(cs.fontSize) || 16;
    if (fs < 14 || fs >= 24 || (parseInt(cs.fontWeight, 10) || 400) >= 600) return false;
    let n = 0;
    for (const c of Array.from(el.childNodes || [])) if (c.nodeType === 3) n += c.nodeValue.trim().length;
    return n >= BODY_MIN_CHARS;
  }

  /** An inline link inside paragraph text reads as part of that text: it gets the paragraph's contrast target. */
  function isInlineBodyLink(el, cs, parentIsBody) {
    return !!parentIsBody && /^a$/.test(el.localName || '') && cs.display === 'inline';
  }

  /**
   * Theme `elements` (parents should come before children). Read pass first (computed styles,
   * including ::before/::after), then one write pass. Returns stats for this call.
   */
  // A huge multicolor SVG (duolingo.com's animated characters: Lottie draws every frame up front,
  // up to ~12k nodes per animation, 4.104/4.105) is kept as designed as one picture: reading each of its
  // nodes cost seconds per animation, and its colored parts are kept anyway (4.31).
  const ARTWORK_MIN_NODES = 400;
  const ARTWORK_SAMPLE = 200;
  const bigArtworks = new WeakMap(); // svg -> boolean, decided once it has ARTWORK_MIN_NODES nodes
  // Animated drawings made by the Lottie player count from this size: its shapes get their colors only
  // when their part of the animation starts, so judging them one by one gave one character several
  // treatments, changing on scroll (duolingo.com, 4.110).
  const ANIMATED_MIN_NODES = 40;
  const ANIMATED_MAX_TRIES = 10; // "not multicolor" looks with the same colored parts; more of them start over
  const animatedTries = new WeakMap(); // svg -> { n: colored parts, tries }

  function isAnimatedDrawing(svg) {
    return !!svg.querySelector && !!svg.querySelector(':scope > defs > clipPath[id^="__lottie_element"]');
  }

  /** True when `svg` is a huge multicolor drawing: its inside is not themed node by node. */
  function isBigArtwork(svg, win) {
    let v = bigArtworks.get(svg);
    if (v !== undefined) return v;
    // Still small: not decided yet. Lottie builds an animation over several tasks, and the first
    // records arrive while the svg has only a few nodes (a cached 'no' kept 11k nodes in passes).
    const all = svg.getElementsByTagName ? svg.getElementsByTagName('*') : null;
    const size = all ? all.length : 0;
    if (size < ANIMATED_MIN_NODES) return false;
    const animated = isAnimatedDrawing(svg);
    let shapes = null;
    if (animated) {
      shapes = svg.querySelectorAll('[fill], [stroke]'); // parts not played yet have no color
      const count = shapes.length;
      const t = animatedTries.get(svg);
      if (t && t.n === count && t.tries >= ANIMATED_MAX_TRIES) return false;
      animatedTries.set(svg, { n: count, tries: t && t.n === count ? t.tries + 1 : 1 });
    } else if (size < ARTWORK_MIN_NODES) return false;
    {
      const fills = [];
      const strokes = [];
      // Spread over the whole drawing, outside clip paths and masks: Lottie puts hundreds of
      // black clip shapes first, which read as a black-only drawing.
      if (!shapes) shapes = svg.querySelectorAll('path, rect, circle, ellipse, polygon');
      const step = Math.max(1, Math.floor(shapes.length / (2 * ARTWORK_SAMPLE)));
      let n = 0;
      for (let i = 0; i < shapes.length && n < ARTWORK_SAMPLE; i += step) {
        const s = shapes[i];
        if (s.closest('defs, mask, clipPath')) continue;
        n++;
        const look = win.getComputedStyle(s);
        // The page's own value where there is one: a part seen too early may carry ours (4.110).
        const f = Color.parse((animated && s.getAttribute('fill')) || look.fill);
        if (f && f.a > 0) {
          const o = Color.rgbToOklch(f);
          fills.push({ L: o.l, C: o.c, h: o.h });
        }
        const line = Color.parse((animated && s.getAttribute('stroke')) || look.stroke);
        if (line && line.a > 0) {
          const o = Color.rgbToOklch(line);
          strokes.push({ L: o.l, C: o.c });
          if (animated) fills.push({ L: o.l, C: o.c, h: o.h }); // characters drawn with thick lines
        }
      }
      v = isMulticolorArtwork(fills) && !isBlackAndWhite(fills, strokes);
    }
    if (v || !animated) bigArtworks.set(svg, v);
    return v;
  }

  /** The outermost svg of a node inside a huge multicolor drawing, else null. The svg itself is not "inside". */
  // `memo` (svg -> boolean) spares re-counting a still-growing svg for each of its nodes in one list.
  function insideBigArtwork(el, win, memo) {
    if (!el || el.namespaceURI !== SVG_NS || el.localName === 'svg' || !el.closest) return null;
    let svg = el.closest('svg');
    for (let up = svg && svg.parentElement ? svg.parentElement.closest('svg') : null; up; up = up.parentElement ? up.parentElement.closest('svg') : null) svg = up;
    if (!svg) return null;
    let big = memo ? memo.get(svg) : undefined;
    if (big === undefined) {
      big = isBigArtwork(svg, win);
      if (memo) memo.set(svg, big);
    }
    return big ? svg : null;
  }

  const cleanedArtworks = new WeakSet();

  // `st`: parts themed while the drawing was still being built get their own colors back (4.110).
  function withoutBigArtworks(list, win, st) {
    const memo = new Map();
    const rest = list.filter((el) => !insideBigArtwork(el, win, memo));
    for (const [svg, big] of memo) {
      if (!big || cleanedArtworks.has(svg)) continue;
      cleanedArtworks.add(svg);
      withPaused(() => {
        for (const el of svg.getElementsByTagName('*')) if (st.written.has(el)) restoreOwn(st, el);
      });
    }
    return rest;
  }

  function applyToElements(doc, win, elements, mapFn) {
    elements = withoutBigArtworks(elements, win, getState(doc));
    const map = mapFn || currentMapFn || Baseline.mapColor;
    const t0 = Date.now();
    const html = doc.documentElement;
    const body = doc.body;
    const st = getState(doc);
    if (st.cacheMap !== map) {
      st.cache = new Map();
      st.cacheMap = map;
    }
    const cache = st.cache;
    const mapCached = (role, css, parsed, bg, body) => {
      const bgCss = bg ? Color.toCss(bg) : '';
      const key = role + '|' + css + '|' + bgCss + (body ? '|B' + (body === 'hl' ? 'H' : '') : '');
      let v = cache.get(key);
      if (!v) {
        v = map(role, parsed, body ? { bg, body: true, hl: body === 'hl' } : { bg });
        cache.set(key, Color.toCss(v) === css ? { same: true, css } : { same: false, css: Color.toCss(v) });
        v = cache.get(key);
      }
      return v;
    };

    const defaultBg = map('bg', { r: 255, g: 255, b: 255, a: 1 }, {});
    const jobs = [];
    const jobOf = new Map(); // element -> its writes array in jobs
    const stacks = []; // text drawn with a contrast blend over a copy of itself (4.47)
    const pseudoJobs = [];
    const flips = new Set(); // boxes the site inverts although they are dark inside (4.143)
    const flipSeen = new Map();
    const keeps = []; // kept buttons, marked for the state rules below (4.106)
    let bgImagesRemoved = 0;
    let gradientsMapped = 0;
    // Size rules use the tab's viewport: a widget in a small same-origin iframe (who.int's donate
    // button, 129x56) is not a big surface of its own frame.
    let vw = win.innerWidth || 0;
    let vh = win.innerHeight || 0;
    try {
      if (win.top && win.top !== win) { vw = Math.max(vw, win.top.innerWidth || 0); vh = Math.max(vh, win.top.innerHeight || 0); }
    } catch (e) { /* cross-origin frame: keep its own size */ }
    // A small labeled accent button keeps more of its own color than the shared mapping (4.36).
    const heldFor = new Map(); // colors -> the held color, '' when nothing is held
    const liftIfButton = (el, light, lightCss, m, labelCss, around) => {
      if (!vw || !vh) return m;
      if (labelCss) { // the same few colors on every element: remembered (4.159)
        const key = lightCss + '|' + m.css + '|' + labelCss;
        let held = heldFor.get(key);
        if (held === undefined) {
          const lighter = Color.parse(m.css);
          const h = lighter ? holdForLabel(light, lighter, Color.parse(labelCss)) : lighter;
          heldFor.set(key, (held = h === lighter ? '' : Color.toCss(h)));
        }
        if (held && isSmallLabeled(el, vw, vh)) return { same: false, css: held };
      }
      if (Color.rgbToOklch(light).c < BTN_MIN_C) {
        // A strong black or white button that would melt into the page now (4.113, sanity.io).
        if (!around || light.a < 1 || !(isButtonEl(el) || (el.parentElement && isButtonEl(el.parentElement)))) return m;
        const mp = Color.parse(m.css);
        if (!mp || Color.contrast(mp, around) >= PLAIN_BTN_MIN_CONTRAST || !isSmallLabeled(el, vw, vh)) return m;
        const out = liftPlainButton(light, originalParentBg(st, win, el), mp, around);
        return out === mp ? m : { same: false, css: Color.toCss(out) };
      }
      const mp = Color.parse(m.css);
      const label = Color.parse(labelCss);
      if (!mp || !label || !isSmallLabeled(el, vw, vh)) return m;
      const out = liftAccentButton(light, mp, label);
      if (out === mp) return m;
      const css = Color.toCss(out);
      return { same: css === lightCss, css };
    };
    // Big media boxes of this document (read once per pass), for the text halo above (4.47a).
    let media = null;
    let mediaBoxes = null; // [picture, its box], read once per pass for both rules below (sanity.io: 17 passes, 4.104)
    const boxesOfMedia = () => mediaBoxes || (mediaBoxes = Array.from(doc.querySelectorAll('canvas, video, img')).slice(0, 300).map((m) => [m, m.getBoundingClientRect()]));
    const meets = (r, b) => !!b && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
    const overMedia = (el) => {
      if (!media) {
        media = [];
        const minArea = HALO_MEDIA_AREA * (vw || 1280) * (vh || 800);
        for (const [m, r] of boxesOfMedia()) {
          if (r.width * r.height >= minArea) media.push([m, r, hiderOf(m, win)]);
        }
      }
      if (!media.length) return false;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      return media.some(([m, b, hider]) => !el.contains(m) && (!hider || hider.contains(el)) && meets(r, b) && meets(r, shownBox(m, el, win, b)) && !cutOffFrom(el, m, win, b));
    };
    // Same, but only media that can show behind the text: an opaque panel between them (stripe.com's
    // checkout mock-up on a photo) hides it, and a halo there costs paint time for nothing (4.80).
    const bareOverMedia = (el) => {
      if (!overMedia(el)) return false;
      const r = el.getBoundingClientRect();
      const under = media.filter(([m, b, hider]) => !el.contains(m) && (!hider || hider.contains(el)) && meets(r, b) && meets(r, shownBox(m, el, win, b)) && !cutOffFrom(el, m, win, b)).map(([m]) => m);
      for (let p = el; p && p !== body && under.length; p = p.parentElement) {
        for (let i = under.length - 1; i >= 0; i--) if (p.contains(under[i])) return true; // nothing opaque up to here
        const pb = Color.parse(win.getComputedStyle(p).backgroundColor);
        if (pb && pb.a >= 0.9) return false;
      }
      return true;
    };
    // Text drawn straight on a photo (edX's dark headline on its light hero photo, 4.59): the photo is
    // left as is, so the designer's text color still fits it. True when the text box lies inside a
    // big img/video, nothing opaque sits between them, and the image is opaque under the text
    // (a transparent PNG overlay would show our dark page there instead).
    const mediaAlpha = new Map(); // img -> 32x32 RGBA sample, or null when unreadable
    // Pictures down to card size count here (lego.com's 155x218 category cards with the label
    // drawn on the picture, 4.85): the opaque-under-the-text check below keeps it precise.
    let cardMedia = null;
    // A light veil drawn as a gradient, which we turn dark (polimi.it's menu and headline, 4.166; a box beside the text
    // on uffizi.it, 4.170).
    const veiled = (p, pcs, r) => {
      const img = pcs.backgroundImage || '';
      const veil = img.includes('gradient(') ? gradientAt(img, p.getBoundingClientRect(), r) || weakestStop(img) : null;
      if (!veil || !(veil.a > 0.3)) return false;
      const w = st.written.get(p);
      return !!(w && w.has('background-image')) || Color.rgbToOklch(veil).l >= VEIL_LIGHT_L;
    };
    // A panel drawn as a ::before/::after that fills the box, under its texts (rosendahl.com's 80% white one on a photo).
    const panels = new Map(); // element -> true/false
    const panelOf = (p, r) => {
      if (!panels.has(p)) {
        panels.set(p, ['::before', '::after'].some((which) => {
          const ps = win.getComputedStyle(p, which);
          if (ps.content === 'none' || ps.position !== 'absolute' || !isUnderPanel(which, ps.zIndex)) return false;
          const c = Color.parse(ps.backgroundColor);
          return !!c && c.a * parseFloat(ps.opacity) > 0.3 && parseFloat(ps.width) >= p.clientWidth - 2 && parseFloat(ps.height) >= p.clientHeight - 2;
        }));
      }
      if (!panels.get(p)) return false;
      const b = p.getBoundingClientRect();
      return r.left >= b.left - 2 && r.right <= b.right + 2 && r.top >= b.top - 2 && r.bottom <= b.bottom + 2;
    };
    // `ownBg`: the background of el itself does not count as a card between it and the photo.
    const onOpaqueMedia = (el, ownBg) => {
      if (!cardMedia) {
        cardMedia = [];
        const minArea = CARD_MEDIA_AREA * (vw || 1280) * (vh || 800);
        for (const [m, b] of boxesOfMedia()) {
          if (m.localName !== 'canvas' && b.width >= CARD_MEDIA_MIN && b.height >= CARD_MEDIA_MIN && b.width * b.height >= minArea) cardMedia.push([m, b, hiderOf(m, win)]);
        }
      }
      if (!cardMedia.length) return false;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const hit = cardMedia.find(([m, b, hider]) => r.top >= b.top - 2 && r.bottom <= b.bottom + 2 && r.left >= b.left - 2 && r.right <= b.right + 2 &&
        !el.contains(m) && (!hider || hider.contains(el)) && meets(r, shownBox(m, el, win, b)) && !cutOffFrom(el, m, win, b));
      if (!hit) return false;
      const [m, b] = hit;
      for (let p = el; p && p !== body && !p.contains(m); p = p.parentElement) {
        const pcs = win.getComputedStyle(p);
        const pb = Color.parse(pcs.backgroundColor);
        if (pb && pb.a > 0.3 && !(ownBg && p === el)) return false; // a card or scrim between text and photo
        if (veiled(p, pcs, r) || plateBefore(p, r, win, veiled) || panelOf(p, r)) return false;
      }
      if (m.localName === 'video') return true;
      let data = mediaAlpha.get(m);
      if (data === undefined) {
        data = null;
        try {
          if (m.complete && m.naturalWidth > 0) {
            const c = doc.createElement('canvas');
            c.width = 32;
            c.height = 32;
            const x = c.getContext('2d');
            x.drawImage(m, 0, 0, 32, 32);
            data = x.getImageData(0, 0, 32, 32).data;
          }
        } catch (e) { data = null; } // cross-origin: unknown, so not kept
        if (!data && m.complete && m.naturalWidth > 0 && isJpegUrl(m.currentSrc || m.src)) data = 'opaque';
        mediaAlpha.set(m, data);
      }
      if (!data && !(m.complete && m.naturalWidth > 0)) readWhenLoaded(doc, st, m, el);
      if (data === 'opaque') return true;
      return !!data && opaqueShare(data, 32, 32, [(r.left - b.left) / b.width, (r.top - b.top) / b.height, (r.right - b.left) / b.width, (r.bottom - b.top) / b.height]) >= 0.95;
    };
    // A small drawing straight on a photo keeps its ink, like the text beside it (samsung.com's account icon, 4.136).
    const iconKept = new Map(); // svg root -> true/false
    const iconOnMedia = (el) => {
      if (el.namespaceURI !== SVG_NS) return false;
      let root = el;
      while (root.ownerSVGElement) root = root.ownerSVGElement;
      if (!iconKept.has(root)) {
        const r = root.getBoundingClientRect();
        // ... and so does a wordmark (iittala.com's, 340 px wide on a light film).
        iconKept.set(root, r.width > 0 && (Math.max(r.width, r.height) <= 64 || (r.width <= 480 && r.height <= 120 && r.width >= 1.5 * r.height)) && onOpaqueMedia(root));
      }
      return iconKept.get(root);
    };
    const svgShapes = new Map(); // svg root -> its light/colored shapes (4.31)
    const defaultBgCss = Color.toCss({ r: defaultBg.r, g: defaultBg.g, b: defaultBg.b, a: 1 });
    const stats = { elements: elements.length, overrides: 0, pseudoOverrides: 0, uniqueColors: 0, bgImagesRemoved: 0, gradientsMapped: 0, ms: 0 };
    if (!html) return stats;

    // Switching the blanket off to read would start the page's own transitions (vuejs.org body:
    // background-color .5s) from the blanket color, and that is what we would read (4.35).
    // content.js keeps transitions off (HOLD style) until settled; without it, freeze per pass.
    const unsettled = !html.hasAttribute(SETTLED_ATTR) && !!doc.getElementById(EARLY_STYLE_ID) && !doc.getElementById(HOLD_STYLE_ID);
    return unsettled ? withPaused(() => withFrozenStyles(doc, win, themePass)) : themePass();

    function themePass() {
    return withPaused(() => {
      // Elements we themed before (class/style changed): drop our overrides so we read their real look.
      // CSS transitions (e.g. Bootstrap buttons) would make the computed color report our previous
      // *mapped* value right after removal, which then gets mapped again (colors drift on every
      // re-theme, task 4.12). Freeze transitions on these elements until our new values are in.
      // Only color transitions stop: a slide that has just been told to move must still glide there
      // (mailchimp.com carousel jumped to its last frame, 4.109). Reading the list here, before any
      // write, also starts those movements with the page's own timing.
      const frozen = new Map(); // element -> its own inline transition-property, or null
      const motion = new Map();
      for (const el of elements) {
        // Read before but never written (mailchimp.com's see-through bar): a class that gives it a
        // background fades that in, and the read would get the first, still see-through value (4.116).
        if (!st.written.has(el) && !isCopy(el) && !(st.origBg.has(el) && hasTransition(win.getComputedStyle(el)))) continue;
        const list = win.getComputedStyle(el).transitionProperty;
        const keep = motionOnly(list);
        if (st.written.has(el) || isCopy(el) || keep !== list) motion.set(el, keep);
      }
      for (const el of elements) {
        if (!motion.has(el)) continue;
        restoreOwn(st, el);
        if (el.style && !frozen.has(el)) {
          // Record the page's own style first, so a later revert never keeps our freeze. A recolored
          // background copy still in place is ours, not the page's: its saved style stays (4.87).
          if (!keepsOwnBg(el)) { delete el.dataset[ATTR]; markOrig(el); }
          freezeColors(el, motion.get(el), frozen);
        }
      }

      // Pass 1: read computed styles and decide the new values (no DOM writes).
      // Until the page is settled the anti-flash style also blankets body and every box under it
      // (4.29): read the original look with it switched off (one synchronous task, never painted).
      // Afterwards it still sets color-scheme: dark on <html>; a page that leaves its text color to the
      // browser would then be read as having light text (4.116), so <html> itself is always read without.
      const early = doc.getElementById(EARLY_STYLE_ID);
      // Switching the whole sheet restyles every element, the attribute on <html> only what it inherits (4.104).
      const readsHtml = !!early && elements.includes(html);
      if (readsHtml) html.setAttribute(READ_ATTR, '');
      const out = html.hasAttribute(SETTLED_ATTR) || (!!early && leaveBlanket(elements, html));
      const blanket = out ? null : early;
      const blanketMedia = blanket ? blanket.media : '';
      if (blanket) blanket.media = 'not all';
      // Our own ::before/::after rules would be read back as the page's colors and mapped again
      // (colors drifted on every re-theme, duolingo button 4.36): read with them switched off.
      // Only the elements read now lose our rules: data-dp-id -> data-dp-hold. Disabling the whole
      // sheet restyled the whole page twice per pass (ikea.com: ~0.8 s per 4-element pass at 4x
      // throttling, 4.104). The sheet's HOLD_RULE keeps transitions off on held pseudos, so the read
      // gets the page's color, not a transition from ours (airbnb.com round buttons, 4.73).
      const held = [];
      for (const el of elements) {
        if (!el.isConnected || !el.hasAttribute || !el.hasAttribute('data-dp-id')) continue;
        el.setAttribute('data-dp-hold', el.getAttribute('data-dp-id'));
        el.removeAttribute('data-dp-id');
        held.push(el);
      }
      const pIdx = pseudoIndexFor(doc); // 4.104: skip ::before/::after reads where no rule makes one
      const cIdx = colorRuleIndexFor(doc); // 4.104: no color write on elements that only inherit it
      const notSkipped = new Set();
      try {
        const loose = templatePaint(elements, win);
        for (const el of elements) {
          if (!el.isConnected) continue;
          if (el.closest) {
            // Its parent was checked in this pass: only the element itself is left to test.
            if (el.parentElement && notSkipped.has(el.parentElement) ? el.matches(SKIP_SEL) : el.closest(SKIP_SEL)) continue;
            notSkipped.add(el);
          }
          const cs = win.getComputedStyle(el);
          // html's computed bg is our anti-flash gray while the early style is on: use its original.
          let bgCss = cs.backgroundColor;
          if (el === html) {
            const h = readHtmlOriginal(doc, win); // out of our early rule already
            st.origBg.set(el, h.lum);
            st.origCanvas = h.canvas;
            bgCss = h.bgCss;
          } else if (el === body && early && !out) {
            // The anti-flash style also paints body until the page is settled (4.29).
            bgCss = readWithoutEarly(doc, () => win.getComputedStyle(body).backgroundColor);
            st.origBg.set(el, Detect.opaqueLum(bgCss));
          } else {
            // Re-read while the mouse is on it (scrolling with the pointer on mailchimp.com's bar): that
            // color may be our own hover rule's. The mark turns the rule off for this one read (4.118).
            if (st.stateColors && st.stateColors.has(bgCss) && !el.hasAttribute(KEEP_ATTR)) {
              el.setAttribute(KEEP_ATTR, '');
              bgCss = cs.backgroundColor;
              el.removeAttribute(KEEP_ATTR);
            }
            st.origBg.set(el, Detect.opaqueLum(bgCss));
          }
          st.origBgCss.set(el, bgCss);
          // Inside a kept bright button: keep everything (label, icon, ripple) as the site made it.
          const pEl0 = parentOf(el);
          if (pEl0 && st.keptCta.has(pEl0)) {
            st.keptCta.add(el);
            st.effBg.set(el, st.effBg.get(pEl0));
            continue;
          }
          let bgEff = parentBg(st, win, el, map, defaultBg);
          const around = bgEff; // the ground the element stands on
          const writes = [];
          let onHighlight = false;
          let iconBar = false; // this box is a stroke of an icon: not a surface for what is in it (4.92)

          const bg = Color.parse(bgCss);
          let pseudoFace = null; // the solid ::before/::after under the label of a button with no color of its own
          let faceOf = null; // the box that paints this button, when it is not its own background
          if (el !== html && el !== body && vw && vh) {
            // The button color may be painted by a ::before/::after under the label (duolingo, 4.54).
            let ctaBg = bg && bg.a > 0 ? bg : null;
            if (!ctaBg && el.firstChild && (el.localName === 'a' || el.localName === 'button' || el.getAttribute('role') === 'button') && mayHavePseudoBox(pIdx, el)) {
              for (const pseudo of ['::before', '::after']) {
                const ps = win.getComputedStyle(el, pseudo);
                const pb = ps.content && ps.content !== 'none' && ps.content !== 'normal' &&
                  pseudoPaintsButton(ps, el.getBoundingClientRect()) ? Color.parse(ps.backgroundColor) : null;
                if (pb && pb.a > 0 && !ctaBg) ctaBg = pb;
                if (pb && pb.a === 1) pseudoFace = { bg: pb, css: ps.backgroundColor }; // ::after is drawn over ::before
              }
            }
            // ... or by an empty box under the label (sanity.io, 4.113).
            const face = isButtonEl(el) && el.firstElementChild ? buttonFace(el, win) : null;
            if (face) ctaBg = face.bg;
            const labelCss = ctaBg ? originalTextColor(st, win, pEl0, cs.color) : '';
            const label = ctaBg && Color.parse(labelCss);
            // A see-through button straight on a photo: the photo stays as it is, so the button and its label still fit it
            // (specialized.com's "Shop Gear": gray on gray, 4.173).
            const glass = !!label && ctaBg === bg && bg.a <= GLASS_MAX_ALPHA && isButtonEl(el);
            const bright = !!label && keepsBrightCta(ctaBg, label);
            if ((bright || glass) && isSmallLabeled(el, vw, vh) && (bright || onOpaqueMedia(el, true))) {
              st.keptCta.add(el);
              if (!el.hasAttribute(KEEP_ATTR)) keeps.push(el);
              st.effBg.set(el, ctaBg);
              const kept = [];
              if (face && bg && bg.a > 0) { // seen through the cut corners of that box
                const own = mapCached('bg', bgCss, bg, null);
                if (!own.same) kept.push(['background-color', own.css]);
              }
              // A label color that comes from the parent would follow the parent's new light color
              // (ikea.com: yellow <span> in a plain <a>, 4.120).
              if (pEl0 && st.textColor.get(pEl0) === labelCss) kept.push(['color', labelCss]);
              else st.keptLabels.set(el, labelCss);
              if (kept.length) jobs.push([el, kept]);
              continue;
            }
            if (face) faceOf = face;
          }
          if (bg && bg.a > 0 && isTextClip(cs.backgroundClip)) { // paints the letters, not a surface (4.124)
            const m = mapCached('text', bgCss, bg, bgEff);
            if (!m.same) writes.push(['background-color', m.css]);
          } else if (bg && bg.a > 0 && el !== html && el !== body && isMaskIcon(parseFloat(cs.width), parseFloat(cs.height), cs.maskImage)) {
            iconBar = true; // paints a glyph, not a surface (4.139)
            const m = mapCached('text', bgCss, bg, bgEff);
            if (!m.same) writes.push(['background-color', m.css]);
          } else if (bg && bg.a > 0) {
            let m = mapCached('bg', bgCss, bg, null);
            // A see-through box in the color of its own ground shows nothing on the light page; mapped alone
            // it came out as a gray block (emag.ro's prices: white at 90% on a white card, 4.182). It takes
            // the ground's new color and stays see-through. Not over a picture that stays light (the caption chip on
            // inkscape.org's drawing): there the chip is what makes its text readable.
            if (bg.a < 0.99 && bg.a >= 0.5 && el !== html && el !== body && bgEff && Color.luminance(bgEff) < DARK_GROUND_LUM &&
              sameColor(bg, originalParentBg(st, win, el)) && !overPicture(st, win, el)) {
              const css = Color.toCss({ r: bgEff.r, g: bgEff.g, b: bgEff.b, a: bg.a });
              m = { same: css === bgCss, css };
            } else if (bg.a >= 0.99 && el !== html && el !== body && bgEff && !isButtonEl(el)) {
              const calm = calmTint(bg, () => originalParentBg(st, win, el), Color.parse(m.css), bgEff);
              if (calm) m = { same: false, css: Color.toCss(calm) };
            }
            if (bg.a >= 0.99 && el !== html && el !== body && Color.luminance(bg) < DARK_GROUND_LUM) {
              const f = invertedBox(el, win, flipSeen);
              if (f) flips.add(f);
            }
            const pill = el.parentElement;
            if (pill && pill !== body && bg.a >= 0.9 && !el.firstElementChild && /%|px/.test(cs.borderRadius) && parseFloat(cs.borderRadius) > 0 && !pill.textContent.trim()) {
              const ts = win.getComputedStyle(pill);
              if (isSwitchKnob({ width: cs.width, height: cs.height, radius: cs.borderRadius, bg },
                { width: ts.width, height: ts.height, radius: ts.borderRadius, bg: Color.parse(st.origBgCss.get(pill) || ts.backgroundColor) })) {
                iconBar = true; // not a surface for anything
                m = lightKnob(mapCached('text', bgCss, bg, bgEff), bgCss, bgEff);
              }
            }
            // The see-through black track of a switch (iubenda's consent on guzzini.com) turns light, like such outlines.
            if (!iconBar && bg.a <= 0.5 && el.matches(TICK_SEL)) {
              const face = sheerControlLine(bg, bgEff);
              if (face) m = { same: false, css: Color.toCss(face) };
            }
            const knob = iconBar;
            // A strong face on a span inside a button (ikea.com's "Accept all") is the button, not a highlight.
            const btnFace = knob || !!el.parentElement && isButtonEl(el.parentElement) && Color.contrast(bg, originalParentBg(st, win, el)) >= PLAIN_BTN_LIGHT_CONTRAST;
            if (el !== html && el !== body && !btnFace && /^inline/.test(cs.display) && isTextHighlight({
              tag: el.localName, display: cs.display, textLength: (el.textContent || '').trim().length,
              ownBg: bg, parentBg: originalParentBg(st, win, el),
            })) {
              const mp0 = Color.parse(m.css);
              if (mp0) {
                const sub = Color.toCss(subtleHighlight(mp0, bgEff));
                m = { same: sub === bgCss, css: sub };
                onHighlight = true;
              }
            }
            // A thin box with no text painting its bg is a rule (gnu.org `div.thin`, 2px): keep it gray (4.25).
            // A label nobody can see, written at a size of 0, is no text (the middle line of lmu.de's menu icon, 4.168).
            if (el !== html && el !== body && !el.firstElementChild && (!(el.textContent || '').trim() || parseFloat(cs.fontSize) < 1)) {
              const r = el.getBoundingClientRect();
              if (r.width > 0 && r.height > 0 && Math.min(r.width, r.height) <= 4) {
                const mp0 = Color.parse(m.css);
                const line = mp0 && lineGray(mp0);
                // A short dark bar on a light surface is a stroke of an icon (mediafax.ro's menu
                // button: three 22x3 bars, 4.92): it gets the text color, like a glyph.
                const ground = originalParentBg(st, win, el);
                if (isIconBar(r.width, r.height, bg, ground) || (isPaleBar(r.width, r.height, bg, ground) && hasTwinBar(el, r, cs.backgroundColor, win, st))) {
                  iconBar = true;
                  const t = mapCached('text', bgCss, bg, bgEff);
                  m = { same: t.css === bgCss, css: t.css };
                } else if (line && Math.min(r.width, r.height) <= 3) {
                  const css = Color.toCss(line);
                  m = { same: css === bgCss, css };
                }
              }
            }
            if (el !== html && el !== body && !onHighlight && !knob) {
              const f = st.faces.get(el);
              m = f && f.from === bgCss ? f.m : liftIfButton(el, bg, bgCss, m, cs.color, faceOf ? null : bgEff);
            }
            if (el !== html && el !== body && !onHighlight && !knob && Color.rgbToOklch(bg).l >= 0.8) {
              const mp0 = Color.parse(m.css);
              const fs = mp0 && fieldSurface(mp0, bgEff);
              if (fs && isFieldBox(el)) {
                const css = Color.toCss(fs.bg);
                m = { same: css === bgCss, css };
                // An inset ring, not a border: no layout shift.
                if (parseFloat(cs.borderTopWidth) === 0 && parseFloat(cs.borderBottomWidth) === 0 && cs.boxShadow === 'none') {
                  writes.push(['box-shadow', 'inset 0 0 0 1px ' + Color.toCss(fs.border)]);
                }
              }
            }
            if (!m.same) {
              // On the light page an opaque body color on a transparent html goes to the canvas and
              // body's own box paints nothing, so pictures put behind it with a negative z-index
              // show (worldbank.org hero, 4.88). html gets the mapped color (below); body stays
              // see-through, as on the light page.
              const h = el === body && bg.a >= 0.99 ? Color.parse(st.origBgCss.get(html) || readHtmlOriginal(doc, win).bgCss) : null;
              writes.push(['background-color', h && h.a === 0 && !st.canvasClear ? 'transparent' : m.css]);
            }
            const mp = Color.parse(m.css);
            if (mp && mp.a > 0.5 && !iconBar) bgEff = mp;
          }
          if (faceOf) {
            // The label stands on that box: same color for the text check and for the box itself.
            const m = liftIfButton(el, faceOf.bg, faceOf.css, mapCached('bg', faceOf.css, faceOf.bg, null), cs.color, bgEff);
            st.faces.set(faceOf.el, { from: faceOf.css, m });
            bgEff = Color.parse(m.css) || bgEff;
          }
          let bgWritten = false;
          const img = cs.backgroundImage;
          if (img && img !== 'none') {
            const hasUrl = img.includes('url(');
            // The second case: our copy went with the re-read.
            if (hasUrl && (!st.bgPics.has(el) || bgLogoDone.get(el))) { st.bgPics.add(el); st.bgQueue.push(el); }
            const hasGrad = img.includes('gradient(');
            if (hasGrad && isTextClip(cs.backgroundClip)) {
              // The gradient paints the letters, not a surface (stripe.com's numbers): each stop is a text color.
              const mapped = Color.replaceColors(img, (css) => {
                const c = Color.parse(css);
                return c && c.a > 0 ? mapCached('text', css, c, bgEff).css : css;
              });
              if (mapped !== img) {
                writes.push(['background-image', mapped]);
                gradientsMapped++;
              }
            } else if (hasGrad) {
              // A 1-3 px background-size paints a line (gradient underline): map it like a border.
              const role = isLineSize(cs.backgroundSize) ? 'border' : 'bg';
              let lightest = null;
              let darkest = null;
              let seeThrough = false; // a translucent stop lets the bg color show
              // Near-equal opaque stops on an opaque bg color (python.org buttons: two yellows) follow
              // the bg color's mapping, so a subtle light gradient stays one surface when dark. Each stop keeps its own
              // transparency: the tint over italiarail.com's hero photo had become a solid color.
              const own = Color.parse(bgCss);
              const anchor = role === 'bg' && own && own.a > 0.5 ? evenGradientAnchor(img, own) : null;
              const anchorOut = anchor ? Color.parse(mapCached('bg', bgCss, own, null).css) : null;
              const mapped = Color.replaceColors(img, (css) => {
                const c = Color.parse(css);
                if (!c) return css;
                const out = anchorOut && c.a > 0.5 ? Color.toCss(Object.assign(shiftLike(anchorOut, own, c), { a: c.a })) : mapCached(role, css, c, null).css;
                const oc = Color.parse(out);
                if (!oc || oc.a <= 0.5) seeThrough = true;
                else if (role === 'bg') {
                  if (!lightest || Color.luminance(oc) > Color.luminance(lightest)) lightest = oc;
                  if (!darkest || Color.luminance(oc) < Color.luminance(darkest)) darkest = oc;
                }
                return out;
              });
              // Text on a gradient surface is checked against its worst stop when there is no
              // opaque bg color showing through: the lightest of an all-dark gradient (joshwcomeau footer),
              // the darkest of an even light one (python.org yellow buttons). Mixed gradients
              // (scikit-learn hero, blue to peach) keep the parent bg: no single text color fits.
              if (lightest && (!seeThrough || !((Color.parse(bgCss) || { a: 0 }).a > 0.5))) {
                if (Color.luminance(lightest) <= GRADIENT_DARK_LUM) bgEff = lightest;
                else if (Color.contrast(lightest, darkest) <= GRADIENT_EVEN_CONTRAST) bgEff = darkest;
                // From dark to middle (mariadb.org's hero): made for light text, which keeps its own color there (below).
                else if (bgEff && !seeThrough && isLightTextGradient(lightest, darkest)) bgEff = Object.assign({}, bgEff, { mixed: true });
              }
              if (mapped !== img) {
                writes.push(['background-image', mapped]);
                gradientsMapped++;
              }
            } else if (hasUrl) {
              const isRoot = el === html || el === body;
              const r = isRoot ? null : el.getBoundingClientRect();
              const hasText = !isRoot && (el.textContent || '').trim().length > 0;
              let remove = shouldDropBgImage({
                isRoot,
                repeat: cs.backgroundRepeat,
                size: cs.backgroundSize,
                hasText,
                width: r ? r.width : 0,
                height: r ? r.height : 0,
                vw,
                darkButton: el.localName === 'button' && Color.rgbToOklch(Color.parse(cs.color) || { r: 255, g: 255, b: 255 }).l < 0.55,
              });
              // A page that is itself dark under its picture (edecon.ro: black, with a green pattern all the way
              // down, 4.175) had it made for dark: it stays, unless its pixels turn out to be light.
              const darkRoot = isRoot && !!bg && bg.a > 0.9 && Color.luminance(bg) < DARK_GROUND_LUM;
              if (darkRoot) remove = false;
              // 4.89: on a box with no color of its own, drawn over a dark surface already on the
              // light page (debian.org's wave logo on its dark-blue banner), the picture was made
              // for a dark ground: it stays, like the surface under it.
              // The same on a dark color of its own under light text (zotero.org's hero with its colored icons).
              if (remove && !isRoot && (!bg || bg.a === 0 ? Color.luminance(originalParentBg(st, win, el)) < DARK_GROUND_LUM
                : bg.a > 0.9 && Color.luminance(bg) < DARK_GROUND_LUM && lightTextIn(el, win, st.textColor))) remove = false;
              // 4.101: a wide picture whose text all sits on boxes of their own (inkscape.org's hero
              // slides: a caption chip and link cards) is an illustration, not a texture behind text.
              if (remove && !isRoot && hasText && String(cs.backgroundRepeat).split(',').every((x) => x.trim() === 'no-repeat') &&
                (parseFloat(cs.textIndent) <= -500 || parseFloat(cs.fontSize) === 0 || textOnOwnBoxes(el, win))) remove = false;
              // 4.84: a kept picture behind text may be a washed-out near-white texture (investopedia's
              // sidebar): read it later and drop it if so; once known, every re-theme drops it again.
              const inline = !isRoot && /url\(["']?data:image\/svg/i.test(img);
              const box = inline && { w: r.width, h: r.height, logo: isLogoNamed(el) };
              if (remove && inline && inlineIcons(img, cs, box, null, null) === img) remove = false; // an icon beside a wide text
              if (!remove && !inline && (darkRoot || !isRoot && hasText)) {
                let t = bgTextureDone.get(el);
                if (t && t.strip && t.map !== map) t = undefined; // made with other colors (popup)
                if (t === true) remove = true;
                else if (t && t.svg) {
                  writes.push(['background-image', groundSvgUrl(t.svg, (css, c) => mapCached('bg', css, c, null).css, t.mid)]);
                } else if (t && t.strip) {
                  writes.push(['background-image', Color.cssUrl(t.strip)]);
                } else if (t && t.light) {
                  bgEff = Color.parse(t.light);
                } else if (t === undefined && (isRoot || r.width >= TEXTURE_MIN_BOX && r.height >= TEXTURE_MIN_BOX || mayBeStrip(cs.backgroundRepeat, r.width, r.height) ||
                  (r.width >= TITLE_BAR_MIN_W && r.height >= TITLE_BAR_MIN_H && (hasOwnText(el) || r.height <= TITLE_BAR_MAX_H && !!el.textContent.trim())))) {
                  queueBgTexture(doc, el, cs, (css, c) => mapCached('bg', css, c, null).css);
                }
              }
              if (remove) {
                writes.push(['background-image', 'none']);
                bgImagesRemoved++;
                if (!bg || bg.a === 0) {
                  writes.push(['background-color', defaultBgCss]);
                  bgWritten = true;
                  bgEff = defaultBg;
                }
              } else if (inline && bgEff && Color.rgbToOklch(bgEff).l < 0.5 && !followsCheckbox(el)) {
                const light = inlineIcons(img, cs, box, bgEff, (css, c) => mapCached('text', css, c, bgEff).css);
                if (light) writes.push(['background-image', light]);
              } else if (hasText && r.width >= PICTURE_GROUND_W && r.height >= PICTURE_GROUND_H && bgEff && Color.luminance(bgEff) < DARK_GROUND_LUM) {
                // The picture stays as it is, so white text on it stays white (rhs.org.uk's footer: links on green waves).
                bgEff = Object.assign({}, bgEff, { mixed: true });
              }
            }
          }
          // 4.119: tensorflow.org's white button in an orange band: the label sits on the pseudo, not on the band.
          if (pseudoFace) {
            const m = liftIfButton(el, pseudoFace.bg, pseudoFace.css, mapCached('bg', pseudoFace.css, pseudoFace.bg, null), cs.color);
            bgEff = Color.parse(m.css) || bgEff;
          }
          st.effBg.set(el, bgEff);

          // Long paragraph text gets a higher contrast target (owner decision Q6); children that
          // inherit the color inherit the flag, so a paragraph is never two-toned.
          const pEl = parentOf(el);
          const colorCss = originalTextColor(st, win, pEl, cs.color);
          const inherits = pEl && st.textColor.get(pEl) === colorCss;
          const isBody = isBodyText(el, cs) || (inherits && st.bodyText.get(pEl) === true) || isInlineBodyLink(el, cs, !!pEl && st.bodyText.get(pEl) === true);
          st.textColor.set(el, colorCss);
          st.bodyText.set(el, isBody);
          const addText = (prop, css) => {
            const c = Color.parse(css);
            if (!c || c.a === 0) return;
            // Text on an inline highlight chip gets 7:1 even when colored (4.34: 'more readable').
            const m = mapCached('text', css, c, bgEff, prop === 'color' && (onHighlight ? 'hl' : isBody));
            if (prop === 'color') {
              st.shownColor.set(el, m.css);
              // Inherited and the parent already shows this very color: no write (4.104).
              if (pEl && inherits && st.shownColor.get(pEl) === m.css && colorOnlyInherited(cIdx, el)) return;
            }
            if (!m.same) writes.push([prop, m.css]);
          };
          // Light text over a big photo/video (IKEA's white headline on a sofa photo): the media
          // stays as it is, so the designer's color still fits it; mapping it would only dim it.
          // Wrappers keep it too, or their mapped color would be inherited (sweep 4.57).
          const tc0 = keepsTextOverMedia(Color.parse(colorCss)) ? Color.parse(colorCss) : null;
          // A part of a kept headline without a box of its own is where the headline is (nivea.com, display: contents, 4.178).
          const boxless = !!inherits && st.keptOnMedia.has(pEl) && cs.display === 'contents';
          const ownText = hasOwnText(el);
          // A label on a face painted by its button's ::before is on that face, not on the photo around the button
          // (oceanconservancy.org's "Donate": the face turned dark and the label stayed black).
          const onFace = !!pseudoFace || (pEl && st.onPseudoFace.has(pEl));
          // The chosen half of a two-part switch: its white label lies on a colored pill that slides beside it.
          if (tc0 && ownText && !onFace && (!bg || bg.a === 0) && Color.contrast(tc0, originalParentBg(st, win, el)) < PILL_LABEL_MAX_CONTRAST) {
            const pill = pillUnder(el, win, tc0, (s) => st.origBgCss.get(s));
            if (pill) bgEff = Color.parse(mapCached('bg', pill, Color.parse(pill), null).css) || bgEff;
          }
          if (onFace) st.onPseudoFace.add(el);
          else st.onPseudoFace.delete(el);
          if (!onFace && (boxless || (tc0 && ((bgEff && bgEff.mixed) || overMedia(el))) || (ownText ? onOpaqueMedia(el) : iconOnMedia(el)))) { // text first: the photo check reads the layout (4.104)
            // Written out, so a remapped wrapper's color is not inherited instead.
            writes.push(['color', colorCss]);
            st.keptOnMedia.add(el);
            if (!boxless && !st.photoSeen.has(el) && st.photoText.size < PALE_MAX) st.photoText.add(el);
          } else {
            st.keptOnMedia.delete(el);
            if (tc0 && doc.readyState !== 'complete' && st.paleText.size < PALE_MAX && isPaleOn(tc0, originalParentBg(st, win, el))) st.paleText.add(el);
            if (!loose.has(el) || !loose.get(el).color) addText('color', colorCss);
          }
          // Light text over a big canvas/video/image (stripe.com nav over its hero artwork, 4.47a):
          // the designer made it dark for the bright parts of the artwork. A soft dark halo keeps it
          // readable there and is invisible over the dark page.
          const textShadow = cs.textShadow; // each read crosses into the page: read once (4.104)
          if (ownText && textShadow === 'none') {
            const cw = writes.find((w) => w[0] === 'color');
            const tc = Color.parse(cw ? cw[1] : colorCss);
            const was = Color.parse(colorCss);
            if (!onFace && needsHalo(was, tc) && bareOverMedia(el)) {
              writes.push(['text-shadow', HALO]);
            }
          }
          if (el.namespaceURI === SVG_NS && iconOnMedia(el)) {
            for (const prop of ['fill', 'stroke']) if (Color.parse(cs[prop])) writes.push([prop, cs[prop]]);
          } else if (el.namespaceURI === SVG_NS) {
            // Big filled shapes are scenery (joshwcomeau's clouds blend into the white page below):
            // map their fill like a background so they stay continuous with it (4.23). Icons and
            // glyphs keep the text mapping.
            const from = loose.get(el) || {}; // paint that comes from where the symbol is used
            let shape = false;
            if (/^(path|rect|circle|ellipse|polygon)$/.test(el.localName || '')) {
              const r = el.getBoundingClientRect();
              shape = r.width * r.height >= SVG_SCENERY_AREA * (vw || 1280) * (win.innerHeight || 800);
            }
            if (from.fill) {
              // no write
            } else if (shape) {
              const c = Color.parse(cs.fill);
              if (c && c.a > 0) {
                const m = mapCached('bg', cs.fill, c, null);
                if (!m.same) writes.push(['fill', m.css]);
              }
            } else {
              let how = glyphOnSvgShape(el, win, svgShapes, cs.fill) || isScrimIcon(Color.parse(cs.fill), Color.parse(cs.stroke));
              if (how === 'paper') { // white on a dark button or banner is ink, not paper
                const under = originalParentBg(st, win, el);
                if (under && Color.rgbToOklch(under).l < 0.6) how = false;
              }
              if (how === 'paper') {
                const m = mapCached('bg', cs.fill, Color.parse(cs.fill), null);
                if (!m.same) writes.push(['fill', m.css]);
              } else if (!how) {
                const c = Color.parse(cs.fill);
                const under = c && c.a >= 0.99 && Color.rgbToOklch(c).c >= TONE_MIN_C && bgEff ? originalParentBg(st, win, el) : null;
                if (under && isToneOnTone(c, under)) writes.push(['fill', Color.toCss(shiftLike(bgEff, under, c))]);
                else addText('fill', cs.fill);
              }
            }
            if (!from.stroke) addText('stroke', cs.stroke);
            for (const [name, css] of usePaintVars(el, cs)) addText(name, css);
            if (el.localName === 'use' && cs.filter === 'none' && bgEff && Color.rgbToOklch(bgEff).l < 0.5 && darkSpriteUse(doc, st, el)) writes.push(['filter', SPRITE_LIGHT]);
          }
          // Darkening blend modes make light-on-dark content vanish (stripe's "Global GDP" eyebrow and
          // hairlines use multiply): use their lightening counterparts (4.46).
          const blendMode = cs.mixBlendMode;
          const blend = DARK_BLEND[blendMode];
          if (blend && !isBlendOverlay(el)) writes.push(['mix-blend-mode', blend]);
          let corner = null;
          let lightUnder = null; // the light-page color around this element's border (4.55)
          if (cs.borderWidth !== '0px') for (const side of SIDES) {
            if (!(parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0)) continue;
            const css = cs.getPropertyValue(`border-${side}-color`);
            const c = Color.parse(css);
            if (!c || c.a === 0) continue;
            if (around && around.mixed && keepsTextOverMedia(c)) continue; // the outline of a button on such a gradient
            if (corner === null) corner = isCssCorner(cs) || isCssStroke(cs);
            if (corner) { // a tick or a chevron
              const m = mapCached('text', css, c, bgEff);
              if (!m.same) writes.push([`border-${side}-color`, m.css]);
              continue;
            }
            let m = mapCached('border', css, c, null);
            if (c.a >= 0.99) {
              if (!lightUnder) lightUnder = bg && bg.a >= 0.99 ? bg : originalParentBg(st, win, el);
              if (isIconRing(parseFloat(cs.width), parseFloat(cs.height), cs.borderRadius, c, lightUnder) && !(el.textContent || '').trim()) continue;
              // A border in the very color of the ground around a box without a fill can't be seen (europa.eu's "How do
              // you know?"): it follows the ground instead of becoming a frame.
              // White text on that "white" ground means a picture lies between (eib.org's language button on a photo).
              if (around && around.a >= 0.99 && (!bg || bg.a === 0) && sameRgb(c, lightUnder) &&
                textShowsOn(Color.parse(originalTextColor(st, win, pEl0, cs.color)), lightUnder)) m = { same: false, css: Color.toCss(around) };
              const mp = Color.parse(m.css);
              // Against the same ground as on the light page: its own color, or what is around it (a face painted by a
              // pseudo-element or an inner box is not what the outline stands out from, 4.151).
              const vis = mp && visibleOutline(c, lightUnder, mp, bg && bg.a >= 0.99 ? bgEff : around);
              if (vis) {
                const v = Color.toCss(vis);
                m = { same: v === css, css: v };
              }
            }
            else if (c.a < 0.99 && el.matches(CONTROL_SEL)) {
              const line = sheerControlLine(c, around);
              if (line) m = { same: false, css: Color.toCss(line) };
            }
            if (!m.same) writes.push([`border-${side}-color`, m.css]);
          }
          // Outlines were never themed: wikipedia.org masks a line behind its language button with a
          // 16px white outline (a white frame on the dark page). Thick ones are a fill, thin ones a border.
          const oRole = outlineRole(cs.outlineStyle, cs.outlineWidth);
          if (oRole) {
            const oc = Color.parse(cs.outlineColor);
            if (oc && oc.a > 0) {
              const m = mapCached(oRole, cs.outlineColor, oc, null);
              if (!m.same) writes.push(['outline-color', m.css]);
            }
          }
          for (const [prop, val] of [['text-shadow', textShadow], ['box-shadow', cs.boxShadow]]) {
            if (val === 'none') continue;
            // Halos and fills (Django extends its white column with `-1200px 0 0 0 #fff`) are
            // background; a thin outer box-shadow ring is a border.
            const mapped = mapShadowColors(val, (css, c, layer) =>
              mapCached(prop === 'box-shadow' ? shadowLayerRole(layer) : 'bg', css, c, null).css);
            if (mapped !== val) writes.push([prop, mapped]);
          }
          if (el === html) {
            // Canvas background: html's own color is mapped above; when html is
            // transparent, paint it with the mapped body bg (or the white-page default)
            // so the canvas never stays white even if body propagation misbehaves.
            st.canvasClear = st.seeThrough && !bgWritten ? clearCanvasScheme(win, bg, body ? Color.parse(st.origBgCss.get(body) || win.getComputedStyle(body).backgroundColor) : null, cs.backgroundImage) : '';
            if (st.canvasClear) writes.push(['background-color', 'transparent']);
            else if ((!bg || bg.a === 0) && !bgWritten) {
              const bb = body ? Color.parse(win.getComputedStyle(body).backgroundColor) : null;
              const m = bb && bb.a > 0 ? map('bg', bb, {}) : defaultBg;
              writes.push(['background-color', Color.toCss({ r: m.r, g: m.g, b: m.b, a: 1 })]);
            }
            writes.push(['color-scheme', st.canvasClear || 'dark']);
          }
          if (el === body && st.canvasClear === 'light') writes.push(['color-scheme', 'dark']); // fields and scrollbars
          if (writes.length) { jobs.push([el, writes, hasTransition(cs) ? motionOnly(cs.transitionProperty) : ""]); jobOf.set(el, writes); }
          const into = el.parentElement && el.parentElement.shadowRoot; // not pEl0: that is the host for its inner elements too
          if (into && forcesSlotted(into)) {
            const cw = writes.find((w) => w[0] === 'color');
            if (cw) pseudoJobs.push([el, '::slotted', [['color', cw[1]]]]);
          }
          if (STACK_BLENDS.has(blendMode) && el.parentElement && (el.textContent || '').trim()) stacks.push([el, blendMode]);

          // SVG elements have no ::before/::after boxes (4.104: duolingo's thousands of SVG nodes).
          if (el.namespaceURI !== SVG_NS && (hasPseudoId(el) || mayHavePseudoBox(pIdx, el))) for (const pseudo of ['::before', '::after']) {
            const ps = win.getComputedStyle(el, pseudo);
            const content = ps.content;
            if (!content || content === 'none' || content === 'normal') continue;
            const decls = [];
            let pctx = bgEff;
            const pbgCss = ps.backgroundColor;
            const pbg = Color.parse(pbgCss);
            if (pbg && pbg.a > 0) {
              const glyph = isMaskIcon(parseFloat(ps.width), parseFloat(ps.height), ps.maskImage); // kth.se's menu icons (4.139)
              let m = glyph ? null : liftIfButton(el, pbg, pbgCss, mapCached('bg', pbgCss, pbg, null), cs.color);
              if (glyph || isIconBar(parseFloat(ps.width), parseFloat(ps.height), pbg, bg && bg.a >= 0.99 && !iconBar ? bg : originalParentBg(st, win, el), ps.transform !== 'none' ? 5 : 8)) {
                m = mapCached('text', pbgCss, pbg, bgEff); // a bar of an icon drawn by a pseudo (4.92)
              } else if (content === '""' && pbg.a >= 0.9 && !(el.textContent || '').trim() &&
                isSwitchKnob({ width: ps.width, height: ps.height, radius: ps.borderRadius, bg: pbg }, { width: cs.width, height: cs.height, radius: cs.borderRadius, bg })) {
                const seen = switchTrack(bgEff, st.effBg.get(parentOf(el)));
                if (seen) {
                  if (!jobOf.has(el)) { jobs.push([el, writes, '']); jobOf.set(el, writes); }
                  writes.push(['background-color', Color.toCss(seen)]);
                }
                m = lightKnob(mapCached('text', pbgCss, pbg, bgEff), pbgCss, seen || bgEff);
              } else if (pseudo === '::after' && content === '""' && pbg.a >= 0.9 && parseFloat(ps.width) <= 34 && Color.rgbToOklch(pbg).l >= 0.93) {
                const track = win.getComputedStyle(el, '::before'); // Bootstrap 4: both parts are pseudo-elements of the label
                const tbg = track.content === '""' && Color.parse(track.backgroundColor);
                if (tbg && isSwitchKnob({ width: ps.width, height: ps.height, radius: ps.borderRadius, bg: pbg }, { width: track.width, height: track.height, radius: track.borderRadius, bg: tbg })) {
                  m = lightKnob(mapCached('text', pbgCss, pbg, bgEff), pbgCss, bgEff);
                }
              }
              if (!m.same) decls.push(['background-color', m.css]);
              const mp = Color.parse(m.css);
              if (mp && mp.a > 0.5 && !glyph) pctx = mp;
            }
            const pimg = ps.backgroundImage;
            if (pimg && pimg.includes('gradient(')) {
              // e.g. white fade overlays: ::after { background: linear-gradient(transparent, #fff) }
              const mapped = Color.replaceColors(pimg, (css) => {
                const c = Color.parse(css);
                return c ? mapCached('bg', css, c, null).css : css;
              });
              if (mapped !== pimg) decls.push(['background-image', mapped]);
            } else if (pimg && pimg.startsWith('url(') && pctx && Color.rgbToOklch(pctx).l < 0.5) {
              const inline = /^url\(["']?data:image\/svg/i.test(pimg);
              const light = inline && !followsCheckbox(el) &&
                inlineIcons(pimg, ps, { w: parseFloat(ps.width), h: parseFloat(ps.height), logo: isLogoNamed(el) }, pctx, (css, c) => mapCached('text', css, c, pctx).css);
              if (light) decls.push(['background-image', light]);
              const copy = !inline && pseudoPicture(doc, st, el, ps);
              if (copy) {
                decls.push(['background-image', Color.cssUrl(copy.url)]);
                if (copy.crop) decls.push(['background-size', copy.crop], ['background-position', '0px 0px']);
                else if (/^auto( auto)?$/.test(String(ps.backgroundSize).trim())) decls.push(['background-size', copy.nw + 'px ' + copy.nh + 'px']);
              }
            }
            // A picture as the content itself (nordsee.com's menu arrows).
            if (/^url\("[^"]*"\)$/.test(content) && pctx && Color.rgbToOklch(pctx).l < 0.5 && !followsCheckbox(el)) {
              const value = contentPicture(doc, st, el, content);
              const light = value && inlineIcons(value, { backgroundSize: 'auto', backgroundRepeat: 'no-repeat' }, { w: INLINE_ICON_MAX, h: INLINE_ICON_MAX }, pctx,
                (css, c) => mapCached('text', css, c, pctx).css);
              if (light) decls.push(['content', light]);
            }
            const pcolCss = ps.color === cs.color ? colorCss : ps.color;
            const pcol = Color.parse(pcolCss);
            if (pcol && pcol.a > 0) {
              // An empty pseudo (content "") shows no text: its color only paints currentColor
              // borders/shadows (duolingo button's 3D edge), so it is a decoration, not text (4.36).
              const m = content === '""' ? mapCached('border', pcolCss, pcol, null) : mapCached('text', pcolCss, pcol, pctx);
              if (!m.same) decls.push(['color', m.css]);
            }
            if (ps.borderWidth !== '0px') for (const side of SIDES) {
              if (!(parseFloat(ps.getPropertyValue(`border-${side}-width`)) > 0)) continue;
              const css = ps.getPropertyValue(`border-${side}-color`);
              const c = Color.parse(css);
              if (!c || c.a === 0) continue;
              // An arrow drawn with borders (0x0 box, the other sides see-through) is a glyph (vatican.va, 4.146).
              const arrow = isCssTriangle(ps) || isCssCorner(ps);
              const m = arrow ? mapCached('text', css, c, pctx) : mapCached('border', css, c, null);
              if (!m.same) decls.push([`border-${side}-color`, m.css]);
            }
            if (decls.length || hasPseudoId(el)) pseudoJobs.push([el, pseudo, decls]);
          }
          if ((el.localName === 'input' || el.localName === 'textarea') && el.placeholder) {
            // ::placeholder keeps its own color (django's dark green on our dark input, 4.43):
            // map it as text on the input's mapped background.
            const pp = win.getComputedStyle(el, '::placeholder');
            const pc = Color.parse(pp.color);
            if (pc && pc.a > 0) {
              const m = mapCached('text', pp.color, pc, bgEff);
              const decls = m.same ? [] : [['color', m.css]];
              if (decls.length || hasPseudoId(el)) pseudoJobs.push([el, '::placeholder', decls]);
            }
          }
        }
      } finally {
        if (blanket) blanket.media = blanketMedia;
        if (readsHtml) html.removeAttribute(READ_ATTR);
        for (const el of held) el.setAttribute('data-dp-id', el.getAttribute('data-dp-hold')); // hold stays until committed
      }

      // Stacked text copies (4.47, stripe.com hero): an overlay copy with hard-light/overlay over a
      // plain copy of the same text blends to a third color (yellow + 50% blue -> gray on white).
      // Mapped one by one they give a new color (green). Element by element (both copies have the
      // same tree), the overlay gets the mapped light-page blend and a normal blend mode, and the
      // copy below goes transparent where the overlay paints.
      for (const [top, mode] of stacks) {
        const text = top.textContent.trim();
        const under = Array.from(top.parentElement.children).find((b) => b !== top && b.textContent.trim() === text && st.textColor.has(b));
        if (!under) continue;
        const tl = [top, ...top.querySelectorAll('*')];
        const ul = [under, ...under.querySelectorAll('*')];
        if (tl.length !== ul.length) continue;
        const pageLight = originalParentBg(st, win, top);
        const setProp = (el, prop, value) => {
          let w = jobOf.get(el);
          if (!w) { w = []; jobs.push([el, w, false]); jobOf.set(el, w); }
          const i = w.findIndex((x) => x[0] === prop);
          if (i >= 0) w[i] = [prop, value]; else w.push([prop, value]);
        };
        const page = mapCached('bg', Color.toCss(pageLight), pageLight, null);
        const inked = []; // [top element, its twin below, the two-tone colors or null]
        let twoTone = overMedia(top);
        for (let i = 0; i < tl.length; i++) {
          const tc = Color.parse(st.textColor.get(tl[i]) || '');
          const uc = Color.parse(st.textColor.get(ul[i]) || '');
          if (!tc || tc.a === 0 || !uc) { // the overlay paints nothing here: the copy below shows
            if (uc && uc.a > 0) twoTone = false;
            continue;
          }
          const backdrop = blendStack(pageLight, uc, 'normal'); // the copy's color over the light page
          const blended = blendStack(backdrop, tc, mode);
          const m = mapCached('text', Color.toCss(blended), blended, st.effBg.get(under) || defaultBg, false);
          setProp(tl[i], 'color', m.css);
          setProp(ul[i], 'color', 'transparent');
          const ink = twoToneInk(Color.parse(m.css), Color.parse(page.css));
          if (ink) inked.push([tl[i], ul[i], ink]); else twoTone = false;
        }
        // Over artwork (a canvas/video under the copies), the light page tinted the text with the
        // art's colors. 'luminosity' keeps our light gray on the dark page and takes the art's hue
        // where it crosses it (owner on stripe.com: "keep that text design with the color", 4.51).
        // On a dark neutral page the two copies can do better: light text on the page, deep blue text
        // over the bright art, like the light design (4.72). See twoToneInk.
        if (twoTone && inked.length) {
          for (const [t, u, ink] of inked) {
            setProp(u, 'color', ink.below);
            setProp(t, 'color', ink.above);
            setProp(u, 'text-shadow', 'none');
            setProp(t, 'text-shadow', 'none');
          }
          const tcs = win.getComputedStyle(top);
          if (win.getComputedStyle(under).position === 'static') setProp(under, 'position', 'relative');
          if (tcs.position !== 'static') setProp(under, 'z-index', tcs.zIndex); // above the artwork too
          setProp(under, 'mix-blend-mode', 'color-dodge');
          setProp(top, 'mix-blend-mode', 'difference');
        } else if (overMedia(top)) {
          setProp(top, 'mix-blend-mode', 'luminosity');
          if (!(jobOf.get(top) || []).some((w) => w[0] === 'text-shadow')) setProp(top, 'text-shadow', HALO);
        } else {
          setProp(top, 'mix-blend-mode', 'normal');
        }
      }

      let pseudoOverrides = 0;
      const pseudoIds = new Map(); // element -> its data-dp-id
      for (const [el, pseudo, decls] of pseudoJobs) {
        // Every value is validated before it becomes CSS text; a bad one drops the pseudo's colors (6.9).
        if (!decls.length || !decls.every(([p, v]) => (/^(?:content|background-(?:image|size|position))$/.test(p) ? Color.safeCssValue(v) : Color.safeCssColor(v)) !== null)) continue;
        let w = jobOf.get(el);
        if (!w) { w = []; jobs.push([el, w, false]); jobOf.set(el, w); }
        for (const [p, v] of decls) {
          const k = pseudoToken(pseudo, p);
          w.push([`--dp-${k}`, v]);
          pseudoIds.set(el, pseudoIds.has(el) ? `${pseudoIds.get(el)} ${k}` : k);
        }
        pseudoOverrides += decls.length;
        const rn = el.getRootNode ? el.getRootNode() : null;
        const box = pseudo === '::slotted' ? el.parentElement && el.parentElement.shadowRoot : shadowHost(rn) ? rn : html; // document styles don't reach into shadow trees
        if (box && !(box === html ? doc : box).getElementById(PSEUDO_STYLE_ID)) {
          const ps = doc.createElement('style');
          ps.id = PSEUDO_STYLE_ID;
          ps.textContent = PSEUDO_CSS;
          box.appendChild(ps);
        }
      }

      // Pass 2: write.
      let overrides = 0;
      for (const [el, writes, animated] of jobs) {
        markOrig(el);
        // Pass 1 just computed its original (light) colors: with a transition, writing ours would
        // animate light -> dark in front of the reader (vuejs.org buttons). Freeze it like re-themes.
        if (animated && !frozen.has(el)) freezeColors(el, animated, frozen);
        let w = st.written.get(el);
        if (!w) {
          w = new Map();
          st.written.set(el, w);
        }
        let site = st.siteInline.get(el);
        for (const [prop, value] of writes) {
          const own = w.has(prop) ? '' : el.style.getPropertyValue(prop);
          if (own) {
            if (!site) st.siteInline.set(el, (site = new Map()));
            site.set(prop, [own, el.style.getPropertyPriority(prop)]);
          }
          el.style.setProperty(prop, value, 'important');
          w.set(prop, el.style.getPropertyValue(prop));
          if (!prop.startsWith('--')) overrides++; // pseudo colors are counted apart
        }
      }
      for (const [el, ids] of pseudoIds) if (el.getAttribute('data-dp-id') !== ids) el.setAttribute('data-dp-id', ids);
      for (const el of held) if (!pseudoIds.has(el)) el.removeAttribute('data-dp-id'); // its colors went with the old inline style
      if (html.getAttribute('data-dp-applied') !== currentLabel) html.setAttribute('data-dp-applied', currentLabel);
      // Commit the new values (elements and pseudos) with transitions still off, in ONE style flush,
      // then give the page its transitions back.
      for (const el of held) win.getComputedStyle(el, '::before').color;
      for (const el of frozen.keys()) win.getComputedStyle(el).backgroundColor;
      // Kept labels and light logos are read again with the new values. With nothing frozen there was no style flush so
      // far, and asking for one here cost duolingo.com 170 ms: they wait for the flush of the next frame, before it is drawn (4.159).
      const flushed = frozen.size || held.length || typeof win.requestAnimationFrame !== 'function';
      const movedLabels = flushed && st.keptLabels.size ? readKeptLabels(win, st) : null; // same style flush
      for (const el of held) el.removeAttribute('data-dp-hold');
      if (frozen.size) {
        for (const [el, own] of frozen) {
          unfreezeColors(el, own);
          if (el.getAttribute('style') !== null && el.getAttribute('style').trim() === '') el.removeAttribute('style');
          if (!st.written.has(el) && !keepsOwnBg(el)) delete el.dataset[ATTR];
        }
      }
      for (const el of flips) {
        markOrig(el);
        el.style.setProperty('filter', 'none', 'important');
        flipped.add(el);
      }
      for (const [el] of jobs) st.after.set(el, el.getAttribute('style'));
      for (const el of keeps) el.setAttribute(KEEP_ATTR, '');
      if (movedLabels) holdKeptLabels(st, movedLabels);
      if (flushed && st.lightLogos.size) freeDarkBarLogos(win, st);
      else if (!flushed && (st.keptLabels.size || st.lightLogos.size)) lookNextFrame(doc, win, st);
      try { applyMaps(doc); } catch (e) { /* ignore */ }
      queueBgLogos(doc, win);
      if (active && active.doc === doc) watchPhotoText(active);
      queueStateRules(doc, win, map);
      stats.overrides = overrides;
      stats.pseudoOverrides = pseudoOverrides;
      stats.uniqueColors = cache.size;
      stats.bgImagesRemoved = bgImagesRemoved;
      stats.gradientsMapped = gradientsMapped;
      stats.ms = Date.now() - t0;
      return stats;
    });
    }
  }

  // Closed boxes left out of the last full pass, for the observer that starts after it: { doc, boxes }.
  let unread = null;

  /**
   * A label left as the site made it can still change: light-dark() answers with its dark side once <html> has
   * color-scheme: dark (newscientist.com's "Subscribe now": white on yellow). Those get their color written out
   * (holdKeptLabels). Read together with the other new values, so that the pass needs no style flush of its own for it.
   */
  function readKeptLabels(win, st) {
    const moved = Array.from(st.keptLabels).filter(([el, css]) => el.isConnected && win.getComputedStyle(el).color !== css);
    st.keptLabels.clear();
    return moved;
  }

  function lookNextFrame(doc, win, st) {
    if (st.lookQueued) return;
    st.lookQueued = true;
    win.requestAnimationFrame(() => {
      st.lookQueued = false;
      if (states.get(doc) !== st || !doc.documentElement.hasAttribute('data-dp-applied')) return; // the theme is gone
      withPaused(() => {
        if (st.keptLabels.size) holdKeptLabels(st, readKeptLabels(win, st));
        if (st.lightLogos.size) freeDarkBarLogos(win, st);
      });
    });
  }

  function holdKeptLabels(st, moved) {
    for (const [el, css] of moved) {
      markOrig(el);
      let w = st.written.get(el);
      if (!w) st.written.set(el, (w = new Map()));
      el.style.setProperty('color', css, 'important');
      w.set('color', el.style.getPropertyValue('color'));
      st.after.set(el, el.getAttribute('style'));
    }
  }

  function applyBaseline(doc, win, mapFn) {
    const html = doc.documentElement;
    const body = doc.body;
    if (!html || !body) {
      return { elements: 0, overrides: 0, uniqueColors: 0, bgImagesRemoved: 0, gradientsMapped: 0, ms: 0 };
    }
    stopObserver();
    // A re-apply (e.g. baseline -> learned mapping) reverts our styles and reads the page again.
    // With page transitions on, that read would return our old mapped colors (mapped twice, 4.12).
    const freeze = doc.createElement('style');
    freeze.textContent = '*,*::before,*::after{transition:none !important}';
    html.appendChild(freeze);
    try {
      revertBaseline(doc);
      getState(doc).htmlDone = true;
      let all = withShadows(doc, [html, body].concat(Array.from(body.querySelectorAll('*'))));
      // Content of closed menus waits until it opens, as in the batches: a theme learned a second time read all of
      // it (workspace.google.com: 12.7k elements instead of 3k, 4.104).
      if (typeof win.ResizeObserver === 'function') {
        const { now, boxes } = parkHidden(all, win);
        all = now;
        unread = { doc, boxes };
      }
      const stats = applyToElements(doc, win, all, mapFn);
      win.getComputedStyle(body).backgroundColor; // commit the new values before transitions return
      return stats;
    } finally {
      freeze.remove();
    }
  }

  // Undo our changes inside one root (document or shadow root).
  function cleanRoot(root) {
    for (const el of Array.from(root.querySelectorAll('[data-dp-orig-style]'))) {
      const orig = el.dataset[ATTR];
      if (orig === NONE) el.removeAttribute('style');
      else el.setAttribute('style', orig);
      delete el.dataset[ATTR];
    }
    const ps = root.getElementById(PSEUDO_STYLE_ID);
    if (ps) ps.remove();
    const gs = root.getElementById(GRAY_STYLE_ID);
    if (gs) gs.remove();
    const ss = root.getElementById(STATE_STYLE_ID);
    if (ss) ss.remove();
    for (const a of ['data-dp-id', 'data-dp-hold', KEEP_ATTR, READ_ATTR, GRAY_ATTR]) for (const el of Array.from(root.querySelectorAll(`[${a}]`))) el.removeAttribute(a);
  }

  /**
   * Run fn (synchronous, read only) while the page shows its own look, then put our theme back exactly
   * as it was. Learning a theme again used to revert and re-theme the whole page just to read it (4.111).
   */
  function withOriginalLook(doc, fn) {
    return withPaused(() => {
      const st = states.get(doc);
      const html = doc.documentElement;
      const styles = []; // [element, its style attribute with our colors]
      const sheets = []; // [our style element, its media]
      const label = html.getAttribute('data-dp-applied');
      for (const root of [doc, ...(st ? st.shadowRoots : [])]) {
        for (const id of [PSEUDO_STYLE_ID, STATE_STYLE_ID, GRAY_STYLE_ID, EARLY_STYLE_ID]) {
          const el = root.getElementById(id);
          if (el && el.media !== 'not all') sheets.push([el, el.media]);
        }
        for (const el of root.querySelectorAll('[data-dp-orig-style]')) styles.push([el, el.getAttribute('style')]);
      }
      try {
        for (const [el] of sheets) el.media = 'not all';
        for (const [el] of styles) {
          const orig = el.dataset[ATTR];
          if (orig === NONE) el.removeAttribute('style');
          else el.setAttribute('style', orig);
        }
        if (label !== null) html.removeAttribute('data-dp-applied'); // the map filter
        return fn();
      } finally {
        for (const [el, css] of styles) {
          if (css === null) el.removeAttribute('style');
          else el.setAttribute('style', css);
        }
        if (label !== null) html.setAttribute('data-dp-applied', label);
        for (const [el, media] of sheets) el.media = media || '';
      }
    });
  }

  function revertBaseline(doc) {
    stopObserver();
    const st = states.get(doc);
    states.delete(doc);
    cleanRoot(doc);
    if (st) for (const sr of st.shadowRoots) cleanRoot(sr);
    if (doc.documentElement) doc.documentElement.removeAttribute('data-dp-applied'); // also turns the map filter off
  }

  /**
   * Firefox puts a newly installed copy of the add-on into the tabs that are already open, with the colors of the old
   * copy still in the page: the theme was learned from our own dark colors (4.160). Gives the page its own look back.
   */
  function cleanLeftovers(doc) {
    const html = doc.documentElement;
    if (!html || states.has(doc) || !(html.hasAttribute('data-dp-applied') || html.hasAttribute(SETTLED_ATTR))) return false;
    const roots = [doc];
    for (let i = 0; i < roots.length; i++) {
      for (const el of roots[i].querySelectorAll('*')) {
        const sr = el.openOrClosedShadowRoot || el.shadowRoot;
        if (sr) roots.push(sr);
      }
      cleanRoot(roots[i]);
    }
    for (const id of [EARLY_STYLE_ID, 'dark-passenger-hold']) {
      const el = doc.getElementById(id);
      if (el) el.remove();
    }
    html.removeAttribute('data-dp-applied');
    html.removeAttribute(SETTLED_ATTR);
    return true;
  }

  // ---- observer: theme elements that appear or change after the first pass ----
  const FLUSH_FALLBACK_MS = 100;
  const STYLESHEET_WAIT_MS = 1500;

  function stylesheetsPending(a) {
    const links = a.doc.querySelectorAll('link[rel~="stylesheet"]');
    for (const l of Array.from(links)) {
      if (l.disabled || a.failedLinks.has(l)) continue;
      // No href (Moodle saved pages: href="" resolves to the page itself) never gets a sheet.
      const href = l.getAttribute('href');
      if (!href || !href.trim() || l.href === a.doc.URL) continue;
      if (!l.sheet) return true;
    }
    return false;
  }

  function scheduleFlush() {
    const a = active;
    if (!a || a.scheduled) return;
    a.scheduled = true;
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      if (active === a) flush(false);
    };
    const raf = a.win.requestAnimationFrame;
    if (raf) {
      raf.call(a.win, run);
      // rAF is paused in background tabs; don't leave the page unthemed.
      a.win.setTimeout(run, FLUSH_FALLBACK_MS);
    } else {
      a.win.setTimeout(run, 50);
    }
  }

  // ---- late stylesheets: which elements can a newly loaded sheet recolor? ----
  const COLOR_PROP = /^(color|background|background-color|background-image|border|border-(top|right|bottom|left)(-color)?|border-color|fill|stroke|text-shadow|box-shadow|--.*)$/;
  const MAX_SHEET_SELECTORS = 1500;
  const MAX_SHEET_TARGETS = 3000;

  // A custom property that holds a number, a length or a time, or whose name says size/font/timing,
  // cannot carry a color (ikea.com: '--skapa-characterset-multiplier' on every element made each of
  // ~100 late sheets re-read ~4.6k elements, 4.104). Anything color-like or unknown still counts.
  const NONCOLOR_VAR_NAME = /(font|size|weight|line-height|letter-spacing|word-spacing|spacing|multiplier|width|height|radius|duration|delay|easing|timing|gap|padding|margin|z-index|columns|rows|offset|inset|scale|ratio|family|transition|animation|opacity|aspect|thickness|indent|zoom|index)/;
  const COLOR_VAR_NAME = /(colou?r|bg|background|foreground|fill|stroke|border-c|shadow|surface|ink|tint|hue|accent|theme)/;
  const COLOR_VALUE = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|[a-z-]*gradient)\(/i;
  const UNIT = '(px|r?em|%|ms|s|deg|turn|vh|vw|vmin|vmax|cqw|cqh|cqi|cqb|cqmin|cqmax|ch|ex|lh|fr|pt|dvh|svh)?';
  const NUMERIC_VALUE = new RegExp('^\\s*(calc\\(\\s*)?[-+]?[\\d.]+(e[-+]?\\d+)?' + UNIT + '(\\s*[-+*/,]?\\s*[-+]?[\\d.]+' + UNIT + ')*\\s*\\)?\\s*$', 'i');
  const CHANNELS_VALUE = /^\s*[\d.]+(deg)?(\s*,?\s*[\d.]+%?){2}(\s*[,/]?\s*[\d.]+%?)?\s*$/;
  function customPropMayColor(style, name) {
    if (typeof style.getPropertyValue !== 'function') return true;
    const v = style.getPropertyValue(name) || '';
    if (COLOR_VALUE.test(v) || COLOR_VAR_NAME.test(name)) return true;
    if (CHANNELS_VALUE.test(v)) return true; // '255 0 0' / '210, 40%, 50%' for rgb(var(--x))
    if (NUMERIC_VALUE.test(v)) return false;
    return !NONCOLOR_VAR_NAME.test(name);
  }
  /** Does `style` (a rule's declarations) set something that can change a color? `re` = the property list. */
  function setsColorProp(style, re) {
    for (let i = 0; i < style.length; i++) {
      const n = style[i];
      if (!re.test(n) || n.includes('radius')) continue;
      if (n.startsWith('--') && !customPropMayColor(style, n)) continue;
      return true;
    }
    return false;
  }

  /** Pure, CSS nesting: the full selector of a rule inside `outer`: '&' (or an implied descendant) is :is(outer). */
  function nestSelector(sel, outer) {
    if (!outer) return sel;
    return splitTop(sel, (ch) => ch === ',').map((p) => (p.includes('&') ? p.split('&').join(':is(' + outer + ')') : ':is(' + outer + ') ' + p.trim())).join(', ');
  }
  /** Pure: a selector without its pseudo-elements, so it matches the element that hosts them. */
  const hostSelector = (sel) => sel.replace(/::?(before|after|first-line|first-letter|marker|placeholder|selection|backdrop)\b(\([^)]*\))?/g, '').replace(/::[\w-]+(\([^)]*\))?/g, '').trim().replace(/([>+~])\s*(?=,|$)/g, '$1 *').replace(/^(?=,)/, '*').replace(/,\s*(?=,|$)/g, ', *') || '*';
  /** A rule with declarations: a style rule, or the bare declarations of an @media nested in one (no selector of their own). */
  const hasDeclarations = (r, outer) => !!r.style && (r.selectorText !== undefined || (!!outer && !r.cssRules));

  /**
   * Selectors (pseudo-elements stripped, so they match the host element) of the rules in `sheet`
   * that set a color-related property or a custom property; null when the sheet can't be read
   * (cross-origin), uses @import, or has too many such rules.
   */
  function sheetColorSelectors(sheet) {
    const found = sheetColorRules(sheet);
    return found && found.map((f) => f.sel);
  }
  /** The same with each rule's declarations: [{ sel, style, path }]; path = the @media, @layer... around it. */
  function sheetColorRules(sheet) {
    let rules;
    try {
      rules = sheet && sheet.cssRules;
    } catch (e) {
      return null;
    }
    if (!rules) return null;
    const out = [];
    const walk = (list, outer, path) => {
      for (const r of Array.from(list)) {
        if (r.href !== undefined && r.styleSheet !== undefined) return false; // @import
        if (hasDeclarations(r, outer)) {
          const sel = r.selectorText === undefined ? outer : nestSelector(hostSelector(r.selectorText), outer);
          if (setsColorProp(r.style, COLOR_PROP)) out.push({ sel, style: r.style, path });
          if (r.cssRules && r.cssRules.length && !walk(r.cssRules, sel, path)) return false;
        } else if (r.cssRules && !walk(r.cssRules, outer, path + '/' + groupName(r))) {
          return false; // @media / @supports / @layer: walk inside
        }
        if (out.length > MAX_SHEET_SELECTORS) return false;
      }
      return true;
    };
    return walk(rules, '', '') ? out : null;
  }

  // Sheets that never touch the page's own colors: web font services (only @font-face and font classes) and
  // Google's sign-in button (only its own widget's ids and classes).
  // We can't read them (other origin), and one unreadable sheet used to mean "anything may match":
  // every index off, and the whole page read again when it arrived (workspace.google.com: 5 times, 4.111).
  const INERT_SHEET = /^https?:\/\/(?:fonts\.googleapis\.com\/(?:css2?|icon)\b|fonts\.bunny\.net\/css|(?:use|p)\.typekit\.net\/|accounts\.google\.com\/gsi\/style$)/i;
  const isInertSheet = (href) => INERT_SHEET.test(href || '');

  /** A <link> that carries a stylesheet (rel=stylesheet, also 'alternate stylesheet'). */
  function isStylesheetLink(link) {
    return /(^|\s)stylesheet(\s|$)/i.test(link.getAttribute('rel') || '');
  }

  /** Does the media attribute of a stylesheet <link> match this window? Yes when in doubt. */
  function sheetApplies(win, link) {
    const media = (link.media || '').trim();
    if (!media || typeof win.matchMedia !== 'function') return true;
    try { return win.matchMedia(media).matches; } catch (e) { return true; }
  }

  /**
   * Another enabled, loaded <link> in `doc` with the same href and media as `link`. `handled`: only one whose arrival
   * was looked at counts (imobiliare.ro: two links to a file switched on in the same moment vouched for each other).
   */
  function sameSheetLoaded(doc, link, handled) {
    const href = link.href;
    if (!href) return false;
    const media = link.media || '';
    // Asked of the loaded sheets, not of every <link>: ikea.com has hundreds of preload links (6 ms per question, 4.104).
    for (const s of Array.from(doc.styleSheets)) {
      if (s.href !== href) continue;
      const l = s.ownerNode;
      if (!l || l === link || l.localName !== 'link' || l.href !== href || (l.media || '') !== media || (handled && !handled.has(l))) continue;
      if (!s.disabled && !l.disabled) return true;
    }
    return false;
  }

  /** Elements a newly loaded sheet can recolor (roots: their subtrees get re-read), or null for "everything". */
  function sheetTargets(doc, sheet) {
    const rules = sheetColorRules(sheet);
    if (rules === null) return null;
    const found = new Set();
    let others;
    for (const rule of rules) {
      let list;
      try {
        list = Array.from(doc.querySelectorAll(rule.sel));
      } catch (e) {
        return null; // selector we can't evaluate: be safe
      }
      if (list.includes(doc.documentElement) || list.includes(doc.body)) {
        // Every element inherits from these two, but most such rules only prepare variables for the sheet's own classes.
        if (others === undefined) others = otherSheetVars(doc, sheet);
        if (others && !rootRuleMatters(rule, others)) continue;
        return null;
      }
      for (const el of list) {
        found.add(el);
        if (found.size > MAX_SHEET_TARGETS) return null;
      }
    }
    return Array.from(found);
  }

  // ---- 4.104: late sheets with a rule for :root or * that changes nothing we have read ----
  // sanity.io's cookie banner (`:root { --osano-... }`, twice) and the reset every Tailwind file repeats
  // (`*, ::before { --tw-... }`) each had the whole page read again.
  const ROOT_SEL = /^(\*|:root|html|body|:host)$/;
  const VAR_USED = /var\(\s*(--[^\s,)]+)/g;
  /** Name of a conditional group or layer around a rule, to tell two places in the cascade apart. */
  const groupName = (r) => String(r.conditionText || (r.media && r.media.mediaText) || r.name || r.nameText || '');

  /** Pure: does the rule only apply to the page's root or to everything? Its parts, sorted, or null. */
  function rootKind(sel) {
    const parts = String(sel).split(',').map((p) => p.trim());
    return parts.every((p) => ROOT_SEL.test(p)) ? Array.from(new Set(parts)).sort().join(',') : null;
  }

  /** What other rules know: {used: names in var(), sets: 'kind|property' -> the values root rules give it}. */
  function varPart(sheets) {
    const used = new Set();
    const sets = new Map();
    const walk = (list, path) => {
      for (const r of Array.from(list)) {
        if (r.href !== undefined && r.styleSheet !== undefined) return false; // @import
        const cond = String(r.conditionText || '');
        for (const m of cond.match(/--[\w-]+/g) || []) used.add(m); // @container style(--x: ...)
        if (r.style) {
          for (let i = 0; i < r.style.length; i++) {
            const v = r.style.getPropertyValue(r.style[i]);
            if (v.includes('var(')) for (const m of v.matchAll(VAR_USED)) used.add(m[1]);
          }
          // A shorthand with var() has empty longhands: only the text shows it.
          const text = r.style.cssText;
          if (text && text.includes('var(')) for (const m of text.matchAll(VAR_USED)) used.add(m[1]);
          const kind = r.selectorText !== undefined && rootKind(hostSelector(r.selectorText));
          if (kind) {
            for (let i = 0; i < r.style.length; i++) {
              const k = kind + '|' + r.style[i];
              if (!sets.has(k)) sets.set(k, new Set());
              sets.get(k).add(path + '|' + r.style.getPropertyValue(r.style[i]).trim());
            }
          }
        }
        if (r.cssRules && r.cssRules.length && !walk(r.cssRules, r.selectorText !== undefined ? path : path + '/' + groupName(r))) return false;
      }
      return true;
    };
    for (const s of sheets) if (!walk(s.cssRules, '')) return null;
    return { used, sets };
  }
  const VAR_PARTS = new WeakMap();

  /** varPart of all the page's sheets except `sheet`, and the variables in style attributes; null: one can't be read. */
  function otherSheetVars(doc, sheet) {
    const own = readableSheet(sheet);
    const used = new Set();
    const sets = new Map();
    for (const s of sheetsOf(doc)) {
      if (s === own || s === sheet) continue;
      let c;
      try { c = sheetPart(VAR_PARTS, s, s.cssRules.length, varPart); } catch (e) { return null; }
      if (!c.part) return null;
      for (const n of c.part.used) used.add(n);
      for (const [k, vals] of c.part.sets) {
        if (!sets.has(k)) sets.set(k, new Set());
        for (const v of vals) sets.get(k).add(v);
      }
    }
    for (const el of Array.from(doc.querySelectorAll('[style*="var("]'))) for (const m of el.getAttribute('style').matchAll(VAR_USED)) used.add(m[1]);
    return { used, sets };
  }

  /**
   * Pure: can this rule for the root (or for every element) recolor something its sheet's other rules don't name?
   * Not when each property that can carry a color is a variable nobody else uses, or has the value the same kind of rule
   * gives it in every other sheet already.
   */
  function rootRuleMatters(rule, others) {
    const kind = rootKind(rule.sel);
    const style = typeof rule.style.cssText === 'string' ? plainStyle(rule.style.cssText) : rule.style; // names as in varPart
    for (let i = 0; i < style.length; i++) {
      const n = style[i];
      if (!COLOR_PROP.test(n) || n.includes('radius')) continue;
      if (n.startsWith('--') && (!customPropMayColor(style, n) || !others.used.has(n))) continue;
      const known = kind && others.sets.get(kind + '|' + n);
      if (!known || known.size !== 1 || !known.has(rule.path + '|' + style.getPropertyValue(n).trim())) return true;
    }
    return false;
  }

  // ---- 4.104: class changes that cannot recolor anything ----
  // Pages toggle classes all the time while loading and scrolling (sticky headers, 'is-loaded',
  // 'scrolled' on body), and each toggle re-read the element's whole subtree (allrecipes.com: ~700
  // header elements twice per scroll, 2.7 s of script in 10 s). A class that no color rule's
  // selector names cannot change a color: index the classes of the page's color rules and drop
  // class changes outside it. Unreadable sheets or [class] selectors: no index, re-read as before.
  const CLASS_COLOR_PROP = /^(color|background(-[a-z-]+)?|border(-[a-z-]+)?|fill(-[a-z-]+)?|stroke(-[a-z-]+)?|text-shadow|box-shadow|outline(-[a-z-]+)?|text-decoration(-[a-z-]+)?|column-rule(-[a-z-]+)?|caret-color|accent-color|-webkit-text-fill-color|-webkit-text-stroke(-[a-z-]+)?|mix-blend-mode|filter|backdrop-filter|all|--.*)$/;
  const CLASS_SEL = /\.((?:[\w-]|\\[0-9a-fA-F]{1,6} ?|\\[^0-9a-fA-F])+)/g;
  const CLASS_INDEX_MIN_MS = 250;
  const STATE_PSEUDO = /::?(before|after|first-line|first-letter|marker|placeholder|selection|backdrop)\b(\([^)]*\))?|::[\w-]+(\([^)]*\))?|:(hover|focus|focus-visible|focus-within|active|visited|link|any-link|target)(?![\w-])/g;

  /**
   * A class change on html/body (4.104): the elements the color rules naming the changed classes can
   * reach, with those classes left out of the selectors (they match before and after the change).
   * null = re-read the whole page (no index, a rule for html/body itself, a bad selector, too many).
   * `root`: the same for a class change on another big element: only what is in it or beside it counts.
   */
  function rootClassTargets(doc, idx, changed, escape, root) {
    if (!idx) return null;
    const found = new Set();
    for (const c of changed) {
      const sels = idx.color.get(c);
      if (!sels) continue;
      if (sels.tooMany) return null;
      const esc = escape(c).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const drop = new RegExp('\\.' + esc + '(?![\\w-])', 'g');
      for (const sel of sels) {
        const parts = [];
        for (const part of splitTop(sel, (ch) => ch === ',')) {
          drop.lastIndex = 0;
          if (!drop.test(part)) continue; // another selector of the list: the change does not touch it
          drop.lastIndex = 0;
          // `.up:not(.c) .bar` (workspace.google.com, 4.111): without the :not() it matches at least as much.
          const open = withoutNot(part, (inner) => { drop.lastIndex = 0; return !inner.trim() || drop.test(inner); });
          drop.lastIndex = 0;
          // A leading combinator left behind (`.c > .bar`): any element there, a superset.
          const p = open.replace(drop, (m, i) => starFor(open.slice(0, i), open.slice(i + m.length))).replace(/\s*([>+~])\s*/g, '$1').replace(/\s+/g, ' ').trim().replace(/^\* (?=.)/, '');
          if (!p || /[>+~]$|[>+~][>+~]|\(\)/.test(p)) return null; // the root itself was the subject
          parts.push(/^[>+~]/.test(p) ? '*' + p : p);
        }
        if (!parts.length) continue;
        const rest = parts.join(',');
        let list;
        try { list = doc.querySelectorAll(rest); } catch (e) { return null; }
        for (const el of Array.from(list)) {
          if (root) {
            if (el === root) return null; // its own colors are inherited by all in it
            if (!(root.parentNode || root).contains(el) || el.contains(root)) continue;
          } else if (el === doc.documentElement || el === doc.body) return null;
          found.add(el);
          if (found.size > MAX_SHEET_TARGETS) return null;
        }
      }
    }
    return Array.from(found);
  }

  function unescapeIdent(s) {
    return s.replace(/\\([0-9a-fA-F]{1,6}) ?/g, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, '$1');
  }

  const CLASS_ATTR = /\[\s*class\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*([iIsS])?\s*\]/g;
  /** Does the class attribute `s` pass the attribute test `t` ({op, v, i})? Pure, per the selector spec. */
  function classAttrTest(t, s) {
    let v = t.v;
    s = String(s || '');
    if (t.i) { v = v.toLowerCase(); s = s.toLowerCase(); }
    switch (t.op) {
      case '': return true; // [class]: presence only
      case '=': return s === v;
      case '~=': return !!v && !/\s/.test(v) && s.split(/\s+/).includes(v);
      case '|=': return s === v || s.startsWith(v + '-');
      case '^=': return !!v && s.startsWith(v);
      case '$=': return !!v && s.endsWith(v);
      default: return !!v && s.includes(v);
    }
  }
  /** Would a [class...] color rule match differently after the class attribute went from `before` to `after`? */
  function classAttrFlips(idx, before, after) {
    return idx.classAttr.some((t) => t.op !== '' && classAttrTest(t, before) !== classAttrTest(t, after));
  }
  /** Class names in the selectors of color rules: { color: Map, classAttr: [tests] }, or null when a sheet can't be read. */
  function colorClassIndex(sheets) {
    const color = new Map(); // class -> selectors of the color rules naming it (dynamic pseudo-classes stripped)
    const classAttr = []; // [class...] attribute tests of color rules: {op, v, i}
    const walk = (list, outer) => {
      for (const r of Array.from(list)) {
        if (r.href !== undefined && r.styleSheet !== undefined) { // @import
          let inner;
          try { inner = r.styleSheet && !isInertSheet(r.href) && r.styleSheet.cssRules; } catch (e) { return false; }
          if (inner && !walk(inner, outer)) return false;
          continue;
        }
        if (hasDeclarations(r, outer)) {
          const sel = r.selectorText === undefined ? outer : outer ? outer + ' ' + r.selectorText : r.selectorText; // CSS nesting: the outer classes count too
          if (setsColorProp(r.style, CLASS_COLOR_PROP)) {
            for (const m of sel.matchAll(CLASS_ATTR)) {
              const t = { op: m[1] || '', v: m[2] ?? m[3] ?? m[4] ?? '', i: !!m[5] };
              if (!classAttr.some((x) => x.op === t.op && x.v === t.v && x.i === t.i)) classAttr.push(t);
            }
            const plain = sel.replace(STATE_PSEUDO, '');
            for (const m of sel.matchAll(CLASS_SEL)) {
              const c = unescapeIdent(m[1]);
              let list = color.get(c);
              if (!list) color.set(c, (list = []));
              if (list[list.length - 1] === plain) continue; // named twice in one selector list
              if (list.length < 400) list.push(plain); // nationalgeographic.com's bp-tabletPlus: hundreds
              else list.tooMany = true;
            }
          }
          if (r.cssRules && r.cssRules.length && !walk(r.cssRules, sel)) return false;
        } else if (r.cssRules && !walk(r.cssRules, outer)) {
          return false; // @media / @supports / @layer / @container: walk inside
        }
      }
      return true;
    };
    for (const s of sheets) {
      let rules;
      try { rules = s.cssRules; } catch (e) { return null; }
      if (!rules || !walk(rules, '')) return null;
    }
    return { color, classAttr };
  }

  /** Tokens added or removed between two class attribute values. */
  function changedClasses(before, after) {
    const a = new Set(String(before || '').split(/\s+/).filter(Boolean));
    const b = new Set(String(after || '').split(/\s+/).filter(Boolean));
    const out = [];
    for (const t of a) if (!b.has(t)) out.push(t);
    for (const t of b) if (!a.has(t)) out.push(t);
    return out;
  }

  /** True when a class MutationRecord cannot change any color (getIdx: lazy colorClassIndex or null). */
  function classChangeInert(r, getIdx) {
    const t = r.target;
    if (!t || t.nodeType !== 1 || (r.oldValue !== null && typeof r.oldValue !== 'string')) return false;
    const changed = changedClasses(r.oldValue, t.getAttribute('class'));
    if (!changed.length) return true; // rewritten with the same tokens (frameworks do this)
    const idx = getIdx();
    if (!idx || classAttrFlips(idx, r.oldValue, t.getAttribute('class'))) return false;
    return !changed.some((c) => idx.color.has(c));
  }

  // ---- 4.104: which elements can have a ::before/::after box at all ----
  // Reading an element's ::before/::after style for every element was ~20% of a theme pass. Only
  // rules that set `content` create those boxes: index a key each such rule's subject must carry
  // (a class, id or tag of its rightmost compound). No key (`*::before`, `:is(...)::after`, nesting
  // with &) or an unreadable sheet: every element is checked, as before.
  const PSEUDO_BOX = /::?(before|after)\b/i;
  const PSEUDO_INDEX_MIN_MS = 1000;

  function splitTop(sel, isSep) {
    const out = [];
    let depth = 0, start = 0;
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (ch === '\\') { // escape: one char, or up to 6 hex digits and one optional space
        const hex = /^[0-9a-fA-F]{1,6} ?/.exec(sel.slice(i + 1, i + 8));
        i += hex ? hex[0].length : 1;
        continue;
      }
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      else if (depth === 0 && isSep(ch)) { out.push(sel.slice(start, i)); start = i + 1; }
    }
    out.push(sel.slice(start));
    return out;
  }

  /** Key a selector's subject must carry ('c:cls', 'i:id', 't:tag'), or '' when there is none. */
  function subjectKey(sel) {
    if (sel.includes('&')) return '';
    let comp = splitTop(sel.trim(), (ch) => ch === ' ' || ch === '>' || ch === '+' || ch === '~').filter((s) => s.trim()).pop() || '';
    for (let prev = ''; prev !== comp; ) { prev = comp; comp = comp.replace(/\([^()]*\)/g, ''); }
    comp = comp.replace(/\[[^\]]*\]/g, '');
    const cls = CLASS_SEL.exec(comp);
    CLASS_SEL.lastIndex = 0;
    if (cls) return 'c:' + unescapeIdent(cls[1]);
    const id = /#((?:[\w-]|\\.)+)/.exec(comp);
    if (id) return 'i:' + unescapeIdent(id[1]);
    const tag = /^([a-zA-Z][\w-]*)/.exec(comp);
    return tag ? 't:' + tag[1].toLowerCase() : '';
  }

  /**
   * The rules that give elements a ::before/::after box: { keys: Map(subject key -> selectors),
   * anySels: selectors with no tag/class/id subject, any: nested rules (can't tell) }; null when a
   * sheet can't be read. Selectors are cut before the pseudo-element, ready for el.matches (4.104:
   * one universal rule used to send every element of Wikipedia/ikea through two pseudo reads).
   */
  function pseudoBoxIndex(sheets) {
    const keys = new Map([['t:q', ['q']]]); // the browser's own sheet: q::before/::after quotes
    const anySels = [];
    let any = false;
    const walk = (list, outer) => {
      for (const r of Array.from(list)) {
        if (r.href !== undefined && r.styleSheet !== undefined) {
          let inner;
          try { inner = r.styleSheet && !isInertSheet(r.href) && r.styleSheet.cssRules; } catch (e) { return false; }
          if (inner && !walk(inner, outer)) return false;
          continue;
        }
        if (hasDeclarations(r, outer)) {
          const selText = r.selectorText === undefined ? outer : nestSelector(r.selectorText, outer);
          if (PSEUDO_BOX.test(selText)) {
            const content = String((r.style.getPropertyValue ? r.style.getPropertyValue('content') : r.style.content) || '').trim();
            if (content && content !== 'none' && content !== 'normal') {
              for (const sel of splitTop(selText, (ch) => ch === ',')) {
                const m = PSEUDO_BOX.exec(sel);
                if (!m) continue;
                const base = sel.slice(0, m.index).trim();
                const open = !base || /[>+~]$/.test(base) || /\s$/.test(sel.slice(0, m.index)); // '.x > ::before'
                const k = open ? '' : subjectKey(base);
                const target = open ? (base ? base + ' *' : '*') : base;
                if (k) {
                  let list = keys.get(k);
                  if (!list) keys.set(k, (list = []));
                  list.push(target);
                } else anySels.push(target);
              }
            }
          }
          if (r.cssRules && r.cssRules.length && !walk(r.cssRules, selText)) return false;
        } else if (r.cssRules && !walk(r.cssRules, outer)) {
          return false;
        }
      }
      return true;
    };
    for (const s of sheets) {
      let rules;
      try { rules = s.cssRules; } catch (e) { return null; }
      if (!rules || !walk(rules, '')) return null;
    }
    return { keys, anySels, any };
  }

  /** Could el have a ::before/::after box by this index (null index: yes). */
  function mayHavePseudoBox(idx, el) {
    if (!idx || idx.any) return true;
    const k = idx.keys;
    const lists = [];
    const add = (key) => { const l = k.get(key); if (l) lists.push(l); };
    add('t:' + el.localName);
    if (el.id) add('i:' + el.id);
    const cl = el.classList;
    if (cl) for (let i = 0; i < cl.length; i++) add('c:' + cl[i]);
    if (idx.anySels && idx.anySels.length) lists.push(idx.anySels);
    if (!lists.length) return false;
    if (typeof el.matches !== 'function') return true;
    for (const l of lists) {
      if (l.length > 200) return true; // too many to test
      try {
        if (el.matches(joinedSels(l))) return true;
      } catch (e) {
        return true; // a selector we can't test: read it
      }
    }
    return false;
  }

  // One matches() call per list: the browser parses each selector string of its own again and again
  // (ikea.com: 12% of our time while scrolling, 4.104).
  const JOINED = new WeakMap(); // selector list -> { n, sel }
  function joinedSels(l) {
    let j = JOINED.get(l);
    if (!j || j.n !== l.length) JOINED.set(l, (j = { n: l.length, sel: Array.from(new Set(l)).join(', ') }));
    return j.sel;
  }

  function sheetSig(sheets) {
    let sig = String(sheets.length);
    for (const s of sheets) sig += ',' + s.cssRules.length; // throws for an unreadable sheet
    return sig;
  }

  // Per document, rebuilt when the sheets change; null when a sheet can't be read.
  // ---- 4.104: text color that is only inherited needs no override of its own ----
  // Wikipedia: 12.9k color overrides, 9.2k the same value as the parent's. When no rule that sets
  // `color` can match an element (and no browser default or attribute colors it), its color is
  // inherited: it shows the parent's mapped color without a write of its own, and the restyle of
  // ~9k inline styles per pass is gone.
  const COLOR_RULE_PROP = /^(color|all)$/;
  const UA_COLOR_TAGS = new Set(['a', 'area', 'button', 'input', 'select', 'textarea', 'option', 'optgroup', 'mark', 'legend', 'font', 'basefont', 'table', 'dialog', 'meter', 'progress', 'hr', 'img', 'svg', 'math', 'iframe', 'video', 'canvas', 'summary', 'details', 'fieldset', 'html', 'body']);
  const STATE_CLASS = /:(hover|focus|focus-visible|focus-within|active|visited|link|any-link|target|target-within|checked|disabled|enabled|invalid|valid|in-range|out-of-range|required|optional|placeholder-shown|open|closed|popover-open|modal|indeterminate|default|read-only|read-write|user-invalid|user-valid|autofill|-webkit-autofill|playing|paused|fullscreen|defined|current|past|future)(?![\w-])/g;
  const STATE_AFTER_BOUNDARY = new RegExp('(^|[\\s>+~(,])' + STATE_CLASS.source, 'g');
  /** Index of the ')' that closes the '(' at `from`, or -1. */
  function closingBracket(s, from) {
    for (let i = from, depth = 0; i < s.length; i++) {
      if (s[i] === '\\') i++;
      else if (s[i] === '(') depth++;
      else if (s[i] === ')' && --depth === 0) return i;
    }
    return -1;
  }
  /** '*' when a part taken out between these two stood alone, so its combinators or brackets keep an element. */
  const starFor = (before, after) => (/(^|[\s>+~(,])$/.test(before) && !/^[.#[:]/.test(after) ? '*' : '');
  /** The selector without the :not(...) parts whose content passes `test`: matches everything the full one can match. */
  function withoutNot(sel, test) {
    let out = sel;
    for (let from = 0; ; ) {
      const i = out.toLowerCase().indexOf(':not(', from);
      const end = i < 0 ? -1 : closingBracket(out, i + 4);
      if (end < 0) return out;
      const inner = out.slice(i + 5, end);
      if (test(inner)) out = out.slice(0, i) + starFor(out.slice(0, i), out.slice(end + 1)) + out.slice(end + 1);
      else from = i + 5;
    }
  }
  /**
   * The selector without the :not(...) parts that depend on something we treat as "may hold any time": a :has(), and
   * the states (:not(:disabled)). Pure.
   */
  const withoutLooseNot = (sel) => withoutNot(sel, (inner) => /:has\(/i.test(inner) || inner.search(STATE_CLASS) >= 0);
  /**
   * The selector without its :has(...) parts: matches everything the full one can match, whatever the
   * descendants are now. '' when that can't be said (inside :not() less would match, or bad brackets).
   */
  function withoutHas(sel) {
    let out = sel;
    for (let m; (m = /:has\(/i.exec(out)); ) {
      const end = closingBracket(out, m.index + 4);
      const before = out.slice(0, m.index);
      if (end < 0 || /:not\(/i.test(before)) return '';
      out = before + (/(^|[\s>+~(,])$/.test(before) ? '*' : '') + out.slice(end + 1);
    }
    return out;
  }
  /** Pure: a media list that never applies on a screen ('print', 'only print and (orientation: landscape)'). */
  const isPrintOnly = (media) => !!media && String(media).split(',').every((m) => /^\s*(only\s+)?(print|speech)\b/i.test(m));
  /** { keys: Map(subject key -> selectors), anySels } of the rules that set color; null when a sheet can't be read. */
  function colorRuleIndex(sheets) {
    const keys = new Map();
    const anySels = [];
    const walk = (list, outer) => {
      for (const r of Array.from(list)) {
        if (r.href !== undefined && r.styleSheet !== undefined) {
          let inner;
          try { inner = r.styleSheet && !isInertSheet(r.href) && r.styleSheet.cssRules; } catch (e) { return false; }
          if (inner && !walk(inner, outer)) return false;
          continue;
        }
        if (hasDeclarations(r, outer)) {
          const selText = r.selectorText === undefined ? outer : nestSelector(r.selectorText, outer);
          let hit = false;
          for (let i = 0; i < r.style.length && !hit; i++) hit = COLOR_RULE_PROP.test(r.style[i]);
          if (hit) {
            for (const full of splitTop(selText, (ch) => ch === ',')) {
              if (/::|:(before|after|first-line|first-letter|marker|placeholder|selection|backdrop)\b/i.test(full)) continue; // colors a pseudo-element, not the element
              // :has() depends on descendants: match as if it held. One such rule used to count as
              // "any element" and switched the whole index off (ikea.com, mailchimp.com, 4.104).
              const sel = withoutHas(withoutLooseNot(full));
              if (!sel) { anySels.push('*'); continue; }
              // State pseudo-classes come and go without a re-read: match as if they held.
              // '.x :hover' -> '.x *', 'a:hover' -> 'a'.
              let base = sel.replace(STATE_AFTER_BOUNDARY, '$1*').replace(STATE_CLASS, '').trim();
              if (!base || /[>+~]$/.test(base)) base += '*';
              const k = subjectKey(base);
              if (k) {
                let l = keys.get(k);
                if (!l) keys.set(k, (l = []));
                l.push(base);
              } else anySels.push(base);
            }
          }
          if (r.cssRules && r.cssRules.length && !walk(r.cssRules, selText)) return false;
        } else if (r.media && isPrintOnly(r.media.mediaText)) {
          continue; // `* { color: #000 }` of a print block made every element count (python.org, 4.104)
        } else if (r.cssRules && !walk(r.cssRules, outer)) {
          return false;
        }
      }
      return true;
    };
    for (const sh of sheets) {
      let rules;
      try { rules = sh.cssRules; } catch (e) { return null; }
      if (!rules || !walk(rules, '')) return null;
    }
    return { keys, anySels, any: false };
  }
  const COLOR_RULE_PARTS = new WeakMap();
  function colorRuleIndexFor(doc) {
    if (!doc.styleSheets) return null;
    const st = getState(doc);
    const sheets = sheetsOf(doc).filter((s) => !(s.media && isPrintOnly(s.media.mediaText))); // may turn into 'all' later: another list then
    let sig;
    try { sig = sheetSig(sheets); } catch (e) { return null; }
    if (st.colorRuleIdx && st.colorRuleIdx.sig === sig) return st.colorRuleIdx.idx;
    const now = Date.now();
    if (st.colorRuleIdx && now - st.colorRuleIdx.t < PSEUDO_INDEX_MIN_MS) return null;
    st.colorRuleIdx = { sig, t: now, idx: perSheetIndex(COLOR_RULE_PARTS, sheets, colorRuleIndex, mergePseudoIndex) };
    return st.colorRuleIdx.idx;
  }
  /** Is el's color only inherited? (no index, a shadow tree, a browser default, an attribute or own inline color: no) */
  function colorOnlyInherited(idx, el) {
    if (!idx || !el.matches || UA_COLOR_TAGS.has(el.localName) || (el.namespaceURI !== 'http://www.w3.org/1999/xhtml' && el.namespaceURI !== SVG_NS)) return false;
    if (el.shadowRoot || (el.getRootNode && shadowHost(el.getRootNode())) || el.hasAttribute('color') || el.hasAttribute('popover')) return false;
    if (el.style && el.style.getPropertyValue('color')) return false;
    return !mayHavePseudoBox(idx, el); // same lookup: selectors by subject, tested with matches()
  }

  function pseudoIndexFor(doc) {
    if (!doc.styleSheets) return null; // not a browser document (tests)
    const st = getState(doc);
    const sheets = sheetsOf(doc);
    let sig;
    try { sig = sheetSig(sheets); } catch (e) { return null; }
    if (st.pseudoIdx && st.pseudoIdx.sig === sig) return st.pseudoIdx.idx;
    // Sheets that keep changing (CSS-in-JS inserting rules) would rebuild it for every batch: at
    // most once a second, every element checked meanwhile.
    const now = Date.now();
    if (st.pseudoIdx && now - st.pseudoIdx.t < PSEUDO_INDEX_MIN_MS) return null;
    st.pseudoIdx = { sig, t: now, idx: perSheetIndex(PSEUDO_PARTS, sheets, pseudoBoxIndex, mergePseudoIndex) };
    return st.pseudoIdx.idx;
  }

  // ---- 4.104: page-sheet indexes built per sheet and cached, so one changed sheet (CSS-in-JS
  // inserting a rule, a lazily loaded file) doesn't re-walk the other ~100 (ikea.com). ----
  const PSEUDO_PARTS = new WeakMap(); // sheet -> { n: rule count, part }
  const CLASS_PARTS = new WeakMap();
  /**
   * Pure: the declarations of a rule as text -> [names], with getPropertyValue. Names are as written, so a
   * shorthand is not split up (border-color stays one name); the color tests know the shorthands.
   */
  function plainStyle(text) {
    const names = [];
    const values = new Map();
    const parts = /["'(\\]/.test(text) ? splitDeclarations(text) : text.split(';');
    for (const d of parts) {
      const at = d.indexOf(':');
      if (at < 1) continue;
      const n = d.slice(0, at).trim();
      names.push(n);
      values.set(n, d.slice(at + 1).replace(/\s*!important\s*$/i, '').trim());
    }
    names.getPropertyValue = (n) => values.get(n) || '';
    names.cssText = text;
    return names;
  }
  /** Pure: split at the ';' that are not in a string or brackets (data: addresses have them). */
  function splitDeclarations(text) {
    const out = [];
    let depth = 0, quote = '', start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\\') i++;
      else if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth--;
      else if (ch === ';' && depth <= 0) { out.push(text.slice(start, i)); start = i + 1; }
    }
    out.push(text.slice(start));
    return out;
  }
  /**
   * A stylesheet's rules as plain objects. Three indexes walk every rule, and each touch of a browser rule object is
   * slow in a content script (ikea.com, notion.com: 0.5-0.65 s before the page is themed, 4.148): here a rule costs
   * two reads, its selector and its text, and the indexes share the copy.
   */
  function plainRule(r) {
    const sel = r.selectorText;
    if (sel !== undefined) {
      const text = r.cssText;
      if (typeof text === 'string' && text.startsWith(sel)) {
        const open = text.indexOf('{', sel.length);
        const body = text.slice(open + 1, text.lastIndexOf('}'));
        if (open > 0 && !body.includes('{')) return { selectorText: sel, style: plainStyle(body), cssRules: [] };
      }
      return { selectorText: sel, style: r.style, cssRules: r.cssRules ? Array.from(r.cssRules, plainRule) : r.cssRules }; // nested rules, or not a browser's rule (tests)
    }
    if (r.href !== undefined && r.styleSheet !== undefined) return r; // @import
    if (r.type === 7 || r.type === 5) return {}; // @keyframes, @font-face
    return { style: r.style, media: r.media, conditionText: r.conditionText, name: r.name, nameText: r.nameText, cssRules: r.cssRules ? Array.from(r.cssRules, plainRule) : undefined };
  }
  const PLAIN_KEEP_MS = 20000; // long enough for all indexes: sanity.io needs the class index ~6 s after the others on a busy laptop, 320 ms again
  let plainSheets = null;
  function plainSheet(sheet, n) {
    if (!plainSheets) {
      plainSheets = new WeakMap();
      const t = setTimeout(() => { plainSheets = null; }, PLAIN_KEEP_MS);
      if (t.unref) t.unref();
    }
    let c = plainSheets.get(sheet);
    if (!c || c.n !== n) plainSheets.set(sheet, (c = { n, sheet: { cssRules: Array.from(sheet.cssRules, plainRule) } }));
    return c.sheet;
  }
  function sheetPart(cache, s, n, build) {
    let c = cache.get(s);
    if (!c || c.n !== n) cache.set(s, (c = { n, part: build([plainSheet(s, n)]) }));
    return c;
  }

  /**
   * Index the page's stylesheets before the first theme pass needs it: there it was 0.4-0.6 s of the time a visitor
   * waits for the theme (sanity.io, 4.163). One sheet at a time until `maxMs` are used; true when some are left.
   */
  function warmSheets(doc, maxMs) {
    const t0 = Date.now();
    const sheets = pageSheets(doc).map(readableSheet);
    // One file that can't be read (other site, or still loading) makes the indexes useless for now (perSheetIndex):
    // stripe.com, nationalgeographic.com have such files.
    try { sheetSig(sheets); } catch (e) { return false; }
    if (sheets.some(isBlind)) return false;
    for (const s of sheets) {
      const n = s.cssRules.length;
      const print = !!(s.media && isPrintOnly(s.media.mediaText));
      const todo = [[PSEUDO_PARTS, pseudoBoxIndex], [CLASS_PARTS, colorClassIndex]].concat(print ? [] : [[COLOR_RULE_PARTS, colorRuleIndex]])
        .filter(([cache]) => { const c = cache.get(s); return !c || c.n !== n; });
      if (!todo.length) continue;
      if (Date.now() - t0 >= maxMs) return true;
      for (const [cache, build] of todo) sheetPart(cache, s, n, build);
    }
    return false;
  }

  function perSheetIndex(cache, sheets, build, merge) {
    const parts = [];
    for (const s of sheets) {
      let n;
      try { n = s.cssRules.length; } catch (e) { return null; }
      const c = sheetPart(cache, s, n, build);
      if (!c.part) return null;
      parts.push(c.part);
    }
    return merge(parts);
  }
  function mergePseudoIndex(parts) {
    if (parts.length === 1) return parts[0];
    const keys = new Map();
    const anySels = [];
    let any = false;
    for (const p of parts) {
      any = any || p.any;
      for (const [k, sels] of p.keys) {
        const l = keys.get(k);
        if (l) l.push(...sels);
        else keys.set(k, sels.slice());
      }
      anySels.push(...p.anySels);
    }
    return { keys, anySels, any };
  }
  function mergeClassIndex(parts) {
    if (parts.length === 1) return parts[0];
    const color = new Map();
    const classAttr = [];
    for (const p of parts) {
      for (const [c, sels] of p.color) {
        let list = color.get(c);
        if (!list) color.set(c, (list = []));
        if (sels.tooMany) list.tooMany = true;
        for (const sel of sels) {
          if (list.length < 50) list.push(sel);
          else list.tooMany = true;
        }
      }
      for (const t of p.classAttr) if (!classAttr.some((x) => x.op === t.op && x.v === t.v && x.i === t.i)) classAttr.push(t);
    }
    return { color, classAttr };
  }

  // ---- 4.122: style files of another host (owner decision Q11) ----
  // Firefox hides the rules of a style file from another host, and one such file switches every index
  // off (stripe.com). When its server allows reading it (CORS), read the same file once more, cache
  // first and without cookies, and look the rules up in that copy. The page never gets the copy. Asked for at
  // the first pass that meets one: nationalgeographic.com's `load` comes so late that ~4000 elements were tested for
  // ::before/::after boxes one by one (1.0-1.5 s for 39 boxes).
  const COPY_MAX_BYTES = 1024 * 1024; // per file
  const COPY_MAX_TOTAL = 3 * 1024 * 1024; // per page
  const COPY_MAX_FILES = 100; // per page
  const COPY_BATCH = 8; // files read at the same time
  const sheetCopies = new WeakMap(); // sheet -> readable copy
  const isBlind = (s) => { try { return !s.cssRules; } catch (e) { return true; } };
  const readableSheet = (s) => (s && !s.disabled && sheetCopies.get(s)) || s;

  /** Pure: may this style file be read again? Only web addresses, not the services we ignore anyway. */
  const copyAllowed = (href) => /^https?:\/\//i.test(href || '') && !isInertSheet(href);

  /** The text of a style file, or null: refused, not CSS, too big, or incomplete without its @import files. */
  async function fetchSheetText(url, max) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const r = await fetch(url, { mode: 'cors', cache: 'force-cache', credentials: 'omit', priority: 'low', signal: controller ? controller.signal : undefined });
    const b = await readLimited(r, controller, max, /^text\/css\b/);
    if (!b) return null;
    const text = await b.text(); // may be empty (stripe.com has such a file)
    return /@import\b/i.test(text) ? null : { text, size: b.size };
  }

  async function copySheets(doc, win, st) {
    const job = st.sheetCopy;
    const copyOne = async (s) => {
      const got = job.files++ < COPY_MAX_FILES && copyAllowed(s.href) && await fetchSheetText(s.href, COPY_MAX_BYTES).catch(() => null);
      if (!got || (job.bytes += got.size) > COPY_MAX_TOTAL) return false;
      const media = s.media && s.media.mediaText;
      const copy = media ? new win.CSSStyleSheet({ media }) : new win.CSSStyleSheet();
      await copy.replace(got.text);
      sheetCopies.set(s, copy);
      return true;
    };
    // The first file alone: a server that refuses is asked once. stripe.com has 41 small files.
    for (let batch = 1; ; batch = COPY_BATCH) {
      const todo = blindSheets(doc).slice(0, batch);
      if (!todo.length || states.get(doc) !== st) return;
      const done = await Promise.all(todo.map(copyOne));
      // The indexes need every file: one that can't be read makes the others useless.
      if (done.includes(false)) { job.off = true; return; }
    }
  }

  function queueSheetCopies(doc) {
    const st = getState(doc);
    const win = doc.defaultView;
    if (!win || typeof fetch !== 'function' || typeof win.CSSStyleSheet !== 'function' || typeof win.setTimeout !== 'function') return;
    if (!st.sheetCopy) st.sheetCopy = { busy: false, off: false, files: 0, bytes: 0 };
    const job = st.sheetCopy;
    if (job.busy || job.off) return;
    job.busy = true;
    const run = () => copySheets(doc, win, st).catch(() => { job.off = true; }).then(() => { job.busy = false; });
    win.setTimeout(run, 0);
  }

  const blindSheets = (doc) => pageSheets(doc).filter((s) => !sheetCopies.has(s) && isBlind(s));

  /** The page's sheets, the unreadable ones replaced by our copy when there is one. */
  function sheetsOf(doc) {
    const sheets = pageSheets(doc);
    if (sheets.some((s) => !sheetCopies.has(s) && isBlind(s))) queueSheetCopies(doc);
    return sheets.map(readableSheet);
  }

  /** The page's sheets (document, adopted, shadow roots), without our own <style> elements. */
  function pageSheets(doc) {
    const out = [];
    const add = (root) => {
      if (!root) return;
      try {
        for (const s of Array.from(root.styleSheets || [])) {
          const id = s.ownerNode && s.ownerNode.id;
          if ((!id || !id.startsWith('dark-passenger')) && !isInertSheet(s.href)) out.push(s);
        }
      } catch (e) { /* ignore */ }
      try { for (const s of Array.from(root.adoptedStyleSheets || [])) out.push(s); } catch (e) { /* ignore */ }
    };
    add(doc);
    for (const sr of getState(doc).shadowRoots) add(sr);
    return out;
  }

  // The page's index, rebuilt when its sheets change (count or top-level rules: CSS-in-JS inserts
  // rules without a DOM change); at most every CLASS_INDEX_MIN_MS, null meanwhile (re-read as before).
  /** Selectors of the rules that use var(name) for more than movement; null when that can't be told. */
  function varUseSelectors(sheets, name) {
    return varUseIndex(sheets, [name]).get(name);
  }

  /** The same for several names in one walk: reading every rule once per name took ~0.9 s on stripe.com (4.104). */
  function varUseIndex(sheets, names) {
    const out = new Map(names.map((n) => [n, []]));
    const unknown = (n) => out.set(n, null);
    const walk = (list, outer) => {
      for (const r of Array.from(list)) {
        if (r.href !== undefined && r.styleSheet !== undefined) {
          let inner;
          try { inner = r.styleSheet && !isInertSheet(r.href) && r.styleSheet.cssRules; } catch (e) { return false; }
          if (inner && !walk(inner, outer)) return false;
          continue;
        }
        const cond = String(r.conditionText || '');
        if (cond.includes('--')) for (const n of names) if (cond.includes(n)) unknown(n); // @container style(--x: ...)
        let sel = outer;
        if (hasDeclarations(r, outer)) {
          if (r.selectorText !== undefined) sel = nestSelector(hostSelector(r.selectorText), outer);
          const css = r.style.cssText;
          if (css.includes('var(')) {
            for (const n of names) {
              const sels = out.get(n);
              const use = sels && varUse(css, n);
              if (!use) continue;
              if (use === 'alias' || sels.length > MAX_SHEET_SELECTORS) unknown(n);
              else sels.push(sel);
            }
          }
        }
        if (r.cssRules && r.cssRules.length && !walk(r.cssRules, sel)) return false;
      }
      return true;
    };
    for (const s of sheets) {
      let rules;
      // The copy the other indexes made: reading the browser's rules again was 120 ms (specialized.com, 4.180).
      try { rules = plainSheet(s, s.cssRules.length).cssRules; } catch (e) { rules = null; }
      if (!rules || !walk(rules, '')) return new Map(names.map((n) => [n, null]));
    }
    return out;
  }

  const BIG_SUBTREE = 300;
  /** Do these elements hold at least `min` elements together? */
  function subtreesReach(els, min) {
    let n = 0;
    for (const el of els) if ((n += el.getElementsByTagName('*').length) >= min) return true;
    return false;
  }
  /**
   * Elements to re-read after `root` got new size variables (--nav-overlay-top: 74px): those whose rules use them.
   * lonelyplanet.com sets one on its navigation, and all 5116 elements inside were read again (4.111).
   * null: re-read the whole subtree. Only worth it for many elements (subtreesReach): it reads the sheets.
   */
  function sizeVarTargets(a, root, names, batch) {
    for (const sr of a.shadowMos.keys()) if (sr.host && root.contains(sr.host)) return null; // variables reach into shadow trees
    const sheets = sheetsOf(a.doc);
    let sig;
    try { sig = sheetSig(sheets); } catch (e) { return null; }
    if (!a.varUses || a.varUses.sig !== sig) a.varUses = { sig, sels: new Map() };
    const found = new Set();
    for (const name of names) {
      if (varUse(root.getAttribute('style'), name)) return null;
      if (!a.varUses.sels.has(name)) {
        const fresh = Array.from(new Set([name, ...batch])).filter((n) => !a.varUses.sels.has(n));
        for (const [n, found] of varUseIndex(sheets, fresh)) a.varUses.sels.set(n, found);
      }
      const sels = a.varUses.sels.get(name);
      if (!sels) return null;
      try {
        for (const sel of sels) {
          if (root.matches(sel)) return null;
          for (const el of Array.from(root.querySelectorAll(sel))) found.add(el);
        }
        for (const el of Array.from(root.querySelectorAll('[style*="' + name + '"]'))) {
          const use = varUse(el.getAttribute('style'), name);
          if (use === 'alias') return null;
          if (use) found.add(el);
        }
      } catch (e) {
        return null; // a selector we can't evaluate
      }
      if (found.size > MAX_SHEET_TARGETS) return null;
    }
    return Array.from(found);
  }

  // `fresh`: also when it was built a moment ago and a sheet came since (not knowing would cost a whole-page re-read).
  function classIndexFor(a, fresh) {
    const sheets = sheetsOf(a.doc);
    let sig;
    try { sig = sheetSig(sheets); } catch (e) { return null; }
    const c = a.classIdx;
    if (c && c.sig === sig) return c.idx;
    const now = Date.now();
    if (c && !fresh && now - c.t < CLASS_INDEX_MIN_MS) return null;
    a.classIdx = { sig, t: now, idx: perSheetIndex(CLASS_PARTS, sheets, colorClassIndex, mergeClassIndex) };
    return a.classIdx.idx;
  }

  // Ancestors of el (through shadow hosts), outermost first, html included.
  function ancestorsOf(el) {
    const out = [];
    if (!el.isConnected) return out; // removed since: not themed, so nothing above it is needed
    for (let p = parentOf(el); p; p = parentOf(p)) out.unshift(p);
    return out;
  }

  function expandRoots(doc, roots) {
    const out = [];
    const seen = new Set(); // a root inside one that is already expanded adds nothing
    for (const r of roots) {
      if (seen.has(r) || !r.isConnected) continue;
      out.push(r);
      if (!r.querySelectorAll) continue;
      for (const d of Array.from(r.querySelectorAll('*'))) {
        out.push(d);
        seen.add(d);
      }
    }
    // Nodes of a huge drawing never reach a pass: thousands of them filled whole passes (4.104).
    const win = doc.defaultView;
    return withShadows(doc, win ? withoutBigArtworks(out, win, getState(doc)) : out);
  }

  // Ancestor chain through shadow hosts, outermost first.
  function hostChain(el) {
    const chain = [];
    for (let cur = el; cur; ) {
      chain.unshift(cur);
      const rn = cur.getRootNode ? cur.getRootNode() : null;
      cur = shadowHost(rn);
    }
    return chain;
  }

  // Document order that treats a shadow tree as sitting right after its host.
  function docOrder(a, b) {
    if (a === b) return 0;
    const ca = hostChain(a);
    const cb = hostChain(b);
    let i = 0;
    while (i < ca.length && i < cb.length && ca[i] === cb[i]) i++;
    if (i === ca.length) return -1;
    if (i === cb.length) return 1;
    return ca[i].compareDocumentPosition(cb[i]) & 4 ? -1 : 1;
  }

  /** The same for a page without shadow roots: one DOM call per comparison instead of about nine (4.104). */
  function lightOrder(a, b) {
    if (a === b) return 0;
    return a.compareDocumentPosition(b) & 4 ? -1 : 1;
  }

  // Drawn although they have no box of their own: parts of an SVG picture (through <use>) and the options of a closed list.
  const BOXLESS = /^(option|optgroup|datalist|select)$/;

  /**
   * Splits the queue in what to theme now and closed boxes to leave alone: {now, boxes: hidden element -> its queued elements}.
   * Reading an element without a box is many times slower, and most menus are never opened (4.111).
   */
  function parkHidden(items, win) {
    const now = [];
    const boxes = new Map();
    let box = null;
    for (const el of items) {
      const free = el.namespaceURI === SVG_NS || BOXLESS.test(el.localName);
      if (!free && box && box.contains(el)) boxes.get(box).push(el);
      else if (!free && typeof el.checkVisibility === 'function' && el.isConnected && !el.checkVisibility() &&
          win.getComputedStyle(el).display !== 'contents') { // open, only without a box of its own
        box = el;
        boxes.set(el, [el]);
      } else now.push(el);
    }
    return { now, boxes };
  }

  // A closed box is themed when it opens. The size observer reports it after layout and before paint, so the
  // light colors are never on screen. Its children are watched too: a box may open as display: contents or inline.
  function parkBoxes(a, boxes) {
    for (const [box, els] of boxes) {
      if (NO_PAINT.has(box.localName)) continue;
      // Queued again while still closed (a late stylesheet): nothing that waits already is forgotten.
      const old = a.parked.get(box);
      if (old && old.els) {
        for (const el of els) old.els.add(el);
        continue;
      }
      const entry = { box, els: new Set(els) };
      for (const el of [box, ...Array.from(box.children || []).slice(0, 20)]) {
        a.parked.set(el, entry);
        for (const o of [a.opened, a.seen]) {
          if (!o) continue;
          o.unobserve(el);
          o.observe(el);
        }
      }
    }
  }

  function onOpened(a, entries) {
    if (active !== a) return;
    const els = [];
    for (const e of entries) {
      const entry = a.parked.get(e.target);
      a.opened.unobserve(e.target);
      if (a.seen) a.seen.unobserve(e.target);
      a.parked.delete(e.target);
      if (entry && entry.els) {
        for (const el of entry.els) if (el.isConnected) els.push(el);
        entry.els = null;
      }
    }
    if (!els.length) return;
    // Straight away, in front of any queued work: the next thing the browser does is paint it.
    a.carry = els.concat(a.carry);
    flush(false);
  }

  // While the page is being parsed its end arrives in small pieces, and every pass has a fixed cost that also holds
  // the parser back (workspace.google.com: 18 passes for ~240 elements, ~1.5 s on a slow CPU, 4.104). The anti-flash
  // blanket still covers new elements, so a few of them can wait for the next ones. Pure, unit-tested: ms to wait.
  const PARSE_PASS_MS = 500;
  const PARSE_PASS_ROOTS = 250;
  function parseWait({ loading, covered, carry, roots, since }) {
    if (!loading || !covered || carry || roots >= PARSE_PASS_ROOTS || since >= PARSE_PASS_MS) return 0;
    return PARSE_PASS_MS - since;
  }

  /** Pure: element -> its kind: tag and classes, its own and its parent's. */
  function kindsOf(els) {
    const own = new Map();
    const name = (el) => {
      let n = own.get(el);
      if (n === undefined) own.set(el, (n = el.localName + '.' + (el.getAttribute('class') || '')));
      return n;
    };
    return new Map(els.map((el) => [el, name(el) + '<' + (el.parentElement ? name(el.parentElement) : '')]));
  }
  /** Pure: the first and the last element of each kind, in page order; null when that is more than half of them. */
  function samplePage(kinds) {
    const first = new Map(), last = new Map();
    for (const [el, k] of kinds) {
      if (!first.has(k)) first.set(k, el);
      last.set(k, el);
    }
    const pick = new Set([...first.values(), ...last.values()]);
    return pick.size * 2 > kinds.size ? null : Array.from(kinds.keys()).filter((el) => pick.has(el));
  }

  const MOVED_KINDS_MAX = 0.1; // of the kinds on the page
  /**
   * Something happened that can recolor the page, but mostly doesn't: a style file of another host that we can't read
   * (trekbikes.com's chat and popup widgets: 5800 elements read again for each, 4.180), a class or style on <html> or
   * <body>. A sample of the page is read again; returns the elements to read again: none, those of the few kinds that
   * look different now, or all of `parts` when many do or a sample won't do. parts: [<html>], or elements with all in them.
   */
  function recoloredParts(a, st, parts) {
    const html = a.doc.documentElement;
    if (!st.htmlDone || a.onIdle || a.carry.length || a.roots.has(html) || a.roots.has(a.doc.body)) return parts;
    const all = new Set();
    for (const p of parts) if (p.isConnected && !all.has(p)) for (const el of [p, ...Array.from(p.querySelectorAll('*'))]) all.add(el);
    const list = Array.from(all);
    const known = list.filter((el) => st.effBg.has(el));
    if (parts[0] !== html) {
      if (known.length < list.length / 2) return parts;
      known.sort(st.shadowRoots.size ? docOrder : lightOrder);
    }
    const kinds = kindsOf(known);
    const els = samplePage(kinds);
    if (!els) return parts;
    const now = a.opened ? parkHidden(els, a.win).now : els; // closed boxes are read when they open
    // The color is compared as it shows: whether it is written or inherited depends on the rules we can read.
    const look = (el) => [st.origBgCss.get(el), st.shownColor.get(el), ...Array.from(st.written.get(el) || []).filter(([p, v]) => !(p === 'color' ? st.shownColor.has(el) : /^(fill|stroke)$/.test(p) && v === st.shownColor.get(el))).map((w) => w.join(':')).sort()].join('|');
    const before = now.map(look);
    try {
      applyToElements(a.doc, a.win, now);
    } catch (e) { return parts; }
    const moved = now.filter((el, i) => look(el) !== before[i]);
    if (!moved.length) return [];
    const names = new Set(moved.map((el) => kinds.get(el)));
    if (moved.includes(html) || moved.includes(a.doc.body) || names.size > MOVED_KINDS_MAX * new Set(kinds.values()).size) return parts;
    return Array.from(kinds.keys()).filter((el) => names.has(kinds.get(el)));
  }

  function flush(force) {
    const a = active;
    if (!a) return null;
    a.scheduled = false;
    drainRecords();
    const st = getState(a.doc);
    const html = a.doc.documentElement;
    const pending = !force && (a.doc.readyState === 'loading' || !!a.onIdle) && stylesheetsPending(a);
    if (!pending) a.waitSince = 0;
    else {
      // Computed colors are wrong until the page's stylesheets arrive; wait, once and bounded. Also after the page is
      // parsed, until it has been themed once: stripe.com's sheets come later than that (4.111).
      if (!a.waitSince) a.waitSince = Date.now();
      if (Date.now() - a.waitSince < STYLESHEET_WAIT_MS) {
        a.scheduled = true;
        a.win.setTimeout(() => {
          a.scheduled = false;
          scheduleFlush();
        }, 50);
        return null;
      }
    }
    const hold = force || !a.lastPass ? 0 : parseWait({ loading: a.doc.readyState === 'loading', covered: !!a.onIdle, carry: a.carry.length, roots: a.roots.size, since: Date.now() - a.lastPass });
    if (hold) { // at DOMContentLoaded content.js flushes what is left
      a.scheduled = true;
      a.win.setTimeout(() => {
        if (active !== a) return;
        a.scheduled = false;
        scheduleFlush();
      }, hold);
      return null;
    }
    if (a.unsure) {
      a.unsure = false;
      a.doubt.clear();
      for (const el of recoloredParts(a, st, [html])) a.roots.add(el);
    } else if (a.doubt.size) {
      const parts = Array.from(a.doubt);
      a.doubt.clear();
      for (const el of recoloredParts(a, st, parts)) a.roots.add(el);
    }
    const roots = Array.from(a.roots);
    a.roots.clear();
    // A whole-page re-read is planned (a burst of late sheets) and the body is read now: this one sees them all.
    if (a.rootTimer && roots.includes(a.doc.body)) {
      a.win.clearTimeout(a.rootTimer);
      a.rootTimer = 0;
      a.rootDirtySince = 0;
    }
    // html paints the ground when the page leaves it see-through, in the color its body had when it was read: with the
    // style file that colors the body late, smithsonianmag.com kept the gray of a white card on slow later visits.
    if (st.htmlDone && html && roots.includes(a.doc.body) && !roots.includes(html)) roots.unshift(html);
    // Whole-page re-reads (html/body roots: initial pass, theme-class toggles) queue behind
    // the small subtrees that mutations add, so new content is themed within a frame even
    // while a 13k-element page (Wikipedia) is still being worked through (4.17).
    const { first, carry } = prioritize(a.carry, roots, html, a.doc.body, (rs) => expandRoots(a.doc, rs), ancestorsOf);
    let list = first;
    if (!st.htmlDone && a.doc.body && html) {
      list.unshift(html);
      st.htmlDone = true;
    }
    if (list.length > 1) list = splitBatch(list, Infinity).batch.sort(st.shadowRoots.size ? docOrder : lightOrder);
    // Always full batches: per-batch overhead (sheet scans, commit restyle) made small batches far
    // costlier in total (4.104 measurement: allrecipes scroll 1 fps with ~50-element batches).
    let queue = splitBatch(list.concat(carry), Infinity).batch;
    if (a.opened) {
      const { now, boxes } = parkHidden(queue, a.win);
      queue = now;
      parkBoxes(a, boxes);
    }
    const split = splitBatch(queue, MAX_BATCH);
    a.carry = split.rest;
    let stats = null;
    if (split.batch.length) {
      try {
        stats = applyToElements(a.doc, a.win, split.batch);
        withPaused(() => watchImages(a, st, split.batch));
      } catch (e) {
        // Never break the page because of theming.
      }
      a.lastPass = Date.now();
    }
    if (active === a && (a.carry.length || a.roots.size)) scheduleFlush();
    else if (active === a && a.onIdle && a.doc.readyState !== 'loading' && !stylesheetsPending(a)) {
      // Parsed, stylesheets in, nothing queued: every element has been themed once (4.29). A sheet
      // that loads later re-queues its targets and brings us back here.
      const cb = a.onIdle;
      a.onIdle = null;
      try { cb(); } catch (e) { /* ignore */ }
    }
    return stats;
  }

  // Run the icon rule on newly added images, once they have loaded.
  function watchImages(a, st, list) {
    const ready = [];
    for (const el of list) {
      if (el.localName !== 'img' || st.iconSeen.has(el)) continue;
      st.iconSeen.add(el);
      if (el.complete && el.naturalWidth > 0) ready.push(el);
      else queueImage(a.doc, el);
    }
    if (ready.length) applyIconSlice(a.doc, ready);
  }

  /**
   * Watch for changes. opts.initialPass=false when a full pass (applyBaseline) has just run;
   * opts.onIdle runs once, the first time the parsed page has no queued work left.
   */
  function startObserver(doc, win, opts = {}) {
    stopObserver();
    const html = doc.documentElement;
    if (!html || typeof win.MutationObserver !== 'function') return false;
    const a = {
      doc,
      win,
      mo: null,
      shadowMos: new Map(), // shadow root -> its MutationObserver
      onRecords: null,
      roots: new Set(),
      carry: [],
      scheduled: false,
      pausedDepth: 0,
      waitSince: 0,
      lastPass: 0, // when the last theme pass ended (parseWait)
      failedLinks: new WeakSet(),
      sheetsSeen: new WeakSet(Array.from(doc.styleSheets || []).map((s) => s.ownerNode).filter(Boolean)), // links whose sheet was there when we read
      lastSheetBody: 0, // when an unreadable late sheet last re-read the whole body
      sheetListener: null,
      rootTimer: 0,
      hostTimer: 0,
      hostStep: 0, // how often custom elements were looked at again (watchHosts)
      rootDirtySince: 0,
      churn: new WeakMap(), // element -> recent class/style re-reads (4.80)
      shown: new WeakSet(), // elements re-read once after a script showed them
      late: new Set(), // elements that change too often, re-read at the end of the window
      lateTimer: 0,
      repairs: new WeakMap(), // element -> how often its style was put right lately (repairStyle)
      scratch: null, // an element of our own, to read an old style attribute
      doubt: new Set(), // the same for parts of the page: what a late style file names
      unsure: false, // something changed that may recolor the page, or nothing at all (recoloredParts)
      styles: new Set(), // <style> elements written late, not looked at yet (lateStyles)
      stylesTimer: 0,
      onIdle: typeof opts.onIdle === 'function' ? opts.onIdle : null,
      opened: null, // size observer of closed boxes (parkBoxes)
      seen: null, // the same for boxes without a size
      parked: new WeakMap(), // watched element -> {box, els}
    };
    if (typeof win.ResizeObserver === 'function') {
      a.opened = new win.ResizeObserver((entries) => onOpened(a, entries.filter((e) => e.target.checkVisibility())));
      // Inline boxes have no size to report: this one sees them, a frame late.
      if (typeof win.IntersectionObserver === 'function') a.seen = new win.IntersectionObserver((entries) => onOpened(a, entries.filter((e) => e.isIntersecting)));
    }
    a.onRecords = (records) => {
      if (active !== a) return;
      routeRecords(a, records);
      if (a.roots.size) scheduleFlush();
    };
    a.mo = new win.MutationObserver(a.onRecords);
    // Ticking a box changes no attribute, but the page's :checked rules recolor it and what stands beside it.
    a.onTick = (e) => {
      if (active !== a) return;
      const t = (e.composedPath && e.composedPath()[0]) || e.target; // 'input' also comes out of components
      for (const el of tickedParts(t)) a.roots.add(el);
      if (a.roots.size) scheduleFlush();
    };
    doc.addEventListener('input', a.onTick, { capture: true, passive: true });
    // A stylesheet that finishes loading after we themed elements changes their computed
    // colors: re-queue the whole body.
    a.sheetListener = (e) => {
      const t = e.target;
      if (!t || t.localName !== 'link') return;
      // Only stylesheets: preload/prefetch/icon links fire load too, and their null sheet read as
      // "can't tell" = the whole body again (ikea.com: 1056 whole-page re-reads in one visit, 4.104).
      if (!isStylesheetLink(t)) return;
      if (e.type === 'error') a.failedLinks.add(t);
      else if (!getState(doc).htmlDone) a.sheetsSeen.add(t); // nothing is read yet
      else if (doc.body && getState(doc).htmlDone && !isInertSheet(t.href)) {
        // The same file already applies through another <link> (ikea.com loads several sheets twice):
        // nothing can change color.
        if (sameSheetLoaded(doc, t, a.sheetsSeen)) return;
        // Loaded as media="print" and switched to "all" by its onload (sanity.io, airbnb.com): paints nothing yet,
        // and Firefox fires load again after the switch (4.111).
        if (!sheetApplies(win, t)) return;
        a.sheetsSeen.add(t);
        // Re-read only what the new sheet can recolor; whole body when we can't tell.
        const targets = queueSheetTargets(a, t.sheet);
        // Only hover colors in it: one pass, which also repeats the new :hover rules (4.106).
        if (targets && !targets.length && stateBgRules([t.sheet]).length) a.roots.add(t);
      }
      scheduleFlush();
    };
    doc.addEventListener('load', a.sheetListener, true);
    doc.addEventListener('error', a.sheetListener, true);
    if (doc.readyState !== 'complete' && win.addEventListener) {
      a.paleReady = () => { if (active === a) readPaleText(a, false); };
      a.paleLoad = () => { if (active === a) readPaleText(a, true); };
      doc.addEventListener('DOMContentLoaded', a.paleReady, { once: true });
      win.addEventListener('load', a.paleLoad, { once: true });
    }
    active = a;
    for (const sr of getState(doc).shadowRoots) registerShadow(doc, sr); // found by an earlier full pass
    watchHosts(a, true);
    observeAll(a);
    if (unread && unread.doc === doc && opts.initialPass === false && a.opened) parkBoxes(a, unread.boxes);
    unread = null;
    watchPhotoText(a);
    if (doc.body && opts.initialPass !== false) {
      a.roots.add(doc.body);
      scheduleFlush();
    }
    return true;
  }

  function stopObserver() {
    const a = active;
    if (!a) return;
    active = null;
    if (a.hostTimer) a.win.clearTimeout(a.hostTimer);
    if (a.rootTimer) a.win.clearTimeout(a.rootTimer);
    if (a.lateTimer) a.win.clearTimeout(a.lateTimer);
    if (a.stylesTimer) a.win.clearTimeout(a.stylesTimer);
    a.mo.disconnect();
    for (const mo of a.shadowMos.values()) mo.disconnect();
    a.shadowMos.clear();
    if (a.opened) a.opened.disconnect();
    if (a.seen) a.seen.disconnect();
    if (a.photoIo) a.photoIo.disconnect();
    a.doc.removeEventListener('load', a.sheetListener, true);
    a.doc.removeEventListener('error', a.sheetListener, true);
    a.doc.removeEventListener('input', a.onTick, true);
    if (a.paleLoad) {
      a.doc.removeEventListener('DOMContentLoaded', a.paleReady);
      a.win.removeEventListener('load', a.paleLoad);
    }
  }

  /** Process everything queued right now; `wait`: unless stylesheets are still loading (at DOMContentLoaded). Returns stats or null. */
  function flushObserver(wait) {
    if (!active) return null;
    return flush(!wait);
  }

  function isObserving() {
    return !!active;
  }

  /** Elements and roots still queued for the observer (0 when idle or not observing). */
  function pendingWork() {
    return active ? active.carry.length + active.roots.size + active.doubt.size + (active.unsure ? 1 : 0) : 0;
  }

  const COLOR_TRANSITION = /color$|shadow$|^--|^(background|background-image|border|border-(top|right|bottom|left|block|inline)|outline|fill|stroke|filter|text-decoration)$/;
  const MOTION_PROPS = 'transform, translate, rotate, scale, opacity, visibility, left, top, right, bottom, width, height, min-width, max-width, ' +
    'min-height, max-height, margin-left, margin-top, margin-right, margin-bottom, padding-left, padding-top, padding-right, padding-bottom, ' +
    'flex-basis, flex-grow, grid-template-rows, grid-template-columns, row-gap, column-gap, clip-path, background-position-x, background-position-y, background-size, stroke-dashoffset';
  /** Pure: a computed transition-property list without its color properties ('none' when nothing is left). */
  function motionOnly(list) {
    const props = String(list || '').split(',').map((p) => p.trim()).filter(Boolean);
    if (props.includes('all')) return MOTION_PROPS;
    return props.filter((p) => p !== 'none' && !COLOR_TRANSITION.test(p)).join(', ') || 'none';
  }

  const FREEZE_STYLE_ID = 'dark-passenger-freeze';

  /**
   * Run fn with all CSS transitions off (task 4.20). Sites that animate theme changes (VitePress:
   * `body { transition: background-color .5s }`) otherwise report mid-transition computed colors
   * right after we revert our overrides, so the light-render rows would contain our own dark
   * colors. Styles are flushed before the freeze is lifted, so no fade starts afterwards.
   */
  /** Transitions off while fn reads and writes; style flushes only (no layout: per batch). */
  function withFrozenStyles(doc, win, fn) {
    const root = doc.documentElement;
    const st = doc.createElement('style');
    st.id = FREEZE_STYLE_ID;
    st.textContent = '*,*::before,*::after{transition:none !important}';
    root.appendChild(st);
    try {
      return fn();
    } finally {
      win.getComputedStyle(doc.body || root).backgroundColor; // commit our values, transitions still off
      st.remove();
    }
  }

  /**
   * Colors handed to a picture drawn with <use> through custom properties in the svg's own style attribute
   * (thepioneerwoman.com's black logo: --primary on the svg, fill: var(--primary) in another file, which we
   * can't reach): [[name, color]]. Unit-tested.
   */
  function usePaintVars(el, cs) {
    const s = el.localName === 'svg' && el.style;
    if (!s || !s.length || !el.querySelector('use')) return [];
    const out = [];
    for (const name of Array.from(s)) {
      if (!name.startsWith('--') || name.startsWith('--dp-')) continue;
      const css = String(cs.getPropertyValue(name) || '').trim();
      if (Color.parse(css)) out.push([name, css]);
    }
    return out;
  }

  const PROBE_FILL = 'rgb(1, 2, 3)', PROBE_STROKE = 'rgb(3, 2, 1)', PROBE_COLOR = 'rgb(2, 1, 3)';
  /**
   * SVG templates (<symbol>, <defs>) are drawn through <use> and take the paint they don't set themselves from
   * there. Their own computed paint is then the default black: written on the template, it replaced the color of
   * every use (oxfam.org.uk's green logo turned gray, currentColor icons lost their button's color).
   * Returns Map(element -> { fill, stroke, color }: true = comes from outside the template), asked from the
   * browser by giving the box around the template three odd colors for one read.
   */
  function templatePaint(elements, win) {
    const out = new Map();
    const boxes = new Map(); // box around the template -> its elements
    for (const el of elements) {
      if (el.namespaceURI !== SVG_NS || !el.closest) continue;
      let tpl = null;
      for (let t = el.closest('symbol, defs'); t; t = t.parentElement && t.parentElement.closest('symbol, defs')) tpl = t;
      const box = tpl && tpl.parentElement;
      if (!box || !box.style) continue;
      if (boxes.has(box)) boxes.get(box).push(el);
      else boxes.set(box, [el]);
    }
    if (!boxes.size) return out;
    const own = new Map();
    for (const box of boxes.keys()) {
      own.set(box, box.getAttribute('style'));
      for (const [p, v] of [['transition', 'none'], ['fill', PROBE_FILL], ['stroke', PROBE_STROKE], ['color', PROBE_COLOR]]) box.style.setProperty(p, v, 'important');
    }
    try {
      for (const els of boxes.values()) for (const el of els) {
        const cs = win.getComputedStyle(el);
        const outside = (v) => v === PROBE_FILL || v === PROBE_STROKE || v === PROBE_COLOR;
        out.set(el, { fill: outside(cs.fill), stroke: outside(cs.stroke), color: cs.color === PROBE_COLOR });
      }
    } finally {
      for (const [box, style] of own) {
        if (style === null) box.removeAttribute('style');
        else box.setAttribute('style', style);
      }
    }
    return out;
  }

  let frozenDoc = null;
  function withoutTransitions(doc, win, fn) {
    const root = doc.documentElement;
    if (!root || frozenDoc === doc) return fn(); // inside another one: every start and end restyles the page
    const st = doc.createElement('style');
    st.id = FREEZE_STYLE_ID;
    st.textContent = '*,*::before,*::after{transition:none !important;animation-play-state:paused !important}';
    root.appendChild(st);
    const outer = frozenDoc;
    frozenDoc = doc;
    try {
      win.getComputedStyle(root).backgroundColor; // flush: running transitions are cancelled
      return fn();
    } finally {
      frozenDoc = outer;
      if (doc.body) win.getComputedStyle(doc.body).backgroundColor;
      void root.offsetWidth; // flush the final values while transitions are still off
      st.remove();
    }
  }

  /** Pure: true when every stop of `img` is opaque and within contrast 1.3 of `own` (one surface). */
  function evenGradientAnchor(img, own) {
    const stops = Color.extractColors(img).map((x) => Color.parse(x.css));
    if (!stops.length) return false;
    return stops.every((c) => c && c.a > 0.5 && Color.contrast(c, own) <= GRADIENT_SAME_CONTRAST);
  }

  const VEIL_LIGHT_L = 0.8;
  const GRADIENT_SIDES = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 };
  /**
   * Pure (4.166): the color of a straight gradient (one layer; up, down, left or right) under the middle of `r`, when it fills
   * the box `b`: a headline above the strong part of a fade still lies on the clear photo. Null when it is another kind.
   */
  function gradientAt(img, b, r) {
    const m = /^linear-gradient\((.*)\)$/.exec(String(img || '').trim());
    if (!m) return null;
    const parts = splitTop(m[1], (ch) => ch === ',').map((x) => x.trim());
    let deg = 180;
    if (/^to |deg$/.test(parts[0])) {
      const first = parts.shift();
      deg = first in GRADIENT_SIDES ? GRADIENT_SIDES[first] : parseFloat(first);
    }
    const w = b.right - b.left, h = b.bottom - b.top;
    if (![0, 90, 180, 270].includes(deg) || !(w > 0 && h > 0) || parts.length < 2) return null;
    const len = deg % 180 ? w : h;
    const x = ((r.left + r.right) / 2 - b.left) / w, y = ((r.top + r.bottom) / 2 - b.top) / h;
    const at = Math.max(0, Math.min(1, deg === 0 ? 1 - y : deg === 90 ? x : deg === 180 ? y : 1 - x));
    const stops = [];
    for (const part of parts) {
      const q = /^(.*?\)|\S+)((?:\s+-?[\d.]+(?:%|px))*)$/.exec(part);
      const c = q && Color.parse(q[1]);
      if (!c) return null;
      const pos = (q[2].match(/-?[\d.]+(?:%|px)/g) || [null]).map((v) => v && (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v) / len));
      for (const v of pos) stops.push({ c, at: v });
    }
    if (stops[0].at === null) stops[0].at = 0;
    if (stops[stops.length - 1].at === null) stops[stops.length - 1].at = 1;
    for (let i = 1; i < stops.length; i++) {
      if (stops[i].at === null) {
        let j = i;
        while (stops[j].at === null) j++;
        const step = (stops[j].at - stops[i - 1].at) / (j - i + 1);
        for (let k = i; k < j; k++) stops[k].at = stops[k - 1].at + step;
      }
      stops[i].at = Math.max(stops[i].at, stops[i - 1].at);
    }
    const j = stops.findIndex((x) => x.at >= at);
    if (j <= 0) return j ? stops[stops.length - 1].c : stops[0].c;
    const p = stops[j - 1], n = stops[j];
    const t = n.at > p.at ? (at - p.at) / (n.at - p.at) : 1;
    const a = p.c.a + (n.c.a - p.c.a) * t;
    const mix = (k) => (a > 0 ? (p.c[k] * p.c.a * (1 - t) + n.c[k] * n.c.a * t) / a : n.c[k]); // premultiplied, like the browser
    return { r: mix('r'), g: mix('g'), b: mix('b'), a };
  }

  /** Pure: the most see-through color of one gradient of another kind (radial, slanted): it is at least that strong everywhere. */
  function weakestStop(img) {
    const parts = splitTop(String(img || '').trim(), (ch) => ch === ',');
    if (parts.length !== 1 || !/gradient\(/.test(parts[0])) return null;
    const stops = Color.extractColors(parts[0]).map((x) => Color.parse(x.css));
    if (!stops.length || !stops.every((c) => c)) return null;
    if (!stops.every((c) => (Color.rgbToOklch(c).l >= VEIL_LIGHT_L) === (Color.rgbToOklch(stops[0]).l >= VEIL_LIGHT_L))) return null;
    return stops.reduce((a, c) => (c.a < a.a ? c : a));
  }

  const TONE_MIN_C = 0.08;
  /**
   * Pure: a shape in nearly the color of the colored surface it lies on (the glow on todoist.com's red button) is part
   * of that surface, not ink: as text it became a pale patch over the label. Unit-tested.
   */
  function isToneOnTone(c, under) {
    const a = Color.rgbToOklch(c), b = Color.rgbToOklch(under);
    if (a.c < TONE_MIN_C || b.c < TONE_MIN_C || Color.contrast(c, under) > 1.5) return false;
    const dh = Math.abs(a.h - b.h) % 360;
    return Math.min(dh, 360 - dh) <= 20;
  }

  /** Pure: `out` (the mapped anchor) moved by 30% of the light-theme OKLCH L step from `anchor` to `c`. */
  function shiftLike(out, anchor, c) {
    const o = Color.rgbToOklch(out);
    const dl = Color.rgbToOklch(c).l - Color.rgbToOklch(anchor).l;
    const rgb = Color.oklchToRgb({ l: Math.max(0, Math.min(1, o.l + 0.3 * dl)), c: o.c, h: o.h });
    return { r: rgb.r, g: rgb.g, b: rgb.b, a: out.a };
  }

  // Pure: classify RGBA pixels of a small image as a dark monochrome icon on transparency.
  /**
   * Whether a url() background image is dropped (a light texture behind text). Pure, unit-tested.
   * Roots always drop. A picture scaled to its box (cover/contain) is content (Moodle course cards,
   * `.card-img-top`). Icon sprites often keep the default `repeat`, so only big repeating boxes
   * *behind text* count as tiles. A box with no text of its own is a picture/banner: keep it.
   */
  // 4.143: inkscape.org turns its dark cards light with `filter: invert(1)` on the list around them. On
  // our page they are what we want without it: dark boxes with light text, white icons.
  const FLIP_LEVELS = 3;
  /** Pure: a filter that does nothing but invert everything. */
  function isFullInvert(filter) {
    return /^invert\((1|100%)\)$/.test(String(filter || '').trim());
  }
  /** The box the site inverts as a whole around this dark box (or the box itself), or null. Photos in it, or a second filter, keep it. */
  function invertedBox(el, win, seen) {
    for (let e = el, i = 0; e && i < FLIP_LEVELS; e = e.parentElement, i++) {
      if (seen.has(e)) { if (seen.get(e)) return e; continue; }
      let ok = isFullInvert(win.getComputedStyle(e).filter) && (e.textContent || '').trim() !== '';
      if (ok) {
        for (const pic of e.querySelectorAll('img, video, canvas')) {
          const r = pic.getBoundingClientRect();
          if (r.width > 96 || r.height > 96 || win.getComputedStyle(pic).filter !== 'none') { ok = false; break; }
        }
      }
      seen.set(e, ok);
      if (ok) return e;
    }
    return null;
  }

  const OWN_BOX_ALPHA = 0.5;
  const OWN_BOX_MAX_TEXTS = 60;
  /** Whether every text inside el sits on a descendant with its own background (color a >= 0.5 or picture). */
  function textOnOwnBoxes(el, win) {
    const doc = el.ownerDocument;
    const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    const known = new Map();
    let n = 0;
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.nodeValue.trim()) continue;
      if (++n > OWN_BOX_MAX_TEXTS) return false;
      let ok = false;
      for (let p = t.parentElement; p && p !== el; p = p.parentElement) {
        if (known.has(p)) { ok = known.get(p); if (ok) break; continue; }
        const cs = win.getComputedStyle(p);
        // Also a name only for screen readers, 1 px big: the picture is the logo itself (embl.org).
        if (cs.display === 'none' || cs.visibility === 'hidden' || (cs.position === 'absolute' && parseFloat(cs.width) <= 1 && parseFloat(cs.height) <= 1)) { ok = true; known.set(p, true); break; }
        const c = Color.parse(cs.backgroundColor);
        const own = (c && c.a >= OWN_BOX_ALPHA) || (cs.backgroundImage && cs.backgroundImage !== 'none');
        known.set(p, own);
        if (own) { ok = true; break; }
      }
      if (!ok) return false;
    }
    return n > 0 || iconOnOwnDisc(el, win);
  }

  const DISC_MIN_SHARE = 0.6;
  /** A small frame with a drawing and no text (delonghi.com's chat button): does the drawing bring its own disc or box? */
  function iconOnOwnDisc(el, win) {
    const min = DISC_MIN_SHARE * Math.min(win.innerWidth, win.innerHeight);
    if (!(min > 0)) return false;
    for (const p of Array.from(el.querySelectorAll('div, span, a, button, circle, rect, ellipse')).slice(0, 60)) {
      const r = p.getBoundingClientRect();
      if (r.width < min || r.height < min) continue;
      const cs = win.getComputedStyle(p);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const c = Color.parse(p.namespaceURI === SVG_NS ? cs.fill : cs.backgroundColor);
      if (c && c.a >= OWN_BOX_ALPHA && !(parseFloat(cs.fillOpacity) < OWN_BOX_ALPHA)) return true;
    }
    return false;
  }

  /** Is the text of this box light on the light page: its first heading or paragraph, else the box itself? */
  function lightTextIn(el, win, known) { // known: colors recorded before we wrote ours
    const t = el.querySelector('h1, h2, h3, p') || el;
    const c = Color.parse((known && known.get(t)) || win.getComputedStyle(t).color);
    return !!c && Color.luminance(c) > 0.5;
  }

  function shouldDropBgImage({ isRoot, repeat, size, hasText, width, height, vw, darkButton }) {
    if (isRoot) return true;
    const tile = String(repeat || '').split(',').some((x) => x.trim() !== 'no-repeat');
    const sized = /cover|contain/.test(String(size || ''));
    const bigTile = tile && !sized && hasText && width >= 64 && height >= 64;
    // The light skin of an old-style button: a strip repeated only sideways under a dark label
    // (manchester.ac.uk's Search, a white GIF of another host: white on white).
    if (darkButton && hasText && width >= 40 && String(repeat || '').split(',').every((x) => x.trim() === 'repeat-x')) return true;
    // An image drawn at an explicit size well under the box (data.gov's hero icon cluster at 35%)
    // is an illustration beside the text, not a texture behind it: kept (4.59).
    const first = String(size || '').split(',')[0].trim().split(/\s+/)[0];
    let m;
    const partial = !tile && (((m = first.match(/^([\d.]+)%$/)) && Number(m[1]) < 70) ||
      ((m = first.match(/^([\d.]+)px$/)) && width > 0 && Number(m[1]) < 0.7 * width));
    const wideText = !sized && !partial && vw > 0 && width >= vw * 0.5 && hasText;
    return bigTile || wideText;
  }

  // Task 4.19: inline text highlights (inline code chips, <mark>, tags) stay subtle on a dark page:
  // slightly lighter than what is around them, never a bright patch. Designers' dark themes put
  // such chips ~0.05-0.10 OKLab L above the page (scikit-learn: 0.21 -> 0.30).
  const GRADIENT_SAME_CONTRAST = 1.3; // light stops this close to the bg color follow its mapping
  const GRADIENT_EVEN_CONTRAST = 1.6; // light stops this close: one surface
  const GRADIENT_DARK_LUM = 0.18;
  /** A gradient from a dark stop to a middle one: only light text can stand on all of it. Pure. */
  function isLightTextGradient(lightest, darkest) {
    return Color.luminance(darkest) <= GRADIENT_DARK_LUM && Color.luminance(lightest) <= 0.4;
  }
  const DARK_GROUND_LUM = 0.18; // light-page surface this dark: pictures drawn on it are kept (4.89) // all mapped stops this dark: a dark surface for text contrast
  const SVG_SCENERY_AREA = 0.02; // share of the viewport: bigger SVG shapes are filled like backgrounds

  // Task 4.31: python.org's "PYTHON is for EVERYONE." artwork is one SVG: dark letter paths drawn
  // on top of light blue / orange / yellow chip paths. The chips keep their colors, so mapping the
  // letters as text made white text on light chips. A dark glyph whose center lies on a light or
  // colored shape drawn earlier in the same SVG keeps its color, like the artwork it belongs to.
  const SVG_BACKDROP_L = 0.6;
  const SVG_BACKDROP_C = 0.1;
  const SVG_GLYPH_MAX_L = 0.5;

  /** Pure: is a dark glyph (OKLab L, rect) drawn on one of these earlier shapes {rect, L, C}? */
  function glyphOnShapes(glyphL, rect, shapes) {
    if (!(glyphL < SVG_GLYPH_MAX_L)) return false;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return shapes.some((s) => (s.L >= SVG_BACKDROP_L || s.C >= SVG_BACKDROP_C) &&
      s.rect.width > rect.width * 0.5 && s.rect.height > rect.height * 0.5 &&
      cx >= s.rect.left && cx <= s.rect.left + s.rect.width && cy >= s.rect.top && cy <= s.rect.top + s.rect.height);
  }

  /**
   * Pure: is a dark colored rect the field of a flag: at least 3 light vivid shapes {rect, L, C} drawn
   * after it lie on it (the EU flag in eib.org's logo turned pale blue and its stars vanished)?
   */
  function isFlagField(o, rect, later) {
    if (!(o.l < SVG_GLYPH_MAX_L) || o.c < SVG_BACKDROP_C || !(rect.width > 0 && rect.height > 0)) return false;
    let n = 0;
    for (const s of later) {
      if (s.L < SVG_BACKDROP_L || s.C < SVG_BACKDROP_C || s.rect.width > rect.width * 0.5) continue;
      const cx = s.rect.left + s.rect.width / 2;
      const cy = s.rect.top + s.rect.height / 2;
      if (cx > rect.left && cx < rect.left + rect.width && cy > rect.top && cy < rect.top + rect.height && ++n >= 3) return true;
    }
    return false;
  }

  /**
   * Pure: a short thin bar (w x h px), dark on a light surface or light on a dark one (leeds.ac.uk's white menu
   * arrows): a stroke of an icon such as a menu button (4.92).
   */
  function isIconBar(w, h, color, under, min = 8) {
    if (!(w > 0 && h > 0) || Math.min(w, h) > 4 || Math.max(w, h) > 48 || Math.max(w, h) < min) return false;
    if (!color || color.a < 0.5 || !under) return false;
    const l = Color.rgbToOklch(color).l;
    const lu = Color.rgbToOklch(under).l;
    // Up to a middle tone: white menu lines on csid.ro's red bar.
    return (l < 0.45 && lu > 0.8) || (l > 0.8 && lu < 0.58);
  }

  /**
   * Pure: is this light circle the knob of a switch: alone in a pill with a color of its own? Values are computed
   * ones: { width, height, radius, bg }. A dark theme keeps the knob light, or on and off look the same.
   */
  function isSwitchKnob(knob, track) {
    const w = parseFloat(knob.width), h = parseFloat(knob.height);
    const tw = parseFloat(track.width), th = parseFloat(track.height);
    if (!(w >= 8 && w <= 44 && Math.abs(w - h) <= 1)) return false;
    const round = (r, side, share) => parseFloat(r) >= (/%/.test(r) ? share * 100 : share * side);
    if (!round(knob.radius, h, 0.45)) return false;
    if (!(tw >= 1.4 * w && tw <= 3.2 * w && th >= 0.5 * h && th <= 2 * h) || !round(track.radius, th, 0.4)) return false;
    if (!knob.bg || knob.bg.a < 0.9 || !track.bg || track.bg.a < 0.1) return false;
    const o = Color.rgbToOklch(knob.bg);
    return o.l >= 0.93 && o.c <= 0.03 && Color.contrast(knob.bg, track.bg) >= 1.1;
  }

  /** Pure: a tick or chevron drawn with two borders of a small turned box; nothing else draws it, so it is a glyph. */
  function isCssCorner(cs) {
    if (!(parseFloat(cs.width) <= 24 && parseFloat(cs.height) <= 24)) return false;
    const m = /^matrix\(([^)]+)\)$/.exec(cs.transform || '');
    if (!m || Math.abs(parseFloat(m[1].split(',')[1])) < 0.1) return false;
    const [t, r, b, l] = SIDES.map((s) => (parseFloat(cs.getPropertyValue(`border-${s}-width`)) || 0));
    const lines = [t, r, b, l].filter((w) => w > 0);
    return lines.length === 2 && Math.max(...lines) <= 6 && (t > 0) !== (b > 0) && (r > 0) !== (l > 0);
  }
  /** Pure: one short line drawn with the border of a box without height or width: half of a plus sign (iittala.com), a menu bar. */
  function isCssStroke(cs) {
    const [w, h] = [parseFloat(cs.width), parseFloat(cs.height)];
    const [t, r, b, l] = SIDES.map((s) => (parseFloat(cs.getPropertyValue(`border-${s}-width`)) || 0));
    // The computed size can hold the border itself (box-sizing: border-box).
    const flat = (size, line, across, others) => size <= line + 0.5 && across >= 6 && across <= 32 && line > 0 && line <= 4 && !others;
    return flat(h, t + b, w, r + l) || flat(w, r + l, h, t + b);
  }
  /** Pure: a knob stays lighter than its track; on a middle gray the text rule would pick dark (ecco.com's consent). */
  function lightKnob(m, css, track) {
    const now = Color.parse(m.css);
    return now && track && Color.luminance(now) < Color.luminance(track) ? { css, same: true } : m;
  }
  const TICK_SEL = 'input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch]';
  const CONTROL_SEL = 'input,select,textarea,[role=checkbox],[role=radio],[role=switch]';
  /** Pure: a see-through black outline of a control (Bootstrap 5's unticked boxes) turned light on a dark ground, or null. */
  function sheerControlLine(line, ground) {
    if (!ground || Color.luminance(ground) >= DARK_GROUND_LUM) return null;
    const o = Color.rgbToOklch(line);
    return o.l < 0.4 && o.c < 0.05 ? { r: 235, g: 235, b: 235, a: line.a } : null;
  }
  const TRACK_MIN_CONTRAST = 1.5;
  /** Pure: a lighter color for the track of a switch that does not show on its dark ground (leifheit.com: black on white), or null. */
  function switchTrack(track, ground) {
    if (!track || !ground || Color.luminance(ground) >= DARK_GROUND_LUM || Color.contrast(track, ground) >= TRACK_MIN_CONTRAST) return null;
    const o = Color.rgbToOklch(track);
    for (let l = o.l; l <= 0.6; l += 0.02) {
      const c = Color.oklchToRgb({ l, c: o.c, h: o.h });
      if (Color.contrast(c, ground) >= TRACK_MIN_CONTRAST) return { r: Math.round(c.r), g: Math.round(c.g), b: Math.round(c.b), a: 1 };
    }
    return null;
  }

  /**
   * Pure: a near-white bar on a "white" page can't be seen, so what it lies on is painted by another layer
   * (nextcloud.com's menu lines: a see-through header over the blue hero).
   */
  function isPaleBar(w, h, color, under) {
    return !!under && isIconBar(w, h, color, { r: 0, g: 0, b: 0, a: 1 }, 12) && Color.rgbToOklch(under).l > 0.9 && Color.contrast(color, under) < 1.15;
  }
  /** Is there a second line of the same size and color beside it, straight above or below? */
  function hasTwinBar(el, r, css, win, st) {
    for (const o of el.parentElement ? Array.from(el.parentElement.children).slice(0, 6) : []) {
      if (o === el) continue;
      const b = o.getBoundingClientRect();
      if (Math.abs(b.height - r.height) > 1 || Math.abs(b.left - r.left) > 1 || Math.abs(b.top - r.top) < 3 || Math.abs(b.top - r.top) > 30) continue;
      if ((st.origBgCss.get(o) || win.getComputedStyle(o).backgroundColor) === css) return true;
    }
    return false;
  }

  /** Pure: a small light circle drawn with a border on a dark ground: the glass of a magnifier (g4media.ro), kept as it is. */
  function isIconRing(w, h, radius, color, under) {
    if (!(w >= 6 && h >= 6 && w <= 32 && h <= 32) || Math.abs(w - h) > 3 || !color || !under) return false;
    const rad = parseFloat(radius);
    if (!(/%/.test(radius) ? rad >= 50 : rad >= w / 2)) return false;
    return Color.rgbToOklch(color).l > 0.8 && Color.rgbToOklch(under).l < 0.58;
  }

  /**
   * Pure: a small box (w x h px) cut to a picture by `mask-image`: its background is the ink of an icon (4.139)
   * or of a wordmark (netlify.com's 93x24 logo).
   */
  function isMaskIcon(w, h, mask) {
    return !!mask && mask.includes('url(') && w > 0 && h > 0 && h <= 64 && (w <= 64 || (w <= 240 && w >= 2 * h));
  }

  /** Pure: a see-through dark fill with a light outline: an icon made for photos (airbnb.com's hearts, 4.73). It stays. */
  function isScrimIcon(fill, stroke) {
    return !!fill && !!stroke && fill.a > 0 && fill.a <= 0.75 && stroke.a > 0.5 &&
      Color.rgbToOklch(fill).l < 0.4 && Color.rgbToOklch(stroke).l > 0.9;
  }

  /** Pure: nearly the same color, so one would be invisible on the other. */
  function sameInk(a, b) {
    return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) <= 24;
  }

  /** Pure: >= 2 distinct saturated fills make an SVG a colored artwork (logo, badge, banner). */
  function isMulticolorArtwork(fills) {
    const keys = new Set();
    for (const f of fills) if (f.C >= SVG_BACKDROP_C) keys.add(Math.round(f.h / 20));
    return keys.size >= 2;
  }

  const BW_MAX_C = 0.04;
  const BW_PAPER_L = 0.85;
  const BW_INK_L = 0.4;
  /** Pure: a drawing in black and white only (notion.com's logo) is inverted as a whole: white -> page dark, black -> light. */
  // `strokes`: line colors: a line drawing with white surfaces (tailwindcss.com's diagrams) counts too (4.79).
  function isBlackAndWhite(fills, strokes = []) {
    const all = fills.concat(strokes);
    return all.every((f) => f.C <= BW_MAX_C) && fills.some((f) => f.L >= BW_PAPER_L) && all.some((f) => f.L <= BW_INK_L);
  }

  // True when this SVG element's fill must keep its original color (4.31): dark glyphs drawn on
  // a light/colored shape, and every fill of a multicolor artwork except dark glyphs on nothing
  // (those still need the text mapping to stay visible on the dark page). 'paper' = a white part of a
  // black and white drawing (4.77).
  function glyphOnSvgShape(el, win, cache, fillCss) {
    const svg = el.ownerSVGElement;
    if (!svg) return false;
    const c = Color.parse(fillCss);
    if (!c || c.a === 0) return false;
    const L = Color.rgbToOklch(c).l;
    let info = cache.get(svg);
    if (!info) {
      const shapes = [];
      const fills = [];
      const strokes = [];
      let plate = null; // the first painted shape, when it is a dark rect that fills the drawing
      let onPlate = false;
      for (const s of svg.querySelectorAll('path, rect, circle, ellipse, polygon')) {
        const look = win.getComputedStyle(s);
        const line = Color.parse(look.stroke);
        if (line && line.a > 0) {
          const o = Color.rgbToOklch(line);
          strokes.push({ L: o.l, C: o.c });
        }
        const f = Color.parse(look.fill);
        if (!f || f.a === 0) continue;
        const o = Color.rgbToOklch(f);
        if (!fills.length && s.localName === 'rect' && f.a > 0.9 && o.l < SVG_GLYPH_MAX_L &&
            coversViewBox(s.getAttribute('width'), s.getAttribute('height'), svg.getAttribute('viewBox'))) plate = s;
        else if (plate && o.l >= SVG_BACKDROP_L) onPlate = true;
        fills.push({ L: o.l, C: o.c, h: o.h });
        if (o.l < SVG_BACKDROP_L && o.c < SVG_BACKDROP_C) continue;
        const sym = s.closest('symbol');
        shapes.push({ node: s, rect: s.getBoundingClientRect(), L: o.l, C: o.c, rgb: f, sym,
          full: !!sym && s.localName === 'rect' && coversViewBox(s.getAttribute('width'), s.getAttribute('height'), sym.getAttribute('viewBox')) });
      }
      // Document order of everything in the picture, so "drawn before the glyph" is a number compare
      // instead of compareDocumentPosition against every shape (O(n^2): 11 s of duolingo.com's
      // animated characters at 4x throttling, 4.104).
      const order = new Map();
      let i = 0;
      for (const d of svg.querySelectorAll('*')) order.set(d, i++);
      info = { shapes, multi: isMulticolorArtwork(fills), blackWhite: isBlackAndWhite(fills, strokes), order, plate: onPlate ? plate : null };
      cache.set(svg, info);
    }
    if (info.blackWhite) return L >= BW_PAPER_L ? 'paper' : false;
    // A dark plate under a light wordmark is a surface, not ink: lifted like text it became a light box
    // around livescience.com's logo (4.126).
    if (info.plate === el) return true;
    // A box with light lettering drawn on it is a plate, whatever its color (prosport.ro's red and black halves
    // turned pink and gray under their white letters).
    // A disc too (nivea.com's blue logo turned pale, its white name with it, 4.171); under a dark one a light gray
    // sign counts as well (specialized.com's arrow buttons: both came out the same gray).
    const disc = /^(circle|ellipse)$/.test(el.localName);
    if ((disc || isBoxShape(el)) && info.order.has(el) &&
      isLetterPlate(el.getBoundingClientRect(), info.shapes.filter((s) => (s.L >= PLATE_LETTER_L || disc && L < SVG_GLYPH_MAX_L && Color.contrast(s.rgb, c) >= 3) && info.order.get(s.node) > info.order.get(el)), disc ? 0.1 : 0.2)) return true;
    const dark = L < SVG_GLYPH_MAX_L;
    if (info.multi && !dark) return true;
    if (!dark) return false;
    // Only shapes drawn before the glyph (earlier in document order) can be under it.
    // One in the glyph's own color is another piece of the same wordmark (stripe.com's Decathlon, 4.82).
    const at = info.order.get(el);
    if (el.localName === 'rect' && at !== undefined &&
      isFlagField(Color.rgbToOklch(c), el.getBoundingClientRect(), info.shapes.filter((s) => info.order.get(s.node) > at))) return true;
    const before = info.shapes.filter((s) => s.node !== el && !sameInk(s.rgb, c) &&
      (at !== undefined && info.order.has(s.node) ? info.order.get(s.node) < at : !!(s.node.compareDocumentPosition(el) & 4)));
    // Inside a <symbol> nothing has a size (it is drawn only through <use>): a backdrop rect that
    // fills the symbol's viewBox is under every later glyph of that symbol (hotnews.ro's "Premium"
    // badge: blue letters on a yellow rect, 4.90).
    const sym = el.closest('symbol');
    if (sym && before.some((s) => s.full && s.sym === sym)) return true;
    return before.length > 0 && glyphOnShapes(L, el.getBoundingClientRect(), before);
  }

  const PLATE_LETTER_L = 0.9;
  /** A <rect>, or a <path> that draws one box with straight level lines only. */
  function isBoxShape(el) {
    if (el.localName === 'rect') return true;
    if (el.localName !== 'path') return false;
    const d = el.getAttribute('d') || '';
    if (/^\s*M[\d\s.,-]+(?:[HhVv][\d\s.,-]+){3,4}[Zz]?\s*$/.test(d)) return true;
    // The same box written corner by corner (miele.com's red logo: M0,38.3 L100,38.3 L100,0 L0,0 z).
    if (d.length > 200 || !/^\s*M[\d\s.,-]+(?:L[\d\s.,-]+){3,4}[Zz]?\s*$/.test(d)) return false;
    const at = d.split(/[MLZz]/).map((p) => (p.match(/-?(?:\d+\.?\d*|\.\d+)/g) || []).map(Number)).filter((p) => p.length);
    return at.every((p, i) => p.length === 2 && (!i || (p[0] === at[i - 1][0]) !== (p[1] === at[i - 1][1])));
  }
  /** Pure: do light shapes {rect} lie on this box and cover a good part of it, as lettering does? */
  function isLetterPlate(rect, light, share = 0.2) {
    if (!(rect.width >= 8 && rect.height >= 8)) return false;
    let area = 0;
    for (const s of light) {
      if (s.rect.height > rect.height * 1.02) continue; // another box beside or around it
      const w = Math.min(rect.left + rect.width, s.rect.left + s.rect.width) - Math.max(rect.left, s.rect.left);
      const h = Math.min(rect.top + rect.height, s.rect.top + s.rect.height) - Math.max(rect.top, s.rect.top);
      if (w > 0 && h > 0) area += w * h;
    }
    return area >= share * rect.width * rect.height;
  }

  /** Pure: a rect of this width x height (attribute strings) covers >= 80% of each side of the viewBox. */
  function coversViewBox(w, h, viewBox) {
    const v = String(viewBox || '').trim().split(/[\s,]+/).map(Number);
    if (v.length !== 4 || !(v[2] > 0) || !(v[3] > 0)) return false;
    const pct = (x, full) => (/%$/.test(String(x)) ? (parseFloat(x) / 100) * full : parseFloat(x));
    return pct(w, v[2]) >= 0.8 * v[2] && pct(h, v[3]) >= 0.8 * v[3];
  }
  const HL_MIN_DL = 0.02; // 0.03..0.08 until 4.34 (owner: highlights could be more transparent)
  const HL_MAX_DL = 0.05;
  const HL_MAX_C = 0.06;
  const HL_MAX_CHARS = 160;

  /** Pure: a neutral line color with OKLab L clamped into [0.30, 0.50]; null for colored lines (kept). */
  function lineGray(c) {
    const o = Color.rgbToOklch(c);
    if (o.c > 0.04) return null;
    const l = Math.min(0.5, Math.max(0.3, o.l));
    if (Math.abs(l - o.l) < 0.002) return null;
    const rgb = Color.oklchToRgb({ l, c: o.c, h: o.h });
    return { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b), a: c.a === undefined ? 1 : c.a };
  }

  /** Pure: is this box an inline text highlight? Inline-level, short text, a background of its own that differs from the parent's. */
  function isTextHighlight({ tag, display, textLength, ownBg, parentBg }) {
    if (/^(input|select|textarea|button|html|body)$/.test(tag || '')) return false;
    if (!/^inline/.test(display || '')) return false;
    if (!(textLength > 0 && textLength <= HL_MAX_CHARS)) return false;
    if (!ownBg || ownBg.a < 0.5 || !parentBg) return false;
    const a = Color.rgbToOklch(ownBg);
    // An accent-colored inline-block is a button or badge (Moodle .btn-primary), not a text
    // highlight: it keeps its accent (4.37). Plain inline runs (code, mark) are highlights in any color.
    if (display !== 'inline' && a.c >= BTN_MIN_C && a.l >= 0.4) return false;
    const b = Color.rgbToOklch(parentBg);
    return Math.abs(a.l - b.l) > 0.005 || Math.abs(a.c - b.c) > 0.005;
  }

  const BTN_MIN_C = 0.09; // accent surfaces only (same as theme.js ACCENT_MIN_C)
  const BTN_KEEP_DL = 0.12; // a button is lowered at most this much OKLab L from its light color
  const BTN_MAX_AREA = 0.03; // of the viewport
  const BTN_MAX_H = 120; // px
  const BTN_LABEL_CONTRAST = 4.7; // 4.5 plus margin: the label itself is mapped too (duolingo white -> rgb(255,246,255))

  /** A small box with a short label inside: a button, chip or badge, not a bar or a section. */
  // Text fields (4.44, owner on who.int: Dark Reader's search bar looked better). The model maps a
  // light-gray field (rgb(235,235,235)) to a mid gray (rgb(114,115,116)) that glows on a dark header;
  // Dark Reader keeps fields a step above their surroundings with a visible border. A field box that
  // ends up more than FIELD_MAX_DL above its dark parent is put FIELD_DL above it, near neutral, and
  // gets a 1px ring FIELD_BORDER_DL above the parent when it has no border or shadow of its own.
  const FIELD_MAX_DL = 0.12;
  const FIELD_DL = 0.06;
  const FIELD_BORDER_DL = 0.25;
  const FIELD_MAX_C = 0.02;
  const FIELD_PARENT_MAX_L = 0.4;

  /** Pure: {bg, border} for a field box whose mapped bg is too light over its dark parent, or null. */
  function fieldSurface(mapped, parentDark) {
    const p = Color.rgbToOklch(parentDark);
    const m = Color.rgbToOklch(mapped);
    if (p.l > FIELD_PARENT_MAX_L || m.l <= p.l + FIELD_MAX_DL) return null;
    const round = (c, a) => ({ r: Math.round(c.r), g: Math.round(c.g), b: Math.round(c.b), a });
    const bg = Color.oklchToRgb({ l: p.l + FIELD_DL, c: Math.min(m.c, FIELD_MAX_C), h: m.h });
    const border = Color.oklchToRgb({ l: p.l + FIELD_BORDER_DL, c: Math.min(m.c, FIELD_MAX_C), h: m.h });
    return { bg: round(bg, mapped.a === undefined ? 1 : mapped.a), border: round(border, 1) };
  }

  const FIELD_SEL = 'input:not([type]),input[type=search],input[type=text],input[type=email],input[type=url],input[type=tel],input[type=password],input[type=number],textarea';

  /** A text field, or a box wrapping one that fills most of it (who.int's .site-search__inner). */
  function isFieldBox(el) {
    if (el.matches && el.matches(FIELD_SEL)) return true;
    if (!el.querySelector) return false;
    const f = el.querySelector(FIELD_SEL);
    if (!f) return false;
    const r = el.getBoundingClientRect();
    const fr = f.getBoundingClientRect();
    if (!r.width || !r.height || r.height > 80) return false;
    return fr.width >= 0.6 * r.width && fr.height >= 0.6 * r.height;
  }

  // Bright call-to-action buttons (4.44, owner preferred Dark Reader on who.int's yellow Donate):
  // a vivid light accent with a dark label is kept as it is (Dark Reader keeps it too; designers'
  // dark themes keep yellow/amber CTAs with dark text). Darkening it gives a muddy brown.
  const CTA_MIN_C = 0.12;
  const CTA_MIN_L = 0.65;
  const CTA_LABEL_MAX_L = 0.4;

  // A white label on a vivid button is the site's own pairing (duolingo's green "Get started", owner
  // twice: "could look better if it wasn't changed", 4.54): the button looks the same on a dark page.
  const CTA_WHITE_LABEL_L = 0.9;
  const CTA_WHITE_MIN_CONTRAST = 2;

  /** Pure: keep this button (light bg, label color) unchanged? */
  /**
   * Pure (4.62): whether a ::before/::after paints the button under the label, not a thin hover
   * underline (rspb.org.uk nav links: an 8px green bar at opacity 0, scaleX(0), which made dark
   * nav text count as a label on a bright button and stay dark). Visible, and at least half as tall
   * and half as wide as the element (auto sizes cover the content box): mailchimp.com's "See ..." links
   * have a yellow circle with an arrow after the text, and their dark text stayed dark (4.117).
   */
  function pseudoPaintsButton(ps, box) {
    if (ps.display === 'none' || ps.visibility === 'hidden' || Number(ps.opacity) === 0) return false;
    if (/^matrix\(\s*0\s*,|^matrix\([^,]+,[^,]+,[^,]+,\s*0\s*,/.test(String(ps.transform || ''))) return false; // scaled to 0
    // Slid out of the button until it is hovered (eib.org's fill at translateX(-110%), 4.151).
    const m = /^matrix\(([^)]*)\)/.exec(String(ps.transform || ''));
    const [tx, ty] = m ? m[1].split(',').slice(4).map(Number) : [0, 0];
    const out = (at, shift, size, full) => {
      if (!(full > 0)) return false;
      const from = (parseFloat(at) || 0) + shift;
      const to = from + (Number.isFinite(parseFloat(size)) ? parseFloat(size) : full);
      return Math.min(to, full) - Math.max(from, 0) < 0.05 * full;
    };
    const placed = ps.position === 'absolute';
    if (out(placed ? ps.left : 0, tx, ps.width, box.width) || out(placed ? ps.top : 0, ty, ps.height, box.height)) return false;
    const small = (size, full) => Number.isFinite(size) && full > 0 && size < 0.5 * full;
    return !small(parseFloat(ps.height), box.height) && !small(parseFloat(ps.width), box.width);
  }

  function keepsBrightCta(light, label) {
    const o = Color.rgbToOklch(light);
    if ((light.a !== undefined && light.a < 1) || o.c < CTA_MIN_C || o.l < CTA_MIN_L) return false;
    const lo = Color.rgbToOklch(label);
    if (lo.l >= CTA_WHITE_LABEL_L && lo.c < 0.05) return Color.contrast(light, label) >= CTA_WHITE_MIN_CONTRAST;
    if (lo.l > CTA_LABEL_MAX_L) return false;
    return Color.contrast(light, label) >= 4.5;
  }

  // A border drawn as a strong outline on the light page (python.org's black 2px button and banner
  // frames, 7:1 or more against what is around it) stays an outline: >= 3:1 (WCAG non-text) against
  // the dark surface, instead of the faint gray of ordinary separators (4.55).
  const OUTLINE_LIGHT_CONTRAST = 7;
  const OUTLINE_DARK_CONTRAST = 3;

  /** Pure: could text of this color be seen on this ground at all? */
  function textShowsOn(text, ground) {
    return !!text && Color.contrast(text, ground) >= 1.5;
  }

  function sameRgb(a, b) {
    return !!a && !!b && a.r === b.r && a.g === b.g && a.b === b.b;
  }

  /** Pure: the border color to use instead of `mapped`, or null to keep `mapped`. */
  function visibleOutline(light, lightBg, mapped, darkBg) {
    if (!darkBg) return null;
    // A light line on a darker ground (scribus.net's white button frame on a blue picture) is there to be seen, and
    // stays the lighter of the two; ordinary separators are darker than their ground.
    const up = Color.luminance(light) > Color.luminance(lightBg) && Color.contrast(light, lightBg) >= OUTLINE_DARK_CONTRAST && Color.contrast(light, darkBg) >= OUTLINE_DARK_CONTRAST;
    if (!up && Color.contrast(light, lightBg) < OUTLINE_LIGHT_CONTRAST) return null;
    if (Color.contrast(mapped, darkBg) >= OUTLINE_DARK_CONTRAST && !(up && Color.luminance(mapped) < Color.luminance(darkBg))) return null;
    const o = Color.rgbToOklch(mapped);
    const dark = up || Color.rgbToOklch(darkBg).l < 0.5;
    if (up) o.l = Math.max(o.l, Color.rgbToOklch(darkBg).l);
    for (let l = o.l; l >= 0 && l <= 1; l += dark ? 0.01 : -0.01) {
      const rgb = Color.oklchToRgb({ l, c: o.c, h: o.h });
      const out = { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b), a: 1 };
      if (Color.contrast(out, darkBg) >= OUTLINE_DARK_CONTRAST) return out;
    }
    return null;
  }

  /**
   * Pure: colors for two stacked copies of a text, `below` drawn with color-dodge and `above` with
   * difference, so it reads as `text` on the dark `page` and as deep blue on bright artwork.
   * Dodge multiplies red and green (bright art -> 255, page stays dark) and fills blue; difference then
   * turns the page light and the art's red and green to ~0, with blue as bright as the text's.
   * null when the page is not a dark neutral or the text not a light one (blue would show).
   */
  function twoToneInk(text, page) {
    if (!text || !page) return null;
    const max = Math.max(page.r, page.g, page.b);
    if (max > 48 || max - Math.min(page.r, page.g, page.b) > 16 || Math.min(page.r, page.g, page.b) < 4) return null;
    if (Math.min(text.r, text.g, text.b) < 130) return null;
    // The text's blue is also the blue over the art: above 200 it falls under 4.5:1 on orange. A
    // brighter text becomes a near-white gray instead.
    const t = text.b > 200 ? { r: 204, g: 204, b: 200 } : text;
    const dodge = 160;
    const lit = (c) => Math.min(255, (c * 255) / (255 - dodge));
    const up = (c, p) => Math.min(255, Math.round(c + lit(p)));
    return {
      below: `rgb(${dodge}, ${dodge}, 255)`,
      above: `rgb(${up(t.r, page.r)}, ${up(t.g, page.g)}, ${Math.round(255 - t.b)})`,
    };
  }

  const STACK_BLENDS = new Set(['hard-light', 'overlay']);

  /** Pure: what a text color `top` (with alpha) drawn with `mode` over `under` looks like. */
  function blendStack(under, top, mode) {
    const a = top.a === undefined ? 1 : top.a;
    const ch = (d, s) => {
      d /= 255;
      s /= 255;
      const hard = (b, src) => (src <= 0.5 ? b * 2 * src : 1 - (1 - b) * (1 - (2 * src - 1)));
      const r = mode === 'overlay' ? hard(s, d) : mode === 'normal' ? s : hard(d, s);
      return Math.round(255 * ((1 - a) * d + a * r));
    };
    return { r: ch(under.r, top.r), g: ch(under.g, top.g), b: ch(under.b, top.b), a: 1 };
  }

  // The wide third layer darkens a bright spot behind a short word (stripe's Pricing over the
  // pale part of the artwork, 4.51).
  const HALO = '0 0 1px rgba(0, 0, 0, 0.95), 0 0 2px rgba(0, 0, 0, 0.95), 0 0 4px rgba(0, 0, 0, 0.8), 0 0 12px rgba(0, 0, 0, 0.6)';
  const HALO_MIN_L = 0.7;
  /** Light text that the designer drew dark. Text that was light already fits the artwork (4.78). Pure. */
  function needsHalo(was, now) {
    return !!now && now.a > 0.5 && Color.rgbToOklch(now).l >= HALO_MIN_L && !(was && Color.rgbToOklch(was).l >= HALO_MIN_L);
  }
  const GLASS_MAX_ALPHA = 0.6; // a button's own color that lets the photo under it through
  /**
   * White text on a light ground lies on something that is not there yet: later visits read the header of uffizi.it
   * before the photo under it had arrived, and its label turned gray (4.176). Pure.
   */
  const PALE_MAX = 300;
  function isPaleOn(c, ground) {
    return !!ground && Color.rgbToOklch(ground).l >= 0.85 && Color.contrast(c, ground) < 1.5;
  }
  /** At DOM-ready and at load: the pale texts that now lie on a big picture are read again. */
  function readPaleText(a, last) {
    const pale = getState(a.doc).paleText;
    if (!pale.size) return;
    const minArea = HALO_MEDIA_AREA * (a.win.innerWidth || 1280) * (a.win.innerHeight || 800);
    const media = Array.from(a.doc.querySelectorAll('canvas, video, img')).slice(0, 300).map((m) => [m, m.getBoundingClientRect()])
      .filter(([, r]) => r.width * r.height >= minArea);
    let any = false;
    for (const el of media.length ? pale : []) {
      const r = el.isConnected && el.getBoundingClientRect();
      if (!r || !r.width || !media.some(([m, b]) => !el.contains(m) && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)) continue;
      a.roots.add(el);
      pale.delete(el);
      any = true;
    }
    if (last) pale.clear();
    if (any) scheduleFlush();
  }
  /**
   * The other way round: a dark title kept for the photo behind it, read while the page had not found its place yet.
   * Parts below the screen can lie on top of each other until one scrolls there (brabantia.com's third article), so each
   * of these texts gets one more look when it comes on the screen.
   */
  function watchPhotoText(a) {
    const st = getState(a.doc);
    if (!st.photoText.size || !a.win.IntersectionObserver) return;
    if (!a.photoIo) {
      a.photoIo = new a.win.IntersectionObserver((entries) => {
        if (active !== a) return;
        const seen = entries.filter((e) => e.isIntersecting).map((e) => e.target);
        if (!seen.length) return;
        for (const el of seen) { a.photoIo.unobserve(el); st.photoSeen.add(el); }
        const pictures = Array.from(a.doc.querySelectorAll('canvas, video, img')).map((m) => m.getBoundingClientRect());
        const alone = seen.filter((el) => {
          const r = el.getBoundingClientRect();
          return el.isConnected && r.width > 0 && !pictures.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top);
        });
        for (const el of alone) a.roots.add(el);
        if (alone.length) scheduleFlush();
      });
    }
    for (const el of st.photoText) a.photoIo.observe(el);
    st.photoText.clear();
  }
  const KEEP_OVER_MEDIA_L = 0.85;
  /** Share of a relative box [x0,y0,x1,y1] (0..1) of an RGBA sample that is opaque (alpha >= 0.9). Pure (4.59). */
  function opaqueShare(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0] * w));
    const y0 = Math.max(0, Math.floor(box[1] * h));
    const x1 = Math.min(w, Math.max(x0 + 1, Math.ceil(box[2] * w)));
    const y1 = Math.min(h, Math.max(y0 + 1, Math.ceil(box[3] * h)));
    let n = 0;
    let op = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        n++;
        if (data[(y * w + x) * 4 + 3] >= 230) op++;
      }
    }
    return n ? op / n : 0;
  }
  const KEEP_OVER_MEDIA_C = 0.04;
  /** Whether a text color is white-ish enough to be kept as designed over a big photo (4.57). Pure. */
  function keepsTextOverMedia(c) {
    if (!c || c.a <= 0.5) return false;
    const o = Color.rgbToOklch(c);
    // White-ish only: a vivid light color there is part of a designed blend (stripe.com's hero
    // copies, 4.51) and keeps going through the mapping.
    return o.l >= KEEP_OVER_MEDIA_L && o.c <= KEEP_OVER_MEDIA_C;
  }
  /**
   * What hides a picture: the closest box at opacity 0 (or visibility: hidden) around it, or null when
   * it shows. Such a picture is not behind a text outside that box (ikea.com's gift cards show theirs
   * on hover, 4.112), but it is behind the text hidden with it (mailchimp.com's waiting slides).
   */
  function hiderOf(m, win) {
    if (typeof m.checkVisibility !== 'function' || m.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    const unseen = (e) => win.getComputedStyle(e).visibility !== 'visible';
    for (let e = m; e; e = e.parentElement) {
      if (parseFloat(win.getComputedStyle(e).opacity) === 0) return e;
      if (unseen(e) && !(e.parentElement && unseen(e.parentElement))) return e; // visibility is inherited
    }
    return m;
  }
  /**
   * The part of a picture that is left after the boxes around it cut it (overflow: hidden), as {left, top, right, bottom};
   * null when nothing is. Boxes that also hold `el` don't count: a text and a photo waiting outside a slider
   * come in together. stripe.com: a card not laid out yet (0x0) held an 860x712 photo that seemed to lie
   * under the heading above it, so the heading stayed dark (4.121).
   */
  function shownBox(m, el, win, b) {
    const box = { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
    let pos = win.getComputedStyle(m).position;
    for (let p = m.parentElement; p && !p.contains(el); p = p.parentElement) {
      if (pos === 'fixed') break;
      const cs = win.getComputedStyle(p);
      if (pos === 'absolute' && cs.position === 'static') continue; // not its containing block: does not cut it
      pos = cs.position;
      if (!cs.overflow || /visible/.test(cs.overflow)) continue;
      const c = p.getBoundingClientRect();
      box.left = Math.max(box.left, c.left);
      box.top = Math.max(box.top, c.top);
      box.right = Math.min(box.right, c.right);
      box.bottom = Math.min(box.bottom, c.bottom);
      if (box.right <= box.left || box.bottom <= box.top) return null;
    }
    return box;
  }
  /**
   * Whether a text can never show on a picture it seems to lie on: a box that cuts the text (overflow: hidden) and does
   * not hold the picture has no part of it. simplyrecipes.com: the next names of a slider wait outside its window, above
   * the light picture of the card beside it, and stayed black for when they slide in (4.165). A mask that a headline
   * rises from lies on the picture itself, so that headline still counts.
   */
  function cutOffFrom(el, m, win, b) {
    let pos = win.getComputedStyle(el).position;
    for (let p = el.parentElement; p && !p.contains(m); p = p.parentElement) {
      if (pos === 'fixed') return false;
      const cs = win.getComputedStyle(p);
      if (pos === 'absolute' && cs.position === 'static') continue;
      pos = cs.position;
      if (!cs.overflow || /visible/.test(cs.overflow)) continue;
      const c = p.getBoundingClientRect();
      if (c.left >= b.right || c.right <= b.left || c.top >= b.bottom || c.bottom <= b.top) return true;
    }
    return false;
  }
  const HALO_MEDIA_AREA = 0.05; // of the viewport
  const CARD_MEDIA_AREA = 0.02; // of the viewport: pictures a label may be drawn on (4.85)
  const CARD_MEDIA_MIN = 96; // px, both sides

  function hasOwnText(el) {
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return true;
    return false;
  }

  // On a dark page the darkening blend modes act like their lightening twins did on the light page.
  /** A JPEG has no transparency, so a picture of another host needs no pixel read to be opaque (samsung.com's hero, 4.136). Unit-tested. */
  function isJpegUrl(url) {
    return /^[^?#]*\.jpe?g(?=$|[?#])/i.test(url || '') || /[?&](fmt|fm|format)=jpe?g\b/i.test(url || '');
  }

  /** A big text-free tint laid over a photo (biblacad.ro's multiply overlay on its hero): its blend darkens
   *  the photo on both pages, so it is kept; swapping it to screen washed the photo out behind white text (4.102). */
  function isBlendOverlay(el) {
    if ((el.textContent || '').trim()) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 40 && r.height >= 40;
  }

  const DARK_BLEND = { multiply: 'screen', darken: 'lighten', 'color-burn': 'color-dodge' };

  function isSmallLabeled(el, vw, vh) {
    const t = (el.textContent || '').trim();
    if (!t || t.length > 60) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.height <= BTN_MAX_H && r.width * r.height <= BTN_MAX_AREA * vw * vh;
  }

  /**
   * Pure: a colored button that the mapping made lighter than it was, too light for its white label, only gets as
   * light as the label can take (verywellhealth.com's "Accept All": 5.4:1 -> 3.8:1).
   */
  function holdForLabel(light, mapped, label) {
    if (!label || light.a < 1 || Color.rgbToOklch(label).l < 0.85) return mapped;
    if (Color.contrast(mapped, label) >= 4.5 || Color.contrast(light, label) < 4.5) return mapped;
    const o = Color.rgbToOklch(light);
    const m = Color.rgbToOklch(mapped);
    if (m.l <= o.l) return mapped;
    let rgb = mapped;
    for (let l = m.l; l > o.l && Color.contrast(rgb, label) < BTN_LABEL_CONTRAST; l -= 0.01) rgb = Color.oklchToRgb({ l, c: m.c, h: m.h });
    if (Color.contrast(rgb, label) < 4.5) rgb = light;
    return { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b), a: 1 };
  }

  /**
   * Pure (4.36, owner: duolingo "Get started" too dark): a small accent button keeps more of its own
   * color than a big surface of the same color (duolingo's green footer and green button share one
   * mapping). Hue and chroma are kept, lightness is lowered at most BTN_KEEP_DL, and further only as
   * far as its light label needs for 4.5:1; never darker than `mapped`. Dark labels: unchanged.
   */
  function liftAccentButton(light, mapped, label) {
    const o = Color.rgbToOklch(light);
    const m = Color.rgbToOklch(mapped);
    if (o.c < BTN_MIN_C || o.l < 0.4 || Color.rgbToOklch(label).l < 0.85) return mapped;
    let l = Math.max(m.l, o.l - BTN_KEEP_DL);
    let rgb = Color.oklchToRgb({ l, c: o.c, h: o.h });
    while (l > m.l && Color.contrast(rgb, label) < BTN_LABEL_CONTRAST) {
      l = Math.max(m.l, l - 0.01);
      rgb = Color.oklchToRgb({ l, c: o.c, h: o.h });
    }
    if (l <= m.l + 0.01) return mapped;
    return { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b), a: mapped.a === undefined ? 1 : mapped.a };
  }

  const PLAIN_BTN_MIN_CONTRAST = 1.25;
  const PLAIN_BTN_LIGHT_CONTRAST = 7;
  const PLAIN_BTN_L = 0.36;
  /**
   * Pure (4.113): a gray, black or white button that stood out strongly on the light page (7:1) but
   * would get the color of the dark surface around it becomes a raised gray, so its shape stays.
   */
  function liftPlainButton(light, lightAround, mapped, around) {
    if (!lightAround || Color.contrast(light, lightAround) < PLAIN_BTN_LIGHT_CONTRAST) return mapped;
    if (Color.contrast(mapped, around) >= PLAIN_BTN_MIN_CONTRAST || Color.rgbToOklch(around).l > 0.35) return mapped;
    const m = Color.rgbToOklch(mapped);
    const rgb = Color.oklchToRgb({ l: PLAIN_BTN_L, c: Math.min(m.c, 0.03), h: m.h });
    return { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b), a: 1 };
  }

  const isButtonEl = (el) => el.localName === 'a' || el.localName === 'button' || (!!el.getAttribute && el.getAttribute('role') === 'button');

  /**
   * The empty, absolutely placed child that paints a button's whole face under its label
   * (sanity.io: <a><span fill/><span label/></a>): { el, bg, css } or null.
   */
  function buttonFace(el, win) {
    let r = null;
    let n = 0;
    for (let c = el.firstElementChild; c && n < 3; c = c.nextElementSibling, n++) {
      if (c.firstElementChild || (c.textContent || '').trim() || /^(svg|img|canvas|video|input)$/.test(c.localName)) continue;
      const cs = win.getComputedStyle(c);
      if (cs.position !== 'absolute' || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.9) continue;
      const bg = Color.parse(cs.backgroundColor);
      if (!bg || bg.a < 0.9) continue;
      r = r || el.getBoundingClientRect();
      const b = c.getBoundingClientRect();
      if (r.width > 0 && b.width >= 0.9 * r.width && b.height >= 0.9 * r.height) return { el: c, bg, css: cs.backgroundColor };
    }
    return null;
  }

  /** Pure: the dark output for a highlight: mapped hue, lightness just above the dark parent, little chroma. */
  function subtleHighlight(mapped, parentDark) {
    const p = Color.rgbToOklch(parentDark);
    if (p.l > 0.5) return mapped; // parent not dark: nothing to keep subtle
    const m = Color.rgbToOklch(mapped);
    const l = Math.min(p.l + HL_MAX_DL, Math.max(p.l + HL_MIN_DL, m.l));
    const rgb = Color.oklchToRgb({ l, c: Math.min(m.c, HL_MAX_C), h: m.h });
    return { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b), a: 1 };
  }

  /**
   * Pure: recolor a text-shadow / box-shadow value. Light shadow colors are the page's background
   * used as a halo (gwern cuts link underlines with white text-shadows) or a highlight: map them as
   * backgrounds. Dark shadows (drop shadows) stay. `mapColor(css, parsed, layer)` returns the
   * mapped CSS; `layer` is the shadow layer's text (callers map outer box-shadow rings as borders).
   */
  function mapShadowColors(value, mapColor) {
    if (!value || value === 'none') return value;
    return value
      .split(/,(?![^(]*\))/)
      .map((layer) => Color.replaceColors(layer, (css) => {
        const c = Color.parse(css);
        if (!c || c.a === 0) return css;
        return Color.rgbToOklch(c).l >= 0.6 ? mapColor(css, c, layer) : css;
      }))
      .join(',');
  }

  /** Pure: the role of an element's outline color: null when none is drawn, 'bg' when thicker than 3px (a fill), else 'border'. */
  function outlineRole(style, width) {
    const w = parseFloat(width);
    if (!style || style === 'none' || style === 'hidden' || !(w > 0)) return null;
    return w > 3 ? 'bg' : 'border';
  }

  /** Pure: 'border' for a thin outer box-shadow ring (no blur, offsets and spread <= 3 px), else 'bg'. */
  function shadowLayerRole(layer) {
    if (/inset/.test(layer)) return 'bg';
    const n = (Color.replaceColors(layer, () => '').match(/-?[\d.]+px|\b0\b/g) || []).map((v) => Math.abs(parseFloat(v)));
    const [x = 0, y = 0, blur = 0, spread = 0] = n;
    return blur === 0 && x <= 3 && y <= 3 && spread <= 3 ? 'border' : 'bg';
  }

  /** Pure: is the whole background cut to the shape of the text (background-clip: text in every layer)? */
  function isTextClip(clip) {
    return /^text(\s*,\s*text)*$/.test(clip || '');
  }

  /** Pure: a box of no size whose borders draw an arrow: thick sides, some of them see-through. */
  function isCssTriangle(cs) {
    const edges = (x, y) => (cs.boxSizing === 'border-box' ? parseFloat(cs.getPropertyValue(`border-${x}-width`)) + parseFloat(cs.getPropertyValue(`border-${y}-width`)) : 0);
    if (parseFloat(cs.width) - edges('left', 'right') > 1 || parseFloat(cs.height) - edges('top', 'bottom') > 1) return false;
    let clear = 0, ink = 0;
    for (const side of SIDES) {
      if (!(parseFloat(cs.getPropertyValue(`border-${side}-width`)) >= 3)) continue;
      const c = Color.parse(cs.getPropertyValue(`border-${side}-color`));
      if (c && c.a > 0) ink++; else clear++;
    }
    return ink > 0 && clear > 0;
  }

  /**
   * An empty box just before `el`, painted and laid under all of `r`: the plate of a badge whose text is drawn over
   * it (fashiondays.ro's PREMIUM on product photos). Or the field a floating <label> stands on, which comes after it
   * (nationalrail.co.uk's "Departing from" on a field over a photo).
   */
  const PILL_LABEL_MAX_CONTRAST = 2;
  /** The color of an empty colored box beside a label that lies under it (slovenia.info's "I don't allow"), or null. */
  function pillUnder(el, win, ink, original) {
    const kids = el.parentElement ? el.parentElement.children : [];
    if (kids.length < 2 || kids.length > 8) return null;
    let r = null;
    for (const s of kids) {
      if (s === el || s.childElementCount || (s.textContent || '').trim() || /^(input|img|svg|br)$/i.test(s.localName)) continue;
      const css = original(s) || win.getComputedStyle(s).backgroundColor;
      const c = Color.parse(css);
      if (!c || c.a < 0.9 || Color.contrast(ink, c) < 2.5) continue;
      r = r || el.getBoundingClientRect();
      const b = s.getBoundingClientRect();
      const x = (r.left + r.right) / 2;
      const y = (r.top + r.bottom) / 2;
      if (r.width && b.height >= 0.6 * r.height && x > b.left && x < b.right && y > b.top && y < b.bottom) return css;
    }
    return null;
  }

  /** Pure: is an absolute ::before/::after with this z-index painted under the texts of its box? */
  function isUnderPanel(which, z) {
    return parseInt(z, 10) < 0 || (which === '::before' && (z === 'auto' || z === '0'));
  }

  function plateBefore(el, r, win, veiled) {
    const under = (b) => b.top <= r.top + 2 && b.bottom >= r.bottom - 2 && b.left <= r.left + 2 && b.right >= r.right - 2;
    const field = el.localName === 'label' && el.nextElementSibling;
    if (field && /^(input|textarea|select)$/.test(field.localName)) {
      const c = Color.parse(win.getComputedStyle(field).backgroundColor);
      if (c && c.a > 0.3 && under(field.getBoundingClientRect())) return true;
    }
    let s = el.previousElementSibling;
    for (let n = 0; s && n < 3; n++, s = s.previousElementSibling) {
      if (s.childElementCount || (s.textContent || '').trim()) continue;
      const cs = win.getComputedStyle(s);
      const c = Color.parse(cs.backgroundColor);
      if ((!c || c.a <= 0.3) && !(veiled && veiled(s, cs, r))) continue;
      if (under(s.getBoundingClientRect())) return true;
    }
    return false;
  }

  /** Pure: a background-size this thin (any px side <= 4) paints a line (gradient underline), not a surface. */
  function isLineSize(size) {
    return String(size || '').split(',').some((layer) => (layer.match(/[\d.]+px/g) || []).some((v) => parseFloat(v) <= 4));
  }

  // Original (unthemed) opaque background behind el's parent. Elements read in pass 1 record their
  // original bg in st.origBgCss (our overrides are already on elements themed earlier).
  function originalParentBg(st, win, el) {
    for (let p = parentOf(el); p; p = parentOf(p)) {
      const css = st.origBgCss.has(p) ? st.origBgCss.get(p) : win.getComputedStyle(p).backgroundColor;
      const c = Color.parse(css);
      if (c && c.a >= 0.9) return c; // a bar at 96% (ortlieb.com's consent bar) is the ground too
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  /** Did the picture stand on a dark surface before theming? A see-through one counts from half opaque, over white. */
  function onDarkGround(st, win, el) {
    for (let p = parentOf(el); p; p = parentOf(p)) {
      // The page itself does not count: before it is read it wears our own dark color (nature.org), and a dark page
      // is not themed at all.
      if (p === el.ownerDocument.body || p === el.ownerDocument.documentElement) return false;
      const c = Color.parse(st.origBgCss.has(p) ? st.origBgCss.get(p) : win.getComputedStyle(p).backgroundColor);
      if (!c || c.a < 0.5) continue;
      const on = (v) => v * c.a + 255 * (1 - c.a);
      return Color.rgbToOklch({ r: on(c.r), g: on(c.g), b: on(c.b), a: 1 }).l < 0.45;
    }
    return false;
  }
  /** A logo with light parts made for the dark bar it stands on (digisport.ro: its white letters turned black). */
  function madeForDark(doc, img, cls) {
    const st = states.get(doc);
    if (!(cls.lightFrac >= 0.08) || !st || !doc.defaultView) return false;
    if (onDarkGround(st, doc.defaultView, img)) return true;
    st.lightLogos.add(img); // the site's stylesheet may color the bar later
    return false;
  }

  const LOGO_PROPS = ['filter', 'object-position', 'background-color', 'background-origin', 'background-image', 'background-size', 'background-position', 'background-repeat', 'box-shadow', 'border-radius'];
  /** Logos changed before the dark bar under them was known get their own look back. */
  function freeDarkBarLogos(win, st) {
    for (const img of st.lightLogos) {
      if (!img.isConnected) { st.lightLogos.delete(img); continue; }
      if (img.dataset[ATTR] === undefined || !onDarkGround(st, win, img)) continue;
      st.lightLogos.delete(img);
      const own = img.ownerDocument.createElement('i');
      if (img.dataset[ATTR] !== NONE) own.setAttribute('style', img.dataset[ATTR]);
      for (const p of LOGO_PROPS) {
        img.style.removeProperty(p);
        const v = own.style.getPropertyValue(p);
        if (v) img.style.setProperty(p, v, own.style.getPropertyPriority(p));
      }
    }
  }

  const ICON_BACKDROP_DARK = 0.3;
  const ICON_INVERT_MAX_L = 0.56;
  const ICON_VIVID_SHARE = 0.1;
  const ICON_BACKDROP = 'rgb(232, 232, 232)';
  /**
   * Pure: how much a picture is shrunk before its pixels are classified: 64 px on the long side, but at least
   * 16 on the short one. A 300x23 wordmark at 64x5 has its letters run together and reads as a solid bar
   * (link.springer.com, 4.134). Unit-tested.
   */
  function sampleScale(w, h) {
    const long = Math.max(w, h), short = Math.max(1, Math.min(w, h));
    return Math.min(1, Math.max(64 / long, Math.min(16 / short, 320 / long)));
  }

  /**
   * Pure: a light strip that runs from solid to see-through sideways: the fade at the end of a scrolling row
   * (clevelandclinic.org top bar). It has to end in the color of the dark page.
   */
  function isFadePixels(data, w, h) {
    if (w < 4 || h < 4) return false;
    const cols = new Array(w).fill(0);
    let part = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const a = data[i + 3];
        cols[x] += a / h;
        if (a > 12 && a < 243) part++;
        // Colors of almost see-through pixels are rounded: not looked at.
        if (a > 40 && (Math.min(data[i], data[i + 1], data[i + 2]) < 215 || Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 14)) return false;
      }
    }
    if (part < 0.5 * w * h || Math.abs(cols[0] - cols[w - 1]) < 150) return false;
    const dir = Math.sign(cols[w - 1] - cols[0]);
    for (let x = 1; x < w; x++) if ((cols[x] - cols[x - 1]) * dir < -3) return false;
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (Math.abs(data[(y * w + x) * 4 + 3] - cols[x]) > 24) return false;
    return true;
  }

  function classifyIconPixels(data, w, h) {
    const total = w * h;
    let transparent = 0;
    let n = 0;
    let sumL = 0;
    let sumC = 0;
    let vivid = 0;
    let dark = 0; // dark ink pixels (text of a wordmark): neutral, or colored but very dark
    let darkColored = 0; // dark pixels of a real color (#003299 navy ink, 4.93)
    let light = 0; // pixels already light enough for a dark page (4.94)
    for (let i = 0; i < total; i++) {
      const a = data[i * 4 + 3] / 255;
      if (a < 0.2) {
        transparent++;
        continue;
      }
      const o = Color.rgbToOklch({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2], a: 1 });
      sumL += o.l;
      sumC += o.c;
      // Very dark colored ink counts too (W3C's #002a56 ring lettering next to its blue mark, 4.58):
      // it disappears on the dark page like black text and gets the recolored copy.
      if (o.l < 0.45 && o.c >= 0.08) darkColored++;
      if (o.l >= 0.7) light++;
      if ((o.l < 0.4 && o.c < 0.06) || o.l < 0.35) dark++;
      else if (a >= 0.8 && o.c >= 0.1 && o.l >= 0.45) vivid++;
      n++;
    }
    const transparentFrac = total ? transparent / total : 0;
    const avgL = n ? sumL / n : 0;
    const avgC = n ? sumC / n : 0;
    // A very dark colored glyph (mailchimp's #0D0031 navy lockup, C 0.1) reads as black too (4.56).
    // A vivid mark beside black lettering (Autodesk Instructables' yellow robot, 4.76) must not be flipped.
    // Up to 0.56: mid-dark brown text drawn as a picture (goodreads.com's headline) is too dark on a dark page (6.12).
    // Pure black blocks with see-through letters (bbc.com's logo, 4.83) need only 20% transparency.
    const invert = n > 0 && (transparentFrac >= 0.3 || (transparentFrac >= 0.2 && avgL < 0.1 && avgC < 0.03)) && avgL < ICON_INVERT_MAX_L && (avgC < 0.08 || avgL < 0.3) && vivid < ICON_VIVID_SHARE * n;
    // 4.42: a colored mark next to dark text (VueMastery, "JavaScript Certification"): inverting would
    // flip the brand colors, so these get a light backdrop instead.
    const darkFrac = n ? dark / n : 0;
    const backdrop = !invert && n > 0 && transparentFrac >= 0.3 && darkFrac >= ICON_BACKDROP_DARK;
    // 4.93: all ink one dark brand color (ecb.europa.eu's #003299 wordmark): lighter, same hue.
    // 4.94: or some dark ink beside parts that already read on a dark page (ietf.org: black letters
    // under light gray diamonds and a yellow line): only the dark ink is lifted.
    const darkInk = !invert && n > 0 && transparentFrac >= 0.3 && ((darkColored >= 0.9 * n && vivid === 0) ||
      (!backdrop && dark >= 0.1 * n && dark + light + vivid >= 0.8 * n)) ||
      // 4.98: a dark brand-colored wordmark beside a vivid mark of the brand (ucl.ac.uk's purple
      // letters and dome, 29.7% see-through): only the dark ink is lifted, the mark keeps its color.
      (!invert && n > 0 && transparentFrac >= 0.25 && darkColored >= 0.5 * n && darkColored + vivid + light >= 0.9 * n) ||
      // Dark brand-colored letters beside ink of another, mid-dark color and nothing light (lunduniversity.lu.se:
      // navy name, bronze seal).
      (!invert && !backdrop && n > 0 && transparentFrac >= 0.3 && darkColored >= 0.3 * n && light === 0 && avgL < 0.5);
    return { transparentFrac, avgL, avgC, darkFrac, invert, backdrop, darkInk, lightFrac: n ? light / n : 0 };
  }

  /**
   * Pure: 1 for pixels of a solid dark colored field with lighter shapes on it (the flag in europa.eu's logo): it keeps
   * its color, only lettering is lifted. A field fills its box, is at least half as high as the picture, and holds
   * light or vivid pixels. null when there is none.
   */
  function fieldMask(data, w, h) {
    const n = w * h;
    const kind = new Uint8Array(n); // 1 dark colored, 2 light or vivid
    for (let i = 0; i < n; i++) {
      if (data[i * 4 + 3] < 200) continue;
      const o = Color.rgbToOklch({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2], a: 1 });
      if (o.l < 0.5 && o.c >= 0.08) kind[i] = 1;
      else if (o.l >= 0.7) kind[i] = 2;
    }
    let mask = null;
    const seen = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      if (kind[s] !== 1 || seen[s]) continue;
      const list = [s];
      seen[s] = 1;
      let x0 = w, x1 = 0, y0 = h, y1 = 0;
      for (let k = 0; k < list.length; k++) {
        const i = list[k], x = i % w, y = (i - x) / w;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
          if (j >= 0 && j < n && !seen[j] && kind[j] === 1) { seen[j] = 1; list.push(j); }
        }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bh < 0.5 * h || bw < 0.7 * bh || list.length < 0.7 * bw * bh) continue;
      let on = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (kind[y * w + x] === 2) on++;
      if (on < 0.01 * bw * bh) continue;
      if (!mask) mask = new Uint8Array(n);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) mask[y * w + x] = 1;
    }
    return mask;
  }

  const INK_LIFT_MIN_L = 0.72;
  const INK_LIFT_MAX_C = 0.16;
  /**
   * Pure (4.93): dark colored ink keeps its hue and gets light enough for the dark page (the brand
   * color rule: hue kept, lightness adjusted). In place on RGBA data; true when a pixel changed.
   */
  function liftDarkInkPixels(data, w, h) {
    const field = w && h ? fieldMask(data, w, h) : null;
    let changed = false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 20 || (field && field[i >> 2])) continue;
      const o = Color.rgbToOklch({ r: data[i], g: data[i + 1], b: data[i + 2], a: 1 });
      if (o.l >= 0.5) continue;
      const rgb = Color.oklchToRgb({ l: Math.max(INK_LIFT_MIN_L, 1 - o.l * 0.75), c: Math.min(o.c, INK_LIFT_MAX_C), h: o.h });
      data[i] = Math.max(0, Math.min(255, Math.round(rgb.r)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(rgb.g)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(rgb.b)));
      changed = true;
    }
    return changed;
  }

  /** Pure (4.94): a picture that says it is a logo (src, alt or class) up to 400x160 (ietf.org's 131x75 mark). */
  function isNamedLogo(src, alt, cls, w, h, link) {
    if (!(w > 0 && h > 0 && h <= 160)) return false;
    // A home link that says so holds nothing but the logo: wider ones too (lunduniversity.lu.se, 530x109).
    return (w <= 400 && (/logo/i.test([src, alt, cls].filter(Boolean).join(' ')) || HOME_LINK.test(link || ''))) || (w <= 640 && w >= 2 * h && /logo/i.test(link || ''));
  }
  const HOME_LINK = / to-home-page$/;
  /** Pure: does this address lead to the start page of the site itself (also /en, /en-gb/)? */
  function isHomeAddress(href, here) {
    try {
      const a = new URL(href, here);
      return a.host === new URL(here).host && !a.search && /^\/([a-z]{2}([-_][a-z]{2})?\/?)?$/i.test(a.pathname) && !a.hash;
    } catch (e) {
      return false;
    }
  }
  /** Class and id of the link that holds only this picture, and whether it leads home (triennale.org's mark); else ''. */
  function linkName(img) {
    const a = img.closest && img.closest('a');
    return a && !(a.textContent || '').trim() && a.querySelectorAll('img').length === 1 ? (a.getAttribute('class') || '') + ' ' + (a.id || '') +
      (isHomeAddress(a.getAttribute('href') || '#', img.ownerDocument.location.href) ? ' to-home-page' : '') : '';
  }

  // Wide-but-short logo / wordmark: shown size (else natural size) at most 400x64.
  function isLogoSized(rw, rh, nw, nh) {
    const w = rw > 0 && rh > 0 ? rw : nw;
    const h = rw > 0 && rh > 0 ? rh : nh;
    return w > 0 && h > 0 && w <= 400 && h <= 64;
  }

  /**
   * Pure (task 4.28): whether the site's own CSS `filter` on an image must be kept. Moodle 4 draws
   * monochrome black SVG activity icons and colors them per type with `filter: url(#recolor)`;
   * reading the raw pixels sees a black glyph, and replacing the filter with our invert turned
   * every colored icon gray/white. Any filter that can add color (url(), hue-rotate, sepia,
   * saturate, drop-shadow, invert) is the site's design: keep it. Filters that only darken or
   * fade (brightness < 1, contrast, grayscale, opacity, blur) don't make a dark glyph readable,
   * so such icons still go through the normal dark-glyph check.
   */
  function keepsSiteFilter(filter) {
    const f = String(filter || '').trim().toLowerCase();
    if (!f || f === 'none') return false;
    if (/url\(|hue-rotate|sepia|saturate|drop-shadow|invert/.test(f)) return true;
    const m = f.match(/brightness\(\s*([0-9.]+)(%?)/);
    return !!m && Number(m[1]) / (m[2] ? 100 : 1) > 1;
  }

  /** Pure: two colors nobody can tell apart, whatever their alpha. */
  const PICTURE_GROUND_W = 200; // px: a background picture this big is a ground for text, not an icon beside it
  const PICTURE_GROUND_H = 40;
  /** Does a picture lie under this box, before the first opaque color of the light page? */
  function overPicture(st, win, el) {
    for (let p = parentOf(el); p; p = parentOf(p)) {
      const cs = win.getComputedStyle(p);
      if (/url\(/.test(cs.backgroundImage)) return true;
      const c = Color.parse(st.origBgCss.get(p) || cs.backgroundColor);
      if (c && c.a > 0.9) return false;
      if (p.children.length > 1 && cs.position !== 'static' && p.querySelector(':scope > img, :scope > picture, :scope > video')) return true;
    }
    return false;
  }
  const sameColor = (a, b) => !!a && !!b && Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) <= 3;

  const TINT_MIN_C = 0.008;
  const TINT_MAX_C = 0.06;
  const TINT_GAP = 0.12; // OKLab L between a mapped pale box and its ground from which it is pulled closer
  const TINT_STEP = 0.07;
  /**
   * Pure (4.182): a pale tinted box that hardly stands out on the light page (emag.ro's voucher pills,
   * light pink on white) must not become the brightest block of the dark card, a muddy brown. It keeps
   * its hue and sits a small step above its ground. `ground`: () => its original ground. Null = as mapped.
   */
  function calmTint(bg, ground, mapped, dark) {
    const o = Color.rgbToOklch(bg);
    if (!mapped || o.l < 0.9 || o.c < TINT_MIN_C || o.c > TINT_MAX_C) return null;
    const d = Color.rgbToOklch(dark);
    if (Color.rgbToOklch(mapped).l - d.l <= TINT_GAP) return null;
    const under = ground();
    if (!under || Color.contrast(bg, under) >= 1.3) return null;
    const rgb = Color.oklchToRgb({ l: d.l + TINT_STEP, c: Math.min(0.045, Math.max(0.025, 1.5 * o.c)), h: o.h });
    return { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b), a: 1 };
  }

  // 4.181 (nextcloud.com): client logos shown gray until the mouse is over them. A colored logo needs no
  // change on the dark page, but its gray version can be as dark as the page. Such a logo is marked, and
  // the site's own gray rule is repeated for it with the lightness turned over. The rule keeps the site's
  // weight, so the site's hover rule still wins and shows the real colors.
  const GRAY_ATTR = 'data-dp-gray';
  const GRAY_STYLE_ID = 'dark-passenger-gray';
  const GRAY_MAX = 125; // 0-255: mean gray of the logo's ink that still reads as dark
  const GRAY_RULES_MAX = 60;
  /** Pure: does this CSS filter take at least half of the color away? */
  function graysOut(filter) {
    const m = /grayscale\(\s*([0-9.]*)(%?)/i.exec(String(filter || ''));
    return !!m && (m[1] === '' ? 1 : Number(m[1]) / (m[2] ? 100 : 1)) >= 0.5;
  }
  /**
   * Pure: the one color a filter paints everything in, or null. Sites color an icon file with a chain that starts
   * with brightness(0): black first, then invert, sepia, saturate and hue-rotate up to the color they want.
   */
  function filterPaint(filter) {
    const parts = String(filter || '').toLowerCase().match(/[a-z-]+\([^()]*\)/g) || [];
    let c = null;
    for (const part of parts) {
      const m = /^([a-z-]+)\(\s*(-?[\d.]*)\s*(%|deg|turn|rad|grad)?\s*\)$/.exec(part);
      if (!m) return null;
      const n = m[2] === '' ? 1 : Number(m[2]) / (m[3] === '%' ? 100 : 1);
      if (!c) {
        if (m[1] !== 'brightness' || n !== 0) return null;
        c = [0, 0, 0];
        continue;
      }
      const [r, g, b] = c;
      const mix = (rows) => rows.map((row) => row[0] * r + row[1] * g + row[2] * b);
      if (m[1] === 'brightness') c = c.map((v) => v * n);
      else if (m[1] === 'contrast') c = c.map((v) => (v - 0.5) * n + 0.5);
      else if (m[1] === 'invert') c = c.map((v) => v * (1 - 2 * Math.min(1, n)) + Math.min(1, n));
      else if (m[1] === 'sepia') {
        const k = 1 - Math.min(1, n);
        c = mix([[0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k], [0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k], [0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k]]);
      } else if (m[1] === 'saturate' || m[1] === 'grayscale') {
        const k = m[1] === 'saturate' ? n : 1 - Math.min(1, n);
        const w = [0.213, 0.715, 0.072];
        c = mix([0, 1, 2].map((i) => w.map((x, j) => x + ((i === j ? 1 : 0) - x) * k)));
      } else if (m[1] === 'hue-rotate') {
        const a = m[2] === '' ? 0 : Number(m[2]) * ({ turn: 2 * Math.PI, rad: 1, grad: Math.PI / 200 }[m[3]] || Math.PI / 180);
        const x = Math.cos(a), y = Math.sin(a);
        c = mix([[0.213 + x * 0.787 - y * 0.213, 0.715 - x * 0.715 - y * 0.715, 0.072 - x * 0.072 + y * 0.928],
          [0.213 - x * 0.213 + y * 0.143, 0.715 + x * 0.285 + y * 0.14, 0.072 - x * 0.072 - y * 0.283],
          [0.213 - x * 0.213 - y * 0.787, 0.715 - x * 0.715 + y * 0.715, 0.072 + x * 0.928 + y * 0.072]]);
      } else if (m[1] !== 'opacity') return null;
      c = c.map((v) => Math.max(0, Math.min(1, v)));
    }
    return c && { r: Math.round(c[0] * 255), g: Math.round(c[1] * 255), b: Math.round(c[2] * 255), a: 1 };
  }
  /** Pure: does this filter paint in a dark color? */
  function paintsDark(filter) {
    const c = filterPaint(filter);
    return !!c && Color.rgbToOklch(c).l < 0.5;
  }
  /** Pure: RGBA pixels of a logo (see-through or white around it) whose gray version is dark. */
  function isDarkWhenGray(data, w, h) {
    const boxed = isWhiteBoxPixels(data, w, h);
    let shown = 0;
    let sum = 0;
    let clear = 0;
    for (let i = 0; i < w * h * 4; i += 4) {
      if (data[i + 3] < 51) { clear++; continue; }
      const g = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (boxed && g >= 235) continue;
      shown += data[i + 3];
      sum += g * data[i + 3];
    }
    return (boxed || clear >= 0.1 * w * h) && shown > 0 && sum / shown < GRAY_MAX;
  }
  /** The page's rules that gray things out at rest: [{ sel, value, media }]. */
  function grayRules(sheets) {
    const out = [];
    const walk = (list, outer, media) => {
      for (const r of Array.from(list)) {
        if (out.length >= GRAY_RULES_MAX) return;
        if (r.styleSheet !== undefined) {
          let inner = null;
          try { inner = r.styleSheet && r.styleSheet.cssRules; } catch (e) { /* another site's file */ }
          if (inner) walk(inner, outer, media);
          continue;
        }
        const sel = r.selectorText !== undefined && r.style ? nestSelector(r.selectorText, outer) : outer;
        const own = r.style && sel ? r.style.getPropertyValue('filter') : '';
        if (own && (graysOut(own) || paintsDark(own))) {
          for (const one of splitTop(sel, (ch) => ch === ',')) if (!STATE_RULE.test(one) && !one.includes('::')) out.push({ sel: one.trim(), value: own, media, important: r.style.getPropertyPriority('filter') });
        }
        if (r.cssRules && r.cssRules.length) walk(r.cssRules, sel, r.media && r.media.mediaText ? media.concat(r.media.mediaText) : media);
      }
    };
    for (const s of sheets) {
      let rules = null;
      try { rules = s.disabled ? null : s.cssRules; } catch (e) { /* another site's file */ }
      if (rules) walk(rules, '', s.media && s.media.mediaText ? [s.media.mediaText] : []);
    }
    return out;
  }
  /** Pure: our copy of those rules, for marked logos only. */
  function grayCss(rules) {
    return rules.filter((r) => !/[{}]/.test(r.sel + r.value + r.media.join(''))).map(({ sel, value, media, important }) => media.reduceRight((t, x) => `@media ${x}{${t}}`,
      `${sel}:where([${GRAY_ATTR}]){filter:${value} invert(1)${paintsDark(value) ? ' hue-rotate(180deg)' : ''}${important ? ' !important' : ''}}`)).join('\n');
  }
  /** Marks a logo that would be dark gray on the dark page. True when done. */
  function liftGrayLogo(doc, img, filter, data, w, h) {
    const st = states.get(doc);
    const view = doc.defaultView;
    if (!st || !view || !graysOut(filter)) return false;
    if (img.hasAttribute(GRAY_ATTR)) return true;
    if (!isDarkWhenGray(data, w, h) || onDarkGround(st, view, img)) return false;
    return markFiltered(doc, img);
  }
  /**
   * The same for an icon that a filter paints dark (nordsee.com's pin and calendar): our copy of the rule turns the
   * lightness over and keeps the hue.
   */
  function liftPaintedIcon(doc, img, filter) {
    const st = states.get(doc);
    const view = doc.defaultView;
    const ink = st && view && paintsDark(filter) && filterPaint(filter);
    if (!ink) return false;
    let ground = null;
    for (let p = parentOf(img); p && !ground; p = parentOf(p)) ground = st.effBg.get(p) || null;
    if (!ground) { // checked before the page is read: a neutral light ground is going to be dark
      for (let p = parentOf(img); p && p !== doc.body && p !== doc.documentElement; p = parentOf(p)) { // the page wears our color already
        const c = Color.parse(st.origBgCss.get(p) || view.getComputedStyle(p).backgroundColor);
        if (!c || c.a < 0.5) continue;
        const o = Color.rgbToOklch(c);
        if (o.l < 0.85 || o.c > 0.05) return false;
        break;
      }
    } else if (Color.rgbToOklch(ground).l >= 0.5 || Color.contrast(ink, ground) >= INLINE_MIN_CONTRAST) return false;
    if (overPicture(st, view, img)) return false;
    return markFiltered(doc, img);
  }
  function markFiltered(doc, img) {
    if (!doc.getElementById(GRAY_STYLE_ID)) {
      const css = grayCss(grayRules(sheetsOf(doc)));
      if (!css) return false;
      const el = doc.createElement('style');
      el.id = GRAY_STYLE_ID;
      el.textContent = css;
      withPaused(() => doc.documentElement.appendChild(el));
    }
    withPaused(() => img.setAttribute(GRAY_ATTR, ''));
    return true;
  }

  // 4.75: product pictures on white that the site blends with 'multiply' (ikea.com's category chips):
  // on a light chip the white disappears, on our dark chip the whole picture turns black. Show what the
  // light page shows: the product in its own colors, without the white around it.
  const CUTOUT_MAX_SIDE = 200;
  const CUTOUT_WHITE = 244; // flood through this from the border
  const CUTOUT_FRINGE = 200; // the soft edge (JPEG blur, shadow) next to the cleared part
  const CUTOUT_HALO = 'drop-shadow(0 0 1px rgba(255, 255, 255, 0.7)) drop-shadow(0 0 3px rgba(255, 255, 255, 0.35))';

  /**
   * Pure: clear the near-white area connected to the border of RGBA data (in place); pixels touching
   * it become see-through by how light they are. Other pixels keep their exact color.
   * Returns { cleared, dark }: share of the picture cleared, share of the rest that is dark.
   */
  function cutOutWhite(data, w, h) {
    const n = w * h;
    const low = (i) => Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const out = new Uint8Array(n); // 1 = cleared, 2 = fringe
    const queue = [];
    const visit = (i, seed) => {
      if (out[i] === 1) return;
      if (data[i * 4 + 3] < 8 || low(i) >= CUTOUT_WHITE) { out[i] = 1; queue.push(i); }
      else if (!seed && low(i) >= CUTOUT_FRINGE) out[i] = 2;
    };
    for (let x = 0; x < w; x++) { visit(x, true); visit((h - 1) * w + x, true); }
    for (let y = 0; y < h; y++) { visit(y * w, true); visit(y * w + w - 1, true); }
    while (queue.length) {
      const i = queue.pop();
      const x = i % w;
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < n - w) visit(i + w);
    }
    let cleared = 0;
    let dark = 0;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (out[i] === 1) { data[p + 3] = 0; cleared++; } else if (out[i] === 2) {
        const a = 1 - low(i) / 255; // the color that gives this pixel when drawn over white
        for (let k = 0; k < 3; k++) data[p + k] = Math.round(Math.max(0, (data[p + k] - (1 - a) * 255) / a));
        data[p + 3] = Math.round(data[p + 3] * a);
      } else if (Math.max(data[p], data[p + 1], data[p + 2]) < 80) dark++;
    }
    return { cleared: cleared / n, dark: n > cleared ? dark / (n - cleared) : 0 };
  }

  /** Cut-out for a small multiplied picture; true when handled. */
  function unblendImage(doc, img, pre) {
    const view = doc.defaultView;
    if (!view || !BLENDS_DARK.test(pre ? pre.blend : view.getComputedStyle(img).mixBlendMode)) return false;
    const r = pre ? pre.rect : img.getBoundingClientRect();
    if (!r.width || !r.height || r.width > CUTOUT_MAX_SIDE || r.height > CUTOUT_MAX_SIDE) return false;
    let res = null;
    const ok = recolorIcon(doc, img, img, 0, 0, {
      pixels: (data, w, h) => {
        if (!isWhiteBoxPixels(data, w, h)) return false; // a photo blended on purpose: leave it
        res = cutOutWhite(data, w, h);
        return true;
      },
    });
    if (!ok) return false;
    img.style.setProperty('mix-blend-mode', 'normal', 'important');
    if (res.dark >= 0.35) img.style.setProperty('filter', CUTOUT_HALO, 'important');
    cutOuts.set(img, img.currentSrc);
    return true;
  }
  /**
   * 4.150: a multiplied picture that can't be cut out (too big, another host's, a photo) was almost invisible
   * on the dark page. On a light ground 'multiply' changes nearly nothing, so there it is switched off. Blended
   * on purpose over a dark or colored box, or over another picture: left alone. True when switched off.
   */
  function dropBlend(doc, img, pre, ground) {
    const view = doc.defaultView;
    if (!view || !BLENDS_DARK.test(pre ? pre.blend : view.getComputedStyle(img).mixBlendMode)) return false;
    if (Color.rgbToOklch(ground).l < BLEND_GROUND_L) return false;
    const r = pre ? pre.rect : img.getBoundingClientRect();
    for (const o of img.parentElement ? img.parentElement.querySelectorAll('img, video, canvas') : []) {
      if (o === img) continue;
      const q = o.getBoundingClientRect();
      if (Math.min(q.right, r.right) - Math.max(q.left, r.left) > 4 && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 4) return false;
    }
    markOrig(img);
    img.style.setProperty('mix-blend-mode', 'normal', 'important');
    return true;
  }
  const BLEND_GROUND_L = 0.85; // OKLab L of the light page's surface under the picture
  const BLENDS_DARK = /^(multiply|darken)$/;
  const cutOuts = new WeakMap(); // picture -> the file its cut-out was made from
  const hasCutOut = (img) => cutOuts.has(img) && cutOuts.get(img) === img.currentSrc && img.style.getPropertyValue('mix-blend-mode') === 'normal';

  /**
   * 4.147: a multiplied picture turns dark as soon as it is painted on the anti-flash blanket or on a themed chip,
   * long before a theme pass reaches it (ikea.com's category chips: 1.3 to 5.6 s). While the page loads, such
   * pictures are cut out in the very frame they are first painted in. Looks at each frame, not at load events:
   * those wait behind the page's own long scripts, after the picture is on screen. Returns a function that stops it.
   */
  const BLEND_WATCH_AFTER_LOAD_MS = 3000;
  function watchBlended(doc, win) {
    let done = new WeakSet();
    let sheets = -1;
    let until = 0;
    let on = true;
    const step = () => {
      if (!on) return;
      if (doc.readyState === 'complete') {
        until = until || Date.now() + BLEND_WATCH_AFTER_LOAD_MS;
        if (Date.now() > until) return;
      }
      win.requestAnimationFrame(step);
      if (doc.styleSheets.length !== sheets) { // a new sheet may bring the blend mode
        sheets = doc.styleSheets.length;
        done = new WeakSet();
      }
      const found = [];
      for (const img of doc.images) {
        if (done.has(img) || !(img.complete && img.naturalWidth > 0)) continue;
        done.add(img);
        if (!hasCutOut(img) && BLENDS_DARK.test(win.getComputedStyle(img).mixBlendMode)) found.push(img);
      }
      if (!found.length) return;
      const list = found.map((img) => ({ img, pre: readImageBox(doc, img) }));
      withPaused(() => {
        const rest = runSlice(list, (x) => { try { unblendImage(doc, x.img, x.pre); } catch (e) { /* never break the page */ } }, 2 * PICTURE_SLICE_MS, () => Date.now());
        for (const x of rest) done.delete(x.img);
      });
    };
    win.requestAnimationFrame(step);
    return () => { on = false; };
  }

  // Returns 'inverted' | 'dimmed' | 'checked' | 'tainted' | 'skipped'.
  // ---- 4.104: pictures are checked in batches: every read (computed style, box) first, in one
  // style/layout flush, then the writes. One by one, each picture's writes made the next one's reads
  // restyle and lay out the whole page again (ikea.com: a flush per lazily loaded product photo). ----
  function readImageBox(doc, img) {
    const view = doc.defaultView;
    const cs = view ? view.getComputedStyle(img) : null;
    return { blend: cs ? cs.mixBlendMode : '', filter: cs ? cs.filter : '', rect: img.getBoundingClientRect() };
  }
  /** applyIconToImage for several pictures, reads first. Returns their results in order. */
  function applyIconBatch(doc, imgs) {
    const list = Array.from(new Set(imgs)).filter((img) => img.isConnected && img.complete && img.naturalWidth > 0);
    const pres = list.map((img) => readImageBox(doc, img));
    return list.map((img, i) => applyIconToImage(doc, img, pres[i]));
  }
  /** Check a picture once it has loaded, together with the others that load in the same frame. */
  function queueImage(doc, img) {
    img.addEventListener('load', () => queuePictures(doc, [img]), { once: true });
  }
  const PICTURE_SLICE_MS = 24;
  /**
   * Pure but for the clock: run check(item) until the time is up (at least one); returns what is left.
   * limit: ms, Infinity = all of them.
   */
  function runSlice(items, check, limit, now) {
    const t0 = now();
    let i = 0;
    while (i < items.length && (i === 0 || now() - t0 < limit)) check(items[i++]);
    return items.slice(i);
  }
  /**
   * Check pictures for at most PICTURE_SLICE_MS and leave the rest for the next frames: 20 product photos in
   * one go froze ikea.com for 640 ms (4.111). Small ones first: icons and logos are what changes color.
   */
  function applyIconSlice(doc, imgs) {
    const list = Array.from(new Set(imgs)).filter((img) => img.isConnected && img.complete && img.naturalWidth > 0)
      .map((img) => ({ img, pre: readImageBox(doc, img) }))
      .sort((x, y) => x.pre.rect.width * x.pre.rect.height - y.pre.rect.width * y.pre.rect.height);
    const check = (x) => { try { applyIconToImage(doc, x.img, x.pre); } catch (e) { /* never break the page */ } };
    const rest = runSlice(list, check, doc.hidden ? Infinity : PICTURE_SLICE_MS, () => Date.now());
    if (rest.length) queuePictures(doc, rest.map((x) => x.img));
  }
  function queuePictures(doc, imgs) {
    const st = getState(doc);
    st.imgQueue.push(...imgs);
    if (st.imgRun) return;
    st.imgRun = true;
    const view = doc.defaultView;
    let done = false;
    const run = () => {
      if (done) return; // the other timer was first
      done = true;
      st.imgRun = false;
      const list = st.imgQueue.splice(0);
      if (list.length) withPaused(() => { try { applyIconSlice(doc, list); } catch (e) { /* never break the page */ } });
    };
    if (view && view.requestAnimationFrame) {
      view.requestAnimationFrame(run);
      view.setTimeout(run, 500); // rAF is paused in background tabs
    } else if (view) view.setTimeout(run, 16);
    else run();
  }

  function contentHeight(img, h) {
    const cs = img.ownerDocument.defaultView.getComputedStyle(img);
    return h - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
  }

  function applyIconToImage(doc, img, pre) {
    if (!(img.complete && img.naturalWidth > 0)) return 'skipped';
    if (hasCutOut(img)) return 'recolored';
    if (unblendImage(doc, img, pre)) return 'recolored';
    const themed = states.get(doc);
    if (themed && doc.defaultView) dropBlend(doc, img, pre, originalParentBg(themed, doc.defaultView, img)); // then like any other picture
    // Our own earlier filter is stored in ATTR; only a filter the site set counts here.
    let siteFilter = '';
    if (img.dataset[ATTR] === undefined && !img.hasAttribute(GRAY_ATTR)) {
      const view = doc.defaultView;
      siteFilter = view ? (pre ? pre.filter : view.getComputedStyle(img).filter) : '';
      if (keepsSiteFilter(siteFilter)) {
        liftPaintedIcon(doc, img, siteFilter);
        return 'checked';
      }
    }
    const r = pre ? pre.rect : img.getBoundingClientRect();
    // The picture itself, without padding: debian.org's 60px icons in 80px boxes (4.145).
    const pic = r.height > 64 && r.height <= 128 ? contentHeight(img, r.height) : r.height;
    const small = (r.width > 0 && r.height > 0 && r.width <= 48 && r.height <= 48) ||
      (img.naturalWidth <= 64 && img.naturalHeight <= 64) ||
      isLogoSized(r.width, pic, img.naturalWidth, img.naturalHeight) ||
      isNamedLogo(img.currentSrc || img.getAttribute('src'), img.getAttribute('alt'), img.getAttribute('class'), r.width, r.height, linkName(img));
    // A line of text drawn as a picture (goodreads.com's headline, 6.12): checked for dark ink too.
    const textShaped = !small && logoFetchAllowed(r.width, r.height) && r.width >= 2 * r.height;
    if (!small && !textShaped) return pre ? queuePhoto(doc, img, r) : dimWhiteBoxImage(doc, img, r);
    const scale = sampleScale(img.naturalWidth, img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    let data;
    try {
      const canvas = doc.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      // An SVG with only a viewBox draws into a 300x150 box, not into w x h (ecb.europa.eu's
      // wordmark read as all see-through and stayed dark blue, 4.93).
      const b = svgRect(doc, img, img.naturalWidth, img.naturalHeight, w, h);
      ctx.drawImage(img, b[0], b[1], b[2], b[3]);
      data = ctx.getImageData(0, 0, w, h).data;
    } catch (e) {
      checkCrossOriginIcon(doc, img, w, h);
      return 'tainted';
    }
    const cls = classifyIconPixels(data, w, h);
    if ((cls.darkInk || cls.backdrop || cls.invert) && madeForDark(doc, img, cls)) return 'checked';
    if (cls.darkInk && recolorIcon(doc, img, img, 0, 0, { pixels: liftDarkInkPixels })) return 'recolored';
    if (siteFilter && !cls.backdrop && !cls.invert && liftGrayLogo(doc, img, siteFilter, data, w, h)) return 'checked';
    if (textShaped && !cls.invert) {
      // A long wordmark on white paper (museivaticani.va, 438x58).
      if (r.height < 64 && !cls.backdrop && isFlatWhiteLogo(data, w, h) && recolorIcon(doc, img, img, 0, 0, { clearWhite: true })) return 'recolored';
      return dimWhiteBoxImage(doc, img, r);
    }
    if (!cls.backdrop && !cls.invert && isFlatWhiteLogo(data, w, h) && recolorIcon(doc, img, img, 0, 0, { clearWhite: true })) return 'recolored';
    if (cls.backdrop) {
      if (recolorIcon(doc, img, img)) return 'recolored';
      backdropIcon(img);
      return 'backdrop';
    }
    if (!cls.invert && !isFadePixels(data, w, h)) return 'checked';
    invertIcon(img);
    return 'inverted';
  }

  /**
   * Pure (4.53, owner on vuejs.org sponsors: "kept it dark and made the writing white" instead of a
   * light chip): neutral pixels (black/gray/white text and shapes) get their lightness inverted,
   * colored pixels (the brand mark) keep their color. In place on RGBA data.
   */
  const MARK_COLOR_SHARE = 0.3;
  /**
   * Pure: 1 for pixels of connected shapes that hold real color (the robot with its black outlines and
   * wheels), 0 for shapes of plain dark ink (letters), which are the ones to turn light (4.76).
   */
  function colorMarkMask(data, w, h) {
    const n = w * h;
    const keep = new Uint8Array(n);
    const seen = new Uint8Array(n);
    // Navy as dark as ink (plos.org's #01156b letters, 4.130) is lettering, not the color of a mark.
    const inks = new Map();
    const isInk = (r, g, b) => {
      const key = (r << 16) | (g << 8) | b;
      let v = inks.get(key);
      if (v === undefined) inks.set(key, (v = Color.rgbToOklch({ r, g, b, a: 1 }).l < RECOLOR_DARK_L));
      return v;
    };
    for (let s0 = 0; s0 < n; s0++) {
      if (seen[s0] || data[s0 * 4 + 3] < 51) continue;
      const comp = [s0];
      seen[s0] = 1;
      let color = 0;
      for (let q = 0; q < comp.length; q++) {
        const i = comp[q];
        const p = i * 4;
        if (Math.max(data[p], data[p + 1], data[p + 2]) - Math.min(data[p], data[p + 1], data[p + 2]) > 90 && !isInk(data[p], data[p + 1], data[p + 2])) color++;
        const x = i % w;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
          if (j < 0 || j >= n || seen[j] || data[j * 4 + 3] < 51) continue;
          seen[j] = 1;
          comp.push(j);
        }
      }
      if (color < MARK_COLOR_SHARE * comp.length) continue;
      for (const i of comp) keep[i] = 1;
      freeDarkParts(data, w, h, comp, keep, (i) => isInk(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));
    }
    return keep;
  }

  const MARK_PART_OPEN = 0.65; // share of a dark part's outline that borders on see-through
  /**
   * Pure: dark parts of a colored mark that stand mostly free (nature.org's navy "75" beside its green leaf) would
   * vanish on the dark page: they are not kept. Outlines and details inside the color (a black eagle on a red disc) stay.
   */
  function freeDarkParts(data, w, h, comp, keep, isDark) {
    const seen = new Set();
    const parts = [];
    for (const s of comp) {
      if (seen.has(s) || !isDark(s)) continue;
      const part = [s];
      seen.add(s);
      let open = 0;
      let edge = 0;
      for (let q = 0; q < part.length; q++) {
        const i = part[q];
        const x = i % w;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
          if (j < 0 || j >= w * h || data[j * 4 + 3] < 51) { open++; edge++; continue; }
          if (!isDark(j)) { edge++; continue; }
          if (!seen.has(j)) { seen.add(j); part.push(j); }
        }
      }
      if (part.length >= 0.005 * comp.length) parts.push({ part, open: open / edge });
    }
    // One free part says it is lettering: its other pieces, cut up by leaves and flowers, go light with it.
    if (!parts.some((p) => p.part.length >= 0.03 * comp.length && p.open >= MARK_PART_OPEN)) return;
    for (const p of parts) if (p.open >= 0.25) for (const i of p.part) keep[i] = 0;
  }

  const RECOLOR_NEUTRAL = 40; // max - min channel spread of a "neutral" pixel
  const RECOLOR_DARK_L = 0.35; // very dark colored pixels (mailchimp's #0D0031 navy text) read as black
  // Dull dark colors a little lighter than that (the navy MOUNT ORANGE of the Moodle demo logo) have less than 1.8:1 on our
  // dark grounds: they are lifted the same way. Strong ones (a flag's blue) are a brand color and stay (4.157).
  const RECOLOR_DULL_L = 0.42;
  const RECOLOR_DULL_SPREAD = 90;
  function recolorIconPixels(data, opts) {
    const cache = new Map();
    const clearWhite = !!(opts && opts.clearWhite);
    const keep = opts && opts.keep;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0 || (keep && keep[i >> 2])) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // 4.63: the white paper of a flat logo drawn on opaque white goes, so the page shows through.
      if (clearWhite && r >= FLAT_WHITE && g >= FLAT_WHITE && b >= FLAT_WHITE) {
        data[i + 3] = 0;
        continue;
      }
      if (Math.max(r, g, b) - Math.min(r, g, b) <= RECOLOR_NEUTRAL) {
        data[i] = 255 - r;
        data[i + 1] = 255 - g;
        data[i + 2] = 255 - b;
        continue;
      }
      const key = (r << 16) | (g << 8) | b;
      let out = cache.get(key);
      if (out === undefined) {
        const o = Color.rgbToOklch({ r, g, b, a: 1 });
        const dull = Math.max(r, g, b) - Math.min(r, g, b) <= RECOLOR_DULL_SPREAD;
        out = o.l < (dull ? RECOLOR_DULL_L : RECOLOR_DARK_L) ? Color.oklchToRgb({ l: 1 - o.l, c: o.c, h: o.h }) : null;
        cache.set(key, out);
      }
      if (!out) continue;
      data[i] = Math.round(out.r);
      data[i + 1] = Math.round(out.g);
      data[i + 2] = Math.round(out.b);
    }
    return data;
  }

  // 4.63: a flat logo/wordmark drawn on opaque white (paulgraham.com's title GIF): white border,
  // mostly white paper, a few flat colors (a photo on white has many), some ink. Gets the recolored
  // copy with the white made transparent.
  const FLAT_WHITE = 245;
  function isFlatWhiteLogo(data, w, h) {
    const total = w * h;
    if (!total || !isWhiteBoxPixels(data, w, h)) return false;
    const counts = new Map();
    let opaque = 0;
    let white = 0;
    let ink = 0;
    for (let i = 0; i < total; i++) {
      const j = i * 4;
      if (data[j + 3] < 250) continue;
      opaque++;
      const r = data[j];
      const g = data[j + 1];
      const b = data[j + 2];
      if (r >= FLAT_WHITE && g >= FLAT_WHITE && b >= FLAT_WHITE) white++;
      else if (Color.rgbToOklch({ r, g, b, a: 1 }).l < 0.75) ink++;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    if (opaque < 0.95 * total || white < 0.4 * total || ink < 0.02 * total) return false;
    const top = Array.from(counts.values()).sort((a, b) => b - a).slice(0, 4).reduce((a, b) => a + b, 0);
    return top >= 0.92 * opaque;
  }

  /**
   * Pure: where to draw an SVG without its own size so that its picture fills w x h: Firefox first fits
   * it into the default 300x150 box, then stretches that box (Instructables' logo came out flat, 4.76).
   */
  function defaultSizeRect(w, h, at = 0.5) { // at: 0 = drawn at the top/left of that box, 0.5 = centered, 1 = at its end
    if (w >= 2 * h) return [0, (h - w / 2) * at, w, w / 2];
    return [(w - 2 * h) * at, 0, 2 * h, h];
  }

  // Such an SVG reports 300 x something (or something x 150) and leaves the rest of a 300x150 canvas empty.
  // Returns where it is drawn in that canvas (defaultSizeRect's `at`), null for any other picture.
  function sizelessSvg(doc, source, nw, nh) {
    const tall = nw === 300 && nh > 151; // 300 x 470: fitted to the box by its height (manchester.ac.uk, 4.153)
    if (!((nw === 300 && nh < 149) || (nh === 150 && nw < 299) || tall)) return null;
    return sizelessAt(defaultBoxPixels(doc, source), tall ? 300 * 150 / nh : nw, tall ? 150 : nh);
  }
  function defaultBoxPixels(doc, source) {
    const c = doc.createElement('canvas');
    c.width = 300;
    c.height = 150;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(source, 0, 0, 300, 150);
    return x.getImageData(0, 0, 300, 150).data;
  }
  /**
   * Pure: an SVG that gives only its width (width="530" height="100%", lunduniversity.lu.se) is drawn in a box
   * 150 high, so in a 300x150 canvas its picture is nw x nh squeezed to 300 x nh with empty rows above and
   * below. Returns their share above (0 / 0.5 / 1), or null when the picture doesn't fill exactly those rows. Unit-tested.
   */
  function widthOnlyAt(d, nh) {
    let y0 = 150, y1 = -1;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] <= 20) continue;
      const y = Math.floor(i / 1200);
      if (y < y0) y0 = y;
      y1 = y;
    }
    for (const at of [0.5, 0, 1]) {
      const top = (150 - nh) * at, slack = 2 + nh * 0.02;
      if (Math.abs(y0 - top) <= slack && Math.abs(y1 + 1 - top - nh) <= slack) return at;
    }
    return null;
  }
  /** Where to draw `source` ([x, y, w, h]) so that its picture fills w x h, also for an SVG without its full size. */
  function svgRect(doc, source, nw, nh, w, h) {
    const at = sizelessSvg(doc, source, nw, nh);
    if (at !== null) return defaultSizeRect(w, h, at);
    if (nh <= 135 && nw > 1.2 * nh && /\.svg\b|^data:image\/svg|^blob:/i.test(source.currentSrc || source.src || '')) {
      const up = widthOnlyAt(defaultBoxPixels(doc, source), nh);
      if (up !== null) return [0, (h - h * 150 / nh) * up, w, h * 150 / nh];
    }
    return [0, 0, w, h];
  }

  // preserveAspectRatio decides the place: centered by default, canada.ca's logo is xMinYMin (4.137). Pure, unit-tested.
  function sizelessAt(d, nw, nh) {
    let x0 = 300, x1 = -1, y0 = 150, y1 = -1;
    for (let y = 0; y < 150; y++) {
      for (let u = 0; u < 300; u++) {
        if (d[(y * 300 + u) * 4 + 3] <= 20) continue;
        if (u < x0) x0 = u;
        if (u > x1) x1 = u;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    for (const at of [0.5, 0, 1]) {
      const l = (300 - nw) * at - 2, t = (150 - nh) * at - 2;
      if (x0 >= l && x1 < l + nw + 4 && y0 >= t && y1 < t + nh + 4) return at;
    }
    return null;
  }

  const RECOLOR_MAX_W = 640;
  /**
   * Paint a recolored copy of `source` (the img itself, or a readable copy of a cross-origin file)
   * over the img: the original content is moved out of its box and the copy is the background.
   * Style only, so reverting the style attribute restores the original. False if it can't be read.
   */
  function recolorIcon(doc, img, source, natW, natH, opts) {
    const view = doc.defaultView;
    const r = img.getBoundingClientRect();
    const nw = natW || img.naturalWidth || r.width;
    const nh = natH || img.naturalHeight || r.height;
    if (!nw || !nh || !r.width || !r.height) return false;
    const w = Math.max(1, Math.round(Math.min(Math.max(RECOLOR_MAX_W, Math.min(r.width, 1600)), 2 * r.width))); // sharp on 2x screens
    const h = Math.max(1, Math.round(w * nh / nw));
    const fit = view ? view.getComputedStyle(img).objectFit : 'fill';
    let url;
    try {
      const canvas = doc.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const b = svgRect(doc, source, nw, nh, w, h);
      ctx.drawImage(source, b[0], b[1], b[2], b[3]);
      const id = ctx.getImageData(0, 0, w, h);
      if (opts && opts.pixels) {
        if (!opts.pixels(id.data, w, h)) return false;
      } else recolorIconPixels(id.data, opts && opts.clearWhite ? opts : { ...opts, keep: colorMarkMask(id.data, w, h) });
      ctx.putImageData(id, 0, 0);
      url = canvas.toDataURL('image/png');
    } catch (e) {
      return false;
    }
    markOrig(img);
    img.style.setProperty('object-position', '-100000px 0', 'important');
    // 4.64: a light chip the site paints behind the logo (scikit-learn's white padded sponsor logo)
    // would sit under now-light lettering: it goes, and the copy stays in the content box.
    if (view) {
      const bg = Color.parse(view.getComputedStyle(img).backgroundColor);
      if (bg && bg.a >= 0.5 && Color.rgbToOklch(bg).l >= 0.8) img.style.setProperty('background-color', 'transparent', 'important');
    }
    img.style.setProperty('background-origin', 'content-box', 'important');
    img.style.setProperty('background-image', Color.cssUrl(url), 'important');
    img.style.setProperty('background-size', fit === 'contain' || fit === 'cover' ? fit : (fit === 'none' || fit === 'scale-down' ? 'contain' : '100% 100%'), 'important');
    img.style.setProperty('background-position', 'center', 'important');
    img.style.setProperty('background-repeat', 'no-repeat', 'important');
    return true;
  }

  /** Light chip behind a logo with dark text; the ring (box-shadow) adds no layout. */
  function backdropIcon(img) {
    markOrig(img);
    img.style.setProperty('background-color', ICON_BACKDROP, 'important');
    img.style.setProperty('box-shadow', '0 0 0 3px ' + ICON_BACKDROP, 'important');
    img.style.setProperty('border-radius', '3px', 'important');
  }

  function invertIcon(img) {
    markOrig(img);
    img.style.setProperty('filter', 'invert(1) hue-rotate(180deg)', 'important');
  }

  // 6.10b: the cross-origin logo fetch is limited: small rendered images only, image/* responses
  // only, at most 150 KB (Content-Length checked first; without it the body is read as a stream
  // and dropped past the limit). Anything else is aborted.
  const LOGO_FETCH_MAX_BYTES = 150 * 1024;
  const LOGO_FETCH_MAX_AREA = 200 * 200;
  const LOGO_FETCH_MAX_SIDE = 400;
  /** Pure: whether an image rendered at w x h may be fetched for the logo rule. */
  // A picture of a line of text (a headline drawn as an image, goodreads.com) may be bigger (6.12).
  const TEXT_FETCH_MAX_W = 720; // 720: haskell.org's 630px wordmark (4.100)
  const TEXT_FETCH_MAX_H = 160;
  function logoFetchAllowed(w, h) {
    if (!(w > 0 && h > 0)) return false;
    if (w <= LOGO_FETCH_MAX_SIDE && h <= LOGO_FETCH_MAX_SIDE && w * h <= LOGO_FETCH_MAX_AREA) return true;
    return w <= TEXT_FETCH_MAX_W && h <= TEXT_FETCH_MAX_H && w >= 2 * h;
  }
  /** Reads a fetch Response into a Blob when it is a small image; null (and abort) otherwise. */
  const readLimitedImage = (r, controller, max = LOGO_FETCH_MAX_BYTES) => readLimited(r, controller, max, /^image\//);
  /** The same for any content type that matches `wanted`. */
  async function readLimited(r, controller, max, wanted) {
    const stop = () => { try { if (controller) controller.abort(); } catch (e) { /* ignore */ } return null; };
    if (!r || !r.ok) return stop();
    const type = String((r.headers && r.headers.get('content-type')) || '').toLowerCase();
    if (!wanted.test(type.trim())) return stop();
    const lenHeader = r.headers.get('content-length');
    if (lenHeader !== null && lenHeader !== '' && !(Number(lenHeader) <= max)) return stop();
    if (!r.body || typeof r.body.getReader !== 'function') {
      const b = await r.blob();
      return b.size <= max ? b : null;
    }
    const reader = r.body.getReader();
    const parts = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        try { reader.cancel(); } catch (e) { /* ignore */ }
        return stop();
      }
      parts.push(value);
    }
    return new Blob(parts, { type: type.split(';')[0].trim() });
  }
  function fetchSmallImage(url) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    return fetch(url, { cache: 'force-cache', credentials: 'omit', signal: controller ? controller.signal : undefined })
      .then((r) => readLimitedImage(r, controller));
  }

  // 4.42: an image from another host (CDN, vuejs.org sponsor logos) taints the canvas, so its pixels
  // can't be read and dark logos stayed dark on the dark page. For small/logo-sized images only, read
  // the same file through the content script's own fetch (host permission; normally answered from the
  // HTTP cache, no cookies sent) as an ImageBitmap, which a canvas can read. SVG files can't become an
  // ImageBitmap and stay as they are.
  const crossChecked = new WeakSet();
  function checkCrossOriginIcon(doc, img, w, h) {
    if (crossChecked.has(img) || typeof fetch !== 'function' || typeof createImageBitmap !== 'function') return;
    crossChecked.add(img);
    const box = img.getBoundingClientRect();
    if (!logoFetchAllowed(box.width, box.height)) return;
    const url = img.currentSrc || img.src;
    if (!/^https?:/i.test(url || '')) return;
    // SVG can't become an ImageBitmap (mailchimp's logo lockup, 4.56): decode it from a data: URL,
    // which does not taint a canvas.
    const svgImage = (b) => b.text().then((text) => new Promise((resolve) => {
      const im = doc.createElement('img');
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
    }));
    fetchSmallImage(url)
      .then((b) => (!b ? null : /svg/i.test(b.type) ? svgImage(b) : createImageBitmap(b)))
      .then((src) => {
        if (!src || !img.isConnected) return;
        const canvas = doc.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(src, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const cls = classifyIconPixels(data, w, h);
        const nw = src.naturalWidth || src.width;
        const nh = src.naturalHeight || src.height;
        if ((cls.darkInk || cls.backdrop || cls.invert) && madeForDark(doc, img, cls)) return;
        if (cls.darkInk) withPaused(() => { if (!recolorIcon(doc, img, src, nw, nh, { pixels: liftDarkInkPixels })) backdropIcon(img); });
        else if (!cls.backdrop && !cls.invert && isFlatWhiteLogo(data, w, h)) withPaused(() => recolorIcon(doc, img, src, nw, nh, { clearWhite: true }));
        else if (cls.backdrop) withPaused(() => { if (!recolorIcon(doc, img, src, nw, nh)) backdropIcon(img); });
        else if (cls.invert) withPaused(() => invertIcon(img));
        else if (img.dataset[ATTR] === undefined && doc.defaultView) liftGrayLogo(doc, img, doc.defaultView.getComputedStyle(img).filter, data, w, h);
      })
      .catch(() => {});
  }

  // Task 4.26: a picture drawn on an opaque white canvas (diagrams, scanned figures on
  // paulgraham.com) is a glaring white box on a dark page: dim it slightly. Photos (edges not
  // uniformly near-white) stay untouched. Cross-origin images can't be read and stay untouched.
  const WHITE_BOX_DIM = 'brightness(0.85)';
  const WHITE_BOX_EDGE_SHARE = 0.9;

  /** Pure: whether most border pixels of an RGBA image are opaque and near-white. */
  function isWhiteBoxPixels(data, w, h) {
    let n = 0;
    let white = 0;
    const at = (x, y) => {
      const i = (y * w + x) * 4;
      n++;
      if (data[i + 3] >= 250 && data[i] >= 235 && data[i + 1] >= 235 && data[i + 2] >= 235) white++;
    };
    for (let x = 0; x < w; x++) { at(x, 0); if (h > 1) at(x, h - 1); }
    for (let y = 1; y < h - 1; y++) { at(0, y); if (w > 1) at(w - 1, y); }
    return n > 0 && white / n >= WHITE_BOX_EDGE_SHARE;
  }

  /** Whether visible text of the image's nearby ancestors (3 levels) is drawn over its box. */
  function textOverBox(img, r) {
    let p = img.parentElement;
    for (let lvl = 0; lvl < 3 && p; lvl++, p = p.parentElement) {
      const els = p.querySelectorAll('*');
      const n = Math.min(els.length, 60);
      for (let i = 0; i < n; i++) {
        const e = els[i];
        if (e === img || e.contains(img) || !hasOwnText(e)) continue;
        const b = e.getBoundingClientRect();
        if (b.width > 0 && b.height > 0 && b.left < r.right - 2 && b.right > r.left + 2 && b.top < r.bottom - 2 && b.bottom > r.top + 2) return true;
      }
    }
    return false;
  }

  /** Pure (4.148): a picture of another host, loaded without CORS, can never be read: drawing it only costs its decoding. */
  function isUnreadable(url, crossOrigin, pageUrl) {
    if (crossOrigin !== null && crossOrigin !== undefined) return false;
    try {
      const u = new URL(url, pageUrl);
      return /^https?:$/.test(u.protocol) && u.origin !== new URL(pageUrl).origin;
    } catch (e) { return false; }
  }

  // 4.148: reading a photo's pixels decodes it at full size, 6-12 ms and up to 100 for a big one. In slices of 24 ms
  // that was 1 s of long frames while ikea.com scrolled. The browser decodes it off the main thread first, then
  // photos are read one at a time, each in an idle moment between frames.
  const PHOTO_IDLE_TIMEOUT_MS = 1500;
  function queuePhoto(doc, img, r) {
    if (!(r.width >= 64 && r.height >= 64)) return 'skipped';
    if (isUnreadable(img.currentSrc, img.crossOrigin, doc.URL)) return 'tainted';
    const view = doc.defaultView;
    if (!view || typeof view.requestIdleCallback !== 'function' || typeof img.decode !== 'function') return dimWhiteBoxImage(doc, img, r);
    const st = getState(doc);
    st.photos.add(img);
    if (st.photoRun) return 'queued';
    st.photoRun = true;
    const next = () => {
      const m = st.photos.values().next().value;
      if (!m || states.get(doc) !== st) { // nothing left, or the theme was switched off
        st.photoRun = false;
        return;
      }
      st.photos.delete(m);
      const check = () => {
        if (states.get(doc) === st && m.isConnected && m.complete && m.naturalWidth > 0) {
          try { dimWhiteBoxImage(doc, m, m.getBoundingClientRect()); } catch (e) { /* never break the page */ }
        }
        next();
      };
      m.decode().catch(() => {}).then(() => view.requestIdleCallback(check, { timeout: PHOTO_IDLE_TIMEOUT_MS }));
    };
    next();
    return 'queued';
  }

  /** Pure: a wide, low strip (a line of lettering), not a diagram. */
  const isBannerShaped = (w, h) => w >= 4 * h && h <= 160;
  function dimWhiteBoxImage(doc, img, r) {
    if (!(r.width >= 64 && r.height >= 64)) return 'skipped';
    const scale = sampleScale(img.naturalWidth, img.naturalHeight);
    const w = Math.max(2, Math.round(img.naturalWidth * scale));
    const h = Math.max(2, Math.round(img.naturalHeight * scale));
    let data;
    try {
      const canvas = doc.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      data = ctx.getImageData(0, 0, w, h).data;
    } catch (e) {
      return 'tainted';
    }
    if (!isWhiteBoxPixels(data, w, h)) return 'checked';
    // A site's name across the page, drawn on white paper (loveandlemons.com, 795x128): like a small flat logo.
    if (isBannerShaped(r.width, r.height) && isFlatWhiteLogo(data, w, h) && recolorIcon(doc, img, img, 0, 0, { clearWhite: true })) return 'recolored';
    // A filter lifts the image into its own layer, painted above later in-flow siblings: a label
    // drawn on the picture (lego.com's category cards, 4.85) would vanish behind it. Left undimmed.
    if (textOverBox(img, img.getBoundingClientRect())) return 'checked'; // the page may have scrolled since r was read
    withPaused(() => { // only the write: stopping the observer costs some ms on a big page
      markOrig(img);
      img.style.setProperty('filter', WHITE_BOX_DIM, 'important');
    });
    return 'dimmed';
  }

  // 4.61: a logo drawn as a CSS background image (un.org's "United Nations" wordmark, an SVG on the
  // home link) skipped the <img> icon rule and stayed dark on the dark page. Candidates: links and
  // logo-named elements with one url() background, no-repeat, logo-sized. The image is read from
  // the same address (same-origin: through an <img>; otherwise the cached fetch used for icons) and
  // a dark glyph, or a dark wordmark beside a colored mark, gets the recolored copy as its background.
  const BG_LOGO_SCAN_MAX = 300;
  const BG_LOGO_RESCAN_MS = [800, 2500, 6000];
  const bgLogoDone = new WeakMap(); // el -> 'pending' | null (not a dark logo) | {url, size}
  function bgLogoUrl(cs) {
    // A fully transparent gradient layer in front (wikipedia.org's old SVG-fallback trick) paints nothing.
    const img = String(cs.backgroundImage || '').replace(/^(linear-gradient\(\s*(rgba\([^)]*,\s*0\)|transparent)\s*,\s*(rgba\([^)]*,\s*0\)|transparent)\s*\)\s*,\s*)+/, '');
    if (!/^url\(/.test(img) || img.includes(',') || /^url\(["']?data:/.test(img)) return null;
    if (String(cs.backgroundRepeat).trim() !== 'no-repeat') return null;
    return (img.match(/^url\(\s*["']?([^"')]+)["']?\s*\)$/) || [])[1] || null;
  }
  const BG_LAYERS_MAX = 4;
  const BG_LAYER_MAX_W = 64;
  /**
   * Pure (4.153): several small pictures as one background (manchester.ac.uk's black corner brackets around
   * "Give"): [{ url, width }], or null unless every layer is a small no-repeat picture of a given px width,
   * not cut from a sprite. Unit-tested.
   */
  function bgLayerUrls(cs) {
    const list = (v) => String(v || '').split(/,(?![^(]*\))/).map((x) => x.trim());
    const imgs = list(cs.backgroundImage);
    if (imgs.length < 2 || imgs.length > BG_LAYERS_MAX || isSpritePosition(cs.backgroundPosition)) return null;
    if (!list(cs.backgroundRepeat).every((x) => x === 'no-repeat')) return null;
    const sizes = list(cs.backgroundSize);
    const out = imgs.map((img, i) => {
      const url = (img.match(/^url\(\s*["']?([^"')]+)["']?\s*\)$/) || [])[1];
      const width = (sizes[i % sizes.length].match(/^([\d.]+)px\b/) || [])[1];
      return url && !/^data:/.test(url) && width > 0 && width <= BG_LAYER_MAX_W ? { url, width: Number(width) } : null;
    });
    return out.every(Boolean) ? out : null;
  }
  /** Recolor the dark layers of such a background; the others keep their address. */
  function queueBgLayers(doc, el, layers) {
    bgLogoDone.set(el, 'pending');
    Promise.all(layers.map((l) => {
      const abs = new URL(l.url, doc.baseURI).href;
      return /^https?:/i.test(abs) ? loadReadable(doc, abs).then((src) => src && recoloredBg(doc, src, null, l.width)) : null;
    })).then((copies) => {
      bgLogoDone.set(el, null);
      if (!el.isConnected || !copies.some(Boolean)) return;
      const res = { css: copies.map((c, i) => Color.cssUrl(c ? c.url : new URL(layers[i].url, doc.baseURI).href)).join(', ') };
      bgLogoDone.set(el, res);
      writeBgLogo(el, res);
    }).catch(() => {});
  }
  /**
   * A light copy of a dark picture (or of its part `crop`), drawn `shownW` px wide on the page:
   * { url, nw, nh }, or null when it is not a dark glyph or wordmark, or can't be read.
   */
  function recoloredBg(doc, src, crop, shownW, maxW = 400) {
    const NW = src.naturalWidth || src.width;
    const NH = src.naturalHeight || src.height;
    if (!NW || !NH) return null;
    if (crop && (crop.x + crop.w > NW + 1 || crop.y + crop.h > NH + 1)) return null;
    const sx = crop ? crop.x : 0;
    const sy = crop ? crop.y : 0;
    const nw = crop ? Math.min(crop.w, NW - sx) : NW;
    const nh = crop ? Math.min(crop.h, NH - sy) : NH;
    if (!(nw > 0 && nh > 0)) return null;
    const drawn = typeof shownW === 'function' ? shownW(nw, nh) : shownW;
    if (drawn > maxW) return null;
    // A wide wordmark needs a finer sample than an icon: at 98x16 zf.ro's black lion was 29.8% of the ink, in full 32%.
    const scale = drawn > 400 ? Math.min(1, 300 / nw) : sampleScale(nw, nh);
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));
    try {
      const at = crop ? null : sizelessSvg(doc, src, nw, nh); // an SVG without its own size (4.76)
      const draw = (x, dw, dh) => {
        if (at === null) x.drawImage(src, sx, sy, nw, nh, 0, 0, dw, dh);
        else x.drawImage(src, ...defaultSizeRect(dw, dh, at));
      };
      const c = doc.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      draw(ctx, w, h);
      const cls = classifyIconPixels(ctx.getImageData(0, 0, w, h).data, w, h);
      if (!cls.invert && !cls.backdrop && !cls.darkInk) return null;
      const W = Math.max(1, Math.round(Math.min(RECOLOR_MAX_W, 2 * drawn)));
      const H = Math.max(1, Math.round(W * nh / nw));
      const big = doc.createElement('canvas');
      big.width = W;
      big.height = H;
      const bx = big.getContext('2d', { willReadFrequently: true });
      draw(bx, W, H);
      const id = bx.getImageData(0, 0, W, H);
      if (cls.darkInk) liftDarkInkPixels(id.data, W, H);
      else recolorIconPixels(id.data, { keep: colorMarkMask(id.data, W, H) });
      bx.putImageData(id, 0, 0);
      return { url: big.toDataURL('image/png'), nw, nh };
    } catch (e) {
      return null;
    }
  }
  function loadReadable(doc, url) {
    const svgImage = (b) => b.text().then((text) => new Promise((resolve) => {
      const im = doc.createElement('img');
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
    }));
    let sameOrigin = false;
    try { sameOrigin = new URL(url, doc.baseURI).origin === new URL(doc.baseURI).origin; } catch (e) { return Promise.resolve(null); }
    if (sameOrigin) {
      return new Promise((resolve) => {
        const im = doc.createElement('img');
        im.onload = () => resolve(im.naturalWidth > 0 ? im : null);
        im.onerror = () => resolve(null);
        im.src = url;
      });
    }
    if (typeof fetch !== 'function' || typeof createImageBitmap !== 'function') return Promise.resolve(null);
    return fetchSmallImage(url)
      .then((b) => (!b ? null : /svg/i.test(b.type) ? svgImage(b) : createImageBitmap(b)))
      .catch(() => null);
  }
  // ---- near-white texture pictures behind text (4.84, investopedia.com) ----
  // A box with text over a cover/contain picture keeps the picture (it is usually content). Some
  // sites use a washed-out near-white texture there instead: the text turns light and the box stays
  // white. Same-origin pictures only (Q10: no new fetches for other hosts): sampled at 24x24 once;
  // all opaque, very light and flat -> the picture is dropped and the dark page shows through.
  const TEXTURE_MIN_BOX = 120;
  const TITLE_BAR_MIN_W = 60; // a title or button drawn as one picture (4.175)
  const TITLE_BAR_MIN_H = 20;
  const TITLE_BAR_MAX_H = 40; // up to this height the text may sit in inner boxes (edecon.ro's middle title)
  const TEXTURE_SAMPLE = 24;
  const TEXTURE_EDGE = 12; // px
  const TEXTURE_MEAN_L = 0.88; // OKLab L
  const TEXTURE_SPREAD = 0.08; // mean - 5th percentile
  const bgTextureDone = new WeakMap(); // el -> 'pending' | false | true (drop)
  /** Pure: RGBA pixels of a sampled picture are a near-white flat texture. Unit-tested. */
  function isLightTexturePixels(data) {
    const n = Math.floor(data.length / 4);
    if (!n) return false;
    const ls = new Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      if (data[i * 4 + 3] < 250) return false;
      const l = Color.rgbToOklch({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2] }).l;
      ls[i] = l;
      sum += l;
    }
    const mean = sum / n;
    if (mean < TEXTURE_MEAN_L) return false;
    ls.sort((a, b) => a - b);
    return mean - ls[Math.floor(n * 0.05)] <= TEXTURE_SPREAD;
  }
  /** Pure: the inner part of a sprite crop: rounded corners and shadows at its edges don't count. */
  function textureCrop(c) {
    if (!c) return null;
    const d = Math.min(TEXTURE_EDGE, c.w / 4, c.h / 4);
    return { x: c.x + d, y: c.y + d, w: c.w - 2 * d, h: c.h - 2 * d };
  }
  // 4.149: a drawing on a light ground of its own (careers.ibm.com's job banner, an SVG): the box and
  // the text were mapped as if the picture were not there, light text on light blue. The light fills of
  // such an SVG get the dark color a box of that color gets; the drawing on it keeps its colors.
  const GROUND_MEAN_L = 0.8; // OKLab L
  const GROUND_FILL_L = 0.8;
  const GROUND_SVG_MAX = 200000; // characters
  // Dark text on a ground of middle tones too (manchester.ac.uk: the whole home page lies on a pink, cream
  // and green gradient): those fills keep their hue and get dark enough for light text.
  const MID_GROUND_L = 0.6;
  const MID_GROUND_SHARE = 0.85;
  const MID_GROUND_TEXT_L = 0.55;
  const MID_GROUND_MAX_L = 0.32;
  const MID_GROUND_MAX_C = 0.08;
  /** Pure: RGBA pixels of a sampled picture: opaque everywhere and mostly light. */
  function isLightGroundPixels(data, minL = GROUND_MEAN_L, share = 0.6) {
    const n = Math.floor(data.length / 4);
    if (!n) return false;
    let light = 0;
    for (let i = 0; i < n; i++) {
      if (data[i * 4 + 3] < 250) return false;
      if (Color.rgbToOklch({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2] }).l >= minL) light++;
    }
    return light >= n * share;
  }
  /**
   * Pure: the mean color of a sampled picture that is a light surface nearly everywhere, or null. Such a picture stays,
   * so the text on it is judged against it and not against our dark page (edecon.ro's title bars, 4.175).
   */
  function lightGroundColor(data) {
    const n = Math.floor(data.length / 4);
    const sum = [0, 0, 0];
    let light = 0;
    for (let i = 0; i < n; i++) {
      if (data[i * 4 + 3] < 250) continue;
      if (Color.rgbToOklch({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2] }).l < LIGHT_GROUND_L) continue;
      light++;
      for (let k = 0; k < 3; k++) sum[k] += data[i * 4 + k];
    }
    if (!n || light < n * LIGHT_GROUND_SHARE) return null;
    return Color.toCss({ r: Math.round(sum[0] / light), g: Math.round(sum[1] / light), b: Math.round(sum[2] / light), a: 1 });
  }
  const LIGHT_GROUND_L = 0.8;
  const LIGHT_GROUND_SHARE = 0.85;
  /** Pure: SVG source with its light fills mapped by `mapBg(css, color)`; `mid`: middle tones too, all of them dark. */
  function darkenSvgGround(text, mapBg, mid = false) {
    return text.replace(/((?:fill|stop-color)\s*[=:]\s*["']?\s*)(#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|white\b)/gi, (all, head, css) => {
      const c = Color.parse(/^white$/i.test(css) ? '#ffffff' : css);
      if (!c || Color.rgbToOklch(c).l < (mid ? MID_GROUND_L : GROUND_FILL_L) || (!mid && c.a <= 0.5)) return all;
      const css2 = mapBg(Color.toCss(c), c);
      const m = mid && Color.parse(css2);
      const o = m && Color.rgbToOklch(m);
      if (!o || o.l <= MID_GROUND_MAX_L) return head + css2;
      const d = Color.oklchToRgb({ l: MID_GROUND_MAX_L, c: Math.min(o.c, MID_GROUND_MAX_C), h: o.h });
      return head + Color.toCss({ r: Math.round(d.r), g: Math.round(d.g), b: Math.round(d.b), a: m.a === undefined ? 1 : m.a });
    });
  }
  function groundSvgUrl(text, mapBg, mid) {
    return Color.cssUrl('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(darkenSvgGround(text, mapBg, mid)));
  }
  /** The source of a same-origin SVG picture, or null (another type, too long, photos inside). */
  function svgSource(url) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url, { cache: 'force-cache' })
      .then((res) => (res.ok && /svg/i.test(res.headers.get('content-type') || '') ? res.text() : null))
      .then((text) => (text && text.length <= GROUND_SVG_MAX && !/<image\b/i.test(text) ? text : null))
      .catch(() => null);
  }
  // 4.169: older sites draw a gradient as a picture a few px thin and repeat it (edecon.ro's menu, 1x42). Such a strip
  // never holds content: when it is light, each of its colors gets the dark one a box of that color gets.
  const STRIP_MAX = 4; // px, the thin side
  const STRIP_LONG_MAX = 1200;
  const STRIP_MIN_BOX = 12;
  /** Pure: a repeated picture on a box of this size may be a strip (smaller boxes than for textures). Unit-tested. */
  function mayBeStrip(repeat, w, h) {
    return !/no-repeat/.test(String(repeat)) && w >= STRIP_MIN_BOX && h >= STRIP_MIN_BOX;
  }
  const notStrips = new Set(); // addresses seen once: a small box with one of these is not looked at again
  function isStripSize(w, h) {
    return w > 0 && h > 0 && Math.min(w, h) <= STRIP_MAX && Math.max(w, h) >= 8 && Math.max(w, h) <= STRIP_LONG_MAX;
  }
  /** Pure: map the RGBA pixels of a strip in place; false (nothing changed) when most of it is not light. Unit-tested. */
  function darkenStripPixels(data, mapBg) {
    const n = Math.floor(data.length / 4);
    let light = 0;
    let seen = 0;
    for (let i = 0; i < n; i++) {
      if (data[i * 4 + 3] < 128) continue;
      seen++;
      if (Color.rgbToOklch({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2] }).l >= GROUND_MEAN_L) light++;
    }
    if (!seen || light < seen * 0.6) return false;
    for (let i = 0; i < n; i++) {
      if (!data[i * 4 + 3]) continue;
      const c = { r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2], a: 1 };
      const m = Color.parse(mapBg(Color.toCss(c), c));
      if (!m) continue;
      data[i * 4] = Math.round(m.r);
      data[i * 4 + 1] = Math.round(m.g);
      data[i * 4 + 2] = Math.round(m.b);
    }
    return true;
  }
  /** The dark copy (data address) of a light strip, or null. */
  function darkStrip(doc, src, w, h, mapBg) {
    const c = doc.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    const id = ctx.getImageData(0, 0, w, h);
    if (!darkenStripPixels(id.data, mapBg)) return null;
    ctx.putImageData(id, 0, 0);
    return c.toDataURL('image/png');
  }
  function queueBgTexture(doc, el, cs, mapBg) {
    const url = bgLogoUrl({ backgroundImage: cs.backgroundImage, backgroundRepeat: 'no-repeat' });
    let abs;
    try { abs = new URL(url, doc.baseURI); } catch (e) { bgTextureDone.set(el, false); return; }
    if (!url || !/^https?:$/i.test(abs.protocol) || abs.origin !== new URL(doc.baseURI).origin) {
      bgTextureDone.set(el, false);
      return;
    }
    bgTextureDone.set(el, 'pending');
    // A sprite sheet at its own size shows one part of it (itu.int's white card, 4.103).
    const crop = /no-repeat/.test(cs.backgroundRepeat) ? textureCrop(spriteCrop(cs.backgroundPosition, cs.backgroundSize, el.offsetWidth, el.offsetHeight)) : null;
    const map = getState(doc).cacheMap;
    const repeat = cs.backgroundRepeat;
    const box = { w: el.offsetWidth, h: el.offsetHeight };
    const small = box.w < TEXTURE_MIN_BOX || box.h < TEXTURE_MIN_BOX;
    if (small && !crop && (notStrips.has(abs.href) || isSpritePosition(cs.backgroundPosition))) {
      bgTextureDone.set(el, false);
      return;
    }
    const ink = Color.parse(cs.color);
    const darkText = !!ink && Color.rgbToOklch(ink).l < MID_GROUND_TEXT_L;
    loadReadable(doc, abs.href).then((src) => {
      let drop = false;
      let ground = false;
      let mid = false;
      let light = null;
      try {
        if (src) {
          const c = doc.createElement('canvas');
          c.width = TEXTURE_SAMPLE;
          c.height = TEXTURE_SAMPLE;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          const sw = src.naturalWidth || src.width;
          const sh = src.naturalHeight || src.height;
          if (isStripSize(sw, sh) && mayBeStrip(repeat, box.w, box.h)) {
            const strip = darkStrip(doc, src, sw, sh, mapBg);
            return finish(strip ? { strip, map } : false);
          }
          // Drawn at its own size it must fill the box to be the ground of the text.
          const fills = crop || /cover|100%/.test(cs.backgroundSize) || !/no-repeat/.test(repeat) || (sw >= box.w * 0.95 && sh >= box.h * 0.95);
          const part = crop && (sw > crop.w * 1.02 || sh > crop.h * 1.02);
          if (part) ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, TEXTURE_SAMPLE, TEXTURE_SAMPLE);
          else ctx.drawImage(src, 0, 0, TEXTURE_SAMPLE, TEXTURE_SAMPLE);
          const data = ctx.getImageData(0, 0, TEXTURE_SAMPLE, TEXTURE_SAMPLE).data;
          light = fills ? lightGroundColor(data) : null;
          if (small) {
            if (!light && !crop) notStrips.add(abs.href);
            return finish(light ? { light } : false);
          }
          drop = isLightTexturePixels(data);
          ground = !drop && isLightGroundPixels(data);
          mid = !drop && !ground && darkText && isLightGroundPixels(data, MID_GROUND_L, MID_GROUND_SHARE);
        }
      } catch (e) { drop = false; }
      if (ground || mid) return svgSource(abs.href).then((svg) => finish(svg ? { svg, mid } : light ? { light } : false));
      return finish(drop || (light ? { light } : false));
    });
    const finish = (drop) => {
      bgTextureDone.set(el, drop);
      if (!drop || !el.isConnected || !doc.documentElement.hasAttribute('data-dp-applied')) return;
      if (drop.light) { // the picture stays; the texts on it are read again
        if (active && active.doc === doc) { active.roots.add(el); scheduleFlush(); }
        return;
      }
      withPaused(() => {
        markOrig(el);
        el.style.setProperty('background-image', drop.svg ? groundSvgUrl(drop.svg, mapBg, drop.mid) : drop.strip ? Color.cssUrl(drop.strip) : 'none', 'important');
        ownBg.add(el);
      });
    };
  }
  function writeBgLogo(el, res) {
    withPaused(() => {
      markOrig(el);
      if (res.size) el.style.setProperty('background-size', res.size, 'important');
      if (res.pos) el.style.setProperty('background-position', res.pos, 'important');
      el.style.setProperty('background-image', res.css || Color.cssUrl(res.url), 'important');
      ownBg.add(el);
    });
  }
  // ---- :hover / :focus / :active backgrounds (4.106, lonelyplanet.com) ----
  // Colors are read at rest, so a page rule like `.btn:hover { background: #f1f1f1 }` still painted its
  // light background under our light text. Every such rule of the page is repeated in a sheet of ours
  // with the mapped color: the page's own transition then runs between dark colors. Boxes with a color
  // of their own at rest have it inline, which wins; kept bright buttons are left to the page.
  const STATE_STYLE_ID = 'dark-passenger-states';
  const KEEP_ATTR = 'data-dp-keep';
  const STATE_RULE = /:(hover|focus|focus-visible|focus-within|active)\b/;
  const STATE_RULES_MAX = 4000;
  const STATE_RULES_MS = 1000;
  const STATE_MIN_L = 0.3; // a hovered button stays visible on the dark page
  const STATE_VAR_MAX_L = 0.38;
  const STATE_SIZE_CHECKS = 400; // selectors looked up in the page per sheet of ours
  const STATE_PARTS = new WeakMap(); // sheet -> { n, part: [{ sel, value, media }] }

  /** The state rules of these sheets that set a background color: [{ sel, value, media }]. */
  function stateBgRules(sheets) {
    const out = [];
    const walk = (list, outer, media) => {
      for (const r of Array.from(list)) {
        if (out.length >= STATE_RULES_MAX) return;
        if (r.href !== undefined && r.styleSheet !== undefined) {
          let inner = null;
          try { inner = r.styleSheet && r.styleSheet.cssRules; } catch (e) { /* another site's file */ }
          if (inner) walk(inner, outer, media);
          continue;
        }
        let sel = outer;
        if (r.selectorText !== undefined && r.style) sel = nestSelector(r.selectorText, outer);
        if (r.style && sel && STATE_RULE.test(sel)) {
          const value = String(r.style.getPropertyValue('background-color') || r.style.getPropertyValue('background') || '').trim();
          if (value) for (const one of splitTop(sel, (ch) => ch === ',')) if (STATE_RULE.test(one)) out.push({ sel: one.trim(), value, media });
        }
        if (r.cssRules && r.cssRules.length) walk(r.cssRules, sel, r.media && r.media.mediaText ? media.concat(r.media.mediaText) : media);
      }
    };
    for (const s of sheets) {
      let rules = null;
      try { rules = s.disabled ? null : s.cssRules; } catch (e) { /* another site's file */ }
      if (rules) walk(rules, '', s.media && s.media.mediaText ? [s.media.mediaText] : []);
    }
    return out;
  }

  /** Pure: a declared color with its variables filled in by `get(name)`; null when one is not known there. */
  function fillVars(value, get, depth = 0) {
    if (depth > 8) return null;
    const at = value.indexOf('var(');
    if (at < 0) return value.trim();
    let open = 0;
    let end = -1;
    for (let i = at + 3; i < value.length; i++) {
      if (value[i] === '(') open++;
      else if (value[i] === ')' && --open === 0) { end = i; break; }
    }
    if (end < 0) return null;
    const inner = value.slice(at + 4, end);
    const comma = inner.indexOf(',');
    const own = String(get((comma < 0 ? inner : inner.slice(0, comma)).trim()) || '').trim();
    const use = own || (comma < 0 ? '' : inner.slice(comma + 1).trim());
    if (!use) return null;
    return fillVars(value.slice(0, at) + use + value.slice(end + 1), get, depth + 1);
  }

  /**
   * Pure: the background a state rule gets on the dark page. `c`: the page's color, `mapped`: its dark
   * version, `text`: our usual light text. Colors light text reads on stay; others are mapped, a bit
   * lifted so the state shows, and dark enough for 4.5:1. `lift` false (a bar, a card): just the mapped color.
   */
  function stateBg(c, mapped, text, lift = true) {
    if (c.a < 0.5) return c;
    const o = Color.rgbToOklch(c);
    if (Color.contrast(c, text) >= (o.c > 0.1 ? 3 : 4.5)) return c;
    const m = Color.rgbToOklch(mapped);
    let l = lift ? Math.max(STATE_MIN_L, m.l) : m.l;
    let rgb = Color.oklchToRgb({ l, c: m.c, h: m.h });
    while (l > 0.1 && Color.contrast(rgb, text) < 4.5) { l -= 0.02; rgb = Color.oklchToRgb({ l, c: m.c, h: m.h }); }
    return { r: Math.round(rgb.r), g: Math.round(rgb.g), b: Math.round(rgb.b), a: c.a };
  }

  /** The CSS of our sheet. `colorOf(value, sel)`: the CSS color to use, or null to skip the rule. */
  function stateCss(rules, colorOf) {
    const out = [];
    for (const { sel, value, media } of rules) {
      const css = colorOf(value, sel);
      if (!css) continue;
      const m = PSEUDO_BOX.exec(sel);
      if (!m && sel.includes('::')) continue; // a placeholder, a scrollbar, ...
      const base = (m ? sel.slice(0, m.index) : sel).trim();
      if (!base || /[>+~]$/.test(base) || (m && /\s$/.test(sel.slice(0, m.index)))) continue;
      if (/[{}]/.test(sel) || media.some((x) => /[{}]/.test(x))) continue;
      const rule = `:is(${base}):not([${KEEP_ATTR}],[${KEEP_ATTR}] *${m ? `,${NOT_ID}` : ''})${m ? sel.slice(m.index).trim() : ''}{background-color:${css} !important}`;
      out.push(media.reduceRight((t, x) => `@media ${x}{${t}}`, rule));
    }
    return out.join('\n');
  }

  /** Pure: a state rule's selector at rest ('.bar:hover .x' -> '.bar .x'), or '' when that says nothing. */
  function restSelector(sel) {
    const s = sel.replace(/::?(before|after)\b.*$/i, '').replace(/:(hover|focus-visible|focus-within|focus|active)\b(?!-)/g, '');
    return /^[>+~]|:(is|not|where|has)\(\s*[,)]|(^|[\s>+~,(])([,)]|$)/.test(s.trim()) ? '' : s.trim();
  }

  // Once the page is settled, when the browser is idle; again only when the page's sheets changed.
  // Counting the rules of every sheet is slow too (stripe.com: ~0.5 s of a 10 s scroll at 4x throttling
  // when each pass did it), so that also waits for the idle step, at most once per STATE_RULES_MS (4.104).
  function queueStateRules(doc, win, map) {
    const st = getState(doc);
    st.stateWant = map; // a re-theme while a check is waiting: the check uses the new colors
    if (st.statesQueued || !doc.styleSheets || typeof win.setTimeout !== 'function') return;
    st.statesQueued = true;
    const run = () => {
      st.statesQueued = false;
      const html = doc.documentElement;
      if (states.get(doc) !== st || !html || !html.hasAttribute('data-dp-applied')) return;
      st.statesAt = Date.now();
      const want = st.stateWant;
      const sheets = sheetsOf(doc).filter((s) => !(s.ownerNode && s.ownerNode.getRootNode && s.ownerNode.getRootNode() !== doc));
      let sig = String(sheets.length);
      for (const s of sheets) { try { sig += ',' + s.cssRules.length; } catch (e) { sig += ',x'; } }
      if (st.stateSig === sig && st.stateMap === want) return;
      st.stateSig = sig;
      st.stateMap = want;
      try { writeStateRules(doc, win, want, sheets); } catch (e) { /* the page keeps its own states */ }
    };
    const idle = () => (win.requestIdleCallback ? win.requestIdleCallback(run, { timeout: 2000 }) : run());
    win.setTimeout(idle, Math.max(0, STATE_RULES_MS - (Date.now() - (st.statesAt || 0))));
  }

  function writeStateRules(doc, win, map, sheets) {
    const rules = [];
    for (const s of sheets) {
      let n = -1;
      try { n = s.cssRules.length; } catch (e) { continue; }
      let c = STATE_PARTS.get(s);
      if (!c || c.n !== n) STATE_PARTS.set(s, (c = { n, part: stateBgRules([s]) }));
      rules.push(...c.part);
    }
    const root = win.getComputedStyle(doc.documentElement);
    const get = (name) => root.getPropertyValue(name);
    const text = map('text', { r: 0, g: 0, b: 0, a: 1 }, { bg: map('bg', { r: 255, g: 255, b: 255, a: 1 }, {}) });
    const st = getState(doc);
    const vw = win.innerWidth || 0, vh = win.innerHeight || 0;
    let checks = 0;
    // A whole bar or card that gets the page's white on hover (mailchimp.com's top bar, 4.118) must
    // not stand out as a gray block: only button-sized things are lifted. Unknown size: a button.
    const isBig = (sel) => {
      if (st.stateBig.has(sel)) return st.stateBig.get(sel);
      const rest = restSelector(sel);
      if (!rest || checks >= STATE_SIZE_CHECKS) return false;
      checks++;
      let r = null;
      try { const el = doc.querySelector(rest); r = el && el.getBoundingClientRect(); } catch (e) { /* not a selector */ }
      if (!r || !r.width || !r.height) return false; // not there yet: asked again next time
      const big = r.width * r.height > BTN_MAX_AREA * vw * vh;
      st.stateBig.set(sel, big);
      return big;
    };
    const seen = new Map();
    st.stateColors = new Set(); // colors only our rules paint, see the read in applyToElements
    const colorOf = (value, sel) => {
      const c0 = seen.get(value);
      if (c0 && c0.big && isBig(sel)) return c0.big;
      if (c0) return c0.css;
      let css = null;
      const full = fillVars(value, get);
      const c = full === null ? null : Color.parse(full);
      let big = null;
      if (c) {
        const m = map('bg', c, {});
        css = Color.toCss(stateBg(c, m, text));
        const flat = Color.toCss(stateBg(c, m, text, false));
        if (flat !== css) big = flat;
        for (const x of [css, flat]) if (x !== Color.toCss(c)) st.stateColors.add(x);
      }
      // Set on the button itself (Bootstrap's --bs-btn-hover-bg): darkened by the browser.
      else if (full === null && /^var\(--[\w-]+\)$/.test(value)) css = `oklch(from ${value} min(l, ${STATE_VAR_MAX_L}) min(c, 0.13) h / alpha)`;
      seen.set(value, { css, big });
      return big && isBig(sel) ? big : css;
    };
    const textCss = stateCss(rules, colorOf);
    let el = doc.getElementById(STATE_STYLE_ID);
    if (!textCss) { if (el) el.remove(); return; }
    if (!el) {
      el = doc.createElement('style');
      el.id = STATE_STYLE_ID;
      el.textContent = textCss;
      withPaused(() => doc.documentElement.appendChild(el));
    } else if (el.textContent !== textCss) withPaused(() => { el.textContent = textCss; });
  }

  // ---- embedded maps (4.81, airbnb.com) ----
  // Google Maps, Leaflet, Mapbox and MapLibre paint the map on a canvas or as tiles we can't recolor
  // one by one, and only the page itself could ask them for their own dark style. Their surface gets
  // the usual filter for dark maps: lightness turned over, hues kept. Markers and buttons are normal
  // elements and stay out of it. Satellite views and maps that are already dark are left alone.
  const MAP_STYLE_ID = 'dark-passenger-maps';
  const MAP_CLASSES = ['gm-style', 'leaflet-container', 'mapboxgl-map', 'maplibregl-map'];
  const MAP_KEEP = 'data-dp-map-keep';
  const MAP_CSS = [
    '.gm-style canvas', '.gm-style img[src*="/maps/vt"]', '.leaflet-container .leaflet-tile-pane',
    '.mapboxgl-map .mapboxgl-canvas', '.maplibregl-map .maplibregl-canvas',
  ].map((s) => 'html[data-dp-applied] ' + s.replace(' ', ':not([' + MAP_KEEP + ']) ')).join(',') +
    '{filter:invert(1) hue-rotate(180deg) brightness(0.95) contrast(0.9) !important}';

  /** Pure: satellite or already dark map, by its credits line and the addresses of its tiles. */
  function keepsMapLook(credits, tileUrls) {
    if (/\b(imagery|maxar|airbus|landsat|copernicus|earthstar|satellite|aerial)\b/i.test(credits || '')) return true;
    return (tileUrls || []).some((u) => /satellite|imagery|aerial|\/kh\?|[/_-]dark|dark[/_-]|night/i.test(u));
  }
  function applyMaps(doc) {
    // Runs after every batch (maps load late): class lookups are kept up to date by the browser.
    if (!doc.getElementsByClassName || !MAP_CLASSES.some((c) => doc.getElementsByClassName(c).length)) return;
    const maps = doc.querySelectorAll(MAP_CLASSES.map((c) => '.' + c).join(','));
    for (const m of maps) {
      const credits = Array.from(m.querySelectorAll('.gm-style-cc, .leaflet-control-attribution, .mapboxgl-ctrl-attrib, .maplibregl-ctrl-attrib'), (e) => e.textContent).join(' ');
      const tiles = Array.from(m.querySelectorAll('.leaflet-tile, img[src*="/kh?"]')).slice(0, 4).map((i) => i.src || '');
      const keep = keepsMapLook(credits, tiles);
      if (keep !== m.hasAttribute(MAP_KEEP)) m.toggleAttribute(MAP_KEEP, keep);
    }
    if (doc.getElementById(MAP_STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = MAP_STYLE_ID;
    el.textContent = MAP_CSS;
    doc.documentElement.appendChild(el);
  }

  // 4.87 (cam.ac.uk): toolbar icons drawn as a background of an icon element (a span.icon in the
  // search link and the menu button) stayed black on the dark header. Icon-named elements are
  // scanned too, with their own cap so they never push logos out; sprite sheets (moved by a
  // negative background-position) are left alone, since the recolored copy would be resized.
  const BG_ICON_SCAN_MAX = 200;
  /** Pure: a background position that shifts a sprite sheet (any negative offset). Unit-tested. */
  function isSpritePosition(pos) {
    return /(^|[\s,(])-\d*\.?\d/.test(String(pos || ''));
  }
  /**
   * Pure: the part of a sprite sheet a box shows, in sheet px ({x, y, w, h}), when the sheet is drawn at
   * its own size (background-size auto) at a plain px offset; else null. List values: the last layer.
   * Unit-tested (4.96, wikipedia.org's wordmark and Wikimedia logo).
   */
  function spriteCrop(position, size, boxW, boxH) {
    const last = (v) => String(v || '').split(',').pop().trim();
    if (!/^auto( auto)?$/.test(last(size))) return null;
    const m = last(position).match(/^(-?[\d.]+)px (-?[\d.]+)px$/);
    if (!m || !(boxW > 0) || !(boxH > 0)) return null;
    const x = -parseFloat(m[1]) || 0;
    const y = -parseFloat(m[2]) || 0;
    if (x < 0 || y < 0) return null;
    return { x, y, w: boxW, h: boxH };
  }
  /**
   * Pure: the same for a small ::before/::after icon, whose sheet may be drawn at a px size: { x, y, w, h, sheetW } in
   * drawn px (sheetW null = the sheet's own size), or null. Unit-tested (4.168, lmu.de's magnifier).
   */
  function pseudoCrop(ps, maxW = PSEUDO_PIC_MAX_W) {
    if (!isSpritePosition(ps.backgroundPosition)) return null;
    for (const p of ['paddingLeft', 'paddingTop', 'borderLeftWidth', 'borderTopWidth']) if (parseFloat(ps[p]) > 0) return null;
    const w = parseFloat(ps.width);
    const h = parseFloat(ps.height);
    if (!(w >= 6 && h >= 6 && w <= maxW && h <= maxW)) return null;
    const m = /^([\d.]+)px( auto| [\d.]+px)?$/.exec(String(ps.backgroundSize).trim());
    const crop = spriteCrop(ps.backgroundPosition, m ? 'auto' : ps.backgroundSize, w, h);
    return crop && { ...crop, sheetW: m ? parseFloat(m[1]) : null };
  }
  /**
   * Pure: the part of a sheet a small ::before/::after shows when the sheet is placed in percent, as the svg-sprite tool
   * writes it (brabantia.com's menu arrows and cart): 0% is the sheet's start, 100% its end. Needs the sheet's own size;
   * null for a picture that is no sheet. Unit-tested.
   */
  function percentCrop(position, boxW, boxH, natW, natH) {
    const m = /^([\d.]+)% ([\d.]+)%$/.exec(String(position).trim());
    if (!m || !(boxW >= 6 && boxH >= 6) || !(natW >= boxW && natH >= boxH) || natW * natH < 3 * boxW * boxH) return null;
    const x = parseFloat(m[1]) / 100, y = parseFloat(m[2]) / 100;
    return x > 1 || y > 1 ? null : { x: x * (natW - boxW), y: y * (natH - boxH), w: boxW, h: boxH };
  }
  /** Pure: the width a `contain` picture is drawn at in a box (one value for one layer), else the box's. Unit-tested (4.131). */
  function drawnWidth(size, boxW, boxH, natW, natH) {
    if (!(natW > 0 && natH > 0)) return boxW;
    const fit = Math.min(boxW, boxH * natW / natH);
    if (String(size).trim() === 'contain') return fit;
    // Its own size; an SVG without one fills the box (embl.org's logo in a row as wide as the page).
    return /^auto( auto)?$/.test(String(size).trim()) ? Math.min(natW, fit) : boxW;
  }
  const BG_LOGO_SEL = 'a, [class*="logo" i], [id*="logo" i]';
  const BG_ICON_SEL = '[class*="icon" i]:not(a):not(svg):not(img)';
  /** Look at the elements a theme pass has just found a background picture on, without waiting for the next scan. */
  function queueBgLogos(doc, win) {
    const st = getState(doc);
    if (!st.bgQueue.length || st.bgTimer || !win || typeof win.setTimeout !== 'function') return;
    st.bgTimer = win.setTimeout(() => {
      st.bgTimer = 0;
      const list = st.bgQueue.splice(0).filter((el) => el.isConnected);
      try { if (doc.documentElement.hasAttribute('data-dp-applied')) applyBgLogos(doc, win, list); } catch (e) { /* ignore */ }
    }, 50);
  }
  // ---- icons drawn with <use> from another file, with their own dark paint (savethechildren.org.uk's search icon) ----
  // Colors set inside the file can't be reached by our styles: a flat dark drawing gets a filter that makes it light.
  const SPRITE_LIGHT = 'brightness(0) invert(0.88)';
  const SPRITES_MAX = 40; // different pictures per page
  const SPRITE_FILE_MAX_BYTES = 300 * 1024;
  const spriteFiles = new Map(); // address -> Promise of the text or null
  /** Pure: whether the drawing `id` of this SVG file sets paint of its own and all of it is dark and gray-ish. Unit-tested. */
  function isDarkSymbol(text, id) {
    const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp('<(symbol|g|svg|path)\\b[^>]*\\sid=["\']' + esc + '["\'][^>]*>').exec(text);
    if (!m) return false;
    const end = m[1] === 'path' || m[0].endsWith('/>') ? m.index + m[0].length : text.indexOf('</' + m[1] + '>', m.index);
    if (end < 0) return false;
    const part = text.slice(m.index, end);
    if (/<(style|image|linearGradient|radialGradient|pattern|mask|filter)\b|url\(/i.test(part)) return false;
    let own = 0;
    for (const p of part.matchAll(/[\s;"'](?:fill|stroke)\s*[=:]\s*["']?\s*([^"';>]+)/g)) {
      const v = p[1].trim();
      if (/^(none|transparent|inherit|currentcolor)$/i.test(v)) continue;
      const c = Color.parse(/^black$/i.test(v) ? '#000' : v);
      if (!c) return false;
      const o = Color.rgbToOklch(c);
      if (o.l > 0.45 || o.c > 0.1) return false;
      own++;
    }
    return own > 0;
  }
  /** Whether this <use> shows a dark drawing of another file. Asked for once; the element is read again when it is. */
  function darkSpriteUse(doc, st, el) {
    const href = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
    const at = href.indexOf('#');
    if (at < 1 || at === href.length - 1) return false; // drawn from this page, or a whole file
    const known = st.sprites.get(href);
    if (known) {
      if (known.els) known.els.add(el);
      return known.dark;
    }
    if (st.sprites.size >= SPRITES_MAX || typeof fetch !== 'function') return false;
    let file;
    try {
      file = new URL(href.slice(0, at), doc.baseURI);
      if (!/^https?:$/.test(file.protocol) || file.origin !== new URL(doc.baseURI).origin) return false;
    } catch (e) { return false; }
    const entry = { els: new Set([el]), dark: false };
    st.sprites.set(href, entry);
    if (!spriteFiles.has(file.href)) {
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      spriteFiles.set(file.href, fetch(file.href, { cache: 'force-cache', signal: ctl ? ctl.signal : undefined })
        .then((res) => readLimited(res, ctl, SPRITE_FILE_MAX_BYTES, /svg/)).then((b) => b && b.text()).catch(() => null));
    }
    spriteFiles.get(file.href).then((text) => {
      entry.dark = !!text && isDarkSymbol(text, href.slice(at + 1));
      const els = Array.from(entry.els).filter((e) => e.isConnected);
      entry.els = null;
      if (entry.dark) readAgain(doc, els);
    });
    return false;
  }
  /** Read the whole page again (the site removed our marks from its root). */
  function rereadPage(doc) {
    if (!active || active.doc !== doc) return;
    active.roots.add(doc.documentElement);
    if (doc.body) active.roots.add(doc.body);
    scheduleFlush();
  }
  /**
   * Text over a picture that is not there yet: whether it keeps its color is only known once the picture has
   * loaded (netlify.com's dark headline turned light on its light sky).
   */
  function readWhenLoaded(doc, st, img, el) {
    const waiting = st.lateMedia.get(img);
    if (waiting) {
      waiting.add(el);
      return;
    }
    const els = new Set([el]);
    st.lateMedia.set(img, els);
    img.addEventListener('load', () => {
      st.lateMedia.delete(img);
      readAgain(doc, Array.from(els).filter((e) => e.isConnected));
    }, { once: true });
  }
  /** Theme these elements again with the next batch. */
  function readAgain(doc, els) {
    const a = active;
    if (!a || a.doc !== doc || !els.length) return;
    a.carry.push(...els);
    scheduleFlush();
  }
  function isLogoNamed(el) {
    return /logo/i.test(`${el.id} ${el.getAttribute('class') || ''}`);
  }
  const TICK_GROUP_MAX = 40;
  /** What may look different after this checkbox or radio button was used: its surroundings, for a radio those of its whole group. */
  function tickedParts(input) {
    const isBox = (e) => !!e && e.localName === 'input' && /^(checkbox|radio)$/i.test(e.type);
    if (!isBox(input)) return [];
    const root = input.getRootNode();
    const group = /radio/i.test(input.type) && input.name && root.querySelectorAll
      ? Array.from(root.querySelectorAll('input[type="radio" i]')).filter((e) => e.name === input.name && e.form === input.form).slice(0, TICK_GROUP_MAX) : [];
    const small = (e) => e.getElementsByTagName('*').length <= TICK_PART_MAX;
    const out = new Set();
    for (const box of new Set([input, ...group])) {
      const up = box.parentElement;
      if (up && up.localName !== 'body' && small(up)) out.add(up);
      else {
        out.add(box);
        for (let s = box.nextElementSibling, n = 0; s && n < 4; s = s.nextElementSibling, n++) if (small(s)) out.add(s);
      }
      for (const l of Array.from(box.labels || [])) if (small(l)) out.add(l);
    }
    return Array.from(out);
  }
  /** A box whose picture may follow a checkbox, which changes without a sign: a picture written here would stay. */
  function followsCheckbox(el) {
    const box = (e) => !!e && e.localName === 'input' && /^(checkbox|radio)$/i.test(e.type);
    if (box(el)) return el.getAttribute('role') !== 'switch' && !(el.offsetWidth >= 1.4 * el.offsetHeight); // a switch shows its knob always (Bootstrap)
    return box(el.previousElementSibling);
  }
  const INLINE_SVG_MAX = 20000; // characters
  const INLINE_ICON_MAX = 64; // px drawn, each side
  const INLINE_LOGO_MAX_W = 400;
  const INLINE_LOGO_MAX_H = 96;
  const INLINE_MIN_CONTRAST = 3;
  const PAINT_NAMES = { black: '#000000', white: '#ffffff', currentcolor: '#000000' };
  const PAINT_RE = /((?:\b(?:fill|stroke|stop-color)\s*=\s*["']\s*)|(?:(?:^|[\s;"'{])(?:fill|stroke|stop-color)\s*:\s*))(#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|[a-z]+\b(?!\())/gi;
  /** Pure: the source of an SVG picture written as a data: URL, or null. */
  function inlineSvgText(url) {
    const m = /^data:image\/svg\+xml([^,]*),([\s\S]*)$/i.exec(url);
    if (!m || m[2].length > INLINE_SVG_MAX) return null;
    try {
      if (!/;\s*base64/i.test(m[1])) return decodeURIComponent(m[2].replace(/%(?![0-9a-f]{2})/gi, '%25'));
      return new TextDecoder().decode(Uint8Array.from(atob(decodeURIComponent(m[2]).replace(/\s/g, '')), (ch) => ch.charCodeAt(0)));
    } catch (e) { return null; }
  }
  /** Pure: { w, h } an SVG says it has; without a size of its own, w and h are only a ratio (`ratio`). */
  function inlineSvgSize(text) {
    const root = (/<svg\b[^>]*>/i.exec(text) || [''])[0];
    const num = (name) => parseFloat((new RegExp('\\s' + name + '\\s*=\\s*["\']\\s*([\\d.]+)(?:px)?\\s*["\']', 'i').exec(root) || [])[1]);
    const w = num('width'), h = num('height');
    if (w > 0 && h > 0) return { w, h, ratio: false };
    const v = ((/\sviewBox\s*=\s*["']([^"']+)["']/i.exec(root) || [])[1] || '').trim().split(/[\s,]+/).map(Number);
    return v.length === 4 && v[2] > 0 && v[3] > 0 ? { w: v[2], h: v[3], ratio: true } : null;
  }
  /** Pure: the px size { w, h } one background layer draws a picture of this natural size at in a box, or null. */
  function layerDrawnSize(size, box, nat) {
    const s = String(size).trim();
    const fit = (k) => ({ w: nat.w * k, h: nat.h * k });
    if (s === 'cover') return fit(Math.max(box.w / nat.w, box.h / nat.h));
    if (s === 'contain' || (/^auto( auto)?$/.test(s) && nat.ratio)) return fit(Math.min(box.w / nat.w, box.h / nat.h));
    if (/^auto( auto)?$/.test(s)) return fit(1);
    const [a, b = 'auto'] = s.split(/\s+/);
    const len = (v, whole) => (/^[\d.]+px$/.test(v) ? parseFloat(v) : /^[\d.]+%$/.test(v) ? parseFloat(v) / 100 * whole : null);
    const w = len(a, box.w), h = len(b, box.h);
    if (w === null && h === null) return null;
    return { w: w === null ? h * nat.w / nat.h : w, h: h === null ? w * nat.h / nat.w : h };
  }
  /**
   * Pure: SVG source of a one-tone dark icon with its dark paints replaced by `mapInk(css, color)`, or null when
   * there is nothing to change: it shows on `ground` already, has light parts of its own (made to be seen on
   * itself), several vivid colors (a flag) or a photo inside. What a mask or clip draws is not paint.
   */
  function lightenInlineSvg(text, ground, mapInk) {
    if (!/<svg\b/i.test(text) || /<(image|foreignObject|script)\b/i.test(text)) return null;
    const parts = text.split(/(<(?:mask|clipPath)\b[\s\S]*?<\/(?:mask|clipPath)\s*>)/i);
    const colorOf = (css) => Color.parse(PAINT_NAMES[css.toLowerCase()] || css);
    const isDark = (c) => c.a > 0 && Color.contrast({ r: c.r, g: c.g, b: c.b, a: 1 }, ground) < INLINE_MIN_CONTRAST;
    const vivid = new Set();
    let light = false;
    let changed = false;
    const out = parts.map((part, i) => (i % 2 ? part : part.replace(PAINT_RE, (all, head, css) => {
      const c = colorOf(css);
      if (!c || c.a === 0) return all;
      const o = Color.rgbToOklch(c);
      if (o.l >= 0.85 && c.a > 0.5) light = true;
      if (o.c >= 0.1 && !isDark(c)) vivid.add(css.toLowerCase());
      if (!isDark(c)) return all;
      changed = true;
      return head + mapInk(Color.toCss(c), c);
    }))).join('');
    if (light || vivid.size > 1) return null;
    // Shapes without a paint of their own are black.
    const root = /<svg\b[^>]*>/i.exec(out);
    const black = { r: 0, g: 0, b: 0, a: 1 };
    if (root && !/\sfill\s*=|[\s;"']fill\s*:/i.test(root[0]) && isDark(black) &&
      /<(?:path|circle|rect|polygon|ellipse|text|use)\b(?![^>]*(?:\sfill\s*=|[\s;"']fill\s*:))/i.test(out)) {
      return out.replace(/<svg\b/i, () => `<svg fill="${mapInk('rgb(0, 0, 0)', black)}"`);
    }
    return changed ? out : null;
  }
  /**
   * The background-image value with the small dark icons written in it as data: URLs made light (Bootstrap's select
   * arrow and close button, bayer.com's cookie box), or null. No loading: the picture's source is in the value.
   * cs: its other background values; box: { w, h, logo }. Without `mapInk`: the value itself when all of its
   * pictures are such small ones, light or dark.
   */
  function inlineIcons(value, cs, box, ground, mapInk) {
    const sizes = String(cs.backgroundSize).split(',');
    const repeats = String(cs.backgroundRepeat).split(',');
    let at = -1;
    let changed = false;
    let found = 0;
    const out = String(value).replace(/url\((?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\)/g, (all, a, b) => {
      at++;
      const text = inlineSvgText(String(a === undefined ? b : a).replace(/\\(.)/g, '$1'));
      const nat = text && inlineSvgSize(text);
      const d = nat && layerDrawnSize(sizes[at % sizes.length], box, nat);
      if (!d) return all;
      const small = (w, h) => (w <= INLINE_ICON_MAX && h <= INLINE_ICON_MAX) || (box.logo && w <= INLINE_LOGO_MAX_W && h <= INLINE_LOGO_MAX_H);
      if (!small(d.w, d.h) || (!/no-repeat/.test(repeats[at % repeats.length]) && !small(box.w, box.h))) return all;
      found++;
      const made = mapInk && lightenInlineSvg(text, ground, mapInk);
      if (!made) return all;
      changed = true;
      return Color.cssUrl('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(made));
    });
    if (!mapInk) return found > 0 && found === (String(value).match(/url\(/g) || []).length ? value : null;
    return changed ? out : null;
  }
  const PSEUDO_PICS_MAX = 60; // different pictures per page
  const PSEUDO_PIC_MAX_W = 48;
  const PSEUDO_LOGO_MAX_W = 640; // of an element named logo (zf.ro's wordmark, 4.155)
  const FILLED_MAX = 48;
  /** Pure: the px width a small picture is drawn at by this background-size (auto: its own), or null. Unit-tested. */
  function smallDrawnWidth(size, natW, maxW = PSEUDO_PIC_MAX_W) {
    const m = /^(auto|[\d.]+px)( auto| [\d.]+px)?$/.exec(String(size).trim());
    if (!m) return null;
    const w = m[1] === 'auto' ? (m[2] && m[2] !== ' auto' ? parseFloat(m[2]) : natW) : parseFloat(m[1]);
    return w > 0 && w <= maxW ? w : null;
  }
  /**
   * The light copy ({ url, nw, nh }) of a small dark picture drawn by a ::before/::after (nature.org's black menu
   * arrows), or null. The first time it is only asked for: the element is read again when a copy is ready.
   */
  function pseudoPicture(doc, st, el, ps) {
    const maxW = isLogoNamed(el) ? PSEUDO_LOGO_MAX_W : PSEUDO_PIC_MAX_W;
    const part = pseudoCrop(ps, maxW);
    // A part cut from inside a sheet looks the same with and without `repeat`.
    // So does a picture that fills its small box (valtioneuvosto.fi's 24 px arrow in 21 px, 4.174): known once it is loaded.
    const boxW = parseFloat(ps.width), boxH = parseFloat(ps.height);
    const filled = !part && !/no-repeat/.test(ps.backgroundRepeat) && boxW >= 6 && boxH >= 6 && boxW <= FILLED_MAX && boxH <= FILLED_MAX;
    const url = bgLogoUrl(part || filled ? { backgroundImage: ps.backgroundImage, backgroundRepeat: 'no-repeat' } : ps);
    if (!url) return null;
    if (!part && (isSpritePosition(ps.backgroundPosition) || !smallDrawnWidth(ps.backgroundSize, 1, maxW))) return null;
    let abs;
    try { abs = new URL(url, doc.baseURI).href; } catch (e) { return null; }
    if (!/^https?:/i.test(abs)) return null;
    const size = ps.backgroundSize;
    const position = ps.backgroundPosition; // the style is live: read before the wait
    const percent = !part && boxW <= maxW && boxH <= maxW && /^auto( auto)?$/.test(String(size).trim()) && /%/.test(ps.backgroundPosition) &&
      ['paddingLeft', 'paddingTop', 'borderLeftWidth', 'borderTopWidth'].every((p) => !(parseFloat(ps[p]) > 0));
    const key = (part ? [part.x, part.y, part.w, part.h].join() : maxW) + (percent ? ' at ' + ps.backgroundPosition + ' of ' + boxW + 'x' + boxH : '') + (filled ? ' in ' + boxW + 'x' + boxH : '') + ' ' + size + ' ' + abs;
    const known = st.pseudoPics.get(key);
    if (known) {
      if (known.els) known.els.add(el);
      return known.copy || null;
    }
    if (st.pseudoPics.size >= PSEUDO_PICS_MAX) return null;
    const entry = { els: new Set([el]), copy: null };
    st.pseudoPics.set(key, entry);
    loadReadable(doc, abs).then((src) => {
      if (part && src) {
        const k = part.sheetW ? (src.naturalWidth || src.width) / part.sheetW : 1; // sheet px for one drawn px
        const made = recoloredBg(doc, src, { x: part.x * k, y: part.y * k, w: part.w * k, h: part.h * k }, part.w, maxW);
        entry.copy = made && { url: made.url, crop: part.w + 'px ' + part.h + 'px' };
        return;
      }
      const natW = src && (src.naturalWidth || src.width);
      const cut = src && percent ? percentCrop(position, boxW, boxH, natW, src.naturalHeight || src.height) : null;
      if (cut) {
        const made = recoloredBg(doc, src, cut, boxW, maxW);
        entry.copy = made && { url: made.url, crop: boxW + 'px ' + boxH + 'px' };
        return;
      }
      const w = src && smallDrawnWidth(size, natW, maxW);
      if (filled && !(w && w >= boxW - 0.5 && w * (src.naturalHeight || src.height) / natW >= boxH - 0.5)) return;
      entry.copy = w ? recoloredBg(doc, src, null, w, maxW) : null;
    }).catch(() => {}).then(() => {
      const els = Array.from(entry.els).filter((e) => e.isConnected);
      entry.els = null;
      if (entry.copy) readAgain(doc, els);
    });
    return null;
  }
  /**
   * The url() value of a ::before/::after whose content is one SVG picture, with the picture's source written in it,
   * or null. A file of the same site is only asked for the first time: the element is read again when it is there.
   */
  function contentPicture(doc, st, el, value) {
    if (/^url\("data:/i.test(value)) return value;
    let abs;
    try { abs = new URL(value.slice(5, -2), doc.baseURI); } catch (e) { return null; }
    if (!/^https?:$/.test(abs.protocol) || !/\.svg$/i.test(abs.pathname) || abs.origin !== new URL(doc.baseURI).origin) return null;
    const key = 'content ' + abs.href;
    const known = st.pseudoPics.get(key);
    if (known) {
      if (known.els) known.els.add(el);
      return known.copy;
    }
    if (st.pseudoPics.size >= PSEUDO_PICS_MAX) return null;
    const entry = { els: new Set([el]), copy: null };
    st.pseudoPics.set(key, entry);
    svgSource(abs.href).then((text) => {
      if (text && text.length <= INLINE_SVG_MAX) entry.copy = Color.cssUrl('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text));
      const els = Array.from(entry.els).filter((e) => e.isConnected);
      entry.els = null;
      if (entry.copy) readAgain(doc, els);
    });
    return null;
  }
  function isIconBox(el) {
    if ((el.textContent || '').trim() && !el.querySelector('*')) return false; // text of its own; hidden labels sit in a child
    const r = el.getBoundingClientRect();
    return r.width >= 12 && r.height >= 12 && r.width <= 48 && r.height <= 48;
  }
  function applyBgLogos(doc, win, only) {
    const logos = only ? only.filter((el) => el.matches(BG_LOGO_SEL)) : doc.querySelectorAll(BG_LOGO_SEL);
    // Found by the pass: any small box without text is an icon too, whatever its name (oebb.at's menu arrows).
    const icons = only ? only.filter((el) => el.matches(BG_ICON_SEL) || (!el.matches(BG_LOGO_SEL) && !/^(img|svg)$/i.test(el.localName) && isIconBox(el))) : doc.querySelectorAll(BG_ICON_SEL);
    const st = getState(doc);
    let left = 0; // style reads left for this list
    for (let i = 0; i < logos.length + icons.length; i++) {
      const isIcon = i >= logos.length;
      if (i === 0) left = BG_LOGO_SCAN_MAX;
      if (i === logos.length) left = BG_ICON_SCAN_MAX;
      const el = isIcon ? icons[i - logos.length] : logos[i];
      // The theme pass read it and saw no picture: not counted (kingarthurbaking.com's account and cart
      // links come after 363 menu links).
      if (st.origBg.has(el) && !st.bgPics.has(el)) continue;
      const done = bgLogoDone.get(el);
      if (done !== undefined) {
        // A re-theme that restored the element's own style also dropped our copy: put it back.
        if (done && done !== 'pending' && !el.style.getPropertyValue('background-image').includes('data:')) writeBgLogo(el, done);
        continue;
      }
      if (left-- <= 0) continue;
      const cs = win.getComputedStyle(el);
      const url = bgLogoUrl(cs);
      if (!url) {
        const layers = bgLayerUrls(cs);
        if (layers) queueBgLayers(doc, el, layers);
        continue;
      }
      const r = el.getBoundingClientRect();
      // Sprite sheets: only the part the box shows is checked and recolored (a box-sized copy at 0 0).
      let crop = null;
      if (isSpritePosition(cs.backgroundPosition)) {
        crop = parseFloat(cs.borderLeftWidth) || parseFloat(cs.borderTopWidth) || parseFloat(cs.paddingLeft) || parseFloat(cs.paddingTop)
          ? null : spriteCrop(cs.backgroundPosition, cs.backgroundSize, el.clientWidth, el.clientHeight);
        if (!crop && isIcon) continue;
      }
      // A link can be a small icon as well (thonet.de's 20 px search link).
      if (!(r.width >= (only && (isIcon || isIconBox(el)) ? 12 : 24) && r.height >= 12) || !(isLogoSized(r.width, r.height, 0, 0) || (r.width <= 400 && r.height <= 96 && r.width >= 2 * r.height) ||
        // A logo centered in a wide row (dictionary.cambridge.org's privacy dialog, 650x45): its drawn size counts, below.
        (!isIcon && r.height <= 96 && /\bno-repeat\b/.test(cs.backgroundRepeat) && /^(contain|auto( auto)?)$/.test(String(cs.backgroundSize).trim())))) continue;
      bgLogoDone.set(el, 'pending');
      let abs;
      try { abs = new URL(url, doc.baseURI).href; } catch (e) { continue; }
      if (!/^https?:/i.test(abs)) continue;
      loadReadable(doc, abs).then((src) => {
        bgLogoDone.set(el, null);
        if (!src || !el.isConnected) return;
        const made = recoloredBg(doc, src, crop, (nw, nh) => drawnWidth(cs.backgroundSize, r.width, r.height, nw, nh));
        if (!made) return;
        const { url: url2, nw, nh } = made;
        const size = String(cs.backgroundSize).trim();
        // An auto size took the file's own size: keep it, since the copy has other pixel dimensions.
        // An SVG's reported size can exceed what the box showed (un.org: 300x92 in a 275x78 link):
        // then it is fitted to the box.
        let bgSize = null;
        if (size === 'auto' || size === 'auto auto') bgSize = nw <= r.width + 1 && nh <= r.height + 1 ? nw + 'px ' + nh + 'px' : 'contain';
        const res = crop ? { url: url2, size: nw + 'px ' + nh + 'px', pos: '0px 0px' } : { url: url2, size: bgSize };
        bgLogoDone.set(el, res);
        writeBgLogo(el, res);
      });
    }
  }

  async function applyIconRules(doc, win) {
    const res = { checked: 0, inverted: 0, dimmed: 0, tainted: 0 };
    // Background images come with the stylesheets, which may still be loading (and this may run
    // before <body> exists): look again a little later and once everything has loaded. Each scan is
    // cheap (at most BG_LOGO_SCAN_MAX elements, each element once).
    const view = win || doc.defaultView;
    if (view && typeof view.setTimeout === 'function') {
      const again = () => { try { if (doc.body && doc.documentElement.hasAttribute('data-dp-applied')) applyBgLogos(doc, view); } catch (e) { /* ignore */ } };
      for (const ms of BG_LOGO_RESCAN_MS) view.setTimeout(again, ms);
      if (doc.readyState !== 'complete') view.addEventListener('load', again, { once: true });
    }
    if (!doc.body) return res;
    const st = getState(doc);
    withPaused(() => {
      const ready = [];
      for (const img of Array.from(doc.querySelectorAll('img'))) {
        st.iconSeen.add(img);
        // Not loaded yet: check it once it is (it is marked seen, so the observer won't).
        if (!(img.complete && img.naturalWidth > 0)) queueImage(doc, img);
        else ready.push(img);
      }
      for (const out of applyIconBatch(doc, ready)) {
        if (out === 'skipped') continue;
        res.checked++;
        if (out === 'inverted') res.inverted++;
        else if (out === 'dimmed') res.dimmed++;
        else if (out === 'tainted') res.tainted++;
      }
    });
    try { applyBgLogos(doc, win || doc.defaultView); } catch (e) { /* ignore */ }
    return res;
  }

  const api = {
    addedStyles, isSwitchKnob, isCssCorner, tickedParts, switchTrack, isHomeAddress, isCopiedColor, percentCrop, isUnderPanel, lightKnob, iconOnOwnDisc, isCssStroke, pillUnder, sheerControlLine, freezeColors, unfreezeColors, filterPaint, paintsDark, inlineSvgText, inlineSvgSize, layerDrawnSize, lightenInlineSvg, inlineIcons, sheetColorRules, rootRuleMatters, varPart, rootKind, keepsTextOverMedia, isPaleOn, lightGroundColor, opaqueShare, textOnOwnBoxes, isLightTexturePixels, mayBeStrip, darkenStripPixels, isLightGroundPixels, isFlagField, isFullInvert, dropBlend, darkenSvgGround, isCssTriangle, textureCrop, isSpritePosition, spriteCrop, outlineRole, coversViewBox, isIconBar, liftDarkInkPixels, isNamedLogo, isFlatWhiteLogo, logoFetchAllowed, isBlendOverlay, readLimitedImage, bgLogoUrl, bgLayerUrls, pseudoPaintsButton,
    glyphOnSvgShape, isLightTextGradient, isPaleBar, leaveBlanket, copyAllowed, fetchSheetText, sheetsOf, templatePaint, usePaintVars, smallDrawnWidth, pseudoCrop, onDarkGround, isBoxShape, isLetterPlate, textShowsOn, isFadePixels, isIconRing, fieldMask, holdForLabel, plateBefore, isToneOnTone, isDarkSymbol, rereadPage, lightOrder, expandRoots, isJpegUrl, isMaskIcon, parseWait, sizelessAt, widthOnlyAt, varUseIndex, subtreesReach, sampleScale, lateShadowHosts, drawnWidth, classIndexFor, motionOnly, setMapFn, getMapFn, sheetColorSelectors, colorRuleIndex, withoutHas, colorOnlyInherited, insideBigArtwork, customPropMayColor, sameSheetLoaded, sheetApplies, perSheetIndex, plainRule, plainStyle, mergeClassIndex, mergePseudoIndex, isStylesheetLink, rootClassTargets, colorClassIndex, classAttrTest, classAttrFlips, pseudoBoxIndex, subjectKey, mayHavePseudoBox, changedClasses, classChangeInert, originalTextColor, isBodyText, isInlineBodyLink, isPrintOnly, withoutLooseNot, applyBaseline, applyToElements, originalLook, revertBaseline, cleanLeftovers, warmSheets, readUncovered, withOriginalLook, applyIconRules, classifyIconPixels, recolorIconPixels, keepsSiteFilter, graysOut, isDarkWhenGray, grayCss, sameColor, calmTint, glyphOnShapes, isMulticolorArtwork, isWhiteBoxPixels, isBannerShaped, evenGradientAnchor, shiftLike, shouldDropBgImage, lightTextIn, isLogoSized, withoutTransitions, isTextHighlight, subtleHighlight, liftAccentButton, liftPlainButton, stateBgRules, fillVars, stateBg, stateCss, restSelector, hiderOf, shownBox, cutOffFrom, gradientAt, weakestStop, shadowHost, ancestorsOf, forcesSlotted, fieldSurface, keepsBrightCta, visibleOutline, blendStack, twoToneInk, mapShadowColors, shadowLayerRole, isLineSize, isTextClip, lineGray,
    startObserver, stopObserver, watchBlended, recolor, recolorTest, flushObserver, isObserving, pendingWork, keepCanvasClear, clearCanvasScheme, splitBatch, parkHidden, parkBoxes, runSlice, prioritize, collectFromRecords, isMotionOnly, samePageStyle, kindsOf, samplePage, isRootStyleInert, isSizeVarUpdate, firstSizeVars, varUse, varUseSelectors, isInertSheet, isShowHide, colorMarkMask, defaultSizeRect, isBlackAndWhite, keepsMapLook, isScrimIcon, restoreOwn, sameInk, cutOutWhite, isUnreadable, churnDelay, needsHalo, withShadows, docOrder, MAX_BATCH,
  };

  if (inNode) {
    module.exports = api;
  } else {
    root.DPApply = api;
  }
})(typeof self !== 'undefined' ? self : this);
