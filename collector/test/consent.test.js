import test from 'node:test';
import assert from 'node:assert';
import { looksLikeConsent } from '../consent.js';

test('looksLikeConsent: fixed cookie box with choice buttons only', () => {
  const base = { position: 'fixed', text: 'We use cookies to improve our websites.', buttons: ['Accept cookies', 'Reject cookies'], areaShare: 0.2 };
  assert.equal(looksLikeConsent(base), true);
  assert.equal(looksLikeConsent({ ...base, position: 'static' }), false);
  assert.equal(looksLikeConsent({ ...base, text: 'Adopt a penguin this festive season' }), false);
  assert.equal(looksLikeConsent({ ...base, buttons: ['Donate'] }), false);
  assert.equal(looksLikeConsent({ ...base, areaShare: 0.95 }), false);
});
