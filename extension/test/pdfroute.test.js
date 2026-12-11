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
