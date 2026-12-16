// Content-script probe for load-check.js (4.104). Loaded first in a COPY of the extension (never shipped).
// Times every callback our scripts get (timers, frames, observers, events, idle) plus canvas reads, and
// publishes the totals as JSON in html[data-dp-probe]. Synchronous top-level code and promise
// continuations are not timed (fetch/createImageBitmap work shows up through drawImage/getImageData).
(() => {
  const P = { ms: 0, calls: 0, long: 0, longMs: 0, max: 0, kinds: {}, img: 0, imgMs: 0, perSec: {} };
  const now = () => performance.now();
  let depth = 0;
  function add(kind, d) {
    P.ms += d; P.calls++;
    P.kinds[kind] = Math.round(((P.kinds[kind] || 0) + d) * 10) / 10;
    if (d > 50) { P.long++; P.longMs += d; }
    if (d > P.max) P.max = d;
    const s = Math.floor(now() / 1000);
    P.perSec[s] = Math.round(((P.perSec[s] || 0) + d) * 10) / 10;
  }
  function timed(kind, fn) {
    if (typeof fn !== 'function') return fn;
    return function (...a) {
      if (depth) return fn.apply(this, a);
      depth++;
      const t = now();
      try { return fn.apply(this, a); } finally { depth--; add(kind, now() - t); }
    };
  }
  const w = window;
  const st = w.setTimeout;
  w.setTimeout = function (cb, ...r) { return st.call(w, timed('timeout', cb), ...r); };
  const raf = w.requestAnimationFrame;
  if (raf) w.requestAnimationFrame = function (cb) { return raf.call(w, timed('raf', cb)); };
  const ric = w.requestIdleCallback;
  if (ric) w.requestIdleCallback = function (cb, o) { return ric.call(w, timed('idle', cb), o); };
  const MO = w.MutationObserver;
  w.MutationObserver = function (cb) { return new MO(timed('observer', cb)); };
  const ael = w.EventTarget && w.EventTarget.prototype.addEventListener;
  const wrapped = new WeakMap();
  if (ael) {
    const rel = w.EventTarget.prototype.removeEventListener;
    w.EventTarget.prototype.addEventListener = function (type, cb, o) {
      if (typeof cb !== 'function') return ael.call(this, type, cb, o);
      let t = wrapped.get(cb);
      if (!t) { t = timed('event', cb); wrapped.set(cb, t); }
      return ael.call(this, type, t, o);
    };
    w.EventTarget.prototype.removeEventListener = function (type, cb, o) {
      return rel.call(this, type, (cb && wrapped.get(cb)) || cb, o);
    };
  }
  const C2D = w.CanvasRenderingContext2D && w.CanvasRenderingContext2D.prototype;
  if (C2D) {
    for (const name of ['drawImage', 'getImageData']) {
      const f = C2D[name];
      C2D[name] = function (...a) {
        const t = now();
        try { return f.apply(this, a); } finally { const d = now() - t; P.imgMs += d; if (name === 'getImageData') P.img++; if (!depth) add('canvas', d); }
      };
    }
  }
  const publish = () => {
    if (document.documentElement && w === w.top) document.documentElement.setAttribute('data-dp-probe', JSON.stringify(P));
  };
  st.call(w, function tick() { publish(); st.call(w, tick, 250); }, 250);
})();
