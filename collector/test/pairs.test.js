import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseColor, luminance, matchElements, rowsForPair, buildRows, computeStats, siteHost } from '../pairs-lib.js';

test('parseColor formats', () => {
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), [1, 2, 3, 1]);
  assert.deepEqual(parseColor('rgba(0, 0, 0, 0)'), [0, 0, 0, 0]);
  assert.deepEqual(parseColor('rgb(10 20 30 / 50%)'), [10, 20, 30, 0.5]);
  assert.deepEqual(parseColor('color(srgb 1 0 0 / 0.25)'), [255, 0, 0, 0.25]);
  assert.equal(parseColor('oklch(0.5 0.1 20)'), null);
  assert.equal(parseColor(''), null);
});
test('luminance', () => {
  assert.equal(luminance([255, 255, 255]), 1);
  assert.equal(luminance([0, 0, 0]), 0);
});

const el = (key, o = {}) => ({ key, tag: 'div', bg: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', border: null, effBg: 'rgb(255, 255, 255)', parentBg: 'rgb(255, 255, 255)', w: 100, h: 80, depth: 3, fs: 16, fw: 400, hasText: true, ...o });

test('matchElements: matches by key, drops unmatched and duplicates', () => {
  const m = matchElements([el('a'), el('b'), el('c'), el('c')], [el('a'), el('c'), el('d')]);
  assert.equal(m.total, 4);
  assert.equal(m.matched, 1);
  assert.equal(m.pairs[0][0].key, 'a');
});
test('rowsForPair: bg/text/link/border, skips both-transparent', () => {
  const l = el('a', { bg: 'rgba(0, 0, 0, 0)', border: 'rgb(200, 200, 200)' });
  const d = el('a', { bg: 'rgba(0, 0, 0, 0)', color: 'rgb(240, 240, 240)', border: 'rgb(60, 60, 60)' });
  const rows = rowsForPair('x.com', 'docs', l, d);
  assert.deepEqual(rows.map((r) => r.prop), ['text', 'border']);
  const lk = rowsForPair('x.com', 'docs', el('a', { isLink: true }), el('a', { isLink: true, bg: 'rgb(0, 0, 0)' }));
  assert.deepEqual(lk.map((r) => r.prop), ['bg', 'link']);
  assert.equal(lk[0].ctx.areaFrac, 0.008);
  assert.deepEqual(lk[0].ctx.parentBgLight, [255, 255, 255, 1]);
});
test('rowsForPair: no text means no text row; no page text stored', () => {
  const rows = rowsForPair('x.com', 'docs', el('a', { hasText: false }), el('a', { hasText: false }));
  assert.deepEqual(rows.map((r) => r.prop), ['bg']);
  assert.ok(!JSON.stringify(rows).includes('innerText'));
});
test('buildRows + computeStats', () => {
  const light = [el('a'), el('b')];
  const dark = [el('a', { bg: 'rgb(20, 20, 20)', color: 'rgb(230, 230, 230)' })];
  const b = buildRows('x.com', 'docs', light, dark);
  assert.equal(b.matched, 1);
  const st = computeStats([...b.rows, { meta: true, site: 'x.com', lightTotal: b.total, darkTotal: b.darkTotal, matched: b.matched }]);
  assert.equal(st.sites, 1);
  assert.equal(st.perProperty.bg, 1);
  assert.equal(st.matchRate['x.com'].rate, 0.5);
  assert.equal(st.sanity.bgDarkerShare.share, 1);
});
test('siteHost strips www', () => assert.equal(siteHost('https://www.a.com/x'), 'a.com'));
