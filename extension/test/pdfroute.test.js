'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../lib/pdfroute.js');

const VIEWER = 'moz-extension://x/pdf/viewer.html';
const det = (over = {}) => ({
  method: 'GET', statusCode: 200, url: 'https://example.org/a/paper.pdf',
  responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }], ...over,
});

test('inline PDFs open in the viewer', () => {
  assert.strictEqual(R.pdfRedirect(det(), { enabled: true, viewer: VIEWER }),
    VIEWER + '?file=' + encodeURIComponent('https://example.org/a/paper.pdf'));
});

test('downloads, POSTs, errors, other types and the off switch are left alone', () => {
  const off = (d, enabled = true) => R.pdfRedirect(d, { enabled, viewer: VIEWER });
  assert.strictEqual(off(det(), false), null);
  assert.strictEqual(off(det({ method: 'POST' })), null);
  assert.strictEqual(off(det({ statusCode: 404 })), null);
  assert.strictEqual(off(det({ responseHeaders: [{ name: 'content-type', value: 'text/html' }] })), null);
  assert.strictEqual(off(det({ responseHeaders: [
    { name: 'Content-Type', value: 'application/pdf' },
    { name: 'Content-Disposition', value: 'attachment; filename="x.pdf"' }] })), null);
});

test('octet-stream counts only with a .pdf path', () => {
  const bin = [{ name: 'Content-Type', value: 'application/octet-stream' }];
  assert.ok(R.isInlinePdf(det({ responseHeaders: bin })));
  assert.ok(!R.isInlinePdf(det({ responseHeaders: bin, url: 'https://example.org/file.zip' })));
});

test('bypass lets one load through to Firefox\'s viewer', () => {
  const bypass = new Set(['https://example.org/a/paper.pdf']);
  assert.strictEqual(R.pdfRedirect(det(), { enabled: true, bypass, viewer: VIEWER }), null);
  assert.ok(R.pdfRedirect(det(), { enabled: true, bypass, viewer: VIEWER }));
});

test('6.10c: a PDF waits for the stored switch after the event page wakes', async () => {
  let release;
  const setting = { loaded: false, enabled: true, ready: new Promise((r) => { release = r; }) };
  const p = R.blockingResponse(det(), setting, { viewer: VIEWER });
  assert.ok(p && typeof p.then === 'function');
  setting.enabled = false; // storage says off
  setting.loaded = true;
  release();
  assert.strictEqual(await p, undefined);
});

test('6.10c: loaded switch answers at once; non-PDFs never wait', () => {
  const on = { loaded: true, enabled: true, ready: null };
  assert.deepStrictEqual(R.blockingResponse(det(), on, { viewer: VIEWER }),
    { redirectUrl: VIEWER + '?file=' + encodeURIComponent('https://example.org/a/paper.pdf') });
  const waiting = { loaded: false, enabled: true, ready: new Promise(() => {}) };
  const html = det({ url: 'https://example.org/', responseHeaders: [{ name: 'Content-Type', value: 'text/html' }] });
  assert.strictEqual(R.blockingResponse(html, waiting, { viewer: VIEWER }), undefined);
});
