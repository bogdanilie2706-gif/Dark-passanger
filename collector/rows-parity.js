// Check that the extension's row collector (DPTheme.collectRows) reads the same rows as the
// training collector (pairs.js collectInPage + pairs-lib contextOf), on the same light render.
// node rows-parity.js <url>... [--browser firefox|chromium]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPage } from './browsers.js';
import { collectInPage } from './pairs.js';
import { contextOf, parseColor } from './pairs-lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(__dirname, '..', 'extension', 'lib');
const VIEW = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Training-side rows (light only), same props/rules as pairs-lib rowsForPair. */
export function trainingRows(elements, viewport = VIEW) {
  const rows = [];
  for (const l of elements) {
    const ctx = contextOf(l, viewport);
    const add = (prop, css) => {
      const c = parseColor(css);
      if (!c || c[3] === 0) return;
      rows.push({ prop, light: c, ctx });
    };
    add('bg', l.bg);
    if (l.hasText) add(l.isLink ? 'link' : 'text', l.color);
    if (l.border) add('border', l.border);
  }
  return rows;
}

const keyOf = (r) => JSON.stringify([r.prop, r.light, r.ctx]);

/** Multiset diff: { onlyA, onlyB } as arrays of keys. */
export function diffRows(a, b) {
  const count = new Map();
  for (const r of a) count.set(keyOf(r), (count.get(keyOf(r)) || 0) + 1);
  const onlyB = [];
  for (const r of b) {
    const k = keyOf(r);
    const n = count.get(k) || 0;
    if (n > 0) count.set(k, n - 1);
    else onlyB.push(k);
  }
  const onlyA = [];
  for (const [k, n] of count) for (let i = 0; i < n; i++) onlyA.push(k);
  return { onlyA, onlyB };
}

async function main() {
  const args = process.argv.slice(2);
  const bi = args.indexOf('--browser');
  const browserName = bi >= 0 ? args.splice(bi, 2)[1] : 'firefox';
  if (!args.length) throw new Error('Usage: node rows-parity.js <url>... [--browser firefox|chromium]');
  const src = ['csscolor.js', 'model.js', 'theme.js'].map((f) => readFileSync(path.join(LIB, f), 'utf8')).join('\n;\n');
  let failed = 0;
  for (const url of args) {
    const { page, close } = await openPage(browserName, 'light', VIEW);
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 45000 });
      await sleep(1500);
      const train = trainingRows(await page.evaluate(collectInPage, 3000));
      const ext = await page.evaluate(`(() => { ${src}\n; return JSON.stringify(self.DPTheme.collectRows(document, window)); })()`).then(JSON.parse); // JSON: BiDi drops shared ctx refs
      const { onlyA, onlyB } = diffRows(train, ext);
      const ok = !onlyA.length && !onlyB.length;
      if (!ok) failed++;
      console.log(`${url}: training ${train.length} rows, extension ${ext.length} rows -> ${ok ? 'MATCH' : 'DIFF'}`);
      for (const k of onlyA.slice(0, 3)) console.log('  only training:', k);
      for (const k of onlyB.slice(0, 3)) console.log('  only extension:', k);
    } finally {
      await close();
    }
    await sleep(1000);
  }
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
