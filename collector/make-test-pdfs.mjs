// Generate the test PDFs for the dark PDF viewer (Phase 7) with pdf-lib: no downloaded PDFs.
// Usage: node make-test-pdfs.mjs [outDir]   (default out/pdfs)
//   text.pdf  - 6 pages of black body text, headings, a link-blue line, page numbers
//   chart.pdf - colored bar chart + legend, colored headings, a gray table
//   image.pdf - a "photo" (smooth color gradient PNG) and a caption, plus a dark icon
//   big.pdf   - 100 pages of text (lazy rendering / first page time); "needle" only on page 100
//   locked.pdf - needs a password (fake /Encrypt dict: no password opens it), for the fallback
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { PDFDocument, PDFHexString, StandardFonts, rgb } from 'pdf-lib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOREM = 'Dark themes keep the hue of every color and change only its lightness, so a chart that used ' +
  'red for losses and green for gains still reads the same way at night. Body text needs a contrast of at ' +
  'least seven to one against its background to stay comfortable for long reading sessions.';

function wrap(text, font, size, width) {
  const lines = [];
  let line = '';
  for (const w of text.split(' ')) {
    const t = line ? line + ' ' + w : w;
    if (font.widthOfTextAtSize(t, size) > width && line) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

// Minimal PNG encoder (RGB, 8 bit) for the synthetic photo.
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function encodePng(w, h, pixel) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y);
      const i = y * (w * 3 + 1) + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function textPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('Dark Passenger test: text');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let p = 1; p <= 6; p++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Chapter ${p}`, { x: 60, y: 770, size: 24, font: bold, color: rgb(0, 0, 0) });
    let y = 730;
    for (let k = 0; k < 6; k++) {
      for (const line of wrap(LOREM, font, 11, 475)) {
        page.drawText(line, { x: 60, y, size: 11, font, color: rgb(0.1, 0.1, 0.1) });
        y -= 15;
      }
      y -= 10;
    }
    page.drawText('See also: https://example.org/dark-themes', { x: 60, y, size: 11, font, color: rgb(0.0, 0.2, 0.8) });
    page.drawText(`Page ${p} of 6`, { x: 270, y: 30, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
  }
  return doc.save();
}

async function chartPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('Dark Passenger test: chart');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  page.drawText('Quarterly results', { x: 60, y: 770, size: 22, font: bold, color: rgb(0.1, 0.25, 0.55) });
  const colors = [rgb(0.85, 0.2, 0.2), rgb(0.2, 0.6, 0.3), rgb(0.2, 0.4, 0.85), rgb(0.95, 0.65, 0.1)];
  const names = ['Losses', 'Gains', 'Users', 'Costs'];
  const vals = [120, 210, 170, 90];
  page.drawLine({ start: { x: 80, y: 480 }, end: { x: 520, y: 480 }, thickness: 1, color: rgb(0.3, 0.3, 0.3) });
  vals.forEach((v, i) => {
    page.drawRectangle({ x: 110 + i * 100, y: 480, width: 60, height: v, color: colors[i] });
    page.drawRectangle({ x: 80 + i * 110, y: 440, width: 12, height: 12, color: colors[i] });
    page.drawText(names[i], { x: 98 + i * 110, y: 441, size: 11, font, color: rgb(0, 0, 0) });
  });
  page.drawText('Table 1. Numbers behind the chart', { x: 60, y: 390, size: 12, font: bold, color: rgb(0, 0, 0) });
  vals.forEach((v, i) => {
    const y = 360 - i * 24;
    page.drawRectangle({ x: 60, y: y - 6, width: 475, height: 22, color: i % 2 ? rgb(1, 1, 1) : rgb(0.93, 0.93, 0.93) });
    page.drawText(names[i], { x: 70, y, size: 11, font, color: rgb(0.1, 0.1, 0.1) });
    page.drawText(String(v), { x: 470, y, size: 11, font, color: rgb(0.1, 0.1, 0.1) });
  });
  page.drawText('Red means a loss, green a gain: the hues must survive the dark theme.', { x: 60, y: 230, size: 11, font, color: rgb(0.7, 0.1, 0.1) });
  return doc.save();
}

async function imagePdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('Dark Passenger test: image');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const png = await doc.embedPng(encodePng(240, 160, (x, y) => [
    Math.round(40 + 200 * (x / 239)), Math.round(80 + 120 * (y / 159)), Math.round(200 - 150 * (x / 239)),
  ]));
  const page = doc.addPage([595, 842]);
  page.drawText('A photo must stay exactly as it is', { x: 60, y: 770, size: 18, font, color: rgb(0, 0, 0) });
  page.drawImage(png, { x: 60, y: 420, width: 480, height: 320 });
  page.drawText('Figure 1. Synthetic photo (smooth gradient).', { x: 60, y: 395, size: 11, font, color: rgb(0.2, 0.2, 0.2) });
  // A small dark "icon" drawn with vectors (should become light).
  page.drawCircle({ x: 80, y: 340, size: 14, color: rgb(0.1, 0.1, 0.1) });
  page.drawText('Icon drawn with vector shapes', { x: 104, y: 335, size: 11, font, color: rgb(0.1, 0.1, 0.1) });
  return doc.save();
}

// 7.12 (owner: "PowerPoint presentations in PDF, clever designs that might break the algorithms"):
// a designed slide deck. 1: full-bleed deep blue slide with white text; 2: light slide with a colored
// title band and a colored callout with white text; 3: white text on a full-slide photo with a dark
// translucent overlay; 4: overlapping translucent circles with labels on a pale tint.
async function slidesPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('Dark Passenger test: designed slides');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 960;
  const H = 540;
  const white = rgb(1, 1, 1);
  let p = doc.addPage([W, H]);
  p.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(0.06, 0.16, 0.42) });
  p.drawRectangle({ x: 0, y: 0, width: 18, height: H, color: rgb(0.98, 0.72, 0.1) });
  p.drawText('Quarterly review', { x: 70, y: 330, size: 54, font: bold, color: white });
  p.drawText('A full-bleed dark slide: it is already dark, keep it as designed', { x: 72, y: 280, size: 20, font, color: rgb(0.8, 0.86, 1) });
  p = doc.addPage([W, H]);
  p.drawRectangle({ x: 0, y: H - 90, width: W, height: 90, color: rgb(0.85, 0.2, 0.25) });
  p.drawText('Colored title band', { x: 50, y: H - 62, size: 34, font: bold, color: white });
  p.drawText('Body text on white paper, with a callout box on the right.', { x: 50, y: 360, size: 20, font, color: rgb(0.15, 0.15, 0.15) });
  p.drawRectangle({ x: 600, y: 140, width: 300, height: 220, color: rgb(0.12, 0.55, 0.35) });
  p.drawText('Callout:', { x: 625, y: 320, size: 22, font: bold, color: white });
  p.drawText('white text on green', { x: 625, y: 285, size: 20, font, color: white });
  const photo = await doc.embedPng(encodePng(320, 180, (x, y) => [
    Math.round(120 + 100 * Math.sin(x / 30)), Math.round(90 + 80 * (y / 179)), Math.round(60 + 140 * (x / 319)),
  ]));
  p = doc.addPage([W, H]);
  p.drawImage(photo, { x: 0, y: 0, width: W, height: H });
  p.drawRectangle({ x: 0, y: 0, width: W, height: 200, color: rgb(0, 0, 0), opacity: 0.55 });
  p.drawText('White text over a photo', { x: 50, y: 110, size: 44, font: bold, color: white });
  p.drawText('on a translucent dark strip: both must stay as they are', { x: 52, y: 70, size: 20, font, color: rgb(0.9, 0.9, 0.9) });
  p = doc.addPage([W, H]);
  p.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(0.95, 0.96, 1) });
  p.drawText('Overlapping shapes', { x: 50, y: 470, size: 34, font: bold, color: rgb(0.1, 0.1, 0.2) });
  const circles = [[380, 260, rgb(0.9, 0.3, 0.3)], [520, 260, rgb(0.2, 0.5, 0.9)], [450, 150, rgb(0.95, 0.75, 0.1)]];
  for (const [x, y, c] of circles) p.drawCircle({ x, y, size: 120, color: c, opacity: 0.55 });
  p.drawText('Design', { x: 300, y: 300, size: 18, font: bold, color: rgb(0.1, 0.1, 0.1) });
  p.drawText('Code', { x: 560, y: 300, size: 18, font: bold, color: rgb(0.1, 0.1, 0.1) });
  p.drawText('Data', { x: 430, y: 90, size: 18, font: bold, color: rgb(0.1, 0.1, 0.1) });
  return doc.save();
}

async function bigPdf() {
  const doc = await PDFDocument.create();
  doc.setTitle('Dark Passenger test: 100 pages');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = wrap(LOREM + ' ' + LOREM, font, 11, 475);
  for (let p = 1; p <= 100; p++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Section ${p}`, { x: 60, y: 770, size: 20, font, color: rgb(0, 0, 0) });
    let y = 735;
    for (let k = 0; k < 5; k++) for (const line of lines) { page.drawText(line, { x: 60, y, size: 11, font, color: rgb(0.1, 0.1, 0.1) }); y -= 15; }
    if (p === 100) page.drawText('The needle is on the last page.', { x: 60, y: y - 10, size: 11, font, color: rgb(0, 0, 0) });
    page.drawText(`Page ${p} of 100`, { x: 260, y: 30, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
  }
  return doc.save();
}

