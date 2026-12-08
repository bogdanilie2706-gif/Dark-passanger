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
  const PSEUDO_STYLE_ID = 'dark-passenger-pseudo';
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
    const pseudoJobs = [];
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

      for (const pseudo of ['::before', '::after']) {
        const ps = win.getComputedStyle(el, pseudo);
        const content = ps.content;
        if (!content || content === 'none' || content === 'normal') continue;
        const decls = [];
        let pctx = bgEff;
        const pbgCss = ps.backgroundColor;
        const pbg = Color.parse(pbgCss);
        if (pbg && pbg.a > 0) {
          const m = mapCached('bg', pbgCss, pbg, null);
          if (!m.same) decls.push(['background-color', m.css]);
          const mp = Color.parse(m.css);
          if (mp && mp.a > 0.5) pctx = mp;
        }
        const pcolCss = ps.color;
        const pcol = Color.parse(pcolCss);
        if (pcol && pcol.a > 0) {
          const m = mapCached('text', pcolCss, pcol, pctx);
          if (!m.same) decls.push(['color', m.css]);
        }
        for (const side of SIDES) {
          if (!(parseFloat(ps.getPropertyValue(`border-${side}-width`)) > 0)) continue;
          const css = ps.getPropertyValue(`border-${side}-color`);
          const c = Color.parse(css);
          if (!c || c.a === 0) continue;
          const m = mapCached('border', css, c, null);
          if (!m.same) decls.push([`border-${side}-color`, m.css]);
        }
        if (decls.length) pseudoJobs.push([el, pseudo, decls]);
      }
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
    let pseudoOverrides = 0;
    if (pseudoJobs.length) {
      let nextId = 0;
      const rules = [];
      for (const [el, pseudo, decls] of pseudoJobs) {
        let id = el.getAttribute('data-dp-id');
        if (id === null) {
          id = String(++nextId);
          el.setAttribute('data-dp-id', id);
        }
        rules.push(`[data-dp-id="${id}"]${pseudo}{${decls.map(([p, v]) => `${p}:${v} !important`).join(';')}}`);
        pseudoOverrides += decls.length;
      }
      const st = doc.createElement('style');
      st.id = PSEUDO_STYLE_ID;
      st.textContent = rules.join('\n');
      html.appendChild(st);
    }
    html.setAttribute('data-dp-applied', 'baseline');
    return { elements: all.length, overrides, pseudoOverrides, uniqueColors: cache.size, bgImagesRemoved, gradientsMapped, ms: Date.now() - t0 };
  }

  function revertBaseline(doc) {
    const els = doc.querySelectorAll('[data-dp-orig-style]');
    for (const el of Array.from(els)) {
      const orig = el.dataset[ATTR];
      if (orig === NONE) el.removeAttribute('style');
      else el.setAttribute('style', orig);
      delete el.dataset[ATTR];
    }
    const ps = doc.getElementById(PSEUDO_STYLE_ID);
    if (ps) ps.remove();
    for (const el of Array.from(doc.querySelectorAll('[data-dp-id]'))) el.removeAttribute('data-dp-id');
    if (doc.documentElement) doc.documentElement.removeAttribute('data-dp-applied');
  }

  // Pure: classify RGBA pixels of a small image as a dark monochrome icon on transparency.
  function classifyIconPixels(data, w, h) {
    const total = w * h;
    let transparent = 0;
    let n = 0;
    let sumL = 0;
    let sumC = 0;
    for (let i = 0; i < total; i++) {
      const a = data[i * 4 + 3] / 255;
      if (a < 0.2) {
        transparent++;
        continue;
      }
      const o = Color.rgbToOklch({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2], a: 1 });
      sumL += o.l;
      sumC += o.c;
      n++;
    }
    const transparentFrac = total ? transparent / total : 0;
    const avgL = n ? sumL / n : 0;
    const avgC = n ? sumC / n : 0;
    const invert = n > 0 && transparentFrac >= 0.3 && avgL < 0.5 && avgC < 0.08;
    return { transparentFrac, avgL, avgC, invert };
  }

  async function applyIconRules(doc, win) {
    const res = { checked: 0, inverted: 0, tainted: 0 };
    if (!doc.body) return res;
    for (const img of Array.from(doc.querySelectorAll('img'))) {
      if (!(img.complete && img.naturalWidth > 0)) continue;
      const r = img.getBoundingClientRect();
      const small = (r.width > 0 && r.height > 0 && r.width <= 48 && r.height <= 48) ||
        (img.naturalWidth <= 64 && img.naturalHeight <= 64);
      if (!small) continue;
      res.checked++;
      const scale = Math.min(1, 64 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      let data;
      try {
        const canvas = doc.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        data = ctx.getImageData(0, 0, w, h).data;
      } catch (e) {
        res.tainted++;
        continue;
      }
      if (classifyIconPixels(data, w, h).invert) {
        if (img.dataset[ATTR] === undefined) {
          img.dataset[ATTR] = img.hasAttribute('style') ? img.getAttribute('style') : NONE;
        }
        img.style.setProperty('filter', 'invert(1) hue-rotate(180deg)', 'important');
        res.inverted++;
      }
    }
    return res;
  }

  const api = { applyBaseline, revertBaseline, applyIconRules, classifyIconPixels };

  if (inNode) {
    module.exports = api;
  } else {
    root.DPApply = api;
  }
})(typeof self !== 'undefined' ? self : this);
