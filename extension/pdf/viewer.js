// Dark Passenger PDF viewer: renders ?file=<url> with the bundled PDF.js (7.1), one page at a
// time with page navigation and zoom; pages are darkened after rendering (7.2, ?dark=0 = light).
// 7.4: text layer (select/copy), search across pages, save/print the original file, keyboard keys.
import * as pdfjsLib from './vendor/pdf.min.mjs';
import './darken.js'; /* global DPPdfDark */
import './search.js'; /* global DPPdfSearch */

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];
const $ = (id) => document.getElementById(id);
const canvas = $('page');
const state = {
  pdf: null, page: 1, scale: 1, task: null,
  dark: new URLSearchParams(location.search).get('dark') !== '0',
  rects: new Map(), // page number -> image rectangles (PDF user space)
  renderId: 0,
  textLayer: null,
  texts: null, // promise of every page's text, for search
  fileName: 'document.pdf',
};
const root = document.documentElement;

function showError(text) {
  const m = $('msg');
  m.hidden = false;
  m.textContent = text;
  root.dataset.error = text;
}

function updateBar() {
  const n = state.pdf ? state.pdf.numPages : 0;
  $('pageNum').value = state.page;
  $('pageNum').max = n;
  $('pageCount').textContent = n || '–';
  $('prev').disabled = state.page <= 1;
  $('next').disabled = state.page >= n;
  $('zoomLabel').textContent = Math.round(state.scale * 100) + '%';
  root.dataset.pages = n;
  root.dataset.page = state.page;
  root.dataset.scale = state.scale;
}

async function render() {
  if (!state.pdf) return;
  if (state.task) state.task.cancel();
  const id = ++state.renderId;
  updateBar();
  root.dataset.rendered = '';
  const page = await state.pdf.getPage(state.page);
  if (id !== state.renderId) return;
  const viewport = page.getViewport({ scale: state.scale });
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = Math.floor(viewport.width) + 'px';
  canvas.style.height = Math.floor(viewport.height) + 'px';
  const task = page.render({
    canvas,
    canvasContext: canvas.getContext('2d', { willReadFrequently: true }),
    viewport,
    transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null,
  });
  state.task = task;
  try {
    await task.promise;
    if (state.dark && !(await darken(page, viewport, ratio, id))) return;
    if (id !== state.renderId) return;
    if (!(await renderText(page, viewport, id))) return;
    root.dataset.rendered = `${state.page}@${state.scale}`;
    if (!root.dataset.firstMs) root.dataset.firstMs = Math.round(performance.now()); // 7.5: time to the first page
  } catch (e) {
    if (e && e.name === 'RenderingCancelledException') return;
    throw e;
  } finally {
    if (state.task === task) state.task = null;
  }
}

// Invisible text over the canvas: selection, copy and the browser's own find work on it.
async function renderText(page, viewport, id) {
  if (state.textLayer) state.textLayer.cancel();
  const box = $('text');
  box.replaceChildren();
  $('pageBox').style.setProperty('--total-scale-factor', String(viewport.scale));
  const layer = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: box, viewport });
  state.textLayer = layer;
  try {
    await layer.render();
  } catch (e) {
    if (id !== state.renderId) return false;
    // A page without usable text still shows; only selection and search are missing.
  }
  if (id !== state.renderId) return false;
  const end = document.createElement('div');
  end.className = 'endOfContent';
  box.append(end);
  markHits();
  return true;
}

// Highlight the text-layer pieces that contain the search text.
function markHits() {
  const q = $('find').value;
  let hits = 0;
  for (const span of $('text').querySelectorAll('span')) {
    const hit = !!q.trim() && DPPdfSearch.countIn(span.textContent, q) > 0;
    span.classList.toggle('hit', hit);
    if (hit) hits++;
  }
  root.dataset.hits = hits;
}

function allTexts() {
  if (!state.texts) {
    const pdf = state.pdf;
    state.texts = Promise.all(Array.from({ length: pdf.numPages }, (_, i) =>
      pdf.getPage(i + 1).then((p) => p.getTextContent()).then(DPPdfSearch.pageText, () => '')));
  }
  return state.texts;
}

