const test = require('node:test');
const assert = require('node:assert');
const D = require('../pdf/darken.js');
const M = require('../lib/model.js');

const hue = (rgb) => { const [, a, b] = D.rgbToOklab(...rgb); return Math.atan2(b, a) * 180 / Math.PI; };
const dh = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };

test('mapColor: white paper becomes the dark page, black ink light text with >= 7:1', () => {
  const page = D.mapColor(255, 255, 255);
  const ink = D.mapColor(0, 0, 0);
  assert.ok(M.rgbToOklab(page)[0] < 0.25, String(page));
  assert.ok(M.contrast(ink, page) >= 7, `${ink} on ${page}: ${M.contrast(ink, page)}`);
  assert.ok(M.contrast(D.mapColor(26, 26, 26), page) >= 7);
});

test('mapColor: chart colors keep their hue', () => {
  for (const c of [[217, 51, 51], [51, 153, 77], [51, 102, 217], [242, 166, 26], [0, 51, 204]]) {
    const out = D.mapColor(...c);
    assert.ok(dh(hue(c), hue(out)) < 8, `${c} -> ${out}: dH ${dh(hue(c), hue(out))}`);
  }
});

test('imageRects: images under nested transforms and form XObjects, masks ignored', () => {
  const OPS = { save: 10, restore: 11, transform: 12, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, paintImageXObject: 85, paintInlineImageXObject: 86, paintImageXObjectRepeat: 88, paintImageMaskXObject: 83 };
  const fnArray = [10, 12, 85, 11, 74, 12, 86, 75, 83];
  const argsArray = [null, [480, 0, 0, 320, 60, 420], ['img1'], null, [[1, 0, 0, 1, 100, 0], null], [10, 0, 0, 20, 0, 0], [{}], null, [{}]];
  const rects = D.imageRects({ fnArray, argsArray }, OPS);
  assert.deepStrictEqual(rects, [[60, 420, 540, 740], [100, 0, 110, 20]]);
});

test('darkenPixels: skipped rectangles stay identical, the rest is mapped', () => {
  const w = 4, h = 2;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  data.set([10, 200, 30, 255], (1 * w + 2) * 4); // inside the skip box
  D.darkenPixels(data, w, h, [[2, 0, 4, 2]]);
  assert.deepStrictEqual(Array.from(data.slice(0, 4)), [...D.mapColor(255, 255, 255), 255]);
  assert.deepStrictEqual(Array.from(data.slice((1 * w + 2) * 4, (1 * w + 2) * 4 + 4)), [10, 200, 30, 255]);
  assert.deepStrictEqual(Array.from(data.slice(2 * 4, 3 * 4)), [255, 255, 255, 255]);
});

test('mapColor: saturated colors keep their lightness (clamped readable), neutrals invert', () => {
  const L = (c) => M.rgbToOklab(c)[0];
  const orange = [242, 166, 26];
  assert.ok(Math.abs(L(D.mapColor(...orange)) - L(orange)) < 0.02);
  const darkRed = [179, 26, 26];
  assert.ok(L(D.mapColor(...darkRed)) >= 0.6, 'dark red text is lifted to stay readable');
  const gray = [237, 237, 237];
  assert.ok(L(D.mapColor(...gray)) < 0.3, 'light gray fills become dark');
});

test('shadingRects: a gradient fills the clip path built before it, in page space (7.9)', () => {
  const OPS = { save: 10, restore: 11, transform: 12, constructPath: 91, shadingFill: 61, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75 };
  const fnArray = [OPS.transform, OPS.constructPath, OPS.save, OPS.transform, OPS.shadingFill, OPS.restore, OPS.save, OPS.shadingFill, OPS.restore];
  const argsArray = [[2, 0, 0, 2, 10, 0], [28, [], [0, 100, 50, 150]], null, [5, 0, 0, 5, 0, 0], null, null, null, null, null];
  const rects = D.shadingRects({ fnArray, argsArray }, OPS);
  // The clip box is taken under the CTM when the path was built (x2 + 10), not the shading's own matrix.
  assert.deepStrictEqual(rects, [[10, 200, 110, 300], [10, 200, 110, 300]]);
  assert.deepStrictEqual(D.shadingRects({ fnArray: [OPS.shadingFill], argsArray: [null] }, OPS), []);
});

test('meanL: dark panel vs white paper', () => {
  const w = 20;
  const h = 10;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < 10; x++) { const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 30; }
  assert.ok(D.meanL(data, w, h, [0, 0, 10, 10]) < 0.3);
  assert.ok(D.meanL(data, w, h, [10, 0, 20, 10]) > 0.99);
  assert.equal(D.meanL(data, w, h, [30, 0, 40, 10]), 1); // off the canvas: treated as light (darkened)
});

