// CPU profile of our observer while a page scrolls, in Chromium with 4x CPU throttling (4.104):
// node scroll-profile.mjs <url> [seconds] -> our time, hottest functions and apply.js lines during the scroll.
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
const url = process.argv[2], secs = Number(process.argv[3] || 10);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 800 }, bypassCSP: true });
await p.goto(url, { waitUntil: 'load', timeout: 60000 });
await p.waitForTimeout(3000);
// Count the observer's passes: batch size and time of each (apply.js text patched in memory only).
const TALLY = 'function routeRecords(a, records) {\n    if (window.__dpRec) for (const r of records) { const t = r.target; const k = r.type + " " + (r.attributeName || "") + " " + (t.localName || "#") + (typeof t.className === "string" && t.className ? "." + t.className.split(" ")[0] : "") + (r.attributeName === "style" ? " " + String(r.oldValue).slice(0, 40) + " -> " + String(t.getAttribute("style")).slice(0, 40) : r.attributeName === "class" ? " " + r.oldValue + " -> " + t.getAttribute("class") : ""); window.__dpRec[k] = (window.__dpRec[k] || 0) + 1; }';
const patch = (f, t) => f !== 'apply' ? t : t.replace('function routeRecords(a, records) {', TALLY).replace('const roots = Array.from(a.roots);', 'const roots = Array.from(a.roots); if (window.__dpRoots) window.__dpRoots.push([roots.length, a.carry.length, roots.slice(0, 4).map((e) => e.localName + (typeof e.className === "string" && e.className ? "." + e.className.split(" ")[0] : "") + "<" + (e.parentElement ? e.parentElement.localName : "")).join(" ")]);').replace('stats = applyToElements(a.doc, a.win, split.batch);',
  'const __t = performance.now(); stats = applyToElements(a.doc, a.win, split.batch); (window.__dpPasses ||= []).push([split.batch.length, Math.round(performance.now() - __t), split.batch.slice(0, 3).map((e) => e.localName + (typeof e.className === "string" && e.className ? "." + e.className.split(" ")[0] : "")).join(" ")]);');
for (const f of ['csscolor', 'color', 'baseline', 'detect', 'apply']) await p.addScriptTag({ content: patch(f, await readFile(`../extension/lib/${f}.js`, 'utf8')) + `\n//# sourceURL=${f}.js` });
const first = await p.evaluate(() => { const t = performance.now(); DPApply.applyBaseline(document, window); DPApply.startObserver(document, window, { initialPass: false }); return Math.round(performance.now() - t); });
await p.waitForTimeout(3000);
const cdp = await p.context().newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
await p.evaluate(() => { window.__dpPasses = []; window.__dpRec = {}; window.__dpRoots = []; });
await cdp.send('Profiler.start');
const steps = Math.round(secs * 4);
for (let i = 0; i < steps; i++) { await p.mouse.wheel(0, 300); await p.waitForTimeout(250); }
await p.waitForTimeout(1000);
const { profile } = await cdp.send('Profiler.stop');
const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
const dt = profile.timeDeltas; const counts = new Map();
profile.samples.forEach((id, i) => counts.set(id, (counts.get(id) || 0) + (dt[i] || 0)));
let ours = 0;
const inOurs = (id) => { for (let x = id; x; x = parent.get(x)) { const u = byId.get(x).callFrame.url; if (/(apply|color|csscolor|baseline|detect)\.js$/.test(u)) return true; } return false; };
for (const [id, us] of counts) { const n = byId.get(id); const f = n.callFrame; if (inOurs(id)) ours += us; const up = !f.url && parent.has(id) && !f.functionName.startsWith('(') ? byId.get(parent.get(id)).callFrame : null; // native call: who makes it
  const k = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}` + (up ? ` < ${up.functionName || '(anon)'} ${up.url.split('/').pop()}:${up.lineNumber + 1}` : ''); self.set(k, (self.get(k) || 0) + us); }
const passes = await p.evaluate(() => window.__dpPasses);
console.log(JSON.stringify({ firstPassMs: first, ourMsScroll: Math.round(ours / 1000), passes: passes.length, passEls: passes.reduce((s, x) => s + x[0], 0), passMs: passes.reduce((s, x) => s + x[1], 0) }));
const rec = await p.evaluate(() => window.__dpRec);
if (process.env.ROOTS) for (const x of await p.evaluate(() => window.__dpRoots.slice(0, 40))) console.log('  roots', JSON.stringify(x));
for (const [k, n] of Object.entries(rec).sort((x, y) => y[1] - x[1]).slice(0, 12)) console.log('  rec', n, k.slice(0, 150));
for (const x of passes.slice().sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log('  pass', JSON.stringify(x));
for (const [k, us] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(String(Math.round(us / 1000)).padStart(6), k);
const lines = new Map();
for (const n of profile.nodes) if (n.positionTicks && n.callFrame.url.endsWith('apply.js')) for (const t of n.positionTicks) lines.set(t.line, (lines.get(t.line) || 0) + t.ticks);
console.log('top lines (ticks):', [...lines].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([l, t]) => l + ':' + t).join(' '));
await b.close();
