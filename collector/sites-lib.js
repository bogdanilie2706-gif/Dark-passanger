// Pure helpers for sites-check.js (candidate parsing, verification rule, summary).

/** Parse candidate lines: `url<TAB>category`, `#` comments and blank lines ignored. Dedupes by URL. */
export function parseCandidates(text) {
  const out = [];
  const seen = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [url, ...rest] = line.split(/\t+/);
    const category = rest.join(' ').replace(/\s+#.*$/, '').trim() || 'other';
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, category });
  }
  return out;
}

export const LIGHT_MIN = 0.6;
export const DARK_MAX = 0.25;

const LOGIN_RE = /login|signin|sign-in|log-in|\/auth(\/|$)/i;

function hostOf(u) {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Returns { verified, reason } from the light and dark measurements. */
export function verifyRule({ url, finalUrl, light, dark }) {
  if (!light || !dark) return { verified: false, reason: 'missing render' };
  if (hostOf(finalUrl) !== hostOf(url)) return { verified: false, reason: `redirected to other host ${hostOf(finalUrl)}` };
  if (LOGIN_RE.test(new URL(finalUrl).pathname)) return { verified: false, reason: 'login wall' };
  if (!(light.lum >= LIGHT_MIN)) return { verified: false, reason: `light render not light (${light.lum.toFixed(2)})` };
  if (!(dark.lum <= DARK_MAX)) return { verified: false, reason: `no dark theme (dark lum ${dark.lum.toFixed(2)})` };
  return { verified: true, reason: 'ok' };
}

/** { category: {verified, total} } plus overall counts. */
export function summarize(records) {
  const byCategory = {};
  let verified = 0;
  let errors = 0;
  let robots = 0;
  for (const r of records) {
    const c = (byCategory[r.category] ||= { verified: 0, total: 0 });
    c.total++;
    if (r.verified) {
      c.verified++;
      verified++;
    }
    if (r.reason?.startsWith('error')) errors++;
    if (r.reason?.startsWith('robots')) robots++;
  }
  return { total: records.length, verified, errors, robots, byCategory };
}