async function find(dir, includeFrom) {
  const q = $('find').value;
  const info = $('findInfo');
  if (!state.pdf || !q.trim()) {
    info.textContent = '';
    root.dataset.found = '';
    markHits();
    return;
  }
  const texts = await allTexts();
  if (q !== $('find').value) return; // typed on meanwhile
  const p = DPPdfSearch.findPage(texts, q, state.page, dir, includeFrom);
  root.dataset.found = p;
  if (!p) {
    info.textContent = 'No matches';
    markHits();
    return;
  }
  const total = texts.reduce((n, t) => n + DPPdfSearch.countIn(t, q), 0);
  info.textContent = `p. ${p} · ${total} in all`;
  if (p !== state.page) goTo(p);
  else markHits();
}

// Save the original bytes (what was downloaded, not the dark rendering).
async function download() {
  if (!state.pdf) return;
  const data = await state.pdf.getData();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
  a.download = state.fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  root.dataset.saved = data.length;
}

// Print the original (light) pages: rendered into images that only the print view shows.
const PRINT_SCALE = 1.5;
async function printPdf() {
  if (!state.pdf || root.classList.contains('printing')) return;
  const btn = $('print');
  btn.disabled = true;
  const out = $('printPages');
  out.replaceChildren();
  const t0 = performance.now();
  try {
    for (let n = 1; n <= state.pdf.numPages; n++) {
      btn.textContent = `Print ${n}/${state.pdf.numPages}`;
      const page = await state.pdf.getPage(n);
      const vp = page.getViewport({ scale: PRINT_SCALE });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp, intent: 'print' }).promise; // print intent: no rAF pacing (display intent took ~2.6 s/page)
      const blob = await new Promise((r) => c.toBlob(r));
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      await img.decode().catch(() => {});
      out.append(img);
    }
    root.dataset.printPages = out.children.length;
    root.dataset.printMs = Math.round(performance.now() - t0);
    root.classList.add('printing');
    window.print();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Print';
  }
}
window.addEventListener('afterprint', () => {
  if (!root.classList.contains('printing')) return;
  root.classList.remove('printing');
  for (const img of $('printPages').querySelectorAll('img')) URL.revokeObjectURL(img.src);
  $('printPages').replaceChildren();
});

