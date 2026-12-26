/* Learned theme: collect rows from the live page, build a per-site mapping, map colors.
 * Browser: global DPTheme. Node: module.exports. Only colors and numbers are collected, never text. */
(function (root) {
  'use strict';

  const inNode = typeof module !== 'undefined' && module.exports;
  const CSS = inNode ? require('./csscolor.js') : root.DPCssColor;
  const M = inNode ? require('./model.js') : root.DPModel;

  const CHROMA_ACCENT = 0.04;
  const DEFAULT_WEIGHT = 'textCap'; // eval: site-mean dE 11.82 (uniform) -> 10.67 (area); text rows capped (4.86), see DECISIONS.md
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
    return CSS.parse(s); // oklch(), oklab(), lab(), lch(), color(...) or null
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

  // Bump when buildMapping's logic changes, so cached per-site mappings are rebuilt (like a new model).
  const KEEP_DARK_BG_L = 0.4;
  // See-through neutral boxes (labels on photos, frosted bars; 4.128): designers make the light ones dark
  // (45 sites: median L 0.20, p90 0.34) and leave the dark ones alone (19 sites: median change 0); a middle
  // gray (0.42-0.75) is 2% / 0% of them, but it is what averaging those two habits predicts.
  const GLASS = { minA: 0.5, darkMax: 0.5, lightMin: 0.8, maxL: 0.3 };
  const ACCENT_MIN_L = 0.4; // below: kept as dark bg
  const ACCENT_MAX_L = 0.8; // above: pastel surfaces, mapped like light ones
  const ACCENT_BAR_AREA = 0.005;
  const ACCENT_DARKEN = 0.08;
  const ACCENT_FLOOR_L = 0.32;
  // An accent surface is never darkened by more than this (4.50, owner twice on Django's
  // 'Documentation' band, light L 0.71: the model put it at 0.40 and the bar step at the floor 0.32;
  // Django's own dark theme keeps it at 0.53, Dark Reader at 0.57).
  const ACCENT_MAX_DROP = 0.2;
  const BRIGHT_BAR_L = 0.45; // bright saturated bars above ACCENT_MAX_L end here (4.108)
  const BRIGHT_BAR_TRIGGER = 0.65; // ...when the model left them this light (mailchimp's yellow at 0.6 was approved)
  const ACCENT_MIN_C = 0.09; // muted decorative tints (joshwcomeau clouds/footer, C ~0.07) are not accents
  const MAPPING_REV = 19; // 19: a colored bar with white text gets dark enough for the text to stay white; 18: see-through neutral boxes are dark, never a middle gray (4.128); 17: a neutral near-black bg covering a viewport sets the page shade (4.107); 16: bright saturated bars take a deep shade (4.108); 15: text/link/border rows weighted by area capped at 0.01 (4.86); 14: page takes the site's own tinted near-black (4.70); 13: site tint on neutral dark surfaces (4.52); 12: accent surfaces drop at most 0.2 L (4.50); 11: page canvas capped at target + 0.02 (4.45); 10: smaller layout separation step (4.33); 2: page canvas surface + layout separation (4.9); 3: big-surface prior (5.1f); 4: rows read with transitions frozen (4.20); 5: dark bgs kept (4.22); 6: accent surfaces darker (4.24); 7: gray borders (4.25); 8: border cap dropped (eval: border ΔE 17.0 -> 22.0), muted tints not accents (4.23); 9: page surfaces target L 0.21 (Q7)
  const mappingVersion = (model) => model.version + '/m' + MAPPING_REV;

  /** Predict dark colors for all rows and reduce them to one rgb per (prop, light color). */
  // How rows using the same light color are combined: 'uniform' (plain mean), 'area' (big surfaces
  // dominate, e.g. a page background over small inputs of the same color), 'sqrtArea' (in between).
  const WEIGHTS = {
    uniform: () => 1,
    area: (r) => Math.max((r.ctx && r.ctx.areaFrac) || 0, 1e-4),
    sqrtArea: (r) => Math.sqrt(Math.max((r.ctx && r.ctx.areaFrac) || 0, 1e-4)),
    textCap: (r) => Math.max(Math.min((r.ctx && r.ctx.areaFrac) || 0, r.prop === 'bg' ? Infinity : TEXT_WEIGHT_CAP), 1e-4),
  };
  // 4.86: text, link and border rows count by area only up to this share of the viewport. A heading's
  // box can be ten times bigger in one layout than in another (mailchimp: five h3 at 0.029 vs 0.003
  // depending on when the page was read), and with plain area weights those few boxes decided the
  // color of all the site's body text (rgb 210 vs 189; now 214 vs 206). 0.01 keeps ordinary
  // headings at full weight (0.003 dimmed mozilla.org's h1 from 161 to 132). Hold-out (26 sites):
  // text dE 8.19 -> 8.09, border 17.03 -> 16.69, site-mean 10.32 (caps 0.001-0.03 all within 0.03).
  const TEXT_WEIGHT_CAP = 0.01;

  // Big light surfaces (page and content backgrounds, 5.1f): the model's lightness for them varies a
  // lot between sites, while designers keep them in a narrow band. Shrink toward the band's center:
  // L = target + keep * (L - target). null = off. target = median dark L of designers' surfaces
  // covering >= half the viewport in the training data (0.223); owner (Q7 c): 0.21 ≈ #1b1b1b. keep 0.3 (not 0) so the model still
  // moves the shade per site (owner decision); minArea 0.1 was best of 0.1/0.3/0.5 on the hold-out
  // set: "bg by area" 9.25 -> 8.21, site-mean dE 10.44 -> 10.34 (see DECISIONS.md, 2026-12-10).
  const BIG = { minArea: 0.1, lightMin: 0.85, target: 0.21, keep: 0.3 };
  // The page canvas itself is held at most this far above the target (4.45, owner on tailwindcss.com:
  // "could be darker still"; its white page and white cards share one color, which the model put at
  // L 0.41, and the prior's keep 0.3 left the page at 0.27).
  const CANVAS_MAX_DL = 0.02;

  /**
   * Pure: keys of the colored bars whose text is white on the light page, with no dark text on them. Where the
   * bar's new color is a middle tone, white misses 4.5:1 and the text turned black (sport.ro's green menu row).
   */
  function whiteTextBars(rows) {
    const white = new Set();
    const dark = new Set();
    for (const r of rows) {
      if ((r.prop !== 'text' && r.prop !== 'link') || !r.ctx || !r.ctx.bgLight) continue;
      const o = M.rgbToOklab(r.light);
      const k = keyOf('bg', r.ctx.bgLight);
      if (o[0] >= 0.95 && Math.hypot(o[1], o[2]) < 0.03) white.add(k);
      else if (o[0] < 0.6) dark.add(k);
    }
    for (const k of dark) white.delete(k);
    return white;
  }

  function buildMapping(model, rows, opts = {}) {
    const weightOf = WEIGHTS[opts.weight || DEFAULT_WEIGHT];
    const pal = M.sitePalette(rows);
    const acc = new Map();
    const lightOf = new Map();
    const labs = M.predictVectors(model, rows.map((row) => M.features(row, pal)));
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const lab = labs[i];
      const k = keyOf(row.prop, row.light);
      const w = weightOf(row);
      let e = acc.get(k);
      if (!e) { e = [0, 0, 0, 0]; acc.set(k, e); lightOf.set(k, row.light); }
      e[0] += w * lab[0]; e[1] += w * lab[1]; e[2] += w * lab[2]; e[3] += w;
    }
    // The page canvas (html/body bg, or white when both are transparent) is not a row when body has
    // no opaque bg of its own: its color was then mapped by the baseline or by small elements of the
    // same color (HN: white inputs -> near-black page). Add it as one full-viewport surface (4.9).
    const canvas = opts.canvas === false ? null : pageCanvasRow(rows);
    if (canvas) {
      const k = keyOf('bg', canvas.light);
      const body = rows.some((r) => r.prop === 'bg' && r.ctx && r.ctx.depth === 0 && keyOf('bg', r.light) === k);
      if (!body) {
        const lab = M.predictVector(model, M.features(canvas, pal));
        const w = weightOf(canvas);
        let e = acc.get(k);
        if (!e) { e = [0, 0, 0, 0]; acc.set(k, e); lightOf.set(k, canvas.light); }
        e[0] += w * lab[0]; e[1] += w * lab[1]; e[2] += w * lab[2]; e[3] += w;
      }
    }
    // Biggest surface per color (viewport fractions), for the big-surface prior below.
    const bigArea = new Map();
    for (const r of rows) {
      if (r.prop !== 'bg' || !r.ctx) continue;
      const k = keyOf('bg', r.light);
      bigArea.set(k, Math.max(bigArea.get(k) || 0, r.ctx.areaFrac || 0));
    }
    if (canvas) bigArea.set(keyOf('bg', canvas.light), Math.max(bigArea.get(keyOf('bg', canvas.light)) || 0, 1));
    const canvasKey = canvas ? keyOf('bg', canvas.light) : null;
    const big = opts.big === undefined ? BIG : opts.big;
    const whiteBars = whiteTextBars(rows);
    const mapping = {};
    for (const [k, e] of acc) {
      let L = e[0] / e[3];
      let a = e[1] / e[3];
      let b = e[2] / e[3];
      const ll = M.rgbToOklab(lightOf.get(k));
      const lc = Math.hypot(ll[1], ll[2]);
      // Already-dark backgrounds keep their color (4.22): designers left 70-84% of light-theme
      // backgrounds with L < 0.4 unchanged (86% of big ones), e.g. Django's dark-green top bar.
      const c = lightOf.get(k);
      const glass = k.startsWith('bg|') && c[3] >= GLASS.minA && c[3] < 1 && lc <= CHROMA_ACCENT;
      if (k.startsWith('bg|') && ll[0] < (glass ? GLASS.darkMax : KEEP_DARK_BG_L) && opts.keepDark !== false) {
        mapping[k] = [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])];
        continue;
      }
      if (glass && ll[0] >= GLASS.lightMin) L = Math.min(L, GLASS.maxL);
      if (big && (bigArea.get(k) || 0) >= big.minArea && ll[0] >= big.lightMin) {
        const L2 = big.target + big.keep * (L - big.target);
        // A lifted near-black keeps an invisible tint that becomes visible (HN: rgb(25,14,13)):
        // like separateSurfaces, take hue and at most the chroma of the light color.
        if (L2 > L && lc <= CHROMA_ACCENT) {
          const C = Math.min(Math.hypot(a, b), lc);
          a = C * Math.cos(Math.atan2(ll[2], ll[1]));
          b = C * Math.sin(Math.atan2(ll[2], ll[1]));
        }
        L = L2;
        if (canvasKey === k) L = Math.min(L, big.target + CANVAS_MAX_DL);
      }
      if (lc > CHROMA_ACCENT) {
        // Accent surfaces (4.24, owner: bars on HN, simonwillison, gnu.org, Moodle too bright):
        // never lighter than in the light theme (designers' median change is 0), and bars or
        // buttons (>= 0.5% of the viewport) a bit darker; text on them gets its contrast fix.
        if (k.startsWith('bg|') && lc >= ACCENT_MIN_C && ll[0] >= ACCENT_MIN_L && ll[0] < ACCENT_MAX_L && opts.accentDarken !== false) {
          const area = bigArea.get(k) || 0;
          let La = Math.min(L, ll[0]);
          if (area >= ACCENT_BAR_AREA) La = Math.max(ACCENT_FLOOR_L, La - ACCENT_DARKEN);
          L = Math.max(La, ll[0] - ACCENT_MAX_DROP);
          if (area >= ACCENT_BAR_AREA && whiteBars.has(k)) {
            const h = Math.atan2(ll[2], ll[1]);
            for (let l = L; l >= ll[0] - ACCENT_MAX_DROP - 1e-9; l -= 0.01) {
              if (M.contrast(oklchClamp(l, lc, h), [245, 247, 250]) >= MIN_CONTRAST + 0.1) { L = l; break; }
            }
          }
        } else if (k.startsWith('bg|') && lc >= ACCENT_MIN_C && ll[0] >= ACCENT_MAX_L && opts.accentDarken !== false
          && (bigArea.get(k) || 0) >= ACCENT_BAR_AREA && L > BRIGHT_BAR_TRIGGER) {
          // Bright saturated bars (4.108, owner on smithsonianmag's yellow promo bar, light L 0.92:
          // the model left it at 0.78, "much too light"; Dark Reader puts it at 0.43) become the
          // deep shade of their hue; the text on them gets its contrast fix.
          L = BRIGHT_BAR_L;
        }
        mapping[k] = oklchClamp(L, lc, Math.atan2(ll[2], ll[1]));
      } else {
        mapping[k] = M.oklabToRgb([L, a, b]);
      }
    }
    if (opts.separate !== false) separateSurfaces(mapping, rows);
    if (opts.tint !== false) tintSurfaces(mapping, rows);
    if (opts.nearBlack !== false && canvasKey) nearBlackPage(mapping, rows, canvasKey);
    return { version: mappingVersion(model), mapping, palette: pal, rows: rows.length };
  }

  // Site tint (4.52, owner on tailwindcss.com: its own dark theme's deep blue page "fits really
  // well, take that color as an example for more backgrounds"). Sites whose dark text grays share
  // one hue (tailwind's slate: rgb(3,7,18), rgb(75,85,99)) get that hue on their neutral dark
  // surfaces, at low chroma; sites with neutral text stay neutral.
  const TINT = { minC: 0.012, maxC: 0.04, share: 0.6, coherence: 0.85, scale: 0.7, cap: 0.03, maxL: 0.4 };

  /** Pure: {a, b} unit hue and chroma of the site's tinted dark text grays, or null. */
  function siteTint(rows) {
    let all = 0;
    let n = 0;
    let sa = 0;
    let sb = 0;
    let sc = 0;
    for (const r of rows) {
      if (r.prop !== 'text' || (r.light[3] !== undefined && r.light[3] < 1)) continue;
      const [L, a, b] = M.rgbToOklab(r.light);
      if (L >= 0.5) continue;
      const C = Math.hypot(a, b);
      if (C > TINT.maxC) continue; // colored text (links, accents) says nothing about the grays
      all++;
      if (C < TINT.minC) continue;
      n++;
      sa += a / C;
      sb += b / C;
      sc += C;
    }
    if (!all || n / all < TINT.share) return null;
    const len = Math.hypot(sa, sb) / n;
    if (len < TINT.coherence) return null;
    return { h: Math.atan2(sb, sa), c: sc / n };
  }

  function tintSurfaces(mapping, rows) {
    const t = siteTint(rows);
    if (!t) return;
    const C = Math.min(TINT.cap, t.c * TINT.scale);
    for (const k of Object.keys(mapping)) {
      if (!k.startsWith('bg|')) continue;
      const light = k.slice(3).split(',').map(Number);
      if (light[3] !== undefined && light[3] < 1) continue;
      const ll = M.rgbToOklab(light);
      if (ll[0] < BIG.lightMin || Math.hypot(ll[1], ll[2]) > 0.02) continue;
      const [L, a, b] = M.rgbToOklab(mapping[k]);
      if (L > TINT.maxL || Math.hypot(a, b) > C) continue;
      mapping[k] = oklchClamp(L, C, t.h);
    }
  }

  // The site's own near-black (4.70, owner on tailwindcss.com, three reports: "the background is way
  // too light, take inspiration from their own dark background"). A site that writes in a tinted
  // near-black (tailwind rgb(3,7,18)) uses that same ink as the page of its dark design. The page
  // gets its hue at L 0.165-0.2, and the other neutral surfaces go down by the same step.
  const NEAR_BLACK = { maxL: 0.2, minC: 0.015, maxC: 0.06, share: 0.15, pageMinL: 0.165, pageMaxL: 0.2, raise: 0.07, bgArea: 1, bgMinL: 0.1 };

  /** Pure: mean OKLab of the site's tinted near-black text, or null. */
  function siteNearBlack(rows) {
    const t = siteTint(rows);
    if (!t) return null;
    let all = 0;
    let n = 0;
    const sum = [0, 0, 0];
    for (const r of rows) {
      if (r.prop !== 'text' || (r.light[3] !== undefined && r.light[3] < 1)) continue;
      const o = M.rgbToOklab(r.light);
      const C = Math.hypot(o[1], o[2]);
      if (o[0] >= 0.6 || C > NEAR_BLACK.maxC) continue;
      all++;
      if (o[0] > NEAR_BLACK.maxL || C < NEAR_BLACK.minC || o[1] * Math.cos(t.h) + o[2] * Math.sin(t.h) < 0.85 * C) continue;
      n++;
      for (let i = 0; i < 3; i++) sum[i] += o[i];
    }
    return n && n / all >= NEAR_BLACK.share ? sum.map((v) => v / n) : null;
  }

  /**
   * Pure: a neutral near-black background the light design already paints over at least a whole
   * viewport (4.107, owner on sanity.io: "could be darker, like the original"; its dark theme's page is
   * that same rgb(11,11,11)). Returns {ink: OKLab, key} or null.
   */
  function siteNearBlackBg(rows) {
    const area = new Map();
    for (const r of rows) {
      if (r.prop !== 'bg' || (r.light[3] !== undefined && r.light[3] < 1)) continue;
      const k = r.light.slice(0, 3).join(',');
      area.set(k, (area.get(k) || 0) + ((r.ctx && r.ctx.areaFrac) || 0));
    }
    let best = null;
    for (const [k, a] of area) {
      if (a < NEAR_BLACK.bgArea) continue;
      const o = M.rgbToOklab(k.split(',').map(Number));
      if (o[0] < NEAR_BLACK.bgMinL || o[0] > NEAR_BLACK.maxL || Math.hypot(o[1], o[2]) >= NEAR_BLACK.minC) continue;
      if (!best || a > best.a) best = { a, ink: o, key: k };
    }
    return best;
  }

  function nearBlackPage(mapping, rows, canvasKey) {
    let ink = siteNearBlack(rows);
    let own = null; // light colors that become the page itself
    if (!ink) {
      const bg = siteNearBlackBg(rows);
      if (bg) {
        ink = bg.ink;
        own = bg.key;
      }
    }
    if (!ink || !mapping[canvasKey]) return;
    const light = M.rgbToOklab(canvasKey.slice(3).split(',').map(Number));
    if (light[0] < BIG.lightMin || Math.hypot(light[1], light[2]) > 0.02) return;
    const page = M.rgbToOklab(mapping[canvasKey]);
    const step = page[0] - Math.min(NEAR_BLACK.pageMaxL, Math.max(NEAR_BLACK.pageMinL, ink[0]));
    if (step <= 0) return;
    const C = Math.min(TINT.cap, Math.hypot(ink[1], ink[2]));
    const h = Math.atan2(ink[2], ink[1]);
    for (const k of Object.keys(mapping)) {
      if (!k.startsWith('bg|')) continue;
      const c = k.slice(3).split(',').map(Number);
      if (c[3] !== undefined && c[3] < 1) continue;
      const ll = M.rgbToOklab(c);
      if (own && c.slice(0, 3).join(',') === own) {
        mapping[k] = oklchClamp(page[0] - step, C, h); // the site's dark sections are its dark page
        continue;
      }
      // Kept near-black buttons and panels would sink into this page: one step above it.
      if (ll[0] < page[0] - step + NEAR_BLACK.raise && Math.hypot(ll[1], ll[2]) <= NEAR_BLACK.maxC) {
        mapping[k] = oklchClamp(page[0] - step + NEAR_BLACK.raise, C, h);
        continue;
      }
      if (ll[0] < BIG.lightMin || Math.hypot(ll[1], ll[2]) > 0.02) continue;
      const L = M.rgbToOklab(mapping[k])[0];
      if (L <= TINT.maxL) mapping[k] = oklchClamp(Math.max(NEAR_BLACK.pageMinL, L - step), C, h);
    }
  }

  /** Synthetic bg row for the page canvas, from the shallowest rows' parent bg (null if no rows). */
  function pageCanvasRow(rows) {
    let top = null;
    for (const r of rows) if (r.ctx && (!top || (r.ctx.depth || 0) < (top.ctx.depth || 0))) top = r;
    if (!top || !top.ctx.parentBgLight) return null;
    const base = top.ctx.parentBgLight;
    if (base[3] !== undefined && base[3] < 1) return null;
    return {
      prop: 'bg',
      light: base,
      ctx: { ...top.ctx, bgLight: base, parentBgLight: base, areaFrac: 1, depth: 0, tag: 'body',
        fontSize: 16, fontWeight: 400, isLink: false, isButton: false, isHeading: false, isInput: false, hasText: false },
    };
  }

  // Layout separation (4.9): designers' dark themes keep big nested surfaces apart and make the inner
  // one lighter ("elevation"): in the training data, for nested light surfaces (L >= 0.85) covering
  // >= 5% of the viewport, the inner dark bg is lighter in 68% of pairs (median gap +0.045 OKLab L).
  // The model maps similar light grays (HN: white page, #f6f6ef table) to the same dark gray, or
  // flips them. Enforce inner >= outer + SEP_GAP: first darken the outer one (not below SEP_FLOOR),
  // then lighten the inner one. Strongest (largest) pairs first; hue and chroma are kept.
  // Near black an OKLab step of 0.03-0.08 is invisible on a real screen (HN: black page, rgb(5,1,1)
  // table), so the inner surface is also lifted to at least SEP_INNER_MIN (about #141414).
  const SEP_GAP = 0.02; // 0.03 until 4.33: owner found HN's table vs page step too big
  const SEP_INNER_MIN = 0.16;
  const SEP_FLOOR = 0.14;
  const SEP_MIN_AREA = 0.05;
  const SEP_LIGHT_MIN = 0.85;
  const SEP_ROUND = 0.003; // margin so the gap survives rounding to 8-bit RGB

  function separateSurfaces(mapping, rows) {
    const edges = new Map();
    for (const r of rows) {
      if (r.prop !== 'bg' || !r.ctx || (r.ctx.areaFrac || 0) < SEP_MIN_AREA) continue;
      const p = r.ctx.parentBgLight;
      if (!p || (r.light[3] !== undefined && r.light[3] < 1)) continue;
      const ck = keyOf('bg', r.light);
      const pk = keyOf('bg', p);
      if (ck === pk || !mapping[ck] || !mapping[pk]) continue;
      if (M.rgbToOklab(r.light)[0] < SEP_LIGHT_MIN || M.rgbToOklab(p)[0] < SEP_LIGHT_MIN) continue;
      const k = pk + '>' + ck;
      const e = edges.get(k) || { pk, ck, w: 0 };
      e.w = Math.max(e.w, r.ctx.areaFrac);
      edges.set(k, e);
    }
    // A pair seen both ways (A in B and B in A) has no clear order: keep only the stronger direction.
    const list = [...edges.values()].filter((e) => {
      const rev = edges.get(e.ck + '>' + e.pk);
      return !rev || e.w > rev.w || (e.w === rev.w && e.pk < e.ck);
    }).sort((x, y) => y.w - x.w);
    // Moving a near-neutral surface: take hue and (at most) chroma from its light color, so a lifted
    // near-black does not turn into a visible tint (HN: rgb(5,1,1) -> rgb(23,12,12) brown-red).
    const setL = (k, L) => {
      const [, a, b] = M.rgbToOklab(mapping[k]);
      let C = Math.hypot(a, b);
      let h = Math.atan2(b, a);
      const ll = M.rgbToOklab(k.slice(3).split(',').map(Number));
      const lc = Math.hypot(ll[1], ll[2]);
      if (lc <= CHROMA_ACCENT && L > M.rgbToOklab(mapping[k])[0]) {
        C = Math.min(C, lc);
        h = Math.atan2(ll[2], ll[1]);
      }
      mapping[k] = oklchClamp(L, C, h);
    };
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (const { pk, ck } of list) {
        const Lp = M.rgbToOklab(mapping[pk])[0];
        const Lc = M.rgbToOklab(mapping[ck])[0];
        if (Lc + 0.002 >= Math.max(Lp + SEP_GAP, SEP_INNER_MIN)) continue;
        const down = Math.min(Lp + SEP_GAP - Lc, Lp - SEP_FLOOR);
        if (down > 0) setL(pk, Lp - down);
        // Measure after rounding to 8-bit RGB: near black one RGB step is ~0.006 OKLab L.
        const Lp2 = M.rgbToOklab(mapping[pk])[0];
        const Lc2 = Math.max(Lc, Lp2 + SEP_GAP, SEP_INNER_MIN);
        if (Lc2 > Lc + 0.002) setL(ck, Math.min(0.6, Lc2 + SEP_ROUND));
        changed = true;
      }
      if (!changed) break;
    }
  }

  const WHITE_INK_L = 0.85;
  const NEAR_TARGET = 0.92; // 4.14:1; mailchimp.com's teal footer (white 4.07:1) keeps its dark links
  /** Raise (dark bg) or lower (light bg) OKLCH lightness of rgb until contrast with bg >= 4.5. */
  function ensureContrast(rgb, bg, target = MIN_CONTRAST) {
    const bgArr = [bg.r, bg.g, bg.b];
    if (M.contrast(rgb, bgArr) >= target) return rgb;
    const [L0, a, b] = M.rgbToOklab(rgb);
    const C = Math.hypot(a, b);
    const h = Math.atan2(b, a);
    const walk = (dir) => {
      let L = L0;
      let out = rgb;
      // Up to pure white (4.99): libreoffice.org's white on its darkened green button passes at 4.7:1
      // but L 0.98 stopped at 4.37:1, and black (4.48:1) won.
      while (M.contrast(out, bgArr) < target && (dir > 0 ? L < 1 : L > 0.02)) {
        L = dir > 0 ? Math.min(1, L + 0.02) : Math.max(0.02, L - 0.02);
        out = oklchClamp(L, C, h);
      }
      return out;
    };
    // White that almost gets there stays white: black on emag.ro's red labels (white 4.2:1) passed the
    // number and read worse than the site's own white (4.182).
    if (L0 >= WHITE_INK_L && M.contrast([255, 255, 255], bgArr) >= NEAR_TARGET * MIN_CONTRAST) return walk(1);
    const dir = M.rgbToOklab(bgArr)[0] < 0.6 ? 1 : -1;
    const out = walk(dir);
    if (M.contrast(out, bgArr) >= target) return out;
    // Mid-tone bg (vuejs green button): the usual direction can't reach the target; take the
    // other one if it does better (white text on #059562 3.6:1 -> dark text 5:1).
    const other = walk(-dir);
    return M.contrast(other, bgArr) > M.contrast(out, bgArr) ? other : out;
  }

  /** Contrast target for text: ctx.body marks long paragraph text (set by apply.js). */
  function textTarget(ctx) {
    return ctx && ctx.body ? BODY_CONTRAST : MIN_CONTRAST;
  }

  // Accent text (links, colored labels) on a dark bg (task 4.32): the owner asked twice for a
  // darker blue on Wikipedia, where links came out at OKLab L 0.71 (designers' median 0.73).
  // Saturated text is lowered by up to ACCENT_TEXT_DARKEN, never below its contrast target;
  // colored text inside paragraphs (inline links) needs 6:1 instead of the 7:1 of plain body
  // text: its hue already sets it apart, and 7:1 pinned it at the bright end.
  const ACCENT_TEXT_C = 0.08;
  const ACCENT_TEXT_DARKEN = 0.07;
  const ACCENT_BODY_CONTRAST = 6;
  function accentTarget(ctx) {
    if (ctx && ctx.hl) return BODY_CONTRAST; // text on an inline highlight chip (4.34)
    return ctx && ctx.body ? ACCENT_BODY_CONTRAST : MIN_CONTRAST;
  }
  /** Pure: is this output text color an accent (saturated) on a dark background? */
  function isAccentText(rgb, bg) {
    const [, a, b] = M.rgbToOklab(rgb);
    return Math.hypot(a, b) >= ACCENT_TEXT_C && M.rgbToOklab([bg.r, bg.g, bg.b])[0] < 0.5;
  }
  /** Pure: lower an accent text color's lightness (hue/chroma kept) while contrast >= target. */
  function darkenAccentText(rgb, bg, target) {
    const bgArr = [bg.r, bg.g, bg.b];
    const [L0, a, b] = M.rgbToOklab(rgb);
    const C = Math.hypot(a, b);
    const h = Math.atan2(b, a);
    let out = rgb;
    for (let d = 0.01; d <= ACCENT_TEXT_DARKEN + 1e-9; d += 0.01) {
      const next = oklchClamp(L0 - d, C, h);
      if (M.contrast(next, bgArr) < target) break;
      out = next;
    }
    return out;
  }

  /** mapFn for DPApply from a stored mapping; misses go to `fallback` (the baseline). */

  // Nearest learned background for a light color the page never showed at collection time
  // (gradient stops, SVG fills, dynamic content): neighbours in color space get neighbouring
  // output, so a gradient between two learned surfaces has no seam (4.23).
  const NEAR_BG_DIST = 0.06; // OKLab distance
  const NEAR_BG_MAX_OUT_L = 0.4;
  function nearestBg(index, rgba) {
    const lab = M.rgbToOklab([rgba.r, rgba.g, rgba.b]);
    let best = null;
    let bestD = NEAR_BG_DIST;
    for (const e of index) {
      if (Math.abs(e.alpha - (rgba.a === undefined ? 1 : rgba.a)) > 0.05) continue;
      const d = Math.hypot(lab[0] - e.lab[0], lab[1] - e.lab[1], lab[2] - e.lab[2]);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (!best) return null;
    // Keep part of the lightness difference so distinct light colors stay distinct.
    const out = M.rgbToOklab(best.out);
    return M.oklabToRgb([Math.max(0, Math.min(1, out[0] + 0.3 * (lab[0] - best.lab[0]))), out[1], out[2]]);
  }

  /**
   * Pure: the colors (mapping keys) that would look different on a page themed with mapping `a` if it got `b`:
   * new in b, or moved by more than nobody notices. A theme learned again is always saved, but the open page only
   * gets these (4.115, 4.111); null when there is nothing to compare.
   */
  const SAME_LOOK = 0.03; // OKLab distance
  function movedColors(a, b) {
    if (!a || !b) return null;
    return Object.keys(b).filter((k) => {
      if (!a[k]) return true;
      const x = M.rgbToOklab(a[k]), y = M.rgbToOklab(b[k]);
      return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) > SAME_LOOK;
    });
  }

  function mapFnFromMapping(mapping, fallback) {
    let bgIndex = null;
    return function (role, rgba, ctx) {
      const alpha = rgba.a === undefined ? 1 : Math.round(rgba.a * 1000) / 1000;
      const light = [rgba.r, rgba.g, rgba.b, alpha].join(',');
      let hit = null;
      if (role === 'text') hit = mapping['text|' + light] || mapping['link|' + light];
      else if (role === 'bg' || role === 'border') hit = mapping[role + '|' + light];
      if (!hit && role === 'bg') {
        if (!bgIndex) {
          bgIndex = [];
          for (const k of Object.keys(mapping)) {
            if (!k.startsWith('bg|')) continue;
            const p = k.slice(3).split(',').map(Number);
            // Only dark surfaces are spread to neighbours; accents (scikit-learn orange) are not.
            if (M.rgbToOklab(mapping[k])[0] >= NEAR_BG_MAX_OUT_L) continue;
            bgIndex.push({ lab: M.rgbToOklab(p.slice(0, 3)), alpha: p[3], out: mapping[k] });
          }
        }
        hit = nearestBg(bgIndex, rgba);
      }
      if (!hit) return fallback(role, rgba, ctx);
      let rgb = hit;
      let a = rgba.a === undefined ? 1 : rgba.a;
      if (role === 'text' && ctx && ctx.bg) {
        const target = textTarget(ctx);
        if (a < 1) {
          // Translucent text (VitePress `rgba(60,60,60,.33)`) is seen blended with the bg: check
          // the blend; when it is too dim, use the fixed blend as an opaque color (task 4.20).
          const bg = [ctx.bg.r, ctx.bg.g, ctx.bg.b];
          const blend = rgb.map((v, i) => Math.round(v * a + bg[i] * (1 - a)));
          if (M.contrast(blend, bg) < target) {
            rgb = ensureContrast(blend, ctx.bg, target);
            a = 1;
          }
        } else if (isAccentText(rgb, ctx.bg)) {
          const t = accentTarget(ctx);
          rgb = darkenAccentText(ensureContrast(rgb, ctx.bg, t), ctx.bg, t);
        } else {
          rgb = ensureContrast(rgb, ctx.bg, target);
        }
      }
      return { r: rgb[0], g: rgb[1], b: rgb[2], a };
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
        const cur = [out.r, out.g, out.b];
        const rgb = ensureContrast(cur, ctx.bg, isAccentText(cur, ctx.bg) ? accentTarget(ctx) : textTarget(ctx));
        return { r: rgb[0], g: rgb[1], b: rgb[2], a: out.a };
      }
      if (role !== 'bg' && role !== 'border') return out;
      const [L, a, b] = M.rgbToOklab([out.r, out.g, out.b]);
      if (L >= 0.5) return out;
      const rgb = M.oklabToRgb([Math.min(0.6, Math.max(0, L + shift)), a, b]);
      return { r: rgb[0], g: rgb[1], b: rgb[2], a: out.a };
    };
  }

  const api = { BODY_CONTRAST, textTarget, isAccentText, darkenAccentText, accentTarget, parseColor, collectRows, buildMapping, whiteTextBars, mappingVersion, pageCanvasRow, separateSurfaces, siteTint, siteNearBlack, siteNearBlackBg, movedColors, mapFnFromMapping, withTweaks, oklchClamp, ensureContrast };
  if (inNode) module.exports = api;
  else root.DPTheme = api;
})(typeof self !== 'undefined' ? self : this);
