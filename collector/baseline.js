// Baseline (regression) set: approved pages, saved offline, re-themed with the current extension
// and compared with the approved look. Config and limits: eval/baseline/config.json.
//   node baseline.js add <url> [--id name]             save an offline copy of a page
//   node baseline.js add-pdf <file.pdf> --id name [--page N]
//   node baseline.js approve [id,id] [--ext dir]       record the current look as the approved one
//   node baseline.js check [id,id] [--ext dir]         compare; exit 1 on any regression
// check writes eval/baseline/last.json and items/<id>/now.png + now.json (git-ignored).
import http from 'node:http';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { codeHash } from './code-hash.mjs';
import { deltaE, pixelDiff } from './deltae.js';
import { hostDir } from './render.js';
import * as viewer from './pdf-check.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', 'eval', 'baseline');
const ITEMS = path.join(ROOT, 'items');
const CONFIG = path.join(ROOT, 'config.json');
const MAX_HEIGHT = 6000; // CSS px of the page that are compared pixel by pixel
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { html: 'text/html; charset=utf-8', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', pdf: 'application/pdf' };

// Each item gets its own host name (<id>.localhost), because the extension keeps one theme per host.
export const hostOf = (id) => id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) + '.localhost';

export function serveItems(items) {
  const byHost = new Map(items.map((i) => [hostOf(i.id), path.join(ITEMS, i.id)]));
  const server = http.createServer(async (req, res) => {
    const root = byHost.get((req.headers.host || '').split(':')[0]);
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = root && path.join(root, rel === '/' ? 'index.html' : rel);
    if (!file || !file.startsWith(root)) { res.writeHead(404); res.end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file).slice(1)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// In-page: colors of every painted box and text, keyed by position in the DOM.
const RECORD = () => {
  const parse = (css) => { const m = css && css.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3])).concat(1);
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const up = (e) => e.parentElement || (e.getRootNode().host ?? null);
  const behind = (el) => {
    const layers = [];
    for (let e = el; e; e = up(e)) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] >= 0.99) break; } }
    let s = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) s = over(layers[i], s);
    return s;
  };
  const rgb = (c) => c.slice(0, 3).map(Math.round);
  const doc = document.documentElement;
  const page = Math.max(1, doc.scrollWidth * doc.scrollHeight);
  const out = [];
  const body = parse(getComputedStyle(document.body).backgroundColor);
  out.push({ k: 'page', a: 1, bg: rgb(body && body[3] > 0 && !(parse(getComputedStyle(doc).backgroundColor) || [0, 0, 0, 0])[3] ? behind(document.body) : behind(doc)) });
  const walk = (root, prefix) => {
    let n = 0;
    for (const e of root.children) {
      n++;
      const k = `${prefix}/${e.localName}[${n}]`;
      if (/^(head|style|link|script|template|meta)$/.test(e.localName)) continue;
      const cs = getComputedStyle(e);
      if (cs.display === 'none') continue;
      // Closed <details> and collapsed boxes keep a size but are not painted; they are themed when they open (open-check.mjs).
      if (cs.display !== 'contents' && e.checkVisibility && !e.checkVisibility()) continue;
      const r = e.getBoundingClientRect();
      if (r.width >= 1 && r.height >= 1 && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05) {
        const o = { k, a: Math.round(r.width * r.height / page * 1e5) / 1e5 };
        const bg = parse(cs.backgroundColor);
        if (bg && bg[3] > 0.02) o.bg = rgb(behind(e));
        if (Array.from(e.childNodes).some((t) => t.nodeType === 3 && t.nodeValue.trim().length > 1)) {
          const fg = parse(cs.color);
          if (fg && fg[3] > 0) { const b = behind(e); o.fg = rgb(over(fg, b)); o.c = Math.round(ratio(over(fg, b), b) * 100) / 100; }
        }
        if (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') { const bd = parse(cs.borderTopColor); if (bd && bd[3] > 0) o.bd = rgb(over(bd, behind(e))); }
        if (o.bg || o.fg || o.bd) out.push(o);
      }
      if (e.shadowRoot) walk(e.shadowRoot, k + '#');
      walk(e, k);
    }
  };
  walk(doc, '');
  return { applied: doc.getAttribute('data-dp-applied'), elements: out };
};