// Map every pixel outside the page's images to the dark palette (hue kept, lightness inverted).
const SHADING_MIN_AREA = 0.05; // of the page
const SHADING_DARK_L = 0.45; // mean OKLab L below this: the panel is already dark
const BAND_WIDTH = 0.95; // of the page: a dark band from edge to edge (a footer) is kept whatever its height (7.36)
const BAND_MIN_HEIGHT = 0.02;
const FILL_DARK_SHARE = 0.85; // a flat fill is kept when this share of it is darker than SHADING_DARK_L
// A picture's bitmap when it is see-through (a cut-out object, a shadow) or turned, else null.
const LAYER_MIN = 8; // px: smaller pictures are left alone
function layerOf(page, d) {
  if (d.layer !== undefined) return d.layer;
  d.layer = null;
  try {
    const store = typeof d.src === 'string' ? (d.src.startsWith('g_') ? page.commonObjs : page.objs) : null;
    const obj = store ? (store.has(d.src) ? store.get(d.src) : null) : d.src;
    if (!obj || !(obj.width > 0 && obj.height > 0)) return null;
    let source = obj.bitmap || null;
    if (!source) {
      if (!obj.data || obj.kind !== pdfjsLib.ImageKind.RGBA_32BPP) return null;
      source = new OffscreenCanvas(obj.width, obj.height);
      source.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(obj.data), obj.width, obj.height), 0, 0);
    }
    const small = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true });
    small.drawImage(source, 0, 0, 32, 32);
    const px = small.getImageData(0, 0, 32, 32).data;
    let clear = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i] < 245) clear++;
    const turned = Math.min(Math.hypot(d.m[1], d.m[2]), Math.hypot(d.m[0], d.m[3])) > 0.01 * Math.hypot(...d.m.slice(0, 4));
    if (clear >= 5 || turned) d.layer = { source, w: obj.width, h: obj.height, turned };
  } catch { /* a picture we cannot read stays a plain box */ }
  return d.layer;
}
// Draws such a picture alone, as it lies on the page, onto a canvas whose corner is at (x, y).
function drawLayer(ctx, d, x, y, viewport, ratio) {
  const m = pdfjsLib.Util.transform([ratio, 0, 0, ratio, -x, -y], pdfjsLib.Util.transform(viewport.transform, d.m));
  ctx.setTransform(...pdfjsLib.Util.transform(m, [1 / d.layer.w, 0, 0, -1 / d.layer.h, 0, 1]));
  ctx.drawImage(d.layer.source, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
// The picture alone on white paper, as RGBA pixels.
function flatLook(layer) {
  const ctx = new OffscreenCanvas(layer.w, layer.h).getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, layer.w, layer.h);
  ctx.drawImage(layer.source, 0, 0);
  return ctx.getImageData(0, 0, layer.w, layer.h).data;
}
async function darken(page, viewport, ratio, id) {
  const n = page.pageNumber;
  if (!state.rects.has(n)) {
    const ops = await page.getOperatorList();
    const text = await page.getTextContent().catch(() => ({ items: [] }));
    state.rects.set(n, { images: DPPdfDark.imageDraws(ops, pdfjsLib.OPS), shadings: DPPdfDark.shadingRects(ops, pdfjsLib.OPS), fills: DPPdfDark.fillRects(ops, pdfjsLib.OPS), whites: DPPdfDark.whiteFills(ops, pdfjsLib.OPS), text: text.items });
  }
  if (id !== state.renderId) return false; // a newer render took over the canvas
  const t = viewport.transform;
  const toPx = (r) => {
    const pt = (x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
    const [x0, y0] = pt(r[0], r[1]);
    const [x1, y1] = pt(r[2], r[3]);
    return [Math.min(x0, x1) * ratio, Math.min(y0, y1) * ratio, Math.max(x0, x1) * ratio, Math.max(y0, y1) * ratio];
  };
  const { images, shadings, fills = [], whites = [] } = state.rects.get(n);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // Text runs (horizontal ones) in canvas pixels, for one ink color per run (7.25-7.27).
  const textBoxes = [];
  for (const it of state.rects.get(n).text || []) {
    if (!it.str || !it.str.trim() || !it.transform) continue;
    const m = pdfjsLib.Util.transform(t, it.transform);
    if (Math.abs(m[1]) > 0.1 * Math.abs(m[0]) || m[0] <= 0) continue;
    const fh = Math.hypot(m[2], m[3]);
    const x = m[4]; const y = m[5];
    textBoxes.push([x * ratio, (y - 0.8 * fh) * ratio, (x + it.width * viewport.scale) * ratio, (y + 0.2 * fh) * ratio]);
  }
  // Photos stay as they are; flat graphics on white (logos, icons, diagrams) are darkened (7.11).
  const skip = [];
  let flat = 0;
  const solid = []; // photos without see-through parts, and dark panels
  const shadows = [];
  const cutouts = [];
  const backdrops = []; // faded photos under the text: paper (7.36)
  const covered = []; // photos with white shapes drawn over them later
  for (const d of images) {
    const r = toPx(d.box);
    const at = [Math.max(0, Math.floor(r[0])), Math.max(0, Math.floor(r[1]))];
    at.push(Math.min(canvas.width, Math.ceil(r[2])) - at[0], Math.min(canvas.height, Math.ceil(r[3])) - at[1]);
    const layered = at[2] >= LAYER_MIN && at[3] >= LAYER_MIN && layerOf(page, d);
    let look = [img.data, canvas.width, canvas.height, r]; // where to see whether it is a flat graphic
    if (layered) {
      const lctx = new OffscreenCanvas(at[2], at[3]).getContext('2d', { willReadFrequently: true });
      drawLayer(lctx, d, at[0], at[1], viewport, ratio);
      const layer = lctx.getImageData(0, 0, at[2], at[3]).data;
      // A shadow is part of the page under it: the page is darkened, then shaded again (7.34).
      if (DPPdfDark.isSoftShadow(layer, at[2], at[3])) { shadows.push({ layer, at }); continue; }
      // The box of a turned picture holds much of the page around it: look at the picture alone.
      if (layered.turned) look = [flatLook(layered), layered.w, layered.h, [0, 0, layered.w, layered.h]];
    }
    const later = () => images.filter((o) => o.order > d.order).map((o) => toPx(o.box));
    if (!layered && DPPdfDark.isPaleBackdrop(img.data, canvas.width, canvas.height, r, textBoxes, later())) {
      flat++;
      backdrops.push({ r, over: later() });
    } else if (DPPdfDark.isFlatGraphic(...look) && !DPPdfDark.isQrCode(...look)) flat++;
    else {
      skip.push(r);
      if (layered) cutouts.push({ d, r });
      else {
        solid.push(r);
        const over = whites.filter((f) => f.order > d.order).map((f) => toPx(f.box)).filter((c) => c[0] < r[2] && c[2] > r[0] && c[1] < r[3] && c[3] > r[1]);
        if (over.length) covered.push({ r, over });
      }
    }
  }
  const photos = skip.slice();
  root.dataset.flatImages = flat;
  // Big gradient panels that are already dark stay as designed (7.9, JBL guide): like photos.
  const pageArea = canvas.width * canvas.height;
  let darkShadings = 0;
  const panels = []; // designed dark gradient panels
  // The paper of a page with dark panels takes their mean tone (7.10, owner on the JBL guide: "keep
  // the same theme as the other slides"), so white and dark panels read as one design.
  const tone = [0, 0, 0];
  let toneW = 0;
  for (const r of shadings.map(toPx)) {
    const area = (r[2] - r[0]) * (r[3] - r[1]);
    if (area < SHADING_MIN_AREA * pageArea) continue;
    if (DPPdfDark.meanL(img.data, canvas.width, canvas.height, r) >= SHADING_DARK_L) continue;
    const lab = DPPdfDark.meanLab(img.data, canvas.width, canvas.height, r);
    if (lab) { for (let i = 0; i < 3; i++) tone[i] += lab[i] * area; toneW += area; }
    skip.push(r);
    solid.push(r);
    panels.push(r);
    darkShadings++;
  }
  root.dataset.darkShadings = darkShadings;
  // Big flat fills that are already dark (a slide's deep blue background) stay too, with their
  // white text (7.12); a dark fill mostly covered by light cards later is not kept (FILL_DARK_SHARE).
  let darkFills = 0;
  for (const r of fills.map(toPx)) {
    const area = (r[2] - r[0]) * (r[3] - r[1]);
    const band = r[2] - r[0] >= BAND_WIDTH * canvas.width && r[3] - r[1] >= BAND_MIN_HEIGHT * canvas.height;
    if (area < SHADING_MIN_AREA * pageArea && !band) continue;
    if (skip.some((s) => s[0] <= r[0] && s[1] <= r[1] && s[2] >= r[2] && s[3] >= r[3])) continue;
    if (DPPdfDark.darkShare(img.data, canvas.width, canvas.height, r, SHADING_DARK_L) < FILL_DARK_SHARE) continue;
    const lab = DPPdfDark.meanLab(img.data, canvas.width, canvas.height, r);
    if (lab && area >= SHADING_MIN_AREA * pageArea) { for (let i = 0; i < 3; i++) tone[i] += lab[i] * area; toneW += area; }
    skip.push(r);
    solid.push(r);
    darkFills++;
  }
  root.dataset.darkFills = darkFills;
  let paper;
  let deckBack = null; // the gradient of the deck's dark slides, for this light one
  if (toneW) paper = DPPdfDark.paperTone(tone.map((v) => v / toneW));
  else {
    const deck = await deckTone();
    if (id !== state.renderId) return false;
    if (deck) paper = DPPdfDark.paperTone(deck.tone);
    if (deck && deck.back && viewport.width > viewport.height && DPPdfDark.isPaper(img.data, canvas.width, canvas.height)) deckBack = deck.back;
  }
  root.dataset.paper = paper ? paper.map((v) => v.toFixed(3)).join(',') : '';
  // Light panels between dark gradient ones get the same background and ink (7.24).
  const backs = panels.map((r) => DPPdfDark.panelBackground(img.data, canvas.width, canvas.height, r));
  const twins = DPPdfDark.lightPanels(img.data, canvas.width, canvas.height, panels).filter((t) => backs[t.like]);
  if (deckBack) { backs.push(deckBack); twins.push({ rect: [0, 0, canvas.width, canvas.height], like: backs.length - 1 }); }
  for (const b of backdrops) DPPdfDark.muteBackdrop(img.data, canvas.width, canvas.height, b.r, b.over);
  root.dataset.backdrops = backdrops.length;
  const before = img.data.slice();
  DPPdfDark.darkenPixels(img.data, canvas.width, canvas.height, skip, paper);
  for (const r of solid) DPPdfDark.trimEdges(before, img.data, canvas.width, canvas.height, r, paper);
  for (const c of covered) DPPdfDark.uncoverPaper(before, img.data, canvas.width, canvas.height, c.r, c.over, paper);
  for (const s of shadows) DPPdfDark.blendLayer(before, img.data, canvas.width, canvas.height, s.layer, s.at, skip, paper, true);
  // Around and inside cut-out pictures the page shows: dark, not the white they were drawn on (7.33).
  if (cutouts.length) {
    const lctx = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', { willReadFrequently: true });
    for (const c of cutouts) drawLayer(lctx, c.d, 0, 0, viewport, ratio);
    const x0 = Math.max(0, Math.floor(Math.min(...cutouts.map((c) => c.r[0]))));
    const y0 = Math.max(0, Math.floor(Math.min(...cutouts.map((c) => c.r[1]))));
    const x1 = Math.min(canvas.width, Math.ceil(Math.max(...cutouts.map((c) => c.r[2]))));
    const y1 = Math.min(canvas.height, Math.ceil(Math.max(...cutouts.map((c) => c.r[3]))));
    const layer = lctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    // Outside the cut-outs' own boxes nothing is touched: keep = the solid photos there.
    DPPdfDark.blendLayer(before, img.data, canvas.width, canvas.height, layer, [x0, y0, x1 - x0, y1 - y0], solid, paper, false, cutouts.map((c) => c.r));
  }
  root.dataset.cutouts = cutouts.length;
  root.dataset.shadows = shadows.length;
  for (const t of twins) {
    DPPdfDark.paintPanel(before, img.data, canvas.width, t.rect, backs[t.like], skip);
    if (!deckBack) DPPdfDark.joinPanels(img.data, canvas.width, canvas.height, t.rect);
  }
  root.dataset.twinPanels = twins.length;
  root.dataset.whiteGlyphs = DPPdfDark.keepWhiteGlyphs(before, img.data, canvas.width, canvas.height, photos, textBoxes);
  root.dataset.unifiedText = textBoxes.length ? DPPdfDark.unifyText(before, img.data, canvas.width, canvas.height, textBoxes, photos, paper) : 0;
  ctx.putImageData(img, 0, 0);
  root.dataset.images = skip.length;
  return true;
}

// Light slides take the background tone of the deck's own dark slides (7.20). Looks at up to
// DECK_SAMPLE landscape pages once per document, as small thumbnails. Resolves to
// { tone: OKLab color, back: the background of its first gradient slide or null } or null (7.24).
const DECK_SAMPLE = 6;
const DECK_THUMB = 160; // px wide
const DECK_FILL_AREA = 0.6; // of the page: a slide background
function deckTone() {
  if (!state.deck) state.deck = findDeckTone().catch(() => null);
  return state.deck;
}
async function findDeckTone() {
  const total = state.pdf.numPages;
  if (total < 2) return null;
  const count = Math.min(DECK_SAMPLE, total);
  const pages = [...new Set(Array.from({ length: count }, (_, i) => 1 + Math.round((i * (total - 1)) / (count - 1))))];
  const sum = [0, 0, 0];
  let found = 0;
  let back = null;
  for (const n of pages) {
    const page = await state.pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    if (base.width <= base.height) return null; // a document, not slides
    const ops = await page.getOperatorList();
    const t = base.transform;
    const isBig = (r) => {
      const w = Math.min(base.width, Math.abs((r[2] - r[0]) * t[0] + (r[3] - r[1]) * t[2]));
      const h = Math.min(base.height, Math.abs((r[2] - r[0]) * t[1] + (r[3] - r[1]) * t[3]));
      return w * h >= DECK_FILL_AREA * base.width * base.height;
    };
    const gradient = DPPdfDark.shadingRects(ops, pdfjsLib.OPS).some(isBig);
    if (!gradient && !DPPdfDark.fillRects(ops, pdfjsLib.OPS).some(isBig)) continue;
    const viewport = page.getViewport({ scale: DECK_THUMB / base.width });
    const c = document.createElement('canvas');
    c.width = Math.floor(viewport.width);
    c.height = Math.floor(viewport.height);
    const cx = c.getContext('2d', { willReadFrequently: true });
    await page.render({ canvas: c, canvasContext: cx, viewport }).promise;
    const data = cx.getImageData(0, 0, c.width, c.height).data;
    const box = [0, 0, c.width, c.height];
    if (DPPdfDark.darkShare(data, c.width, c.height, box, SHADING_DARK_L) < 0.6) continue;
    const lab = DPPdfDark.darkLab(data, c.width, c.height, SHADING_DARK_L);
    for (let i = 0; i < 3; i++) sum[i] += lab[i];
    if (gradient && !back) back = DPPdfDark.panelBackground(data, c.width, c.height, box);
    found++;
  }
  return found ? { tone: sum.map((v) => v / found), back } : null;
}

function applyMode() {
  root.classList.toggle('light', !state.dark);
  root.dataset.dark = state.dark ? '1' : '0';
  $('mode').textContent = state.dark ? 'Light page' : 'Dark page';
}

function goTo(n) {
  if (!state.pdf) return;
  const p = Math.max(1, Math.min(state.pdf.numPages, Math.round(Number(n)) || 1));
  if (p === state.page) return updateBar();
  state.page = p;
  render().catch((e) => showError(String(e && e.message)));
}

function zoomTo(s) {
  state.scale = Math.max(ZOOMS[0], Math.min(ZOOMS[ZOOMS.length - 1], s));
  render().catch((e) => showError(String(e && e.message)));
}

function zoomStep(dir) {
  const i = ZOOMS.findIndex((z) => z >= state.scale - 1e-6);
  const cur = i < 0 ? ZOOMS.length - 1 : i;
  const exact = Math.abs(ZOOMS[cur] - state.scale) < 1e-6;
  const next = dir > 0 ? (exact ? cur + 1 : cur) : cur - 1;
  zoomTo(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, next))]);
}

