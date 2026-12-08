// Usage: node detect-check.js [urls-or-html-files...]
// Runs extension/lib/detect.js in Chromium (dark color scheme) and prints one verdict line per site.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DETECT_JS = path.resolve(__dirname, '../extension/lib/detect.js');
const DEFAULTS = [
  'https://github.com/mozilla/pdf.js',
  'https://www.youtube.com/',
  'https://developer.mozilla.org/en-US/',
  'https://school.moodledemo.net/',
  'https://danluu.com/',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toUrl(arg) {
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(arg)) return arg;
  if (existsSync(arg)) return pathToFileURL(path.resolve(arg)).href;
  return arg;
}

/** Minimal robots.txt check for "User-agent: *" Disallow rules. */
async function robotsAllows(url) {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
  try {
    const res = await fetch(u.origin + '/robots.txt', { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return true;
    let star = false;
    let allowed = true;
    let bestLen = -1;
    for (const raw of (await res.text()).split(/\r?\n/)) {
      const line = raw.replace(/#.*/, '').trim();
      const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
      if (!m) continue;
      const k = m[1].toLowerCase();
      if (k === 'user-agent') star = m[2].trim() === '*';
      else if (star && (k === 'disallow' || k === 'allow') && m[2]) {
        const p = m[2].trim();
        const esc = p.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
        const re = new RegExp('^' + esc);
        const target = u.pathname + u.search;
        if (re.test(target) && p.length >= bestLen) {
          bestLen = p.length;
          allowed = k === 'allow';
        }
      }
    }
    return allowed;
  } catch {
    return true;
  }
}

async function check(browser, arg) {
  const url = toUrl(arg);
  if (!(await robotsAllows(url))) return `${arg}\tSKIPPED (robots.txt disallows)`;
  const context = await browser.newContext({ colorScheme: 'dark', viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForTimeout(1500);
    try {
      await page.addScriptTag({ path: DETECT_JS });
    } catch {
      // Trusted Types / CSP pages reject script tags; evaluate the source directly instead.
      await page.evaluate(await readFile(DETECT_JS, 'utf8'));
    }
    const r = await page.evaluate(() => ({
      verdict: DPDetect.shouldSkip(document, window),
      look: DPDetect.pageLooksDark(document, window),
      support: DPDetect.hasDarkSchemeSupport(document),
    }));
    const final = page.url() !== url && url.startsWith('http') ? ` final=${page.url()}` : '';
    return `${arg}\tskip=${r.verdict.skip}\treason=${r.verdict.reason}\tlum=${r.look.luminance.toFixed(3)}\tvia=${r.support.supported ? r.support.via : '-'}\tskippedSheets=${r.support.skippedSheets}${final}`;
  } catch (e) {
    return `${arg}\tERROR ${String(e.message).split('\n')[0]}`;
  } finally {
    await context.close();
  }
}

const args = process.argv.slice(2);
const list = args.length ? args : DEFAULTS;
const browser = await chromium.launch();
try {
  for (let i = 0; i < list.length; i++) {
    if (i) await sleep(1000);
    console.log(await check(browser, list[i]));
  }
} finally {
  await browser.close();
}