// Same animation frame on every run: finite animations end, endless ones go back to their start.
// Returns a signature of the page; two equal ones in a row (and no hold style) = settled.
const SETTLE = () => {
  for (const a of document.getAnimations()) {
    try { if (a.effect && a.effect.getComputedTiming().endTime === Infinity) { a.pause(); a.currentTime = 0; } else a.finish(); } catch {}
  }
  const root = document.documentElement;
  if (!root.getAttribute('data-dp-applied') || document.getElementById('dark-passenger-hold')) return null;
  let sig = `${root.scrollHeight}|`;
  for (const e of document.querySelectorAll('body, body *')) { const c = getComputedStyle(e); sig += c.color + c.backgroundColor + c.opacity; }
  let h = 0;
  for (let i = 0; i < sig.length; i++) h = Math.imul(h ^ sig.charCodeAt(i), 16777619) >>> 0;
  return String(h);
};

async function settled(page, ms = 45000) {
  const end = Date.now() + ms;
  let prev = null, same = 0;
  while (Date.now() < end) {
    const sig = await page.evaluate(SETTLE).catch(() => null);
    same = sig && sig === prev ? same + 1 : 0;
    if (same >= 2) return true;
    prev = sig;
    await sleep(700);
  }
  return false;
}

/**
 * Pure: approved vs now ({elements, applied}), plus the share of changed pixels.
 * Returns {regression, reasons: [text], numbers}. Limits from config.json.
 */
export function compareRecords(ok, now, pixelShare, t) {
  const map = new Map(now.elements.map((e) => [e.k, e]));
  const surfaceLimit = t.surfaceDeltaE ?? t.deltaE;
  const surfaces = [];
  const lostContrast = [];
  let texts = 0, textChanged = 0, missing = 0;
  for (const a of ok.elements) {
    const b = map.get(a.k);
    if (!b) { missing++; continue; }
    if (a.bg && a.a >= t.surfaceMinArea) {
      const d = b.bg ? deltaE(a.bg, b.bg) : Infinity;
      if (d > surfaceLimit) surfaces.push({ k: a.k, from: a.bg, to: b.bg || null, deltaE: d === Infinity ? null : Math.round(d * 10) / 10 });
    }
    if (a.fg) {
      texts++;
      if (!b.fg || deltaE(a.fg, b.fg) > t.deltaE) textChanged++;
      if (b.fg && a.c >= t.contrastMin && b.c < t.contrastMin - t.contrastSlack) lostContrast.push({ k: a.k, from: a.c, to: b.c });
    }
  }
  const textShare = texts ? textChanged / texts : 0;
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const reasons = [];
  if (ok.applied && !now.applied) reasons.push('the extension no longer themes this page');
  if (surfaces.length) { const w = surfaces[0]; reasons.push(`${surfaces.length} large surface(s) changed color (first: rgb(${w.from}) to ${w.to ? `rgb(${w.to})` : 'none'}, difference ${w.deltaE ?? 'n/a'}, limit ${surfaceLimit})`); }
  if (textShare > t.textShare) reasons.push(`${pct(textShare)} of texts changed color (limit ${pct(t.textShare)})`);
  if (lostContrast.length) reasons.push(`${lostContrast.length} text(s) fell below ${t.contrastMin}:1 (first: ${lostContrast[0].from} to ${lostContrast[0].to})`);
  if (pixelShare > t.pixelShare) reasons.push(`${pct(pixelShare)} of the picture changed visibly (limit ${pct(t.pixelShare)})`);
  return {
    regression: reasons.length > 0,
    reasons,
    numbers: { surfaces: surfaces.length, textShare: Math.round(textShare * 1e4) / 1e4, lostContrast: lostContrast.length, pixelShare: Math.round(pixelShare * 1e4) / 1e4, missing, texts },
    details: { surfaces: surfaces.slice(0, 10), lostContrast: lostContrast.slice(0, 10) },
  };
}

async function readPng(file) {
  const { PNG } = await import('pngjs');
  return PNG.sync.read(await readFile(file));
}

