// How much of our time on a page is pure calculation (color math, picture pixels), which a second thread could take over,
// and how much needs the page itself (reading styles, writing colors)? (4.161)
// node thread-share.mjs <url>... [--ext dir]    runs a timed temp copy of the extension; opens the page and scrolls six screens
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import os from 'node:os';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const args = process.argv.slice(2);
const at = args.indexOf('--ext');
const ext = path.resolve(at < 0 ? '../extension' : args.splice(at, 2)[1]);
const PIXELS = 'classifyIconPixels,fieldMask,liftDarkInkPixels,cutOutWhite,colorMarkMask,freeDarkParts,recolorIconPixels,isFlatWhiteLogo,isWhiteBoxPixels,isLightTexturePixels,isLightGroundPixels,isFadePixels,opaqueShare';
const ALL = 'flush,routeRecords,applyIconSlice,applyIconBatch,applyBgLogos,withOriginalLook,originalLook,applyBaseline,onOpened,recolor,writeStateRules,queuePhoto,dimWhiteBoxImage,unblendImage';
const dir = await mkdtemp(path.join(os.tmpdir(), 'dp-share-'));
await cp(ext, dir, { recursive: true, filter: (f) => !/node_modules|[\\/]test$/.test(path.relative(ext, f)) });
// Only the outermost call of a group counts, so nothing is added twice.
const CLOCK = `var DPS = self.DPS || (self.DPS = { t: {}, d: {}, run(g, f, me, x) { const S = this; if (S.d[g]) return f.apply(me, x); S.d[g] = 1; const a = performance.now(); try { return f.apply(me, x); } finally { S.d[g] = 0; S.t[g] = (S.t[g] || 0) + performance.now() - a; } } });
self.addEventListener('dp-share', () => document.documentElement.setAttribute('data-dp-share', JSON.stringify(self.DPS.t)));\n`;
const wrap = (src, name, group) => src.replace(new RegExp(`(\\n\\s*)function ${name}\\(`), `$1function ${name}(...x) { return DPS.run('${group}', ${name}__, this, x); }$1function ${name}__(`);
for (const f of ['csscolor', 'color', 'baseline', 'theme', 'apply']) {
  const file = path.join(dir, 'lib', `${f}.js`);
  let src = await readFile(file, 'utf8');
  if (f === 'apply') {
    for (const n of PIXELS.split(',')) src = wrap(src, n, 'pixels');
    for (const n of ALL.split(',')) src = wrap(src, n, 'all');
    src = src.replace(/function setMapFn\((\w+)([^)]*)\) \{/, (m, a) => `${m} const dpRaw = ${a}; ${a} = (...x) => DPS.run('color', dpRaw, null, x);`);
  } else {
    for (const [, n] of src.matchAll(/\n {2}function (\w+)\(/g)) if (!/collectRows|Row|doc|visible/i.test(n)) src = wrap(src, n, 'color');
    if (f === 'theme') src = wrap(src, 'collectRows', 'all');
  }
  await writeFile(file, f === 'csscolor' ? `if (typeof document !== 'undefined') { ${CLOCK} } else { var DPS = { run: (g, f, me, x) => f.apply(me, x) }; }\n${src}` : src);
}
try {
  for (const url of args) {
    const browser = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF[process.env.SCHEME || 'light'] } });
    try {
      await browser.installExtension(dir);
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 800 });
      await page.goto(url, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
      const read = () => page.evaluate(() => { dispatchEvent(new Event('dp-share')); return JSON.parse(document.documentElement.getAttribute('data-dp-share') || 'null'); });
      const show = (what, t) => { if (!t) return console.log(`${url} ${what}: no numbers`); const pure = (t.color || 0) + (t.pixels || 0); console.log(`${url} ${what}: ours ${Math.round(t.all)} ms, color math ${Math.round(t.color || 0)}, picture pixels ${Math.round(t.pixels || 0)} = ${Math.round((pure / t.all) * 100)}% could leave the page's thread`); };
      await new Promise((r) => setTimeout(r, 3000));
      show('opening', await read());
      await page.evaluate(async () => { for (let i = 0; i < 24; i++) { scrollBy(0, innerHeight / 4); await new Promise((r) => setTimeout(r, 200)); } });
      show('opening + scroll', await read());
    } finally { await browser.close().catch(() => {}); }
  }
} finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
