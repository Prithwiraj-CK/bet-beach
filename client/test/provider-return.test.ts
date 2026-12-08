import assert from 'node:assert/strict';
import test from 'node:test';
import { readProviderReturn } from '../src/net/providerReturn';

test('an ordinary visit is left alone', () => {
  assert.equal(readProviderReturn('https://game.example/'), null);
  assert.equal(readProviderReturn('https://game.example/?profile=two#top'), null);
});

test('a return from Google gives up its one-time codes and leaves a clean address', () => {
  const back = readProviderReturn('https://game.example/?profile=two&privy_oauth_state=s1&privy_oauth_code=c1&privy_oauth_provider=google');
  assert.deepEqual(back, { code: 'c1', state: 's1', cleanPath: '/?profile=two' });
});

test('a return with nothing to finish is still cleaned up', () => {
  assert.deepEqual(readProviderReturn('https://game.example/?privy_oauth_provider=google'), { code: null, state: null, cleanPath: '/' });
});
