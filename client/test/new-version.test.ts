import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entryScript, isNewVersion } from '../src/net/newVersion';

const page = (name: string) => `<!doctype html><html><head><script type="module" crossorigin src="/assets/${name}.js"></script><link rel="stylesheet" href="/assets/index-AbCd1234.css"></head><body></body></html>`;

test('the entry script is read from the page', () => {
  assert.equal(entryScript(page('index-DmI8xyzU')), '/assets/index-DmI8xyzU.js');
  assert.equal(entryScript('<html><body>maintenance</body></html>'), null);
  assert.equal(entryScript('<script type="module" src="/src/main.tsx"></script>'), null);
});

test('only a different, known script counts as a new version', () => {
  assert.equal(isNewVersion('/assets/index-A.js', '/assets/index-A.js'), false);
  assert.equal(isNewVersion('/assets/index-A.js', '/assets/index-B.js'), true);
  assert.equal(isNewVersion(null, '/assets/index-B.js'), false);
  assert.equal(isNewVersion('/assets/index-A.js', null), false);
});