test('mapColor: with a paper tone, white becomes that tone and black ink stays light (7.10)', () => {
  const paper = D.rgbToOklab(35, 42, 44);
  const page = D.mapColor(255, 255, 255, paper);
  const lab = D.rgbToOklab(...page);
  assert.ok(Math.abs(lab[0] - paper[0]) < 0.01 && Math.abs(lab[1] - paper[1]) < 0.01 && Math.abs(lab[2] - paper[2]) < 0.01, JSON.stringify(page));
  const ink = D.mapColor(0, 0, 0, paper);
  assert.ok(M.contrast(ink, page) >= 7);
});

test('isFlatGraphic: a logo on white is flat, a noisy photo is not (7.11)', () => {
  const w = 40;
  const h = 40;
  const logo = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) { const i = (y * w + x) * 4; logo[i] = 230; logo[i + 1] = 40; logo[i + 2] = 30; }
  assert.equal(D.isFlatGraphic(logo, w, h, [0, 0, w, h]), true);
  const photo = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < photo.length; i += 4) { photo[i] = (i * 7) % 256; photo[i + 1] = (i * 13) % 256; photo[i + 2] = (i * 29) % 256; photo[i + 3] = 255; }
  assert.equal(D.isFlatGraphic(photo, w, h, [0, 0, w, h]), false);
});

test('fillRects: filled paths give their box in page space; strokes and clips do not (7.12)', () => {
  const OPS = { save: 10, restore: 11, transform: 12, constructPath: 91, fill: 22, eoFill: 23, stroke: 20, endPath: 28, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75 };
  const fnArray = [OPS.transform, OPS.constructPath, OPS.constructPath, OPS.constructPath, OPS.save, OPS.transform, OPS.constructPath, OPS.restore];
  const argsArray = [[2, 0, 0, 2, 0, 0], [OPS.fill, [], [0, 0, 10, 5]], [OPS.stroke, [], [0, 0, 99, 99]], [OPS.endPath, [], [0, 0, 99, 99]], null, [1, 0, 0, 1, 5, 5], [OPS.eoFill, [], [0, 0, 1, 1]], null];
  assert.deepStrictEqual(D.fillRects({ fnArray, argsArray }, OPS), [[0, 0, 20, 10], [10, 10, 12, 12]]);
});

test('darkShare: share of a box darker than a lightness', () => {
  const w = 10;
  const h = 10;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { const v = (i / 4) % w < 9 ? 20 : 255; data[i] = data[i + 1] = v; data[i + 2] = 120; data[i + 3] = 255; }
  assert.ok(Math.abs(D.darkShare(data, w, h, [0, 0, w, h], 0.45) - 0.9) < 1e-9);
  assert.equal(D.darkShare(data, w, h, [9, 0, 10, 10], 0.45), 0);
});

test('isLightTextPanel: a saturated mid-tone panel with white text, not one with dark text or a white box (7.13)', () => {
  const w = 100;
  const h = 60;
  const make = (fill, text) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const c = y >= 20 && y < 26 && x >= 10 && x < 80 && x % 3 ? text : fill; // a line of "text"
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
      }
    }
    return d;
  };
  const green = [46, 160, 100];
  assert.equal(D.isLightTextPanel(make(green, [255, 255, 255]), w, h, [0, 0, w, h]), true);
  assert.equal(D.isLightTextPanel(make(green, [20, 20, 20]), w, h, [0, 0, w, h]), false);
  assert.equal(D.isLightTextPanel(make([255, 255, 255], [0, 0, 0]), w, h, [0, 0, w, h]), false);
  assert.equal(D.isLightTextPanel(make([200, 200, 200], [255, 255, 255]), w, h, [0, 0, w, h]), false); // gray, not designed color
});

test('mapColor: pale tints and navy ink are neutrals: the slide goes dark, the title light (7.20)', () => {
  const L = (c) => M.rgbToOklab(c)[0];
  const page = D.mapColor(242, 244, 255, undefined, true);
  assert.ok(L(page) <= 0.24, `${page}`);
  const title = D.mapColor(26, 26, 51, undefined, true);
  assert.ok(M.contrast(title, page) >= 7, `${title} on ${page}`);
});

