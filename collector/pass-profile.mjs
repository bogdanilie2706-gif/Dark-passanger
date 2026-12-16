// CPU profile of one full applyBaseline pass in Chromium (4.104): node pass-profile.mjs <url> -> hottest functions and apply.js lines.
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
const url = process.argv[2];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto(url, { waitUntil: 'load', timeout: 60000 });
await p.waitForTimeout(3000);
for (const f of ['csscolor', 'color', 'baseline', 'detect', 'apply']) await p.addScriptTag({ content: await readFile(`../extension/lib/${f}.js`, 'utf8') + `\n//# sourceURL=${f}.js` });
const cdp = await p.context().newCDPSession(p);
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
await cdp.send('Profiler.start');
const r = await p.evaluate(() => { const t = performance.now(); const s = DPApply.applyBaseline(document, window); return { ms: Math.round(performance.now() - t), n: document.querySelectorAll('*').length, s: s && s.overrides }; });
const { profile } = await cdp.send('Profiler.stop');
console.log(JSON.stringify(r));
const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n]));
const dt = profile.timeDeltas; const counts = new Map();
profile.samples.forEach((id, i) => counts.set(id, (counts.get(id) || 0) + (dt[i] || 0)));
for (const [id, us] of counts) { const n = byId.get(id); const f = n.callFrame; const k = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + us); }
const tot = [...self.values()].reduce((a, b) => a + b, 0);
for (const [k, us] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(Math.round(us / 1000)).padStart(6), (100 * us / tot).toFixed(1).padStart(5) + '%', k);
const lines = new Map();
for (const n of profile.nodes) if (n.positionTicks && n.callFrame.url.endsWith('apply.js')) for (const t of n.positionTicks) lines.set(t.line, (lines.get(t.line) || 0) + t.ticks);
console.log('top lines (ticks):', [...lines].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([l, t]) => l + ':' + t).join(' '));
await b.close();
