import test from 'node:test';
import assert from 'node:assert';
import { challengeReason } from '../challenge.js';

test('challengeReason: Cloudflare interstitial, captcha frames and 429 are challenges', () => {
  assert.ok(challengeReason({ status: 403, title: 'Just a moment...', html: '<div id="cf-chl-widget">' }));
  assert.ok(challengeReason({ title: 'Home', frames: ['https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x'] }));
  assert.ok(challengeReason({ title: 'Home', html: '<div class="h-captcha" data-sitekey="x">' }));
  assert.ok(challengeReason({ status: 429, title: 'Too Many Requests' }));
  assert.ok(challengeReason({ status: 503, title: 'Service unavailable' }));
});

test('challengeReason: a normal page is not a challenge', () => {
  assert.strictEqual(challengeReason({ title: 'Shop', html: '<div class="g-recaptcha"></div><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js">', frames: ['https://www.google.com/recaptcha/api2/anchor'], textLength: 5000 }), null);
  assert.strictEqual(challengeReason({ status: 200, title: 'Welcome to Python.org', html: '<html><body><h1>Python</h1></body></html>', frames: ['https://www.youtube.com/embed/x'] }), null);
});
