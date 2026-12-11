/* Text search across PDF pages (task 7.4). Pure; browser: global DPPdfSearch, Node: module.exports. */
(function (root) {
  'use strict';

  const norm = (s) => String(s || '').replace(/\s+/g, ' ').toLocaleLowerCase();

  /** Matches of `query` in one page's text (case- and whitespace-insensitive). */
  function countIn(text, query) {
    const q = norm(query).trim();
    if (!q) return 0;
    const t = norm(text);
    let n = 0;
    for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) n++;
    return n;
  }

  /**
   * Next page (1-based) containing `query`, searching from `from` in direction `dir` (+1/-1),
   * wrapping around; `includeFrom` also tests `from` itself. `texts[i]` is page i+1's text.
   * Returns 0 when no page matches.
   */
  function findPage(texts, query, from, dir = 1, includeFrom = false) {
    const n = texts.length;
    if (!n || !norm(query).trim()) return 0;
    for (let k = includeFrom ? 0 : 1; k <= n; k++) {
      const p = ((((from - 1 + dir * k) % n) + n) % n) + 1;
      if (countIn(texts[p - 1], query)) return p;
    }
    return 0;
  }

  /** Text of a PDF.js getTextContent() result, items joined as the viewer lays them out. */
  function pageText(content) {
    return (content && content.items ? content.items : [])
      .map((it) => (it.str || '') + (it.hasEOL ? '\n' : ''))
      .join('');
  }

  const api = { countIn, findPage, pageText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPPdfSearch = api;
})(typeof self !== 'undefined' ? self : this);
