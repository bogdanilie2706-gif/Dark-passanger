import test from 'node:test';
import assert from 'node:assert';
import zlib from 'node:zlib';
import { lightShare, decodePng } from '../flash-check.js';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// pixels: array of rows, each row an array of [r,g,b]; filter 0 (None) or 1 (Sub).
function makePng(pixels, filter = 0) {
  const h = pixels.length, w = pixels[0].length;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  for (const row of pixels) {
    const bytes = row.flat();
    const out = [filter];
    for (let i = 0; i < bytes.length; i++) {
      out.push(filter === 1 ? (bytes[i] - (i >= 3 ? bytes[i - 3] : 0)) & 255 : bytes[i]);
    }
    rows.push(Buffer.from(out));
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const halfHalf = Array.from({ length: 16 }, () =>
  Array.from({ length: 16 }, (_, x) => (x < 8 ? [255, 255, 255] : [0, 0, 0])));

test('lightShare: left half white, right half black is ~0.5 (filter 0)', () => {
  assert.ok(Math.abs(lightShare(makePng(halfHalf, 0), 0.5, 1) - 0.5) < 1e-9);
});

test('lightShare: Sub-filtered rows are unfiltered correctly', () => {
  const png = makePng(halfHalf, 1);
  const { width, height, channels, data } = decodePng(png);
  assert.deepStrictEqual([width, height, channels], [16, 16, 3]);
  assert.deepStrictEqual([...data.subarray(0, 3)], [255, 255, 255]);
  assert.deepStrictEqual([...data.subarray(8 * 3, 8 * 3 + 3)], [0, 0, 0]);
  assert.ok(Math.abs(lightShare(png, 0.5, 1) - 0.5) < 1e-9);
});

test('lightShare: all black is 0, all white is 1', () => {
  const black = Array.from({ length: 16 }, () => Array.from({ length: 16 }, () => [10, 10, 10]));
  const white = Array.from({ length: 16 }, () => Array.from({ length: 16 }, () => [250, 250, 250]));
  assert.strictEqual(lightShare(makePng(black), 0.5, 4), 0);
  assert.strictEqual(lightShare(makePng(white), 0.5, 4), 1);
});

test('pageBgChanges counts background changes after the theme is applied', async () => {
  const { pageBgChanges } = await import('../flash-check.js');
  const fr = (bg, a) => ({ bg, a });
  assert.equal(pageBgChanges([fr('white', ''), fr('rgb(1, 1, 1)', 'm'), fr('rgb(1, 1, 1)', 'm')]), 0);
  assert.equal(pageBgChanges([fr('rgb(1, 1, 1)', 'm'), fr('rgb(9, 9, 9)', 'm'), fr('rgb(1, 1, 1)', 'm')]), 2);
});
