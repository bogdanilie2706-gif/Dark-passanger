const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

const R = (left, top, width, height) => ({ left, top, width, height });

test('glyphOnShapes: dark letter on a yellow chip keeps its color (4.31, python.org)', () => {
  const chip = { rect: R(0, 0, 120, 30), L: 0.85, C: 0.16 };
  assert.strictEqual(A.glyphOnShapes(0.2, R(10, 8, 12, 14), [chip]), true);
});

test('glyphOnShapes: glyph outside the chip, light glyph, dark chip -> mapped as usual', () => {
  const chip = { rect: R(0, 0, 120, 30), L: 0.85, C: 0.16 };
  assert.strictEqual(A.glyphOnShapes(0.2, R(200, 8, 12, 14), [chip]), false);
  assert.strictEqual(A.glyphOnShapes(0.8, R(10, 8, 12, 14), [chip]), false);
  assert.strictEqual(A.glyphOnShapes(0.2, R(10, 8, 12, 14), [{ rect: R(0, 0, 120, 30), L: 0.3, C: 0.02 }]), false);
});

test('glyphOnShapes: a tiny dot is not a backdrop for a bigger glyph', () => {
  assert.strictEqual(A.glyphOnShapes(0.2, R(0, 0, 40, 40), [{ rect: R(18, 18, 4, 4), L: 0.9, C: 0.2 }]), false);
});

test('isMulticolorArtwork: two saturated hues = artwork, one hue or grays = icon', () => {
  assert.strictEqual(A.isMulticolorArtwork([{ C: 0.15, h: 250 }, { C: 0.17, h: 85 }, { C: 0, h: 0 }]), true);
  assert.strictEqual(A.isMulticolorArtwork([{ C: 0.15, h: 250 }, { C: 0.14, h: 252 }]), false);
  assert.strictEqual(A.isMulticolorArtwork([{ C: 0.01, h: 0 }, { C: 0.02, h: 90 }]), false);
});

test('sameInk: pieces of one wordmark are not each other\'s backdrop (4.82)', () => {
  assert.strictEqual(A.sameInk({ r: 54, g: 66, b: 184 }, { r: 54, g: 66, b: 184 }), true);
  assert.strictEqual(A.sameInk({ r: 255, g: 212, b: 59 }, { r: 30, g: 65, b: 94 }), false);
});

test('a line drawing with white surfaces is black and white too (4.79)', () => {
  const white = { L: 1, C: 0 };
  assert.equal(A.isBlackAndWhite([white], [{ L: 0.13, C: 0.02 }]), true);
  assert.equal(A.isBlackAndWhite([white], []), false); // a plain white icon
  assert.equal(A.isBlackAndWhite([white], [{ L: 0.6, C: 0.2 }]), false); // colored outline
  assert.equal(A.isBlackAndWhite([], [{ L: 0.13, C: 0 }]), false); // lines only: nothing to invert
});

test('isScrimIcon: a see-through black heart with a white outline stays (4.73, airbnb.com)', () => {
  const c = (r, a) => ({ r, g: r, b: r, a });
  assert.equal(A.isScrimIcon(c(0, 0.5), c(255, 1)), true);
  assert.equal(A.isScrimIcon(c(0, 1), c(255, 1)), false); // solid black
  assert.equal(A.isScrimIcon(c(0, 0.5), c(34, 1)), false); // dark outline
  assert.equal(A.isScrimIcon(c(0, 0.5), null), false);
});

// A small stand-in for an element with an inline style.
function styled(decls) {
  const map = new Map(Object.entries(decls));
  const el = {
    dataset: {},
    style: {
      getPropertyValue: (p) => (map.get(p) || [''])[0],
      setProperty: (p, v, prio = '') => map.set(p, [v, prio]),
      removeProperty: (p) => map.delete(p),
    },
    getAttribute: () => [...map].map(([p, [v, i]]) => `${p}: ${v}${i ? ' !important' : ''};`).join(' ') || null,
    removeAttribute: () => map.clear(),
    map,
  };
  return el;
}

