import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { preview } from 'vite';
import { collectAssetRevisions, immutableAssetPath, versionedAssetPath } from '../vite.config';
import { revisionedAssetURL } from '../src/game/assetVersions';

test('public model revisions change with bytes; APIs and foreign assets are never rewritten or cached', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'afterlife-cache-'));
  try {
    await mkdir(join(folder, 'avatars'));
    await writeFile(join(folder, 'avatars/a.glb'), 'first version');
    await writeFile(join(folder, 'avatars/.env'), 'fixture excluded file');
    const old = collectAssetRevisions(folder);
    await writeFile(join(folder, 'avatars/a.glb'), 'second version');
    const next = collectAssetRevisions(folder);
    assert.notEqual(old['/avatars/a.glb'], next['/avatars/a.glb']);
    assert.deepEqual(Object.keys(next), ['/avatars/a.glb']);
    assert.equal(versionedAssetPath('/avatars/a.glb?r=' + old['/avatars/a.glb'], next), false);
    assert.equal(versionedAssetPath('/avatars/a.glb?r=' + next['/avatars/a.glb'], next), true);
    assert.match(revisionedAssetURL('/avatars/a.glb?v=3', 'https://game.test/', next), /\?v=3&r=[0-9a-f]{16}$/);
    for (const url of ['/v2/account?token=fixture', 'https://other.test/avatars/a.glb', 'data:image/png;base64,AA==']) {
      assert.equal(revisionedAssetURL(url, 'https://game.test/', next), url);
      assert.equal(versionedAssetPath(url, next), false);
    }
  } finally { await rm(folder, { recursive: true }); }
});

test('only content-hashed build assets qualify for immutable caching', () => {
  assert.equal(immutableAssetPath('/assets/index-Abcd_123.js'), true);
  assert.equal(immutableAssetPath('/assets/rain-Abcd-123.wav?v=1'), true);
  for (const path of ['/', '/index.html', '/v2/account', '/ws', '/avatars/player-base.glb?v=3',
    '/assets/index.js', '/assets/index-Abcd_123.js/other', '/assets/../index-Abcd_123.js']) {
    assert.equal(immutableAssetPath(path), false, path);
  }
});

test('production preview caches existing hashed code but revalidates HTML, characters and missing chunks', async () => {
  const root = new URL('../', import.meta.url).pathname;
  const files = await readdir(root + 'dist/assets');
  const entry = files.find(file => /^index-.*\.js$/.test(file))!;
  const versions = JSON.parse(await readFile(root + 'dist/asset-revisions.json', 'utf8'));
  const server = await preview({ root, configFile: root + 'vite.config.ts', logLevel: 'silent',
    preview: { host: '127.0.0.1', port: 0, strictPort: true } });
  const address = server.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(base + '/assets/' + entry, { method });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
      await response.arrayBuffer();
    }
    for (const path of ['/', '/avatars/player-base.glb?v=3', '/assets/missing-Abcd_123.js']) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200);
      assert.doesNotMatch(response.headers.get('cache-control') ?? '', /immutable/);
      await response.arrayBuffer();
    }
    const model = '/avatars/player-base.glb';
    const cached = await fetch(base + model + '?v=3&r=' + versions[model], { method: 'HEAD' });
    assert.equal(cached.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    const stale = await fetch(base + model + '?r=not-the-current-file', { method: 'HEAD' });
    assert.doesNotMatch(stale.headers.get('cache-control') ?? '', /immutable/);
  } finally { await server.close(); }
});
