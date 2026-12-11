// Dark Passenger PDF viewer: renders ?file=<url> with the bundled PDF.js (7.1), one page at a
// time with page navigation and zoom; pages are darkened after rendering (7.2, ?dark=0 = light).
import * as pdfjsLib from './vendor/pdf.min.mjs';
import './darken.js'; /* global DPPdfDark */

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];
const $ = (id) => document.getElementById(id);
const canvas = $('page');
const state = {
  pdf: null, page: 1, scale: 1, task: null,
  dark: new URLSearchParams(location.search).get('dark') !== '0',
  rects: new Map(), // page number -> image rectangles (PDF user space)
  renderId: 0,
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
    root.dataset.rendered = `${state.page}@${state.scale}`;
  } catch (e) {
    if (e && e.name === 'RenderingCancelledException') return;
    throw e;
  } finally {
    if (state.task === task) state.task = null;
  }
}

// Map every pixel outside the page's images to the dark palette (hue kept, lightness inverted).
async function darken(page, viewport, ratio, id) {
  const n = page.pageNumber;
  if (!state.rects.has(n)) state.rects.set(n, DPPdfDark.imageRects(await page.getOperatorList(), pdfjsLib.OPS));
  if (id !== state.renderId) return false; // a newer render took over the canvas
  const skip = state.rects.get(n).map((r) => {
    const t = viewport.transform;
    const pt = (x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
    const [x0, y0] = pt(r[0], r[1]);
    const [x1, y1] = pt(r[2], r[3]);
    return [Math.min(x0, x1) * ratio, Math.min(y0, y1) * ratio, Math.max(x0, x1) * ratio, Math.max(y0, y1) * ratio];
  });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  DPPdfDark.darkenPixels(img.data, canvas.width, canvas.height, skip);
  ctx.putImageData(img, 0, 0);
  root.dataset.images = skip.length;
  return true;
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
applyMode();
document.addEventListener('keydown', (e) => {
  if (e.target && e.target.localName === 'input') return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') goTo(state.page + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') goTo(state.page - 1);
  else if (e.key === '+' || e.key === '=') zoomStep(1);
  else if (e.key === '-') zoomStep(-1);
  else return;
  e.preventDefault();
});

async function main() {
  const file = new URLSearchParams(location.search).get('file');
  // 7.3: back to Firefox's viewer for this one load (the background lets it through once).
  $('original').addEventListener('click', async () => {
    if (!file || !/^https?:/i.test(file)) return;
    try {
      await browser.runtime.sendMessage({ type: 'dp-pdf-bypass', url: file });
    } catch (e) {
      // Not an extension context (tests): just navigate.
    }
    location.href = file;
  });
  if (!file) return showError('No PDF given (?file=<url>).');
  let url;
  try {
    url = new URL(file);
  } catch (e) {
    return showError('Not a valid PDF address.');
  }
  $('title').textContent = decodeURIComponent(url.pathname.split('/').pop() || url.host);
  document.title = $('title').textContent + ' · Dark Passenger';
  try {
    state.pdf = await pdfjsLib.getDocument({
      url: url.href,
      standardFontDataUrl: new URL('./vendor/standard_fonts/', import.meta.url).href,
    }).promise;
  } catch (e) {
    return showError('Could not open the PDF: ' + (e && e.message));
  }
  await render();
}

main().catch((e) => showError(String(e && e.message)));
