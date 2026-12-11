/* Dark PDFs (7.3): which top-level responses open in our viewer instead of Firefox's. Pure. */
(function (root) {
  'use strict';

  function header(headers, name) {
    const h = (headers || []).find((x) => x && x.name && x.name.toLowerCase() === name);
    return h ? String(h.value || '') : '';
  }

  /** True when a main-frame response is a PDF shown inline (not a download). */
  function isInlinePdf(details) {
    if (!details || details.method !== 'GET') return false; // a POSTed PDF can't be fetched again
    if (details.statusCode && (details.statusCode < 200 || details.statusCode >= 300)) return false;
    if (!/^https?:/i.test(details.url || '')) return false;
    if (/^\s*attachment/i.test(header(details.responseHeaders, 'content-disposition'))) return false;
    const type = header(details.responseHeaders, 'content-type').split(';')[0].trim().toLowerCase();
    if (type === 'application/pdf' || type === 'application/x-pdf') return true;
    // Servers that send PDFs as generic binary: trust a .pdf path.
    if (type === 'application/octet-stream' || type === 'binary/octet-stream' || type === '') {
      try {
        return /\.pdf$/i.test(new URL(details.url).pathname);
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  /**
   * Viewer URL to redirect to, or null. `bypass` (Set of URLs) holds PDFs the reader asked to see
   * in Firefox's own viewer: used once, then forgotten.
   */
  function pdfRedirect(details, { enabled, bypass, viewer }) {
    if (!enabled || !isInlinePdf(details)) return null;
    if (bypass && bypass.has(details.url)) {
      bypass.delete(details.url);
      return null;
    }
    return viewer + '?file=' + encodeURIComponent(details.url);
  }

  /**
   * Blocking-listener answer (6.10c). `setting` = { loaded, enabled, ready }: until the stored
   * switch is read (event page just woke), a PDF waits for it instead of assuming "on";
   * other responses are answered at once.
   */
  function blockingResponse(details, setting, opts) {
    const answer = () => {
      const to = pdfRedirect(details, { ...opts, enabled: setting.enabled });
      return to ? { redirectUrl: to } : undefined;
    };
    if (setting.loaded || !isInlinePdf(details)) return setting.loaded ? answer() : undefined;
    return Promise.resolve(setting.ready).then(answer, answer);
  }

  const api = { isInlinePdf, pdfRedirect, blockingResponse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPPdfRoute = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