async function fitWidth() {
  if (!state.pdf) return;
  const page = await state.pdf.getPage(state.page);
  const w = page.getViewport({ scale: 1 }).width;
  zoomTo(Math.max(0.25, (document.documentElement.clientWidth - 48) / w));
}

$('prev').addEventListener('click', () => goTo(state.page - 1));
$('next').addEventListener('click', () => goTo(state.page + 1));
$('pageNum').addEventListener('change', (e) => goTo(e.target.value));
$('zoomIn').addEventListener('click', () => zoomStep(1));
$('zoomOut').addEventListener('click', () => zoomStep(-1));
$('fit').addEventListener('click', () => fitWidth());
$('mode').addEventListener('click', () => {
  state.dark = !state.dark;
  applyMode();
  render().catch((e) => showError(String(e && e.message)));
});
let findTimer = null;
$('find').addEventListener('input', () => {
  clearTimeout(findTimer);
  findTimer = setTimeout(() => find(1, true).catch(() => {}), 250);
});
$('find').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    find(e.shiftKey ? -1 : 1, false).catch(() => {});
  } else if (e.key === 'Escape') {
    $('find').value = '';
    find(1, true).catch(() => {});
    $('find').blur();
  }
});
$('findNext').addEventListener('click', () => find(1, false).catch(() => {}));
$('findPrev').addEventListener('click', () => find(-1, false).catch(() => {}));
$('download').addEventListener('click', () => download().catch((e) => showError(String(e && e.message))));
$('print').addEventListener('click', () => printPdf().catch((e) => showError(String(e && e.message))));
applyMode();
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && !e.shiftKey) {
    const k = e.key.toLowerCase();
    if (k === 'f') {
      $('find').focus();
      $('find').select();
    } else if (k === 's') download().catch((err) => showError(String(err && err.message)));
    else if (k === 'p') printPdf().catch((err) => showError(String(err && err.message)));
    else return;
    e.preventDefault();
    return;
  }
  if (mod || e.altKey) return;
  if (e.target && e.target.localName === 'input') return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') goTo(state.page + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') goTo(state.page - 1);
  else if (e.key === 'Home') goTo(1);
  else if (e.key === 'End' && state.pdf) goTo(state.pdf.numPages);
  else if (e.key === '+' || e.key === '=') zoomStep(1);
  else if (e.key === '-') zoomStep(-1);
  else return;
  e.preventDefault();
});

