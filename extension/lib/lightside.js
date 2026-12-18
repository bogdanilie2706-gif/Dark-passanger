/* Forced sites (popup switch): make a page that renders its own dark theme render its light one, so
   our theme is made from the light design (4.114). Browser: global DPLightSide. Node: module.exports.
   Only this page is changed, never the browser's color-scheme setting. Three ways sites go dark:
   - @media (prefers-color-scheme: dark) rules and media attributes: rewritten so they never match;
   - color-scheme / light-dark(): `dark` is taken out of the declarations and the meta tag;
   - a class or attribute set by the site's script on <html> or <body>: switched to its light name.
   Sheets from another origin can't be read: they are counted, the popup says so when it matters. */
(function (root) {
  'use strict';

  const NEVER = '(max-width: 0px)';
  const ALWAYS = '(min-width: 0px)';
  const FEATURE_RE = /\(\s*prefers-color-scheme\s*:\s*(dark|light|no-preference)\s*\)/gi;
  const DARK_WORD = /(^|[-_:])(dark|night)(?=$|[-_]|mode|theme)/i;
  const THEME_ATTR = /^(data-)?([\w-]*-)?(theme|mode|color-?scheme|color-?mode|appearance)$/i;
  const MAX_FLIPS = 6; // a script that keeps setting its dark class back wins
  const MAX_DEPTH = 20;

  /** Pure: a media query as seen by a browser that prefers light, or null when nothing changes. */
  function lightMedia(text) {
    if (typeof text !== 'string' || !/prefers-color-scheme/i.test(text)) return null;
    const out = text.replace(FEATURE_RE, (m, v) => (v.toLowerCase() === 'light' ? ALWAYS : NEVER));
    return out === text ? null : out;
  }

  /** Pure: a color-scheme value without dark, or null when it has none. */
  function lightScheme(value) {
    return /\bdark\b/i.test(value || '') ? 'light' : null;
  }

  /** Pure: a dark class name or attribute value as its light twin ("theme-dark" -> "theme-light"), or null. */
  function lightWord(word) {
    if (typeof word !== 'string' || !DARK_WORD.test(word)) return null;
    return word.replace(DARK_WORD, (m, pre, w) => pre + (/^night$/i.test(w) ? 'day' : w === 'Dark' ? 'Light' : w === 'DARK' ? 'LIGHT' : 'light'));
  }

  /** Pure: a class attribute with its dark names switched, or null. */
  function lightClasses(text) {
    let hit = false;
    const out = (text || '').split(/\s+/).filter(Boolean).map((c) => {
      const l = lightWord(c);
      if (l) hit = true;
      return l || c;
    });
    return hit ? [...new Set(out)].join(' ') : null;
  }

  // Returns the number of changed rules.
  function lightenRules(rules, depth) {
    let n = 0;
    if (!rules || depth > MAX_DEPTH) return n;
    for (const rule of Array.from(rules)) {
      if (rule.media && rule.media.mediaText !== undefined) {
        const m = lightMedia(rule.media.mediaText);
        if (m) { rule.media.mediaText = m; n++; }
      }
      if (rule.style && typeof rule.style.getPropertyValue === 'function') {
        const s = lightScheme(rule.style.getPropertyValue('color-scheme'));
        if (s) { rule.style.setProperty('color-scheme', s, rule.style.getPropertyPriority('color-scheme')); n++; }
      }
      if (rule.styleSheet) n += lightenSheet(rule.styleSheet, depth + 1).changed;
      let inner = null;
      try { inner = rule.cssRules; } catch (e) { inner = null; }
      if (inner) n += lightenRules(inner, depth + 1);
    }
    return n;
  }

  function lightenSheet(sheet, depth) {
    let rules;
    try { rules = sheet.cssRules; } catch (e) { return { changed: 0, closed: true }; }
    return { changed: lightenRules(rules, depth || 0), closed: false };
  }

  const isOwn = (node) => !!node && /^dark-passenger-/.test(node.id || '');

  /** Starts at document_start and keeps the page light. Returns { tidy, state }. */
  function start(doc, win) {
    const state = { closed: 0, changed: 0, flips: 0, gaveUp: false };
    const seen = new WeakMap(); // sheet -> its number of rules when last read

    const sheets = () => {
      let closed = 0;
      let list = Array.from(doc.styleSheets || []);
      try { list = list.concat(Array.from(doc.adoptedStyleSheets || [])); } catch (e) { /* not readable here */ }
      for (const sheet of list) {
        if (isOwn(sheet.ownerNode)) continue;
        let len = -1;
        try { len = sheet.cssRules.length; } catch (e) { closed++; continue; }
        if (seen.get(sheet) === len) continue;
        state.changed += lightenSheet(sheet, 0).changed;
        seen.set(sheet, len);
      }
      state.closed = closed;
    };

    const attributes = () => {
      for (const el of doc.querySelectorAll('link[media], style[media], source[media]')) {
        if (isOwn(el)) continue;
        const m = lightMedia(el.getAttribute('media'));
        if (m) { el.setAttribute('media', m); state.changed++; }
      }
      for (const el of doc.querySelectorAll('meta[name="color-scheme" i]')) {
        const s = lightScheme(el.getAttribute('content'));
        if (s) { el.setAttribute('content', s); state.changed++; }
      }
    };

    const names = () => {
      if (state.gaveUp) return;
      for (const el of [doc.documentElement, doc.body]) {
        if (!el) continue;
        const todo = [];
        for (const a of Array.from(el.attributes)) {
          if (a.name === 'class') { const c = lightClasses(a.value); if (c !== null) todo.push([a.name, c]); }
          else if (THEME_ATTR.test(a.name) && !/^data-dp-/.test(a.name)) { const v = lightWord(a.value); if (v) todo.push([a.name, v]); }
        }
        const scheme = el.style && lightScheme(el.style.getPropertyValue('color-scheme'));
        if (!todo.length && !scheme) continue;
        if (++state.flips > MAX_FLIPS) { state.gaveUp = true; return; }
        for (const [k, v] of todo) el.setAttribute(k, v);
        if (scheme) el.style.setProperty('color-scheme', scheme);
      }
    };

    const tidy = () => {
      try { names(); attributes(); sheets(); } catch (e) { /* the page stays as it is */ }
      return state;
    };

    tidy();
    // A sheet is changed as it arrives, before our theme reads the page.
    win.addEventListener('load', (e) => { if (e.target && /^(LINK|STYLE)$/.test(e.target.nodeName)) tidy(); }, true);
    win.addEventListener('load', tidy);
    doc.addEventListener('DOMContentLoaded', tidy);
    const watch = new win.MutationObserver((list) => {
      let nodes = false;
      for (const m of list) {
        if (m.type === 'attributes') { if (m.target === doc.documentElement || m.target === doc.body) { names(); } continue; }
        for (const n of m.addedNodes) if (/^(LINK|STYLE|META|SOURCE|BODY|PICTURE)$/.test(n.nodeName) && !isOwn(n)) nodes = true;
      }
      if (nodes) tidy();
    });
    watch.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-mode', 'data-bs-theme', 'data-mode', 'data-color-scheme', 'theme', 'dark'] });
    return { tidy, state };
  }

  const api = { start, lightMedia, lightScheme, lightWord, lightClasses, lightenRules };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPLightSide = api;
})(typeof self !== 'undefined' ? self : this);
