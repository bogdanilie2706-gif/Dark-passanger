// Usage: node detect-check.js [--browser chromium|firefox] [urls-or-html-files...]
// Runs extension/lib/detect.js with the dark color scheme and prints one verdict line per site.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BROWSERS, openPage } from './browsers.js';
import { robotsAllows } from './robots.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DETECT_JS = path.resolve(__dirname, '../extension/lib/detect.js');
const DEFAULTS = [
  'https://github.com/mozilla/pdf.js',
  'https://www.youtube.com/',
  'https://developer.mozilla.org/en-US/',
  'https://school.moodledemo.net/',
  'https://paulgraham.com/articles.html',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toUrl(arg) {
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(arg)) return arg;
  if (existsSync(arg)) return pathToFileURL(path.resolve(arg)).href;
  return arg;
}

async function check(browserName, arg) {
  const url = toUrl(arg);
  if (!URL.canParse(url)) return `${arg}\tERROR not a URL or existing file`;
  if (!(await robotsAllows(url))) return `${arg}\tSKIPPED (robots.txt disallows)`;
  let close = async () => {};
  try {
    const opened = await openPage(browserName, 'dark', { width: 1280, height: 800 });
    close = opened.close;
    const { page } = opened;
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await sleep(1500);
    // Evaluate the source directly (works with CSP / Trusted Types, and in both drivers).
    await page.evaluate(await readFile(path.resolve(path.dirname(DETECT_JS), 'csscolor.js'), 'utf8'));
    await page.evaluate(await readFile(DETECT_JS, 'utf8'));
    const r = await page.evaluate(() => ({
      verdict: DPDetect.shouldSkip(document, window),
      look: DPDetect.pageLooksDark(document, window),
      support: DPDetect.hasDarkSchemeSupport(document),
    }));
    const final = page.url() !== url && url.startsWith('http') ? ` final=${page.url()}` : '';
    return `${arg}\tskip=${r.verdict.skip}\treason=${r.verdict.reason}\tlum=${r.look.luminance.toFixed(3)}${r.look.lightShare !== undefined ? `\tlightBelow=${(r.look.lightShare * 100).toFixed(0)}%` : ''}\tvia=${r.support.supported ? r.support.via : '-'}\tskippedSheets=${r.support.skippedSheets}${final}`;
  } catch (e) {
    return `${arg}\tERROR ${String(e.message).split('\n')[0]}`;
  } finally {
    await close();
  }
}

const args = process.argv.slice(2);
let browserName = 'chromium';
const bi = args.indexOf('--browser');
if (bi !== -1) {
  browserName = args[bi + 1];
  args.splice(bi, 2);
}
if (!BROWSERS.includes(browserName)) throw new Error(`Unknown browser: ${browserName}`);
const list = args.length ? args : DEFAULTS;
for (let i = 0; i < list.length; i++) {
  if (i) await sleep(1000);
  console.log(await check(browserName, list[i]));
}
