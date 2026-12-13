/* Dark rendering of PDF page canvases (task 7.2). Pure; browser: global DPPdfDark, Node: module.exports.
 * Colors: OKLab lightness is inverted into [PAGE_L, INK_L] (white paper -> dark page, black ink ->
 * light text), hue and chroma are kept (reduced only when out of the sRGB gamut). Images painted by
 * the PDF (photos, scans) are left untouched: their rectangles come from the page's operator list. */
(function (root) {
  'use strict';

  const PAGE_L = 0.21; // white paper -> ~#1b1b1b, like the owner's page-background choice (Q7)
  const INK_L = 0.93; // black ink -> ~#e6e6e6: >= 7:1 on the page

  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const enc = (v) => {
    v = Math.min(1, Math.max(0, v));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  };

  function rgbToOklab(r, g, b) {
    const R = lin(r), G = lin(g), B = lin(b);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }

  // OKLab -> linear sRGB (may be out of [0,1]).
  function oklabToLinear(L, A, B) {
    const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
    const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
    const s = Math.pow(L - 0.0894841775 * A - 1.291485548 * B, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  }

  const inGamut = (v) => v[0] >= -1e-4 && v[0] <= 1.0001 && v[1] >= -1e-4 && v[1] <= 1.0001 && v[2] >= -1e-4 && v[2] <= 1.0001;

  /**
   * [r,g,b] -> dark-page [r,g,b]. Neutral colors (paper, ink, gray fills) get inverted lightness;
   * saturated colors (chart bars, colored headings) keep theirs, clamped to [ACCENT_MIN_L,
   * ACCENT_MAX_L] so they stay readable on the dark page: like accents on the web, designers keep
   * them. Hue is always kept; chroma too unless out of gamut.
   */
  const FULL_CHROMA = 0.1; // chroma from which a color counts as fully saturated
  const TINT_CHROMA = 0.04; // up to here it is a tinted neutral (a pale blue slide, navy ink): inverted (7.20)
  const ACCENT_MIN_L = 0.62;
  const ACCENT_MAX_L = 0.85;
  // `paper` (optional OKLab [L, a, b]): what white paper becomes on this page, e.g. the tone of the
  // page's own dark panels (7.10); neutrals then take its tint in proportion to how light they were.
  const accentWeight = (A, B, tint = TINT_CHROMA) => Math.min(1, Math.max(0, (Math.hypot(A, B) - tint) / (FULL_CHROMA - tint)));
  // Next to designed dark panels with white text, gray headings get closer to white (7.20); the
  // lightest grays (fills, hairlines) keep the plain inversion.
  const liftInk = (x) => (x <= 0.12 ? x : 0.12 + 0.88 * Math.pow((x - 0.12) / 0.88, 0.55));
  // `tinted`: the page itself is a pale tint, see tintedPage.
  function mapColor(r, g, b, paper, tinted = !!paper) {
    let [L, A, B] = rgbToOklab(r, g, b);
    const Lc = Math.min(1, Math.max(0, L));
    const pageL = paper ? paper[0] : PAGE_L;
    const inv = pageL + (INK_L - pageL) * (paper ? liftInk(1 - Lc) : 1 - Lc);
    const w = accentWeight(A, B, tinted ? TINT_CHROMA : 0);
    if (paper) {
      A += (1 - w) * Lc * paper[1];
      B += (1 - w) * Lc * paper[2];
    }
    const keep = Math.min(ACCENT_MAX_L, Math.max(ACCENT_MIN_L, Lc));
    const L2 = (1 - w) * inv + w * keep;
    let k = 1;
    let v = oklabToLinear(L2, A, B);
    if (!inGamut(v)) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(oklabToLinear(L2, A * mid, B * mid))) lo = mid;
        else hi = mid;
      }
      k = lo;
      v = oklabToLinear(L2, A * k, B * k);
    }
    return [Math.round(enc(v[0]) * 255), Math.round(enc(v[1]) * 255), Math.round(enc(v[2]) * 255)];
  }

  const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];

  function boxOf(m, x0, y0, x1, y1) {
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  /**
   * Rectangles [x0,y0,x1,y1] in PDF user space covered by images, from a PDF.js operator list
   * ({fnArray, argsArray}) and its OPS table. Image masks (stencils painted with the fill color,
   * e.g. icons) are not images: they get the color mapping like text.
   */
  function imageRects(opList, OPS) {
    const rects = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        if (args && Array.isArray(args[0]) && args[0].length === 6) ctm = mul(ctm, args[0]);
        else if (args && args[0] && args[0].length === 6) ctm = mul(ctm, Array.from(args[0]));
      } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) rects.push(boxOf(ctm, 0, 0, 1, 1));
      else if (fn === OPS.paintImageXObjectRepeat && args) {
        const [, sx, sy, pos] = args;
        for (let j = 0; pos && j + 1 < pos.length; j += 2) {
          rects.push(boxOf(mul(ctm, [sx, 0, 0, sy, pos[j], pos[j + 1]]), 0, 0, 1, 1));
        }
      }
    }
    return rects;
  }

  /**
   * Rectangles in PDF user space painted by smooth shadings (`sh`, gradients), from the clip path
   * built just before them (PDF.js constructPath carries the path's [minX,minY,maxX,maxY]).
   * A designer's dark gradient panel (JBL quick start guide) must stay dark like a photo (7.9);
   * the viewer keeps only the ones that are already dark, see meanL.
   */
  function shadingRects(opList, OPS) {
    const rects = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    let clip = null;
    const stack = [];
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) stack.push([ctm, clip]);
      else if (fn === OPS.restore) [ctm, clip] = stack.pop() || [ctm, clip];
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([ctm, clip]);
        if (args && args[0] && args[0].length === 6) ctm = mul(ctm, Array.from(args[0]));
      } else if (fn === OPS.paintFormXObjectEnd) [ctm, clip] = stack.pop() || [ctm, clip];
      else if (fn === OPS.constructPath && args) {
        const mm = args[2];
        if (mm && mm.length === 4 && Number.isFinite(mm[0])) clip = boxOf(ctm, mm[0], mm[1], mm[2], mm[3]);
      } else if (fn === OPS.shadingFill && clip) rects.push(clip.slice());
    }
    return rects;
  }

  /**
   * Rectangles in PDF user space painted by filled paths (PDF.js 4+ constructPath carries the paint
   * op first and the path's [minX,minY,maxX,maxY] last). A designed slide's full-bleed dark fill
   * (deep blue title slide) must stay dark like a dark gradient panel (7.12); the viewer keeps only
   * big ones that are already, and uniformly, dark (see darkShare).
   */
  function fillRects(opList, OPS) {
    const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter((v) => v !== undefined));
    const rects = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        if (args && args[0] && args[0].length === 6) ctm = mul(ctm, Array.from(args[0]));
      } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
      else if (fn === OPS.constructPath && args && FILLS.has(args[0])) {
        const mm = args[2];
        if (mm && mm.length === 4 && Number.isFinite(mm[0])) rects.push(boxOf(ctm, mm[0], mm[1], mm[2], mm[3]));
      }
    }
    return rects;
  }

  /** Share of a pixel box's samples (~40x40 grid) whose OKLab L is below `maxL`. */
  function darkShare(data, w, h, box, maxL) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 <= x0 || y1 <= y0) return 0;
    const sx = Math.max(1, Math.floor((x1 - x0) / 40));
    const sy = Math.max(1, Math.floor((y1 - y0) / 40));
    let dark = 0;
    let n = 0;
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        if (rgbToOklab(data[i], data[i + 1], data[i + 2])[0] < maxL) dark++;
        n++;
      }
    }
    return n ? dark / n : 0;
  }

  /**
   * A designed colored panel holding light text (a green callout with white text on a slide, 7.13):
   * mostly one saturated mid-tone color (OKLab L 0.4-0.8, chroma >= 0.08) plus some near-white
   * pixels. Darkening would turn its white text dark on the lightened color; it stays as designed.
   */
  function isLightTextPanel(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 - x0 < 8 || y1 - y0 < 8) return false;
    const sx = Math.max(1, Math.floor((x1 - x0) / 80));
    const sy = Math.max(1, Math.floor((y1 - y0) / 80));
    const labs = [];
    const bins = new Map();
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        const lab = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        labs.push(lab);
        const k = Math.round(lab[0] * 20) + ',' + Math.round(lab[1] * 30) + ',' + Math.round(lab[2] * 30);
        bins.set(k, (bins.get(k) || 0) + 1);
      }
    }
    let topK = null;
    let topN = 0;
    for (const [k, n] of bins) if (n > topN) { topN = n; topK = k; }
    if (topN < 0.6 * labs.length) return false;
    const fill = labs.filter((l) => Math.round(l[0] * 20) + ',' + Math.round(l[1] * 30) + ',' + Math.round(l[2] * 30) === topK);
    const L = fill.reduce((s, l) => s + l[0], 0) / fill.length;
    const C = fill.reduce((s, l) => s + Math.hypot(l[1], l[2]), 0) / fill.length;
    if (L < 0.4 || L > 0.8 || C < 0.08) return false;
    // The box is the panel itself, not just the bounds of an arrow crossing one (7.20): its edges
    // have the panel color.
    const A = fill.reduce((q, l) => q + l[1], 0) / fill.length;
    const B = fill.reduce((q, l) => q + l[2], 0) / fill.length;
    let same = 0;
    const steps = 20;
    for (let k = 0; k < steps; k++) {
      const x = x0 + 2 + Math.round(((x1 - x0 - 5) * (k + 0.5)) / steps);
      const y = y0 + 2 + Math.round(((y1 - y0 - 5) * (k + 0.5)) / steps);
      for (const [px, py] of [[x, y0 + 2], [x, y1 - 3], [x0 + 2, y], [x1 - 3, y]]) {
        const i = (py * w + px) * 4;
        const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        if (Math.hypot(o[0] - L, o[1] - A, o[2] - B) < 0.06) same++;
      }
    }
    if (same < 0.75 * 4 * steps) return false;
    const light = labs.filter((l) => l[0] >= 0.85 && Math.hypot(l[1], l[2]) < 0.04).length / labs.length;
    return light >= 0.005 && light <= 0.4;
  }

  /** Mean OKLab L of the RGBA pixels in a pixel box [x0,y0,x1,y1], sampled on a ~40x40 grid. */
  function meanL(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 <= x0 || y1 <= y0) return 1;
    const sx = Math.max(1, Math.floor((x1 - x0) / 40));
    const sy = Math.max(1, Math.floor((y1 - y0) / 40));
    let sum = 0;
    let n = 0;
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        sum += rgbToOklab(data[i], data[i + 1], data[i + 2])[0];
        n++;
      }
    }
    return n ? sum / n : 1;
  }

  /**
   * Darken RGBA pixels in place, skipping `skip` rectangles in pixel space ([x0,y0,x1,y1]).
   * Returns the number of distinct colors mapped (cache size).
   */
  /** Mean OKLab [L, a, b] of a pixel box (sampled on a ~40x40 grid). */
  function meanLab(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 <= x0 || y1 <= y0) return null;
    const sx = Math.max(1, Math.floor((x1 - x0) / 40));
    const sy = Math.max(1, Math.floor((y1 - y0) / 40));
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        sum[0] += o[0]; sum[1] += o[1]; sum[2] += o[2];
        n++;
      }
    }
    return n ? sum.map((v) => v / n) : null;
  }

  /**
   * Is this image box a flat graphic on white paper (logo, icon, diagram), not a photo? (7.11, owner:
   * the Java logo and a diagram stayed white boxes.) Border mostly near-white, few distinct colors.
   * Such images are darkened like the page: the white becomes the dark page, colors keep their hue.
   */
  const FLAT_EDGE_WHITE = 0.75; // slide images often run under a title or another logo (7.20)
  const FLAT_TOP_BINS = 8;
  const FLAT_TOP_SHARE = 0.85;
  const FLAT_SMOOTH_SHARE = 0.6; // or: most colored samples equal their neighbors (a drawing with many flat colors, 7.20)
  function isFlatGraphic(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 - x0 < 8 || y1 - y0 < 8) return false;
    const white = (i) => data[i] >= 235 && data[i + 1] >= 235 && data[i + 2] >= 235;
    let edge = 0;
    let edgeWhite = 0;
    const steps = 60;
    for (let k = 0; k <= steps; k++) {
      const x = Math.min(x1 - 1, x0 + Math.round(((x1 - 1 - x0) * k) / steps));
      const y = Math.min(y1 - 1, y0 + Math.round(((y1 - 1 - y0) * k) / steps));
      for (const [px, py] of [[x, y0], [x, y1 - 1], [x0, y], [x1 - 1, y]]) {
        edge++;
        if (white((py * w + px) * 4)) edgeWhite++;
      }
    }
    const whiteEdge = edgeWhite / edge;
    // A few flat colors (plus JPEG noise and anti-aliased edges) cover almost every sample.
    const bins = new Map();
    let n = 0;
    let colored = 0;
    let smooth = 0; // colored samples equal to both next neighbors
    let half = 0; // ... to at least one
    let whites = 0;
    let whiteSmooth = 0;
    let sumL = 0;
    const near = (i, j) => Math.abs(data[i] - data[j]) <= 2 && Math.abs(data[i + 1] - data[j + 1]) <= 2 && Math.abs(data[i + 2] - data[j + 2]) <= 2;
    const sx = Math.max(1, Math.floor((x1 - x0) / 48));
    const sy = Math.max(1, Math.floor((y1 - y0) / 48));
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
        bins.set(k, (bins.get(k) || 0) + 1);
        n++;
        sumL += data[i] * 0.3 + data[i + 1] * 0.6 + data[i + 2] * 0.1;
        const h1 = x + 1 >= x1 || near(i, i + 4);
        const v1 = y + 1 >= y1 || near(i, i + w * 4);
        if (white(i)) {
          whites++;
          if (h1 && v1) whiteSmooth++;
        } else {
          colored++;
          if (h1 && v1) smooth++;
          if (h1 || v1) half++;
        }
      }
    }
    const top = [...bins.values()].sort((a, b) => b - a).slice(0, FLAT_TOP_BINS).reduce((a, b) => a + b, 0);
    if (!n) return false;
    const topShare = top / n;
    // Thin lines on see-through paper (a slide's connector arrows): what shows is the slide itself.
    if (topShare >= FLAT_TOP_SHARE && (smooth + whiteSmooth) / n >= 0.8 && sumL / n > 110) return true;
    if (whiteEdge < FLAT_EDGE_WHITE) return false;
    if (topShare >= FLAT_TOP_SHARE || smooth >= FLAT_SMOOTH_SHARE * colored) return true;
    // Detailed diagrams on white: mostly paper, the rest partly flat or few colors.
    const paperShare = whites / n;
    return whiteEdge >= 0.9 && ((paperShare >= 0.6 && half >= 0.5 * colored) || (paperShare >= 0.75 && topShare >= 0.8));
  }

  /**
   * Ink on a colored shape (black labels on a pastel circle, 7.20): the shape keeps its light color,
   * so its dark ink must stay dark too. Marks CELL-px cells whose surroundings (5x5 cells) are
   * mostly accent color and hardly any paper; `l` is the mean accent lightness there.
   */
  const CELL = 8;
  function accentCells(data, w, h) {
    const cw = Math.ceil(w / CELL);
    const ch = Math.ceil(h / CELL);
    const n = new Uint16Array(cw * ch);
    const acc = new Uint16Array(cw * ch);
    const pap = new Uint16Array(cw * ch);
    const ink = new Uint16Array(cw * ch);
    const sumL = new Float32Array(cw * ch);
    const sumA = new Float32Array(cw * ch);
    const sumB = new Float32Array(cw * ch);
    let total = 0;
    for (let y = 1; y < h; y += 2) {
      for (let x = 1; x < w; x += 2) {
        const i = (y * w + x) * 4;
        const c = Math.floor(y / CELL) * cw + Math.floor(x / CELL);
        n[c]++;
        const hi = Math.max(data[i], data[i + 1], data[i + 2]);
        if (hi < 100) { ink[c]++; continue; }
        if (hi - Math.min(data[i], data[i + 1], data[i + 2]) < 20) { pap[c]++; continue; }
        const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        // Colored and still light after the mapping (see mapColor): its labels must be dark.
        const aw = accentWeight(o[1], o[2]);
        const after = (1 - aw) * (PAGE_L + (INK_L - PAGE_L) * (1 - Math.min(1, o[0]))) + aw * Math.min(ACCENT_MAX_L, Math.max(ACCENT_MIN_L, o[0]));
        if (aw > 0.3 && o[0] >= 0.42 && after >= 0.55) { acc[c]++; sumL[c] += o[0]; sumA[c] += o[1]; sumB[c] += o[2]; total++; } else if (o[0] > 0.85) pap[c]++;
      }
    }
    if (total < 50) return null;
    const out = new Float32Array(cw * ch);
    const outA = new Float32Array(cw * ch);
    const outB = new Float32Array(cw * ch);
    for (let cy = 0; cy < ch; cy++) {
      for (let cx = 0; cx < cw; cx++) {
        let a = 0, p = 0, t = 0, l = 0, k = 0, ma = 0, mb = 0;
        for (let yy = Math.max(0, cy - 2); yy <= Math.min(ch - 1, cy + 2); yy++) {
          for (let xx = Math.max(0, cx - 2); xx <= Math.min(cw - 1, cx + 2); xx++) {
            const c = yy * cw + xx;
            a += acc[c]; p += pap[c]; t += n[c]; l += sumL[c]; k += ink[c]; ma += sumA[c]; mb += sumB[c];
          }
        }
        if (k && a >= 0.15 * t && a >= 4 * p) {
          const c = cy * cw + cx;
          out[c] = l / a;
          outA[c] = ma / a;
          outB[c] = mb / a;
        }
      }
    }
    return { cw, l: out, a: outA, b: outB };
  }

  // Dark ink or its soft edge; not a neighboring colored shape or a light gray box.
  function isInk(o, accentL, accentA, accentB, flat) {
    if (o[0] >= accentL - 0.03) return false;
    const w = accentWeight(o[1], o[2]);
    return w < 0.95 ? w >= 0.3 || o[0] <= 0.6
      : o[0] >= ACCENT_MIN_L || (!flat() && (o[1] * accentA + o[2] * accentB) >= 0.97 * Math.hypot(o[1], o[2]) * Math.hypot(accentA, accentB)); // same hue, not a flat fill: a soft edge
  }

  /** Is the page's most common color a pale tint (a light blue slide)? Then tints are neutrals (7.20). */
  function tintedPage(data, w, h) {
    const bins = new Map();
    let n = 0;
    const sx = Math.max(1, Math.floor(w / 60));
    const sy = Math.max(1, Math.floor(h / 60));
    for (let y = 0; y < h; y += sy) {
      for (let x = 0; x < w; x += sx) {
        const i = (y * w + x) * 4;
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        bins.set(key, (bins.get(key) || 0) + 1);
        n++;
      }
    }
    let top = 0;
    let most = 0;
    for (const [k, c] of bins) if (c > most) { most = c; top = k; }
    const o = rgbToOklab(top >> 16, (top >> 8) & 255, top & 255);
    const C = Math.hypot(o[1], o[2]);
    return most >= 0.3 * n && o[0] > 0.85 && C >= 0.006 && C < FULL_CHROMA;
  }

  function darkenPixels(data, w, h, skip = [], paper) {
    const tinted = !!paper || tintedPage(data, w, h);
    const cache = new Map();
    const cells = accentCells(data, w, h);
    const src = cells ? data.slice() : null; // the page before mapping, to look at neighbors
    const alike = (i, j) => Math.abs(src[i] - src[j]) + Math.abs(src[i + 1] - src[j + 1]) + Math.abs(src[i + 2] - src[j + 2]) <= 24;
    const flatAt = (x, y, i) => (x < 1 || alike(i, i - 4)) && (x + 1 >= w || alike(i, i + 4)) && (y < 1 || alike(i, i - w * 4)) && (y + 1 >= h || alike(i, i + w * 4));
    const boxes = skip.map((r) => [Math.max(0, Math.floor(r[0])), Math.max(0, Math.floor(r[1])), Math.min(w, Math.ceil(r[2])), Math.min(h, Math.ceil(r[3]))])
      .filter((r) => r[2] > r[0] && r[3] > r[1]);
    for (let y = 0; y < h; y++) {
      const rowBoxes = boxes.filter((b) => y >= b[1] && y < b[3]);
      for (let x = 0; x < w; x++) {
        if (rowBoxes.length && rowBoxes.some((b) => x >= b[0] && x < b[2])) continue;
        const i = (y * w + x) * 4;
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        const cell = cells ? Math.floor(y / CELL) * cells.cw + Math.floor(x / CELL) : 0;
        const accentL = cells ? cells.l[cell] : 0;
        // Darker than the shape under it: its ink (and the ink's soft edges), kept as designed.
        if (accentL && isInk(rgbToOklab(data[i], data[i + 1], data[i + 2]), accentL, cells.a[cell], cells.b[cell], () => flatAt(x, y, i))) continue;
        let out = cache.get(key);
        if (!out) {
          out = mapColor(data[i], data[i + 1], data[i + 2], paper, tinted);
          if (cache.size < 200000) cache.set(key, out);
        }
        data[i] = out[0];
        data[i + 1] = out[1];
        data[i + 2] = out[2];
      }
    }
    return cache.size;
  }

  /**
   * The paper tone of a page whose design has dark panels or dark slides: their hue, never lighter
   * than TONE_MAX_L so light slides look like the dark ones (7.20). `lab`: their mean color.
   */
  const TONE_MAX_L = 0.22;
  function paperTone(lab) {
    const L = Math.min(TONE_MAX_L, Math.max(PAGE_L - 0.05, lab[0]));
    const k = Math.min(1, L / Math.max(0.01, lab[0])); // less colorful when darkened
    return [L, lab[1] * k, lab[2] * k];
  }

  /** Mean OKLab of the pixels darker than `maxL` (a dark slide's background without its text). */
  function darkLab(data, w, h, maxL) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < w * h * 4; i += 4) {
      const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
      if (o[0] >= maxL) continue;
      sum[0] += o[0]; sum[1] += o[1]; sum[2] += o[2];
      n++;
    }
    return n ? sum.map((v) => v / n) : [0, 0, 0];
  }

  const api = { PAGE_L, INK_L, TONE_MAX_L, darkLab, paperTone, mapColor, imageRects, shadingRects, fillRects, darkShare, isLightTextPanel, meanL, meanLab, isFlatGraphic, darkenPixels, rgbToOklab };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPPdfDark = api;
})(typeof self !== 'undefined' ? self : this);
