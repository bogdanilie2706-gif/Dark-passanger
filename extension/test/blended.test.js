'use strict';
// 4.147: pictures the site blends with its light page are looked at in every frame while the page loads.
const test = require('node:test');
const assert = require('node:assert');
const { watchBlended } = require('../lib/apply.js');

function page() {
  const frames = [];
  const read = [];
  const img = (name, blend, complete) => ({
    name, localName: 'img', complete, naturalWidth: complete ? 160 : 0, naturalHeight: 160, currentSrc: name, isConnected: true, dataset: {},
    blend, style: { getPropertyValue: () => '', setProperty() {} }, hasAttribute: () => false, getAttribute: () => null,
    getBoundingClientRect: () => { read.push(name); return { width: 160, height: 160 }; },
  });
  const win = { requestAnimationFrame: (f) => frames.push(f), getComputedStyle: (el) => ({ mixBlendMode: el.blend, filter: 'none' }) };
  const doc = { readyState: 'loading', styleSheets: [], images: [], defaultView: win, createElement: () => { throw new Error('no canvas here'); } };
  return { doc, win, read, img, frame: () => frames.splice(0).forEach((f) => f()), waiting: () => frames.length };
}

test('watchBlended: a multiplied picture is handled in the frame it is loaded in, others are not measured', () => {
  const p = page();
  const chip = p.img('chip', 'multiply', false);
  p.doc.images = [chip, p.img('photo', 'normal', true)];
  watchBlended(p.doc, p.win);
  p.frame();
  assert.deepStrictEqual(p.read, []); // nothing to do yet
  chip.complete = true;
  chip.naturalWidth = 160;
  p.frame();
  assert.ok(p.read.length > 0 && p.read.every((n) => n === 'chip'));
  const n = p.read.length;
  p.frame();
  assert.strictEqual(p.read.length, n); // once
});

test('watchBlended: a stylesheet that arrives later brings the blend mode; stopping ends the frames', () => {
  const p = page();
  const chip = p.img('chip', 'normal', true);
  p.doc.images = [chip];
  const stop = watchBlended(p.doc, p.win);
  p.frame();
  assert.deepStrictEqual(p.read, []);
  chip.blend = 'multiply';
  p.doc.styleSheets = [{}];
  p.frame();
  assert.ok(p.read.includes('chip'));
  stop();
  p.frame();
  assert.strictEqual(p.waiting(), 0);
});
