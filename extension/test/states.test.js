const test = require('node:test');
const assert = require('node:assert');
const Color = require('../lib/color.js');
const A = require('../lib/apply.js');

const style = (o) => ({ getPropertyValue: (p) => o[p] || '' });
const rule = (selectorText, o, cssRules = []) => ({ selectorText, style: style(o), cssRules });
const text = { r: 229, g: 233, b: 240, a: 1 };
const bg = (v) => ({ r: v, g: v, b: v, a: 1 });

test('state rules: only those that set a background, with media and nesting (4.106)', () => {
  const sheet = {
    cssRules: [
      rule('.a', { 'background-color': '#fff' }),
      rule('.a:hover, .b', { 'background-color': '#fff' }),
      rule('.c:hover', { color: 'red' }),
      { media: { mediaText: '(hover: hover)' }, cssRules: [rule('.g:hover .x', { background: 'var(--s)' })] },
      rule('.n', {}, [rule('&:focus', { 'background-color': '#eee' })]),
    ],
  };
  assert.deepStrictEqual(A.stateBgRules([sheet]), [
    { sel: '.a:hover', value: '#fff', media: [] },
    { sel: '.g:hover .x', value: 'var(--s)', media: ['(hover: hover)'] },
    { sel: ':is(.n):focus', value: '#eee', media: [] },
  ]);
  const closed = { get cssRules() { throw new Error('SecurityError'); } };
  assert.deepStrictEqual(A.stateBgRules([closed]), []);
});

test('fillVars: nested variables, fallbacks, unknown ones and loops', () => {
  const vars = { '--a': 'hsl(var(--b))', '--b': '0 0% 95%', '--l': 'var(--l)' };
  const get = (n) => vars[n];
  assert.strictEqual(A.fillVars('var(--a)', get), 'hsl(0 0% 95%)');
  assert.strictEqual(A.fillVars('var(--x, rgb(1, 2, 3))', get), 'rgb(1, 2, 3)');
  assert.strictEqual(A.fillVars('var(--x)', get), null);
  assert.strictEqual(A.fillVars('var(--l)', get), null);
});

test('stateBg: light hover turns dark and visible, readable colors and faint tints stay', () => {
  const out = A.stateBg(bg(241), bg(25), text);
  assert.ok(Color.contrast(out, text) >= 4.5 && Color.rgbToOklch(out).l >= 0.28);
  const blue = { r: 0, g: 70, b: 180, a: 1 };
  assert.strictEqual(A.stateBg(blue, bg(25), text), blue);
  const tint = { r: 0, g: 0, b: 0, a: 0.05 };
  assert.strictEqual(A.stateBg(tint, bg(25), text), tint);
});

test('a bar or card gets the mapped color itself on hover; selectors at rest (4.118)', () => {
  const m = bg(19);
  assert.deepStrictEqual(A.stateBg(bg(255), m, text, false), m);
  assert.strictEqual(A.restSelector('.bar:hover .x'), '.bar .x');
  assert.strictEqual(A.restSelector('.b:focus-visible::before'), '.b');
  assert.strictEqual(A.restSelector('.b:not(:hover)'), '');
  assert.strictEqual(A.restSelector(':hover > a'), '');
});

test('stateCss: kept buttons left out, pseudo-elements after the guard, odd selectors skipped', () => {
  const r = (sel, media = []) => ({ sel, value: 'x', media });
  const css = A.stateCss([r('.a:hover'), r('.a:hover::before', ['print']), r('.a:hover > ::after'), r('i:focus::placeholder'), r('.a}b:hover')], () => 'red').split('\n');
  assert.deepStrictEqual(css, [
    ':is(.a:hover):not([data-dp-keep],[data-dp-keep] *){background-color:red !important}',
    '@media print{:is(.a:hover):not([data-dp-keep],[data-dp-keep] *,#dark-passenger-none)::before{background-color:red !important}}',
  ]);
});

test('a strong plain button that would melt into the page is raised, others stay (4.113)', () => {
  const out = A.liftPlainButton(bg(11), bg(255), bg(14), bg(14));
  assert.ok(Color.contrast(out, bg(14)) > 1.4 && Color.contrast(out, bg(255)) >= 4.5);
  const m = bg(14);
  assert.strictEqual(A.liftPlainButton(bg(240), bg(255), m, bg(14)), m); // faint on the light page too
  const other = bg(60);
  assert.strictEqual(A.liftPlainButton(bg(11), bg(255), other, bg(14)), other);
});

