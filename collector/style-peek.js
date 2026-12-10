// Print computed color-related styles of the first elements matching a selector (unthemed page, light scheme).
// Usage: node style-peek.js <url> "<css selector>" [--n 3]
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const [url, sel, , nArg] = process.argv.slice(2);
if (!url || !sel) throw new Error('Usage: node style-peek.js <url> "<selector>" [--n 3]');
const { default: puppeteer } = await import('puppeteer-core');
const b = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true,
  extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light } });
try {
  const p = await b.newPage();
  await p.setViewport({ width: 1280, height: 800 });
  await p.goto(url, { waitUntil: 'load', timeout: 45000 });
  const out = await p.evaluate((sel, n) => Array.from(document.querySelectorAll(sel)).slice(0, n).map((e) => {
    const c = getComputedStyle(e);
    return { html: e.outerHTML.slice(0, 140), color: c.color, bg: c.backgroundColor, bgImage: c.backgroundImage.slice(0, 200),
      bgSize: c.backgroundSize, textShadow: c.textShadow.slice(0, 160), boxShadow: c.boxShadow.slice(0, 160) };
  }), sel, Number(nArg) || 3);
  console.log(JSON.stringify(out, null, 1));
} finally {
  await b.close();
}
