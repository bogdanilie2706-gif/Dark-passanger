// robots.txt bodies cached per origin, so each site's robots.txt is fetched once per run.
const cache = new Map();

async function fetchRobots(origin) {
  try {
    const res = await fetch(origin + '/robots.txt', { signal: AbortSignal.timeout(15000) });
    return res.ok ? await res.text() : '';
  } catch {
    return '';
  }
}

/** Minimal robots.txt check for "User-agent: *" Allow/Disallow rules (longest match wins). */
export async function robotsAllows(url) {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
  if (!cache.has(u.origin)) cache.set(u.origin, fetchRobots(u.origin));
  return robotsTextAllows(await cache.get(u.origin), u.pathname + u.search);
}

/** Pure part: robots.txt body + path(+query) -> boolean. */
export function robotsTextAllows(text, target) {
  let star = false;
  let allowed = true;
  let bestLen = -1;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'user-agent') star = m[2].trim() === '*';
    else if (star && (k === 'disallow' || k === 'allow') && m[2]) {
      const p = m[2].trim();
      const esc = p.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      if (new RegExp('^' + esc).test(target) && p.length >= bestLen) {
        bestLen = p.length;
        allowed = k === 'allow';
      }
    }
  }
  return allowed;
}
