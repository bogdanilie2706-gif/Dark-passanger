/* DOM application of the baseline mapping. Browser: global DPApply. Node: module.exports. */
(function (root) {
  'use strict';

  const inNode = typeof module !== 'undefined' && module.exports;
  const Color = inNode ? require('./color.js') : root.DPColor;
  const Baseline = inNode ? require('./baseline.js') : root.DPBaseline;

  const ATTR = 'dpOrigStyle';
  const NONE = '__none__';
  const SKIP_SEL = 'img, video, picture, canvas, iframe, svg image, head, script, style, noscript';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SIDES = ['top', 'right', 'bottom', 'left'];

  function applyBaseline(doc, win, mapFn) {
    const map = mapFn || Baseline.mapColor;
    const t0 = Date.now();
    const html = doc.documentElement;
    const body = doc.body;
    if (!html || !body) {
      return { elements: 0, overrides: 0, uniqueColors: 0, bgImagesRemoved: 0, gradientsMapped: 0, ms: 0 };
    }
    revertBaseline(doc);

    const cache = new Map();
    const mapCached = (role, css, parsed, bg) => {
      const bgCss = bg ? Color.toCss(bg) : '';
      const key = role + '|' + css + '|' + bgCss;
      let v = cache.get(key);
      if (!v) {
        v = map(role, parsed, { bg });
        cache.set(key, Color.toCss(v) === css ? { same: true, css } : { same: false, css: Color.toCss(v) });
        v = cache.get(key);
      }
      return v;
    };

    const defaultBg = map('bg', { r: 255, g: 255, b: 255, a: 1 }, {});
    const effBg = new WeakMap();
    const jobs = [];
    let bgImagesRemoved = 0;
    let gradientsMapped = 0;
    const vw = win.innerWidth || 0;
    const defaultBgCss = Color.toCss({ r: defaultBg.r, g: defaultBg.g, b: defaultBg.b, a: 1 });
    const all = [html, body].concat(Array.from(body.querySelectorAll('*')));

    // Pass 1: read computed styles and decide the new values (no DOM writes).
    for (const el of all) {
      if (el.closest && el.closest(SKIP_SEL)) continue;
      const cs = win.getComputedStyle(el);
      const parent = el.parentElement;
      let bgEff = (parent && effBg.get(parent)) || defaultBg;
      const writes = [];

      const bgCss = cs.backgroundColor;
      const bg = Color.parse(bgCss);
      if (bg && bg.a > 0) {
        const m = mapCached('bg', bgCss, bg, null);
        if (!m.same) writes.push(['background-color', m.css]);
        const mp = Color.parse(m.css);
        if (mp && mp.a > 0.5) bgEff = mp;
      }
      let bgWritten = false;
      const img = cs.backgroundImage;
      if (img && img !== 'none') {
        const hasUrl = img.includes('url(');
        const hasGrad = img.includes('gradient(');
        if (hasGrad) {
          const mapped = Color.replaceColors(img, (css) => {
            const c = Color.parse(css);
            if (!c) return css;
            return mapCached('bg', css, c, null).css;
          });
          if (mapped !== img) {
            writes.push(['background-image', mapped]);
            gradientsMapped++;
          }
        } else if (hasUrl) {
          const isRoot = el === html || el === body;
          const tile = cs.backgroundRepeat.split(',').some((r) => r.trim() !== 'no-repeat');
          let remove = isRoot;
          if (!remove) {
            const r = el.getBoundingClientRect();
            // Icon sprites often keep the default `repeat`; only treat big boxes as tiles.
            const bigTile = tile && r.width >= 64 && r.height >= 64;
            const wideText = vw > 0 && r.width >= vw * 0.5 && (el.textContent || '').trim().length > 0;
            remove = bigTile || wideText;
          }
          if (remove) {
            writes.push(['background-image', 'none']);
            bgImagesRemoved++;
            if (!bg || bg.a === 0) {
              writes.push(['background-color', defaultBgCss]);
              bgWritten = true;
              bgEff = defaultBg;
            }
          }
        }
      }
      effBg.set(el, bgEff);

      const addText = (prop, css) => {
        const c = Color.parse(css);
        if (!c || c.a === 0) return;
        const m = mapCached('text', css, c, bgEff);
        if (!m.same) writes.push([prop, m.css]);
      };
      addText('color', cs.color);
      if (el.namespaceURI === SVG_NS) {
        addText('fill', cs.fill);
        addText('stroke', cs.stroke);
      }
      for (const side of SIDES) {
        if (!(parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0)) continue;
        const css = cs.getPropertyValue(`border-${side}-color`);
        const c = Color.parse(css);
        if (!c || c.a === 0) continue;
        const m = mapCached('border', css, c, null);
        if (!m.same) writes.push([`border-${side}-color`, m.css]);
      }
      if (el === html) {
        // Canvas background: html's own color is mapped above; when html is
        // transparent, paint it with the mapped body bg (or the white-page default)
        // so the canvas never stays white even if body propagation misbehaves.
        if ((!bg || bg.a === 0) && !bgWritten) {
          const bb = Color.parse(win.getComputedStyle(body).backgroundColor);
          const m = bb && bb.a > 0 ? map('bg', bb, {}) : defaultBg;
          writes.push(['background-color', Color.toCss({ r: m.r, g: m.g, b: m.b, a: 1 })]);
        }
        writes.push(['color-scheme', 'dark']);
      }
      if (writes.length) jobs.push([el, writes]);
    }

    // Pass 2: write.
    let overrides = 0;
    for (const [el, writes] of jobs) {
      if (el.dataset[ATTR] === undefined) {
        el.dataset[ATTR] = el.hasAttribute('style') ? el.getAttribute('style') : NONE;
      }
      for (const [prop, value] of writes) {
        el.style.setProperty(prop, value, 'important');
        overrides++;
      }
    }
    html.setAttribute('data-dp-applied', 'baseline');
    return { elements: all.length, overrides, uniqueColors: cache.size, bgImagesRemoved, gradientsMapped, ms: Date.now() - t0 };
  }

  function revertBaseline(doc) {
    const els = doc.querySelectorAll('[data-dp-orig-style]');
    for (const el of Array.from(els)) {
      const orig = el.dataset[ATTR];
      if (orig === NONE) el.removeAttribute('style');
      else el.setAttribute('style', orig);
      delete el.dataset[ATTR];
    }
    if (doc.documentElement) doc.documentElement.removeAttribute('data-dp-applied');
  }

  const api = { applyBaseline, revertBaseline };

  if (inNode) {
    module.exports = api;
  } else {
    root.DPApply = api;
  }
})(typeof self !== 'undefined' ? self : this);
