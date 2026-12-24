const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

// ---- minimal fake DOM ----
function makeStyle() {
  const m = new Map();
  return {
    setProperty: (p, v) => m.set(p, v),
    getPropertyValue: (p) => m.get(p) || '',
    removeProperty: (p) => m.delete(p),
    map: m,
  };
}

function makeRoot(host) {
  const root = {
    host, nodeType: 11, children: [], styleEl: null,
    querySelectorAll(sel) {
      const all = [];
      const walk = (n) => n.children.forEach((c) => { all.push(c); walk(c); });
      walk(root);
      if (sel === '*') return all;
      if (sel === '[data-dp-orig-style]') return all.filter((e) => e.dataset.dpOrigStyle !== undefined);
      if (sel === '[data-dp-id]') return all.filter((e) => e.attrs.has('data-dp-id'));
      return [];
    },
    getElementById: (id) => (root.styleEl && root.styleEl.id === id ? root.styleEl : null),
    appendChild(n) { root.styleEl = n; n.parentNode = root; n.remove = () => { root.styleEl = null; }; },
  };
  return root;
}

function makeEl(name, root, props = {}) {
  const el = {
    localName: name,
    childNodes: [], nodeType: 1, isConnected: true, namespaceURI: null, textContent: '',
    children: [], attrs: new Map(), dataset: {}, style: makeStyle(), parentElement: null, shadowRoot: null,
    props,
    closest: () => null,
    getBoundingClientRect: () => ({ width: 10, height: 10 }),
    getRootNode: () => root,
    getAttribute(k) { return el.attrs.has(k) ? el.attrs.get(k) : null; },
    setAttribute(k, v) { el.attrs.set(k, String(v)); },
    hasAttribute: (k) => el.attrs.has(k),
    removeAttribute(k) { el.attrs.delete(k); },
  };
  root.children.push(el);
  return el;
}

function makeDoc() {
  const docRoot = makeRoot(null);
  docRoot.host = undefined;
  const html = makeEl('html', docRoot);
  const body = makeEl('body', docRoot);
  const styles = new Map();
  const removeStyle = (id) => styles.delete(id);
  const doc = Object.assign(docRoot, {
    documentElement: html, body,
    getElementById: (id) => styles.get(id) || null,
    appendChild() {},
    createElement: () => ({
      id: '', textContent: '', parentNode: null,
      appendChild(t) { this.textContent += t.text; },
      remove() { removeStyle(this.id); },
    }),
    createTextNode: (text) => ({ text }),
  });
  html.appendChild = (s) => { styles.set(s.id, s); };
  const win = {
    innerWidth: 1000,
    getComputedStyle(el, pseudo) {
      const p = el.props;
      if (pseudo) return pseudo === '::before' && p.before ? p.before : { content: 'none' };
      return Object.assign({
        backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none', backgroundRepeat: 'repeat',
        color: 'rgb(0, 0, 0)', fill: 'none', stroke: 'none',
        getPropertyValue: () => '0px',
      }, p.cs || {});
    },
  };
  return { doc, win, html, body, styles };
}