// Theme every item with the extension in extDir and call done(item, record, pngPath).
async function run(items, extDir, shotName, done) {
  const { default: puppeteer } = await import('puppeteer-core');
  const pages = items.filter((i) => i.type !== 'pdf');
  const pdfs = items.filter((i) => i.type === 'pdf');
  const failures = [];
  const server = await serveItems(items);
  const port = server.address().port;
  const launch = (extra = {}, env = process.env) => puppeteer.launch({ timeout: 120000,
    browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 180000, env,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light, ...extra },
  });
  try {
    if (pages.length) {
      const browser = await launch();
      try {
        await browser.installExtension(extDir);
        for (const it of pages) {
          const url = `http://${hostOf(it.id)}:${port}/`;
          let page;
          for (const n of [1, 2]) { // the second visit uses the theme learned on the first
            if (page) await page.close();
            page = await browser.newPage();
            await page.setViewport({ width: 1280, height: 800 });
            await page.goto(url, { waitUntil: 'load', timeout: 60000 });
            if (!(await settled(page))) console.log(`  ${it.id}: visit ${n} did not settle in 45 s`);
            if (n === 1) await sleep(1500); // the learned theme is saved
          }
          // A web font arriving after the theme changes every text width (mailchimp.com, 4% of the picture).
          const fonts = await page.evaluate(() => Promise.race([document.fonts.ready.then(() => [...document.fonts].filter((f) => f.status !== "unloaded").map((f) => f.family + f.weight + " " + f.status).join(", ")), new Promise((r) => setTimeout(r, 10000, "timeout"))]));
          if (process.env.DEBUG_FONTS) console.log(`  ${it.id}: ${fonts}`);
          // A busy computer (2026-12-25, joshwcomeau.com): other letters, 6% of the picture, whatever the theme does.
          else if (/ error\b/.test(fonts)) console.log(`  ${it.id}: web fonts failed to load in this browser, so the picture can differ without any change of ours`);
          const record = await page.evaluate(RECORD);
          const height = await page.evaluate((m) => Math.min(m, document.documentElement.scrollHeight), MAX_HEIGHT);
          const png = path.join(ITEMS, it.id, shotName);
          await page.screenshot({ path: png, clip: { x: 0, y: 0, width: 1280, height }, captureBeyondViewport: true });
          await page.close();
          await done(it, record, png);
        }
      } finally { await browser.close().catch(() => {}); }
    }
    if (pdfs.length) {
      const copy = await viewer.testCopy(extDir);
      const pdfServer = http.createServer(async (req, res) => {
        const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
        if (name === 'start') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><title>start</title>'); return; }
        const it = pdfs.find((p) => `${p.id}.pdf` === name);
        if (!it) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'content-type': 'application/pdf' });
        res.end(await readFile(path.join(ITEMS, it.id, 'doc.pdf')));
      });
      await new Promise((r) => pdfServer.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${pdfServer.address().port}/`;
      const start = () => launch({ 'extensions.webextensions.uuids': JSON.stringify({ [viewer.EXT_ID]: viewer.EXT_UUID }) }, { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' });
      let browser = await start();
      try {
        await browser.installExtension(copy);
        for (const it of pdfs) {
          const want = `${it.page || 1}@1`;
          const shot = async () => {
            // A fresh tab per document; every call is bounded (a BiDi call can hang across a navigation).
            const page = await viewer.bounded(browser.newPage(), 20000);
            try {
              await page.setViewport({ width: 1100, height: 900 });
              await viewer.open(page, base, `moz-extension://${viewer.EXT_UUID}/pdf/viewer.html?file=${encodeURIComponent(`${base}${it.id}.pdf`)}`);
              let s = await viewer.waitRendered(page, '1@1', 60000);
              for (let k = 2; k <= (it.page || 1); k++) { await viewer.bounded(page.click('#next')); s = await viewer.waitRendered(page, `${k}@1`, 30000); }
              if (s.error || s.rendered !== want) throw new Error(`PDF page did not render (${s.error || s.rendered})`);
              return await viewer.bounded(page.evaluate(() => document.getElementById('page').toDataURL('image/png')), 60000);
            } finally { viewer.bounded(page.close(), 5000).catch(() => {}); }
          };
          let data = null;
          for (let t = 1; !data; t++) {
            try { data = await shot(); } catch (e) { console.log(`  ${it.id}: try ${t}: ${e.message}`); if (t === 2) break; }
            if (!data) { // short of memory, a browser stops opening the viewer for good: go on in a fresh one
              await viewer.bounded(browser.close(), 10000).catch(() => {});
              browser = await start();
              await browser.installExtension(copy);
            }
          }
          if (!data) { failures.push(it.id); continue; }
          const png = path.join(ITEMS, it.id, shotName);
          await writeFile(png, Buffer.from(data.split(',')[1], 'base64'));
          await done(it, { applied: 'pdf', elements: [] }, png);
        }
      } finally {
        await browser.close().catch(() => {});
        pdfServer.close();
        await rm(copy, { recursive: true, force: true }).catch(() => {});
      }
    }
  } finally { server.close(); }
  return failures;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (n) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest.splice(i, 2)[1] : null; };
  const extDir = path.resolve(opt('ext') || path.join(here, '..', 'extension'));
  const id = opt('id');
  const pageNo = Number(opt('page') || 1);
  const cfg = JSON.parse(await readFile(CONFIG, 'utf8'));
  const save = () => writeFile(CONFIG, JSON.stringify(cfg, null, 2) + '\n');
  const put = (it) => { cfg.items = cfg.items.filter((x) => x.id !== it.id).concat(it); return save(); };
  if (cmd === 'add') {
    const { snapshot } = await import('./snapshot.js');
    const it = { id: id || hostDir(rest[0]), type: 'page', url: rest[0] };
    const info = await snapshot(rest[0], path.join(ITEMS, it.id));
    await put(it);
    console.log(`${it.id}: saved (${Math.round((info.htmlBytes + info.assetBytes) / 1024)} KB, ${info.assets} files, ${info.failed.length} failed)`);
    return;
  }
  if (cmd === 'add-pdf') {
    if (!id) throw new Error('add-pdf needs --id');
    await mkdir(path.join(ITEMS, id), { recursive: true });
    await cp(rest[0], path.join(ITEMS, id, 'doc.pdf'));
    await put({ id, type: 'pdf', page: pageNo });
    console.log(`${id}: saved (page ${pageNo})`);
    return;
  }
  if (cmd !== 'approve' && cmd !== 'check') throw new Error('Usage: node baseline.js add|add-pdf|approve|check ... (see the top of the file)');
  const only = rest[0] ? rest[0].split(',') : null;
  const items = cfg.items.filter((i) => !only || only.includes(i.id)).filter((i) => {
    const have = existsSync(path.join(ITEMS, i.id, i.type === 'pdf' ? 'doc.pdf' : 'index.html'));
    if (!have) console.log(`${i.id}: no saved copy on this machine, skipped`);
    return have;
  });
  if (cmd === 'approve') {
    // The last check compared with other pictures: it can't stand for the next one.
    const f = path.join(ROOT, 'last.json');
    if (existsSync(f)) { const l = JSON.parse(await readFile(f, 'utf8')); delete l.code; await writeFile(f, JSON.stringify(l, null, 1)); }
    const failures = await run(items, extDir, 'approved.png', async (it, record) => {
      await writeFile(path.join(ITEMS, it.id, 'approved.json'), JSON.stringify(record));
      it.approved = new Date().toISOString().slice(0, 10);
      console.log(`${it.id}: approved (applied=${record.applied}, ${record.elements.length} elements)`);
    });
    await save();
    if (failures.length) { console.log(`not rendered: ${failures.join(', ')}`); process.exitCode = 1; }
    return;
  }
  const compare = async (list, again) => {
    const out = [];
    const failures = await run(list, extDir, 'now.png', async (it, record, png) => {
      const dir = path.join(ITEMS, it.id);
      if (!existsSync(path.join(dir, 'approved.json'))) { console.log(`${it.id}: not approved yet, skipped`); return; }
      const ok = JSON.parse(await readFile(path.join(dir, 'approved.json'), 'utf8'));
      await writeFile(path.join(dir, 'now.json'), JSON.stringify(record));
      const share = pixelDiff(await readPng(path.join(dir, 'approved.png')), await readPng(png), cfg.thresholds.pixelDeltaE ?? cfg.thresholds.deltaE);
      const r = { id: it.id, type: it.type, url: it.url || '', ...compareRecords(ok, record, share, cfg.thresholds) };
      out.push(r);
      console.log(`${r.regression ? 'REGRESSION' : 'ok        '} ${it.id}${again ? ' (second try)' : ''}  ${JSON.stringify(r.numbers)}${r.reasons.map((x) => `\n    - ${x}`).join('')}`);
    });
    for (const f of failures) out.push({ id: f, regression: true, reasons: ['the page did not render'], numbers: {}, details: {} });
    return out;
  };
  const code = codeHash(extDir);
  let results = await compare(items, false);
  // A real regression repeats in a fresh browser; a one-off difference is reported as unstable only.
  const suspects = results.filter((r) => r.regression);
  if (suspects.length) {
    const second = new Map((await compare(items.filter((i) => suspects.some((r) => r.id === i.id)), true)).map((r) => [r.id, r]));
    results = results.map((r) => { const n = second.get(r.id); return !n ? r : n.regression ? n : { ...n, unstable: r.reasons }; });
  }
  const unstable = results.filter((r) => r.unstable);
  if (unstable.length) console.log(`Unstable (differed once, then matched): ${unstable.map((r) => r.id).join(', ')}`);
  const bad = results.filter((r) => r.regression);
  if (!only) await writeFile(path.join(ROOT, 'last.json'), JSON.stringify({ at: new Date().toISOString(), ...(codeHash(extDir) === code ? { code } : {}), thresholds: cfg.thresholds, results }, null, 1));
  console.log(`Baseline: ${results.length} items, ${bad.length ? `${bad.length} regression(s)` : 'all OK'}`);
  if (bad.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`baseline failed: ${e.message}`); process.exitCode = 1; });
}
