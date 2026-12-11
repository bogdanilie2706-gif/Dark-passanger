// Cookie/consent banners in report screenshots (0.4f): hidden with CSS right before the shot.
// Nothing is clicked, so no choice is ever made on the reader's behalf (and nothing accepted).

// Common consent-manager containers (OneTrust, Cookiebot, Didomi, Quantcast, TrustArc, Osano,
// cookieconsent, Usercentrics, Civic Cookie Control).
export const CONSENT_SELECTORS = [
  '#onetrust-consent-sdk', '#onetrust-banner-sdk', '#CybotCookiebotDialog', '#didomi-host',
  '.qc-cmp2-container', '#truste-consent-track', '.osano-cm-window', '.cc-window', '.cc-banner',
  '#usercentrics-root', '#ccc', '#ccc-overlay', '.fc-consent-root',
];

const WORDS = /\b(cookies?|consent|gdpr|privacy (?:settings|choices|preferences))\b/i;
const BUTTONS = /\b(accept|agree|allow|reject|decline|necessary|essential|manage|settings|preferences|ok|got it)\b/i;

/** Pure: does a fixed/sticky box with this text and these button labels look like a consent banner? */
export function looksLikeConsent({ position, text, buttons, areaShare }) {
  if (position !== 'fixed' && position !== 'sticky') return false;
  if (!WORDS.test(text || '')) return false;
  if (!(buttons || []).some((b) => BUTTONS.test(b))) return false;
  return areaShare <= 0.7; // a full-page "consent wall" is the page; leave it visible
}

// Runs in the page: finds banners by the rules above and hides them (and their overlays).
const IN_PAGE = `(() => {
  const hidden = [];
  const sel = ${JSON.stringify(CONSENT_SELECTORS)};
  for (const s of sel) for (const el of document.querySelectorAll(s)) { el.style.setProperty('display', 'none', 'important'); hidden.push(s); }
  const vw = innerWidth * innerHeight;
  const WORDS = ${WORDS};
  const BUTTONS = ${BUTTONS};
  const looks = ${looksLikeConsent.toString()};
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const buttons = Array.from(el.querySelectorAll('button, a, [role=button], input[type=button], input[type=submit]')).slice(0, 20).map((b) => (b.innerText || b.value || '').trim());
    if (looks({ position: cs.position, text: (el.innerText || '').slice(0, 2000), buttons, areaShare: (r.width * r.height) / vw })) {
      el.style.setProperty('display', 'none', 'important');
      hidden.push(el.id ? '#' + el.id : el.localName);
    }
  }
  return hidden;
})()`;

/** Hide consent banners on a Playwright or Puppeteer page; returns what was hidden. */
export async function hideConsent(page) {
  return page.evaluate(IN_PAGE).catch(() => []);
}