test('restoreOwn: the inline value the page had comes back (4.73, airbnb.com icons)', () => {
  const el = styled({ stroke: ['rgb(204, 204, 204)', 'important'], fill: ['none', ''], color: ['red', ''] });
  const st = {
    written: new WeakMap([[el, new Map([['stroke', 'rgb(204, 204, 204)'], ['color', 'rgb(1, 1, 1)']])]]),
    siteInline: new WeakMap([[el, new Map([['stroke', ['currentcolor', '']], ['color', ['blue', '']]])]]),
    after: new WeakMap(),
  };
  A.restoreOwn(st, el);
  assert.deepEqual(el.map.get('stroke'), ['currentcolor', '']);
  assert.deepEqual(el.map.get('color'), ['red', '']); // changed by the page since: kept
});

test('keepsMapLook: satellite and dark maps get no filter, street maps do (4.81)', () => {
  assert.equal(A.keepsMapLook('Map data ©2026 Google', []), false);
  assert.equal(A.keepsMapLook('Imagery ©2026 Airbus, Maxar Technologies', []), true);
  assert.equal(A.keepsMapLook('© OpenStreetMap contributors', ['https://tile.openstreetmap.org/5/17/11.png']), false);
  assert.equal(A.keepsMapLook('© OpenStreetMap © CARTO', ['https://a.basemaps.cartocdn.com/dark_all/5/17/11.png']), true);
});

test('insideBigArtwork: nodes of a huge multicolor drawing are skipped; small, black-only or growing drawings are not (4.104)', () => {
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (count, fills) => {
    const svg = { namespaceURI: NS, localName: 'svg', parentElement: null, nodes: [] };
    for (let i = 0; i < count; i++) {
      const n = { namespaceURI: NS, localName: 'path', fill: fills[i % fills.length], parentElement: svg,
        closest: (sel) => (sel === 'svg' ? svg : null) };
      svg.nodes.push(n);
    }
    svg.getElementsByTagName = () => svg.nodes;
    svg.querySelectorAll = () => svg.nodes;
    return svg;
  };
  const win = { getComputedStyle: (n) => ({ fill: n.fill, stroke: 'none' }) };
  const color = mk(500, ['rgb(88, 204, 2)', 'rgb(255, 150, 0)', 'rgb(30, 176, 246)', 'rgb(0, 0, 0)']);
  assert.strictEqual(A.insideBigArtwork(color.nodes[3], win), color);
  assert.strictEqual(A.insideBigArtwork(color, win), null, 'the svg itself is still themed');
  assert.strictEqual(A.insideBigArtwork(mk(50, ['rgb(88, 204, 2)', 'rgb(255, 150, 0)']).nodes[0], win), null, 'small icon');
  assert.strictEqual(A.insideBigArtwork(mk(500, ['rgb(0, 0, 0)', 'rgb(255, 255, 255)']).nodes[0], win), null, 'black and white');
  assert.strictEqual(A.insideBigArtwork({ namespaceURI: 'http://www.w3.org/1999/xhtml', localName: 'div' }, win), null);
  // A drawing still being built is decided later, not cached as "no".
  const grow = mk(10, ['rgb(88, 204, 2)', 'rgb(255, 150, 0)']);
  assert.strictEqual(A.insideBigArtwork(grow.nodes[0], win), null);
  const more = mk(500, ['rgb(88, 204, 2)', 'rgb(255, 150, 0)']);
  grow.nodes = more.nodes;
  for (const n of grow.nodes) n.closest = (sel) => (sel === 'svg' ? grow : null);
  assert.strictEqual(A.insideBigArtwork(grow.nodes[0], win), grow);
});