function shadowPage() {
  const { doc, win, html, body, styles } = makeDoc();
  const host = makeEl('my-card', doc);
  const sr = makeRoot(host);
  host.shadowRoot = sr;
  const inner = makeEl('div', sr, {
    cs: { backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)' },
    before: { content: '"x"', backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', getPropertyValue: () => '0px' },
  });
  inner.parentElement = null;
  return { doc, win, html, body, styles, host, sr, inner };
}

test('withShadows appends the content of open shadow roots and registers them', () => {
  const { doc, html, body, host, sr, inner } = shadowPage();
  const list = A.withShadows(doc, [html, body, host]);
  assert.deepStrictEqual(list, [html, body, host, inner]);
  // known root is not queued again
  assert.deepStrictEqual(A.withShadows(doc, [host]), [host]);
  A.revertBaseline(doc);
  assert.ok(sr);
});

test('pseudo rules for shadow elements go into a style element inside the shadow root', () => {
  const { doc, win, html, body, styles, host, sr, inner } = shadowPage();
  const list = A.withShadows(doc, [html, body, host]);
  const stats = A.applyToElements(doc, win, list);
  assert.ok(inner.style.getPropertyValue('background-color'), 'inline override inside the shadow tree');
  assert.ok(stats.pseudoOverrides > 0);
  assert.ok(sr.styleEl, 'pseudo style lives in the shadow root');
  assert.match(sr.styleEl.textContent, /\[data-dp-id~="b0"\]:not\(#[\w-]+\)::before\{background-color:var\(--dp-b0\)/);
  assert.strictEqual(styles.has('dark-passenger-pseudo'), false, 'nothing leaks into the document style');
  assert.match(inner.getAttribute('data-dp-id'), /^b0\b/);
  assert.ok(inner.style.getPropertyValue('--dp-b0'), 'the color itself is inline');
});

test('revertBaseline cleans inside shadow roots', () => {
  const { doc, win, html, body, host, sr, inner } = shadowPage();
  A.applyToElements(doc, win, A.withShadows(doc, [html, body, host]));
  assert.ok(inner.dataset.dpOrigStyle !== undefined);
  A.revertBaseline(doc);
  assert.strictEqual(inner.dataset.dpOrigStyle, undefined);
  assert.strictEqual(inner.hasAttribute('data-dp-id'), false);
  assert.strictEqual(sr.styleEl, null);
  assert.strictEqual(inner.hasAttribute('style'), false);
});

test('docOrder puts a host before its shadow content and orders siblings', () => {
  const { doc, host, inner, body } = shadowPage();
  assert.strictEqual(A.docOrder(host, inner), -1);
  assert.strictEqual(A.docOrder(inner, host), 1);
  assert.strictEqual(A.docOrder(inner, inner), 0);
  const other = makeEl('p', doc);
  other.compareDocumentPosition = () => 4;
  host.compareDocumentPosition = (o) => (o === other ? 4 : 2);
  assert.strictEqual(A.docOrder(inner, other), -1);
  assert.ok(body);
});

test('pseudo-element gradients: fade to white maps to a fade to dark, keeping alpha', () => {
  const { doc, win, html, body, styles, host, inner } = shadowPage();
  inner.props.before = {
    content: '""', backgroundColor: 'rgba(0, 0, 0, 0)', color: 'rgb(0, 0, 0)', getPropertyValue: () => '0px',
    backgroundImage: 'linear-gradient(rgba(255, 255, 255, 0), rgb(255, 255, 255))',
  };
  A.applyToElements(doc, win, A.withShadows(doc, [html, body, host]));
  const css = inner.style.getPropertyValue('--dp-b1');
  const m = css.match(/^linear-gradient\(rgba\((\d+), (\d+), (\d+), 0\), rgb\((\d+), (\d+), (\d+)\)\)/);
  assert.ok(m, css);
  assert.ok(Number(m[4]) < 100 && Number(m[1]) < 100, 'both stops are dark');
  assert.ok(styles);
});

test('withOriginalLook: the page shows its own styles during the read, then our theme is back unchanged', () => {
  const { doc, win, html, body, host, sr, inner } = shadowPage();
  // The fake style object and the style attribute are separate here: mirror what we wrote.
  A.applyToElements(doc, win, A.withShadows(doc, [html, body, host]));
  inner.setAttribute('style', 'background-color: rgb(20, 20, 20) !important');
  const id = inner.getAttribute('data-dp-id');
  const seen = A.withOriginalLook(doc, () => [inner.hasAttribute('style'), sr.styleEl.media, html.hasAttribute('data-dp-applied')]);
  assert.deepStrictEqual(seen, [false, 'not all', false]);
  assert.strictEqual(inner.getAttribute('style'), 'background-color: rgb(20, 20, 20) !important');
  assert.strictEqual(inner.getAttribute('data-dp-id'), id);
  assert.strictEqual(sr.styleEl.media, '');
  assert.ok(html.hasAttribute('data-dp-applied'));
  // Ours again also when the read fails.
  assert.throws(() => A.withOriginalLook(doc, () => { throw new Error('read failed'); }), /read failed/);
  assert.ok(inner.hasAttribute('style') && html.hasAttribute('data-dp-applied'));
});

test('lateShadowHosts: a root attached after the first look is found once, removed elements are forgotten (4.133, bcr.ro)', () => {
  const late = { isConnected: true, shadowRoot: null }, gone = { isConnected: false, shadowRoot: {} }, plain = { isConnected: true, shadowRoot: null };
  const hosts = new Set([late, gone, plain]);
  assert.deepStrictEqual(A.lateShadowHosts(hosts), []);
  late.shadowRoot = {};
  assert.deepStrictEqual(A.lateShadowHosts(hosts), [late]);
  assert.deepStrictEqual([...hosts], [plain]);
});

test('expandRoots: a root inside one that is already expanded is not expanded again; order kept (4.104)', () => {
  const el = (name, kids = []) => ({ name, isConnected: true, querySelectorAll: () => kids.flatMap((k) => [k, ...k.querySelectorAll()]) });
  const leaf = el('leaf'), child = el('child', [leaf]), top = el('top', [child]), other = el('other');
  const out = A.expandRoots({ defaultView: null }, [top, child, other, leaf]).map((e) => e.name);
  assert.deepStrictEqual(out, ['top', 'child', 'leaf', 'other']);
});

test('shadowHost: a removed link is no shadow root, although it has a host (4.167, garmin.com)', () => {
  const host = { localName: 'my-menu' };
  assert.strictEqual(A.shadowHost({ nodeType: 11, host }), host);
  assert.strictEqual(A.shadowHost({ nodeType: 11 }), null); // a plain fragment
  assert.strictEqual(A.shadowHost({ nodeType: 9 }), null);
  assert.strictEqual(A.shadowHost(null), null);
  const link = { nodeType: 1, localName: 'a', host: 'www.garmin.com', parentElement: null, isConnected: false };
  link.getRootNode = () => link;
  assert.strictEqual(A.shadowHost(link), null);
  const label = { nodeType: 1, parentElement: link, isConnected: true, getRootNode: () => link };
  assert.deepStrictEqual(A.ancestorsOf(label), [link]);
  assert.deepStrictEqual(A.ancestorsOf({ ...label, isConnected: false }), []);
});

test('forcesSlotted: a component that forces a color on the elements put into it (4.172, ns.nl)', () => {
  const rule = (selectorText, prio) => ({ selectorText, style: { getPropertyPriority: () => prio } });
  const root = (...rules) => ({ styleSheets: [], adoptedStyleSheets: [{ cssRules: rules }] });
  assert.strictEqual(A.forcesSlotted(root(rule('::slotted(h2)', 'important'))), true);
  assert.strictEqual(A.forcesSlotted(root(rule('::slotted(h2)', ''))), false); // our inline color wins
  assert.strictEqual(A.forcesSlotted(root(rule('h2', 'important'))), false);
  assert.strictEqual(A.forcesSlotted(root(rule('::slotted([data-dp-id~="s2"])', 'important'))), false); // our own sheet
});
