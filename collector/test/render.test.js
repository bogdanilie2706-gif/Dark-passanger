import test from 'node:test';
import assert from 'node:assert/strict';
import { hostDir } from '../render.js';

test('root path yields hostname only', () => {
  assert.equal(hostDir('https://github.com/'), 'github.com');
  assert.equal(hostDir('https://github.com'), 'github.com');
});

test('path becomes a slug', () => {
  assert.equal(hostDir('https://developer.mozilla.org/en-US/'), 'developer.mozilla.org_en-us');
  assert.equal(hostDir('https://docs.python.org/3/'), 'docs.python.org_3');
});

test('output only contains safe characters', () => {
  const d = hostDir('https://Example.COM/a b/%C3%A9?x=1#y');
  assert.match(d, /^[a-z0-9._-]+$/);
});

test('port and uppercase are sanitized', () => {
  assert.match(hostDir('http://LOCALHOST:8080/'), /^[a-z0-9._-]+$/);
});
