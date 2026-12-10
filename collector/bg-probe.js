// Print the learned mapping for the big background surfaces of a page (colors and areas only).
// node bg-probe.js <url>... [--browser firefox|chromium] [--min-area 0.05]
// Used for 4.8/4.9/5.1f: page vs content background lightness after mapping.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPage } from './browsers.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(__dirname, '..', 'extension', 'lib');
const M = require(path.join(LIB, 'model.js'));
const T = require(path.join(LIB, 'theme.js'));
const VIEW = { width: 1280, height: 800 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const L = (rgb) => M.rgbToOklab(rgb)[0].toFixed(3);

async function main() {
  const args = process.argv.slice(2);
  const take = (name, def) => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, 2)[1] : def;
  };
  const browserName = take('--browser', 'firefox');
  const minArea = Number(take('--min-area', '0.05'));
  const model = JSON.parse(readFileSync(path.join(__dirname, '..', 'extension', 'model', 'model.json'), 'utf8'));
  const src = ['csscolor.js', 'model.js', 'theme.js'].map((f) => readFileSync(path.join(LIB, f), 'utf8')).join('\n;\n');
  for (const url of args) {
    const { page, close } = await openPage(browserName, 'light', VIEW);
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 45000 });
      await sleep(1500);
      const rows = await page.evaluate(`(() => { ${src}\n; return JSON.stringify(self.DPTheme.collectRows(document, window)); })()`).then(JSON.parse);
      const { mapping } = T.buildMapping(model, rows);
      const area = new Map();
      for (const r of rows) {
        if (r.prop !== 'bg') continue;
        const k = 'bg|' + r.light.join(',');
        area.set(k, Math.max(area.get(k) || 0, r.ctx.areaFrac));
      }
      const canvas = T.pageCanvasRow(rows);
      if (canvas && !area.has('bg|' + canvas.light.join(','))) area.set('bg|' + canvas.light.join(','), 1);
      console.log(`${url}: ${rows.length} rows`);
      for (const [k, a] of [...area].sort((x, y) => y[1] - x[1])) {
        if (a < minArea) continue;
        const light = k.slice(3).split(',').map(Number);
        const dark = mapping[k];
        console.log(`  area ${a.toFixed(2)}  light ${light.slice(0, 3).join(',')} (L ${L(light)}) -> dark ${dark.join(',')} (L ${L(dark)})`);
      }
    } finally {
      await close();
    }
    await sleep(1000);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
