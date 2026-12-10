// Dark Passenger PDF viewer (task 7.1 spike): renders ?file=<url> with the bundled PDF.js.
// One page at a time, page navigation and zoom. Dark rendering comes in 7.2.
import * as pdfjsLib from './vendor/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];
const $ = (id) => document.getElementById(id);
const canvas = $('page');
const state = { pdf: null, page: 1, scale: 1, task: null, rendering: Promise.resolve() };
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
  updateBar();
  root.dataset.rendered = '';
  const page = await state.pdf.getPage(state.page);
  const viewport = page.getViewport({ scale: state.scale });
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = Math.floor(viewport.width) + 'px';
  canvas.style.height = Math.floor(viewport.height) + 'px';
  const task = page.render({
    canvas,
    canvasContext: canvas.getContext('2d'),
    viewport,
    transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null,
  });
  state.task = task;
  try {
    await task.promise;
    root.dataset.rendered = `${state.page}@${state.scale}`;
  } catch (e) {
    if (e && e.name === 'RenderingCancelledException') return;
    throw e;
  } finally {
    if (state.task === task) state.task = null;
  }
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
