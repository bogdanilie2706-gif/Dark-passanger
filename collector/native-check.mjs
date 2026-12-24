// Is a wrong "this site has its own dark theme" verdict avoided, and forgotten when it happened (4.160)?
// Usage: node native-check.mjs [--ext dir] [--url <light page>] [--dark <page with its own dark theme>]
//   reinstall: the add-on is removed and installed again while a themed tab is open (its colors are still in the page)
//   wrong mark: the first visit is dark, later ones are light: the site must be themed again
//   late stylesheet: the page is an empty dark canvas when the verdict is taken, light once loaded
//   dark site: every visit is dark: must stay untouched; one light page on it must not cost it the mark for good
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args.splice(i, 2)[1] : d; };
const ext = path.resolve(opt('ext', path.join(here, '..', 'extension')));
const url = opt('url', null);
const darkUrl = opt('dark', null); // only check that this natively dark page stays untouched on two visits
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const page = (bg, fg) => `<!doctype html><title>t</title><style>body{margin:0;background:${bg};color:${fg};font:16px sans-serif}
section{padding:40px;min-height:500px;background:${bg}}a{color:${bg === '#fff' ? '#0645ad' : '#8ab4f8'}}</style>
${'<section><h2>Heading</h2><p>Some text of the page, long enough to be read as a paragraph. <a href="#">A link</a></p></section>'.repeat(4)}`;
const server = http.createServer((q, r) => {
  r.setHeader('cache-control', 'no-store');
  if (q.url === '/late.css') {
    r.setHeader('content-type', 'text/css');
    setTimeout(() => r.end(':root{color-scheme:only light}body{background:#fff}'), 1500);
    return;
  }
  r.setHeader('content-type', 'text/html');
  if (q.url === '/latedark.css') {
    r.setHeader('content-type', 'text/css');
    setTimeout(() => r.end('body{background:#111;color:#ddd}'), 3500); // after our longest wait
    return;
  }
  if (q.url === '/latedark') {
    r.setHeader('content-type', 'text/html');
    r.end(`<!doctype html><title>t</title><link rel="stylesheet" href="/latedark.css">${'<p>Some text of the page, long enough to be read as a paragraph of it.</p>'.repeat(30)}`);
    return;
  }
  if (q.url === '/late') {
    r.end(`<!doctype html><title>t</title><meta name="color-scheme" content="light dark"><link rel="stylesheet" href="/late.css">${'<p>Some text of the page, long enough to be read as a paragraph of it.</p>'.repeat(30)}`);
    return;
  }
  r.end(q.url.startsWith('/dark') ? page('#111', '#ddd') : page('#fff', '#222'));
});
await new Promise((ok) => server.listen(0, '0.0.0.0', ok));
const port = server.address().port;

// Another add-on id: starts with empty storage, like "Remove" and then loading the new zip.
const second = mkdtempSync(path.join(os.tmpdir(), 'dp-native-'));
cpSync(ext, second, { recursive: true, filter: (f) => !/node_modules/.test(path.relative(ext, f)) });
const mf = path.join(second, 'manifest.json');
writeFileSync(mf, readFileSync(mf, 'utf8').replace('dark-passenger@local', 'dark-passenger-2@local'));

const LOOK = `(() => {
  const h = document.documentElement;
  const text = document.querySelector('p') || document.body;
  return { applied: h.getAttribute('data-dp-applied'), n: document.querySelectorAll('[data-dp-orig-style]').length,
    cover: !!document.getElementById('dark-passenger-style'), bg: getComputedStyle(document.body).backgroundColor, text: getComputedStyle(text).color };
})()`;
const browser = await puppeteer.launch({
  browser: 'firefox', executablePath: findFirefox(), headless: true,
  extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.dark },
});
let failed = 0;
const say = (name, ok, look) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify(look)}`); };
async function visit(u, wait = url ? 4500 : 2700) {
  const p = await browser.newPage();
  await p.goto(u, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
  await sleep(wait);
  return { p, look: await p.evaluate(LOOK) };
}
const themed = (l) => !!l.applied && l.n > 0;
const near = (a, b) => { const [x, y] = [a, b].map((c) => c.match(/[\d.]+/g).map(Number)); return x.every((v, i) => Math.abs(v - y[i]) <= 3); };
const untouched = (l) => !l.applied && l.n === 0 && !l.cover;
try {
  let id = await browser.installExtension(ext);
  if (darkUrl) {
    for (const n of [1, 2]) {
      const v = await visit(darkUrl, 6000);
      say(`${darkUrl} visit ${n}: untouched`, untouched(v.look), v.look);
      await v.p.close();
    }
    throw null;
  }
  const first = await visit(url || `http://localhost:${port}/light`);
  say('light page, first visit is themed', themed(first.look), first.look);
  await browser.uninstallExtension(id);
  await sleep(500);
  id = await browser.installExtension(second);
  await sleep(url ? 8000 : 3000);
  const after = await first.p.evaluate(LOOK);
  say('installed again over the open tab: themed', themed(after), after);
  say('  same colors as before', near(after.bg, first.look.bg) && near(after.text, first.look.text), { before: [first.look.bg, first.look.text], after: [after.bg, after.text] });
  await first.p.close();
  const later = await visit(url || `http://localhost:${port}/light`);
  say('  and on the next visit', themed(later.look) && near(later.look.text, first.look.text), later.look);

  const lateDark = await visit(`http://latedark.localhost:${port}/latedark`, 6000);
  say('dark stylesheet that comes late, first visit: untouched', untouched(lateDark.look), lateDark.look);
  await lateDark.p.close();

  // 127.0.0.1 is another host than localhost for the site cache.
  if (url) throw null;
  // Dark canvas until its stylesheet arrives, light after that (github.com's home page).
  const late = await visit(`http://late.localhost:${port}/late`, 4000);
  say('light stylesheet that comes late, first visit: themed', themed(late.look), late.look);
  await late.p.close();
  const late2 = await visit(`http://late.localhost:${port}/late`);
  say('  and on the next visit', themed(late2.look), late2.look);
  await late2.p.close();
  const other = `http://127.0.0.1:${port}`;
  const steps = [
    ['dark', 'dark site, first visit: untouched', untouched],
    ['dark', 'dark site, later visit: untouched', untouched],
    ['light', 'a light page on it: themed', themed],
    ['dark', 'back on a dark page: untouched', untouched],
    ['light', 'light again: themed', themed],
    ['light', 'and again: themed', themed],
    ['light', 'and stays so', themed],
  ];
  for (const [kind, name, good] of steps) {
    const v = await visit(`${other}/${kind}`);
    say(name, good(v.look), v.look);
    await v.p.close();
  }
} catch (e) {
  if (e) { failed++; console.log(e); }
} finally {
  await browser.close();
  server.close();
  rmSync(second, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exit(failed ? 1 : 0);
