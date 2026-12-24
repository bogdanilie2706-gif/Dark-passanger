/* Learned color model (exported by model/export.py). Browser: global DPModel. Node: module.exports.
 * Features must match model/features.py exactly (checked by test/model.test.js). */
(function (root) {
  'use strict';

  const PROPS = ['bg', 'text', 'link', 'border'];
  const TAG_BUCKETS = {
    text: ['span', 'p', 'li', 'td', 'th', 'em', 'strong', 'b', 'i', 'small', 'label', 'figcaption', 'dt', 'dd', 'blockquote', 'cite', 'abbr', 'time'],
    code: ['code', 'pre', 'kbd', 'samp', 'var', 'tt'],
    a: ['a'],
    heading: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary', 'caption', 'legend'],
    control: ['button', 'input', 'select', 'textarea', 'option'],
    container: ['div', 'section', 'article', 'main', 'aside', 'nav', 'header', 'footer', 'body', 'html', 'ul', 'ol', 'dl', 'table', 'tbody', 'thead', 'tr', 'form', 'details', 'figure'],
  };
  const TAGS = Object.keys(TAG_BUCKETS).concat(['other']);
  const TAG_OF = {};
  for (const [k, list] of Object.entries(TAG_BUCKETS)) for (const t of list) TAG_OF[t] = k;

  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const enc = (v) => {
    v = Math.min(1, Math.max(0, v));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  };

  /** [r,g,b,...] 0-255 -> [L,a,b] OKLab. */
  function rgbToOklab(c) {
    const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
    const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
    const b2 = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
    // Snap gray float noise to 0 (same as model/features.py) so tree splits agree.
    return [
      0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
      Math.abs(a) < 1e-6 ? 0 : a,
      Math.abs(b2) < 1e-6 ? 0 : b2,
    ];
  }

  /** [L,a,b] -> [r,g,b] 0-255 ints (clamped). */
  function oklabToRgb(lab) {
    const [L, A, B] = lab;
    const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
    const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
    const s = Math.pow(L - 0.0894841775 * A - 1.291485548 * B, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((v) => Math.round(enc(v) * 255));
  }

  function luminance(c) {
    return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  }
  function contrast(c1, c2) {
    const a = luminance(c1), b = luminance(c2);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  /** Page summary from light colors: rows = [{prop, light, ctx:{areaFrac}}]. */
  function sitePalette(rows) {
    let bestBg = null, bestArea = -1;
    const textL = [], chromas = [];
    for (const r of rows) {
      const lab = rgbToOklab(r.light);
      chromas.push(Math.hypot(lab[1], lab[2]));
      if (r.prop === 'bg' && (r.ctx.areaFrac || 0) > bestArea) { bestArea = r.ctx.areaFrac; bestBg = lab; }
      if (r.prop === 'text' || r.prop === 'link') textL.push(lab[0]);
    }
    const median = (a) => {
      const s = a.slice().sort((x, y) => x - y);
      const n = s.length;
      return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
    };
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    return {
      pageL: bestBg ? bestBg[0] : 1.0,
      textL: textL.length ? median(textL) : 0.2,
      chroma: chromas.length ? mean(chromas) : 0,
      chromaticFrac: chromas.length ? chromas.filter((c) => c > 0.05).length / chromas.length : 0,
    };
  }

  /** Feature vector for one {prop, light:[r,g,b,a], ctx} row; order = model/features.py FEATURES. */
  function features(r, pal) {
    const lab = rgbToOklab(r.light);
    const ch = Math.hypot(lab[1], lab[2]);
    const hue = Math.atan2(lab[2], lab[1]);
    const ctx = r.ctx || {};
    const bg = ctx.bgLight || [255, 255, 255, 1];
    const parent = ctx.parentBgLight || bg;
    const bgLab = rgbToOklab(bg);
    const tb = TAG_OF[ctx.tag || ''] || 'other';
    const fs = ctx.fontSize === undefined ? 16 : ctx.fontSize;
    return [
      lab[0], lab[1], lab[2], r.light.length > 3 ? +r.light[3] : 1, ch,
      ch > 1e-4 ? Math.sin(hue) : 0, ch > 1e-4 ? Math.cos(hue) : 0,
      ...PROPS.map((p) => (r.prop === p ? 1 : 0)),
      ...TAGS.map((t) => (tb === t ? 1 : 0)),
      bgLab[0], bgLab[1], bgLab[2], rgbToOklab(parent)[0],
      r.prop !== 'bg' ? contrast(r.light, bg) : contrast(r.light, parent),
      Math.log10(Math.max(ctx.areaFrac || 0, 1e-6)), Math.min(ctx.depth || 0, 40) / 40,
      Math.min(fs, 64) / 16, (ctx.fontWeight === undefined ? 400 : ctx.fontWeight) >= 600 ? 1 : 0,
      ctx.isLink ? 1 : 0, ctx.isButton ? 1 : 0, ctx.isHeading ? 1 : 0, ctx.isInput ? 1 : 0, ctx.hasText ? 1 : 0,
      pal.pageL, pal.textL, pal.chroma, pal.chromaticFrac,
    ];
  }

  // Features are float32 in training; round the same way so thresholds compare identically.
  const f32 = typeof Math.fround === 'function' ? Math.fround : (x) => x;

  // The trees as flat arrays, made once per loaded model. Walking the JSON's 1,200 trees of small arrays row by row took
  // 1.5 ms per row: 1 s of a first visit of sanity.io (4.163).
  const flat = new WeakMap();
  function flatten(model) {
    let f = flat.get(model);
    if (f) return f;
    f = model.outputs.map((o) => {
      const n = o.trees.reduce((sum, t) => sum + t[0].length, 0);
      const out = {
        base: o.base,
        roots: new Int32Array(o.trees.length),
        feature: new Int16Array(n),
        limit: new Float64Array(n), // threshold, or the value of a leaf
        left: new Int32Array(n),
        right: new Int32Array(n),
      };
      let at = 0;
      o.trees.forEach(([feat, thr, l, r, v], k) => {
        out.roots[k] = at;
        for (let j = 0; j < feat.length; j++) {
          const leaf = feat[j] === -1;
          out.feature[at + j] = feat[j];
          out.limit[at + j] = leaf ? v[j] : thr[j];
          out.left[at + j] = leaf ? 0 : at + l[j];
          out.right[at + j] = leaf ? 0 : at + r[j];
        }
        at += feat.length;
      });
      return out;
    });
    flat.set(model, f);
    return f;
  }

  /**
   * Raw model outputs [[L,a,b], ...] for many feature vectors: same numbers as one by one, tree by tree (a tree stays in
   * the processor's cache while all rows go through it). Equal vectors are computed once and share one result array.
   */
  function predictVectors(model, list) {
    const index = new Map();
    const unique = [];
    const which = list.map((x) => {
      const key = x.join();
      let i = index.get(key);
      if (i === undefined) { i = unique.length; index.set(key, i); unique.push(x); }
      return i;
    });
    const width = list.length ? list[0].length : 0;
    const xs = new Float32Array(unique.length * width);
    unique.forEach((x, i) => xs.set(x, i * width));
    const res = unique.map(() => []);
    for (const { base, roots, feature, limit, left, right } of flatten(model)) {
      const acc = new Float64Array(unique.length).fill(base);
      for (let t = 0; t < roots.length; t++) {
        const root = roots[t];
        for (let i = 0, off = 0; i < acc.length; i++, off += width) {
          let j = root;
          let f = feature[j];
          while (f !== -1) {
            j = xs[off + f] <= limit[j] ? left[j] : right[j];
            f = feature[j];
          }
          acc[i] += limit[j];
        }
      }
      for (let i = 0; i < acc.length; i++) res[i].push(acc[i]);
    }
    return which.map((i) => res[i]);
  }

  /** Raw model output [L,a,b] for a feature vector. */
  function predictVector(model, x) {
    return predictVectors(model, [x])[0];
  }

  /** Dark color for one row: returns [r,g,b,a] (alpha kept from the light color). */
  function predict(model, row, pal) {
    const lab = predictVector(model, features(row, pal));
    const rgb = oklabToRgb(lab);
    rgb.push(row.light.length > 3 ? row.light[3] : 1);
    return rgb;
  }

  const api = { PROPS, TAGS, rgbToOklab, oklabToRgb, contrast, sitePalette, features, predictVector, predictVectors, predict };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPModel = api;
})(typeof self !== 'undefined' ? self : this);