test('darkenPixels: dark ink on a colored shape stays dark, ink on paper turns light (7.20)', () => {
  const w = 160, h = 80;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const put = (x, y, c) => data.set([...c, 255], (y * w + x) * 4);
  for (let y = 0; y < h; y++) for (let x = 80; x < w; x++) put(x, y, [240, 150, 150]);
  for (let y = 36; y < 44; y++) for (const x0 of [30, 118]) for (let x = x0; x < x0 + 3; x++) put(x, y, [0, 0, 0]);
  D.darkenPixels(data, w, h);
  const at = (x, y) => Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 3));
  assert.ok(M.contrast(at(31, 40), at(20, 40)) >= 7, 'ink on paper');
  assert.deepStrictEqual(at(119, 40), [0, 0, 0]);
  assert.ok(M.contrast(at(119, 40), at(140, 40)) >= 4.5, 'ink on the shape');
});

test('paperTone: the hue of the dark slides, never lighter than L 0.22 (7.20)', () => {
  const t = D.paperTone([0.3, 0.0, -0.12]);
  assert.ok(t[0] <= 0.22 && t[2] < -0.05 && t[2] > -0.12, String(t));
  const slide = D.mapColor(255, 255, 255, t);
  assert.ok(M.rgbToOklab(slide)[0] <= 0.23 && slide[2] > slide[0], String(slide));
  const heading = D.mapColor(130, 130, 130, t);
  assert.ok(M.contrast(heading, slide) >= 4.5, `${heading} on ${slide}`);
});

test('a pale panel on a white page keeps more tint than the same color as the page itself', () => {
  const W = 60;
  const H = 60;
  const page = (bg) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) d.set(i < W * 10 ? [226, 226, 208, 255] : [...bg, 255], i * 4);
    D.darkenPixels(d, W, H);
    return Array.from(d.slice(0, 3));
  };
  const onWhite = page([255, 255, 255]);
  const asPage = page([226, 226, 208]);
  assert.deepEqual(onWhite, Array.from(D.mapColor(226, 226, 208, undefined, false)).slice(0, 3).map(Math.round));
  assert.ok(Math.max(...onWhite) > Math.max(...asPage), `${onWhite} vs ${asPage}`);
});

// A page with shapes drawn by `color(x, y)`; returns the darkened pixel getter.
function darkPage(w, h, color) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...color(x, y), 255], (y * w + x) * 4);
  D.darkenPixels(data, w, h);
  return (x, y) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
}
const WHITE = [255, 255, 255];
const mixOf = (a, b, t) => a.map((v, i) => Math.round(v + t * (b[i] - v)));
const sumOf = (c) => c[0] + c[1] + c[2];

test('darkenPixels: the soft edge of a colored shape has no light rim (7.22)', () => {
  const red = [255, 49, 49];
  const at = darkPage(200, 200, (x) => (x < 100 ? red : x === 100 ? mixOf(red, WHITE, 0.5) : WHITE));
  const [a, m, b] = [at(90, 100), at(100, 100), at(150, 100)].map(sumOf);
  assert.ok(m < a && m > b, `${a} > ${m} > ${b}`);
});

test('darkenPixels: white labels on a colored shape stay white, with smooth edges (7.22)', () => {
  const red = [255, 49, 49];
  const label = (x, y) => x >= 80 && x < 120 && y >= 95 && y < 105 && x % 8 < 4;
  const at = darkPage(200, 200, (x, y) => (x < 20 || x >= 180 || y < 20 || y >= 180 ? WHITE : label(x, y) ? (x % 8 === 0 || x % 8 === 3 ? mixOf(red, WHITE, 0.5) : WHITE) : red));
  assert.ok(Math.min(...at(81, 100)) > 240, String(at(81, 100)));
  const soft = at(80, 100);
  assert.ok(sumOf(soft) > sumOf(red) && sumOf(soft) < 765, String(soft));
  assert.ok(sumOf(at(5, 5)) < 120); // the paper around it is dark
});

test('darkenPixels: a shape with white letters keeps its color everywhere (7.23)', () => {
  const blue = [51, 102, 204];
  const line = (x) => x === 100; // cuts the shape in two
  const at = darkPage(240, 200, (x, y) => (x < 20 || x >= 220 || y < 20 || y >= 180 ? WHITE : line(x) ? [10, 10, 10] : x >= 40 && x < 70 && y >= 95 && y < 105 && x % 6 < 2 ? WHITE : blue));
  assert.deepEqual(at(60, 150), blue);
  assert.deepEqual(at(180, 150), blue); // the other half too
});

