// 4.122: style files of another host are read once more, so the indexes work.
const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

const answer = (text, { type = 'text/css', ok = true } = {}) => ({
  ok, headers: new Headers({ 'content-type': type, 'content-length': String(text.length) }), blob: async () => new Blob([text]),
});
const withFetch = async (reply, fn) => {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push([url, opts]); return reply(url); };
  try { return await fn(calls); } finally { globalThis.fetch = real; }
};

test('copyAllowed: web addresses only, not the font services', () => {
  assert.strictEqual(A.copyAllowed('https://b.example.com/a.css'), true);
  assert.strictEqual(A.copyAllowed('https://fonts.googleapis.com/css2?family=X'), false);
  for (const href of ['', null, 'blob:https://x/1', 'moz-extension://x/a.css', 'file:///a.css']) assert.strictEqual(A.copyAllowed(href), false);
});

test('fetchSheetText: no cookies, cache first; not CSS, refused, too big or with @import -> null', async () => {
  await withFetch(() => answer('.a{color:red}'), async (calls) => {
    assert.strictEqual((await A.fetchSheetText('https://x/a.css', 100)).text, '.a{color:red}');
    const { credentials, cache, mode } = calls[0][1];
    assert.deepStrictEqual({ credentials, cache, mode }, { credentials: 'omit', cache: 'force-cache', mode: 'cors' });
    assert.strictEqual(await A.fetchSheetText('https://x/a.css', 5), null);
  });
  await withFetch(() => answer(''), async () => assert.strictEqual((await A.fetchSheetText('https://x/a.css', 100)).text, ''));
  await withFetch(() => answer('<html>', { type: 'text/html' }), async () => assert.strictEqual(await A.fetchSheetText('https://x/a.css', 100), null));
  await withFetch(() => answer('.a{}', { ok: false }), async () => assert.strictEqual(await A.fetchSheetText('https://x/a.css', 100), null));
  await withFetch(() => answer('@import "b.css";'), async () => assert.strictEqual(await A.fetchSheetText('https://x/a.css', 100), null));
});

/** A page with these sheets, and what runs when its timers fire. */
function page(sheets) {
  const timers = [];
  class CSSStyleSheet { replace(text) { this.cssRules = [text]; return Promise.resolve(this); } }
  const doc = { readyState: 'complete', styleSheets: sheets, defaultView: { CSSStyleSheet, setTimeout: (fn) => timers.push(fn) } };
  return { doc, timers };
}
const blind = (href) => ({ href, get cssRules() { throw new Error('SecurityError'); } });

test('sheetsOf: the copy stands in for an unreadable sheet once it is read', async () => {
  const own = { href: null, cssRules: [] };
  const far = blind('https://cdn.example.com/a.css');
  const { doc, timers } = page([own, far]);
  await withFetch(() => answer('.a{color:red}'), async (calls) => {
    assert.strictEqual(A.sheetsOf(doc)[1], far);
    A.sheetsOf(doc); // asked twice, read once
    assert.strictEqual(timers.length, 1);
    await timers[0]();
    const after = A.sheetsOf(doc);
    assert.strictEqual(after[0], own);
    assert.deepStrictEqual(after[1].cssRules, ['.a{color:red}']);
    assert.strictEqual(calls.length, 1);
  });
});

test('sheetsOf: one refused file stops the reading for this page', async () => {
  const { doc, timers } = page([blind('https://cdn.example.com/b.css'), blind('https://cdn.example.com/c.css')]);
  await withFetch(() => { throw new TypeError('CORS'); }, async (calls) => {
    A.sheetsOf(doc);
    await timers[0]();
    A.sheetsOf(doc);
    assert.strictEqual(timers.length, 1);
    assert.strictEqual(calls.length, 1);
  });
});
