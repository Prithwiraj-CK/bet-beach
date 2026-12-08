import assert from 'node:assert/strict';
import test from 'node:test';
import { publishSocialPresence, removeSocialPresence } from '../nakama/src/social';

test('a delayed leave from the old instance cannot erase a newer friend location', () => {
  const cache = new Map<string, unknown>();
  const nk = {
    localcachePut: (key: string, value: unknown) => {
      assert.ok(['string','number','boolean'].includes(typeof value),'Nakama 3.42 cache values must be scalar');
      cache.set(key,value);
    },
    localcacheGet: (key: string) => cache.get(key),
    localcacheDelete: (key: string) => cache.delete(key),
  } as unknown as nkruntime.Nakama;
  publishSocialPresence(nk, 'player', 'old-instance', {zone:'sol-resort'});
  publishSocialPresence(nk, 'player', 'new-instance', {zone:'sol-resort'});
  removeSocialPresence(nk, 'player', 'old-instance');
  assert.equal([...cache.values()][0], 'new-instance');
  assert.equal((JSON.parse(String(cache.get('afterlife:social:location:player'))) as {matchId:string}).matchId,'new-instance');
  removeSocialPresence(nk, 'player', 'new-instance');
  assert.equal(cache.size, 0);
});