test('darkenPixels: an arrow from a colored shape onto the paper has one color (7.23)', () => {
  const blue = [51, 102, 204];
  const at = darkPage(240, 200, (x, y) => (y === 150 && x >= 100 && x < 230 ? [0, 0, 0]
    : x < 20 || x >= 180 || y < 20 || y >= 180 ? WHITE : x >= 40 && x < 70 && y >= 95 && y < 105 && x % 6 < 2 ? WHITE : blue));
  assert.ok(Math.min(...at(140, 150)) > 180, String(at(140, 150)));
  assert.ok(Math.min(...at(210, 150)) > 180, String(at(210, 150)));
});

test('darkenPixels: a thin white 6 on a slice stays white around its hole (7.28, 7.29)', () => {
  const blue = [51, 102, 204];
  const box = (x, y, d) => x >= 100 + d && x < 112 - d && y >= 95 + d && y < 109 - d;
  // As rendered: a soft outer edge, so the white core of the stroke is closest to its hole.
  const ink = (x, y) => (!box(x, y, 0) || box(x, y, 3) ? blue : box(x, y, 2) ? WHITE : [170, 190, 230]);
  const at = darkPage(240, 200, (x, y) => (x < 20 || x >= 220 || y < 20 || y >= 180 ? WHITE : ink(x, y)));
  for (const [x, y] of [[102, 101], [109, 101], [105, 97], [105, 106]]) assert.ok(Math.min(...at(x, y)) > 200, `${x},${y}: ${at(x, y)}`);
});

test('darkenPixels: arrows drawn on colored shapes only go light with the others of the drawing (7.30)', () => {
  const blue = [51, 102, 204];
  const page = (out) => darkPage(240, 200, (x, y) => ((out && y === 150 && x >= 100 && x < 230) || (y === 60 && x >= 60 && x < 150) ? [0, 0, 0]
    : x < 20 || x >= 180 || y < 20 || y >= 180 ? WHITE : x >= 40 && x < 70 && y >= 95 && y < 105 && x % 6 < 2 ? WHITE : blue));
  const both = page(true);
  assert.ok(Math.min(...both(100, 60)) > 180, String(both(100, 60)));
  const alone = page(false); // nothing leaves the shape: the design is kept
  assert.ok(Math.max(...alone(100, 60)) < 60, String(alone(100, 60)));
});

test('light panels between dark gradient ones get the same background and white ink (7.24)', () => {
  const w = 200;
  const h = 300; // dark, light, dark: 100 px each
  const data = new Uint8ClampedArray(w * h * 4);
  const back = (x) => [20 + Math.round(x / 5), 30 + Math.round(x / 5), 30 + Math.round(x / 5)];
  const letter = (x, y) => x > 20 && x < 60 && y % 100 > 20 && y % 100 < 60 && x % 10 < 5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const light = y >= 100 && y < 200;
      data.set([...(letter(x, y) ? (light ? [130, 131, 133] : [255, 255, 255]) : light ? [255, 255, 255] : back(x)), 255], (y * w + x) * 4);
    }
  }
  const dark = [[0, 0, w, 100], [0, 200, w, 300]];
  const twins = D.lightPanels(data, w, h, dark);
  assert.deepEqual(twins.map((t) => t.rect), [[0, 100, w, 200]]);
  const src = data.slice();
  D.paintPanel(src, data, w, twins[0].rect, D.panelBackground(src, w, h, dark[twins[0].like]), dark);
  const at = (x, y) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  for (const x of [10, 100, 190]) at(x, 180).forEach((v, k) => assert.ok(Math.abs(v - back(x)[k]) <= 4, `${at(x, 180)} vs ${back(x)}`));
  assert.ok(Math.min(...at(32, 140)) >= 240, String(at(32, 140))); // the gray heading is white now
  assert.deepEqual(at(10, 50), back(10)); // the dark panel itself is untouched
});

test('lightPanels: panels of the same size only, not the body under a dark header (7.31)', () => {
  const w = 400;
  const h = 560;
  const find = (...dark) => {
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (const [x0, y0, x1, y1] of dark) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([30, 38, 40], (y * w + x) * 4);
    return D.lightPanels(data, w, h, dark).map((t) => t.rect);
  };
  assert.deepEqual(find([0, 0, w, 140], [0, 280, w, 420]), [[0, 140, w, 280], [0, 420, w, 560]]); // a folded guide
  assert.deepEqual(find([0, 0, w, 180], [0, 370, w, 560]), [[0, 180, w, 370]]); // a brochure
  assert.deepEqual(find([0, 0, w, 112]), []); // a report with a dark header
  assert.deepEqual(find([0, 0, w, 90], [0, 480, w, 560]), []); // header and footer bands
});

