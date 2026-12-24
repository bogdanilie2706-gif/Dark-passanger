// Saves an offline copy of a web page's light version, for the baseline (regression) set:
// the rendered DOM without scripts, plus its stylesheets, images and fonts as local files.
// Without scripts the copy looks the same on every run, so a changed result means the extension changed.
// Usage: node snapshot.js <url> <out dir>
// Output: <out dir>/index.html + <out dir>/assets/* + <out dir>/snapshot.json
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPage } from './browsers.js';
import { pageChallenge } from './challenge.js';
import { hideConsent } from './consent.js';
import { robotsAllows } from './robots.js';
import { waitRendered } from './report-shots.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// In-page: freeze the DOM into HTML. Every resource URL becomes a token __DPA<n>__ (urls[n]).
const SERIALIZE = () => {
  const urls = [];
  const index = new Map();
  const token = (raw, base) => {
    const v = (raw || '').trim();
    if (!v || v.startsWith('#') || /^(data|blob|about|javascript):/i.test(v)) return raw;
    let u;
    try { u = new URL(v, base || document.baseURI); } catch { return raw; }
    if (!/^https?:$/.test(u.protocol)) return raw;
    const hash = u.hash;
    u.hash = '';
    if (!index.has(u.href)) { index.set(u.href, urls.length); urls.push(u.href); }
    return `__DPA${index.get(u.href)}__${hash}`;
  };
  const cssUrls = (css, base) => css
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/g, (m, a, b, c) => { const v = a ?? b ?? c; const t = token(v, base); return t === v ? m : `url("${t}")`; })
    .replace(/@import\s+(?:"([^"]*)"|'([^']*)')/g, (m, a, b) => `@import "${token(a ?? b, base)}"`);
  const rules = (sheet) => { try { return Array.from(sheet.cssRules, (r) => r.cssText).join('\n'); } catch { return ''; } };
  const freeze = (root) => {
    for (const e of root.querySelectorAll('script, noscript, base, meta[http-equiv], link[rel~=preload]:not([rel~=stylesheet]), link[rel~=modulepreload], link[rel~=prefetch], link[rel~=manifest], object, embed')) e.remove();
    for (const s of root.querySelectorAll('style')) {
      // Rules added from script (insertRule) are not in the element's text.
      const live = s.sheet ? rules(s.sheet) : '';
      const text = s.textContent.replace(/\s+/g, '').length < live.replace(/\s+/g, '').length * 0.5 ? live : s.textContent;
      s.textContent = cssUrls(text);
    }
    for (const sheet of root.adoptedStyleSheets || []) {
      const s = document.createElement('style');
      s.textContent = cssUrls(rules(sheet), sheet.baseURL || undefined);
      (root.head || root).appendChild(s);
    }
    for (const l of root.querySelectorAll('link[href]')) {
      if (/\b(stylesheet)\b/i.test(l.rel) && !l.disabled) { l.setAttribute('href', token(l.getAttribute('href'))); for (const a of ['integrity', 'crossorigin', 'nonce', 'onload']) l.removeAttribute(a); } else l.remove();
    }
    for (const p of root.querySelectorAll('picture > source')) p.remove();
    for (const i of root.querySelectorAll('img')) {
      const r = i.getBoundingClientRect();
      const src = i.currentSrc || i.src;
      for (const a of ['srcset', 'sizes', 'loading', 'crossorigin', 'onload', 'onerror']) i.removeAttribute(a);
      if (src) i.setAttribute('src', token(src));
      // A picked srcset candidate has its own density: keep the size it was shown at.
      if (!i.getAttribute('width') && !i.getAttribute('height') && r.width && r.height) { i.setAttribute('width', Math.round(r.width)); i.setAttribute('height', Math.round(r.height)); }
    }
    for (const i of root.querySelectorAll('image[href], use[href], feImage[href]')) i.setAttribute('href', token(i.getAttribute('href')));
    for (const i of root.querySelectorAll('input[type=image][src]')) i.setAttribute('src', token(i.getAttribute('src')));
    for (const v of root.querySelectorAll('video, audio')) {
      for (const s of v.querySelectorAll('source, track')) s.remove();
      for (const a of ['src', 'autoplay']) v.removeAttribute(a);
      if (v.getAttribute('poster')) v.setAttribute('poster', token(v.getAttribute('poster')));
    }
    for (const c of root.querySelectorAll('canvas')) {
      let data = null;
      try { data = c.toDataURL('image/png'); } catch {}
      if (!data || data.length < 200) continue;
      const img = document.createElement('img');
      for (const a of c.attributes) img.setAttribute(a.name, a.value);
      const r = c.getBoundingClientRect();
      img.setAttribute('width', Math.round(r.width)); img.setAttribute('height', Math.round(r.height));
      img.src = data;
      c.replaceWith(img);
    }
    for (const f of root.querySelectorAll('iframe')) for (const a of ['src', 'srcdoc']) f.removeAttribute(a);
    for (const e of root.querySelectorAll('[style*="url("]')) e.setAttribute('style', cssUrls(e.getAttribute('style')));
    for (const e of root.querySelectorAll('*')) {
      for (const a of Array.from(e.attributes)) if (/^on/i.test(a.name)) e.removeAttribute(a.name);
      if (e.shadowRoot) { shadows.push(e.shadowRoot); freeze(e.shadowRoot); }
    }
  };
  const shadows = [];
  freeze(document);
  const root = document.documentElement;
  const attrs = Array.from(root.attributes, (a) => ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
  const inner = root.getHTML ? root.getHTML({ shadowRoots: shadows }) : root.innerHTML;
  return { html: `${document.doctype ? '<!DOCTYPE html>' : ''}<html${attrs}>${inner}</html>`, urls, shadows: shadows.length };
};

