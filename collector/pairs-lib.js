// Pure helpers for pairs.js / pairs-stats.js: color parsing, element matching,
// row building and stats. No page text is ever handled here, only colors and numeric features.

/** Parse a computed CSS color into [r,g,b,a] (ints 0-255, alpha 0-1), or null if unsupported. */
export function parseColor(str) {
  if (!str) return null;
  const s = String(str).trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  let m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[5] ? +m[4] / 100 : +m[4];
    return [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3]), Math.min(1, Math.max(0, Math.round(a * 1000) / 1000))];
  }
  m = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/.exec(s);
  if (m) {
    const c = (v) => Math.round(Math.min(1, +v) * 255);
    return [c(m[1]), c(m[2]), c(m[3]), m[4] === undefined ? 1 : Math.round(+m[4] * 1000) / 1000];
  }
  return null;
}

const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Relative luminance 0-1 of [r,g,b,(a)]. */
export function luminance([r, g, b]) {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Match elements of the light render to the dark render by key.
 * Duplicate keys within a render are dropped from that render (ambiguous).
 * Returns { pairs: [[l, d]...], total: light element count, matched }.
 */
export function matchElements(light, dark) {
  const uniq = (list) => {
    const map = new Map();
    const dup = new Set();
    for (const e of list) {
      if (map.has(e.key)) dup.add(e.key);
      else map.set(e.key, e);
    }
    for (const k of dup) map.delete(k);
    return map;
  };
  const dm = uniq(dark);
  const pairs = [];
  for (const [k, l] of uniq(light)) if (dm.has(k)) pairs.push([l, dm.get(k)]);
  return { pairs, total: light.length, darkTotal: dark.length, matched: pairs.length };
}

const r3 = (v) => Math.round(v * 1000) / 1000;
const transparent = (c) => !c || c[3] === 0;

/** Context features shared by all rows of an element (from the light render only). */
export function contextOf(l, viewport = { width: 1280, height: 800 }) {
  const fallback = [255, 255, 255, 1];
  return {
    bgLight: parseColor(l.effBg) || fallback,
    parentBgLight: parseColor(l.parentBg) || fallback,
    areaFrac: r3((l.w * l.h) / (viewport.width * viewport.height)),
    depth: l.depth,
    tag: l.tag,
    fontSize: l.fs,
    fontWeight: l.fw,
    isLink: !!l.isLink,
    isButton: !!l.isButton,
    isHeading: !!l.isHeading,
    isInput: !!l.isInput,
    hasText: !!l.hasText,
  };
}

/** Build JSONL row objects for one matched element pair. */
export function rowsForPair(site, category, l, d, viewport) {
  const rows = [];
  const ctx = contextOf(l, viewport);
  const add = (prop, lc, dc) => {
    const a = parseColor(lc);
    const b = parseColor(dc);
    if (!a || !b || (transparent(a) && transparent(b))) return;
    rows.push({ site, category, prop, light: a, dark: b, ctx });
  };
  add('bg', l.bg, d.bg);
  if (l.hasText) add(l.isLink ? 'link' : 'text', l.color, d.color);
  if (l.border && d.border) add('border', l.border, d.border);
  return rows;
}

export function buildRows(site, category, light, dark, viewport) {
  const m = matchElements(light, dark);
  const rows = m.pairs.flatMap(([l, d]) => rowsForPair(site, category, l, d, viewport));
  return { rows, total: m.total, darkTotal: m.darkTotal, matched: m.matched };
}

export function siteHost(url) {
  return new URL(url).hostname.replace(/^www\./, '');
}

/** Aggregate stats over parsed JSONL objects (rows and meta lines). */
export function computeStats(objs) {
  const st = { sites: 0, rows: 0, perProperty: {}, perSite: {}, perCategory: {}, matchRate: {}, sanity: {} };
  const bump = (o, k) => (o[k] = (o[k] || 0) + 1);
  const sanity = {};
  const metas = {};
  for (const o of objs) {
    if (o.meta) {
      if (o.skipped) continue;
      const m = (metas[o.site] ||= { total: 0, matched: 0, darkTotal: 0 });
      m.total += o.lightTotal;
      m.matched += o.matched;
      m.darkTotal += o.darkTotal;
      continue;
    }
    st.rows++;
    bump(st.perProperty, o.prop);
    bump(st.perSite, o.site);
    bump(st.perCategory, o.category);
    if (o.prop === 'bg' && o.light[3] === 1 && o.dark[3] === 1) {
      const s = (sanity.bg ||= { n: 0, darker: 0 });
      s.n++;
      if (luminance(o.dark) < luminance(o.light)) s.darker++;
    } else if (o.prop === 'text' || o.prop === 'link') {
      const s = (sanity[o.prop] ||= { n: 0, lighter: 0 });
      s.n++;
      if (luminance(o.dark) > luminance(o.light)) s.lighter++;
    }
  }
  st.sites = Object.keys(metas).length;
  for (const [site, m] of Object.entries(metas)) {
    st.matchRate[site] = { lightElements: m.total, darkElements: m.darkTotal, matched: m.matched, rate: m.total ? r3(m.matched / m.total) : 0 };
  }
  if (sanity.bg) st.sanity.bgDarkerShare = { n: sanity.bg.n, share: r3(sanity.bg.darker / sanity.bg.n), note: 'opaque bg pairs where dark luminance < light' };
  for (const p of ['text', 'link']) {
    if (sanity[p]) st.sanity[`${p}LighterShare`] = { n: sanity[p].n, share: r3(sanity[p].lighter / sanity[p].n), note: `${p} pairs where dark luminance > light (informative only)` };
  }
  return st;
}