async function main() {
  const file = new URLSearchParams(location.search).get('file');
  // 7.3: back to Firefox's viewer for this one load (the background lets it through once).
  const toFirefoxViewer = async (replace) => {
    if (!file || !/^https?:/i.test(file)) return;
    try {
      await browser.runtime.sendMessage({ type: 'dp-pdf-bypass', url: file });
    } catch (e) {
      // Not an extension context (tests): just navigate.
    }
    if (replace) location.replace(file);
    else location.href = file;
  };
  $('original').addEventListener('click', () => toFirefoxViewer(false));
  if (!file) return showError('No PDF given (?file=<url>).');
  let url;
  try {
    url = new URL(file);
  } catch (e) {
    return showError('Not a valid PDF address.');
  }
  // 7.5: webRequest never sees file:// loads, so local PDFs stay in Firefox's viewer; an extension
  // page can't read them either. Say so instead of a fetch error.
  if (!/^https?:$/.test(url.protocol)) {
    return showError('Local files (' + url.protocol + '//) open in Firefox\'s own viewer: extensions can\'t read them.');
  }
  $('title').textContent = decodeURIComponent(url.pathname.split('/').pop() || url.host);
  state.fileName = /\.pdf$/i.test($('title').textContent) ? $('title').textContent : $('title').textContent + '.pdf';
  document.title = $('title').textContent + ' · Dark Passenger';
  try {
    state.pdf = await pdfjsLib.getDocument({
      url: url.href,
      standardFontDataUrl: new URL('./vendor/standard_fonts/', import.meta.url).href,
    }).promise;
  } catch (e) {
    // 7.5: a password-protected PDF goes to Firefox's viewer, which asks for the password itself.
    // We never ask for or handle passwords. replace(): Back skips this page.
    if (e && e.name === 'PasswordException') {
      root.dataset.fallback = 'password';
      $('msg').hidden = false;
      $('msg').textContent = 'This PDF needs a password: opening it in Firefox\'s viewer…';
      return toFirefoxViewer(true);
    }
    // 7.8: the server sent something that isn't a PDF (a login page when the session expired, an
    // error page): let Firefox load the address itself, so the reader sees that page.
    if (e && e.name === 'InvalidPDFException') {
      root.dataset.fallback = 'invalid';
      return toFirefoxViewer(true);
    }
    return showError('Could not open the PDF: ' + (e && e.message));
  }
  await render();
}

main().catch((e) => showError(String(e && e.message)));