test('darkenPixels: the slanted outline of a shape is light along its whole length, the line between two shapes dark (7.32)', () => {
  const w = 240;
  const h = 200;
  const data = new Uint8ClampedArray(w * h * 4);
  const top = (x) => 40 + 0.23 * x; // paper above it, the shape below: green left, magenta right
  const slope = Math.hypot(1, 0.23);
  const color = (x, y) => {
    const d = (y - top(x)) / slope;
    if (Math.abs(d) < 0.8 || (d > 0 && Math.abs(x - 120) < 0.8)) return [0, 0, 0];
    return d < 0 ? [255, 255, 255] : x < 120 ? [90, 230, 90] : [225, 0, 225];
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0];
      for (let k = 0; k < 16; k++) color(x + (k % 4) / 4 + 0.125, y + (k >> 2) / 4 + 0.125).forEach((v, c) => { sum[c] += v / 16; });
      data.set([...sum, 255], (y * w + x) * 4);
    }
  }
  D.darkenPixels(data, w, h);
  const at = (x, y) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  for (let x = 20; x < 220; x++) {
    if (Math.abs(x - 120) < 8) continue;
    const column = [-1, 0, 1].map((d) => Math.min(...at(x, Math.floor(top(x + 0.5)) + d)));
    assert.ok(Math.max(...column) >= 110, `outline at ${x}: ${column}`);
  }
  for (let y = 110; y < 190; y++) {
    const row = [118, 119, 120, 121].map((x) => at(x, y));
    assert.ok(row.some((c) => Math.max(...c) <= 60), `line at ${y}: ${row.join(' | ')}`);
    assert.ok(row.every((c) => Math.min(...c) <= 120), `no light dots at ${y}: ${row.join(' | ')}`);
  }
});

test('isQrCode: a code with its three corner marks, not a plain pattern (7.37)', () => {
  const N = 21;
  const cell = 4;
  const w = (N + 8) * cell;
  const draw = (marks) => {
    const data = new Uint8ClampedArray(w * w * 4).fill(255);
    const on = (x, y) => {
      for (const [X, Y] of marks) {
        const [dx, dy] = [x - X, y - Y];
        if (dx < -1 || dy < -1 || dx > 7 || dy > 7) continue;
        const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        return ring === 3 || ring <= 1;
      }
      return (x * 7 + y * 5 + x * y) % 3 === 0 || x === 0 || y === 0 || x === N - 1 || y === N - 1;
    };
    for (let y = 0; y < N * cell; y++) for (let x = 0; x < N * cell; x++) if (on(Math.floor(x / cell), Math.floor(y / cell))) data.set([0, 0, 0], ((y + 4 * cell) * w + x + 4 * cell) * 4);
    return D.isQrCode(data, w, w, [0, 0, w, w]);
  };
  assert.equal(draw([[0, 0], [14, 0], [0, 14]]), true);
  assert.equal(draw([]), false);
  assert.equal(draw([[0, 0]]), false);
});

test('keepWhiteGlyphs: a pale blue number on a green page keeps its color (7.35)', () => {
  const w = 300;
  const h = 300;
  const data = new Uint8ClampedArray(w * h * 4);
  const blue = [165, 205, 225];
  const inNumber = (x, y) => (x >= 100 && x < 108 && y >= 100 && y < 122);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...(inNumber(x, y) ? blue : [51, 153, 102]), 255], (y * w + x) * 4);
  const before = data.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inNumber(x, y)) data.set([80, 95, 110], (y * w + x) * 4);
  assert.equal(D.keepWhiteGlyphs(before, data, w, h), 1);
  assert.deepEqual([...data.slice((110 * w + 104) * 4, (110 * w + 104) * 4 + 3)], blue);
});

test('isPaleBackdrop: a faded photo under text, not a photo with a caption or a dark one (7.36)', () => {
  const w = 200;
  const h = 200;
  const page = (f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...f(x, y), 255], (y * w + x) * 4); return d; };
  const pale = page((x, y) => [205 + ((x * 7 + y * 3) % 40), 225 + ((x + y * 5) % 25), 240]);
  const dark = page((x, y) => [60 + ((x * 7 + y * 3) % 90), 90, 120]);
  const box = [0, 0, w, h];
  const lines = Array.from({ length: 10 }, (_, i) => [20, 10 + i * 18, 180, 20 + i * 18]);
  assert.equal(D.isPaleBackdrop(pale, w, h, box, lines), true);
  assert.equal(D.isPaleBackdrop(pale, w, h, box, lines.slice(0, 1)), false);
  assert.equal(D.isPaleBackdrop(dark, w, h, box, lines), false);
  assert.equal(D.isPaleBackdrop(pale, w, h, [0, 0, 40, 40], [[0, 0, 40, 40]]), false);
});
