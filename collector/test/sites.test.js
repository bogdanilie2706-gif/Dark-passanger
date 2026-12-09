import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCandidates, verifyRule, summarize } from '../sites-lib.js';
import { robotsTextAllows } from '../robots.js';

test('parseCandidates: comments, categories, dedupe, bad lines', () => {
  const r = parseCandidates('# c\n\nhttps://a.com/x\tdocs\nhttps://a.com/x\tblog\nnot a url\thm\nhttps://b.org/\n');
  assert.deepEqual(r, [{ url: 'https://a.com/x', category: 'docs' }, { url: 'https://b.org/', category: 'other' }]);
});

const ok = { url: 'https://a.com/x', finalUrl: 'https://www.a.com/y', light: { lum: 0.9 }, dark: { lum: 0.05 } };
test('verifyRule accepts light page that turns dark', () => assert.equal(verifyRule(ok).verified, true));
test('verifyRule thresholds', () => {
  assert.equal(verifyRule({ ...ok, light: { lum: 0.5 } }).verified, false);
  assert.equal(verifyRule({ ...ok, dark: { lum: 0.3 } }).verified, false);
  assert.equal(verifyRule({ ...ok, light: { lum: 0.6 }, dark: { lum: 0.25 } }).verified, true);
});
test('verifyRule rejects host change and login wall', () => {
  assert.match(verifyRule({ ...ok, finalUrl: 'https://other.com/' }).reason, /other host/);
  assert.equal(verifyRule({ ...ok, finalUrl: 'https://a.com/users/login' }).reason, 'login wall');
  assert.equal(verifyRule({ ...ok, dark: null }).verified, false);
});
test('summarize counts', () => {
  const s = summarize([
    { category: 'docs', verified: true, reason: 'ok' },
    { category: 'docs', verified: false, reason: 'error: x' },
    { category: 'blog', verified: false, reason: 'robots.txt disallows' },
  ]);
  assert.equal(s.verified, 1);
  assert.equal(s.errors, 1);
  assert.equal(s.robots, 1);
  assert.deepEqual(s.byCategory.docs, { verified: 1, total: 2 });
});
test('robotsTextAllows longest match', () => {
  const t = 'User-agent: *\nDisallow: /a\nAllow: /a/b\n';
  assert.equal(robotsTextAllows(t, '/a/c'), false);
  assert.equal(robotsTextAllows(t, '/a/b/x'), true);
  assert.equal(robotsTextAllows(t, '/z'), true);
});
