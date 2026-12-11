/* Pure color helpers. Browser: global DPColor. Node: module.exports. */
(function (root) {
  'use strict';

  const CSS = typeof module !== 'undefined' && module.exports ? require('./csscolor.js') : root.DPCssColor;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function num(p, scale) {
    const pct = p.endsWith('%');
    const v = parseFloat(pct ? p.slice(0, -1) : p);
    if (!Number.isFinite(v)) return null;
    return pct ? (v * scale) / 100 : v;
  }

  function parse(str) {
    if (typeof str !== 'string') return null;
    const s = str.trim().toLowerCase();
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
    if (m) {
      let h = m[1];
      if (h.length <= 4) h = h.split('').map((c) => c + c).join('');
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: Math.round(a * 1000) / 1000,
      };
    }
    m = /^rgba?\(\s*([^)]*)\)$/.exec(s);
    if (!m) {
      const x = CSS.parse(s);
      return x ? { r: x[0], g: x[1], b: x[2], a: x[3] } : null;
    }
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return null;
    const v = [];
    for (let i = 0; i < parts.length; i++) {
      const n = num(parts[i], i === 3 ? 1 : 255);
      if (n === null) return null;
      v.push(n);
    }
    return {
      r: clamp(Math.round(v[0]), 0, 255),
      g: clamp(Math.round(v[1]), 0, 255),
      b: clamp(Math.round(v[2]), 0, 255),
      a: v.length === 4 ? clamp(v[3], 0, 1) : 1,
    };
  }

  function toCss(c) {
    const r = Math.round(c.r);
    const g = Math.round(c.g);
    const b = Math.round(c.b);
    const a = c.a === undefined ? 1 : c.a;
    if (a < 1) return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
    return `rgb(${r}, ${g}, ${b})`;
  }

  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const fromLinear = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

  function rgbToOklch(c) {
    const r = toLinear(c.r);
    const g = toLinear(c.g);
    const b = toLinear(c.b);
    const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
    const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
    const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
    const C = Math.sqrt(A * A + B * B);
    let h = (Math.atan2(B, A) * 180) / Math.PI;
    if (h < 0) h += 360;
    return { l: L, c: C, h };
  }

  // Gamut-mapped OKLCH -> sRGB lives in csscolor.js (shared with detect.js and theme.js).
  const oklchToRgb = (o) => CSS.oklchToRgb(o);

  function luminance(c) {
    return 0.2126 * toLinear(c.r) + 0.7152 * toLinear(c.g) + 0.0722 * toLinear(c.b);
  }

  function contrast(c1, c2) {
    const a = luminance(c1);
    const b = luminance(c2);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  const colorFnRe = () => new RegExp('rgba?\\([^()]*\\)|' + CSS.FN_SOURCE, 'gi');

  // rgb()/rgba() and modern (oklch, oklab, lab, lch, color()) occurrences inside a computed CSS value (e.g. a gradient).
  function extractColors(str) {
    const out = [];
    if (typeof str !== 'string') return out;
    const re = colorFnRe();
    let m;
    while ((m = re.exec(str))) out.push({ css: m[0], index: m.index, length: m[0].length });
    return out;
  }

  function replaceColors(str, fn) {
    if (typeof str !== 'string') return str;
    return str.replace(colorFnRe(), (css) => fn(css));
  }

  // Only colors in the exact form toCss writes (or hex / transparent) may go into CSS text we build
  // (style rules, the early blanket); anything else, e.g. a tampered cache value, is refused (6.9).
  const SAFE_RGB = /^rgba?\(\d{1,3}, \d{1,3}, \d{1,3}(, (\d|\d?\.\d+))?\)$/;
  const SAFE_HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  function safeCssColor(v) {
    return typeof v === 'string' && (SAFE_RGB.test(v) || SAFE_HEX.test(v) || v === 'transparent') ? v : null;
  }

  // A CSS value (gradient, url()) is safe in a declaration when, outside its quoted strings, it can't
  // end the declaration or the rule or the style element: no ; { } < > ! \\ or newline (6.9).
  function safeCssValue(v) {
    if (typeof v !== 'string' || v.length > 100000) return null;
    let rest = '';
    for (let i = 0; i < v.length; i++) {
      const ch = v[i];
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < v.length && v[j] !== ch) {
          if (v[j] === '\\' || v[j] === '\n' || v[j] === '\r' || v[j] === '\f') return null;
          j++;
        }
        if (j >= v.length) return null; // unterminated string
        i = j;
      } else rest += ch;
    }
    return /[;{}<>!\\\n\r\f]/.test(rest) || /<\/style/i.test(v) ? null : v;
  }

  // url("...") for a URL we write ourselves: quotes, backslashes and newlines escaped (6.9).
  function cssUrl(u) {
    return 'url("' + String(u).replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\a ').replace(/\r/g, '\\d ').replace(/\f/g, '\\c ') + '")';
  }

  const api = { extractColors, replaceColors, parse, toCss, safeCssColor, safeCssValue, cssUrl, rgbToOklch, oklchToRgb, luminance, contrast };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.DPColor = api;
  }
})(typeof self !== 'undefined' ? self : this);
