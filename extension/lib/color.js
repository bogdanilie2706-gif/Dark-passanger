/* Pure color helpers. Browser: global DPColor. Node: module.exports. */
(function (root) {
  'use strict';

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
    if (!m) return null;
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

  // Unclamped linear sRGB from OKLCH.
  function oklchToLinear(l, c, h) {
    const hr = (h * Math.PI) / 180;
    const A = c * Math.cos(hr);
    const B = c * Math.sin(hr);
    const l_ = l + 0.3963377774 * A + 0.2158037573 * B;
    const m_ = l - 0.1055613458 * A - 0.0638541728 * B;
    const s_ = l - 0.0894841775 * A - 1.291485548 * B;
    const L = l_ * l_ * l_;
    const M = m_ * m_ * m_;
    const S = s_ * s_ * s_;
    return [
      4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
      -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
      -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
    ];
  }

  const EPS = 1e-4;
  const inGamut = (v) => v.every((x) => x >= -EPS && x <= 1 + EPS);

  function oklchToRgb(o) {
    const l = clamp(o.l, 0, 1);
    let c = Math.max(0, o.c);
    let lin = oklchToLinear(l, c, o.h);
    if (!inGamut(lin)) {
      let lo = 0;
      let hi = c;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(oklchToLinear(l, mid, o.h))) lo = mid;
        else hi = mid;
      }
      c = lo;
      lin = oklchToLinear(l, c, o.h);
    }
    const out = lin.map((v) => clamp(Math.round(fromLinear(clamp(v, 0, 1)) * 255), 0, 255));
    return { r: out[0], g: out[1], b: out[2] };
  }

  function luminance(c) {
    return 0.2126 * toLinear(c.r) + 0.7152 * toLinear(c.g) + 0.0722 * toLinear(c.b);
  }

  function contrast(c1, c2) {
    const a = luminance(c1);
    const b = luminance(c2);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  // rgb()/rgba() occurrences inside a computed CSS value (e.g. a gradient).
  function extractColors(str) {
    const out = [];
    if (typeof str !== 'string') return out;
    const re = /rgba?\([^()]*\)/gi;
    let m;
    while ((m = re.exec(str))) out.push({ css: m[0], index: m.index, length: m[0].length });
    return out;
  }

  function replaceColors(str, fn) {
    if (typeof str !== 'string') return str;
    return str.replace(/rgba?\([^()]*\)/gi, (css) => fn(css));
  }

  const api = { extractColors, replaceColors, parse, toCss, rgbToOklch, oklchToRgb, luminance, contrast };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.DPColor = api;
  }
})(typeof self !== 'undefined' ? self : this);
