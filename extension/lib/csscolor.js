/* Modern CSS color functions -> sRGB. Browser: global DPCssColor. Node: module.exports.
 * Handles oklch(), oklab(), lab(), lch(), color(srgb | srgb-linear | display-p3 ...), as reported by getComputedStyle.
 * Out of gamut: oklch/oklab reduce chroma (binary search, keeps hue and lightness); lab/lch/color() clamp channels.
 * `none` = 0. Percentages follow CSS (oklab/oklch L 100% = 1, C/a/b 100% = 0.4; lab L 100% = 100, a/b 100% = 125,
 * lch C 100% = 150; color() channels 100% = 1; alpha 100% = 1).
 * collector/css-color.js is an ES-module copy of this math; collector/test/css-color-parity.test.js keeps them equal. */
(function (root) {
  'use strict';

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const toLin = (s) => (s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4));
  const fromLin = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  const mul = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

  const D50_TO_D65 = [
    [0.9554734527042182, -0.023098536874261423, 0.0632593086610217],
    [-0.028369706963208136, 1.0099954580058226, 0.021041398966943008],
    [0.012314001688319899, -0.020507696433477912, 1.3303659366080753],
  ];
  const XYZ_TO_SRGB = [
    [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
    [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
    [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
  ];
  const P3_TO_XYZ = [
    [0.4865709486482162, 0.26566769316909306, 0.1982172852343625],
    [0.2289745640697488, 0.6917385218365064, 0.079286914093745],
    [0, 0.04511338185890264, 1.043944368900976],
  ];
  const D50_WHITE = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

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
  const to255 = (lin) => lin.map((v) => clamp(Math.round(fromLin(clamp(v, 0, 1)) * 255), 0, 255));

  // {l 0-1, c, h deg} -> {r,g,b} ints, chroma reduced until inside sRGB.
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
    const out = to255(lin);
    return { r: out[0], g: out[1], b: out[2] };
  }

  function labToLinearSrgb(L, a, b) {
    const e = 216 / 24389;
    const k = 24389 / 27;
    const fy = (L + 16) / 116;
    const fx = fy + a / 500;
    const fz = fy - b / 200;
    const x = fx ** 3 > e ? fx ** 3 : (116 * fx - 16) / k;
    const y = L > k * e ? fy ** 3 : L / k;
    const z = fz ** 3 > e ? fz ** 3 : (116 * fz - 16) / k;
    const d50 = [x * D50_WHITE[0], y * D50_WHITE[1], z * D50_WHITE[2]];
    return mul(XYZ_TO_SRGB, mul(D50_TO_D65, d50));
  }

  // One component: number, percentage (of `ref`), `none`, or hue with unit. null if invalid.
  function comp(tok, ref, hue) {
    if (tok === 'none') return 0;
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/.exec(tok);
    if (!m) return null;
    const v = parseFloat(m[1]);
    const u = m[2];
    if (hue) {
      if (u === '%') return null;
      if (u === 'turn') return v * 360;
      if (u === 'rad') return (v * 180) / Math.PI;
      if (u === 'grad') return v * 0.9;
      return v;
    }
    if (u === '%') return (v * ref) / 100;
    return u ? null : v;
  }

  /** Computed color string -> [r,g,b,a] (ints 0-255, alpha 0-1 rounded to 3 decimals) or null. */
  function parse(str) {
    if (typeof str !== 'string') return null;
    const s = str.trim().toLowerCase();
    const m = /^(oklch|oklab|lab|lch|color)\(\s*([^()]*)\)$/.exec(s);
    if (!m) return null;
    const fn = m[1];
    const parts = m[2].split('/');
    if (parts.length > 2) return null;
    const t = parts[0].split(/\s+/).filter(Boolean);
    let space = null;
    if (fn === 'color') space = t.shift();
    if (t.length !== 3) return null;
    let alpha = 1;
    if (parts.length === 2) {
      const at = parts[1].trim();
      if (!at || /\s/.test(at)) return null;
      alpha = comp(at, 1, false);
      if (alpha === null) return null;
    }
    let rgb;
    if (fn === 'oklch' || fn === 'oklab') {
      const l = comp(t[0], 1);
      const x = comp(t[1], 0.4);
      const y = comp(t[2], fn === 'oklch' ? 0 : 0.4, fn === 'oklch');
      if (l === null || x === null || y === null) return null;
      if (fn === 'oklch') rgb = oklchToRgb({ l, c: x, h: y }); // L C H
      else rgb = oklchToRgb({ l, c: Math.hypot(x, y), h: (Math.atan2(y, x) * 180) / Math.PI }); // L a b
      rgb = [rgb.r, rgb.g, rgb.b];
    } else if (fn === 'lab' || fn === 'lch') {
      const L = comp(t[0], 100);
      if (L === null) return null;
      let a;
      let b;
      if (fn === 'lab') {
        a = comp(t[1], 125);
        b = comp(t[2], 125);
      } else {
        const c = comp(t[1], 150);
        const h = comp(t[2], 0, true);
        if (c === null || h === null) return null;
        a = c * Math.cos((h * Math.PI) / 180);
        b = c * Math.sin((h * Math.PI) / 180);
      }
      if (a === null || b === null) return null;
      rgb = to255(labToLinearSrgb(clamp(L, 0, 100), a, b));
    } else {
      const v = t.map((x) => comp(x, 1));
      if (v.some((x) => x === null)) return null;
      if (space === 'srgb') rgb = v.map((x) => clamp(Math.round(x * 255), 0, 255));
      else if (space === 'srgb-linear') rgb = to255(v);
      else if (space === 'display-p3') rgb = to255(mul(XYZ_TO_SRGB, mul(P3_TO_XYZ, v.map((x) => (x < 0 ? -toLin(-x) : toLin(x))))));
      else return null;
    }
    return [rgb[0], rgb[1], rgb[2], clamp(Math.round(alpha * 1000) / 1000, 0, 1)];
  }

  // Matches any modern color function (no nested parens) inside a longer value such as a gradient.
  const FN_SOURCE = '(?:oklch|oklab|lab|lch|color)\\([^()]*\\)';

  const api = { parse, oklchToRgb, FN_SOURCE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPCssColor = api;
})(typeof self !== 'undefined' ? self : this);