test('insideBigArtwork: a small animated drawing counts once its parts have colors (4.110)', () => {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = { namespaceURI: NS, localName: 'svg', parentElement: null, nodes: [], lottie: true };
  for (let i = 0; i < 120; i++) {
    svg.nodes.push({ namespaceURI: NS, localName: 'path', own: null, parentElement: svg,
      closest: (sel) => (sel === 'svg' ? svg : null), getAttribute: (a) => (a === 'fill' ? svg.nodes[i].own : null) });
  }
  svg.getElementsByTagName = () => svg.nodes;
  svg.querySelectorAll = (sel) => (sel.startsWith('[fill]') ? svg.nodes.filter((n) => n.own) : svg.nodes);
  svg.querySelector = () => (svg.lottie ? {} : null);
  const win = { getComputedStyle: () => ({ fill: 'rgb(228, 228, 228)', stroke: 'none' }) }; // our color on it
  const node = svg.nodes[0];
  for (let i = 0; i < 20; i++) assert.strictEqual(A.insideBigArtwork(node, win), null, 'no part has a color yet');
  svg.nodes.forEach((n, i) => { n.own = ['rgb(88,204,2)', 'rgb(255,150,0)', 'rgb(255,255,255)'][i % 3]; });
  svg.lottie = false;
  assert.strictEqual(A.insideBigArtwork(node, win), null, 'an ordinary small svg is judged part by part');
  svg.lottie = true;
  assert.strictEqual(A.insideBigArtwork(node, win), svg);
});

test('glyphOnSvgShape: a dark plate under a light wordmark keeps its color, a dark icon rect does not (4.126)', () => {
  const draw = (nodes, viewBox = '0 0 317 60') => {
    const svg = { getAttribute: () => viewBox };
    svg.nodes = nodes.map(([localName, fill, w, h]) => ({ localName, fill, ownerSVGElement: svg, closest: () => null,
      getAttribute: (a) => ({ width: w, height: h })[a] || null, getBoundingClientRect: () => R(0, 0, Number(w) || 10, Number(h) || 10) }));
    svg.querySelectorAll = () => svg.nodes;
    return svg.nodes;
  };
  const win = { getComputedStyle: (n) => ({ fill: n.fill, stroke: 'none' }) };
  const keeps = (nodes, i = 0) => A.glyphOnSvgShape(nodes[i], win, new WeakMap(), nodes[i].fill);
  const NAVY = 'rgb(2, 57, 83)', WHITE = 'rgb(255, 255, 255)', ORANGE = 'rgb(250, 174, 57)';
  assert.strictEqual(keeps(draw([['rect', NAVY, '317', '60'], ['path', ORANGE], ['path', WHITE]])), true);
  assert.strictEqual(keeps(draw([['rect', NAVY, '317', '60']])), false, 'nothing light on it: ink');
  assert.strictEqual(keeps(draw([['rect', NAVY, '40', '8'], ['path', ORANGE]])), false, 'a bar of an icon');
  assert.strictEqual(keeps(draw([['path', WHITE], ['rect', NAVY, '317', '60']]), 1), false, 'not the ground of the drawing');
});

test('templatePaint: paint a <symbol> does not set comes from its <use>, and the box gets its style back (oxfam.org.uk)', () => {
  const NS = 'http://www.w3.org/2000/svg';
  const style = () => { const m = new Map(); return { m, setProperty: (p, v) => m.set(p, v) }; };
  const box = { attr: null, style: style(), closest: () => null, getAttribute() { return this.attr; }, removeAttribute() { this.style.m.clear(); }, setAttribute(n, v) { this.attr = v; this.style.m.clear(); } };
  const sym = { parentElement: box };
  const el = (own) => ({ namespaceURI: NS, own, closest: () => sym });
  const plain = el({}), red = el({ fill: 'rgb(255, 0, 0)' }), current = el({ fill: 'color' });
  const outside = { namespaceURI: NS, closest: () => null };
  const win = { getComputedStyle: (e) => {
    const color = box.style.m.get('color');
    const get = (p) => (e.own[p] === 'color' ? color : e.own[p] || box.style.m.get(p));
    return { fill: get('fill'), stroke: get('stroke'), color };
  } };
  const out = A.templatePaint([plain, red, current, outside], win);
  assert.deepStrictEqual(out.get(plain), { fill: true, stroke: true, color: true });
  assert.strictEqual(out.get(red).fill, false);
  assert.strictEqual(out.get(current).fill, true);
  assert.strictEqual(out.has(outside), false);
  assert.strictEqual(box.style.m.size, 0);
});

