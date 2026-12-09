/* Learned theme: collect rows from the live page, build a per-site mapping, map colors.
 * Browser: global DPTheme. Node: module.exports. Only colors and numbers are collected, never text. */
(function (root) {
  'use strict';

  const inNode = typeof module !== 'undefined' && module.exports;
  const M = inNode ? require('./model.js') : root.DPModel;

  const CHROMA_ACCENT = 0.04;
  const DEFAULT_WEIGHT = 'area'; // eval: site-mean dE 11.82 (uniform) -> 10.67 (area), see DECISIONS.md
  const MIN_CONTRAST = 4.5;
  const BODY_CONTRAST = 7; // owner decision Q6 (c): long body text gets WCAG AAA, the rest AA
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE', 'BR', 'WBR']);

  // Same as collector/pairs-lib.js parseColor.
  function parseColor(str) {
    if (!str) return null;
    const s = String(str).trim().toLowerCase();
    if (s === 'transparent') return [0, 0, 0, 0];
    let m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(s);
    if (m) {
      const a = m[4] === undefined ? 1 : m[5] ? +m[4] / 100 : +m[4];
      return [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3]), Math.min(1, Math.max(0, Math.round(a * 1000) / 1000))];
    }
    m = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/.exec(s);
    if (m) {
      const c = (v) => Math.round(Math.min(1, +v) * 255);
      return [c(m[1]), c(m[2]), c(m[3]), m[4] === undefined ? 1 : Math.round(+m[4] * 1000) / 1000];
    }
    return null;
  }

  const r3 = (v) => Math.round(v * 1000) / 1000;

  /** Light-render rows for the page, mirroring collector/pairs.js collectInPage + rowsForPair. */
  function collectRows(doc, win, max = 3000) {
    const opaque = (c) => {
      if (!c || c === 'transparent') return false;
      const m = /^rgba\(([^)]*)\)$/.exec(c);
      if (!m) return true;
      const parts = m[1].split(/[\s,/]+/).filter(Boolean);
      return parts.length < 4 || parseFloat(parts[3]) >= 0.99;
    };
    const rows = [];
    const body = doc.body;
    if (!body) return rows;
    const vw = win.innerWidth || 1;
    const vh = win.innerHeight || 1;
    const rs = win.getComputedStyle(doc.documentElement).backgroundColor;
    const bs = win.getComputedStyle(body).backgroundColor;
    const base = opaque(rs) ? rs : opaque(bs) ? bs : 'rgb(255, 255, 255)';
    const fallback = [255, 255, 255, 1];
    let count = 0; // elements collected (the collector caps elements, not rows)

    function visit(el, depth, parentBg, inSvg) {
      if (count >= max) return;
      const cs = win.getComputedStyle(el);
      if (cs.display === 'none') return;
      const myBg = cs.backgroundColor;
      const effBg = opaque(myBg) ? myBg : parentBg;
      const tag = el.tagName.toLowerCase();
      const isSvgInner = inSvg && tag !== 'svg';
      if (!isSvgInner && cs.visibility !== 'hidden') {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          count++;
          let hasText = false;
          for (const n of el.childNodes) {
            if (n.nodeType === 3 && n.nodeValue.trim()) { hasText = true; break; }
          }
          const isLink = tag === 'a' && el.hasAttribute('href');
          const ctx = {
            bgLight: parseColor(effBg) || fallback,
            parentBgLight: parseColor(parentBg) || fallback,
            areaFrac: r3((Math.round(r.width) * Math.round(r.height)) / (vw * vh)),
            depth,
            tag,
            fontSize: parseFloat(cs.fontSize) || 0,
            fontWeight: parseInt(cs.fontWeight, 10) || 400,
            isLink,
            isButton: tag === 'button' || el.getAttribute('role') === 'button' ||
              (tag === 'input' && ['button', 'submit', 'reset'].includes(el.type)),
            isHeading: /^h[1-6]$/.test(tag),
            isInput: ['input', 'textarea', 'select'].includes(tag),
            hasText,
          };
          const add = (prop, css) => {
            const c = parseColor(css);
            if (!c || c[3] === 0) return;
            rows.push({ prop, light: c, ctx });
          };
          add('bg', myBg);
          if (hasText) add(isLink ? 'link' : 'text', cs.color);
          const bw = parseFloat(cs.borderTopWidth) || 0;
          if (bw > 0 && cs.borderTopStyle !== 'none') add('border', cs.borderTopColor);
        }
      }
      for (const c of el.children) {
        if (SKIP.has(c.tagName)) continue;
        visit(c, depth + 1, effBg, inSvg || c.tagName.toLowerCase() === 'svg');
      }
    }
    visit(body, 0, base, false);
    return rows;
  }

  // ---- OKLCH helpers (gamut-aware) ----
  function linearFromOklab(L, a, b) {
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  }

  function inGamut(L, C, h) {
    const eps = 0.0005;
    return linearFromOklab(L, C * Math.cos(h), C * Math.sin(h)).every((v) => v >= -eps && v <= 1 + eps);
  }

  /** OKLCH -> [r,g,b] ints; chroma is reduced (binary search) until the color is inside sRGB. */
  function oklchClamp(L, C, h) {
    L = Math.min(1, Math.max(0, L));
    if (!inGamut(L, C, h)) {
      let lo = 0;
      let hi = C;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(L, mid, h)) lo = mid;
        else hi = mid;
      }
      C = lo;
    }
    return M.oklabToRgb([L, C * Math.cos(h), C * Math.sin(h)]);
  }

  const keyOf = (prop, light) => prop + '|' + light.join(',');

  /** Predict dark colors for all rows and reduce them to one rgb per (prop, light color). */
  // How rows using the same light color are combined: 'uniform' (plain mean), 'area' (big surfaces
  // dominate, e.g. a page background over small inputs of the same color), 'sqrtArea' (in between).
  const WEIGHTS = {
    uniform: () => 1,
    area: (r) => Math.max((r.ctx && r.ctx.areaFrac) || 0, 1e-4),
    sqrtArea: (r) => Math.sqrt(Math.max((r.ctx && r.ctx.areaFrac) || 0, 1e-4)),
  };

  function buildMapping(model, rows, opts = {}) {
    const weightOf = WEIGHTS[opts.weight || DEFAULT_WEIGHT];
    const pal = M.sitePalette(rows);
    const acc = new Map();
    const lightOf = new Map();
    for (const row of rows) {
      const lab = M.predictVector(model, M.features(row, pal));
      const k = keyOf(row.prop, row.light);
      const w = weightOf(row);
      let e = acc.get(k);
      if (!e) { e = [0, 0, 0, 0]; acc.set(k, e); lightOf.set(k, row.light); }
      e[0] += w * lab[0]; e[1] += w * lab[1]; e[2] += w * lab[2]; e[3] += w;
    }
    const mapping = {};
    for (const [k, e] of acc) {
      const L = e[0] / e[3];
      const a = e[1] / e[3];
      const b = e[2] / e[3];
      const ll = M.rgbToOklab(lightOf.get(k));
      const lc = Math.hypot(ll[1], ll[2]);
      if (lc > CHROMA_ACCENT) {
        mapping[k] = oklchClamp(L, lc, Math.atan2(ll[2], ll[1]));
      } else {
        mapping[k] = M.oklabToRgb([L, a, b]);
      }
    }
    return { version: model.version, mapping, palette: pal, rows: rows.length };
  }

  /** Raise (dark bg) or lower (light bg) OKLCH lightness of rgb until contrast with bg >= 4.5. */
  function ensureContrast(rgb, bg, target = MIN_CONTRAST) {
    const bgArr = [bg.r, bg.g, bg.b];
    if (M.contrast(rgb, bgArr) >= target) return rgb;
    const [L0, a, b] = M.rgbToOklab(rgb);
    const C = Math.hypot(a, b);
    const h = Math.atan2(b, a);
    const dir = M.rgbToOklab(bgArr)[0] < 0.6 ? 1 : -1;
    let L = L0;
    let out = rgb;
    while (M.contrast(out, bgArr) < target && (dir > 0 ? L < 0.98 : L > 0.02)) {
      L = dir > 0 ? Math.min(0.98, L + 0.02) : Math.max(0.02, L - 0.02);
      out = oklchClamp(L, C, h);
    }
    return out;
  }

  /** mapFn for DPApply from a stored mapping; misses go to `fallback` (the baseline). */
  /** Contrast target for text: ctx.body marks long paragraph text (set by apply.js). */
  function textTarget(ctx) {
    return ctx && ctx.body ? BODY_CONTRAST : MIN_CONTRAST;
  }

  function mapFnFromMapping(mapping, fallback) {
    return function (role, rgba, ctx) {
      const alpha = rgba.a === undefined ? 1 : Math.round(rgba.a * 1000) / 1000;
      const light = [rgba.r, rgba.g, rgba.b, alpha].join(',');
      let hit = null;
      if (role === 'text') hit = mapping['text|' + light] || mapping['link|' + light];
      else if (role === 'bg' || role === 'border') hit = mapping[role + '|' + light];
      if (!hit) return fallback(role, rgba, ctx);
      let rgb = hit;
      if (role === 'text' && ctx && ctx.bg) rgb = ensureContrast(rgb, ctx.bg, textTarget(ctx));
      return { r: rgb[0], g: rgb[1], b: rgb[2], a: rgba.a === undefined ? 1 : rgba.a };
    };
  }

  /** Wrap mapFn with the user's manual tweaks (bgL: OKLab lightness shift of dark bg/border). */
  function withTweaks(mapFn, tweaks) {
    if (!tweaks || !tweaks.bgL) return mapFn;
    const shift = tweaks.bgL;
    return function (role, rgba, ctx) {
      const out = mapFn(role, rgba, ctx);
      if (role === 'text') {
        if (!ctx || !ctx.bg) return out;
        const rgb = ensureContrast([out.r, out.g, out.b], ctx.bg, textTarget(ctx));
        return { r: rgb[0], g: rgb[1], b: rgb[2], a: out.a };
      }
      if (role !== 'bg' && role !== 'border') return out;
      const [L, a, b] = M.rgbToOklab([out.r, out.g, out.b]);
      if (L >= 0.5) return out;
      const rgb = M.oklabToRgb([Math.min(0.6, Math.max(0, L + shift)), a, b]);
      return { r: rgb[0], g: rgb[1], b: rgb[2], a: out.a };
    };
  }

  const api = { BODY_CONTRAST, textTarget, parseColor, collectRows, buildMapping, mapFnFromMapping, withTweaks, oklchClamp, ensureContrast };
  if (inNode) module.exports = api;
  else root.DPTheme = api;
})(typeof self !== 'undefined' ? self : this);
