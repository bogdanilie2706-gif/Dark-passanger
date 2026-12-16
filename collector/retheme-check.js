// Regression check for task 4.12: re-theming a subtree (e.g. Moodle toggles a class on <body>
// while scrolling) must not change colors that were already themed. Bootstrap-style buttons with
// `transition: background-color` used to drift darker on every re-theme (mapped twice).
// Pseudo-element colors (duolingo's ::before buttons, 4.36) must not drift either.
// Usage: node retheme-check.js   (exits 1 on drift)
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.join(__dirname, '..', 'extension');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>retheme</title><style>
body{background:#fff;color:#212529;font:16px sans-serif}
.btn{display:inline-block;padding:6px 12px;border:1px solid #0f6cbf;transition:color .15s,background-color .15s,border-color .15s}
.btn-primary{background:#0f6cbf;color:#fff}
.btn-light{background:#f8f9fa;color:#1d2125}
.card{background:#f5f5f5;padding:8px;transition:background-color .3s}
body.scrolled .note{font-weight:bold}
.cta{position:relative;display:inline-block;padding:12px 40px;color:#fff}
.cta::before{content:"";position:absolute;inset:0;z-index:-1;background:#58cc02;color:#58a700;box-shadow:0 4px 0 currentColor;border-radius:12px;transition:background-color .5s,color .5s}
.eyebrow{mix-blend-mode:multiply;color:#333}
.fade::after{content:"more";color:#666;background-image:linear-gradient(rgba(255,255,255,0),#fff)}
</style></head><body><p class="eyebrow">Global GDP</p><p class="fade" id="f1">Fade</p><div class="card"><p>Course text</p>
<a class="btn btn-primary" id="b1">Primary</a> <a class="btn btn-light" id="b2">Light</a>
<p class="note">note</p></div><div style="position:relative"><canvas width="800" height="200" style="display:block"></canvas><span id="ov" style="position:absolute;top:10px;left:10px;color:#222">Over art</span></div><svg width="80" height="30"><defs><mask id="ko"><rect width="80" height="30" fill="#fff"/><text id="kot" x="10" y="20" fill="#000">Sign in</text></mask></defs><rect width="80" height="30" fill="#f7f8f9" mask="url(#ko)"/></svg><p><a class="cta" id="b3" href="#">Get started</a></p></body></html>`;

const READ = `(() => ['b1','b2'].map((id) => { const cs = getComputedStyle(document.getElementById(id)); return cs.backgroundColor + ' / ' + cs.color; })
  .concat(getComputedStyle(document.querySelector('.card')).backgroundColor)
  .concat((() => { const ps = getComputedStyle(document.getElementById('b3'), '::before'); return ps.backgroundColor + ' / ' + ps.color; })())
  .concat(getComputedStyle(document.getElementById('kot')).fill)
  .concat(getComputedStyle(document.getElementById('ov')).textShadow)
  .concat(getComputedStyle(document.querySelector('.eyebrow')).mixBlendMode))()`;

async function main() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless: true,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light },
  });
  let ok = true;
  try {
    await browser.installExtension(EXT_DIR);
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await sleep(1500);
    const applied = await page.evaluate(`document.documentElement.getAttribute('data-dp-applied')`);
    const first = await page.evaluate(READ);
    console.log('applied:', applied, '\ninitial:', first.join(' | '));
    if (!applied) ok = false;
    // 4.46: multiply text would vanish on the dark page; it becomes screen.
    if (first[first.length - 1] !== 'screen') { console.log('FAIL multiply text not swapped to screen'); ok = false; }
    // 4.48: knockout text inside an SVG mask keeps its fill (it cuts the hole).
    if (first[first.length - 3] !== 'rgb(0, 0, 0)') { console.log('FAIL mask text recolored: ' + first[first.length - 3]); ok = false; }
    // 4.47a: light text over a big canvas gets a dark halo.
    if (!/rgba\(0, 0, 0/.test(first[first.length - 2])) { console.log('FAIL no halo on text over a canvas'); ok = false; }
    // 6.9: pseudo-element rules still reach the page after value validation (gradient + color).
    const fade = await page.evaluate(`(() => { const ps = getComputedStyle(document.getElementById('f1'), '::after'); return [ps.color, ps.backgroundImage]; })()`);
    console.log('pseudo ::after:', fade.join(' | '));
    if (fade[0] === 'rgb(102, 102, 102)' || /rgb\(255, 255, 255\)/.test(fade[1])) { console.log('FAIL pseudo-element rule not applied'); ok = false; }
    for (let i = 1; i <= 5; i++) {
      await page.evaluate(`document.body.classList.toggle('scrolled')`);
      await sleep(400);
      const now = await page.evaluate(READ);
      const same = now.every((v, k) => v === first[k]);
      console.log(`toggle ${i}: ${same ? 'same' : 'CHANGED ' + now.join(' | ')}`);
      if (!same) ok = false;
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(ok ? 'PASS' : 'FAIL');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