/** One page behind a password: a Standard security handler whose O/U match no password (not even ""). */
async function lockedPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('Secret', { x: 60, y: 770, size: 20, font, color: rgb(0, 0, 0) });
  const ctx = doc.context;
  const hex = (seed) => Array.from({ length: 32 }, (_, i) => ((i * 37 + seed * 11) & 255).toString(16).padStart(2, '0')).join('');
  ctx.trailerInfo.Encrypt = ctx.register(ctx.obj({ Filter: 'Standard', V: 1, R: 2, O: PDFHexString.of(hex(1)), U: PDFHexString.of(hex(2)), P: -4 }));
  ctx.trailerInfo.ID = ctx.obj([PDFHexString.of(hex(3).slice(0, 32)), PDFHexString.of(hex(3).slice(0, 32))]);
  return doc.save({ useObjectStreams: false });
}

async function main() {
  const out = path.resolve(process.argv[2] || path.join(__dirname, 'out', 'pdfs'));
  await mkdir(out, { recursive: true });
  for (const [name, make] of [['text.pdf', textPdf], ['chart.pdf', chartPdf], ['image.pdf', imagePdf], ['slides.pdf', slidesPdf], ['big.pdf', bigPdf], ['locked.pdf', lockedPdf]]) {
    const bytes = await make();
    await writeFile(path.join(out, name), bytes);
    console.log(`${name}  ${bytes.length} bytes`);
  }
  console.log(`-> ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
