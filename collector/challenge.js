// Bot/human-check detection for the report and other site visits (task 0.4e).
// A site that answers with a challenge is skipped: never solved, never retried.

const TITLE_RE = /just a moment|attention required|verify you are human|are you a robot|access denied|security check|captcha/i;
// Cloudflare's bot script and invisible reCAPTCHA also sit on normal pages: markers and frames only
// count on a near-empty page (a real interstitial has almost no text).
const HTML_RE = /cf-chl|cf_chl_|verify you are human|h-captcha|g-recaptcha|cf-turnstile|px-captcha|_Incapsula_Resource|captcha-delivery/i;
const NEAR_EMPTY = 1500; // characters of body text
const FRAME_RE = /challenges\.cloudflare\.com|hcaptcha\.com|google\.com\/recaptcha|recaptcha\.net|turnstile|captcha/i;

/** Pure: why this page looks like a bot check, or null. */
export function challengeReason({ status = 200, title = '', html = '', frames = [], textLength = 0 } = {}) {
  if ([403, 429, 503].includes(status) && (TITLE_RE.test(title) || HTML_RE.test(html) || status === 429)) return `HTTP ${status} challenge`;
  if (TITLE_RE.test(title)) return `title "${title.slice(0, 60)}"`;
  const empty = textLength < NEAR_EMPTY;
  const f = empty && frames.find((u) => FRAME_RE.test(u));
  if (f) return `challenge frame ${f.slice(0, 80)}`;
  const m = empty && html.match(HTML_RE);
  if (m) return `page marker "${m[0]}"`;
  if ([403, 429, 503].includes(status)) return `HTTP ${status}`;
  return null;
}

/** Reads a loaded puppeteer page (and its goto response) and returns challengeReason(). */
export async function pageChallenge(page, response) {
  const status = response && typeof response.status === 'function' ? response.status() : 200;
  const info = await page.evaluate(() => ({
    title: document.title || '',
    html: document.documentElement ? document.documentElement.outerHTML.slice(0, 300000) : '',
    frames: [...document.querySelectorAll('iframe')].map((f) => f.src || ''),
    textLength: document.body ? (document.body.innerText || '').trim().length : 0,
  })).catch(() => ({ title: '', html: '', frames: [] }));
  return challengeReason({ status, ...info });
}
