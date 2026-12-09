const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../lib/model.js');

const MODEL = path.join(__dirname, '..', 'model', 'model.json');
const PARITY = path.join(__dirname, 'fixtures', 'model-parity.json');

test('oklab roundtrip', () => {
  for (const c of [[255, 255, 255], [0, 0, 0], [3, 102, 214], [200, 30, 90]]) {
    assert.deepStrictEqual(M.oklabToRgb(M.rgbToOklab(c)), c);
  }
});

test('features and predictions match Python (model/export.py parity file)', { skip: !fs.existsSync(PARITY) && 'no parity file' }, () => {
  const model = JSON.parse(fs.readFileSync(MODEL, 'utf8'));
  const parity = JSON.parse(fs.readFileSync(PARITY, 'utf8'));
  assert.strictEqual(parity.version, model.version, 'parity file is from another model export');
  let maxX = 0, maxY = 0;
  for (const c of parity.cases) {
    const x = M.features(c.row, c.palette);
    assert.strictEqual(x.length, model.features.length);
    x.forEach((v, i) => { maxX = Math.max(maxX, Math.abs(v - c.x[i]) / Math.max(1, Math.abs(c.x[i]))); });
    const y = M.predictVector(model, x);
    y.forEach((v, i) => { maxY = Math.max(maxY, Math.abs(v - c.y[i])); });
  }
  assert.ok(maxX < 1e-5, `feature mismatch ${maxX}`);
  assert.ok(maxY < 1e-4, `prediction mismatch ${maxY}`);
});

test('site palette', () => {
  const pal = M.sitePalette([
    { prop: 'bg', light: [255, 255, 255, 1], ctx: { areaFrac: 3 } },
    { prop: 'text', light: [0, 0, 0, 1], ctx: {} },
  ]);
  assert.ok(Math.abs(pal.pageL - 1) < 1e-3 && pal.textL < 1e-6 && pal.chromaticFrac === 0);
});
