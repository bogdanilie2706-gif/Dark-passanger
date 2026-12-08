/* Rule-based baseline color mapping (pure). Browser: global DPBaseline. Node: module.exports. */
(function (root) {
  'use strict';

  const C = typeof module !== 'undefined' && module.exports ? require('./color.js') : root.DPColor;

  const BG_L_MIN = 0.18;
  const TEXT_L_MAX = 0.92;
  const MIN_CONTRAST = 4.5;

  function mapColor(role, rgba, ctx) {
    const bgCtx = ctx && ctx.bg;
    const a = rgba.a === undefined ? 1 : rgba.a;
    const { l, c, h } = C.rgbToOklch(rgba);
    let nl;
    let nc;
    if (role === 'bg' || role === 'border') {
      if (l <= 0.35) return { r: rgba.r, g: rgba.g, b: rgba.b, a };
      nl = role === 'bg' ? BG_L_MIN + (1 - l) * 0.5 : BG_L_MIN + 0.12 + (1 - l) * 0.4;
      nc = l > 0.9 ? Math.min(c, 0.08) : Math.min(c * 0.8, 0.12);
    } else if (role === 'text') {
      if (l >= 0.65) {
        nl = l;
        nc = c;
      } else {
        nl = TEXT_L_MAX - l * 0.35;
        nc = Math.min(c, 0.15);
      }
      if (bgCtx) {
        let rgb = C.oklchToRgb({ l: nl, c: nc, h });
        while (C.contrast(rgb, bgCtx) < MIN_CONTRAST && nl < 0.98) {
          nl = Math.min(0.98, nl + 0.02);
          rgb = C.oklchToRgb({ l: nl, c: nc, h });
        }
      }
      if (l >= 0.65 && nl === l) return { r: rgba.r, g: rgba.g, b: rgba.b, a };
    } else {
      throw new Error('Unknown role: ' + role);
    }
    const rgb = C.oklchToRgb({ l: nl, c: nc, h });
    return { r: rgb.r, g: rgb.g, b: rgb.b, a };
  }

  const api = { BG_L_MIN, TEXT_L_MAX, MIN_CONTRAST, mapColor };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.DPBaseline = api;
  }
})(typeof self !== 'undefined' ? self : this);
