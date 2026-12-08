// Opens a page in a given browser with a forced color scheme.
// - chromium: Playwright's bundled Chromium, colorScheme emulation.
// - firefox: the system-installed Firefox driven by puppeteer-core over WebDriver BiDi.
//   Playwright's own Firefox builds fail to start on this machine (Windows side-by-side
//   error for mozglue, see docs/DECISIONS.md), and BiDi has no media emulation, so the
//   scheme is forced with the `layout.css.prefers-color-scheme.content-override` pref.
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

// Firefox pref values: 0 = dark, 1 = light.
export const FIREFOX_SCHEME_PREF = { dark: 0, light: 1 };

const FIREFOX_CANDIDATES = [
  'C:/Program Files/Mozilla Firefox/firefox.exe',
  'C:/Program Files (x86)/Mozilla Firefox/firefox.exe',
  '/usr/bin/firefox',
  '/Applications/Firefox.app/Contents/MacOS/firefox',
];

/** Path to the system Firefox: $FIREFOX_PATH, else the first standard install location found. */
export function findFirefox(env = process.env, exists = existsSync) {
  if (env.FIREFOX_PATH) return env.FIREFOX_PATH;
  const found = FIREFOX_CANDIDATES.find((p) => exists(p));
  if (!found) throw new Error('Firefox not found: install it or set FIREFOX_PATH');
  return found;
}

export const BROWSERS = ['firefox', 'chromium'];

/**
 * Launch `name` with `scheme` ('light' | 'dark') and return
 * { page, version, close() }. `page` supports goto / evaluate / screenshot
 * with the options used in this repo (same shape in Playwright and Puppeteer).
 */
export async function openPage(name, scheme, { width = 1280, height = 800 } = {}) {
  if (!['light', 'dark'].includes(scheme)) throw new Error(`Unknown scheme: ${scheme}`);
  if (name === 'chromium') {
    const browser = await chromium.launch();
    const context = await browser.newContext({ colorScheme: scheme, viewport: { width, height } });
    const page = await context.newPage();
    return { page, version: `chromium/${browser.version()}`, close: () => browser.close() };
  }
  if (name === 'firefox') {
    const { default: puppeteer } = await import('puppeteer-core');
    const browser = await puppeteer.launch({
      browser: 'firefox',
      executablePath: findFirefox(),
      headless: true,
      extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF[scheme] },
    });
    try {
      const page = await browser.newPage();
      await page.setViewport({ width, height });
      return { page, version: await browser.version(), close: () => browser.close() };
    } catch (err) {
      await browser.close();
      throw err;
    }
  }
  throw new Error(`Unknown browser: ${name}`);
}
