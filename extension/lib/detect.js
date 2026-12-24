/* Native dark theme detection. Browser: global DPDetect. Node: module.exports. */
(function (root) {
  'use strict';

  const CSS = typeof module !== 'undefined' && module.exports ? require('./csscolor.js') : root.DPCssColor;
  const DARK_RE = /prefers-color-scheme\s*:\s*dark/;
  const NEG_PAREN_RE = /not\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/g;
  const DARK_LUM = 0.18;
  const GRID_COLS = 6;
  const GRID_ROWS = 8;
  // Our own style elements never count as page signals.
  const OWN_IDS = ['dark-passenger-style', 'dark-passenger-pseudo', 'dark-passenger-freeze', 'dark-passenger-hold'];

  function isOwn(node) {
    return !!node && OWN_IDS.includes(node.id);
  }

  function mediaMentionsDark(text) {
    if (typeof text !== 'string') return false;
    const lower = text.toLowerCase().replace(NEG_PAREN_RE, ' ');
    return lower.split(',').some((q) => {
      if (/^\s*not\s/.test(q)) return false;
      return DARK_RE.test(q);
    });
  }

  function channel(c) {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(rgb) {
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  }

  function parseRgb(str) {
    if (typeof str !== 'string') return null;
    const m = /^\s*rgba?\(\s*([^)]*)\)\s*$/i.exec(str);
    if (!m) {
      const x = CSS.parse(str); // oklch(), lab(), color(...) etc.
      return x ? { r: x[0], g: x[1], b: x[2], a: x[3] } : null;
    }
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return null;
    const nums = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const pct = p.endsWith('%');
      const v = parseFloat(pct ? p.slice(0, -1) : p);
      if (!Number.isFinite(v)) return null;
      if (i === 3) nums.push(pct ? v / 100 : v);
      else nums.push(pct ? (v * 255) / 100 : v);
    }
    return { r: nums[0], g: nums[1], b: nums[2], a: nums.length === 4 ? nums[3] : 1 };
  }

  function weightedLuminance(samples) {
    let sum = 0;
    let w = 0;
    for (const s of samples || []) {
      sum += s.lum * s.weight;
      w += s.weight;
    }
    return w > 0 ? sum / w : 0;
  }

  function scanRules(rules, state, depth) {
    if (!rules || depth > 20) return false;
    for (const rule of Array.from(rules)) {
      const cond = (rule.media && rule.media.mediaText) || rule.conditionText || '';
      if (rule.media !== undefined || rule.conditionText !== undefined) {
        if (mediaMentionsDark(cond)) return true;
      }
      if (rule.styleSheet && scanSheet(rule.styleSheet, state, depth + 1)) return true;
      let inner = null;
      try {
        inner = rule.cssRules;
      } catch (e) {
        inner = null;
      }
      if (inner && scanRules(inner, state, depth + 1)) return true;
    }
    return false;
  }

  function scanSheet(sheet, state, depth) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch (e) {
      state.skipped++;
      return false;
    }
    return scanRules(rules, state, depth);
  }

  function hasDarkSchemeSupport(doc) {
    const state = { skipped: 0 };
    const done = (via) => ({ supported: true, via, skippedSheets: state.skipped });
    for (const sheet of Array.from(doc.styleSheets || [])) {
      if (isOwn(sheet.ownerNode)) continue;
      if (sheet.media && mediaMentionsDark(sheet.media.mediaText)) return done('stylesheet media');
      if (scanSheet(sheet, state, 0)) return done('@media rule');
    }
    const withMedia = doc.querySelectorAll('link[rel~="stylesheet"][media], style[media], source[media]');
    for (const el of Array.from(withMedia)) {
      if (isOwn(el)) continue;
      if (mediaMentionsDark(el.getAttribute('media'))) return done('media attribute');
    }
    const metas = doc.querySelectorAll('meta[name="color-scheme" i]');
    for (const m of Array.from(metas)) {
      const tokens = (m.getAttribute('content') || '').toLowerCase().split(/\s+/).filter(Boolean);
      if (tokens.includes('dark') && !tokens.includes('only')) return done('meta color-scheme');
    }
    return { supported: false, via: '', skippedSheets: state.skipped };
  }

  function metaAllowsDark(doc) {
    const metas = doc.querySelectorAll('meta[name="color-scheme" i]');
    return Array.from(metas).some((m) => {
      const t = (m.getAttribute('content') || '').toLowerCase().split(/\s+/);
      return t.includes('dark') && !t.includes('only');
    });
  }

  // Transparent page: the canvas is dark when the page opts in to a dark
  // color-scheme (CSS or meta) and the browser prefers dark.
  function canvasLum(doc, win) {
    let prefersDark = false;
    try {
      prefersDark = win.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (e) {
      prefersDark = false;
    }
    if (!prefersDark) return 1;
    const cs = (win.getComputedStyle(doc.documentElement).colorScheme || '').toLowerCase();
    const optsIn = (/dark/.test(cs) && !/only/.test(cs)) || metaAllowsDark(doc);
    return optsIn ? relativeLuminance([18, 18, 18]) : 1;
  }

  /** Luminance of a CSS color string when it is mostly opaque (alpha > 0.5), else null. */
  function opaqueLum(css) {
    const c = parseRgb(css);
    return c && c.a > 0.5 ? relativeLuminance([c.r, c.g, c.b]) : null;
  }

  /**
   * An empty box made see-through by its opacity: the dimmer behind a dialog, not the ground of the page
   * (Sourcepoint's consent frame on baeldung.com: black at 0.65 around a white dialog).
   */
  function isDimmer(el, win) {
    if (el.childElementCount || (el.textContent || '').trim()) return false;
    return parseFloat(win.getComputedStyle(el).opacity) < 0.9;
  }

  function backgroundLum(el, doc, win) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const c = parseRgb(win.getComputedStyle(cur).backgroundColor);
      if (c && c.a > 0.5 && !(cur === el && isDimmer(cur, win))) return relativeLuminance([c.r, c.g, c.b]);
      cur = cur.parentElement;
    }
    const html = doc.documentElement;
    const c = html && parseRgb(win.getComputedStyle(html).backgroundColor);
    if (c && c.a > 0.5) return relativeLuminance([c.r, c.g, c.b]);
    return canvasLum(doc, win);
  }

  /** Sample points [x, y] of the grid used for the look test, for a viewport {width, height}. */
  function gridPoints(viewport) {
    const w = (viewport && viewport.width) || 1;
    const h = (viewport && viewport.height) || 1;
    const pts = [];
    for (let i = 0; i < GRID_COLS; i++) {
      for (let j = 0; j < GRID_ROWS; j++) {
        pts.push([Math.floor(((i + 0.5) * w) / GRID_COLS), Math.floor(((j + 0.5) * h) / GRID_ROWS)]);
      }
    }
    return pts;
  }

  /** Pure: samples are numbers (luminance) or {lum, weight}. Returns {dark, luminance}. */
  function luminanceFromSamples(samples) {
    const list = (samples || []).map((s) => (typeof s === 'number' ? { lum: s, weight: 1 } : s));
    const luminance = weightedLuminance(list);
    return { dark: luminance < DARK_LUM, luminance };
  }

  // Below the fold: a page with a dark hero but light sections further down (about.gitlab.com:
  // dark first screen, ~15% of the page light) is not "already dark". The viewport grid can't
  // see there, so sample a grid over the whole document against wide boxes with an opaque bg.
  const LIGHT_LUM = 0.4;
  const WIDE_LIGHT_MAX = 0.1; // more light than this share of the page -> theme it
  const PAGE_COLS = 3;
  const PAGE_ROWS = 30;
  const BLOCK_MIN_W = 0.3; // of the viewport width
  const BLOCK_MIN_H = 40;
  const BLOCK_MAX_ELEMENTS = 20000;

  /** Pure: sample points [x, y] in document coordinates over the whole page. */
  function pagePoints(width, height) {
    const pts = [];
    for (let i = 0; i < PAGE_COLS; i++) {
      for (let j = 0; j < PAGE_ROWS; j++) {
        pts.push([((i + 0.5) * width) / PAGE_COLS, ((j + 0.5) * height) / PAGE_ROWS]);
      }
    }
    return pts;
  }

  /**
   * Pure: blocks are {left, top, right, bottom, lum} (document coordinates, opaque bg). Each point
   * takes the smallest block containing it (the innermost box paints on top), else `fallback`.
   * Returns {lightShare, luminance}.
   */
  function pageWideFromBlocks(blocks, pts, fallback) {
    let light = 0;
    let sum = 0;
    for (const [x, y] of pts) {
      let best = null;
      let bestArea = Infinity;
      for (const b of blocks) {
        if (x < b.left || x >= b.right || y < b.top || y >= b.bottom) continue;
        const area = (b.right - b.left) * (b.bottom - b.top);
        if (area < bestArea) {
          best = b;
          bestArea = area;
        }
      }
      const lum = best ? best.lum : fallback;
      sum += lum;
      if (lum > LIGHT_LUM) light++;
    }
    const n = pts.length || 1;
    return { lightShare: light / n, luminance: sum / n };
  }

  /** DOM: wide boxes with an opaque background; lumOf(el) gives their (original) bg luminance or null. */
  function pageWideLook(doc, win, lumOf, fallback) {
    const body = doc.body;
    if (!body) return { lightShare: 0, luminance: fallback };
    const vw = win.innerWidth || 1;
    const sx = win.scrollX || 0;
    const sy = win.scrollY || 0;
    const blocks = [];
    const all = body.getElementsByTagName('*');
    const n = Math.min(all.length, BLOCK_MAX_ELEMENTS);
    for (let i = 0; i < n; i++) {
      const el = all[i];
      const r = el.getBoundingClientRect();
      if (r.width < vw * BLOCK_MIN_W || r.height < BLOCK_MIN_H) continue;
      const lum = lumOf(el);
      if (lum === null || lum === undefined) continue;
      blocks.push({ left: r.left + sx, top: r.top + sy, right: r.right + sx, bottom: r.bottom + sy, lum });
    }
    const height = Math.max(body.scrollHeight || 0, (doc.documentElement && doc.documentElement.scrollHeight) || 0, win.innerHeight || 1);
    return pageWideFromBlocks(blocks, pagePoints(vw, height), fallback);
  }

  /** Viewport look, then (when it looks dark) the whole page; returns {dark, luminance, lightShare?}. */
  function combineLook(look, wide) {
    if (!look.dark || !wide) return look;
    return { dark: wide.lightShare <= WIDE_LIGHT_MAX, luminance: look.luminance, lightShare: wide.lightShare };
  }

  function pageLooksDark(doc, win) {
    const pts = gridPoints({ width: win.innerWidth, height: win.innerHeight });
    const samples = pts.map(([x, y]) => backgroundLum(doc.elementFromPoint(x, y) || doc.documentElement, doc, win));
    const look = luminanceFromSamples(samples);
    if (!look.dark) return look;
    // Outside every box the canvas shows: html's bg, else body's (it propagates), else the canvas.
    const lumOf = (el) => (isDimmer(el, win) ? null : opaqueLum(win.getComputedStyle(el).backgroundColor));
    const html = doc.documentElement;
    let fallback = html ? lumOf(html) : null;
    if (fallback === null && doc.body) fallback = lumOf(doc.body);
    if (fallback === null) fallback = canvasLum(doc, win);
    return combineLook(look, pageWideLook(doc, win, lumOf, fallback));
  }

  const CLEARLY_LIGHT_LUM = 0.4; // a dark page with a white dialog over it stays under this

  /**
   * Pure: what the loaded page says about the mark "has its own dark theme" (4.160): 'right', 'wrong' or '' (can't tell).
   * Only a clearly light first screen says wrong, and not the light version of a site whose dark one just isn't asked
   * for by this browser.
   */
  function judgeNativeMark(luminance, prefersDark, schemeSupported) {
    if (luminance < DARK_LUM) return 'right';
    return luminance > CLEARLY_LIGHT_LUM && (prefersDark || !schemeSupported) ? 'wrong' : '';
  }

  /** The same for the open page: 48 points of the first screen, cheap enough for every visit. */
  function checkNativeMark(doc, win) {
    if (!(win.innerWidth > 0 && win.innerHeight > 0)) return '';
    const pts = gridPoints({ width: win.innerWidth, height: win.innerHeight });
    const { luminance } = luminanceFromSamples(pts.map(([x, y]) => backgroundLum(doc.elementFromPoint(x, y) || doc.documentElement, doc, win)));
    const dark = prefersDarkNow(win);
    return judgeNativeMark(luminance, dark, luminance > CLEARLY_LIGHT_LUM && !dark && hasDarkSchemeSupport(doc).supported);
  }

  /** Pure verdict from the look test, dark-scheme support and the user's preference. */
  function decide(looksDark, schemeSupported, prefersDark) {
    if (looksDark) return { skip: true, reason: 'already dark' };
    if (schemeSupported) {
      // Dark rules exist and the user prefers dark, yet the page renders light: the rules are
      // opt-in (Wikipedia: only with a logged-in preference class) or come late. Look again after
      // load (content.js); still light -> theme it (task 5.0: Wikipedia, MediaWiki, GitLab...).
      if (prefersDark) return { skip: false, recheck: true, reason: 'dark rules, but the page renders light' };
      return { skip: false, reason: 'native dark exists but user prefers light' };
    }
    return { skip: false, reason: 'no native dark theme' };
  }

  function prefersDarkNow(win) {
    try {
      return win.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (e) {
      return false;
    }
  }

  function shouldSkip(doc, win) {
    return decide(pageLooksDark(doc, win).dark, hasDarkSchemeSupport(doc).supported, prefersDarkNow(win));
  }

  const api = {
    mediaMentionsDark,
    relativeLuminance,
    parseRgb,
    weightedLuminance,
    hasDarkSchemeSupport,
    pageLooksDark,
    pagePoints,
    pageWideFromBlocks,
    pageWideLook,
    combineLook,
    shouldSkip,
    judgeNativeMark,
    checkNativeMark,
    gridPoints,
    luminanceFromSamples,
    decide,
    prefersDarkNow,
    opaqueLum,
    isDimmer,
    canvasLum,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.DPDetect = api;
  }
})(typeof self !== 'undefined' ? self : this);