test('hiderOf: a picture hidden alone, with its slide, or not at all (4.112)', () => {
  const win = { getComputedStyle: (e) => ({ opacity: String(e.op), visibility: e.vis }) };
  const node = (op, vis, parentElement) => ({ op, vis, parentElement, checkVisibility() { for (let e = this; e; e = e.parentElement) if (e.op === 0 || e.vis !== 'visible') return false; return true; } });
  const page = node(1, 'visible', null);
  const slide = node(0, 'visible', page);
  assert.equal(A.hiderOf(node(1, 'visible', page), win), null);
  const alone = node(0, 'visible', page);
  assert.equal(A.hiderOf(alone, win), alone);
  assert.equal(A.hiderOf(node(1, 'visible', node(1, 'visible', slide)), win), slide);
  const off = node(1, 'hidden', page);
  assert.equal(A.hiderOf(node(1, 'hidden', off), win), off);
});

test('motionOnly: a re-theme stops color fades, never movements (4.109)', () => {
  assert.equal(A.motionOnly('transform, background-color, opacity'), 'transform, opacity');
  assert.equal(A.motionOnly('color, box-shadow, fill, --brand'), 'none');
  assert.equal(A.motionOnly('none'), 'none');
  assert.match(A.motionOnly('all'), /transform.*opacity/);
  assert.doesNotMatch(A.motionOnly('all'), /color|shadow|all/);
});

test('shownBox: a picture cut off by its own card is not under a text outside it (4.121, stripe.com)', () => {
  const win = { getComputedStyle: (e) => e.cs };
  const node = (cs, box, parent, holds = []) => ({ cs: { position: 'static', overflow: 'visible', ...cs }, parentElement: parent, getBoundingClientRect: () => ({ left: box[0], top: box[1], right: box[2], bottom: box[3] }), contains: (e) => holds.includes(e) });
  const h = {};
  const page = node({}, [0, 0, 1280, 5000], null, [h]);
  const photo = { left: 33, top: 247, right: 893, bottom: 959 };
  const pic = (card, cs) => ({ ...node(cs, [33, 247, 893, 959], card) });
  const abs = { position: 'absolute' };
  assert.strictEqual(A.shownBox(pic(node({ ...abs, overflow: 'hidden' }, [33, 959, 33, 959], page), abs), h, win, photo), null);
  assert.deepStrictEqual(A.shownBox(pic(node({ ...abs, overflow: 'hidden' }, [33, 900, 834, 1629], page), abs), h, win, photo), { left: 33, top: 900, right: 834, bottom: 959 });
  // a static box does not cut an absolute picture; a box that also holds the text does not count
  assert.deepStrictEqual(A.shownBox(pic(node({ overflow: 'hidden' }, [33, 959, 33, 959], page), abs), h, win, photo), photo);
  assert.deepStrictEqual(A.shownBox(pic(node({ ...abs, overflow: 'hidden' }, [33, 959, 33, 959], page, [h]), abs), h, win, photo), photo);
});

test('cutOffFrom: a text waiting outside its slider is not on the picture beside it (4.165, simplyrecipes.com)', () => {
  const win = { getComputedStyle: (e) => e.cs };
  const node = (cs, box, parent, holds = []) => ({ cs: { position: 'static', overflow: 'visible', ...cs }, parentElement: parent, getBoundingClientRect: () => ({ left: box[0], top: box[1], right: box[2], bottom: box[3] }), contains: (e) => holds.includes(e) });
  const pic = {};
  const page = node({}, [0, 0, 1280, 5000], null, [pic]);
  const photo = { left: 657, top: 140, right: 1248, bottom: 720 };
  const name = (box, cs = {}) => node(cs, [691, 430, 845, 448], box);
  assert.strictEqual(A.cutOffFrom(name(node({ overflow: 'hidden' }, [66, 410, 591, 640], page)), pic, win, photo), true);
  assert.strictEqual(A.cutOffFrom(name(node({}, [66, 410, 591, 640], page)), pic, win, photo), false); // nothing cuts it
  assert.strictEqual(A.cutOffFrom(name(node({ overflow: 'hidden' }, [691, 470, 845, 470], page)), pic, win, photo), false); // rises from a mask on the photo
  assert.strictEqual(A.cutOffFrom(name(node({ overflow: 'hidden' }, [66, 410, 591, 640], page, [pic])), pic, win, photo), false); // a slider that holds both
  assert.strictEqual(A.cutOffFrom(name(node({ overflow: 'hidden' }, [66, 410, 591, 640], page), { position: 'absolute' }), pic, win, photo), false); // does not cut an absolute text
});
