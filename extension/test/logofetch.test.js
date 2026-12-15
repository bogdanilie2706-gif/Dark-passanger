'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

function resp({ type = 'image/png', len = null, chunks = [new Uint8Array(10)], ok = true } = {}) {
  const headers = new Map();
  if (type !== null) headers.set('content-type', type);
  if (len !== null) headers.set('content-length', String(len));
  let i = 0;
  let cancelled = false;
  return {
    ok,
    headers: { get: (k) => (headers.has(k) ? headers.get(k) : null) },
    body: {
      getReader: () => ({
        read: async () => (cancelled || i >= chunks.length ? { done: true } : { done: false, value: chunks[i++] }),
        cancel: () => { cancelled = true; },
      }),
    },
  };
}
const ctl = () => { const c = { aborted: false, abort() { c.aborted = true; } }; return c; };

test('6.10b: only small rendered images are fetched', () => {
  assert.ok(A.logoFetchAllowed(48, 48));
  assert.ok(A.logoFetchAllowed(200, 200));
  assert.ok(A.logoFetchAllowed(400, 64)); // logo strip
  assert.ok(!A.logoFetchAllowed(201, 200));
  assert.ok(A.logoFetchAllowed(600, 160)); // a headline drawn as a picture (6.12)
  assert.ok(A.logoFetchAllowed(630, 98)); // haskell.org wordmark (4.100)
  assert.ok(!A.logoFetchAllowed(721, 100));
  assert.ok(!A.logoFetchAllowed(300, 161));
  assert.ok(!A.logoFetchAllowed(300, 200)); // not text-shaped
  assert.ok(!A.logoFetchAllowed(0, 10));
});

test('6.10b: small image responses are read', async () => {
  const c = ctl();
  const b = await A.readLimitedImage(resp({ len: 10 }), c);
  assert.ok(b && b.size === 10);
  assert.strictEqual(b.type, 'image/png');
  assert.strictEqual(c.aborted, false);
});

test('6.10b: non-image types are aborted', async () => {
  for (const type of ['text/html', 'application/json', null]) {
    const c = ctl();
    assert.strictEqual(await A.readLimitedImage(resp({ type }), c), null);
    assert.strictEqual(c.aborted, true);
  }
});

test('6.10b: Content-Length over 150 KB is aborted before reading', async () => {
  const c = ctl();
  assert.strictEqual(await A.readLimitedImage(resp({ len: 150 * 1024 + 1 }), c), null);
  assert.strictEqual(c.aborted, true);
});

test('6.10b: without Content-Length, reading stops past 150 KB', async () => {
  const c = ctl();
  const chunks = Array.from({ length: 4 }, () => new Uint8Array(50 * 1024));
  assert.strictEqual(await A.readLimitedImage(resp({ chunks, type: 'image/svg+xml' }), c), null);
  assert.strictEqual(c.aborted, true);
  const ok = await A.readLimitedImage(resp({ chunks: chunks.slice(0, 2), type: 'image/svg+xml; charset=utf-8' }), ctl());
  assert.strictEqual(ok.size, 100 * 1024);
  assert.strictEqual(ok.type, 'image/svg+xml');
});

test('6.10b: failed responses are dropped', async () => {
  assert.strictEqual(await A.readLimitedImage(resp({ ok: false }), ctl()), null);
});

test('6.12: mid-dark brown text on a transparent picture is inverted (goodreads headline)', () => {
  const w = 20, h = 10, d = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) if (p % 3 === 0) d.set([140, 100, 80, 255], p * 4);
  assert.ok(A.classifyIconPixels(d, w, h).invert);
});

test('4.83: black blocks with see-through letters (25% transparent) are inverted', () => {
  const w = 20, h = 10, d = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) if (p % 4 !== 0) d.set([0, 0, 0, 255], p * 4);
  assert.ok(A.classifyIconPixels(d, w, h).invert);
  for (let p = 0; p < w * h; p++) d.set(p % 4 !== 0 ? [120, 30, 30, 255] : [0, 0, 0, 0], p * 4);
  assert.ok(!A.classifyIconPixels(d, w, h).invert); // colored: not flipped
});

test('a big text-free tint keeps its darkening blend; text and hairlines get the swap (4.102)', () => {
  const box = (text, w, h) => ({ textContent: text, getBoundingClientRect: () => ({ width: w, height: h }) });
  assert.ok(A.isBlendOverlay(box('', 1280, 500))); // biblacad.ro hero overlay
  assert.ok(!A.isBlendOverlay(box('Global GDP', 200, 20))); // stripe eyebrow text
  assert.ok(!A.isBlendOverlay(box('', 1000, 1))); // stripe hairline
});
