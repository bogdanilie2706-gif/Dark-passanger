// Closed menus, dialogs, details and tabs are themed only when they open (4.111). Are they dark in the first frame they are shown in?
// Usage: node open-check.mjs [--ext dir] [--html]   (--html prints every color). Opens each kind of closed box on a small local
// page and compares the colors of its first painted frame with the ones half a second later. Exit 1 on a difference or a light box.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const ext = path.resolve(args.includes('--ext') ? args[args.indexOf('--ext') + 1] : path.join(here, '..', 'extension'));
const PAGE = `<!doctype html><title>open</title><style>body{background:#fff;color:#222;font:16px sans-serif}.m{display:none;background:#f4f4f4;color:#333;padding:10px}.m a{color:#0645ad}
.m.on{display:block}.css:hover .m{display:block}.m .m{background:#e8f0ff}.c.on{display:contents}.i.on{display:inline}.f.on{display:flex;position:fixed;top:300px;left:20px}
dialog,[popover]{background:#fff;color:#222}.sw{width:24px;height:24px}.panel{background:#fafafa;color:#333}</style>
<h1>Page</h1><p>Text on the page to theme.</p>
<svg style="display:none"><symbol id=s viewBox="0 0 24 24"><path d="M2 2h20v20h-20z" fill="#222"/></symbol></svg><svg class=sw id=icon><use href="#s"/></svg>
<select><option>one<option>two</select>
<div class=m id=block><a href=#>link</a><p class=panel>text</p><div class="m" id=nested><p class=panel>deep</p></div></div>
<div class="m c" id=contents><p class=panel>text</p></div><div><span class="m i" id=inline><b class=panel>bold</b></span></div>
<div class="m f" id=fixed><p class=panel>text</p></div>
<details id=det><summary>more</summary><p class=panel>text</p></details><dialog id=dlg><p class=panel>text</p></dialog><div popover id=pop><p class=panel>text</p></div>
<div class=css id=hov>hover me<div class=m><p class=panel>text</p></div></div>
<div style="display:none" id=wrap><div><p class=panel>parent opens</p></div></div>
<div class=m id=big>${'<p class=panel>row <a href=#>link</a></p>'.repeat(1500)}</div>`;

const CHECK = async () => {
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const colors = (root) => [root, ...root.querySelectorAll('*')].filter((e) => e.checkVisibility()).map((e) => {
    const c = getComputedStyle(e);
    return `${e.localName} ${c.color} on ${c.backgroundColor}`;
  });
  const isLight = (c) => { const m = /on rgb\((\d+), (\d+), (\d+)\)/.exec(c); return !!m && Math.min(+m[1], +m[2], +m[3]) > 150; };
  const on = (e) => e.classList.add('on');
  const open = { block: on, nested: on, contents: on, inline: on, fixed: on, big: on, det: (e) => { e.open = true; }, dlg: (e) => e.showModal(),
    pop: (e) => { document.getElementById('dlg').close(); e.showPopover(); }, wrap: (e) => { e.style.display = 'block'; } };
  const out = [];
  for (const [id, act] of Object.entries(open)) {
    const e = document.getElementById(id);
    await frame();
    act(e);
    await frame(); // the frame that shows it starts here
    const t = performance.now();
    await frame(); // it has been painted
    const ms = Math.round(performance.now() - t), first = colors(e);
    for (let i = 0; i < 30; i++) await frame();
    const late = colors(e);
    out.push({ id, ms, n: late.length, changed: first.filter((c, i) => c !== late[i]).length, light: late.filter(isLight).length, first: first.slice(0, 4),
      diff: first.map((c, i) => [i, c, late[i]]).filter(([, c, l]) => c !== l).slice(0, 3).map(([i, c, l]) => `#${i} ${c} -> ${l}`) });
  }
  return out;
};

const server = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(PAGE); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { default: puppeteer } = await import('puppeteer-core');
const b = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 120000,
  extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light } });
try {
  await b.installExtension(ext);
  for (const visit of [1, 2]) {
    const p = await b.newPage();
    await p.setViewport({ width: 1280, height: 800 });
    await p.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
    await p.waitForFunction(() => document.documentElement.hasAttribute('data-dp-settled'), { timeout: 15000, polling: 100 });
    for (const r of await p.evaluate(CHECK)) {
      const bad = r.changed > 0 || r.light > 0;
      if (bad) process.exitCode = 1;
      console.log(`${bad ? 'BAD' : 'ok '} visit ${visit} ${r.id.padEnd(8)} ${r.n} elements, ${r.changed} changed after the first frame, ${r.light} light, frame ${r.ms} ms`);
      for (const d of r.diff) console.log('      ' + d);
      if (args.includes('--html')) for (const c of r.first) console.log('      ' + c);
    }
    await p.close();
  }
} finally {
  await b.close().catch(() => {});
  server.close();
}