test('isNamedLogo: a wide picture alone in a link named as logo (lunduniversity.lu.se)', () => {
  assert.strictEqual(A.isNamedLogo('Lund_university_L_CMYK.svg', '', 'image', 530, 109, 'header-logo__link '), true);
  assert.strictEqual(A.isNamedLogo('Lund_university_L_CMYK.svg', '', 'image', 530, 109, ''), false);
  assert.strictEqual(A.isNamedLogo('site-logo.png', '', '', 530, 109, ''), false);
  assert.strictEqual(A.isNamedLogo('hero.png', '', '', 900, 160, 'logo-link'), false);
});

test('usePaintVars: colors an svg hands to its <use> in custom properties (thepioneerwoman.com)', () => {
  const style = ['--primary', '--size', '--dp-a1', 'height'];
  const cs = { getPropertyValue: (n) => ({ '--primary': ' rgb(0, 0, 0)', '--size': '48px', '--dp-a1': 'rgb(1, 1, 1)' })[n] };
  const el = { localName: 'svg', style, querySelector: () => ({}) };
  assert.deepStrictEqual(A.usePaintVars(el, cs), [['--primary', 'rgb(0, 0, 0)']]);
  assert.deepStrictEqual(A.usePaintVars({ ...el, querySelector: () => null }, cs), []);
});

test('isDarkSymbol: a drawing of a sprite file with dark paint of its own (savethechildren.org.uk)', () => {
  const file = '<svg><symbol viewBox="0 0 24 24" fill="none" id="search"><path d="M0 0" fill="#303952" /></symbol>' +
    '<symbol id="plain"><path d="M0 0"/></symbol><symbol id="cur"><path fill="currentColor" d="M0 0"/></symbol>' +
    '<symbol id="two"><path fill="#000"/><path fill="#fff"/></symbol><symbol id="red"><path fill="#da291c"/></symbol>' +
    '<symbol id="st"><path style="fill:#111;stroke:none"/></symbol></svg>';
  assert.strictEqual(A.isDarkSymbol(file, 'search'), true);
  assert.strictEqual(A.isDarkSymbol(file, 'st'), true);
  for (const id of ['plain', 'cur', 'two', 'red', 'missing', 'a(b']) assert.strictEqual(A.isDarkSymbol(file, id), false, id);
});

test('isToneOnTone: a glow in the color of its button is not ink (todoist.com)', () => {
  const c = (r, g, b) => ({ r, g, b, a: 1 });
  const red = c(220, 65, 48);
  assert.strictEqual(A.isToneOnTone(red, red), true);
  assert.strictEqual(A.isToneOnTone(c(238, 100, 73), red), true);
  assert.strictEqual(A.isToneOnTone(c(255, 255, 255), red), false);
  assert.strictEqual(A.isToneOnTone(c(120, 20, 10), red), false);
  assert.strictEqual(A.isToneOnTone(c(120, 120, 120), c(125, 125, 125)), false);
});

test('glyphOnSvgShape: a dark disc under a light gray arrow stays dark (specialized.com)', () => {
  const make = (discFill, signFill) => {
    const svg = { getAttribute: () => '0 0 40 40' };
    const node = (localName, fill, x, w) => ({ localName, fill, ownerSVGElement: svg, closest: () => null, getAttribute: () => null,
      getBoundingClientRect: () => ({ left: x, top: x, width: w, height: w }), compareDocumentPosition: () => 2 });
    svg.nodes = [node('circle', discFill, 2, 36), node('path', signFill, 11, 17)];
    svg.querySelectorAll = () => svg.nodes;
    return svg.nodes[0];
  };
  const win = { getComputedStyle: (e) => ({ fill: e.fill, stroke: 'none' }) };
  const keeps = (disc, sign) => A.glyphOnSvgShape(make(disc, sign), win, new Map(), disc);
  assert.strictEqual(keeps('rgb(70, 70, 70)', 'rgb(184, 184, 184)'), true);
  assert.notStrictEqual(keeps('rgb(70, 70, 70)', 'rgb(90, 90, 90)'), true);
});
