import test from 'node:test';
import assert from 'node:assert/strict';
import { botCheck, buildSheet, hostKey, launchFailed, parseArgs, parseContrast, parseRobots, robotsAllowed, robotsAnswer, siteLine, skipReason } from '../sweep.mjs';

test('hostKey drops www and the path', () => {
  assert.equal(hostKey('https://www.Debian.org/intro/about'), 'debian.org');
});

test('skip rule: --again only for ok and defect', () => {
  assert.equal(skipReason(undefined), null);
  for (const status of ['ok', 'defect', 'bot-check', 'report']) assert.ok(skipReason({ status, date: '2026-12-20' }));
  assert.equal(skipReason({ status: 'ok' }, true), null);
  assert.equal(skipReason({ status: 'defect' }, true), null);
  assert.ok(skipReason({ status: 'bot-check' }, true));
  assert.ok(skipReason({ status: 'report' }, true));
});

test('robots: only the * groups, longest match, Allow on a tie, wildcards', () => {
  const rules = parseRobots('User-agent: a\nDisallow: /\n\nUser-agent: *\nUser-agent: b\nDisallow: /docs # x\nAllow: /docs/public\nDisallow: /*.pdf$\nDisallow:\nDisallow: /tie\nAllow: /tie\n');
  assert.equal(robotsAllowed(rules, '/'), true);
  assert.equal(robotsAllowed(rules, '/docs/secret'), false);
  assert.equal(robotsAllowed(rules, '/docs/public/a'), true);
  assert.equal(robotsAllowed(rules, '/a/b.pdf'), false);
  assert.equal(robotsAllowed(rules, '/a/b.pdf?x=1'), true);
  assert.equal(robotsAllowed(rules, '/tie'), true);
});

test('robots answers: 4xx allowed, 5xx and no answer skip', () => {
  assert.deepEqual(robotsAnswer(404), { rules: [] });
  assert.ok(robotsAnswer(503).skip);
  assert.ok(robotsAnswer(0).skip);
});

test('bot check: status, or words on a page with little text', () => {
  assert.ok(botCheck({ status: 403 }));
  assert.ok(botCheck({ status: 429 }));
  assert.ok(botCheck({ text: 'Please verify you are human' }));
  assert.equal(botCheck({ text: `captcha ${'x'.repeat(2000)}` }), null);
  assert.equal(botCheck({ text: 'A short page' }), null);
});

test('text-contrast output is read', () => {
  const out = 'https://a.org/  applied=1  runs=40  below 4.5: 2 (1 more are fine)  strong text-shadows: 0\n'
    + '  3.10  #777777 on #222222 (bg)  div > a  y=10  "Read more"  (fail-0.png)\n'
    + '  1.20  #222222 on #111111 (bg)  div.x > span  y=90  "Hidden "title""  (not checked)\n';
  const r = parseContrast(out);
  assert.deepEqual([r.applied, r.runs, r.below, r.worst.k, r.worst.text], ['1', 40, 2, 1.2, 'Hidden "title"']);
  assert.match(siteLine('a.org', r), /^a\.org: 2 low-contrast of 40, worst 1\.20 /);
  assert.equal(siteLine('a.org', { applied: '1', runs: 3, below: 0, worst: null }), 'a.org: ok (3 texts)');
  assert.equal(parseContrast('text-contrast failed: x'), null);
});

test('Firefox start failures are told apart from page failures', () => {
  assert.ok(launchFailed('text-contrast failed: Failed to launch the browser process!'));
  assert.ok(!launchFailed('  nav warning: Navigation timeout of 45000 ms exceeded'));
});

test('arguments: urls, a list file, --again', () => {
  const r = parseArgs(['a.org', '--file', 'l', '--again'], () => '# c\nhttps://b.org/x\n\n');
  assert.deepEqual(r, { urls: ['https://a.org', 'https://b.org/x'], again: true });
  assert.throws(() => parseArgs([]));
});

test('contact sheet: light and ours side by side under the name', () => {
  const shot = { width: 8, height: 4, data: Buffer.alloc(8 * 4 * 4, 100) };
  const sheet = buildSheet([{ name: 'a.org', light: shot, ours: null }], { w: 4, h: 2 });
  assert.deepEqual([sheet.width, sheet.height], [12, 28]);
  assert.equal(sheet.data[(22 * 12) * 4], 100);
  assert.equal(sheet.data[(22 * 12 + 8) * 4 + 1], 0); // nothing drawn for the missing shot: the magenta gap color
});
