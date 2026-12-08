import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { firefox, chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Turn a URL into a safe folder name: hostname plus path slug (if path is not "/"). */
export function hostDir(url) {
  const u = new URL(url);
  const clean = (s) => s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  let name = clean(u.hostname);
  if (u.pathname && u.pathname !== '/') {
    const slug = clean(u.pathname);
    if (slug) name += '_' + slug;
  }
  return name || 'site';
}

const LAUNCHERS = { firefox, chromium };

async function shoot(launcher, url, scheme, { width, height, full, outDir, name }) {
  const browser = await launcher.launch();
  try {
    const context = await browser.newContext({ colorScheme: scheme, viewport: { width, height } });
    try {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'load', timeout: 45000 });
      await page.waitForTimeout(1500);
      const info = await page.evaluate(() => ({
        finalUrl: location.href,
        htmlBg: getComputedStyle(document.documentElement).backgroundColor,
        bodyBg: document.body ? getComputedStyle(document.body).backgroundColor : null,
        prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
      }));
      await page.screenshot({ path: path.join(outDir, `${name}-${scheme}.png`), fullPage: !!full });
      return info;
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

export async function renderSite(url, opts = {}) {
  const {
    browser = 'firefox',
    out = path.join(__dirname, 'out'),
    width = 1280,
    height = 800,
    full = false,
  } = opts;
  const names = browser === 'both' ? ['firefox', 'chromium'] : [browser];
  for (const n of names) if (!LAUNCHERS[n]) throw new Error(`Unknown browser: ${n}`);
  const outDir = path.join(path.resolve(out), hostDir(url));
  await mkdir(outDir, { recursive: true });
  const meta = {
    url,
    finalUrl: null,
    date: new Date().toISOString(),
    browsers: names,
    viewport: { width, height },
    full: !!full,
    results: {},
  };
  let first = true;
  for (const name of names) {
    meta.results[name] = {};
    for (const scheme of ['light', 'dark']) {
      if (!first) await sleep(1100);
      first = false;
      const { finalUrl, ...info } = await shoot(LAUNCHERS[name], url, scheme, { width, height, full, outDir, name });
      meta.finalUrl = finalUrl;
      meta.results[name][scheme] = info;
    }
  }
  await writeFile(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));
  return { outDir, meta };
}

function parseArgs(argv) {
  const opts = {};
  let url;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--browser') opts.browser = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--width') opts.width = Number(argv[++i]);
    else if (a === '--height') opts.height = Number(argv[++i]);
    else if (a === '--full') opts.full = true;
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else url = a;
  }
  if (!url) throw new Error('Usage: node render.js <url> [--browser firefox|chromium|both] [--out <dir>] [--width 1280] [--height 800] [--full]');
  return { url, opts };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { url, opts } = parseArgs(process.argv.slice(2));
    const { outDir } = await renderSite(url, opts);
    console.log(`OK: ${outDir}`);
  } catch (err) {
    console.error(`render failed: ${err.message}`);
    process.exitCode = 1;
  }
}