const EXT = { 'text/css': '.css', 'image/svg+xml': '.svg', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif', 'image/x-icon': '.ico', 'font/woff2': '.woff2', 'font/woff': '.woff', 'font/ttf': '.ttf' };

/** File name for a downloaded resource: hash of its URL + extension from the content type (else the URL). */
export function assetName(url, type) {
  const mime = (type || '').split(';')[0].trim().toLowerCase();
  const fromUrl = (path.extname(new URL(url).pathname).match(/^\.[a-z0-9]{2,5}$/i) || [''])[0].toLowerCase();
  return createHash('sha1').update(url).digest('hex').slice(0, 16) + (EXT[mime] || fromUrl || '.bin');
}

/** Resource URLs inside a stylesheet, replaced by fn(absoluteUrl) when it returns a string. */
export function rewriteCss(css, base, fn) {
  // 'optional' fonts are used only when they arrive within 0.1 s, so a copy looked different from run to run (mailchimp.com).
  css = css.replace(/(font-display\s*:\s*)(optional|fallback|swap)\b/gi, '$1block');
  const one = (raw, m, wrap) => {
    if (!raw || raw.startsWith('#') || /^(data|blob|about):/i.test(raw)) return m;
    let u;
    try { u = new URL(raw, base); } catch { return m; }
    if (!/^https?:$/.test(u.protocol)) return m;
    const hash = u.hash;
    u.hash = '';
    const to = fn(u.href);
    return typeof to === 'string' ? wrap(to + hash) : m;
  };
  return css
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*?))\s*\)/g, (m, a, b, c) => one(a ?? b ?? c, m, (v) => `url("${v}")`))
    .replace(/@import\s+(?:"([^"]*)"|'([^']*)')/g, (m, a, b) => one(a ?? b, m, (v) => `@import "${v}"`));
}

/** Save `url` into outDir. Returns a summary; throws on robots.txt / bot checks (never retried). */
export async function snapshot(url, outDir) {
  if (!(await robotsAllows(url).catch(() => true))) throw new Error('robots.txt disallows');
  const { page, close } = await openPage('firefox', 'light', { width: 1280, height: 800 });
  let frozen;
  try {
    const res = await page.goto(url, { waitUntil: 'load', timeout: 60000 }).catch((e) => { console.log(`  load warning: ${e.message}`); return null; });
    const why = await pageChallenge(page, res);
    if (why) throw new Error(`bot check: ${why}`);
    await waitRendered(page, 12000);
    // Lazy content: walk down the page once, then back to the top.
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < Math.min(h, 12000); y += 600) { await page.evaluate((v) => window.scrollTo(0, v), y); await sleep(250); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(1500);
    await hideConsent(page);
    frozen = await page.evaluate(SERIALIZE);
  } finally {
    await close().catch(() => {});
  }
  const assets = path.join(outDir, 'assets');
  await rm(assets, { recursive: true, force: true });
  await mkdir(assets, { recursive: true });
  const done = new Map(); // absolute URL -> Promise<file name | null>
  let bytes = 0;
  const failed = [];
  const get = (u, depth = 0) => {
    if (!done.has(u)) done.set(u, (async () => {
      try {
        const r = await fetch(u, { headers: { 'user-agent': UA, referer: url, accept: '*/*' }, signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const type = r.headers.get('content-type') || '';
        let body = Buffer.from(await r.arrayBuffer());
        const name = assetName(u, type);
        if (name.endsWith('.css') && depth < 4) {
          const css = body.toString('utf8');
          const refs = new Set();
          rewriteCss(css, r.url || u, (x) => { refs.add(x); });
          const map = new Map();
          for (const x of refs) map.set(x, await get(x, depth + 1));
          body = Buffer.from(rewriteCss(css, r.url || u, (x) => map.get(x) || 'missing'));
        }
        bytes += body.length;
        await writeFile(path.join(assets, name), body);
        return name;
      } catch (e) {
        failed.push(`${u.slice(0, 120)}: ${e.message}`);
        return null;
      }
    })());
    return done.get(u);
  };
  const names = [];
  // Four at a time, like a browser would (fewer, in fact).
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < frozen.urls.length) { const i = next++; names[i] = await get(frozen.urls[i]); } }));
  const html = frozen.html.replace(/__DPA(\d+)__/g, (_, n) => (names[n] ? `assets/${names[n]}` : 'assets/missing'));
  await writeFile(path.join(outDir, 'index.html'), '﻿' + html);
  const info = { url, at: new Date().toISOString(), htmlBytes: html.length, assets: done.size - failed.length, assetBytes: bytes, shadowRoots: frozen.shadows, failed };
  await writeFile(path.join(outDir, 'snapshot.json'), JSON.stringify(info, null, 1));
  return info;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [url, out] = process.argv.slice(2);
  if (!url || !out) { console.error('Usage: node snapshot.js <url> <out dir>'); process.exit(1); }
  snapshot(url, path.resolve(out)).then((i) => console.log(JSON.stringify(i, null, 1)), (e) => { console.error(`snapshot failed: ${e.message}`); process.exitCode = 1; });
}
